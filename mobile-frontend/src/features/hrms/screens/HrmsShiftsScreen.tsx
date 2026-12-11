import {useRoute, type RouteProp} from '@react-navigation/native';
import React, {useCallback, useEffect, useMemo, useState} from 'react';
import {KeyboardAvoidingView, Platform, RefreshControl, ScrollView, StyleSheet, Switch, View} from 'react-native';

import {useCapability} from '../../../access/usePermission';
import {DateField} from '../../../components/DateField';
import {formatDayKey, formatTime, toDayKey} from '../../../components/dates';
import {Panel} from '../../../components/Panel';
import {SyncNotice} from '../../../components/SyncNotice';
import {ActionMenuSheet, ConfirmActionSheet} from '../../../design/components/ActionMenuSheet';
import {Button} from '../../../design/components/Button';
import {Chip} from '../../../design/components/Chip';
import {ListRow, SectionHeader} from '../../../design/components/ListRow';
import {ScreenState} from '../../../design/components/ScreenState';
import {SearchField} from '../../../design/components/SearchField';
import {Segmented} from '../../../design/components/Segmented';
import {Sheet} from '../../../design/components/Sheet';
import {SkeletonList} from '../../../design/components/Skeleton';
import {StatusTag} from '../../../design/components/StatusTag';
import {Text} from '../../../design/components/Text';
import {TextField} from '../../../design/components/TextField';
import {Toast} from '../../../design/components/Toast';
import {hairlineWidth, sizes, spacing, useTheme} from '../../../design/theme';
import {useDisplayPrefs} from '../../../i18n';
import {useIsOnline} from '../../../infrastructure/offline/useConnectivity';
import type {WorkspaceStackParamList} from '../../../navigation/types';
import {
  fetchAttendanceCommandCenterOverview,
  fetchMyAttendancePolicyAllowances,
  type AttendanceCommandCenterOverview,
  type MyAttendancePolicyAllowances,
} from '../../attendance/api';
import {useScope} from '../../workspaces';
import {
  acknowledgeHrmsRoster,
  claimHrmsOpenShift,
  decideHrmsWorkforceRequest,
  fetchHrmsDirectory,
  fetchHrmsHolidayCalendars,
  fetchHrmsMyAvailability,
  fetchHrmsOpenShifts,
  fetchHrmsRoster,
  fetchHrmsSchedulingConflicts,
  fetchHrmsSchedulingCoverage,
  fetchHrmsWorkforceRequests,
  peerRespondHrmsWorkforceRequest,
  saveHrmsMyAvailability,
  submitHrmsWorkforceRequest,
  withdrawHrmsWorkforceRequest,
  type HrmsAvailability,
  type HrmsEmployeeItem,
  type HrmsHolidayCalendar,
  type HrmsOpenShift,
  type HrmsRoster,
  type HrmsSchedulingConflicts,
  type HrmsSchedulingCoverage,
  type HrmsWorkforceRequest,
} from '../api';

type ScreenTab = 'schedule' | 'holidays' | 'open_shifts' | 'requests' | 'availability' | 'coverage';

const WEEKDAYS = [
  {id: 1, label: 'Mon'},
  {id: 2, label: 'Tue'},
  {id: 3, label: 'Wed'},
  {id: 4, label: 'Thu'},
  {id: 5, label: 'Fri'},
  {id: 6, label: 'Sat'},
  {id: 7, label: 'Sun'},
] as const;

type PendingConfirmAction =
  | {kind: 'reject'; request: HrmsWorkforceRequest}
  | {kind: 'decline_swap'; request: HrmsWorkforceRequest}
  | {kind: 'withdraw'; request: HrmsWorkforceRequest};

function mapInitialTab(raw?: 'ROSTER' | 'REQUESTS' | 'OPEN_SHIFTS' | 'AVAILABILITY' | 'HOLIDAYS'): ScreenTab {
  switch (raw) {
    case 'HOLIDAYS':
      return 'holidays';
    case 'OPEN_SHIFTS':
      return 'open_shifts';
    case 'REQUESTS':
      return 'requests';
    case 'AVAILABILITY':
      return 'availability';
    default:
      return 'schedule';
  }
}

function formatShiftToken(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/_/g, ' ')
    .replace(/\b\w/g, ch => ch.toUpperCase());
}

export function HrmsShiftsScreen(): React.JSX.Element {
  const scope = useScope();
  const online = useIsOnline();
  const tokens = useTheme();
  const prefs = useDisplayPrefs();
  const route = useRoute<RouteProp<WorkspaceStackParamList, 'HrmsShifts'>>();

  const canView = useCapability('hrms.shifts') === 'allowed';
  const canRequest = useCapability('hrms.workforceRequest') === 'allowed';
  const canApprove = useCapability('hrms.workforceApprove') === 'allowed';
  const isManager = useCapability('hrms.shiftsManage') === 'allowed' || canApprove;
  const canDir = useCapability('hrms.directory') === 'allowed';

  const [tab, setTab] = useState<ScreenTab>(() => mapInitialTab(route.params?.initialTab));
  const [moreToolsOpen, setMoreToolsOpen] = useState(false);

  const [rosterView, setRosterView] = useState<'weekly' | 'monthly'>('weekly');
  const [roster, setRoster] = useState<HrmsRoster | null>(null);
  const [fallbackOverview, setFallbackOverview] = useState<AttendanceCommandCenterOverview | null>(null);
  const [fallbackPolicy, setFallbackPolicy] = useState<MyAttendancePolicyAllowances | null>(null);
  const [holidays, setHolidays] = useState<HrmsHolidayCalendar[]>([]);
  const [holidayFilter, setHolidayFilter] = useState<'ALL' | 'MANDATORY' | 'OPTIONAL'>('ALL');
  const [openShifts, setOpenShifts] = useState<HrmsOpenShift[]>([]);
  const [requests, setRequests] = useState<HrmsWorkforceRequest[]>([]);
  const [availability, setAvailability] = useState<HrmsAvailability | null>(null);
  const [coverage, setCoverage] = useState<HrmsSchedulingCoverage | null>(null);
  const [conflicts, setConflicts] = useState<HrmsSchedulingConflicts | null>(null);
  const [peers, setPeers] = useState<HrmsEmployeeItem[]>([]);

  const [loading, setLoading] = useState(true);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [confirmAction, setConfirmAction] = useState<PendingConfirmAction | null>(null);
  const [confirmError, setConfirmError] = useState<string | null>(null);

  // Workforce request form state
  const [requestType, setRequestType] = useState<string>('WORK_FROM_HOME');
  const [targetDate, setTargetDate] = useState(() => toDayKey(new Date()));
  const [reason, setReason] = useState('');
  const [selectedPeer, setSelectedPeer] = useState<HrmsEmployeeItem | null>(null);
  const [peerSheetOpen, setPeerSheetOpen] = useState(false);
  const [peerSearch, setPeerSearch] = useState('');

  // Availability form state
  const [availDays, setAvailDays] = useState<number[]>([1, 2, 3, 4, 5]);
  const [otOptIn, setOtOptIn] = useState(false);
  const [availNotes, setAvailNotes] = useState('');

  useEffect(() => {
    if (toastMessage == null) {
      return;
    }
    const timer = setTimeout(() => setToastMessage(null), 3200);
    return () => clearTimeout(timer);
  }, [toastMessage]);

  useEffect(() => {
    if (route.params?.initialTab != null) {
      setTab(mapInitialTab(route.params.initialTab));
    }
  }, [route.params?.initialTab]);

  const loadForTab = useCallback(
    async (activeTab: ScreenTab): Promise<void> => {
      setLoading(true);
      setErrorMessage(null);
      const todayIso = toDayKey(new Date());
      const fromDate = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
      const toDate = new Date(Date.now() + (rosterView === 'monthly' ? 30 : 14) * 86_400_000)
        .toISOString()
        .slice(0, 10);
      const currentYear = new Date().getFullYear();

      const needScheduleMeta = activeTab === 'schedule' || fallbackPolicy === null;

      const [rosRes, ccRes, polRes, holRes, openRes, reqRes, dirRes, availRes, covRes, confRes] = await Promise.all([
        activeTab === 'schedule'
          ? fetchHrmsRoster(scope, {view: rosterView, from: fromDate, to: toDate}).catch(() => null)
          : Promise.resolve(null),
        needScheduleMeta || activeTab === 'holidays'
          ? fetchAttendanceCommandCenterOverview(scope, {period: 'TODAY'}).catch(() => null)
          : Promise.resolve(null),
        needScheduleMeta ? fetchMyAttendancePolicyAllowances(scope).catch(() => null) : Promise.resolve(null),
        activeTab === 'holidays' ? fetchHrmsHolidayCalendars(scope, currentYear).catch(() => null) : Promise.resolve(null),
        activeTab === 'open_shifts' ? fetchHrmsOpenShifts(scope, {from: todayIso, to: toDate}).catch(() => null) : Promise.resolve(null),
        activeTab === 'requests' ? fetchHrmsWorkforceRequests(scope).catch(() => null) : Promise.resolve(null),
        activeTab === 'requests' && canDir && peers.length === 0
          ? fetchHrmsDirectory(scope, {pageSize: 80}).catch(() => null)
          : Promise.resolve(null),
        activeTab === 'availability' ? fetchHrmsMyAvailability(scope).catch(() => null) : Promise.resolve(null),
        activeTab === 'coverage' && isManager
          ? fetchHrmsSchedulingCoverage(scope, {from: todayIso, to: toDate}).catch(() => null)
          : Promise.resolve(null),
        activeTab === 'coverage' && isManager
          ? fetchHrmsSchedulingConflicts(scope, {from: todayIso, to: toDate}).catch(() => null)
          : Promise.resolve(null),
      ]);

      if (rosRes?.ok) {
        setRoster(rosRes.data);
      }
      if (ccRes?.ok) {
        setFallbackOverview(ccRes.data);
      }
      if (polRes?.ok) {
        setFallbackPolicy(polRes.data);
      }
      if (holRes?.ok) {
        setHolidays(holRes.data);
      }
      if (openRes?.ok) {
        setOpenShifts(openRes.data);
      }
      if (reqRes?.ok) {
        setRequests(reqRes.data);
      }
      if (dirRes?.ok) {
        setPeers(dirRes.data.items);
      }
      if (availRes?.ok) {
        setAvailability(availRes.data);
        setAvailDays(availRes.data.availableDays ?? [1, 2, 3, 4, 5]);
        setOtOptIn(Boolean(availRes.data.overtimeOptIn));
        setAvailNotes(availRes.data.notes ?? '');
      }
      if (covRes?.ok) {
        setCoverage(covRes.data);
      }
      if (confRes?.ok) {
        setConflicts(confRes.data);
      }
      setLoading(false);
    },
    [canDir, fallbackPolicy, isManager, peers.length, rosterView, scope],
  );

  useEffect(() => {
    if (canView) {
      void loadForTab(tab);
    } else {
      setLoading(false);
    }
  }, [canView, loadForTab, tab]);

  const handleAcknowledge = async (): Promise<void> => {
    if (!online || busyId !== null) {
      return;
    }
    setBusyId('ack-roster');
    setErrorMessage(null);
    const res = await acknowledgeHrmsRoster(scope, {
      from: roster?.from ?? toDayKey(new Date()),
      to: roster?.to ?? toDayKey(new Date()),
    });
    setBusyId(null);
    if (res.result.ok) {
      setToastMessage('Published schedule acknowledged.');
      await loadForTab('schedule');
    } else {
      setErrorMessage(res.result.problem.detail ?? res.result.problem.title);
    }
  };

  const handleSubmitRequest = async (): Promise<void> => {
    if (!online || reason.trim().length < 3 || busyId !== null) {
      return;
    }
    setBusyId('submit-request');
    setErrorMessage(null);
    const res = await submitHrmsWorkforceRequest(scope, {
      requestType,
      targetDate: targetDate.trim(),
      reason: reason.trim(),
      ...(selectedPeer != null && ['SHIFT_EXCHANGE', 'SHIFT_REPLACEMENT'].includes(requestType)
        ? {targetEmployeeId: selectedPeer.id}
        : {}),
    });
    setBusyId(null);
    if (res.result.ok) {
      setReason('');
      setSelectedPeer(null);
      setToastMessage('Schedule request submitted.');
      await loadForTab('requests');
    } else {
      setErrorMessage(res.result.problem.detail ?? res.result.problem.title);
    }
  };

  const handleSaveAvailability = async (): Promise<void> => {
    if (!online || busyId !== null) {
      return;
    }
    setBusyId('save-availability');
    setErrorMessage(null);
    const trimmedNotes = availNotes.trim();
    const res = await saveHrmsMyAvailability(scope, {
      availableDays: availDays,
      unavailableDays: WEEKDAYS.map(w => w.id).filter(d => !availDays.includes(d)),
      overtimeOptIn: otOptIn,
      ...(trimmedNotes !== '' ? {notes: trimmedNotes} : {}),
    });
    setBusyId(null);
    if (res.result.ok) {
      setToastMessage('Availability preferences saved.');
      await loadForTab('availability');
    } else {
      setErrorMessage(res.result.problem.detail ?? res.result.problem.title);
    }
  };

  const handleExecuteConfirm = async (): Promise<void> => {
    if (confirmAction == null || !online || busyId !== null) {
      return;
    }
    const id = confirmAction.request.id;
    setBusyId(id);
    setConfirmError(null);
    const res =
      confirmAction.kind === 'reject'
        ? await decideHrmsWorkforceRequest(scope, id, 'reject')
        : confirmAction.kind === 'decline_swap'
          ? await peerRespondHrmsWorkforceRequest(scope, id, 'DECLINE')
          : await withdrawHrmsWorkforceRequest(scope, id);
    setBusyId(null);
    if (res.result.ok) {
      const doneText =
        confirmAction.kind === 'reject'
          ? 'Request rejected.'
          : confirmAction.kind === 'decline_swap'
            ? 'Swap declined.'
            : 'Request withdrawn.';
      setConfirmAction(null);
      setToastMessage(doneText);
      await loadForTab('requests');
    } else {
      setConfirmError(res.result.problem.detail ?? res.result.problem.title);
    }
  };

  const filteredPeers = useMemo(() => {
    const q = peerSearch.trim().toLowerCase();
    if (q === '') {
      return peers;
    }
    return peers.filter(
      p =>
        p.fullName.toLowerCase().includes(q) ||
        p.employeeCode.toLowerCase().includes(q) ||
        (p.department?.name ?? '').toLowerCase().includes(q),
    );
  }, [peerSearch, peers]);

  if (!canView) {
    return <ScreenState kind="denied" message="Shift planner isn’t available for your role." />;
  }

  const todayKey = toDayKey(new Date());
  const myPrimaryRow = roster?.rows?.[0] as
    | {
        employee: {id: string; fullName: string};
        days: Array<{
          date: string;
          status: string;
          workMode?: string;
          leaveType?: string | null;
          holidayName?: string | null;
          acknowledgedAt?: string | null;
          shift?: {
            id?: string;
            code: string;
            name: string;
            startTime: string;
            endTime: string;
            isOvernight?: boolean;
            splitSegments?: Array<{label?: string; name?: string; startTime: string; endTime: string}> | null;
          } | null;
        }>;
      }
    | undefined;
  const todaySlot = myPrimaryRow?.days.find(d => d.date === todayKey) ?? myPrimaryRow?.days[0];
  const tomorrowSlot =
    myPrimaryRow != null && todaySlot != null
      ? myPrimaryRow.days[myPrimaryRow.days.findIndex(d => d.date === todaySlot.date) + 1]
      : undefined;

  const tz = fallbackPolicy?.workspaceTimezone ?? fallbackOverview?.selfService.timezone ?? prefs.workspaceTimezone;
  const hour12 = prefs.timeFormat !== '24H';

  const flatHolidays = holidays.flatMap(cal =>
    cal.holidays.map(h => ({
      id: h.id,
      name: h.name,
      date: h.date.slice(0, 10),
      isOptional: h.isOptional,
      calendarName: cal.name,
    })),
  );
  const displayHolidays =
    flatHolidays.length > 0
      ? flatHolidays
      : (fallbackOverview?.selfService.upcomingHolidays ?? []).map(h => ({
          id: h.id,
          name: h.name,
          date: h.dateKey,
          isOptional: h.isOptional,
          calendarName: 'Workspace Holidays',
        }));

  const filteredHolidays = displayHolidays.filter(h => {
    if (holidayFilter === 'OPTIONAL') {
      return h.isOptional;
    }
    if (holidayFilter === 'MANDATORY') {
      return !h.isOptional;
    }
    return true;
  });

  const isSecondaryTab = tab === 'open_shifts' || tab === 'availability' || tab === 'coverage';
  const moreTabLabel =
    tab === 'open_shifts'
      ? 'More: Open shifts'
      : tab === 'availability'
        ? 'More: Availability'
        : tab === 'coverage'
          ? 'More: Coverage'
          : 'More tools';

  const openShiftCount = openShifts.filter(o => o.status === 'OPEN').length;
  const pendingReqCount = requests.filter(r => r.status === 'PENDING').length;

  return (
    <KeyboardAvoidingView style={[styles.flex, {backgroundColor: tokens.canvas}]} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView
        style={{backgroundColor: tokens.canvas}}
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        refreshControl={<RefreshControl refreshing={loading} onRefresh={() => void loadForTab(tab)} tintColor={tokens.textMuted} />}
      >
        <SyncNotice stale={false} syncedAt={null} offline={!online} />

        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.tabsRow}
          accessibilityLabel="Shift planner sections"
        >
          <Chip label="Schedule" selected={tab === 'schedule'} role="radio" onPress={() => setTab('schedule')} />
          <Chip
            label="Requests"
            count={pendingReqCount > 0 ? pendingReqCount : null}
            selected={tab === 'requests'}
            role="radio"
            onPress={() => setTab('requests')}
          />
          <Chip label="Holidays" selected={tab === 'holidays'} role="radio" onPress={() => setTab('holidays')} />
          <Chip
            label={moreTabLabel}
            selected={isSecondaryTab}
            role="button"
            accessibilityLabel="More shift tools: open shifts, availability, coverage"
            onPress={() => setMoreToolsOpen(true)}
          />
        </ScrollView>

        {errorMessage != null && (
          <View accessibilityLiveRegion="polite">
            <Panel title="Shifts notice">
              <Text variant="bodySm" color="danger">
                {errorMessage}
              </Text>
            </Panel>
          </View>
        )}

        {tab === 'schedule' && (
          <View style={styles.section}>
            {loading && roster === null && fallbackOverview === null ? (
              <SkeletonList rows={4} leading="none" label="Loading shift schedule" />
            ) : (
              <>
                {todaySlot != null ? (
                  <Panel title={`Today’s Shift (${formatDayKey(todaySlot.date)})`}>
                    <View style={styles.form}>
                      <Text variant="bodyMd">
                        {todaySlot.shift != null
                          ? `${todaySlot.shift.name} (${formatTime(todaySlot.shift.startTime, {timeZone: tz, hour12})} – ${formatTime(todaySlot.shift.endTime, {timeZone: tz, hour12})})`
                          : todaySlot.holidayName ?? todaySlot.leaveType ?? formatShiftToken(todaySlot.status)}
                      </Text>
                      <View style={styles.rowWrap}>
                        <StatusTag label={formatShiftToken(todaySlot.status)} semantic="info" />
                        <StatusTag label={formatShiftToken(todaySlot.workMode ?? 'ON_SITE')} semantic="neutral" />
                        {todaySlot.shift?.isOvernight && <StatusTag label="Overnight" semantic="warning" />}
                      </View>
                      {todaySlot.shift != null &&
                        Array.isArray(todaySlot.shift.splitSegments) &&
                        todaySlot.shift.splitSegments.length > 0 && (
                          <View style={[styles.segList, {borderLeftColor: tokens.hairline}]}>
                            <Text variant="labelSm" color="secondary">
                              Split-shift segments
                            </Text>
                            {todaySlot.shift.splitSegments.map((seg, i) => (
                              <Text key={i} variant="caption" color="muted">
                                • {seg.label ?? seg.name ?? `Segment ${i + 1}`}: {seg.startTime}–{seg.endTime}
                              </Text>
                            ))}
                          </View>
                        )}
                      <Button
                        label={busyId === 'ack-roster' ? 'Acknowledging…' : 'Acknowledge Published Schedule'}
                        loading={busyId === 'ack-roster'}
                        disabled={!online || busyId !== null}
                        accessibilityLabel="Acknowledge your published shift schedule"
                        onPress={() => void handleAcknowledge()}
                      />
                    </View>
                  </Panel>
                ) : fallbackOverview?.selfService.schedule != null ? (
                  <Panel title="Today’s Assigned Shift">
                    <ListRow
                      title={fallbackOverview.selfService.schedule.shift.name}
                      subtitle={`${formatTime(fallbackOverview.selfService.schedule.shift.startTime, {timeZone: tz, hour12})} – ${formatTime(fallbackOverview.selfService.schedule.shift.endTime, {timeZone: tz, hour12})} · Grace ${fallbackOverview.selfService.schedule.shift.graceMinutes}m`}
                      meta={fallbackOverview.selfService.schedule.scheduledToWork ? 'Scheduled' : 'Off'}
                    />
                  </Panel>
                ) : null}

                {(tomorrowSlot != null || fallbackOverview?.selfService.tomorrowSchedule != null) && (
                  <Panel title="Tomorrow’s Schedule">
                    {tomorrowSlot != null ? (
                      <ListRow
                        title={formatDayKey(tomorrowSlot.date)}
                        subtitle={
                          tomorrowSlot.shift != null
                            ? `${tomorrowSlot.shift.name} · ${tomorrowSlot.shift.startTime}–${tomorrowSlot.shift.endTime}`
                            : tomorrowSlot.holidayName ?? tomorrowSlot.leaveType ?? formatShiftToken(tomorrowSlot.status)
                        }
                        meta={formatShiftToken(tomorrowSlot.workMode ?? 'ON_SITE')}
                      />
                    ) : fallbackOverview?.selfService.tomorrowSchedule != null ? (
                      <ListRow
                        title={formatDayKey(fallbackOverview.selfService.tomorrowSchedule.dateKey)}
                        subtitle={
                          fallbackOverview.selfService.tomorrowSchedule.shift != null
                            ? `${fallbackOverview.selfService.tomorrowSchedule.shift.name} · ${fallbackOverview.selfService.tomorrowSchedule.shift.startTime}–${fallbackOverview.selfService.tomorrowSchedule.shift.endTime}`
                            : fallbackOverview.selfService.tomorrowSchedule.holidayName ?? 'Scheduled off'
                        }
                        meta={fallbackOverview.selfService.tomorrowSchedule.scheduledToWork ? 'Scheduled' : 'Off'}
                      />
                    ) : null}
                  </Panel>
                )}

                <View style={styles.segWrap}>
                  <Segmented
                    options={[
                      {value: 'weekly', label: 'Weekly view'},
                      {value: 'monthly', label: 'Monthly view'},
                    ]}
                    value={rosterView}
                    onChange={v => setRosterView(v as 'weekly' | 'monthly')}
                  />
                </View>

                {roster != null && (
                  <Panel title={`Published Roster (${roster.from} → ${roster.to})`}>
                    {myPrimaryRow != null &&
                      myPrimaryRow.days.map(d => (
                        <ListRow
                          key={d.date}
                          title={`${formatDayKey(d.date)} · ${d.shift ? `${d.shift.code} (${d.shift.startTime}–${d.shift.endTime})` : formatShiftToken(d.status)}`}
                          subtitle={
                            d.holidayName
                              ? `Holiday: ${d.holidayName}`
                              : d.leaveType
                                ? `Leave: ${d.leaveType}`
                                : `Mode: ${formatShiftToken(d.workMode ?? 'ON_SITE')}`
                          }
                          meta={d.acknowledgedAt != null ? 'Acknowledged' : formatShiftToken(d.status)}
                        />
                      ))}
                    {isManager &&
                      roster.rows.slice(1, 20).map((row: {employee: {id: string; fullName: string}; days: Array<{date: string; status: string; shift?: {code: string} | null}>}) => (
                        <ListRow
                          key={row.employee.id}
                          title={row.employee.fullName}
                          subtitle={row.days
                            .slice(0, 7)
                            .map(d => `${d.date.slice(5)}: ${d.shift?.code ?? formatShiftToken(d.status)}`)
                            .join(' · ')}
                        />
                      ))}
                  </Panel>
                )}
              </>
            )}
          </View>
        )}

        {tab === 'holidays' && (
          <Panel title="Workspace Holidays Calendar">
            <View style={[styles.rowWrap, styles.bottomGap]}>
              {(['ALL', 'MANDATORY', 'OPTIONAL'] as const).map(f => (
                <Chip
                  key={f}
                  label={f === 'ALL' ? 'All' : f === 'MANDATORY' ? 'Public' : 'Optional'}
                  selected={holidayFilter === f}
                  role="radio"
                  onPress={() => setHolidayFilter(f)}
                />
              ))}
            </View>
            {loading && holidays.length === 0 ? (
              <SkeletonList rows={4} leading="none" label="Loading workspace holidays" />
            ) : filteredHolidays.length === 0 ? (
              <ScreenState kind="empty" title="No holidays found" message="No holidays configured for this filter." />
            ) : (
              filteredHolidays.map(h => (
                <ListRow
                  key={h.id}
                  title={h.name}
                  subtitle={`${h.calendarName}${h.isOptional ? ' · Optional holiday' : ''}`}
                  meta={formatDayKey(h.date)}
                />
              ))
            )}
          </Panel>
        )}

        {tab === 'open_shifts' && (
          <View style={styles.section}>
            <SectionHeader title={`Open & Emergency Shifts (${openShifts.length})`} />
            {loading && openShifts.length === 0 ? (
              <SkeletonList rows={4} leading="none" label="Loading open shifts" />
            ) : openShifts.length === 0 ? (
              <ScreenState
                kind="empty"
                title="No open shifts"
                message="There are no open or emergency shifts currently available to claim."
              />
            ) : (
              openShifts.map(o => (
                <Panel key={o.id} title={`${o.shift?.name ?? 'Open Shift'} (${formatDayKey(o.date.slice(0, 10))})`}>
                  <View style={styles.form}>
                    <Text variant="bodySm" color="secondary">
                      {o.shift ? `${o.shift.startTime}–${o.shift.endTime} · ` : ''}Slots {o.slotsFilled}/
                      {o.slotsRequired} · {o.isEmergency ? 'Urgent · ' : ''}
                      {o.claimMode === 'INSTANT' ? 'Instant claim' : 'Requires approval'}
                    </Text>
                    {o.status === 'OPEN' && o.slotsFilled < o.slotsRequired && (
                      <Button
                        label={
                          busyId === o.id
                            ? 'Claiming…'
                            : o.claimMode === 'INSTANT'
                              ? 'Claim Open Shift'
                              : 'Request Shift Claim'
                        }
                        loading={busyId === o.id}
                        disabled={!online || busyId !== null}
                        accessibilityLabel={`Claim ${o.shift?.name ?? 'open shift'} on ${formatDayKey(o.date.slice(0, 10))}`}
                        onPress={(): void => {
                          setBusyId(o.id);
                          void claimHrmsOpenShift(scope, o.id).then(r => {
                            setBusyId(null);
                            if (r.result.ok) {
                              setToastMessage('Open shift claim processed.');
                            } else {
                              setErrorMessage(r.result.problem.detail ?? 'Claim failed.');
                            }
                            void loadForTab('open_shifts');
                          });
                        }}
                      />
                    )}
                  </View>
                </Panel>
              ))
            )}
          </View>
        )}

        {tab === 'requests' && (
          <View style={styles.section}>
            {canRequest && (
              <Panel title="Submit Schedule / Swap Request">
                <View style={styles.form}>
                  <ScrollView
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    contentContainerStyle={styles.chips}
                    accessibilityLabel="Schedule request type"
                  >
                    {(
                      [
                        ['WORK_FROM_HOME', 'WFH / Remote'],
                        ['ON_DUTY', 'On-Duty'],
                        ['SHIFT_EXCHANGE', 'Swap Shift'],
                        ['SHIFT_REPLACEMENT', 'Replacement'],
                        ['OVERTIME', 'Overtime'],
                        ['ATTENDANCE_REGULARIZATION', 'Regularize'],
                      ] as const
                    ).map(([k, label]) => (
                      <Chip
                        key={k}
                        label={label}
                        selected={requestType === k}
                        role="radio"
                        onPress={() => setRequestType(k)}
                      />
                    ))}
                  </ScrollView>
                  <DateField label="Target date" value={targetDate} minDate={todayKey} onChange={setTargetDate} />
                  {['SHIFT_EXCHANGE', 'SHIFT_REPLACEMENT'].includes(requestType) && (
                    <Button
                      label={selectedPeer != null ? `Swap with: ${selectedPeer.fullName}` : 'Choose coworker from directory'}
                      size="sm"
                      variant="secondary"
                      icon="users"
                      accessibilityLabel="Choose a coworker for shift swap or replacement"
                      onPress={() => setPeerSheetOpen(true)}
                    />
                  )}
                  <TextField
                    label="Reason"
                    value={reason}
                    onChangeText={setReason}
                    multiline
                    placeholder="Describe schedule swap or exception request"
                    hint={reason.trim().length > 0 && reason.trim().length < 3 ? 'Enter at least 3 characters' : null}
                  />
                  <Button
                    label={busyId === 'submit-request' ? 'Submitting…' : 'Submit request'}
                    loading={busyId === 'submit-request'}
                    disabled={!online || reason.trim().length < 3 || busyId !== null}
                    onPress={() => void handleSubmitRequest()}
                  />
                </View>
              </Panel>
            )}

            <SectionHeader title={`Requests & Peer Swaps (${requests.length})`} />
            {loading && requests.length === 0 ? (
              <SkeletonList rows={3} leading="none" label="Loading schedule requests" />
            ) : requests.length === 0 ? (
              <ScreenState kind="empty" title="No schedule requests" message="Submitted swaps and WFH/on-duty requests appear here." />
            ) : (
              requests.map(r => (
                <Panel key={r.id} title={r.title}>
                  <View style={styles.form}>
                    <Text variant="caption" color="secondary">
                      {r.employee?.fullName ?? 'Employee'}
                      {r.targetEmployee ? ` ↔ ${r.targetEmployee.fullName}` : ''} · {formatShiftToken(r.requestType)} ·{' '}
                      {formatShiftToken(r.status)}
                      {r.peerStatus && r.peerStatus !== 'NOT_REQUIRED' ? ` · Peer: ${formatShiftToken(r.peerStatus)}` : ''}
                    </Text>
                    <View style={styles.rowWrap}>
                      {r.status === 'PENDING' && r.peerStatus === 'PENDING' && (
                        <>
                          <Button
                            label={busyId === `${r.id}-accept` ? 'Accepting…' : 'Accept Swap'}
                            size="sm"
                            loading={busyId === `${r.id}-accept`}
                            disabled={!online || busyId !== null}
                            onPress={(): void => {
                              setBusyId(`${r.id}-accept`);
                              void peerRespondHrmsWorkforceRequest(scope, r.id, 'ACCEPT').then(res => {
                                setBusyId(null);
                                if (res.result.ok) {
                                  setToastMessage('Shift swap accepted.');
                                }
                                void loadForTab('requests');
                              });
                            }}
                          />
                          <Button
                            label="Decline"
                            size="sm"
                            variant="secondary"
                            disabled={!online || busyId !== null}
                            onPress={(): void => {
                              setConfirmError(null);
                              setConfirmAction({kind: 'decline_swap', request: r});
                            }}
                          />
                        </>
                      )}
                      {r.status === 'PENDING' && (
                        <Button
                          label="Withdraw"
                          size="sm"
                          variant="ghost"
                          disabled={!online || busyId !== null}
                          onPress={(): void => {
                            setConfirmError(null);
                            setConfirmAction({kind: 'withdraw', request: r});
                          }}
                        />
                      )}
                      {canApprove && r.status === 'PENDING' && (
                        <>
                          <Button
                            label={busyId === `${r.id}-approve` ? 'Approving…' : 'Approve'}
                            size="sm"
                            loading={busyId === `${r.id}-approve`}
                            disabled={!online || busyId !== null}
                            onPress={(): void => {
                              setBusyId(`${r.id}-approve`);
                              void decideHrmsWorkforceRequest(scope, r.id, 'approve').then(res => {
                                setBusyId(null);
                                if (res.result.ok) {
                                  setToastMessage('Request approved.');
                                } else {
                                  setErrorMessage(res.result.problem.detail ?? 'Approval failed');
                                }
                                void loadForTab('requests');
                              });
                            }}
                          />
                          <Button
                            label="Reject"
                            size="sm"
                            variant="destructive"
                            disabled={!online || busyId !== null}
                            onPress={(): void => {
                              setConfirmError(null);
                              setConfirmAction({kind: 'reject', request: r});
                            }}
                          />
                        </>
                      )}
                    </View>
                  </View>
                </Panel>
              ))
            )}
          </View>
        )}

        {tab === 'availability' && (
          <Panel title="Availability & Preferences">
            {loading && availability === null ? (
              <SkeletonList rows={3} leading="none" label="Loading availability preferences" />
            ) : (
              <View style={styles.form}>
                <Text variant="caption" color="secondary">
                  Available working days ({availability?.availableDays?.length ?? availDays.length} active):
                </Text>
                <View style={styles.rowWrap}>
                  {WEEKDAYS.map(d => (
                    <Chip
                      key={d.id}
                      label={d.label}
                      selected={availDays.includes(d.id)}
                      role="checkbox"
                      onPress={() =>
                        setAvailDays(prev =>
                          prev.includes(d.id) ? prev.filter(x => x !== d.id) : [...prev, d.id].sort((a, b) => a - b),
                        )
                      }
                    />
                  ))}
                </View>
                <View style={styles.switchRow}>
                  <Text variant="bodySm" style={styles.flex}>
                    Opt-in for overtime &amp; open shift callouts
                  </Text>
                  <Switch
                    value={otOptIn}
                    onValueChange={setOtOptIn}
                    accessibilityRole="switch"
                    accessibilityLabel="Opt in for overtime and open shift callouts"
                    accessibilityState={{checked: otOptIn}}
                  />
                </View>
                <TextField
                  label="Schedule preference notes"
                  value={availNotes}
                  onChangeText={setAvailNotes}
                  placeholder="Optional availability notes"
                />
                <Button
                  label={busyId === 'save-availability' ? 'Saving…' : 'Save Preferences'}
                  loading={busyId === 'save-availability'}
                  disabled={!online || busyId !== null}
                  onPress={() => void handleSaveAvailability()}
                />
              </View>
            )}
          </Panel>
        )}

        {tab === 'coverage' && isManager && (
          <View style={styles.section}>
            {loading && coverage === null ? (
              <SkeletonList rows={3} leading="none" label="Loading team coverage" />
            ) : (
              <>
                <Panel title="Team Coverage & Conflicts">
                  <View style={styles.form}>
                    <Text variant="bodyMd">
                      Avg Coverage: {coverage?.avgCoveragePercent ?? 100}% · Understaffed slots: {coverage?.understaffedCount ?? 0}
                    </Text>
                    <Text variant="caption" color="secondary">
                      Active conflicts — Blocking: {conflicts?.counts?.blocking ?? 0} · Warnings: {conflicts?.counts?.warnings ?? 0}
                    </Text>
                  </View>
                </Panel>
                {(conflicts?.blocking ?? []).map(
                  (c: {employeeName?: string; dateKey?: string; message?: string; code?: string}, idx: number) => (
                    <ListRow
                      key={idx}
                      title={`${c.employeeName ?? 'Employee'} (${c.dateKey ?? ''})`}
                      subtitle={c.message ?? 'Scheduling conflict'}
                      meta={c.code ?? 'Blocking'}
                    />
                  ),
                )}
              </>
            )}
          </View>
        )}

        {peerSheetOpen && (
          <Sheet title="Select coworker" onClose={() => setPeerSheetOpen(false)}>
            <View style={styles.sheetBody}>
              <SearchField
                value={peerSearch}
                onChangeText={setPeerSearch}
                placeholder="Search coworker by name, code, or department"
                accessibilityLabel="Search coworker directory"
              />
              {filteredPeers.length === 0 ? (
                <Text variant="bodySm" color="muted">
                  No matching coworkers found.
                </Text>
              ) : (
                filteredPeers.map(p => (
                  <ListRow
                    key={p.id}
                    title={p.fullName}
                    subtitle={`${p.employeeCode}${p.department ? ` · ${p.department.name}` : ''}`}
                    showChevron
                    onPress={() => {
                      setSelectedPeer(p);
                      setPeerSearch('');
                      setPeerSheetOpen(false);
                    }}
                  />
                ))
              )}
            </View>
          </Sheet>
        )}
      </ScrollView>

      <ActionMenuSheet
        visible={moreToolsOpen}
        title="More shift tools"
        subtitle="Additional scheduling and coverage views"
        onClose={() => setMoreToolsOpen(false)}
        items={[
          {
            key: 'open_shifts',
            label: openShiftCount > 0 ? `Open shifts (${openShiftCount})` : 'Open & emergency shifts',
            detail: 'Claim available open shifts in your team',
            icon: 'clock',
            selected: tab === 'open_shifts',
            onPress: () => setTab('open_shifts'),
          },
          {
            key: 'availability',
            label: 'My availability & preferences',
            detail: 'Preferred workdays and overtime opt-in',
            icon: 'calendar',
            selected: tab === 'availability',
            onPress: () => setTab('availability'),
          },
          ...(isManager
            ? [
                {
                  key: 'coverage',
                  label: 'Team coverage & conflicts',
                  detail: 'Understaffed slots and blocking warnings',
                  icon: 'users' as const,
                  selected: tab === 'coverage',
                  onPress: () => setTab('coverage'),
                },
              ]
            : []),
        ]}
      />

      <ConfirmActionSheet
        visible={confirmAction !== null}
        title={
          confirmAction?.kind === 'reject'
            ? 'Reject schedule request'
            : confirmAction?.kind === 'decline_swap'
              ? 'Decline shift swap'
              : 'Withdraw schedule request'
        }
        summary={
          confirmAction != null
            ? `Confirm this action for “${confirmAction.request.title}” (${formatShiftToken(confirmAction.request.requestType)}).`
            : null
        }
        confirmLabel={
          confirmAction?.kind === 'reject'
            ? 'Reject request'
            : confirmAction?.kind === 'decline_swap'
              ? 'Decline swap'
              : 'Withdraw request'
        }
        destructive={confirmAction?.kind === 'reject' || confirmAction?.kind === 'decline_swap'}
        busy={confirmAction != null && busyId === confirmAction.request.id}
        error={confirmError}
        onClose={() => {
          setConfirmAction(null);
          setConfirmError(null);
        }}
        onConfirm={handleExecuteConfirm}
      />

      {toastMessage != null && <Toast message={toastMessage} />}
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  bottomGap: {marginBottom: spacing.sm},
  chips: {gap: spacing.xs},
  content: {
    paddingBottom: spacing['2xl'],
    gap: spacing.sm,
    width: '100%',
    maxWidth: sizes.maxContent,
    alignSelf: 'center',
  },
  flex: {flex: 1},
  form: {gap: spacing.sm},
  rowWrap: {flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs, alignItems: 'center'},
  section: {gap: spacing.sm},
  segList: {gap: 2, paddingLeft: spacing.sm, borderLeftWidth: hairlineWidth},
  segWrap: {paddingHorizontal: spacing.base, paddingTop: spacing.xs},
  sheetBody: {padding: spacing.base, gap: spacing.sm},
  switchRow: {flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: spacing.xs, gap: spacing.md},
  tabsRow: {gap: spacing.xs, paddingHorizontal: spacing.base, paddingTop: spacing.sm},
});
