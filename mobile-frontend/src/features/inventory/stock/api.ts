/**
 * Inventory stock bindings (Mobile Part 16) over the existing ledger (inventory-stock.controller.ts).
 * Every posting carries an idempotency key created once per entry and reused on retry, so a repeated tap,
 * a timeout or an app restart never posts twice (the server replays the first result).
 */
import type {ApiResult} from '../../../api/client';
import {scopedRead, scopedWrite} from '../../../api/scoped';
import {apiPaths} from '../../../config/api';
import type {ConfirmedScope} from '../../workspaces/types';

import type {PostKind} from './logic';
import {
  ItemStockSchema,
  MovementPageSchema,
  PostingResultSchema,
  StockOverviewSchema,
  StockPageSchema,
  type ItemStock,
  type MovementPage,
  type StockOverview,
  type StockPage,
} from './schemas';

type Signal = AbortSignal | undefined;

export function loadStockOverview(scope: ConfirmedScope, locationId: string | null, signal: Signal): Promise<ApiResult<StockOverview> | null> {
  return scopedRead(scope, apiPaths.inventoryStock(scope.workspaceId, 'stock/overview'), StockOverviewSchema, {signal, query: locationId ? {locationId} : {}});
}

export interface StockFilter {
  readonly search?: string;
  readonly status?: 'ALL' | 'IN_STOCK' | 'LOW' | 'OUT';
  readonly locationId?: string | null;
  readonly page?: number;
}

export function stockQuery(f: StockFilter): Record<string, string | number> {
  const q: Record<string, string | number> = {page: f.page ?? 1, pageSize: 30};
  if (f.search && f.search.trim() !== '') {
    q.search = f.search.trim();
  }
  if (f.status && f.status !== 'ALL') {
    q.status = f.status;
  }
  if (f.locationId) {
    q.locationId = f.locationId;
  }
  return q;
}

export function loadStock(scope: ConfirmedScope, f: StockFilter, signal: Signal): Promise<ApiResult<StockPage> | null> {
  return scopedRead(scope, apiPaths.inventoryStock(scope.workspaceId, 'stock'), StockPageSchema, {signal, query: stockQuery(f)});
}

export function loadItemStock(scope: ConfirmedScope, itemId: string, signal: Signal): Promise<ApiResult<ItemStock> | null> {
  return scopedRead(scope, apiPaths.inventoryItemStock(scope.workspaceId, itemId), ItemStockSchema, {signal});
}

export function loadMovements(
  scope: ConfirmedScope,
  q: {itemId?: string | null; locationId?: string | null; transactionType?: string | null; cursor?: string | null},
  signal: Signal,
): Promise<ApiResult<MovementPage> | null> {
  const query: Record<string, string | number> = {limit: 30};
  if (q.itemId) {
    query.itemId = q.itemId;
  }
  if (q.locationId) {
    query.locationId = q.locationId;
  }
  if (q.transactionType) {
    query.transactionType = q.transactionType;
  }
  if (q.cursor) {
    query.cursor = q.cursor;
  }
  return scopedRead(scope, apiPaths.inventoryStock(scope.workspaceId, 'stock/movements'), MovementPageSchema, {signal, query});
}

export interface PostDraft {
  readonly kind: PostKind;
  readonly idempotencyKey: string;
  readonly locationId: string;
  readonly reasonCode: string;
  readonly itemId: string;
  readonly quantity: string;
  readonly unitCost?: string | undefined;
  readonly zeroCostConfirmed?: boolean | undefined;
  readonly direction?: 'INCREASE' | 'DECREASE' | undefined;
  readonly reference?: string | undefined;
  readonly notes?: string | undefined;
}

/** Builds the exact DTO body (StockReceiptDto / StockIssueDto / StockAdjustmentDto). Exported for tests. */
export function postingBody(d: PostDraft): Record<string, unknown> {
  const line: Record<string, unknown> = {itemId: d.itemId, quantity: d.quantity.trim()};
  const cost = d.kind !== 'issue' ? d.unitCost?.trim() : undefined;
  if (cost != null && cost !== '') {
    line.unitCost = cost;
    if (d.zeroCostConfirmed) {
      line.zeroCostConfirmed = true;
    }
  }
  const base: Record<string, unknown> = {idempotencyKey: d.idempotencyKey, locationId: d.locationId, reasonCode: d.reasonCode, lines: [line]};
  const notes = d.notes?.trim();
  if (d.kind === 'receive') {
    return {...base, ...(d.reference?.trim() ? {externalReference: d.reference.trim()} : {}), ...(notes ? {notes} : {})};
  }
  if (d.kind === 'issue') {
    return {...base, ...(d.reference?.trim() ? {recipientReference: d.reference.trim()} : {}), ...(notes ? {notes} : {})};
  }
  // Adjustments always need a written reason (StockAdjustmentDto.notes is required).
  return {...base, direction: d.direction ?? 'DECREASE', notes: notes ?? ''};
}

const POST_PATH: Record<PostKind, 'stock/receipts' | 'stock/issues' | 'stock/adjustments'> = {receive: 'stock/receipts', issue: 'stock/issues', adjust: 'stock/adjustments'};

export function postStock(scope: ConfirmedScope, d: PostDraft) {
  return scopedWrite(scope, apiPaths.inventoryStock(scope.workspaceId, POST_PATH[d.kind]), PostingResultSchema, {
    method: 'POST',
    idempotencyKey: d.idempotencyKey,
    timeout: 45_000,
    body: postingBody(d),
  });
}
