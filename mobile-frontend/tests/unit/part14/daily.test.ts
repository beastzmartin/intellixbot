/**
 * Repo unit 14 — search (debounce, cancellation, stale answers across a
 * workspace switch, recent-query privacy), result and My Work targets,
 * ordering, dashboard layout rules (unknown widgets, duplicates), action
 * center targets, activity targets and the new deep links.
 */

jest.mock('../../../src/api/scoped', () => ({useScopedQuery: jest.fn()}));
jest.mock('../../../src/navigation/openTarget', () => ({openTarget: jest.fn()}));

import {
  activityTarget,
  addSlot,
  groupMyWork,
  isRenderableWidget,
  isSensitiveQuery,
  moveItem,
  normalizeQuery,
  RecentSearches,
  recentKey,
  removeSlot,
  sameLayout,
  SearchRunner,
  searchRows,
  type KeyValueStore,
} from '../../../src/features/daily/logic';
import {LayoutSchema, SearchResultsSchema, type LayoutSlot, type SearchResults, type WidgetDef} from '../../../src/features/daily/schemas';
import {actionTarget} from '../../../src/features/daily/screens/ActionCenterPanel';
import {parseDeepLink} from '../../../src/infrastructure/deep-linking';

function memoryStore(): KeyValueStore & {data: Map<string, string>} {
  const data = new Map<string, string>();
  return {
    data,
    getItem: async k => data.get(k) ?? null,
    setItem: async (k, v) => void data.set(k, v),
    removeItem: async k => void data.delete(k),
  };
}

const EMPTY: SearchResults = {tasks: [], projects: [], taskLists: [], ideas: [], employees: [], departments: [], clients: [], files: []};

describe('search runner', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('debounces typing into one request for the last query', async () => {
    const fetcher = jest.fn(async (q: string) => ({ok: true as const, data: q}));
    const results: string[] = [];
    const r = new SearchRunner<string>(fetcher, x => x.status === 'ready' && results.push(x.data as string));
    r.update('ta');
    r.update('tas');
    r.update('task');
    await jest.advanceTimersByTimeAsync(300);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(fetcher.mock.calls[0]?.[0]).toBe('task');
    expect(results).toEqual(['task']);
  });

  it('a new query aborts the request in flight and its late answer is dropped', async () => {
    const resolvers: Array<(v: {ok: true; data: string}) => void> = [];
    const signals: AbortSignal[] = [];
    const fetcher = jest.fn((q: string, signal: AbortSignal) => {
      signals.push(signal);
      return new Promise<{ok: true; data: string}>(res => resolvers.push(res));
    });
    const shown: string[] = [];
    const r = new SearchRunner<string>(fetcher, x => x.status === 'ready' && shown.push(x.data as string));
    r.update('alpha');
    await jest.advanceTimersByTimeAsync(300);
    r.update('beta');
    expect(signals[0]?.aborted).toBe(true);
    await jest.advanceTimersByTimeAsync(300);
    resolvers[1]?.({ok: true, data: 'beta-result'});
    resolvers[0]?.({ok: true, data: 'alpha-result'});
    await Promise.resolve();
    await Promise.resolve();
    expect(shown).toEqual(['beta-result']);
  });

  it('after a workspace switch (dispose) nothing more is shown; a null answer (scope changed) is ignored', async () => {
    let resolve: (v: {ok: true; data: string} | null) => void = () => undefined;
    const fetcher = jest.fn(() => new Promise<{ok: true; data: string} | null>(res => {resolve = res;}));
    const shown = jest.fn();
    const r = new SearchRunner<string>(fetcher, x => x.status === 'ready' && shown(x));
    r.update('report');
    await jest.advanceTimersByTimeAsync(300);
    r.dispose();
    resolve({ok: true, data: 'old workspace'});
    await Promise.resolve();
    expect(shown).not.toHaveBeenCalled();
    const r2 = new SearchRunner<string>(async () => null, x => x.status === 'ready' && shown(x));
    r2.update('report');
    await jest.advanceTimersByTimeAsync(300);
    expect(shown).not.toHaveBeenCalled();
  });

  it('short queries go idle without a request', async () => {
    const fetcher = jest.fn();
    const states: string[] = [];
    const r = new SearchRunner<string>(fetcher as never, x => states.push(x.status));
    r.update(' a ');
    await jest.advanceTimersByTimeAsync(500);
    expect(fetcher).not.toHaveBeenCalled();
    expect(states).toEqual(['idle']);
    expect(normalizeQuery('  two   words  ')).toBe('two words');
  });
});

describe('recent searches', () => {
  it('never stores sensitive input', () => {
    for (const q of ['asha@example.test', '+91 98000 00000', '123456', 'eyJhbGciOiJIUzI1NiJ9abcdefgh', 'password: hunter2']) {
      expect(isSensitiveQuery(q)).toBe(true);
    }
    for (const q of ['quarterly report', 'PRJ-12', 'invoice 2026']) {
      expect(isSensitiveQuery(q)).toBe(false);
    }
  });
  it('are scoped by account and workspace, deduplicated and capped', async () => {
    const store = memoryStore();
    const recent = new RecentSearches(store);
    await recent.add('a1', 'w1', 'Report');
    await recent.add('a1', 'w1', 'asha@example.test');
    await recent.add('a1', 'w1', 'report');
    for (let i = 0; i < 10; i++) {
      await recent.add('a1', 'w1', `query ${i}`);
    }
    const list = await recent.list('a1', 'w1');
    expect(list).toHaveLength(8);
    expect(list.filter(q => q.toLowerCase() === 'report')).toHaveLength(0);
    expect(await recent.list('a1', 'w2')).toEqual([]);
    expect(await recent.list('a2', 'w1')).toEqual([]);
    expect([...store.data.values()].join()).not.toContain('@');
    expect(recentKey('a1', 'w1')).toMatch(/^@atmp\/recent_search\/v1\//);
  });
});

describe('result targets', () => {
  it('rows open existing destinations; people / departments / clients stay informational', () => {
    const r = SearchResultsSchema.parse({
      ...EMPTY,
      tasks: [{id: 't1', title: 'Fix', taskKey: 'P-1', status: {name: 'To do'}, project: {id: 'p', name: 'P'}, assignments: [{phoneNumber: '+1'}]}],
      projects: [{id: 'p1', name: 'Proj'}],
      files: [{id: 'f1', originalFileName: 'a.pdf', taskId: 't9', projectId: null, storageKey: 'secret/key'}],
      employees: [{id: 'e1', fullName: 'Asha', phoneNumber: '+10000000000'}],
    });
    expect(JSON.stringify(r)).not.toContain('storageKey');
    expect(JSON.stringify(r)).not.toContain('+1000');
    const rows = searchRows(r, 'w1');
    expect(rows.find(x => x.id === 't1')?.target).toEqual({kind: 'task', workspaceId: 'w1', taskId: 't1'});
    expect(rows.find(x => x.id === 'f1')?.target).toEqual({kind: 'task', workspaceId: 'w1', taskId: 't9', tab: 'files'});
    expect(rows.find(x => x.id === 'e1')?.target).toBeNull();
  });

  it('My Work groups by workspace (current first) and keeps each row’s workspace', () => {
    const groups = groupMyWork(
      {
        workspaces: [{id: 'w1', name: 'Zeta'}, {id: 'w2', name: 'Alpha'}],
        items: [
          {id: 'a', title: 'A', workspace: {id: 'w2', name: 'Alpha'}},
          {id: 'b', title: 'B', workspace: {id: 'w1', name: 'Zeta'}},
        ],
      },
      'w1',
    );
    expect(groups.map(g => [g.workspaceName, g.isActive, g.items.map(i => i.id)])).toEqual([
      ['Zeta', true, ['b']],
      ['Alpha', false, ['a']],
    ]);
  });

  it('action center and activity items map to destinations', () => {
    expect(actionTarget({sourceModule: 'TASKS', sourceResourceId: 't', workspaceId: 'w'})).toEqual({kind: 'task', workspaceId: 'w', taskId: 't'});
    expect(actionTarget({sourceModule: 'HR_LEAVE', sourceResourceId: 'l', workspaceId: 'w'})).toEqual({kind: 'leave_home', workspaceId: 'w', tab: 'approvals'});
    expect(actionTarget({sourceModule: 'BILLING', sourceResourceId: 'b', workspaceId: 'w'})).toBeNull();
    expect(activityTarget({entityType: 'project', entityId: 'p'}, 'w')).toEqual({kind: 'project', workspaceId: 'w', projectId: 'p'});
    expect(activityTarget({entityType: 'client', entityId: 'c'}, 'w')).toBeNull();
  });
});

describe('ordering and dashboard layout', () => {
  const slot = (id: string, widgetId = id): LayoutSlot => ({instanceId: id, widgetId, title: id, colSpan: 12, size: null, rowOrder: 0});
  it('moves items within bounds only', () => {
    expect(moveItem(['a', 'b', 'c'], 0, 1)).toEqual(['b', 'a', 'c']);
    expect(moveItem(['a', 'b', 'c'], 2, 1)).toEqual(['a', 'b', 'c']);
    expect(moveItem(['a', 'b', 'c'], 0, -1)).toEqual(['a', 'b', 'c']);
  });
  it('unknown widgets are flagged for the safe placeholder', () => {
    expect(isRenderableWidget('workspace_kpis')).toBe(true);
    expect(isRenderableWidget('operations_health')).toBe(false);
    expect(isRenderableWidget('future_widget_2030')).toBe(false);
  });
  it('adds from the catalog with unique ids and refuses single-use duplicates', () => {
    const def: WidgetDef = {id: 'status_distribution', title: 'Status', defaultColSpan: 6, allowMultiple: false};
    const once = addSlot([slot('workspace_kpis')], def);
    expect(once?.map(s => s.instanceId)).toEqual(['workspace_kpis', 'status_distribution__m1']);
    expect(addSlot(once ?? [], def)).toBeNull();
    const multi = addSlot(once ?? [], {...def, allowMultiple: true, defaultColSpan: 5});
    expect(multi?.[2]).toMatchObject({instanceId: 'status_distribution__m2', colSpan: 12});
  });
  it('detects unchanged layouts and removes slots', () => {
    const a = [slot('x'), slot('y')];
    expect(sameLayout(a, [slot('x'), slot('y')])).toBe(true);
    expect(sameLayout(a, [slot('y'), slot('x')])).toBe(false);
    expect(removeSlot(a, 'x').map(s => s.instanceId)).toEqual(['y']);
  });
  it('parses the live layout shape', () => {
    expect(
      LayoutSchema.safeParse({workspaceId: 'w', perspective: 'OWNER_OVERVIEW', isCustomized: false, revision: 1, presetVersion: 1, widgets: [{instanceId: 'a', widgetId: 'b', title: 't', colSpan: 12, size: 'FULL', rowOrder: 1, config: {}}], defaultWidgets: [], removedWidgetIds: [], savedFilters: null}).success,
    ).toBe(true);
  });
});

describe('deep links (units 13–14)', () => {
  it('parses inbox, search with a query, My Work, dashboard and activity', () => {
    expect(parseDeepLink('atmp://notifications')).toEqual({kind: 'notifications', workspaceId: undefined});
    expect(parseDeepLink('atmp://search?q=quarterly%20report')).toEqual({kind: 'search', workspaceId: undefined, q: 'quarterly report'});
    expect(parseDeepLink('atmp://search')).toEqual({kind: 'search', workspaceId: undefined});
    expect(parseDeepLink('https://app.atmp.io/workspaces/w1/my-work')).toEqual({kind: 'my_work', workspaceId: 'w1'});
    expect(parseDeepLink('atmp://dashboard')).toEqual({kind: 'dashboard', workspaceId: undefined});
    expect(parseDeepLink('atmp://activity')).toEqual({kind: 'activity', workspaceId: undefined});
    expect(parseDeepLink('atmp://tasks/t1?x=1')).toMatchObject({kind: 'task', taskId: 't1'});
  });
});
