/**
 * Pure helpers for the inventory screens and the offline replay (unit-tested in
 * tests/unit/inventory-offline.test.ts).
 */

import type {OutboxItemStatus} from '../../infrastructure/offline/outboxQueue';
import type {SyncHandlerOutcome} from '../../infrastructure/offline/syncEngine';

import type {SyncResult} from './schemas';

/** Maps the gateway's per-command answer onto the shared sync engine outcomes. */
export function outcomeFromSyncResult(r: SyncResult): SyncHandlerOutcome {
  switch (r.state) {
    case 'ACCEPTED':
      return {outcome: 'succeeded'};
    case 'CONFLICT':
      return {outcome: 'conflict', code: r.outcomeCode ?? 'CONFLICT', message: r.message ?? 'The server state changed; review before sending again.'};
    case 'REJECTED':
      return {outcome: 'failed', code: r.outcomeCode ?? 'REJECTED', message: r.message ?? 'The server refused this entry.'};
    case 'BLOCKED':
      return r.retryable
        ? {outcome: 'retry_later', code: r.outcomeCode ?? 'BLOCKED', message: r.message ?? 'Waiting for an earlier entry.'}
        : {outcome: 'failed', code: r.outcomeCode ?? 'BLOCKED', message: r.message ?? 'An earlier entry it depends on was refused.'};
    case 'RETRY_LATER':
      return r.outcomeCode === 'SESSION_EXPIRED'
        ? {outcome: 'reauth_required', message: 'Sign in again to send this entry.'}
        : {outcome: 'retry_later', code: r.outcomeCode ?? 'RETRY_LATER', message: r.message ?? 'The server is busy; it will be sent again.'};
  }
}

/** What the person sees for a queued entry. Never says "done" for something the server has not accepted. */
export function queueStatusLabel(status: OutboxItemStatus): {label: string; semantic: 'info' | 'warning' | 'danger' | 'neutral'} {
  switch (status) {
    case 'queued':
      return {label: 'Waiting to send', semantic: 'neutral'};
    case 'syncing':
      return {label: 'Sending…', semantic: 'info'};
    case 'conflict':
      return {label: 'Needs your review', semantic: 'warning'};
    case 'failed':
      return {label: 'Refused by the server', semantic: 'danger'};
    case 'auth_required':
      return {label: 'Sign in again to send', semantic: 'warning'};
    case 'expired':
      return {label: 'Too old to send', semantic: 'danger'};
  }
}

/**
 * Plain positive decimal in the item's base unit, as the server expects (no exponent, no grouping,
 * at most 10 decimals). Kept as text: no floating-point conversion.
 */
export function isValidQuantity(text: string): boolean {
  const t = text.trim();
  return /^\d{1,12}(\.\d{1,10})?$/.test(t) && !/^0+(\.0+)?$/.test(t);
}

/**
 * Suppresses repeated camera detections of the same code inside a short window, so one code held in
 * front of the camera is one scan. A different code, or the same code after the window, passes.
 */
export function createScanDebouncer(windowMs = 2500, now: () => number = Date.now): (code: string) => boolean {
  let last: {code: string; at: number} | null = null;
  return (code: string) => {
    const t = now();
    if (last != null && last.code === code && t - last.at < windowMs) {
      return false;
    }
    last = {code, at: t};
    return true;
  };
}

/** Display-only grouping of a decimal string (Indian style); never parsed back. */
export function formatQty(v: string | null | undefined): string {
  if (v == null || v === '') {
    return '—';
  }
  const m = /^(-?)(\d+)(\.\d+)?$/.exec(v);
  if (!m) {
    return v;
  }
  const int = m[2] ?? '';
  const last3 = int.slice(-3);
  const rest = int.slice(0, -3);
  const grouped = rest ? `${rest.replace(/\B(?=(\d{2})+(?!\d))/g, ',')},${last3}` : last3;
  return `${m[1]}${grouped}${m[3] ?? ''}`;
}

/** Whether a decimal string is greater than zero (string-only check, no float conversion). */
export function isPositive(v: string | null | undefined): boolean {
  return v != null && /^\d+(\.\d+)?$/.test(v) && !/^0+(\.0+)?$/.test(v);
}
