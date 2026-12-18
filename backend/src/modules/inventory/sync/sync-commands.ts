/**
 * Master Prompt 05 — server-driven offline capability registry and the allowlist of commands the
 * sync gateway will accept. Anything not listed here cannot be replayed from a device.
 *
 * Categories:
 *  CACHED_READ    — may be shown from a device cache, marked with its age; never treated as current.
 *  LOCAL_DRAFT    — may be prepared offline; sent later through the normal online screens.
 *  QUEUED_COMMAND — may be queued offline and sent through the sync gateway; fully re-validated then.
 *  ONLINE_ONLY    — needs a live connection; the device must not queue it.
 */
export const SYNC_POLICY_VERSION = 1;
export const SYNC_SUPPORTED_SCHEMA_VERSIONS = [1];
export const SYNC_MAX_BATCH = 25;
/** Longest time a device may keep showing cached workspace data without reaching the server. */
export const OFFLINE_ACCESS_MAX_HOURS = 72;
/** A capture time this far in the future (device clock ahead) is refused. */
export const CLOCK_SKEW_FUTURE_MINUTES = 10;
/** A capture older than this is refused as stale. */
export const OBSERVATION_MAX_AGE_DAYS = 30;

export const SYNC_COMMAND_TYPES = ['MATERIAL_REQUEST_CREATE', 'MATERIAL_HANDOVER_ACKNOWLEDGE', 'MATERIAL_CONSUME'] as const;
export type SyncCommandType = (typeof SYNC_COMMAND_TYPES)[number];

export type OfflineCategory = 'CACHED_READ' | 'LOCAL_DRAFT' | 'QUEUED_COMMAND' | 'ONLINE_ONLY';

export interface OfflineOperation {
  key: string;
  label: string;
  category: OfflineCategory;
  /** Present only when the operation exists in this build. Unbuilt areas are listed so clients know. */
  implemented: boolean;
  commandType?: SyncCommandType;
  permission?: string;
  feature?: string;
  note?: string;
}

export const OFFLINE_OPERATIONS: OfflineOperation[] = [
  { key: 'stock.view', label: 'View stock levels', category: 'CACHED_READ', implemented: true, permission: 'inventory.stock.read', feature: 'inventory_stock_ledger', note: 'Shown with the time it was last fetched. Never used to promise availability.' },
  { key: 'items.view', label: 'View items and codes', category: 'CACHED_READ', implemented: true, permission: 'inventory.read' },
  { key: 'custody.view', label: 'View materials I hold', category: 'CACHED_READ', implemented: true, permission: 'inventory.materials.use', feature: 'inventory_task_materials' },
  { key: 'material_request.create', label: 'Request materials', category: 'QUEUED_COMMAND', implemented: true, commandType: 'MATERIAL_REQUEST_CREATE', permission: 'inventory.materials.request', feature: 'inventory_task_materials', note: 'Created and optionally submitted for approval when the device reconnects. Approval rules are those in force at that moment.' },
  { key: 'material_request.acknowledge', label: 'Confirm I received materials', category: 'QUEUED_COMMAND', implemented: true, commandType: 'MATERIAL_HANDOVER_ACKNOWLEDGE', permission: 'inventory.materials.use', feature: 'inventory_task_materials' },
  { key: 'material_request.consume', label: 'Record materials used or wasted', category: 'QUEUED_COMMAND', implemented: true, commandType: 'MATERIAL_CONSUME', permission: 'inventory.materials.use', feature: 'inventory_task_materials', note: 'Refused if the quantity is no longer in your custody when it reaches the server.' },
  { key: 'stock.receive', label: 'Receive stock', category: 'LOCAL_DRAFT', implemented: true, permission: 'inventory.stock.receive', feature: 'inventory_stock_ledger', note: 'Prepare offline; posting needs a connection.' },
  { key: 'stock.issue', label: 'Issue stock', category: 'LOCAL_DRAFT', implemented: true, permission: 'inventory.stock.issue', feature: 'inventory_stock_ledger', note: 'Prepare offline; posting needs a connection.' },
  { key: 'transfer.dispatch', label: 'Dispatch a transfer', category: 'ONLINE_ONLY', implemented: true, permission: 'inventory.transfers.dispatch', feature: 'inventory_transfers' },
  { key: 'transfer.receive', label: 'Receive a transfer', category: 'LOCAL_DRAFT', implemented: true, permission: 'inventory.transfers.receive', feature: 'inventory_transfers' },
  { key: 'stock.adjust', label: 'Adjust stock', category: 'ONLINE_ONLY', implemented: true, permission: 'inventory.stock.adjust', feature: 'inventory_stock_ledger' },
  { key: 'material_request.decide', label: 'Approve or reject requests', category: 'ONLINE_ONLY', implemented: true, permission: 'inventory.materials.approve', feature: 'inventory_task_materials' },
  { key: 'material_request.issue', label: 'Issue requested materials', category: 'ONLINE_ONLY', implemented: true, permission: 'inventory.materials.issue', feature: 'inventory_task_materials' },
  { key: 'stock.count', label: 'Stock count observations', category: 'QUEUED_COMMAND', implemented: false, note: 'Stock counts are not built yet (Master Prompt 02 gap).' },
  { key: 'asset.inspection', label: 'Asset inspections and meter readings', category: 'QUEUED_COMMAND', implemented: false, note: 'Assets are not built yet (Master Prompt 03 gap).' },
  { key: 'procurement.requisition', label: 'Purchase requisitions', category: 'LOCAL_DRAFT', implemented: false, note: 'Procurement is not built yet (Master Prompt 03 gap).' },
  { key: 'settings.change', label: 'Workspace, role and module changes', category: 'ONLINE_ONLY', implemented: true },
];

/** How a server error maps onto a sync outcome the device can act on. */
export type SyncState = 'ACCEPTED' | 'CONFLICT' | 'REJECTED';
export type SyncReturnState = SyncState | 'BLOCKED' | 'RETRY_LATER';

export function classifyError(status: number, code: string | undefined): { state: 'CONFLICT' | 'REJECTED' | 'RETRY_LATER'; outcome: string } {
  const c = code || '';
  if (status >= 500 || c === 'COMMAND_IN_PROGRESS') return { state: 'RETRY_LATER', outcome: 'SERVER_UNAVAILABLE' };
  if (status === 401) return { state: 'RETRY_LATER', outcome: 'SESSION_EXPIRED' };
  if (c === 'DUPLICATE_IDEMPOTENCY_KEY') return { state: 'REJECTED', outcome: 'PAYLOAD_MISMATCH' };
  if (['INSUFFICIENT_AVAILABLE_STOCK', 'RESERVATION_CONFLICT'].includes(c)) return { state: 'CONFLICT', outcome: 'STOCK_AVAILABILITY_CHANGED' };
  if (c === 'RESERVATION_EXPIRED') return { state: 'CONFLICT', outcome: 'RESERVATION_EXPIRED' };
  if (['INVALID_TRANSFER_STATE', 'INVENTORY_CONCURRENCY_CONFLICT'].includes(c)) return { state: 'CONFLICT', outcome: 'DOCUMENT_STATE_CHANGED' };
  if (['INVALID_ITEM', 'INVALID_STOCK_LOCATION'].includes(c)) return { state: 'CONFLICT', outcome: 'RESOURCE_UNAVAILABLE' };
  if (c === 'INVALID_UNIT_CONVERSION') return { state: 'CONFLICT', outcome: 'INVALID_UNIT_CONVERSION' };
  if (['MODULE_DISABLED', 'FEATURE_DISABLED', 'FEATURE_NOT_AVAILABLE', 'INVENTORY_DISABLED', 'NOT_IN_PLAN', 'WORKSPACE_SUSPENDED'].includes(c)) return { state: 'REJECTED', outcome: 'MODULE_DISABLED' };
  if (status === 403) return { state: 'REJECTED', outcome: 'PERMISSION_REVOKED' };
  if (status === 404) return { state: 'CONFLICT', outcome: 'RESOURCE_NOT_FOUND' };
  if (status === 409) return { state: 'CONFLICT', outcome: c || 'CONFLICT' };
  return { state: 'REJECTED', outcome: c || 'INVALID_PAYLOAD' };
}
