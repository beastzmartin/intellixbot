/**
 * Data for the Workspace home dashboard. Every block is enabled only when the
 * person holds the permission its endpoint asserts, so no request is made
 * that is certain to be refused; the server still re-checks each one.
 */

import {useCallback, useEffect, useMemo, useRef} from 'react';
import {z} from 'zod';

import {useCapability} from '../../access/usePermission';
import {useScopedQuery, type QueryState} from '../../api/scoped';
import {toDayKey} from '../../components/dates';
import {useCachedScopedQuery, type CachedQueryState} from '../../infrastructure/offline/useCachedScopedQuery';
import {useRealtimeEventSubscription} from '../../infrastructure/realtime';
import {PersonalAnalyticsSchema, fetchPersonalAnalytics, type PersonalAnalytics} from '../analytics/api';
import {fetchApprovalDashboard} from '../approvals/api/approvalsApi';
import {ApprovalDashboardSchema, type ApprovalDashboard} from '../approvals/types';
import {
  AttendanceCommandCenterOverviewSchema,
  MyAttendancePolicyAllowancesSchema,
  countByStatus,
  fetchAttendance,
  fetchAttendanceCommandCenterOverview,
  fetchMyAttendancePolicyAllowances,
  type AttendanceCommandCenterOverview,
  type MyAttendancePolicyAllowances,
} from '../attendance/api';
import {useTodayAttendance, type TodayAttendance} from '../attendance/useTodayAttendance';
import {MyTasksResponseSchema, type TaskRow} from '../tasks/api/schemas';
import type {ConfirmedScope} from '../workspaces/types';

import {
  DashboardQuerySchema,
  DashboardSummarySchema,
  fetchDashboardSummary,
  fetchDashboards,
  fetchUpcomingTasks,
  pickDashboard,
  queryDashboard,
  type DashboardListItem,
  type DashboardQuery,
  type DashboardSummary,
} from './api';

/** Events that can change the figures on this screen (verified backend event types). */
export const HOME_REALTIME_PREFIXES: ReadonlyArray<string> = [
  'task.',
  'approval.',
  'project.',
  'milestone.',
  'attendance.',
  'leave.',
];

const CustomDashboardSchema = z.object({
  dashboard: z.object({id: z.string(), name: z.string(), widgets: z.array(z.object({id: z.string(), widgetType: z.string(), title: z.string()}))}),
  query: DashboardQuerySchema,
});
type CustomDashboard = {dashboard: Pick<DashboardListItem, 'id' | 'name' | 'widgets'>; query: DashboardQuery};

export interface HomeDashboardData {
  readonly can: Readonly<
    Record<
      | 'dashboard'
      | 'customDashboard'
      | 'personal'
      | 'tasks'
      | 'approvals'
      | 'attendance'
      | 'checkIn'
      | 'teamAttendance'
      | 'workload'
      | 'hrmsSelfService'
      | 'hrmsManager'
      | 'hrmsAdmin',
      boolean
    >
  >;
  readonly personal: CachedQueryState<PersonalAnalytics>;
  readonly summary: CachedQueryState<DashboardSummary>;
  readonly upcoming: CachedQueryState<TaskRow[]>;
  readonly approvals: CachedQueryState<ApprovalDashboard>;
  readonly attendance: TodayAttendance;
  readonly teamAttendance: QueryState<{total: number; byStatus: Record<string, number>}>;
  readonly commandCenterOverview: CachedQueryState<AttendanceCommandCenterOverview>;
  readonly policyAllowances: CachedQueryState<MyAttendancePolicyAllowances>;
  readonly custom: CachedQueryState<CustomDashboard | null>;
  readonly refreshing: boolean;
  readonly refreshAll: () => void;
}

export function useHomeDashboard(scope: ConfirmedScope): HomeDashboardData {
  const canDashboard = useCapability('dashboard.read', scope) === 'allowed';
  const canCustomDashboard = useCapability('dashboard.custom', scope) === 'allowed';
  const canTasks = useCapability('tasks.read', scope) === 'allowed';
  const canApprovals = useCapability('approvals.read', scope) === 'allowed';
  const canAttendance = useCapability('attendance.view', scope) === 'allowed';
  const canCheckIn = useCapability('attendance.checkIn', scope) === 'allowed';
  const canTeamAttendance = useCapability('attendance.team', scope) === 'allowed';
  const canWorkload = useCapability('workload.read', scope) === 'allowed';
  // GET /me/analytics is never called for guests or external clients (DEC-336).
  const canPersonal = useCapability('analytics.personal', scope) === 'allowed';
  // HRMS hero (DEC-336): self-service for members, Manager hub for approvers, HRMS hub for HR administrators.
  const canHrmsSelf = useCapability('hrms.selfService', scope) === 'allowed';
  const canHrmsManager = useCapability('hrms.managerHub', scope) === 'allowed';
  const canHrmsAnalytics = useCapability('hrms.analytics', scope) === 'allowed';
  const canHrmsSettings = useCapability('hrms.settings', scope) === 'allowed';
  const canHrmsPayroll = useCapability('hrms.payroll', scope) === 'allowed';
  const canHrmsAdmin = canHrmsAnalytics || canHrmsSettings || canHrmsPayroll;

  const personal = useCachedScopedQuery({
    scope,
    key: ['home', 'personal'],
    enabled: canPersonal,
    namespace: 'home.personal.today',
    schema: PersonalAnalyticsSchema,
    load: useCallback((signal: AbortSignal) => fetchPersonalAnalytics(scope, {range: 'TODAY'}, signal), [scope]),
  });

  const summary = useCachedScopedQuery({
    scope,
    key: ['home', 'summary'],
    enabled: canDashboard,
    namespace: 'home.summary',
    schema: DashboardSummarySchema,
    load: useCallback((signal: AbortSignal) => fetchDashboardSummary(scope, signal), [scope]),
  });

  const upcoming = useCachedScopedQuery({
    scope,
    key: ['home', 'upcoming'],
    enabled: canTasks,
    namespace: 'home.upcoming',
    schema: MyTasksResponseSchema,
    load: useCallback((signal: AbortSignal) => fetchUpcomingTasks(scope, signal), [scope]),
  });

  const approvals = useCachedScopedQuery({
    scope,
    key: ['home', 'approvals'],
    enabled: canApprovals,
    namespace: 'home.approvals',
    schema: ApprovalDashboardSchema,
    load: useCallback((signal: AbortSignal) => fetchApprovalDashboard(scope, signal), [scope]),
  });

  const todayKey = toDayKey(new Date());

  const commandCenterOverview = useCachedScopedQuery<AttendanceCommandCenterOverview>({
    scope,
    key: ['home', 'attendance-command-center', todayKey],
    enabled: canAttendance,
    namespace: 'home.attendance.overview',
    schema: AttendanceCommandCenterOverviewSchema,
    load: useCallback((signal: AbortSignal) => fetchAttendanceCommandCenterOverview(scope, {period: 'TODAY'}, signal), [scope]),
  });

  const policyAllowances = useCachedScopedQuery<MyAttendancePolicyAllowances>({
    scope,
    key: ['home', 'attendance-policy-allowances'],
    enabled: canAttendance,
    namespace: 'home.attendance.policyAllowances',
    schema: MyAttendancePolicyAllowancesSchema,
    load: useCallback((signal: AbortSignal) => fetchMyAttendancePolicyAllowances(scope, signal), [scope]),
  });

  const attendance = useTodayAttendance(scope, canAttendance, {
    timezone: policyAllowances.data?.workspaceTimezone ?? commandCenterOverview.data?.selfService?.timezone ?? null,
    serverTimestamp: commandCenterOverview.data?.serverTimestamp ?? null,
    offlineMaxAgeHours: policyAllowances.data?.effectivePolicy?.offlineMaxAgeHours ?? 24,
  });

  const teamAttendance = useScopedQuery({
    scope,
    key: ['home', 'team-attendance', todayKey],
    enabled: canTeamAttendance,
    load: useCallback(
      async (signal: AbortSignal) => {
        const res = await fetchAttendance(scope, {from: todayKey, to: todayKey}, signal);
        if (res == null) {
          return null;
        }
        if (!res.ok) {
          return res;
        }
        return {...res, data: {total: res.data.length, byStatus: countByStatus(res.data)}};
      },
      [scope, todayKey],
    ),
  });

  const custom = useCachedScopedQuery<CustomDashboard | null>({
    scope,
    key: ['home', 'custom-dashboard'],
    enabled: canCustomDashboard,
    namespace: 'home.customDashboard',
    schema: CustomDashboardSchema.nullable(),
    load: useCallback(
      async (signal: AbortSignal) => {
        const list = await fetchDashboards(scope, signal);
        if (list == null || !list.ok) {
          return list;
        }
        const chosen = pickDashboard(list.data);
        if (chosen == null) {
          return {ok: true as const, status: 200, data: null};
        }
        const q = await queryDashboard(scope, chosen.id);
        if (!q.ok) {
          return q;
        }
        return {ok: true as const, status: 200, data: {dashboard: {id: chosen.id, name: chosen.name, widgets: chosen.widgets}, query: q.data}};
      },
      [scope],
    ),
  });

  const refreshers = useRef<Array<() => void>>([]);
  refreshers.current = [
    personal.refresh,
    summary.refresh,
    upcoming.refresh,
    approvals.refresh,
    attendance.refresh,
    teamAttendance.refresh,
    commandCenterOverview.refresh,
    policyAllowances.refresh,
    custom.refresh,
  ];
  const refreshAll = useCallback(() => {
    for (const r of refreshers.current) {
      r();
    }
  }, []);

  // Realtime: coalesce bursts of task/approval events into one refresh.
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onEvent = useCallback(() => {
    if (timer.current != null) {
      return;
    }
    timer.current = setTimeout(() => {
      timer.current = null;
      refreshAll();
    }, 1_000);
  }, [refreshAll]);
  useEffect(
    () => (): void => {
      if (timer.current != null) {
        clearTimeout(timer.current);
      }
    },
    [],
  );
  useRealtimeEventSubscription(scope, HOME_REALTIME_PREFIXES, onEvent);

  const refreshing = personal.refreshing || summary.refreshing || upcoming.refreshing || approvals.refreshing;

  return useMemo(
    () => ({
      can: {
        dashboard: canDashboard,
        customDashboard: canCustomDashboard,
        personal: canPersonal,
        tasks: canTasks,
        approvals: canApprovals,
        attendance: canAttendance,
        checkIn: canCheckIn,
        teamAttendance: canTeamAttendance,
        workload: canWorkload,
        hrmsSelfService: canHrmsSelf,
        hrmsManager: canHrmsManager,
        hrmsAdmin: canHrmsAdmin,
      },
      personal,
      summary,
      upcoming,
      approvals,
      attendance,
      teamAttendance,
      commandCenterOverview,
      policyAllowances,
      custom,
      refreshing,
      refreshAll,
    }),
    [
      canDashboard,
      canCustomDashboard,
      canPersonal,
      canHrmsSelf,
      canHrmsManager,
      canHrmsAdmin,
      canTasks,
      canApprovals,
      canAttendance,
      canCheckIn,
      canTeamAttendance,
      canWorkload,
      personal,
      summary,
      upcoming,
      approvals,
      attendance,
      teamAttendance,
      commandCenterOverview,
      policyAllowances,
      custom,
      refreshing,
      refreshAll,
    ],
  );
}
