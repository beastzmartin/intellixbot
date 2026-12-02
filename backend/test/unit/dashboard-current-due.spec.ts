import {
  applyGlobalFiltersToTasks,
  computeStandardizedTaskMetrics,
  resolveWorkspaceTimeBoundaries,
  withCurrentDueCounts,
} from '../../src/modules/dashboards/helpers/dashboard-metrics.helper';

describe('dashboard overdue count', () => {
  const now = new Date('2026-12-02T06:00:00Z');
  const open = { category: 'ACTIVE' };
  const task = (id: string, dueDate: string, extra: object = {}) => ({
    id,
    dueDate,
    createdAt: dueDate,
    status: open,
    priority: 'MEDIUM',
    assignments: [],
    ...extra,
  });
  const tasks = [
    task('last-month', '2026-11-10T10:00:00Z'),
    task('this-month', '2026-12-01T10:00:00Z'),
    task('today', '2026-12-02T15:00:00Z'),
    task('other-project', '2026-11-20T10:00:00Z', { projectId: 'p2' }),
    task('done', '2026-11-05T10:00:00Z', {
      status: { category: 'DONE' },
      completedAt: '2026-11-06T10:00:00Z',
    }),
  ];

  it('counts overdue across all dates while the period still shapes the rest', () => {
    const b = resolveWorkspaceTimeBoundaries('UTC', now, 'THIS_MONTH');
    const inPeriod = applyGlobalFiltersToTasks(tasks, {}, b);
    const periodOnly = computeStandardizedTaskMetrics(inPeriod, b, now);
    expect(periodOnly.overdueTasks).toBe(1);
    const m = withCurrentDueCounts(periodOnly, tasks, {}, b, now);
    expect(m.overdueTasks).toBe(3);
    expect(m.dueTodayTasks).toBe(1);
    expect(m.totalTasks).toBe(periodOnly.totalTasks);
  });

  it('keeps every other filter', () => {
    const b = resolveWorkspaceTimeBoundaries('UTC', now, 'THIS_MONTH');
    const filters = { projectId: 'p2' };
    const m = withCurrentDueCounts(
      computeStandardizedTaskMetrics(applyGlobalFiltersToTasks(tasks, filters, b), b, now),
      tasks,
      filters,
      b,
      now,
    );
    expect(m.overdueTasks).toBe(1);
  });
});
