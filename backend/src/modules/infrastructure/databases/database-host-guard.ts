import { BadRequestException } from '@nestjs/common';
import { promises as dns } from 'dns';
import { BlockList, isIP } from 'net';
import { parseIpv6Groups } from '../../integrations-hub/core/net-guard';

/**
 * SSRF protection for administrator-supplied database hosts.
 * - Hostnames must be plain DNS names or IP literals.
 * - Every resolved address must be public unless DB_REGISTRY_ALLOW_PRIVATE_HOSTS=true.
 * - DB_REGISTRY_ALLOWED_HOSTS (comma-separated suffixes) restricts hosts further when set.
 * - Ports below 1024 are refused so the feature cannot be used to probe other services.
 * The caller connects to the returned `pinned` address (directly or over a pinned TLS tunnel for VERIFY_FULL),
 * which closes the DNS-rebinding window between this check and the connection.
 */
// Never reachable, even with DB_REGISTRY_ALLOW_PRIVATE_HOSTS: cloud metadata/link-local, unspecified, multicast, reserved
const forbidden = new BlockList();
for (const [netAddr, bits] of [['0.0.0.0', 8], ['169.254.0.0', 16], ['224.0.0.0', 4], ['240.0.0.0', 4]] as const) forbidden.addSubnet(netAddr, bits, 'ipv4');
for (const [netAddr, bits] of [['::', 128], ['fe80::', 10], ['ff00::', 8], ['fec0::', 10], ['100::', 64]] as const) forbidden.addSubnet(netAddr, bits, 'ipv6');

// Private and documentation ranges: allowed only with DB_REGISTRY_ALLOW_PRIVATE_HOSTS=true
const restricted = new BlockList();
for (const [netAddr, bits] of [
  ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24],
  ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24],
] as const) restricted.addSubnet(netAddr, bits, 'ipv4');
for (const [netAddr, bits] of [['::1', 128], ['fc00::', 7], ['64:ff9b::', 96], ['2001:db8::', 32], ['2001::', 32]] as const) restricted.addSubnet(netAddr, bits, 'ipv6');

function intToIpv4(n: number): string {
  return `${(n >>> 24) & 255}.${(n >>> 16) & 255}.${(n >>> 8) & 255}.${n & 255}`;
}

function classify(address: string): 'forbidden' | 'private' | 'public' {
  const clean = String(address || '').split('%')[0].trim();
  const family = isIP(clean);
  if (!family) return 'forbidden';

  let ip = clean;
  let fam: 'ipv4' | 'ipv6' = family === 4 ? 'ipv4' : 'ipv6';
  if (family === 6) {
    const groups = parseIpv6Groups(clean);
    if (!groups) return 'forbidden';
    const [g0, g1, g2, g3, g4, g5, g6, g7] = groups;
    if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && (g5 === 0xffff || g5 === 0) && !(g6 === 0 && g7 <= 1)) {
      ip = intToIpv4(((g6 << 16) | g7) >>> 0);
      fam = 'ipv4';
    } else if (g0 === 0x2002) {
      ip = intToIpv4(((g1 << 16) | g2) >>> 0);
      fam = 'ipv4';
    }
  }
  if (forbidden.check(ip, fam)) return 'forbidden';
  if (restricted.check(ip, fam)) return 'private';
  return 'public';
}

const HOSTNAME = /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)*$/i;

export interface HostGuardOptions {
  allowPrivate: boolean;
  allowedSuffixes: string[];
  resolve?: (host: string) => Promise<string[]>;
}

export function hostGuardOptionsFromEnv(): HostGuardOptions {
  return {
    allowPrivate: process.env.DB_REGISTRY_ALLOW_PRIVATE_HOSTS === 'true',
    allowedSuffixes: (process.env.DB_REGISTRY_ALLOWED_HOSTS || '')
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean),
  };
}

export function isPrivateAddress(address: string): boolean {
  return classify(address) !== 'public';
}

export function isForbiddenAddress(address: string): boolean {
  return classify(address) === 'forbidden';
}

const reject = (message: string) => new BadRequestException({ code: 'DB_HOST_REFUSED', message });

export async function validateDatabaseHost(
  host: string,
  port: number,
  opts: HostGuardOptions = hostGuardOptionsFromEnv(),
): Promise<{ host: string; addresses: string[]; pinned: string }> {
  const h = host.trim().toLowerCase().replace(/\.$/, '');
  if (!Number.isInteger(port) || port < 1024 || port > 65535) {
    throw reject('Use a database port between 1024 and 65535.');
  }
  const literal = isIP(h) !== 0;
  if (!literal && !HOSTNAME.test(h)) throw reject('The host name is not valid.');
  if (!literal && (h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.internal') || h.endsWith('.local'))) {
    if (!opts.allowPrivate) throw reject('Local and internal host names are not allowed.');
  }
  if (opts.allowedSuffixes.length && !opts.allowedSuffixes.some((s) => h === s || h.endsWith(s.startsWith('.') ? s : `.${s}`))) {
    throw reject('This host is not on the list of allowed database hosts (DB_REGISTRY_ALLOWED_HOSTS).');
  }
  let addresses: string[];
  if (literal) addresses = [h];
  else {
    try {
      addresses = opts.resolve
        ? await opts.resolve(h)
        : (await dns.lookup(h, { all: true, verbatim: true })).map((a) => a.address);
    } catch {
      throw reject('The host name could not be resolved.');
    }
  }
  if (!addresses.length) throw reject('The host name could not be resolved.');
  if (addresses.some(isForbiddenAddress)) {
    throw reject('The host resolves to a link-local, metadata or reserved address, which is never allowed.');
  }
  if (!opts.allowPrivate && addresses.some(isPrivateAddress)) {
    throw reject('The host resolves to a private or reserved network address, which is not allowed.');
  }
  // Prefer IPv4: many database servers and providers do not listen on IPv6
  const ordered = [...addresses].sort((a, b) => isIP(a) - isIP(b));
  return { host: h, addresses: ordered, pinned: ordered[0] };
}
