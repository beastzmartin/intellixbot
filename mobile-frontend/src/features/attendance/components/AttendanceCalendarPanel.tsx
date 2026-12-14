import React, {useEffect, useMemo, useRef, useState} from 'react';
import {PanResponder, Pressable, ScrollView, StyleSheet, View} from 'react-native';

import {MetricCard, MetricGrid} from '../../../components/charts';
import {formatDayKey, formatTime, serverDayKey, wallTimeToUtcIso} from '../../../components/dates';
import {Panel} from '../../../components/Panel';
import {Button} from '../../../design/components/Button';
import {Chip} from '../../../design/components/Chip';
import {TimePickerSheet} from '../../../design/components/DateTimePickerSheet';
import {Icon} from '../../../design/components/Icon';
import {IconButton} from '../../../design/components/IconButton';
import {ListRow} from '../../../design/components/ListRow';
import {Segmented} from '../../../design/components/Segmented';
import {Sheet} from '../../../design/components/Sheet';
import {SkeletonList} from '../../../design/components/Skeleton';
import {StatusTag} from '../../../design/components/StatusTag';
import {Text} from '../../../design/components/Text';
import {TextField} from '../../../design/components/TextField';
import {radius, sizes, spacing, useTheme} from '../../../design/theme';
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
  const [filterSheetOpen, setFilterSheetOpen] = useState(false);
  const [legendSheetOpen, setLegendSheetOpen] = useState(false);
  const [timePickerTarget, setTimePickerTarget] = useState<'in' | 'out' | null>(null);
  const [jumpYear, setJumpYear] = useState(() => calendar?.range.year ?? new Date().getFullYear());

  // Inline quick correction fallback inside Day Detail sheet
  const [corrOpen, setCorrOpen] = useState(false);
  const [corrReason, setCorrReason] = useState('');
  const [corrCheckIn, setCorrCheckIn] = useState('');
  const [corrCheckOut, setCorrCheckOut] = useState('');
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

  const rowsOfSeven = useMemo(() => {
    const out: Array<Array<(typeof grid)[number]>> = [];
    for (let i = 0; i < grid.length; i += 7) {
      const slice = grid.slice(i, i + 7);
      while (slice.length < 7) {
        slice.push(null);
      }
      out.push(slice);
    }
    return out;
  }, [grid]);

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
        bg: cell.scheduledToWork ? tokens.surface : 'transparent',
        fg: tokens.textMuted,
        border: 'transparent',
      };
    }
    const sem = attendanceStatusSemantic(cell.primaryStatus);
    if (sem === 'success') {
      return {bg: tokens.semanticSuccessSurface, fg: tokens.semanticSuccess, border: 'transparent'};
    }
    if (sem === 'warning') {
      return {bg: tokens.semanticWarningSurface, fg: tokens.semanticWarning, border: 'transparent'};
    }
    if (sem === 'danger') {
      return {bg: tokens.semanticDangerSurface, fg: tokens.semanticDanger, border: 'transparent'};
    }
    if (sem === 'info') {
      return {bg: tokens.semanticInfoSurface, fg: tokens.semanticInfo, border: 'transparent'};
    }
    return {bg: tokens.surfaceTertiary, fg: tokens.textSecondary, border: 'transparent'};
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
      const tz = calendar?.timezone ?? prefs.workspaceTimezone;
      const checkInIso = wallTimeToUtcIso(selectedCell.dateKey, corrCheckIn, tz);
      const checkOutIso = wallTimeToUtcIso(selectedCell.dateKey, corrCheckOut, tz, checkInIso ?? selectedCell.punches.firstCheckInAt);
      if (checkInIso == null && checkOutIso == null) {
        setCorrMessage('Enter the time that has to be corrected.');
        return;
      }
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
          <Text variant="numericTabular" color="muted" style={styles.summaryMeta}>
            Worked {formatHoursMinutes(summary.totalActualMinutes)} / Expected {formatHoursMinutes(summary.totalExpectedMinutes)} ·
            Raw OT {formatHoursMinutes(summary.totalRawOvertimeMinutes)} · Approved OT {formatHoursMinutes(summary.totalApprovedOvertimeMinutes)} ·
            Payable {summary.payableUnits}d
          </Text>
        </Panel>
      )}

      {/* Navigation, View Mode Toggle & Year/Month Jump */}
      <Panel title={monthLabel}>
        <View style={styles.navRow}>
          <Button label="Prev" icon="chevron-left" size="sm" variant="ghost" accessibilityLabel="Previous month" onPress={onPrevMonth} />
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
          <Button label="Next" icon="chevron-right" size="sm" variant="ghost" accessibilityLabel="Next month" onPress={onNextMonth} />
        </View>

        {onChangeViewMode != null && (
          <View style={styles.modeToggleRow}>
            <View style={styles.flexOne}>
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
            <IconButton
              icon="filter"
              label="Filter calendar days"
              active={statusFilter !== 'ALL' || exceptionsOnly}
              badge={statusFilter !== 'ALL' || exceptionsOnly}
              onPress={() => setFilterSheetOpen(true)}
            />
            <Button
              label="Legend"
              size="sm"
              variant="ghost"
              accessibilityLabel="Calendar status legend"
              onPress={() => setLegendSheetOpen(true)}
            />
          </View>
        )}

        {/* 6 Display Modes */}
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.chipRow}
          accessibilityRole="radiogroup"
          accessibilityLabel="Calendar display mode"
        >
          {DISPLAY_MODES.map(m => (
            <Chip
              key={m.key}
              label={m.label}
              role="radio"
              selected={displayMode === m.key}
              onPress={() => setDisplayMode(m.key)}
            />
          ))}
        </ScrollView>

        {/* Calendar Grid */}
        <View style={styles.weekHeader}>
          {WEEKDAYS.map(d => (
            <Text key={d} variant="caption" color="muted" style={styles.weekHeadCell}>
              {d}
            </Text>
          ))}
        </View>

        <View {...pan.panHandlers} style={styles.gridWrap}>
          {rowsOfSeven.map((weekRow, rIdx) => (
            <View key={`row-${rIdx}`} style={styles.gridRow}>
              {weekRow.map((cell, cIdx) => {
                if (cell == null) {
                  return <View key={`pad-${rIdx}-${cIdx}`} style={styles.cellSlot} />;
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
                    style={({pressed}) => [
                      styles.cell,
                      {
                        backgroundColor: pressed ? tokens.surfacePressed : cStyle.bg,
                        borderColor: cell.isToday ? tokens.brandFill : cStyle.border,
                        borderWidth: cell.isToday ? 2 : 0,
                        opacity: active ? 1 : 0.25,
                      },
                    ]}
                  >
                    <View style={styles.cellTop}>
                      <Text
                        variant="numericTabular"
                        style={{color: cell.isFuture ? tokens.textMuted : tokens.textPrimary}}
                      >
                        {cell.dayOfMonth}
                      </Text>
                      {hasAlert && <View style={[styles.dot, {backgroundColor: tokens.semanticWarning}]} />}
                    </View>
                    <Text variant="caption" numberOfLines={1} style={{color: cStyle.fg}}>
                      {cellLabelForMode(cell, displayMode)}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          ))}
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
              <Button label={String(jumpYear - 1)} icon="chevron-left" size="sm" variant="ghost" onPress={() => setJumpYear(y => y - 1)} />
              <Text variant="numericTabular">
                {jumpYear}
              </Text>
              <Button label={String(jumpYear + 1)} icon="chevron-right" size="sm" variant="ghost" onPress={() => setJumpYear(y => y + 1)} />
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
                  style={({pressed}) => [
                    styles.monthTile,
                    {backgroundColor: pressed ? tokens.surfacePressed : tokens.surfaceSecondary},
                  ]}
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
            <View style={[styles.detailCard, {backgroundColor: tokens.surfaceSecondary}]}>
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
            <View style={[styles.detailCard, {backgroundColor: tokens.surfaceSecondary}]}>
              <Text variant="labelSm">Punches & Working Breakdown</Text>
              <Text variant="numericTabular" color="primary">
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
              <Text variant="numericTabular" color="secondary">
                Worked: {formatHoursMinutes(selectedCell.hours.workMinutes)} / Expected:{' '}
                {formatHoursMinutes(selectedCell.hours.expectedMinutes)} · Paid break:{' '}
                {selectedCell.hours.paidBreakMinutes}m · Unpaid break: {selectedCell.hours.unpaidBreakMinutes}m
              </Text>
              <Text variant="numericTabular" color="secondary">
                Late: {selectedCell.hours.lateMinutes}m · Early exit: {selectedCell.hours.earlyDepartureMinutes}m · Undertime:{' '}
                {selectedCell.hours.undertimeMinutes}m
              </Text>
              <Text variant="numericTabular" color="secondary">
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
              <SkeletonList rows={3} />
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
                <View style={styles.rowGap}>
                  <Pressable
                    onPress={() => setTimePickerTarget('in')}
                    accessibilityRole="button"
                    accessibilityLabel="Pick requested check-in time"
                    style={({pressed}) => [
                      styles.timePickerRow,
                      {backgroundColor: pressed ? tokens.surfacePressed : tokens.surfaceSecondary},
                    ]}
                  >
                    <View>
                      <Text variant="caption" color="secondary">Check-in</Text>
                      <Text variant="numericTabular">{corrCheckIn || 'Not changed'}</Text>
                    </View>
                    <Icon name="clock" size={16} color={tokens.textMuted} />
                  </Pressable>
                  <Pressable
                    onPress={() => setTimePickerTarget('out')}
                    accessibilityRole="button"
                    accessibilityLabel="Pick requested check-out time"
                    style={({pressed}) => [
                      styles.timePickerRow,
                      {backgroundColor: pressed ? tokens.surfacePressed : tokens.surfaceSecondary},
                    ]}
                  >
                    <View>
                      <Text variant="caption" color="secondary">Check-out</Text>
                      <Text variant="numericTabular">{corrCheckOut || 'Not changed'}</Text>
                    </View>
                    <Icon name="clock" size={16} color={tokens.textMuted} />
                  </Pressable>
                </View>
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

      {filterSheetOpen && (
        <Sheet
          title="Filter calendar"
          onClose={() => setFilterSheetOpen(false)}
          footer={
            <View style={styles.spaceBetween}>
              <Button
                label="Reset"
                size="sm"
                variant="ghost"
                onPress={() => {
                  setStatusFilter('ALL');
                  setExceptionsOnly(false);
                }}
              />
              <Button label="Done" size="sm" onPress={() => setFilterSheetOpen(false)} />
            </View>
          }
        >
          <View style={styles.sheetPad}>
            <Text variant="labelSm" color="secondary">Day status</Text>
            <View style={styles.chipWrap}>
              {STATUS_FILTERS.map(st => (
                <Chip
                  key={st}
                  label={st === 'ALL' ? 'All days' : attendanceStatusLabel(st)}
                  role="radio"
                  selected={statusFilter === st && !exceptionsOnly}
                  onPress={() => {
                    setStatusFilter(st);
                    setExceptionsOnly(false);
                  }}
                />
              ))}
              <Chip
                label="Exceptions only"
                role="checkbox"
                selected={exceptionsOnly}
                onPress={() => setExceptionsOnly(v => !v)}
              />
            </View>
          </View>
        </Sheet>
      )}

      {legendSheetOpen && (
        <Sheet title="Calendar legend" onClose={() => setLegendSheetOpen(false)}>
          <View style={styles.sheetPad}>
            {[
              {code: 'P', label: 'Present — recorded workday meeting policy'},
              {code: 'L', label: 'Late — arrived after shift grace window'},
              {code: 'A', label: 'Absent — scheduled past workday with no attendance'},
              {code: 'HD', label: 'Half day — partial shift duration worked'},
              {code: 'LV', label: 'On leave — approved leave request'},
              {code: 'H', label: 'Holiday — workspace public/restricted holiday'},
              {code: 'WO', label: 'Weekly off — non-working weekend / rest day'},
              {code: 'MP', label: 'Missing punch — incomplete check-in or check-out'},
              {code: 'PV', label: 'Pending verification — awaiting review'},
              {code: 'PC', label: 'Pending correction — adjustment submitted'},
              {code: 'OD', label: 'On duty — off-site / client assignment'},
              {code: '•', label: 'Upcoming scheduled shift (not marked absent)'},
            ].map(item => (
              <ListRow key={item.code} title={item.code} subtitle={item.label} />
            ))}
          </View>
        </Sheet>
      )}

      <TimePickerSheet
        visible={timePickerTarget != null}
        title={timePickerTarget === 'in' ? 'Check-in time' : 'Check-out time'}
        value={(timePickerTarget === 'in' ? corrCheckIn : corrCheckOut) || (timePickerTarget === 'in' ? '09:00' : '18:00')}
        onSelect={next => {
          if (timePickerTarget === 'in') {
            setCorrCheckIn(next);
          } else if (timePickerTarget === 'out') {
            setCorrCheckOut(next);
          }
          setTimePickerTarget(null);
        }}
        onClose={() => setTimePickerTarget(null)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: {gap: spacing.sm},
  bleed: {marginHorizontal: -spacing.base},
  summaryMeta: {marginTop: spacing.xs},
  navRow: {flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: spacing.xs},
  modeToggleRow: {flexDirection: 'row', alignItems: 'center', gap: spacing.xs, marginBottom: spacing.sm},
  flexOne: {flex: 1},
  zeroMargin: {marginHorizontal: 0},
  chipRow: {gap: spacing.xs, paddingBottom: spacing.sm},
  chipWrap: {flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs},
  weekHeader: {flexDirection: 'row', gap: 4, marginTop: spacing.xs, marginBottom: 4},
  weekHeadCell: {flex: 1, textAlign: 'center'},
  gridWrap: {gap: 4},
  gridRow: {flexDirection: 'row', gap: 4},
  cellSlot: {flex: 1, minHeight: 48},
  cell: {
    flex: 1,
    minHeight: 48,
    borderRadius: radius.sm,
    padding: 4,
    justifyContent: 'space-between',
  },
  cellTop: {flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center'},
  dot: {width: 6, height: 6, borderRadius: 3},
  sheetPad: {padding: spacing.base, gap: spacing.sm},
  yearRow: {flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center'},
  monthGrid: {flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm},
  monthTile: {
    width: '30%',
    minHeight: sizes.control.md,
    borderRadius: radius.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  spaceBetween: {flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: spacing.sm},
  rowGap: {flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs, alignItems: 'center'},
  detailCard: {borderRadius: radius.md, padding: spacing.md, gap: 4},
  timelineWrap: {gap: 2},
  corrForm: {gap: spacing.sm, paddingTop: spacing.xs},
  timePickerRow: {
    flex: 1,
    minHeight: sizes.control.md,
    borderRadius: radius.md,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xs,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.xs,
  },
});
