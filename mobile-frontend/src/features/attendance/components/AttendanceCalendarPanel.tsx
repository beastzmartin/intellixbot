import React, {useEffect, useMemo, useRef, useState} from 'react';
import {PanResponder, Pressable, ScrollView, StyleSheet, View} from 'react-native';

import {MetricCard, MetricGrid} from '../../../components/charts';
import {formatDayKey, formatTime, serverDayKey} from '../../../components/dates';
import {Panel} from '../../../components/Panel';
import {Button} from '../../../design/components/Button';
import {Chip} from '../../../design/components/Chip';
import {ListRow} from '../../../design/components/ListRow';
import {Segmented} from '../../../design/components/Segmented';
import {Sheet} from '../../../design/components/Sheet';
import {StatusTag} from '../../../design/components/StatusTag';
import {Text} from '../../../design/components/Text';
import {TextField} from '../../../design/components/TextField';
import {hairlineWidth, radius, sizes, spacing, useTheme} from '../../../design/theme';
import {fontFamilies} from '../../../design/typography';
import {useDisplayPrefs} from '../../../i18n';
import {outboxQueue, type OutboxMutation} from '../../../infrastructure/offline/outboxQueue';
import type {ConfirmedScope} from '../../workspaces/types';
import {
  attendanceStatusLabel,
  attendanceStatusSemantic,
  buildCalendarMonthGrid,
  fetchAttendanceCalendarDayDetail,
  submitAttendanceCorrection,
  type AttendanceCalendarDayDetailResponse,
  type AttendanceCalendarEmployeeResponse,
  type AttendanceCorrectionItem,
  type CalendarDayCell,
} from '../api';
import {formatHoursMinutes} from '../timer';

const WEEKDAYS = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'] as const;

const SHORT_STATUS: Record<string, string> = {
  PRESENT: 'P',
  LATE: 'L',
  ABSENT: 'A',
  HALF_DAY: 'HD',
  ON_LEAVE: 'LV',
  HOLIDAY: 'H',
  WEEKLY_OFF: 'WO',
  WFH: 'WFH',
  REMOTE: 'REM',
  FIELD: 'FLD',
  ON_DUTY: 'OD',
  MISSING_PUNCH: 'MP',
  PENDING_VERIFICATION: 'PV',
  PENDING_CORRECTION: 'PC',
  UPCOMING_SHIFT: '•',
  NOT_CHECKED_IN: '…',
};

const DISPLAY_MODES = [
  {key: 'STATUS', label: 'Status'},
  {key: 'HOURS', label: 'Work hours'},
  {key: 'LATE_OT', label: 'Late & OT'},
  {key: 'VERIFICATION', label: 'Verification'},
  {key: 'SHIFT_LEAVE', label: 'Shift & leave'},
  {key: 'WORK_MODE', label: 'Work mode'},
] as const;

const STATUS_FILTERS = ['ALL', 'PRESENT', 'LATE', 'ABSENT', 'ON_LEAVE', 'MISSING_PUNCH'] as const;

const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;

function cellLabelForMode(cell: CalendarDayCell, mode: string): string {
  if (mode === 'HOURS') {
    if (cell.isFuture) {
      return cell.scheduledToWork ? `${Math.round(cell.hours.expectedMinutes / 60)}h*` : 'Off';
    }
    return cell.hours.workMinutes > 0 ? `${(cell.hours.workMinutes / 60).toFixed(1)}h` : SHORT_STATUS[cell.primaryStatus] ?? '—';
  }
  if (mode === 'LATE_OT') {
    if (cell.hours.approvedOvertimeMinutes > 0) {
      return `+${Math.round(cell.hours.approvedOvertimeMinutes)}m`;
    }
    if (cell.hours.rawOvertimeMinutes > 0) {
      return `(${Math.round(cell.hours.rawOvertimeMinutes)}m)`;
    }
    if (cell.hours.lateMinutes > 0) {
      return `-${cell.hours.lateMinutes}m`;
    }
    return SHORT_STATUS[cell.primaryStatus] ?? '—';
  }
  if (mode === 'VERIFICATION') {
    if (cell.verification.pendingReviewsCount > 0 || cell.verification.hasIssue) {
      return 'CHK';
    }
    if (cell.verification.status && cell.verification.status !== 'NONE') {
      return cell.verification.status.slice(0, 3);
    }
    return SHORT_STATUS[cell.primaryStatus] ?? '—';
  }
  if (mode === 'SHIFT_LEAVE') {
    if (cell.leave.hasLeave) {
      return cell.leave.leaveType?.slice(0, 4) ?? 'LV';
    }
    return cell.shift.name.slice(0, 4).toUpperCase();
  }
  if (mode === 'WORK_MODE') {
    return (cell.workMode ?? SHORT_STATUS[cell.primaryStatus] ?? '—').slice(0, 4);
  }
  return SHORT_STATUS[cell.primaryStatus] ?? cell.primaryStatus.slice(0, 3);
}

export function AttendanceCalendarPanel({
  scope,
  calendar,
  corrections,
  online,
  monthLabel,
  onPrevMonth,
  onNextMonth,
  onToday,
  onMutated,
  viewMode = 'MONTHLY',
  onChangeViewMode,
  onSelectYearMonth,
  onRequestForDay,
  initialSelectedDateKey,
}: {
  scope: ConfirmedScope;
  calendar: AttendanceCalendarEmployeeResponse | null;
  corrections: ReadonlyArray<AttendanceCorrectionItem>;
  online: boolean;
  monthLabel: string;
  onPrevMonth: () => void;
  onNextMonth: () => void;
  onToday: () => void;
  onMutated: () => void;
  viewMode?: 'MONTHLY' | 'WEEKLY' | undefined;
  onChangeViewMode?: ((v: 'MONTHLY' | 'WEEKLY') => void) | undefined;
  onSelectYearMonth?: ((year: number, month: number) => void) | undefined;
  onRequestForDay?: ((dateKey: string, initialType: string, recordId?: string) => void) | undefined;
  initialSelectedDateKey?: string | undefined;
}): React.JSX.Element {
  const tokens = useTheme();
  const prefs = useDisplayPrefs();

  const [displayMode, setDisplayMode] = useState<string>('STATUS');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [exceptionsOnly, setExceptionsOnly] = useState(false);
  const [selectedCell, setSelectedCell] = useState<CalendarDayCell | null>(null);
  const [dayDetail, setDayDetail] = useState<AttendanceCalendarDayDetailResponse | null>(null);
  const [detailBusy, setDetailBusy] = useState(false);

  const [monthJumpOpen, setMonthJumpOpen] = useState(false);
  const [jumpYear, setJumpYear] = useState(() => calendar?.range.year ?? new Date().getFullYear());

  // Inline quick correction fallback inside Day Detail sheet
  const [corrOpen, setCorrOpen] = useState(false);
  const [corrReason, setCorrReason] = useState('');
  const [corrCheckIn, setCorrCheckIn] = useState('09:00');
  const [corrCheckOut, setCorrCheckOut] = useState('18:00');
  const [corrBusy, setCorrBusy] = useState(false);
  const [corrMessage, setCorrMessage] = useState<string | null>(null);

  const swipeRef = useRef(0);
  const pan = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponder: (_evt, g) => Math.abs(g.dx) > 22 && Math.abs(g.dx) > Math.abs(g.dy),
        onPanResponderGrant: () => {
          swipeRef.current = 0;
        },
        onPanResponderRelease: (_evt, g) => {
          if (g.dx > 45) {
            onPrevMonth();
          } else if (g.dx < -45) {
            onNextMonth();
          }
        },
      }),
    [onPrevMonth, onNextMonth],
  );

  const cells = useMemo(() => calendar?.cells ?? [], [calendar]);

  const filteredDates = useMemo(() => {
    const out = new Set<string>();
    for (const c of cells) {
      if (statusFilter !== 'ALL' && c.primaryStatus !== statusFilter) {
        continue;
      }
      if (exceptionsOnly && !c.indicators.hasException && !c.verification.hasIssue && c.primaryStatus !== 'MISSING_PUNCH') {
        continue;
      }
      out.add(c.dateKey);
    }
    return out;
  }, [cells, statusFilter, exceptionsOnly]);

  const grid = useMemo(() => {
    if (viewMode === 'WEEKLY' && cells.length > 0) {
      const todayCellIdx = cells.findIndex(c => c.isToday);
      const anchorIdx = todayCellIdx >= 0 ? todayCellIdx : Math.max(0, cells.length - 7);
      const weekStart = Math.max(0, anchorIdx - ((cells[anchorIdx]?.isoWeekday ?? 1) - 1));
      return cells.slice(weekStart, weekStart + 7);
    }
    return buildCalendarMonthGrid(cells);
  }, [cells, viewMode]);

  const openCellDetail = async (cell: CalendarDayCell): Promise<void> => {
    setSelectedCell(cell);
    setDayDetail(null);
    setCorrOpen(false);
    setCorrMessage(null);
    if (!online) {
      return;
    }
    setDetailBusy(true);
    try {
      const res = await fetchAttendanceCalendarDayDetail(scope, {
        date: cell.dateKey,
        employeeId: calendar?.employee.id,
      });
      if (res != null && res.ok) {
        setDayDetail(res.data);
      }
    } finally {
      setDetailBusy(false);
    }
  };

  useEffect(() => {
    if (initialSelectedDateKey == null || cells.length === 0) {
      return;
    }
    const target = cells.find(c => c.dateKey === initialSelectedDateKey);
    if (target != null && selectedCell?.dateKey !== target.dateKey) {
      void openCellDetail(target);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialSelectedDateKey, cells.length]);

  const cellStyleFor = (cell: CalendarDayCell): {bg: string; fg: string; border: string} => {
    if (cell.isFuture) {
      return {
        bg: tokens.canvas,
        fg: tokens.textMuted,
        border: cell.scheduledToWork ? tokens.hairline : 'transparent',
      };
    }
    const sem = attendanceStatusSemantic(cell.primaryStatus);
    if (sem === 'success') {
      return {bg: tokens.semanticSuccessSurface, fg: tokens.semanticSuccess, border: tokens.semanticSuccess};
    }
    if (sem === 'warning') {
      return {bg: tokens.semanticWarningSurface, fg: tokens.semanticWarning, border: tokens.semanticWarning};
    }
    if (sem === 'danger') {
      return {bg: tokens.semanticDangerSurface, fg: tokens.semanticDanger, border: tokens.semanticDanger};
    }
    if (sem === 'info') {
      return {bg: tokens.semanticInfoSurface, fg: tokens.semanticInfo, border: tokens.semanticInfo};
    }
    return {bg: tokens.surfaceElevated, fg: tokens.textSecondary, border: tokens.hairline};
  };

  const localDayOffline = useMemo(() => {
    if (selectedCell == null) {
      return {queued: [] as ReadonlyArray<OutboxMutation>, receipts: [] as ReturnType<typeof outboxQueue.getReceiptsForScope>};
    }
    const tz = calendar?.timezone ?? prefs.workspaceTimezone;
    const targetKey = selectedCell.dateKey;
    const queued = outboxQueue.getForScope(scope).filter((i: OutboxMutation) => {
      if (i.kind !== 'attendance.punch') {
        return false;
      }
      return serverDayKey(i.payload.occurredAt) === targetKey || i.payload.occurredAt.startsWith(targetKey);
    });
    const receipts = outboxQueue.getReceiptsForScope(scope).filter(r => {
      return r.serverDateKey === targetKey || r.occurredAt.startsWith(targetKey) || (tz != null && serverDayKey(r.occurredAt) === targetKey);
    });
    return {queued, receipts};
  }, [selectedCell, scope, calendar?.timezone, prefs.workspaceTimezone]);

  const submitQuickCorrection = async (): Promise<void> => {
    if (selectedCell == null || !corrReason.trim()) {
      return;
    }
    setCorrBusy(true);
    setCorrMessage(null);
    try {
      const checkInIso = /^\d{2}:\d{2}$/.test(corrCheckIn.trim())
        ? `${selectedCell.dateKey}T${corrCheckIn.trim()}:00.000Z`
        : undefined;
      const checkOutIso = /^\d{2}:\d{2}$/.test(corrCheckOut.trim())
        ? `${selectedCell.dateKey}T${corrCheckOut.trim()}:00.000Z`
        : undefined;
      const res = await submitAttendanceCorrection(scope, {
        targetDate: selectedCell.dateKey,
        correctionCategory: selectedCell.primaryStatus === 'ABSENT' ? 'REGULARIZATION' : 'TIME_CORRECTION',
        requestedCheckInAt: checkInIso,
        requestedCheckOutAt: checkOutIso,
        reason: corrReason.trim(),
      });
      if (res.result.ok) {
        setCorrMessage('Correction submitted for approval.');
        setCorrReason('');
        setCorrOpen(false);
        onMutated();
      } else {
        setCorrMessage(res.result.problem.detail ?? 'Could not submit correction.');
      }
    } finally {
      setCorrBusy(false);
    }
  };

  const summary = calendar?.summary;

  return (
    <View style={styles.root}>
      {/* Period Summary KPI Strip */}
      {summary != null && (
        <Panel title="Period overview">
          <View style={styles.bleed}>
            <MetricGrid>
              <MetricCard label="Present" value={summary.presentDays} tone="success" />
              <MetricCard label="Late" value={summary.lateOccurrences} tone={summary.lateOccurrences > 0 ? 'warning' : 'default'} />
              <MetricCard label="Leave" value={summary.paidLeaveDays + summary.unpaidLeaveDays} />
              <MetricCard
                label="Exceptions"
                value={summary.openExceptionsCount}
                tone={summary.openExceptionsCount > 0 ? 'danger' : 'default'}
              />
            </MetricGrid>
          </View>
          <Text variant="caption" color="muted" style={styles.mono}>
            Worked {formatHoursMinutes(summary.totalActualMinutes)} / Expected {formatHoursMinutes(summary.totalExpectedMinutes)} ·
            Raw OT {formatHoursMinutes(summary.totalRawOvertimeMinutes)} · Approved OT {formatHoursMinutes(summary.totalApprovedOvertimeMinutes)} ·
            Payable {summary.payableUnits}d
          </Text>
        </Panel>
      )}

      {/* Navigation, View Mode Toggle & Year/Month Jump */}
      <Panel title={monthLabel}>
        <View style={styles.navRow}>
          <Button label="‹ Prev" size="sm" variant="ghost" onPress={onPrevMonth} />
          <Button
            label="Pick month"
            size="sm"
            variant="secondary"
            onPress={() => {
              setJumpYear(calendar?.range.year ?? new Date().getFullYear());
              setMonthJumpOpen(true);
            }}
          />
          <Button label="Today" size="sm" variant="ghost" onPress={onToday} />
          <Button label="Next ›" size="sm" variant="ghost" onPress={onNextMonth} />
        </View>

        {onChangeViewMode != null && (
          <View style={styles.modeToggle}>
            <Segmented
              style={styles.zeroMargin}
              options={[
                {value: 'MONTHLY', label: 'Monthly'},
                {value: 'WEEKLY', label: 'Weekly'},
              ]}
              value={viewMode}
              onChange={v => onChangeViewMode(v as 'MONTHLY' | 'WEEKLY')}
            />
          </View>
        )}

        {/* 6 Display Modes */}
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipRow}>
          {DISPLAY_MODES.map(m => (
            <Chip
              key={m.key}
              label={m.label}
              selected={displayMode === m.key}
              onPress={() => setDisplayMode(m.key)}
            />
          ))}
        </ScrollView>

        {/* Status Filters + Exceptions Only */}
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipRow}>
          {STATUS_FILTERS.map(st => (
            <Chip
              key={st}
              label={st === 'ALL' ? 'All days' : attendanceStatusLabel(st)}
              selected={statusFilter === st && !exceptionsOnly}
              onPress={() => {
                setStatusFilter(st);
                setExceptionsOnly(false);
              }}
            />
          ))}
          <Chip
            label="Exceptions only"
            selected={exceptionsOnly}
            onPress={() => setExceptionsOnly(v => !v)}
          />
        </ScrollView>

        {/* Calendar Grid */}
        <View style={styles.weekHeader}>
          {WEEKDAYS.map(d => (
            <Text key={d} variant="caption" color="muted" style={styles.weekHeadCell}>
              {d}
            </Text>
          ))}
        </View>

        <View {...pan.panHandlers} style={styles.grid}>
          {grid.map((cell, idx) => {
            if (cell == null) {
              return <View key={`pad-${idx}`} style={styles.cellSlot} />;
            }
            const cStyle = cellStyleFor(cell);
            const active = filteredDates.has(cell.dateKey);
            const hasAlert =
              cell.indicators.hasException || cell.verification.hasIssue || cell.correction.hasPending;
            return (
              <Pressable
                key={cell.dateKey}
                onPress={() => void openCellDetail(cell)}
                accessibilityRole="button"
                accessibilityLabel={`${cell.dateKey}, ${cell.isFuture ? 'Upcoming shift' : attendanceStatusLabel(cell.primaryStatus)}`}
                style={[
                  styles.cell,
                  {
                    backgroundColor: cStyle.bg,
                    borderColor: cell.isToday ? tokens.brandPrimary : cStyle.border,
                    borderWidth: cell.isToday ? 2 : 1,
                    opacity: active ? 1 : 0.25,
                  },
                ]}
              >
                <View style={styles.cellTop}>
                  <Text
                    variant="caption"
                    style={[styles.cellNum, {color: cell.isFuture ? tokens.textMuted : tokens.textPrimary}]}
                  >
                    {cell.dayOfMonth}
                  </Text>
                  {hasAlert && <View style={[styles.dot, {backgroundColor: tokens.semanticWarning}]} />}
                </View>
                <Text variant="caption" numberOfLines={1} style={[styles.cellBadge, {color: cStyle.fg}]}>
                  {cellLabelForMode(cell, displayMode)}
                </Text>
              </Pressable>
            );
          })}
        </View>

        {/* Clear Legend separating future scheduled vs absent */}
        <View style={styles.legend}>
          <Text variant="caption" color="muted">
            P Present · L Late · LV Leave · WO/H Off · MP Missing · • Future scheduled (not absent)
          </Text>
        </View>
      </Panel>

      {/* Pending Corrections Snapshot */}
      {corrections.length > 0 && (
        <Panel title={`Recent Corrections (${corrections.length})`}>
          {corrections.slice(0, 4).map(c => (
            <ListRow
              key={c.id}
              title={c.targetDate ? formatDayKey(c.targetDate.slice(0, 10)) : 'Correction'}
              subtitle={c.reason ?? 'Attendance adjustment'}
              trailing={
                <StatusTag
                  label={c.status}
                  semantic={c.status === 'APPROVED' ? 'success' : c.status === 'REJECTED' ? 'danger' : 'warning'}
                />
              }
            />
          ))}
        </Panel>
      )}

      {/* Month & Year Picker Sheet */}
      {monthJumpOpen && (
        <Sheet title="Jump to month & year" onClose={() => setMonthJumpOpen(false)}>
          <View style={styles.sheetPad}>
            <View style={styles.yearRow}>
              <Button label={`‹ ${jumpYear - 1}`} size="sm" variant="ghost" onPress={() => setJumpYear(y => y - 1)} />
              <Text variant="headingSm" style={styles.mono}>
                {jumpYear}
              </Text>
              <Button label={`${jumpYear + 1} ›`} size="sm" variant="ghost" onPress={() => setJumpYear(y => y + 1)} />
            </View>
            <View style={styles.monthGrid}>
              {MONTHS_SHORT.map((mName, idx) => (
                <Pressable
                  key={mName}
                  onPress={() => {
                    onSelectYearMonth?.(jumpYear, idx);
                    setMonthJumpOpen(false);
                  }}
                  accessibilityRole="button"
                  accessibilityLabel={`${mName} ${jumpYear}`}
                  style={[styles.monthTile, {borderColor: tokens.borderDefault, backgroundColor: tokens.surfaceElevated}]}
                >
                  <Text variant="labelSm">{mName}</Text>
                </Pressable>
              ))}
            </View>
          </View>
        </Sheet>
      )}

      {/* Rich Daily Timeline & Operations Sheet */}
      {selectedCell != null && (
        <Sheet
          title={`${formatDayKey(selectedCell.dateKey)}`}
          onClose={() => {
            setSelectedCell(null);
            setDayDetail(null);
          }}
        >
          <View style={styles.sheetPad}>
            <View style={styles.spaceBetween}>
              <StatusTag
                label={
                  selectedCell.isFuture
                    ? 'Scheduled future day'
                    : attendanceStatusLabel(selectedCell.primaryStatus)
                }
                semantic={
                  selectedCell.isFuture ? 'neutral' : attendanceStatusSemantic(selectedCell.primaryStatus)
                }
              />
              <View style={styles.rowGap}>
                {selectedCell.workMode != null && (
                  <StatusTag label={selectedCell.workMode.replace(/_/g, ' ')} semantic="info" />
                )}
                {dayDetail?.crossesMidnight && <StatusTag label="Overnight" semantic="warning" />}
              </View>
            </View>

            {/* Shift, Policy & Payroll Lock Meta */}
            <View style={[styles.detailCard, {borderColor: tokens.hairline, backgroundColor: tokens.surfaceElevated}]}>
              <Text variant="labelSm">
                Shift: {selectedCell.shift.name} ({selectedCell.shift.startTime} – {selectedCell.shift.endTime})
              </Text>
              <Text variant="caption" color="secondary">
                Policy: {selectedCell.policy.policyName ?? 'Default'}
                {selectedCell.policy.versionNumber != null ? ` (v${selectedCell.policy.versionNumber})` : ''} · Payroll period{' '}
                {selectedCell.payroll.periodKey} ({selectedCell.payroll.isLocked ? 'Locked' : 'Open'})
              </Text>
            </View>

            {/* Hours, Breaks & Punches */}
            <View style={[styles.detailCard, {borderColor: tokens.hairline, backgroundColor: tokens.surfaceElevated}]}>
              <Text variant="labelSm">Punches & Working Breakdown</Text>
              <Text variant="caption" color="primary" style={styles.mono}>
                Check-in:{' '}
                {selectedCell.punches.firstCheckInAt != null
                  ? formatTime(selectedCell.punches.firstCheckInAt, {
                      timeZone: calendar?.timezone ?? prefs.workspaceTimezone,
                      hour12: prefs.timeFormat !== '24H',
                    })
                  : '—'}{' '}
                · Check-out:{' '}
                {selectedCell.punches.lastCheckOutAt != null
                  ? formatTime(selectedCell.punches.lastCheckOutAt, {
                      timeZone: calendar?.timezone ?? prefs.workspaceTimezone,
                      hour12: prefs.timeFormat !== '24H',
                    })
                  : '—'}
              </Text>
              <Text variant="caption" color="secondary" style={styles.mono}>
                Worked: {formatHoursMinutes(selectedCell.hours.workMinutes)} / Expected:{' '}
                {formatHoursMinutes(selectedCell.hours.expectedMinutes)} · Paid break:{' '}
                {selectedCell.hours.paidBreakMinutes}m · Unpaid break: {selectedCell.hours.unpaidBreakMinutes}m
              </Text>
              <Text variant="caption" color="secondary" style={styles.mono}>
                Late: {selectedCell.hours.lateMinutes}m · Early exit: {selectedCell.hours.earlyDepartureMinutes}m · Undertime:{' '}
                {selectedCell.hours.undertimeMinutes}m
              </Text>
              <Text variant="caption" color="secondary" style={styles.mono}>
                Raw OT: {formatHoursMinutes(selectedCell.hours.rawOvertimeMinutes)} · Approved OT:{' '}
                {formatHoursMinutes(selectedCell.hours.approvedOvertimeMinutes)} · Payable: {selectedCell.payroll.payableUnits}d
              </Text>
              {(selectedCell.punches.captureSource != null || selectedCell.verification.status != null) && (
                <Text variant="caption" color="muted">
                  Capture: {selectedCell.punches.captureSource ?? 'MOBILE'} / {selectedCell.punches.captureMethod ?? 'MOBILE'} · Verification:{' '}
                  {selectedCell.verification.status ?? 'NONE'}
                  {selectedCell.verification.riskLevel ? ` (${selectedCell.verification.riskLevel})` : ''}
                </Text>
              )}
            </View>

            {selectedCell.discrepancy.code != null && (
              <View style={[styles.detailCard, {borderColor: tokens.semanticWarning, backgroundColor: tokens.semanticWarningSurface}]}>
                <Text variant="labelSm">Discrepancy: {selectedCell.discrepancy.code.replace(/_/g, ' ')}</Text>
                <Text variant="caption" color="secondary">
                  Status: {selectedCell.discrepancy.status ?? 'OPEN'}
                </Text>
              </View>
            )}

            {/* Local Offline Punches/Receipts on this Day */}
            {(localDayOffline.queued.length > 0 || localDayOffline.receipts.length > 0) && (
              <View style={[styles.detailCard, {borderColor: tokens.borderDefault, backgroundColor: tokens.semanticInfoSurface}]}>
                <Text variant="labelSm">Device Offline Sync Activity</Text>
                {localDayOffline.queued.map(q => (
                  <Text key={q.localMutationId} variant="caption" color="primary">
                    {q.kind === 'attendance.punch' ? q.payload.eventType.replace(/_/g, ' ') : q.kind} · {q.status.toUpperCase()}
                  </Text>
                ))}
                {localDayOffline.receipts.map(r => (
                  <Text key={r.idempotencyKey} variant="caption" color="secondary">
                    {r.eventType.replace(/_/g, ' ')} synced at {formatTime(r.syncedAt, {timeZone: calendar?.timezone ?? prefs.workspaceTimezone})}
                  </Text>
                ))}
              </View>
            )}

            {/* Authoritative Chronological Timeline */}
            {detailBusy ? (
              <Text variant="bodySm" color="muted">
                Loading full day timeline & evidence…
              </Text>
            ) : dayDetail != null && dayDetail.timeline.length > 0 ? (
              <View style={styles.timelineWrap}>
                <Text variant="labelSm" color="secondary">
                  Chronological Timeline
                </Text>
                {dayDetail.timeline.map(seg => (
                  <ListRow
                    key={seg.id}
                    title={seg.label}
                    subtitle={`${seg.kind.replace(/_/g, ' ')}${seg.method ? ` · ${seg.method}` : ''}${seg.workMode ? ` · ${seg.workMode}` : ''}`}
                    meta={
                      seg.startAt != null
                        ? `${formatTime(seg.startAt, {
                            timeZone: dayDetail.timezone,
                            hour12: prefs.timeFormat !== '24H',
                          })}${seg.endAt ? `–${formatTime(seg.endAt, {timeZone: dayDetail.timezone, hour12: prefs.timeFormat !== '24H'})}` : ''}`
                        : formatHoursMinutes(seg.durationMinutes)
                    }
                  />
                ))}
              </View>
            ) : null}

            {/* Contextual Request / Correction Actions */}
            {dayDetail?.correctionPolicy != null && (
              <Text variant="caption" color="muted">
                Monthly corrections used: {dayDetail.correctionPolicy.usedThisMonth}
                {dayDetail.correctionPolicy.maxRegularizationRequestsPerMonth != null
                  ? ` / ${dayDetail.correctionPolicy.maxRegularizationRequestsPerMonth}`
                  : ''}
                {dayDetail.correctionPolicy.regularizationRequireEvidence ? ' · Proof required' : ''}
              </Text>
            )}

            {corrMessage != null && (
              <Text variant="bodySm" color="secondary">
                {corrMessage}
              </Text>
            )}

            {corrOpen ? (
              <View style={styles.corrForm}>
                <TextField label="Requested Check-in (HH:MM)" value={corrCheckIn} onChangeText={setCorrCheckIn} />
                <TextField label="Requested Check-out (HH:MM)" value={corrCheckOut} onChangeText={setCorrCheckOut} />
                <TextField label="Reason" value={corrReason} onChangeText={setCorrReason} multiline placeholder="Explain attendance adjustment" />
                <View style={styles.rowGap}>
                  <Button
                    label="Submit correction"
                    loading={corrBusy}
                    disabled={!online || corrBusy || corrReason.trim().length < 5}
                    onPress={() => void submitQuickCorrection()}
                  />
                  <Button label="Cancel" variant="ghost" onPress={() => setCorrOpen(false)} />
                </View>
              </View>
            ) : (
              <View style={styles.rowGap}>
                {online && !selectedCell.isFuture && !selectedCell.payroll.isLocked && (
                  <>
                    <Button
                      label="Quick correction"
                      size="sm"
                      variant="secondary"
                      onPress={() => setCorrOpen(true)}
                    />
                    {onRequestForDay != null && (
                      <Button
                        label="Full request (OT / Dispute)"
                        size="sm"
                        variant="ghost"
                        onPress={() => {
                          const key = selectedCell.dateKey;
                          const recId = selectedCell.recordId ?? undefined;
                          const initType = selectedCell.primaryStatus === 'ABSENT' ? 'REGULARIZATION' : 'CORRECTION';
                          setSelectedCell(null);
                          onRequestForDay(key, initType, recId);
                        }}
                      />
                    )}
                  </>
                )}
              </View>
            )}
          </View>
        </Sheet>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {gap: spacing.sm},
  bleed: {marginHorizontal: -spacing.base},
  mono: {fontFamily: fontFamilies.monoRegular, fontVariant: ['tabular-nums'], marginTop: spacing.xs},
  navRow: {flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: spacing.xs},
  modeToggle: {marginBottom: spacing.sm},
  zeroMargin: {marginHorizontal: 0},
  chipRow: {gap: spacing.xs, paddingBottom: spacing.sm},
  weekHeader: {flexDirection: 'row', justifyContent: 'space-between', marginTop: spacing.xs, marginBottom: 4},
  weekHeadCell: {width: '13.5%', textAlign: 'center'},
  grid: {flexDirection: 'row', flexWrap: 'wrap', gap: 4},
  cellSlot: {width: '13.5%', minHeight: 46},
  cell: {
    width: '13.5%',
    minHeight: 46,
    borderRadius: radius.sm,
    padding: 4,
    justifyContent: 'space-between',
  },
  cellTop: {flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center'},
  cellNum: {fontSize: 11, fontFamily: fontFamilies.monoRegular},
  cellBadge: {fontSize: 10, fontFamily: fontFamilies.monoRegular},
  dot: {width: 6, height: 6, borderRadius: 3},
  legend: {marginTop: spacing.sm},
  sheetPad: {padding: spacing.base, gap: spacing.sm},
  yearRow: {flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center'},
  monthGrid: {flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm},
  monthTile: {
    width: '30%',
    minHeight: sizes.control.md,
    borderWidth: hairlineWidth,
    borderRadius: radius.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  spaceBetween: {flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: spacing.sm},
  rowGap: {flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs, alignItems: 'center'},
  detailCard: {borderWidth: hairlineWidth, borderRadius: radius.md, padding: spacing.sm, gap: 4},
  timelineWrap: {gap: 2},
  corrForm: {gap: spacing.sm, paddingTop: spacing.xs},
});
