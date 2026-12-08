'use client';

import React from 'react';
import { CalendarPeriodSummary } from '@/lib/api/hr.api';
import { CALENDAR_STATUS_META, formatMinutesShort } from './calendarStatusConfig';

interface Props {
  summary: CalendarPeriodSummary | null | undefined;
  visibleLegendStatuses?: string[];
}

const DEFAULT_LEGEND_KEYS = [
  'PRESENT',
  'LATE',
  'HALF_DAY',
  'ABSENT',
  'ON_LEAVE',
  'HOLIDAY',
  'WEEKLY_OFF',
  'WFH',
  'ON_DUTY',
  'MISSING_PUNCH',
  'PENDING_VERIFICATION',
  'PENDING_CORRECTION',
  'UPCOMING_SHIFT',
];

export function CalendarSummaryAndLegend({ summary, visibleLegendStatuses }: Props) {
  const legendKeys = visibleLegendStatuses || DEFAULT_LEGEND_KEYS;

  return (
    <div className="space-y-3 print:space-y-2">
      {summary && (
        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2">
          <div className="p-2.5 rounded-lg border border-border bg-surface">
            <div className="text-[11px] text-muted-foreground">Scheduled / Calendar</div>
            <div className="text-base font-semibold text-foreground tabular-nums mt-0.5">
              {summary.scheduledWorkingDays} <span className="text-xs font-normal text-muted-foreground">/ {summary.calendarDays}d</span>
            </div>
          </div>
          <div className="p-2.5 rounded-lg border border-border bg-surface">
            <div className="text-[11px] text-muted-foreground">Present / Half</div>
            <div className="text-base font-semibold text-emerald-700 dark:text-emerald-300 tabular-nums mt-0.5">
              {summary.presentDays} <span className="text-xs font-normal text-muted-foreground">/ {summary.halfDays} hd</span>
            </div>
          </div>
          <div className="p-2.5 rounded-lg border border-border bg-surface">
            <div className="text-[11px] text-muted-foreground">Absent</div>
            <div className="text-base font-semibold text-rose-700 dark:text-rose-300 tabular-nums mt-0.5">
              {summary.absentDays}d
            </div>
          </div>
          <div className="p-2.5 rounded-lg border border-border bg-surface">
            <div className="text-[11px] text-muted-foreground">Leave (Paid / Unpaid)</div>
            <div className="text-base font-semibold text-sky-700 dark:text-sky-300 tabular-nums mt-0.5">
              {summary.paidLeaveDays}d <span className="text-xs font-normal text-muted-foreground">/ {summary.unpaidLeaveDays}d</span>
            </div>
          </div>
          <div className="p-2.5 rounded-lg border border-border bg-surface">
            <div className="text-[11px] text-muted-foreground">Holidays / Offs</div>
            <div className="text-base font-semibold text-foreground tabular-nums mt-0.5">
              {summary.holidayDays} <span className="text-xs font-normal text-muted-foreground">/ {summary.weeklyOffDays}</span>
            </div>
          </div>
          <div className="p-2.5 rounded-lg border border-border bg-surface">
            <div className="text-[11px] text-muted-foreground">Worked / Expected</div>
            <div className="text-base font-semibold text-foreground tabular-nums mt-0.5">
              {formatMinutesShort(summary.totalActualMinutes)}{' '}
              <span className="text-xs font-normal text-muted-foreground">/ {formatMinutesShort(summary.totalExpectedMinutes)}</span>
            </div>
          </div>
          <div className="p-2.5 rounded-lg border border-border bg-surface">
            <div className="text-[11px] text-muted-foreground">Approved OT / Late</div>
            <div className="text-base font-semibold text-foreground tabular-nums mt-0.5">
              {formatMinutesShort(summary.totalApprovedOvertimeMinutes)}{' '}
              <span className="text-xs font-normal text-amber-700 dark:text-amber-300">· {summary.lateOccurrences} late</span>
            </div>
          </div>
          <div className="p-2.5 rounded-lg border border-border bg-surface">
            <div className="text-[11px] text-muted-foreground">Payable Units / Exc</div>
            <div className="text-base font-semibold text-foreground tabular-nums mt-0.5">
              {summary.payableUnits}d{' '}
              <span className="text-xs font-normal text-muted-foreground">· {summary.openExceptionsCount} exc</span>
            </div>
          </div>
        </div>
      )}

      <div
        role="region"
        aria-label="Attendance status legend"
        className="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-3 py-2 rounded-lg border border-border bg-surface/70 text-[11px] text-muted-foreground"
      >
        <span className="font-medium text-foreground">Legend</span>
        {legendKeys.map((key) => {
          const meta = CALENDAR_STATUS_META[key];
          if (!meta) return null;
          return (
            <span key={key} className="inline-flex items-center gap-1.5">
              <span className={`w-2 h-2 rounded-full ${meta.dotColor}`} aria-hidden="true" />
              <span>
                <strong className="font-medium text-foreground">{meta.shortLabel}</strong> {meta.label}
              </span>
            </span>
          );
        })}
      </div>
    </div>
  );
}
