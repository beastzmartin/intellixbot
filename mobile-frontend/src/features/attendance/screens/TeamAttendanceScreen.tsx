import {useRoute, type RouteProp} from '@react-navigation/native';
import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {FlatList, RefreshControl, ScrollView, StyleSheet, View} from 'react-native';

import {useCapability} from '../../../access/usePermission';
import {useScopedQuery} from '../../../api/scoped';
import {MetricCard, MetricGrid} from '../../../components/charts';
import {addDays, formatDayKey, formatMinutes, formatTime, toDayKey} from '../../../components/dates';
import {Panel} from '../../../components/Panel';
import {SyncNotice} from '../../../components/SyncNotice';
import {Button} from '../../../design/components/Button';
import {Chip} from '../../../design/components/Chip';
import {MoreOptionsToggle} from '../../../design/components/Disclosure';
import {IconButton} from '../../../design/components/IconButton';
import {ListRow} from '../../../design/components/ListRow';
import {ScreenState} from '../../../design/components/ScreenState';
import {SearchField} from '../../../design/components/SearchField';
import {Sheet} from '../../../design/components/Sheet';
import {SkeletonList} from '../../../design/components/Skeleton';
import {StatusTag} from '../../../design/components/StatusTag';
import {Text} from '../../../design/components/Text';
import {TextField} from '../../../design/components/TextField';
import {Toast} from '../../../design/components/Toast';
import {sizes, spacing, useTheme} from '../../../design/theme';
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
  const canOps = useCapability('attendance.ops') === 'allowed';
  const canField = useCapability('attendance.field') === 'allowed';
  const canEditAtt = useCapability('attendance.edit') === 'allowed';
  const canDashboard = useCapability('dashboard.read') === 'allowed';
  const canReviews = useCapability('attendance.reviews') === 'allowed';
  const canApprove = useCapability('attendance.approve') === 'allowed';
  const canManageDevices = useCapability('attendance.devices') === 'allowed';
  const anyTeamSurface = canTeam || canOps || canField;
  const availableTabs = useMemo(
    () =>
      (
        [
          ...(canTeam ? [{key: 'DAILY', label: 'Daily'} as const] : []),
          ...(canTeam ? [{key: 'MATRIX', label: 'Matrix'} as const] : []),
          ...(canOps ? [{key: 'OPS', label: 'Approvals'} as const] : []),
          ...(canTeam ? [{key: 'CREW', label: 'Crew'} as const] : []),
          ...(canField ? [{key: 'FIELD', label: 'Field'} as const] : []),
        ] as const
      ),
    [canField, canOps, canTeam],
  );
  const defaultTab = availableTabs[0]?.key ?? 'DAILY';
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
  const [filterOpen, setFilterOpen] = useState(false);
  const [insightsOpen, setInsightsOpen] = useState(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [viewTab, setViewTab] = useState<'DAILY' | 'MATRIX' | 'OPS' | 'CREW' | 'FIELD'>(() => {
    const requested = route.params?.initialTab;
    return requested != null && availableTabs.some(t => t.key === requested) ? requested : defaultTab;
  });
  const [opsTab, setOpsTab] = useState<'PENDING' | 'MISSING' | 'HISTORY'>('PENDING');

  useEffect(() => {
    if (toastMessage == null) {
      return;
    }
    const timer = setTimeout(() => setToastMessage(null), 3500);
    return () => clearTimeout(timer);
  }, [toastMessage]);

  useEffect(() => {
    const requested = route.params?.initialTab;
    if (requested != null && availableTabs.some(t => t.key === requested)) {
      setViewTab(requested);
    } else if (!availableTabs.some(t => t.key === viewTab)) {
      setViewTab(defaultTab);
    }
  }, [availableTabs, defaultTab, route.params?.initialTab, viewTab]);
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
    enabled: canTeam && online && viewTab === 'DAILY',
    load: useCallback((signal: AbortSignal) => fetchAttendanceCommandCenterOverview(scope, {date: dayKey}, signal), [scope, dayKey]),
  });
  const liveBoardQ = useScopedQuery({
    scope,
    key: ['attendance', 'cc-live-board', dayKey, liveFilter],
    enabled: canTeam && online && viewTab === 'DAILY',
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
    enabled: canTeam && online && viewTab === 'DAILY',
    load: useCallback(
      (signal: AbortSignal) => fetchAttendanceCommandCenterOrgBreakdown(scope, {date: dayKey, groupBy: orgGroupBy}, signal),
      [scope, dayKey, orgGroupBy],
    ),
  });
  const exceptionsQ = useScopedQuery({
    scope,
    key: ['attendance', 'cc-exceptions'],
    enabled: canTeam && online && viewTab === 'DAILY',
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
    enabled: canOps && online && viewTab === 'OPS',
    load: useCallback((signal: AbortSignal) => fetchUnifiedAttendanceApprovals(scope, {tab: opsTab}, signal), [scope, opsTab]),
  });
  const opsMissingQ = useScopedQuery({
    scope,
    key: ['attendance', 'team-ops-missing'],
    enabled: canOps && online && viewTab === 'OPS',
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

  const activeFilterCount =
    (branchId != null ? 1 : 0) +
    (departmentId != null ? 1 : 0) +
    (teamId != null ? 1 : 0) +
    (shiftId != null ? 1 : 0) +
    (workModeFilter != null ? 1 : 0) +
    (status !== 'ALL' ? 1 : 0);

  if (!anyTeamSurface || availableTabs.length === 0) {
    return <ScreenState kind="denied" message="Team attendance needs permission to approve, edit, manage, or view field attendance." />;
  }

  return (
    <View style={[styles.flex, {backgroundColor: tokens.canvas}]}>
      <FlatList
        style={styles.flex}
        contentContainerStyle={styles.listContent}
        data={
          viewTab !== 'DAILY'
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
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.viewTabRow}
              accessibilityRole="radiogroup"
              accessibilityLabel="Team attendance views"
            >
              {availableTabs.map(tab => (
                <Chip
                  key={tab.key}
                  label={tab.label}
                  role="radio"
                  selected={viewTab === tab.key}
                  accessibilityLabel={`${tab.label} view`}
                  onPress={() => setViewTab(tab.key)}
                />
              ))}
            </ScrollView>

            {(viewTab === 'DAILY' || viewTab === 'CREW' || viewTab === 'FIELD') && (
              <View style={styles.dayBar}>
                <Button
                  label="Previous"
                  icon="chevron-left"
                  variant="ghost"
                  size="sm"
                  accessibilityLabel="Previous day"
                  onPress={() => setDay(d => addDays(d, -1))}
                />
                <Text variant="labelMd" accessibilityRole="header">
                  {isToday ? 'Today' : formatDayKey(dayKey)}
                </Text>
                <Button
                  label="Next"
                  icon="chevron-right"
                  variant="ghost"
                  size="sm"
                  disabled={isToday}
                  accessibilityLabel="Next day"
                  onPress={() => setDay(d => addDays(d, 1))}
                />
              </View>
            )}

            {viewTab === 'OPS' && canOps && (
              <View style={styles.matrixWrap}>
                <MobileOperationsInboxPanel
                  scope={scope}
                  online={online}
                  canApprove={canApprove}
                  canEdit={canEditAtt || canManageDevices}
                  items={opsApprovalsQ.data?.items ?? []}
                  missingPunches={opsMissingQ.data?.items ?? []}
                  tab={opsTab}
                  onChangeTab={setOpsTab}
                  onRefreshed={refreshAll}
                />
              </View>
            )}

            {viewTab === 'CREW' && canTeam && (
              <View style={styles.matrixWrap}>
                <MobileSupervisorCrewPanel
                  scope={scope}
                  online={online}
                  canEdit={canApprove || canEditAtt || canManageDevices}
                  roster={crewRosterQ.data ?? null}
                  dayKey={dayKey}
                  onMarked={refreshAll}
                />
              </View>
            )}

            {viewTab === 'FIELD' && canField && (
              <View style={styles.matrixWrap}>
                <MobileTeamFieldBoardPanel
                  scope={scope}
                  online={online}
                  canView={canField}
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

            {viewTab === 'DAILY' && (
              <>
                <View style={styles.searchFilterRow}>
                  <View style={styles.flex}>
                    <SearchField
                      value={searchText}
                      onChangeText={t => {
                        setSearchText(t);
                        setRecordsPage(1);
                      }}
                      placeholder="Search team member, code, or status..."
                      accessibilityLabel="Search team attendance records"
                    />
                  </View>
                  <IconButton
                    icon="filter"
                    label={activeFilterCount > 0 ? `Filters, ${activeFilterCount} active` : 'Filter records'}
                    active={activeFilterCount > 0}
                    badge={activeFilterCount > 0}
                    onPress={() => setFilterOpen(true)}
                  />
                </View>

                <SyncNotice stale={q.stale} syncedAt={q.syncedAt} offline={!online} />

                {ccOverviewQ.data != null ? (
                  <View style={styles.overviewWrap}>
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
                    <Text variant="caption" color="muted" style={styles.summaryMeta}>
                      Scheduled: {ccOverviewQ.data.summary.scheduledWorkforce} · Not checked in: {ccOverviewQ.data.summary.notYetCheckedIn} · Absent:{' '}
                      {ccOverviewQ.data.summary.absentEmployees} · Remote: {ccOverviewQ.data.summary.remoteAndWfhEmployees}
                    </Text>
                  </View>
                ) : q.data != null ? (
                  <View style={styles.overviewWrap}>
                    <MetricGrid>
                      <MetricCard label="Present" value={counts.PRESENT ?? 0} onPress={() => setStatus('PRESENT')} />
                      <MetricCard label="Late" value={counts.LATE ?? 0} tone={(counts.LATE ?? 0) > 0 ? 'warning' : 'default'} onPress={() => setStatus('LATE')} />
                      <MetricCard label="On leave" value={counts.ON_LEAVE ?? 0} onPress={() => setStatus('ON_LEAVE')} />
                      <MetricCard label="Absent" value={counts.ABSENT ?? 0} tone={(counts.ABSENT ?? 0) > 0 ? 'danger' : 'default'} onPress={() => setStatus('ABSENT')} />
                    </MetricGrid>
                  </View>
                ) : null}

                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={styles.chips}
                  accessibilityRole="radiogroup"
                  accessibilityLabel="Filter by daily status"
                >
                  {STATUS_FILTERS.map(s => (
                    <Chip
                      key={s}
                      label={s === 'ALL' ? 'All statuses' : attendanceStatusLabel(s)}
                      role="radio"
                      selected={status === s}
                      onPress={() => {
                        setStatus(s);
                        setRecordsPage(1);
                      }}
                    />
                  ))}
                </ScrollView>

                {online && ccRecordsQ.data != null && (
                  <Panel title={`Workforce records (${ccRecordsQ.data.pagination.total})`}>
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
                          showChevron
                          onPress={() => openEmployeeDetail(rec.employeeId, rec.dateKey)}
                          trailing={<StatusTag label={attendanceStatusLabel(rec.status)} semantic={attendanceStatusSemantic(rec.status)} />}
                        />
                      ))
                    )}
                    {(ccRecordsQ.data.pagination.page > 1 || ccRecordsQ.data.pagination.hasMore) && (
                      <View style={styles.viewTabRow}>
                        <Button
                          label="Previous"
                          icon="chevron-left"
                          size="sm"
                          variant="ghost"
                          disabled={ccRecordsQ.data.pagination.page <= 1}
                          onPress={() => setRecordsPage(p => Math.max(1, p - 1))}
                        />
                        <Text variant="numericTabular" color="muted" style={styles.pageLabel}>
                          Page {ccRecordsQ.data.pagination.page} / {ccRecordsQ.data.pagination.totalPages}
                        </Text>
                        <Button
                          label="Next"
                          icon="chevron-right"
                          size="sm"
                          variant="ghost"
                          disabled={!ccRecordsQ.data.pagination.hasMore}
                          onPress={() => setRecordsPage(p => p + 1)}
                        />
                      </View>
                    )}
                  </Panel>
                )}

                {online && canReviews && (pendingReviewsQ.data ?? []).length > 0 && (
                  <Panel title={`Verification & risk inbox (${filteredReviews.length}/${pendingReviewsQ.data?.length ?? 0})`}>
                    <View style={styles.inboxWrap}>
                      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipsInline}>
                        {REVIEW_CATEGORIES.map(c => (
                          <Chip
                            key={c}
                            label={c === 'ALL' ? 'All flags' : c.replace(/_/g, ' ')}
                            role="radio"
                            selected={reviewCategory === c}
                            onPress={() => setReviewCategory(c)}
                          />
                        ))}
                      </ScrollView>
                      {filteredReviews.slice(0, 6).map(rev => {
                        const note = (reviewComments[rev.id] ?? '').trim();
                        const noteValid = note.length >= 3;
                        const empName =
                          rev.employee?.fullName ||
                          [rev.employee?.firstName, rev.employee?.lastName].filter(Boolean).join(' ') ||
                          'Employee';
                        return (
                          <View key={rev.id} style={styles.reviewCard}>
                            <View style={styles.reviewHead}>
                              <Text variant="labelSm">{empName}</Text>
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
                              label="Inspect verification evidence"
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
                                  Evidence timeline · {inspectedTimeline.verificationStatus ?? 'PENDING'} · Risk{' '}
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
                                <Button label="Close evidence" size="sm" variant="ghost" onPress={() => setInspectedTimeline(null)} />
                              </View>
                            )}
                            {canApprove && (
                              <>
                                <TextField
                                  label="Audit decision note"
                                  value={reviewComments[rev.id] ?? ''}
                                  onChangeText={t => setReviewComments(prev => ({...prev, [rev.id]: t}))}
                                  placeholder="Required note (min 3 characters)"
                                  hint={!noteValid ? 'Enter at least 3 characters to approve, request evidence, or reject.' : undefined}
                                  accessibilityLabel={`Audit decision note for ${empName}`}
                                />
                                <View style={styles.reviewBtns}>
                                  <Button
                                    label="Approve"
                                    size="sm"
                                    variant="primary"
                                    disabled={!noteValid || busyActionId != null}
                                    loading={busyActionId === rev.id}
                                    onPress={() => {
                                      setBusyActionId(rev.id);
                                      void decideVerificationReview(scope, rev.id, 'APPROVE', note)
                                        .then(r => {
                                          if (r.result.ok) {
                                            setReviewComments(prev => ({...prev, [rev.id]: ''}));
                                            setToastMessage(`Approved verification for ${empName}.`);
                                            pendingReviewsQ.refresh();
                                            q.refresh();
                                          } else {
                                            setToastMessage(r.result.problem.detail ?? 'Could not submit decision.');
                                          }
                                        })
                                        .finally(() => setBusyActionId(null));
                                    }}
                                  />
                                  <Button
                                    label="Request evidence"
                                    size="sm"
                                    variant="secondary"
                                    disabled={!noteValid || busyActionId != null}
                                    loading={busyActionId === rev.id}
                                    onPress={() => {
                                      setBusyActionId(rev.id);
                                      void decideVerificationReview(scope, rev.id, 'REQUEST_MORE_EVIDENCE', note)
                                        .then(r => {
                                          if (r.result.ok) {
                                            setReviewComments(prev => ({...prev, [rev.id]: ''}));
                                            setToastMessage(`Requested more evidence from ${empName}.`);
                                            pendingReviewsQ.refresh();
                                          } else {
                                            setToastMessage(r.result.problem.detail ?? 'Could not request evidence.');
                                          }
                                        })
                                        .finally(() => setBusyActionId(null));
                                    }}
                                  />
                                  <Button
                                    label="Reject"
                                    size="sm"
                                    variant="destructive"
                                    disabled={!noteValid || busyActionId != null}
                                    loading={busyActionId === rev.id}
                                    onPress={() => {
                                      setBusyActionId(rev.id);
                                      void decideVerificationReview(scope, rev.id, 'REJECT', note)
                                        .then(r => {
                                          if (r.result.ok) {
                                            setReviewComments(prev => ({...prev, [rev.id]: ''}));
                                            setToastMessage(`Rejected verification for ${empName}.`);
                                            pendingReviewsQ.refresh();
                                            q.refresh();
                                          } else {
                                            setToastMessage(r.result.problem.detail ?? 'Could not reject verification.');
                                          }
                                        })
                                        .finally(() => setBusyActionId(null));
                                    }}
                                  />
                                </View>
                              </>
                            )}
                          </View>
                        );
                      })}
                    </View>
                  </Panel>
                )}

                <View style={styles.moreInsightsWrap}>
                  <MoreOptionsToggle
                    label="More insights & approvals"
                    summary={[
                      exceptionsQ.data?.total ? `${exceptionsQ.data.total} exceptions` : null,
                      pendingDevicesQ.data?.length ? `${pendingDevicesQ.data.length} devices` : null,
                    ]
                      .filter(Boolean)
                      .join(' · ') || 'Coverage, live states & policy'}
                    expanded={insightsOpen}
                    onToggle={() => setInsightsOpen(v => !v)}
                  >
                    <View style={styles.moreInsightsBody}>
                      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipsInline}>
                        {LIVE_STATE_FILTERS.map(f => (
                          <Chip
                            key={f}
                            label={f === 'ALL' ? 'Live: All' : f.replace(/_/g, ' ')}
                            role="radio"
                            selected={liveFilter === f}
                            onPress={() => setLiveFilter(f)}
                          />
                        ))}
                      </ScrollView>

                      {liveBoardQ.data != null && liveBoardQ.data.items.length > 0 && liveFilter !== 'ALL' && (
                        <Panel title={`Live workforce (${liveBoardQ.data.items.length})`}>
                          {liveBoardQ.data.items.slice(0, 8).map(lr => (
                            <ListRow
                              key={lr.employeeId}
                              title={lr.fullName}
                              subtitle={`${lr.liveState.replace(/_/g, ' ')} · ${lr.departmentName ?? 'No dept'} · ${lr.assignedShift.startTime}–${lr.assignedShift.endTime}`}
                              showChevron
                              onPress={() => openEmployeeDetail(lr.employeeId)}
                              trailing={<StatusTag label={lr.workMode} semantic="neutral" />}
                            />
                          ))}
                        </Panel>
                      )}

                      {orgBreakdownQ.data != null && orgBreakdownQ.data.items.length > 0 && (
                        <Panel
                          title={`${orgGroupBy === 'DEPARTMENT' ? 'Department' : 'Branch'} coverage`}
                          action={{
                            label: orgGroupBy === 'DEPARTMENT' ? 'By branch' : 'By dept',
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
                        <Panel title={`Unified exceptions (${exceptionsQ.data.total})`}>
                          {exceptionsQ.data.items.slice(0, 5).map(ex => (
                            <ListRow
                              key={ex.exceptionKey}
                              title={ex.employeeName}
                              subtitle={`${ex.category.replace(/_/g, ' ')} · ${ex.reason}`}
                              showChevron
                              onPress={() => openEmployeeDetail(ex.employeeId)}
                              trailing={<StatusTag label={ex.severity} semantic={ex.severity === 'CRITICAL' || ex.severity === 'HIGH' ? 'danger' : 'warning'} />}
                            />
                          ))}
                        </Panel>
                      )}

                      {policyOverviewQ.data != null && (
                        <Text variant="caption" color="secondary" style={styles.note}>
                          Team policy coverage: {policyOverviewQ.data.summary.totalEmployees} staff ·{' '}
                          {policyOverviewQ.data.summary.activeWaivers} active waiver(s) ·{' '}
                          {policyOverviewQ.data.summary.openExceptions} 30d open exception(s)
                        </Text>
                      )}

                      {online && canManageDevices && (pendingDevicesQ.data ?? []).length > 0 && (
                        <Panel title={`Pending device trust approvals (${pendingDevicesQ.data?.length ?? 0})`}>
                          <View style={styles.inboxWrap}>
                            {(pendingDevicesQ.data ?? []).map(dev => (
                              <View key={dev.id} style={styles.reviewCard}>
                                <Text variant="labelSm">
                                  {dev.employee?.fullName || [dev.employee?.firstName, dev.employee?.lastName].filter(Boolean).join(' ') || 'Employee'} ·{' '}
                                  {dev.deviceLabel ?? dev.platform}
                                </Text>
                                <View style={styles.reviewBtns}>
                                  <Button
                                    label="Approve device"
                                    size="sm"
                                    variant="primary"
                                    loading={busyActionId === dev.id}
                                    onPress={() => {
                                      setBusyActionId(dev.id);
                                      void decideTrustedDevice(scope, dev.id, 'APPROVE', 'Approved via mobile team hub')
                                        .then(() => {
                                          setToastMessage('Device approved.');
                                          pendingDevicesQ.refresh();
                                        })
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
                                        .then(() => {
                                          setToastMessage('Device blocked.');
                                          pendingDevicesQ.refresh();
                                        })
                                        .finally(() => setBusyActionId(null));
                                    }}
                                  />
                                </View>
                              </View>
                            ))}
                          </View>
                        </Panel>
                      )}
                    </View>
                  </MoreOptionsToggle>
                </View>
              </>
            )}
          </View>
        }
        ListEmptyComponent={
          viewTab !== 'DAILY' || (online && ccRecordsQ.data != null) ? null : q.data == null ? (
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
            showChevron
            onPress={() => openEmployeeDetail(item.employee?.id)}
            trailing={<StatusTag label={attendanceStatusLabel(item.status)} semantic={attendanceStatusSemantic(item.status)} />}
          />
        )}
      />

      {filterOpen && (
        <Sheet
          title="Filter team attendance"
          onClose={() => setFilterOpen(false)}
          maxHeight="85%"
          footer={
            <View style={styles.filterFooter}>
              <Button
                label="Reset all"
                variant="ghost"
                size="sm"
                onPress={() => {
                  setBranchId(null);
                  setDepartmentId(null);
                  setTeamId(null);
                  setShiftId(null);
                  setWorkModeFilter(null);
                  setStatus('ALL');
                  setRecordsPage(1);
                }}
              />
              <Button label="Done" size="sm" onPress={() => setFilterOpen(false)} />
            </View>
          }
        >
          <View style={styles.sheetPad}>
            {departments.length > 0 && (
              <View style={styles.filterSection}>
                <Text variant="labelSm" color="secondary">Department</Text>
                <View style={styles.filterChips}>
                  <Chip label="All departments" role="radio" selected={departmentId == null} onPress={() => { setDepartmentId(null); setRecordsPage(1); }} />
                  {departments.map(d => (
                    <Chip key={d.id} label={d.name} role="radio" selected={departmentId === d.id} onPress={() => { setDepartmentId(d.id); setRecordsPage(1); }} />
                  ))}
                </View>
              </View>
            )}

            {branches.length > 0 && (
              <View style={styles.filterSection}>
                <Text variant="labelSm" color="secondary">Branch</Text>
                <View style={styles.filterChips}>
                  <Chip label="All branches" role="radio" selected={branchId == null} onPress={() => { setBranchId(null); setRecordsPage(1); }} />
                  {branches.map(b => (
                    <Chip key={b.id} label={b.name} role="radio" selected={branchId === b.id} onPress={() => { setBranchId(b.id); setRecordsPage(1); }} />
                  ))}
                </View>
              </View>
            )}

            {teams.length > 0 && (
              <View style={styles.filterSection}>
                <Text variant="labelSm" color="secondary">Team</Text>
                <View style={styles.filterChips}>
                  <Chip label="All teams" role="radio" selected={teamId == null} onPress={() => { setTeamId(null); setRecordsPage(1); }} />
                  {teams.map(tm => (
                    <Chip key={tm.id} label={tm.name} role="radio" selected={teamId === tm.id} onPress={() => { setTeamId(tm.id); setRecordsPage(1); }} />
                  ))}
                </View>
              </View>
            )}

            {shifts.length > 0 && (
              <View style={styles.filterSection}>
                <Text variant="labelSm" color="secondary">Shift</Text>
                <View style={styles.filterChips}>
                  <Chip label="All shifts" role="radio" selected={shiftId == null} onPress={() => { setShiftId(null); setRecordsPage(1); }} />
                  {shifts.map(sh => (
                    <Chip key={sh.id} label={sh.name} role="radio" selected={shiftId === sh.id} onPress={() => { setShiftId(sh.id); setRecordsPage(1); }} />
                  ))}
                </View>
              </View>
            )}

            <View style={styles.filterSection}>
              <Text variant="labelSm" color="secondary">Work mode</Text>
              <View style={styles.filterChips}>
                <Chip label="All modes" role="radio" selected={workModeFilter == null} onPress={() => { setWorkModeFilter(null); setRecordsPage(1); }} />
                {(ccFiltersQ.data?.workModes ?? ['ON_SITE', 'REMOTE', 'HYBRID', 'FIELD']).map(m => (
                  <Chip
                    key={m}
                    label={m.replace(/_/g, ' ')}
                    role="radio"
                    selected={workModeFilter === m}
                    onPress={() => { setWorkModeFilter(m); setRecordsPage(1); }}
                  />
                ))}
              </View>
            </View>
          </View>
        </Sheet>
      )}

      {empDetailModal != null && (
        <Sheet
          title={empDetailModal.employee.fullName}
          subtitle={`${empDetailModal.employee.employeeCode ?? ''} · ${empDetailModal.employee.departmentName ?? 'No dept'} · ${empDetailModal.dateKey}`}
          onClose={() => setEmpDetailModal(null)}
        >
          <View style={styles.sheetPad}>
            {empDetailModal.schedule?.shift != null && (
              <Text variant="bodySm" color="secondary">
                Shift: {empDetailModal.schedule.shift.name} ({empDetailModal.schedule.shift.startTime}–
                {empDetailModal.schedule.shift.endTime})
              </Text>
            )}
            {empDetailModal.record != null ? (
              <View style={styles.empDetailBlock}>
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
              <Text variant="caption" color="muted">
                No attendance record for this date.
              </Text>
            )}
            {calDayDetail != null && (
              <View style={styles.calDetailBox}>
                <Text variant="caption" color="secondary">
                  Calendar status: {calDayDetail.calendarCell.primaryStatus} · Payable {calDayDetail.calendarCell.payroll.payableUnits}d
                  {calDayDetail.calendarCell.payroll.isLocked ? ' · Period locked' : ''}
                </Text>
                {calDayDetail.timeline.slice(0, 6).map(evt => (
                  <Text key={evt.id} variant="caption" color="muted">
                    • {evt.label}: {evt.startAt ? formatTime(evt.startAt) : '—'}
                    {evt.endAt ? ` – ${formatTime(evt.endAt)}` : ''}
                  </Text>
                ))}
              </View>
            )}
            {empDetailLoading && <SkeletonList rows={2} />}
          </View>
        </Sheet>
      )}

      {toastMessage != null && (
        <Toast message={toastMessage} actionLabel="Dismiss" onAction={() => setToastMessage(null)} />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  flex: {flex: 1},
  listContent: {
    width: '100%',
    maxWidth: sizes.maxContent,
    alignSelf: 'center',
  },
  viewTabRow: {flexDirection: 'row', gap: spacing.xs, paddingHorizontal: spacing.base, paddingTop: spacing.sm},
  matrixWrap: {paddingHorizontal: spacing.base, paddingBottom: spacing.sm},
  calDetailBox: {marginTop: spacing.xs, gap: spacing.xs},
  empDetailBlock: {gap: spacing.xs},
  dayBar: {flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: spacing.sm, paddingVertical: spacing.sm},
  searchFilterRow: {flexDirection: 'row', alignItems: 'center', gap: spacing.xs, paddingHorizontal: spacing.base, marginBottom: spacing.xs},
  overviewWrap: {paddingHorizontal: spacing.base, marginBottom: spacing.xs},
  summaryMeta: {marginTop: spacing.xs},
  pageLabel: {alignSelf: 'center'},
  chips: {gap: spacing.sm, paddingHorizontal: spacing.base, paddingVertical: spacing.sm},
  chipsInline: {gap: spacing.sm, paddingVertical: spacing.xs},
  moreInsightsWrap: {paddingHorizontal: spacing.base, paddingBottom: spacing.base},
  moreInsightsBody: {gap: spacing.sm},
  note: {paddingHorizontal: spacing.base, paddingTop: spacing.xs},
  inboxWrap: {gap: spacing.sm},
  reviewCard: {gap: spacing.xs, paddingBottom: spacing.xs},
  reviewHead: {flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm},
  reviewBtns: {flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs},
  evidenceBox: {gap: 4, paddingLeft: spacing.xs, paddingTop: spacing.xs},
  evidenceItem: {gap: 2},
  sheetPad: {padding: spacing.base, gap: spacing.md},
  filterSection: {gap: spacing.xs},
  filterChips: {flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs},
  filterFooter: {flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center'},
});
