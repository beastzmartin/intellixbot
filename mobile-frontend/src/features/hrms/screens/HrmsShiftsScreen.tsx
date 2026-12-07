import React, {useCallback, useEffect, useState} from 'react';
import {Pressable, RefreshControl, ScrollView, StyleSheet, Switch, TextInput, View} from 'react-native';

import {useCapability} from '../../../access/usePermission';
import {Panel} from '../../../components/Panel';
import {Button} from '../../../design/components/Button';
import {ListRow, SectionHeader} from '../../../design/components/ListRow';
import {ScreenState} from '../../../design/components/ScreenState';
import {Text} from '../../../design/components/Text';
import {radius, spacing, useTheme} from '../../../design/theme';
import {useScope} from '../../workspaces';
import {
  acknowledgeHrmsRoster,
  claimHrmsOpenShift,
  decideHrmsWorkforceRequest,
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
  type HrmsOpenShift,
  type HrmsRoster,
  type HrmsSchedulingConflicts,
  type HrmsSchedulingCoverage,
  type HrmsWorkforceRequest,
} from '../api';

type ScreenTab = 'schedule' | 'open_shifts' | 'requests' | 'availability' | 'coverage';

const WEEKDAYS = [
  {id: 1, label: 'Mon'},
  {id: 2, label: 'Tue'},
  {id: 3, label: 'Wed'},
  {id: 4, label: 'Thu'},
  {id: 5, label: 'Fri'},
  {id: 6, label: 'Sat'},
  {id: 7, label: 'Sun'},
];

export function HrmsShiftsScreen(): React.JSX.Element {
  const scope = useScope();
  const tokens = useTheme();
  const canView = useCapability('hrms.shifts') === 'allowed';
  const canRequest = useCapability('hrms.workforceRequest') === 'allowed';
  const canApprove = useCapability('hrms.workforceApprove') === 'allowed';
  const canManage = useCapability('hrms.shiftsManage') === 'allowed';
  const isManager = canApprove || canManage;

  const [tab, setTab] = useState<ScreenTab>('schedule');
  const [rosterView, setRosterView] = useState<'weekly' | 'monthly'>('weekly');
  const [roster, setRoster] = useState<HrmsRoster | null>(null);
  const [openShifts, setOpenShifts] = useState<HrmsOpenShift[]>([]);
  const [requests, setRequests] = useState<HrmsWorkforceRequest[]>([]);
  const [availability, setAvailability] = useState<HrmsAvailability | null>(null);
  const [coverage, setCoverage] = useState<HrmsSchedulingCoverage | null>(null);
  const [conflicts, setConflicts] = useState<HrmsSchedulingConflicts | null>(null);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState<string | null>(null);

  const [requestType, setRequestType] = useState<
    'WORK_FROM_HOME' | 'ON_DUTY' | 'OVERTIME' | 'ATTENDANCE_REGULARIZATION' | 'SHIFT_EXCHANGE' | 'SHIFT_REPLACEMENT'
  >('WORK_FROM_HOME');
  const [targetDate, setTargetDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [targetEmployeeId, setTargetEmployeeId] = useState('');
  const [reason, setReason] = useState('');

  const [availDays, setAvailDays] = useState<number[]>([1, 2, 3, 4, 5]);
  const [otOptIn, setOtOptIn] = useState(false);
  const [availNotes, setAvailNotes] = useState('');

  const load = useCallback(async (): Promise<void> => {
    setLoading(true);
    setMessage(null);
    const [rosRes, openRes, reqRes, avRes, covRes, confRes] = await Promise.all([
      fetchHrmsRoster(scope, {view: rosterView, includeDrafts: 'false'}),
      fetchHrmsOpenShifts(scope),
      fetchHrmsWorkforceRequests(scope),
      fetchHrmsMyAvailability(scope),
      isManager ? fetchHrmsSchedulingCoverage(scope) : Promise.resolve(null),
      isManager ? fetchHrmsSchedulingConflicts(scope) : Promise.resolve(null),
    ]);

    if (rosRes?.ok) {
      setRoster(rosRes.data);
    } else if (rosRes && !rosRes.ok) {
      setMessage(rosRes.problem.detail ?? rosRes.problem.title);
    }
    if (openRes?.ok) {
      setOpenShifts(openRes.data);
    }
    if (reqRes?.ok) {
      setRequests(reqRes.data);
    }
    if (avRes?.ok) {
      setAvailability(avRes.data);
      setAvailDays(avRes.data.availableDays);
      setOtOptIn(avRes.data.overtimeOptIn);
      setAvailNotes(avRes.data.notes ?? '');
    }
    if (covRes?.ok) {
      setCoverage(covRes.data);
    }
    if (confRes?.ok) {
      setConflicts(confRes.data);
    }
    setLoading(false);
  }, [scope, rosterView, isManager]);

  useEffect(() => {
    if (canView) {
      void load();
    } else {
      setLoading(false);
    }
  }, [canView, load]);

  const handleAcknowledge = async (): Promise<void> => {
    if (!roster) {
      return;
    }
    setMessage(null);
    const res = await acknowledgeHrmsRoster(scope, {from: roster.from, to: roster.to});
    if (res.result.ok) {
      setMessage('Published schedule acknowledged.');
      await load();
    } else {
      setMessage(res.result.problem.detail ?? res.result.problem.title);
    }
  };

  const handleSubmit = async (): Promise<void> => {
    setMessage(null);
    const trimmed = reason.trim();
    const res = await submitHrmsWorkforceRequest(scope, {
      requestType,
      targetDate,
      ...(targetEmployeeId.trim() !== '' && ['SHIFT_EXCHANGE', 'SHIFT_REPLACEMENT'].includes(requestType)
        ? {targetEmployeeId: targetEmployeeId.trim()}
        : {}),
      ...(trimmed !== '' ? {reason: trimmed} : {}),
      ...(requestType === 'OVERTIME' ? {requestedMinutes: 120, grantCompOff: true} : {}),
      ...(requestType === 'ON_DUTY' ? {workMode: 'FIELD'} : {}),
    });
    if (res.result.ok) {
      setReason('');
      setMessage('Request submitted cleanly.');
      await load();
    } else {
      setMessage(res.result.problem.detail ?? res.result.problem.title);
    }
  };

  const handleSaveAvailability = async (): Promise<void> => {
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

  const todayKey = new Date().toISOString().slice(0, 10);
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

  const tabs: Array<{key: ScreenTab; label: string}> = [
    {key: 'schedule', label: 'Schedule'},
    {key: 'open_shifts', label: `Open (${openShifts.filter(o => o.status === 'OPEN').length})`},
    {key: 'requests', label: `Requests (${requests.length})`},
    {key: 'availability', label: 'Availability'},
    ...(isManager ? ([{key: 'coverage', label: 'Coverage'}] as const) : []),
  ];

  return (
    <ScrollView
      style={{backgroundColor: tokens.canvas}}
      contentContainerStyle={styles.content}
      refreshControl={<RefreshControl refreshing={loading} onRefresh={() => void load()} tintColor={tokens.textMuted} />}
    >
      {/* Top Tabs */}
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.tabsRow}>
        {tabs.map(t => {
          const active = tab === t.key;
          return (
            <Pressable
              key={t.key}
              onPress={(): void => setTab(t.key)}
              style={[
                styles.chip,
                {
                  backgroundColor: active ? tokens.brandPrimary : tokens.surface,
                  borderColor: active ? tokens.brandPrimary : tokens.borderDefault,
                },
              ]}
            >
              <Text variant="caption" color={active ? 'inverse' : 'secondary'}>
                {t.label}
              </Text>
            </Pressable>
          );
        })}
      </ScrollView>

      {message != null && (
        <Panel title="Status Notice">
          <Text variant="bodySm" color="secondary">
            {message}
          </Text>
        </Panel>
      )}

      {/* SCHEDULE TAB */}
      {tab === 'schedule' && (
        <View style={styles.section}>
          {todaySlot != null && (
            <Panel title={`Today’s Shift (${todaySlot.date})`}>
              <View style={styles.form}>
                <Text variant="bodyMd" color="primary">
                  {todaySlot.shift != null
                    ? `${todaySlot.shift.name} (${todaySlot.shift.startTime} – ${todaySlot.shift.endTime})`
                    : todaySlot.holidayName ?? todaySlot.leaveType ?? todaySlot.status}
                </Text>
                <Text variant="caption" color="secondary">
                  Status: {todaySlot.status} · Mode: {todaySlot.workMode ?? 'ON_SITE'}
                  {todaySlot.shift?.isOvernight ? ' · Overnight (Cross-midnight)' : ''}
                </Text>
                {todaySlot.shift != null &&
                  Array.isArray(todaySlot.shift.splitSegments) &&
                  todaySlot.shift.splitSegments.length > 0 && (
                    <View style={styles.segList}>
                      {todaySlot.shift.splitSegments.map((seg, i) => (
                        <Text key={i} variant="caption" color="muted">
                          • {seg.label ?? seg.name ?? `Segment ${i + 1}`}: {seg.startTime}–{seg.endTime}
                        </Text>
                      ))}
                    </View>
                  )}
                <Button label="Acknowledge Published Schedule" onPress={() => void handleAcknowledge()} />
              </View>
            </Panel>
          )}

          <View style={styles.toggleRow}>
            {(['weekly', 'monthly'] as const).map(v => {
              const active = rosterView === v;
              return (
                <Pressable
                  key={v}
                  onPress={(): void => setRosterView(v)}
                  style={[
                    styles.chip,
                    {
                      backgroundColor: active ? tokens.brandPrimary : tokens.surface,
                      borderColor: active ? tokens.brandPrimary : tokens.borderDefault,
                    },
                  ]}
                >
                  <Text variant="caption" color={active ? 'inverse' : 'secondary'}>
                    {v === 'weekly' ? 'Weekly View' : 'Monthly View'}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          {roster != null && (
            <View>
              <SectionHeader title={`Published Schedule (${roster.from} → ${roster.to})`} />
              {myPrimaryRow != null &&
                myPrimaryRow.days.map(d => (
                  <ListRow
                    key={d.date}
                    title={`${d.date} · ${d.shift ? `${d.shift.code} (${d.shift.startTime}–${d.shift.endTime})` : d.status}`}
                    subtitle={
                      d.holidayName
                        ? `Holiday: ${d.holidayName}`
                        : d.leaveType
                          ? `Leave: ${d.leaveType}`
                          : `Work mode: ${d.workMode ?? 'ON_SITE'}`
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
            </View>
          )}
        </View>
      )}

      {/* OPEN SHIFTS TAB */}
      {tab === 'open_shifts' && (
        <View style={styles.section}>
          <SectionHeader title={`Open & Emergency Shifts (${openShifts.length})`} />
          {openShifts.map(o => (
            <Panel key={o.id} title={`${o.shift?.name ?? 'Open Shift'} (${o.date.slice(0, 10)})`}>
              <View style={styles.form}>
                <Text variant="bodySm" color="secondary">
                  {o.shift ? `${o.shift.startTime}–${o.shift.endTime}` : ''} · Slots {o.slotsFilled}/{o.slotsRequired} ·{' '}
                  {o.isEmergency ? 'URGENT · ' : ''}
                  {o.claimMode === 'INSTANT' ? 'Instant claim' : 'Requires approval'}
                </Text>
                {o.status === 'OPEN' && o.slotsFilled < o.slotsRequired && (
                  <Button
                    label={o.claimMode === 'INSTANT' ? 'Claim Open Shift' : 'Request Shift Claim'}
                    onPress={(): void => {
                      void claimHrmsOpenShift(scope, o.id).then(r => {
                        setMessage(r.result.ok ? 'Open shift claim processed!' : r.result.problem.detail ?? 'Claim failed');
                        void load();
                      });
                    }}
                  />
                )}
              </View>
            </Panel>
          ))}
          {openShifts.length === 0 && (
            <Panel title="No Open Shifts">
              <Text variant="bodySm" color="muted">
                There are no open or emergency shifts currently available to claim.
              </Text>
            </Panel>
          )}
        </View>
      )}

      {/* REQUESTS & SWAPS TAB */}
      {tab === 'requests' && (
        <View style={styles.section}>
          {canRequest && (
            <Panel title="Submit Schedule / Swap / Attendance Request">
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
                  ).map(([k, label]) => {
                    const active = requestType === k;
                    return (
                      <Pressable
                        key={k}
                        onPress={(): void => setRequestType(k)}
                        style={[
                          styles.chip,
                          {
                            backgroundColor: active ? tokens.brandPrimary : tokens.surface,
                            borderColor: active ? tokens.brandPrimary : tokens.borderDefault,
                          },
                        ]}
                      >
                        <Text variant="caption" color={active ? 'inverse' : 'secondary'}>
                          {label}
                        </Text>
                      </Pressable>
                    );
                  })}
                </ScrollView>
                <TextInput
                  value={targetDate}
                  onChangeText={setTargetDate}
                  placeholder="Date YYYY-MM-DD"
                  placeholderTextColor={tokens.textMuted}
                  style={[styles.input, {backgroundColor: tokens.surface, borderColor: tokens.borderDefault, color: tokens.textPrimary}]}
                />
                {['SHIFT_EXCHANGE', 'SHIFT_REPLACEMENT'].includes(requestType) && (
                  <TextInput
                    value={targetEmployeeId}
                    onChangeText={setTargetEmployeeId}
                    placeholder="Peer Employee ID"
                    placeholderTextColor={tokens.textMuted}
                    style={[styles.input, {backgroundColor: tokens.surface, borderColor: tokens.borderDefault, color: tokens.textPrimary}]}
                  />
                )}
                <TextInput
                  value={reason}
                  onChangeText={setReason}
                  placeholder="Reason"
                  placeholderTextColor={tokens.textMuted}
                  style={[styles.input, {backgroundColor: tokens.surface, borderColor: tokens.borderDefault, color: tokens.textPrimary}]}
                />
                <Button label="Submit request" onPress={() => void handleSubmit()} />
              </View>
            </Panel>
          )}

          <SectionHeader title={`Requests & Peer Swaps (${requests.length})`} />
          {requests.map(r => (
            <Panel key={r.id} title={r.title}>
              <View style={styles.form}>
                <Text variant="caption" color="secondary">
                  {r.employee?.fullName ?? 'Employee'}
                  {r.targetEmployee ? ` ↔ ${r.targetEmployee.fullName}` : ''} · {r.requestType} · Status: {r.status}
                  {r.peerStatus && r.peerStatus !== 'NOT_REQUIRED' ? ` · Peer: ${r.peerStatus}` : ''}
                </Text>
                <View style={styles.actionRow}>
                  {r.status === 'PENDING' && r.peerStatus === 'PENDING' && (
                    <>
                      <Button
                        label="Accept Swap"
                        onPress={(): void => {
                          void peerRespondHrmsWorkforceRequest(scope, r.id, 'ACCEPT').then(() => void load());
                        }}
                      />
                      <Button
                        label="Decline"
                        variant="secondary"
                        onPress={(): void => {
                          void peerRespondHrmsWorkforceRequest(scope, r.id, 'DECLINE').then(() => void load());
                        }}
                      />
                    </>
                  )}
                  {r.status === 'PENDING' && (
                    <Button
                      label="Withdraw"
                      variant="secondary"
                      onPress={(): void => {
                        void withdrawHrmsWorkforceRequest(scope, r.id).then(() => void load());
                      }}
                    />
                  )}
                  {canApprove && r.status === 'PENDING' && (
                    <>
                      <Button
                        label="Approve"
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
                        variant="secondary"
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

      {/* AVAILABILITY TAB */}
      {tab === 'availability' && (
        <Panel title="Availability & Preferences">
          <View style={styles.form}>
            <Text variant="caption" color="secondary">
              Select available working days ({availability?.availableDays?.length ?? availDays.length} active):
            </Text>
            <View style={styles.toggleRow}>
              {WEEKDAYS.map(d => {
                const active = availDays.includes(d.id);
                return (
                  <Pressable
                    key={d.id}
                    onPress={(): void =>
                      setAvailDays(prev => (prev.includes(d.id) ? prev.filter(x => x !== d.id) : [...prev, d.id].sort((a, b) => a - b)))
                    }
                    style={[
                      styles.chip,
                      {
                        backgroundColor: active ? tokens.brandPrimary : tokens.surface,
                        borderColor: active ? tokens.brandPrimary : tokens.borderDefault,
                      },
                    ]}
                  >
                    <Text variant="caption" color={active ? 'inverse' : 'secondary'}>
                      {d.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
            <View style={styles.switchRow}>
              <Text variant="bodySm" color="primary">
                Opt-in for overtime &amp; open shift callouts
              </Text>
              <Switch value={otOptIn} onValueChange={setOtOptIn} />
            </View>
            <TextInput
              value={availNotes}
              onChangeText={setAvailNotes}
              placeholder="Schedule preference notes"
              placeholderTextColor={tokens.textMuted}
              style={[styles.input, {backgroundColor: tokens.surface, borderColor: tokens.borderDefault, color: tokens.textPrimary}]}
            />
            <Button label="Save Preferences" onPress={() => void handleSaveAvailability()} />
          </View>
        </Panel>
      )}

      {/* MANAGER COVERAGE TAB */}
      {tab === 'coverage' && isManager && (
        <View style={styles.section}>
          <Panel title="Team Coverage & Conflicts">
            <View style={styles.form}>
              <Text variant="bodyMd" color="primary">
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
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: {paddingBottom: spacing['2xl'], gap: spacing.sm},
  tabsRow: {gap: spacing.xs, paddingHorizontal: spacing.md, paddingTop: spacing.sm},
  section: {gap: spacing.sm},
  form: {gap: spacing.sm},
  chips: {gap: spacing.xs},
  toggleRow: {flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs, paddingHorizontal: spacing.md},
  actionRow: {flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs},
  switchRow: {flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: spacing.xs},
  segList: {gap: 2, paddingLeft: spacing.xs},
  chip: {borderWidth: 1, borderRadius: radius.md, paddingHorizontal: spacing.sm, paddingVertical: 6},
  input: {borderWidth: 1, borderRadius: radius.md, paddingHorizontal: spacing.md, paddingVertical: spacing.sm, fontSize: 14},
});
