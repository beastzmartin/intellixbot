import {useRoute, type RouteProp} from '@react-navigation/native';
import React, {useCallback, useEffect, useState} from 'react';
import {RefreshControl, ScrollView, StyleSheet, Switch, View} from 'react-native';

import {useCapability} from '../../../access/usePermission';
import {formatDayKey, formatTime, toDayKey} from '../../../components/dates';
import {Panel} from '../../../components/Panel';
import {SyncNotice} from '../../../components/SyncNotice';
import {Button} from '../../../design/components/Button';
import {Chip} from '../../../design/components/Chip';
import {ListRow, SectionHeader} from '../../../design/components/ListRow';
import {ScreenState} from '../../../design/components/ScreenState';
import {Segmented} from '../../../design/components/Segmented';
import {Sheet} from '../../../design/components/Sheet';
import {StatusTag} from '../../../design/components/StatusTag';
import {Text} from '../../../design/components/Text';
import {TextField} from '../../../design/components/TextField';
import {hairlineWidth, radius, spacing, useTheme} from '../../../design/theme';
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
  const [message, setMessage] = useState<string | null>(null);

  // Workforce request form state
  const [requestType, setRequestType] = useState<string>('WORK_FROM_HOME');
  const [targetDate, setTargetDate] = useState(() => toDayKey(new Date()));
  const [reason, setReason] = useState('');
  const [selectedPeer, setSelectedPeer] = useState<HrmsEmployeeItem | null>(null);
  const [peerSheetOpen, setPeerSheetOpen] = useState(false);

  // Availability form state
  const [availDays, setAvailDays] = useState<number[]>([1, 2, 3, 4, 5]);
  const [otOptIn, setOtOptIn] = useState(false);
  const [availNotes, setAvailNotes] = useState('');

  useEffect(() => {
    if (route.params?.initialTab != null) {
      setTab(mapInitialTab(route.params.initialTab));
    }
  }, [route.params?.initialTab]);

  const load = useCallback(async (): Promise<void> => {
    setLoading(true);
    const todayIso = toDayKey(new Date());
    const fromDate = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
    const toDate = new Date(Date.now() + (rosterView === 'monthly' ? 30 : 14) * 86_400_000)
      .toISOString()
      .slice(0, 10);
    const currentYear = new Date().getFullYear();

    const [rosRes, openRes, reqRes, availRes, holRes, ccRes, polRes, covRes, confRes, dirRes] =
      await Promise.all([
        fetchHrmsRoster(scope, {view: rosterView, from: fromDate, to: toDate}).catch(() => null),
        fetchHrmsOpenShifts(scope, {from: todayIso, to: toDate}).catch(() => null),
        fetchHrmsWorkforceRequests(scope).catch(() => null),
        fetchHrmsMyAvailability(scope).catch(() => null),
        fetchHrmsHolidayCalendars(scope, currentYear).catch(() => null),
        fetchAttendanceCommandCenterOverview(scope, {period: 'TODAY'}).catch(() => null),
        fetchMyAttendancePolicyAllowances(scope).catch(() => null),
        isManager ? fetchHrmsSchedulingCoverage(scope, {from: todayIso, to: toDate}).catch(() => null) : Promise.resolve(null),
        isManager ? fetchHrmsSchedulingConflicts(scope, {from: todayIso, to: toDate}).catch(() => null) : Promise.resolve(null),
        canDir ? fetchHrmsDirectory(scope, {pageSize: 50}).catch(() => null) : Promise.resolve(null),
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
    if (dirRes?.ok) {
      setPeers(dirRes.data.items);
    }
    setLoading(false);
  }, [scope, rosterView, isManager, canDir]);

  useEffect(() => {
    if (canView) {
      void load();
    } else {
      setLoading(false);
    }
  }, [canView, load]);

  const handleAcknowledge = async (): Promise<void> => {
    if (!online) {
      return;
    }
    setMessage(null);
    const res = await acknowledgeHrmsRoster(scope, {
      from: roster?.from ?? toDayKey(new Date()),
      to: roster?.to ?? toDayKey(new Date()),
    });
    if (res.result.ok) {
      setMessage('Published schedule acknowledged.');
      await load();
    } else {
      setMessage(res.result.problem.detail ?? res.result.problem.title);
    }
  };

  const handleSubmitRequest = async (): Promise<void> => {
    if (!online || !reason.trim()) {
      return;
    }
    setMessage(null);
    const res = await submitHrmsWorkforceRequest(scope, {
      requestType,
      targetDate: targetDate.trim(),
      reason: reason.trim(),
      ...(selectedPeer != null && ['SHIFT_EXCHANGE', 'SHIFT_REPLACEMENT'].includes(requestType)
        ? {targetEmployeeId: selectedPeer.id}
        : {}),
    });
    if (res.result.ok) {
      setReason('');
      setSelectedPeer(null);
      setMessage('Request submitted.');
      await load();
    } else {
      setMessage(res.result.problem.detail ?? res.result.problem.title);
    }
  };

  const handleSaveAvailability = async (): Promise<void> => {
    if (!online) {
      return;
    }
    setMessage(null);
    const trimmedNotes = availNotes.trim();
    const res = await saveHrmsMyAvailability(scope, {
      availableDays: availDays,
      unavailableDays: WEEKDAYS.map(w => w.id).filter(d => !availDays.includes(d)),
      overtimeOptIn: otOptIn,
      ...(trimmedNotes !== '' ? {notes: trimmedNotes} : {}),
    });
    if (res.result.ok) {
      setMessage('Availability preferences saved.');
      await load();
    } else {
      setMessage(res.result.problem.detail ?? res.result.problem.title);
    }
  };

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

  const tabs: Array<{key: ScreenTab; label: string}> = [
    {key: 'schedule', label: 'Schedule'},
    {key: 'holidays', label: `Holidays (${displayHolidays.length})`},
    {key: 'open_shifts', label: `Open (${openShifts.filter(o => o.status === 'OPEN').length})`},
    {key: 'requests', label: `Requests (${requests.length})`},
    {key: 'availability', label: 'Availability'},
    ...(isManager ? ([{key: 'coverage', label: 'Coverage'}] as const) : []),
  ];

  return (
    <ScrollView
      style={{backgroundColor: tokens.canvas}}
      contentContainerStyle={styles.content}
      refreshControl={<RefreshControl refreshing={loading} onRefresh={() => void load()} />}
    >
      <SyncNotice stale={false} syncedAt={null} offline={!online} />

      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.tabsRow}>
        {tabs.map(t => (
          <Chip key={t.key} label={t.label} selected={tab === t.key} onPress={() => setTab(t.key)} />
        ))}
      </ScrollView>

      {message != null && (
        <Panel title="Notice">
          <Text variant="bodySm" color="secondary">
            {message}
          </Text>
        </Panel>
      )}

      {tab === 'schedule' && (
        <View style={styles.section}>
          {todaySlot != null ? (
            <Panel title={`Today’s Shift (${formatDayKey(todaySlot.date)})`}>
              <View style={styles.form}>
                <Text variant="bodyMd">
                  {todaySlot.shift != null
                    ? `${todaySlot.shift.name} (${formatTime(todaySlot.shift.startTime, {timeZone: tz, hour12})} – ${formatTime(todaySlot.shift.endTime, {timeZone: tz, hour12})})`
                    : todaySlot.holidayName ?? todaySlot.leaveType ?? todaySlot.status}
                </Text>
                <View style={styles.rowWrap}>
                  <StatusTag label={todaySlot.status} semantic="info" />
                  <StatusTag label={todaySlot.workMode ?? 'ON_SITE'} semantic="neutral" />
                  {todaySlot.shift?.isOvernight && <StatusTag label="Overnight" semantic="warning" />}
                </View>
                {todaySlot.shift != null &&
                  Array.isArray(todaySlot.shift.splitSegments) &&
                  todaySlot.shift.splitSegments.length > 0 && (
                    <View style={styles.segList}>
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
                  label="Acknowledge Published Schedule"
                  disabled={!online}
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
                      : tomorrowSlot.holidayName ?? tomorrowSlot.leaveType ?? tomorrowSlot.status
                  }
                  meta={tomorrowSlot.workMode ?? 'ON_SITE'}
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
                    title={`${formatDayKey(d.date)} · ${d.shift ? `${d.shift.code} (${d.shift.startTime}–${d.shift.endTime})` : d.status}`}
                    subtitle={
                      d.holidayName
                        ? `Holiday: ${d.holidayName}`
                        : d.leaveType
                          ? `Leave: ${d.leaveType}`
                          : `Mode: ${d.workMode ?? 'ON_SITE'}`
                    }
                    meta={d.acknowledgedAt != null ? 'ACK' : d.status}
                  />
                ))}
              {isManager &&
                roster.rows.slice(1, 20).map((row: {employee: {id: string; fullName: string}; days: Array<{date: string; status: string; shift?: {code: string} | null}>}) => (
                  <ListRow
                    key={row.employee.id}
                    title={row.employee.fullName}
                    subtitle={row.days
                      .slice(0, 7)
                      .map(d => `${d.date.slice(5)}: ${d.shift?.code ?? d.status}`)
                      .join(' · ')}
                  />
                ))}
            </Panel>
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
                onPress={() => setHolidayFilter(f)}
              />
            ))}
          </View>
          {filteredHolidays.length === 0 ? (
            <Text variant="bodySm" color="muted">
              No holidays configured for this filter.
            </Text>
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
          {openShifts.length === 0 ? (
            <Panel title="No Open Shifts">
              <Text variant="bodySm" color="muted">
                There are no open or emergency shifts currently available to claim.
              </Text>
            </Panel>
          ) : (
            openShifts.map(o => (
              <Panel key={o.id} title={`${o.shift?.name ?? 'Open Shift'} (${formatDayKey(o.date.slice(0, 10))})`}>
                <View style={styles.form}>
                  <Text variant="bodySm" color="secondary">
                    {o.shift ? `${o.shift.startTime}–${o.shift.endTime}` : ''} · Slots {o.slotsFilled}/
                    {o.slotsRequired} · {o.isEmergency ? 'URGENT · ' : ''}
                    {o.claimMode === 'INSTANT' ? 'Instant claim' : 'Requires approval'}
                  </Text>
                  {o.status === 'OPEN' && o.slotsFilled < o.slotsRequired && (
                    <Button
                      label={o.claimMode === 'INSTANT' ? 'Claim Open Shift' : 'Request Shift Claim'}
                      disabled={!online}
                      onPress={(): void => {
                        void claimHrmsOpenShift(scope, o.id).then(r => {
                          setMessage(r.result.ok ? 'Open shift claim processed.' : r.result.problem.detail ?? 'Claim failed.');
                          void load();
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
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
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
                      onPress={() => setRequestType(k)}
                    />
                  ))}
                </ScrollView>
                <TextField label="Target date (YYYY-MM-DD)" value={targetDate} onChangeText={setTargetDate} />
                {['SHIFT_EXCHANGE', 'SHIFT_REPLACEMENT'].includes(requestType) && (
                  <Button
                    label={selectedPeer != null ? `Swap with: ${selectedPeer.fullName}` : 'Choose coworker from directory'}
                    size="sm"
                    variant="secondary"
                    onPress={() => setPeerSheetOpen(true)}
                  />
                )}
                <TextField
                  label="Reason"
                  value={reason}
                  onChangeText={setReason}
                  multiline
                  placeholder="Describe schedule swap or exception request"
                />
                <Button
                  label="Submit request"
                  disabled={!online || reason.trim().length < 3}
                  onPress={() => void handleSubmitRequest()}
                />
              </View>
            </Panel>
          )}

          <SectionHeader title={`Requests & Peer Swaps (${requests.length})`} />
          {requests.map(r => (
            <Panel key={r.id} title={r.title}>
              <View style={styles.form}>
                <Text variant="caption" color="secondary">
                  {r.employee?.fullName ?? 'Employee'}
                  {r.targetEmployee ? ` ↔ ${r.targetEmployee.fullName}` : ''} · {r.requestType} · {r.status}
                  {r.peerStatus && r.peerStatus !== 'NOT_REQUIRED' ? ` · Peer: ${r.peerStatus}` : ''}
                </Text>
                <View style={styles.rowWrap}>
                  {r.status === 'PENDING' && r.peerStatus === 'PENDING' && (
                    <>
                      <Button
                        label="Accept Swap"
                        size="sm"
                        disabled={!online}
                        onPress={(): void => {
                          void peerRespondHrmsWorkforceRequest(scope, r.id, 'ACCEPT').then(() => void load());
                        }}
                      />
                      <Button
                        label="Decline"
                        size="sm"
                        variant="secondary"
                        disabled={!online}
                        onPress={(): void => {
                          void peerRespondHrmsWorkforceRequest(scope, r.id, 'DECLINE').then(() => void load());
                        }}
                      />
                    </>
                  )}
                  {r.status === 'PENDING' && (
                    <Button
                      label="Withdraw"
                      size="sm"
                      variant="ghost"
                      disabled={!online}
                      onPress={(): void => {
                        void withdrawHrmsWorkforceRequest(scope, r.id).then(() => void load());
                      }}
                    />
                  )}
                  {canApprove && r.status === 'PENDING' && (
                    <>
                      <Button
                        label="Approve"
                        size="sm"
                        disabled={!online}
                        onPress={(): void => {
                          void decideHrmsWorkforceRequest(scope, r.id, 'approve').then(res => {
                            if (!res.result.ok) {
                              setMessage(res.result.problem.detail ?? 'Approval failed');
                            }
                            void load();
                          });
                        }}
                      />
                      <Button
                        label="Reject"
                        size="sm"
                        variant="destructive"
                        disabled={!online}
                        onPress={(): void => {
                          void decideHrmsWorkforceRequest(scope, r.id, 'reject').then(() => void load());
                        }}
                      />
                    </>
                  )}
                </View>
              </View>
            </Panel>
          ))}
        </View>
      )}

      {tab === 'availability' && (
        <Panel title="Availability & Preferences">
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
                  onPress={() =>
                    setAvailDays(prev =>
                      prev.includes(d.id) ? prev.filter(x => x !== d.id) : [...prev, d.id].sort((a, b) => a - b),
                    )
                  }
                />
              ))}
            </View>
            <View style={styles.switchRow}>
              <Text variant="bodySm">Opt-in for overtime &amp; open shift callouts</Text>
              <Switch value={otOptIn} onValueChange={setOtOptIn} />
            </View>
            <TextField
              label="Schedule preference notes"
              value={availNotes}
              onChangeText={setAvailNotes}
              placeholder="Optional availability notes"
            />
            <Button label="Save Preferences" disabled={!online} onPress={() => void handleSaveAvailability()} />
          </View>
        </Panel>
      )}

      {tab === 'coverage' && isManager && (
        <View style={styles.section}>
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
          {(conflicts?.blocking ?? []).map((c: {employeeName?: string; dateKey?: string; message?: string; code?: string}, idx: number) => (
            <ListRow
              key={idx}
              title={`${c.employeeName ?? 'Employee'} (${c.dateKey ?? ''})`}
              subtitle={c.message ?? 'Scheduling conflict'}
              meta={c.code ?? 'BLOCK'}
            />
          ))}
        </View>
      )}

      {peerSheetOpen && (
        <Sheet title="Select coworker" onClose={() => setPeerSheetOpen(false)}>
          <View style={styles.sheetBody}>
            {peers.length === 0 ? (
              <Text variant="bodySm" color="muted">
                No coworkers loaded from directory.
              </Text>
            ) : (
              peers.map(p => (
                <ListRow
                  key={p.id}
                  title={p.fullName}
                  subtitle={`${p.employeeCode}${p.department ? ` · ${p.department.name}` : ''}`}
                  showChevron
                  onPress={() => {
                    setSelectedPeer(p);
                    setPeerSheetOpen(false);
                  }}
                />
              ))
            )}
          </View>
        </Sheet>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: {paddingBottom: spacing['2xl'], gap: spacing.sm},
  tabsRow: {gap: spacing.xs, paddingHorizontal: spacing.base, paddingTop: spacing.sm},
  segWrap: {paddingTop: spacing.xs},
  section: {gap: spacing.sm},
  form: {gap: spacing.sm},
  chips: {gap: spacing.xs},
  rowWrap: {flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs, alignItems: 'center'},
  bottomGap: {marginBottom: spacing.sm},
  switchRow: {flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: spacing.xs},
  segList: {gap: 2, paddingLeft: spacing.xs, borderLeftWidth: hairlineWidth, borderRadius: radius.sm},
  sheetBody: {padding: spacing.base, gap: spacing.xs},
});
