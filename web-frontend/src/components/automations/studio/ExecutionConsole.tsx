'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { ChevronDown, ChevronUp, FlaskConical, History, ListChecks, Play, RefreshCw } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { ApiError } from '@/lib/api/errors';
import { automationStudioApi, type RunDetail, type RunListItem } from '@/lib/api/automation-studio.api';
import { formatDuration, reasonText, simStatusText, simTone, type SimulationResult } from '@/lib/automations/governance';
import { deliveryText, deliveryTone, isMessageStep, type StepDeliveries } from '@/lib/automations/deliveries';
import { formatMinor, type DefinitionNode, type WorkflowDefinition } from '@/lib/automations/studio';
import { runStateOfSimulation, runStateOfStep, type RunState } from '@/lib/automations/canvas';
import { PORT_LABEL, type PlacedIssue } from '@/lib/automations/graph';
import { cn } from '@/lib/utils';
import { IssueList } from './Panels';

const INPUT = 'h-8 w-full rounded-lg border border-input-border bg-input px-2.5 text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-ring';
const humanize = (s: string) => s.charAt(0) + s.slice(1).toLowerCase().replace(/_/g, ' ');
const TERMINAL = new Set(['SUCCEEDED', 'FAILED', 'CANCELLED', 'EXPIRED']);
const runTone = (s: string): 'success' | 'destructive' | 'warning' | 'secondary' => (s === 'SUCCEEDED' ? 'success' : s === 'FAILED' || s === 'EXPIRED' ? 'destructive' : s === 'PAUSED' || s === 'WAITING' ? 'warning' : 'secondary');

export type ConsoleTab = 'problems' | 'test' | 'runs';

function Payload({ label, value }: { label: string; value: unknown }) {
  if (value === null || value === undefined || (typeof value === 'object' && !Array.isArray(value) && !Object.keys(value as object).length)) return null;
  return (
    <details className="mt-1.5">
      <summary className="cursor-pointer text-[11px] text-muted-foreground hover:text-foreground">{label}</summary>
      <pre className="mt-1 max-h-48 overflow-auto rounded-md border border-border bg-canvas p-2 font-mono text-[11px] leading-4 text-foreground">{JSON.stringify(value, null, 2)}</pre>
    </details>
  );
}

/**
 * Bottom console. Problems come from the server validator; a test is the server's simulation (nothing is sent,
 * saved, reserved or charged); runs and their steps are read from the run history as the server stores them,
 * with money detail only for people who can view billing.
 */
export function ExecutionConsole({
  open,
  onToggle,
  tab,
  setTab,
  height,
  onResize,
  ruleId,
  workspaceId,
  def,
  issues,
  titleOf,
  onFocusIssue,
  onFocusNode,
  onRunStates,
  canManage,
  liveRunAllowed,
  liveRunReason,
}: {
  open: boolean;
  onToggle: () => void;
  tab: ConsoleTab;
  setTab: (t: ConsoleTab) => void;
  height: number;
  onResize: (h: number) => void;
  ruleId: string | null;
  workspaceId: string;
  def: WorkflowDefinition;
  issues: PlacedIssue[];
  titleOf: (n: DefinitionNode) => string;
  onFocusIssue: (i: PlacedIssue) => void;
  onFocusNode: (id: string) => void;
  onRunStates: (m: Map<string, RunState>, label: string | null) => void;
  canManage: boolean;
  liveRunAllowed: boolean;
  liveRunReason: string | null;
}) {
  const resizing = useRef<{ sy: number; h: number } | null>(null);
  useEffect(() => {
    const move = (e: PointerEvent) => {
      if (resizing.current) onResize(Math.min(window.innerHeight * 0.7, Math.max(160, resizing.current.h - (e.clientY - resizing.current.sy))));
    };
    const up = () => (resizing.current = null);
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    return () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
  }, [onResize]);

  const errors = issues.filter((i) => i.severity === 'ERROR').length;
  const nodeName = (id: string) => {
    const n = def.nodes.find((x) => x.id === id);
    return n ? titleOf(n) : id;
  };
  const tabs: Array<{ id: ConsoleTab; label: string; icon: typeof ListChecks; count?: number }> = [
    { id: 'problems', label: 'Problems', icon: ListChecks, count: issues.length },
    { id: 'test', label: 'Test run', icon: FlaskConical },
    { id: 'runs', label: 'Runs', icon: History },
  ];

  return (
    <section aria-label="Execution console" className="relative shrink-0 border-t border-border bg-surface" style={{ height: open ? height : 40 }}>
      {open && (
        <div
          role="separator"
          aria-orientation="horizontal"
          aria-label="Resize the console"
          tabIndex={0}
          onKeyDown={(e) => {
            if (e.key === 'ArrowUp') onResize(Math.min(window.innerHeight * 0.7, height + 24));
            if (e.key === 'ArrowDown') onResize(Math.max(160, height - 24));
          }}
          onPointerDown={(e) => (resizing.current = { sy: e.clientY, h: height })}
          className="absolute -top-1 left-0 z-10 h-2 w-full cursor-row-resize hover:bg-primary/20 focus-visible:bg-primary/30 focus-visible:outline-none"
        />
      )}
      <div className="flex h-10 items-center gap-1 border-b border-border px-2" role="tablist" aria-label="Console">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={open && tab === t.id}
            aria-controls={`console-${t.id}`}
            onClick={() => {
              setTab(t.id);
              if (!open) onToggle();
            }}
            className={cn(
              'inline-flex h-7 items-center gap-1.5 rounded-md px-2.5 text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
              open && tab === t.id ? 'bg-surface-active text-foreground' : 'text-muted-foreground hover:bg-surface-hover hover:text-foreground',
            )}
          >
            <t.icon className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
            {t.label}
            {t.count !== undefined && t.count > 0 && <span className={cn('font-mono text-[11px] tabular-nums', errors ? 'text-destructive' : 'text-muted-foreground')}>{t.count}</span>}
          </button>
        ))}
        <button type="button" onClick={onToggle} aria-label={open ? 'Collapse the console' : 'Expand the console'} aria-expanded={open} className="ml-auto inline-flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-surface-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          {open ? <ChevronDown className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" /> : <ChevronUp className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />}
        </button>
      </div>
      {open && (
        <div className="h-[calc(100%-40px)] overflow-y-auto">
          {tab === 'problems' && (
            <div id="console-problems" role="tabpanel" className="p-3">
              {issues.length ? (
                <IssueList issues={issues} def={def} titleOf={titleOf} onFocus={onFocusIssue} />
              ) : (
                <p className="text-xs text-muted-foreground">No problems from the last check. Use Check or Publish to ask the server again.</p>
              )}
            </div>
          )}
          {tab === 'test' && (
            <TestPanel ruleId={ruleId} def={def} nodeName={nodeName} onFocusNode={onFocusNode} onRunStates={onRunStates} canManage={canManage} liveRunAllowed={liveRunAllowed} liveRunReason={liveRunReason} onLiveStarted={() => setTab('runs')} />
          )}
          {tab === 'runs' && <RunsPanel ruleId={ruleId} workspaceId={workspaceId} nodeName={nodeName} onFocusNode={onFocusNode} onRunStates={onRunStates} />}
        </div>
      )}
    </section>
  );
}

function TestPanel({
  ruleId,
  def,
  nodeName,
  onFocusNode,
  onRunStates,
  canManage,
  liveRunAllowed,
  liveRunReason,
  onLiveStarted,
}: {
  ruleId: string | null;
  def: WorkflowDefinition;
  nodeName: (id: string) => string;
  onFocusNode: (id: string) => void;
  onRunStates: (m: Map<string, RunState>, label: string | null) => void;
  canManage: boolean;
  liveRunAllowed: boolean;
  liveRunReason: string | null;
  onLiveStarted: () => void;
}) {
  const [kind, setKind] = useState<'SAMPLE' | 'RECORD'>('SAMPLE');
  const [priority, setPriority] = useState('HIGH');
  const [title, setTitle] = useState('Sample task');
  const [taskId, setTaskId] = useState('');
  const [when, setWhen] = useState('');
  const [result, setResult] = useState<SimulationResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmLive, setConfirmLive] = useState(false);
  const [liveTask, setLiveTask] = useState('');
  const [liveBusy, setLiveBusy] = useState(false);
  const [liveError, setLiveError] = useState<string | null>(null);

  if (!ruleId) return <p id="console-test" role="tabpanel" className="p-3 text-xs text-muted-foreground">Save the draft first. Tests run on the server against the saved automation.</p>;

  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await automationStudioApi.simulate(ruleId, {
        source: 'DEFINITION',
        definition: def,
        input: kind === 'SAMPLE' ? { kind, trigger: { 'task.title': title, 'task.priority': priority }, task: { title, priority } } : { kind, taskId: taskId.trim() },
        scenarioTime: when ? new Date(when).toISOString() : undefined,
      });
      setResult(r);
      const m = new Map<string, RunState>();
      for (const s of r.steps) {
        const st = runStateOfSimulation(s.status);
        if (st) m.set(s.nodeId, st);
      }
      onRunStates(m, 'Simulated test');
    } catch (e) {
      setResult(null);
      onRunStates(new Map(), null);
      setError(e instanceof ApiError ? e.message : 'The test could not run.');
    } finally {
      setBusy(false);
    }
  };

  const startLive = async () => {
    setLiveBusy(true);
    setLiveError(null);
    try {
      await automationStudioApi.startRun(ruleId, { taskId: liveTask.trim() || undefined, idempotencyKey: `studio-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`, note: 'Started from the editor' });
      setConfirmLive(false);
      onLiveStarted();
    } catch (e) {
      setLiveError(e instanceof Error ? e.message : 'The run was not started.');
    } finally {
      setLiveBusy(false);
    }
  };

  return (
    <div id="console-test" role="tabpanel" className="grid grid-cols-1 gap-4 p-3 lg:grid-cols-[280px_minmax(0,1fr)]">
      <div className="space-y-3">
        <p className="text-[11px] leading-4 text-muted-foreground">Dry run of the current editor version on the server. Nothing is sent, saved, queued, reserved or charged.</p>
        <div className="flex gap-1.5" role="radiogroup" aria-label="Test input">
          {(['SAMPLE', 'RECORD'] as const).map((k) => (
            <Button key={k} size="sm" variant={kind === k ? 'secondary' : 'ghost'} role="radio" aria-checked={kind === k} onClick={() => setKind(k)}>
              {k === 'SAMPLE' ? 'Sample values' : 'A real task'}
            </Button>
          ))}
        </div>
        {kind === 'SAMPLE' ? (
          <div className="grid grid-cols-2 gap-2">
            <label className="text-[11px] text-muted-foreground">Task title<input className={cn(INPUT, 'mt-1')} value={title} onChange={(e) => setTitle(e.target.value)} /></label>
            <label className="text-[11px] text-muted-foreground">
              Priority
              <select className={cn(INPUT, 'mt-1')} value={priority} onChange={(e) => setPriority(e.target.value)}>
                {['LOW', 'MEDIUM', 'HIGH', 'URGENT'].map((p) => <option key={p} value={p}>{humanize(p)}</option>)}
              </select>
            </label>
          </div>
        ) : (
          <label className="block text-[11px] text-muted-foreground">Task id (you must be able to open it)<input className={cn(INPUT, 'mt-1 font-mono')} value={taskId} onChange={(e) => setTaskId(e.target.value)} /></label>
        )}
        <label className="block text-[11px] text-muted-foreground">As if it were (optional)<input className={cn(INPUT, 'mt-1')} type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} /></label>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" onClick={run} loading={busy} disabled={busy || (kind === 'RECORD' && !taskId.trim())}>
            <FlaskConical className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
            Run dry test
          </Button>
          {canManage && (
            <Button size="sm" variant="outline" disabled={!liveRunAllowed} onClick={() => setConfirmLive(true)} title={liveRunReason ?? 'Runs the published version for real'}>
              <Play className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
              Live run
            </Button>
          )}
        </div>
        {!liveRunAllowed && liveRunReason && canManage && <p className="text-[11px] text-muted-foreground">Live run: {liveRunReason}</p>}
        {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
      </div>
      <div aria-live="polite">
        {result ? (
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="outline">Simulated</Badge>
              <Badge variant={result.outcome === 'WOULD_SUCCEED' ? 'success' : result.outcome === 'WOULD_PAUSE' ? 'warning' : 'destructive'}>
                {result.outcome === 'WOULD_SUCCEED' ? 'Would succeed' : result.outcome === 'WOULD_PAUSE' ? 'Would pause' : 'Would fail'}
              </Badge>
              {result.billingVisible && result.cost.chargeable.length > 0 && (
                <span className="font-mono text-xs tabular-nums text-foreground">Estimate {result.cost.chargeable.map((c) => formatMinor(c.amountMinor, c.currency)).join(' + ')} · not charged</span>
              )}
              <span className="ml-auto font-mono text-[11px] text-muted-foreground">replay {result.fingerprint.slice(0, 12)}</span>
            </div>
            <ol className="relative space-y-1.5 border-l border-border pl-4">
              {result.steps.map((s) => (
                <li key={s.nodeId} className="relative">
                  <span className={cn('absolute -left-[21px] top-2.5 h-2 w-2 rounded-full', s.status === 'WOULD_RUN' ? 'bg-success' : s.status === 'WOULD_FAIL' ? 'bg-destructive' : s.status === 'WOULD_PAUSE' ? 'bg-warning' : 'bg-muted-foreground/40')} aria-hidden="true" />
                  <div className="rounded-lg border border-border px-3 py-2">
                    <div className="flex items-center justify-between gap-2">
                      <button type="button" onClick={() => onFocusNode(s.nodeId)} className="truncate text-left text-[13px] text-foreground hover:underline">{s.name || nodeName(s.nodeId)}</button>
                      <Badge variant={simTone(s.status)}>{simStatusText(s.status)}</Badge>
                    </div>
                    {s.kind === 'CONDITION' && s.port && <p className="mt-0.5 text-[11px] text-muted-foreground">Took <span className="font-mono">{s.port === 'true' ? 'yes' : s.port === 'false' ? 'no' : s.port}</span></p>}
                    {s.reason && <p className="mt-0.5 text-[11px] text-muted-foreground">{reasonText(s.reason)}</p>}
                    {s.pricing?.kind === 'CHARGEABLE' && s.pricing.amountMinor !== undefined && <p className="mt-0.5 font-mono text-[11px] tabular-nums text-muted-foreground">Estimate {formatMinor(s.pricing.amountMinor, s.pricing.currency)}{s.pricing.fundsRefusal ? ` · ${reasonText(s.pricing.fundsRefusal)}` : ''}</p>}
                    {s.pricing?.kind === 'SERVICE_METERED' && <p className="mt-0.5 text-[11px] text-muted-foreground">Metered by its own service</p>}
                    <Payload label="Input (resolved values)" value={s.input} />
                    <Payload label="Recipients" value={s.recipients} />
                  </div>
                </li>
              ))}
            </ol>
          </div>
        ) : (
          <p className="text-xs text-muted-foreground">Results appear here and on the canvas. Steps that would run are marked, branches not taken are dimmed.</p>
        )}
      </div>
      {confirmLive && (
        <Dialog open onClose={() => setConfirmLive(false)} title="Start a live run?" description="This runs the published version for real: messages are sent, records change, and paid steps are charged at the price in force.">
          <div className="space-y-3">
            <label className="block text-xs text-muted-foreground">Task id (optional)<input className={cn(INPUT, 'mt-1 font-mono')} value={liveTask} onChange={(e) => setLiveTask(e.target.value)} /></label>
            {liveError && <p role="alert" className="text-xs text-destructive">{liveError}</p>}
            <div className="flex justify-end gap-2">
              <Button size="sm" variant="ghost" onClick={() => setConfirmLive(false)}>Cancel</Button>
              <Button size="sm" onClick={startLive} loading={liveBusy}>Start run</Button>
            </div>
          </div>
        </Dialog>
      )}
    </div>
  );
}

function RunsPanel({ ruleId, workspaceId, nodeName, onFocusNode, onRunStates }: { ruleId: string | null; workspaceId: string; nodeName: (id: string) => string; onFocusNode: (id: string) => void; onRunStates: (m: Map<string, RunState>, label: string | null) => void }) {
  const [runs, setRuns] = useState<RunListItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [current, setCurrent] = useState<RunDetail | null>(null);
  const [deliveries, setDeliveries] = useState<Record<string, StepDeliveries>>({});

  const load = useCallback(async () => {
    if (!ruleId) return;
    setError(null);
    try {
      setRuns(await automationStudioApi.runs(workspaceId, ruleId, 20));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Runs could not be loaded');
    }
  }, [ruleId, workspaceId]);
  useEffect(() => {
    void load();
  }, [load]);

  const open = useCallback(async (id: string) => {
    try {
      const r = await automationStudioApi.runDetail(id);
      setCurrent(r);
      setRuns((list) => list && list.map((x) => (x.id === r.id ? { ...x, status: r.execution.status, failureCode: r.execution.failureCode } : x)));
      const m = new Map<string, RunState>();
      for (const s of r.steps) {
        const st = runStateOfStep(s.status);
        if (st) m.set(s.nodeId, st);
      }
      onRunStates(m, `Run ${id.slice(0, 8)}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The run could not be loaded');
    }
  }, [onRunStates]);

  // A run still in progress refreshes every few seconds while it is open here
  // When an open run finishes, refresh the list so its row shows the final status
  const lastStatus = useRef<string | null>(null);
  useEffect(() => {
    const st = current?.execution.status ?? null;
    if (st && lastStatus.current && lastStatus.current !== st && TERMINAL.has(st)) void load();
    lastStatus.current = st;
  }, [current, load]);
  useEffect(() => {
    if (!current || TERMINAL.has(current.execution.status)) return;
    const t = setTimeout(() => void open(current.id), 3000);
    return () => clearTimeout(t);
  }, [current, open]);

  if (!ruleId) return <p id="console-runs" role="tabpanel" className="p-3 text-xs text-muted-foreground">Runs appear once the automation is saved and published.</p>;

  return (
    <div id="console-runs" role="tabpanel" className="grid grid-cols-1 gap-4 p-3 lg:grid-cols-[280px_minmax(0,1fr)]">
      <div>
        <div className="mb-2 flex items-center justify-between">
          <p className="text-xs text-muted-foreground">Latest 20 runs</p>
          <Button size="sm" variant="ghost" onClick={() => void load()} aria-label="Refresh runs"><RefreshCw className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" /></Button>
        </div>
        {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
        {runs && !runs.length && <p className="text-xs text-muted-foreground">No runs yet.</p>}
        <ul className="space-y-0.5">
          {(runs || []).map((r) => (
            <li key={r.id}>
              <button type="button" onClick={() => void open(r.id)} className={cn('flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left transition-colors hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring', current?.id === r.id && 'bg-surface-hover')}>
                <span className="min-w-0">
                  <span className="block font-mono text-[11px] tabular-nums text-foreground">{r.startedAt ? new Date(r.startedAt).toLocaleString() : 'Queued'}</span>
                  <span className="block text-[11px] text-muted-foreground">{humanize(r.triggerKind)}{r.failureCode ? ` · ${reasonText(r.failureCode)}` : ''}</span>
                </span>
                <Badge variant={runTone(r.status)}>{humanize(r.status)}</Badge>
              </button>
            </li>
          ))}
        </ul>
        <Link href="/automations/history" className="mt-2 inline-block text-[11px] text-muted-foreground underline underline-offset-2 hover:text-foreground">All run history</Link>
      </div>
      <div>
        {current ? (
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <Badge variant={runTone(current.execution.status)}>{humanize(current.execution.status)}</Badge>
              <span className="text-muted-foreground">Ran as {current.ranAs.name || 'a member'}</span>
              <span className="text-muted-foreground">· billing {humanize(current.billing.status)}</span>
              {current.execution.pausedReason && <span className="text-warning">· {reasonText(current.execution.pausedReason)}</span>}
              <span className="ml-auto font-mono text-[11px] text-muted-foreground">{current.id.slice(0, 8)}</span>
            </div>
            <ol className="relative space-y-1.5 border-l border-border pl-4">
              {current.steps.map((s) => {
                const st = runStateOfStep(s.status);
                return (
                  <li key={s.id} className="relative">
                    <span className={cn('absolute -left-[21px] top-2.5 h-2 w-2 rounded-full', st === 'completed' ? 'bg-success' : st === 'failed' ? 'bg-destructive' : st === 'waiting' ? 'bg-warning' : st === 'running' ? 'bg-info' : 'bg-muted-foreground/40')} aria-hidden="true" />
                    <div className="rounded-lg border border-border px-3 py-2">
                      <div className="flex items-center justify-between gap-2">
                        <button type="button" onClick={() => onFocusNode(s.nodeId)} className="truncate text-left text-[13px] text-foreground hover:underline">{nodeName(s.nodeId)}</button>
                        <span className="flex items-center gap-2">
                          <span className="font-mono text-[11px] tabular-nums text-muted-foreground">{formatDuration(s.durationMs)}{s.retries ? ` · ${s.retries} retr${s.retries === 1 ? 'y' : 'ies'}` : ''}</span>
                          <Badge variant={runTone(s.status)}>{humanize(s.status)}</Badge>
                        </span>
                      </div>
                      {s.takenPort && s.takenPort !== 'next' && <p className="mt-0.5 text-[11px] text-muted-foreground">Took <span className="font-mono">{PORT_LABEL[s.takenPort] ?? s.takenPort}</span></p>}
                      {(s.failureCode || s.heldReason) && <p className="mt-0.5 text-[11px] text-destructive">{reasonText(s.failureCode || s.heldReason)}</p>}
                      {s.attempts.filter((a) => a.errorCode).map((a) => <p key={a.no} className="mt-0.5 font-mono text-[11px] text-muted-foreground">attempt {a.no}: {a.errorCode}</p>)}
                      {s.billing.state && s.billing.state !== 'NONE' && <p className="mt-0.5 text-[11px] text-muted-foreground">Billing {humanize(s.billing.state)}{s.billing.holdReference ? ` · hold ${s.billing.holdReference}` : ''}</p>}
                      {s.transactions.map((t) => (
                        <p key={t.id} className="mt-0.5 font-mono text-[11px] tabular-nums text-muted-foreground">
                          {humanize(t.direction)} {formatMinor(t.amountMinor, null)} · <Link href={t.link} className="underline underline-offset-2">{t.id.slice(0, 8)}</Link>
                        </p>
                      ))}
                      <Payload label="Output" value={s.output} />
                      {isMessageStep(s) && ['SUCCEEDED', 'FAILED', 'WAITING', 'HELD', 'RUNNING'].includes(s.status) && (
                        deliveries[s.id] ? (
                          <ul className="mt-1.5 space-y-0.5">
                            {deliveries[s.id].deliveries.map((d) => (
                              <li key={d.id} className="flex items-center justify-between gap-2 text-[11px]">
                                <span className="text-muted-foreground">{humanize(d.channel)} · {d.recipient?.name || 'recipient'}{d.billing?.workspaceOwnedChannel ? ' · your own account, no Intellix.Bot charge' : ''}</span>
                                <Badge variant={deliveryTone(d.state)}>{deliveryText(d)}</Badge>
                              </li>
                            ))}
                          </ul>
                        ) : (
                          <button type="button" className="mt-1.5 text-[11px] text-muted-foreground underline underline-offset-2 hover:text-foreground" onClick={() => automationStudioApi.stepDeliveries(current.id, s.id).then((d) => setDeliveries((x) => ({ ...x, [s.id]: d }))).catch((e) => setError(e instanceof Error ? e.message : 'Deliveries could not be loaded'))}>
                            Show deliveries
                          </button>
                        )
                      )}
                    </div>
                  </li>
                );
              })}
            </ol>
          </div>
        ) : (
          <p className="text-xs text-muted-foreground">Pick a run to see each step, its timing, retries, output and billing state on the canvas.</p>
        )}
      </div>
    </div>
  );
}
