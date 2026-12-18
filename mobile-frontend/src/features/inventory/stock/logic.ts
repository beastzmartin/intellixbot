/** Stock posting rules mirrored from the backend for early feedback only; the server decides (B31). */

export type PostKind = 'receive' | 'issue' | 'adjust';

/** stock.constants.ts RECEIPT_REASONS / ISSUE_REASONS / ADJUSTMENT_REASONS. */
export const REASONS: Record<PostKind, ReadonlyArray<{code: string; label: string}>> = {
  receive: [
    {code: 'EXTERNAL_SUPPLY', label: 'From supplier'},
    {code: 'MANUAL_RECEIPT', label: 'Manual receipt'},
    {code: 'EXTERNAL_RETURN', label: 'Returned from outside'},
    {code: 'OTHER', label: 'Other'},
  ],
  issue: [
    {code: 'OPERATIONAL_USE', label: 'Operational use'},
    {code: 'CONSUMPTION', label: 'Consumed'},
    {code: 'EXTERNAL_DISPATCH', label: 'Dispatched'},
    {code: 'SAMPLE', label: 'Sample'},
    {code: 'AUTHORIZED_REMOVAL', label: 'Authorised removal'},
    {code: 'OTHER', label: 'Other'},
  ],
  adjust: [
    {code: 'COUNT_DISCREPANCY', label: 'Count difference'},
    {code: 'DAMAGE', label: 'Damage'},
    {code: 'LOSS', label: 'Loss'},
    {code: 'FOUND_STOCK', label: 'Found stock'},
    {code: 'EXPIRED_DISPOSAL', label: 'Expired'},
    {code: 'SPOILAGE', label: 'Spoilage'},
    {code: 'BREAKAGE', label: 'Breakage'},
    {code: 'DATA_ENTRY_CORRECTION', label: 'Entry correction'},
    {code: 'OTHER', label: 'Other'},
  ],
};

export const POST_TITLE: Record<PostKind, string> = {receive: 'Receive stock', issue: 'Issue stock', adjust: 'Adjust stock'};

/** Positive decimal with up to 6 places, as the server parses it (no floats, no exponent). */
export function validQuantity(text: string): string | null {
  const v = text.trim();
  if (!/^\d+(\.\d{1,6})?$/.test(v)) {
    return 'Enter a positive number, up to 6 decimals.';
  }
  return /^0+(\.0+)?$/.test(v) ? 'Quantity must be more than 0.' : null;
}

/** Unit cost: non-negative decimal up to 4 places, or empty (server decides whether cost is required). */
export function validCost(text: string): string | null {
  const v = text.trim();
  if (v === '') {
    return null;
  }
  return /^\d+(\.\d{1,4})?$/.test(v) ? null : 'Enter the unit cost as a number, up to 4 decimals.';
}

export const isZeroCost = (text: string): boolean => /^0+(\.0+)?$/.test(text.trim());

/** Plain message for inventory error codes (stock.errors.ts); the server detail is kept when more exact. */
export function stockErrorMessage(code: string | undefined, detail: string | undefined): string {
  const map: Record<string, string> = {
    INSUFFICIENT_AVAILABLE_STOCK: 'Not enough available stock at this location. Reserved and restricted stock cannot be issued.',
    LOCATION_ACCESS_DENIED: 'You do not have access to this location.',
    INVALID_STOCK_LOCATION: 'Stock cannot be held at this location.',
    INVALID_QUANTITY: 'That quantity is not valid for this item.',
    INVALID_UNIT_CONVERSION: 'That unit cannot be converted for this item.',
    TRACKING_NOT_AVAILABLE: 'This item needs batch or serial details, which are not available in this version.',
    VALUATION_POLICY_CONFLICT: 'This receipt needs a unit cost. Unknown cost is never recorded as zero.',
    ZERO_COST_NOT_CONFIRMED: 'Confirm that this stock is genuinely free to post a zero cost.',
    INVENTORY_CONCURRENCY_CONFLICT: 'Stock changed while you were posting. Check the balance and try again.',
    DUPLICATE_IDEMPOTENCY_KEY: 'This entry was already posted with different details. Start a new entry.',
    COMMAND_IN_PROGRESS: 'This entry is still being posted. Wait a moment, then check the movements.',
    INVENTORY_DISABLED: 'Inventory is switched off for this workspace.',
  };
  return (code != null ? map[code] : undefined) ?? detail ?? 'The server refused this entry.';
}

export const STOCK_STATUS_LABEL: Record<string, string> = {IN_STOCK: 'In stock', LOW: 'Low', OUT: 'Out of stock'};

export const MOVEMENT_LABEL: Record<string, string> = {
  OPENING: 'Opening balance',
  RECEIPT: 'Receipt',
  ISSUE: 'Issue',
  ADJUSTMENT: 'Adjustment',
  RETURN: 'Return',
  TRANSFER_DISPATCH: 'Transfer dispatched',
  TRANSFER_RECEIPT: 'Transfer received',
  TRANSFER_RETURN: 'Transfer returned',
  REVERSAL: 'Reversal',
  CONDITION_CHANGE: 'Condition change',
};
export const movementLabel = (t: string): string => MOVEMENT_LABEL[t] ?? t.charAt(0) + t.slice(1).toLowerCase().replace(/_/g, ' ');
