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
      <div className="h-44 flex items-center justify-center text-xs text-muted-foreground border border-dashed border-border rounded-lg">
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
          <div key={item.id || `${item.label}-${idx}`} className="space-y-1.5" role="listitem">
            <div className="flex items-center justify-between text-xs gap-2">
              <span className="font-medium text-foreground truncate">{item.label}</span>
              <span className="font-mono tabular-nums text-muted-foreground shrink-0">
                {valueFormatter(item.value)}
                {item.sublabel ? ` (${item.sublabel})` : ''}
              </span>
            </div>
            <div className="h-1.5 rounded-full bg-muted overflow-hidden">
              <div
                className="h-full rounded-full"
                style={{
                  width: `${Math.max(pct, item.value > 0 ? 3 : 0)}%`,
                  backgroundColor: item.color || 'var(--primary)',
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
      <div className="h-44 flex items-center justify-center text-xs text-muted-foreground border border-dashed border-border rounded-lg">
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
      <div className="flex flex-wrap items-center gap-4 text-xs text-muted-foreground">
        <span className="inline-flex items-center gap-1.5">
          <span className="w-2 h-2 rounded-xs bg-success inline-block" /> Present
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="w-2 h-2 rounded-xs bg-warning inline-block" /> Late
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="w-2 h-2 rounded-xs bg-info inline-block" /> On leave
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="w-2 h-2 rounded-xs bg-destructive inline-block" /> Absent
        </span>
      </div>
      <div className="h-44 flex items-end gap-2 border-b border-border pb-1.5">
        {data.map((day) => {
          const total = day.present + day.late + day.onLeave + day.absent;
          const heightPct = total > 0 ? Math.max(10, Math.round((total / maxTotal) * 100)) : 2;
          return (
            <div
              key={day.date}
              className="flex-1 h-full flex flex-col justify-end items-center"
              title={`${day.date}: ${day.present} present, ${day.late} late, ${day.onLeave} leave, ${day.absent} absent`}
            >
              <div
                className="w-full max-w-[24px] rounded-t-xs overflow-hidden flex flex-col-reverse bg-muted"
                style={{ height: `${heightPct}%` }}
              >
                {day.present > 0 && (
                  <div
                    className="bg-success"
                    style={{ height: `${Math.round((day.present / Math.max(1, total)) * 100)}%` }}
                  />
                )}
                {day.late > 0 && (
                  <div
                    className="bg-warning"
                    style={{ height: `${Math.round((day.late / Math.max(1, total)) * 100)}%` }}
                  />
                )}
                {day.onLeave > 0 && (
                  <div
                    className="bg-info"
                    style={{ height: `${Math.round((day.onLeave / Math.max(1, total)) * 100)}%` }}
                  />
                )}
                {day.absent > 0 && (
                  <div
                    className="bg-destructive"
                    style={{ height: `${Math.round((day.absent / Math.max(1, total)) * 100)}%` }}
                  />
                )}
              </div>
              <span className="font-mono text-[10px] tabular-nums text-muted-foreground mt-1.5">
                {day.date.slice(5)}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

const HEALTH_STYLE: Record<string, { label: string; cls: string }> = {
  ON_TRACK: { label: 'On track', cls: 'bg-success/10 text-success border-success/20' },
  AT_RISK: { label: 'At risk', cls: 'bg-warning/10 text-warning border-warning/25' },
  DELAYED: { label: 'Delayed', cls: 'bg-destructive/10 text-destructive border-destructive/25' },
  COMPLETED: { label: 'Completed', cls: 'bg-surface-active text-foreground border-border' },
  ON_HOLD: { label: 'On hold', cls: 'bg-muted text-muted-foreground border-border' },
};

export function ProjectHealthPill({ health }: { health?: string }) {
  const cfg = HEALTH_STYLE[(health || 'ON_TRACK').toUpperCase()] || HEALTH_STYLE.ON_TRACK;
  return (
    <span className={cn('inline-flex items-center px-1.5 py-0.5 rounded-md text-[11px] font-medium border', cfg.cls)}>
      {cfg.label}
    </span>
  );
}
