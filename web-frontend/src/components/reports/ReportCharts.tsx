'use client';

import React, { useId, useState } from 'react';
import { cn } from '@/lib/utils';

/** "2026-12-02" as "2 Dec", without a timezone shift. */
function shortDay(iso: string): string {
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
  if (!y || !m || !d) return iso;
  return new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(
    new Date(Date.UTC(y, m - 1, d)),
  );
}

interface Point {
  x: number;
  y: number;
}

/** Monotonic smooth cubic Bezier curve clamped to plot ceiling/baseline (never dips < 0). */
function buildSmoothSpline(points: Point[], minY: number, maxY: number): string {
  if (points.length === 0) return '';
  if (points.length === 1) return `M ${points[0].x} ${points[0].y}`;
  const clampY = (y: number) => Math.max(minY, Math.min(maxY, y));
  let d = `M ${points[0].x.toFixed(2)} ${points[0].y.toFixed(2)}`;

  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[i - 1] ?? points[i];
    const p1 = points[i];
    const p2 = points[i + 1];
    const p3 = points[i + 2] ?? p2;

    const tension = 0.22;
    const cp1x = p1.x + (p2.x - p0.x) * tension;
    const cp1y = clampY(p1.y + (p2.y - p0.y) * tension);
    const cp2x = p2.x - (p3.x - p1.x) * tension;
    const cp2y = clampY(p2.y - (p3.y - p1.y) * tension);

    d += ` C ${cp1x.toFixed(2)} ${cp1y.toFixed(2)}, ${cp2x.toFixed(2)} ${cp2y.toFixed(2)}, ${p2.x.toFixed(2)} ${p2.y.toFixed(2)}`;
  }
  return d;
}

export function VelocityTrendChart({
  data,
}: {
  data: Array<{ date: string; created: number; completed: number }>;
}) {
  const uid = useId().replace(/:/g, '');
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  if (!data || data.length === 0) {
    return (
      <div className="flex h-60 items-center justify-center rounded-xl border border-dashed border-border bg-muted/20 text-xs text-muted-foreground">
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

  const totalCreated = data.reduce((n, d) => n + (d.created || 0), 0);
  const totalCompleted = data.reduce((n, d) => n + (d.completed || 0), 0);

  // SVG plot coordinates
  const W = 640;
  const H = 196;
  const padL = 8;
  const padR = 8;
  const padT = 14;
  const padB = 10;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;
  const baselineY = H - padB;

  const xAt = (idx: number) =>
    data.length === 1 ? padL + plotW / 2 : padL + (idx / (data.length - 1)) * plotW;
  const yAt = (val: number) => baselineY - (Math.max(0, val || 0) / maxVal) * plotH;

  const createdPts: Point[] = data.map((d, idx) => ({ x: xAt(idx), y: yAt(d.created) }));
  const completedPts: Point[] = data.map((d, idx) => ({ x: xAt(idx), y: yAt(d.completed) }));

  const createdPath = buildSmoothSpline(createdPts, padT, baselineY);
  const completedPath = buildSmoothSpline(completedPts, padT, baselineY);

  const createdArea =
    createdPts.length > 1
      ? `${createdPath} L ${createdPts[createdPts.length - 1].x.toFixed(2)} ${baselineY} L ${createdPts[0].x.toFixed(2)} ${baselineY} Z`
      : '';
  const completedArea =
    completedPts.length > 1
      ? `${completedPath} L ${completedPts[completedPts.length - 1].x.toFixed(2)} ${baselineY} L ${completedPts[0].x.toFixed(2)} ${baselineY} Z`
      : '';

  const activePoint = hoveredIdx !== null ? data[hoveredIdx] : null;
  const activeXPct =
    hoveredIdx !== null
      ? data.length === 1
        ? 50
        : (hoveredIdx / (data.length - 1)) * 100
      : 50;

  const tooltipAlignClass =
    hoveredIdx === null
      ? '-translate-x-1/2'
      : hoveredIdx <= 1 && data.length > 3
        ? 'translate-x-0'
        : hoveredIdx >= data.length - 2 && data.length > 3
          ? '-translate-x-full'
          : '-translate-x-1/2';

  const gradCreatedId = `trend-created-${uid}`;
  const gradCompletedId = `trend-completed-${uid}`;

  return (
    <div className="space-y-3">
      {/* Sub-header legend + aligned summary stat */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-4 text-muted-foreground">
          <span className="inline-flex items-center gap-1.5 font-medium text-foreground/90">
            <span className="h-2.5 w-2.5 rounded-full bg-primary inline-block shadow-xs" aria-hidden="true" />
            Created
          </span>
          <span className="inline-flex items-center gap-1.5 font-medium text-foreground/90">
            <span className="h-2.5 w-2.5 rounded-full bg-success inline-block shadow-xs" aria-hidden="true" />
            Completed
          </span>
        </div>
        <span className="font-mono text-xs tabular-nums text-muted-foreground" aria-live="polite">
          {`${totalCreated} created · ${totalCompleted} done in ${data.length} days`}
        </span>
      </div>

      {/* Spline Area Chart Canvas */}
      <div className="relative flex gap-2.5 pt-1">
        {/* Y-axis ticks */}
        <div className="flex w-7 shrink-0 select-none flex-col justify-between pb-6 pt-2 text-right font-mono text-[11px] tabular-nums text-muted-foreground">
          {ticks.map((t) => (
            <span key={t} className="leading-none">
              {t}
            </span>
          ))}
        </div>

        <div className="relative min-w-0 flex-1">
          <div className="relative h-52 w-full">
            {/* Background horizontal grid */}
            <div className="pointer-events-none absolute inset-x-0 top-[14px] bottom-[10px] flex flex-col justify-between">
              <div className="border-t border-dashed border-border/75" />
              <div className="border-t border-dashed border-border/75" />
              <div className="border-b border-border/90" />
            </div>

            <svg
              viewBox={`0 0 ${W} ${H}`}
              preserveAspectRatio="none"
              className="h-full w-full overflow-visible"
              role="img"
              aria-label={`Task creation and completion trend over ${data.length} days`}
            >
              <defs>
                <linearGradient id={gradCreatedId} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="rgb(var(--primary-rgb))" stopOpacity="0.24" />
                  <stop offset="100%" stopColor="rgb(var(--primary-rgb))" stopOpacity="0.01" />
                </linearGradient>
                <linearGradient id={gradCompletedId} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="rgb(var(--success-rgb))" stopOpacity="0.22" />
                  <stop offset="100%" stopColor="rgb(var(--success-rgb))" stopOpacity="0.01" />
                </linearGradient>
              </defs>

              {createdArea && <path d={createdArea} fill={`url(#${gradCreatedId})`} />}
              {completedArea && <path d={completedArea} fill={`url(#${gradCompletedId})`} />}

              {createdPath && (
                <path
                  d={createdPath}
                  fill="none"
                  stroke="rgb(var(--primary-rgb))"
                  strokeWidth="2.25"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  vectorEffect="non-scaling-stroke"
                />
              )}
              {completedPath && (
                <path
                  d={completedPath}
                  fill="none"
                  stroke="rgb(var(--success-rgb))"
                  strokeWidth="2.25"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  vectorEffect="non-scaling-stroke"
                />
              )}

              {/* Crosshair line when hovering or focusing */}
              {hoveredIdx !== null && createdPts[hoveredIdx] && (
                <line
                  x1={createdPts[hoveredIdx].x}
                  x2={createdPts[hoveredIdx].x}
                  y1={padT}
                  y2={baselineY}
                  stroke="rgb(var(--border-strong-rgb))"
                  strokeWidth="1"
                  strokeDasharray="3 3"
                  vectorEffect="non-scaling-stroke"
                />
              )}
            </svg>

            {/* Non-distorting HTML point dots + interactive columns */}
            {hoveredIdx !== null && createdPts[hoveredIdx] && completedPts[hoveredIdx] && (
              <>
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute z-20 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-surface bg-primary shadow-sm ring-2 ring-primary/25"
                  style={{
                    left: `${(createdPts[hoveredIdx].x / W) * 100}%`,
                    top: `${(createdPts[hoveredIdx].y / H) * 100}%`,
                  }}
                />
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute z-20 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-surface bg-success shadow-sm ring-2 ring-success/25"
                  style={{
                    left: `${(completedPts[hoveredIdx].x / W) * 100}%`,
                    top: `${(completedPts[hoveredIdx].y / H) * 100}%`,
                  }}
                />
              </>
            )}

            {/* Floating Hover Tooltip */}
            {activePoint && (
              <div
                role="status"
                aria-live="polite"
                className={cn(
                  'pointer-events-none absolute top-1 z-30 min-w-[152px] rounded-xl border border-border bg-surface-elevated/95 px-3 py-2 text-xs shadow-popover backdrop-blur-sm transition-[left,transform] duration-100',
                  tooltipAlignClass,
                )}
                style={{ left: `${activeXPct}%` }}
              >
                <p className="mb-1.5 font-semibold text-foreground">{shortDay(activePoint.date)}</p>
                <div className="space-y-1">
                  <div className="flex items-center justify-between gap-4">
                    <span className="inline-flex items-center gap-1.5 text-muted-foreground">
                      <span className="h-2 w-2 rounded-full bg-primary" />
                      Created
                    </span>
                    <span className="font-mono font-semibold tabular-nums text-foreground">
                      {activePoint.created}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-4">
                    <span className="inline-flex items-center gap-1.5 text-muted-foreground">
                      <span className="h-2 w-2 rounded-full bg-success" />
                      Completed
                    </span>
                    <span className="font-mono font-semibold tabular-nums text-foreground">
                      {activePoint.completed}
                    </span>
                  </div>
                </div>
              </div>
            )}

            {/* Hover / keyboard scrub hit strips */}
            <div className="absolute inset-0 z-10 flex">
              {data.map((point, idx) => (
                <button
                  key={point.date}
                  type="button"
                  onMouseEnter={() => setHoveredIdx(idx)}
                  onMouseLeave={() => setHoveredIdx((cur) => (cur === idx ? null : cur))}
                  onFocus={() => setHoveredIdx(idx)}
                  onBlur={() => setHoveredIdx((cur) => (cur === idx ? null : cur))}
                  aria-label={`${shortDay(point.date)}: ${point.created} created, ${point.completed} completed`}
                  className="h-full flex-1 cursor-crosshair bg-transparent focus:outline-none focus-visible:ring-1 focus-visible:ring-primary/40"
                />
              ))}
            </div>
          </div>

          {/* X-axis date labels */}
          <div className="flex items-center justify-between gap-1 pt-1.5">
            {data.map((point, idx) => {
              const step = data.length <= 7 ? 1 : data.length <= 14 ? 2 : 3;
              const showLabel = idx === 0 || idx === data.length - 1 || idx % step === 0;
              return (
                <span
                  key={point.date}
                  className="flex-1 text-center font-mono text-[10px] tabular-nums text-muted-foreground truncate"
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
  centerLabel = 'Total',
  secondaryMetric,
}: {
  items: Array<{ label: string; value: number; color: string }>;
  emptyLabel?: string;
  centerLabel?: string;
  secondaryMetric?: { label: string; value: string };
}) {
  const [activeLabel, setActiveLabel] = useState<string | null>(null);
  const allItems = items || [];
  const nonZero = allItems.filter((i) => i.value > 0);
  const visibleRows = allItems.filter(
    (i) => i.value > 0 || !/^(cancelled|none)$/i.test(i.label.trim()),
  );
  const total = nonZero.reduce((s, i) => s + i.value, 0);

  if (total === 0) {
    return (
      <div className="flex h-48 items-center justify-center rounded-xl border border-dashed border-border bg-muted/20 text-xs text-muted-foreground">
        {emptyLabel}
      </div>
    );
  }

  const radius = 52;
  const circumference = 2 * Math.PI * radius;
  const minSliceArc = nonZero.reduce(
    (min, i) => Math.min(min, (i.value / total) * circumference),
    circumference,
  );
  const gapPx = nonZero.length > 1 ? Math.min(11, Math.max(0, minSliceArc * 0.42)) : 0;

  let cumulative = 0;
  const activeSeg = activeLabel !== null ? allItems.find((i) => i.label === activeLabel) : undefined;
  const activePct = activeSeg ? Math.round((activeSeg.value / total) * 100) : null;

  return (
    <div className="space-y-4">
      {/* Donut + paired breakdown bars */}
      <div className="flex flex-col sm:flex-row items-center gap-4">
        <div className="relative h-32 w-32 shrink-0">
          <svg
            viewBox="0 0 140 140"
            className="h-full w-full -rotate-90"
            role="img"
            aria-label={`${centerLabel} breakdown chart`}
          >
            {/* Outer + inner layered ring tracks */}
            <circle
              cx="70"
              cy="70"
              r={radius}
              fill="transparent"
              stroke="rgb(var(--border-rgb) / 0.45)"
              strokeWidth="18"
            />
            <circle
              cx="70"
              cy="70"
              r={radius - 13}
              fill="transparent"
              stroke="rgb(var(--border-subtle-rgb) / 0.8)"
              strokeWidth="1.5"
            />
            {nonZero.map((seg) => {
              const pct = seg.value / total;
              const rawArc = pct * circumference;
              const dash = nonZero.length > 1 ? Math.max(2, rawArc - gapPx) : circumference;
              const offset = -(cumulative * circumference + (nonZero.length > 1 ? gapPx / 2 : 0));
              cumulative += pct;
              const isHovered = activeLabel === seg.label;
              const dimmed = activeLabel !== null && !isHovered;
              const segColor = seg.color || 'rgb(var(--primary-rgb))';
              return (
                <circle
                  key={seg.label}
                  cx="70"
                  cy="70"
                  r={radius}
                  fill="transparent"
                  stroke={segColor}
                  strokeWidth={isHovered ? 20 : 17}
                  strokeLinecap="round"
                  strokeDasharray={`${dash} ${circumference}`}
                  strokeDashoffset={offset}
                  opacity={dimmed ? 0.32 : 1}
                  tabIndex={0}
                  role="img"
                  aria-label={`${seg.label}: ${seg.value} (${Math.round(pct * 100)}%)`}
                  onMouseEnter={() => setActiveLabel(seg.label)}
                  onMouseLeave={() => setActiveLabel(null)}
                  onFocus={() => setActiveLabel(seg.label)}
                  onBlur={() => setActiveLabel(null)}
                  className="cursor-pointer transition-[opacity,stroke-width] duration-150 focus:outline-none"
                />
              );
            })}
          </svg>
          <div
            className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center px-4 text-center"
            aria-live="polite"
          >
            <span className="text-2xl font-bold tabular-nums leading-none tracking-tight text-foreground">
              {activeSeg ? activeSeg.value : total}
            </span>
            <span className="mt-1 max-w-[88px] truncate text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
              {activeSeg ? `${activePct}% · ${activeSeg.label}` : centerLabel}
            </span>
          </div>
        </div>

        {/* Status rows paired with mini horizontal progress bar, exact count & % */}
        <div className="w-full min-w-0 flex-1 space-y-2.5 max-h-44 overflow-y-auto pr-0.5">
          {visibleRows.map((seg) => {
            const pct = Math.round((seg.value / total) * 100);
            const isHovered = activeLabel === seg.label;
            const dimmed = activeLabel !== null && !isHovered;
            const segColor = seg.color || 'rgb(var(--primary-rgb))';
            return (
              <div
                key={seg.label}
                tabIndex={0}
                onMouseEnter={() => setActiveLabel(seg.label)}
                onMouseLeave={() => setActiveLabel(null)}
                onFocus={() => setActiveLabel(seg.label)}
                onBlur={() => setActiveLabel(null)}
                className={cn(
                  'rounded-lg px-2 py-1 transition-[background-color,opacity] duration-150 cursor-pointer focus:outline-none focus:ring-2 focus:ring-ring',
                  isHovered && 'bg-surface-hover',
                  dimmed && 'opacity-50',
                )}
              >
                <div className="mb-1 flex items-center justify-between gap-2 text-xs">
                  <span className="flex min-w-0 items-center gap-1.5 font-medium text-foreground">
                    <span
                      className="h-2 w-2 shrink-0 rounded-full"
                      style={{ backgroundColor: segColor }}
                    />
                    <span className="truncate">{seg.label}</span>
                  </span>
                  <span className="shrink-0 font-mono text-[11px] tabular-nums text-muted-foreground">
                    <strong className="font-semibold text-foreground">{seg.value}</strong> · {pct}%
                  </span>
                </div>
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                  <div
                    className="h-full rounded-full transition-[width] duration-200 ease-out"
                    style={{
                      width: seg.value > 0 ? `${Math.max(4, pct)}%` : '0%',
                      backgroundColor: segColor,
                    }}
                  />
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Compact pill legend */}
      <div className="flex flex-wrap items-center gap-1.5">
        {visibleRows.map((seg) => {
          const isHovered = activeLabel === seg.label;
          const segColor = seg.color || 'rgb(var(--primary-rgb))';
          return (
            <button
              key={seg.label}
              type="button"
              onMouseEnter={() => setActiveLabel(seg.label)}
              onMouseLeave={() => setActiveLabel(null)}
              onFocus={() => setActiveLabel(seg.label)}
              onBlur={() => setActiveLabel(null)}
              className={cn(
                'inline-flex items-center gap-1.5 rounded-full border border-border/80 bg-muted/45 px-2.5 py-0.5 text-[11px] font-medium text-muted-foreground transition-colors cursor-pointer',
                isHovered && 'border-primary/40 bg-primary/10 text-primary-ink',
              )}
            >
              <span
                className="h-1.5 w-1.5 rounded-full shrink-0"
                style={{ backgroundColor: segColor }}
              />
              <span>{seg.label}</span>
            </button>
          );
        })}
      </div>

      {/* Divider footer */}
      <div className="flex items-center justify-between gap-3 border-t border-border-subtle pt-3 text-xs">
        <div className="flex items-center gap-1.5">
          <span className="text-muted-foreground">Total Volume</span>
          <span className="font-mono font-semibold tabular-nums text-foreground">{total}</span>
        </div>
        {secondaryMetric && (
          <div className="flex items-center gap-1.5">
            <span className="text-muted-foreground">{secondaryMetric.label}</span>
            <span className="font-mono font-semibold tabular-nums text-success-ink">
              {secondaryMetric.value}
            </span>
          </div>
        )}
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
    FREE: { label: 'Optimal', bar: 'bg-info', dot: 'bg-info' },
    BALANCED: { label: 'Balanced', bar: 'bg-success', dot: 'bg-success' },
    BUSY: { label: 'Busy', bar: 'bg-warning', dot: 'bg-warning' },
    OVERLOADED: { label: 'Heavy Load', bar: 'bg-destructive', dot: 'bg-destructive' },
  };

  if (total === 0) {
    return (
      <div className="py-4 text-center text-xs text-muted-foreground">
        No active employees found in current scope.
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div className="flex h-2.5 w-full overflow-hidden rounded-full bg-muted">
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
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {tiers.map((t) => (
          <div
            key={t.tier}
            className="flex items-center justify-between rounded-lg border border-border bg-background px-2.5 py-1.5 text-xs"
          >
            <span className="inline-flex items-center gap-1.5 text-muted-foreground">
              <span className={cn('h-2 w-2 rounded-full', meta[t.tier]?.dot || 'bg-primary')} />
              <span>{meta[t.tier]?.label || t.tier}</span>
            </span>
            <span className="font-mono font-medium tabular-nums text-foreground">{t.count}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
