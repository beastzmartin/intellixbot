'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Check, Circle, Clock, X } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { Skeleton } from '@/components/ui/Skeleton';
import { Analytics, Catalog, Rule, RunDetail, RunSummary, automationsApi } from '@/lib/api/automations.api';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import { STATUS_LABEL } from '@/lib/automations/quick-rules';
import { cn } from '@/lib/utils';
import { ConfirmDialog, Select, StatusPill, errorMessage, inputClass, relativeTime } from './shared';
import { ChevronDown } from 'lucide-react';

const RUN_STATUSES = ['SUCCEEDED', 'SKIPPED', 'PARTIAL', 'FAILED', 'CANCELLED', 'QUEUED', 'RUNNING', 'WAITING'];

export function RunHistoryTab({ initialRuleId, initialRunId }: { initialRuleId?: string; initialRunId?: string }) {
  const { activeWorkspaceId: ws } = useWorkspace();
  const [rules, setRules] = useState<Rule[]>([]);
  const [ruleId, setRuleId] = useState(initialRuleId || '');
  const [status, setStatus] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [runId, setRunId] = useState('');
  const [actionKey, setActionKey] = useState('');
  const [mode, setMode] = useState('LIVE');
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [page, setPage] = useState(1);
  const [data, setData] = useState<{ total: number; runs: RunSummary[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(initialRunId || null);

  useEffect(() => {
    if (ws) automationsApi.list(ws, { sort: 'name' }).then((r) => setRules(r.rules)).catch(() => undefined);
    if (ws) automationsApi.catalog(ws).then(setCatalog).catch(() => undefined);
  }, [ws]);

  const load = useCallback(async () => {
    if (!ws) return;
    try {
      const id = runId.trim();
      const res = await automationsApi.runs(ws, {
        ruleId: ruleId || undefined,
        status: status || undefined,
        from: from ? new Date(`${from}T00:00:00`).toISOString() : undefined,
        to: to ? new Date(`${to}T23:59:59`).toISOString() : undefined,
        runId: /^[0-9a-f-]{36}$/i.test(id) ? id : undefined,
        actionKey: actionKey || undefined,
        mode: mode || undefined,
        page,
      });
      setData(res);
      setError(null);
    } catch (e) {
      setError(errorMessage(e, 'Could not load the run history.'));
      setData({ total: 0, runs: [] });
    }
  }, [ws, ruleId, status, from, to, runId, page, actionKey, mode]);

  useEffect(() => void load(), [load]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-2">
        <Select ariaLabel="Rule" value={ruleId} onChange={(v) => { setRuleId(v); setPage(1); }} placeholder="All rules" options={rules.map((r) => ({ value: r.id, label: r.name }))} className="w-auto max-w-xs" />
        <Select ariaLabel="Result" value={status} onChange={(v) => { setStatus(v); setPage(1); }} placeholder="All results" options={RUN_STATUSES.map((s) => ({ value: s, label: STATUS_LABEL[s] }))} className="w-auto" />
        <label className="text-xs text-muted-foreground">From<input type="date" value={from} onChange={(e) => { setFrom(e.target.value); setPage(1); }} className={cn(inputClass, 'mt-1 w-auto')} /></label>
        <label className="text-xs text-muted-foreground">To<input type="date" value={to} onChange={(e) => { setTo(e.target.value); setPage(1); }} className={cn(inputClass, 'mt-1 w-auto')} /></label>
        <Select ariaLabel="Action" value={actionKey} onChange={(v) => { setActionKey(v); setPage(1); }} placeholder="All actions" options={(catalog?.actions || []).filter((a) => a.availability.state === 'AVAILABLE').map((a) => ({ value: a.key, label: a.label }))} className="w-auto" />
        <Select ariaLabel="Mode" value={mode} onChange={(v) => { setMode(v); setPage(1); }} placeholder="Live and test" options={[{ value: 'LIVE', label: 'Live runs' }, { value: 'TEST', label: 'Test runs' }]} className="w-auto" />
        <input value={runId} onChange={(e) => setRunId(e.target.value)} placeholder="Run ID" aria-label="Run ID" className={cn(inputClass, 'w-56 font-mono text-xs')} />
      </div>
      <Insights />
      {error && <p className="text-sm text-destructive">{error}</p>}
      {data === null ? (
        <div className="space-y-2">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-12 rounded-lg" />)}</div>
      ) : !data.runs.length ? (
        <p className="rounded-xl border border-border bg-surface px-4 py-10 text-center text-sm text-muted-foreground">No runs yet. Runs appear here when a rule that is on is triggered.</p>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-border bg-surface">
          <table className="w-full min-w-[640px] text-[13px]">
            <thead>
              <tr className="border-b border-border text-left text-xs text-muted-foreground">
                <th className="px-4 py-2 font-medium">When</th>
                <th className="px-4 py-2 font-medium">Rule</th>
                <th className="px-4 py-2 font-medium">Trigger</th>
                <th className="px-4 py-2 font-medium">Result</th>
                <th className="px-4 py-2 text-right font-medium">Duration</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border-subtle">
              {data.runs.map((r) => (
                <tr key={r.id} className="cursor-pointer hover:bg-surface-hover" onClick={() => setOpen(r.id)}>
                  <td className="whitespace-nowrap px-4 py-2.5 text-muted-foreground">{relativeTime(r.createdAt)}</td>
                  <td className="px-4 py-2.5">
                    <button type="button" className="text-left text-foreground hover:underline" onClick={(e) => { e.stopPropagation(); setOpen(r.id); }}>{r.ruleName}</button>
                    <span className="ml-1.5 font-mono text-xs text-muted-foreground">{r.mode === 'TEST' ? 'test' : r.version ? `v${r.version}` : ''}</span>
                  </td>
                  <td className="px-4 py-2.5 text-muted-foreground">{r.triggerLabel}</td>
                  <td className="px-4 py-2.5"><StatusPill status={r.status} />{r.error && r.status !== 'SUCCEEDED' && <p className="mt-0.5 line-clamp-1 text-xs text-muted-foreground">{r.error}</p>}</td>
                  <td className="whitespace-nowrap px-4 py-2.5 text-right font-mono text-xs tabular-nums text-muted-foreground">{r.durationMs === null ? '—' : r.durationMs < 1000 ? `${r.durationMs} ms` : `${(r.durationMs / 1000).toFixed(1)} s`}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {data.total > 50 && (
            <div className="flex items-center justify-between border-t border-border px-4 py-2 text-xs text-muted-foreground">
              <span>Page {page} of {Math.ceil(data.total / 50)}</span>
              <div className="flex gap-2">
                <Button size="sm" variant="ghost" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>Previous</Button>
                <Button size="sm" variant="ghost" disabled={page * 50 >= data.total} onClick={() => setPage((p) => p + 1)}>Next</Button>
              </div>
            </div>
          )}
        </div>
      )}
      <RunDrawer runId={open} onClose={() => { setOpen(null); void load(); }} />
    </div>
  );
}

const STEP_ICON: Record<string, React.ReactNode> = {
  SUCCEEDED: <Check className="h-3.5 w-3.5 text-success" aria-hidden />,
  FAILED: <X className="h-3.5 w-3.5 text-destructive" aria-hidden />,
  UNKNOWN: <X className="h-3.5 w-3.5 text-warning" aria-hidden />,
  WAITING: <Clock className="h-3.5 w-3.5 text-info" aria-hidden />,
};

export function RunDrawer({ runId, onClose }: { runId: string | null; onClose: () => void }) {
  const { activeWorkspaceId: ws } = useWorkspace();
  const [run, setRun] = useState<RunDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { hasPermission } = useWorkspace();
  const [pending, setPending] = useState<{ index: number; decision: 'RETRY' | 'DONE'; unknown: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const act = async () => {
    if (!ws || !run || !pending) return;
    setBusy(true);
    try {
      setRun(await automationsApi.resolveStep(ws, run.id, pending.index, pending.decision, pending.unknown));
      setPending(null);
    } catch (e) {
      setError(errorMessage(e));
      setPending(null);
    } finally {
      setBusy(false);
    }
  };
  useEffect(() => {
    setRun(null);
    setError(null);
    if (ws && runId) automationsApi.run(ws, runId).then(setRun).catch((e) => setError(errorMessage(e)));
  }, [ws, runId]);

  return (
    <Dialog open={Boolean(runId)} onClose={onClose} variant="side" title={run ? run.ruleName : 'Run'} className="max-w-xl">
      <div className="flex-1 overflow-y-auto px-5 py-4">
      {error && <p className="text-sm text-destructive">{error}</p>}
      {!run && !error && <Skeleton className="h-64" />}
      {run && (
        <div className="space-y-6 text-[13px]">
          <section className="space-y-1.5">
            <StatusPill status={run.status} />
            {run.error && <p className="text-muted-foreground">{run.error}</p>}
            <dl className="grid grid-cols-[110px_1fr] gap-y-1 text-xs">
              <dt className="text-muted-foreground">Trigger</dt><dd>{run.triggerLabel}</dd>
              <dt className="text-muted-foreground">Started</dt><dd>{new Date(run.createdAt).toLocaleString()}</dd>
              <dt className="text-muted-foreground">Rule version</dt><dd>v{run.version}: {run.versionSummary}</dd>
              {run.resourceType === 'task' && run.resourceId && (<><dt className="text-muted-foreground">Task</dt><dd><Link className="hover:underline" href={`/tasks/${run.resourceId}`}>Open task</Link></dd></>)}
              {run.wakeAt && (<><dt className="text-muted-foreground">Resumes</dt><dd>{new Date(run.wakeAt).toLocaleString()}</dd></>)}
              <dt className="text-muted-foreground">Run ID</dt><dd className="font-mono">{run.id}</dd>
              <dt className="text-muted-foreground">Correlation</dt><dd className="font-mono">{run.correlationId}</dd>
            </dl>
          </section>

          <section>
            <h3 className="mb-2 text-xs font-medium text-muted-foreground">Conditions</h3>
            {!run.conditions?.length ? (
              <p className="text-muted-foreground">No conditions: the rule runs every time.</p>
            ) : (
              <ul className="space-y-1">
                {run.conditions.map((c, i) => (
                  <li key={`${c.id}${i}`} className="flex gap-2">
                    {c.passed ? <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-success" aria-label="Passed" /> : <X className="mt-0.5 h-3.5 w-3.5 shrink-0 text-destructive" aria-label="Did not pass" />}
                    <span>{c.reason}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section>
            <h3 className="mb-2 text-xs font-medium text-muted-foreground">Actions</h3>
            {!run.steps.length ? (
              <p className="text-muted-foreground">No actions ran.</p>
            ) : (
              <ol className="relative space-y-3 border-l border-border pl-5">
                {run.steps.map((s) => (
                  <li key={s.index} className="relative">
                    <span className="absolute -left-[27px] top-0.5 flex h-4 w-4 items-center justify-center rounded-full bg-surface">
                      {STEP_ICON[s.status] || <Circle className="h-3 w-3 text-muted-foreground" aria-hidden />}
                    </span>
                    <p className="font-medium text-foreground">{s.index + 1}. {s.label}</p>
                    <p className="text-xs text-muted-foreground">
                      {STATUS_LABEL[s.status] || s.status}
                      {s.attempts > 1 && ` after ${s.attempts} attempts`}
                      {s.finishedAt && ` · ${new Date(s.finishedAt).toLocaleTimeString()}`}
                    </p>
                    {s.error && <p className="mt-0.5 text-xs text-destructive">{s.error}</p>}
                    {s.deliveries?.length > 0 && (
                      <ul className="mt-1 space-y-0.5 text-xs text-muted-foreground">
                        {Object.entries(s.deliveries.reduce<Record<string, number>>((m, d) => ({ ...m, [`${d.channel}:${d.status}`]: (m[`${d.channel}:${d.status}`] || 0) + 1 }), {})).map(([k, n]) => {
                          const [channel, st] = k.split(':');
                          return <li key={k}>Delivery ({channel.toLowerCase().replace('_', '-')}): {n} {st.toLowerCase()}</li>;
                        })}
                        {s.deliveries[0]?.billing && <li>Billing: {s.deliveries[0].billing}{s.deliveries.some((d) => d.ledgerRef) ? ` · ledger ${s.deliveries.find((d) => d.ledgerRef)?.ledgerRef}` : ''}</li>}
                      </ul>
                    )}
                    {s.retryable && hasPermission('automation.activate') && (
                      <div className="mt-1.5 flex gap-1.5">
                        <Button size="sm" variant="outline" onClick={() => setPending({ index: s.index, decision: 'RETRY', unknown: s.status === 'UNKNOWN' })}>{s.status === 'UNKNOWN' ? 'It did not happen: retry' : 'Retry'}</Button>
                        {s.status === 'UNKNOWN' && <Button size="sm" variant="ghost" onClick={() => setPending({ index: s.index, decision: 'DONE', unknown: true })}>It happened: mark done</Button>}
                      </div>
                    )}
                    {s.output && Object.keys(s.output).length > 0 && (
                      <p className="mt-0.5 font-mono text-xs text-muted-foreground">{Object.entries(s.output).map(([k, v]) => `${k}: ${String(v)}`).join(' · ')}</p>
                    )}
                  </li>
                ))}
              </ol>
            )}
          </section>

          <details>
            <summary className="cursor-pointer text-xs font-medium text-muted-foreground">Values the rule saw</summary>
            <dl className="mt-2 grid grid-cols-[160px_1fr] gap-y-1 font-mono text-xs">
              {Object.entries(run.variables || {}).map(([k, v]) => (
                <React.Fragment key={k}><dt className="text-muted-foreground">{k}</dt><dd className="break-all">{Array.isArray(v) ? v.join(', ') : String(v ?? '')}</dd></React.Fragment>
              ))}
            </dl>
          </details>
        </div>
      )}
      </div>
      <ConfirmDialog
        open={Boolean(pending)}
        title={pending?.decision === 'DONE' ? 'Mark this action as done?' : 'Retry this action?'}
        body={pending?.unknown
          ? pending.decision === 'DONE'
            ? 'You checked and the action did happen. The run continues with the next action; nothing is repeated.'
            : 'You checked and the action did not happen. It runs again now; earlier actions are not repeated.'
          : 'This action runs again now. Actions that already succeeded are not repeated.'}
        confirmLabel={pending?.decision === 'DONE' ? 'Mark done' : 'Retry'}
        busy={busy}
        onClose={() => setPending(null)}
        onConfirm={() => void act()}
      />
    </Dialog>
  );
}

/** Compact analytics from real run data. Automation success and message delivery are shown separately. */
function Insights() {
  const { activeWorkspaceId: ws } = useWorkspace();
  const [open, setOpen] = useState(false);
  const [days, setDays] = useState('30');
  const [a, setA] = useState<Analytics | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    if (!ws || !open) return;
    setA(null);
    automationsApi.analytics(ws, { from: new Date(Date.now() - Number(days) * 86_400_000).toISOString() }).then(setA).catch((e) => setErr(errorMessage(e)));
  }, [ws, open, days]);
  const ms = (v: number | null) => (v === null ? '—' : v < 1000 ? `${v} ms` : `${(v / 1000).toFixed(1)} s`);
  return (
    <section className="rounded-xl border border-border bg-surface">
      <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open} className="flex w-full items-center justify-between px-4 py-3 text-left">
        <span>
          <span className="block text-[13px] font-medium text-foreground">Insights</span>
          <span className="block text-xs text-muted-foreground">Success rate, failures, actions and messages from real runs</span>
        </span>
        <ChevronDown className={cn('h-4 w-4 text-muted-foreground transition-transform', open && 'rotate-180')} aria-hidden />
      </button>
      {open && (
        <div className="space-y-4 border-t border-border-subtle px-4 py-3 text-[13px]">
          <Select ariaLabel="Period" value={days} onChange={setDays} options={[{ value: '7', label: 'Last 7 days' }, { value: '30', label: 'Last 30 days' }, { value: '90', label: 'Last 90 days' }]} className="w-auto" />
          {err && <p className="text-destructive">{err}</p>}
          {!a && !err && <Skeleton className="h-24" />}
          {a && (
            <>
              <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                {[
                  ['Runs', a.runs.total],
                  ['Success rate', a.successRate === null ? '—' : `${a.successRate}%`],
                  ['Failed', a.runs.failed + a.runs.partial],
                  ['Average duration', ms(a.averageDurationMs)],
                ].map(([l, v]) => (
                  <div key={l as string}><dt className="text-xs text-muted-foreground">{l}</dt><dd className="font-mono text-lg tabular-nums">{v}</dd></div>
                ))}
              </dl>
              <p className="text-xs text-muted-foreground">{a.runs.succeeded} succeeded · {a.runs.skipped} skipped (conditions, limits) · {a.runs.cancelled} cancelled · {a.runs.inProgress} in progress</p>
              <div className="grid gap-4 md:grid-cols-2">
                <div>
                  <h4 className="mb-1 text-xs font-medium text-muted-foreground">Most used rules</h4>
                  {a.topRules.length ? <ul className="space-y-1">{a.topRules.map((r) => <li key={r.ruleId} className="flex justify-between gap-2"><span className="truncate">{r.name}</span><span className="font-mono tabular-nums text-muted-foreground">{r.runs}</span></li>)}</ul> : <p className="text-muted-foreground">No runs in this period.</p>}
                </div>
                <div>
                  <h4 className="mb-1 text-xs font-medium text-muted-foreground">Most frequent failures</h4>
                  {a.topFailures.length ? <ul className="space-y-1">{a.topFailures.map((f, i) => <li key={i} className="flex justify-between gap-2"><span className="line-clamp-2">{f.reason}</span><span className="font-mono tabular-nums text-muted-foreground">{f.count}</span></li>)}</ul> : <p className="text-muted-foreground">No failures.</p>}
                </div>
                <div>
                  <h4 className="mb-1 text-xs font-medium text-muted-foreground">Actions</h4>
                  {a.actions.length ? <ul className="space-y-1">{a.actions.map((x) => <li key={x.key} className="flex justify-between gap-2"><span className="truncate">{x.label}</span><span className="font-mono tabular-nums text-muted-foreground">{x.succeeded}/{x.total}{x.failed ? ` · ${x.failed} failed` : ''}</span></li>)}</ul> : <p className="text-muted-foreground">No actions ran.</p>}
                </div>
                <div>
                  <h4 className="mb-1 text-xs font-medium text-muted-foreground">Messages sent by automations (delivery)</h4>
                  {a.messages.length ? <ul className="space-y-1">{a.messages.map((m) => <li key={m.channel} className="flex justify-between gap-2"><span>{m.channel.toLowerCase().replace('_', '-')}</span><span className="font-mono tabular-nums text-muted-foreground">{m.delivered}/{m.initiated} delivered{m.failed ? ` · ${m.failed} failed` : ''}{m.chargedMinor ? ` · charged ${m.chargedMinor}` : ''}</span></li>)}</ul> : <p className="text-muted-foreground">No messages in this period.</p>}
                </div>
              </div>
            </>
          )}
        </div>
      )}
    </section>
  );
}
