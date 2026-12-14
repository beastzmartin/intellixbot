/**
 * Pure connectivity and outbox-scope verification helpers.
 *
 * Prevents captive portals (`isConnected === true && isInternetReachable === false`)
 * from triggering bogus online syncs and enforces explicit workspace/account scope
 * matching before queued mutations are dispatched.
 */

import type {NetInfoState} from '@react-native-community/netinfo';

import type {ConfirmedScope} from '../../features/workspaces/types';

export type ConnectivityStatus = 'online' | 'offline' | 'unreachable';

export function resolveConnectivityStatus(state: Pick<NetInfoState, 'isConnected' | 'isInternetReachable'> | null): ConnectivityStatus {
  if (state == null || state.isConnected === false) {
    return 'offline';
  }
  if (state.isConnected === true && state.isInternetReachable === false) {
    return 'unreachable';
  }
  return state.isConnected === true ? 'online' : 'offline';
}

export function isNetStateOnline(state: Pick<NetInfoState, 'isConnected' | 'isInternetReachable'> | null): boolean {
  return resolveConnectivityStatus(state) === 'online';
}

export function doesQueuedItemMatchScope(
  item: {readonly accountId: string; readonly workspaceId: string; readonly organizationId: string | null},
  scope: Pick<ConfirmedScope, 'accountId' | 'workspaceId' | 'organizationId'> | null,
): boolean {
  if (scope == null) {
    return false;
  }
  return (
    item.accountId === scope.accountId &&
    item.workspaceId === scope.workspaceId &&
    item.organizationId === scope.organizationId
  );
}
