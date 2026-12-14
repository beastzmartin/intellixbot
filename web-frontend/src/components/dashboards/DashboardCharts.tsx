'use client';

import React, { useState } from 'react';
import { cn } from '@/lib/utils';
import { VelocityTrendChart, DistributionDonut } from '@/components/reports/ReportCharts';
import { StatusPill } from '@/components/workspace-ui/StatusPill';
import { projectHealthToken, type StatusToken } from '@/lib/ui/status-tokens';

export { VelocityTrendChart, DistributionDonut };

function shortDay(iso: string): string {
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
  if (!y || !m || !d) return iso;
  return new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(
    new Date(Date.UTC(y, m - 1, d)),
  );
}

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
                className="h-full rounded-full transition-[width] duration-200 ease-out"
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
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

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
  const totals = data.reduce(
    (acc, d) => ({
      present: acc.present + d.present,
      late: acc.late + d.late,
      onLeave: acc.onLeave + d.onLeave,
      absent: acc.absent + d.absent,
    }),
    { present: 0, late: 0, onLeave: 0, absent: 0 },
  );
  const activeDay = hoveredIdx !== null ? data[hoveredIdx] : null;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
        <div className="flex flex-wrap items-center gap-4">
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-xs bg-success inline-block" aria-hidden="true" /> Present
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-xs bg-warning inline-block" aria-hidden="true" /> Late
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-xs bg-info inline-block" aria-hidden="true" /> On leave
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-xs bg-destructive inline-block" aria-hidden="true" /> Absent
          </span>
        </div>
        <span className="font-mono text-xs tabular-nums text-foreground" aria-live="polite">
          {activeDay
            ? `${shortDay(activeDay.date)} · ${activeDay.present} present · ${activeDay.late} late · ${activeDay.onLeave} leave · ${activeDay.absent} absent`
            : `${totals.present} present · ${totals.late} late · ${totals.onLeave} leave · ${totals.absent} absent (${data.length}d)`}
        </span>
      </div>
      <div className="h-44 flex items-end gap-2 border-b border-border pb-1.5">
        {data.map((day, idx) => {
          const total = day.present + day.late + day.onLeave + day.absent;
          const heightPct = total > 0 ? Math.max(10, Math.round((total / maxTotal) * 100)) : 2;
          const isHovered = hoveredIdx === idx;
          return (
            <div
              key={day.date}
              tabIndex={0}
              onMouseEnter={() => setHoveredIdx(idx)}
              onMouseLeave={() => setHoveredIdx(null)}
              onFocus={() => setHoveredIdx(idx)}
              onBlur={() => setHoveredIdx(null)}
              className={cn(
                'flex-1 h-full flex flex-col justify-end items-center rounded-t px-0.5 transition-colors duration-150 cursor-pointer focus:outline-none focus:ring-2 focus:ring-ring',
                isHovered && 'bg-surface-hover/60',
              )}
              title={`${shortDay(day.date)}: ${day.present} present, ${day.late} late, ${day.onLeave} leave, ${day.absent} absent`}
              aria-label={`${shortDay(day.date)}: ${day.present} present, ${day.late} late, ${day.onLeave} on leave, ${day.absent} absent`}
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

const FALLBACK_HEALTH: Record<string, StatusToken> = {
  ON_HOLD: { label: 'On hold', tone: 'neutral' },
};

export function ProjectHealthPill({ health }: { health?: string }) {
  const key = (health || 'ON_TRACK').toUpperCase();
  const tok = FALLBACK_HEALTH[key] || projectHealthToken(key) || { label: 'On track', tone: 'success' };
  return <StatusPill tone={tok.tone} label={tok.label} />;
}
