'use client';

import React from 'react';
import { Lock, AlertTriangle, Clock, ShieldAlert, FileEdit } from 'lucide-react';
import { CalendarDayCell, CalendarDisplayMode, CalendarViewMode } from '@/lib/api/hr.api';
import { formatClockTime, formatMinutesShort, getCellDisplaySummary, getStatusMeta } from './calendarStatusConfig';

interface Props {
  view: CalendarViewMode;
  displayMode: CalendarDisplayMode;
  cells: CalendarDayCell[];
  matchingDateKeys?: string[];
  visibleIndicators: string[];
  selectedDateKeys?: Set<string>;
  selectionMode?: boolean;
  onToggleDateSelection?: (dateKey: string, shiftKey: boolean) => void;
  onSelectDay: (dateKey: string) => void;
}

const WEEKDAYS_MON_FIRST = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

export function EmployeeCalendarGrid({
  view,
  displayMode,
  cells,
  matchingDateKeys,
  visibleIndicators,
  selectedDateKeys,
  selectionMode = false,
  onToggleDateSelection,
  onSelectDay,
}: Props) {
  const matchingSet = matchingDateKeys ? new Set(matchingDateKeys) : null;
  const showIndicator = (key: string) => visibleIndicators.includes(key);

  if (cells.length === 0) {
    return (
      <div className="p-8 rounded-xl border border-dashed border-border text-center text-xs text-muted-foreground">
        No calendar days found in selected range.
      </div>
    );
  }

  if (view === 'DAILY') {
    const cell = cells[0];
    const meta = getStatusMeta(cell.primaryStatus);
    return (
      <div className="p-4 rounded-xl border border-border bg-surface space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="text-xs text-muted-foreground">{cell.dateKey} · {cell.shift.name}</div>
            <div className="text-lg font-semibold text-foreground flex items-center gap-2 mt-0.5">
              <span>{meta.label}</span>
              <span className={`text-[11px] px-2 py-0.5 rounded-md border ${meta.badgeClass}`}>
                {cell.dataOrigin === 'PERSISTED' ? 'Recorded' : cell.isFuture ? 'Scheduled' : 'Derived'}
              </span>
              {cell.payroll.isLocked && (
                <span className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-md border border-border bg-muted text-muted-foreground">
                  <Lock className="w-3 h-3" /> Period Locked
                </span>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={() => onSelectDay(cell.dateKey)}
            className="h-8 px-3 rounded-lg border border-border bg-background hover:bg-muted/50 text-xs font-medium text-foreground"
          >
            Open Full Day Drawer &amp; Timeline
          </button>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs tabular-nums">
          <div className="p-3 rounded-lg border border-border bg-background/60">
            <div className="text-muted-foreground">First In / Last Out</div>
            <div className="font-medium text-foreground mt-1">
              {formatClockTime(cell.punches.firstCheckInAt)} – {formatClockTime(cell.punches.lastCheckOutAt)}
            </div>
          </div>
          <div className="p-3 rounded-lg border border-border bg-background/60">
            <div className="text-muted-foreground">Net Worked / Expected</div>
            <div className="font-medium text-foreground mt-1">
              {formatMinutesShort(cell.hours.workMinutes)} / {formatMinutesShort(cell.hours.expectedMinutes)}
            </div>
          </div>
          <div className="p-3 rounded-lg border border-border bg-background/60">
            <div className="text-muted-foreground">Paid / Unpaid Breaks</div>
            <div className="font-medium text-foreground mt-1">
              {cell.hours.paidBreakMinutes}m paid · {cell.hours.unpaidBreakMinutes}m unpaid
            </div>
          </div>
          <div className="p-3 rounded-lg border border-border bg-background/60">
            <div className="text-muted-foreground">Payable / OT / Late</div>
            <div className="font-medium text-foreground mt-1">
              {cell.payroll.payableUnits}d · {formatMinutesShort(cell.hours.approvedOvertimeMinutes)} OT · {cell.hours.lateMinutes}m late
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (view === 'WEEKLY') {
    return (
      <div className="grid grid-cols-1 md:grid-cols-7 gap-2">
        {cells.map((cell) => {
          const meta = getStatusMeta(cell.primaryStatus);
          const disp = getCellDisplaySummary(cell, displayMode);
          const isMatched = !matchingSet || matchingSet.has(cell.dateKey);
          const isSelected = selectedDateKeys?.has(cell.dateKey);
          return (
            <div
              key={cell.dateKey}
              className={`rounded-xl border p-3 flex flex-col justify-between gap-2 transition-colors ${meta.cellBg} ${!isMatched ? 'opacity-40' : ''} ${isSelected ? 'ring-2 ring-primary' : ''}`}
            >
              <div className="flex items-start justify-between gap-1">
                <div>
                  <div className="text-[11px] text-muted-foreground">
                    {WEEKDAYS_MON_FIRST[cell.isoWeekday - 1]}
                  </div>
                  <div className="text-sm font-semibold text-foreground tabular-nums">{cell.dateKey}</div>
                </div>
                {selectionMode && onToggleDateSelection && (
                  <input
                    type="checkbox"
                    aria-label={`Select ${cell.dateKey}`}
                    checked={Boolean(isSelected)}
                    onChange={(e) => onToggleDateSelection(cell.dateKey, (e.nativeEvent as MouseEvent).shiftKey)}
                    className="mt-1 rounded border-border"
                  />
                )}
              </div>

              <button
                type="button"
                onClick={() => onSelectDay(cell.dateKey)}
                className="text-left space-y-1 focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary rounded"
              >
                <span className={`inline-block text-[11px] px-1.5 py-0.5 rounded border font-medium ${meta.badgeClass}`}>
                  {meta.label}
                </span>
                <div className="text-xs font-medium text-foreground tabular-nums">{disp.primaryText}</div>
                <div className="text-[11px] text-muted-foreground truncate">{disp.secondaryText}</div>
              </button>

              <div className="flex flex-wrap items-center gap-1 pt-1 border-t border-border/60 text-[10px] text-muted-foreground">
                {showIndicator('LOCK') && cell.payroll.isLocked && (
                  <span title="Payroll period locked"><Lock className="w-3 h-3" /></span>
                )}
                {showIndicator('EXCEPTION') && cell.indicators.hasOpenException && (
                  <span title="Open exception" className="text-amber-700 dark:text-amber-300"><AlertTriangle className="w-3 h-3" /></span>
                )}
                {showIndicator('OVERTIME') && cell.indicators.hasOvertime && (
                  <span className="tabular-nums text-sky-700 dark:text-sky-300">+{formatMinutesShort(cell.hours.approvedOvertimeMinutes || cell.hours.rawOvertimeMinutes)}</span>
                )}
                {showIndicator('LEAVE') && cell.leave.hasLeave && (
                  <span className="text-sky-700 dark:text-sky-300">{cell.leave.durationMode === 'HALF_DAY' ? '0.5d LV' : cell.leave.durationMode === 'HOURLY' ? 'Hr LV' : 'LV'}</span>
                )}
              </div>
            </div>
          );
        })}
      </div>
    );
  }

  // MONTHLY / CUSTOM grid aligned to Mon..Sun week columns
  const firstIso = cells[0]?.isoWeekday || 1;
  const leadingEmpty = Array.from({ length: firstIso - 1 });

  return (
    <div className="rounded-xl border border-border bg-surface overflow-hidden">
      <div className="grid grid-cols-7 border-b border-border bg-muted/40 text-xs font-medium text-muted-foreground">
        {WEEKDAYS_MON_FIRST.map((d) => (
          <div key={d} className="px-2.5 py-2 text-center border-r last:border-r-0 border-border/60">
            {d}
          </div>
        ))}
      </div>
      <div className="grid grid-cols-7">
        {leadingEmpty.map((_, idx) => (
          <div key={`pad-${idx}`} className="min-h-[96px] border-b border-r border-border/50 bg-muted/15" />
        ))}
        {cells.map((cell) => {
          const meta = getStatusMeta(cell.primaryStatus);
          const disp = getCellDisplaySummary(cell, displayMode);
          const isMatched = !matchingSet || matchingSet.has(cell.dateKey);
          const isSelected = selectedDateKeys?.has(cell.dateKey);

          return (
            <div
              key={cell.dateKey}
              className={`min-h-[96px] p-2 border-b border-r border-border/60 flex flex-col justify-between transition-colors ${meta.cellBg} ${!isMatched ? 'opacity-35' : ''} ${cell.isToday ? 'ring-1 ring-inset ring-primary' : ''} ${isSelected ? 'ring-2 ring-inset ring-primary bg-primary/5' : ''}`}
              title={`${cell.dateKey} · ${meta.label}${cell.holidayName ? ` (${cell.holidayName})` : ''} · Worked ${formatMinutesShort(cell.hours.workMinutes)}`}
            >
              <div className="flex items-center justify-between gap-1">
                <div className="flex items-center gap-1">
                  <span
                    className={`text-xs font-semibold tabular-nums ${cell.isToday ? 'px-1.5 py-0.5 rounded bg-primary text-primary-foreground' : 'text-foreground'}`}
                  >
                    {cell.dayOfMonth}
                  </span>
                  {cell.dataOrigin !== 'PERSISTED' && cell.isPast && cell.primaryStatus === 'ABSENT' && (
                    <span className="text-[10px] text-rose-700 dark:text-rose-300" title="Derived absence from missing check-in">
                      *
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-1">
                  {showIndicator('LOCK') && cell.payroll.isLocked && (
                    <Lock className="w-3 h-3 text-muted-foreground" aria-label="Locked payroll period" />
                  )}
                  {showIndicator('EXCEPTION') && (cell.indicators.hasOpenException || cell.indicators.hasVerificationIssue) && (
                    <ShieldAlert className="w-3 h-3 text-amber-600 dark:text-amber-400" aria-label="Attention required" />
                  )}
                  {cell.indicators.hasPendingCorrection && (
                    <FileEdit className="w-3 h-3 text-amber-600 dark:text-amber-400" aria-label="Pending correction" />
                  )}
                  {selectionMode && onToggleDateSelection && (
                    <input
                      type="checkbox"
                      aria-label={`Select date ${cell.dateKey}`}
                      checked={Boolean(isSelected)}
                      onChange={(e) => onToggleDateSelection(cell.dateKey, (e.nativeEvent as MouseEvent).shiftKey)}
                      className="rounded border-border"
                    />
                  )}
                </div>
              </div>

              <button
                type="button"
                onClick={() => onSelectDay(cell.dateKey)}
                className="w-full text-left mt-1 space-y-1 focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary rounded"
              >
                <div className="flex items-center justify-between gap-1">
                  <span className={`inline-block text-[10px] px-1.5 py-0.5 rounded border font-medium truncate ${meta.badgeClass}`}>
                    {modeBadgeText(cell, displayMode, meta.label, disp.primaryText)}
                  </span>
                  {showIndicator('OVERTIME') && (cell.hours.approvedOvertimeMinutes > 0 || cell.hours.rawOvertimeMinutes > 0) && (
                    <span className="text-[10px] font-medium text-sky-700 dark:text-sky-300 tabular-nums">
                      +{formatMinutesShort(cell.hours.approvedOvertimeMinutes || cell.hours.rawOvertimeMinutes)}
                    </span>
                  )}
                </div>
                <div className="text-[11px] text-muted-foreground tabular-nums truncate">
                  {disp.secondaryText}
                </div>
              </button>

              <div className="flex flex-wrap items-center gap-1 mt-1 text-[10px] text-muted-foreground">
                {showIndicator('SHIFT') && cell.shift.isOvernight && (
                  <span className="inline-flex items-center gap-0.5 px-1 rounded bg-background/70 border border-border/60">
                    <Clock className="w-2.5 h-2.5" /> Night
                  </span>
                )}
                {showIndicator('SHIFT') && cell.shift.hasSplitSegments && (
                  <span className="px-1 rounded bg-background/70 border border-border/60">Split</span>
                )}
                {showIndicator('LEAVE') && cell.indicators.hasPartialLeave && (
                  <span className="px-1 rounded bg-sky-500/15 text-sky-700 dark:text-sky-300">Partial LV</span>
                )}
                {cell.indicators.hasRosterOverride && (
                  <span className="px-1 rounded bg-background/70 border border-border/60">Roster</span>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function modeBadgeText(
  cell: CalendarDayCell,
  mode: CalendarDisplayMode,
  statusLabel: string,
  primaryText: string,
): string {
  if (mode === 'ATTENDANCE') return statusLabel;
  if (mode === 'WORKING_HOURS' && cell.hours.workMinutes > 0) return primaryText;
  if (mode === 'PAYROLL') return `${cell.payroll.payableUnits}d`;
  if (mode === 'SHIFT') return cell.shift.name;
  return primaryText || statusLabel;
}
