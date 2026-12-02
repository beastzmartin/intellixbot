import * as crypto from 'crypto';
import { maskSecret, sanitizeIntegrationError } from '../../integrations/integration-crypto.util';

export { maskSecret, sanitizeIntegrationError };

export function parseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    const v = JSON.parse(raw);
    return (v ?? fallback) as T;
  } catch {
    return fallback;
  }
}

export function sha256(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

export function randomToken(bytes = 32): string {
  return crypto.randomBytes(bytes).toString('base64url');
}

export function pkcePair(): { verifier: string; challenge: string } {
  const verifier = randomToken(48);
  const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
  return { verifier, challenge };
}

export function timingSafeEqualHex(a: string, b: string): boolean {
  const ab = Buffer.from(a, 'hex');
  const bb = Buffer.from(b, 'hex');
  return ab.length === bb.length && ab.length > 0 && crypto.timingSafeEqual(ab, bb);
}

export function maskEmail(email: string): string {
  const [user, domain] = String(email || '').split('@');
  if (!domain) return maskSecret(email);
  return `${user.slice(0, 2)}${'•'.repeat(Math.max(1, Math.min(6, user.length - 2)))}@${domain}`;
}

export function maskPhone(phone: string): string {
  const d = String(phone || '').replace(/\D/g, '');
  if (d.length < 6) return '••••';
  return `+${d.slice(0, 2)}••••••${d.slice(-4)}`;
}

/** Removes keys that look like secrets from objects written to logs and audit records. */
export function redact(value: unknown, depth = 0): unknown {
  if (depth > 6) return '[…]';
  if (Array.isArray(value)) return value.slice(0, 50).map((v) => redact(v, depth + 1));
  if (!value || typeof value !== 'object') return value;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (/secret|token|password|authorization|api[-_]?key|credential|cookie|verifier/i.test(k)) out[k] = v ? '[REDACTED]' : v;
    else out[k] = redact(v, depth + 1);
  }
  return out;
}

export function today(): string {
  return new Date().toISOString().slice(0, 10);
}

export function monthStart(): string {
  return `${new Date().toISOString().slice(0, 7)}-01`;
}

export const API_PUBLIC_URL = (): string =>
  (process.env.API_PUBLIC_URL || `http://localhost:${process.env.APP_PORT || 4000}/${process.env.API_PREFIX || 'api'}/v1`).replace(/\/+$/, '');

export const WEB_URL = (): string => (process.env.APP_WEB_URL || 'http://localhost:3000').replace(/\/+$/, '');

export interface HubActor {
  userId: string | null;
  label: string;
  ip?: string | null;
}

/** Error with a stable code for RFC 7807 responses. */
export function hubError(code: string, message: string, extra: Record<string, unknown> = {}) {
  return { code, message, ...extra };
}

/** Field messages in the platform's error format, which the error filter passes through to clients. */
export function fieldIssues(fields: Record<string, string>): Array<{ field: string; message: string }> {
  return Object.entries(fields).map(([field, message]) => ({ field, message }));
}
