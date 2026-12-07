'use client';

import React, { useEffect, useState } from 'react';
import { Badge } from '@/components/ui/Badge';
import { Dialog } from '@/components/ui/Dialog';
import { Skeleton } from '@/components/ui/Skeleton';
import { automationStudioApi } from '@/lib/api/automation-studio.api';
import { deliveryText, deliveryTone, isMessageStep, type RunView, type StepDeliveries } from '@/lib/automations/deliveries';
import { formatMinor } from '@/lib/automations/studio';

/** One Automation Studio run: steps, and for "Send a message" steps each recipient's delivery state. */
export function RunDetail({ runId, onClose }: { runId: string | null; onClose: () => void }) {
  const [run, setRun] = useState<RunView | null>(null);
  const [deliveries, setDeliveries] = useState<Record<string, StepDeliveries>>({});
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!runId) return;
    const ctrl = new AbortController();
    setRun(null);
    setDeliveries({});
    setFailed(false);
    automationStudioApi
      .run(runId, ctrl.signal)
      .then(async (r) => {
        setRun(r);
        const out: Record<string, StepDeliveries> = {};
        for (const s of r.steps.filter(isMessageStep)) {
          out[s.id] = await automationStudioApi.stepDeliveries(runId, s.id, ctrl.signal);
        }
        setDeliveries(out);
      })
      .catch(() => !ctrl.signal.aborted && setFailed(true));
    return () => ctrl.abort();
  }, [runId]);

  return (
    <Dialog open={Boolean(runId)} onClose={onClose} variant="side" title="Run details">
      {failed && <p className="text-sm text-muted-foreground">This run could not be loaded.</p>}
      {!run && !failed && <Skeleton className="h-40 rounded-lg" />}
      {run && (
        <ol className="space-y-3">
          {run.steps.map((s) => (
            <li key={s.id} className="rounded-lg border border-border p-3">
              <div className="flex items-center justify-between gap-2">
                <p className="text-[13px] text-foreground">{s.capability.split('@')[0]}</p>
                <Badge variant={s.status === 'SUCCEEDED' ? 'success' : s.status === 'FAILED' ? 'destructive' : 'secondary'}>{s.status}</Badge>
              </div>
              {s.failureCode && <p className="mt-1 text-xs text-muted-foreground">{s.failureCode}</p>}
              {deliveries[s.id] && (
                <ul className="mt-2 divide-y divide-border">
                  {deliveries[s.id].deliveries.length === 0 && <li className="py-1 text-xs text-muted-foreground">Nobody received this (no one eligible).</li>}
                  {deliveries[s.id].deliveries.map((d) => (
                    <li key={d.id} className="flex items-start justify-between gap-2 py-1.5">
                      <div className="min-w-0">
                        <p className="truncate text-xs text-foreground">
                          {d.recipient?.name || 'Recipient'} · {d.channel}
                        </p>
                        <p className="text-[11px] text-muted-foreground">{deliveryText(d)}</p>
                        {d.billing && d.billing.amountMinor > 0 && (
                          <p className="text-[11px] text-muted-foreground tabular-nums">{formatMinor(d.billing.amountMinor, d.billing.currency)}</p>
                        )}
                      </div>
                      <Badge variant={deliveryTone(d.state)}>{d.state.replace(/_/g, ' ').toLowerCase()}</Badge>
                    </li>
                  ))}
                </ul>
              )}
            </li>
          ))}
        </ol>
      )}
    </Dialog>
  );
}
