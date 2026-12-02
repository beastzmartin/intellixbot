'use client';

import React, { useState } from 'react';
import { Table2 } from 'lucide-react';
import type { ChartPoint, ReportChart } from '@/lib/api/report-center.api';
import { duration } from '@/lib/reports/center-helpers';
import { cn } from '@/lib/utils';
import { Help } from './parts';

const COLORS = ['var(--chart-1)', 'var(--chart-2)', 'var(--chart-3)', 'var(--chart-4)'];
/** Beyond four parts a donut reads badly, so the rest is shown as bars. */
const DONUT_MAX = 4;

type Select = (p: ChartPoint, title: string) => void;

export function chartValue(v: number, format: ReportChart['format']): string {
  return format === 'duration' ? duration(v) : format === 'percent' ? `${v}%` : v.toLocaleString();
}

/** One chart with its figures in words on demand. Colours come from the theme and are never the only signal. */
export function ChartCard({ chart, onSelect }: { chart: ReportChart; onSelect?: Select }) {
  const [asTable, setAsTable] = useState(false);
  const points = chart.points.filter((p) => p.value || p.value2);
  return (
    <section aria-label={chart.title} className="flex flex-col gap-3 rounded-2xl border border-border bg-surface p-4">
      <header className="flex items-center gap-2">
        <h3 className="min-w-0 flex-1 text-sm font-semibold">{chart.title} {chart.help && <Help text={chart.help} />}</h3>
        <button type="button" aria-pressed={asTable} aria-label={`Show ${chart.title} as a table`} onClick={() => setAsTable((t) => !t)} className="rounded-lg p-1 text-muted-foreground hover:bg-surface-hover">
          <Table2 className="h-4 w-4" />
        </button>
      </header>
      {!points.length ? (
        <p className="flex h-32 items-center justify-center rounded-xl border border-dashed border-border text-xs text-muted-foreground">Not enough data for this chart.</p>
      ) : asTable ? (
        <ChartTable chart={chart} points={points} onSelect={onSelect} />
      ) : chart.kind === 'line' ? (
        <LineChart chart={chart} onSelect={onSelect} />
      ) : chart.kind === 'donut' && points.length <= DONUT_MAX ? (
        <Donut chart={chart} points={points} onSelect={onSelect} />
      ) : (
        <Bars chart={chart} points={points} onSelect={onSelect} />
      )}
      {chart.series.length > 1 && !asTable && points.length > 0 && (
        <p className="flex flex-wrap gap-4 text-xs text-muted-foreground">
          {chart.series.map((s, i) => (
            <span key={s} className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm" style={{ background: COLORS[i] }} /> {s}</span>
          ))}
        </p>
      )}
    </section>
  );
}

function Target({ p, title, onSelect, className, children }: { p: ChartPoint; title: string; onSelect?: Select; className?: string; children: React.ReactNode }) {
  return p.drill && onSelect ? (
    <button type="button" onClick={() => onSelect(p, title)} className={cn('w-full rounded-lg text-left hover:bg-surface-hover focus-visible:ring-2 focus-visible:ring-ring', className)}>{children}</button>
  ) : (
    <div className={className}>{children}</div>
  );
}

function Bars({ chart, points, onSelect }: { chart: ReportChart; points: ChartPoint[]; onSelect?: Select }) {
  const two = chart.series.length > 1;
  const max = Math.max(1, ...points.map((p) => Math.max(p.value, p.value2 ?? 0)));
  return (
    <ul className="max-h-80 space-y-1 overflow-y-auto">
      {points.map((p) => (
        <li key={p.key}>
          <Target p={p} title={`${chart.title}: ${p.label}`} onSelect={onSelect} className="block px-1 py-1">
            <span className="flex justify-between gap-3 text-xs">
              <span className="truncate" title={p.label}>{p.label}</span>
              <span className="shrink-0 tabular-nums text-muted-foreground">{chartValue(p.value, chart.format)}{two && ` / ${chartValue(p.value2 ?? 0, chart.format)}`}</span>
            </span>
            {[p.value, ...(two ? [p.value2 ?? 0] : [])].map((v, i) => (
              <span key={i} className="mt-1 block h-2 overflow-hidden rounded-sm bg-muted">
                <span className="block h-full rounded-r-sm" style={{ width: `${(v / max) * 100}%`, background: COLORS[i] }} />
              </span>
            ))}
          </Target>
        </li>
      ))}
    </ul>
  );
}

function Donut({ chart, points, onSelect }: { chart: ReportChart; points: ChartPoint[]; onSelect?: Select }) {
  const total = points.reduce((n, p) => n + p.value, 0);
  const r = 52;
  const c = 2 * Math.PI * r;
  let done = 0;
  return (
    <div className="flex flex-col items-center gap-4 sm:flex-row">
      <svg viewBox="0 0 140 140" className="h-32 w-32 shrink-0 -rotate-90" role="img" aria-label={points.map((p) => `${p.label} ${p.value}`).join(', ')}>
        {points.map((p, i) => {
          const part = p.value / total;
          const dash = Math.max(0, part * c - 2); // A gap between neighbours
          const offset = -done * c;
          done += part;
          return <circle key={p.key} cx="70" cy="70" r={r} fill="none" stroke={COLORS[i]} strokeWidth="18" strokeDasharray={`${dash} ${c}`} strokeDashoffset={offset} />;
        })}
        <text x="70" y="70" transform="rotate(90 70 70)" textAnchor="middle" dominantBaseline="central" className="fill-foreground text-xl font-bold">{total.toLocaleString()}</text>
      </svg>
      <ul className="w-full flex-1 space-y-0.5">
        {points.map((p, i) => (
          <li key={p.key}>
            <Target p={p} title={`${chart.title}: ${p.label}`} onSelect={onSelect} className="flex items-center gap-2 px-1 py-1 text-xs">
              <span className="h-2.5 w-2.5 shrink-0 rounded-sm" style={{ background: COLORS[i] }} />
              <span className="min-w-0 flex-1 truncate">{p.label}</span>
              <span className="tabular-nums text-muted-foreground">{p.value.toLocaleString()} ({Math.round((p.value / total) * 100)}%)</span>
            </Target>
          </li>
        ))}
      </ul>
    </div>
  );
}

function LineChart({ chart, onSelect }: { chart: ReportChart; onSelect?: Select }) {
  const [at, setAt] = useState<number | null>(null);
  const points = chart.points;
  const two = chart.series.length > 1;
  const w = 600;
  const h = 170;
  const pad = 6;
  const max = Math.max(1, ...points.map((p) => Math.max(p.value, p.value2 ?? 0)));
  const x = (i: number) => (points.length === 1 ? w / 2 : pad + (i * (w - pad * 2)) / (points.length - 1));
  const y = (v: number) => h - pad - (v / max) * (h - pad * 2);
  const path = (get: (p: ChartPoint) => number) => points.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(get(p)).toFixed(1)}`).join(' ');
  const series: Array<(p: ChartPoint) => number> = [(p) => p.value, ...(two ? [(p: ChartPoint) => p.value2 ?? 0] : [])];
  const shown = at !== null ? points[at] : points[points.length - 1];
  return (
    <div>
      <p className="mb-1 text-xs text-muted-foreground" aria-live="polite">
        {shown.label}: {chart.series.map((s, i) => `${s} ${chartValue(series[i](shown), chart.format)}`).join(', ')}
      </p>
      <svg viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" className="h-40 w-full" role="img" aria-label={`${chart.title}, ${points.length} points, highest ${chartValue(max, chart.format)}`} onMouseLeave={() => setAt(null)}>
        {[0.25, 0.5, 0.75].map((g) => <line key={g} x1="0" x2={w} y1={h * g} y2={h * g} stroke="var(--border)" strokeWidth="1" vectorEffect="non-scaling-stroke" />)}
        {series.map((get, i) => <path key={i} d={path(get)} fill="none" stroke={COLORS[i]} strokeWidth="2" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />)}
        {at !== null && <line x1={x(at)} x2={x(at)} y1="0" y2={h} stroke="var(--muted-foreground)" strokeWidth="1" vectorEffect="non-scaling-stroke" />}
        {points.map((p, i) => (
          <rect
            key={p.key} x={x(i) - w / points.length / 2} y="0" width={w / points.length} height={h} fill="transparent"
            className={p.drill && onSelect ? 'cursor-pointer' : undefined}
            onMouseEnter={() => setAt(i)} onClick={() => p.drill && onSelect?.(p, `${chart.title}: ${p.label}`)}
          />
        ))}
      </svg>
      <p className="flex justify-between text-[11px] text-muted-foreground"><span>{points[0].label}</span><span>{points[points.length - 1].label}</span></p>
    </div>
  );
}

function ChartTable({ chart, points, onSelect }: { chart: ReportChart; points: ChartPoint[]; onSelect?: Select }) {
  return (
    <div className="max-h-72 overflow-y-auto">
      <table className="w-full text-left text-xs">
        <thead className="text-muted-foreground"><tr><th scope="col" className="py-1 pr-2">{chart.title}</th>{chart.series.map((s) => <th key={s} scope="col" className="py-1 text-right">{s}</th>)}</tr></thead>
        <tbody>
          {points.map((p) => (
            <tr key={p.key} className="border-t border-border">
              <td className="py-1 pr-2">{p.drill && onSelect ? <button type="button" className="text-left hover:text-primary hover:underline" onClick={() => onSelect(p, `${chart.title}: ${p.label}`)}>{p.label}</button> : p.label}</td>
              <td className="py-1 text-right tabular-nums">{chartValue(p.value, chart.format)}</td>
              {chart.series.length > 1 && <td className="py-1 text-right tabular-nums">{chartValue(p.value2 ?? 0, chart.format)}</td>}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
