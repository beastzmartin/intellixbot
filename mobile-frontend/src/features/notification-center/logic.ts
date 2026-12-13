/** Pure helpers for the mobile Notification Command Center (DEC-351). */

import type {ChannelModes, Overview, RoutePlan, SenderMode} from './schemas';

export const SENDER_LABEL: Record<SenderMode, string> = {
  INTELLIX_OFFICIAL: 'Intellix.Bot official',
  WORKSPACE_OWN: 'Your own account only',
  WORKSPACE_OWN_WITH_OFFICIAL_FALLBACK: 'Your account, official as fallback',
};

/** Integer minor units to a display string; never used for arithmetic. */
export function formatMoney(minor: number | null | undefined, currency: string | null | undefined): string {
  if (minor == null) {
    return '—';
  }
  const c = currency ?? 'INR';
  try {
    return new Intl.NumberFormat(undefined, {style: 'currency', currency: c}).format(minor / 100);
  } catch {
    return `${c} ${(minor / 100).toFixed(2)}`;
  }
}

/** "250" or "250.5" to minor units without floating-point drift; null when not a valid amount. */
export function parseAmount(text: string): number | null {
  const t = text.trim();
  if (!/^\d{1,9}(\.\d{0,2})?$/.test(t)) {
    return null;
  }
  const [whole = '0', frac = ''] = t.split('.');
  return Number(whole) * 100 + Number(`${frac}00`.slice(0, 2));
}

export function routeLabel(r: RoutePlan | null): {tone: 'success' | 'danger' | 'neutral'; label: string} {
  if (r == null) {
    return {tone: 'neutral', label: 'Unknown'};
  }
  if (r.primary === 'NONE') {
    return {tone: 'danger', label: 'No sender available'};
  }
  return {tone: 'success', label: r.modeSource === 'DERIVED' ? `${SENDER_LABEL[r.mode]} (not chosen yet)` : SENDER_LABEL[r.mode]};
}

/** True when choosing this mode can make the wallet pay (an active official price). */
export function modeMayCharge(modes: ChannelModes, mode: SenderMode): boolean {
  return mode !== 'WORKSPACE_OWN' && modes.officialRate != null;
}

/** What the person may see on this screen; the server decides, this only hides empty sections. */
export function visibleSections(o: Overview): {wallet: boolean; senders: boolean; health: boolean; failures: boolean} {
  return {
    wallet: o.financial != null,
    senders: o.access.notifications || o.access.integrations,
    health: o.channels != null,
    failures: o.access.logs,
  };
}

/** Critical items first; the mobile screen shows at most five. */
export function topActions(o: Overview, limit = 5): Overview['actions'] {
  const rank = {critical: 0, warning: 1, info: 2} as const;
  return [...o.actions].sort((a, b) => rank[a.severity] - rank[b.severity]).slice(0, limit);
}
