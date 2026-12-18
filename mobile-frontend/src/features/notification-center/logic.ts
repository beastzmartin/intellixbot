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

// ---------------------------------------------------------------- Delivery center (Mobile Part 14)

export const CHANNEL_LABEL: Record<string, string> = {
  IN_APP: 'In-app',
  MOBILE_PUSH: 'Mobile push',
  WEB_PUSH: 'Web push',
  EMAIL: 'Email',
  WHATSAPP: 'WhatsApp',
};
export const channelLabel = (c: string): string => CHANNEL_LABEL[c] ?? c;

/**
 * What a delivery status may claim. "Delivered" and "Read" only when the provider reported it; a provider
 * accepting a message is not delivery (B21).
 */
export function deliveryStatusView(status: string): {label: string; tone: 'success' | 'danger' | 'warning' | 'neutral'} {
  switch (status) {
    case 'DELIVERED':
      return {label: 'Delivered (provider confirmed)', tone: 'success'};
    case 'READ':
      return {label: 'Read (provider confirmed)', tone: 'success'};
    case 'ACCEPTED':
    case 'SENT':
      return {label: 'Sent · not confirmed', tone: 'neutral'};
    case 'PENDING':
    case 'SCHEDULED':
      return {label: status === 'SCHEDULED' ? 'Scheduled' : 'Queued', tone: 'neutral'};
    case 'PROCESSING':
      return {label: 'Sending', tone: 'neutral'};
    case 'RETRYING':
      return {label: 'Retrying', tone: 'warning'};
    case 'FAILED':
    case 'EXPIRED':
      return {label: status === 'EXPIRED' ? 'Expired' : 'Failed', tone: 'danger'};
    case 'UNKNOWN_OUTCOME':
      return {label: 'Outcome unknown', tone: 'warning'};
    case 'SUPPRESSED':
      return {label: 'Not sent (rules or preferences)', tone: 'neutral'};
    case 'CANCELLED':
      return {label: 'Cancelled', tone: 'neutral'};
    default:
      return {label: status.charAt(0) + status.slice(1).toLowerCase().replace(/_/g, ' '), tone: 'neutral'};
  }
}

export const DELIVERY_STATUS_FILTERS: ReadonlyArray<{value: string | null; label: string}> = [
  {value: null, label: 'All'},
  {value: 'FAILED', label: 'Failed'},
  {value: 'UNKNOWN_OUTCOME', label: 'Unknown'},
  {value: 'RETRYING', label: 'Retrying'},
  {value: 'PENDING', label: 'Queued'},
  {value: 'SENT', label: 'Sent'},
  {value: 'DELIVERED', label: 'Delivered'},
  {value: 'SUPPRESSED', label: 'Not sent'},
];

export const DELIVERY_CHANNEL_FILTERS: ReadonlyArray<{value: string | null; label: string}> = [
  {value: null, label: 'All channels'},
  {value: 'IN_APP', label: 'In-app'},
  {value: 'MOBILE_PUSH', label: 'Mobile push'},
  {value: 'EMAIL', label: 'Email'},
  {value: 'WHATSAPP', label: 'WhatsApp'},
  {value: 'WEB_PUSH', label: 'Web push'},
];

export const DELIVERY_MODULE_FILTERS: ReadonlyArray<{value: string | null; label: string}> = [
  {value: null, label: 'All modules'},
  {value: 'task.', label: 'Tasks'},
  {value: 'project.', label: 'Projects'},
  {value: 'approval.', label: 'Approvals'},
  {value: 'attendance.', label: 'Attendance'},
  {value: 'leave.', label: 'Leave'},
  {value: 'payroll.', label: 'Payroll'},
  {value: 'automation.', label: 'Automations'},
  {value: 'billing.', label: 'Billing'},
];

/** "Showing x of total" from the server's total, never from the loaded rows alone (B25). */
export function pageSummary(loaded: number, total: number): string {
  return total === 0 ? 'No deliveries' : loaded >= total ? `${total} ${total === 1 ? 'delivery' : 'deliveries'}` : `Showing ${loaded} of ${total}`;
}

export interface AnalyticsTotals {
  readonly generated: number;
  readonly delivered: number;
  readonly sentUnconfirmed: number;
  readonly failed: number;
  readonly suppressed: number;
  readonly queued: number;
  /** Confirmed deliveries over messages that reached a final state; null with nothing final. */
  readonly confirmedRate: number | null;
}

/** Sums the server's daily series (it already covers the whole window). */
export function analyticsTotals(
  series: ReadonlyArray<{readonly date?: string; delivered: number; accepted: number; failed: number; suppressed: number; queued: number; other: number}>,
): AnalyticsTotals {
  const t = series.reduce(
    (a, p) => ({
      delivered: a.delivered + p.delivered,
      accepted: a.accepted + p.accepted,
      failed: a.failed + p.failed,
      suppressed: a.suppressed + p.suppressed,
      queued: a.queued + p.queued,
      other: a.other + p.other,
    }),
    {delivered: 0, accepted: 0, failed: 0, suppressed: 0, queued: 0, other: 0},
  );
  const finalCount = t.delivered + t.accepted + t.failed;
  return {
    generated: t.delivered + t.accepted + t.failed + t.suppressed + t.queued + t.other,
    delivered: t.delivered,
    sentUnconfirmed: t.accepted,
    failed: t.failed,
    suppressed: t.suppressed,
    queued: t.queued,
    confirmedRate: finalCount === 0 ? null : Math.round((t.delivered / finalCount) * 1000) / 10,
  };
}
