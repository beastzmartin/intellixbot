'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { AlertCircle, AlertTriangle } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Dialog } from '@/components/ui/Dialog';
import { Skeleton } from '@/components/ui/Skeleton';
import { ApiError } from '@/lib/api/errors';
import { automationStudioApi, type AdapterMatrix, type Estimate, type Issue, type VersionDiff, type VersionHistory } from '@/lib/api/automation-studio.api';
import { formatMinor, type DefinitionNode, type WorkflowDefinition } from '@/lib/automations/studio';
import { PORT_LABEL, type PlacedIssue } from '@/lib/automations/graph';
import { cn } from '@/lib/utils';
import { INPUT, classText, costText } from '../AutomationBuilder';

const SMALL = 'h-8 rounded-md border border-input-border bg-input px-2 text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-ring disabled:opacity-60';

const CLASS_TEXT: Record<AdapterMatrix['rows'][number]['classification'], string> = {
  FREE: 'Free',
  EXTERNAL: 'Billed by your own provider · no Intellix.Bot charge',
  SERVICE_METERED: 'Metered by its own service',
  WALLET_METERED_BLOCKED: 'Blocked · Central Wallet not approved',
  DEFERRED: 'Not available yet',
};

/**
 * Channel billing from the server's adapter matrix: which sender pays. A workspace's own WhatsApp or SMTP connection
 * is billed by that provider and never carries an Intellix.Bot message charge; platform senders stay blocked for
 * automations until the Central Wallet contract is approved (DEC-215, DEC-249, AUTO-BLK-001).
 */
export function ChannelBilling({ matrix }: { matrix: AdapterMatrix }) {
  const rows = matrix.rows.filter((r) => r.capabilityKey?.startsWith('notifications.') || r.classification === 'WALLET_METERED_BLOCKED');
  if (!rows.length) return null;
  return (
    <div className="mt-3 border-t border-border pt-3">
      <h3 className="text-xs font-medium text-foreground">Message channels</h3>
      <ul className="mt-1.5 space-y-1.5">
        {rows.map((r) => (
          <li key={r.adapter} className="text-[11px] leading-4">
            <span className="block text-foreground">{r.adapter}</span>
            <span className={cn('block', r.classification === 'WALLET_METERED_BLOCKED' ? 'text-destructive' : 'text-muted-foreground')}>
              {CLASS_TEXT[r.classification]}
              {matrix.costVisible && r.billingAuthority ? ` · ${r.billingAuthority}` : ''}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function IssueList({ issues, def, titleOf, onFocus }: { issues: PlacedIssue[]; def: WorkflowDefinition; titleOf: (n: DefinitionNode) => string; onFocus: (i: PlacedIssue) => void }) {
  if (!issues.length) return null;
  return (
    <div>
      <ul className="space-y-1">
        {issues.map((i, k) => {
          const n = i.nodeId ? def.nodes.find((x) => x.id === i.nodeId) : null;
          return (
            <li key={k}>
              <button type="button" onClick={() => onFocus(i)} className="flex w-full gap-2 rounded-md p-1 text-left text-[12px] hover:bg-muted focus:outline-none focus:ring-2 focus:ring-ring">
                {i.severity === 'ERROR' ? <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-destructive" aria-hidden="true" /> : <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />}
                <span>
                  <span className="text-foreground">{i.message}</span>
                  <span className="block text-[11px] text-muted-foreground">
                    {n ? titleOf(n) : i.edgeId ? 'A connection' : 'Workflow'}
                    {i.field ? ` · ${i.field}` : ''} · <span className="font-mono">{i.code}</span>
                  </span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

export function CostBox({ estimate, error, def, titleOf, matrix, usesMessages }: { estimate: Estimate | null; error: string | null; def: WorkflowDefinition; titleOf: (n: DefinitionNode) => string; matrix?: AdapterMatrix | null; usesMessages?: boolean }) {
  const at = estimate ? new Date(estimate.estimatedAt).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' }) : '';
  const range = estimate?.range;
  const paid = estimate?.steps.filter((s) => s.classification === 'PER_USE') ?? [];
  return (
    <div>
      <h2 className="text-sm font-medium text-foreground">Cost per run</h2>
      {error && <p className="mt-2 text-xs text-destructive">{error}</p>}
      {!estimate && !error && <p className="mt-2 text-xs text-muted-foreground">Add an action to see what it costs</p>}
      {estimate && (
        <>
          {range ? (
            <p className="mt-2 font-mono text-lg tabular-nums text-foreground">
              {range.exact ? formatMinor(range.minMinor, range.currency) : `${formatMinor(range.minMinor, range.currency)} – ${formatMinor(range.maxMinor, range.currency)}`}
            </p>
          ) : paid.length ? (
            <p className="mt-2 text-xs text-muted-foreground">{estimate.billingVisible ? 'No paid steps with a price.' : 'Amounts are visible to people who can view billing.'}</p>
          ) : (
            <p className="mt-2 text-xs text-muted-foreground">No paid steps. Each run counts toward your monthly runs.</p>
          )}
          {range && !range.exact && (
            <p className="mt-1 text-[11px] text-muted-foreground">
              The low end is what every run pays now. The high end adds every paid step any branch can reach, parallel paths together, at full price.
              {range.conditionalPaidSteps.length > 0 && ` ${range.conditionalPaidSteps.length} paid step${range.conditionalPaidSteps.length === 1 ? ' runs' : 's run'} only on some branches.`}
              {range.unknownSteps.length > 0 && ` ${range.unknownSteps.length} step${range.unknownSteps.length === 1 ? ' has' : 's have'} no price yet.`}
            </p>
          )}
          {paid.length > 0 && (
            <ul className="mt-3 space-y-1.5">
              {paid.map((s) => {
                const n = def.nodes.find((x) => x.id === s.nodeId);
                return (
                  <li key={s.nodeId} className="flex items-start justify-between gap-2 text-[12px]">
                    <span className="text-foreground">
                      {n ? titleOf(n) : s.title}
                      <span className="block text-[11px] text-muted-foreground">
                        {s.reach === 'UNREACHABLE' ? 'Disconnected in draft' : s.reach === 'CONDITIONAL' ? 'Only on some paths' : 'Every run'} · {classText(s.classification)}
                      </span>
                    </span>
                    <span className="shrink-0 font-mono text-xs tabular-nums text-foreground">{costText(s.estimate)}</span>
                  </li>
                );
              })}
            </ul>
          )}
          {estimate.spend && (
            <dl className="mt-3 space-y-1 border-t border-border pt-2.5 text-[11px] text-muted-foreground">
              {estimate.spend.walletAvailableMinor !== undefined && (
                <div className="flex justify-between gap-2">
                  <dt>Available wallet funds</dt>
                  <dd className="font-mono tabular-nums text-foreground">
                    {formatMinor(estimate.spend.walletAvailableMinor, estimate.spend.walletCurrency ?? range?.currency ?? null)}
                    {estimate.spend.walletHeldMinor ? ` (${formatMinor(estimate.spend.walletHeldMinor, estimate.spend.walletCurrency ?? null)} held)` : ''}
                  </dd>
                </div>
              )}
              {estimate.spend.monthlyBudgetMinor !== null && estimate.spend.monthlyBudgetMinor !== undefined && (
                <div className="flex justify-between gap-2">
                  <dt>Monthly automation budget</dt>
                  <dd className={cn('font-mono tabular-nums', range && range.maxMinor > estimate.spend.monthlyBudgetMinor ? 'text-destructive' : 'text-foreground')}>
                    {formatMinor(estimate.spend.monthlyBudgetMinor, estimate.spend.walletCurrency ?? range?.currency ?? null)}
                    {estimate.spend.monthlyRemainingMinor !== null && estimate.spend.monthlyRemainingMinor !== undefined
                      ? ` · ${formatMinor(estimate.spend.monthlyRemainingMinor, estimate.spend.walletCurrency ?? range?.currency ?? null)} left`
                      : ''}
                  </dd>
                </div>
              )}
              {estimate.spend.runAllowance && (
                <div className="flex justify-between gap-2">
                  <dt>Monthly runs remaining</dt>
                  <dd className="font-mono tabular-nums text-foreground">
                    {estimate.spend.runAllowance.remaining} / {estimate.spend.runAllowance.limit}
                  </dd>
                </div>
              )}
            </dl>
          )}
          {estimate.spend?.paused && <p className="mt-2 text-xs text-destructive">Automation spending is paused: paid steps will wait</p>}
          {range && estimate.spend?.monthlyBudgetMinor !== null && estimate.spend?.monthlyBudgetMinor !== undefined && range.maxMinor > estimate.spend.monthlyBudgetMinor && (
            <p className="mt-2 text-xs text-destructive">
              One run can cost more than the monthly budget ({formatMinor(estimate.spend.monthlyBudgetMinor, range.currency)}), so publishing is refused.
            </p>
          )}
          {usesMessages && matrix && <ChannelBilling matrix={matrix} />}
          <p className="mt-3 border-t border-border pt-3 text-[11px] leading-relaxed text-muted-foreground">
            Estimated at {at}. Prices and limits are checked again when each step runs; this estimate approves no spending.{' '}
            {estimate.billingVisible && <Link href={estimate.billingLink} className="underline underline-offset-2">Billing</Link>}
          </p>
        </>
      )}
    </div>
  );
}

export function VersionsPanel({ ruleId, canManage, dirty, onClose, onRolledBack }: { ruleId: string; canManage: boolean; dirty: boolean; onClose: () => void; onRolledBack: (msg: string) => Promise<void> }) {
  const [h, setH] = useState<VersionHistory | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [from, setFrom] = useState<string>('');
  const [to, setTo] = useState<string>('');
  const [diff, setDiff] = useState<VersionDiff | null>(null);
  const [target, setTarget] = useState<number | null>(null);
  const [note, setNote] = useState('');
  const [discard, setDiscard] = useState(false);
  const [busy, setBusy] = useState(false);
  const [rbIssues, setRbIssues] = useState<Issue[]>([]);

  useEffect(() => {
    automationStudioApi
      .versions(ruleId)
      .then((x) => {
        setH(x);
        const live = x.items.find((i) => i.isActive);
        const prev = x.items.find((i) => !i.isActive);
        setTo(x.draft?.differsFromActive ? 'draft' : String(live?.version ?? ''));
        setFrom(String(x.draft?.differsFromActive ? live?.version ?? '' : prev?.version ?? live?.version ?? ''));
      })
      .catch((e) => setError(e instanceof Error ? e.message : 'History could not be loaded'));
  }, [ruleId]);

  useEffect(() => {
    if (!from || !to || from === to) {
      setDiff(null);
      return;
    }
    automationStudioApi.compare(ruleId, from, to).then(setDiff).catch((e) => setError(e instanceof Error ? e.message : 'Compare failed'));
  }, [ruleId, from, to]);

  const rollback = async () => {
    if (!h || target === null) return;
    setBusy(true);
    setRbIssues([]);
    setError(null);
    try {
      const r = await automationStudioApi.rollback(ruleId, { version: target, expectedActiveVersion: h.activeVersion, discardDraft: discard, note: note.trim() || undefined });
      await onRolledBack(`v${target} is live again as v${r.version}. Runs already in progress keep their version.${r.warnings.length ? ` ${r.warnings.map((w) => w.message).join(' ')}` : ''}`);
    } catch (err) {
      const e = err instanceof ApiError ? err : null;
      const fi = (e?.errors as { fieldIssues?: Issue[] } | undefined)?.fieldIssues;
      if (Array.isArray(fi)) setRbIssues(fi);
      setError(e?.code === 'AUTOMATION_DRAFT_UNPUBLISHED' ? 'The draft has unpublished changes. Tick the box to replace them, or publish them first.' : err instanceof Error ? err.message : 'Rollback failed');
    } finally {
      setBusy(false);
    }
  };

  const options = [...(h?.draft ? [{ v: 'draft', label: 'Draft' }] : []), ...(h?.items || []).map((i) => ({ v: String(i.version), label: `v${i.version}${i.isActive ? ' (live)' : ''}` }))];
  return (
    <Dialog open onClose={onClose} variant="side" title="Version history" description="Published versions never change. Rolling back publishes an earlier one again as a new version.">
      <div className="space-y-5">
        {error && <p role="alert" className="rounded-lg border border-destructive/25 bg-destructive/10 px-3 py-2 text-xs text-destructive">{error}</p>}
        {!h && !error && <Skeleton className="h-40 rounded-xl" />}
        {h && (
          <ol className="space-y-2">
            {h.items.map((i) => (
              <li key={i.versionId} className="rounded-lg border border-border p-3 text-[13px]">
                <div className="flex items-center justify-between gap-2">
                  <span className="flex items-center gap-2">
                    <span className="font-mono tabular-nums text-foreground">v{i.version}</span>
                    {i.isActive && <Badge variant="success">Live</Badge>}
                    {i.restoredFromVersion && <span className="text-[11px] text-muted-foreground">restored from v{i.restoredFromVersion}</span>}
                  </span>
                  {canManage && !i.isActive && i.hasDefinition && (
                    <Button variant="outline" size="sm" onClick={() => { setTarget(i.version); setRbIssues([]); setError(null); }}>Roll back to this</Button>
                  )}
                </div>
                <p className="mt-1 text-[11px] text-muted-foreground">
                  {new Date(i.publishedAt).toLocaleString()} · {i.publishedBy.displayName || 'Someone'} · {i.nodes} steps · {i.runs.total} run{i.runs.total === 1 ? '' : 's'}{i.runs.open ? `, ${i.runs.open} still in progress` : ''}
                </p>
                {i.changeNote && <p className="mt-1 text-[12px] text-foreground">“{i.changeNote}”</p>}
              </li>
            ))}
          </ol>
        )}
        {target !== null && h && (
          <div className="space-y-2 rounded-lg border border-border p-3">
            <p className="text-[13px] font-medium text-foreground">Roll back to v{target}?</p>
            <p className="text-xs text-muted-foreground">v{target} is checked again against today&apos;s permissions, plan, budget and connected automations, then published as v{h.activeVersion + 1}. Runs in progress keep their version.</p>
            <label className="block text-xs text-muted-foreground">
              Why (optional)
              <input className={cn(INPUT, 'mt-1')} value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} />
            </label>
            {(h.draft?.differsFromActive || dirty) && (
              <label className="flex items-center gap-2 text-xs text-foreground">
                <input type="checkbox" checked={discard} onChange={(e) => setDiscard(e.target.checked)} />
                Replace the unpublished draft{dirty ? ' (and unsaved changes here)' : ''}
              </label>
            )}
            {rbIssues.length > 0 && (
              <ul className="list-disc space-y-0.5 pl-4 text-xs text-destructive">
                {rbIssues.map((i, k) => <li key={k}>{i.message}</li>)}
              </ul>
            )}
            <div className="flex gap-2">
              <Button size="sm" onClick={rollback} loading={busy}>Roll back</Button>
              <Button size="sm" variant="ghost" onClick={() => setTarget(null)}>Cancel</Button>
            </div>
          </div>
        )}
        {h && options.length > 1 && (
          <div className="space-y-2">
            <h3 className="text-sm font-medium text-foreground">Compare</h3>
            <div className="flex items-center gap-2">
              <select aria-label="Compare from" className={SMALL} value={from} onChange={(e) => setFrom(e.target.value)}>{options.map((o) => <option key={o.v} value={o.v}>{o.label}</option>)}</select>
              <span className="text-xs text-muted-foreground">→</span>
              <select aria-label="Compare to" className={SMALL} value={to} onChange={(e) => setTo(e.target.value)}>{options.map((o) => <option key={o.v} value={o.v}>{o.label}</option>)}</select>
            </div>
            {diff && <DiffView diff={diff} />}
          </div>
        )}
      </div>
    </Dialog>
  );
}

export function DiffView({ diff }: { diff: VersionDiff }) {
  if (!diff.semanticChange) return <p className="text-xs text-muted-foreground">{diff.layoutOnly ? 'Only the layout differs. Runs behave the same.' : 'No differences.'}</p>;
  const row = (sign: string, text: string, tone: string) => (
    <li className={cn('flex gap-2 font-mono text-[11px]', tone)}>
      <span aria-hidden="true">{sign}</span>
      <span>{text}</span>
    </li>
  );
  return (
    <ul className="space-y-0.5 rounded-lg border border-border p-2">
      {diff.scopeChanged && row('~', 'scope', 'text-foreground')}
      {diff.policyChanged && row('~', 'failure policy', 'text-foreground')}
      {diff.nodes.added.map((n) => <React.Fragment key={`a${n.id}`}>{row('+', `${n.name || n.id} (${n.capability})`, 'text-success')}</React.Fragment>)}
      {diff.nodes.removed.map((n) => <React.Fragment key={`r${n.id}`}>{row('−', `${n.name || n.id} (${n.capability})`, 'text-destructive')}</React.Fragment>)}
      {diff.nodes.changed.filter((c) => c.fields.some((f) => f !== 'position' && f !== 'name')).map((c) => <React.Fragment key={`c${c.id}`}>{row('~', `${c.id}: ${c.fields.filter((f) => f !== 'position').join(', ')}${c.configKeys.length ? ` (${c.configKeys.join(', ')})` : ''}`, 'text-foreground')}</React.Fragment>)}
      {diff.edges.added.map((e, k) => <React.Fragment key={`ea${k}`}>{row('+', `${e.from} → ${e.to} on ${PORT_LABEL[e.port] ?? e.port}`, 'text-success')}</React.Fragment>)}
      {diff.edges.removed.map((e, k) => <React.Fragment key={`er${k}`}>{row('−', `${e.from} → ${e.to} on ${PORT_LABEL[e.port] ?? e.port}`, 'text-destructive')}</React.Fragment>)}
    </ul>
  );
}

