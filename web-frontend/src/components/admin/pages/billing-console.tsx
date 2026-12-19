'use client';

import React, { useMemo, useState } from 'react';
import Link from 'next/link';
import { Button } from '@/components/ui/Button';
import { Notice } from '@/components/auth/AuthShell';
import { apiClient } from '@/lib/api/client';
import { day, label, money, moneyMap, num, when } from '@/lib/admin/format';
import { cn } from '@/lib/utils';
import { BILLING_CONSOLE } from '@/lib/admin/billing-console';
import { useAdminAccess } from '../AdminShell';
import { ActionDialog, Choice, Columns, Drawer, Facts, Field, LoadState, PageHeader, Panel, PlainTable, Stat, Status, adminSend, useAdmin } from '../kit';

// ------------------------------------------------------------------ Console sections

export { BILLING_CONSOLE, BILLING_CONSOLE_PATHS } from '@/lib/admin/billing-console';

/** Section bar shown above every Billing Console page. */
export function BillingConsoleBar({ path }: { path: string }) {
  const { can } = useAdminAccess();
  const groups = BILLING_CONSOLE.map((g) => ({ ...g, paths: g.paths.filter((p) => can(p[2])) })).filter((g) => g.paths.length);
  const current = groups.find((g) => g.paths.some((p) => p[0] === path));
  return (
    <nav aria-label="Billing Console" className="mb-6 space-y-2 border-b border-border pb-3">
      <div className="flex flex-wrap items-center gap-1">
        <span className="mr-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Billing Console</span>
        {groups.map((g) => (
          <Link
            key={g.name}
            href={`/super-admin/${g.paths[0][0]}`}
            aria-current={g === current ? 'page' : undefined}
            className={cn(
              'rounded-md px-2.5 py-1 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
              g === current ? 'bg-foreground text-background' : 'text-muted-foreground hover:bg-muted hover:text-foreground',
            )}
          >
            {g.name}
          </Link>
        ))}
      </div>
      {current && current.paths.length > 1 && (
        <div className="flex flex-wrap gap-1.5">
          {current.paths.map(([p, n]) => (
            <Link
              key={p}
              href={`/super-admin/${p}`}
              aria-current={p === path ? 'page' : undefined}
              className={cn('rounded-full border px-3 py-0.5 text-xs', p === path ? 'border-foreground/30 bg-muted font-medium text-foreground' : 'border-border text-muted-foreground hover:text-foreground')}
            >
              {n}
            </Link>
          ))}
        </div>
      )}
    </nav>
  );
}

// ------------------------------------------------------------------ Overview

type Metric<T> = { value: T; definition: string };
type MoneyMap = Record<string, number>;
interface Overview {
  generatedAt: string;
  metrics: {
    activePaidSubscriptions: Metric<number>;
    trials: Metric<number>;
    complimentary: Metric<{ subscriptions: number; moduleGrants: number }>;
    recurringRevenueEstimate: Metric<{ mrr: MoneyMap; arr: MoneyMap }>;
    collectedLast30Days: Metric<{ total: MoneyMap; byProduct: Record<string, MoneyMap> }>;
    paymentSuccess: Metric<{ succeeded: number; failed: number; rate: number | null; windowDays: number }>;
    pendingVerifications: Metric<number>;
    outstanding: Metric<{ amount: MoneyMap; count: number; overdue: number }>;
    pendingRefunds: Metric<{ count: number; amount: MoneyMap }>;
    walletLiabilities: Metric<{ balances: Record<string, MoneyMap>; reserved: Record<string, MoneyMap> }>;
    aiLast30Days: Metric<{ chargedNanos: string; providerCostNanos: string; requests: number }>;
    failedFulfilment: Metric<number>;
    reconciliationExceptions: Metric<{ runId: string; at: string; total: number } | null>;
    upcomingRenewals: Metric<{ subscriptions: number; ownAnchoredModules: number; windowDays: number }>;
  };
  revenue: { months: string[]; series: Array<{ currency: string; values: number[] }> };
}

/** USD nanos (exact integer string) shown as dollars, without floating-point arithmetic on the stored value. */
function usdFromNanos(n: string): string {
  const neg = n.startsWith('-');
  const digits = (neg ? n.slice(1) : n).padStart(10, '0');
  const whole = digits.slice(0, -9).replace(/^0+(?=\d)/, '');
  const cents = digits.slice(-9, -7);
  return `${neg ? '−' : ''}$${Number(whole).toLocaleString()}.${cents}`;
}

function MetricCard({ name, value, definition, href, tone }: { name: string; value: React.ReactNode; definition: string; href?: string; tone?: 'warn' }) {
  const body = (
    <div className={cn('h-full rounded-xl border bg-card p-4 transition-colors', tone === 'warn' ? 'border-amber-500/40' : 'border-border', href && 'hover:border-foreground/30')}>
      <dt className="text-xs font-medium text-muted-foreground">{name}</dt>
      <dd className="mt-1 text-xl font-semibold tabular-nums tracking-tight">{value}</dd>
      <p className="mt-2 text-xs leading-relaxed text-muted-foreground">{definition}</p>
    </div>
  );
  return href ? <Link href={href} className="block focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-xl">{body}</Link> : body;
}

export function BillingOverviewPage() {
  const { data: o, error, loading, reload } = useAdmin<Overview>('/billing/overview');
  const m = o?.metrics;
  return (
    <>
      <PageHeader title="Billing overview" hint="Every figure comes from payments, invoices, wallets and ledgers, with its definition beside it. Estimates are labelled; complimentary grants, wallet credit and unsettled liabilities are never counted as revenue." actions={<Button variant="secondary" size="sm" onClick={() => void reload()}>Refresh</Button>} />
      <LoadState error={error} loading={loading} has={Boolean(o)} onRetry={reload}>
        {m && o && (
          <div className="space-y-8">
            <section aria-labelledby="bo-subs">
              <h2 id="bo-subs" className="mb-3 text-sm font-semibold">Subscriptions</h2>
              <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <MetricCard name="Active paid subscriptions" value={num(m.activePaidSubscriptions.value)} definition={m.activePaidSubscriptions.definition} href="/super-admin/subscriptions" />
                <MetricCard name="Trials" value={num(m.trials.value)} definition={m.trials.definition} />
                <MetricCard name="Complimentary" value={`${num(m.complimentary.value.subscriptions)} · ${num(m.complimentary.value.moduleGrants)} module grants`} definition={m.complimentary.definition} />
                <MetricCard name="Upcoming renewals (14 days)" value={`${num(m.upcomingRenewals.value.subscriptions)} · ${num(m.upcomingRenewals.value.ownAnchoredModules)} modules`} definition={m.upcomingRenewals.definition} />
              </dl>
            </section>
            <section aria-labelledby="bo-money">
              <h2 id="bo-money" className="mb-3 text-sm font-semibold">Money</h2>
              <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <MetricCard name="Recurring revenue (estimate, monthly)" value={moneyMap(m.recurringRevenueEstimate.value.mrr) || '—'} definition={m.recurringRevenueEstimate.definition} />
                <MetricCard name="Collected, last 30 days" value={moneyMap(m.collectedLast30Days.value.total) || '—'} definition={m.collectedLast30Days.definition} href="/super-admin/payments" />
                <MetricCard
                  name="Payment success, last 30 days"
                  value={m.paymentSuccess.value.rate === null ? '—' : `${Math.round(m.paymentSuccess.value.rate * 100)}% (${m.paymentSuccess.value.succeeded}/${m.paymentSuccess.value.succeeded + m.paymentSuccess.value.failed})`}
                  definition={m.paymentSuccess.definition}
                />
                <MetricCard name="Outstanding orders" value={`${moneyMap(m.outstanding.value.amount) || '—'} · ${m.outstanding.value.count}`} definition={m.outstanding.definition} />
              </dl>
              {Object.keys(m.collectedLast30Days.value.byProduct).length > 0 && (
                <Panel title="Collected by product, last 30 days" className="mt-4">
                  <PlainTable rows={Object.entries(m.collectedLast30Days.value.byProduct).map(([purpose, amounts]) => ({ id: purpose, purpose, amounts }))} empty="Nothing collected." columns={[{ key: 'purpose', name: 'Product', render: (r) => label(r.purpose) }, { key: 'a', name: 'Collected', right: true, render: (r) => moneyMap(r.amounts) }]} />
                </Panel>
              )}
            </section>
            <section aria-labelledby="bo-attention">
              <h2 id="bo-attention" className="mb-3 text-sm font-semibold">Needs attention</h2>
              <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <MetricCard name="Pending verifications" value={num(m.pendingVerifications.value)} definition={m.pendingVerifications.definition} href="/super-admin/billing/verifications" tone={m.pendingVerifications.value ? 'warn' : undefined} />
                <MetricCard name="Failed fulfilment" value={num(m.failedFulfilment.value)} definition={m.failedFulfilment.definition} href="/super-admin/billing/reconciliation" tone={m.failedFulfilment.value ? 'warn' : undefined} />
                <MetricCard name="Pending refunds" value={m.pendingRefunds.value.count ? `${num(m.pendingRefunds.value.count)} · ${moneyMap(m.pendingRefunds.value.amount)}` : 'None'} definition={m.pendingRefunds.definition} />
                <MetricCard
                  name="Reconciliation exceptions"
                  value={m.reconciliationExceptions.value ? num(m.reconciliationExceptions.value.total) : 'Not run yet'}
                  definition={m.reconciliationExceptions.definition}
                  href="/super-admin/billing/reconciliation"
                  tone={m.reconciliationExceptions.value?.total ? 'warn' : undefined}
                />
              </dl>
            </section>
            <section aria-labelledby="bo-liab" className="grid gap-4 lg:grid-cols-2">
              <Panel title="Wallet liabilities" hint={m.walletLiabilities.definition}>
                <dl className="grid grid-cols-3 gap-4">
                  {['CASH', 'PREPAID', 'PROMO'].map((k) => (
                    <Stat key={k} name={k === 'CASH' ? 'Money (owed)' : k === 'PREPAID' ? 'Prepaid credit' : 'Promotional credit'} value={moneyMap(m.walletLiabilities.value.balances[k]) || '0'} />
                  ))}
                  <Stat name="Reserved for orders" value={moneyMap(m.walletLiabilities.value.reserved.ORDERS) || '0'} />
                  <Stat name="Reserved for usage" value={moneyMap(m.walletLiabilities.value.reserved.USAGE) || '0'} />
                </dl>
              </Panel>
              <Panel title="AI, last 30 days" hint={m.aiLast30Days.definition}>
                <dl className="grid grid-cols-3 gap-4">
                  <Stat name="Charged to customers" value={usdFromNanos(m.aiLast30Days.value.chargedNanos)} />
                  <Stat name="Provider cost" value={usdFromNanos(m.aiLast30Days.value.providerCostNanos)} />
                  <Stat name="Requests" value={num(m.aiLast30Days.value.requests)} />
                </dl>
              </Panel>
            </section>
            {o.revenue.series.length > 0 && (
              <Panel title="Collected per month, net of refunds" hint="Purchases including their wallet part; wallet top-ups excluded.">
                <Columns labels={o.revenue.months} series={o.revenue.series.map((s) => ({ name: s.currency, values: s.values }))} format={(v) => money(v, o.revenue.series[0]?.currency)} />
              </Panel>
            )}
            <p className="text-xs text-muted-foreground">Generated {when(o.generatedAt)}.</p>
          </div>
        )}
      </LoadState>
    </>
  );
}

// ------------------------------------------------------------------ Reconciliation & audit

export function ReconciliationPage() {
  const { can } = useAdminAccess();
  const queue = useAdmin<any[]>('/billing/reconciliation');
  const runs = useAdmin<any[]>('/billing/migration-runs');
  const wallet = useAdmin<any[]>(can('wallets.read') ? '/billing/wallet-reconciliation' : null);
  const [retry, setRetry] = useState<any | null>(null);
  const [validating, setValidating] = useState(false);
  const [runId, setRunId] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  return (
    <>
      <PageHeader title="Reconciliation & audit" hint="Paid orders that could not be fulfilled, ledger checks, and every migration and validation run with its exceptions." actions={can('payments.manage') && <Button size="sm" onClick={() => setValidating(true)}>Run validation</Button>} />
      {note && <Notice tone="success" className="mb-4">{note}</Notice>}
      <div className="space-y-6">
        <Panel title="Orders needing reconciliation" hint="The customer paid externally but the wallet part could not be taken, so nothing was granted. Retry after the customer tops up, or refund the payment.">
          <LoadState error={queue.error} loading={queue.loading} has={Boolean(queue.data)} onRetry={queue.reload}>
            <PlainTable
              rows={queue.data || []}
              empty="Nothing to reconcile."
              columns={[
                { key: 'w', name: 'Workspace', render: (r) => r.workspace?.name },
                { key: 'p', name: 'For', render: (r) => label(r.purpose) },
                { key: 'a', name: 'Paid externally', right: true, render: (r) => money(r.amountMinor, r.currency) },
                { key: 'wl', name: 'Wallet part', right: true, render: (r) => money(r.walletMinor, r.currency) },
                { key: 'd', name: 'Paid', render: (r) => when(r.succeededAt) },
                { key: 'x', name: '', render: (r) => can('payments.manage') && <Button size="sm" variant="secondary" onClick={() => setRetry(r)}>Retry</Button> },
              ]}
            />
          </LoadState>
        </Panel>
        {can('wallets.read') && (
          <Panel title="Wallet ledger check" hint="Balance = credits − debits, last running balance, hold settlements, legacy cash mirror, holds covered by money. Empty means everything agrees.">
            <LoadState error={wallet.error} loading={wallet.loading} has={Boolean(wallet.data)} onRetry={wallet.reload}>
              <PlainTable rows={(wallet.data || []).map((x, i) => ({ id: String(i), ...x }))} empty="All wallet ledgers agree." columns={[{ key: 'kind', name: 'Issue', render: (x) => label(x.kind) }, { key: 'workspaceId', name: 'Workspace', render: (x) => <code className="text-xs">{x.workspaceId}</code> }, { key: 'e', name: 'Expected', right: true, render: (x) => num(x.expected) }, { key: 'a', name: 'Actual', right: true, render: (x) => num(x.actual) }]} />
            </LoadState>
          </Panel>
        )}
        <Panel title="Migration and validation runs" hint="Backfill, validate, switch and rollback runs of the unified commerce engine. Select a run to see its exceptions.">
          <LoadState error={runs.error} loading={runs.loading} has={Boolean(runs.data)} onRetry={runs.reload}>
            <PlainTable
              rows={runs.data || []}
              empty="No runs yet."
              onRow={(r) => setRunId(r.id)}
              columns={[
                { key: 'job', name: 'Job', render: (r) => label(r.job) },
                { key: 's', name: 'Status', render: (r) => <Status value={r.status} /> },
                { key: 'dry', name: 'Dry run', render: (r) => (r.dryRun ? 'Yes' : 'No') },
                { key: 'processed', name: 'Processed', right: true, render: (r) => num(r.processed) },
                { key: 'changed', name: 'Changed', right: true, render: (r) => num(r.changed) },
                { key: 'exceptionCount', name: 'Exceptions', right: true, render: (r) => num(r.exceptionCount) },
                { key: 'startedAt', name: 'Started', render: (r) => when(r.startedAt) },
              ]}
            />
          </LoadState>
        </Panel>
      </div>
      {retry && (
        <ActionDialog
          title="Retry fulfilment"
          description={`${retry.workspace?.name}: ${money(retry.amountMinor, retry.currency)} paid externally, ${money(retry.walletMinor, retry.currency)} due from the wallet. The same fulfilment runs again; it can never charge twice.`}
          confirm="Retry"
          onClose={() => setRetry(null)}
          onConfirm={async (reason) => {
            await adminSend('POST', `/billing/orders/${retry.id}/retry-fulfilment`, { reason });
            setNote('Order fulfilled.');
            await queue.reload();
          }}
        />
      )}
      {validating && (
        <ActionDialog
          title="Run validation"
          description="Read-only: compares legacy and unified entitlements and checks every wallet, hold, AI balance and paid order. Nothing is changed."
          confirm="Run"
          onClose={() => setValidating(false)}
          onConfirm={async (reason) => {
            const r = await adminSend<{ runId: string; errors: number; warnings: number }>('POST', '/billing/validate', { reason });
            setNote(`Validation finished: ${r.errors} errors, ${r.warnings} warnings.`);
            await runs.reload();
            setRunId(r.runId);
          }}
        />
      )}
      {runId && <RunDrawer id={runId} onClose={() => setRunId(null)} />}
    </>
  );
}

function RunDrawer({ id, onClose }: { id: string; onClose: () => void }) {
  const { data, error, loading, reload } = useAdmin<{ run: any; exceptions: any[] }>(`/billing/migration-runs/${id}`);
  return (
    <Drawer title={data ? `${label(data.run.job)} run` : 'Run'} subtitle={data && <Status value={data.run.status} />} onClose={onClose}>
      <LoadState error={error} loading={loading} has={Boolean(data)} onRetry={reload}>
        {data && (
          <>
            <Facts items={[['Started', when(data.run.startedAt)], ['Finished', when(data.run.finishedAt)], ['Processed', num(data.run.processed)], ['Changed', num(data.run.changed)], ['Exceptions', num(data.run.exceptionCount)]]} />
            <Panel title="Exceptions">
              <PlainTable rows={data.exceptions} empty="No exceptions." columns={[{ key: 'severity', name: 'Severity', render: (x) => <Status value={x.severity === 'ERROR' ? 'FAILED' : 'PENDING'} /> }, { key: 'kind', name: 'Kind', render: (x) => label(x.kind) }, { key: 'w', name: 'Workspace', render: (x) => (x.workspaceId ? <code className="text-xs">{x.workspaceId.slice(0, 8)}</code> : '—') }, { key: 'd', name: 'Detail', render: (x) => <code className="block max-w-md whitespace-pre-wrap break-all text-[11px]">{JSON.stringify(x.detail)}</code> }]} />
            </Panel>
          </>
        )}
      </LoadState>
    </Drawer>
  );
}

// ------------------------------------------------------------------ Workspace commerce (drawer tab)

type IntentDialog =
  | { kind: 'GRANT_MODULE' | 'SCHEDULE_MODULE_REMOVAL' | 'CANCEL_SCHEDULED_REMOVAL' | 'INCREASE_SEATS'; moduleCode?: string; seats?: number }
  | { kind: 'PLAN' }
  | { kind: 'ENGINE'; engine: 'UNIFIED' | 'LEGACY' };

const SOURCE_LABEL: Record<string, string> = { PAID_ADDON: 'Paid', BUNDLE: 'Bundle', COMPLIMENTARY_GRANT: 'Complimentary', TRIAL: 'Trial' };

/** Base plan, module sources, wallet, orders and history of one workspace, with permission-gated quick actions. */
export function WorkspaceCommerce({ id }: { id: string }) {
  const { can } = useAdminAccess();
  const { data: c, error, loading, reload } = useAdmin<any>(`/billing/workspaces/${id}/commerce`);
  const modules = useAdmin<any[]>('/billing/modules');
  const plans = useAdmin<any[]>('/plans');
  const [dialog, setDialog] = useState<IntentDialog | null>(null);
  const [code, setCode] = useState('');
  const [seats, setSeats] = useState('1');
  const [endsAt, setEndsAt] = useState('');
  const [plan, setPlan] = useState('');
  const [grant, setGrant] = useState<'COMPLIMENTARY' | 'TRIAL' | 'PENDING_PAYMENT' | 'ACTIVE'>('COMPLIMENTARY');
  const [note, setNote] = useState<string | null>(null);
  const manage = can('subscriptions.manage');
  const unified = c?.subscription?.engine === 'UNIFIED';
  const moduleOptions = useMemo(() => (modules.data || []).filter((m) => m.status !== 'ARCHIVED').map((m) => [m.code, `${m.name}${m.status === 'DRAFT' ? ' (draft)' : ''}`] as [string, string]), [modules.data]);
  const planOptions = useMemo(() => (plans.data || []).filter((p) => p.status !== 'ARCHIVED').map((p) => [p.code, `${p.name}${p.status === 'DRAFT' ? ' (draft)' : ''}`] as [string, string]), [plans.data]);

  const send = async (body: Record<string, unknown>) => {
    const r = await apiClient<{ status: string }>(`/platform/billing/workspaces/${id}/intents`, { method: 'POST', body: JSON.stringify(body), headers: { 'Idempotency-Key': crypto.randomUUID() } });
    setNote(r.status === 'NO_CHANGE' ? 'Nothing changed (a paid source already covers it).' : 'Saved.');
    await reload();
  };
  const open = (d: IntentDialog) => {
    setNote(null);
    setCode('moduleCode' in d && d.moduleCode ? d.moduleCode : moduleOptions[0]?.[0] || '');
    setSeats(String('seats' in d && d.seats ? d.seats : 1));
    setEndsAt('');
    setPlan(planOptions[0]?.[0] || '');
    setDialog(d);
  };

  return (
    <LoadState error={error} loading={loading} has={Boolean(c)} onRetry={reload}>
      {c && (
        <div className="space-y-5">
          {note && <Notice tone="success">{note}</Notice>}
          {c.subscription ? (
            <Facts
              items={[
                ['Engine', <span key="e" className="inline-flex items-center gap-2"><Status value={c.subscription.engine === 'UNIFIED' ? 'ACTIVE' : 'PENDING'} />{c.subscription.engine === 'UNIFIED' ? 'Unified (plan + modules)' : 'Legacy'}</span>],
                ['Base plan', c.subscription.basePlan ? c.subscription.basePlan.planName : c.subscription.planCode === 'MODULAR' ? 'None (modules only)' : c.subscription.planName],
                ['Status', <Status key="s" value={c.subscription.status} />],
                ['Billing cycle', label(c.subscription.billingCycle)],
                ['Period ends', c.subscription.openEnded ? 'No end date (open-ended)' : day(c.subscription.currentPeriodEnd)],
                ['Extra plan seats', num(c.subscription.extraSeats)],
              ]}
            />
          ) : (
            <Notice tone="info">No subscription record (personal workspace or not set up yet).</Notice>
          )}
          {manage && c.subscription && (
            <div className="flex flex-wrap gap-2">
              {unified ? (
                <>
                  <Button size="sm" variant="secondary" onClick={() => open({ kind: 'PLAN' })}>Assign base plan</Button>
                  <Button size="sm" variant="secondary" onClick={() => open({ kind: 'GRANT_MODULE' })}>Grant module</Button>
                  <Button size="sm" variant="ghost" onClick={() => open({ kind: 'ENGINE', engine: 'LEGACY' })}>Roll back to legacy engine</Button>
                </>
              ) : (
                <Button size="sm" variant="secondary" onClick={() => open({ kind: 'ENGINE', engine: 'UNIFIED' })}>Switch to unified engine</Button>
              )}
            </div>
          )}
          {!unified && c.subscription && manage && <p className="text-xs text-muted-foreground">Module grants and base-plan changes that keep every other module need the unified engine. The switch happens only if this workspace keeps exactly the same access.</p>}
          <Panel title="Modules and their sources">
            <PlainTable
              rows={c.modules.map((m: any) => ({ id: m.code, ...m }))}
              empty="No modules on this subscription."
              columns={[
                {
                  key: 'name',
                  name: 'Module',
                  render: (m) => (
                    <>
                      {m.name}
                      {c.lapsedModules.includes(m.code) && <div className="text-xs text-amber-600">Ended (own window)</div>}
                      {manage && unified && m.status !== 'REMOVED' && (
                        <div className="mt-1 flex flex-wrap gap-3 text-xs">
                          {m.status === 'ACTIVE' && <button type="button" className="text-primary hover:underline" onClick={() => open({ kind: 'INCREASE_SEATS', moduleCode: m.code, seats: m.seats + 1 })}>Add seats</button>}
                          {m.status === 'ACTIVE' ? (
                            <button type="button" className="text-destructive hover:underline" onClick={() => open({ kind: 'SCHEDULE_MODULE_REMOVAL', moduleCode: m.code })}>Remove…</button>
                          ) : (
                            <button type="button" className="text-primary hover:underline" onClick={() => open({ kind: 'CANCEL_SCHEDULED_REMOVAL', moduleCode: m.code })}>Keep module</button>
                          )}
                        </div>
                      )}
                    </>
                  ),
                },
                { key: 'source', name: 'Source', render: (m) => SOURCE_LABEL[m.source] || label(m.source) },
                { key: 'status', name: 'Status', render: (m) => <><Status value={m.status} />{m.removalAt && m.status === 'SCHEDULED_REMOVAL' && <div className="text-xs text-muted-foreground">From {day(m.removalAt)}</div>}</> },
                { key: 'seats', name: 'Seats', right: true, render: (m) => num(m.seats) },
                { key: 'ends', name: 'Valid until', render: (m) => (m.anchor === 'OWN' ? (m.endsAt ? day(m.endsAt) : 'No end date') : 'With subscription') },
              ]}
            />
          </Panel>
          <Panel title="Wallet" hint="Purchases can only use money; promotional and prepaid credit pay for usage.">
            <dl className="grid grid-cols-2 gap-4 sm:grid-cols-4">
              {['CASH', 'PREPAID', 'PROMO'].map((k) => {
                const w = c.wallet.balances.find((x: any) => x.kind === k);
                return <Stat key={k} name={k === 'CASH' ? 'Money' : k === 'PREPAID' ? 'Prepaid' : 'Promotional'} value={w ? money(w.balanceMinor, w.currency) : '0'} />;
              })}
              <Stat name="Reserved" value={money(c.wallet.holds.reduce((n: number, h: any) => n + h.amountMinor, 0), c.wallet.balances[0]?.currency)} />
              <Stat name="Available for purchases" value={money(c.wallet.availableForPurchasesMinor, c.wallet.balances[0]?.currency)} />
              <Stat name="Available for usage" value={money(c.wallet.availableForUsageMinor, c.wallet.balances[0]?.currency)} />
            </dl>
          </Panel>
          {c.ai && (
            <Panel title="AI credits" hint="USD, separate ledger; allowances and trial credit are not money.">
              <dl className="grid grid-cols-3 gap-4">
                <Stat name="Included" value={usdFromNanos(c.ai.includedNanos)} />
                <Stat name="Trial" value={usdFromNanos(c.ai.trialNanos)} />
                <Stat name="Purchased" value={usdFromNanos(c.ai.purchasedNanos)} />
              </dl>
            </Panel>
          )}
          <Panel title="Open and unsettled orders">
            <PlainTable rows={c.pendingOrders} empty="None." columns={[{ key: 'p', name: 'For', render: (o) => label(o.purpose) }, { key: 'a', name: 'Due externally', right: true, render: (o) => money(o.amountMinor, o.currency) }, { key: 'w', name: 'Wallet part', right: true, render: (o) => money(o.walletMinor, o.currency) }, { key: 's', name: 'Status', render: (o) => <Status value={o.fulfillmentStatus === 'RECONCILIATION_REQUIRED' ? 'UNDER_REVIEW' : o.status} /> }, { key: 'd', name: 'Created', render: (o) => day(o.createdAt) }]} />
            {c.pendingOrders.some((o: any) => o.status === 'UNDER_REVIEW') && <Link href="/super-admin/billing/verifications" className="mt-2 inline-block text-sm text-primary hover:underline">Review pending payments</Link>}
          </Panel>
          <Panel title="Recent invoices">
            <PlainTable rows={c.recentInvoices} empty="No invoices." columns={[{ key: 'invoiceNumber', name: 'Invoice' }, { key: 'a', name: 'Amount', right: true, render: (i) => money(i.amountCents, i.currency) }, { key: 's', name: 'Status', render: (i) => <Status value={i.status} /> }, { key: 'd', name: 'Issued', render: (i) => day(i.issuedAt) }]} />
          </Panel>
          <Panel title="Entitlement history" hint="Append-only: every grant, purchase, removal, renewal and engine switch.">
            <PlainTable rows={c.history} empty="No history yet." columns={[{ key: 'd', name: 'When', render: (h) => when(h.createdAt) }, { key: 'action', name: 'Change', render: (h) => label(h.action) }, { key: 'ref', name: 'Product', render: (h) => h.sourceRef }, { key: 'src', name: 'Source', render: (h) => SOURCE_LABEL[h.sourceType] || label(h.sourceType) }, { key: 'by', name: 'By', render: (h) => label(h.origin) }, { key: 'r', name: 'Reason', render: (h) => h.reason || '—' }]} />
          </Panel>
        </div>
      )}

      {dialog?.kind === 'ENGINE' && (
        <ActionDialog
          title={dialog.engine === 'UNIFIED' ? 'Switch to the unified engine' : 'Roll back to the legacy engine'}
          description={dialog.engine === 'UNIFIED' ? 'Compares the access this workspace has today under both engines and switches only if it is identical. Nothing is bought or removed.' : 'The legacy engine reads the current terms; every module stays. Keys a module also covers may then need a seat.'}
          confirm={dialog.engine === 'UNIFIED' ? 'Validate and switch' : 'Roll back'}
          danger={dialog.engine === 'LEGACY'}
          onClose={() => setDialog(null)}
          onConfirm={async (reason) => {
            await adminSend('POST', `/billing/workspaces/${id}/engine`, { engine: dialog.engine, reason });
            setNote(dialog.engine === 'UNIFIED' ? 'Switched to the unified engine.' : 'Rolled back to the legacy engine.');
            await reload();
          }}
        />
      )}
      {dialog?.kind === 'PLAN' && (
        <ActionDialog
          title="Assign base plan"
          description="Sets the base plan only; every module stays. A grant creates no payment, invoice or revenue."
          confirm="Assign"
          disabled={!plan}
          onClose={() => setDialog(null)}
          onConfirm={(reason) => send({ intent: c?.subscription?.basePlan ? 'CHANGE_BASE_PLAN' : 'ASSIGN_BASE_PLAN', planCode: plan, status: grant, endsAt: endsAt ? new Date(endsAt).toISOString() : null, reason })}
        >
          <Choice name="Plan" value={plan} onChange={setPlan} options={planOptions} />
          <Choice name="Grant type" value={grant} onChange={(v) => setGrant(v as typeof grant)} options={[['COMPLIMENTARY', 'Complimentary (no payment)'], ['TRIAL', 'Trial'], ['PENDING_PAYMENT', 'Pending payment'], ['ACTIVE', 'Direct active grant']]} />
          <Field name={grant === 'TRIAL' ? 'Trial ends' : 'Ends (optional)'} type="date" value={endsAt} onChange={setEndsAt} hint={grant === 'TRIAL' ? 'Required for a trial.' : 'Empty = no end date.'} />
        </ActionDialog>
      )}
      {dialog && dialog.kind !== 'PLAN' && dialog.kind !== 'ENGINE' && (
        <ActionDialog
          title={{ GRANT_MODULE: 'Grant module', SCHEDULE_MODULE_REMOVAL: 'Remove module', CANCEL_SCHEDULED_REMOVAL: 'Keep module', INCREASE_SEATS: 'Add seats' }[dialog.kind]}
          description={
            {
              GRANT_MODULE: 'Complimentary until the end date (or with no end). A paid module is never replaced by a grant.',
              SCHEDULE_MODULE_REMOVAL: 'Takes effect at the end of what was paid or granted; a module with no end date is removed now and its seats are released.',
              CANCEL_SCHEDULED_REMOVAL: 'The scheduled removal is cancelled; the module stays.',
              INCREASE_SEATS: 'Seats only grow here. Fewer seats apply at the next renewal.',
            }[dialog.kind]
          }
          confirm={dialog.kind === 'SCHEDULE_MODULE_REMOVAL' ? 'Remove' : 'Save'}
          danger={dialog.kind === 'SCHEDULE_MODULE_REMOVAL'}
          disabled={!code}
          onClose={() => setDialog(null)}
          onConfirm={(reason) =>
            send({
              intent: dialog.kind,
              moduleCode: code,
              ...(dialog.kind === 'GRANT_MODULE' || dialog.kind === 'INCREASE_SEATS' ? { seats: Number(seats) } : {}),
              ...(dialog.kind === 'GRANT_MODULE' ? { endsAt: endsAt ? new Date(endsAt).toISOString() : null } : {}),
              reason,
            })
          }
        >
          {dialog.kind === 'GRANT_MODULE' ? <Choice name="Module" value={code} onChange={setCode} options={moduleOptions} /> : <p className="text-sm">{c?.modules.find((m: any) => m.code === code)?.name || code}</p>}
          {(dialog.kind === 'GRANT_MODULE' || dialog.kind === 'INCREASE_SEATS') && <Field name="Seats" type="number" value={seats} onChange={setSeats} />}
          {dialog.kind === 'GRANT_MODULE' && <Field name="Ends (optional)" type="date" value={endsAt} onChange={setEndsAt} hint="Empty = no end date." />}
        </ActionDialog>
      )}
    </LoadState>
  );
}
