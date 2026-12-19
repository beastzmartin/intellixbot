'use client';

import React, { Suspense, useCallback, useEffect, useState } from 'react';
import { PageLoader } from '@/components/loading/PageLoader';
import { Button } from '@/components/ui/Button';
import { Notice } from '@/components/auth/AuthShell';
import { Modal } from '@/components/auth/AuthDialogs';
import { Check, Choice, Field, Facts, LoadState, Meter, PageHeader, Panel, PlainTable, Stat, Status, Tabs } from '@/components/admin/kit';
import { apiDownload } from '@/components/saas/download';
import { Cycle, PublicPlan, Quote, saasApi } from '@/lib/api/saas.api';
import { priceLine } from '@/components/saas/price';
import { day, label, limitText, money, num, toMinor, when } from '@/lib/admin/format';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import { BillingTab, ModularBilling } from '@/components/billing/ModularBilling';
import { PersonalBilling } from '@/components/billing/PersonalBilling';
import { billingCan } from '@/lib/api/billing.api';
import { useRouter, useSearchParams } from 'next/navigation';
import { CreditCard } from 'lucide-react';
import { PremiumPage } from '@/components/premium/kit';

type Tab = 'plan' | 'usage' | 'wallet' | 'payments' | 'details';
const CYCLES: Array<[Cycle, string]> = [['MONTHLY', 'Monthly'], ['QUARTERLY', 'Quarterly'], ['YEARLY', 'Yearly']];

const TABS: BillingTab[] = ['overview', 'plans', 'modules', 'seats', 'limits', 'usage', 'ai', 'wallet', 'payments', 'details'];

export default function BillingPage() {
  // useSearchParams needs a Suspense boundary in the App Router.
  return (
    <Suspense fallback={<PageLoader variant="page" />}>
      <BillingPageInner />
    </Suspense>
  );
}

function BillingPageInner() {
  const { activeWorkspaceId, activeWorkspace, hasPermission, refreshContext } = useWorkspace();
  const router = useRouter();
  const params = useSearchParams();
  const asked = params?.get('tab') as BillingTab | null;
  const initialTab: BillingTab = asked && TABS.includes(asked) ? asked : 'overview';
  if (!activeWorkspaceId) return <PageHeader icon={CreditCard} title="Billing" />;
  if ((activeWorkspace?.type || '').toUpperCase() === 'PERSONAL') {
    if (!activeWorkspace?.isOwner && !hasPermission('personal.billing.manage')) {
      return (
        <Notice tone="error">
          Only the owner of this personal workspace can manage its plan and usage settings.
        </Notice>
      );
    }
    return <PersonalBilling key={activeWorkspaceId} workspaceId={activeWorkspaceId} />;
  }
  return (
    <PremiumPage flush width="max-w-none" className="space-y-0">
      <PageHeader icon={CreditCard} title="Billing & Plan" hint={activeWorkspace?.name} />
      {/* key: a workspace switch drops the previous workspace's billing data */}
      <ModularBilling
        key={activeWorkspaceId}
        workspaceId={activeWorkspaceId}
        onChanged={refreshContext}
        initialTab={initialTab}
        onTabChange={(t) => router.replace(t === 'overview' ? '/billing' : `/billing?tab=${t}`, { scroll: false })}
        legacy={(section) => <LegacyBilling embedded only={section} />}
      />
    </PremiumPage>
  );
}

/** Plan-based billing, wallet and billing details: kept for plan subscribers and shown inside the modular page. */
function LegacyBilling({ embedded = false, only }: { embedded?: boolean; only?: Tab }) {
  const { activeWorkspaceId, activeWorkspace, refreshContext } = useWorkspace();
  const [b, setB] = useState<any>(null);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>('plan');
  const [note, setNote] = useState<{ tone: 'success' | 'info' | 'error'; text: string } | null>(null);
  const [buy, setBuy] = useState<PublicPlan | null>(null);
  const [dialog, setDialog] = useState<null | 'seats' | 'fewer' | 'recharge' | 'cancel'>(null);
  const load = useCallback(async () => {
    if (!activeWorkspaceId) return;
    try {
      setB(await saasApi.billing(activeWorkspaceId));
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    }
  }, [activeWorkspaceId]);
  useEffect(() => {
    setB(null);
    void load();
  }, [load]);

  // Coming back from the payment page: ask the provider through the server, never trust the address
  useEffect(() => {
    if (!activeWorkspaceId) return;
    const id = new URLSearchParams(window.location.search).get('payment');
    if (!id) return;
    let tries = 0;
    let live = true;
    const check = async () => {
      try {
        const p = await saasApi.payment(activeWorkspaceId, id);
        if (!live) return;
        if (p.status === 'SUCCEEDED') {
          setNote({ tone: 'success', text: 'Payment confirmed.' });
          window.history.replaceState(null, '', '/billing');
          await load();
          await refreshContext();
        } else if (p.status === 'FAILED') setNote({ tone: 'error', text: 'The payment was not completed. Nothing was changed.' });
        else if (++tries < 10) {
          setNote({ tone: 'info', text: 'Waiting for the payment provider to confirm…' });
          setTimeout(check, 3000);
        } else setNote({ tone: 'info', text: 'The provider has not confirmed the payment yet. This page updates when it does.' });
      } catch {
        if (live) setNote({ tone: 'info', text: 'The payment could not be checked right now.' });
      }
    };
    void check();
    return () => {
      live = false;
    };
  }, [activeWorkspaceId, load, refreshContext]);

  const apply = async (fn: () => Promise<any>, text: string) => {
    const r = await fn();
    if (r?.subscription) setB(r);
    else await load();
    await refreshContext();
    setNote({ tone: 'success', text });
  };
  const s = b?.subscription;
  const modular = s?.planCode === 'MODULAR';
  const view: Tab = only ?? ((tab === 'plan' && modular) || (tab === 'payments' && embedded) ? 'usage' : tab);
  return (
    <>
      {!embedded && <PageHeader icon={CreditCard} title="Billing & Subscription" hint={activeWorkspace?.name} />}
      {note && <Notice tone={note.tone} className="mb-4">{note.text}</Notice>}
      <LoadState error={error} loading={!b} has={Boolean(b)} onRetry={load}>
        {b && s && (
          <div className="space-y-6">
            {!embedded && <section className="rounded-2xl border border-border bg-surface px-5 py-3">
              <dl className="grid grid-cols-2 gap-x-6 md:grid-cols-4">
                <Stat name="Plan" value={s.planName} note={<Status value={s.status} />} />
                <Stat name={s.status === 'TRIAL' ? 'Trial days left' : s.cancelAtPeriodEnd ? 'Ends on' : 'Renews on'} value={s.status === 'TRIAL' ? num(s.trialDaysLeft) : day(s.currentPeriodEnd)} note={s.graceEndsAt ? `Grace period until ${day(s.graceEndsAt)}` : s.pendingChange ? `Plan change on ${day(s.pendingChange.effectiveAt)}` : undefined} />
                <Stat name="Seats" value={`${num(b.usage.find((u: any) => u.key === 'seats')?.used)} of ${limitText(b.usage.find((u: any) => u.key === 'seats')?.limit)}`} note={s.seats ? `${s.seats} additional` : undefined} />
                <Stat name="Wallet" value={b.wallets.length ? money(b.wallets.reduce((n: number, w: any) => n + w.balanceMinor, 0), b.wallets[0].currency) : '0'} />
              </dl>
            </section>}
            {!embedded && s.access === 'READ_ONLY' && <Notice tone="info">This workspace is read-only until it has an active plan. Nothing has been deleted.</Notice>}
            {!only && <Tabs<Tab> tabs={[...(modular ? [] : ([['plan', 'Plans']] as Array<[Tab, string]>)), ['usage', 'Usage and features'], ['wallet', 'Wallet'], ...(embedded ? [] : ([['payments', 'Payments and invoices']] as Array<[Tab, string]>)), ['details', 'Billing details']]} value={view} onChange={setTab} />}
            {view === 'plan' && (
              <>
                {!b.paymentsAvailable && <Notice tone="info">Online payment is not set up on this platform yet. Contact support to pay by bank transfer.</Notice>}
                <PlanList plans={b.plans} current={s} canManage={billingCan(b, 'subscription')} onChoose={setBuy} onTrial={(p) => apply(() => saasApi.trial(activeWorkspaceId as string, p.id), `Your ${p.name} trial has started.`).catch((e) => setNote({ tone: 'error', text: e.message }))} />
                {billingCan(b, 'subscription') && (
                  <div className="flex flex-wrap gap-2">
                    {s.status === 'ACTIVE' && s.currentPeriodEnd && <Button variant="secondary" onClick={() => setDialog('seats')}>Add seats</Button>}
                    {s.seats > 0 && <Button variant="secondary" onClick={() => setDialog('fewer')}>Reduce seats</Button>}
                    {s.cancelAtPeriodEnd ? <Button variant="secondary" onClick={() => apply(() => saasApi.resume(activeWorkspaceId as string), 'The subscription continues.').catch((e) => setNote({ tone: 'error', text: e.message }))}>Keep subscription</Button> : !['CANCELLED', 'EXPIRED', 'SUSPENDED'].includes(s.status) && s.planCode !== 'GRANDFATHERED' && <Button variant="ghost" onClick={() => setDialog('cancel')}>Cancel subscription</Button>}
                  </div>
                )}
              </>
            )}
            {view === 'usage' && (
              <div className="grid gap-6 lg:grid-cols-2">
                <Panel title="Usage"><div className="space-y-4">{b.usage.map((u: any) => <Meter key={u.key} name={`${u.name}${u.monthly ? ' this month' : ''}`} used={u.used} limit={u.limit} />)}</div></Panel>
                <Panel title="Features"><ul className="grid grid-cols-1 gap-2 text-sm sm:grid-cols-2">{b.modules.map((m: any) => <li key={m.key} className={m.included ? '' : 'text-muted-foreground'}>{m.included ? '✓' : '–'} {m.name}{m.reason === 'MAINTENANCE' && ' (maintenance)'}{m.reason === 'PLATFORM_OFF' && ' (off)'}</li>)}</ul></Panel>
              </div>
            )}
            {view === 'wallet' && <WalletTab b={b} workspaceId={activeWorkspaceId as string} onRecharge={() => setDialog('recharge')} />}
            {view === 'payments' && (
              <>
                <Panel title="Invoices"><PlainTable rows={b.invoices} empty="No invoices yet." columns={[{ key: 'invoiceNumber', name: 'Invoice' }, { key: 'a', name: 'Amount', right: true, render: (i) => money(i.amountCents, i.currency) }, { key: 'status', name: 'Status', render: (i) => <Status value={i.status} /> }, { key: 'p', name: 'Period', render: (i) => `${day(i.periodStart)} – ${day(i.periodEnd)}` }, { key: 'x', name: 'Download', render: (i) => !billingCan(b, 'invoices') ? null : <Button size="sm" variant="ghost" onClick={() => apiDownload(`/workspaces/${activeWorkspaceId}/billing/invoices/${i.id}/pdf`, `${i.invoiceNumber}.pdf`).catch((e) => setNote({ tone: 'error', text: e.message }))}>PDF</Button> }]} /></Panel>
                <Panel title="Payments"><PlainTable rows={b.payments} empty="No payments yet." columns={[{ key: 'purpose', name: 'For', render: (p) => label(p.purpose) }, { key: 'a', name: 'Amount', right: true, render: (p) => money(p.amountMinor, p.currency) }, { key: 's', name: 'Status', render: (p) => <><Status value={p.status} />{p.refundedMinor > 0 && <div className="text-xs text-muted-foreground">Refunded {money(p.refundedMinor, p.currency)}</div>}</> }, { key: 'd', name: 'Date', render: (p) => when(p.createdAt) }, { key: 'x', name: '', render: (p) => billingCan(b, 'payments') && p.status === 'PENDING' && p.checkoutUrl ? <a className="text-primary hover:underline" href={p.checkoutUrl}>Continue payment</a> : null }]} /></Panel>
              </>
            )}
            {view === 'details' && <Details b={b} onSave={(d) => apply(() => saasApi.details(activeWorkspaceId as string, d), 'Billing details saved.')} />}
          </div>
        )}
      </LoadState>
      {buy && s && <BuyDialog plan={buy} current={s} workspaceId={activeWorkspaceId as string} payments={b.paymentsAvailable} onClose={() => setBuy(null)} onChanged={apply} />}
      {dialog === 'seats' && <PayDialog title="Add seats" field="Seats to add" initial="1" workspaceId={activeWorkspaceId as string} parse={(v) => (/^\d+$/.test(v) && Number(v) > 0 ? Number(v) : null)} quote={saasApi.seatQuote} checkout={saasApi.seatCheckout} onClose={() => setDialog(null)} />}
      {dialog === 'recharge' && <PayDialog title="Recharge wallet" field="Amount" initial="" workspaceId={activeWorkspaceId as string} parse={(v) => { const m = toMinor(v); return m && m >= 100 ? m : null; }} checkout={saasApi.recharge} onClose={() => setDialog(null)} />}
      {dialog === 'fewer' && s && <FewerSeats current={s.seats} onClose={() => setDialog(null)} onSave={(n) => apply(() => saasApi.reduceSeats(activeWorkspaceId as string, n), 'Your next renewal uses the new number of seats.')} />}
      {dialog === 'cancel' && <CancelDialog end={s?.currentPeriodEnd} onClose={() => setDialog(null)} onConfirm={(r) => apply(() => saasApi.cancel(activeWorkspaceId as string, r), 'Cancellation saved.')} />}
    </>
  );
}

function PlanList({ plans, current, canManage, onChoose, onTrial }: { plans: PublicPlan[]; current: any; canManage: boolean; onChoose: (p: PublicPlan) => void; onTrial: (p: PublicPlan) => void }) {
  if (!plans.length) return <Notice tone="info">No plans are published yet.</Notice>;
  return (
    <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
      {plans.map((p) => {
        const mine = p.id === current.planId;
        const paid = Object.values(p.prices).some((x) => (x || 0) > 0);
        const agreed = mine ? current.terms?.prices : p.prices;
        return (
          <section key={p.id} className={`flex flex-col rounded-2xl border bg-surface p-5 ${mine ? 'border-primary' : 'border-border'}`}>
            <div className="flex items-baseline justify-between gap-2"><h3 className="font-semibold">{p.name}</h3>{mine && <span className="text-xs font-medium text-primary">Your plan</span>}</div>
            <p className="mt-1 text-sm text-muted-foreground">{p.description}</p>
            <p className="mt-4 text-2xl font-semibold tracking-tight">{p.isCustom ? 'Contact us' : priceLine(agreed, p)}</p>
            <ul className="mt-4 flex-1 space-y-1 text-sm">
              <li>{limitText(p.includedSeats)} members included</li>
              <li>{limitText(p.limits.storage_mb)}{p.limits.storage_mb !== null && ' MB'} storage</li>
              <li>{p.modules.length} features</li>
              {p.trialDays > 0 && <li>{p.trialDays}-day trial</li>}
            </ul>
            {canManage && !p.isCustom && (
              <div className="mt-5 flex flex-wrap gap-2">
                {(!mine || paid) && <Button onClick={() => onChoose(p)}>{mine ? 'Renew' : paid ? 'Choose plan' : 'Switch to this plan'}</Button>}
                {!mine && paid && p.trialDays > 0 && !current.trialUsed && !current.currentPeriodEnd && <Button variant="secondary" onClick={() => onTrial(p)}>Start trial</Button>}
              </div>
            )}
          </section>
        );
      })}
    </div>
  );
}

function QuoteView({ q }: { q: Quote }) {
  const row = (name: string, n: number, strong = false) => (
    <div key={name} className={`flex justify-between gap-4 ${strong ? 'border-t border-border pt-2 font-semibold' : ''}`}><dt>{name}</dt><dd className="tabular-nums">{money(n, q.currency)}</dd></div>
  );
  return (
    <dl className="space-y-1.5 rounded-xl border border-border p-4 text-sm">
      {q.lines.map((l, i) => <div key={i} className="flex justify-between gap-4"><dt>{l.description}{l.quantity > 1 ? ` × ${l.quantity}` : ''}</dt><dd className="tabular-nums">{money(l.amountMinor, q.currency)}</dd></div>)}
      {q.discountMinor > 0 && row('Discount', -q.discountMinor)}
      {(q.taxDetails || []).map((t) => row(`${t.name} ${t.rateBps / 100}%`, t.amountMinor))}
      {row('Total', q.totalMinor, true)}
    </dl>
  );
}

function BuyDialog({ plan, current, workspaceId, payments, onClose, onChanged }: { plan: PublicPlan; current: any; workspaceId: string; payments: boolean; onClose: () => void; onChanged: (fn: () => Promise<any>, text: string) => Promise<void> }) {
  const mine = plan.id === current.planId;
  const prices: Record<Cycle, number | null> = mine ? current.terms.prices : plan.prices;
  const paid = Object.values(plan.prices).some((x) => (x || 0) > 0);
  const available = CYCLES.filter(([c]) => prices[c] !== null);
  const [cycle, setCycle] = useState<Cycle>(mine ? current.billingCycle : available[0]?.[0] || 'MONTHLY');
  const [seats, setSeats] = useState(String(mine ? current.pendingChange?.seats ?? current.seats : 0));
  const [coupon, setCoupon] = useState('');
  const [q, setQ] = useState<Quote | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [key] = useState(() => crypto.randomUUID());
  const choice = { planId: plan.id, cycle, seats: Number(seats) || 0, ...(coupon.trim() ? { coupon: coupon.trim() } : {}) };
  const running = current.status === 'ACTIVE' && current.currentPeriodEnd && new Date(current.currentPeriodEnd) > new Date();
  useEffect(() => {
    if (!paid) return;
    const t = setTimeout(() => {
      saasApi.quote(workspaceId, choice).then((x) => { setQ(x); setErr(null); }, (e) => { setQ(null); setErr(e.message); });
    }, 350);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cycle, seats, coupon, plan.id]);
  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setErr(null);
    try {
      await fn();
    } catch (e) {
      setErr((e as Error).message);
      setBusy(false);
    }
  };
  return (
    <Modal title={mine ? `Renew ${plan.name}` : plan.name} description={paid ? 'The plan starts when the payment is confirmed. It does not renew by itself; you are reminded before it ends.' : running ? `Starts on ${day(current.currentPeriodEnd)}, when your paid period ends. Nothing is deleted; anything above the new limits stays and can be viewed.` : 'Starts now. Nothing is deleted; anything above the new limits stays and can be viewed.'} onClose={onClose}>
      <div className="space-y-4">
        {paid && (
          <>
            <Choice name="Billing period" value={cycle} onChange={(v) => setCycle(v as Cycle)} options={available} />
            {plan.seatPrices[cycle] !== null && <Field name="Additional seats" type="number" value={seats} onChange={setSeats} hint={`${limitText(plan.includedSeats)} included, ${money(plan.seatPrices[cycle], plan.currency)} each after that.`} />}
            <Field name="Coupon" value={coupon} onChange={setCoupon} />
            {q && <QuoteView q={q} />}
          </>
        )}
        {err && <Notice>{err}</Notice>}
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>Close</Button>
          {paid && !mine && running && <Button variant="secondary" loading={busy} onClick={() => run(async () => { await onChanged(() => saasApi.change(workspaceId, choice), 'The change is scheduled for your next renewal.'); onClose(); })}>Change at renewal</Button>}
          {paid ? (
            <Button loading={busy} disabled={!q || (!payments && q.totalMinor > 0)} onClick={() => run(async () => { const c = await saasApi.checkout(workspaceId, choice, `${key}:${cycle}:${seats}:${coupon}`); if (c.checkoutUrl) window.location.assign(c.checkoutUrl); else { await onChanged(async () => null, 'Your plan is active.'); onClose(); } })}>{q ? (q.totalMinor ? `Pay ${money(q.totalMinor, q.currency)}` : 'Activate') : 'Pay'}</Button>
          ) : (
            <Button loading={busy} onClick={() => run(async () => { await onChanged(() => saasApi.change(workspaceId, choice), running ? 'The change is scheduled.' : `You are now on ${plan.name}.`); onClose(); })}>Switch plan</Button>
          )}
        </div>
      </div>
    </Modal>
  );
}

function PayDialog({ title, field, initial, workspaceId, parse, quote, checkout, onClose }: { title: string; field: string; initial: string; workspaceId: string; parse: (v: string) => number | null; quote?: (w: string, n: number) => Promise<Quote>; checkout: (w: string, n: number, key: string) => Promise<{ checkoutUrl: string | null }>; onClose: () => void }) {
  const [v, setV] = useState(initial);
  const [q, setQ] = useState<Quote | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [key] = useState(() => crypto.randomUUID());
  const n = parse(v);
  useEffect(() => {
    if (!quote || n === null) return setQ(null);
    const t = setTimeout(() => quote(workspaceId, n).then((x) => { setQ(x); setErr(null); }, (e) => { setQ(null); setErr(e.message); }), 300);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [n]);
  return (
    <Modal title={title} description="Applied when the payment is confirmed." onClose={onClose}>
      <div className="space-y-4">
        <Field name={field} value={v} onChange={setV} />
        {q && <QuoteView q={q} />}
        {err && <Notice>{err}</Notice>}
        <div className="flex justify-end gap-2"><Button variant="secondary" onClick={onClose}>Close</Button><Button loading={busy} disabled={n === null} onClick={async () => { setBusy(true); try { const c = await checkout(workspaceId, n as number, `${key}:${n}`); if (c.checkoutUrl) window.location.assign(c.checkoutUrl); } catch (e) { setErr((e as Error).message); setBusy(false); } }}>Continue to payment</Button></div>
      </div>
    </Modal>
  );
}

function FewerSeats({ current, onClose, onSave }: { current: number; onClose: () => void; onSave: (n: number) => Promise<void> }) {
  const [v, setV] = useState(String(Math.max(0, current - 1)));
  const [err, setErr] = useState<string | null>(null);
  return (
    <Modal title="Reduce seats" description="Takes effect at the next renewal. Nobody is removed automatically." onClose={onClose}>
      <div className="space-y-4"><Field name="Additional seats to keep" type="number" value={v} onChange={setV} />{err && <Notice>{err}</Notice>}<div className="flex justify-end gap-2"><Button variant="secondary" onClick={onClose}>Close</Button><Button onClick={async () => { try { await onSave(Number(v)); onClose(); } catch (e) { setErr((e as Error).message); } }}>Save</Button></div></div>
    </Modal>
  );
}

function CancelDialog({ end, onClose, onConfirm }: { end: string | null; onClose: () => void; onConfirm: (r: string) => Promise<void> }) {
  const [r, setR] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  return (
    <Modal title="Cancel subscription" description={`${end ? `Access continues until ${day(end)}. ` : ''}After that the workspace becomes read-only. Your data is kept, and you can return at any time.`} onClose={onClose}>
      <div className="space-y-4"><Field name="Reason (optional)" rows={2} value={r} onChange={setR} />{err && <Notice>{err}</Notice>}<div className="flex justify-end gap-2"><Button variant="secondary" onClick={onClose}>Keep subscription</Button><Button variant="destructive" loading={busy} onClick={async () => { setBusy(true); try { await onConfirm(r); onClose(); } catch (e) { setErr((e as Error).message); setBusy(false); } }}>Cancel subscription</Button></div></div>
    </Modal>
  );
}

function WalletTab({ b, workspaceId, onRecharge }: { b: any; workspaceId: string; onRecharge: () => void }) {
  const [rows, setRows] = useState<any[] | null>(null);
  // The backend's only spend scope is NOTIFICATION (SPEND_SCOPES); the old Automation Studio scope is gone
  const [controls, setControls] = useState<Record<'NOTIFICATION', any> | null>(null);
  const [budgets, setBudgets] = useState<Record<'NOTIFICATION', string>>({ NOTIFICATION: '' });
  const [savingScope, setSavingScope] = useState<string | null>(null);
  const [scopeMsg, setScopeMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const loadWallet = useCallback(async () => {
    try {
      const [l, sc] = await Promise.all([
        saasApi.ledger(workspaceId),
        saasApi.spendControls(workspaceId).catch(() => null),
      ]);
      setRows(l);
      if (sc) {
        setControls(sc);
        setBudgets({
          NOTIFICATION: sc.NOTIFICATION?.monthlyBudgetMinor != null ? String(sc.NOTIFICATION.monthlyBudgetMinor / 100) : '',
        });
      }
      setErr(null);
    } catch (e: any) {
      setErr(e?.message || 'Unable to load wallet ledger.');
    }
  }, [workspaceId]);

  useEffect(() => {
    void loadWallet();
  }, [loadWallet]);

  const canManageSpend = billingCan(b, 'payments') || Boolean(b?.canManage);
  const of = (k: string) => b.wallets.find((w: any) => w.kind === k);

  const saveSpendScope = async (scope: 'NOTIFICATION', pausedOverride?: boolean) => {
    if (!canManageSpend) return;
    setSavingScope(scope);
    setScopeMsg(null);
    try {
      const rawCap = budgets[scope].trim();
      const capMinor = rawCap === '' ? null : toMinor(rawCap);
      if (capMinor !== null && Number.isNaN(capMinor)) {
        setErr('Enter a valid non-negative monthly budget cap amount.');
        return;
      }
      const cur = controls?.[scope];
      await saasApi.updateSpendControl(workspaceId, scope, {
        paused: pausedOverride !== undefined ? pausedOverride : Boolean(cur?.paused),
        monthlyBudgetMinor: capMinor,
      });
      await loadWallet();
      setScopeMsg('Notification spending policy saved.');
    } catch (e: any) {
      setErr(e?.message || 'Unable to update spend control.');
    } finally {
      setSavingScope(null);
    }
  };

  return (
    <>
      <Panel
        title="Balances"
        hint="Usage (notifications) spends promotional credits first, then prepaid credits, then money. Plans, modules and other purchases can only be paid with money."
        actions={billingCan(b, 'payments') && b.paymentsAvailable && <Button size="sm" onClick={onRecharge}>Recharge</Button>}
      >
        {b.walletSummary && (
          <dl className="mb-6 grid gap-6 border-b border-border pb-6 sm:grid-cols-4">
            <Stat name="Total balance" value={money(b.walletSummary.totalMinor, b.walletSummary.currency)} />
            <Stat name="Reserved" value={money(b.walletSummary.reservedMinor, b.walletSummary.currency)} note={b.walletSummary.reservedForOrdersMinor > 0 ? `${money(b.walletSummary.reservedForOrdersMinor, b.walletSummary.currency)} for unpaid orders` : 'For work in progress'} />
            <Stat name="Available for usage" value={b.walletSummary.availableForUsageMinor == null ? '—' : money(b.walletSummary.availableForUsageMinor, b.walletSummary.currency)} />
            <Stat name="Available for purchases" value={b.walletSummary.availableForPurchasesMinor == null ? '—' : money(b.walletSummary.availableForPurchasesMinor, b.walletSummary.currency)} note="Money only" />
          </dl>
        )}
        <dl className="grid grid-cols-3 gap-6">{[['CASH', 'Money'], ['PREPAID', 'Prepaid credits (usage only)'], ['PROMO', 'Promotional credits (usage only)']].map(([k, n]) => <Stat key={k} name={n} value={of(k) ? money(of(k).balanceMinor, of(k).currency) : '0'} />)}</dl>
      </Panel>

      {controls && (
        <Panel
          title="Spending controls"
          hint="Set a monthly cap or pause charges for platform-provided notification channels. Your own SMTP and WhatsApp integrations never incur platform channel charges."
        >
          {scopeMsg && (
            <div role="status" aria-live="polite" className="mb-3">
              <Notice tone="success">{scopeMsg}</Notice>
            </div>
          )}
          <div className="grid gap-4 md:grid-cols-2">
            {(['NOTIFICATION'] as const).map((scope) => {
              const s = controls[scope];
              if (!s) return null;
              const title = 'Platform notification channels (email, push, WhatsApp)';
              return (
                <section key={scope} className="rounded-xl border border-border p-4 space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h3 className="text-sm font-medium text-foreground">{title}</h3>
                      <p className="text-xs text-muted-foreground tabular-nums mt-0.5">
                        Used this month: {money(s.monthlyUsedMinor ?? 0, s.walletCurrency || 'INR')}
                        {s.monthlyBudgetMinor != null ? ` / ${money(s.monthlyBudgetMinor, s.walletCurrency || 'INR')}` : ' · Unlimited'}
                      </p>
                    </div>
                    <Status value={s.paused ? 'PAUSED' : 'ACTIVE'} />
                  </div>
                  <div className="flex items-end gap-2">
                    <div className="flex-1">
                      <Field
                        name={`Monthly budget cap (${s.walletCurrency || 'INR'})`}
                        value={budgets[scope]}
                        disabled={!canManageSpend}
                        placeholder="Empty = unlimited"
                        onChange={(val) => setBudgets((prev) => ({ ...prev, [scope]: val }))}
                      />
                    </div>
                    {canManageSpend && (
                      <>
                        <Button
                          type="button"
                          size="sm"
                          loading={savingScope === scope}
                          onClick={() => void saveSpendScope(scope)}
                        >
                          Save cap
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="secondary"
                          loading={savingScope === scope}
                          onClick={() => void saveSpendScope(scope, !s.paused)}
                        >
                          {s.paused ? 'Resume' : 'Pause'}
                        </Button>
                      </>
                    )}
                  </div>
                </section>
              );
            })}
          </div>
        </Panel>
      )}

      {err && <Notice>{err}</Notice>}
      <Panel title="Transactions"><PlainTable rows={rows || []} empty="No transactions yet." columns={[{ key: 'reason', name: 'Description' }, { key: 'category', name: 'Category', render: (t) => label(t.category) }, { key: 'k', name: 'Balance', render: (t) => label(t.wallet.kind) }, { key: 'a', name: 'Amount', right: true, render: (t) => `${t.direction === 'DEBIT' ? '−' : '+'}${money(t.amountMinor, t.wallet.currency)}` }, { key: 'after', name: 'After', right: true, render: (t) => money(t.balanceAfterMinor, t.wallet.currency) }, { key: 'd', name: 'Date', render: (t) => when(t.createdAt) }]} /></Panel>
    </>
  );
}

function Details({ b, onSave }: { b: any; onSave: (d: object) => Promise<void> }) {
  const d = b.details || {};
  const [f, setF] = useState<Record<string, string>>({ companyName: d.companyName || '', billingEmail: d.billingEmail || '', billingPhone: d.billingPhone || '', taxId: d.taxId || '', ...['line1', 'line2', 'city', 'state', 'stateCode', 'postalCode', 'country'].reduce((o, k) => ({ ...o, [k]: d.address?.[k] || '' }), {}) });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const set = (k: string) => (v: string) => setF({ ...f, [k]: v });
  if (!billingCan(b, 'details')) return <Panel><Facts items={[['Company', d.companyName || d.name || '—'], ['Billing email', d.billingEmail || '—'], ['Tax ID', d.taxId || '—']]} /></Panel>;
  const names: Array<[string, string]> = [['companyName', 'Company'], ['billingEmail', 'Billing email'], ['billingPhone', 'Billing phone'], ['taxId', 'Tax ID (GSTIN)'], ['line1', 'Address'], ['line2', 'Address line 2'], ['city', 'City'], ['state', 'State'], ['stateCode', 'State code'], ['postalCode', 'Postal code'], ['country', 'Country']];
  return (
    <Panel title="Billing details" hint="Printed on your invoices. The state code decides how GST is split.">
      <form className="space-y-4" onSubmit={async (e) => { e.preventDefault(); setBusy(true); setErr(null); try { const { companyName, billingEmail, billingPhone, taxId, ...address } = f; await onSave({ companyName, billingPhone, taxId, address, ...(billingEmail.trim() ? { billingEmail: billingEmail.trim() } : {}) }); } catch (x) { setErr((x as Error).message); } setBusy(false); }}>
        <div className="grid gap-4 sm:grid-cols-2">{names.map(([k, n]) => <Field key={k} name={n} value={f[k]} onChange={set(k)} />)}</div>
        {err && <Notice>{err}</Notice>}
        <Button type="submit" loading={busy}>Save</Button>
      </form>
      <Consents />
    </Panel>
  );
}

function Consents() {
  const [list, setList] = useState<Array<{ channel: string; category: string; enabled: boolean }>>([]);
  useEffect(() => {
    saasApi.consents().then(setList, () => undefined);
  }, []);
  const on = (category: string, channel: string, fallback: boolean) => list.find((x) => x.category === category && x.channel === channel)?.enabled ?? fallback;
  const set = (category: string, channel: string) => (v: boolean) => void saasApi.setConsent(category, channel, v).then(setList, () => undefined);
  return (
    <fieldset className="mt-6 space-y-2 border-t border-border pt-4">
      <legend className="text-sm font-semibold">Your message preferences</legend>
      <Check name="Product news and service notices by email" checked={on('ANNOUNCEMENT', 'EMAIL', true)} onChange={set('ANNOUNCEMENT', 'EMAIL')} />
      <Check name="Offers by email" checked={on('PROMOTION', 'EMAIL', false)} onChange={set('PROMOTION', 'EMAIL')} />
      <Check name="Offers on WhatsApp" checked={on('PROMOTION', 'WHATSAPP', false)} onChange={set('PROMOTION', 'WHATSAPP')} />
    </fieldset>
  );
}
