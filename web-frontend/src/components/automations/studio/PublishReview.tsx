'use client';

import React from 'react';
import Link from 'next/link';
import { AlertCircle, AlertTriangle, CheckCircle2 } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { formatMinor, type DefinitionNode, type WorkflowDefinition } from '@/lib/automations/studio';
import type { Estimate, PublishCheck } from '@/lib/api/automation-studio.api';
import { groupIssues } from '@/lib/automations/canvas';
import type { PlacedIssue } from '@/lib/automations/graph';
import { cn } from '@/lib/utils';

/**
 * Publish review: the server's publish check (graph, fields, connections, permissions, plan, integrations and
 * financial policy), grouped. Each problem jumps to its step. Publishing is only offered when the server said valid;
 * success is only shown after the server accepted the publish.
 */
export function PublishReview({
  open,
  onClose,
  checking,
  check,
  placed,
  checkError,
  estimate,
  def,
  titleOf,
  nextVersion,
  publishing,
  publishError,
  onPublish,
  onFocus,
}: {
  open: boolean;
  onClose: () => void;
  checking: boolean;
  check: PublishCheck | null;
  placed: PlacedIssue[];
  checkError: string | null;
  estimate: Estimate | null;
  def: WorkflowDefinition;
  titleOf: (n: DefinitionNode) => string;
  nextVersion: number;
  publishing: boolean;
  publishError: { text: string; link?: { href: string; label: string } } | null;
  onPublish: () => void;
  onFocus: (i: PlacedIssue) => void;
}) {
  const errors = placed.filter((i) => i.severity === 'ERROR');
  const warnings = placed.filter((i) => i.severity === 'WARNING');
  const groups = groupIssues(placed);
  const range = check?.cost ?? estimate?.range ?? null;
  const spend = estimate?.spend ?? null;
  const overBudget = Boolean(range && spend?.monthlyBudgetMinor !== null && spend?.monthlyBudgetMinor !== undefined && range.maxMinor > spend.monthlyBudgetMinor);
  const paidSteps = estimate?.steps.filter((s) => s.classification === 'PER_USE') ?? [];
  const blockedPaid = paidSteps.filter((s) => s.estimate.kind === 'UNAVAILABLE');

  return (
    <Dialog open={open} onClose={onClose} title={`Publish v${nextVersion}`} description="The server checks the whole workflow again. Runs already in progress keep their version.">
      <div className="space-y-4">
        {checking && <p className="text-sm text-muted-foreground" aria-live="polite">Checking with the server…</p>}
        {checkError && <p role="alert" className="rounded-lg border border-destructive/25 bg-destructive/5 px-3 py-2 text-sm text-destructive">{checkError}</p>}
        {check && !checking && (
          <>
            <div className={cn('flex items-start gap-2 rounded-lg border px-3 py-2.5 text-sm', check.valid ? 'border-success/30 bg-success/5' : 'border-destructive/25 bg-destructive/5')}>
              {check.valid ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-success" strokeWidth={1.5} aria-hidden="true" /> : <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-destructive" strokeWidth={1.5} aria-hidden="true" />}
              <p className="text-foreground">
                {check.valid
                  ? `Ready to publish${warnings.length ? ` with ${warnings.length} note${warnings.length === 1 ? '' : 's'}` : ''}`
                  : `${errors.length} problem${errors.length === 1 ? '' : 's'} to fix first`}
              </p>
            </div>
            {groups.length > 0 && (
              <div className="max-h-64 space-y-3 overflow-y-auto">
                {groups.map((g) => (
                  <section key={g.area} aria-label={g.area}>
                    <h3 className="text-xs font-medium text-foreground">{g.area} <span className="font-mono font-normal text-muted-foreground">{g.items.length}</span></h3>
                    <ul className="mt-1 space-y-0.5">
                      {g.items.map((i, k) => {
                        const n = i.nodeId ? def.nodes.find((x) => x.id === i.nodeId) : null;
                        return (
                          <li key={k}>
                            <button type="button" onClick={() => onFocus(i)} className="flex w-full gap-2 rounded-md px-1.5 py-1 text-left text-[13px] transition-colors hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                              {i.severity === 'ERROR' ? <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-destructive" strokeWidth={1.5} aria-hidden="true" /> : <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground" strokeWidth={1.5} aria-hidden="true" />}
                              <span>
                                <span className="text-foreground">{i.message}</span>
                                <span className="block text-[11px] text-muted-foreground">{n ? titleOf(n) : i.edgeId ? 'A connection' : 'Workflow'} · <span className="font-mono">{i.code}</span></span>
                              </span>
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  </section>
                ))}
              </div>
            )}
            <section aria-label="Cost" className="rounded-lg border border-border px-3 py-2.5">
              <h3 className="text-xs font-medium text-foreground">Cost per run</h3>
              {range ? (
                <p className="mt-1 font-mono text-sm tabular-nums text-foreground">{range.exact ? formatMinor(range.minMinor, range.currency) : `${formatMinor(range.minMinor, range.currency)} – ${formatMinor(range.maxMinor, range.currency)}`}</p>
              ) : paidSteps.length ? (
                <p className="mt-1 text-xs text-muted-foreground">{estimate?.billingVisible ? 'No priced paid steps.' : 'Amounts are visible to people who can view billing.'}</p>
              ) : (
                <p className="mt-1 text-xs text-muted-foreground">No paid steps. Each run counts toward your monthly runs.</p>
              )}
              {blockedPaid.length > 0 && <p className="mt-1 text-xs text-destructive">{blockedPaid.length} paid step{blockedPaid.length === 1 ? ' is' : 's are'} blocked until the Central Wallet contract is approved (AUTO-BLK-001).</p>}
              {overBudget && <p className="mt-1 text-xs text-destructive">One run can cost more than the monthly automation budget.</p>}
              {spend?.paused && <p className="mt-1 text-xs text-destructive">Automation spending is paused: paid steps will wait.</p>}
              {spend?.walletAvailableMinor !== undefined && range && range.maxMinor > spend.walletAvailableMinor && <p className="mt-1 text-xs text-warning">The wallet holds less than one run can cost. Paid steps follow their “if funds short” setting.</p>}
              <p className="mt-1.5 text-[11px] text-muted-foreground">Publishing approves no spending. Each paid step is quoted and held when it runs.</p>
            </section>
          </>
        )}
        {publishError && (
          <p role="alert" className="rounded-lg border border-destructive/25 bg-destructive/5 px-3 py-2 text-sm text-destructive">
            {publishError.text} {publishError.link && <Link href={publishError.link.href} className="underline underline-offset-2">{publishError.link.label}</Link>}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <Button variant="ghost" size="sm" onClick={onClose}>Cancel</Button>
          <Button size="sm" onClick={onPublish} loading={publishing} disabled={checking || !check?.valid || publishing}>Publish v{nextVersion}</Button>
        </div>
      </div>
    </Dialog>
  );
}
