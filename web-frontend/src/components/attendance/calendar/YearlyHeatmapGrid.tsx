'use client';

import React from 'react';
import { AttendanceCalendarHeatmapResponse, CalendarHeatmapMetric } from '@/lib/api/hr.api';
import { HEATMAP_METRIC_OPTIONS } from './calendarStatusConfig';

interface Props {
  data: AttendanceCalendarHeatmapResponse | null;
  loading: boolean;
  metric: CalendarHeatmapMetric;
  onMetricChange: (metric: CalendarHeatmapMetric) => void;
  onSelectDay: (dateKey: string) => void;
}

const WEEKDAY_LABELS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

function tileClass(tone: string, intensity: number, isFuture: boolean, isNonWorkingDay: boolean): string {
  if (isFuture) return 'bg-muted/20 border-border/40';
  if (tone === 'muted' || isNonWorkingDay) {
    return tone === 'info'
      ? 'bg-sky-500/30 border-sky-500/40'
      : 'bg-muted/40 border-border/60';
  }
  if (tone === 'danger') {
    return intensity >= 3 ? 'bg-rose-500 border-rose-600' : 'bg-rose-500/45 border-rose-500/60';
  }
  if (tone === 'warning') {
    return intensity >= 3 ? 'bg-amber-500 border-amber-600' : 'bg-amber-500/45 border-amber-500/60';
  }
  if (tone === 'info') {
    return intensity >= 3 ? 'bg-sky-500 border-sky-600' : 'bg-sky-500/40 border-sky-500/50';
  }
  if (tone === 'positive') {
    if (intensity >= 4) return 'bg-emerald-600 border-emerald-700';
    if (intensity === 3) return 'bg-emerald-500 border-emerald-600';
    if (intensity === 2) return 'bg-emerald-500/60 border-emerald-500/70';
    return 'bg-emerald-500/30 border-emerald-500/40';
  }
  return 'bg-muted/40 border-border/60';
}

export function YearlyHeatmapGrid({ data, loading, metric, onMetricChange, onSelectDay }: Props) {
  if (loading && !data) {
    return <div className="h-64 rounded-xl border border-border bg-surface animate-pulse" />;
  }

  if (!data) {
    return (
      <div className="p-8 rounded-xl border border-dashed border-border text-center text-xs text-muted-foreground">
        Select an employee and year to inspect the yearly attendance heatmap.
      </div>
    );
  }

  // Group day tiles into columns by weekIndex (0..53), each column holds Mon..Sun (isoWeekday 1..7)
  const maxWeekIdx = data.days.reduce((m, d) => Math.max(m, d.weekIndex), 0);
  const weekColumns: Array<Array<(typeof data.days)[number] | null>> = Array.from(
    { length: maxWeekIdx + 1 },
    () => Array(7).fill(null),
  );
  for (const d of data.days) {
    weekColumns[d.weekIndex][d.isoWeekday - 1] = d;
  }

  return (
    <div className="space-y-4">
      <div className="p-4 rounded-xl border border-border bg-surface space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-foreground">
              {data.year} Attendance Heatmap · {data.employee.fullName}
            </h3>
            <p className="text-xs text-muted-foreground">
              {data.totalDaysInYear} days ({data.isLeapYear ? 'Leap year' : 'Standard year'}) · Approved leaves and non-working holidays are excluded from absence/misconduct metrics.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <label htmlFor="heatmap-metric" className="text-xs text-muted-foreground">
              Metric
            </label>
            <select
              id="heatmap-metric"
              value={metric}
              onChange={(e) => onMetricChange(e.target.value as CalendarHeatmapMetric)}
              className="h-8 rounded-lg border border-border bg-background px-2.5 text-xs text-foreground"
            >
              {HEATMAP_METRIC_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="overflow-x-auto pb-1" tabIndex={0} role="region" aria-label="Yearly attendance contribution heatmap">
          <div className="inline-flex gap-1 min-w-max">
            <div className="grid grid-rows-7 gap-1 pr-2 text-[10px] text-muted-foreground">
              {WEEKDAY_LABELS.map((lbl, idx) => (
                <div key={lbl} className="h-3.5 leading-[14px]">
                  {idx % 2 === 0 ? lbl : ''}
                </div>
              ))}
            </div>
            {weekColumns.map((col, wIdx) => (
              <div key={wIdx} className="grid grid-rows-7 gap-1">
                {col.map((day, dIdx) =>
                  day ? (
                    <button
                      key={day.dateKey}
                      type="button"
                      onClick={() => onSelectDay(day.dateKey)}
                      title={day.tooltip}
                      aria-label={day.tooltip}
                      className={`w-3.5 h-3.5 rounded-[3px] border transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary ${tileClass(day.tone, day.intensity, day.isFuture, day.isNonWorkingDay)}`}
                    />
                  ) : (
                    <div key={`empty-${wIdx}-${dIdx}`} className="w-3.5 h-3.5" />
                  ),
                )}
              </div>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted-foreground pt-1 border-t border-border/60">
          <div className="flex items-center gap-3">
            <span className="inline-flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-sm bg-emerald-500 inline-block" /> Worked / Consistent</span>
            <span className="inline-flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-sm bg-sky-500/60 inline-block" /> Approved Leave / OT</span>
            <span className="inline-flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-sm bg-amber-500 inline-block" /> Late / Half / Pending</span>
            <span className="inline-flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-sm bg-rose-500 inline-block" /> Absent / Exception</span>
            <span className="inline-flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-sm bg-muted/50 border border-border inline-block" /> Off / Holiday / Future</span>
          </div>
          <span>Click any tile to open Day Detail &amp; Punch Timeline</span>
        </div>
      </div>

      {/* Monthly Rollup Breakdown Table */}
      <div className="rounded-xl border border-border bg-surface overflow-x-auto" tabIndex={0} role="region" aria-label="Yearly monthly breakdown">
        <table className="w-full text-xs">
          <thead className="bg-muted/40 border-b border-border text-muted-foreground">
            <tr>
              <th scope="col" className="text-left px-3 py-2 font-medium">Month</th>
              <th scope="col" className="text-right px-3 py-2 font-medium">Scheduled</th>
              <th scope="col" className="text-right px-3 py-2 font-medium">Present</th>
              <th scope="col" className="text-right px-3 py-2 font-medium">Absent</th>
              <th scope="col" className="text-right px-3 py-2 font-medium">Leave</th>
              <th scope="col" className="text-right px-3 py-2 font-medium">Holiday / Off</th>
              <th scope="col" className="text-right px-3 py-2 font-medium">Late</th>
              <th scope="col" className="text-right px-3 py-2 font-medium">Worked (h)</th>
              <th scope="col" className="text-right px-3 py-2 font-medium">OT (h)</th>
              <th scope="col" className="text-right px-3 py-2 font-medium">Rate</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border/60 tabular-nums">
            {data.months.map((m) => (
              <tr key={m.month} className="hover:bg-muted/20">
                <th scope="row" className="text-left px-3 py-2 font-medium text-foreground">{m.label}</th>
                <td className="text-right px-3 py-2">{m.scheduledDays}d</td>
                <td className="text-right px-3 py-2 text-emerald-700 dark:text-emerald-300">{m.presentDays}</td>
                <td className="text-right px-3 py-2 text-rose-700 dark:text-rose-300">{m.absentDays}</td>
                <td className="text-right px-3 py-2 text-sky-700 dark:text-sky-300">{m.leaveDays}</td>
                <td className="text-right px-3 py-2 text-muted-foreground">{m.holidayAndOffDays}</td>
                <td className="text-right px-3 py-2">{m.lateDays}</td>
                <td className="text-right px-3 py-2">{m.workedHours}h</td>
                <td className="text-right px-3 py-2">{m.overtimeHours}h</td>
                <td className="text-right px-3 py-2 font-medium">{m.attendanceRate != null ? `${m.attendanceRate}%` : '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
