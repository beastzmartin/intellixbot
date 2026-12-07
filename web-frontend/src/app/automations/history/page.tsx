'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Skeleton } from '@/components/ui/Skeleton';
import { RunDetail } from '@/components/automations/RunDetail';
import { automationStudioApi } from '@/lib/api/automation-studio.api';
import { ApiError } from '@/lib/api/errors';
import { formatDuration, reasonText, type HistoryRun, type Metrics } from '@/lib/automations/governance';
import { formatMinor } from '@/lib/automations/studio';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';

const INPUT =
  'h-8 rounded-lg border border-input-border bg-input px-2.5 text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-ring';
const localDate = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const pct = (n: number | null) => (n === null ? '—' : `${Math.round(n * 100)}%`);
const when = (iso: string) => new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(iso));

/** Execution history and metrics. Windows are local days in your time zone; money only with billing access. */
export default function AutomationHistoryPage() {
  const { activeWorkspaceId } = useWorkspace();
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const [from, setFrom] = useState(localDate(new Date(Date.now() - 29 * 86_400_000)));
  const [to, setTo] = useState(localDate(new Date()));
  const [status, setStatus] = useState('');
  const [metrics, setMetrics] = useState<Metrics | null>(null);
  const [runs, setRuns] = useState<HistoryRun[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [restricted, setRestricted] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [openRun, setOpenRun] = useState<string | null>(null);

  const load = useCallback(
    async (more?: string) => {
      if (!activeWorkspaceId) return;
      setLoading(true);
      setError(null);
      try {
        const q = { from, to, tz, status: status || undefined };
        const [m, h] = await Promise.all([
          more ? Promise.resolve(null) : automationStudioApi.analytics(activeWorkspaceId, q),
          automationStudioApi.history(activeWorkspaceId, { ...q, cursor: more }),
        ]);
        if (m) setMetrics(m);
        setRuns((r) => (more ? [...r, ...h.runs] : h.runs));
        setCursor(h.nextCursor);
        setRestricted(h.restricted);
      } catch (e) {
        setError(e instanceof ApiError ? e.message : 'History could not be loaded.');
      } finally {
        setLoading(false);
      }
    },
    [activeWorkspaceId, from, to, tz, status],
  );
  useEffect(() => void load(), [load]);

  const p = metrics?.performance;
  return (
    <div className="space-y-5">
      <div className="border-b border-border pb-4">
        <Link href="/automations" className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground">
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" /> Automations
        </Link>
        <h1 className="mt-1 text-lg text-foreground">History and usage</h1>
        <p className="text-xs text-muted-foreground">Days are counted in {tz}. Wallet budgets use calendar months in UTC.</p>
      </div>
      <div className="flex flex-wrap items-end gap-2">
        <label className="text-xs text-muted-foreground">
          From <input type="date" className={INPUT} value={from} onChange={(e) => setFrom(e.target.value)} />
        </label>
        <label className="text-xs text-muted-foreground">
          To <input type="date" className={INPUT} value={to} onChange={(e) => setTo(e.target.value)} />
        </label>
        <label className="text-xs text-muted-foreground">
          Status{' '}
          <select className={INPUT} value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">All</option>
            {['SUCCEEDED', 'FAILED', 'PAUSED', 'RUNNING', 'WAITING', 'CANCELLED', 'EXPIRED'].map((s) => (
              <option key={s} value={s}>{s.charAt(0) + s.slice(1).toLowerCase()}</option>
            ))}
          </select>
        </label>
      </div>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      {!metrics && loading && <Skeleton className="h-24 rounded-xl" />}
      {metrics && p && (
        <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {[
            ['Runs', String(p.runs)],
            ['Succeeded', pct(p.successRate)],
            ['Typical duration', formatDuration(p.durationMs.p50)],
            ['Blocked', String(metrics.blocked.runs)],
            ['Failed steps', String(metrics.reliability.failedSteps)],
            ['Retries', String(metrics.reliability.retries)],
            ['In billing review', String(metrics.reliability.billingReviews)],
            ...(metrics.spend
              ? metrics.spend.totals.map((t) => [`Spent (${t.currency})`, formatMinor(t.spent, t.currency)] as [string, string])
              : [['Spend', 'Needs billing access'] as [string, string]]),
          ].map(([k, v]) => (
            <div key={k} className="rounded-xl border border-border p-3">
              <dt className="text-[11px] text-muted-foreground">{k}</dt>
              <dd className="mt-1 text-sm tabular-nums text-foreground">{v}</dd>
            </div>
          ))}
        </dl>
      )}
      {metrics?.spend && metrics.spend.totals.some((t) => t.pending > 0) && (
        <p className="text-xs text-muted-foreground">
          Pending: {metrics.spend.totals.map((t) => formatMinor(t.pending, t.currency)).join(', ')}. {metrics.spend.pendingReconciliation.explanation}
        </p>
      )}
      {metrics?.budget && metrics.budget.monthlyBudgetMinor !== null && (
        <p className="text-xs text-muted-foreground">
          Budget this month: {formatMinor(metrics.budget.monthlyUsedMinor, metrics.budget.currency)} of {formatMinor(metrics.budget.monthlyBudgetMinor, metrics.budget.currency)} ({pct(metrics.budget.utilization)}).{' '}
          <Link className="underline" href={metrics.links.recharge}>Add credits</Link> · <Link className="underline" href={metrics.links.transactions}>Transactions</Link>
        </p>
      )}
      <section aria-label="Runs" className="overflow-x-auto rounded-xl border border-border">
        <table className="w-full text-left text-xs">
          <thead className="text-muted-foreground">
            <tr>
              {['Automation', 'Ran as', 'Started', 'Status', 'Steps', 'Duration', ...(restricted.length ? [] : ['Charged'])].map((h) => (
                <th key={h} className="px-3 py-2 font-normal">{h}</th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {runs.map((r) => (
              <tr key={r.id} className="hover:bg-muted/40">
                <td className="px-3 py-2 text-foreground">
                  <button
                    type="button"
                    className="min-h-[44px] text-left underline-offset-2 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    onClick={() => setOpenRun(r.id)}
                    aria-label={`Open run of ${r.ruleName}, ${r.status.toLowerCase()}`}
                  >
                    {r.ruleName} <span className="text-muted-foreground">v{r.version}</span>
                  </button>
                </td>
                <td className="px-3 py-2">{r.ranAs.name || 'Member'}</td>
                <td className="px-3 py-2 tabular-nums">{when(r.createdAt)}</td>
                <td className="px-3 py-2">
                  <Badge variant={r.status === 'SUCCEEDED' ? 'success' : r.status === 'FAILED' ? 'destructive' : 'secondary'}>{r.status.toLowerCase()}</Badge>
                  {(r.failureCode || r.pausedReason) && <p className="mt-0.5 text-[11px] text-muted-foreground">{reasonText(r.failureCode || r.pausedReason)}</p>}
                </td>
                <td className="px-3 py-2 tabular-nums">
                  {r.steps.total}{r.steps.failed ? ` · ${r.steps.failed} failed` : ''}{r.steps.retries ? ` · ${r.steps.retries} retries` : ''}
                </td>
                <td className="px-3 py-2 tabular-nums">{formatDuration(r.durationMs)}</td>
                {!restricted.length && (
                  <td className="px-3 py-2 tabular-nums">
                    {r.billing.charges?.length ? r.billing.charges.map((c) => formatMinor(c.spentMinor, c.currency)).join(', ') : '—'}
                  </td>
                )}
              </tr>
            ))}
            {!loading && runs.length === 0 && (
              <tr>
                <td colSpan={7} className="px-3 py-6 text-center text-muted-foreground">No runs in this window.</td>
              </tr>
            )}
          </tbody>
        </table>
      </section>
      {cursor && (
        <Button size="sm" variant="outline" onClick={() => void load(cursor)} loading={loading}>
          Load more
        </Button>
      )}
      <RunDetail runId={openRun} onClose={() => setOpenRun(null)} />
    </div>
  );
}
