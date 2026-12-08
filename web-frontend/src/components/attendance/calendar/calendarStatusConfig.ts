import type { CalendarDayCell, CalendarDisplayMode, CalendarHeatmapMetric } from '@/lib/api/hr.api';

export interface CalendarStatusMeta {
  label: string;
  shortLabel: string;
  cellBg: string;
  badgeClass: string;
  dotColor: string;
}

export const CALENDAR_STATUS_META: Record<string, CalendarStatusMeta> = {
  PRESENT: {
    label: 'Present',
    shortLabel: 'P',
    cellBg: 'bg-emerald-500/10 hover:bg-emerald-500/15 border-emerald-500/25',
    badgeClass: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30',
    dotColor: 'bg-emerald-500',
  },
  LATE: {
    label: 'Late',
    shortLabel: 'L',
    cellBg: 'bg-amber-500/10 hover:bg-amber-500/15 border-amber-500/30',
    badgeClass: 'bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-500/30',
    dotColor: 'bg-amber-500',
  },
  ABSENT: {
    label: 'Absent',
    shortLabel: 'A',
    cellBg: 'bg-rose-500/10 hover:bg-rose-500/15 border-rose-500/30',
    badgeClass: 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/30',
    dotColor: 'bg-rose-500',
  },
  HALF_DAY: {
    label: 'Half day',
    shortLabel: 'HD',
    cellBg: 'bg-amber-500/10 hover:bg-amber-500/15 border-amber-500/25',
    badgeClass: 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/25',
    dotColor: 'bg-amber-400',
  },
  ON_LEAVE: {
    label: 'On leave',
    shortLabel: 'LV',
    cellBg: 'bg-sky-500/10 hover:bg-sky-500/15 border-sky-500/25',
    badgeClass: 'bg-sky-500/15 text-sky-700 dark:text-sky-300 border-sky-500/25',
    dotColor: 'bg-sky-500',
  },
  HOLIDAY: {
    label: 'Holiday',
    shortLabel: 'H',
    cellBg: 'bg-teal-500/10 hover:bg-teal-500/15 border-teal-500/25',
    badgeClass: 'bg-teal-500/15 text-teal-700 dark:text-teal-300 border-teal-500/25',
    dotColor: 'bg-teal-500',
  },
  WEEKLY_OFF: {
    label: 'Weekly off',
    shortLabel: 'WO',
    cellBg: 'bg-muted/40 hover:bg-muted/60 border-border',
    badgeClass: 'bg-muted text-muted-foreground border-border',
    dotColor: 'bg-muted-foreground',
  },
  WFH: {
    label: 'WFH',
    shortLabel: 'WFH',
    cellBg: 'bg-cyan-500/10 hover:bg-cyan-500/15 border-cyan-500/25',
    badgeClass: 'bg-cyan-500/15 text-cyan-700 dark:text-cyan-300 border-cyan-500/25',
    dotColor: 'bg-cyan-500',
  },
  REMOTE: {
    label: 'Remote',
    shortLabel: 'REM',
    cellBg: 'bg-cyan-500/10 hover:bg-cyan-500/15 border-cyan-500/25',
    badgeClass: 'bg-cyan-500/15 text-cyan-700 dark:text-cyan-300 border-cyan-500/25',
    dotColor: 'bg-cyan-500',
  },
  FIELD: {
    label: 'Field',
    shortLabel: 'FLD',
    cellBg: 'bg-blue-500/10 hover:bg-blue-500/15 border-blue-500/25',
    badgeClass: 'bg-blue-500/15 text-blue-700 dark:text-blue-300 border-blue-500/25',
    dotColor: 'bg-blue-500',
  },
  ON_DUTY: {
    label: 'On duty',
    shortLabel: 'OD',
    cellBg: 'bg-blue-500/10 hover:bg-blue-500/15 border-blue-500/25',
    badgeClass: 'bg-blue-500/15 text-blue-700 dark:text-blue-300 border-blue-500/25',
    dotColor: 'bg-blue-500',
  },
  MISSING_PUNCH: {
    label: 'Missing punch',
    shortLabel: 'MP',
    cellBg: 'bg-orange-500/15 hover:bg-orange-500/20 border-orange-500/35',
    badgeClass: 'bg-orange-500/15 text-orange-700 dark:text-orange-300 border-orange-500/35',
    dotColor: 'bg-orange-500',
  },
  PENDING_VERIFICATION: {
    label: 'Pending review',
    shortLabel: 'PV',
    cellBg: 'bg-amber-500/15 hover:bg-amber-500/20 border-amber-500/35',
    badgeClass: 'bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-500/35',
    dotColor: 'bg-amber-500',
  },
  PENDING_CORRECTION: {
    label: 'Pending correction',
    shortLabel: 'PC',
    cellBg: 'bg-amber-500/10 hover:bg-amber-500/15 border-amber-500/30',
    badgeClass: 'bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-500/30',
    dotColor: 'bg-amber-500',
  },
  NOT_CHECKED_IN: {
    label: 'Awaiting punch',
    shortLabel: 'IN?',
    cellBg: 'bg-background hover:bg-muted/40 border-border',
    badgeClass: 'bg-muted/60 text-foreground border-border',
    dotColor: 'bg-muted-foreground',
  },
  UPCOMING_SHIFT: {
    label: 'Upcoming shift',
    shortLabel: 'UP',
    cellBg: 'bg-surface hover:bg-muted/30 border-border/80',
    badgeClass: 'bg-muted/40 text-muted-foreground border-border/70',
    dotColor: 'bg-muted-foreground/50',
  },
  NOT_SCHEDULED: {
    label: 'Not scheduled',
    shortLabel: 'NS',
    cellBg: 'bg-muted/20 hover:bg-muted/30 border-border/60',
    badgeClass: 'bg-muted/30 text-muted-foreground border-border/60',
    dotColor: 'bg-muted-foreground/40',
  },
};

export function getStatusMeta(status: string | null | undefined): CalendarStatusMeta {
  return CALENDAR_STATUS_META[String(status || 'NOT_SCHEDULED').toUpperCase()] || CALENDAR_STATUS_META.NOT_SCHEDULED;
}

export const DISPLAY_MODE_OPTIONS: Array<{ value: CalendarDisplayMode; label: string }> = [
  { value: 'ATTENDANCE', label: 'Attendance' },
  { value: 'WORKING_HOURS', label: 'Working hours' },
  { value: 'SHIFT', label: 'Shift' },
  { value: 'LEAVE_HOLIDAY', label: 'Leave & holiday' },
  { value: 'VERIFICATION', label: 'Verification' },
  { value: 'PAYROLL', label: 'Payroll' },
];

export const HEATMAP_METRIC_OPTIONS: Array<{ value: CalendarHeatmapMetric; label: string }> = [
  { value: 'STATUS', label: 'Daily status' },
  { value: 'WORK_HOURS', label: 'Working hours' },
  { value: 'CONSISTENCY', label: 'Consistency' },
  { value: 'LATE', label: 'Late arrivals' },
  { value: 'OVERTIME', label: 'Overtime' },
  { value: 'ABSENT', label: 'Absences' },
  { value: 'LEAVE', label: 'Approved leave' },
  { value: 'EXCEPTIONS', label: 'Exceptions' },
];

export function formatMinutesShort(minutes: number | null | undefined): string {
  const m = Number(minutes || 0);
  if (!Number.isFinite(m) || m <= 0) return '0m';
  const h = Math.floor(m / 60);
  const rem = Math.round(m % 60);
  if (h === 0) return `${rem}m`;
  return rem === 0 ? `${h}h` : `${h}h ${rem}m`;
}

export function formatClockTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export function getCellDisplaySummary(
  cell: CalendarDayCell,
  mode: CalendarDisplayMode,
): { primaryText: string; secondaryText: string; toneClass?: string } {
  const st = getStatusMeta(cell.primaryStatus);
  switch (mode) {
    case 'WORKING_HOURS': {
      if (cell.hours.workMinutes > 0 || cell.hours.expectedMinutes > 0) {
        const ot = cell.hours.approvedOvertimeMinutes > 0 ? `+${formatMinutesShort(cell.hours.approvedOvertimeMinutes)}` : '';
        const ut = cell.hours.undertimeMinutes > 0 && !ot ? `-${formatMinutesShort(cell.hours.undertimeMinutes)}` : '';
        return {
          primaryText: formatMinutesShort(cell.hours.workMinutes),
          secondaryText: `Exp ${formatMinutesShort(cell.hours.expectedMinutes)}${ot ? ` · OT ${ot}` : ut ? ` · UT ${ut}` : ''}`,
        };
      }
      return { primaryText: st.shortLabel, secondaryText: st.label };
    }
    case 'SHIFT': {
      return {
        primaryText: cell.shift.hasSplitSegments ? `Split` : cell.shift.isOvernight ? `Night` : cell.shift.startTime,
        secondaryText: `${cell.shift.name} (${cell.shift.startTime}–${cell.shift.endTime})`,
      };
    }
    case 'LEAVE_HOLIDAY': {
      if (cell.leave.hasLeave) {
        return {
          primaryText: cell.leave.durationMode === 'HOURLY' ? `${cell.leave.totalHours ?? 1}h LV` : cell.leave.durationMode === 'HALF_DAY' ? '0.5d LV' : 'Leave',
          secondaryText: `${cell.leave.leaveType || 'Leave'} (${cell.leave.status})`,
        };
      }
      if (cell.isHoliday) {
        return { primaryText: 'Holiday', secondaryText: cell.holidayName || 'Workspace Holiday' };
      }
      if (cell.isWeeklyOff) {
        return { primaryText: 'Off', secondaryText: 'Weekly off' };
      }
      return { primaryText: st.shortLabel, secondaryText: cell.indicators.hasCompOff ? 'Comp-off earned' : st.label };
    }
    case 'VERIFICATION': {
      const vStatus = cell.verification.status || (cell.recordId ? 'VERIFIED' : '—');
      return {
        primaryText: vStatus === 'VERIFIED' ? 'OK' : vStatus === 'NONE' || vStatus === '—' ? st.shortLabel : vStatus.slice(0, 6),
        secondaryText: cell.verification.pendingReviewsCount > 0 ? `${cell.verification.pendingReviewsCount} pending review` : vStatus,
      };
    }
    case 'PAYROLL': {
      return {
        primaryText: `${cell.payroll.payableUnits}d`,
        secondaryText: cell.payroll.isLocked ? `${cell.payroll.periodStatus} (Locked)` : cell.payroll.periodStatus,
      };
    }
    case 'ATTENDANCE':
    default:
      return {
        primaryText: st.shortLabel,
        secondaryText:
          cell.punches.firstCheckInAt
            ? `${formatClockTime(cell.punches.firstCheckInAt)}–${cell.punches.lastCheckOutAt ? formatClockTime(cell.punches.lastCheckOutAt) : 'Open'}`
            : cell.holidayName || st.label,
      };
  }
}
