'use client';

import React, { useState } from 'react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { automationStudioApi } from '@/lib/api/automation-studio.api';
import { ApiError } from '@/lib/api/errors';
import { reasonText, simStatusText, simTone, type SimulationResult } from '@/lib/automations/governance';
import { formatMinor, type WorkflowDefinition } from '@/lib/automations/studio';

const INPUT =
  'h-8 w-full rounded-lg border border-input-border bg-input px-2.5 text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-ring';

/**
 * Testing Studio: runs the workflow on sample values or a task you can open, with every action simulated. Nothing
 * is sent, saved, queued, reserved or charged; the server enforces that, this panel only labels it.
 */
export function TestingStudio({
  ruleId,
  definition,
  open,
  onClose,
}: {
  ruleId: string;
  definition: WorkflowDefinition | null;
  open: boolean;
  onClose: () => void;
}) {
  const [kind, setKind] = useState<'SAMPLE' | 'RECORD'>('SAMPLE');
  const [priority, setPriority] = useState('HIGH');
  const [title, setTitle] = useState('Sample task');
  const [taskId, setTaskId] = useState('');
  const [when, setWhen] = useState('');
  const [result, setResult] = useState<SimulationResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      setResult(
        await automationStudioApi.simulate(ruleId, {
          source: definition ? 'DEFINITION' : 'DRAFT',
          definition: definition ?? undefined,
          input:
            kind === 'SAMPLE'
              ? { kind, trigger: { 'task.title': title, 'task.priority': priority }, task: { title, priority } }
              : { kind, taskId: taskId.trim() },
          scenarioTime: when ? new Date(when).toISOString() : undefined,
        }),
      );
    } catch (e) {
      setResult(null);
      setError(e instanceof ApiError ? e.message : 'The test could not run.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onClose={onClose} variant="side" title="Test this automation">
      <div className="space-y-4">
        <p className="text-xs text-muted-foreground">
          A simulation: nothing is sent, saved, queued, reserved or charged. Costs are estimates at today’s prices.
        </p>
        <div className="flex gap-2" role="radiogroup" aria-label="Test input">
          {(['SAMPLE', 'RECORD'] as const).map((k) => (
            <Button key={k} size="sm" variant={kind === k ? 'primary' : 'outline'} onClick={() => setKind(k)} aria-pressed={kind === k}>
              {k === 'SAMPLE' ? 'Sample values' : 'A real task'}
            </Button>
          ))}
        </div>
        {kind === 'SAMPLE' ? (
          <div className="grid grid-cols-2 gap-2">
            <label className="text-xs text-muted-foreground">
              Task title
              <input className={INPUT} value={title} onChange={(e) => setTitle(e.target.value)} />
            </label>
            <label className="text-xs text-muted-foreground">
              Priority
              <select className={INPUT} value={priority} onChange={(e) => setPriority(e.target.value)}>
                {['LOW', 'MEDIUM', 'HIGH', 'URGENT'].map((p) => (
                  <option key={p} value={p}>{p.charAt(0) + p.slice(1).toLowerCase()}</option>
                ))}
              </select>
            </label>
          </div>
        ) : (
          <label className="block text-xs text-muted-foreground">
            Task id (you must be able to open it)
            <input className={INPUT} value={taskId} onChange={(e) => setTaskId(e.target.value)} placeholder="00000000-0000-0000-0000-000000000000" />
          </label>
        )}
        <label className="block text-xs text-muted-foreground">
          As if it were (optional)
          <input className={INPUT} type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} />
        </label>
        <Button size="sm" onClick={run} loading={busy} disabled={busy || (kind === 'RECORD' && !taskId.trim())}>
          Run test
        </Button>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        {result && (
          <section aria-label="Simulated result" className="space-y-3">
            <div className="flex items-center justify-between">
              <Badge variant="outline">Simulated</Badge>
              <Badge variant={result.outcome === 'WOULD_SUCCEED' ? 'success' : result.outcome === 'WOULD_PAUSE' ? 'warning' : 'destructive'}>
                {result.outcome === 'WOULD_SUCCEED' ? 'Would succeed' : result.outcome === 'WOULD_PAUSE' ? 'Would pause' : 'Would fail'}
              </Badge>
            </div>
            <ol className="space-y-2">
              {result.steps.map((s) => (
                <li key={s.nodeId} className="rounded-lg border border-border p-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <p className="truncate text-[13px] text-foreground">{s.name || s.capability.split('@')[0]}</p>
                    <Badge variant={simTone(s.status)}>{simStatusText(s.status)}</Badge>
                  </div>
                  {s.kind === 'CONDITION' && s.port && <p className="mt-1 text-xs text-muted-foreground">Result: {s.port === 'true' ? 'yes' : 'no'}</p>}
                  {s.reason && <p className="mt-1 text-xs text-muted-foreground">{reasonText(s.reason)}</p>}
                  {s.pricing && s.pricing.kind === 'CHARGEABLE' && (
                    <p className="mt-1 text-xs tabular-nums text-muted-foreground">
                      {s.pricing.amountMinor !== undefined ? `Estimated ${formatMinor(s.pricing.amountMinor, s.pricing.currency)}` : 'Paid step'}
                    </p>
                  )}
                  {s.pricing && s.pricing.kind === 'SERVICE_METERED' && <p className="mt-1 text-xs text-muted-foreground">Uses AI credits</p>}
                  {s.recipients && (
                    <p className="mt-1 text-xs text-muted-foreground">
                      To {((s.recipients.groups as string[]) || []).join(', ').toLowerCase().replace(/_/g, ' ') || 'named people'}
                      {(s.recipients.namedMembers as string[])?.length ? ` · ${(s.recipients.namedMembers as string[]).length} named` : ''}
                    </p>
                  )}
                </li>
              ))}
            </ol>
            {result.billingVisible && result.cost.chargeable.length > 0 && (
              <p className="text-xs tabular-nums text-foreground">
                Estimated cost: {result.cost.chargeable.map((c) => formatMinor(c.amountMinor, c.currency)).join(' + ')}
              </p>
            )}
            <p className="text-[11px] text-muted-foreground">Replay id {result.fingerprint.slice(0, 12)}</p>
          </section>
        )}
      </div>
    </Dialog>
  );
}
