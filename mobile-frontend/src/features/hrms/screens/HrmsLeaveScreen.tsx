import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {Pressable, RefreshControl, ScrollView, StyleSheet, View} from 'react-native';
import {z} from 'zod';

import {useCapability} from '../../../access/usePermission';
import {DateField} from '../../../components/DateField';
import {formatDayKey, toDayKey} from '../../../components/dates';
import {Panel} from '../../../components/Panel';
import {SyncNotice} from '../../../components/SyncNotice';
import {ConfirmActionSheet} from '../../../design/components/ActionMenuSheet';
import {Button} from '../../../design/components/Button';
import {Chip} from '../../../design/components/Chip';
import {TimePickerSheet} from '../../../design/components/DateTimePickerSheet';
import {MoreOptionsToggle} from '../../../design/components/Disclosure';
import {Icon} from '../../../design/components/Icon';
import {ListRow, SectionHeader} from '../../../design/components/ListRow';
import {ScreenState} from '../../../design/components/ScreenState';
import {Sheet} from '../../../design/components/Sheet';
import {SkeletonList} from '../../../design/components/Skeleton';
import {StatusTag} from '../../../design/components/StatusTag';
import {Text} from '../../../design/components/Text';
import {TextField} from '../../../design/components/TextField';
import {radius, sizes, spacing, useTheme} from '../../../design/theme';
import {useCachedScopedQuery} from '../../../infrastructure/offline/useCachedScopedQuery';
import {useIsOnline} from '../../../infrastructure/offline/useConnectivity';
import {useScope} from '../../workspaces';
import {
  HrmsCompOffLedgerResponseSchema,
  HrmsLeaveConflictsResponseSchema,
  HrmsLeaveDashboardSchema,
  HrmsLeaveRequestSchema,
  HrmsWorkforceRequestSchema,
  applyHrmsLeave,
  decideHrmsLeave,
  fetchHrmsCompOffLedger,
  fetchHrmsLeaveConflicts,
  fetchHrmsLeaveDashboard,
  fetchHrmsLeaveRequests,
  fetchHrmsWorkforceRequests,
  resolveHrmsLeaveConflict,
  type HrmsCompOffLedgerResponse,
  type HrmsLeaveConflictsResponse,
  type HrmsLeaveDashboard,
  type HrmsLeaveRequestItem,
  type HrmsWorkforceRequest,
} from '../api';

const LeaveListSchema = z.array(HrmsLeaveRequestSchema);
const WorkforceListSchema = z.array(HrmsWorkforceRequestSchema);

function leaveStatusSemantic(status: string): 'success' | 'warning' | 'danger' | 'info' | 'neutral' {
  const s = status.toUpperCase();
  if (s === 'APPROVED') {
    return 'success';
  }
  if (s === 'REJECTED' || s === 'CANCELLED') {
    return 'danger';
  }
  if (s === 'PENDING') {
    return 'warning';
  }
  return 'info';
}

export function HrmsLeaveScreen(): React.JSX.Element {
  const scope = useScope();
  const online = useIsOnline();
  const tokens = useTheme();
  const canView = useCapability('hrms.leave') === 'allowed';
  const canApply = useCapability('hrms.leaveApply') === 'allowed';
  const canApprove = useCapability('hrms.leaveApprove') === 'allowed';

  const [selectedTypeId, setSelectedTypeId] = useState('');
  const [durationMode, setDurationMode] = useState<'FULL_DAY' | 'HALF_DAY' | 'HOURLY'>('FULL_DAY');
  const [halfDaySlot, setHalfDaySlot] = useState<'FIRST_HALF' | 'SECOND_HALF'>('FIRST_HALF');
  const [startDate, setStartDate] = useState(() => toDayKey(new Date()));
  const [endDate, setEndDate] = useState(() => toDayKey(new Date()));
  const [startTime, setStartTime] = useState('10:00');
  const [endTime, setEndTime] = useState('12:00');
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [applySheetOpen, setApplySheetOpen] = useState(false);
  const [timePickerTarget, setTimePickerTarget] = useState<'start' | 'end' | null>(null);
  const [breakdownOpen, setBreakdownOpen] = useState(false);
  const [pendingAction, setPendingAction] = useState<
    | {kind: 'reject' | 'cancel'; request: HrmsLeaveRequestItem}
    | {
        kind: 'reconcile';
        employeeId: string;
        dateKey: string;
        conflictType: string;
        leaveRequestId?: string;
        attendanceRecordId?: string;
        title: string;
        detail: string;
      }
    | null
  >(null);
  const [feedback, setFeedback] = useState<{kind: 'error' | 'success'; text: string} | null>(null);
  const submitLock = useRef(false);

  const dashQ = useCachedScopedQuery<HrmsLeaveDashboard>({
    scope,
    key: ['hrms', 'leave', 'dashboard'],
    enabled: canView,
    namespace: 'hrms.leave.dashboard',
    schema: HrmsLeaveDashboardSchema,
    load: useCallback((signal: AbortSignal) => fetchHrmsLeaveDashboard(scope, signal), [scope]),
  });

  const requestsQ = useCachedScopedQuery<HrmsLeaveRequestItem[]>({
    scope,
    key: ['hrms', 'leave', 'requests'],
    enabled: canView,
    namespace: 'hrms.leave.requests',
    schema: LeaveListSchema,
    load: useCallback((signal: AbortSignal) => fetchHrmsLeaveRequests(scope, signal), [scope]),
  });

  const conflictsQ = useCachedScopedQuery<HrmsLeaveConflictsResponse>({
    scope,
    key: ['hrms', 'leave', 'conflicts'],
    enabled: canView,
    namespace: 'hrms.leave.conflicts',
    schema: HrmsLeaveConflictsResponseSchema,
    load: useCallback((signal: AbortSignal) => fetchHrmsLeaveConflicts(scope, signal), [scope]),
  });

  const compOffQ = useCachedScopedQuery<HrmsCompOffLedgerResponse>({
    scope,
    key: ['hrms', 'leave', 'comp-off', canApprove ? 'all' : 'mine'],
    enabled: canView,
    namespace: `hrms.leave.compOff.${canApprove ? 'all' : 'mine'}`,
    schema: HrmsCompOffLedgerResponseSchema,
    load: useCallback(
      (signal: AbortSignal) => fetchHrmsCompOffLedger(scope, {mineOnly: !canApprove}, signal),
      [scope, canApprove],
    ),
  });

  const workforceQ = useCachedScopedQuery<HrmsWorkforceRequest[]>({
    scope,
    key: ['hrms', 'workforce-requests', 'ot-compoff'],
    enabled: canView,
    namespace: 'hrms.workforce.otCompoff',
    schema: WorkforceListSchema,
    load: useCallback((signal: AbortSignal) => fetchHrmsWorkforceRequests(scope, signal), [scope]),
  });

  useEffect(() => {
    const types = dashQ.data?.leaveTypes ?? [];
    if (types.length > 0 && selectedTypeId === '') {
      setSelectedTypeId(types[0]?.id ?? '');
    }
  }, [dashQ.data, selectedTypeId]);

  const refreshAll = useCallback(() => {
    dashQ.refresh();
    requestsQ.refresh();
    conflictsQ.refresh();
    compOffQ.refresh();
    workforceQ.refresh();
  }, [dashQ, requestsQ, conflictsQ, compOffQ, workforceQ]);

  const selectedLeaveType = useMemo(
    () => (dashQ.data?.leaveTypes ?? []).find(t => t.id === selectedTypeId) ?? null,
    [dashQ.data, selectedTypeId],
  );

  const handleApply = async (): Promise<void> => {
    if (!online || submitLock.current || !selectedTypeId) {
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate.trim())) {
      setFeedback({kind: 'error', text: 'Enter start date as YYYY-MM-DD.'});
      return;
    }
    submitLock.current = true;
    setSubmitting(true);
    setFeedback(null);
    try {
      const sDate = startDate.trim();
      const eDate = durationMode === 'FULL_DAY' ? endDate.trim() || sDate : sDate;
      const res = await applyHrmsLeave(scope, {
        leaveTypeId: selectedTypeId,
        startDate: sDate,
        endDate: eDate,
        durationMode,
        ...(durationMode === 'HALF_DAY' ? {halfDaySlot} : {}),
        ...(durationMode === 'HOURLY' ? {startTime: startTime.trim(), endTime: endTime.trim()} : {}),
        ...(reason.trim() !== '' ? {reason: reason.trim()} : {}),
      });
      if (res.result.ok) {
        setReason('');
        setApplySheetOpen(false);
        setFeedback({kind: 'success', text: 'Leave request submitted.'});
        refreshAll();
      } else {
        setFeedback({kind: 'error', text: res.result.problem.detail ?? res.result.problem.title});
      }
    } finally {
      submitLock.current = false;
      setSubmitting(false);
    }
  };

  if (!canView) {
    return <ScreenState kind="denied" message="Leave management isn’t available for your role." />;
  }

  const dash = dashQ.data;
  const requests = requestsQ.data ?? [];
  const conflicts = conflictsQ.data;
  const compOff = compOffQ.data;
  const overtimeItems = (workforceQ.data ?? []).filter(
    w => w.requestType.toUpperCase() === 'OVERTIME' || Boolean((w as Record<string, unknown>).grantCompOff),
  );

  const anyStale = dashQ.stale || requestsQ.stale || compOffQ.stale;
  const oldestSync = dashQ.syncedAt ?? requestsQ.syncedAt ?? compOffQ.syncedAt;
  const openConflicts = conflicts?.items.filter(c => c.resolutionStatus === 'OPEN') ?? [];

  return (
    <View style={styles.flex1}>
      <ScrollView
        style={{backgroundColor: tokens.canvas}}
        contentContainerStyle={styles.content}
        refreshControl={
          <RefreshControl
            refreshing={dashQ.refreshing || requestsQ.refreshing}
            onRefresh={refreshAll}
          />
        }
      >
        <SyncNotice stale={anyStale} syncedAt={oldestSync} offline={!online} />

        {feedback != null && (
          <View style={styles.feedbackPad}>
            <Text
              variant="bodySm"
              color={feedback.kind === 'error' ? 'danger' : 'success'}
              accessibilityLiveRegion="polite"
            >
              {feedback.text}
            </Text>
          </View>
        )}

        {canApply && dash != null && dash.leaveTypes.length > 0 && (
          <View style={styles.ctaPad}>
            <Button
              label="Apply for leave"
              icon="plus"
              size="lg"
              disabled={!online}
              accessibilityLabel="Apply for leave"
              onPress={() => setApplySheetOpen(true)}
            />
          </View>
        )}

        {dashQ.status === 'loading' && dash == null ? (
          <View style={styles.feedbackPad}>
            <SkeletonList rows={4} />
          </View>
        ) : dash != null ? (
          <Panel title="Leave balances">
            {dash.myBalances.length === 0 ? (
              <Text variant="bodySm" color="muted">
                No leave balance entitlements allocated for {dash.year}.
              </Text>
            ) : (
              dash.myBalances.map(b => (
                <ListRow
                  key={b.id}
                  title={b.leaveType?.name ?? b.leaveType?.code ?? 'Leave'}
                  subtitle={`Used ${b.used}d · Pending ${b.pending}d`}
                  meta={`${b.available}d left`}
                />
              ))
            )}
          </Panel>
        ) : null}

        <SectionHeader title={`Leave requests (${requests.length})`} />
        {requestsQ.status === 'loading' && requests.length === 0 ? (
          <View style={styles.feedbackPad}>
            <SkeletonList rows={3} />
          </View>
        ) : requests.length === 0 ? (
          <ScreenState kind="empty" message="No leave requests recorded." />
        ) : (
          requests.map(r => (
            <View key={r.id} style={[styles.reqCard, {backgroundColor: tokens.surfaceSecondary}]}>
              <View style={styles.spaceBetween}>
                <Text variant="labelMd" style={styles.flex1}>
                  {r.leaveTypeConfig?.name ?? r.leaveType} ({r.totalDays}d)
                </Text>
                <StatusTag label={r.status} semantic={leaveStatusSemantic(r.status)} />
              </View>
              <Text variant="caption" color="secondary">
                {r.employee?.fullName ?? 'Employee'} · {formatDayKey(r.startDate.slice(0, 10))} →{' '}
                {formatDayKey(r.endDate.slice(0, 10))}
                {r.durationMode !== 'FULL_DAY' ? ` · ${r.durationMode.replace('_', ' ')}` : ''}
                {r.sandwichDaysCount > 0 ? ` · +${r.sandwichDaysCount}d sandwich` : ''}
              </Text>
              {r.reason != null && r.reason !== '' && (
                <Text variant="caption" color="muted">
                  {r.reason}
                </Text>
              )}
              {r.status === 'PENDING' && online && (
                <View style={styles.rowWrap}>
                  {canApprove && (
                    <>
                      <Button
                        label="Approve"
                        size="sm"
                        loading={busyId === r.id}
                        disabled={busyId != null}
                        accessibilityLabel={`Approve leave for ${r.employee?.fullName ?? 'employee'}`}
                        onPress={async () => {
                          setBusyId(r.id);
                          try {
                            await decideHrmsLeave(scope, r.id, 'approve');
                            refreshAll();
                          } finally {
                            setBusyId(null);
                          }
                        }}
                      />
                      <Button
                        label="Reject"
                        size="sm"
                        variant="destructive"
                        disabled={busyId != null}
                        accessibilityLabel={`Reject leave for ${r.employee?.fullName ?? 'employee'}`}
                        onPress={() => setPendingAction({kind: 'reject', request: r})}
                      />
                    </>
                  )}
                  <Button
                    label="Withdraw"
                    size="sm"
                    variant="ghost"
                    disabled={busyId != null}
                    accessibilityLabel="Withdraw leave request"
                    onPress={() => setPendingAction({kind: 'cancel', request: r})}
                  />
                </View>
              )}
            </View>
          ))
        )}

        {(compOff != null || (dash != null && dash.upcomingHolidays.length > 0) || openConflicts.length > 0) && (
          <View style={styles.moreWrap}>
            <MoreOptionsToggle
              label="Balances breakdown & holidays"
              summary={[
                compOff != null ? `${compOff.summary?.totalActiveDays ?? 0}d Comp-Off` : null,
                dash?.upcomingHolidays.length ? `${dash.upcomingHolidays.length} holidays` : null,
                openConflicts.length > 0 ? `${openConflicts.length} overlap conflict(s)` : null,
              ]
                .filter(Boolean)
                .join(' · ')}
              expanded={breakdownOpen}
              onToggle={() => setBreakdownOpen(v => !v)}
            >
              <View style={styles.moreBody}>
                {compOff != null && (
                  <Panel title={`Compensatory Off & Overtime (${compOff.summary?.totalActiveDays ?? 0}d active)`}>
                    <Text variant="numericTabular" color="secondary">
                      Expiring within 14d: {compOff.summary?.totalExpiringSoonDays ?? 0}d · Expired unprocessed:{' '}
                      {compOff.summary?.totalExpiredUnprocessedDays ?? 0}d
                    </Text>
                    {(compOff.employees as Array<{
                      employeeId?: string;
                      fullName?: string;
                      activeDays?: number;
                      lots?: Array<{
                        id?: string;
                        daysGranted?: number;
                        daysRemaining?: number;
                        earnedDate?: string;
                        expiresAt?: string;
                        status?: string;
                      }>;
                    }>)
                      .slice(0, 6)
                      .map((emp, idx) => (
                        <View key={emp.employeeId ?? String(idx)} style={[styles.lotBox, {backgroundColor: tokens.surfaceSecondary}]}>
                          <View style={styles.spaceBetween}>
                            <Text variant="labelSm">{emp.fullName ?? 'My Comp-Off balance'}</Text>
                            <StatusTag label={`${emp.activeDays ?? 0}d active`} semantic="success" />
                          </View>
                          {(emp.lots ?? []).slice(0, 4).map((lot, lIdx) => (
                            <Text key={lot.id ?? String(lIdx)} variant="numericTabular" color="muted">
                              • Earned {lot.earnedDate ? formatDayKey(lot.earnedDate.slice(0, 10)) : '—'} ·{' '}
                              {lot.daysRemaining ?? lot.daysGranted ?? 0}d left
                              {lot.expiresAt ? ` · Expires ${formatDayKey(lot.expiresAt.slice(0, 10))}` : ''}
                              {lot.status ? ` (${lot.status})` : ''}
                            </Text>
                          ))}
                        </View>
                      ))}

                    {overtimeItems.length > 0 && (
                      <View style={styles.otList}>
                        <Text variant="labelSm" color="secondary">
                          Recent Overtime & Comp-Off Credit Requests
                        </Text>
                        {overtimeItems.slice(0, 5).map(ot => (
                          <ListRow
                            key={ot.id}
                            title={ot.title}
                            subtitle={`${ot.targetDate ? formatDayKey(ot.targetDate.slice(0, 10)) : ''}${ot.reason ? ` · ${ot.reason}` : ''}`}
                            trailing={<StatusTag label={ot.status} semantic={leaveStatusSemantic(ot.status)} />}
                          />
                        ))}
                      </View>
                    )}
                  </Panel>
                )}

                {dash != null && dash.upcomingHolidays.length > 0 && (
                  <Panel title={`Upcoming holidays (${dash.upcomingHolidays.length})`}>
                    {dash.upcomingHolidays.slice(0, 8).map((h: {id?: string; name?: string; date?: string; isOptional?: boolean}, idx: number) => (
                      <ListRow
                        key={h.id ?? String(idx)}
                        title={h.name ?? 'Holiday'}
                        subtitle={h.isOptional ? 'Optional / restricted holiday' : 'Public holiday'}
                        meta={h.date ? formatDayKey(String(h.date).slice(0, 10)) : ''}
                      />
                    ))}
                  </Panel>
                )}

                {openConflicts.length > 0 && (
                  <Panel title={`Leave & attendance conflicts (${openConflicts.length})`}>
                    {openConflicts.slice(0, 6).map(c => (
                      <ListRow
                        key={String(c.conflictKey ?? `${c.employeeId}:${c.dateKey}:${c.conflictType}`)}
                        title={`${String(c.employee?.fullName ?? 'Employee')} · ${String(c.dateKey)}`}
                        subtitle={String(c.message ?? c.conflictType ?? 'Leave overlap')}
                        meta={canApprove ? 'Review overlap' : String(c.severity ?? 'OPEN')}
                        showChevron={canApprove && online}
                        accessibilityHint={canApprove ? 'Opens confirmation to reconcile leave overlap' : undefined}
                        onPress={
                          canApprove && online
                            ? () =>
                                setPendingAction({
                                  kind: 'reconcile',
                                  employeeId: String(c.employeeId),
                                  dateKey: String(c.dateKey),
                                  conflictType: String(c.conflictType ?? c.code),
                                  ...(c.leaveRequestId ? {leaveRequestId: String(c.leaveRequestId)} : {}),
                                  ...(c.attendanceRecordId ? {attendanceRecordId: String(c.attendanceRecordId)} : {}),
                                  title: `${String(c.employee?.fullName ?? 'Employee')} · ${String(c.dateKey)}`,
                                  detail: String(c.message ?? c.conflictType ?? 'Leave & attendance overlap'),
                                })
                            : undefined
                        }
                      />
                    ))}
                  </Panel>
                )}
              </View>
            </MoreOptionsToggle>
          </View>
        )}
      </ScrollView>

      {applySheetOpen && canApply && dash != null && (
        <Sheet
          title="Apply for leave"
          onClose={() => setApplySheetOpen(false)}
          maxHeight="90%"
          footer={
            <Button
              label="Submit leave request"
              size="lg"
              loading={submitting}
              disabled={!online || submitting || !selectedTypeId}
              accessibilityLabel="Submit leave request"
              onPress={() => void handleApply()}
            />
          }
        >
          <View style={styles.sheetBody}>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.chips}
              accessibilityRole="radiogroup"
              accessibilityLabel="Leave type"
            >
              {dash.leaveTypes.map(lt => (
                <Chip
                  key={lt.id}
                  label={lt.name}
                  role="radio"
                  selected={selectedTypeId === lt.id}
                  onPress={() => {
                    setSelectedTypeId(lt.id);
                    if (!lt.allowHourly && durationMode === 'HOURLY') {
                      setDurationMode('FULL_DAY');
                    }
                  }}
                />
              ))}
            </ScrollView>

            <View style={styles.rowWrap} accessibilityRole="radiogroup" accessibilityLabel="Duration mode">
              <Chip
                label="Full day"
                role="radio"
                selected={durationMode === 'FULL_DAY'}
                onPress={() => setDurationMode('FULL_DAY')}
              />
              {selectedLeaveType?.allowHalfDay !== false && (
                <Chip
                  label="Half day"
                  role="radio"
                  selected={durationMode === 'HALF_DAY'}
                  onPress={() => setDurationMode('HALF_DAY')}
                />
              )}
              {selectedLeaveType?.allowHourly === true && (
                <Chip
                  label="Hourly"
                  role="radio"
                  selected={durationMode === 'HOURLY'}
                  onPress={() => setDurationMode('HOURLY')}
                />
              )}
            </View>

            {durationMode === 'HALF_DAY' && (
              <View style={styles.rowWrap} accessibilityRole="radiogroup" accessibilityLabel="Half-day slot">
                <Chip
                  label="First half"
                  role="radio"
                  selected={halfDaySlot === 'FIRST_HALF'}
                  onPress={() => setHalfDaySlot('FIRST_HALF')}
                />
                <Chip
                  label="Second half"
                  role="radio"
                  selected={halfDaySlot === 'SECOND_HALF'}
                  onPress={() => setHalfDaySlot('SECOND_HALF')}
                />
              </View>
            )}

            <DateField label="Start date" value={startDate} onChange={setStartDate} clearable={false} />
            {durationMode === 'FULL_DAY' && (
              <DateField label="End date" value={endDate} onChange={setEndDate} clearable={false} />
            )}
            {durationMode === 'HOURLY' && (
              <View style={styles.timeRow}>
                <Pressable
                  onPress={() => setTimePickerTarget('start')}
                  accessibilityRole="button"
                  accessibilityLabel="Pick start time"
                  style={({pressed}) => [
                    styles.timeTile,
                    {backgroundColor: pressed ? tokens.surfacePressed : tokens.surfaceSecondary},
                  ]}
                >
                  <View>
                    <Text variant="caption" color="secondary">From</Text>
                    <Text variant="numericTabular">{startTime}</Text>
                  </View>
                  <Icon name="clock" size={16} color={tokens.textMuted} />
                </Pressable>
                <Pressable
                  onPress={() => setTimePickerTarget('end')}
                  accessibilityRole="button"
                  accessibilityLabel="Pick end time"
                  style={({pressed}) => [
                    styles.timeTile,
                    {backgroundColor: pressed ? tokens.surfacePressed : tokens.surfaceSecondary},
                  ]}
                >
                  <View>
                    <Text variant="caption" color="secondary">To</Text>
                    <Text variant="numericTabular">{endTime}</Text>
                  </View>
                  <Icon name="clock" size={16} color={tokens.textMuted} />
                </Pressable>
              </View>
            )}
            <TextField
              label="Reason (optional)"
              value={reason}
              onChangeText={setReason}
              multiline
              placeholder="Explain leave purpose"
            />
            {feedback != null && feedback.kind === 'error' && (
              <Text variant="bodySm" color="danger">
                {feedback.text}
              </Text>
            )}
          </View>
        </Sheet>
      )}

      <TimePickerSheet
        visible={timePickerTarget != null}
        title={timePickerTarget === 'start' ? 'Leave start time' : 'Leave end time'}
        value={timePickerTarget === 'start' ? startTime : endTime}
        onSelect={next => {
          if (timePickerTarget === 'start') {
            setStartTime(next);
          } else if (timePickerTarget === 'end') {
            setEndTime(next);
          }
          setTimePickerTarget(null);
        }}
        onClose={() => setTimePickerTarget(null)}
      />

      <ConfirmActionSheet
        visible={pendingAction != null}
        title={
          pendingAction?.kind === 'reject'
            ? `Reject ${pendingAction.request.employee?.fullName ?? 'leave'} request?`
            : pendingAction?.kind === 'cancel'
              ? 'Withdraw leave request?'
              : 'Reconcile attendance overlap?'
        }
        summary={
          pendingAction?.kind === 'reconcile'
            ? `${pendingAction.title}\n${pendingAction.detail}`
            : pendingAction != null
              ? `${pendingAction.request.leaveTypeConfig?.name ?? pendingAction.request.leaveType} · ${formatDayKey(pendingAction.request.startDate.slice(0, 10))} → ${formatDayKey(pendingAction.request.endDate.slice(0, 10))}`
              : undefined
        }
        confirmLabel={
          pendingAction?.kind === 'reject'
            ? 'Reject request'
            : pendingAction?.kind === 'cancel'
              ? 'Withdraw'
              : 'Reconcile record'
        }
        destructive={pendingAction?.kind === 'reject' || pendingAction?.kind === 'cancel'}
        reasonLabel={pendingAction?.kind === 'reject' ? 'Rejection reason' : undefined}
        reasonRequired={pendingAction?.kind === 'reject'}
        reasonMinLength={3}
        busy={busyId != null}
        onClose={() => setPendingAction(null)}
        onConfirm={async reasonText => {
          if (pendingAction == null) {
            return;
          }
          if (pendingAction.kind === 'reconcile') {
            setBusyId(pendingAction.employeeId);
            try {
              const res = await resolveHrmsLeaveConflict(scope, {
                employeeId: pendingAction.employeeId,
                dateKey: pendingAction.dateKey,
                conflictType: pendingAction.conflictType,
                ...(pendingAction.leaveRequestId ? {leaveRequestId: pendingAction.leaveRequestId} : {}),
                ...(pendingAction.attendanceRecordId ? {attendanceRecordId: pendingAction.attendanceRecordId} : {}),
                action: 'RECONCILE_RECORD',
              });
              if (res.result.ok) {
                setFeedback({kind: 'success', text: 'Overlap conflict reconciled.'});
                setPendingAction(null);
                refreshAll();
              } else {
                setFeedback({kind: 'error', text: res.result.problem.detail ?? 'Reconciliation failed.'});
              }
            } finally {
              setBusyId(null);
            }
            return;
          }
          const req = pendingAction.request;
          setBusyId(req.id);
          try {
            const decision = pendingAction.kind === 'reject' ? 'reject' : 'cancel';
            const res = await decideHrmsLeave(scope, req.id, decision, reasonText ?? undefined);
            if (res.result.ok) {
              setFeedback({
                kind: 'success',
                text: decision === 'reject' ? 'Leave request rejected.' : 'Leave request withdrawn.',
              });
              setPendingAction(null);
              refreshAll();
            } else {
              setFeedback({kind: 'error', text: res.result.problem.detail ?? 'Action failed.'});
            }
          } finally {
            setBusyId(null);
          }
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  flex1: {flex: 1},
  content: {
    paddingBottom: spacing['2xl'],
    width: '100%',
    maxWidth: sizes.maxContent,
    alignSelf: 'center',
  },
  ctaPad: {paddingHorizontal: spacing.base, paddingTop: spacing.md},
  feedbackPad: {paddingHorizontal: spacing.base, paddingTop: spacing.sm},
  sheetBody: {padding: spacing.base, gap: spacing.sm},
  rowWrap: {flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs, alignItems: 'center'},
  chips: {gap: spacing.xs},
  timeRow: {flexDirection: 'row', gap: spacing.sm},
  timeTile: {
    flex: 1,
    minHeight: sizes.control.md,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.xs,
  },
  moreWrap: {paddingHorizontal: spacing.base, paddingTop: spacing.md},
  moreBody: {gap: spacing.sm},
  spaceBetween: {flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: spacing.sm},
  lotBox: {borderRadius: radius.md, padding: spacing.sm, marginTop: spacing.xs, gap: 2},
  otList: {marginTop: spacing.sm, gap: spacing.xs},
  reqCard: {
    borderRadius: radius.md,
    padding: spacing.md,
    marginHorizontal: spacing.base,
    marginBottom: spacing.xs,
    gap: spacing.xs,
  },
});
