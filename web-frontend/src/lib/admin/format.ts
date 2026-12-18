export function money(minor: number | null | undefined, currency = 'INR'): string {
  if (minor === null || minor === undefined) return '—';
  try {
    return new Intl.NumberFormat(undefined, { style: 'currency', currency }).format(minor / 100);
  } catch {
    return `${currency} ${(minor / 100).toFixed(2)}`;
  }
}

export function moneyMap(m: Record<string, number> | null | undefined): string {
  const e = Object.entries(m || {}).filter(([, v]) => v !== 0);
  return e.length ? e.map(([c, v]) => money(v, c)).join(' + ') : '0';
}

export const num = (n: number | null | undefined): string =>
  n === null || n === undefined ? '—' : new Intl.NumberFormat().format(n);

export function bytes(n: number | null | undefined): string {
  if (n === null || n === undefined) return '—';
  const u = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0;
  let v = n;
  while (v >= 1024 && i < u.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v >= 10 || i === 0 ? Math.round(v) : v.toFixed(1)} ${u[i]}`;
}

export const day = (d: string | null | undefined): string => (d ? new Date(d).toLocaleDateString() : '—');
export const when = (d: string | null | undefined): string => (d ? new Date(d).toLocaleString() : '—');
export const limitText = (n: number | null | undefined): string =>
  n === null || n === undefined || n >= 1_000_000 ? 'Unlimited' : num(n);

/** GRACE_PERIOD -> Grace period */
export const label = (s: string | null | undefined): string =>
  !s ? '—' : s.charAt(0).toUpperCase() + s.slice(1).toLowerCase().replace(/[_.]/g, ' ');

export type Tone = 'success' | 'warning' | 'destructive' | 'secondary' | 'default';
const TONES: Record<string, Tone> = {
  ACTIVE: 'success', SUCCEEDED: 'success', PAID: 'success', PUBLISHED: 'success', APPROVED: 'success', SENT: 'success',
  CONNECTED: 'success', SUCCESS: 'success', HEALTHY: 'success', MATCHING: 'success', VERIFIED: 'success', OK: 'success',
  DEGRADED: 'warning', BEHIND: 'warning', UNMANAGED: 'warning', STALE: 'warning', NOT_RUN: 'warning',
  OFFLINE: 'destructive', DIVERGED: 'destructive', AHEAD: 'destructive', UNAVAILABLE: 'destructive',
  UNKNOWN: 'secondary', NOT_CONFIGURED: 'secondary',
  ACCEPTED: 'success', RESOLVED: 'success', ON: 'success', up: 'success', COMPLIMENTARY: 'default', TRIAL: 'default',
  CONFIGURED: 'default', DISABLED: 'secondary',
  PENDING: 'warning', PENDING_PAYMENT: 'warning', PAST_DUE: 'warning', GRACE_PERIOD: 'warning', PENDING_ACTIVATION: 'warning',
  WAITING_CUSTOMER: 'warning', REQUESTED: 'warning', RULES: 'warning', MAINTENANCE: 'warning', HIGH: 'warning', PARTIALLY_REFUNDED: 'warning',
  CONFIGURATION_ERROR: 'warning', SCHEDULED: 'warning', SENDING: 'warning', SKIPPED: 'secondary', OPEN: 'default', IN_PROGRESS: 'default',
  SUSPENDED: 'destructive', EXPIRED: 'destructive', FAILED: 'destructive', DEAD_LETTER: 'destructive', OFF: 'destructive', down: 'destructive',
  URGENT: 'destructive', BLOCKED: 'destructive', REJECTED: 'destructive', REVOKED: 'destructive', DENIED: 'destructive', REVERSED: 'destructive',
};
export const toneOf = (s: string | null | undefined): Tone => TONES[s || ''] || 'secondary';

/** "12.50" -> 1250. Null when empty, NaN when not a valid amount. */
export function toMinor(text: string): number | null {
  const t = text.trim();
  if (!t) return null;
  return /^\d+(\.\d{1,2})?$/.test(t) ? Math.round(Number(t) * 100) : NaN;
}
export const fromMinor = (n: number | null | undefined): string =>
  n === null || n === undefined ? '' : (n / 100).toFixed(n % 100 ? 2 : 0);

export function queryString(q: Record<string, string | number | undefined | null>): string {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(q)) if (v !== undefined && v !== null && v !== '') p.set(k, String(v));
  const s = p.toString();
  return s ? `?${s}` : '';
}
