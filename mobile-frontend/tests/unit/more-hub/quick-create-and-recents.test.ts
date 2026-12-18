/**
 * Mobile Part 2 — B7 Universal Quick Create and B4 More hub recents.
 * Both are capability-driven (never role names) and only ever point at existing screens.
 */
import {evaluateCapability, type CapabilityId, type CapabilityState} from '../../../src/access/capabilities';
import {buildMoreHub, RecentMoreItems, resolveRecentMoreItems} from '../../../src/features/workspaces/moreHub';
import {buildQuickCreateActions} from '../../../src/features/workspaces/quickCreate';
import type {ConfirmedScope} from '../../../src/features/workspaces/types';

function scope(over: Partial<ConfirmedScope> = {}): ConfirmedScope {
  return {
    epoch: 1,
    accountId: 'acc_1',
    workspaceId: 'ws_1',
    workspaceName: 'Acme Ops',
    workspaceType: 'ORGANIZATION',
    isPersonal: false,
    isOwner: false,
    organizationId: 'org_1',
    organizationName: 'Acme',
    memberType: 'MEMBER',
    roleName: 'Member',
    grants: new Set<string>(),
    enabledModules: ['tasks', 'projects', 'ideas', 'attendance', 'leave', 'hrms', 'approvals'],
    memberModuleAccess: null,
    navigationAttendanceAvailable: true,
    navigationHrmsAvailable: true,
    activeModule: 'tasks',
    confirmedAt: 0,
    ...over,
  };
}

const NO_ORG = {} as Parameters<typeof evaluateCapability>[2];
const canFor = (s: ConfirmedScope) => (id: CapabilityId): CapabilityState => evaluateCapability(id, s, NO_ORG);

describe('Quick Create (B7)', () => {
  it('offers only what the grants and enabled modules allow', () => {
    const s = scope({grants: new Set(['workspace.read', 'task.read', 'task.create', 'idea.read', 'idea.create'])});
    expect(buildQuickCreateActions(canFor(s)).map(a => a.key)).toEqual(['task', 'idea']);
  });

  it('hides an action when its module is switched off, even with the permission', () => {
    const s = scope({grants: new Set(['workspace.read', 'task.read', 'task.create', 'idea.read', 'idea.create']), enabledModules: ['tasks']});
    expect(buildQuickCreateActions(canFor(s)).map(a => a.key)).toEqual(['task']);
  });

  it('gives a view-only guest nothing to create', () => {
    const s = scope({memberType: 'GUEST', grants: new Set(['workspace.read', 'task.read'])});
    expect(buildQuickCreateActions(canFor(s))).toEqual([]);
  });

  it('opens the existing forms (compose params) rather than creating anything itself', () => {
    const all = buildQuickCreateActions(() => 'allowed');
    expect(all.map(a => a.key)).toEqual(['task', 'project', 'idea', 'leave', 'expense', 'material', 'invite']);
    expect(all.find(a => a.key === 'task')?.destination).toEqual({kind: 'tasks', screen: 'TasksHome', params: {compose: true}});
    expect(all.find(a => a.key === 'project')?.destination).toEqual({kind: 'projects', screen: 'ProjectsHome', params: {compose: true}});
    expect(all.find(a => a.key === 'idea')?.destination).toEqual({kind: 'more', screen: 'IdeasHome', params: {compose: true}});
  });
});

describe('More hub recents (B4)', () => {
  const memStore = () => {
    const m = new Map<string, string>();
    return {
      getItem: async (k: string) => m.get(k) ?? null,
      setItem: async (k: string, v: string) => void m.set(k, v),
      raw: m,
    };
  };

  it('keeps the last four per account and workspace, newest first, without duplicates', async () => {
    const store = memStore();
    const recents = new RecentMoreItems(store);
    for (const k of ['a', 'b', 'c', 'd', 'b', 'e']) {
      await recents.add('acc_1', 'ws_1', k);
    }
    expect(await recents.list('acc_1', 'ws_1')).toEqual(['e', 'b', 'd', 'c']);
    expect(await recents.list('acc_1', 'ws_2')).toEqual([]);
    expect(await recents.list('acc_2', 'ws_1')).toEqual([]);
  });

  it('drops a recent destination the person can no longer see', () => {
    const allowed = buildMoreHub({can: () => 'allowed', activeModule: 'tasks', isPersonal: false, hasOrganization: true, receivedInvitations: 0});
    const keys = allowed.flatMap(g => g.items.map(i => i.key)).slice(0, 2);
    expect(resolveRecentMoreItems(allowed, keys).map(i => i.key)).toEqual(keys);
    const denied = buildMoreHub({can: () => 'denied', activeModule: 'tasks', isPersonal: false, hasOrganization: true, receivedInvitations: 0});
    const stillVisible = new Set(denied.flatMap(g => g.items.map(i => i.key)));
    expect(resolveRecentMoreItems(denied, keys).every(i => stillVisible.has(i.key))).toBe(true);
    expect(resolveRecentMoreItems(denied, keys).length).toBeLessThan(keys.length);
  });

  it('ignores corrupt stored data', async () => {
    const store = memStore();
    store.raw.set('@atmp/more_recent/v1/acc_1/ws_1', '{not json');
    expect(await new RecentMoreItems(store).list('acc_1', 'ws_1')).toEqual([]);
  });
});
