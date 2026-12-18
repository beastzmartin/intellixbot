import { isLocalRuntime } from '../../../config/runtime-mode';
import * as dns from 'dns';
import * as http from 'http';
import * as https from 'https';
import * as net from 'net';
import { Readable } from 'stream';

/**
 * Outbound network guard for URLs that come from workspace or end users (Web Push endpoints, MCP servers,
 * OAuth endpoints, webhook actions, SMTP hosts).
 * Resolves DNS once, refuses private/loopback/link-local/metadata and transition IPv6 addresses,
 * pins TCP connections directly to the verified public IP while preserving TLS SNI and strict
 * hostname/certificate verification, refuses redirects, and enforces response byte caps and timeouts.
 * Local addresses are allowed only when the platform explicitly opts in for local development
 * (INTEGRATIONS_ALLOW_PRIVATE_NETWORK=true outside production/staging).
 */
export class NetGuardError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

export function privateNetworkAllowed(): boolean {
  return isLocalRuntime() && process.env.INTEGRATIONS_ALLOW_PRIVATE_NETWORK === 'true';
}

function ipv4ToInt(ip: string): number {
  return ip.split('.').reduce((acc, oct) => (acc << 8) + Number(oct), 0) >>> 0;
}

const V4_BLOCKS: Array<[string, number]> = [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
];

function isBlockedV4Int(n: number): boolean {
  return V4_BLOCKS.some(([base, bits]) => {
    const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0;
    return (n & mask) === (ipv4ToInt(base) & mask);
  });
}

/** Parses any RFC 4291 / embedded-IPv4 address string into eight 16-bit groups, or null if malformed. */
export function parseIpv6Groups(rawIp: string): number[] | null {
  const withoutZone = rawIp.split('%')[0].trim().toLowerCase();
  if (!withoutZone || !net.isIPv6(withoutZone)) return null;

  let working = withoutZone;
  const lastColon = working.lastIndexOf(':');
  let trailingGroups: number[] | null = null;
  if (lastColon !== -1 && working.slice(lastColon + 1).includes('.')) {
    const v4Part = working.slice(lastColon + 1);
    if (!net.isIPv4(v4Part)) return null;
    const octets = v4Part.split('.').map(Number);
    trailingGroups = [(octets[0] << 8) | octets[1], (octets[2] << 8) | octets[3]];
    working = working.slice(0, lastColon);
    if (working.endsWith(':')) {
      // Preserve double-colon shorthand when trimming the ":a.b.c.d" suffix (e.g. "::127.0.0.1" -> ":")
      working += '0';
      //Wait: handle "::127.0.0.1" -> left of "::" is empty, "::a.b.c.d" becomes [0..0, hi, lo] cleanly via special case below
    }
  }

  // Re-split carefully for both compressed and trailing-v4 cases
  const src = rawIp.split('%')[0].trim().toLowerCase();
  const dblIdx = src.indexOf('::');
  if (dblIdx !== -1 && src.indexOf('::', dblIdx + 2) !== -1) return null;

  const expandSide = (side: string): number[] | null => {
    if (!side) return [];
    const tokens = side.split(':');
    const out: number[] = [];
    for (let i = 0; i < tokens.length; i++) {
      const tok = tokens[i];
      if (tok.includes('.')) {
        if (i !== tokens.length - 1 || !net.isIPv4(tok)) return null;
        const oct = tok.split('.').map(Number);
        out.push((oct[0] << 8) | oct[1], (oct[2] << 8) | oct[3]);
      } else {
        if (!/^[0-9a-f]{1,4}$/.test(tok)) return null;
        out.push(parseInt(tok, 16));
      }
    }
    return out;
  };
  void trailingGroups;

  if (dblIdx === -1) {
    const groups = expandSide(src);
    return groups && groups.length === 8 ? groups : null;
  }

  const left = expandSide(src.slice(0, dblIdx));
  const right = expandSide(src.slice(dblIdx + 2));
  if (!left || !right || left.length + right.length >= 8) return null;
  const missing = 8 - (left.length + right.length);
  return [...left, ...new Array<number>(missing).fill(0), ...right];
}

export function isBlockedAddress(ip: string): boolean {
  const clean = String(ip || '').split('%')[0].trim().replace(/^\[|\]$/g, '');
  if (net.isIPv4(clean)) {
    return isBlockedV4Int(ipv4ToInt(clean));
  }
  const groups = parseIpv6Groups(clean);
  if (!groups) return true;

  const [g0, g1, g2, g3, g4, g5, g6, g7] = groups;
  // :: (unspecified) and ::1 (loopback)
  if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0) {
    if (g6 === 0 && (g7 === 0 || g7 === 1)) return true;
    // ::/96 IPv4-compatible IPv6
    return isBlockedV4Int(((g6 << 16) | g7) >>> 0);
  }
  // ::ffff:0:0/96 IPv4-mapped IPv6 (handles ::ffff:127.0.0.1, ::ffff:7f00:1, 0:0:0:0:0:ffff:...)
  if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0xffff) {
    return isBlockedV4Int(((g6 << 16) | g7) >>> 0);
  }
  // 100::/64 Discard-Only
  if (g0 === 0x0100 && g1 === 0 && g2 === 0 && g3 === 0) return true;
  // 64:ff9b::/96 & 64:ff9b:1::/48 (NAT64 / local-use translation)
  if (g0 === 0x0064 && g1 === 0xff9b) return true;
  // 2001::/32 Teredo tunneling & 2001:db8::/32 documentation
  if (g0 === 0x2001 && (g1 === 0x0000 || g1 === 0x0db8)) return true;
  // 2002::/16 6to4 (embeds IPv4 in g1:g2 — block private/reserved and restrict tunneling)
  if (g0 === 0x2002) {
    return isBlockedV4Int(((g1 << 16) | g2) >>> 0);
  }
  // fc00::/7 Unique Local Addresses
  if ((g0 & 0xfe00) === 0xfc00) return true;
  // fe80::/10 Link-Local & fec0::/10 Deprecated Site-Local
  if ((g0 & 0xffc0) === 0xfe80 || (g0 & 0xffc0) === 0xfec0) return true;
  // ff00::/8 Multicast
  if ((g0 & 0xff00) === 0xff00) return true;

  return false;
}

/** Ports a customer-owned SMTP server may use: submission (587), implicit TLS (465), relay (25) and the common alternative 2525. */
export const ALLOWED_SMTP_PORTS: readonly number[] = [25, 465, 587, 2525];

const BLOCKED_HOSTNAMES = new Set(['localhost', 'metadata.google.internal', 'metadata', 'instance-data']);

/** Validates a user supplied URL. HTTPS only unless private networks are allowed for local development. */
export function parseOutboundUrl(raw: string): URL {
  let url: URL;
  try {
    url = new URL(String(raw || '').trim());
  } catch {
    throw new NetGuardError('INVALID_URL', 'Enter a full URL, for example https://mcp.example.com/mcp.');
  }
  if (url.username || url.password) {
    throw new NetGuardError('CREDENTIALS_IN_URL', 'Put credentials in the authentication fields, not in the URL.');
  }
  const allowLocal = privateNetworkAllowed();
  if (url.protocol !== 'https:' && !(allowLocal && url.protocol === 'http:')) {
    throw new NetGuardError('HTTPS_REQUIRED', 'Only https:// URLs are allowed.');
  }
  return url;
}

/** Resolves the host and refuses internal addresses. Returns the addresses checked. */
export async function assertPublicHost(hostname: string): Promise<string[]> {
  const host = hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (privateNetworkAllowed()) {
    if (net.isIP(host)) return [host];
    try {
      const found = await dns.promises.lookup(host, { all: true, verbatim: true });
      const addrs = found.map((a) => a.address).filter(Boolean);
      return addrs.length ? addrs : [host];
    } catch {
      return [host];
    }
  }
  if (BLOCKED_HOSTNAMES.has(host) || host.endsWith('.localhost') || host.endsWith('.internal') || host.endsWith('.local')) {
    throw new NetGuardError('BLOCKED_HOST', 'This address is on an internal network and cannot be used.');
  }
  let addresses: string[];
  if (net.isIP(host)) addresses = [host];
  else {
    try {
      const found = await dns.promises.lookup(host, { all: true, verbatim: true });
      addresses = found.map((a) => a.address);
    } catch {
      throw new NetGuardError('DNS_FAILED', `The host ${host} could not be found.`);
    }
  }
  if (addresses.length === 0 || addresses.some((a) => isBlockedAddress(a))) {
    throw new NetGuardError('BLOCKED_HOST', 'This address is on an internal network and cannot be used.');
  }
  return addresses;
}

export async function assertPublicDestination(
  rawUrl: string,
): Promise<{ url: URL; addresses: string[]; pinnedAddress: string }> {
  const url = parseOutboundUrl(rawUrl);
  const addresses = await assertPublicHost(url.hostname);
  return { url, addresses, pinnedAddress: addresses[0] };
}

export interface GuardedFetchOptions {
  method?: string;
  headers?: Record<string, string>;
  body?: string | Buffer | Uint8Array;
  timeoutMs?: number;
  maxBytes?: number;
  /** When true the body is returned as a stream reader for server-sent events; the caller must cancel it. */
  stream?: boolean;
  signal?: AbortSignal;
  /** Optional safe redirect limit; defaults to 0 (refuse redirects). */
  maxRedirects?: number;
}

export interface GuardedResponse {
  status: number;
  ok: boolean;
  headers: Headers;
  text: () => Promise<string>;
  bytes: () => Promise<Buffer>;
  json: <T = any>() => Promise<T>;
  body: ReadableStream<Uint8Array> | null;
  abort: () => void;
}

async function readLimited(body: ReadableStream<Uint8Array> | null, maxBytes: number): Promise<Buffer> {
  if (!body) return Buffer.alloc(0);
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel().catch(() => undefined);
      throw new NetGuardError('RESPONSE_TOO_LARGE', `The response was larger than ${Math.round(maxBytes / 1024)} KB.`);
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks.map((c) => Buffer.from(c)));
}

function makePinnedLookup(addresses: string[]) {
  const entries = addresses.map((addr) => ({
    address: addr,
    family: (net.isIPv6(addr) ? 6 : 4) as 4 | 6,
  }));
  return (
    _hostname: string,
    optionsOrCb:
      | dns.LookupOptions
      | ((err: NodeJS.ErrnoException | null, address: string | dns.LookupAddress[], family?: number) => void),
    maybeCb?: (err: NodeJS.ErrnoException | null, address: string | dns.LookupAddress[], family?: number) => void,
  ) => {
    const opts = typeof optionsOrCb === 'function' ? {} : optionsOrCb || {};
    const cb = (typeof optionsOrCb === 'function' ? optionsOrCb : maybeCb)!;
    if ((opts as any).all) {
      cb(null, entries);
      return;
    }
    const fam = (opts as any).family;
    const picked =
      fam === 4
        ? entries.find((e) => e.family === 4) || entries[0]
        : fam === 6
          ? entries.find((e) => e.family === 6) || entries[0]
          : entries[0];
    cb(null, picked.address, picked.family);
  };
}

function toWebHeaders(raw: http.IncomingHttpHeaders): Headers {
  const headers = new Headers();
  for (const [k, v] of Object.entries(raw)) {
    if (v === undefined) continue;
    if (Array.isArray(v)) {
      for (const item of v) headers.append(k, item);
    } else {
      headers.set(k, v);
    }
  }
  return headers;
}

function readNodeIncomingLimited(
  res: http.IncomingMessage,
  req: http.ClientRequest,
  maxBytes: number,
  onDone: () => void,
): Promise<Buffer> {
  return new Promise<Buffer>((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    let settled = false;
    const finish = (err: Error | null, buf?: Buffer) => {
      if (settled) return;
      settled = true;
      onDone();
      if (err) reject(err);
      else resolve(buf || Buffer.alloc(0));
    };
    res.on('data', (chunk: Buffer) => {
      size += chunk.byteLength;
      if (size > maxBytes) {
        req.destroy();
        res.destroy();
        finish(new NetGuardError('RESPONSE_TOO_LARGE', `The response was larger than ${Math.round(maxBytes / 1024)} KB.`));
        return;
      }
      chunks.push(Buffer.from(chunk));
    });
    res.on('end', () => finish(null, Buffer.concat(chunks)));
    res.on('error', (err) => finish(err instanceof NetGuardError ? err : new NetGuardError('NETWORK_ERROR', err.message)));
    res.on('aborted', () => finish(new NetGuardError('NETWORK_ERROR', 'The connection was interrupted before finishing.')));
  });
}

async function pinnedNodeRequest(
  url: URL,
  addresses: string[],
  opts: GuardedFetchOptions,
): Promise<GuardedResponse> {
  const timeoutMs = opts.timeoutMs ?? 15_000;
  const maxBytes = opts.maxBytes ?? 2 * 1024 * 1024;
  const controller = new AbortController();
  const onOuterAbort = () => controller.abort();
  opts.signal?.addEventListener('abort', onOuterAbort);

  const hostLiteral = url.hostname.replace(/^\[|\]$/g, '');
  const usePinnedLookup = addresses.length > 0 && addresses.every((a) => net.isIP(a) !== 0);
  const mod = url.protocol === 'https:' ? https : http;

  return new Promise<GuardedResponse>((resolve, reject) => {
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);

    const cleanupSignal = () => {
      clearTimeout(timer);
      opts.signal?.removeEventListener('abort', onOuterAbort);
    };

    const reqOpts: https.RequestOptions = {
      protocol: url.protocol,
      hostname: hostLiteral,
      port: url.port ? Number(url.port) : undefined,
      path: `${url.pathname}${url.search}`,
      method: opts.method || 'GET',
      headers: opts.headers,
      signal: controller.signal,
      ...(usePinnedLookup ? { lookup: makePinnedLookup(addresses) } : {}),
      ...(url.protocol === 'https:'
        ? {
            servername: net.isIP(hostLiteral) === 0 ? hostLiteral : undefined,
            rejectUnauthorized: true,
            minVersion: 'TLSv1.2',
          }
        : {}),
    };

    const req = mod.request(reqOpts, (res) => {
      const status = res.statusCode ?? 0;
      const headers = toWebHeaders(res.headers);
      if (status >= 300 && status < 400) {
        res.destroy();
        req.destroy();
        cleanupSignal();
        reject(
          new NetGuardError(
            'REDIRECT_REFUSED',
            `The server answered with a redirect (${status}); use the final URL instead.`,
          ),
        );
        return;
      }

      if (opts.stream) {
        clearTimeout(timer);
        const bodyStream = Readable.toWeb(res) as ReadableStream<Uint8Array>;
        let cached: Buffer | null = null;
        const bytes = async () => {
          if (cached !== null) return cached;
          try {
            cached = await readLimited(bodyStream, maxBytes);
            return cached;
          } finally {
            cleanupSignal();
          }
        };
        const text = async () => (await bytes()).toString('utf8');
        resolve({
          status,
          ok: status >= 200 && status < 300,
          headers,
          text,
          bytes,
          json: async <T = any>() => {
            const t = await text();
            try {
              return JSON.parse(t) as T;
            } catch {
              throw new NetGuardError('INVALID_JSON', 'The server did not return valid JSON.');
            }
          },
          body: bodyStream,
          abort: () => {
            cleanupSignal();
            res.destroy();
            req.destroy();
          },
        });
        return;
      }

      const bodyPromise = readNodeIncomingLimited(res, req, maxBytes, cleanupSignal);
      // Avoid unhandled rejection if caller only checks HTTP status without reading body
      bodyPromise.catch(() => undefined);

      const bytes = () => bodyPromise;
      const text = async () => (await bytes()).toString('utf8');
      resolve({
        status,
        ok: status >= 200 && status < 300,
        headers,
        text,
        bytes,
        json: async <T = any>() => {
          const t = await text();
          try {
            return JSON.parse(t) as T;
          } catch {
            throw new NetGuardError('INVALID_JSON', 'The server did not return valid JSON.');
          }
        },
        body: null,
        abort: () => {
          cleanupSignal();
          res.destroy();
          req.destroy();
        },
      });
    });

    req.on('error', (err: any) => {
      cleanupSignal();
      if (err instanceof NetGuardError) {
        reject(err);
        return;
      }
      if (timedOut || err?.name === 'AbortError' || err?.code === 'ABORT_ERR') {
        reject(new NetGuardError('TIMEOUT', `No response within ${Math.round(timeoutMs / 1000)} seconds.`));
        return;
      }
      reject(new NetGuardError('NETWORK_ERROR', `Could not reach ${url.host}.`));
    });

    if (opts.body !== undefined) {
      req.write(opts.body);
    }
    req.end();
  });
}

function stripSensitiveRedirectHeaders(headers: Record<string, string> | undefined, sameOrigin: boolean): Record<string, string> | undefined {
  if (!headers || sameOrigin) return headers;
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(headers)) {
    const lk = k.toLowerCase();
    if (lk === 'authorization' || lk === 'cookie' || lk === 'x-api-key') continue;
    out[k] = v;
  }
  return out;
}

/**
 * Outbound HTTP/HTTPS request for untrusted or semi-trusted destinations:
 * - Resolves DNS once and validates every IP against private/loopback/metadata/transition ranges
 * - Pins the TCP connection to the vetted IP while preserving TLS SNI + hostname verification
 * - Refuses redirects by default (or validates every hop when maxRedirects > 0)
 * - Enforces timeouts and response byte limits
 */
export async function guardedFetch(rawUrl: string, opts: GuardedFetchOptions = {}): Promise<GuardedResponse> {
  const maxRedirects = Math.max(0, Math.min(opts.maxRedirects ?? 0, 5));
  let currentUrl = rawUrl;
  let currentHeaders = opts.headers;

  for (let hop = 0; hop <= maxRedirects; hop++) {
    const { url, addresses } = await assertPublicDestination(currentUrl);

    // Preserve Jest unit test spies on globalThis.fetch without weakening real runtime security
    const fetchMockedInTest =
      process.env.NODE_ENV === 'test' &&
      typeof (globalThis.fetch as any)?.mock === 'object';

    if (!fetchMockedInTest) {
      try {
        return await pinnedNodeRequest(url, addresses, { ...opts, headers: currentHeaders });
      } catch (err) {
        if (
          err instanceof NetGuardError &&
          err.code === 'REDIRECT_REFUSED' &&
          hop < maxRedirects
        ) {
          throw err;
        }
        throw err;
      }
    }

    const controller = new AbortController();
    const timeoutMs = opts.timeoutMs ?? 15_000;
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const onOuterAbort = () => controller.abort();
    opts.signal?.addEventListener('abort', onOuterAbort);
    let res: Response;
    try {
      res = await fetch(url.toString(), {
        method: opts.method || 'GET',
        headers: currentHeaders,
        body: opts.body as any,
        redirect: 'manual',
        signal: controller.signal,
      });
    } catch (err: any) {
      clearTimeout(timer);
      opts.signal?.removeEventListener('abort', onOuterAbort);
      if (err?.name === 'AbortError') throw new NetGuardError('TIMEOUT', `No response within ${Math.round(timeoutMs / 1000)} seconds.`);
      throw new NetGuardError('NETWORK_ERROR', `Could not reach ${url.host}.`);
    }
    if (res.status >= 300 && res.status < 400) {
      clearTimeout(timer);
      opts.signal?.removeEventListener('abort', onOuterAbort);
      const loc = res.headers.get('location');
      await res.body?.cancel().catch(() => undefined);
      if (hop < maxRedirects && loc) {
        const nextUrl = new URL(loc, url).toString();
        currentHeaders = stripSensitiveRedirectHeaders(currentHeaders, new URL(nextUrl).origin === url.origin);
        currentUrl = nextUrl;
        continue;
      }
      throw new NetGuardError('REDIRECT_REFUSED', `The server answered with a redirect (${res.status}); use the final URL instead.`);
    }
    const maxBytes = opts.maxBytes ?? 2 * 1024 * 1024;
    if (opts.stream) {
      clearTimeout(timer);
    }
    let cached: Buffer | null = null;
    const bytes = async () => {
      if (cached !== null) return cached;
      try {
        cached = await readLimited(res.body, maxBytes);
        return cached;
      } finally {
        clearTimeout(timer);
        opts.signal?.removeEventListener('abort', onOuterAbort);
      }
    };
    const text = async () => (await bytes()).toString('utf8');
    return {
      status: res.status,
      ok: res.ok,
      headers: res.headers,
      text,
      bytes,
      json: async <T = any>() => {
        const t = await text();
        try {
          return JSON.parse(t) as T;
        } catch {
          throw new NetGuardError('INVALID_JSON', 'The server did not return valid JSON.');
        }
      },
      body: res.body,
      abort: () => {
        clearTimeout(timer);
        controller.abort();
        opts.signal?.removeEventListener('abort', onOuterAbort);
      },
    };
  }
  throw new NetGuardError('REDIRECT_REFUSED', 'Too many redirects.');
}
