/**
 * The typed permission hooks used by routes, tabs, row actions and requests.
 *
 *   usePermission('departments.view')               -> workspace grant state
 *   useCapability('directory.teams')                -> capability state (workspace or organization)
 *
 * Both return 'unresolved' | 'allowed' | 'denied' and read only server-confirmed grants.
 */

import {useSyncExternalStore} from 'react';

import {useOptionalScope} from '../features/workspaces';
import type {ConfirmedScope} from '../features/workspaces/types';

import {evaluateCapability, type CapabilityId, type CapabilityState} from './capabilities';
import {organizationAnswers} from './organizationAnswers';
import type {PermissionKey} from './permissionKeys.generated';

export function permissionState(key: PermissionKey, scope: ConfirmedScope | null): CapabilityState {
  if (scope == null) {
    return 'unresolved';
  }
  return scope.grants.has(key) ? 'allowed' : 'denied';
}

/** Workspace-scope grant for the confirmed scope (or an explicitly supplied one). */
export function usePermission(key: PermissionKey, scope?: ConfirmedScope | null): CapabilityState {
  const current = useOptionalScope();
  return permissionState(key, scope === undefined ? current : scope);
}

export function useCapability(id: CapabilityId, scope?: ConfirmedScope | null): CapabilityState {
  const current = useOptionalScope();
  const answers = useSyncExternalStore(organizationAnswers.subscribe, organizationAnswers.get);
  return evaluateCapability(id, scope === undefined ? current : scope, answers);
}
