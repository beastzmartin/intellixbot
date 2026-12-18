/**
 * Master Prompt 05 inventory bindings. Every call goes through the scoped client, so a response for
 * a workspace the person has since left is dropped, and the server re-checks access on each call.
 */

import {scopedRead, scopedWrite} from '../../api/scoped';
import {apiPaths} from '../../config/api';
import type {ConfirmedScope} from '../workspaces/types';

import {
  ItemSearchSchema,
  LocationListSchema,
  MaterialRequestDetailSchema,
  MaterialRequestListSchema,
  OfflineCapabilitiesSchema,
  ScanResultSchema,
  SyncBatchResultSchema,
  SyncResultSchema,
  type ScanContext,
} from './schemas';

type Signal = AbortSignal | undefined;

export function resolveScan(scope: ConfirmedScope, code: string, context: ScanContext, signal: Signal) {
  return scopedRead(scope, apiPaths.inventory(scope.workspaceId, 'scan/resolve'), ScanResultSchema, {signal, query: {code, context}});
}

export function fetchOfflineCapabilities(scope: ConfirmedScope, signal: Signal) {
  return scopedRead(scope, apiPaths.inventory(scope.workspaceId, 'sync/capabilities'), OfflineCapabilitiesSchema, {signal});
}

export function fetchMyMaterialRequests(scope: ConfirmedScope, signal: Signal) {
  return scopedRead(scope, apiPaths.inventory(scope.workspaceId, 'material-requests'), MaterialRequestListSchema, {signal, query: {mine: 'true'}});
}

export function fetchMaterialRequest(scope: ConfirmedScope, requestId: string, signal: Signal) {
  return scopedRead(scope, apiPaths.inventoryMaterialRequest(scope.workspaceId, requestId), MaterialRequestDetailSchema, {signal});
}

export function fetchStockLocations(scope: ConfirmedScope, signal: Signal) {
  return scopedRead(scope, apiPaths.inventory(scope.workspaceId, 'locations'), LocationListSchema, {signal});
}

export function searchItems(scope: ConfirmedScope, search: string, signal: Signal) {
  return scopedRead(scope, apiPaths.inventory(scope.workspaceId, 'items'), ItemSearchSchema, {signal, query: {search, limit: 10}});
}

export interface SyncCommandEnvelope {
  clientCommandId: string;
  commandType: string;
  schemaVersion: number;
  payload: Readonly<Record<string, unknown>>;
  capturedAt?: string | undefined;
  dependsOn?: ReadonlyArray<string> | undefined;
}

export function submitSyncCommands(scope: ConfirmedScope, commands: ReadonlyArray<SyncCommandEnvelope>) {
  return scopedWrite(scope, apiPaths.inventory(scope.workspaceId, 'sync/commands'), SyncBatchResultSchema, {
    method: 'POST',
    body: {commands},
    timeout: 30_000,
  });
}

/** Outcome of one of my commands; 404 means the server never recorded it (resending is safe). */
export function fetchSyncCommandStatus(scope: ConfirmedScope, clientCommandId: string, signal: Signal) {
  return scopedRead(scope, apiPaths.inventorySyncCommand(scope.workspaceId, clientCommandId), SyncResultSchema, {signal});
}
