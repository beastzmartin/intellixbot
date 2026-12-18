const mockScopedRead = jest.fn();
jest.mock('../../../src/api/scoped', () => ({
  scopedRead: (...a: unknown[]) => mockScopedRead(...a),
  scopedWrite: jest.fn(),
}));

import {
  PersonalAnalyticsSchema,
  categoryData,
  fetchPersonalAnalytics,
  personalAnalyticsParams,
  priorityData,
} from '../../../src/features/analytics/api';
import {
  ApprovalQueueWidgetDataSchema,
  DashboardSummarySchema,
  DistributionWidgetDataSchema,
  KpiWidgetDataSchema,
  fetchUpcomingTasks,
  isSupportedWidget,
  pickDashboard,
} from '../../../src/features/dashboards/api';
import {HOME_REALTIME_PREFIXES} from '../../../src/features/dashboards/useHomeDashboard';
import {WorkloadResponseSchema, matchesSearch, overdueCount, tierLabel} from '../../../src/features/workload/api';
import type {ConfirmedScope} from '../../../src/features/workspaces/types';
import {isDeepLinkInScope, parseDeepLink} from '../../../src/infrastructure/deep-linking';

const scope: ConfirmedScope = {
  epoch: 1,
  accountId: 'user-1',
  workspaceId: 'ws-1',
  workspaceName: 'WS',
  workspaceType: 'ORGANIZATION',
  isPersonal: false,
  isOwner: false,
  organizationId: 'org-1',
  organizationName: 'Org',
  memberType: 'EMPLOYEE',
  roleName: 'Member',
  grants: new Set(),
  confirmedAt: 0,
};

beforeEach(() => mockScopedRead.mockReset().mockResolvedValue({ok: true, status: 200, data: []}));

describe('personal analytics', () => {
  it('parses analytics.service getPersonalAnalytics()', () => {
    const d = PersonalAnalyticsSchema.parse({
      totalTasks: 24,
      completedCount: 18,
      activeCount: 6,
      overdueCount: 2,
      dueTodayCount: 4,
      completionRate: 75,
      onTimeRate: null,
      totalTrackedHours: 3.5,
      priorityBreakdown: {URGENT: 1, HIGH: 2, MEDIUM: 3, LOW: 4, NONE: 14},
      statusCategoryBreakdown: {NOT_STARTED: 2, ACTIVE: 4, DONE: 18, CANCELLED: 0},
    });
    expect(priorityData(d.priorityBreakdown).map(x => x.label)).toEqual(['Urgent', 'High', 'Medium', 'Low', 'None']);
    expect(categoryData(d.statusCategoryBreakdown)[2]).toEqual({label: 'Done', value: 18});
  });

  it('maps ranges to the server presets and custom dates to start/end of day', () => {
    expect(personalAnalyticsParams({range: 'THIS_WEEK'})).toEqual({range: 'THIS_WEEK'});
    const c = personalAnalyticsParams({range: 'CUSTOM', startDate: '2026-12-01', endDate: '2026-12-03'});
    expect(c.range).toBeUndefined();
    expect(new Date(c.startDate as string).getDate()).toBe(1);
    expect(new Date(c.endDate as string).getHours()).toBe(23);
  });

  it('isolates personal analytics to the confirmed workspace', async () => {
    await fetchPersonalAnalytics(scope, {range: 'TODAY'});
    const [, p, , opts] = mockScopedRead.mock.calls[0] as [unknown, string, unknown, {query: Record<string, unknown>}];
    expect(p).toBe('/me/analytics');
    expect(opts.query).toMatchObject({workspaceId: 'ws-1', range: 'TODAY'});
  });
});

describe('home dashboard', () => {
  it('parses dashboard-summary with optional sections omitted', () => {
    const s = DashboardSummarySchema.parse({
      metrics: {
        totalTasks: 10,
        activeTasks: 4,
        completedTasks: 6,
        overdueTasks: 1,
        completionRate: 60,
        activeProjects: 2,
        totalProjects: 3,
        totalMembers: 0,
        priorityBreakdown: {urgent: 0, high: 1, medium: 2, low: 3},
      },
      recentTasks: [],
      projectWidgets: {myProjects: [], employeeWorkload: [], recentProjectActivity: []},
    });
    expect(s.projectWidgets.departmentProjects).toEqual([]);
  });

  it('keeps only this workspace’s upcoming tasks and asks the server to isolate them', async () => {
    mockScopedRead.mockResolvedValue({
      ok: true,
      status: 200,
      data: [
        {id: 't1', workspaceId: 'ws-1', title: 'Mine'},
        {id: 't2', workspaceId: 'ws-2', title: 'Other workspace'},
      ],
    });
    const res = await fetchUpcomingTasks(scope);
    expect(res?.ok && res.data.map(t => t.id)).toEqual(['t1']);
    const opts = mockScopedRead.mock.calls[0]?.[3] as {query: Record<string, unknown>};
    expect(opts.query).toEqual({filter: 'upcoming', workspaceId: 'ws-1'});
  });

  it('validates the supported widget payloads and picks the default dashboard', () => {
    expect(KpiWidgetDataSchema.safeParse({total: 5, count: 5, completed: 2, overdue: 1, completionRate: 40}).success).toBe(true);
    expect(DistributionWidgetDataSchema.safeParse({priorities: {HIGH: 1}, categories: {DONE: 2}}).success).toBe(true);
    expect(ApprovalQueueWidgetDataSchema.safeParse([{id: 'a', task: null, requester: {displayName: 'B'}}]).success).toBe(true);
    expect(KpiWidgetDataSchema.safeParse(null).success).toBe(false);
    expect(isSupportedWidget('APPROVAL_QUEUE')).toBe(true);
    expect(isSupportedWidget('TASK_LIST')).toBe(true);
    expect(isSupportedWidget('UNKNOWN_WIDGET')).toBe(false);
    const list = [
      {id: 'a', name: 'A', isDefault: false, widgets: []},
      {id: 'b', name: 'B', isDefault: true, widgets: []},
    ];
    expect(pickDashboard(list)?.id).toBe('b');
    expect(pickDashboard([])).toBeNull();
  });
});

describe('workload', () => {
  const payload = {
    workspaceId: 'ws-1',
    startDate: '2026-12-03T00:00:00.000Z',
    endDate: '2026-12-10T00:00:00.000Z',
    criteria: {freeMax: 2, calculationMode: 'TASK_COUNT'},
    members: [
      {
        userId: 'u1',
        displayName: 'Rahul Sharma',
        email: null,
        avatarUrl: null,
        departmentName: 'Sales',
        user: {},
        dailyCapacityMinutes: 480,
        weeklyCapacityMinutes: 2400,
        dailyCapacityHours: 8,
        weeklyCapacityHours: 40,
        allocatedMinutes: 120,
        allocatedHours: 2,
        remainingHours: 38,
        utilizationRate: 5,
        taskCount: 2,
        loadScore: 2,
        calculationMode: 'TASK_COUNT',
        workloadTier: 'BALANCED',
        status: 'BALANCED',
        tasks: [
          {id: 't1', taskKey: 'S-1', taskNumber: 1, title: 'Late', priority: 'HIGH', dueDate: '2026-12-01T00:00:00.000Z', estimatedMinutes: 60, estimatedHours: 1},
          {id: 't2', taskKey: 'S-2', taskNumber: 2, title: 'Later', priority: 'LOW', dueDate: null, estimatedMinutes: 60, estimatedHours: 1},
        ],
      },
    ],
  };

  it('parses workload.service getWorkspaceWorkload() and counts overdue open tasks', () => {
    const w = WorkloadResponseSchema.parse(payload);
    const m = w.members[0];
    expect(m).toBeDefined();
    if (m != null) {
      expect(overdueCount(m, new Date('2026-12-03T00:00:00Z').getTime())).toBe(1);
      expect(matchesSearch(m, 'sales')).toBe(true);
      expect(matchesSearch(m, 'priya')).toBe(false);
    }
    expect(tierLabel('OVERLOADED')).toBe('Overloaded');
  });
});

describe('Part 9 deep links', () => {
  it('parses dashboard destinations and keeps them in scope', () => {
    expect(parseDeepLink('atmp://attendance')).toEqual({kind: 'attendance_home', workspaceId: undefined});
    expect(parseDeepLink('atmp://leave/approvals')).toEqual({kind: 'leave_home', workspaceId: undefined, tab: 'approvals'});
    expect(parseDeepLink('atmp://reports/r-1')).toEqual({kind: 'report', workspaceId: undefined, reportId: 'r-1'});
    const t = parseDeepLink('https://app.atmp.io/workspaces/ws-2/reports/r-9');
    expect(t).toEqual({kind: 'report', workspaceId: 'ws-2', reportId: 'r-9'});
    expect(t != null && isDeepLinkInScope(t, 'ws-1')).toBe(false);
    expect(parseDeepLink('https://evil.test/workspaces/ws-1/reports/r-1')).toBeNull();
  });

  it('subscribes home dashboard realtime refreshes to attendance and leave event prefixes', () => {
    expect(HOME_REALTIME_PREFIXES).toContain('attendance.');
    expect(HOME_REALTIME_PREFIXES).toContain('leave.');
  });
});
