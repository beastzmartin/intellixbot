import { isLocalRuntime } from '../../../config/runtime-mode';
import * as dns from 'dns';
import * as net from 'net';

/**
 * Outbound network guard for URLs that come from workspace users (MCP servers, OAuth endpoints, SMTP hosts).
 * Blocks private, loopback, link-local, metadata and other internal addresses after DNS resolution, refuses
 * redirects, caps response size and enforces timeouts. Local addresses are allowed only when the platform
 * explicitly opts in for local development (INTEGRATIONS_ALLOW_PRIVATE_NETWORK=true outside production).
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

export function isBlockedAddress(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const n = ipv4ToInt(ip);
    return V4_BLOCKS.some(([base, bits]) => {
      const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0;
      return (n & mask) === (ipv4ToInt(base) & mask);
    });
  }
  if (net.isIPv6(ip)) {
    const v = ip.toLowerCase();
    if (v === '::' || v === '::1') return true;
    const mapped = v.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (mapped) return isBlockedAddress(mapped[1]);
    // IPv4-mapped (::ffff:7f00:1) and IPv4-compatible (::7f00:1) addresses written in hex reach IPv4 hosts too.
    const mappedHex = v.match(/^::(?:ffff:)?([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
    if (mappedHex) {
      const hi = parseInt(mappedHex[1], 16);
      const lo = parseInt(mappedHex[2], 16);
      return isBlockedAddress(`${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`);
    }
    if (/^f[cd]/.test(v)) return true; // unique local fc00::/7
    if (/^fe[89ab]/.test(v)) return true; // link-local fe80::/10
    if (/^ff/.test(v)) return true; // multicast
    if (v.startsWith('64:ff9b:')) return true; // NAT64 can reach IPv4 internals
    if (v.startsWith('2001:db8')) return true; // documentation
    return false;
  }
  return true;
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
  if (privateNetworkAllowed()) return [host];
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

export interface GuardedFetchOptions {
  method?: string;
  headers?: Record<string, string>;
  body?: string;
  timeoutMs?: number;
  maxBytes?: number;
  /** When true the body is returned as a stream reader for server-sent events; the caller must cancel it. */
  stream?: boolean;
  signal?: AbortSignal;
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

async function readLimited(res: Response, maxBytes: number): Promise<Buffer> {
  if (!res.body) return Buffer.alloc(0);
  const reader = res.body.getReader();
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

/** fetch() for untrusted destinations: public addresses only, no redirects, bounded size and time. */
export async function guardedFetch(rawUrl: string, opts: GuardedFetchOptions = {}): Promise<GuardedResponse> {
  const url = parseOutboundUrl(rawUrl);
  await assertPublicHost(url.hostname);
  const controller = new AbortController();
  const timeoutMs = opts.timeoutMs ?? 15_000;
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const onOuterAbort = () => controller.abort();
  opts.signal?.addEventListener('abort', onOuterAbort);
  let res: Response;
  try {
    res = await fetch(url.toString(), {
      method: opts.method || 'GET',
      headers: opts.headers,
      body: opts.body,
      redirect: 'manual',
      signal: controller.signal,
    });
  } catch (err: any) {
    clearTimeout(timer);
    if (err?.name === 'AbortError') throw new NetGuardError('TIMEOUT', `No response within ${Math.round(timeoutMs / 1000)} seconds.`);
    throw new NetGuardError('NETWORK_ERROR', `Could not reach ${url.host}.`);
  }
  if (res.status >= 300 && res.status < 400) {
    clearTimeout(timer);
    await res.body?.cancel().catch(() => undefined);
    throw new NetGuardError('REDIRECT_REFUSED', `The server answered with a redirect (${res.status}); use the final URL instead.`);
  }
  const maxBytes = opts.maxBytes ?? 2 * 1024 * 1024;
  if (opts.stream) {
    // Streaming callers own the timeout from here on
    clearTimeout(timer);
  }
  let cached: Buffer | null = null;
  const bytes = async () => {
    if (cached !== null) return cached;
    try {
      cached = await readLimited(res, maxBytes);
      return cached;
    } finally {
      clearTimeout(timer);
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
