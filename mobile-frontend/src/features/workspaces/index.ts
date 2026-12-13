/**
 * Workspace context singleton and React binding.
 */

import {createContext, useContext, useSyncExternalStore} from 'react';
import {AccessibilityInfo} from 'react-native';

import {clearWorkspaceCache} from '../../infrastructure/offline/cacheStore';

import {fetchMeContext, fetchWorkspacePermissions, postSwitchWorkspace, postWorkspacePreference} from './api';
import {WorkspaceContextStore} from './contextStore';
import {asyncStorageHintStore} from './hint';
import type {ConfirmedScope, ShellState} from './types';

export const workspaceContext = new WorkspaceContextStore({
  fetchContext: fetchMeContext,
  postSwitch: postSwitchWorkspace,
  fetchPermissions: fetchWorkspacePermissions,
  updateModulePreference: postWorkspacePreference,
  hints: asyncStorageHintStore,
  announce: message => AccessibilityInfo.announceForAccessibility(message),
  onScopeRevokedOrChanged: prev => {
    void clearWorkspaceCache(prev.accountId, prev.workspaceId);
  },
});

export function useShellState(): ShellState {
  return useSyncExternalStore(workspaceContext.subscribe, workspaceContext.getState);
}

/**
 * The tenant shell provides the confirmed scope it was mounted for. Screens
 * read it from context so a scope change can never be observed half-way:
 * the whole tenant tree is replaced (keyed by epoch) instead.
 */
export const ScopeContext = createContext<ConfirmedScope | null>(null);

export function useScope(): ConfirmedScope {
  const scope = useContext(ScopeContext);
  if (scope == null) {
    throw new Error('[ATMP] useScope() used outside the tenant shell.');
  }
  return scope;
}

export function useOptionalScope(): ConfirmedScope | null {
  return useContext(ScopeContext);
}

export {isModuleAvailableForScope, WorkspaceContextStore, type ContextStoreDeps} from './contextStore';
export type {AppModule, ConfirmedScope, ContextSnapshot, ShellState} from './types';
export {eligibleWorkspaces, groupWorkspaces} from './types';
