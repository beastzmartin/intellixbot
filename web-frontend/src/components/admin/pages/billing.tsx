'use client';

import React, { useMemo, useState } from 'react';
import { Button } from '@/components/ui/Button';
import { Notice } from '@/components/auth/AuthShell';
import { Modal } from '@/components/auth/AuthDialogs';
import { apiClient } from '@/lib/api/client';
import { fromMinor, label, money, moneyMap, num, toMinor, when } from '@/lib/admin/format';
import { cn } from '@/lib/utils';
import { ProtectedFile, SeatStrip, Statement, dateOnly } from '@/components/billing/parts';
import { useAdminAccess } from '../AdminShell';
import { ActionDialog, Check, Choice, Drawer, Facts, Field, LoadState, PageHeader, Panel, PlainTable, Status, Tabs, adminSend, useAdmin } from '../kit';

const pct = (n: number | null | undefined) => (n === null || n === undefined ? '—' : `${(n * 100).toFixed(1)}%`);

// ------------------------------------------------------------------ Revenue

export function RevenuePage() {
  const { data: s, error, loading, reload } = useAdmin<any>('/billing/analytics');
  const series = s?.revenue.series.find((x: any) => x.currency === 'INR') || s?.revenue.series[0];
  return (
    <>
      <PageHeader title="Revenue" hint="From confirmed payments, refunds and the prices each customer agreed to. Trials and complimentary access are not revenue." actions={<Button variant="secondary" onClick={reload}>Refresh</Button>} />
      <LoadState error={error} loading={loading} has={Boolean(s)} onRetry={reload}>
        {s && (
          <div className="space-y-8">
            <section className="rounded-xl border border-border bg-surface">
              <dl className="grid grid-cols-2 lg:grid-cols-5 [&>div]:border-border lg:[&>div+div]:border-l [&>div:nth-child(n+3)]:border-t lg:[&>div:nth-child(n+3)]:border-t-0">
                <Figure name="Monthly recurring revenue" value={moneyMap(s.mrr) || money(0)} />
                <Figure name="Annual run rate" value={moneyMap(s.arr) || money(0)} />
                <Figure name="Paying workspaces" value={num(s.paidWorkspaces)} hint={`${num(s.purchasedSeats)} seats bought · ${num(s.activeSeats)} assigned`} />
                <Figure name="Outstanding" value={moneyMap(s.outstanding.amount) || money(0)} hint={`${s.outstanding.count} open order${s.outstanding.count === 1 ? '' : 's'}${s.outstanding.overdue ? ` · ${s.outstanding.overdue} past due` : ''}`} />
                <Figure name="Waiting for verification" value={num(s.verificationQueue)} hint="Manual payments" />
              </dl>
            </section>

            {series && <RevenueLine months={s.revenue.months} values={series.values} currency={series.currency} />}

            <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_320px]">
              <section>
                <h2 className="mb-3 text-base font-medium">By module</h2>
                <ModuleRanks modules={s.modules} />
              </section>
              <section className="space-y-3">
                <h2 className="text-base font-medium">Conversion and churn</h2>
                <dl className="divide-y divide-border rounded-xl border border-border bg-surface text-sm">
                  <Line name={`Trials started, last ${s.trials.windowDays} days`} value={num(s.trials.started)} />
                  <Line name="Converted to paid" value={`${num(s.trials.converted)} · ${pct(s.trials.rate)}`} />
                  <Line name={`Paying customers lost, last ${s.churn.windowDays} days`} value={num(s.churn.churned)} />
                  <Line name="Churn rate" value={pct(s.churn.rate)} />
                </dl>
                <dl className="divide-y divide-border rounded-xl border border-border bg-surface text-sm">
                  {Object.entries(s.statuses.effective as Record<string, number>).sort((a, b) => b[1] - a[1]).map(([k, v]) => <Line key={k} name={label(k)} value={num(v)} />)}
                </dl>
              </section>
            </div>
          </div>
        )}
      </LoadState>
    </>
  );
}

function Figure({ name, value, hint }: { name: string; value: React.ReactNode; hint?: string }) {
  return (
    <div className="min-w-0 px-5 py-4">
      <dt className="text-xs text-muted-foreground">{name}</dt>
      <dd className="mt-1 truncate text-xl font-medium tabular-nums">{value}</dd>
      {hint && <dd className="mt-0.5 truncate text-xs text-muted-foreground">{hint}</dd>}
    </div>
  );
}

function Line({ name, value }: { name: string; value: React.ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-4 px-4 py-2.5">
      <dt className="text-muted-foreground">{name}</dt>
      <dd className="tabular-nums">{value}</dd>
    </div>
  );
}

/** Twelve months of collected revenue as one smooth line; the current month carries the accent. */
function RevenueLine({ months, values, currency }: { months: string[]; values: number[]; currency: string }) {
  const W = 960;
  const H = 240;
  const pad = { l: 8, r: 8, t: 24, b: 28 };
  const max = Math.max(1, ...values) * 1.15;
  const x = (i: number) => pad.l + (i * (W - pad.l - pad.r)) / Math.max(1, values.length - 1);
  const y = (v: number) => pad.t + (1 - Math.max(0, v) / max) * (H - pad.t - pad.b);
  const pts = values.map((v, i) => [x(i), y(v)] as const);
  const path = pts.reduce((d, [px, py], i) => {
    if (!i) return `M${px},${py}`;
    const [qx, qy] = pts[i - 1];
    const cx = (qx + px) / 2;
    return `${d} C${cx},${qy} ${cx},${py} ${px},${py}`;
  }, '');
  const last = pts[pts.length - 1];
  const total = values.reduce((a, b) => a + b, 0);
  const fmtMonth = (m: string) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString(undefined, { month: 'short', timeZone: 'UTC' });
  const [hover, setHover] = useState<number | null>(null);
  return (
    <section className="rounded-xl border border-border bg-surface px-5 pb-4 pt-5">
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <div>
          <h2 className="text-base font-medium">Collected revenue</h2>
          <p className="text-xs text-muted-foreground">Last 12 months, net of refunds, {currency}</p>
        </div>
        <div className="text-right">
          <div className="text-xl font-medium tabular-nums">{money(hover !== null ? values[hover] : total, currency)}</div>
          <div className="text-xs text-muted-foreground">{hover !== null ? fmtMonth(months[hover]) : '12-month total'}</div>
        </div>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} className="mt-4 h-56 w-full" role="img" aria-label={`Collected revenue by month: ${months.map((m, i) => `${fmtMonth(m)} ${money(values[i], currency)}`).join(', ')}`} onMouseLeave={() => setHover(null)}>
        {[0.25, 0.5, 0.75, 1].map((f) => (
          <line key={f} x1={pad.l} x2={W - pad.r} y1={pad.t + (1 - f) * (H - pad.t - pad.b)} y2={pad.t + (1 - f) * (H - pad.t - pad.b)} stroke="rgb(var(--border-rgb))" strokeWidth="1" />
        ))}
        <path d={`${path} L${last[0]},${H - pad.b} L${pts[0][0]},${H - pad.b} Z`} fill="rgb(var(--primary-rgb) / 0.06)" />
        <path d={path} fill="none" stroke="rgb(var(--foreground-rgb) / 0.55)" strokeWidth="1.75" strokeLinejoin="round" />
        <circle cx={last[0]} cy={last[1]} r="4" fill="rgb(var(--primary-rgb))" />
        {months.map((m, i) => (
          <g key={m}>
            <rect x={x(i) - (W / values.length) / 2} y={0} width={W / values.length} height={H} fill="transparent" onMouseEnter={() => setHover(i)} />
            <text x={x(i)} y={H - 8} textAnchor={i === 0 ? 'start' : i === months.length - 1 ? 'end' : 'middle'} className="fill-muted-foreground font-mono" fontSize="11">{fmtMonth(m)}</text>
          </g>
        ))}
        {hover !== null && <circle cx={pts[hover][0]} cy={pts[hover][1]} r="3.5" fill="rgb(var(--surface-rgb))" stroke="rgb(var(--foreground-rgb))" strokeWidth="1.5" />}
      </svg>
    </section>
  );
}

function ModuleRanks({ modules }: { modules: any[] }) {
  const value = (m: any) => Object.values(m.mrr as Record<string, number>).reduce((a, b) => a + b, 0);
  const top = Math.max(1, ...modules.map(value));
  if (!modules.length) return <p className="text-sm text-muted-foreground">No modules yet.</p>;
  return (
    <ul className="divide-y divide-border rounded-xl border border-border bg-surface">
      {[...modules].sort((a, b) => value(b) - value(a)).map((m) => (
        <li key={m.code} className="px-5 py-4">
          <div className="flex flex-wrap items-baseline justify-between gap-3 text-sm">
            <span className="font-medium">{m.name}</span>
            <span className="tabular-nums">{moneyMap(m.mrr) || money(0)} <span className="text-muted-foreground">/ month</span></span>
          </div>
          <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-muted">
            <div className="h-full rounded-full bg-foreground/60" style={{ width: `${(value(m) / top) * 100}%` }} />
          </div>
          <div className="mt-2 text-xs tabular-nums text-muted-foreground">
            {num(m.workspaces)} workspace{m.workspaces === 1 ? '' : 's'} · {num(m.purchasedSeats)} seats bought · {num(m.assignedSeats)} assigned
          </div>
        </li>
      ))}
    </ul>
  );
}

// ------------------------------------------------------------ Verification

const QUEUE: Array<[string, string]> = [['SUBMITTED', 'Waiting'], ['CORRECTION_REQUESTED', 'Correction asked'], ['APPROVED', 'Approved'], ['REJECTED', 'Rejected']];

export function VerificationsPage() {
  const [status, setStatus] = useState('SUBMITTED');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState<string | null>(null);
  const path = `/billing/verifications?status=${status}&page=${page}&limit=25${search.trim() ? `&search=${encodeURIComponent(search.trim())}` : ''}`;
  const { data, error, loading, reload } = useAdmin<any>(path);
  return (
    <>
      <PageHeader title="Payment verification" hint="Customers paid by UPI, QR or bank transfer and sent the reference. Match it against the bank statement, then approve. Only an approval activates or renews a subscription." />
      <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <Tabs tabs={QUEUE.map(([k, l]) => [k, data?.counts?.[k] ? `${l} ${data.counts[k]}` : l] as [string, string])} value={status} onChange={(v) => { setStatus(v); setPage(1); }} />
        <input aria-label="Search references" placeholder="Search reference" value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} className="h-9 w-56 rounded-lg border border-border bg-input px-3 text-sm outline-none focus:border-primary focus:ring-2 focus:ring-primary/30" />
      </div>
      <LoadState error={error} loading={loading} has={Boolean(data)} onRetry={reload}>
        {data && (
          <div className="rounded-xl border border-border bg-surface">
            <PlainTable
              rows={data.items}
              empty={status === 'SUBMITTED' ? 'Nothing waiting. New submissions appear here.' : 'No submissions.'}
              onRow={(r) => setOpen(r.id)}
              columns={[
                { key: 'w', name: 'Workspace', render: (r) => <><div className="font-medium">{r.workspaceName || '—'}</div><div className="text-xs text-muted-foreground">{when(r.createdAt)}</div></> },
                { key: 'r', name: 'Reference', render: (r) => <><div className="font-mono text-xs">{r.reference}</div><div className="text-xs text-muted-foreground">{r.method.label} · paid {dateOnly(r.paidAt)}</div></> },
                { key: 'a', name: 'Amount', right: true, render: (r) => <span className="tabular-nums">{money(r.amountMinor, r.currency)}</span> },
                { key: 'p', name: 'Proof', render: (r) => (r.hasProof ? 'Attached' : <span className="text-muted-foreground">None</span>) },
                { key: 's', name: 'Status', render: (r) => <Status value={r.status} /> },
              ]}
            />
            {data.total > data.limit && (
              <div className="flex items-center justify-between border-t border-border px-5 py-3 text-xs text-muted-foreground">
                <span>Page {data.page} of {Math.ceil(data.total / data.limit)}</span>
                <div className="flex gap-2">
                  <Button size="sm" variant="ghost" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</Button>
                  <Button size="sm" variant="ghost" disabled={page * data.limit >= data.total} onClick={() => setPage(page + 1)}>Next</Button>
                </div>
              </div>
            )}
          </div>
        )}
      </LoadState>
      {open && <VerificationDrawer id={open} onClose={() => setOpen(null)} onDone={reload} />}
    </>
  );
}

function VerificationDrawer({ id, onClose, onDone }: { id: string; onClose: () => void; onDone: () => Promise<void> }) {
  const me = useAdminAccess();
  const { data: d, error, loading, reload, setData } = useAdmin<any>(`/billing/verifications/${id}`);
  const [act, setAct] = useState<null | 'APPROVE' | 'REJECT' | 'CORRECTION'>(null);
  const can = me.can('payments.manage') && d?.status === 'SUBMITTED';
  const inv = d?.invoice;
  const intent = d?.order?.intent;
  return (
    <Drawer title={d ? `${money(d.amountMinor, d.currency)} from ${d.workspace?.name || 'workspace'}` : 'Payment'} subtitle={d && <><Status value={d.status} /><span className="font-mono">{d.reference}</span></>} onClose={onClose}>
      <LoadState error={error} loading={loading} has={Boolean(d)} onRetry={reload}>
        {d && (
          <>
            <div className={cn('grid gap-5', d.hasProof && 'lg:grid-cols-2')}>
              <Facts
                items={[
                  ['Reference (UTR)', <span key="r" className="font-mono">{d.reference}</span>],
                  ['Paid on', dateOnly(d.paidAt)],
                  ['Method', `${d.method.label}${d.method.details.upiId ? ` · ${d.method.details.upiId}` : d.method.details.accountNumber ? ` · ${d.method.details.accountNumber}` : ''}`],
                  ['Amount stated', money(d.amountMinor, d.currency)],
                  ['Order total', <span key="o" className={cn(d.order.amountMinor !== d.amountMinor && 'text-destructive')}>{money(d.order.amountMinor, d.order.currency)}</span>],
                  ['Order status', label(d.order.status)],
                  ['Submitted', when(d.createdAt)],
                  ['Customer note', d.note || '—'],
                ]}
              />
              <div>
                <p className="mb-2 text-xs text-muted-foreground">Proof</p>
                {d.hasProof ? <ProtectedFile path={`/platform/billing/verifications/${d.id}/proof`} alt={`Payment proof for ${d.reference}`} className="max-h-80 w-full bg-muted" /> : <p className="text-sm text-muted-foreground">No file attached. Match by reference.</p>}
              </div>
            </div>
            {inv && (
              <Statement
                heading={`Invoice ${inv.invoiceNumber}`}
                meta={intent?.modular ? `${label(intent.modular.mode)} · ${intent.modular.cycle?.toLowerCase()} · ${dateOnly(intent.modular.periodStart)} – ${dateOnly(intent.modular.periodEnd)}` : label(inv.status)}
                lines={inv.lines}
                currency={inv.currency}
                subtotalMinor={inv.subtotalMinor}
                discountMinor={inv.discountMinor}
                taxDetails={intent?.taxDetails || []}
                totalMinor={inv.amountCents}
              />
            )}
            {d.previous.length > 0 && (
              <Panel title="Earlier submissions for this order">
                <PlainTable rows={d.previous} empty="" columns={[{ key: 'r', name: 'Reference', render: (r) => <span className="font-mono text-xs">{r.reference}</span> }, { key: 's', name: 'Status', render: (r) => <Status value={r.status} /> }, { key: 'n', name: 'Review note', render: (r) => r.reviewNote || '—' }]} />
              </Panel>
            )}
            {d.reviewNote && <Notice tone="info">Review note: {d.reviewNote}</Notice>}
            {d.history.length > 0 && (
              <ol className="space-y-1 text-xs text-muted-foreground">
                {d.history.map((h: any, i: number) => <li key={i}>{when(h.createdAt)} · {label(h.action.split('.').pop())} by {h.adminLabel}{h.reason ? ` — ${h.reason}` : ''}</li>)}
              </ol>
            )}
            {can && (
              <div className="sticky bottom-0 -mx-6 flex flex-wrap justify-end gap-2 border-t border-border bg-background px-6 py-4">
                <Button variant="ghost" onClick={() => setAct('REJECT')}>Reject</Button>
                <Button variant="secondary" onClick={() => setAct('CORRECTION')}>Request correction</Button>
                <Button onClick={() => setAct('APPROVE')}>Approve payment</Button>
              </div>
            )}
          </>
        )}
      </LoadState>
      {act && d && (
        <ActionDialog
          title={act === 'APPROVE' ? 'Approve payment' : act === 'REJECT' ? 'Reject payment' : 'Request a correction'}
          description={
            act === 'APPROVE'
              ? `Confirms ${money(d.amountMinor, d.currency)} reached the account with reference ${d.reference}. The order is fulfilled, its invoice is marked paid and a receipt is issued. This cannot be undone; refunds are separate.`
              : act === 'REJECT'
                ? 'Closes the order and voids its invoice. The customer is told why and can place a new order.'
                : 'Keeps the order open so the customer can submit again. Your note is sent to them.'
          }
          confirm={act === 'APPROVE' ? 'Approve' : act === 'REJECT' ? 'Reject' : 'Send request'}
          danger={act === 'REJECT'}
          onClose={() => setAct(null)}
          onConfirm={async (reason) => {
            setData(await adminSend('POST', `/billing/verifications/${d.id}/decide`, { decision: act, reason }));
            await onDone();
          }}
        />
      )}
    </Drawer>
  );
}

// ----------------------------------------------------------------- Modules

const blankModule = { code: '', name: '', description: '', entitlementKeys: [] as string[], currency: 'INR', baseMonthlyMinor: 0, baseYearlyMinor: 0, seatMonthlyMinor: 0, seatYearlyMinor: 0, discountBps: 0, minSeats: 1, includedSeats: 0, maxSeats: null as number | null, trialEligible: true };

export function BillingModulesPage() {
  const me = useAdminAccess();
  const manage = me.can('plans.manage');
  const { data: modules, error, loading, reload } = useAdmin<any[]>('/billing/modules');
  const { data: bundles, reload: reloadBundles } = useAdmin<any[]>('/billing/bundles');
  const { data: catalog } = useAdmin<any[]>('/entitlements');
  const [edit, setEdit] = useState<any | null>(null);
  const [bundle, setBundle] = useState<any | null>(null);
  const [status, setStatus] = useState<{ kind: 'modules' | 'bundles'; row: any; to: string } | null>(null);
  return (
    <>
      <PageHeader title="Modules and pricing" hint="Each module has a base fee and a price per seat. Customers keep the prices they bought at; edits apply to new purchases." actions={manage && <Button onClick={() => setEdit({ ...blankModule })}>New module</Button>} />
      <LoadState error={error} loading={loading} has={Boolean(modules)} onRetry={reload}>
        {modules && (
          <div className="space-y-8">
            <div className="overflow-x-auto rounded-xl border border-border bg-surface">
              <table className="w-full min-w-[820px] text-sm">
                <thead>
                  <tr className="border-b border-border text-left text-xs text-muted-foreground">
                    <th className="px-5 py-2.5 font-normal">Module</th>
                    <th className="px-5 py-2.5 text-right font-normal">Monthly</th>
                    <th className="px-5 py-2.5 text-right font-normal">Yearly</th>
                    <th className="px-5 py-2.5 font-normal">Seats</th>
                    <th className="px-5 py-2.5 text-right font-normal">Workspaces</th>
                    <th className="px-5 py-2.5 font-normal">Status</th>
                    <th className="px-5 py-2.5" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {modules.map((m) => (
                    <tr key={m.id} className="align-top">
                      <td className="px-5 py-3"><div className="font-medium">{m.name}</div><div className="font-mono text-xs text-muted-foreground">{m.code}</div><div className="mt-1 max-w-sm text-xs text-muted-foreground">{m.entitlementKeys.map((k: string) => catalog?.find((c) => c.key === k)?.name || k).join(', ')}</div></td>
                      <td className="px-5 py-3 text-right tabular-nums">{money(m.baseMonthlyMinor, m.currency)}<div className="text-xs text-muted-foreground">+ {money(m.seatMonthlyMinor, m.currency)}/seat</div></td>
                      <td className="px-5 py-3 text-right tabular-nums">{money(m.baseYearlyMinor, m.currency)}<div className="text-xs text-muted-foreground">+ {money(m.seatYearlyMinor, m.currency)}/seat</div></td>
                      <td className="px-5 py-3 text-xs text-muted-foreground">min {m.minSeats}{m.maxSeats ? ` · max ${m.maxSeats}` : ''}{m.includedSeats ? ` · ${m.includedSeats} included` : ''}{m.discountBps ? ` · ${m.discountBps / 100}% off` : ''}{m.trialEligible ? ' · in trial' : ''}</td>
                      <td className="px-5 py-3 text-right tabular-nums">{num(m.subscribers)}</td>
                      <td className="px-5 py-3"><Status value={m.status} /></td>
                      <td className="px-5 py-3">
                        {manage && (
                          <div className="flex justify-end gap-1">
                            <Button size="sm" variant="ghost" onClick={() => setEdit(m)}>Edit</Button>
                            {m.status !== 'PUBLISHED' && <Button size="sm" variant="ghost" onClick={() => setStatus({ kind: 'modules', row: m, to: 'PUBLISHED' })}>Publish</Button>}
                            {m.status === 'PUBLISHED' && <Button size="sm" variant="ghost" onClick={() => setStatus({ kind: 'modules', row: m, to: 'ARCHIVED' })}>Archive</Button>}
                          </div>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <section>
              <div className="mb-3 flex items-end justify-between gap-3">
                <div>
                  <h2 className="text-base font-medium">Bundles</h2>
                  <p className="text-xs text-muted-foreground">A discount when a workspace has every module in the bundle. The best one applies; bundles never stack.</p>
                </div>
                {manage && modules.length > 1 && <Button size="sm" variant="secondary" onClick={() => setBundle({ code: '', name: '', description: '', moduleCodes: [], discountBps: 1000 })}>New bundle</Button>}
              </div>
              <div className="rounded-xl border border-border bg-surface">
                <PlainTable
                  rows={bundles || []}
                  empty="No bundles."
                  columns={[
                    { key: 'n', name: 'Bundle', render: (b) => <><div className="font-medium">{b.name}</div><div className="font-mono text-xs text-muted-foreground">{b.code}</div></> },
                    { key: 'm', name: 'Modules', render: (b) => b.moduleCodes.map((c: string) => modules.find((m) => m.code === c)?.name || c).join(' + ') },
                    { key: 'd', name: 'Discount', right: true, render: (b) => `${b.discountBps / 100}%` },
                    { key: 's', name: 'Status', render: (b) => <Status value={b.status} /> },
                    { key: 'x', name: '', render: (b) => manage && <div className="flex justify-end gap-1"><Button size="sm" variant="ghost" onClick={() => setBundle(b)}>Edit</Button>{b.status !== 'PUBLISHED' ? <Button size="sm" variant="ghost" onClick={() => setStatus({ kind: 'bundles', row: b, to: 'PUBLISHED' })}>Publish</Button> : <Button size="sm" variant="ghost" onClick={() => setStatus({ kind: 'bundles', row: b, to: 'ARCHIVED' })}>Archive</Button>}</div> },
                  ]}
                />
              </div>
            </section>
          </div>
        )}
      </LoadState>
      {edit && catalog && <ModuleEditor module={edit} catalog={catalog} onClose={() => setEdit(null)} onSaved={reload} />}
      {bundle && modules && <BundleEditor bundle={bundle} modules={modules} onClose={() => setBundle(null)} onSaved={reloadBundles} />}
      {status && (
        <ActionDialog
          title={`${status.to === 'PUBLISHED' ? 'Publish' : 'Archive'} ${status.row.name}`}
          description={status.to === 'PUBLISHED' ? 'It appears in every workspace’s module catalog right away.' : 'It can no longer be bought. Workspaces that have it keep it at their agreed price.'}
          confirm={status.to === 'PUBLISHED' ? 'Publish' : 'Archive'}
          danger={status.to === 'ARCHIVED'}
          onClose={() => setStatus(null)}
          onConfirm={async (reason) => {
            await adminSend('POST', `/billing/${status.kind}/${status.row.id}/status`, { status: status.to, reason });
            await (status.kind === 'modules' ? reload() : reloadBundles());
          }}
        />
      )}
    </>
  );
}

function ModuleEditor({ module: m, catalog, onClose, onSaved }: { module: any; catalog: any[]; onClose: () => void; onSaved: () => Promise<void> }) {
  const isNew = !m.id;
  const [f, setF] = useState<Record<string, string>>({
    code: m.code || '',
    name: m.name || '',
    description: m.description || '',
    currency: m.currency || 'INR',
    baseMonthlyMinor: fromMinor(m.baseMonthlyMinor),
    baseYearlyMinor: fromMinor(m.baseYearlyMinor),
    seatMonthlyMinor: fromMinor(m.seatMonthlyMinor),
    seatYearlyMinor: fromMinor(m.seatYearlyMinor),
    discount: String((m.discountBps || 0) / 100),
    minSeats: String(m.minSeats ?? 1),
    includedSeats: String(m.includedSeats ?? 0),
    maxSeats: m.maxSeats ? String(m.maxSeats) : '',
    reason: '',
  });
  const [keys, setKeys] = useState<string[]>(m.entitlementKeys || []);
  const [trial, setTrial] = useState<boolean>(m.trialEligible ?? true);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: string) => (v: string) => setF({ ...f, [k]: v });
  const groups = useMemo(() => {
    const g: Record<string, any[]> = {};
    for (const c of catalog.filter((x) => x.kind !== 'LIMIT')) (g[c.group] ||= []).push(c);
    return g;
  }, [catalog]);
  const monthly = toMinor(f.baseMonthlyMinor) ?? 0;
  const yearly = toMinor(f.baseYearlyMinor) ?? 0;
  return (
    <Drawer title={isNew ? 'New module' : `Edit ${m.name}`} subtitle={!isNew && <span>Workspaces that already bought it keep their price</span>} onClose={onClose}>
      <form
        className="space-y-6"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setErr(null);
          const minor = (k: string) => toMinor(f[k]) ?? 0;
          try {
            const body = {
              ...(isNew ? { code: f.code.trim().toUpperCase() } : {}),
              name: f.name,
              description: f.description,
              entitlementKeys: keys,
              currency: f.currency.toUpperCase(),
              baseMonthlyMinor: minor('baseMonthlyMinor'),
              baseYearlyMinor: minor('baseYearlyMinor'),
              seatMonthlyMinor: minor('seatMonthlyMinor'),
              seatYearlyMinor: minor('seatYearlyMinor'),
              discountBps: Math.round(Number(f.discount || 0) * 100),
              minSeats: Number(f.minSeats || 0),
              includedSeats: Number(f.includedSeats || 0),
              maxSeats: f.maxSeats ? Number(f.maxSeats) : null,
              trialEligible: trial,
              reason: f.reason,
            };
            await adminSend(isNew ? 'POST' : 'PUT', isNew ? '/billing/modules' : `/billing/modules/${m.id}`, body);
            await onSaved();
            onClose();
          } catch (x) {
            setErr((x as Error).message);
            setBusy(false);
          }
        }}
      >
        <div className="grid gap-4 sm:grid-cols-2">
          {isNew && <Field name="Code" required value={f.code} onChange={(v) => set('code')(v.toUpperCase())} hint="Permanent, like HR_MANAGEMENT" />}
          <Field name="Name" required value={f.name} onChange={set('name')} />
          <Field name="Currency" value={f.currency} onChange={set('currency')} hint="Must be enabled in billing settings" />
        </div>
        <Field name="Description" rows={2} value={f.description} onChange={set('description')} />
        <fieldset className="grid gap-4 sm:grid-cols-2">
          <legend className="mb-2 text-sm font-medium">Prices</legend>
          <Field name="Base fee, monthly" value={f.baseMonthlyMinor} onChange={set('baseMonthlyMinor')} />
          <Field name="Base fee, yearly" value={f.baseYearlyMinor} onChange={set('baseYearlyMinor')} hint={monthly && yearly ? `${Math.round((1 - yearly / (monthly * 12)) * 100)}% less than 12 monthly payments` : undefined} />
          <Field name="Per seat, monthly" value={f.seatMonthlyMinor} onChange={set('seatMonthlyMinor')} />
          <Field name="Per seat, yearly" value={f.seatYearlyMinor} onChange={set('seatYearlyMinor')} />
          <Field name="Module discount (%)" value={f.discount} onChange={set('discount')} hint="Applies to every purchase of this module" />
        </fieldset>
        <fieldset className="grid gap-4 sm:grid-cols-3">
          <legend className="mb-2 text-sm font-medium">Seats</legend>
          <Field name="Minimum" value={f.minSeats} onChange={set('minSeats')} />
          <Field name="Included in base" value={f.includedSeats} onChange={set('includedSeats')} />
          <Field name="Maximum" value={f.maxSeats} onChange={set('maxSeats')} placeholder="No limit" />
        </fieldset>
        <Check name="Offered in the free trial" checked={trial} onChange={setTrial} />
        <fieldset>
          <legend className="mb-2 text-sm font-medium">Unlocks</legend>
          <div className="grid gap-x-6 gap-y-4 sm:grid-cols-2">
            {Object.entries(groups).map(([g, list]) => (
              <div key={g}>
                <p className="mb-1.5 text-xs text-muted-foreground">{g}</p>
                <div className="space-y-1.5">
                  {list.map((c) => <Check key={c.key} name={c.name} hint={c.available ? undefined : 'Not built yet'} disabled={!c.available && !keys.includes(c.key)} checked={keys.includes(c.key)} onChange={(on) => setKeys(on ? [...keys, c.key] : keys.filter((k) => k !== c.key))} />)}
                </div>
              </div>
            ))}
          </div>
        </fieldset>
        <Field name="Reason" required rows={2} value={f.reason} onChange={set('reason')} hint="Saved in the audit log" />
        {err && <Notice>{err}</Notice>}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onClose}>Cancel</Button>
          <Button type="submit" loading={busy} disabled={!keys.length || f.reason.trim().length < 5}>Save module</Button>
        </div>
      </form>
    </Drawer>
  );
}

function BundleEditor({ bundle, modules, onClose, onSaved }: { bundle: any; modules: any[]; onClose: () => void; onSaved: () => Promise<void> }) {
  const isNew = !bundle.id;
  const [code, setCode] = useState(bundle.code || '');
  const [name, setName] = useState(bundle.name || '');
  const [codes, setCodes] = useState<string[]>(bundle.moduleCodes || []);
  const [discount, setDiscount] = useState(String((bundle.discountBps || 0) / 100));
  const [reason, setReason] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <Modal title={isNew ? 'New bundle' : `Edit ${bundle.name}`} onClose={onClose}>
      <form
        className="space-y-4"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setErr(null);
          try {
            await adminSend(isNew ? 'POST' : 'PUT', isNew ? '/billing/bundles' : `/billing/bundles/${bundle.id}`, { ...(isNew ? { code: code.toUpperCase() } : {}), name, moduleCodes: codes, discountBps: Math.round(Number(discount) * 100), reason });
            await onSaved();
            onClose();
          } catch (x) {
            setErr((x as Error).message);
            setBusy(false);
          }
        }}
      >
        {isNew && <Field name="Code" required value={code} onChange={(v) => setCode(v.toUpperCase())} />}
        <Field name="Name" required value={name} onChange={setName} />
        <div className="space-y-1.5">{modules.filter((m) => m.status !== 'ARCHIVED').map((m) => <Check key={m.code} name={m.name} checked={codes.includes(m.code)} onChange={(on) => setCodes(on ? [...codes, m.code] : codes.filter((c) => c !== m.code))} />)}</div>
        <Field name="Discount (%)" value={discount} onChange={setDiscount} />
        <Field name="Reason" required rows={2} value={reason} onChange={setReason} />
        {err && <Notice>{err}</Notice>}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onClose}>Cancel</Button>
          <Button type="submit" loading={busy} disabled={codes.length < 2 || reason.trim().length < 5}>Save bundle</Button>
        </div>
      </form>
    </Modal>
  );
}

// ---------------------------------------------------------- Payment methods

const METHOD_TYPES: Array<[string, string]> = [['UPI', 'UPI ID'], ['QR_CODE', 'QR code'], ['BANK_TRANSFER', 'Bank transfer'], ['OTHER', 'Other']];
const DETAIL_FIELDS: Record<string, Array<[string, string]>> = {
  UPI: [['upiId', 'UPI ID'], ['payeeName', 'Payee name']],
  QR_CODE: [['payeeName', 'Payee name'], ['upiId', 'UPI ID (optional)']],
  BANK_TRANSFER: [['accountName', 'Account name'], ['accountNumber', 'Account number'], ['ifsc', 'IFSC'], ['bankName', 'Bank'], ['branch', 'Branch'], ['swift', 'SWIFT (international)']],
  OTHER: [['note', 'Details']],
};

export function PaymentMethodsPage() {
  const me = useAdminAccess();
  const manage = me.can('payments.manage');
  const { data, error, loading, reload } = useAdmin<any[]>('/billing/methods');
  const [edit, setEdit] = useState<any | null>(null);
  const [qr, setQr] = useState<any | null>(null);
  return (
    <>
      <PageHeader title="Payment methods" hint="What customers see when they pay an invoice offline. Every payment made this way is verified in Payment verification before anything is activated." actions={manage && <Button onClick={() => setEdit({ type: 'UPI', label: '', details: {}, isActive: true })}>Add method</Button>} />
      <LoadState error={error} loading={loading} has={Boolean(data)} onRetry={reload}>
        {data && (
          <ul className="divide-y divide-border rounded-xl border border-border bg-surface">
            {!data.length && <li className="px-5 py-8 text-center text-sm text-muted-foreground">No methods yet. Customers cannot pay offline until one is active.</li>}
            {data.map((m) => (
              <li key={m.id} className="grid gap-4 px-5 py-4 sm:grid-cols-[minmax(0,1fr)_auto]">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium">{m.label}</span>
                    <span className="text-xs text-muted-foreground">{METHOD_TYPES.find(([k]) => k === m.type)?.[1]}</span>
                    {!m.isActive && <Status value="INACTIVE" />}
                  </div>
                  <dl className="mt-2 grid gap-x-6 gap-y-1 text-xs sm:grid-cols-2">
                    {Object.entries(m.details as Record<string, string>).map(([k, v]) => <div key={k} className="flex gap-2"><dt className="text-muted-foreground">{DETAIL_FIELDS[m.type]?.find(([x]) => x === k)?.[1] || label(k)}</dt><dd className="font-mono">{v}</dd></div>)}
                  </dl>
                  {m.type === 'QR_CODE' && !m.hasQr && <p className="mt-2 text-xs text-warning">Upload the QR image to activate this method.</p>}
                </div>
                <div className="flex items-start gap-3">
                  {m.hasQr && <ProtectedFile path={`/platform/billing/methods/${m.id}/qr`} alt={`QR for ${m.label}`} className="h-20 w-20 bg-white p-1" />}
                  {manage && <div className="flex flex-col gap-1"><Button size="sm" variant="ghost" onClick={() => setEdit(m)}>Edit</Button><Button size="sm" variant="ghost" onClick={() => setQr(m)}>{m.hasQr ? 'Replace QR' : 'Upload QR'}</Button></div>}
                </div>
              </li>
            ))}
          </ul>
        )}
      </LoadState>
      {edit && <MethodEditor method={edit} onClose={() => setEdit(null)} onSaved={reload} />}
      {qr && <QrUpload method={qr} onClose={() => setQr(null)} onSaved={reload} />}
    </>
  );
}

function MethodEditor({ method, onClose, onSaved }: { method: any; onClose: () => void; onSaved: () => Promise<void> }) {
  const isNew = !method.id;
  const [type, setType] = useState(method.type);
  const [name, setName] = useState(method.label || '');
  const [instructions, setInstructions] = useState(method.instructions || '');
  const [details, setDetails] = useState<Record<string, string>>(method.details || {});
  const [active, setActive] = useState<boolean>(method.isActive ?? true);
  const [reason, setReason] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <Modal title={isNew ? 'Add payment method' : `Edit ${method.label}`} onClose={onClose}>
      <form
        className="space-y-4"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setErr(null);
          try {
            const keep = Object.fromEntries((DETAIL_FIELDS[type] || []).map(([k]) => [k, details[k] || '']).filter(([, v]) => v));
            await adminSend(isNew ? 'POST' : 'PUT', isNew ? '/billing/methods' : `/billing/methods/${method.id}`, { type, label: name, instructions, details: keep, isActive: active, reason });
            await onSaved();
            onClose();
          } catch (x) {
            setErr((x as Error).message);
            setBusy(false);
          }
        }}
      >
        <Choice name="Type" value={type} onChange={setType} options={METHOD_TYPES} />
        <Field name="Name shown to customers" required value={name} onChange={setName} placeholder="e.g. UPI" />
        <div className="grid gap-4 sm:grid-cols-2">{(DETAIL_FIELDS[type] || []).map(([k, l]) => <Field key={k} name={l} value={details[k] || ''} onChange={(v) => setDetails({ ...details, [k]: v })} />)}</div>
        <Field name="Instructions" rows={3} value={instructions} onChange={setInstructions} hint="For example: add the invoice number in the payment remarks" />
        <Check name="Active" checked={active} onChange={setActive} hint={type === 'QR_CODE' ? 'A QR method activates once its image is uploaded' : undefined} />
        <Field name="Reason" required rows={2} value={reason} onChange={setReason} />
        {err && <Notice>{err}</Notice>}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onClose}>Cancel</Button>
          <Button type="submit" loading={busy} disabled={reason.trim().length < 5 || name.trim().length < 2}>Save</Button>
        </div>
      </form>
    </Modal>
  );
}

function QrUpload({ method, onClose, onSaved }: { method: any; onClose: () => void; onSaved: () => Promise<void> }) {
  const [file, setFile] = useState<File | null>(null);
  const [reason, setReason] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <Modal title={`QR code for ${method.label}`} description="PNG, JPEG or WebP, up to 2 MB. Check it scans to the right account before saving." onClose={onClose}>
      <form
        className="space-y-4"
        onSubmit={async (e) => {
          e.preventDefault();
          if (!file) return;
          setBusy(true);
          setErr(null);
          try {
            const fd = new FormData();
            fd.set('file', file);
            fd.set('reason', reason);
            await apiClient(`/platform/billing/methods/${method.id}/qr`, { method: 'POST', body: fd });
            await onSaved();
            onClose();
          } catch (x) {
            setErr((x as Error).message);
            setBusy(false);
          }
        }}
      >
        <input type="file" accept="image/png,image/jpeg,image/webp" onChange={(e) => setFile(e.target.files?.[0] || null)} className="block w-full text-sm text-muted-foreground file:mr-3 file:rounded-lg file:border file:border-border file:bg-surface file:px-3 file:py-1.5 file:text-sm file:text-foreground" />
        <Field name="Reason" required rows={2} value={reason} onChange={setReason} />
        {err && <Notice>{err}</Notice>}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onClose}>Cancel</Button>
          <Button type="submit" loading={busy} disabled={!file || reason.trim().length < 5}>Upload</Button>
        </div>
      </form>
    </Modal>
  );
}

// ----------------------------------------------------------------- Settings

export function BillingSettingsPage() {
  const me = useAdminAccess();
  const manage = me.can('settings.manage');
  const { data, error, loading, reload, setData } = useAdmin<any>('/billing/settings');
  const { data: catalog } = useAdmin<any[]>('/entitlements');
  return (
    <>
      <PageHeader title="Billing settings" hint="Trials, grace periods, access after expiry, offline payments, taxes and invoice numbering." />
      <LoadState error={error} loading={loading} has={Boolean(data)} onRetry={reload}>
        {data && catalog && <SettingsForm key={JSON.stringify(data)} s={data} catalog={catalog} manage={manage} onSaved={setData} />}
      </LoadState>
    </>
  );
}

function SettingsForm({ s, catalog, manage, onSaved }: { s: any; catalog: any[]; manage: boolean; onSaved: (v: any) => void }) {
  const [f, setF] = useState<Record<string, string>>({
    trialDays: String(s.trialDays), trialMemberLimit: String(s.trialMemberLimit), graceDays: String(s.graceDays), orderValidityDays: String(s.orderValidityDays), renewalNoticeDays: String(s.renewalNoticeDays),
    currencies: s.currencies.join(', '), taxMode: s.taxMode, taxRate: String(s.taxRateBps / 100), sellerName: s.sellerName, sellerAddress: s.sellerAddress, sellerTaxId: s.sellerTaxId, sellerStateCode: s.sellerStateCode, sellerCountry: s.sellerCountry, sacCode: s.sacCode, invoicePrefix: s.invoicePrefix, receiptPrefix: s.receiptPrefix, expiredAccess: s.expiredAccess, hrmsExpiredPolicy: s.hrmsExpiredPolicy || 'INHERIT',
    freeWorkspaces: s.freeWorkspaces == null ? '' : String(s.freeWorkspaces), workspacePrice: fromMinor(s.workspacePriceMinor ?? 0), freeMembers: s.freeMembers == null ? '' : String(s.freeMembers), memberPrice: fromMinor(s.memberPriceMinor ?? 0),
  });
  const [trialEnabled, setTrialEnabled] = useState<boolean>(s.trialEnabled);
  const [manual, setManual] = useState<boolean>(s.manualEnabled);
  const [excluded, setExcluded] = useState<string[]>(s.trialExcludedFeatures);
  const [reason, setReason] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [ok, setOk] = useState(false);
  const [busy, setBusy] = useState(false);
  const set = (k: string) => (v: string) => setF({ ...f, [k]: v });
  const features = catalog.filter((c) => c.kind !== 'LIMIT' && c.available);
  return (
    <form
      className="max-w-4xl space-y-8"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setErr(null);
        setOk(false);
        try {
          const n = (k: string) => Number(f[k]);
          onSaved(
            await adminSend('PUT', '/billing/settings', {
              trialEnabled, manualEnabled: manual, trialDays: n('trialDays'), trialMemberLimit: n('trialMemberLimit'), trialExcludedFeatures: excluded, graceDays: n('graceDays'), orderValidityDays: n('orderValidityDays'), renewalNoticeDays: n('renewalNoticeDays'),
              currencies: f.currencies.split(',').map((x) => x.trim().toUpperCase()).filter(Boolean), taxMode: f.taxMode, taxRateBps: Math.round(Number(f.taxRate) * 100), sellerName: f.sellerName, sellerAddress: f.sellerAddress, sellerTaxId: f.sellerTaxId, sellerStateCode: f.sellerStateCode, sellerCountry: f.sellerCountry.toUpperCase(), sacCode: f.sacCode, invoicePrefix: f.invoicePrefix.toUpperCase(), receiptPrefix: f.receiptPrefix.toUpperCase(), expiredAccess: f.expiredAccess, hrmsExpiredPolicy: f.hrmsExpiredPolicy,
              freeWorkspaces: f.freeWorkspaces.trim() === '' ? null : n('freeWorkspaces'), workspacePriceMinor: toMinor(f.workspacePrice) ?? 0, freeMembers: f.freeMembers.trim() === '' ? null : n('freeMembers'), memberPriceMinor: toMinor(f.memberPrice) ?? 0,
              reason,
            }),
          );
          setOk(true);
        } catch (x) {
          setErr((x as Error).message);
        }
        setBusy(false);
      }}
    >
      <Panel title="Free trial" hint="One trial per account, phone number, email and GSTIN, across all workspaces">
        <div className="space-y-4">
          <Check name="Offer a free trial" checked={trialEnabled} onChange={setTrialEnabled} disabled={!manage} />
          <div className="grid gap-4 sm:grid-cols-2">
            <Field name="Trial length (days)" value={f.trialDays} onChange={set('trialDays')} disabled={!manage} />
            <Field name="Member limit during trial" value={f.trialMemberLimit} onChange={set('trialMemberLimit')} disabled={!manage} hint="Also the seats per module" />
          </div>
          <fieldset>
            <legend className="mb-2 text-sm font-medium">Held back during the trial</legend>
            <div className="grid gap-1.5 sm:grid-cols-3">{features.map((c) => <Check key={c.key} name={c.name} checked={excluded.includes(c.key)} disabled={!manage} onChange={(on) => setExcluded(on ? [...excluded, c.key] : excluded.filter((k) => k !== c.key))} />)}</div>
          </fieldset>
        </div>
      </Panel>
      <Panel title="Workspaces and members" hint="Free allowance for every customer. Beyond it, customers pay monthly per extra slot in Billing & Plan. Leave a free count empty for no limit.">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field name="Free workspaces per owner" value={f.freeWorkspaces} onChange={set('freeWorkspaces')} disabled={!manage} hint="Business workspaces; the personal space is not counted" />
          <Field name="Price per extra workspace, per month" value={f.workspacePrice} onChange={set('workspacePrice')} disabled={!manage} hint="In the first currency. 0 = not for sale" />
          <Field name="Free members per workspace" value={f.freeMembers} onChange={set('freeMembers')} disabled={!manage} hint="Applies where the plan sets no member limit" />
          <Field name="Price per extra member, per month" value={f.memberPrice} onChange={set('memberPrice')} disabled={!manage} hint="0 = not for sale. Unpaid slots hold the workspace read-only after the grace period" />
        </div>
      </Panel>
      <Panel title="Renewals and expiry">
        <div className="grid gap-4 sm:grid-cols-3">
          <Field name="Grace period (days)" value={f.graceDays} onChange={set('graceDays')} disabled={!manage} hint="Full access after the period ends" />
          <Field name="Renewal invoice (days before)" value={f.renewalNoticeDays} onChange={set('renewalNoticeDays')} disabled={!manage} />
          <Choice name="After expiry" value={f.expiredAccess} onChange={set('expiredAccess')} disabled={!manage} options={[['READ_ONLY', 'Read-only'], ['BLOCKED', 'Blocked except billing']]} />
          <Choice name="HRMS after expiry" value={f.hrmsExpiredPolicy} onChange={set('hrmsExpiredPolicy')} disabled={!manage} options={[['INHERIT', 'Inherit global policy'], ['READ_ONLY', 'Read-only (preserve data)'], ['RESTRICTED_SELF_SERVICE', 'Employee self-service only'], ['BLOCKED', 'Blocked except billing']]} />
        </div>
      </Panel>
      <Panel title="Offline payments">
        <div className="space-y-4">
          <Check name="Accept UPI, QR and bank transfer" checked={manual} onChange={setManual} disabled={!manage} />
          <Field name="Days to pay an order" value={f.orderValidityDays} onChange={set('orderValidityDays')} disabled={!manage} hint="Unpaid orders lapse after this and their invoices are voided" />
        </div>
      </Panel>
      <Panel title="Tax, currency and invoices">
        <div className="grid gap-4 sm:grid-cols-3">
          <Choice name="Tax" value={f.taxMode} onChange={set('taxMode')} disabled={!manage} options={[['NONE', 'No tax'], ['GST', 'GST (India)'], ['FLAT', 'Flat rate']]} />
          <Field name="Tax rate (%)" value={f.taxRate} onChange={set('taxRate')} disabled={!manage} />
          <Field name="Currencies" value={f.currencies} onChange={set('currencies')} disabled={!manage} hint="ISO codes, comma separated" />
          <Field name="Seller name" value={f.sellerName} onChange={set('sellerName')} disabled={!manage} />
          <Field name="Seller GSTIN / tax ID" value={f.sellerTaxId} onChange={set('sellerTaxId')} disabled={!manage} />
          <Field name="SAC code" value={f.sacCode} onChange={set('sacCode')} disabled={!manage} />
          <Field name="Seller state code" value={f.sellerStateCode} onChange={set('sellerStateCode')} disabled={!manage} />
          <Field name="Seller country" value={f.sellerCountry} onChange={set('sellerCountry')} disabled={!manage} hint="Two letters, e.g. IN" />
          <div />
          <Field name="Invoice prefix" value={f.invoicePrefix} onChange={set('invoicePrefix')} disabled={!manage} />
          <Field name="Receipt prefix" value={f.receiptPrefix} onChange={set('receiptPrefix')} disabled={!manage} />
        </div>
        <div className="mt-4"><Field name="Seller address" rows={2} value={f.sellerAddress} onChange={set('sellerAddress')} disabled={!manage} /></div>
      </Panel>
      {manage && (
        <div className="space-y-3">
          <Field name="Reason" required rows={2} value={reason} onChange={setReason} hint="Saved in the audit log" />
          {err && <Notice>{err}</Notice>}
          {ok && <Notice tone="success">Saved. New quotes use these settings now.</Notice>}
          <Button type="submit" loading={busy} disabled={reason.trim().length < 5}>Save settings</Button>
        </div>
      )}
    </form>
  );
}

// ------------------------------------------------------- Workspace account

/** Per-customer modular billing inside the workspace drawer: modules, seats, negotiated prices, extensions. */
export function ModularAccount({ workspaceId }: { workspaceId: string }) {
  const me = useAdminAccess();
  const manage = me.can('subscriptions.manage');
  const { data: w, error, loading, reload, setData } = useAdmin<any>(`/billing/workspaces/${workspaceId}`);
  const { data: modules } = useAdmin<any[]>('/billing/modules');
  const [dialog, setDialog] = useState<null | 'extend' | 'comp' | { kind: 'price' | 'seats'; item: any }>(null);
  const live = (w?.items || []).filter((i: any) => i.status !== 'REMOVED');
  return (
    <LoadState error={error} loading={loading} has={Boolean(w)} onRetry={reload}>
      {w && (
        <div className="space-y-5">
          <Facts items={[['Billing', w.subscription.billingMode === 'MODULAR' ? 'Per module' : `Plan: ${w.subscription.planName}`], ['Status', <Status key="s" value={w.subscription.status} />], ['Cycle', label(w.subscription.billingCycle)], ['Period ends', dateOnly(w.subscription.currentPeriodEnd)], ['Trial ends', dateOnly(w.subscription.trialEndsAt)], ['Renewal change', w.subscription.pendingChange?.cycle ? `Switches to ${label(w.subscription.pendingChange.cycle)}` : '—']]} />
          <ul className="divide-y divide-border rounded-xl border border-border">
            {!live.length && <li className="px-4 py-6 text-center text-sm text-muted-foreground">No modules.</li>}
            {live.map((i: any) => (
              <li key={i.id} className="space-y-2 px-4 py-3 text-sm">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <span className="font-medium">{i.moduleName}{i.status === 'SCHEDULED_REMOVAL' && <span className="ml-2 text-xs font-normal text-warning">Ends at renewal</span>}</span>
                  <span className="text-xs tabular-nums text-muted-foreground">{i.assigned} of {i.seats} seats{i.pendingSeats != null ? ` · ${i.pendingSeats} from renewal` : ''}</span>
                </div>
                <SeatStrip seats={i.seats} assigned={i.assigned} pending={i.pendingSeats} />
                <div className="text-xs text-muted-foreground">
                  {money(i.terms.baseMonthlyMinor, i.terms.currency)} + {money(i.terms.seatMonthlyMinor, i.terms.currency)}/seat monthly · {money(i.terms.baseYearlyMinor, i.terms.currency)} + {money(i.terms.seatYearlyMinor, i.terms.currency)}/seat yearly
                  {i.customTerms && ' · negotiated'}
                </div>
                {manage && <div className="flex gap-1"><Button size="sm" variant="ghost" onClick={() => setDialog({ kind: 'price', item: i })}>Custom price</Button><Button size="sm" variant="ghost" onClick={() => setDialog({ kind: 'seats', item: i })}>Set seats</Button></div>}
              </li>
            ))}
          </ul>
          {manage && (
            <div className="flex flex-wrap gap-2">
              <Button variant="secondary" onClick={() => setDialog('extend')}>Extend period</Button>
              <Button variant="secondary" onClick={() => setDialog('comp')}>Grant complimentary modules</Button>
            </div>
          )}
          <AllowancePanel workspaceId={workspaceId} ownerId={w.ownerId} manage={manage} />
          <Panel title="History">
            <PlainTable rows={w.events} empty="No changes." columns={[{ key: 'd', name: 'When', render: (e) => when(e.createdAt) }, { key: 't', name: 'Change', render: (e) => label(e.type) }, { key: 's', name: 'Status', render: (e) => e.toStatus ? `${label(e.fromStatus || '—')} → ${label(e.toStatus)}` : '—' }, { key: 'b', name: 'By', render: (e) => label(e.source) }, { key: 'r', name: 'Reason', render: (e) => e.reason || '—' }]} />
          </Panel>
        </div>
      )}
      {dialog === 'extend' && <ExtendDialog workspaceId={workspaceId} onClose={() => setDialog(null)} onSaved={setData} />}
      {dialog === 'comp' && modules && <ComplimentaryDialog workspaceId={workspaceId} modules={modules} onClose={() => setDialog(null)} onSaved={setData} />}
      {dialog && typeof dialog === 'object' && dialog.kind === 'price' && <PriceDialog workspaceId={workspaceId} item={dialog.item} onClose={() => setDialog(null)} onSaved={setData} />}
      {dialog && typeof dialog === 'object' && dialog.kind === 'seats' && <SeatsDialog workspaceId={workspaceId} item={dialog.item} onClose={() => setDialog(null)} onSaved={setData} />}
    </LoadState>
  );
}

/** Free and extra workspaces of the owner, and member slots of this workspace, with manual adjustments. */
function AllowancePanel({ workspaceId, ownerId, manage }: { workspaceId: string; ownerId: string | null; manage: boolean }) {
  const path = `/billing/allowances?workspaceId=${encodeURIComponent(workspaceId)}${ownerId ? `&userId=${encodeURIComponent(ownerId)}` : ''}`;
  const { data, error, loading, reload, setData } = useAdmin<any>(path);
  const [adjust, setAdjust] = useState<null | 'WORKSPACE' | 'MEMBER'>(null);
  const rows = data
    ? [
        ...(data.workspaces ? [{ kind: 'WORKSPACE' as const, name: 'Workspaces (owner)', used: data.workspaces.owned, ...data.workspaces }] : []),
        { kind: 'MEMBER' as const, name: 'Members (this workspace)', ...data.members },
      ]
    : [];
  return (
    <Panel title="Workspaces and members">
      <LoadState error={error} loading={loading} has={Boolean(data)} onRetry={reload}>
        <ul className="divide-y divide-border">
          {rows.map((r) => (
            <li key={r.kind} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
              <span>{r.name}</span>
              <span className="text-xs tabular-nums text-muted-foreground">
                {r.used} of {r.limit ?? 'unlimited'}{r.free != null ? ` · ${r.free} free + ${r.extra} extra` : ''}
                {r.paid > 0 && r.periodEnd ? ` · ${r.paid} paid until ${dateOnly(r.periodEnd)}` : ''}
              </span>
              {manage && r.free != null && <Button size="sm" variant="ghost" onClick={() => setAdjust(r.kind)}>Adjust</Button>}
            </li>
          ))}
        </ul>
      </LoadState>
      {adjust && <AllowanceDialog kind={adjust} workspaceId={workspaceId} ownerId={ownerId} onClose={() => setAdjust(null)} onSaved={(v) => { setData({ ...data, ...v }); setAdjust(null); }} />}
    </Panel>
  );
}

function AllowanceDialog({ kind, workspaceId, ownerId, onClose, onSaved }: { kind: 'WORKSPACE' | 'MEMBER'; workspaceId: string; ownerId: string | null; onClose: () => void; onSaved: (v: any) => void }) {
  const [qty, setQty] = useState('1');
  const n = Number(qty);
  return (
    <ActionDialog
      title={kind === 'WORKSPACE' ? 'Adjust extra workspaces' : 'Adjust extra member slots'}
      description="Positive adds slots free of charge with no end date; negative removes them. Existing workspaces and members are never removed."
      confirm="Save"
      onClose={onClose}
      disabled={!Number.isInteger(n) || n === 0}
      onConfirm={async (reason) => onSaved(await adminSend('POST', '/billing/allowances', { kind, quantity: n, reason, ...(kind === 'WORKSPACE' ? { userId: ownerId } : { workspaceId }) }))}
    >
      <Field name="Change by" value={qty} onChange={(v) => setQty(v.replace(/[^\d-]/g, ''))} hint="e.g. 2 or -1" />
    </ActionDialog>
  );
}

function ExtendDialog({ workspaceId, onClose, onSaved }: { workspaceId: string; onClose: () => void; onSaved: (v: any) => void }) {
  const [days, setDays] = useState('7');
  return (
    <ActionDialog title="Extend period" description="Moves the trial or paid period end later. Nothing is charged." confirm="Extend" onClose={onClose} disabled={!(Number(days) >= 1)} onConfirm={async (reason) => onSaved(await adminSend('POST', `/billing/workspaces/${workspaceId}/extend`, { days: Number(days), reason }))}>
      <Field name="Days" value={days} onChange={setDays} />
    </ActionDialog>
  );
}

function ComplimentaryDialog({ workspaceId, modules, onClose, onSaved }: { workspaceId: string; modules: any[]; onClose: () => void; onSaved: (v: any) => void }) {
  const [picked, setPicked] = useState<Record<string, string>>({});
  const [ends, setEnds] = useState(() => new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10));
  const list = Object.entries(picked).filter(([, v]) => Number(v) > 0);
  return (
    <ActionDialog title="Grant complimentary modules" description="Free access until the date you choose, then the normal renewal rules apply. The customer is notified." confirm="Grant" disabled={!list.length} onClose={onClose} onConfirm={async (reason) => onSaved(await adminSend('POST', `/billing/workspaces/${workspaceId}/complimentary`, { modules: list.map(([code, seats]) => ({ code, seats: Number(seats) })), endsAt: new Date(`${ends}T23:59:59`).toISOString(), reason }))}>
      <ul className="space-y-2">
        {modules.filter((m) => m.status !== 'ARCHIVED').map((m) => (
          <li key={m.code} className="grid grid-cols-[minmax(0,1fr)_96px] items-center gap-3 text-sm">
            <Check name={m.name} checked={picked[m.code] !== undefined} onChange={(on) => setPicked((p) => { const n = { ...p }; if (on) n[m.code] = String(Math.max(1, m.minSeats)); else delete n[m.code]; return n; })} />
            {picked[m.code] !== undefined && <input aria-label={`${m.name} seats`} value={picked[m.code]} onChange={(e) => setPicked({ ...picked, [m.code]: e.target.value.replace(/\D/g, '') })} className="h-9 rounded-lg border border-border bg-input px-3 text-right text-sm tabular-nums" />}
          </li>
        ))}
      </ul>
      <Field name="Until" type="date" value={ends} onChange={setEnds} />
    </ActionDialog>
  );
}

function PriceDialog({ workspaceId, item, onClose, onSaved }: { workspaceId: string; item: any; onClose: () => void; onSaved: (v: any) => void }) {
  const t = item.customTerms || item.agreed || {};
  const [f, setF] = useState<Record<string, string>>({ baseMonthlyMinor: fromMinor(t.baseMonthlyMinor), baseYearlyMinor: fromMinor(t.baseYearlyMinor), seatMonthlyMinor: fromMinor(t.seatMonthlyMinor), seatYearlyMinor: fromMinor(t.seatYearlyMinor), discount: String((t.discountBps || 0) / 100) });
  const [clear, setClear] = useState(false);
  const set = (k: string) => (v: string) => setF({ ...f, [k]: v });
  return (
    <ActionDialog
      title={`Custom price for ${item.moduleName}`}
      description="Used from this customer's next charge: renewals and added seats. The current paid period is not re-billed."
      confirm="Save price"
      onClose={onClose}
      onConfirm={async (reason) => {
        const m = (k: string) => toMinor(f[k]) ?? 0;
        onSaved(await adminSend('PUT', `/billing/workspaces/${workspaceId}/pricing`, { module: item.moduleCode, terms: clear ? null : { baseMonthlyMinor: m('baseMonthlyMinor'), baseYearlyMinor: m('baseYearlyMinor'), seatMonthlyMinor: m('seatMonthlyMinor'), seatYearlyMinor: m('seatYearlyMinor'), discountBps: Math.round(Number(f.discount || 0) * 100) }, reason }));
      }}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field name="Base, monthly" value={f.baseMonthlyMinor} onChange={set('baseMonthlyMinor')} disabled={clear} />
        <Field name="Base, yearly" value={f.baseYearlyMinor} onChange={set('baseYearlyMinor')} disabled={clear} />
        <Field name="Per seat, monthly" value={f.seatMonthlyMinor} onChange={set('seatMonthlyMinor')} disabled={clear} />
        <Field name="Per seat, yearly" value={f.seatYearlyMinor} onChange={set('seatYearlyMinor')} disabled={clear} />
        <Field name="Discount (%)" value={f.discount} onChange={set('discount')} disabled={clear} />
      </div>
      {item.customTerms && <Check name="Remove the custom price" checked={clear} onChange={setClear} />}
    </ActionDialog>
  );
}

function SeatsDialog({ workspaceId, item, onClose, onSaved }: { workspaceId: string; item: any; onClose: () => void; onSaved: (v: any) => void }) {
  const [seats, setSeats] = useState(String(item.seats));
  return (
    <ActionDialog title={`Seats for ${item.moduleName}`} description={`Changes purchased seats without a payment. ${item.assigned} are assigned and stay.`} confirm="Set seats" onClose={onClose} disabled={!(Number(seats) >= Math.max(1, item.assigned))} onConfirm={async (reason) => onSaved(await adminSend('PUT', `/billing/workspaces/${workspaceId}/seats`, { module: item.moduleCode, seats: Number(seats), reason }))}>
      <Field name="Seats" value={seats} onChange={(v) => setSeats(v.replace(/\D/g, ''))} />
    </ActionDialog>
  );
}
