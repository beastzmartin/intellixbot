import { BadRequestException } from '@nestjs/common';
import type { PoolerMode, SslMode } from './database-registry.constants';

export interface ConnectionTarget {
  host: string;
  port: number;
  databaseName: string;
  username: string;
  password: string;
  sslMode: SslMode;
  poolerMode: PoolerMode;
  connectTimeoutMs: number;
  /** Prisma pool size for this client. Monitoring clients use 1. */
  connectionLimit: number;
  /** How long a cached client may sit unused before it is closed. */
  idleTimeoutMs?: number;
}

export interface ParsedConnectionUrl {
  host: string;
  port: number;
  databaseName: string;
  username: string;
  password: string;
  sslMode: SslMode | null;
}

/** Parses postgres:// or postgresql:// URLs. Error messages never echo the URL. */
export function parseConnectionUrl(raw: string): ParsedConnectionUrl {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    throw new BadRequestException({ code: 'DB_URL_INVALID', message: 'The connection URL could not be read.' });
  }
  if (url.protocol !== 'postgres:' && url.protocol !== 'postgresql:') {
    throw new BadRequestException({ code: 'DB_URL_INVALID', message: 'The connection URL must start with postgresql://.' });
  }
  const databaseName = decodeURIComponent(url.pathname.replace(/^\//, ''));
  if (!url.hostname || !url.username || !databaseName) {
    throw new BadRequestException({
      code: 'DB_URL_INCOMPLETE',
      message: 'The connection URL must include a user, a host and a database name.',
    });
  }
  const mode = (url.searchParams.get('sslmode') || '').toLowerCase();
  const sslMode: SslMode | null =
    mode === 'disable' ? 'DISABLE'
      : mode === 'verify-full' || mode === 'verify-ca' ? 'VERIFY_FULL'
        : mode === 'require' || mode === 'prefer' ? 'REQUIRE'
          : null;
  return {
    host: url.hostname.replace(/^\[|\]$/g, ''),
    port: url.port ? Number(url.port) : 5432,
    databaseName,
    username: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password),
    sslMode,
  };
}

/**
 * Builds the URL handed to Prisma. `connectHost` lets the caller pin an address it has already
 * validated (DNS rebinding protection) when certificate verification does not need the hostname.
 */
export function buildPrismaUrl(t: ConnectionTarget, connectHost = t.host): string {
  const hostPart = connectHost.includes(':') ? `[${connectHost}]` : connectHost;
  const params = new URLSearchParams();
  params.set('sslmode', t.sslMode === 'DISABLE' ? 'disable' : 'require');
  if (t.sslMode === 'VERIFY_FULL') params.set('sslaccept', 'strict');
  params.set('connect_timeout', String(Math.max(1, Math.ceil(t.connectTimeoutMs / 1000))));
  params.set('pool_timeout', String(Math.max(1, Math.ceil(t.connectTimeoutMs / 1000))));
  params.set('connection_limit', String(Math.max(1, t.connectionLimit)));
  // Transaction poolers cannot keep prepared statements between transactions
  if (t.poolerMode === 'TRANSACTION') params.set('pgbouncer', 'true');
  return (
    `postgresql://${encodeURIComponent(t.username)}:${encodeURIComponent(t.password)}` +
    `@${hostPart}:${t.port}/${encodeURIComponent(t.databaseName)}?${params.toString()}`
  );
}

/** For display: never includes the password. */
export function maskedUrl(t: { host: string; port: number; databaseName: string; username: string }): string {
  const hostPart = t.host.includes(':') ? `[${t.host}]` : t.host;
  return `postgresql://${t.username}:••••••@${hostPart}:${t.port}/${t.databaseName}`;
}

/** Strips anything that could carry a credential out of a driver error. */
export function sanitizeDbError(message: string, secrets: string[] = []): string {
  let out = message.replace(/postgres(ql)?:\/\/[^\s'"`]+/gi, 'postgresql://[redacted]');
  for (const s of secrets) {
    if (s && s.length >= 3) out = out.split(s).join('[redacted]');
  }
  return out.replace(/\s+/g, ' ').trim().slice(0, 500);
}

/** Maps Prisma connection error codes to messages an administrator can act on. */
export function describeDbError(err: unknown, secrets: string[] = []): { code: string; message: string } {
  const code = (err as { errorCode?: string; code?: string })?.errorCode || (err as { code?: string })?.code || '';
  const raw = sanitizeDbError((err as Error)?.message || String(err), secrets);
  const known: Record<string, string> = {
    P1000: 'The database rejected the username or password.',
    P1001: 'The database server could not be reached at that host and port.',
    P1002: 'The database server did not answer in time.',
    P1003: 'The database does not exist on that server.',
    P1010: 'The user does not have access to that database.',
    P1011: 'The TLS connection failed (certificate or TLS settings).',
    P1017: 'The server closed the connection.',
  };
  if (known[code]) return { code, message: known[code] };
  if (/timed? ?out/i.test(raw)) return { code: 'TIMEOUT', message: 'The database did not answer in time.' };
  if (/certificate|tls|ssl/i.test(raw)) return { code: 'TLS', message: `TLS problem: ${raw}` };
  return { code: code || 'UNKNOWN', message: raw || 'The connection failed.' };
}
