import { apiClient } from './client';

/**
 * Master Prompt 05 — web client for stock, material requests, the scanner, replenishment, industry
 * templates and the offline capability registry. Every quantity and amount is a decimal string from
 * the server; the web never does authoritative arithmetic on them.
 */

export type DecimalString = string;

export interface StockOverview {
  scope: 'ALL_LOCATIONS' | 'LOCATION' | 'AUTHORIZED_LOCATIONS';
  itemsInStock: number;
  outOfStockPositions: number;
  lowStockPositions: number;
  restrictedPositions: number;
  reservedPositions: number;
  transfersInTransit: number;
  openReservations: number;
  staleReservations: number;
  activity: Array<{ day: string; transactionType: string; count: number }>;
  ownedValueByCurrency?: Record<string, DecimalString>;
}

export interface StockRow {
  item: { id: string; name: string; itemCode: string; baseUom: string; categoryId: string | null };
  variant: { id: string; name: string } | null;
  location: { id: string; name: string; code: string };
  physical: DecimalString;
  usable: DecimalString;
  reserved: DecimalString;
  available: DecimalString;
  pendingInspection: DecimalString;
  quarantined: DecimalString;
  damaged: DecimalString;
  incomingInTransit: DecimalString;
  reorderPoint: DecimalString | null;
  status: 'OUT_OF_STOCK' | 'LOW_STOCK' | 'IN_STOCK';
  lastMovementAt: string | null;
  averageUnitCost?: DecimalString | null;
  estimatedValue?: DecimalString | null;
  currency?: string | null;
}

export interface StockPage {
  page: number;
  pageSize: number;
  total: number;
  quantitiesAre: string;
  items: StockRow[];
}

export interface ScanCandidate {
  kind: 'ITEM' | 'VARIANT' | 'LOCATION' | 'MATERIAL_REQUEST' | 'TRANSFER' | 'STOCK_TRANSACTION' | 'RESERVATION';
  id: string;
  itemId?: string;
  variantId?: string | null;
  name: string;
  code: string;
  status: string;
  matchedBy: string;
  restrictions: string[];
  availability?: { available: DecimalString; physical: DecimalString; uom: string; locations: Array<{ locationId: string; name: string; available: DecimalString }> } | null;
  actions: string[];
}

export type ScanContext = 'IDENTIFY' | 'RECEIVE' | 'ISSUE' | 'COUNT' | 'MATERIAL_REQUEST' | 'LOCATION_SELECT';

export interface ScanResult {
  status: 'RESOLVED' | 'AMBIGUOUS' | 'UNKNOWN' | 'INVALID' | 'EXTERNAL_URL';
  context: ScanContext;
  candidates: ScanCandidate[];
  reason?: string;
  host?: string | null;
  resolvedAt: string;
}

export interface MaterialRequestSummary {
  id: string;
  reference: string;
  status: string;
  approvalState: string;
  requesterId: string;
  taskId: string | null;
  projectId: string | null;
  priority: string;
  requiredDate: string | null;
  sourceLocationId: string;
  lineCount: number;
  linesAwaitingIssue: number;
  linesUnreconciled: number;
  createdAt: string;
}

export interface MaterialRequestLine {
  id: string;
  lineNo: number;
  item: { id: string; name?: string; itemCode?: string; baseUom?: string };
  variantId: string | null;
  requested: DecimalString;
  approved: DecimalString | null;
  reserved: DecimalString;
  issued: DecimalString;
  pendingHandover: DecimalString;
  acknowledged: DecimalString;
  handoverRejected: DecimalString;
  consumed: DecimalString;
  wasted: DecimalString;
  returned: DecimalString;
  inCustody: DecimalString;
  cancelled: DecimalString;
  outstandingToIssue: DecimalString;
  unreconciled: DecimalString;
  consumedCost?: DecimalString;
  wastedCost?: DecimalString;
  notes: string | null;
}

export interface MaterialRequestDetail extends Omit<MaterialRequestSummary, 'lineCount' | 'linesAwaitingIssue' | 'linesUnreconciled'> {
  approvalRequestId: string | null;
  revision: number;
  accountingModel: 'CUSTODY' | 'DIRECT';
  reason: string | null;
  notes: string | null;
  version: number;
  submittedAt: string | null;
  approvedAt: string | null;
  closedAt: string | null;
  reconciliation: unknown;
  lines: MaterialRequestLine[];
  events: Array<{ id: string; kind: string; lineId: string | null; quantity: DecimalString | null; actorId: string; notes: string | null; createdAt: string }>;
}

export interface ReplenishmentLine {
  item: { id: string; name: string; baseUom: string };
  variantId: string | null;
  location: { id: string; name: string };
  usable: DecimalString;
  reserved: DecimalString;
  free: DecimalString;
  openDemand: DecimalString;
  incomingInTransit: DecimalString;
  projected: DecimalString;
  target: DecimalString;
  targetSource: 'NONE' | 'REORDER_POINT';
  shortage: DecimalString;
  suggestedTransfers: Array<{ fromLocationId: string; fromLocationName: string; quantity: DecimalString }>;
  suggestedPurchase: { baseQuantity: DecimalString; purchaseUnits: DecimalString | null; purchaseUnit: string | null; excessOverNeed: DecimalString } | null;
  estimatedPurchaseValueAtAverageCost?: DecimalString;
  currency?: string;
  explanation: string;
}

export interface ReplenishmentPlan {
  generatedAt: string;
  method: string;
  basis: string;
  excluded: string[];
  lines: ReplenishmentLine[];
}

export interface TemplateSummary {
  key: string;
  version: string;
  name: string;
  industry: string;
  category: string;
  description: string;
  modules: string[];
  componentCounts: Record<string, number>;
  componentTotal: number;
  installed: { componentCount: number; version: string } | null;
  updateAvailable: boolean;
}

export interface TemplatePlanEntry {
  key: string;
  type: string;
  group?: string;
  name?: string;
  status: 'CREATE' | 'REUSE' | 'ALREADY_INSTALLED' | 'NEEDS_DECISION' | 'CONFLICT' | 'UNAVAILABLE' | 'BLOCKED' | 'SKIPPED';
  reason?: string;
  options?: string[];
  existingId?: string;
}

export interface TemplatePlan {
  template: { key: string; version: string; manifestHash: string };
  planHash: string;
  entries: TemplatePlanEntry[];
  totals: Record<string, number>;
  quota: Array<{ limitKey: string; adding: number; used: number; limit: number | null; exceeded: boolean }>;
  canInstall: boolean;
  unresolved: string[];
  recommendedFeatures: string[];
  unchanged: string;
}

export interface OfflineOperation {
  key: string;
  label: string;
  category: 'CACHED_READ' | 'LOCAL_DRAFT' | 'QUEUED_COMMAND' | 'ONLINE_ONLY';
  implemented: boolean;
  allowed: boolean;
  note?: string;
}

export interface OfflineCapabilities {
  policyVersion: number;
  supportedSchemaVersions: number[];
  maxBatchSize: number;
  offlineAccessMaxHours: number;
  serverTime: string;
  operations: OfflineOperation[];
}

const inv = (ws: string, p: string) => `/workspaces/${ws}/inventory/${p}`;
const qs = (params: Record<string, string | number | boolean | undefined | null>) => {
  const s = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== '') s.set(k, String(v));
  const out = s.toString();
  return out ? `?${out}` : '';
};
/** A fresh idempotency key per user action. Retrying the same action must reuse its key. */
export const newIdempotencyKey = (prefix = 'web') =>
  `${prefix}-${typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`}`;

export type StockState = 'AVAILABLE' | 'PENDING_INSPECTION' | 'QUARANTINED' | 'DAMAGED' | 'IN_TRANSIT';
export type PlaceableStockState = 'AVAILABLE' | 'PENDING_INSPECTION' | 'QUARANTINED' | 'DAMAGED';

export const STOCK_STATES: readonly StockState[] = [
  'AVAILABLE',
  'PENDING_INSPECTION',
  'QUARANTINED',
  'DAMAGED',
  'IN_TRANSIT',
] as const;

export const PLACEABLE_STATES: readonly PlaceableStockState[] = [
  'AVAILABLE',
  'PENDING_INSPECTION',
  'QUARANTINED',
  'DAMAGED',
] as const;

export const RESTRICTED_STATES: readonly PlaceableStockState[] = [
  'PENDING_INSPECTION',
  'QUARANTINED',
  'DAMAGED',
] as const;

export const RECEIPT_REASONS = [
  'MANUAL_RECEIPT',
  'EXTERNAL_SUPPLY',
  'MIGRATION',
  'EXTERNAL_RETURN',
  'OTHER',
] as const;
export type ReceiptReasonCode = (typeof RECEIPT_REASONS)[number];

export const ISSUE_REASONS = [
  'OPERATIONAL_USE',
  'EXTERNAL_DISPATCH',
  'CONSUMPTION',
  'SAMPLE',
  'AUTHORIZED_REMOVAL',
  'OTHER',
] as const;
export type IssueReasonCode = (typeof ISSUE_REASONS)[number];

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
export type AdjustmentReasonCode = (typeof ADJUSTMENT_REASONS)[number];

export const WASTAGE_REASONS: readonly AdjustmentReasonCode[] = [
  'DAMAGE',
  'SPOILAGE',
  'EXPIRED_DISPOSAL',
  'BREAKAGE',
  'WASTAGE',
  'DISPOSAL',
  'LOSS',
  'THEFT_REVIEW',
] as const;

export interface StockLineInput {
  itemId: string;
  variantId?: string;
  quantity: DecimalString;
  uomId?: string;
}

export interface CostedStockLineInput extends StockLineInput {
  unitCost?: DecimalString;
  zeroCostConfirmed?: boolean;
}

export interface OpeningStockInput {
  idempotencyKey: string;
  locationId: string;
  effectiveDate?: string;
  notes?: string;
  lines: CostedStockLineInput[];
}

export interface StockReceiptInput {
  idempotencyKey: string;
  locationId: string;
  reasonCode: ReceiptReasonCode;
  externalReference?: string;
  targetState?: PlaceableStockState;
  notes?: string;
  lines: CostedStockLineInput[];
}

export interface StockIssueInput {
  idempotencyKey: string;
  locationId: string;
  reasonCode: IssueReasonCode;
  recipientReference?: string;
  reservationId?: string;
  notes?: string;
  lines: StockLineInput[];
}

export interface StockAdjustmentInput {
  idempotencyKey: string;
  locationId: string;
  direction: 'INCREASE' | 'DECREASE';
  reasonCode: AdjustmentReasonCode;
  stockState?: PlaceableStockState;
  notes: string;
  lines: CostedStockLineInput[];
}

export interface StockConditionChangeInput {
  idempotencyKey: string;
  locationId: string;
  fromState: PlaceableStockState;
  toState: PlaceableStockState;
  reason: string;
  lines: StockLineInput[];
}

export interface StockReturnInput {
  idempotencyKey: string;
  sourceTransactionId: string;
  targetState?: PlaceableStockState;
  reason: string;
  lines: Array<{ sourceMovementId: string; quantity: DecimalString }>;
}

export interface StockTransactionMovement {
  id: string;
  lineNo: number;
  movementType: string;
  item: { id: string; name: string; itemCode: string; baseUom: string };
  variant: { id: string; name: string } | null;
  location: { id: string; name: string; code?: string | null };
  stockState: StockState;
  ownershipType: string;
  quantity: DecimalString;
  enteredQuantity: DecimalString | null;
  enteredUom: string | null;
  conversionFactor: DecimalString | null;
  sourceMovementId: string | null;
  reservationId: string | null;
  unitCost?: DecimalString | null;
  extendedCost?: DecimalString | null;
  currency?: string | null;
}

export interface StockTransactionDetail {
  id: string;
  reference: string;
  transactionType: string;
  status: string;
  postingSeq: string;
  effectiveDate: string;
  postedAt: string;
  actor: { id: string | null; name: string | null };
  reasonCode: string | null;
  reason: string | null;
  notes: string | null;
  externalReference: string | null;
  sourceTransaction: { id: string; reference: string } | null;
  reversalOf: string | null;
  reversedBy: { id: string; reference: string } | null;
  transferId: string | null;
  reservationId: string | null;
  correlationId: string | null;
  policyVersion: number;
  movements: StockTransactionMovement[];
  totalValue?: DecimalString;
  idempotentReplay?: boolean;
}

export interface StockMovementEntry {
  id: string;
  transactionId: string;
  reference: string;
  transactionType: string;
  movementType: string;
  postedAt: string;
  postingSeq: string;
  item: { id: string; name: string; itemCode: string; baseUom: string };
  variantId: string | null;
  location: { id: string; name: string };
  stockState: StockState;
  quantity: DecimalString;
  enteredQuantity: DecimalString | null;
  enteredUom: string | null;
  actor: { id: string | null; name: string | null };
  reasonCode: string | null;
  isReversal: boolean;
  unitCost?: DecimalString | null;
  extendedCost?: DecimalString | null;
  currency?: string | null;
}

export interface StockMovementPage {
  items: StockMovementEntry[];
  nextCursor: string | null;
}

export interface StockReservation {
  id: string;
  reference: string;
  status: 'ACTIVE' | 'PARTIALLY_FULFILLED' | 'FULFILLED' | 'RELEASED' | 'EXPIRED' | 'CANCELLED' | string;
  item: { id: string; name: string; itemCode: string; baseUom: string };
  variantId: string | null;
  location: { id: string; name: string };
  quantity: DecimalString;
  fulfilledQuantity: DecimalString;
  releasedQuantity: DecimalString;
  outstandingQuantity: DecimalString;
  expiredPendingRelease: boolean;
  expiresAt: string | null;
  purpose: string | null;
  externalReference: string | null;
  createdBy: string | null;
  createdAt: string;
  closedAt: string | null;
  closeReason: string | null;
  version: number;
  idempotentReplay?: boolean;
}

export interface StockTransferSummary {
  id: string;
  reference: string;
  status: string;
  source: { id: string; name: string };
  destination: { id: string; name: string };
  lineCount: number;
  requested: DecimalString;
  dispatched: DecimalString;
  received: DecimalString;
  returned: DecimalString;
  inTransit: DecimalString;
  requestedDate: string | null;
  expectedArrivalDate: string | null;
  createdAt: string;
  version: number;
}

export interface StockTransferDetail {
  id: string;
  reference: string;
  status: string;
  version: number;
  source: { id: string; name: string; code?: string | null };
  destination: { id: string; name: string; code?: string | null };
  requestedDate: string | null;
  expectedArrivalDate: string | null;
  notes: string | null;
  createdAt: string;
  lines: Array<{
    id: string;
    lineNo: number;
    item: { id: string; name: string; itemCode: string; baseUom: string };
    variant: { id: string; name: string } | null;
    requestedQuantity: DecimalString;
    dispatchedQuantity: DecimalString;
    receivedQuantity: DecimalString;
    returnedQuantity: DecimalString;
    inTransit: DecimalString;
    undispatched: DecimalString;
  }>;
  timeline: Array<{
    id: string;
    reference: string;
    transactionType: string;
    postedAt: string;
    actorId: string | null;
  }>;
  idempotentReplay?: boolean;
}

export interface StockItemBreakdown {
  item: Record<string, any>;
  totals: {
    physical: DecimalString;
    available: DecimalString;
    reserved: DecimalString;
    inTransit: DecimalString;
  };
  locations: StockRow[];
  reservations: StockReservation[];
  recentMovements: StockMovementEntry[];
}

export interface ValuationReport {
  method: string;
  scope: 'WORKSPACE' | 'AUTHORIZED_LOCATIONS' | string;
  poolScope?: string;
  totalsByCurrency: Record<string, DecimalString>;
  items: Array<{
    item: { id: string; name: string; itemCode: string; baseUom: string };
    variantId: string | null;
    quantity: DecimalString;
    value: DecimalString;
    averageUnitCost: DecimalString;
    currency: string;
  }>;
  note?: string;
}

export interface WastageSummary {
  items: Array<{
    reasonCode: string;
    item: { id: string; name: string; baseUom: string };
    quantity: DecimalString;
    transactions: number;
    value?: DecimalString;
    currency?: string;
  }>;
}

export interface HistoricalStockReport {
  asOf: string;
  basis: string;
  items: Array<{
    item: { id: string; name: string; baseUom: string };
    variantId: string | null;
    location: { id: string; name: string };
    stockState: StockState;
    quantity: DecimalString;
  }>;
}

export interface ReconciliationFinding {
  type: string;
  severity: 'CRITICAL' | 'WARNING';
  expected: DecimalString;
  observed: DecimalString;
  detail: Record<string, unknown>;
  recommendation: string;
}

export interface ReconciliationReport {
  workspaceId: string;
  runReference: string;
  verifiedAt: string;
  checks: string[];
  healthy: boolean;
  findings: ReconciliationFinding[];
}

/**
 * Maintains one idempotency key per logical command payload so network retries reuse
 * the same key without triggering DUPLICATE_IDEMPOTENCY_KEY if fields change.
 */
export class StockCommandKeyManager {
  private signature: string | null = null;
  private key: string | null = null;

  constructor(private readonly prefix: string) {}

  keyFor(payloadWithoutKey: unknown): string {
    const nextSig = JSON.stringify(payloadWithoutKey);
    if (this.signature !== nextSig || !this.key) {
      this.signature = nextSig;
      this.key = newIdempotencyKey(this.prefix);
    }
    return this.key;
  }

  onSuccess(): void {
    this.signature = null;
    this.key = null;
  }

  onError(err: unknown): void {
    const status = (err as { status?: number })?.status;
    // Preserve key across network/timeout/5xx errors so retrying the same action is safe.
    if (typeof status === 'number' && status >= 400 && status < 500) {
      this.signature = null;
      this.key = null;
    }
  }
}

export const inventoryOpsApi = {
  overview: (ws: string, locationId?: string) => apiClient<StockOverview>(inv(ws, `stock/overview${qs({ locationId })}`)),
  listStock: (ws: string, q: { search?: string; locationId?: string; status?: string; page?: number; pageSize?: number }) =>
    apiClient<StockPage>(inv(ws, `stock${qs(q)}`)),
  getItemStock: (ws: string, itemId: string) =>
    apiClient<StockItemBreakdown>(inv(ws, `stock/items/${encodeURIComponent(itemId)}`)),
  listMovements: (
    ws: string,
    q: { itemId?: string; locationId?: string; transactionType?: string; from?: string; to?: string; cursor?: string; limit?: number } = {},
  ) => apiClient<StockMovementPage>(inv(ws, `stock/movements${qs(q)}`)),
  getTransaction: (ws: string, id: string) =>
    apiClient<StockTransactionDetail>(inv(ws, `stock/transactions/${encodeURIComponent(id)}`)),
  valuation: (ws: string) => apiClient<ValuationReport>(inv(ws, 'stock/valuation')),
  wastage: (ws: string, q: { from?: string; to?: string } = {}) =>
    apiClient<WastageSummary>(inv(ws, `stock/wastage${qs(q)}`)),
  historical: (ws: string, q: { asOf: string; itemId?: string; locationId?: string }) =>
    apiClient<HistoricalStockReport>(inv(ws, `stock/history${qs(q)}`)),
  reconcile: (ws: string) => apiClient<ReconciliationReport>(inv(ws, 'stock/reconciliation')),

  postOpening: (ws: string, body: OpeningStockInput) =>
    apiClient<StockTransactionDetail>(inv(ws, 'stock/opening'), { method: 'POST', body: JSON.stringify(body) }),
  postReceipt: (ws: string, body: StockReceiptInput) =>
    apiClient<StockTransactionDetail>(inv(ws, 'stock/receipts'), { method: 'POST', body: JSON.stringify(body) }),
  postIssue: (ws: string, body: StockIssueInput) =>
    apiClient<StockTransactionDetail>(inv(ws, 'stock/issues'), { method: 'POST', body: JSON.stringify(body) }),
  postAdjustment: (ws: string, body: StockAdjustmentInput) =>
    apiClient<StockTransactionDetail>(inv(ws, 'stock/adjustments'), { method: 'POST', body: JSON.stringify(body) }),
  postConditionChange: (ws: string, body: StockConditionChangeInput) =>
    apiClient<StockTransactionDetail>(inv(ws, 'stock/condition-changes'), { method: 'POST', body: JSON.stringify(body) }),
  postReturn: (ws: string, body: StockReturnInput) =>
    apiClient<StockTransactionDetail>(inv(ws, 'stock/returns'), { method: 'POST', body: JSON.stringify(body) }),
  reverseTransaction: (ws: string, transactionId: string, body: { idempotencyKey: string; reason: string }) =>
    apiClient<StockTransactionDetail>(inv(ws, `stock/transactions/${encodeURIComponent(transactionId)}/reverse`), {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  listReservations: (ws: string, q: { itemId?: string; locationId?: string; status?: string } = {}) =>
    apiClient<{ items: StockReservation[] }>(inv(ws, `reservations${qs(q)}`)),
  getReservation: (ws: string, id: string) =>
    apiClient<StockReservation>(inv(ws, `reservations/${encodeURIComponent(id)}`)),
  createReservation: (
    ws: string,
    body: {
      idempotencyKey: string;
      locationId: string;
      itemId: string;
      variantId?: string;
      quantity: DecimalString;
      uomId?: string;
      expiresAt?: string;
      purpose?: string;
      externalReference?: string;
    },
  ) => apiClient<StockReservation>(inv(ws, 'reservations'), { method: 'POST', body: JSON.stringify(body) }),
  releaseReservation: (ws: string, id: string, body: { idempotencyKey: string; quantity?: DecimalString; reason?: string }) =>
    apiClient<StockReservation>(inv(ws, `reservations/${encodeURIComponent(id)}/release`), {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  listTransfers: (ws: string, q: { status?: string; locationId?: string } = {}) =>
    apiClient<{ items: StockTransferSummary[] }>(inv(ws, `transfers${qs(q)}`)),
  getTransfer: (ws: string, id: string) =>
    apiClient<StockTransferDetail>(inv(ws, `transfers/${encodeURIComponent(id)}`)),
  createTransfer: (
    ws: string,
    body: {
      idempotencyKey: string;
      sourceLocationId: string;
      destinationLocationId: string;
      requestedDate?: string;
      expectedArrivalDate?: string;
      notes?: string;
      lines: StockLineInput[];
    },
  ) => apiClient<StockTransferDetail>(inv(ws, 'transfers'), { method: 'POST', body: JSON.stringify(body) }),
  dispatchTransfer: (
    ws: string,
    id: string,
    body: { idempotencyKey: string; lines?: Array<{ lineId: string; quantity: DecimalString }>; notes?: string },
  ) =>
    apiClient<{ transaction: StockTransactionDetail; transfer: StockTransferDetail }>(
      inv(ws, `transfers/${encodeURIComponent(id)}/dispatch`),
      { method: 'POST', body: JSON.stringify(body) },
    ),
  receiveTransfer: (
    ws: string,
    id: string,
    body: {
      idempotencyKey: string;
      lines?: Array<{ lineId: string; quantity: DecimalString }>;
      targetState?: PlaceableStockState;
      notes?: string;
    },
  ) =>
    apiClient<{ transaction: StockTransactionDetail; transfer: StockTransferDetail }>(
      inv(ws, `transfers/${encodeURIComponent(id)}/receive`),
      { method: 'POST', body: JSON.stringify(body) },
    ),
  returnTransferToSource: (
    ws: string,
    id: string,
    body: { idempotencyKey: string; lines?: Array<{ lineId: string; quantity: DecimalString }>; notes?: string },
  ) =>
    apiClient<{ transaction: StockTransactionDetail; transfer: StockTransferDetail }>(
      inv(ws, `transfers/${encodeURIComponent(id)}/return-to-source`),
      { method: 'POST', body: JSON.stringify(body) },
    ),
  cancelTransfer: (ws: string, id: string, body: { expectedVersion: number; reason?: string }) =>
    apiClient<StockTransferDetail>(inv(ws, `transfers/${encodeURIComponent(id)}/cancel`), {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  replenishment: (ws: string, q: { locationId?: string; onlyShortages?: boolean } = {}) =>
    apiClient<ReplenishmentPlan>(inv(ws, `stock/replenishment${qs({ locationId: q.locationId, onlyShortages: q.onlyShortages ? 'true' : undefined })}`)),
  resolveScan: (ws: string, code: string, context: ScanContext = 'IDENTIFY', signal?: AbortSignal) =>
    apiClient<ScanResult>(inv(ws, `scan/resolve${qs({ code, context })}`), { signal }),

  listRequests: (ws: string, q: { status?: string; mine?: boolean } = {}) =>
    apiClient<{ items: MaterialRequestSummary[] }>(inv(ws, `material-requests${qs({ status: q.status, mine: q.mine ? 'true' : undefined })}`)),
  getRequest: (ws: string, id: string) => apiClient<MaterialRequestDetail>(inv(ws, `material-requests/${id}`)),
  createRequest: (ws: string, body: { idempotencyKey: string; sourceLocationId: string; taskId?: string; reason?: string; priority?: string; lines: Array<{ itemId: string; quantity: string }> }) =>
    apiClient<MaterialRequestDetail>(inv(ws, 'material-requests'), { method: 'POST', body: JSON.stringify(body) }),
  requestCommand: (ws: string, id: string, action: 'submit' | 'reserve' | 'issue' | 'acknowledge' | 'cancel', body: Record<string, unknown>) =>
    apiClient<MaterialRequestDetail>(inv(ws, `material-requests/${id}/${action}`), { method: 'POST', body: JSON.stringify(body) }),
  decideRequest: (ws: string, id: string, decision: 'APPROVE' | 'REJECT', comment?: string) =>
    apiClient<MaterialRequestDetail>(inv(ws, `material-requests/${id}/decide`), { method: 'POST', body: JSON.stringify({ decision, comment }) }),

  syncCapabilities: (ws: string) => apiClient<OfflineCapabilities>(inv(ws, 'sync/capabilities')),

  listTemplates: (ws: string, search?: string) => apiClient<{ categories: string[]; items: TemplateSummary[] }>(`/workspaces/${ws}/resources/templates${qs({ search })}`),
  previewTemplate: (ws: string, key: string, body: { components?: string[]; decisions?: Record<string, string> } = {}) =>
    apiClient<TemplatePlan>(`/workspaces/${ws}/resources/templates/${encodeURIComponent(key)}/preview`, { method: 'POST', body: JSON.stringify(body) }),
  installTemplate: (ws: string, key: string, body: { idempotencyKey: string; previewHash: string; components?: string[]; decisions?: Record<string, string> }) =>
    apiClient<any>(`/workspaces/${ws}/resources/templates/${encodeURIComponent(key)}/install`, { method: 'POST', body: JSON.stringify(body) }),
};

/** Display-only formatting of a decimal string in the Indian grouping style. Never parsed back. */
export function formatQty(v: DecimalString | null | undefined, locale = 'en-IN'): string {
  if (v === null || v === undefined || v === '') return '—';
  const m = /^(-?)(\d+)(?:\.(\d+))?$/.exec(String(v));
  if (!m) return String(v);
  const [, sign, int, frac] = m;
  // BigInt keeps very large integer parts exact; the fraction is appended unchanged.
  let grouped: string;
  try {
    grouped = new Intl.NumberFormat(locale).format(BigInt(int));
  } catch {
    grouped = int;
  }
  return `${sign}${grouped}${frac ? `.${frac}` : ''}`;
}

export function formatMoney(v: DecimalString | null | undefined, currency?: string | null, locale = 'en-IN'): string {
  if (v === null || v === undefined || v === '') return '—';
  const symbol = currency === 'INR' ? '₹' : currency ? `${currency} ` : '';
  const m = /^(-?)(\d+)(?:\.(\d+))?$/.exec(String(v));
  if (!m) return `${symbol}${v}`;
  const frac = (m[3] || '').padEnd(2, '0').slice(0, Math.max(2, (m[3] || '').length));
  return `${m[1]}${symbol}${formatQty(m[2], locale)}.${frac}`;
}
