/**
 * Inventory Core Engine vocabulary (Master Prompt 02). See
 * docs/product/inventory/04_INVENTORY_ACCOUNTING_POLICY.md for the meaning of every state.
 */

export type StockState = 'AVAILABLE' | 'PENDING_INSPECTION' | 'QUARANTINED' | 'DAMAGED' | 'IN_TRANSIT';
export const STOCK_STATES: StockState[] = ['AVAILABLE', 'PENDING_INSPECTION', 'QUARANTINED', 'DAMAGED', 'IN_TRANSIT'];
/** States a user may place stock into directly (IN_TRANSIT is owned by transfers). */
export const PLACEABLE_STATES: StockState[] = ['AVAILABLE', 'PENDING_INSPECTION', 'QUARANTINED', 'DAMAGED'];
/** States that are physically present but not usable for issue or reservation. */
export const RESTRICTED_STATES: StockState[] = ['PENDING_INSPECTION', 'QUARANTINED', 'DAMAGED'];

/** Only company-owned stock is supported in this phase; the dimension exists for later phases. */
export type OwnershipType = 'COMPANY' | 'CONSIGNMENT' | 'CUSTOMER_OWNED' | 'RENTED';
export const SUPPORTED_OWNERSHIP: OwnershipType[] = ['COMPANY'];

export type TransactionType =
  | 'OPENING'
  | 'RECEIPT'
  | 'ISSUE'
  | 'RETURN'
  | 'ADJUSTMENT'
  | 'CONDITION_CHANGE'
  | 'TRANSFER_DISPATCH'
  | 'TRANSFER_RECEIPT'
  | 'TRANSFER_RETURN'
  | 'REVERSAL'
  | 'MATERIAL_ISSUE'
  | 'MATERIAL_HANDOVER'
  | 'MATERIAL_CONSUMPTION'
  | 'MATERIAL_RETURN';

export const REFERENCE_PREFIX: Record<TransactionType, string> = {
  OPENING: 'OPN',
  RECEIPT: 'RCV',
  ISSUE: 'ISS',
  RETURN: 'RET',
  ADJUSTMENT: 'ADJ',
  CONDITION_CHANGE: 'CND',
  TRANSFER_DISPATCH: 'TRD',
  TRANSFER_RECEIPT: 'TRR',
  TRANSFER_RETURN: 'TRB',
  REVERSAL: 'REV',
  MATERIAL_ISSUE: 'MIS',
  MATERIAL_HANDOVER: 'MHO',
  MATERIAL_CONSUMPTION: 'MCN',
  MATERIAL_RETURN: 'MRT',
};

/** Item classifications that hold physical stock. */
export const INBOUND_ALLOWED_CLASSIFICATIONS = ['STOCKABLE', 'CONSUMABLE', 'ASSET_TYPE'];

export const RECEIPT_REASONS = ['MANUAL_RECEIPT', 'EXTERNAL_SUPPLY', 'MIGRATION', 'EXTERNAL_RETURN', 'OTHER'] as const;
export const ISSUE_REASONS = ['OPERATIONAL_USE', 'EXTERNAL_DISPATCH', 'CONSUMPTION', 'SAMPLE', 'AUTHORIZED_REMOVAL', 'OTHER'] as const;
export const ADJUSTMENT_REASONS = [
  'COUNT_DISCREPANCY',
  'DATA_ENTRY_CORRECTION',
  'FOUND_STOCK',
  'DAMAGE',
  'SPOILAGE',
  'EXPIRED_DISPOSAL',
  'BREAKAGE',
  'LOSS',
  'THEFT_REVIEW',
  'WASTAGE',
  'DISPOSAL',
  'ADMIN_CORRECTION',
  'OTHER',
] as const;
/** Reasons reported as wastage/damage in cost-based wastage reporting. */
export const WASTAGE_REASONS = ['DAMAGE', 'SPOILAGE', 'EXPIRED_DISPOSAL', 'BREAKAGE', 'WASTAGE', 'DISPOSAL'];

export const POSTING_POLICY_VERSION = 1;

export interface BalanceKey {
  itemId: string;
  variantId: string | null;
  locationId: string;
  ownershipType: OwnershipType;
  stockState: StockState;
}

export function balanceKeyString(k: BalanceKey): string {
  return `${k.itemId}|${k.variantId ?? ''}|${k.locationId}|${k.ownershipType}|${k.stockState}`;
}

export function todayUtcDate(): string {
  return new Date().toISOString().slice(0, 10);
}

export function parseAllowedRoles(raw: string | null | undefined): string[] | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw);
    return Array.isArray(v) ? v.map(String) : null;
  } catch {
    return null;
  }
}

export const STOCK_FEATURE = 'inventory_stock_ledger';
export const RESERVATIONS_FEATURE = 'inventory_reservations';
export const TRANSFERS_FEATURE = 'inventory_transfers';
export const TASK_MATERIALS_FEATURE = 'inventory_task_materials';
export const TASK_REQUIREMENTS_FEATURE = 'inventory_task_requirements';
/** Location type of an employee custody location (never usable by ordinary stock commands). */
export const CUSTODY_LOCATION_TYPE = 'CUSTODY';
