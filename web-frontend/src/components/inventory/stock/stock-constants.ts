import type {
  AdjustmentReasonCode,
  IssueReasonCode,
  PlaceableStockState,
  ReceiptReasonCode,
  StockState,
} from '@/lib/api/inventory-ops.api';
import type { PremiumTone } from '@/components/premium/kit';

export const TX_TYPE_META: Record<string, { label: string; tone: PremiumTone }> = {
  OPENING: { label: 'Opening balance', tone: 'info' },
  RECEIPT: { label: 'Receipt', tone: 'success' },
  ISSUE: { label: 'Issue', tone: 'primary' },
  ADJUSTMENT: { label: 'Adjustment', tone: 'warning' },
  CONDITION_CHANGE: { label: 'Condition change', tone: 'neutral' },
  RETURN: { label: 'Return', tone: 'info' },
  TRANSFER_DISPATCH: { label: 'Transfer dispatch', tone: 'primary' },
  TRANSFER_RECEIPT: { label: 'Transfer receipt', tone: 'success' },
  TRANSFER_RETURN: { label: 'Transfer return', tone: 'warning' },
  REVERSAL: { label: 'Reversal', tone: 'danger' },
};

export const MOVEMENT_TYPE_LABEL: Record<string, string> = {
  OPENING: 'Opening',
  RECEIPT: 'Receipt',
  ISSUE: 'Issue',
  ADJUSTMENT_IN: 'Adjustment (+)',
  ADJUSTMENT_OUT: 'Adjustment (−)',
  CONDITION_OUT: 'State out',
  CONDITION_IN: 'State in',
  RETURN: 'Return',
  REVERSAL: 'Reversal',
  TRANSFER_OUT: 'Transfer out',
  TRANSIT_IN: 'In-transit in',
  TRANSIT_OUT: 'In-transit out',
  TRANSFER_IN: 'Transfer in',
  TRANSFER_RETURN_IN: 'Return to source',
};

export const STOCK_STATE_META: Record<StockState, { label: string; tone: PremiumTone }> = {
  AVAILABLE: { label: 'Available', tone: 'success' },
  PENDING_INSPECTION: { label: 'Pending inspection', tone: 'info' },
  QUARANTINED: { label: 'Quarantined', tone: 'warning' },
  DAMAGED: { label: 'Damaged', tone: 'danger' },
  IN_TRANSIT: { label: 'In transit', tone: 'primary' },
};

export const PLACEABLE_STATE_OPTIONS: Array<{ value: PlaceableStockState; label: string }> = [
  { value: 'AVAILABLE', label: 'Available (usable)' },
  { value: 'PENDING_INSPECTION', label: 'Pending inspection' },
  { value: 'QUARANTINED', label: 'Quarantined' },
  { value: 'DAMAGED', label: 'Damaged' },
];

export const RECEIPT_REASON_LABELS: Record<ReceiptReasonCode, string> = {
  MANUAL_RECEIPT: 'Manual receipt',
  EXTERNAL_SUPPLY: 'External supply / vendor',
  MIGRATION: 'System migration',
  EXTERNAL_RETURN: 'External return',
  OTHER: 'Other',
};

export const ISSUE_REASON_LABELS: Record<IssueReasonCode, string> = {
  OPERATIONAL_USE: 'Operational use',
  EXTERNAL_DISPATCH: 'External dispatch',
  CONSUMPTION: 'Consumption',
  SAMPLE: 'Sample',
  AUTHORIZED_REMOVAL: 'Authorized removal',
  OTHER: 'Other',
};

export const ADJUSTMENT_REASON_LABELS: Record<AdjustmentReasonCode, string> = {
  COUNT_DISCREPANCY: 'Cycle count discrepancy',
  DATA_ENTRY_CORRECTION: 'Data entry correction',
  FOUND_STOCK: 'Found stock',
  DAMAGE: 'Damage (wastage)',
  SPOILAGE: 'Spoilage (wastage)',
  EXPIRED_DISPOSAL: 'Expired disposal (wastage)',
  BREAKAGE: 'Breakage (wastage)',
  LOSS: 'Loss',
  THEFT_REVIEW: 'Theft / shrinkage review',
  WASTAGE: 'Wastage',
  DISPOSAL: 'Disposal',
  ADMIN_CORRECTION: 'Admin correction',
  OTHER: 'Other',
};

export const TRANSFER_STATUS_META: Record<string, { label: string; tone: PremiumTone }> = {
  READY: { label: 'Ready to dispatch', tone: 'neutral' },
  DISPATCHED: { label: 'Dispatched (in transit)', tone: 'info' },
  PARTIALLY_DISPATCHED: { label: 'Partly dispatched', tone: 'info' },
  PARTIALLY_RECEIVED: { label: 'Partly received', tone: 'warning' },
  RECEIVED: { label: 'Received', tone: 'success' },
  CLOSED: { label: 'Closed', tone: 'neutral' },
  CANCELLED: { label: 'Cancelled', tone: 'danger' },
};

export const RESERVATION_STATUS_META: Record<string, { label: string; tone: PremiumTone }> = {
  ACTIVE: { label: 'Active hold', tone: 'primary' },
  PARTIALLY_FULFILLED: { label: 'Partly fulfilled', tone: 'info' },
  FULFILLED: { label: 'Fulfilled', tone: 'success' },
  RELEASED: { label: 'Released', tone: 'neutral' },
  EXPIRED: { label: 'Expired', tone: 'warning' },
  CANCELLED: { label: 'Cancelled', tone: 'danger' },
};

export const REVERSIBLE_TRANSACTION_TYPES = new Set([
  'OPENING',
  'RECEIPT',
  'ISSUE',
  'ADJUSTMENT',
  'CONDITION_CHANGE',
  'RETURN',
]);

export function txMeta(type: string) {
  return TX_TYPE_META[type] || { label: type.replace(/_/g, ' ').toLowerCase(), tone: 'neutral' as const };
}

export function stateMeta(state: string) {
  return STOCK_STATE_META[state as StockState] || { label: state.replace(/_/g, ' ').toLowerCase(), tone: 'neutral' as const };
}

export function extractStockError(err: unknown, fallback = 'Operation could not be completed.'): {
  message: string;
  code?: string;
  stock?: Record<string, string>;
} {
  const e = err as {
    detail?: string;
    message?: string;
    code?: string;
    data?: { error?: { code?: string; message?: string; stock?: Record<string, string> } };
    body?: { error?: { code?: string; message?: string; stock?: Record<string, string> } };
    problem?: { code?: string; stock?: Record<string, string>; detail?: string };
  };
  const nested = (e?.problem || e?.body?.error || e?.data?.error) as
    | { code?: string; message?: string; detail?: string; stock?: Record<string, string> }
    | undefined;
  const code = e?.code || nested?.code;
  const stock = nested?.stock;
  const raw = e?.detail || nested?.detail || nested?.message || e?.message || fallback;
  return { message: raw, code, stock };
}

export function validatePositiveDecimalInput(
  raw: string,
  opts: { allowZero?: boolean; maxDecimals?: number; label?: string } = {},
): string | null {
  const label = opts.label || 'Quantity';
  const trimmed = raw.trim();
  if (!trimmed) return `${label} is required.`;
  if (!/^\d+(?:\.\d+)?$/.test(trimmed)) {
    return `${label} must be a valid decimal number without exponents or signs.`;
  }
  const num = Number(trimmed);
  if (!Number.isFinite(num)) return `${label} is invalid.`;
  if (!opts.allowZero && num <= 0) return `${label} must be greater than zero.`;
  if (opts.allowZero && num < 0) return `${label} cannot be negative.`;
  const [, frac = ''] = trimmed.split('.');
  if (typeof opts.maxDecimals === 'number' && frac.length > opts.maxDecimals) {
    return opts.maxDecimals === 0
      ? `${label} for this unit must be a whole number.`
      : `${label} allows at most ${opts.maxDecimals} decimal place(s).`;
  }
  return null;
}

export function filterValidTransferLocations<T extends { id: string; isStockHolding: boolean; status?: string }>(
  locations: T[],
  excludeId?: string,
): T[] {
  return locations.filter((l) => l.isStockHolding && l.status !== 'ARCHIVED' && (!excludeId || l.id !== excludeId));
}
