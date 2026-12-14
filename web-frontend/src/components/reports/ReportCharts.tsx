'use client';

import React, { useState } from 'react';
import { cn } from '@/lib/utils';

/** "2026-12-02" as "2 Dec", without a timezone shift. */
function shortDay(iso: string): string {
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
  if (!y || !m || !d) return iso;
  return new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(
    new Date(Date.UTC(y, m - 1, d)),
  );
}

export function VelocityTrendChart({
  data,
}: {
  data: Array<{ date: string; created: number; completed: number }>;
}) {
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  if (!data || data.length === 0) {
    return (
      <div className="h-56 flex items-center justify-center text-xs text-muted-foreground border border-dashed border-border rounded-lg">
        No task activity recorded in the selected date range.
      </div>
    );
  }

  const maxRaw = Math.max(
    1,
    ...data.flatMap((d) => [d.created || 0, d.completed || 0]),
  );
  const maxVal = Math.max(4, Math.ceil(maxRaw / 4) * 4);
  const ticks = [maxVal, Math.round(maxVal * 0.5), 0];
  const activePoint = hoveredIdx !== null ? data[hoveredIdx] : data[data.length - 1];

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
        <div className="flex items-center gap-4">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-xs bg-border-strong inline-block" aria-hidden="true" />
            Created
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-xs bg-primary inline-block" aria-hidden="true" />
            Completed
          </span>
        </div>
        {activePoint && (
          <span className="font-mono text-xs tabular-nums text-foreground" aria-live="polite">
            {hoveredIdx === null
              ? `${data.reduce((n, d) => n + (d.created || 0), 0)} created · ${data.reduce((n, d) => n + (d.completed || 0), 0)} done in ${data.length} days`
              : `${shortDay(activePoint.date)} · ${activePoint.created} created · ${activePoint.completed} done`}
          </span>
        )}
      </div>

      <div className="relative h-56 flex gap-2.5 pt-2">
        {/* Y-axis tabular ticks */}
        <div className="flex flex-col justify-between pb-6 text-right font-mono text-[11px] tabular-nums text-muted-foreground select-none w-7 shrink-0">
          {ticks.map((t) => (
            <span key={t} className="leading-none">
              {t}
            </span>
          ))}
        </div>

        {/* Plot area with muted gridlines */}
        <div className="relative flex-1 min-w-0 flex flex-col">
          <div className="relative flex-1 flex items-end gap-1.5 border-b border-border overflow-x-auto">
            {/* Horizontal grid lines */}
            <div className="pointer-events-none absolute inset-0 flex flex-col justify-between">
              <div className="border-t border-dashed border-border/70" />
              <div className="border-t border-dashed border-border/70" />
              <div />
            </div>

            {data.map((point, idx) => {
              const createdPct = Math.round(((point.created || 0) / maxVal) * 100);
              const completedPct = Math.round(((point.completed || 0) / maxVal) * 100);
              const isHovered = hoveredIdx === idx;
              return (
                <div
                  key={point.date}
                  onMouseEnter={() => setHoveredIdx(idx)}
                  onMouseLeave={() => setHoveredIdx(null)}
                  className={cn(
                    'relative z-10 flex-1 min-w-[20px] h-full flex items-end justify-center gap-0.5 rounded-t px-0.5 transition-colors duration-150 cursor-pointer',
                    isHovered && 'bg-surface-hover/60',
                  )}
                  title={`${shortDay(point.date)}: ${point.created} created, ${point.completed} completed`}
                >
                  <div
                    className="w-2 sm:w-2.5 bg-border-strong rounded-t-xs transition-opacity duration-150"
                    style={{ height: `${Math.max(createdPct, point.created > 0 ? 4 : 1)}%` }}
                  />
                  <div
                    className="w-2 sm:w-2.5 bg-primary rounded-t-xs transition-opacity duration-150"
                    style={{ height: `${Math.max(completedPct, point.completed > 0 ? 4 : 1)}%` }}
                  />
                </div>
              );
            })}
          </div>

          {/* X-axis date ticks */}
          <div className="flex items-center gap-1.5 pt-1.5 overflow-x-auto">
            {data.map((point, idx) => {
              const showLabel =
                data.length <= 8 || idx === 0 || idx === data.length - 1 || idx % 2 === 0;
              return (
                <span
                  key={point.date}
                  className="flex-1 min-w-[20px] text-center font-mono text-[10px] tabular-nums text-muted-foreground truncate"
                >
                  {showLabel ? shortDay(point.date) : ''}
                </span>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}

export function DistributionDonut({
  items,
  emptyLabel = 'No records to visualize',
}: {
  items: Array<{ label: string; value: number; color: string }>;
  emptyLabel?: string;
}) {
  const [activeIdx, setActiveIdx] = useState<number | null>(null);
  const nonZero = (items || []).filter((i) => i.value > 0);
  const total = nonZero.reduce((s, i) => s + i.value, 0);

  if (total === 0) {
    return (
      <div className="h-44 flex items-center justify-center text-xs text-muted-foreground border border-dashed border-border rounded-lg">
        {emptyLabel}
      </div>
    );
  }

  const radius = 52;
  const circumference = 2 * Math.PI * radius;
  let cumulative = 0;
  const activeSeg = activeIdx !== null ? nonZero[activeIdx] : undefined;
  const activePct = activeSeg ? Math.round((activeSeg.value / total) * 100) : null;

  return (
    <div className="flex flex-col sm:flex-row items-center gap-5">
      <div className="relative w-36 h-36 shrink-0">
        <svg viewBox="0 0 140 140" className="w-full h-full -rotate-90" role="img" aria-label="Distribution chart">
          {nonZero.map((seg, idx) => {
            const pct = seg.value / total;
            const dash = pct * circumference;
            const offset = -cumulative * circumference;
            cumulative += pct;
            const isHovered = activeIdx === idx;
            const dimmed = activeIdx !== null && !isHovered;
            return (
              <circle
                key={seg.label}
                cx="70"
                cy="70"
                r={radius}
                fill="transparent"
                stroke={seg.color}
                strokeWidth={isHovered ? 17 : 14}
                strokeDasharray={`${dash} ${circumference}`}
                strokeDashoffset={offset}
                opacity={dimmed ? 0.35 : 1}
                tabIndex={0}
                role="img"
                aria-label={`${seg.label}: ${seg.value} (${Math.round(pct * 100)}%)`}
                onMouseEnter={() => setActiveIdx(idx)}
                onMouseLeave={() => setActiveIdx(null)}
                onFocus={() => setActiveIdx(idx)}
                onBlur={() => setActiveIdx(null)}
                className="cursor-pointer transition-[opacity,stroke-width] duration-150 focus:outline-none"
              />
            );
          })}
        </svg>
        <div
          className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center px-4 text-center"
          aria-live="polite"
        >
          <span className="text-xl font-semibold tabular-nums leading-tight text-foreground">
            {activeSeg ? activeSeg.value : total}
          </span>
          <span className="max-w-[90px] truncate text-[11px] text-muted-foreground">
            {activeSeg ? `${activePct}% · ${activeSeg.label}` : 'Total'}
          </span>
        </div>
      </div>

      <div className="flex-1 w-full space-y-1 max-h-40 overflow-y-auto pr-1">
        {nonZero.map((seg, idx) => {
          const pct = Math.round((seg.value / total) * 100);
          const isHovered = activeIdx === idx;
          const dimmed = activeIdx !== null && !isHovered;
          return (
            <div
              key={seg.label}
              tabIndex={0}
              onMouseEnter={() => setActiveIdx(idx)}
              onMouseLeave={() => setActiveIdx(null)}
              onFocus={() => setActiveIdx(idx)}
              onBlur={() => setActiveIdx(null)}
              className={cn(
                'flex items-center justify-between gap-2 rounded-md px-2 py-1 text-xs transition-[background-color,opacity] duration-150 cursor-pointer focus:outline-none focus:ring-2 focus:ring-ring',
                isHovered && 'bg-surface-hover',
                dimmed && 'opacity-55',
              )}
            >
              <div className="flex items-center gap-2 min-w-0">
                <span
                  className="w-2 h-2 rounded-full shrink-0"
                  style={{ backgroundColor: seg.color }}
                />
                <span className="truncate font-medium text-foreground">{seg.label}</span>
              </div>
              <span className="font-mono tabular-nums text-muted-foreground shrink-0">
                {seg.value} ({pct}%)
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function WorkloadDistributionBar({
  tiers,
}: {
  tiers: Array<{ tier: string; count: number }>;
}) {
  const total = tiers.reduce((s, t) => s + t.count, 0);
  const meta: Record<string, { label: string; bar: string; dot: string }> = {
    FREE: { label: 'Free', bar: 'bg-info', dot: 'bg-info' },
    BALANCED: { label: 'Balanced', bar: 'bg-success', dot: 'bg-success' },
    BUSY: { label: 'Busy', bar: 'bg-warning', dot: 'bg-warning' },
    OVERLOADED: { label: 'Overloaded', bar: 'bg-destructive', dot: 'bg-destructive' },
  };

  if (total === 0) {
    return (
      <div className="text-xs text-muted-foreground py-4 text-center">
        No active employees found in current scope.
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div className="h-2.5 w-full rounded-full overflow-hidden flex bg-muted">
        {tiers.map((t) => {
          const pct = (t.count / total) * 100;
          if (pct <= 0) return null;
          return (
            <div
              key={t.tier}
              className={cn('h-full', meta[t.tier]?.bar || 'bg-primary')}
              style={{ width: `${pct}%` }}
              title={`${meta[t.tier]?.label || t.tier}: ${t.count}`}
            />
          );
        })}
      </div>
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
        {tiers.map((t) => (
          <div
            key={t.tier}
            className="flex items-center justify-between px-2.5 py-1.5 rounded-lg border border-border bg-background text-xs"
          >
            <span className="inline-flex items-center gap-1.5 text-muted-foreground">
              <span className={cn('h-2 w-2 rounded-full', meta[t.tier]?.dot || 'bg-primary')} />
              <span>{meta[t.tier]?.label || t.tier}</span>
            </span>
            <span className="font-medium font-mono tabular-nums text-foreground">{t.count}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
