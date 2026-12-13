/**
 * Home redesign ("What needs my attention today?"): hero composition, Today at a glance,
 * Needs you capability filtering, customized order/visibility, and an attendance-only workspace.
 * HomeDashboard is rendered with hand-built `home` data so every state (ready, zero, loading,
 * unavailable, stale) can be shown without a network.
 */
import {act, fireEvent, render} from '@testing-library/react-native';
import React from 'react';
import * as RN from 'react-native';
import {StyleSheet} from 'react-native';
import {SafeAreaProvider} from 'react-native-safe-area-context';

import {HeroMetricCard} from '../../src/components/charts/HeroMetricCard';
import {graphiteTokens} from '../../src/design/tokens';
import {ActionCenterPanel} from '../../src/features/daily/screens/ActionCenterPanel';
import {HeroProgressRing} from '../../src/features/dashboards/components/HeroProgressRing';
import {HomeDashboard, type HomeNavigation} from '../../src/features/dashboards/components/HomeDashboard';
import {StatStrip, TeamWorkloadRows} from '../../src/features/dashboards/components/HomeWidgets';
import type {HomeDashboardData} from '../../src/features/dashboards/useHomeDashboard';
import type {ConfirmedScope} from '../../src/features/workspaces';
import {ScopeContext} from '../../src/features/workspaces';

jest.mock('../../src/infrastructure/haptics/hapticsAdapter', () => ({triggerHaptic: jest.fn()}));
jest.mock('../../src/infrastructure/offline/useConnectivity', () => ({useIsOnline: () => true}));
jest.mock('../../src/features/attendance/components/TodayAttendanceCard', () => {
  const {Text} = jest.requireActual('react-native');
  return {TodayAttendanceCard: () => <Text>attendance-card</Text>};
});

const mockStore = new Map<string, string>();
jest.mock('../../src/infrastructure/offline/storageAdapter', () => ({
  getPersistentStorage: () => ({
    getItem: async (k: string) => mockStore.get(k) ?? null,
    setItem: async (k: string, v: string) => {
      mockStore.set(k, v);
    },
    removeItem: async (k: string) => {
      mockStore.delete(k);
    },
  }),
}));

let mockActionCenter: unknown = null;
jest.mock('../../src/api/scoped', () => {
  const actual = jest.requireActual('../../src/api/scoped');
  return {
    ...actual,
    useScopedQuery: () => mockActionCenter,
  };
});

const SAFE = {frame: {x: 0, y: 0, width: 390, height: 844}, insets: {top: 44, left: 0, right: 0, bottom: 34}};

function scope(over: Partial<ConfirmedScope> = {}, grants: string[] = ['task.read', 'approval.read']): ConfirmedScope {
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
    grants: new Set(grants),
    enabledModules: ['tasks', 'attendance'],
    memberModuleAccess: null,
    navigationAttendanceAvailable: true,
    navigationHrmsAvailable: false,
    activeModule: 'tasks',
    confirmedAt: 0,
    ...over,
  };
}

const refresh = jest.fn();
function q(over: Record<string, unknown> = {}): never {
  return {status: 'disabled', data: null, error: null, refreshing: false, stale: false, syncedAt: null, refresh, ...over} as never;
}

const personal = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  totalTasks: 10,
  completedCount: 6,
  dueTodayCount: 2,
  overdueCount: 1,
  completionRate: 60,
  totalTrackedHours: 3,
  ...over,
});

function makeHome(over: Partial<Record<keyof HomeDashboardData, unknown>> = {}, can: Record<string, boolean> = {}): HomeDashboardData {
  return {
    can: {
      dashboard: false,
      personal: true,
      tasks: true,
      approvals: false,
      attendance: false,
      checkIn: false,
      teamAttendance: false,
      workload: false,
      hrmsSelfService: false,
      hrmsManager: false,
      hrmsAdmin: false,
      ...can,
    },
    personal: q({status: 'ready', data: personal()}),
    summary: q(),
    upcoming: q(),
    approvals: q(),
    attendance: {state: null},
    teamAttendance: q(),
    commandCenterOverview: q(),
    policyAllowances: q(),
    custom: q(),
    refreshing: false,
    refreshAll: jest.fn(),
    ...over,
  } as unknown as HomeDashboardData;
}

const nav: HomeNavigation = {
  openTasks: jest.fn(),
  openTask: jest.fn(),
  openApprovals: jest.fn(),
  openApproval: jest.fn(),
  openAttendance: jest.fn(),
  openTeamAttendance: jest.fn(),
  openWorkload: jest.fn(),
  openAnalytics: jest.fn(),
  openDashboard: jest.fn(),
};

function renderHome(s: ConfirmedScope, home: HomeDashboardData): ReturnType<typeof render> {
  return render(
    <SafeAreaProvider initialMetrics={SAFE}>
      <ScopeContext.Provider value={s}>
        <HomeDashboard
          scope={s}
          home={home}
          nav={nav}
          displayName="Asha Rao"
          middleSlot={
            <>
              {/* stands in for Needs you & Quick access */}
              <HeaderProbe />
            </>
          }
        />
      </ScopeContext.Provider>
    </SafeAreaProvider>,
  );
}

function HeaderProbe(): React.JSX.Element {
  const {Text} = jest.requireActual('react-native');
  return <Text accessibilityRole="header">Needs you slot</Text>;
}

function headers(ui: ReturnType<typeof render>): string[] {
  return ui.UNSAFE_queryAllByProps({accessibilityRole: 'header'}).map(n => {
    const c = n.props.children;
    return Array.isArray(c) ? c.join('') : String(c);
  });
}

beforeEach(() => {
  mockStore.clear();
  (nav.openTasks as jest.Mock).mockClear();
  refresh.mockClear();
});

describe('Home hero (tasks)', () => {
  it('puts the label above one large value with a single explanation and a completion ring', async () => {
    const ui = renderHome(scope(), makeHome());
    await act(async () => undefined);
    expect(ui.getByText('Open tasks')).toBeTruthy();
    expect(ui.getByText('4')).toBeTruthy(); // 10 assigned - 6 completed
    expect(ui.getByText('of 10 assigned to you are still open')).toBeTruthy();
    const ring = ui.getByLabelText('6 of 10 tasks completed');
    expect(ring.props.accessibilityRole).toBe('progressbar');
    expect(ring.props.accessibilityValue).toEqual({min: 0, max: 100, now: 60});
  });

  it('says "No tasks" in words and draws no ring when nothing is assigned', async () => {
    const ui = renderHome(scope(), makeHome({personal: q({status: 'ready', data: personal({totalTasks: 0, completedCount: 0, dueTodayCount: 0, overdueCount: 0, completionRate: 0})})}));
    await act(async () => undefined);
    expect(ui.getByText('No tasks')).toBeTruthy();
    expect(ui.getByText('Nothing is assigned to you in this workspace.')).toBeTruthy();
    expect(ui.queryByLabelText(/tasks completed/)).toBeNull();
  });

  it('keeps loading, unavailable and offline distinct from zero', async () => {
    const loading = renderHome(scope(), makeHome({personal: q({status: 'loading'})}));
    await act(async () => undefined);
    expect(loading.getByLabelText('Open tasks, loading')).toBeTruthy();
    expect(loading.getByLabelText("Loading today's summary")).toBeTruthy();
    expect(loading.queryByText('No tasks')).toBeNull();
    loading.unmount();

    const failed = renderHome(scope(), makeHome({personal: q({status: 'error', error: 'Server is busy'})}));
    await act(async () => undefined);
    expect(failed.getAllByText('Server is busy').length).toBeGreaterThan(0);
    fireEvent.press(failed.getByText('Try again'));
    expect(refresh).toHaveBeenCalled();
    expect(failed.queryByText('No tasks')).toBeNull();
    failed.unmount();

    const offline = renderHome(scope(), makeHome({personal: q({status: 'offline'})}));
    await act(async () => undefined);
    expect(offline.getAllByText(/Offline, and no saved/).length).toBeGreaterThan(0);
  });

  it('labels saved figures as stale instead of live', async () => {
    const ui = renderHome(scope(), makeHome({personal: q({status: 'ready', data: personal(), stale: true, syncedAt: Date.now() - 3_600_000})}));
    await act(async () => undefined);
    expect(ui.getByText(/showing data|showing saved data/)).toBeTruthy();
  });
});

describe('Today at a glance', () => {
  it('is one card: due today, overdue and completed with a written bar summary', async () => {
    const ui = renderHome(scope(), makeHome());
    await act(async () => undefined);
    expect(ui.getByText('Today at a glance')).toBeTruthy();
    expect(ui.getByLabelText('Due today, 2')).toBeTruthy();
    expect(ui.getByLabelText('Overdue, 1')).toBeTruthy();
    expect(ui.getByLabelText('Completed, 6')).toBeTruthy();
    expect(ui.getByText('Done 6 · Open 3 · Overdue 1 of 10')).toBeTruthy();
    // No "Owned or assigned" tile: the hero already says what the total is.
    expect(ui.queryByText('Owned or assigned')).toBeNull();
    fireEvent.press(ui.getByLabelText('Overdue, 1'));
    expect(nav.openTasks).toHaveBeenCalledTimes(1);
  });

  it('only accents the overdue figure when there is an overdue task', async () => {
    const colorOf = (node: {props: {style?: RN.StyleProp<RN.TextStyle>}}): unknown => StyleSheet.flatten(node.props.style)?.color;
    const zero = render(<StatStrip items={[{key: 'o', label: 'Overdue', value: 0, tone: 'danger'}]} />);
    expect(colorOf(zero.getByText('0'))).toBe(graphiteTokens.light.textPrimary);
    const some = render(<StatStrip items={[{key: 'o', label: 'Overdue', value: 3, tone: 'danger'}]} />);
    expect(colorOf(some.getByText('3'))).toBe(graphiteTokens.light.semanticDanger);
    const missing = render(<StatStrip items={[{key: 'o', label: 'Overdue', value: null, tone: 'danger'}]} />);
    expect(missing.getByLabelText('Overdue, not available')).toBeTruthy();
  });
});

describe('Supporting widgets', () => {
  it('ring is not drawn without a denominator', () => {
    expect(render(<HeroProgressRing done={0} total={0} />).toJSON()).toBeNull();
  });

  it('stacks the hero progress ring below the value in large text mode', () => {
    const spy = jest.spyOn(RN, 'useWindowDimensions').mockReturnValue({width: 390, height: 844, scale: 2, fontScale: 1.5});
    try {
      const ui = render(
        <HeroMetricCard
          label="Open tasks"
          value="4"
          subtitle="of 10 assigned to you are still open"
          trailing={<HeroProgressRing done={6} total={10} />}
        />,
      );
      expect(ui.getByLabelText('6 of 10 tasks completed')).toBeTruthy();
      const json = JSON.stringify(ui.toJSON());
      expect(json).toContain('"flexDirection":"column"');
    } finally {
      spy.mockRestore();
    }
  });

  it('preserves custom dashboard widgets and recent activity timeline when insights are expanded', async () => {
    mockStore.set(
      'atmp.home.dashboard-prefs.v1:acc_1:ws_1',
      JSON.stringify({order: ['glance', 'needs_you', 'attendance', 'insights'], hidden: [], defaultInsightsExpanded: true, customOrder: false}),
    );
    const ui = renderHome(
      scope(),
      makeHome(
        {
          summary: q({
            status: 'ready',
            data: {
              metrics: {activeProjects: 2, activeTasks: 5, completedTasks: 8, overdueTasks: 1, completionRate: 62, totalTasks: 13, totalProjects: 2, totalMembers: 4, priorityBreakdown: {}},
              projectWidgets: {
                employeeWorkload: [{userId: 'u1', displayName: 'Asha Rao', activeTasks: 5, overdueTasks: 1}],
                departmentProjects: [],
                recentProjectActivity: [{id: 'act1', activityType: 'TASK_COMPLETED', createdAt: new Date().toISOString(), actor: {displayName: 'Asha Rao'}, project: {name: 'Launch'}}],
              },
            },
          }),
          custom: q({
            status: 'ready',
            data: {
              dashboard: {id: 'd1', name: 'Ops overview', widgets: [{id: 'w1', widgetType: 'KPI_CARD', title: 'Sprint KPI'}]},
              query: {refreshedAt: new Date().toISOString(), widgetData: {w1: {total: 12, completed: 9, overdue: 1, completionRate: 75}}},
            },
          }),
        },
        {dashboard: true, workload: true},
      ),
    );
    await act(async () => undefined);
    await act(async () => undefined);
    expect(ui.getByText('Team workload')).toBeTruthy();
    expect(ui.getByText('Recent activity')).toBeTruthy();
    expect(ui.getByText('Asha Rao · task completed')).toBeTruthy();
    expect(ui.getByText('Ops overview')).toBeTruthy();
    expect(ui.getByText('Sprint KPI')).toBeTruthy();
  });

  it('team workload aligns names, bars and values and says overdue in text', () => {
    const ui = render(
      <TeamWorkloadRows
        members={[
          {userId: 'u1', displayName: 'Asha Rao', activeTasks: 8, overdueTasks: 2},
          {userId: 'u2', displayName: 'Dev Patel', activeTasks: 4, overdueTasks: 0},
        ]}
      />,
    );
    expect(ui.getByLabelText('Asha Rao, 8 open, 2 overdue')).toBeTruthy();
    expect(ui.getByLabelText('Dev Patel, 4 open')).toBeTruthy();
    expect(ui.getByText('2 overdue')).toBeTruthy();
    expect(ui.queryByText('0 overdue')).toBeNull();
  });
});

describe('Customized Home', () => {
  it('honours saved order and hidden sections, and Reset restores the module default', async () => {
    mockStore.set(
      'atmp.home.dashboard-prefs.v1:acc_1:ws_1',
      JSON.stringify({order: ['needs_you', 'attendance', 'glance', 'insights'], hidden: ['glance'], defaultInsightsExpanded: false, customOrder: true}),
    );
    const ui = renderHome(scope({}, ['task.read', 'attendance.view']), makeHome({}, {attendance: true}));
    await act(async () => undefined);
    await act(async () => undefined);
    expect(ui.queryByText('Today at a glance')).toBeNull();
    expect(ui.getByText('1 home section hidden')).toBeTruthy();
    const order = headers(ui);
    expect(order.indexOf('Needs you slot')).toBeGreaterThan(-1);
    expect(order.indexOf('Needs you slot')).toBeLessThan(order.indexOf('Today’s attendance'));

    fireEvent.press(ui.getByLabelText('Customize home sections'));
    expect(ui.getByLabelText('Move Today at a glance down')).toBeTruthy();
    fireEvent.press(ui.getByLabelText('Move Today’s attendance up'));
    await act(async () => undefined);
    const reordered = headers(ui);
    expect(reordered.indexOf('Today’s attendance')).toBeLessThan(reordered.indexOf('Needs you slot'));

    fireEvent.press(ui.getByText('Reset to default'));
    await act(async () => undefined);
    fireEvent.press(ui.getByLabelText('Close'));
    await act(async () => undefined);
    expect(ui.getByText('Today at a glance')).toBeTruthy();
    expect(ui.queryByText('1 home section hidden')).toBeNull();
    const restored = headers(ui);
    expect(restored.indexOf('Today at a glance')).toBeLessThan(restored.indexOf('Needs you slot'));
  });
});

describe('Attendance-only workspace', () => {
  it('leads with attendance, shows no task blocks and keeps capability gating', async () => {
    const s = scope({activeModule: 'attendance', enabledModules: ['attendance']}, ['attendance.view']);
    const ui = renderHome(
      s,
      makeHome(
        {
          commandCenterOverview: q({
            status: 'ready',
            data: {summary: {currentlyWorking: 7, lateArrivals: 1, approvedLeave: 2, absentEmployees: 0, attendanceRate: 94, employeesOnBreak: 1, remoteAndWfhEmployees: 2}},
          }),
        },
        {personal: false, tasks: false, attendance: true, checkIn: true, teamAttendance: true},
      ),
    );
    await act(async () => undefined);
    expect(ui.getByText('Attendance command center')).toBeTruthy();
    expect(ui.getByText('7 working')).toBeTruthy();
    expect(ui.getByText('attendance-card')).toBeTruthy();
    expect(ui.queryByText('Today at a glance')).toBeNull();
    expect(ui.queryByText('Open tasks')).toBeNull();
    const order = headers(ui);
    expect(order.indexOf('Today’s attendance')).toBeLessThan(order.indexOf('Needs you slot'));
  });
});

describe('Needs you (compact)', () => {
  const item = (key: string, sourceModule: string, title: string): Record<string, unknown> => ({
    actionKey: key,
    sourceModule,
    sourceResourceId: key,
    workspaceId: 'ws_1',
    category: 'AWAITING_ACTION',
    title,
    reason: 'Waiting on you',
    deadline: null,
    snoozedUntil: null,
    canDismiss: true,
  });

  it('shows only items the workspace lets the person open, with a count that matches', async () => {
    mockActionCenter = {
      status: 'ready',
      error: null,
      refresh,
      data: {items: [item('a', 'TASKS', 'Review launch checklist'), item('b', 'APPROVALS', 'Approve budget'), item('c', 'HR_LEAVE', 'Approve leave')], totalCount: 3, snoozedCount: 0},
    };
    const s = scope({}, ['task.read']);
    const ui = render(
      <SafeAreaProvider initialMetrics={SAFE}>
        <ScopeContext.Provider value={s}>
          <ActionCenterPanel scope={s} compact onSeeAll={() => undefined} />
        </ScopeContext.Provider>
      </SafeAreaProvider>,
    );
    await act(async () => undefined);
    expect(ui.getByText('Needs you · 1')).toBeTruthy();
    expect(ui.getByText('Review launch checklist')).toBeTruthy();
    expect(ui.queryByText('Approve budget')).toBeNull();
    expect(ui.queryByText('Approve leave')).toBeNull();
    expect(ui.getByLabelText('Snooze or dismiss: Review launch checklist')).toBeTruthy();
  });

  it('says so when nothing needs the person, and when the list could not load', async () => {
    mockActionCenter = {status: 'ready', error: null, refresh, data: {items: [], totalCount: 0, snoozedCount: 0}};
    const s = scope();
    const wrap = (el: React.ReactElement): React.ReactElement => (
      <SafeAreaProvider initialMetrics={SAFE}>
        <ScopeContext.Provider value={s}>{el}</ScopeContext.Provider>
      </SafeAreaProvider>
    );
    const empty = render(wrap(<ActionCenterPanel scope={s} compact />));
    await act(async () => undefined);
    expect(empty.getByText('Nothing needs you right now.')).toBeTruthy();
    empty.unmount();

    mockActionCenter = {status: 'error', error: 'boom', refresh, data: null};
    const failed = render(wrap(<ActionCenterPanel scope={s} compact />));
    await act(async () => undefined);
    expect(failed.getByText('Couldn’t load the items that need you.')).toBeTruthy();
    fireEvent.press(failed.getByText('Try again'));
    expect(refresh).toHaveBeenCalled();
  });
});
