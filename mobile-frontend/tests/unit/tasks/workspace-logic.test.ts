import type {TaskRow} from '../../../src/features/tasks/api/schemas';
import {
  EMPTY_FILTERS,
  boardColumns,
  buildQuery,
  dueBucket,
  filterChips,
  groupTasks,
  rescheduleOptions,
  summaryFrom,
  todayProgress,
} from '../../../src/features/tasks/workspace/logic';

const NOW = new Date(2026, 11, 4, 12, 0, 0); // Friday

const task = (over: Partial<TaskRow>): TaskRow => ({id: 'a', workspaceId: 'w', title: 't', ...over});
const status = (id: string, category: string, sortOrder = 0) => ({id, name: id, category, sortOrder});

describe('buildQuery', () => {
  const base = {filters: EMPTY_FILTERS, search: '', sort: 'OVERDUE_FIRST' as const, offset: 0, now: NOW};

  it('scopes the three tabs the way the server expects', () => {
    expect(buildQuery({...base, tab: 'all'})).toMatchObject({scope: 'ALL'});
    expect(buildQuery({...base, tab: 'mine'})).toMatchObject({scope: 'MINE', mineMode: 'ASSIGNED_TO_ME', includeSubtasks: true});
    expect(buildQuery({...base, tab: 'created'})).toMatchObject({scope: 'MINE', mineMode: 'CREATED_BY_ME'});
  });

  it('sends only the filters that are set', () => {
    const body = buildQuery({...base, tab: 'all', search: '  ', filters: EMPTY_FILTERS});
    expect(Object.keys(body).sort()).toEqual(['limit', 'offset', 'scope', 'sortBy']);
  });

  it('ignores an assignee filter on My Tasks', () => {
    const filters = {...EMPTY_FILTERS, assignee: {id: 'u2', name: 'Other'}};
    expect(buildQuery({...base, tab: 'mine', filters}).assigneeId).toBeUndefined();
    expect(buildQuery({...base, tab: 'all', filters}).assigneeId).toBe('u2');
  });

  it('maps due filters to server parameters', () => {
    expect(buildQuery({...base, tab: 'all', filters: {...EMPTY_FILTERS, due: 'overdue'}}).statusFilter).toBe('OVERDUE');
    expect(buildQuery({...base, tab: 'all', filters: {...EMPTY_FILTERS, due: 'today'}}).presetKey).toBe('DUE_TODAY');
    const week = buildQuery({...base, tab: 'all', filters: {...EMPTY_FILTERS, due: 'next7'}});
    expect(Date.parse(String(week.dueBefore)) - Date.parse(String(week.dueAfter))).toBeGreaterThan(7 * 86_400_000);
  });
});

describe('grouping', () => {
  it('buckets by due date', () => {
    expect(dueBucket(task({}), NOW)).toBe('none');
    expect(dueBucket(task({dueDate: '2026-12-03', isAllDay: true}), NOW)).toBe('overdue');
    expect(dueBucket(task({dueDate: '2026-12-04', isAllDay: true}), NOW)).toBe('today');
    expect(dueBucket(task({dueDate: new Date(2026, 11, 4, 9).toISOString(), isAllDay: false}), NOW)).toBe('overdue');
    expect(dueBucket(task({dueDate: '2026-12-09', isAllDay: true}), NOW)).toBe('upcoming');
    expect(dueBucket(task({dueDate: '2026-12-01', completedAt: '2026-12-02'}), NOW)).toBe('completed');
  });

  it('orders status groups by workflow and marks finished ones closed', () => {
    const groups = groupTasks(
      [task({id: '1', status: status('Done', 'DONE')}), task({id: '2', status: status('Todo', 'NOT_STARTED')}), task({id: '3', status: status('Doing', 'ACTIVE')})],
      'status',
      NOW,
    );
    expect(groups.map(g => g.title)).toEqual(['Doing', 'Todo', 'Done']);
    expect(groups.map(g => g.closed)).toEqual([false, false, true]);
  });

  it('puts unassigned and no-project last', () => {
    const rows = [task({id: '1'}), task({id: '2', assignments: [{userId: 'u', user: {id: 'u', displayName: 'Zed'}}], project: {id: 'p', name: 'Zeta'}})];
    expect(groupTasks(rows, 'assignee', NOW).map(g => g.title)).toEqual(['Zed', 'Unassigned']);
    expect(groupTasks(rows, 'project', NOW).map(g => g.title)).toEqual(['Zeta', 'No project']);
  });

  it('builds board columns from configured statuses, keeping empty ones', () => {
    const cols = boardColumns([status('b', 'ACTIVE', 2), status('a', 'NOT_STARTED', 1)], [task({status: status('c', 'DONE')})]);
    expect(cols.map(c => [c.status.id, c.tasks.length])).toEqual([['a', 0], ['b', 0], ['c', 1]]);
  });
});

describe('summaries and chips', () => {
  it('derives open from server counts and reports nothing without them', () => {
    expect(summaryFrom({ALL: 10, COMPLETED: 3, CANCELLED: 1, OVERDUE: 2})).toEqual({open: 6, overdue: 2, completed: 3});
    expect(summaryFrom(undefined)).toBeNull();
  });

  it('removes exactly the tapped filter', () => {
    const f = {...EMPTY_FILTERS, priorities: ['HIGH', 'LOW'], project: {id: 'p', name: 'P'}};
    const chips = filterChips(f);
    expect(chips.map(c => c.label)).toEqual(['High', 'Low', 'P']);
    expect(chips[0]?.next).toEqual({...f, priorities: ['LOW']});
  });

  it('shows no progress when nothing is due or done today', () => {
    expect(todayProgress(0, 0)).toBeNull();
    expect(todayProgress(1, 3)).toEqual({done: 1, total: 4, ratio: 0.25});
  });

  it('offers next Monday, never today, as next week', () => {
    expect(rescheduleOptions(NOW)[2]?.date).toBe('2026-12-07');
    expect(rescheduleOptions(new Date(2026, 11, 7))[2]?.date).toBe('2026-12-14');
  });
});
