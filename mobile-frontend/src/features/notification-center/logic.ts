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

const ERROR_TEXT: Record<string, string> = {
  NO_EMAIL_ADDRESS: 'No email address on file',
  NO_PHONE_NUMBER: 'No mobile number on file',
  RECIPIENT_INVALID: 'Address was rejected',
  RATE_LIMIT_EXCEEDED: 'Sending limit reached',
  ROUTING_UNAVAILABLE: 'No sender was available',
  IN_APP_CREATE_FAILED: 'Could not save the in-app notice',
  WEB_PUSH_FAILED: 'Push could not be delivered',
  RESOLVED_NOT_SENT: 'Closed without sending',
  CHANNEL_DISABLED_AT_DELIVERY: 'Channel was turned off',
  CHANNEL_EMERGENCY_DISABLED: 'Channel stopped by Intellix.Bot',
  INSUFFICIENT_BALANCE: 'Wallet could not cover it',
};

/** Plain words for a delivery error code; unknown codes become sentence case, never a raw constant. */
export function deliveryErrorLabel(code: string | null | undefined): string {
  if (!code) return 'Failed';
  const known = ERROR_TEXT[code];
  if (known) return known;
  const words = code.toLowerCase().replace(/_/g, ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** "billing.wallet_low_balance" -> "Wallet low balance": the last segment of an event key, in sentence case. */
export function eventLabel(eventKey: string): string {
  const last = eventKey.split('.').pop() ?? eventKey;
  const words = last.replace(/_/g, ' ').trim();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : eventKey;
}

/** Channel and masked address for a delivery row; placeholders for a missing address are not shown. */
export function deliveryDetail(channel: string, recipientMasked: string | null | undefined, createdAt: string): string {
  const parts = [channel.charAt(0) + channel.slice(1).toLowerCase()];
  if (recipientMasked && !['device-tokens', 'in-app-inbox', 'no-address'].includes(recipientMasked)) parts.push(recipientMasked);
  else if (channel !== 'IN_APP' && channel !== 'PUSH') parts.push('no address');
  parts.push(new Date(createdAt).toLocaleString());
  return parts.join(' · ');
}

/** Official sender state, same rule as the web: available only when switched on AND configured on the platform. */
export function officialStatus(o: {enabled: boolean; emergencyStopped: boolean; configured: boolean}): {tone: 'success' | 'danger' | 'neutral'; label: string} {
  if (o.emergencyStopped) return {tone: 'danger', label: 'Stopped by platform'};
  if (o.enabled && o.configured) return {tone: 'success', label: 'Available'};
  return {tone: 'neutral', label: 'Unavailable'};
}
