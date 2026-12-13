'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { cn } from '@/lib/utils';
import { commandCenterApi, money, num, type Analytics } from '@/lib/api/command-center.api';
import { Empty, ErrorState, LoadingBlock, Metric, Panel, errorMessage } from './primitives';

const SERIES: Array<{ key: 'delivered' | 'accepted' | 'failed' | 'suppressed'; label: string; cls: string }> = [
  { key: 'delivered', label: 'Delivered', cls: 'bg-success' },
  { key: 'accepted', label: 'Accepted, no receipt', cls: 'bg-primary' },
  { key: 'failed', label: 'Failed', cls: 'bg-destructive' },
  { key: 'suppressed', label: 'Suppressed', cls: 'bg-muted-foreground/40' },
];

const pretty = (s: string) => s.charAt(0) + s.slice(1).toLowerCase().replace(/_/g, ' ');

/** All figures are server aggregates over stored deliveries and settled wallet holds; nothing is summed in the browser from raw rows. */
export function AnalyticsView({ ws }: { ws: string }) {
  const [days, setDays] = useState(30);
  const [data, setData] = useState<Analytics | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setData(null);
    try {
      setData(await commandCenterApi.analytics(ws, days));
      setError(null);
    } catch (e) {
      setError(errorMessage(e));
    }
  }, [ws, days]);
  useEffect(() => {
    void load();
  }, [load]);

  if (error) return <ErrorState message={error} onRetry={() => void load()} />;

  const total = data ? data.series.reduce((n, d) => n + d.delivered + d.accepted + d.failed + d.suppressed, 0) : 0;
  const max = data ? Math.max(1, ...data.series.map((d) => d.delivered + d.accepted + d.failed + d.suppressed)) : 1;
  const byChannel = new Map<string, { own: number; official: number; platform: number; cost: number; included: number }>();
  for (const r of data?.bySender || []) {
    const e = byChannel.get(r.channel) || { own: 0, official: 0, platform: 0, cost: 0, included: 0 };
    if (r.sender === 'WORKSPACE_OWN') e.own += r.count;
    else if (r.sender === 'INTELLIX_OFFICIAL') e.official += r.count;
    else e.platform += r.count;
    if (r.billingMode === 'INCLUDED') e.included += r.count;
    e.cost += r.costMinor || 0;
    byChannel.set(r.channel, e);
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2">
        <span className="text-xs text-muted-foreground">Period</span>
        {[7, 30, 90].map((d) => (
          <button
            key={d}
            type="button"
            onClick={() => setDays(d)}
            aria-pressed={days === d}
            className={cn('rounded-md border px-2.5 py-1 text-xs', days === d ? 'border-primary bg-primary/5 text-foreground' : 'border-border text-muted-foreground hover:text-foreground')}
          >
            {d} days
          </button>
        ))}
      </div>

      {!data ? (
        <LoadingBlock rows={5} />
      ) : total === 0 ? (
        <Empty title={`No notifications in the last ${days} days`} />
      ) : (
        <>
          <Panel title="Delivery volume" hint="Per day, by final status">
            <div className="flex h-40 items-end gap-px" role="img" aria-label={`Daily delivery volume over ${days} days`}>
              {data.series.map((d) => {
                const sum = d.delivered + d.accepted + d.failed + d.suppressed;
                return (
                  <div key={d.date} className="flex h-full min-w-0 flex-1 flex-col justify-end" title={`${d.date}: ${sum} (${d.delivered} delivered, ${d.accepted} accepted, ${d.failed} failed, ${d.suppressed} suppressed)`}>
                    {SERIES.map((s) => (d[s.key] ? <div key={s.key} className={s.cls} style={{ height: `${(d[s.key] / max) * 100}%` }} /> : null))}
                  </div>
                );
              })}
            </div>
            <div className="mt-2 flex justify-between text-[11px] text-muted-foreground">
              <span>{data.series[0]?.date}</span>
              <span>{data.series[data.series.length - 1]?.date}</span>
            </div>
            <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-muted-foreground">
              {SERIES.map((s) => (
                <span key={s.key} className="inline-flex items-center gap-1">
                  <span className={cn('h-2 w-2 rounded-sm', s.cls)} aria-hidden />
                  {s.label}
                </span>
              ))}
            </div>
          </Panel>

          <div className="grid gap-4 lg:grid-cols-2">
            <Panel title="By channel and sender" hint={data.costVisible ? 'Cost is what was settled to the wallet for these deliveries.' : 'Costs are hidden: your role has no billing access.'}>
              <table className="w-full text-left text-xs">
                <thead className="text-muted-foreground">
                  <tr>
                    <th scope="col" className="py-1.5 font-medium">Channel</th>
                    <th scope="col" className="py-1.5 text-right font-medium">Your accounts</th>
                    <th scope="col" className="py-1.5 text-right font-medium">Official</th>
                    <th scope="col" className="py-1.5 text-right font-medium">Included</th>
                    {data.costVisible && <th scope="col" className="py-1.5 text-right font-medium">Cost</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {Array.from(byChannel.entries()).map(([ch, e]) => (
                    <tr key={ch}>
                      <td className="py-1.5 text-foreground">{pretty(ch)}</td>
                      <td className="py-1.5 text-right tabular-nums">{ch === 'EMAIL' || ch === 'WHATSAPP' ? num(e.own) : '—'}</td>
                      <td className="py-1.5 text-right tabular-nums">{ch === 'EMAIL' || ch === 'WHATSAPP' ? num(e.official) : num(e.platform)}</td>
                      <td className="py-1.5 text-right tabular-nums">{num(e.included)}</td>
                      {data.costVisible && <td className="py-1.5 text-right tabular-nums">{money(e.cost)}</td>}
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="mt-2 text-[11px] text-muted-foreground">Official fallback used {num(data.fallbackCount)} time{data.fallbackCount === 1 ? '' : 's'}. Meta or SMTP charges on your own accounts are billed by them and are not shown.</p>
            </Panel>

            <Panel title="Failure reasons" hint="Most frequent error codes">
              {data.errors.length === 0 ? (
                <p className="text-xs text-muted-foreground">No failures in this period.</p>
              ) : (
                <ul className="space-y-1.5">
                  {data.errors.map((e) => {
                    const top = data.errors[0].count || 1;
                    return (
                      <li key={`${e.channel}:${e.errorCode}`} className="text-xs">
                        <div className="flex justify-between gap-3">
                          <span className="truncate font-mono text-foreground">{e.errorCode}</span>
                          <span className="shrink-0 tabular-nums text-muted-foreground">{pretty(e.channel)} · {num(e.count)}</span>
                        </div>
                        <div className="mt-0.5 h-1 rounded-full bg-muted">
                          <div className="h-full rounded-full bg-destructive/70" style={{ width: `${(e.count / top) * 100}%` }} />
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </Panel>

            <Panel title="Time to provider" hint="Median seconds from creation to acceptance, for messages sent straight away">
              {data.latency.length === 0 ? (
                <p className="text-xs text-muted-foreground">No timing data in this period.</p>
              ) : (
                <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
                  {data.latency.map((l) => (
                    <Metric key={l.channel} label={pretty(l.channel)} value={l.medianSeconds === null ? '—' : `${l.medianSeconds} s`} note={`${num(l.sample)} messages`} />
                  ))}
                </div>
              )}
            </Panel>

            {data.reconciliation && (
              <Panel title="Reconciliation" hint={data.reconciliation.note}>
                <div className="grid grid-cols-2 gap-4">
                  <Metric label="Settled wallet holds" value={money(data.reconciliation.settledHoldsMinor)} note={`${num(data.reconciliation.settledHolds)} settled, ${num(data.reconciliation.releasedHolds)} released`} />
                  <Metric label="Charges on deliveries" value={money(data.reconciliation.deliveryChargesMinor)} />
                  <Metric
                    label="Difference"
                    value={money(data.reconciliation.differenceMinor)}
                    tone={data.reconciliation.differenceMinor === 0 ? 'success' : 'warning'}
                    note={data.reconciliation.differenceMinor === 0 ? 'Records agree' : 'Check deliveries settled near the period edges'}
                  />
                </div>
              </Panel>
            )}
          </div>
        </>
      )}
    </div>
  );
}
