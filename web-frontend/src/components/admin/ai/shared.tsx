'use client';

/**
 * Shared pieces for the Super Admin AI Management pages. Figures always come from the control-center API;
 * nothing here invents or pads data.
 */
import React, { useId, useState } from 'react';
import { apiClient } from '@/lib/api/client';
import { queryString } from '@/lib/admin/format';
import { cn } from '@/lib/utils';

/** Paths are relative to /platform, like the rest of the admin kit. */
export const AI = '/ai/control';
export const AI_PROVIDERS = '/ai/providers';

export const providerLabel = (p: string | null | undefined) => (p === 'GROQ' ? 'Groq' : p === 'OPENROUTER' ? 'OpenRouter' : p || '—');

export function healthTone(state: string | null | undefined): 'ok' | 'warn' | 'bad' | 'off' {
  switch (state) {
    case 'OPERATIONAL':
    case 'CONNECTED':
      return 'ok';
    case 'STANDBY':
      return 'off';
    case 'DISABLED':
    case 'UNCONFIGURED':
    case 'DEGRADED':
      return 'warn';
    case 'CREDENTIAL_FAILURE':
    case 'KEY_REJECTED':
      return 'bad';
    default:
      return 'off';
  }
}

export function healthLabel(state: string | null | undefined): string {
  switch (state) {
    case 'OPERATIONAL':
      return 'Operational';
    case 'STANDBY':
      return 'Standby (configured)';
    case 'DEGRADED':
      return 'Degraded';
    case 'CREDENTIAL_FAILURE':
      return 'Credential failure';
    case 'DISABLED':
      return 'Disabled';
    case 'UNCONFIGURED':
      return 'Not configured';
    default:
      return state || 'Unknown';
  }
}

/** DELETE with a body (audited deletes carry their reason). */
export const adminDelete = <T = unknown,>(path: string, body: object = {}): Promise<T> =>
  apiClient<T>(`/platform${path}`, { method: 'DELETE', body: JSON.stringify(body) });

export { inr, usd } from '@/lib/admin/ai-control';
import { usd } from '@/lib/admin/ai-control';

export const pct = (n: number | null | undefined) => (n === null || n === undefined ? '—' : `${n.toLocaleString(undefined, { maximumFractionDigits: 1 })}%`);
export const ms = (n: number | null | undefined) => (n === null || n === undefined ? '—' : n >= 1000 ? `${(n / 1000).toFixed(1)} s` : `${Math.round(n)} ms`);
export const tokens = (n: number | null | undefined) =>
  n === null || n === undefined ? '—' : n >= 1_000_000 ? `${(n / 1_000_000).toFixed(2)}M` : n >= 10_000 ? `${(n / 1000).toFixed(1)}k` : n.toLocaleString();

/** How often live AI views (overview, usage, logs, alerts) refresh while visible. */
export const AI_LIVE_MS = 20_000;

/** One idempotency key per intended action, so a retry or double click is applied once. */
export const newKey = () => `ui-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

export type { AiFeatureCatalog } from '@/lib/admin/ai-control';
export { featureRuleOptions } from '@/lib/admin/ai-control';
import type { AiFeatureCatalog } from '@/lib/admin/ai-control';

export const FEATURE_RULE_LABEL = (rule: string | null | undefined, catalog?: AiFeatureCatalog) => {
  if (!rule || rule === '*') return 'All AI features';
  for (const g of catalog || []) {
    if (g.key === rule) return g.label;
    const f = g.features.find((x) => x.key === rule);
    if (f) return `${g.label} · ${f.label}`;
  }
  return rule;
};

// ---- date range ---------------------------------------------------------------------------------------------

export type { Range } from '@/lib/admin/ai-control';
export { lastDays } from '@/lib/admin/ai-control';
import type { Range } from '@/lib/admin/ai-control';
import { lastDays } from '@/lib/admin/ai-control';

export function RangePicker({ value, onChange }: { value: Range; onChange: (r: Range) => void }) {
  const id = useId();
  const presets: Array<[string, number]> = [
    ['7 days', 7],
    ['30 days', 30],
    ['90 days', 90],
  ];
  const control = 'h-9 rounded-xl border border-border bg-input px-2.5 text-sm outline-none focus:border-primary';
  return (
    <div className="flex flex-wrap items-center gap-2">
      <div className="flex rounded-xl border border-border p-0.5" role="group" aria-label="Period">
        {presets.map(([l, n]) => {
          const r = lastDays(n);
          const on = r.from === value.from && r.to === value.to;
          return (
            <button key={l} type="button" onClick={() => onChange(r)} aria-pressed={on} className={cn('rounded-lg px-2.5 py-1 text-xs transition-colors', on ? 'bg-surface-hover font-medium text-foreground' : 'text-muted-foreground hover:text-foreground')}>
              {l}
            </button>
          );
        })}
      </div>
      <label htmlFor={`${id}-f`} className="sr-only">
        From
      </label>
      <input id={`${id}-f`} type="date" value={value.from} max={value.to} onChange={(e) => e.target.value && onChange({ ...value, from: e.target.value })} className={control} />
      <span className="text-xs text-muted-foreground">to</span>
      <label htmlFor={`${id}-t`} className="sr-only">
        To
      </label>
      <input id={`${id}-t`} type="date" value={value.to} min={value.from} onChange={(e) => e.target.value && onChange({ ...value, to: e.target.value })} className={control} />
    </div>
  );
}

export const rangeQuery = (r: Range, extra: Record<string, string | number | undefined | null> = {}) => queryString({ from: r.from, to: r.to, ...extra });

// ---- status dot (the signature: a live connection light) -----------------------------------------------------

const DOT: Record<string, string> = {
  ok: 'bg-success',
  warn: 'bg-warning',
  bad: 'bg-destructive',
  off: 'bg-muted-foreground/40',
};
export function Dot({ tone, label }: { tone: 'ok' | 'warn' | 'bad' | 'off'; label?: string }) {
  return (
    <span className="inline-flex items-center gap-2">
      <span className={cn('h-2 w-2 shrink-0 rounded-full', DOT[tone])} aria-hidden />
      {label && <span>{label}</span>}
    </span>
  );
}

// ---- spend chart -----------------------------------------------------------------------------------------------

/**
 * Daily spend as a line over a muted grid, with request volume as quiet bars underneath. One accent: the spend.
 * Days without requests are drawn as zero, so gaps read as quiet days rather than missing data.
 */
export function SpendChart({ days, range, height = 220 }: { days: Array<{ key: string; costUsd: number; requests: number; failed: number }>; range: Range; height?: number }) {
  const [at, setAt] = useState<number | null>(null);
  const byDay = new Map(days.map((d) => [d.key, d]));
  const all: Array<{ key: string; costUsd: number; requests: number; failed: number }> = [];
  for (let t = Date.parse(`${range.from}T00:00:00Z`); t <= Date.parse(`${range.to}T00:00:00Z`) && all.length < 400; t += 86_400_000) {
    const k = new Date(t).toISOString().slice(0, 10);
    all.push(byDay.get(k) || { key: k, costUsd: 0, requests: 0, failed: 0 });
  }
  const maxCost = Math.max(0, ...all.map((d) => d.costUsd));
  const maxReq = Math.max(1, ...all.map((d) => d.requests));
  if (!all.some((d) => d.requests)) {
    return (
      <p className="flex items-center justify-center rounded-xl border border-dashed border-border text-sm text-muted-foreground" style={{ height }}>
        No AI requests in this period
      </p>
    );
  }
  const W = 1000;
  const H = 200;
  const x = (i: number) => (all.length === 1 ? W / 2 : (i / (all.length - 1)) * W);
  const y = (v: number) => H - (maxCost ? (v / maxCost) * (H - 16) : 0) - 2;
  const line = all.map((d, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(d.costUsd).toFixed(1)}`).join(' ');
  const area = `${line} L${x(all.length - 1).toFixed(1)},${H} L${x(0).toFixed(1)},${H} Z`;
  const i = at ?? all.length - 1;
  const cur = all[i];
  const fmtDay = (k: string) => new Date(`${k}T00:00:00Z`).toLocaleDateString(undefined, { day: 'numeric', month: 'short', timeZone: 'UTC' });
  return (
    <figure>
      <figcaption className="mb-3 flex flex-wrap items-baseline gap-x-4 gap-y-1 text-xs text-muted-foreground" aria-live="polite">
        <span className="font-mono">{fmtDay(cur.key)}</span>
        <span>
          Spend <strong className="font-semibold tabular-nums text-foreground">{usd(cur.costUsd)}</strong>
        </span>
        <span>
          Requests <span className="tabular-nums text-foreground">{cur.requests.toLocaleString()}</span>
        </span>
        {cur.failed > 0 && (
          <span>
            Failed <span className="tabular-nums text-foreground">{cur.failed}</span>
          </span>
        )}
      </figcaption>
      <div className="relative" style={{ height }} onMouseLeave={() => setAt(null)}>
        <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="absolute inset-0 h-full w-full overflow-visible" aria-hidden>
          {[0.25, 0.5, 0.75].map((g) => (
            <line key={g} x1={0} x2={W} y1={H * g} y2={H * g} stroke="currentColor" className="text-border" strokeWidth={1} vectorEffect="non-scaling-stroke" />
          ))}
          {all.map((d, k) => {
            const bw = Math.max(1, (W / all.length) * 0.5);
            const h = (d.requests / maxReq) * (H * 0.35);
            return <rect key={d.key} x={x(k) - bw / 2} y={H - h} width={bw} height={h} className="fill-muted-foreground/15" />;
          })}
          <path d={area} className="fill-primary/10" />
          <path d={line} fill="none" stroke="var(--primary)" strokeWidth={2} strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
          {at !== null && <line x1={x(i)} x2={x(i)} y1={0} y2={H} stroke="currentColor" className="text-muted-foreground/40" strokeWidth={1} vectorEffect="non-scaling-stroke" />}
        </svg>
        <div className="absolute inset-0 flex">
          {all.map((d, k) => (
            <button
              key={d.key}
              type="button"
              className="h-full flex-1 cursor-default outline-none focus-visible:bg-surface-hover/50"
              onMouseEnter={() => setAt(k)}
              onFocus={() => setAt(k)}
              aria-label={`${fmtDay(d.key)}: ${usd(d.costUsd)}, ${d.requests} requests`}
            />
          ))}
        </div>
      </div>
      <div className="mt-2 flex justify-between font-mono text-[11px] text-muted-foreground">
        <span>{fmtDay(all[0].key)}</span>
        <span>max {usd(maxCost)}/day</span>
        <span>{fmtDay(all[all.length - 1].key)}</span>
      </div>
    </figure>
  );
}

/** Ranked list with thin bars, for the secondary breakdowns next to the main chart. */
export function Ranked({ items, value, format, empty = 'No usage in this period' }: { items: Array<{ key: string; label: string } & Record<string, unknown>>; value: string; format: (n: number) => string; empty?: string }) {
  const max = Math.max(0, ...items.map((i) => Number(i[value]) || 0));
  if (!items.length) return <p className="py-6 text-center text-sm text-muted-foreground">{empty}</p>;
  return (
    <ul className="space-y-3">
      {items.map((i) => {
        const v = Number(i[value]) || 0;
        return (
          <li key={i.key} title={`${i.label}: ${format(v)}`}>
            <div className="flex justify-between gap-3 text-sm">
              <span className="min-w-0 truncate">{i.label}</span>
              <span className="shrink-0 tabular-nums text-muted-foreground">{format(v)}</span>
            </div>
            <div className="mt-1.5 h-1.5 rounded-full bg-muted">
              <div className="h-full rounded-full bg-foreground/40" style={{ width: `${max && v ? Math.max(1.5, (v / max) * 100) : 0}%` }} />
            </div>
          </li>
        );
      })}
    </ul>
  );
}

export function KeyValue({ items }: { items: Array<[string, React.ReactNode]> }) {
  return (
    <dl className="divide-y divide-border text-sm">
      {items.map(([k, v]) => (
        <div key={k} className="flex items-baseline justify-between gap-4 py-2">
          <dt className="text-muted-foreground">{k}</dt>
          <dd className="min-w-0 text-right tabular-nums">{v ?? '—'}</dd>
        </div>
      ))}
    </dl>
  );
}
