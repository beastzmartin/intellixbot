'use client';

import React from 'react';
import { cn } from '@/lib/utils';
import { VelocityTrendChart, DistributionDonut } from '@/components/reports/ReportCharts';

export { VelocityTrendChart, DistributionDonut };

export function HorizontalComparisonBars({
  items,
  emptyLabel = 'No records in selected scope',
  valueFormatter = (v) => String(v),
}: {
  items: Array<{ id?: string; label: string; value: number; max?: number; color?: string; sublabel?: string }>;
  emptyLabel?: string;
  valueFormatter?: (val: number) => string;
}) {
  if (!items || items.length === 0) {
    return (
      <div className="h-44 flex items-center justify-center text-xs text-muted-foreground border border-dashed border-border rounded-xl">
        {emptyLabel}
      </div>
    );
  }

  const maxVal = Math.max(1, ...items.map((i) => i.max ?? i.value ?? 0));

  return (
    <div className="space-y-3" role="list">
      {items.map((item, idx) => {
        const pct = Math.min(100, Math.max(0, Math.round(((item.value || 0) / maxVal) * 100)));
        return (
          <div key={item.id || `${item.label}-${idx}`} className="space-y-1" role="listitem">
            <div className="flex items-center justify-between text-xs gap-2">
              <span className="font-medium text-foreground truncate">{item.label}</span>
              <span className="font-semibold text-muted-foreground shrink-0">
                {valueFormatter(item.value)}
                {item.sublabel ? ` (${item.sublabel})` : ''}
              </span>
            </div>
            <div className="h-2 rounded-full bg-surface-hover overflow-hidden">
              <div
                className="h-full rounded-full transition-all"
                style={{
                  width: `${Math.max(pct, item.value > 0 ? 4 : 0)}%`,
                  backgroundColor: item.color || '#6366f1',
                }}
              />
            </div>
          </div>
        );
      })}
    </div>
  );
}

export function AttendanceDailyTrendBars({
  data,
}: {
  data: Array<{ date: string; present: number; late: number; onLeave: number; absent: number }>;
}) {
  if (!data || data.length === 0) {
    return (
      <div className="h-44 flex items-center justify-center text-xs text-muted-foreground border border-dashed border-border rounded-xl">
        No attendance punches recorded over the last 7 days.
      </div>
    );
  }

  const maxTotal = Math.max(
    1,
    ...data.map((d) => d.present + d.late + d.onLeave + d.absent),
  );

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-3 text-[11px] text-muted-foreground">
        <span className="inline-flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-xs bg-emerald-500 inline-block" /> Present
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-xs bg-amber-500 inline-block" /> Late
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-xs bg-sky-500 inline-block" /> On Leave
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-xs bg-rose-500 inline-block" /> Absent
        </span>
      </div>
      <div className="h-40 flex items-end gap-2 border-b border-border pb-1">
        {data.map((day) => {
          const total = day.present + day.late + day.onLeave + day.absent;
          const heightPct = total > 0 ? Math.max(12, Math.round((total / maxTotal) * 100)) : 4;
          return (
            <div
              key={day.date}
              className="flex-1 h-full flex flex-col justify-end items-center"
              title={`${day.date}: ${day.present} present, ${day.late} late, ${day.onLeave} leave, ${day.absent} absent`}
            >
              <div
                className="w-full max-w-[26px] rounded-t overflow-hidden flex flex-col-reverse bg-surface-hover"
                style={{ height: `${heightPct}%` }}
              >
                {day.present > 0 && (
                  <div
                    className="bg-emerald-500"
                    style={{ height: `${Math.round((day.present / Math.max(1, total)) * 100)}%` }}
                  />
                )}
                {day.late > 0 && (
                  <div
                    className="bg-amber-500"
                    style={{ height: `${Math.round((day.late / Math.max(1, total)) * 100)}%` }}
                  />
                )}
                {day.onLeave > 0 && (
                  <div
                    className="bg-sky-500"
                    style={{ height: `${Math.round((day.onLeave / Math.max(1, total)) * 100)}%` }}
                  />
                )}
                {day.absent > 0 && (
                  <div
                    className="bg-rose-500"
                    style={{ height: `${Math.round((day.absent / Math.max(1, total)) * 100)}%` }}
                  />
                )}
              </div>
              <span className="text-[10px] text-muted-foreground mt-1">{day.date.slice(5)}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

const HEALTH_STYLE: Record<string, { label: string; cls: string }> = {
  ON_TRACK: { label: 'On Track', cls: 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/30' },
  AT_RISK: { label: 'At Risk', cls: 'bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/30' },
  DELAYED: { label: 'Delayed', cls: 'bg-rose-500/10 text-rose-600 dark:text-rose-400 border-rose-500/30' },
  COMPLETED: { label: 'Completed', cls: 'bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 border-indigo-500/30' },
  ON_HOLD: { label: 'On Hold', cls: 'bg-slate-500/10 text-slate-600 dark:text-slate-300 border-slate-500/30' },
};

export function ProjectHealthPill({ health }: { health?: string }) {
  const cfg = HEALTH_STYLE[(health || 'ON_TRACK').toUpperCase()] || HEALTH_STYLE.ON_TRACK;
  return (
    <span className={cn('inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold border', cfg.cls)}>
      {cfg.label}
    </span>
  );
}
