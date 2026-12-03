/**
 * WorkspaceContextStore — entry, switching races, reconciliation, revalidation.
 * Pure store with injected deps; no React, no network.
 */

import type {ApiResult} from '../../src/api/client';
import type {MeContext, SwitchWorkspaceResponse} from '../../src/api/responses';
import {WorkspaceContextStore, type ContextStoreDeps} from '../../src/features/workspaces/contextStore';

type Ws = MeContext['workspaces'][number];

const ws = (id: string, extra: Partial<Ws> = {}): Ws => ({
  id,
  name: `WS ${id}`,
  type: 'ORGANIZATION',
  status: 'ACTIVE',
  isOwner: false,
  isPersonal: false,
  signInRequirements: [],
  organization: {id: 'org1', name: 'Org One', slug: 'org-one'},
  ...extra,
});

function ctx(over: Partial<MeContext> & {active?: string | null; restored?: boolean; perms?: string[]} = {}): MeContext {
  return {
    user: {id: 'acct1', displayName: 'Sam', phoneNumber: null, email: null, avatarUrl: null, accountType: 'INTERNAL'},
    accountType: 'INTERNAL',
    isExternalClientOnly: false,
    activeContext: {
      activeWorkspaceId: over.active === undefined ? 'A' : over.active,
      lastActiveRestored: over.restored ?? true,
      personalWorkspaceId: 'P',
      defaultWorkspaceId: null,
      permissionRevision: 1,
    },
    activePermissions: over.perms ?? ['employees.view', 'workspace.members.read'],
    organizations: [],
    workspaces: over.workspaces ?? [ws('P', {isPersonal: true, type: 'PERSONAL', organization: null}), ws('A'), ws('B'), ws('C')],
    pendingInvitations: over.pendingInvitations ?? [],
    ...(over.isExternalClientOnly != null ? {isExternalClientOnly: over.isExternalClientOnly} : {}),
  };
}

const ok = <T,>(data: T): ApiResult<T> => ({ok: true, status: 200, data});
const err = (status: number, code?: string): ApiResult<never> => ({
  ok: false,
  status,
  problem: {type: 'about:blank', title: 'x', status, code},
  isNetworkError: false,
  isCancelled: false,
});
const offline: ApiResult<never> = {
  ok: false,
  status: 0,
  problem: {type: 'about:blank', title: 'Network Error', status: 0},
  isNetworkError: true,
  isCancelled: false,
};
const switched = (id: string, perms: string[] = ['departments.view']): SwitchWorkspaceResponse => ({
  success: true,
  activeWorkspaceId: id,
  workspace: {id, name: `WS ${id}`, type: 'ORGANIZATION', status: 'ACTIVE', isOwner: false, isPersonal: false, organization: {id: 'org1', name: 'Org One', slug: 'o'}},
  effectivePermissions: perms,
});

function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>(r => (resolve = r));
  return {promise, resolve};
}

function setup(overrides: Partial<ContextStoreDeps> = {}) {
  const hints = {read: jest.fn().mockResolvedValue(null), write: jest.fn().mockResolvedValue(undefined), clear: jest.fn()};
  const deps: ContextStoreDeps = {
    fetchContext: jest.fn().mockResolvedValue(ok(ctx())),
    postSwitch: jest.fn(async (id: string) => ok(switched(id))),
    fetchPermissions: jest.fn().mockResolvedValue(ok(['employees.view', 'workspace.members.read'])),
    hints,
    announce: jest.fn(),
    ...overrides,
  };
  return {store: new WorkspaceContextStore(deps), deps, hints};
}

const flush = (): Promise<void> => new Promise<void>(r => setImmediate(() => r()));

describe('entry', () => {
  it('honours a server-selected default and commits account, workspace, organization and grants together', async () => {
    const {store, deps} = setup();
    store.start('sess1');
    await flush();
    const s = store.getState();
    expect(s.phase).toBe('ready');
    if (s.phase !== 'ready') {return;}
    expect(s.scope).toMatchObject({accountId: 'acct1', workspaceId: 'A', organizationId: 'org1'});
    expect([...s.scope.grants]).toEqual(['employees.view', 'workspace.members.read']);
    expect(deps.postSwitch).not.toHaveBeenCalled();
    expect(deps.announce).toHaveBeenCalledWith('Now in WS A');
  });

  it('asks when several workspaces exist and none was restored', async () => {
    const {store} = setup({fetchContext: jest.fn().mockResolvedValue(ok(ctx({restored: false})))});
    store.start('s');
    await flush();
    expect(store.getState().phase).toBe('choose');
  });

  it('commits the only eligible workspace (Personal only)', async () => {
    const only = ctx({restored: false, active: 'P', workspaces: [ws('P', {isPersonal: true, type: 'PERSONAL', organization: null})]});
    const {store} = setup({fetchContext: jest.fn().mockResolvedValue(ok(only))});
    store.start('s');
    await flush();
    const s = store.getState();
    expect(s.phase === 'ready' && s.scope.isPersonal && s.scope.organizationId === null).toBe(true);
  });

  it('validates a remembered hint through the normal switch', async () => {
    const {store, deps, hints} = setup({fetchContext: jest.fn().mockResolvedValue(ok(ctx({restored: false})))});
    hints.read.mockResolvedValue('B');
    store.start('s');
    await flush();
    expect(deps.postSwitch).toHaveBeenCalledWith('B');
    const s = store.getState();
    expect(s.phase === 'ready' && s.scope.workspaceId).toBe('B');
  });

  it('ignores a hint for a workspace the account can no longer use', async () => {
    const {store, deps, hints} = setup({fetchContext: jest.fn().mockResolvedValue(ok(ctx({restored: false})))});
    hints.read.mockResolvedValue('GONE');
    store.start('s');
    await flush();
    expect(deps.postSwitch).not.toHaveBeenCalled();
    expect(store.getState().phase).toBe('choose');
  });

  it('keeps account and invitations reachable with zero memberships; an invitation grants nothing', async () => {
    const none = ctx({
      active: null,
      workspaces: [],
      pendingInvitations: [{id: 'inv1', status: 'SENT', expiresAt: '2030-01-01T00:00:00Z'}],
    });
    const {store} = setup({fetchContext: jest.fn().mockResolvedValue(ok(none))});
    store.start('s');
    await flush();
    const s = store.getState();
    expect(s.phase).toBe('no-workspace');
    expect(s.phase === 'no-workspace' && s.snapshot.pendingInvitations).toHaveLength(1);
  });

  it('treats workspaces with unmet sign-in requirements as ineligible', async () => {
    const locked = ctx({restored: true, active: 'A', workspaces: [ws('A', {signInRequirements: [{method: 'PASSWORD'}]})]});
    const {store} = setup({fetchContext: jest.fn().mockResolvedValue(ok(locked))});
    store.start('s');
    await flush();
    expect(store.getState().phase).toBe('no-workspace');
  });

  it('shows a neutral offline surface when context cannot be read', async () => {
    const {store} = setup({fetchContext: jest.fn().mockResolvedValue(offline)});
    store.start('s');
    await flush();
    expect(store.getState()).toMatchObject({phase: 'error', kind: 'offline'});
  });
});

describe('switching', () => {
  it('makes the old scope stale immediately and aborts its requests', async () => {
    const {store} = setup();
    store.start('s');
    await flush();
    const before = store.currentScope();
    const signal = store.scopeSignal();
    store.switchTo('B');
    expect(store.getState().phase).toBe('switching');
    expect(signal.aborted).toBe(true);
    expect(before != null && store.isCurrent(before.epoch)).toBe(false);
    await flush();
    const s = store.getState();
    expect(s.phase === 'ready' && s.scope.workspaceId).toBe('B');
    expect(s.phase === 'ready' && [...s.scope.grants]).toEqual(['departments.view']);
  });

  it('serialises rapid selections and activates only the latest', async () => {
    const first = deferred<ApiResult<SwitchWorkspaceResponse>>();
    const postSwitch = jest
      .fn()
      .mockImplementationOnce(() => first.promise)
      .mockImplementation(async (id: string) => ok(switched(id)));
    const {store} = setup({postSwitch});
    store.start('s');
    await flush();
    store.switchTo('B');
    store.switchTo('C');
    expect(postSwitch).toHaveBeenCalledTimes(1); // C waits for B's outcome
    first.resolve(ok(switched('B')));
    await flush();
    expect(postSwitch.mock.calls.map(c => c[0])).toEqual(['B', 'C']);
    const s = store.getState();
    expect(s.phase === 'ready' && s.scope.workspaceId).toBe('C');
  });

  it('reconciles a lost activation response with a canonical read, without a second write', async () => {
    const fetchContext = jest
      .fn()
      .mockResolvedValueOnce(ok(ctx()))
      .mockResolvedValueOnce(ok(ctx({active: 'B', perms: ['team.read']})));
    const postSwitch = jest.fn().mockResolvedValue(offline);
    const {store} = setup({fetchContext, postSwitch});
    store.start('s');
    await flush();
    store.switchTo('B');
    await flush();
    expect(postSwitch).toHaveBeenCalledTimes(1);
    const s = store.getState();
    expect(s.phase === 'ready' && s.scope.workspaceId).toBe('B');
    expect(s.phase === 'ready' && [...s.scope.grants]).toEqual(['team.read']);
  });

  it('a lost response the server did not apply leaves an uncertain surface, not a guess', async () => {
    const fetchContext = jest.fn().mockResolvedValueOnce(ok(ctx())).mockResolvedValueOnce(ok(ctx({active: 'A'})));
    const {store} = setup({fetchContext, postSwitch: jest.fn().mockResolvedValue(offline)});
    store.start('s');
    await flush();
    store.switchTo('B');
    await flush();
    expect(store.getState()).toMatchObject({phase: 'error', kind: 'uncertain', targetId: 'B'});
  });

  it('offline switch keeps tenant data hidden and offers the previous workspace only via confirmation', async () => {
    const fetchContext = jest.fn().mockResolvedValueOnce(ok(ctx())).mockResolvedValue(offline);
    const postSwitch = jest.fn().mockResolvedValueOnce(offline).mockImplementation(async (id: string) => ok(switched(id)));
    const {store} = setup({fetchContext, postSwitch});
    store.start('s');
    await flush();
    store.switchTo('B');
    await flush();
    const s = store.getState();
    expect(s).toMatchObject({phase: 'error', kind: 'offline'});
    expect(s.phase === 'error' && s.previous?.workspaceId).toBe('A');
    store.restorePrevious();
    expect(store.getState().phase).toBe('switching');
    await flush();
    expect(postSwitch).toHaveBeenLastCalledWith('A');
    expect(store.getState().phase).toBe('ready');
  });

  it('denial leaves a neutral surface with the server reason', async () => {
    const {store} = setup({postSwitch: jest.fn().mockResolvedValue(err(403, 'GUEST_ACCESS_EXPIRED'))});
    store.start('s');
    await flush();
    store.switchTo('B');
    await flush();
    expect(store.getState()).toMatchObject({phase: 'error', kind: 'denied', message: 'Your guest access to this workspace has ended.'});
  });

  it('sign-out in flight discards the pending outcome', async () => {
    const pending = deferred<ApiResult<SwitchWorkspaceResponse>>();
    const {store, hints} = setup({postSwitch: jest.fn(() => pending.promise)});
    store.start('s');
    await flush();
    hints.write.mockClear();
    store.switchTo('B');
    store.stop();
    pending.resolve(ok(switched('B')));
    await flush();
    expect(store.getState().phase).toBe('idle');
    expect(hints.write).not.toHaveBeenCalled();
  });

  it('retry reads canonical state before writing again', async () => {
    const fetchContext = jest
      .fn()
      .mockResolvedValueOnce(ok(ctx()))
      .mockResolvedValueOnce(offline) // reconciliation after the lost write
      .mockResolvedValueOnce(ok(ctx({active: 'B', perms: ['x.y']}))); // retry's canonical read
    const postSwitch = jest.fn().mockResolvedValue(offline);
    const {store} = setup({fetchContext, postSwitch});
    store.start('s');
    await flush();
    store.switchTo('B');
    await flush();
    await store.retry();
    expect(postSwitch).toHaveBeenCalledTimes(1);
    const s = store.getState();
    expect(s.phase === 'ready' && s.scope.workspaceId).toBe('B');
  });
});

describe('choose again', () => {
  it('shows the list without committing the server default first', async () => {
    const {store} = setup();
    store.start('s');
    await flush();
    const phases: string[] = [];
    store.subscribe(st => phases.push(st.phase));
    await store.chooseAgain();
    expect(phases).toEqual(['loading', 'choose']);
  });
});

describe('revalidation', () => {
  it('keeps the same epoch when nothing changed', async () => {
    const {store} = setup();
    store.start('s');
    await flush();
    const epoch = store.currentScope()?.epoch;
    await store.revalidate();
    expect(store.currentScope()?.epoch).toBe(epoch);
  });

  it('recommits with a new epoch when grants change (role downgrade)', async () => {
    const fetchContext = jest.fn().mockResolvedValueOnce(ok(ctx())).mockResolvedValueOnce(ok(ctx({perms: ['employees.view']})));
    const {store} = setup({fetchContext});
    store.start('s');
    await flush();
    const before = store.currentScope();
    await store.revalidate();
    const after = store.currentScope();
    expect(after?.epoch).not.toBe(before?.epoch);
    expect(after != null && [...after.grants]).toEqual(['employees.view']);
  });

  it('uses the read-only permissions endpoint when another device moved the stored selection', async () => {
    const fetchContext = jest.fn().mockResolvedValueOnce(ok(ctx())).mockResolvedValueOnce(ok(ctx({active: 'C', perms: ['other']})));
    const {store, deps} = setup({fetchContext});
    store.start('s');
    await flush();
    await store.revalidate();
    expect(deps.fetchPermissions).toHaveBeenCalledWith('A');
    expect(deps.postSwitch).not.toHaveBeenCalled();
    expect(store.currentScope()?.workspaceId).toBe('A');
  });

  it('revoked membership hides tenant content', async () => {
    const fetchContext = jest
      .fn()
      .mockResolvedValueOnce(ok(ctx()))
      .mockResolvedValueOnce(ok(ctx({active: 'B', workspaces: [ws('B')]})));
    const {store} = setup({fetchContext});
    store.start('s');
    await flush();
    await store.revalidate();
    expect(store.getState()).toMatchObject({phase: 'error', kind: 'denied', previous: null});
  });

  it('keeps the confirmed scope when offline', async () => {
    const fetchContext = jest.fn().mockResolvedValueOnce(ok(ctx())).mockResolvedValueOnce(offline);
    const {store} = setup({fetchContext});
    store.start('s');
    await flush();
    await store.revalidate();
    expect(store.getState().phase).toBe('ready');
  });
});
