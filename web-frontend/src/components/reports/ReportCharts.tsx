'use client';

import React, { useState } from 'react';
import { cn } from '@/lib/utils';

export function VelocityTrendChart({
  data,
}: {
  data: Array<{ date: string; created: number; completed: number }>;
}) {
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  if (!data || data.length === 0) {
    return (
      <div className="h-52 flex items-center justify-center text-xs text-muted-foreground border border-dashed border-border rounded-xl">
        No task activity recorded in the selected date range.
      </div>
    );
  }

  const maxVal = Math.max(
    1,
    ...data.flatMap((d) => [d.created || 0, d.completed || 0]),
  );

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between text-[11px] text-muted-foreground">
        <div className="flex items-center gap-3">
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-xs bg-indigo-500 inline-block" />
            Created
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-xs bg-emerald-500 inline-block" />
            Completed
          </span>
        </div>
        {hoveredIdx !== null && data[hoveredIdx] && (
          <span className="font-mono font-medium text-foreground">
            {data[hoveredIdx].date}: {data[hoveredIdx].created} created / {data[hoveredIdx].completed} done
          </span>
        )}
      </div>

      <div className="h-44 flex items-end gap-1.5 pt-4 border-b border-border pb-1 overflow-x-auto">
        {data.map((point, idx) => {
          const createdPct = Math.round(((point.created || 0) / maxVal) * 100);
          const completedPct = Math.round(((point.completed || 0) / maxVal) * 100);
          return (
            <div
              key={point.date}
              onMouseEnter={() => setHoveredIdx(idx)}
              onMouseLeave={() => setHoveredIdx(null)}
              className="flex-1 min-w-[18px] h-full flex flex-col justify-end items-center group cursor-pointer"
              title={`${point.date} — Created: ${point.created}, Completed: ${point.completed}`}
            >
              <div className="w-full flex items-end justify-center gap-0.5 h-full">
                <div
                  className="w-2 sm:w-2.5 bg-indigo-500/85 group-hover:bg-indigo-500 rounded-t transition-all"
                  style={{ height: `${Math.max(createdPct, point.created > 0 ? 6 : 2)}%` }}
                />
                <div
                  className="w-2 sm:w-2.5 bg-emerald-500/85 group-hover:bg-emerald-500 rounded-t transition-all"
                  style={{ height: `${Math.max(completedPct, point.completed > 0 ? 6 : 2)}%` }}
                />
              </div>
              <span className="text-[9px] text-muted-foreground mt-1 truncate max-w-full">
                {point.date.slice(5)}
              </span>
            </div>
          );
        })}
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
  const nonZero = (items || []).filter((i) => i.value > 0);
  const total = nonZero.reduce((s, i) => s + i.value, 0);

  if (total === 0) {
    return (
      <div className="h-44 flex items-center justify-center text-xs text-muted-foreground border border-dashed border-border rounded-xl">
        {emptyLabel}
      </div>
    );
  }

  const radius = 52;
  const circumference = 2 * Math.PI * radius;
  let cumulative = 0;

  return (
    <div className="flex flex-col sm:flex-row items-center gap-5">
      <div className="relative w-36 h-36 shrink-0">
        <svg viewBox="0 0 140 140" className="w-full h-full -rotate-90">
          {nonZero.map((seg) => {
            const pct = seg.value / total;
            const dash = pct * circumference;
            const offset = -cumulative * circumference;
            cumulative += pct;
            return (
              <circle
                key={seg.label}
                cx="70"
                cy="70"
                r={radius}
                fill="transparent"
                stroke={seg.color}
                strokeWidth="16"
                strokeDasharray={`${dash} ${circumference}`}
                strokeDashoffset={offset}
              />
            );
          })}
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center">
          <span className="text-xl font-extrabold text-foreground">{total}</span>
          <span className="text-[10px] text-muted-foreground uppercase tracking-wider">Total</span>
        </div>
      </div>

      <div className="flex-1 w-full space-y-2 max-h-40 overflow-y-auto pr-1">
        {nonZero.map((seg) => {
          const pct = Math.round((seg.value / total) * 100);
          return (
            <div key={seg.label} className="flex items-center justify-between text-xs">
              <div className="flex items-center gap-2 min-w-0">
                <span
                  className="w-2.5 h-2.5 rounded-full shrink-0"
                  style={{ backgroundColor: seg.color }}
                />
                <span className="truncate text-foreground font-medium">{seg.label}</span>
              </div>
              <span className="font-mono text-muted-foreground shrink-0">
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
  const meta: Record<string, { label: string; bar: string; badge: string }> = {
    FREE: { label: 'Free', bar: 'bg-sky-500', badge: 'text-sky-600 bg-sky-500/10' },
    BALANCED: { label: 'Balanced', bar: 'bg-emerald-500', badge: 'text-emerald-600 bg-emerald-500/10' },
    BUSY: { label: 'Busy', bar: 'bg-amber-500', badge: 'text-amber-600 bg-amber-500/10' },
    OVERLOADED: { label: 'Overloaded', bar: 'bg-rose-500', badge: 'text-rose-600 bg-rose-500/10' },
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
      <div className="h-3.5 w-full rounded-full overflow-hidden flex bg-muted">
        {tiers.map((t) => {
          const pct = (t.count / total) * 100;
          if (pct <= 0) return null;
          return (
            <div
              key={t.tier}
              className={cn('h-full transition-all', meta[t.tier]?.bar || 'bg-primary')}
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
            className="flex items-center justify-between px-2.5 py-1.5 rounded-lg border border-border bg-muted/20 text-xs"
          >
            <span className={cn('text-[11px] font-semibold px-1.5 py-0.5 rounded', meta[t.tier]?.badge)}>
              {meta[t.tier]?.label || t.tier}
            </span>
            <span className="font-bold font-mono text-foreground">{t.count}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
