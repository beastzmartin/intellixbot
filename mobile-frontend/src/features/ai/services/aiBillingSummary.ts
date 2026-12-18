/**
 * Display rows for GET /workspaces/{id}/ai/billing. Figures come from the server only: nothing is priced,
 * estimated or defaulted here. A figure the server did not send is left out rather than shown as 0.
 */

import type {AiBillingLimit, WorkspaceAiBilling} from '../types';

export interface AiBillingRow {
  readonly label: string;
  readonly value: string;
}

const money = (amount: number, currency: 'INR' | 'USD'): string =>
  currency === 'INR' ? `₹${amount.toFixed(2)}` : `$${amount.toFixed(2)}`;

/** INR when the server gave it (the wallet's currency in India), otherwise USD. */
export function creditBalanceText(b: WorkspaceAiBilling | null | undefined): string | null {
  const c = b?.credits;
  if (c == null) {
    return null;
  }
  if (c.balanceInr != null) {
    return money(c.balanceInr, 'INR');
  }
  if (c.balanceUsd != null) {
    return money(c.balanceUsd, 'USD');
  }
  return null;
}

export function aiBillingRows(b: WorkspaceAiBilling | null | undefined): AiBillingRow[] {
  if (b == null) {
    return [];
  }
  const rows: AiBillingRow[] = [];
  const push = (label: string, value: string | null | undefined): void => {
    if (value != null && value !== '') {
      rows.push({label, value});
    }
  };
  push('Plan', b.plan?.name ?? null);
  push('Billing', b.billing?.unlimited === true ? 'Unlimited' : (b.billing?.modeLabel ?? b.billing?.mode ?? null));
  push('Credit balance', creditBalanceText(b));
  const m = b.thisMonth;
  if (m?.requests != null) {
    push('Requests this month', m.failed ? `${m.requests} (${m.failed} failed)` : String(m.requests));
  }
  if (m?.inputTokens != null || m?.outputTokens != null) {
    push('Tokens this month', `${(m?.inputTokens ?? 0).toLocaleString()} in · ${(m?.outputTokens ?? 0).toLocaleString()} out`);
  }
  if (m?.audioMinutes != null && m.audioMinutes > 0) {
    push('Audio this month', `${m.audioMinutes} min`);
  }
  if (m?.chargedInr != null) {
    push('Charged this month', money(m.chargedInr, 'INR'));
  } else if (m?.chargedUsd != null) {
    push('Charged this month', money(m.chargedUsd, 'USD'));
  }
  if (b.requestsRemaining != null) {
    push('Requests left', String(b.requestsRemaining));
  }
  if (b.voice?.remainingMinutes != null) {
    push('Voice minutes left', String(b.voice.remainingMinutes));
  }
  if (b.nextResetAt != null) {
    push('Limits reset', new Date(b.nextResetAt).toLocaleDateString([], {dateStyle: 'medium'}));
  }
  return rows;
}

export function limitText(l: AiBillingLimit): string {
  const used = l.used ?? 0;
  const parts = [l.limit != null ? `${used} of ${l.limit}` : `${used} used`];
  if (l.period) {
    parts.push(l.period.toLowerCase());
  }
  if (l.enforcement === 'BLOCK' && l.remaining === 0) {
    parts.push('reached');
  }
  return parts.join(' · ');
}

/** AI features the workspace cannot use right now, with the server's reason. */
export function unavailableFeatures(b: WorkspaceAiBilling | null | undefined): Array<{label: string; reason: string}> {
  const out: Array<{label: string; reason: string}> = [];
  for (const g of b?.features ?? []) {
    for (const f of g.features) {
      if (!f.available) {
        out.push({label: f.label, reason: f.reason ?? 'Not available.'});
      }
    }
  }
  return out;
}
