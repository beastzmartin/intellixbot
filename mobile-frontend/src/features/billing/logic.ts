/** Pure billing display rules (unit-tested). Amounts come from the server in minor units. */

import type {Tone} from '../account/ui';

/** Formats minor units with the currency's own decimals; never converts currencies. */
export function formatMinor(amountMinor: number | null | undefined, currency: string | null | undefined, locale?: string): string {
  if (amountMinor == null || !Number.isFinite(amountMinor)) {
    return '—';
  }
  const code = typeof currency === 'string' && /^[A-Z]{3}$/.test(currency) ? currency : 'INR';
  let digits = 2;
  try {
    digits = new Intl.NumberFormat('en', {style: 'currency', currency: code}).resolvedOptions().maximumFractionDigits ?? 2;
  } catch {
    digits = 2;
  }
  const value = amountMinor / Math.pow(10, digits);
  try {
    return new Intl.NumberFormat(locale, {style: 'currency', currency: code}).format(value);
  } catch {
    return `${code} ${value.toFixed(digits)}`;
  }
}

const STATUS: Record<string, {label: string; tone: Tone}> = {
  ACTIVE: {label: 'Active', tone: 'success'},
  TRIAL: {label: 'Trial', tone: 'neutral'},
  COMPLIMENTARY: {label: 'Complimentary', tone: 'success'},
  PENDING_PAYMENT: {label: 'Waiting for payment', tone: 'warning'},
  PAST_DUE: {label: 'Payment overdue', tone: 'danger'},
  GRACE_PERIOD: {label: 'Grace period', tone: 'warning'},
  EXPIRED: {label: 'Expired', tone: 'danger'},
  SUSPENDED: {label: 'Suspended', tone: 'danger'},
  CANCELLED: {label: 'Cancelled', tone: 'danger'},
  PAID: {label: 'Paid', tone: 'success'},
  OPEN: {label: 'Waiting for payment', tone: 'warning'},
  VOID: {label: 'Void', tone: 'neutral'},
  REFUNDED: {label: 'Refunded', tone: 'neutral'},
  PENDING: {label: 'Pending', tone: 'warning'},
  UNDER_REVIEW: {label: 'Waiting for review', tone: 'warning'},
  SUCCEEDED: {label: 'Paid', tone: 'success'},
  FAILED: {label: 'Failed', tone: 'danger'},
};

export function statusOf(code: string | null | undefined): {label: string; tone: Tone} {
  const c = (code ?? '').toUpperCase();
  return STATUS[c] ?? {label: c ? c.charAt(0) + c.slice(1).toLowerCase().replace(/_/g, ' ') : 'Unknown', tone: 'neutral'};
}

export function limitLine(used: number, limit: number | null): string {
  return limit == null ? `${used} used · no limit` : `${used} of ${limit} used`;
}

export function seatsLine(assigned: number, seats: number): string {
  const free = Math.max(0, seats - assigned);
  return `${assigned} of ${seats} seats assigned · ${free} free`;
}

export function dateOnly(iso: string | null | undefined): string {
  if (!iso) {
    return '—';
  }
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleDateString();
}

/** One line telling the person what happens next with the subscription. */
export function renewalLine(s: {status: string; currentPeriodEnd?: string | null | undefined; trialDaysLeft?: number | null | undefined; graceEndsAt?: string | null | undefined; cancelAtPeriodEnd?: boolean | undefined}): string | null {
  const st = s.status.toUpperCase();
  if (st === 'TRIAL' && s.trialDaysLeft != null) {
    return `Trial ends in ${s.trialDaysLeft} day${s.trialDaysLeft === 1 ? '' : 's'}`;
  }
  if (st === 'GRACE_PERIOD' && s.graceEndsAt) {
    return `Grace period until ${dateOnly(s.graceEndsAt)}`;
  }
  if (s.cancelAtPeriodEnd && s.currentPeriodEnd) {
    return `Ends on ${dateOnly(s.currentPeriodEnd)}`;
  }
  if (s.currentPeriodEnd && (st === 'ACTIVE' || st === 'PAST_DUE')) {
    return `Renews on ${dateOnly(s.currentPeriodEnd)}`;
  }
  return null;
}
