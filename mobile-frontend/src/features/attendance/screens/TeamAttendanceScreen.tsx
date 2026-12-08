import {useRoute, type RouteProp} from '@react-navigation/native';
import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {FlatList, Modal, Pressable, RefreshControl, ScrollView, StyleSheet, View} from 'react-native';

import {useCapability} from '../../../access/usePermission';
import {useScopedQuery} from '../../../api/scoped';
import {MetricCard, MetricGrid} from '../../../components/charts';
import {addDays, formatDayKey, formatMinutes, formatTime, toDayKey} from '../../../components/dates';
import {Panel} from '../../../components/Panel';
import {SyncNotice} from '../../../components/SyncNotice';
import {Button} from '../../../design/components/Button';
import {ListRow} from '../../../design/components/ListRow';
import {ScreenState} from '../../../design/components/ScreenState';
import {SearchField} from '../../../design/components/SearchField';
import {StatusTag} from '../../../design/components/StatusTag';
import {Text} from '../../../design/components/Text';
import {TextField} from '../../../design/components/TextField';
import {hairlineWidth, radius, spacing, useTheme} from '../../../design/theme';
import {useCachedScopedQuery} from '../../../infrastructure/offline/useCachedScopedQuery';
import {useIsOnline} from '../../../infrastructure/offline/useConnectivity';
import {useRealtimeEventSubscription} from '../../../infrastructure/realtime';
import type {WorkspaceStackParamList} from '../../../navigation/types';
import {fetchFilterOptions} from '../../analytics/api';
import {useScope} from '../../workspaces';
import {
  AttendanceListSchema,
  TeamPolicyOverviewSchema,
  type AttendanceCalendarDayDetailResponse,
  type AttendanceEmployeeDetail,
  type VerificationTimeline,
  attendanceStatusLabel,
  attendanceStatusSemantic,
  countByStatus,
  decideTrustedDevice,
  decideVerificationReview,
  fetchAttendance,
  fetchAttendanceCalendarDayDetail,
  fetchAttendanceCalendarMatrix,
  fetchAttendanceCommandCenterEmployeeDetail,
  fetchAttendanceCommandCenterExceptions,
  fetchAttendanceCommandCenterFilters,
  fetchAttendanceCommandCenterLiveBoard,
  fetchAttendanceCommandCenterOrgBreakdown,
  fetchAttendanceCommandCenterOverview,
  fetchAttendanceCommandCenterRecords,
  fetchMissingPunchQueueMobile,
  fetchSupervisorCrewRoster,
  fetchTeamPolicyOverview,
  fetchUnifiedAttendanceApprovals,
  fetchVerificationReviews,
  fetchVerificationTimeline,
  fetchWorkspaceTrustedDevices,
} from '../api';
import {MobileOperationsInboxPanel} from '../components/MobileOperationsInboxPanel';
import {MobileSupervisorCrewPanel} from '../components/MobileSupervisorCrewPanel';
import {MobileTeamFieldBoardPanel} from '../components/MobileTeamFieldBoardPanel';
import {TeamMatrixPanel} from '../components/TeamMatrixPanel';

const STATUS_FILTERS = ['ALL', 'PRESENT', 'LATE', 'ON_LEAVE', 'ABSENT'] as const;
const LIVE_STATE_FILTERS = ['ALL', 'WORKING', 'ON_BREAK', 'LATE', 'NOT_CHECKED_IN', 'REMOTE', 'EXCEPTION'] as const;
const REVIEW_CATEGORIES = ['ALL', 'FAILED_VERIFICATION', 'SUSPICIOUS', 'PENDING_OFFLINE', 'SELFIE_FALLBACK'] as const;

/**
 * Manager view of one day's attendance records. The server limits rows to the
 * people this person may see (attendance.view scope); nothing is widened here.
 */
export function TeamAttendanceScreen(): React.JSX.Element {
  const scope = useScope();
  const tokens = useTheme();
  const online = useIsOnline();
  const route = useRoute<RouteProp<WorkspaceStackParamList, 'TeamAttendance'>>();
  const canTeam = useCapability('attendance.team') === 'allowed';
  const canDashboard = useCapability('dashboard.read') === 'allowed';
  const canReviews = useCapability('attendance.reviews') === 'allowed';
  const canApprove = useCapability('attendance.approve') === 'allowed';
  const canManageDevices = useCapability('attendance.manage') === 'allowed';
  const [day, setDay] = useState(() => new Date());
  const [branchId, setBranchId] = useState<string | null>(null);
  const [departmentId, setDepartmentId] = useState<string | null>(null);
  const [teamId, setTeamId] = useState<string | null>(null);
  const [shiftId, setShiftId] = useState<string | null>(null);
  const [workModeFilter, setWorkModeFilter] = useState<string | null>(null);
  const [searchText, setSearchText] = useState('');
  const [recordsPage, setRecordsPage] = useState(1);
  const [status, setStatus] = useState<(typeof STATUS_FILTERS)[number]>('ALL');
  const [liveFilter, setLiveFilter] = useState<(typeof LIVE_STATE_FILTERS)[number]>('ALL');
  const [orgGroupBy, setOrgGroupBy] = useState<'DEPARTMENT' | 'BRANCH'>('DEPARTMENT');
  const [reviewCategory, setReviewCategory] = useState<(typeof REVIEW_CATEGORIES)[number]>('ALL');
  const [inspectedTimeline, setInspectedTimeline] = useState<VerificationTimeline | null>(null);
  const [timelineLoadingId, setTimelineLoadingId] = useState<string | null>(null);
  const [reviewComments, setReviewComments] = useState<Record<string, string>>({});
  const [busyActionId, setBusyActionId] = useState<string | null>(null);
  const [empDetailModal, setEmpDetailModal] = useState<AttendanceEmployeeDetail | null>(null);
  const [calDayDetail, setCalDayDetail] = useState<AttendanceCalendarDayDetailResponse | null>(null);
  const [empDetailLoading, setEmpDetailLoading] = useState(false);
  const [viewTab, setViewTab] = useState<'DAILY' | 'MATRIX' | 'OPS' | 'CREW' | 'FIELD'>(
    route.params?.initialTab ?? 'DAILY',
  );
  const [opsTab, setOpsTab] = useState<'PENDING' | 'MISSING' | 'HISTORY'>('PENDING');

  useEffect(() => {
    if (route.params?.initialTab != null) {
      setViewTab(route.params.initialTab);
    }
  }, [route.params?.initialTab]);
  const [matrixMonthStart, setMatrixMonthStart] = useState(() => new Date(new Date().getFullYear(), new Date().getMonth(), 1));
  const [matrixPage, setMatrixPage] = useState(1);
  const matrixYear = matrixMonthStart.getFullYear();
  const matrixMonth = matrixMonthStart.getMonth() + 1;
  const matrixMonthLabel = matrixMonthStart.toLocaleDateString(undefined, {month: 'long', year: 'numeric'});
  const dayKey = toDayKey(day);
  const isToday = dayKey === toDayKey(new Date());

  const calMatrixQ = useScopedQuery({
    scope,
    key: ['attendance', 'team-matrix', matrixYear, matrixMonth, departmentId, matrixPage],
    enabled: canTeam && viewTab === 'MATRIX',
    load: useCallback(
      (signal: AbortSignal) =>
        fetchAttendanceCalendarMatrix(
          scope,
          {year: matrixYear, month: matrixMonth, departmentId: departmentId ?? undefined, page: matrixPage, pageSize: 20},
          signal,
        ),
      [scope, matrixYear, matrixMonth, departmentId, matrixPage],
    ),
  });

  const ccOverviewQ = useScopedQuery({
    scope,
    key: ['attendance', 'cc-team-overview', dayKey],
    enabled: canTeam && online,
    load: useCallback((signal: AbortSignal) => fetchAttendanceCommandCenterOverview(scope, {date: dayKey}, signal), [scope, dayKey]),
  });
  const liveBoardQ = useScopedQuery({
    scope,
    key: ['attendance', 'cc-live-board', dayKey, liveFilter],
    enabled: canTeam && online,
    load: useCallback(
      (signal: AbortSignal) =>
        fetchAttendanceCommandCenterLiveBoard(
          scope,
          {date: dayKey, ...(liveFilter !== 'ALL' ? {liveStatus: liveFilter} : {}), pageSize: 20},
          signal,
        ),
      [scope, dayKey, liveFilter],
    ),
  });
  const orgBreakdownQ = useScopedQuery({
    scope,
    key: ['attendance', 'cc-org-breakdown', dayKey, orgGroupBy],
    enabled: canTeam && online,
    load: useCallback(
      (signal: AbortSignal) => fetchAttendanceCommandCenterOrgBreakdown(scope, {date: dayKey, groupBy: orgGroupBy}, signal),
      [scope, dayKey, orgGroupBy],
    ),
  });
  const exceptionsQ = useScopedQuery({
    scope,
    key: ['attendance', 'cc-exceptions'],
    enabled: canTeam && online,
    load: useCallback((signal: AbortSignal) => fetchAttendanceCommandCenterExceptions(scope, {pageSize: 15}, signal), [scope]),
  });

  const q = useCachedScopedQuery({
    scope,
    key: ['attendance', 'team', dayKey, departmentId],
    enabled: canTeam,
    namespace: `attendance.team.${dayKey}.${departmentId ?? 'all'}`,
    schema: AttendanceListSchema,
    load: useCallback(
      (signal: AbortSignal) => fetchAttendance(scope, {from: dayKey, to: dayKey, departmentId: departmentId ?? undefined}, signal),
      [scope, dayKey, departmentId],
    ),
  });
  const options = useScopedQuery({
    scope,
    key: ['attendance', 'departments'],
    enabled: canTeam && canDashboard,
    load: useCallback((signal: AbortSignal) => fetchFilterOptions(scope, signal), [scope]),
  });
  const policyOverviewQ = useCachedScopedQuery({
    scope,
    key: ['attendance', 'team-policy-overview'],
    enabled: canTeam && online,
    namespace: 'attendance.teamPolicyOverview',
    schema: TeamPolicyOverviewSchema,
    load: useCallback((signal: AbortSignal) => fetchTeamPolicyOverview(scope, signal), [scope]),
  });
  const pendingReviewsQ = useScopedQuery({
    scope,
    key: ['attendance', 'team-verification-reviews'],
    enabled: canReviews && online,
    load: useCallback((signal: AbortSignal) => fetchVerificationReviews(scope, {status: 'PENDING'}, signal), [scope]),
  });
  const pendingDevicesQ = useScopedQuery({
    scope,
    key: ['attendance', 'team-pending-devices'],
    enabled: canManageDevices && online,
    load: useCallback(
      (signal: AbortSignal) => fetchWorkspaceTrustedDevices(scope, {status: 'PENDING'}, signal),
      [scope],
    ),
  });
  const opsApprovalsQ = useScopedQuery({
    scope,
    key: ['attendance', 'team-ops-approvals', opsTab],
    enabled: canTeam && online && viewTab === 'OPS',
    load: useCallback((signal: AbortSignal) => fetchUnifiedAttendanceApprovals(scope, {tab: opsTab}, signal), [scope, opsTab]),
  });
  const opsMissingQ = useScopedQuery({
    scope,
    key: ['attendance', 'team-ops-missing'],
    enabled: canTeam && online && viewTab === 'OPS',
    load: useCallback((signal: AbortSignal) => fetchMissingPunchQueueMobile(scope, signal), [scope]),
  });
  const ccFiltersQ = useScopedQuery({
    scope,
    key: ['attendance', 'cc-filters'],
    enabled: canTeam && online,
    load: useCallback((signal: AbortSignal) => fetchAttendanceCommandCenterFilters(scope, signal), [scope]),
  });
  const ccRecordsQ = useScopedQuery({
    scope,
    key: [
      'attendance',
      'cc-records',
      dayKey,
      branchId,
      departmentId,
      teamId,
      shiftId,
      workModeFilter,
      status,
      searchText.trim(),
      recordsPage,
    ],
    enabled: canTeam && online && viewTab === 'DAILY',
    load: useCallback(
      (signal: AbortSignal) =>
        fetchAttendanceCommandCenterRecords(
          scope,
          {
            date: dayKey,
            branchId: branchId ?? undefined,
            departmentId: departmentId ?? undefined,
            teamId: teamId ?? undefined,
            shiftId: shiftId ?? undefined,
            workMode: workModeFilter ?? undefined,
            status: status !== 'ALL' ? status : undefined,
            search: searchText.trim() || undefined,
            page: recordsPage,
            pageSize: 25,
          },
          signal,
        ),
      [scope, dayKey, branchId, departmentId, teamId, shiftId, workModeFilter, status, searchText, recordsPage],
    ),
  });
  const crewRosterQ = useScopedQuery({
    scope,
    key: ['attendance', 'team-crew-roster', dayKey, branchId, departmentId, teamId],
    enabled: canTeam && online && viewTab === 'CREW',
    load: useCallback(
      (signal: AbortSignal) =>
        fetchSupervisorCrewRoster(
          scope,
          {
            date: dayKey,
            branchId: branchId ?? undefined,
            departmentId: departmentId ?? undefined,
            teamId: teamId ?? undefined,
          },
          signal,
        ),
      [scope, dayKey, branchId, departmentId, teamId],
    ),
  });
  const departments =
    ccFiltersQ.data?.departments != null && ccFiltersQ.data.departments.length > 0
      ? ccFiltersQ.data.departments
      : options.data?.options.departments ?? [];
  const branches = ccFiltersQ.data?.branches ?? [];
  const teams = ccFiltersQ.data?.teams ?? [];
  const shifts = ccFiltersQ.data?.shifts ?? [];

  const counts = useMemo(() => countByStatus(q.data ?? []), [q.data]);
  const refreshAll = useCallback(() => {
    q.refresh();
    ccOverviewQ.refresh();
    liveBoardQ.refresh();
    orgBreakdownQ.refresh();
    exceptionsQ.refresh();
    pendingReviewsQ.refresh();
    pendingDevicesQ.refresh();
    opsApprovalsQ.refresh();
    opsMissingQ.refresh();
    crewRosterQ.refresh();
    ccRecordsQ.refresh();
    ccFiltersQ.refresh();
  }, [q, ccOverviewQ, liveBoardQ, orgBreakdownQ, exceptionsQ, pendingReviewsQ, pendingDevicesQ, opsApprovalsQ, opsMissingQ, crewRosterQ, ccRecordsQ, ccFiltersQ]);

  const rtTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onRealtime = useCallback(() => {
    if (rtTimer.current != null) {
      return;
    }
    rtTimer.current = setTimeout(() => {
      rtTimer.current = null;
      refreshAll();
    }, 800);
  }, [refreshAll]);
  useEffect(() => {
    return (): void => {
      if (rtTimer.current != null) {
        clearTimeout(rtTimer.current);
      }
    };
  }, []);
  useRealtimeEventSubscription(scope, ['attendance.', 'leave.'], onRealtime);

  const openEmployeeDetail = useCallback(
    (empId: string | null | undefined, targetDateKey?: string) => {
      if (!empId || !online) {
        return;
      }
      setEmpDetailLoading(true);
      setCalDayDetail(null);
      if (targetDateKey) {
        void fetchAttendanceCalendarDayDetail(scope, {employeeId: empId, date: targetDateKey})
          .then(res => {
            if (res?.ok) {
              setEmpDetailModal(res.data);
              setCalDayDetail(res.data);
            }
          })
          .finally(() => setEmpDetailLoading(false));
        return;
      }
      void fetchAttendanceCommandCenterEmployeeDetail(scope, empId, dayKey)
        .then(res => {
          if (res?.ok) {
            setEmpDetailModal(res.data);
          }
        })
        .finally(() => setEmpDetailLoading(false));
    },
    [scope, dayKey, online],
  );
  const filteredReviews = useMemo(
    () =>
      (pendingReviewsQ.data ?? []).filter(
        r => reviewCategory === 'ALL' || r.queueCategory === reviewCategory,
      ),
    [pendingReviewsQ.data, reviewCategory],
  );
  const rows = useMemo(
    () =>
      (q.data ?? [])
        .filter(r => status === 'ALL' || r.status === status)
        .sort((a, b) => (a.user?.displayName ?? a.employee?.fullName ?? '').localeCompare(b.user?.displayName ?? b.employee?.fullName ?? '')),
    [q.data, status],
  );

  if (!canTeam) {
    return <ScreenState kind="denied" message="Team attendance needs permission to approve or manage attendance." />;
  }

  return (
    <FlatList
      style={{backgroundColor: tokens.canvas}}
      data={
        viewTab === 'MATRIX' || viewTab === 'OPS' || viewTab === 'CREW' || viewTab === 'FIELD'
          ? []
          : online && ccRecordsQ.data != null
            ? []
            : q.data != null
              ? rows
              : []
      }
      keyExtractor={r => r.id}
      refreshControl={<RefreshControl refreshing={q.refreshing || ccOverviewQ.refreshing || calMatrixQ.refreshing} onRefresh={() => { refreshAll(); calMatrixQ.refresh(); }} tintColor={tokens.textMuted} />}
      ListHeaderComponent={
        <View>
          <View style={styles.viewTabRow}>
            <Button
              label="Daily"
              size="sm"
              variant={viewTab === 'DAILY' ? 'primary' : 'secondary'}
              onPress={() => setViewTab('DAILY')}
            />
            <Button
              label="Matrix"
              size="sm"
              variant={viewTab === 'MATRIX' ? 'primary' : 'secondary'}
              onPress={() => setViewTab('MATRIX')}
            />
            <Button
              label="Approvals"
              size="sm"
              variant={viewTab === 'OPS' ? 'primary' : 'secondary'}
              onPress={() => setViewTab('OPS')}
            />
            <Button
              label="Crew"
              size="sm"
              variant={viewTab === 'CREW' ? 'primary' : 'secondary'}
              onPress={() => setViewTab('CREW')}
            />
            <Button
              label="Field"
              size="sm"
              variant={viewTab === 'FIELD' ? 'primary' : 'secondary'}
              onPress={() => setViewTab('FIELD')}
            />
          </View>
          {viewTab === 'OPS' && (
            <View style={styles.matrixWrap}>
              <MobileOperationsInboxPanel
                scope={scope}
                online={online}
                canApprove={canApprove}
                items={opsApprovalsQ.data?.items ?? []}
                missingPunches={opsMissingQ.data?.items ?? []}
                tab={opsTab}
                onChangeTab={setOpsTab}
                onRefreshed={refreshAll}
              />
            </View>
          )}
          {viewTab === 'CREW' && (
            <View style={styles.matrixWrap}>
              <MobileSupervisorCrewPanel
                scope={scope}
                online={online}
                canEdit={canApprove || canManageDevices}
                roster={crewRosterQ.data ?? null}
                dayKey={dayKey}
                onMarked={refreshAll}
              />
            </View>
          )}
          {viewTab === 'FIELD' && (
            <View style={styles.matrixWrap}>
              <MobileTeamFieldBoardPanel
                scope={scope}
                online={online}
                canApprove={canApprove || canManageDevices}
                dayKey={dayKey}
                onRefreshed={refreshAll}
              />
            </View>
          )}
          {viewTab === 'MATRIX' && (
            <View style={styles.matrixWrap}>
              <TeamMatrixPanel
                matrix={calMatrixQ.data ?? null}
                loading={calMatrixQ.status === 'loading'}
                monthLabel={matrixMonthLabel}
                onPrevMonth={() => {
                  setMatrixMonthStart(m => new Date(m.getFullYear(), m.getMonth() - 1, 1));
                  setMatrixPage(1);
                }}
                onNextMonth={() => {
                  setMatrixMonthStart(m => new Date(m.getFullYear(), m.getMonth() + 1, 1));
                  setMatrixPage(1);
                }}
                onPageChange={setMatrixPage}
                onInspectCell={(empId, dk) => openEmployeeDetail(empId, dk)}
              />
            </View>
          )}
          <View style={styles.dayBar}>
            <Button label="Previous" variant="ghost" size="sm" onPress={() => setDay(d => addDays(d, -1))} />
            <Text variant="labelMd" accessibilityRole="header">
              {isToday ? 'Today' : formatDayKey(dayKey)}
            </Text>
            <Button label="Next" variant="ghost" size="sm" disabled={isToday} onPress={() => setDay(d => addDays(d, 1))} />
          </View>
          <View style={{paddingHorizontal: spacing.base, marginBottom: spacing.xs}}>
            <SearchField
              value={searchText}
              onChangeText={t => {
                setSearchText(t);
                setRecordsPage(1);
              }}
              placeholder="Search team member, code, or status..."
            />
          </View>
          {departments.length > 0 && (
            <Chips
              items={[{id: null as string | null, name: 'All depts'}, ...departments]}
              selected={departmentId}
              onSelect={v => {
                setDepartmentId(v);
                setRecordsPage(1);
              }}
            />
          )}
          {branches.length > 0 && (
            <Chips
              items={[{id: null as string | null, name: 'All branches'}, ...branches]}
              selected={branchId}
              onSelect={v => {
                setBranchId(v);
                setRecordsPage(1);
              }}
            />
          )}
          {teams.length > 0 && (
            <Chips
              items={[{id: null as string | null, name: 'All teams'}, ...teams]}
              selected={teamId}
              onSelect={v => {
                setTeamId(v);
                setRecordsPage(1);
              }}
            />
          )}
          {shifts.length > 0 && (
            <Chips
              items={[{id: null as string | null, name: 'All shifts'}, ...shifts]}
              selected={shiftId}
              onSelect={v => {
                setShiftId(v);
                setRecordsPage(1);
              }}
            />
          )}
          <Chips
            items={[
              {id: null as string | null, name: 'All modes'},
              ...(ccFiltersQ.data?.workModes ?? ['ON_SITE', 'REMOTE', 'HYBRID', 'FIELD']).map(m => ({
                id: m as string | null,
                name: m.replace(/_/g, ' '),
              })),
            ]}
            selected={workModeFilter}
            onSelect={v => {
              setWorkModeFilter(v);
              setRecordsPage(1);
            }}
          />
          {online && ccRecordsQ.data != null && (
            <Panel
              title={`Workforce Records (${ccRecordsQ.data.pagination.total})`}
            >
              {ccRecordsQ.data.items.length === 0 ? (
                <Text variant="bodySm" color="muted">
                  No attendance records match the selected filters.
                </Text>
              ) : (
                ccRecordsQ.data.items.map(rec => (
                  <ListRow
                    key={rec.id}
                    title={rec.employee?.fullName ?? 'Employee'}
                    subtitle={[
                      rec.employee?.department?.name ?? rec.employee?.branch?.name,
                      rec.workMode ? rec.workMode.replace(/_/g, ' ') : null,
                      rec.checkInAt != null ? `In ${formatTime(rec.checkInAt)}` : null,
                      rec.checkOutAt != null ? `Out ${formatTime(rec.checkOutAt)} · ${formatMinutes(rec.workMinutes)}` : null,
                      rec.verificationStatus && rec.verificationStatus !== 'VERIFIED' ? rec.verificationStatus : null,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                    onPress={() => openEmployeeDetail(rec.employeeId, rec.dateKey)}
                    trailing={<StatusTag label={attendanceStatusLabel(rec.status)} semantic={attendanceStatusSemantic(rec.status)} />}
                  />
                ))
              )}
              {(ccRecordsQ.data.pagination.page > 1 || ccRecordsQ.data.pagination.hasMore) && (
                <View style={styles.viewTabRow}>
                  <Button
                    label="‹ Prev page"
                    size="sm"
                    variant="ghost"
                    disabled={ccRecordsQ.data.pagination.page <= 1}
                    onPress={() => setRecordsPage(p => Math.max(1, p - 1))}
                  />
                  <Text variant="caption" color="muted" style={{alignSelf: 'center'}}>
                    Page {ccRecordsQ.data.pagination.page} / {ccRecordsQ.data.pagination.totalPages}
                  </Text>
                  <Button
                    label="Next page ›"
                    size="sm"
                    variant="ghost"
                    disabled={!ccRecordsQ.data.pagination.hasMore}
                    onPress={() => setRecordsPage(p => p + 1)}
                  />
                </View>
              )}
            </Panel>
          )}
          <SyncNotice stale={q.stale} syncedAt={q.syncedAt} offline={!online} />
          {ccOverviewQ.data != null && (
            <View style={{paddingHorizontal: spacing.base, marginBottom: spacing.sm}}>
              <MetricGrid>
                <MetricCard label="Working now" value={ccOverviewQ.data.summary.currentlyWorking} onPress={() => setLiveFilter('WORKING')} />
                <MetricCard label="On break" value={ccOverviewQ.data.summary.employeesOnBreak} onPress={() => setLiveFilter('ON_BREAK')} />
                <MetricCard
                  label="Late"
                  value={ccOverviewQ.data.summary.lateArrivals}
                  tone={ccOverviewQ.data.summary.lateArrivals > 0 ? 'warning' : 'default'}
                  onPress={() => setLiveFilter('LATE')}
                />
                <MetricCard
                  label="Rate"
                  value={ccOverviewQ.data.summary.attendanceRate != null ? `${ccOverviewQ.data.summary.attendanceRate}%` : 'N/A'}
                  onPress={() => setLiveFilter('ALL')}
                />
              </MetricGrid>
              <Text variant="caption" color="muted" style={{marginTop: spacing.xs}}>
                Scheduled: {ccOverviewQ.data.summary.scheduledWorkforce} · Not checked in: {ccOverviewQ.data.summary.notYetCheckedIn} · Absent:{' '}
                {ccOverviewQ.data.summary.absentEmployees} · Remote: {ccOverviewQ.data.summary.remoteAndWfhEmployees}
              </Text>
              <Chips
                items={LIVE_STATE_FILTERS.map(f => ({id: f as string | null, name: f === 'ALL' ? 'Live: All' : f.replace(/_/g, ' ')}))}
                selected={liveFilter}
                onSelect={id => setLiveFilter((id ?? 'ALL') as (typeof LIVE_STATE_FILTERS)[number])}
              />
              {liveBoardQ.data != null && liveBoardQ.data.items.length > 0 && liveFilter !== 'ALL' && (
                <Panel title={`Live Workforce (${liveBoardQ.data.items.length})`}>
                  {liveBoardQ.data.items.slice(0, 8).map(lr => (
                    <ListRow
                      key={lr.employeeId}
                      title={lr.fullName}
                      subtitle={`${lr.liveState.replace(/_/g, ' ')} · ${lr.departmentName ?? 'No dept'} · ${lr.assignedShift.startTime}–${lr.assignedShift.endTime}`}
                      onPress={() => openEmployeeDetail(lr.employeeId)}
                      trailing={<StatusTag label={lr.workMode} semantic="neutral" />}
                    />
                  ))}
                </Panel>
              )}
              {orgBreakdownQ.data != null && orgBreakdownQ.data.items.length > 0 && (
                <Panel
                  title={`${orgGroupBy === 'DEPARTMENT' ? 'Department' : 'Branch'} Coverage`}
                  action={{
                    label: orgGroupBy === 'DEPARTMENT' ? 'By Branch' : 'By Dept',
                    onPress: () => setOrgGroupBy(g => (g === 'DEPARTMENT' ? 'BRANCH' : 'DEPARTMENT')),
                  }}
                >
                  {orgBreakdownQ.data.items.slice(0, 5).map(u => (
                    <ListRow
                      key={u.id}
                      title={u.name}
                      subtitle={`${u.currentlyWorkingCount} working · ${u.lateArrivalsCount} late · ${u.absentCount} absent`}
                      trailing={<StatusTag label={u.attendanceRate != null ? `${u.attendanceRate}%` : 'N/A'} semantic="info" />}
                    />
                  ))}
                </Panel>
              )}
              {exceptionsQ.data != null && exceptionsQ.data.total > 0 && (
                <Panel title={`Unified Exceptions (${exceptionsQ.data.total})`}>
                  {exceptionsQ.data.items.slice(0, 5).map(ex => (
                    <ListRow
                      key={ex.exceptionKey}
                      title={ex.employeeName}
                      subtitle={`${ex.category.replace(/_/g, ' ')} · ${ex.reason}`}
                      onPress={() => openEmployeeDetail(ex.employeeId)}
                      trailing={<StatusTag label={ex.severity} semantic={ex.severity === 'CRITICAL' || ex.severity === 'HIGH' ? 'danger' : 'warning'} />}
                    />
                  ))}
                </Panel>
              )}
            </View>
          )}
          {q.data != null && (
            <>
              <MetricGrid>
                <MetricCard label="Present" value={counts.PRESENT ?? 0} onPress={() => setStatus('PRESENT')} />
                <MetricCard label="Late" value={counts.LATE ?? 0} tone={(counts.LATE ?? 0) > 0 ? 'warning' : 'default'} onPress={() => setStatus('LATE')} />
                <MetricCard label="On leave" value={counts.ON_LEAVE ?? 0} onPress={() => setStatus('ON_LEAVE')} />
                <MetricCard label="Absent" value={counts.ABSENT ?? 0} tone={(counts.ABSENT ?? 0) > 0 ? 'danger' : 'default'} onPress={() => setStatus('ABSENT')} />
              </MetricGrid>
              <Text variant="caption" color="muted" style={styles.note}>
                Records for this day. People with no record are not listed.
              </Text>
              {policyOverviewQ.data != null && (
                <Text variant="caption" color="secondary" style={styles.note}>
                  Team policy coverage: {policyOverviewQ.data.summary.totalEmployees} staff ·{' '}
                  {policyOverviewQ.data.summary.activeWaivers} active waiver(s) ·{' '}
                  {policyOverviewQ.data.summary.openExceptions} 30d open exception(s)
                </Text>
              )}
              <Chips
                items={STATUS_FILTERS.map(s => ({id: s as string | null, name: s === 'ALL' ? 'All' : attendanceStatusLabel(s)}))}
                selected={status}
                onSelect={id => setStatus((id ?? 'ALL') as (typeof STATUS_FILTERS)[number])}
              />
              {online && canReviews && (pendingReviewsQ.data ?? []).length > 0 && (
                <Panel title={`Verification & Risk Inbox (${filteredReviews.length}/${pendingReviewsQ.data?.length ?? 0})`}>
                  <View style={styles.inboxWrap}>
                    <Chips
                      items={REVIEW_CATEGORIES.map(c => ({id: c as string | null, name: c === 'ALL' ? 'All Flags' : c.replace(/_/g, ' ')}))}
                      selected={reviewCategory}
                      onSelect={id => setReviewCategory((id ?? 'ALL') as (typeof REVIEW_CATEGORIES)[number])}
                    />
                    {filteredReviews.slice(0, 6).map(rev => (
                      <View key={rev.id} style={styles.reviewCard}>
                        <View style={styles.reviewHead}>
                          <Text variant="labelSm">
                            {rev.employee?.fullName || [rev.employee?.firstName, rev.employee?.lastName].filter(Boolean).join(' ') || 'Employee'}
                          </Text>
                          <StatusTag
                            label={`${rev.riskLevel} (${rev.riskScore})`}
                            semantic={rev.riskLevel === 'HIGH' || rev.riskLevel === 'CRITICAL' ? 'danger' : 'warning'}
                          />
                        </View>
                        <Text variant="caption" color="muted">
                          {rev.queueCategory.replace(/_/g, ' ')} ·{' '}
                          {(rev.riskSignals ?? rev.reasonCodes ?? []).join(', ') || 'Needs review'}
                        </Text>
                        <Button
                          label="Inspect Verification Evidence"
                          size="sm"
                          variant="ghost"
                          loading={timelineLoadingId === rev.id}
                          onPress={() => {
                            if (!rev.attendanceRecordId) {
                              return;
                            }
                            setTimelineLoadingId(rev.id);
                            void fetchVerificationTimeline(scope, rev.attendanceRecordId)
                              .then(res => {
                                if (res?.ok) {
                                  setInspectedTimeline(res.data);
                                }
                              })
                              .finally(() => setTimelineLoadingId(null));
                          }}
                        />
                        {inspectedTimeline != null && inspectedTimeline.attendanceRecordId === rev.attendanceRecordId && (
                          <View style={styles.evidenceBox}>
                            <Text variant="labelSm">
                              Evidence Timeline · {inspectedTimeline.verificationStatus ?? 'PENDING'} · Risk{' '}
                              {inspectedTimeline.riskLevel ?? 'LOW'} ({inspectedTimeline.riskScore ?? 0})
                            </Text>
                            {inspectedTimeline.timeline.map(ev => (
                              <View key={ev.id} style={styles.evidenceItem}>
                                <Text variant="caption">
                                  {ev.eventType} ({ev.method} · {ev.workMode}) · Geo {ev.geofenceStatus ?? '—'} · Net {ev.networkStatus ?? '—'} · Dev {ev.deviceTrustStatus ?? '—'}
                                </Text>
                                {(ev.verificationResults ?? []).map((vr, idx) => (
                                  <Text key={`${vr.method}-${idx}`} variant="caption" color="muted">
                                    • {vr.method}: {vr.status}{vr.reason ? ` (${vr.reason})` : ''}
                                  </Text>
                                ))}
                              </View>
                            ))}
                            <Button label="Close Evidence" size="sm" variant="ghost" onPress={() => setInspectedTimeline(null)} />
                          </View>
                        )}
                        {canApprove && (
                          <>
                            <TextField
                              value={reviewComments[rev.id] ?? ''}
                              onChangeText={t => setReviewComments(prev => ({...prev, [rev.id]: t}))}
                              placeholder="Mandatory audit decision note..."
                              accessibilityLabel="Reviewer audit decision note"
                            />
                            <View style={styles.reviewBtns}>
                              <Button
                                label="Approve"
                                size="sm"
                                variant="primary"
                                loading={busyActionId === rev.id}
                                onPress={() => {
                                  const note = (reviewComments[rev.id] ?? '').trim();
                                  if (note.length < 3) {
                                    return;
                                  }
                                  setBusyActionId(rev.id);
                                  void decideVerificationReview(scope, rev.id, 'APPROVE', note)
                                    .then(() => {
                                      setReviewComments(prev => ({...prev, [rev.id]: ''}));
                                      pendingReviewsQ.refresh();
                                      q.refresh();
                                    })
                                    .finally(() => setBusyActionId(null));
                                }}
                              />
                              <Button
                                label="Request Evidence"
                                size="sm"
                                variant="secondary"
                                loading={busyActionId === rev.id}
                                onPress={() => {
                                  const note = (reviewComments[rev.id] ?? '').trim();
                                  if (note.length < 3) {
                                    return;
                                  }
                                  setBusyActionId(rev.id);
                                  void decideVerificationReview(scope, rev.id, 'REQUEST_MORE_EVIDENCE', note)
                                    .then(() => {
                                      setReviewComments(prev => ({...prev, [rev.id]: ''}));
                                      pendingReviewsQ.refresh();
                                    })
                                    .finally(() => setBusyActionId(null));
                                }}
                              />
                              <Button
                                label="Reject"
                                size="sm"
                                variant="destructive"
                                loading={busyActionId === rev.id}
                                onPress={() => {
                                  const note = (reviewComments[rev.id] ?? '').trim();
                                  if (note.length < 3) {
                                    return;
                                  }
                                  setBusyActionId(rev.id);
                                  void decideVerificationReview(scope, rev.id, 'REJECT', note)
                                    .then(() => {
                                      setReviewComments(prev => ({...prev, [rev.id]: ''}));
                                      pendingReviewsQ.refresh();
                                      q.refresh();
                                    })
                                    .finally(() => setBusyActionId(null));
                                }}
                              />
                            </View>
                          </>
                        )}
                      </View>
                    ))}
                  </View>
                </Panel>
              )}
              {online && canManageDevices && (pendingDevicesQ.data ?? []).length > 0 && (
                <Panel title={`Pending Device Trust Approvals (${pendingDevicesQ.data?.length ?? 0})`}>
                  <View style={styles.inboxWrap}>
                    {(pendingDevicesQ.data ?? []).map(dev => (
                      <View key={dev.id} style={styles.reviewCard}>
                        <Text variant="labelSm">
                          {dev.employee?.fullName || [dev.employee?.firstName, dev.employee?.lastName].filter(Boolean).join(' ') || 'Employee'} ·{' '}
                          {dev.deviceLabel ?? dev.platform}
                        </Text>
                        <View style={styles.reviewBtns}>
                          <Button
                            label="Approve Device"
                            size="sm"
                            variant="primary"
                            loading={busyActionId === dev.id}
                            onPress={() => {
                              setBusyActionId(dev.id);
                              void decideTrustedDevice(scope, dev.id, 'APPROVE', 'Approved via mobile team hub')
                                .then(() => pendingDevicesQ.refresh())
                                .finally(() => setBusyActionId(null));
                            }}
                          />
                          <Button
                            label="Block"
                            size="sm"
                            variant="destructive"
                            loading={busyActionId === dev.id}
                            onPress={() => {
                              setBusyActionId(dev.id);
                              void decideTrustedDevice(scope, dev.id, 'BLOCK', 'Blocked via mobile team hub')
                                .then(() => pendingDevicesQ.refresh())
                                .finally(() => setBusyActionId(null));
                            }}
                          />
                        </View>
                      </View>
                    ))}
                  </View>
                </Panel>
              )}
            </>
          )}
        </View>
      }
      ListEmptyComponent={
        viewTab === 'MATRIX' ||
        viewTab === 'OPS' ||
        viewTab === 'CREW' ||
        viewTab === 'FIELD' ||
        (online && ccRecordsQ.data != null) ? null : q.data == null ? (
          q.status === 'loading' ? (
            <ScreenState kind="loading" />
          ) : (
            <ScreenState kind={q.status === 'offline' ? 'offline' : q.status === 'denied' ? 'denied' : 'error'} message={q.error} onRetry={q.refresh} />
          )
        ) : (
          <ScreenState kind="empty" message="No records match." />
        )
      }
      renderItem={({item}) => (
        <ListRow
          title={item.user?.displayName ?? item.employee?.fullName ?? 'Team member'}
          subtitle={[
            item.employee?.department?.name,
            `In ${formatTime(item.checkInAt)}`,
            item.checkOutAt != null ? `Out ${formatTime(item.checkOutAt)} · ${formatMinutes(item.workMinutes)}` : null,
            item.verificationStatus && item.verificationStatus !== 'VERIFIED' ? item.verificationStatus : null,
            item.riskLevel && item.riskLevel !== 'LOW' ? `${item.riskLevel} (${item.riskScore ?? 0})` : null,
          ]
            .filter(Boolean)
            .join(' · ')}
          onPress={() => openEmployeeDetail(item.employee?.id)}
          trailing={<StatusTag label={attendanceStatusLabel(item.status)} semantic={attendanceStatusSemantic(item.status)} />}
        />
      )}
      ListFooterComponent={
        <Modal
          visible={empDetailModal != null}
          animationType="slide"
          transparent
          onRequestClose={() => setEmpDetailModal(null)}
        >
          <View style={styles.modalBackdrop}>
            <View style={[styles.modalCard, {backgroundColor: tokens.surface, borderColor: tokens.borderDefault}]}>
              <Text variant="headingSm">{empDetailModal?.employee.fullName ?? 'Employee Detail'}</Text>
              <Text variant="caption" color="muted">
                {empDetailModal?.employee.employeeCode ?? ''} · {empDetailModal?.employee.departmentName ?? 'No dept'} ·{' '}
                {empDetailModal?.dateKey ?? ''}
              </Text>
              {empDetailModal?.schedule?.shift != null && (
                <Text variant="bodySm" color="secondary" style={{marginTop: spacing.xs}}>
                  Shift: {empDetailModal.schedule.shift.name} ({empDetailModal.schedule.shift.startTime}–
                  {empDetailModal.schedule.shift.endTime})
                </Text>
              )}
              {empDetailModal?.record != null ? (
                <View style={{marginTop: spacing.sm, gap: spacing.xs}}>
                  <Text variant="bodySm">
                    Status: {empDetailModal.record.status} · Worked: {formatMinutes(empDetailModal.record.workMinutes)}
                    {empDetailModal.record.lateMinutes > 0 ? ` · Late ${empDetailModal.record.lateMinutes}m` : ''}
                  </Text>
                  <Text variant="caption" color="muted">
                    In {formatTime(empDetailModal.record.checkInAt)} · Out {formatTime(empDetailModal.record.checkOutAt)} ·{' '}
                    Verification {empDetailModal.record.verificationStatus}
                  </Text>
                </View>
              ) : (
                <Text variant="caption" color="muted" style={{marginTop: spacing.sm}}>
                  No attendance record for this date.
                </Text>
              )}
              {calDayDetail != null && (
                <View style={styles.calDetailBox}>
                  <Text variant="caption" color="secondary">
                    Calendar Status: {calDayDetail.calendarCell.primaryStatus} · Payable {calDayDetail.calendarCell.payroll.payableUnits}d
                    {calDayDetail.calendarCell.payroll.isLocked ? ' · Period Locked' : ''}
                  </Text>
                  {calDayDetail.timeline.slice(0, 6).map(evt => (
                    <Text key={evt.id} variant="caption" color="muted">
                      • {evt.label}: {evt.startAt ? formatTime(evt.startAt) : '—'}
                      {evt.endAt ? ` – ${formatTime(evt.endAt)}` : ''}
                    </Text>
                  ))}
                </View>
              )}
              {empDetailLoading && <Text variant="caption" color="muted">Refreshing…</Text>}
              <View style={{marginTop: spacing.md}}>
                <Button label="Close" variant="secondary" onPress={() => setEmpDetailModal(null)} />
              </View>
            </View>
          </View>
        </Modal>
      }
    />
  );
}

function Chips({
  items,
  selected,
  onSelect,
}: {
  items: ReadonlyArray<{id: string | null; name: string}>;
  selected: string | null;
  onSelect: (id: string | null) => void;
}): React.JSX.Element {
  const tokens = useTheme();
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
      {items.map(i => {
        const on = i.id === selected;
        return (
          <Pressable
            key={i.id ?? 'all'}
            accessibilityRole="radio"
            accessibilityState={{selected: on}}
            onPress={() => onSelect(i.id)}
            style={[styles.chip, {borderColor: on ? tokens.brandPrimary : tokens.borderDefault, backgroundColor: tokens.surface}]}
          >
            <Text variant="labelSm" color={on ? 'brand' : 'secondary'}>
              {i.name}
            </Text>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  viewTabRow: {flexDirection: 'row', gap: spacing.sm, paddingHorizontal: spacing.base, paddingTop: spacing.sm},
  matrixWrap: {paddingHorizontal: spacing.base, paddingBottom: spacing.sm},
  calDetailBox: {marginTop: spacing.sm, gap: spacing.xs},
  dayBar: {flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: spacing.sm, paddingVertical: spacing.sm},
  chips: {gap: spacing.sm, paddingHorizontal: spacing.base, paddingVertical: spacing.sm},
  chip: {minHeight: 36, paddingHorizontal: spacing.md, justifyContent: 'center', borderRadius: radius.full, borderWidth: hairlineWidth},
  note: {paddingHorizontal: spacing.base, paddingTop: spacing.xs},
  inboxWrap: {gap: spacing.sm},
  reviewCard: {gap: spacing.xs, paddingBottom: spacing.xs},
  reviewHead: {flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm},
  reviewBtns: {flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs},
  evidenceBox: {gap: 4, paddingLeft: spacing.xs, paddingTop: spacing.xs},
  evidenceItem: {gap: 2},
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.45)',
    justifyContent: 'center',
    padding: spacing.base,
  },
  modalCard: {
    borderRadius: radius.lg,
    borderWidth: hairlineWidth,
    padding: spacing.base,
    gap: spacing.xs,
  },
});
