'use client';

import React, { useMemo, useState } from 'react';
import { Button } from '@/components/ui/Button';
import { Notice } from '@/components/auth/AuthShell';
import { day, fromMinor, label, limitText, money, num, toMinor, when } from '@/lib/admin/format';
import { useAdminAccess, useOpenParam } from '../AdminShell';
import { ActionDialog, Check, Choice, DataTable, Drawer, Facts, Field, LoadState, Meter, PageHeader, Panel, PlainTable, Row, Status, Tabs, adminSend, useAdmin } from '../kit';
import { WalletAdjust, WorkspaceDrawer } from './workspace-drawer';

const statuses = ['TRIAL', 'ACTIVE', 'PENDING_PAYMENT', 'PAST_DUE', 'GRACE_PERIOD', 'EXPIRED', 'CANCELLED', 'SUSPENDED', 'COMPLIMENTARY'];
const opts = (a: string[]) => a.map((s) => [s, label(s)] as [string, string]);

// ------------------------------------------------------------------ Plans

export function PlansPage() {
  const me = useAdminAccess();
  const { data: plans, error, loading, reload } = useAdmin<any[]>('/plans');
  const { data: catalog } = useAdmin<any[]>('/entitlements');
  const [edit, setEdit] = useState<any | null>(null);
  const [status, setStatus] = useState<{ plan: any; to: string } | null>(null);
  const [tab, setTab] = useState<'plans' | 'matrix'>('plans');
  const features = (catalog || []).filter((c) => c.kind !== 'LIMIT');
  const limits = (catalog || []).filter((c) => c.kind === 'LIMIT' && c.available && c.key !== 'seats');
  const manage = me.can('plans.manage');
  return (
    <>
      <PageHeader title="Subscription Plans" hint="Customers keep the terms they agreed to. Editing a plan affects new purchases unless you choose to migrate." actions={manage && <Button onClick={() => setEdit({})}>Create plan</Button>} />
      <div className="mb-4"><Tabs tabs={[['plans', 'Plans'], ['matrix', 'Entitlement matrix']]} value={tab} onChange={setTab} /></div>
      <LoadState error={error} loading={loading} has={Boolean(plans)} onRetry={reload}>
        {plans && tab === 'plans' && (
          <Panel>
            <PlainTable
              empty="No plans."
              rows={plans}
              columns={[
                { key: 'name', name: 'Plan', render: (p) => <><div className="font-medium">{p.name}</div><div className="text-xs text-muted-foreground">{p.code}{p.isSystem ? ' · system' : ''}</div></> },
                { key: 'status', name: 'Status', render: (p) => <><Status value={p.status} /> {p.visibility === 'HIDDEN' && <span className="text-xs text-muted-foreground">Hidden</span>}</> },
                { key: 'm', name: 'Monthly', right: true, render: (p) => money(p.monthlyMinor, p.currency) },
                { key: 'q', name: 'Quarterly', right: true, render: (p) => money(p.quarterlyMinor, p.currency) },
                { key: 'y', name: 'Yearly', right: true, render: (p) => money(p.annualMinor, p.currency) },
                { key: 'seats', name: 'Included seats', right: true, render: (p) => limitText(p.includedSeats) },
                { key: 'trial', name: 'Trial', right: true, render: (p) => (p.trialDays ? `${p.trialDays} days` : '—') },
                { key: 'subs', name: 'Workspaces', right: true, render: (p) => num(p._count.subscriptions) },
                {
                  key: 'act',
                  name: 'Actions',
                  render: (p) => manage && (
                    <div className="flex flex-wrap gap-1">
                      {p.code !== 'GRANDFATHERED' && <Button size="sm" variant="ghost" onClick={() => setEdit(p)}>Edit</Button>}
                      {!p.isSystem && <Button size="sm" variant="ghost" onClick={async () => { await adminSend('POST', `/plans/${p.id}/duplicate`); await reload(); }}>Duplicate</Button>}
                      {!p.isSystem && p.status !== 'PUBLISHED' && <Button size="sm" variant="ghost" onClick={() => setStatus({ plan: p, to: 'PUBLISHED' })}>Publish</Button>}
                      {!p.isSystem && p.status !== 'ARCHIVED' && <Button size="sm" variant="ghost" onClick={() => setStatus({ plan: p, to: 'ARCHIVED' })}>Archive</Button>}
                    </div>
                  ),
                },
              ]}
            />
          </Panel>
        )}
        {plans && tab === 'matrix' && (
          <Panel hint="Features marked “not built” cannot be sold.">
            <div className="overflow-x-auto">
              <table className="w-full min-w-max text-sm">
                <thead><tr className="border-b border-border text-xs text-muted-foreground"><th className="px-3 py-2 text-left font-medium">Entitlement</th>{plans.filter((p) => p.code !== 'GRANDFATHERED').map((p) => <th key={p.id} className="px-3 py-2 font-medium">{p.name}</th>)}</tr></thead>
                <tbody>
                  {[...features, ...limits].map((c) => (
                    <tr key={c.key} className="border-b border-border last:border-0">
                      <th scope="row" className="px-3 py-2 text-left font-normal">{c.name}{!c.available && <span className="ml-1 text-xs text-muted-foreground">not built</span>}</th>
                      {plans.filter((p) => p.code !== 'GRANDFATHERED').map((p) => {
                        const e = p.entitlements.find((x: any) => x.key === c.key);
                        return <td key={p.id} className="px-3 py-2 text-center tabular-nums">{c.kind === 'LIMIT' ? limitText(e ? e.limitValue : null) : e?.enabled ? <span aria-label="Included">✓</span> : <span aria-label="Not included" className="text-muted-foreground">–</span>}</td>;
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Panel>
        )}
      </LoadState>
      {edit && catalog && <PlanEditor plan={edit} catalog={catalog} onClose={() => setEdit(null)} onSaved={reload} />}
      {status && <ActionDialog title={`${status.to === 'PUBLISHED' ? 'Publish' : 'Archive'} ${status.plan.name}`} description={status.to === 'PUBLISHED' ? 'Public plans appear on the pricing page immediately.' : 'It can no longer be bought. Current subscribers keep it.'} confirm={status.to === 'PUBLISHED' ? 'Publish' : 'Archive'} danger={status.to === 'ARCHIVED'} onClose={() => setStatus(null)} onConfirm={async (reason) => { await adminSend('POST', `/plans/${status.plan.id}/status`, { status: status.to, reason }); await reload(); }} />}
    </>
  );
}

const PRICE_KEYS: Array<[string, string]> = [['monthlyMinor', 'Monthly price'], ['quarterlyMinor', 'Quarterly price'], ['annualMinor', 'Yearly price'], ['seatMonthlyMinor', 'Extra seat, monthly'], ['seatQuarterlyMinor', 'Extra seat, quarterly'], ['seatAnnualMinor', 'Extra seat, yearly']];

function PlanEditor({ plan, catalog, onClose, onSaved }: { plan: any; catalog: any[]; onClose: () => void; onSaved: () => Promise<void> }) {
  const isNew = !plan.id;
  const [f, setF] = useState<Record<string, string>>({
    name: plan.name || '', description: plan.description || '', currency: plan.currency || 'INR', pricingModel: plan.pricingModel || 'FIXED',
    visibility: plan.visibility || 'PUBLIC', trialDays: String(plan.trialDays ?? 0), includedSeats: String(plan.includedSeats ?? 5), minSeats: String(plan.minSeats ?? 1),
    maxSeats: plan.maxSeats ? String(plan.maxSeats) : '', supportLevel: plan.supportLevel || 'STANDARD', sortOrder: String(plan.sortOrder ?? 10),
    ...Object.fromEntries(PRICE_KEYS.map(([k]) => [k, fromMinor(plan[k])])),
  });
  const [custom, setCustom] = useState(Boolean(plan.isCustom));
  const [on, setOn] = useState<string[]>(isNew ? catalog.filter((c) => c.kind !== 'LIMIT' && c.available).map((c) => c.key) : plan.entitlements.filter((e: any) => e.enabled).map((e: any) => e.key));
  const [limits, setLimits] = useState<Record<string, string>>(() => Object.fromEntries((plan.entitlements || []).filter((e: any) => e.limitValue !== null).map((e: any) => [e.key, String(e.limitValue)])));
  const [existing, setExisting] = useState('KEEP');
  const set = (k: string) => (v: string) => setF({ ...f, [k]: v });
  const badPrice = PRICE_KEYS.some(([k]) => Number.isNaN(toMinor(f[k])));
  const badLimit = Object.values(limits).some((v) => v.trim() && !/^\d+$/.test(v.trim()));
  const limitDefs = catalog.filter((c) => c.kind === 'LIMIT' && c.available && c.key !== 'seats');
  return (
    <ActionDialog
      title={isNew ? 'Create plan' : `Edit ${plan.name}`}
      description={isNew ? 'Saved as a draft. Publish it when it is ready.' : `${num(plan._count?.subscriptions)} workspaces use this plan.`}
      confirm={isNew ? 'Create draft' : 'Save plan'}
      reason={!isNew}
      disabled={f.name.trim().length < 2 || badPrice || badLimit}
      onClose={onClose}
      onConfirm={async (reason) => {
        const body = {
          name: f.name, description: f.description, currency: f.currency, pricingModel: f.pricingModel, visibility: f.visibility, isCustom: custom, supportLevel: f.supportLevel,
          trialDays: Number(f.trialDays) || 0, includedSeats: Number(f.includedSeats) || 1, minSeats: Number(f.minSeats) || 1, maxSeats: f.maxSeats ? Number(f.maxSeats) : null, sortOrder: Number(f.sortOrder) || 0,
          ...Object.fromEntries(PRICE_KEYS.map(([k]) => [k, toMinor(f[k])])),
          entitlements: [
            ...catalog.filter((c) => c.kind !== 'LIMIT' && c.available).map((c) => ({ key: c.key, enabled: on.includes(c.key) })),
            ...limitDefs.filter((c) => limits[c.key]?.trim()).map((c) => ({ key: c.key, limitValue: Number(limits[c.key]) })),
          ],
        };
        if (isNew) await adminSend('POST', '/plans', body);
        else await adminSend('PUT', `/plans/${plan.id}`, { ...body, reason, existing });
        await onSaved();
      }}
    >
      <Field name="Name" required value={f.name} onChange={set('name')} />
      <Field name="Description" rows={2} value={f.description} onChange={set('description')} />
      <div className="grid grid-cols-2 gap-3">
        <Choice name="Pricing" value={f.pricingModel} onChange={set('pricingModel')} options={[['FIXED', 'Fixed per workspace'], ['PER_SEAT', 'Per member']]} />
        <Field name="Currency" value={f.currency} onChange={(v) => set('currency')(v.toUpperCase().slice(0, 3))} />
        {PRICE_KEYS.map(([k, n]) => <Field key={k} name={n} value={f[k]} onChange={set(k)} placeholder="Not sold" />)}
        <Field name="Included seats" type="number" value={f.includedSeats} onChange={set('includedSeats')} />
        <Field name="Minimum seats" type="number" value={f.minSeats} onChange={set('minSeats')} />
        <Field name="Maximum seats" type="number" value={f.maxSeats} onChange={set('maxSeats')} placeholder="No maximum" />
        <Field name="Trial days" type="number" value={f.trialDays} onChange={set('trialDays')} />
        <Choice name="Visibility" value={f.visibility} onChange={set('visibility')} options={[['PUBLIC', 'Public'], ['HIDDEN', 'Hidden']]} />
        <Choice name="Support level" value={f.supportLevel} onChange={set('supportLevel')} options={[['COMMUNITY', 'Community'], ['STANDARD', 'Standard'], ['PRIORITY', 'Priority'], ['DEDICATED', 'Dedicated']]} />
        <Field name="Display order" type="number" value={f.sortOrder} onChange={set('sortOrder')} />
      </div>
      <Check name="Negotiated plan" hint="Shown as “contact us”, without prices." checked={custom} onChange={setCustom} />
      {['Tasks', 'People', 'Attendance', 'Platform'].map((g) => (
        <fieldset key={g}>
          <legend className="mb-2 text-sm font-semibold">{g}</legend>
          <div className="grid grid-cols-2 gap-2">{catalog.filter((c) => c.group === g && c.kind !== 'LIMIT').map((c) => <Check key={c.key} name={c.name} disabled={!c.available} hint={c.available ? undefined : 'Not built yet'} checked={c.available && on.includes(c.key)} onChange={(v) => setOn(v ? [...on, c.key] : on.filter((x) => x !== c.key))} />)}</div>
        </fieldset>
      ))}
      <fieldset>
        <legend className="mb-2 text-sm font-semibold">Limits</legend>
        <div className="grid grid-cols-2 gap-3">{limitDefs.map((c) => <Field key={c.key} name={`${c.name}${c.monthly ? ' / month' : ''}`} value={limits[c.key] || ''} onChange={(v) => setLimits({ ...limits, [c.key]: v })} placeholder="Unlimited" />)}</div>
      </fieldset>
      {!isNew && <Choice name="Workspaces already on this plan" value={existing} onChange={setExisting} options={[['KEEP', 'Keep their agreed terms'], ['MIGRATE', 'Move to the new features and limits (prices stay)']]} />}
    </ActionDialog>
  );
}

// ---------------------------------------------------------- Subscriptions

export function SubscriptionsPage() {
  const [open, setOpen] = useOpenParam();
  const [key, setKey] = useState(0);
  return (
    <>
      <PageHeader title="Subscriptions" hint="Open a workspace to change its subscription." />
      <DataTable
        path="/subscriptions"
        reloadKey={key}
        filters={[{ key: 'status', name: 'Any status', options: opts(statuses) }]}
        onRow={(r) => setOpen(r.workspace.id)}
        columns={[
          { key: 'workspace', name: 'Workspace', render: (s) => s.workspace.name },
          { key: 'customer', name: 'Customer', render: (s) => s.customer?.companyName || s.customer?.name || '—' },
          { key: 'planName', name: 'Plan' },
          { key: 'status', name: 'Status', render: (s) => <><Status value={s.status} />{s.cancelAtPeriodEnd && <div className="text-xs text-muted-foreground">Cancels at period end</div>}{s.pendingChange && <div className="text-xs text-muted-foreground">Change scheduled</div>}</> },
          { key: 'billingCycle', name: 'Cycle', render: (s) => label(s.billingCycle) },
          { key: 'seats', name: 'Extra seats', right: true },
          { key: 'trialEndsAt', name: 'Trial ends', render: (s) => day(s.trialEndsAt) },
          { key: 'currentPeriodEnd', name: 'Period ends', sort: true, render: (s) => day(s.currentPeriodEnd) },
        ]}
      />
      {open && <WorkspaceDrawer id={open} onClose={() => { setOpen(null); setKey(key + 1); }} />}
    </>
  );
}

// --------------------------------------------------------------- Payments

export function PaymentsPage() {
  const me = useAdminAccess();
  const [tab, setTab] = useState<'payments' | 'events'>('payments');
  const [row, setRow] = useState<Row | null>(null);
  const [refund, setRefund] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [key, setKey] = useState(0);
  const left = row ? row.amountMinor - row.refundedMinor : 0;
  return (
    <>
      <PageHeader title="Payments" hint="Plans and credits are granted only after the provider confirms a payment, or an administrator records one received offline." />
      <div className="mb-4"><Tabs tabs={[['payments', 'Payments'], ['events', 'Provider events']]} value={tab} onChange={setTab} /></div>
      {tab === 'payments' ? (
        <DataTable
          path="/payments"
          reloadKey={key}
          onRow={(r) => { setRow(r); setNote(null); }}
          filters={[{ key: 'status', name: 'Any status', options: opts(['CREATED', 'PENDING', 'SUCCEEDED', 'FAILED', 'PARTIALLY_REFUNDED', 'REFUNDED']) }, { key: 'type', name: 'Any method', options: [['RAZORPAY', 'Razorpay'], ['STRIPE', 'Stripe'], ['OFFLINE', 'Offline']] }]}
          columns={[
            { key: 'w', name: 'Workspace', render: (p) => p.workspace.name },
            { key: 'purpose', name: 'For', render: (p) => label(p.purpose) },
            { key: 'provider', name: 'Method', render: (p) => label(p.provider) },
            { key: 'amountMinor', name: 'Amount', sort: true, right: true, render: (p) => money(p.amountMinor, p.currency) },
            { key: 'refunded', name: 'Refunded', right: true, render: (p) => (p.refundedMinor ? money(p.refundedMinor, p.currency) : '—') },
            { key: 'status', name: 'Status', render: (p) => <><Status value={p.status} />{p.failureMessage && <div className="max-w-56 truncate text-xs text-muted-foreground" title={p.failureMessage}>{p.failureMessage}</div>}</> },
            { key: 'createdAt', name: 'Date', sort: true, render: (p) => when(p.createdAt) },
          ]}
        />
      ) : (
        <DataTable path="/payment-events" searchable={false} filters={[{ key: 'status', name: 'Any status', options: opts(['RECEIVED', 'PROCESSED', 'IGNORED', 'FAILED']) }]} columns={[{ key: 'provider', name: 'Provider', render: (e) => label(e.provider) }, { key: 'type', name: 'Event' }, { key: 'status', name: 'Status', render: (e) => <Status value={e.status} /> }, { key: 'attempts', name: 'Attempts', right: true }, { key: 'error', name: 'Note', render: (e) => e.error || '—' }, { key: 'createdAt', name: 'Received', render: (e) => when(e.createdAt) }]} />
      )}
      {row && (
        <Drawer title={money(row.amountMinor, row.currency)} subtitle={<><Status value={row.status} /><span>{row.workspace.name}</span></>} onClose={() => { setRow(null); setKey(key + 1); }}>
          {note && <Notice tone="info">{note}</Notice>}
          <Facts items={[['Payment ID', <code key="a" className="text-xs">{row.id}</code>], ['Customer', row.customer?.name || '—'], ['Method', label(row.provider)], ['Provider order', row.providerOrderId || '—'], ['Provider payment', row.providerPaymentId || row.offlineReference || '—'], ['Created', when(row.createdAt)], ['Confirmed', when(row.succeededAt)], ['Problem', row.failureMessage || '—']]} />
          <Panel title="Price"><PlainTable rows={[...(row.quote?.lines || []), ...(row.quote?.discountMinor ? [{ description: 'Discount', quantity: '', amountMinor: -row.quote.discountMinor }] : []), ...(row.quote?.taxDetails || []).map((t: any) => ({ description: t.name, quantity: '', amountMinor: t.amountMinor }))]} empty="No lines." columns={[{ key: 'description', name: 'Item' }, { key: 'quantity', name: 'Quantity', right: true }, { key: 'a', name: 'Amount', right: true, render: (l) => money(l.amountMinor, row.currency) }]} /></Panel>
          <Panel title="Refunds"><PlainTable rows={row.refunds} empty="No refunds." columns={[{ key: 'a', name: 'Amount', render: (r) => money(r.amountMinor, row.currency) }, { key: 'status', name: 'Status', render: (r) => <Status value={r.status} /> }, { key: 'reason', name: 'Reason' }, { key: 'd', name: 'Date', render: (r) => day(r.createdAt) }]} /></Panel>
          <div className="flex gap-2">
            {me.can('payments.manage') && row.provider !== 'OFFLINE' && ['CREATED', 'PENDING', 'FAILED'].includes(row.status) && <Button variant="secondary" onClick={async () => { try { const r = await adminSend('POST', `/payments/${row.id}/reconcile`); setNote(`The provider reports: ${label(r.status)}.`); setRow({ ...row, status: r.status }); } catch (e) { setNote((e as Error).message); } }}>Check with provider</Button>}
            {me.can('payments.refund') && ['SUCCEEDED', 'PARTIALLY_REFUNDED'].includes(row.status) && left > 0 && <Button variant="destructive" onClick={() => setRefund(true)}>Refund</Button>}
          </div>
          {refund && <RefundDialog row={row} left={left} onClose={() => setRefund(false)} onDone={() => { setRow(null); setKey(key + 1); }} />}
        </Drawer>
      )}
    </>
  );
}

function RefundDialog({ row, left, onClose, onDone }: { row: Row; left: number; onClose: () => void; onDone: () => void }) {
  const [amount, setAmount] = useState(fromMinor(left));
  const [key] = useState(() => crypto.randomUUID());
  const minor = toMinor(amount);
  return (
    <ActionDialog title="Refund payment" description={`Up to ${money(left, row.currency)}. ${row.provider === 'OFFLINE' ? 'Return the money yourself first; this records it.' : 'Sent to the payment provider.'} The subscription is not changed.`} confirm="Refund" danger disabled={!minor || minor > left} onClose={onClose} onConfirm={async (reason) => { await adminSend('POST', `/payments/${row.id}/refund`, { amountMinor: minor, reason, idempotencyKey: key }); onDone(); }}>
      <Field name="Amount" value={amount} onChange={setAmount} />
    </ActionDialog>
  );
}

export function InvoicesPage() {
  const [row, setRow] = useState<Row | null>(null);
  return (
    <>
      <PageHeader title="Invoices" hint="Issued automatically for every confirmed payment." />
      <DataTable path="/invoices" onRow={setRow} filters={[{ key: 'status', name: 'Any status', options: opts(['PAID', 'OPEN', 'VOID', 'REFUNDED']) }]} columns={[{ key: 'invoiceNumber', name: 'Invoice' }, { key: 'w', name: 'Workspace', render: (i) => i.workspace.name }, { key: 'sub', name: 'Subtotal', right: true, render: (i) => money(i.subtotalMinor, i.currency) }, { key: 'tax', name: 'Tax', right: true, render: (i) => money(i.taxMinor, i.currency) }, { key: 'amountCents', name: 'Total', right: true, render: (i) => money(i.amountCents, i.currency) }, { key: 'status', name: 'Status', render: (i) => <Status value={i.status} /> }, { key: 'issuedAt', name: 'Issued', render: (i) => day(i.issuedAt) }]} />
      {row && (
        <Drawer title={row.invoiceNumber} subtitle={<Status value={row.status} />} onClose={() => setRow(null)}>
          <Facts items={[['Billed to', row.buyer?.name || '—'], ['Buyer tax ID', row.buyer?.taxId || '—'], ['Seller', row.seller?.name || 'Not set in System Configuration'], ['Seller tax ID', row.seller?.taxId || '—'], ['Period', `${day(row.periodStart)} – ${day(row.periodEnd)}`], ['Issued', when(row.issuedAt)]]} />
          <PlainTable rows={[...row.lines, ...(row.discountMinor ? [{ description: 'Discount', amountMinor: -row.discountMinor }] : []), ...row.taxDetails.map((t: any) => ({ description: `${t.name} ${t.rateBps / 100}%`, amountMinor: t.amountMinor })), { description: 'Total', amountMinor: row.amountCents }]} empty="" columns={[{ key: 'description', name: 'Item' }, { key: 'quantity', name: 'Quantity', right: true, render: (l) => l.quantity ?? '' }, { key: 'a', name: 'Amount', right: true, render: (l) => money(l.amountMinor, row.currency) }]} />
        </Drawer>
      )}
    </>
  );
}

// ---------------------------------------------------------------- Coupons

export function CouponsPage() {
  const me = useAdminAccess();
  const [edit, setEdit] = useState<Row | null>(null);
  const [key, setKey] = useState(0);
  const value = (c: Row) => (c.type === 'PERCENT' ? `${c.value}%` : c.type === 'TRIAL_DAYS' ? `${c.value} days` : money(c.value, c.currency || 'INR'));
  return (
    <>
      <PageHeader title="Coupons & Discounts" hint="Eligibility is checked on the server at quote and at redemption." actions={me.can('coupons.manage') && <Button onClick={() => setEdit({})}>Create coupon</Button>} />
      <DataTable path="/coupons" reloadKey={key} onRow={me.can('coupons.manage') ? setEdit : undefined} columns={[{ key: 'code', name: 'Code' }, { key: 'type', name: 'Type', render: (c) => label(c.type) }, { key: 'value', name: 'Value', right: true, render: value }, { key: 'used', name: 'Redeemed', right: true, render: (c) => `${num(c.redeemedCount)} / ${c.maxRedemptions === null ? 'Unlimited' : num(c.maxRedemptions)}` }, { key: 'valid', name: 'Valid', render: (c) => `${day(c.startsAt)} – ${day(c.endsAt)}` }, { key: 'isActive', name: 'Status', render: (c) => <Status value={c.isActive ? 'ACTIVE' : 'OFF'} /> }]} />
      {edit && <CouponEditor c={edit} onClose={() => setEdit(null)} onSaved={() => setKey(key + 1)} />}
    </>
  );
}

function CouponEditor({ c, onClose, onSaved }: { c: Row; onClose: () => void; onSaved: () => void }) {
  const { data: plans } = useAdmin<any[]>('/plans');
  const { data: modules } = useAdmin<any[]>('/modules');
  const cash = (t: string) => t === 'FIXED' || t === 'PROMO_CREDIT';
  const [f, setF] = useState<Record<string, string>>({ code: c.code || '', description: c.description || '', type: c.type || 'PERCENT', value: c.value ? (cash(c.type) ? fromMinor(c.value) : String(c.value)) : '', currency: c.currency || 'INR', startsAt: c.startsAt?.slice(0, 10) || '', endsAt: c.endsAt?.slice(0, 10) || '', maxRedemptions: c.maxRedemptions ? String(c.maxRedemptions) : '', perCustomerLimit: String(c.perCustomerLimit || 1), minimum: fromMinor(c.minimumMinor || 0), durationCycles: String(c.durationCycles || 1) });
  const [planIds, setPlanIds] = useState<string[]>(c.planIds || []);
  const [moduleCodes, setModuleCodes] = useState<string[]>(c.moduleCodes || []);
  const [first, setFirst] = useState(Boolean(c.firstPurchaseOnly));
  const [active, setActive] = useState(c.isActive ?? true);
  const set = (k: string) => (v: string) => setF({ ...f, [k]: v });
  const v = cash(f.type) ? toMinor(f.value) : /^\d+$/.test(f.value) ? Number(f.value) : NaN;
  const min = toMinor(f.minimum);
  return (
    <ActionDialog title={c.id ? `Edit ${c.code}` : 'Create coupon'} reason={false} confirm="Save coupon" disabled={!/^[A-Za-z0-9_-]{3,30}$/.test(f.code) || !v || Number.isNaN(v) || Number.isNaN(min)} onClose={onClose} onConfirm={async () => {
      const body = { code: f.code, description: f.description, type: f.type, value: v, ...(cash(f.type) ? { currency: f.currency } : {}), ...(f.startsAt ? { startsAt: new Date(f.startsAt).toISOString() } : {}), ...(f.endsAt ? { endsAt: new Date(`${f.endsAt}T23:59:59`).toISOString() } : {}), maxRedemptions: f.maxRedemptions ? Number(f.maxRedemptions) : null, perCustomerLimit: Number(f.perCustomerLimit) || 1, planIds, moduleCodes, customerIds: c.customerIds || [], firstPurchaseOnly: first, minimumMinor: min || 0, durationCycles: Number(f.durationCycles) || 1, isActive: active };
      await adminSend(c.id ? 'PUT' : 'POST', c.id ? `/coupons/${c.id}` : '/coupons', body);
      onSaved();
    }}>
      <Field name="Code" required value={f.code} onChange={(x) => set('code')(x.toUpperCase())} disabled={c.redeemedCount > 0} />
      <Field name="Description" value={f.description} onChange={set('description')} />
      <div className="grid grid-cols-2 gap-3">
        <Choice name="Type" value={f.type} onChange={set('type')} disabled={c.redeemedCount > 0} options={[['PERCENT', 'Percentage off'], ['FIXED', 'Amount off'], ['TRIAL_DAYS', 'Longer trial'], ['PROMO_CREDIT', 'Promotional credit']]} />
        <Field name={f.type === 'PERCENT' ? 'Percent' : f.type === 'TRIAL_DAYS' ? 'Extra days' : 'Amount'} required value={f.value} onChange={set('value')} />
        {cash(f.type) && <Field name="Currency" value={f.currency} onChange={(x) => set('currency')(x.toUpperCase().slice(0, 3))} />}
        <Field name="Minimum purchase" value={f.minimum} onChange={set('minimum')} />
        <Field name="Starts" type="date" value={f.startsAt} onChange={set('startsAt')} />
        <Field name="Ends" type="date" value={f.endsAt} onChange={set('endsAt')} />
        <Field name="Total redemptions" type="number" value={f.maxRedemptions} onChange={set('maxRedemptions')} placeholder="Unlimited" />
        <Field name="Per customer" type="number" value={f.perCustomerLimit} onChange={set('perCustomerLimit')} />
        <Field name="Billing cycles discounted" type="number" value={f.durationCycles} onChange={set('durationCycles')} />
      </div>
      <fieldset><legend className="mb-2 text-sm font-medium">Plans (none selected = all)</legend><div className="grid grid-cols-2 gap-2">{(plans || []).filter((p) => !p.isSystem).map((p) => <Check key={p.id} name={p.name} checked={planIds.includes(p.id)} onChange={(x) => setPlanIds(x ? [...planIds, p.id] : planIds.filter((i) => i !== p.id))} />)}</div></fieldset>
      <fieldset><legend className="mb-2 text-sm font-medium">Modules (none selected = all)</legend><div className="grid grid-cols-2 gap-2">{(modules || []).filter((m) => m.status !== 'ARCHIVED').map((m) => <Check key={m.code} name={m.name} checked={moduleCodes.includes(m.code)} onChange={(x) => setModuleCodes(x ? [...moduleCodes, m.code] : moduleCodes.filter((c) => c !== m.code))} />)}</div></fieldset>
      <Check name="First purchase only" checked={first} onChange={setFirst} />
      <Check name="Active" checked={active} onChange={setActive} />
    </ActionDialog>
  );
}

// --------------------------------------------------------- Wallets, usage

export function WalletsPage() {
  const me = useAdminAccess();
  const [tab, setTab] = useState<'balances' | 'ledger' | 'rates'>('balances');
  const [adjust, setAdjust] = useState<string | null>(null);
  const [creditNew, setCreditNew] = useState(false);
  const [alert, setAlert] = useState<Row | null>(null);
  const [rate, setRate] = useState<Row | null>(null);
  const [key, setKey] = useState(0);
  const { data: rates, reload } = useAdmin<any[]>('/usage-rates');
  return (
    <>
      <PageHeader
        title="Wallets & Credits"
        hint="Money, prepaid credits, and promotional credits are separate balances. Every change is a permanent ledger entry."
        actions={me.can('wallets.adjust') && <Button onClick={() => setCreditNew(true)}>Credit / Adjust wallet</Button>}
      />
      <div className="mb-4"><Tabs tabs={[['balances', 'Balances'], ['ledger', 'Ledger'], ['rates', 'Usage rates']]} value={tab} onChange={setTab} /></div>
      {tab === 'balances' && <DataTable path="/wallets" reloadKey={key} empty="No wallets yet. Use Credit / Adjust wallet to add balance to any workspace." filters={[{ key: 'type', name: 'Any balance', options: [['CASH', 'Money'], ['PREPAID', 'Prepaid'], ['PROMO', 'Promotional']] }]} columns={[{ key: 'w', name: 'Workspace', render: (w) => w.workspace.name }, { key: 'kind', name: 'Balance', render: (w) => label(w.kind) }, { key: 'balanceMinor', name: 'Amount', sort: true, right: true, render: (w) => money(w.balanceMinor, w.currency) }, { key: 'alert', name: 'Alert below', right: true, render: (w) => (w.alertMinor === null ? '—' : money(w.alertMinor, w.currency)) }, { key: 'updatedAt', name: 'Changed', sort: true, render: (w) => when(w.updatedAt) }, { key: 'a', name: 'Actions', render: (w) => me.can('wallets.adjust') && <div className="flex gap-1"><Button size="sm" variant="ghost" onClick={() => setAdjust(w.workspaceId)}>Adjust</Button><Button size="sm" variant="ghost" onClick={() => setAlert(w)}>Alert</Button></div> }]} />}
      {tab === 'ledger' && <DataTable path="/wallet-transactions" reloadKey={key} searchable={false} filters={[{ key: 'category', name: 'Any category', options: opts(['RECHARGE', 'USAGE', 'ADJUSTMENT', 'PROMOTION', 'REFUND', 'REVERSAL']) }]} columns={[{ key: 'w', name: 'Workspace', render: (t) => t.wallet.workspace.name }, { key: 'k', name: 'Balance', render: (t) => label(t.wallet.kind) }, { key: 'category', name: 'Category', render: (t) => label(t.category) }, { key: 'amt', name: 'Amount', right: true, render: (t) => `${t.direction === 'DEBIT' ? '−' : '+'}${money(t.amountMinor, t.wallet.currency)}` }, { key: 'after', name: 'After', right: true, render: (t) => money(t.balanceAfterMinor, t.wallet.currency) }, { key: 'reason', name: 'Reason' }, { key: 'reference', name: 'Reference', render: (t) => <code className="block max-w-40 truncate text-xs" title={t.reference}>{t.reference}</code> }, { key: 'createdAt', name: 'When', render: (t) => when(t.createdAt) }]} />}
      {tab === 'rates' && <Panel hint="Charged only while active."><PlainTable rows={rates || []} empty="No metered services." columns={[{ key: 'metric', name: 'Service', render: (r) => label(r.metric) }, { key: 'amt', name: 'Charge', render: (r) => `${money(r.amountMinor, r.currency)} per ${num(r.unitSize)}` }, { key: 'r', name: 'When credits run out', render: (r) => (r.restrictWhenEmpty ? 'Stop sending' : 'Continue') }, { key: 's', name: 'Status', render: (r) => <Status value={r.isActive ? 'ACTIVE' : 'OFF'} /> }, { key: 'a', name: 'Actions', render: (r) => me.can('wallets.adjust') && <Button size="sm" variant="ghost" onClick={() => setRate(r)}>Edit</Button> }]} /></Panel>}
      {adjust && <WalletAdjust id={adjust} onClose={() => setAdjust(null)} onDone={async () => setKey(key + 1)} />}
      {creditNew && <WorkspaceWalletPicker onClose={() => setCreditNew(false)} onDone={async () => setKey(key + 1)} />}
      {alert && <AlertDialog w={alert} onClose={() => setAlert(null)} onDone={() => setKey(key + 1)} />}
      {rate && <RateDialog r={rate} onClose={() => setRate(null)} onDone={reload} />}
    </>
  );
}

function WorkspaceWalletPicker({ onClose, onDone }: { onClose: () => void; onDone: () => Promise<void> }) {
  const [search, setSearch] = useState('');
  const { data } = useAdmin<any>(`/workspaces?limit=25${search.trim() ? `&search=${encodeURIComponent(search.trim())}` : ''}`);
  const workspaces = (data?.items || []).map((w: any) => ({ id: w.id, name: `${w.name} (${w.owner?.name || w.owner?.email || w.owner?.phoneNumber || w.id.slice(0, 8)})` }));
  return (
    <WalletAdjust workspaces={workspaces} onClose={onClose} onDone={onDone}>
      <Field name="Filter workspaces" value={search} onChange={setSearch} placeholder="Search workspace or owner…" />
    </WalletAdjust>
  );
}

function AlertDialog({ w, onClose, onDone }: { w: Row; onClose: () => void; onDone: () => void }) {
  const [v, setV] = useState(fromMinor(w.alertMinor));
  const m = toMinor(v);
  return <ActionDialog title="Low-balance alert" description="The workspace owner is notified once when the balance falls to this amount." confirm="Save" disabled={Number.isNaN(m)} onClose={onClose} onConfirm={async (reason) => { await adminSend('PUT', `/workspaces/${w.workspaceId}/wallet/alert`, { kind: w.kind, alertMinor: m, reason }); onDone(); }}><Field name="Amount" value={v} onChange={setV} placeholder="No alert" /></ActionDialog>;
}

function RateDialog({ r, onClose, onDone }: { r: Row; onClose: () => void; onDone: () => Promise<void> }) {
  const [amount, setAmount] = useState(fromMinor(r.amountMinor));
  const [unit, setUnit] = useState(String(r.unitSize));
  const [stop, setStop] = useState(Boolean(r.restrictWhenEmpty));
  const [active, setActive] = useState(Boolean(r.isActive));
  const m = toMinor(amount);
  return (
    <ActionDialog title={`Rate: ${label(r.metric)}`} confirm="Save rate" disabled={m === null || Number.isNaN(m) || !(Number(unit) > 0)} onClose={onClose} onConfirm={async (reason) => { await adminSend('PUT', `/usage-rates/${r.metric}`, { amountMinor: m, unitSize: Number(unit), restrictWhenEmpty: stop, isActive: active, reason }); await onDone(); }}>
      <Field name={`Amount (${r.currency})`} value={amount} onChange={setAmount} />
      <Field name="Per how many units" type="number" value={unit} onChange={setUnit} />
      <Check name="Stop the service when credits run out" hint="Sign-in codes and security messages are never stopped." checked={stop} onChange={setStop} />
      <Check name="Charge for this service" checked={active} onChange={setActive} />
    </ActionDialog>
  );
}

export function UsagePage() {
  const [open, setOpen] = useOpenParam();
  const [key, setKey] = useState(0);
  return (
    <>
      <PageHeader title="Usage & Limits" hint="Monthly figures reset on the first day of the month (UTC)." />
      <DataTable
        path="/usage"
        reloadKey={key}
        onRow={(r) => setOpen(r.id)}
        columns={[
          { key: 'name', name: 'Workspace' },
          { key: 'planName', name: 'Plan', render: (w) => <>{w.planName}{w.access !== 'FULL' && <div><Status value={w.access} /></div>}</> },
          { key: 'tasks', name: 'Tasks', right: true, render: (w) => num(w.tasks) },
          { key: 'm1', name: 'People and work', render: (w) => <div className="w-48 space-y-1.5"><Meter name="Members" {...w.metrics.seats} /><Meter name="Clients" {...w.metrics.clients_max} /><Meter name="Projects" {...w.metrics.projects_max} /></div> },
          { key: 'm2', name: 'Configuration', render: (w) => <div className="w-48 space-y-1.5"><Meter name="Attendance devices" {...(w.metrics.attendance_devices || { used: 0, limit: null })} /><Meter name="Custom fields" {...(w.metrics.custom_fields_max || { used: 0, limit: null })} /><Meter name="Storage (MB)" {...(w.metrics.storage_mb || { used: 0, limit: null })} /></div> },
          { key: 'm3', name: 'This month', render: (w) => <div className="w-48 space-y-1.5"><Meter name="WhatsApp" {...(w.metrics.whatsapp_messages || { used: 0, limit: null })} /><Meter name="Platform Email" {...(w.metrics.platform_email_messages || { used: 0, limit: null })} /><Meter name="Platform Push" {...(w.metrics.platform_push_messages || { used: 0, limit: null })} /><Meter name="Report exports" {...(w.metrics.report_exports || { used: 0, limit: null })} /></div> },
        ]}
      />
      {open && <WorkspaceDrawer id={open} onClose={() => { setOpen(null); setKey(key + 1); }} />}
    </>
  );
}

// ------------------------------------------------------------- Affiliates

export function AffiliatesPage() {
  const me = useAdminAccess();
  const manage = me.can('affiliates.manage');
  const [tab, setTab] = useState<'accounts' | 'commissions' | 'payouts'>('accounts');
  const [key, setKey] = useState(0);
  const [edit, setEdit] = useState<Row | null>(null);
  const [act, setAct] = useState<{ title: string; path: string; body?: object; confirm: string; danger?: boolean; reference?: boolean } | null>(null);
  const [reference, setReference] = useState('');
  const done = () => setKey(key + 1);
  const totals = useMemo(() => (t: Record<string, number>) => Object.entries(t).map(([k, v]) => `${label(k.split(':')[0])} ${money(v, k.split(':')[1])}`).join(', ') || '—', []);
  return (
    <>
      <PageHeader title="Affiliates" hint="Commissions come only from verified payments. Payouts are recorded here; transfers happen outside the app. Turn the program on in Platform Settings." />
      <div className="mb-4"><Tabs tabs={[['accounts', 'Affiliates'], ['commissions', 'Commissions'], ['payouts', 'Payouts']]} value={tab} onChange={setTab} /></div>
      {tab === 'accounts' && <DataTable path="/affiliates" reloadKey={key} onRow={manage ? setEdit : undefined} filters={[{ key: 'status', name: 'Any status', options: opts(['PENDING', 'APPROVED', 'REJECTED', 'SUSPENDED']) }]} columns={[{ key: 'u', name: 'Affiliate', render: (a) => a.user.displayName || a.user.email }, { key: 'code', name: 'Code' }, { key: 'status', name: 'Status', render: (a) => <Status value={a.status} /> }, { key: 'rate', name: 'Rate', right: true, render: (a) => (a.commissionBps === null ? 'Default' : `${a.commissionBps / 100}%`) }, { key: 'r', name: 'Referred', right: true, render: (a) => num(a._count.referrals) }, { key: 't', name: 'Commissions', render: (a) => totals(a.totals) }]} />}
      {tab === 'commissions' && <DataTable path="/commissions" searchable={false} reloadKey={key} filters={[{ key: 'status', name: 'Any status', options: opts(['PENDING', 'APPROVED', 'REVERSED', 'PAID']) }]} columns={[{ key: 'a', name: 'Affiliate', render: (c) => c.affiliate.user.displayName || c.affiliate.code }, { key: 'base', name: 'Payment', right: true, render: (c) => money(c.baseMinor, c.currency) }, { key: 'amt', name: 'Commission', right: true, render: (c) => money(c.amountMinor, c.currency) }, { key: 's', name: 'Status', render: (c) => <><Status value={c.status} />{c.reversalReason && <div className="text-xs text-muted-foreground">{c.reversalReason}</div>}</> }, { key: 'e', name: 'Eligible from', render: (c) => day(c.eligibleAt) }, { key: 'x', name: 'Actions', render: (c) => manage && c.status === 'PENDING' && <div className="flex gap-1"><Button size="sm" variant="ghost" disabled={new Date(c.eligibleAt) > new Date()} onClick={() => setAct({ title: 'Approve commission', path: `/commissions/${c.id}/approve`, confirm: 'Approve' })}>Approve</Button><Button size="sm" variant="ghost" onClick={() => setAct({ title: 'Reverse commission', path: `/commissions/${c.id}/reverse`, confirm: 'Reverse', danger: true })}>Reverse</Button></div> }]} />}
      {tab === 'payouts' && <DataTable path="/payouts" searchable={false} reloadKey={key} filters={[{ key: 'status', name: 'Any status', options: opts(['REQUESTED', 'APPROVED', 'PAID', 'REJECTED']) }]} columns={[{ key: 'a', name: 'Affiliate', render: (p) => p.affiliate.user.displayName || p.affiliate.code }, { key: 'amt', name: 'Amount', right: true, render: (p) => money(p.amountMinor, p.currency) }, { key: 's', name: 'Status', render: (p) => <Status value={p.status} /> }, { key: 'reference', name: 'Reference', render: (p) => p.reference || '—' }, { key: 'd', name: 'Requested', render: (p) => day(p.createdAt) }, { key: 'x', name: 'Actions', render: (p) => manage && <div className="flex gap-1">{p.status === 'REQUESTED' && <Button size="sm" variant="ghost" onClick={() => setAct({ title: 'Approve payout', path: `/payouts/${p.id}/decide`, body: { status: 'APPROVED' }, confirm: 'Approve' })}>Approve</Button>}{p.status === 'APPROVED' && <Button size="sm" variant="ghost" onClick={() => setAct({ title: 'Record transfer', path: `/payouts/${p.id}/decide`, body: { status: 'PAID' }, confirm: 'Mark as paid', reference: true })}>Mark paid</Button>}{['REQUESTED', 'APPROVED'].includes(p.status) && <Button size="sm" variant="ghost" onClick={() => setAct({ title: 'Reject payout', path: `/payouts/${p.id}/decide`, body: { status: 'REJECTED' }, confirm: 'Reject', danger: true })}>Reject</Button>}</div> }]} />}
      {act && <ActionDialog title={act.title} confirm={act.confirm} danger={act.danger} disabled={act.reference && !reference.trim()} onClose={() => setAct(null)} onConfirm={async (reason) => { await adminSend('POST', act.path, { ...act.body, reason, ...(act.reference ? { reference } : {}) }); done(); }}>{act.reference && <Field name="Transfer reference" required value={reference} onChange={setReference} />}</ActionDialog>}
      {edit && <AffiliateDialog a={edit} onClose={() => setEdit(null)} onDone={done} />}
    </>
  );
}

function AffiliateDialog({ a, onClose, onDone }: { a: Row; onClose: () => void; onDone: () => void }) {
  const [status, setStatus] = useState(a.status === 'PENDING' ? 'APPROVED' : a.status);
  const [rate, setRate] = useState(a.commissionBps === null ? '' : String(a.commissionBps / 100));
  const r = rate.trim() === '' ? null : Number(rate);
  return (
    <ActionDialog title={a.user.displayName || a.code} confirm="Save" disabled={r !== null && !(r >= 0 && r <= 90)} onClose={onClose} onConfirm={async (reason) => { await adminSend('PATCH', `/affiliates/${a.id}`, { status, commissionBps: r === null ? null : Math.round(r * 100), reason }); onDone(); }}>
      <Choice name="Status" value={status} onChange={setStatus} options={opts(['APPROVED', 'REJECTED', 'SUSPENDED'])} />
      <Field name="Commission %" value={rate} onChange={setRate} placeholder="Platform default" />
    </ActionDialog>
  );
}
