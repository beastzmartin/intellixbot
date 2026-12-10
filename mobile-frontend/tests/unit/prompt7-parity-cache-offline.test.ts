import AsyncStorage from '@react-native-async-storage/async-storage';

import {evaluateCapability} from '../../src/access/capabilities';
import type {ApiResult} from '../../src/api/client';
import type {MeContext, SwitchWorkspaceResponse} from '../../src/api/responses';
import {WorkspaceContextStore, type ContextStoreDeps} from '../../src/features/workspaces/contextStore';
import type {ConfirmedScope} from '../../src/features/workspaces/types';
import {clearWorkspaceCache, readScopedCache, writeScopedCache} from '../../src/infrastructure/offline/cacheStore';
import {outboxQueue} from '../../src/infrastructure/offline/outboxQueue';
import {offlineSyncEngine} from '../../src/infrastructure/offline/syncEngine';

const scopeFor = (workspaceId: string, grants: string[]): ConfirmedScope => ({
  accountId: 'acct-1',
  workspaceId,
  workspaceName: `WS ${workspaceId}`,
  workspaceType: 'ORGANIZATION',
  isPersonal: false,
  isOwner: false,
  organizationId: 'org-1',
  organizationName: 'Org One',
  memberType: 'EMPLOYEE',
  roleName: 'Member',
  grants: new Set(grants),
  confirmedAt: Date.now(),
  epoch: 1,
});

const makeContext = (workspaces: MeContext['workspaces'], perms: string[]): ApiResult<MeContext> => ({
  ok: true,
  status: 200,
  data: {
    user: {id: 'acct-1', displayName: 'Alex', phoneNumber: null, email: null, avatarUrl: null, accountType: 'INTERNAL'},
    accountType: 'INTERNAL',
    isExternalClientOnly: false,
    activeContext: {
      activeWorkspaceId: workspaces[0]?.id ?? null,
      lastActiveRestored: true,
      personalWorkspaceId: null,
      defaultWorkspaceId: null,
      permissionRevision: 1,
    },
    activePermissions: perms,
    organizations: [],
    workspaces,
    pendingInvitations: [],
  },
});

describe('Prompt 7 mobile cache clearing & offline replay reauthorization (HIER-027)', () => {
  beforeEach(async () => {
    await AsyncStorage.clear();
    await outboxQueue.__resetForTests();
  });

  it('clears only the revoked workspace cache entries without touching other workspaces', async () => {
    const scopeA = scopeFor('ws-A', ['task.read']);
    const scopeB = scopeFor('ws-B', ['task.read']);
    await writeScopedCache(scopeA, 'inbox:all:*:here', {items: ['a']});
    await writeScopedCache(scopeB, 'inbox:all:*:here', {items: ['b']});

    await clearWorkspaceCache('acct-1', 'ws-B');

    expect(await readScopedCache(scopeA, 'inbox:all:*:here')).not.toBeNull();
    expect(await readScopedCache(scopeB, 'inbox:all:*:here')).toBeNull();
  });

  it('invokes cleanup hook when workspace access is revoked during revalidate()', async () => {
    const cleaned: string[] = [];
    const wsA = {id: 'ws-A', name: 'WS A', type: 'ORGANIZATION', status: 'ACTIVE', isOwner: false, isPersonal: false, signInRequirements: [], organization: {id: 'org-1', name: 'Org One', slug: 'org-1'}};
    const wsB = {id: 'ws-B', name: 'WS B', type: 'ORGANIZATION', status: 'ACTIVE', isOwner: false, isPersonal: false, signInRequirements: [], organization: {id: 'org-1', name: 'Org One', slug: 'org-1'}};

    let currentList = [wsA, wsB];
    const deps: ContextStoreDeps = {
      fetchContext: async () => makeContext(currentList, ['task.read']),
      postSwitch: async _id => ({ok: false, status: 403, problem: {type: 'about:blank', title: 'Forbidden', status: 403}, isNetworkError: false, isCancelled: false} as ApiResult<SwitchWorkspaceResponse>),
      fetchPermissions: async () => ({ok: true, status: 200, data: ['task.read']}),
      hints: {read: async () => null, write: async () => undefined, clear: async () => undefined},
      announce: () => undefined,
      onScopeRevokedOrChanged: prev => {
        cleaned.push(prev.workspaceId);
      },
    };
    const store = new WorkspaceContextStore(deps);
    store.start('s1');
    await new Promise(r => setTimeout(r, 10));
    expect(store.currentScope()?.workspaceId).toBe('ws-A');

    currentList = [wsB];
    await store.revalidate();
    expect(cleaned).toEqual(['ws-A']);
    expect(store.getState().phase).toBe('error');
  });

  it('marks queued offline mutations as PERMISSION_REVOKED when capability is revoked before replay', async () => {
    const scope = scopeFor('ws-A', ['task.read']); // tasks.comment ('task.update') is revoked
    await outboxQueue.enqueueTaskComment(scope, {taskId: 't-1', content: 'Offline comment'});

    const execSpy = jest.fn(async () => ({outcome: 'succeeded' as const}));
    offlineSyncEngine.registerKind('task.comment', execSpy);
    offlineSyncEngine.configure({
      executor: async () => ({outcome: 'failed', message: 'unused'}),
      revalidator: async () => true,
      canExecuteKind: (kind, s) =>
        kind === 'task.comment'
          ? evaluateCapability('tasks.comment', s, new Map()) === 'allowed'
          : true,
    });

    await offlineSyncEngine.flushScope(scope);

    expect(execSpy).not.toHaveBeenCalled();
    const items = outboxQueue.getForScope(scope);
    expect(items).toHaveLength(1);
    expect(items[0]?.status).toBe('failed');
    expect(items[0]?.conflictCode).toBe('PERMISSION_REVOKED');
  });

  it('tracks activeModule changes, falls back to tasks when restricted, and invalidates cache when memberModuleAccess changes', async () => {
    const cleaned: Array<{ws: string; reason: string}> = [];
    const prefUpdates: Array<{ws: string; mod: string}> = [];

    const wsOne: MeContext['workspaces'][number] = {
      id: 'ws-A',
      name: 'WS A',
      type: 'ORGANIZATION',
      status: 'ACTIVE',
      isOwner: false,
      isPersonal: false,
      memberType: 'EMPLOYEE',
      enabledModules: ['tasks', 'attendance', 'hrms'],
      memberModuleAccess: {hrms: true, attendance: true},
      signInRequirements: [],
      organization: {id: 'org-1', name: 'Org One', slug: 'org-1'},
    };
    const wsTwo: MeContext['workspaces'][number] = {
      id: 'ws-B',
      name: 'WS B (Tasks Only)',
      type: 'PERSONAL',
      status: 'ACTIVE',
      isOwner: true,
      isPersonal: true,
      enabledModules: ['tasks'],
      signInRequirements: [],
      organization: null,
    };
    let wsAList: MeContext['workspaces'] = [wsOne, wsTwo];

    const deps: ContextStoreDeps = {
      fetchContext: async () => makeContext(wsAList, ['task.read', 'attendance.view', 'hrms.view']),
      postSwitch: async id => ({
        ok: true,
        status: 200,
        data: {
          success: true,
          activeWorkspaceId: id,
          activeModule: id === 'ws-B' ? 'tasks' : 'hrms',
          workspace: {
            id,
            name: id === 'ws-B' ? 'WS B (Tasks Only)' : 'WS A',
            type: id === 'ws-B' ? 'PERSONAL' : 'ORGANIZATION',
            status: 'ACTIVE',
            isOwner: id === 'ws-B',
            isPersonal: id === 'ws-B',
            memberType: id === 'ws-B' ? 'OWNER' : 'EMPLOYEE',
            enabledModules: id === 'ws-B' ? ['tasks'] : ['tasks', 'attendance', 'hrms'],
            memberModuleAccess: {},
            role: null,
            organization: null,
          },
          effectivePermissions: ['task.read'],
        },
      }),
      fetchPermissions: async () => ({ok: true, status: 200, data: ['task.read', 'attendance.view', 'hrms.view']}),
      updateModulePreference: (ws, mod) => {
        prefUpdates.push({ws, mod});
      },
      hints: {read: async () => null, write: async () => undefined, clear: async () => undefined},
      announce: () => undefined,
      onScopeRevokedOrChanged: (prev, reason) => {
        cleaned.push({ws: prev.workspaceId, reason});
      },
    };

    const store = new WorkspaceContextStore(deps);
    store.start('s-mod');
    await new Promise(r => setTimeout(r, 15));

    const epochBefore = store.epoch;
    store.setActiveModule('hrms');
    expect(store.currentScope()?.activeModule).toBe('hrms');
    expect(store.epoch).toBe(epochBefore);
    expect(prefUpdates).toEqual([{ws: 'ws-A', mod: 'hrms'}]);

    // Server revokes memberModuleAccess.hrms via revalidate -> triggers grants_changed cleanup and falls back activeModule -> 'tasks'
    wsAList = [
      {
        ...wsOne,
        memberModuleAccess: {hrms: false, attendance: true},
      },
      wsTwo,
    ];
    await store.revalidate();
    expect(cleaned).toEqual([{ws: 'ws-A', reason: 'grants_changed'}]);
    expect(store.currentScope()?.activeModule).toBe('tasks');

    // Attempting to switch to unavailable 'hrms' clamps safely to 'tasks'
    store.setActiveModule('hrms');
    expect(store.currentScope()?.activeModule).toBe('tasks');

    // Switching into Personal workspace ws-B keeps activeModule === 'tasks'
    store.switchTo('ws-B');
    await new Promise(r => setTimeout(r, 15));
    expect(store.currentScope()?.workspaceId).toBe('ws-B');
    expect(store.currentScope()?.activeModule).toBe('tasks');
  });
});
