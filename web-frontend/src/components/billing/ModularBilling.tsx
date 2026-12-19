'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Check as CheckIcon, Copy, Minus, Plus } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Notice } from '@/components/auth/AuthShell';
import { Modal } from '@/components/auth/AuthDialogs';
import { Check, Choice, Drawer, Field, LoadState, PlainTable, Status, Tabs } from '@/components/admin/kit';
import { apiDownload } from '@/components/saas/download';
import { label, money, toMinor } from '@/lib/admin/format';
import { cn } from '@/lib/utils';
import { CalendarClock, CreditCard as CardIcon, ShieldCheck, Users as UsersIcon } from 'lucide-react';
import { ProgressTrack, TONE, gradientCta, premiumCard, type PremiumTone } from '@/components/premium/kit';
import { AiUsageBilling } from '@/components/settings/AiUsageBilling';
import {
  AllowanceKind,
  AllowanceMode,
  AllowanceQuote,
  AllowanceView,
  MarketModule,
  ModularCycle,
  ModularOverview,
  ModularQuote,
  Order,
  PayProvider,
  SeatsView,
  billingApi,
  billingCan,
} from '@/lib/api/billing.api';
import { saasApi } from '@/lib/api/saas.api';
import { ProtectedFile, SeatStrip, Statement, dateOnly, daysUntil } from './parts';

export type BillingTab = 'overview' | 'modules' | 'seats' | 'limits' | 'ai' | 'wallet' | 'payments' | 'details' | 'plans' | 'usage';

/** The three primary billing areas (Master Prompt 02 §16) and the existing sections inside each. */
type Primary = 'subscription' | 'wallet' | 'invoices';
const SECTIONS: Record<Primary, BillingTab[]> = {
  subscription: ['overview', 'plans', 'modules', 'seats', 'limits'],
  wallet: ['wallet', 'usage', 'ai'],
  invoices: ['payments', 'details'],
};
const SECTION_LABEL: Record<BillingTab, string> = {
  overview: 'Overview',
  plans: 'Plans',
  modules: 'Modules',
  seats: 'Seats',
  limits: 'Workspaces & members',
  wallet: 'Wallet',
  usage: 'Usage & limits',
  ai: 'AI credits',
  payments: 'Orders & invoices',
  details: 'Billing profile',
};
export const primaryOf = (t: BillingTab): Primary => (Object.keys(SECTIONS) as Primary[]).find((p) => SECTIONS[p].includes(t)) || 'subscription';
type Tab = BillingTab;
export type LegacySection = 'plan' | 'usage' | 'wallet' | 'details';
type Note = { tone: 'success' | 'info' | 'error'; text: string } | null;
const OPEN = ['PENDING', 'UNDER_REVIEW'];
const STATUS_TEXT: Record<string, string> = {
  TRIAL: 'Free trial',
  ACTIVE: 'Active',
  PENDING_PAYMENT: 'Waiting for payment',
  PAST_DUE: 'Payment overdue',
  GRACE_PERIOD: 'Grace period',
  EXPIRED: 'Expired',
  SUSPENDED: 'Suspended',
  CANCELLED: 'Cancelled',
  COMPLIMENTARY: 'Complimentary',
};

/**
 * Per-module subscription for one workspace: what is running, the module catalog with live prices,
 * seat assignment, and orders paid by bank transfer or UPI with their invoices and receipts.
 */
export function ModularBilling({
  workspaceId,
  onChanged,
  legacy,
  initialTab = 'overview',
  onTabChange,
}: {
  workspaceId: string;
  onChanged: () => Promise<void> | void;
  /** Plan-based billing, wallet, usage and billing details, one section at a time. */
  legacy: (section: LegacySection) => React.ReactNode;
  initialTab?: BillingTab;
  onTabChange?: (tab: BillingTab) => void;
}) {
  const [b, setB] = useState<ModularOverview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTabState] = useState<Tab>(initialTab);
  const setTab = (t: Tab) => {
    setTabState(t);
    onTabChange?.(t);
  };
  const [note, setNote] = useState<Note>(null);
  const [paying, setPaying] = useState<string | null>(null);
  const [schedule, setSchedule] = useState(false);
  const [renew, setRenew] = useState(false);

  const load = useCallback(async () => {
    try {
      setB(await billingApi.overview(workspaceId));
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    }
  }, [workspaceId]);
  useEffect(() => {
    setB(null);
    void load();
  }, [load]);

  const changed = async (text?: string) => {
    await load();
    await onChanged();
    if (text) setNote({ tone: 'success', text });
  };
  const fail = (e: unknown) => setNote({ tone: 'error', text: (e as Error).message });

  const open = b?.orders.filter((o) => o.provider === 'MANUAL' && OPEN.includes(o.status)) || [];
  const s = b?.subscription;
  const hasModules = Boolean(b?.items.length);
  const showPlans = b?.billingMode !== 'MODULAR';
  const sectionVisible = (x: BillingTab) =>
    x === 'plans' ? showPlans : x === 'seats' ? hasModules : x === 'ai' ? Boolean(b && (billingCan(b, 'ai') || b.permissions?.view || b.canManage)) : true;

  return (
    <>
      {note && <Notice tone={note.tone} className="mb-4">{note.text}</Notice>}
      <LoadState error={error} loading={!b} has={Boolean(b)} onRetry={load}>
        {b && s && (
          <div className="space-y-8">
            <Ledger b={b} />
            {s.access === 'READ_ONLY' && <Notice tone="info">This workspace is read-only until a payment is confirmed. Your data is kept and can still be viewed and exported.</Notice>}
            {s.access === 'BLOCKED' && <Notice>Access is paused for this workspace. Billing stays open so you can restore it.</Notice>}
            {open.map((o) => (
              <OpenOrderBar key={o.id} order={o} b={b} onPay={() => setPaying(o.id)} />
            ))}

            {/* Three primary areas; each keeps its existing sections as sub-tabs (old ?tab= links still work) */}
            <Tabs<Primary>
              tabs={[
                ['subscription', 'Subscription & add-ons'],
                ['wallet', 'Wallet & usage'],
                ['invoices', 'Invoices & payments'],
              ]}
              value={primaryOf(tab)}
              onChange={(p) => setTab(SECTIONS[p].filter((x) => sectionVisible(x))[0] as Tab)}
            />
            {(() => {
              const visible = SECTIONS[primaryOf(tab)].filter((x) => sectionVisible(x));
              return visible.length > 1 ? (
                <nav aria-label="Section" className="-mt-4 flex flex-wrap gap-1.5">
                  {visible.map((x) => (
                    <button
                      key={x}
                      type="button"
                      aria-current={x === tab ? 'page' : undefined}
                      onClick={() => setTab(x as Tab)}
                      className={cn(
                        'rounded-full border px-3 py-1 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                        x === tab ? 'border-foreground/20 bg-foreground text-background' : 'border-border text-muted-foreground hover:bg-muted hover:text-foreground',
                      )}
                    >
                      {SECTION_LABEL[x]}
                    </button>
                  ))}
                </nav>
              ) : null;
            })()}

            {tab === 'overview' && (
              <Overview
                b={b}
                workspaceId={workspaceId}
                onTrial={async () => {
                  try {
                    setB(await billingApi.trial(workspaceId));
                    await onChanged();
                    setNote({ tone: 'success', text: `Your ${b.trial.days}-day trial has started.` });
                  } catch (e) {
                    fail(e);
                  }
                }}
                onBrowse={() => setTab('modules')}
                onSeats={() => setTab('seats')}
                onSchedule={() => setSchedule(true)}
                onRenew={() => setRenew(true)}
              />
            )}
            {tab === 'modules' && (
              <Marketplace
                b={b}
                workspaceId={workspaceId}
                onOrdered={async (o, provider) => {
                  if (o.checkoutUrl && provider === 'ONLINE') return window.location.assign(o.checkoutUrl);
                  await changed(o.status === 'SUCCEEDED' ? 'Your modules are active.' : `Order placed. Invoice ${o.invoice?.invoiceNumber || ''} is waiting for payment.`);
                  if (o.status === 'PENDING') setPaying(o.paymentId);
                }}
              />
            )}
            {tab === 'limits' && (
              <Allowances
                b={b}
                workspaceId={workspaceId}
                onError={fail}
                onOrdered={async (o, provider) => {
                  if (o.checkoutUrl && provider === 'ONLINE') return window.location.assign(o.checkoutUrl);
                  await changed(o.status === 'SUCCEEDED' ? 'Added.' : `Order placed. Invoice ${o.invoice?.invoiceNumber || ''} is waiting for payment.`);
                  if (o.status === 'PENDING') setPaying(o.paymentId);
                }}
              />
            )}
            {tab === 'seats' && <Seats workspaceId={workspaceId} onChanged={() => void load()} onError={fail} />}
            {tab === 'payments' && <Payments b={b} workspaceId={workspaceId} onPay={setPaying} onCancel={async (id) => { try { setB(await billingApi.cancelOrder(workspaceId, id)); setNote({ tone: 'success', text: 'Order cancelled. Its invoice is void.' }); } catch (e) { fail(e); } }} onError={fail} />}
            {tab === 'plans' && legacy('plan')}
            {tab === 'usage' && legacy('usage')}
            {tab === 'wallet' && legacy('wallet')}
            {tab === 'details' && legacy('details')}
            {tab === 'ai' && <AiUsageBilling workspaceId={workspaceId} />}
          </div>
        )}
      </LoadState>
      {paying && b && <PayOrder b={b} workspaceId={workspaceId} paymentId={paying} onClose={() => setPaying(null)} onSubmitted={() => changed('Payment submitted. You will be notified once it is verified.')} />}
      {schedule && b && <ScheduleDialog b={b} workspaceId={workspaceId} onClose={() => setSchedule(false)} onSaved={(v) => { setB(v); setNote({ tone: 'success', text: 'Saved. These changes apply from your next renewal.' }); }} />}
      {renew && b && <RenewDialog b={b} workspaceId={workspaceId} onClose={() => setRenew(false)} onOrdered={async (o) => { setRenew(false); if (o.checkoutUrl) return window.location.assign(o.checkoutUrl); await changed('Renewal invoice issued.'); setPaying(o.paymentId); }} />}
    </>
  );
}

// ------------------------------------------------------------- Allowances

function Allowances({ b, workspaceId, onOrdered, onError }: { b: ModularOverview; workspaceId: string; onOrdered: (o: import('@/lib/api/billing.api').OrderResult, p: PayProvider) => Promise<void>; onError: (e: unknown) => void }) {
  const [v, setV] = useState<AllowanceView | null>(null);
  const [buying, setBuying] = useState<{ kind: AllowanceKind; mode: AllowanceMode; quantity: number } | null>(null);
  const reload = useCallback(() => billingApi.allowances(workspaceId).then(setV, onError), [workspaceId, onError]);
  useEffect(() => {
    void reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workspaceId]);
  if (!v) return <p className="text-sm text-muted-foreground">Loading…</p>;
  const cards = [
    { kind: 'WORKSPACE' as const, title: 'Workspaces you own', used: v.workspaces.owned, a: v.workspaces, text: 'Counts every business workspace you own. Your personal space is not counted.', unit: 'workspace' },
    { kind: 'MEMBER' as const, title: 'Members in this workspace', used: v.members.used, a: v.members, text: 'Active and invited members of this workspace.', unit: 'member slot' },
  ];
  return (
    <div className="space-y-4">
      {v.overdue && (
        <Notice>
          {v.overdue === 'MEMBERS'
            ? 'This workspace is read-only: its extra member slots were not renewed. Renew them, or remove members down to the allowance.'
            : 'This workspace is read-only: your extra workspaces were not renewed. Renew them to reopen it.'}
        </Notice>
      )}
      <div className="grid gap-4 md:grid-cols-2">
        {cards.map(({ kind, title, used, a, text, unit }) => {
          const full = a.limit !== null && used >= a.limit;
          const ends = a.periodEnd ? new Date(a.periodEnd) : null;
          const running = Boolean(ends && ends > new Date() && a.paid > 0);
          return (
            <section key={kind} className="space-y-3 rounded-2xl border border-border/80 bg-surface/95 p-5 shadow-[0_4px_24px_-4px_rgba(15,23,42,0.05),0_1px_2px_rgba(15,23,42,0.03)]">
              <div className="flex items-baseline justify-between gap-3">
                <h2 className="text-sm font-semibold">{title}</h2>
                <span className={cn('font-mono text-lg tabular-nums', full && 'text-amber-600 dark:text-amber-400')}>
                  {used}
                  <span className="text-sm text-muted-foreground"> / {a.limit === null ? 'unlimited' : a.limit}</span>
                </span>
              </div>
              <p className="text-xs text-muted-foreground">{text}</p>
              {a.free !== null && (
                <p className="text-xs text-muted-foreground">
                  {a.free} free{a.extra > 0 ? ` + ${a.extra} extra` : ''}
                  {a.priceMinor > 0 ? ` · each extra ${unit} ${money(a.priceMinor, a.currency)} per month` : ''}
                </p>
              )}
              {running && ends && (
                <p className="text-xs text-muted-foreground">
                  {a.paid} paid monthly · renews on {dateOnly(ends.toISOString())}. A renewal invoice is issued before that date.
                </p>
              )}
              {!running && ends && a.paid === 0 && <p className="text-xs text-amber-600 dark:text-amber-400">Paid slots ended on {dateOnly(ends.toISOString())}.</p>}
              {a.free !== null &&
                (a.priceMinor > 0 ? (
                  <div className="flex flex-wrap gap-2">
                    <Button size="sm" variant={full ? 'primary' : 'secondary'} onClick={() => setBuying({ kind, mode: 'ADD', quantity: 1 })} disabled={!b.canManage}>
                      Add {unit}s
                    </Button>
                    {ends && (
                      <Button size="sm" variant="ghost" onClick={() => setBuying({ kind, mode: 'RENEW', quantity: Math.max(1, a.paid || a.extra) })} disabled={!b.canManage}>
                        {running ? 'Renew now or change' : 'Renew'}
                      </Button>
                    )}
                  </div>
                ) : (
                  full && <p className="text-xs text-muted-foreground">Contact the platform administrator for more.</p>
                ))}
            </section>
          );
        })}
      </div>
      {buying && (
        <AllowanceDialog
          b={b}
          workspaceId={workspaceId}
          kind={buying.kind}
          mode={buying.mode}
          initial={buying.quantity}
          onClose={() => setBuying(null)}
          onOrdered={async (o, p) => {
            setBuying(null);
            await onOrdered(o, p);
            void reload();
          }}
        />
      )}
    </div>
  );
}

function AllowanceDialog({ b, workspaceId, kind, mode, initial, onClose, onOrdered }: { b: ModularOverview; workspaceId: string; kind: AllowanceKind; mode: AllowanceMode; initial: number; onClose: () => void; onOrdered: (o: import('@/lib/api/billing.api').OrderResult, p: PayProvider) => Promise<void> }) {
  const options: Array<[PayProvider, string]> = [
    ...(b.paymentOptions.manual ? ([['MANUAL', 'UPI or bank transfer']] as Array<[PayProvider, string]>) : []),
    ...(b.paymentOptions.online ? ([['ONLINE', 'Card or netbanking (online)']] as Array<[PayProvider, string]>) : []),
  ];
  const [provider, setProvider] = useState<PayProvider>(options[0]?.[0] || 'MANUAL');
  const [quantity, setQuantity] = useState(String(initial));
  const [q, setQ] = useState<AllowanceQuote | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [key] = useState(() => crypto.randomUUID());
  const n = Number(quantity);
  const valid = Number.isInteger(n) && n >= 1 && n <= 1000;
  useEffect(() => {
    if (!valid) return setQ(null);
    let live = true;
    billingApi.allowanceQuote(workspaceId, { kind, quantity: n, mode }).then(
      (r) => live && (setQ(r), setErr(null)),
      (e) => live && setErr((e as Error).message),
    );
    return () => {
      live = false;
    };
  }, [workspaceId, kind, mode, n, valid]);
  const noun = kind === 'WORKSPACE' ? 'workspaces' : 'member slots';
  return (
    <Modal
      title={mode === 'RENEW' ? `Renew ${noun}` : `Add ${noun}`}
      description={
        mode === 'RENEW'
          ? 'Pays for the next month. Choose fewer to drop slots from then on.'
          : 'Billed monthly. New slots join your current period, so you pay only for the days left in it. Added once the payment is confirmed.'
      }
      onClose={() => !busy && onClose()}
    >
      <div className="space-y-4">
        <Field name={mode === 'RENEW' ? 'Slots for next month' : 'How many'} type="number" value={quantity} onChange={setQuantity} hint={valid ? undefined : 'Enter 1 to 1000.'} />
        {q && <Statement heading="Order" meta={`${dateOnly(q.allowance.periodStart)} – ${dateOnly(q.allowance.periodEnd)}`} lines={q.lines} currency={q.currency} subtotalMinor={q.subtotalMinor} discountMinor={q.discountMinor} taxDetails={q.taxDetails} totalMinor={q.totalMinor} />}
        {options.length ? <Choice name="Pay with" value={provider} onChange={(v) => setProvider(v as PayProvider)} options={options} /> : <Notice>No payment method is available yet. Contact support.</Notice>}
        {err && <Notice>{err}</Notice>}
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose} disabled={busy}>Back</Button>
          <Button
            loading={busy}
            disabled={!q || !valid || !options.length}
            onClick={async () => {
              setBusy(true);
              setErr(null);
              try {
                await onOrdered(await billingApi.allowanceCheckout(workspaceId, { kind, quantity: n, mode, provider }, `${key}:${mode}:${n}:${provider}`), provider);
              } catch (e) {
                setErr((e as Error).message);
                setBusy(false);
              }
            }}
          >
            {provider === 'ONLINE' ? 'Pay online' : 'Place order'}
          </Button>
        </div>
      </div>
    </Modal>
  );
}

// ------------------------------------------------------------------ Ledger

function Ledger({ b }: { b: ModularOverview }) {
  const s = b.subscription;
  const total = s.cycleTotal?.amountMinor ?? b.items.reduce((n, i) => n + i.cycleAmountMinor, 0);
  const currency = b.items[0]?.currency || b.marketplace[0]?.currency || 'INR';
  const seats = b.items.reduce((n, i) => n + i.seats, 0);
  const assigned = b.items.reduce((n, i) => n + i.assigned, 0);
  const left = daysUntil(s.trialEndsAt);
  const cells: Array<[string, React.ReactNode, React.ReactNode?]> = [
    ['Status', STATUS_TEXT[s.status] || label(s.status), s.status === 'TRIAL' && left !== null ? `${Math.max(0, left)} day${left === 1 ? '' : 's'} left` : s.graceEndsAt && ['PAST_DUE', 'GRACE_PERIOD'].includes(s.status) ? `Access until ${dateOnly(s.graceEndsAt)}` : s.complimentaryReason || undefined],
    s.status === 'TRIAL'
      ? ['Trial ends', dateOnly(s.trialEndsAt), `Up to ${b.trial.memberLimit} members`]
      : [s.cancelAtPeriodEnd ? 'Ends on' : 'Next renewal', dateOnly(s.currentPeriodEnd), s.pendingCycle ? `Switches to ${s.pendingCycle.toLowerCase()} billing` : undefined],
    [b.billingMode === 'MODULAR' ? `Billed ${s.billingCycle === 'YEARLY' ? 'yearly' : 'monthly'}` : 'Billing', b.billingMode === 'MODULAR' && hasPaidPeriod(s.status) ? money(total, currency) : '—', b.billingMode === 'MODULAR' ? `${b.items.length} module${b.items.length === 1 ? '' : 's'}${s.cycleTotal?.bundleDiscountMinor ? ` · ${money(s.cycleTotal.bundleDiscountMinor, currency)} bundle saving` : ''}, before tax` : s.planName],
    ['Seats in use', b.items.length ? `${assigned} of ${seats}` : '—', `${s.members} active member${s.members === 1 ? '' : 's'}`],
  ];
  return (
    <section aria-label="Subscription summary">
      <dl className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {cells.map(([name, value, hint], i) => {
          const tone = LEDGER_TONES[i] || 'neutral';
          const Icon = LEDGER_ICONS[i] || ShieldCheck;
          return (
            <div key={name} className={cn('relative min-w-0 overflow-hidden rounded-2xl border p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)] sm:p-5', TONE[tone].wash, TONE[tone].border)}>
              <span aria-hidden className={cn('pointer-events-none absolute -bottom-4 -right-3 select-none opacity-[0.08]', TONE[tone].text)}>
                <Icon className="h-24 w-24" strokeWidth={1.25} />
              </span>
              <dt className="relative flex items-center gap-2 text-xs font-medium text-muted-foreground">
                <span aria-hidden className={cn('inline-flex h-7 w-7 items-center justify-center rounded-lg ring-1 ring-inset', TONE[tone].badge)}>
                  <Icon className="h-3.5 w-3.5" strokeWidth={1.75} />
                </span>
                {name}
              </dt>
              <dd className="relative mt-3 truncate text-xl font-bold tabular-nums tracking-tight text-foreground sm:text-2xl">{value}</dd>
              {i === 3 && seats > 0 && <dd className="relative mt-2"><ProgressTrack value={assigned / seats} tone="info" label="Seats in use" className="max-w-[160px]" /></dd>}
              {hint && <dd className="relative mt-1.5 truncate text-xs text-muted-foreground">{hint}</dd>}
            </div>
          );
        })}
      </dl>
    </section>
  );
}

const LEDGER_TONES: PremiumTone[] = ['success', 'primary', 'warning', 'info'];
const LEDGER_ICONS = [ShieldCheck, CalendarClock, CardIcon, UsersIcon];

const hasPaidPeriod = (s: string) => ['ACTIVE', 'PAST_DUE', 'GRACE_PERIOD', 'COMPLIMENTARY'].includes(s);

function OpenOrderBar({ order, b, onPay }: { order: Order; b: ModularOverview; onPay: () => void }) {
  const sub = b.submissions.find((x) => x.paymentId === order.id && x.status === 'CORRECTION_REQUESTED' && order.status === 'PENDING');
  const due = daysUntil(order.expiresAt);
  const inv = b.invoices.find((i) => i.paymentId === order.id);
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-warning/25 bg-warning/[0.05] px-5 py-3.5">
      <div className="min-w-0 text-sm">
        <span className="font-medium">{order.status === 'UNDER_REVIEW' ? 'Payment being verified' : sub ? 'Correction requested' : order.mode === 'RENEW' ? 'Renewal invoice due' : 'Order waiting for payment'}</span>
        <span className="text-muted-foreground">
          {' · '}
          {money(order.amountMinor, order.currency)}
          {inv && ` · ${inv.invoiceNumber}`}
          {order.status === 'PENDING' && due !== null && ` · due ${due <= 0 ? 'today' : `in ${due} day${due === 1 ? '' : 's'}`}`}
        </span>
        {sub?.reviewNote && <p className="mt-0.5 text-xs text-muted-foreground">“{sub.reviewNote}”</p>}
      </div>
      {billingCan(b, 'payments') && order.status === 'PENDING' && <Button size="sm" onClick={onPay} className={gradientCta}>Pay and submit reference</Button>}
    </div>
  );
}

// ---------------------------------------------------------------- Overview

function Overview({ b, onTrial, onBrowse, onSeats, onSchedule, onRenew }: { b: ModularOverview; workspaceId: string; onTrial: () => Promise<void>; onBrowse: () => void; onSeats: () => void; onSchedule: () => void; onRenew: () => void }) {
  const [busy, setBusy] = useState(false);
  const s = b.subscription;
  const running = b.billingMode === 'MODULAR' && ['ACTIVE', 'PAST_DUE', 'GRACE_PERIOD'].includes(s.status);
  const renewable = running && !s.cancelAtPeriodEnd && !b.orders.some((o) => OPEN.includes(o.status) && o.mode === 'RENEW');
  if (!b.items.length) {
    return (
      <section className={cn(premiumCard, 'relative grid gap-8 overflow-hidden p-6 lg:grid-cols-[1fr_minmax(0,360px)]')}>
        <span aria-hidden className="pointer-events-none absolute -left-20 -top-24 h-64 w-96 rounded-full bg-indigo-500/[0.07] blur-3xl" />
        <div className="relative">
          <h2 className="text-xl font-semibold tracking-tight">Pay only for the modules your team uses</h2>
          <p className="mt-2 max-w-xl text-sm text-muted-foreground">
            Each module has its own base fee and a price per member. Choose monthly or yearly billing, assign seats to the people who need them, and pay by UPI or bank transfer.
          </p>
          <div className="mt-5 flex flex-wrap gap-2">
            {b.trial.available && billingCan(b, 'subscription') && (
              <Button loading={busy} onClick={async () => { setBusy(true); await onTrial(); setBusy(false); }} className={gradientCta}>
                Start {b.trial.days}-day free trial
              </Button>
            )}
            <Button variant={b.trial.available ? 'secondary' : 'primary'} onClick={onBrowse}>Compare modules</Button>
          </div>
          {b.trial.available && <p className="mt-3 text-xs text-muted-foreground">No payment needed. Up to {b.trial.memberLimit} members. One trial per account.</p>}
          {!b.trial.available && b.trial.used && <p className="mt-3 text-xs text-muted-foreground">The free trial has been used for this account.</p>}
        </div>
        <ul className="relative divide-y divide-border/60 self-start overflow-hidden rounded-xl border border-border/80 bg-surface">
          {b.marketplace.length === 0 && <li className="p-4 text-sm text-muted-foreground">No modules are on sale yet.</li>}
          {b.marketplace.map((m) => (
            <li key={m.code} className="flex items-baseline justify-between gap-4 px-4 py-3 text-sm">
              <span className="font-medium">{m.name}</span>
              <span className="shrink-0 tabular-nums text-muted-foreground">from {money(m.baseMonthlyMinor + m.seatMonthlyMinor * Math.max(0, m.minSeats - m.includedSeats), m.currency)}/mo</span>
            </li>
          ))}
        </ul>
      </section>
    );
  }
  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h2 className="text-[15px] font-semibold tracking-tight">Your modules</h2>
        {billingCan(b, 'subscription') && (
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="secondary" onClick={onBrowse}>Add modules or seats</Button>
            <Button size="sm" variant="secondary" onClick={onSeats}>Assign seats</Button>
            {running && <Button size="sm" variant="ghost" onClick={onSchedule}>Change at renewal</Button>}
            {renewable && <Button size="sm" onClick={onRenew}>Renew now</Button>}
          </div>
        )}
      </div>
      <div className="overflow-x-auto rounded-2xl border border-border/80 bg-surface/95 shadow-[0_4px_24px_-4px_rgba(15,23,42,0.05),0_1px_2px_rgba(15,23,42,0.03)]">
        <table className="w-full min-w-[640px] text-sm">
          <thead>
            <tr className="border-b border-border text-left text-xs text-muted-foreground">
              <th className="px-5 py-2.5 font-normal">Module</th>
              <th className="px-5 py-2.5 font-normal">Seats</th>
              <th className="px-5 py-2.5 text-right font-normal">Per {s.billingCycle === 'YEARLY' ? 'year' : 'month'}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {b.items.map((i) => (
              <tr key={i.code} className="align-top">
                <td className="px-5 py-4">
                  <div className="font-medium">
                    {i.name}
                    {i.negotiated && <span className="ml-2 text-xs font-normal text-muted-foreground">Negotiated price</span>}
                  </div>
                  <div className="mt-1 max-w-md text-xs text-muted-foreground">{i.features.join(', ')}</div>
                  {i.status === 'SCHEDULED_REMOVAL' && <div className="mt-1 text-xs text-warning">Ends at renewal on {dateOnly(s.currentPeriodEnd)}</div>}
                </td>
                <td className="px-5 py-4">
                  <SeatStrip seats={i.seats} assigned={i.assigned} pending={i.pendingSeats} />
                  <div className="mt-1.5 text-xs tabular-nums text-muted-foreground">
                    {i.assigned} of {i.seats} assigned{i.pendingSeats != null && i.pendingSeats !== i.seats && ` · ${i.pendingSeats} from renewal`}
                  </div>
                </td>
                <td className="px-5 py-4 text-right tabular-nums">{s.status === 'TRIAL' ? <span className="text-muted-foreground">Free during trial</span> : money(i.cycleAmountMinor, i.currency)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {s.status === 'TRIAL' && <p className="text-xs text-muted-foreground">When you buy during the trial, the paid period starts as soon as the payment is confirmed.</p>}
    </section>
  );
}

// ------------------------------------------------------------- Marketplace

function Marketplace({ b, workspaceId, onOrdered }: { b: ModularOverview; workspaceId: string; onOrdered: (o: import('@/lib/api/billing.api').OrderResult, p: PayProvider) => Promise<void> }) {
  const running =
    b.billingMode === 'MODULAR' &&
    ['ACTIVE', 'COMPLIMENTARY'].includes(b.subscription.status) &&
    Boolean(b.subscription.currentPeriodEnd && new Date(b.subscription.currentPeriodEnd) > new Date());
  const openEndedOwned =
    !running &&
    b.billingMode === 'MODULAR' &&
    ['ACTIVE', 'COMPLIMENTARY'].includes(b.subscription.status) &&
    !b.subscription.currentPeriodEnd;
  const lockOwned = running || openEndedOwned;
  const [cycle, setCycle] = useState<ModularCycle>(running ? b.subscription.billingCycle : 'YEARLY');
  const [picked, setPicked] = useState<Record<string, number>>(() => {
    const out: Record<string, number> = {};
    for (const i of b.items) out[i.code] = i.seats;
    if (!b.items.length && b.marketplace[0]) out[b.marketplace[0].code] = Math.max(b.marketplace[0].minSeats, Math.min(b.subscription.members, b.marketplace[0].maxSeats ?? 1e9));
    return out;
  });
  const itemsSig = useMemo(() => `${b.subscription.status}:${b.items.map((i) => `${i.code}:${i.seats}`).join(',')}`, [b.subscription.status, b.items]);

  useEffect(() => {
    if (running) setCycle(b.subscription.billingCycle);
  }, [running, b.subscription.billingCycle]);

  useEffect(() => {
    setPicked((prev) => {
      const next = { ...prev };
      for (const i of b.items) {
        next[i.code] = lockOwned ? Math.max(i.seats, prev[i.code] ?? i.seats) : prev[i.code] ?? i.seats;
      }
      return next;
    });
  }, [itemsSig, lockOwned, b.items]);

  const uncheckedOwned = !lockOwned ? b.items.filter((i) => picked[i.code] === undefined) : [];
  const [coupon, setCoupon] = useState('');
  const [q, setQ] = useState<ModularQuote | null>(null);
  const [qErr, setQErr] = useState<string | null>(null);
  const [checkout, setCheckout] = useState(false);
  const modules = useMemo(() => Object.entries(picked).map(([code, seats]) => ({ code, seats })), [picked]);

  useEffect(() => {
    if (!modules.length) {
      setQ(null);
      setQErr(null);
      return;
    }
    const t = setTimeout(() => {
      billingApi.quote(workspaceId, { cycle, modules, ...(coupon.trim() ? { coupon: coupon.trim() } : {}) }).then(
        (x) => { setQ(x); setQErr(null); },
        (e) => { setQ(null); setQErr((e as Error).message); },
      );
    }, 300);
    return () => clearTimeout(t);
  }, [workspaceId, cycle, modules, coupon]);

  if (!b.marketplace.length) return <Notice tone="info">No modules are on sale yet. Contact support for pricing.</Notice>;
  const toggle = (m: MarketModule) =>
    setPicked((p) => {
      const n = { ...p };
      if (n[m.code] !== undefined) delete n[m.code];
      else n[m.code] = Math.max(m.minSeats, Math.min(b.subscription.members, m.maxSeats ?? 1e9));
      return n;
    });
  const owned = (code: string) => b.items.find((i) => i.code === code);

  return (
    <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_380px]">
      <section className="min-w-0 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div role="radiogroup" aria-label="Billing period" className="inline-flex rounded-lg border border-border bg-surface p-0.5">
            {(['MONTHLY', 'YEARLY'] as ModularCycle[]).map((c) => (
              <button
                key={c}
                type="button"
                role="radio"
                aria-checked={cycle === c}
                disabled={running && c !== b.subscription.billingCycle}
                onClick={() => setCycle(c)}
                className={cn('rounded-md px-3 py-1.5 text-sm transition-colors disabled:opacity-40', cycle === c ? 'bg-surface-active font-medium text-foreground' : 'text-muted-foreground hover:text-foreground')}
              >
                {c === 'MONTHLY' ? 'Monthly' : 'Yearly'}
              </button>
            ))}
          </div>
          {running && <p className="text-xs text-muted-foreground">Additions are charged for the {daysUntil(b.subscription.currentPeriodEnd)} days left in this period. To remove a module or lower seats, use Change at renewal.</p>}
        </div>

        <ul className="divide-y divide-border overflow-hidden rounded-2xl border border-border/80 bg-surface/95 shadow-[0_4px_24px_-4px_rgba(15,23,42,0.05),0_1px_2px_rgba(15,23,42,0.03)]">
          {b.marketplace.map((m) => {
            const on = picked[m.code] !== undefined;
            const mine = owned(m.code);
            const base = cycle === 'YEARLY' ? m.baseYearlyMinor : m.baseMonthlyMinor;
            const seat = cycle === 'YEARLY' ? m.seatYearlyMinor : m.seatMonthlyMinor;
            const per = cycle === 'YEARLY' ? 'year' : 'month';
            return (
              <li key={m.code} className={cn('grid gap-4 px-5 py-5 transition-colors sm:grid-cols-[minmax(0,1fr)_auto]', on && 'bg-surface-hover/50')}>
                <div className="min-w-0">
                  <label className="flex cursor-pointer items-start gap-3">
                    <input type="checkbox" checked={on} disabled={!billingCan(b, 'subscription') || (lockOwned && Boolean(mine))} onChange={() => toggle(m)} className="mt-1 h-4 w-4 accent-[var(--primary)]" />
                    <span className="min-w-0">
                      <span className="block font-medium">
                        {m.name}
                        {mine && <span className="ml-2 text-xs font-normal text-muted-foreground">In your subscription</span>}
                      </span>
                      {m.description && <span className="mt-1 block text-sm text-muted-foreground">{m.description}</span>}
                    </span>
                  </label>
                  <dl className="mt-3 grid grid-cols-2 gap-x-6 gap-y-2 pl-7 text-xs sm:grid-cols-4">
                    <Spec name="Base fee" value={`${money(base, m.currency)}/${per}`} />
                    <Spec name="Per seat" value={seat ? `${money(seat, m.currency)}/${per}` : 'Included'} />
                    <Spec name="Seats" value={`${m.includedSeats ? `${m.includedSeats} included, ` : ''}min ${m.minSeats}${m.maxSeats ? `, max ${m.maxSeats}` : ''}`} />
                    <Spec name="Yearly saving" value={m.yearlySavingMinor > 0 ? money(m.yearlySavingMinor, m.currency) : '—'} />
                  </dl>
                  <p className="mt-3 pl-7 text-xs text-muted-foreground">{m.features.filter((f) => f.available).map((f) => f.name).join(' · ')}</p>
                  {m.discountBps > 0 && <p className="mt-1 pl-7 text-xs text-success">{m.discountBps / 100}% off this module</p>}
                </div>
                {on && (
                  <Stepper
                    value={picked[m.code]}
                    min={Math.max(m.minSeats, lockOwned && mine ? mine.seats : 0, mine?.assigned || 0)}
                    max={m.maxSeats ?? 100000}
                    disabled={!billingCan(b, 'subscription')}
                    onChange={(v) => setPicked((p) => ({ ...p, [m.code]: v }))}
                    label={`${m.name} seats`}
                  />
                )}
              </li>
            );
          })}
        </ul>
        {b.bundles.length > 0 && (
          <p className="text-xs text-muted-foreground">
            {b.bundles.map((x) => `${x.name}: ${x.discountBps / 100}% off when you have ${x.moduleCodes.map((c) => b.marketplace.find((m) => m.code === c)?.name || c).join(' and ')}`).join('. ')}
          </p>
        )}
      </section>

      <aside className="space-y-4 lg:sticky lg:top-4 lg:self-start">
        {uncheckedOwned.length > 0 && (
          <Notice tone="info">
            Unchecked modules ({uncheckedOwned.map((i) => i.name).join(', ')}) from your current {(STATUS_TEXT[b.subscription.status] || b.subscription.status).toLowerCase()} subscription will not carry over unless kept checked.
          </Notice>
        )}
        {q ? (
          <Statement
            heading={q.modular.mode === 'CHANGE' ? 'Added to this period' : 'Your order'}
            meta={q.modular.mode === 'CHANGE' ? `Until ${dateOnly(q.modular.periodEnd)}` : `${dateOnly(q.modular.periodStart)} – ${dateOnly(q.modular.periodEnd)} · ${q.modular.cycle === 'YEARLY' ? 'yearly' : 'monthly'}`}
            lines={q.lines}
            currency={q.currency}
            subtotalMinor={q.subtotalMinor}
            discountMinor={q.discountMinor}
            taxDetails={q.taxDetails}
            totalMinor={q.totalMinor}
            footer={b.tax.mode === 'GST' && !b.details?.taxId ? 'Add your GSTIN at checkout to claim input tax credit.' : 'The period starts when the payment is confirmed.'}
          />
        ) : (
          <div className="rounded-xl border border-dashed border-border-strong px-5 py-8 text-center text-sm text-muted-foreground">{qErr || 'Choose modules to see the price.'}</div>
        )}
        {billingCan(b, 'subscription') && (
          <>
            <Field name="Coupon" value={coupon} onChange={setCoupon} placeholder="Code" />
            {q && qErr === null && coupon && q.discountMinor === 0 && <p className="text-xs text-muted-foreground">This code gives no discount on this order.</p>}
            <Button className="w-full" disabled={!q} onClick={() => setCheckout(true)}>
              {q ? (q.totalMinor ? `Continue to pay ${money(q.totalMinor, q.currency)}` : 'Activate') : 'Continue'}
            </Button>
          </>
        )}
      </aside>
      {checkout && q && <CheckoutDialog b={b} workspaceId={workspaceId} quote={q} body={{ cycle, modules, ...(coupon.trim() ? { coupon: coupon.trim() } : {}) }} onClose={() => setCheckout(false)} onOrdered={async (o, p) => { setCheckout(false); await onOrdered(o, p); }} />}
    </div>
  );
}

function Spec({ name, value }: { name: string; value: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-muted-foreground">{name}</dt>
      <dd className="mt-0.5 tabular-nums text-foreground">{value}</dd>
    </div>
  );
}

function Stepper({ value, min, max, onChange, disabled, label: name }: { value: number; min: number; max: number; onChange: (v: number) => void; disabled?: boolean; label: string }) {
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);
  const commit = (v: number) => onChange(Math.min(max, Math.max(min, Number.isFinite(v) ? Math.round(v) : min)));
  return (
    <div className="flex items-center gap-1 self-start pl-7 sm:pl-0" role="group" aria-label={name}>
      <button type="button" aria-label="Fewer seats" disabled={disabled || value <= min} onClick={() => commit(value - 1)} className="grid h-9 w-9 place-items-center rounded-lg border border-border text-muted-foreground transition-colors hover:bg-surface-hover disabled:opacity-40">
        <Minus className="h-4 w-4" strokeWidth={1.5} />
      </button>
      <input
        aria-label={name}
        inputMode="numeric"
        value={text}
        disabled={disabled}
        onChange={(e) => setText(e.target.value.replace(/\D/g, ''))}
        onBlur={() => commit(Number(text))}
        onKeyDown={(e) => e.key === 'Enter' && commit(Number(text))}
        className="h-9 w-16 rounded-lg border border-border bg-input text-center text-sm tabular-nums outline-none focus:border-primary focus:ring-2 focus:ring-primary/30"
      />
      <button type="button" aria-label="More seats" disabled={disabled || value >= max} onClick={() => commit(value + 1)} className="grid h-9 w-9 place-items-center rounded-lg border border-border text-muted-foreground transition-colors hover:bg-surface-hover disabled:opacity-40">
        <Plus className="h-4 w-4" strokeWidth={1.5} />
      </button>
      <span className="ml-1 text-xs text-muted-foreground">seats</span>
    </div>
  );
}

// ---------------------------------------------------------------- Checkout

function CheckoutDialog({ b, workspaceId, quote, body, onClose, onOrdered }: { b: ModularOverview; workspaceId: string; quote: ModularQuote; body: { cycle: ModularCycle; modules: Array<{ code: string; seats: number }>; coupon?: string }; onClose: () => void; onOrdered: (o: import('@/lib/api/billing.api').OrderResult, p: PayProvider) => Promise<void> }) {
  const options: Array<[PayProvider, string]> = [
    ...(b.paymentOptions.manual ? ([['MANUAL', 'UPI or bank transfer']] as Array<[PayProvider, string]>) : []),
    ...(b.paymentOptions.online ? ([['ONLINE', 'Card or netbanking (online)']] as Array<[PayProvider, string]>) : []),
  ];
  const [provider, setProvider] = useState<PayProvider>(options[0]?.[0] || 'MANUAL');
  const d = b.details;
  const [company, setCompany] = useState(d?.companyName || '');
  const [taxId, setTaxId] = useState(d?.taxId || '');
  const [email, setEmail] = useState(d?.billingEmail || '');
  const [state, setState] = useState(d?.address?.stateCode || '');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [key] = useState(() => crypto.randomUUID());
  const free = quote.totalMinor === 0;
  // Wallet part: always decided by the server from the eligible (not just total) balance
  const eligible = quote.checkout?.wallet.eligibleMinor ?? 0;
  const canWallet = !free && eligible > 0 && billingCan(b, 'payments');
  const [useWallet, setUseWallet] = useState(false);
  const [facts, setFacts] = useState(quote.checkout ?? null);
  const [factsBusy, setFactsBusy] = useState(false);
  const fromWallet = useWallet ? facts?.wallet.contributionMinor ?? 0 : 0;
  const due = quote.totalMinor - fromWallet;
  const allWallet = useWallet && fromWallet > 0 && due === 0;
  const toggleWallet = async (on: boolean) => {
    setUseWallet(on);
    setFactsBusy(true);
    try {
      const q = await billingApi.quote(workspaceId, { ...body, useWallet: on });
      setFacts(q.checkout ?? null);
      if (q.totalMinor !== quote.totalMinor) setErr('The price changed since it was shown. Close this window and review the new price.');
    } catch (x) {
      setErr((x as Error).message);
    } finally {
      setFactsBusy(false);
    }
  };
  const gstinOk = !taxId.trim() || /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(taxId.trim().toUpperCase());
  return (
    <Modal title="Checkout" description={free ? 'Nothing to pay on this order.' : 'Your invoice is issued now. Modules start once the payment is confirmed.'} onClose={() => !busy && onClose()}>
      <form
        className="space-y-4"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setErr(null);
          try {
            const changed = company !== (d?.companyName || '') || taxId !== (d?.taxId || '') || email !== (d?.billingEmail || '') || state !== (d?.address?.stateCode || '');
            if (changed) {
              await saasApi.details(workspaceId, { companyName: company.trim(), taxId: taxId.trim().toUpperCase(), ...(email.trim() ? { billingEmail: email.trim() } : {}), address: { ...(d?.address || {}), stateCode: state.trim() } });
            }
            const chosen: PayProvider = allWallet ? 'WALLET' : provider;
            const o = await billingApi.checkout(
              workspaceId,
              { ...body, provider: chosen, useWallet, expectedTotalMinor: quote.totalMinor, expectedSubscriptionVersion: facts?.subscriptionVersion },
              `${key}:${chosen}:${useWallet ? 'w' : 'x'}`,
            );
            await onOrdered(o, chosen);
          } catch (x) {
            setErr((x as Error).message);
            setBusy(false);
          }
        }}
      >
        <fieldset className="grid gap-4 sm:grid-cols-2">
          <legend className="mb-2 text-sm font-medium">Billed to</legend>
          <Field name="Company name" value={company} onChange={setCompany} />
          <Field name="Billing email" type="email" value={email} onChange={setEmail} />
          <Field name="GSTIN" value={taxId} onChange={(v) => setTaxId(v.toUpperCase())} hint={gstinOk ? 'Optional. Printed on the invoice.' : 'This does not look like a 15-character GSTIN.'} />
          <Field name="State code" value={state} onChange={setState} hint="Decides CGST and SGST or IGST" placeholder="e.g. 29" />
        </fieldset>
        {canWallet && (
          <Check
            name={`Use wallet balance (${money(eligible, quote.currency)} usable for modules)`}
            hint="Only balance that can pay for modules is used; promotional and usage credit stay for usage."
            checked={useWallet}
            disabled={factsBusy || busy}
            onChange={(v) => void toggleWallet(v)}
          />
        )}
        {!free && !allWallet && (options.length ? <Choice name={useWallet ? 'Pay the rest with' : 'Pay with'} value={provider} onChange={(v) => setProvider(v as PayProvider)} options={options} /> : <Notice>No payment method is available yet. Contact support.</Notice>)}
        <dl className="space-y-1 rounded-lg bg-muted px-4 py-3 text-sm" aria-live="polite">
          {useWallet && fromWallet > 0 && (
            <>
              <div className="flex justify-between"><dt className="text-muted-foreground">Order total</dt><dd className="font-mono tabular-nums">{money(quote.totalMinor, quote.currency)}</dd></div>
              <div className="flex justify-between"><dt className="text-muted-foreground">From wallet</dt><dd className="font-mono tabular-nums">−{money(fromWallet, quote.currency)}</dd></div>
            </>
          )}
          <div className="flex items-baseline justify-between">
            <dt className="text-muted-foreground">{allWallet ? 'Still due' : 'Amount due'}</dt>
            <dd className="font-mono text-lg tabular-nums">{factsBusy ? '…' : money(due, quote.currency)}</dd>
          </div>
        </dl>
        {useWallet && !allWallet && fromWallet > 0 && <p className="text-xs text-muted-foreground">The wallet part is reserved now and taken only when the rest is paid. If the order is cancelled or expires it is given back.</p>}
        {err && <Notice>{err}</Notice>}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onClose} disabled={busy}>Back</Button>
          <Button type="submit" loading={busy} disabled={factsBusy || !gstinOk || (!free && !allWallet && !options.length)}>{free ? 'Activate' : allWallet ? 'Pay from wallet' : provider === 'ONLINE' ? 'Pay online' : 'Place order'}</Button>
        </div>
      </form>
    </Modal>
  );
}

function RenewDialog({ b, workspaceId, onClose, onOrdered }: { b: ModularOverview; workspaceId: string; onClose: () => void; onOrdered: (o: import('@/lib/api/billing.api').OrderResult) => Promise<void> }) {
  const [q, setQ] = useState<ModularQuote | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [provider, setProvider] = useState<PayProvider>(b.paymentOptions.manual ? 'MANUAL' : 'ONLINE');
  const [key] = useState(() => crypto.randomUUID());
  useEffect(() => {
    billingApi.renewalQuote(workspaceId).then(setQ, (e) => setErr((e as Error).message));
  }, [workspaceId]);
  return (
    <Modal title="Renew now" description="The next period starts when the current one ends, so renewing early loses nothing." onClose={() => !busy && onClose()}>
      <div className="space-y-4">
        {q && <Statement heading="Next period" meta={`${dateOnly(q.modular.periodStart)} – ${dateOnly(q.modular.periodEnd)}`} lines={q.lines} currency={q.currency} subtotalMinor={q.subtotalMinor} discountMinor={q.discountMinor} taxDetails={q.taxDetails} totalMinor={q.totalMinor} />}
        {b.paymentOptions.manual && b.paymentOptions.online && <Choice name="Pay with" value={provider} onChange={(v) => setProvider(v as PayProvider)} options={[['MANUAL', 'UPI or bank transfer'], ['ONLINE', 'Card or netbanking (online)']]} />}
        {err && <Notice>{err}</Notice>}
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose} disabled={busy}>Close</Button>
          <Button loading={busy} disabled={!q} onClick={async () => { setBusy(true); setErr(null); try { await onOrdered(await billingApi.renew(workspaceId, provider, key)); } catch (e) { setErr((e as Error).message); setBusy(false); } }}>Issue renewal invoice</Button>
        </div>
      </div>
    </Modal>
  );
}

function ScheduleDialog({ b, workspaceId, onClose, onSaved }: { b: ModularOverview; workspaceId: string; onClose: () => void; onSaved: (v: ModularOverview) => void }) {
  const [cycle, setCycle] = useState<ModularCycle>(b.subscription.pendingCycle || b.subscription.billingCycle);
  const [seats, setSeats] = useState<Record<string, string>>(() => Object.fromEntries(b.items.map((i) => [i.code, String(i.pendingSeats ?? i.seats)])));
  const [keep, setKeep] = useState<Record<string, boolean>>(() => Object.fromEntries(b.items.map((i) => [i.code, i.status !== 'SCHEDULED_REMOVAL'])));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  return (
    <Modal title="Change at renewal" description={`Applies on ${dateOnly(b.subscription.currentPeriodEnd)}. Nothing changes before then, and nothing is charged now.`} onClose={() => !busy && onClose()}>
      <div className="space-y-4">
        <Choice name="Billing period" value={cycle} onChange={(v) => setCycle(v as ModularCycle)} options={[['MONTHLY', 'Monthly'], ['YEARLY', 'Yearly']]} />
        <ul className="divide-y divide-border rounded-lg border border-border">
          {b.items.map((i) => (
            <li key={i.code} className="grid grid-cols-[minmax(0,1fr)_96px] items-center gap-4 px-4 py-3 text-sm">
              <label className="flex items-center gap-2.5">
                <input type="checkbox" className="h-4 w-4 accent-[var(--primary)]" checked={keep[i.code]} onChange={(e) => setKeep({ ...keep, [i.code]: e.target.checked })} />
                <span className="min-w-0">
                  <span className="block">{i.name}</span>
                  <span className="block text-xs text-muted-foreground">{i.assigned} seats assigned · at least {Math.max(i.minSeats, i.assigned)}</span>
                </span>
              </label>
              <input aria-label={`${i.name} seats from renewal`} disabled={!keep[i.code]} inputMode="numeric" value={seats[i.code]} onChange={(e) => setSeats({ ...seats, [i.code]: e.target.value.replace(/\D/g, '') })} className="h-9 rounded-lg border border-border bg-input px-3 text-right text-sm tabular-nums disabled:opacity-40" />
            </li>
          ))}
        </ul>
        {err && <Notice>{err}</Notice>}
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose} disabled={busy}>Close</Button>
          <Button
            loading={busy}
            onClick={async () => {
              setBusy(true);
              setErr(null);
              try {
                const v = await billingApi.schedule(workspaceId, {
                  cycle,
                  modules: b.items.filter((i) => keep[i.code] && Number(seats[i.code]) !== i.seats).map((i) => ({ code: i.code, seats: Number(seats[i.code]) })),
                  remove: b.items.filter((i) => !keep[i.code]).map((i) => i.code),
                  keep: b.items.filter((i) => keep[i.code] && i.status === 'SCHEDULED_REMOVAL').map((i) => i.code),
                });
                onSaved(v);
                onClose();
              } catch (e) {
                setErr((e as Error).message);
                setBusy(false);
              }
            }}
          >
            Save changes
          </Button>
        </div>
      </div>
    </Modal>
  );
}

// ------------------------------------------------------------------ Seats

function Seats({ workspaceId, onChanged, onError }: { workspaceId: string; onChanged: () => void; onError: (e: unknown) => void }) {
  const [v, setV] = useState<SeatsView | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [filter, setFilter] = useState('');
  const load = useCallback(() => billingApi.seats(workspaceId).then(setV, (e) => setErr((e as Error).message)), [workspaceId]);
  useEffect(() => {
    void load();
  }, [load]);
  const toggle = async (code: string, userId: string, on: boolean) => {
    setBusy(`${code}:${userId}`);
    try {
      setV(await billingApi.assign(workspaceId, code, [userId], on));
      onChanged();
    } catch (e) {
      onError(e);
    } finally {
      setBusy(null);
    }
  };
  const rows = (v?.members || []).filter((m) => !filter.trim() || `${m.name} ${m.email || ''}`.toLowerCase().includes(filter.trim().toLowerCase()));
  return (
    <LoadState error={err} loading={!v} has={Boolean(v)} onRetry={load}>
      {v && (
        <section className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {v.modules.map((m) => (
              <div key={m.code} className="rounded-2xl border border-border/80 bg-surface/95 shadow-[0_4px_24px_-4px_rgba(15,23,42,0.05),0_1px_2px_rgba(15,23,42,0.03)] px-5 py-4">
                <div className="flex items-baseline justify-between gap-3">
                  <span className="text-sm font-medium">{m.name}</span>
                  <span className="text-xs tabular-nums text-muted-foreground">{m.assigned} of {m.seats}</span>
                </div>
                <SeatStrip className="mt-3" seats={m.seats} assigned={m.assigned} pending={m.pendingSeats} />
                {m.assigned >= m.seats && <p className="mt-2 text-xs text-muted-foreground">All seats are in use. Buy more from Modules and pricing.</p>}
              </div>
            ))}
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-muted-foreground">People without a seat keep their account but cannot open that module.</p>
            <input aria-label="Filter members" placeholder="Filter members" value={filter} onChange={(e) => setFilter(e.target.value)} className="h-9 w-56 rounded-lg border border-border bg-input px-3 text-sm outline-none focus:border-primary focus:ring-2 focus:ring-primary/30" />
          </div>
          <div className="overflow-x-auto rounded-2xl border border-border/80 bg-surface/95 shadow-[0_4px_24px_-4px_rgba(15,23,42,0.05),0_1px_2px_rgba(15,23,42,0.03)]">
            <table className="w-full min-w-[560px] text-sm">
              <thead>
                <tr className="border-b border-border text-left text-xs text-muted-foreground">
                  <th className="px-5 py-2.5 font-normal">Member</th>
                  {v.modules.map((m) => <th key={m.code} className="px-5 py-2.5 text-center font-normal">{m.name}</th>)}
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {rows.map((p) => (
                  <tr key={p.userId}>
                    <td className="px-5 py-3">
                      <div className="font-medium">{p.name}</div>
                      <div className="text-xs text-muted-foreground">{[label(p.memberType), p.designation].filter(Boolean).join(' · ')}</div>
                    </td>
                    {v.modules.map((m) => {
                      const has = p.seats.includes(m.code);
                      const full = !has && m.assigned >= m.seats;
                      return (
                        <td key={m.code} className="px-5 py-3 text-center">
                          <input
                            type="checkbox"
                            aria-label={`${m.name} seat for ${p.name}`}
                            className="h-4 w-4 accent-[var(--primary)] disabled:opacity-30"
                            checked={has}
                            disabled={!billingCan(v, 'seats') || full || busy === `${m.code}:${p.userId}`}
                            title={full ? 'No free seats' : undefined}
                            onChange={(e) => void toggle(m.code, p.userId, e.target.checked)}
                          />
                        </td>
                      );
                    })}
                  </tr>
                ))}
                {!rows.length && (
                  <tr>
                    <td colSpan={v.modules.length + 1} className="px-5 py-8 text-center text-sm text-muted-foreground">No members match.</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </LoadState>
  );
}

// ---------------------------------------------------------------- Payments

function Payments({ b, workspaceId, onPay, onCancel, onError }: { b: ModularOverview; workspaceId: string; onPay: (id: string) => void; onCancel: (id: string) => Promise<void>; onError: (e: unknown) => void }) {
  const invoiceOf = (id: string) => b.invoices.find((i) => i.paymentId === id);
  return (
    <div className="space-y-8">
      <section>
        <h2 className="mb-3 text-[15px] font-semibold tracking-tight">Orders and payments</h2>
        <div className="rounded-2xl border border-border/80 bg-surface/95 shadow-[0_4px_24px_-4px_rgba(15,23,42,0.05),0_1px_2px_rgba(15,23,42,0.03)]">
          <PlainTable
            rows={b.orders}
            empty="No orders yet."
            columns={[
              { key: 'd', name: 'Date', render: (o) => dateOnly(o.createdAt) },
              { key: 'f', name: 'For', render: (o) => <>{o.mode ? { NEW: 'New subscription', CHANGE: 'Added modules or seats', RENEW: 'Renewal' }[o.mode as string] : label(o.purpose)}<div className="text-xs text-muted-foreground">{o.provider === 'MANUAL' ? 'UPI / bank transfer' : label(o.provider)}{o.offlineReference && ` · ${o.offlineReference}`}</div></> },
              { key: 'i', name: 'Invoice', render: (o) => invoiceOf(o.id)?.invoiceNumber || '—' },
              {
                key: 'a',
                name: 'Amount',
                right: true,
                render: (o) => (
                  <>
                    <span className="tabular-nums">{money(o.amountMinor + (o.walletMinor || 0), o.currency)}</span>
                    {(o.walletMinor || 0) > 0 && <div className="text-xs text-muted-foreground tabular-nums">{money(o.walletMinor || 0, o.currency)} from wallet</div>}
                  </>
                ),
              },
              {
                key: 's',
                name: 'Status',
                render: (o) =>
                  o.fulfillmentStatus === 'RECONCILIATION_REQUIRED' ? (
                    <>
                      <Status value="UNDER_REVIEW" />
                      <div className="mt-1 max-w-[240px] text-xs text-muted-foreground">Payment received; the wallet part could not be taken. Support will settle it. Nothing was granted yet.</div>
                    </>
                  ) : (
                    <><Status value={o.status} />{o.failureMessage && o.status !== 'SUCCEEDED' && <div className="mt-1 max-w-[220px] text-xs text-muted-foreground">{o.failureMessage}</div>}</>
                  ),
              },
              {
                key: 'x',
                name: '',
                render: (o) =>
                  billingCan(b, 'payments') && o.status === 'PENDING' && o.provider === 'MANUAL' ? (
                    <div className="flex justify-end gap-1">
                      <Button size="sm" onClick={() => onPay(o.id)}>Pay</Button>
                      <Button size="sm" variant="ghost" onClick={() => void onCancel(o.id)}>Cancel</Button>
                    </div>
                  ) : o.status === 'PENDING' && o.checkoutUrl ? (
                    <a className="text-primary-ink hover:underline" href={o.checkoutUrl}>Continue payment</a>
                  ) : null,
              },
            ]}
          />
        </div>
      </section>
      <div className="grid gap-8 xl:grid-cols-2">
        <section>
          <h2 className="mb-3 text-[15px] font-semibold tracking-tight">Invoices</h2>
          <div className="rounded-2xl border border-border/80 bg-surface/95 shadow-[0_4px_24px_-4px_rgba(15,23,42,0.05),0_1px_2px_rgba(15,23,42,0.03)]">
            <PlainTable
              rows={b.invoices}
              empty="No invoices yet."
              columns={[
                { key: 'n', name: 'Invoice', render: (i) => <><div className="font-mono text-xs">{i.invoiceNumber}</div><div className="text-xs text-muted-foreground">{dateOnly(i.issuedAt)}</div></> },
                { key: 'a', name: 'Amount', right: true, render: (i) => <span className="tabular-nums">{money(i.amountCents, i.currency)}</span> },
                { key: 's', name: 'Status', render: (i) => <Status value={i.status} /> },
                { key: 'x', name: '', render: (i) => !billingCan(b, 'invoices') ? null : <Button size="sm" variant="ghost" onClick={() => apiDownload(`/workspaces/${workspaceId}/billing/invoices/${i.id}/pdf`, `${i.invoiceNumber}.pdf`).catch(onError)}>PDF</Button> },
              ]}
            />
          </div>
        </section>
        <section>
          <h2 className="mb-3 text-[15px] font-semibold tracking-tight">Receipts</h2>
          <div className="rounded-2xl border border-border/80 bg-surface/95 shadow-[0_4px_24px_-4px_rgba(15,23,42,0.05),0_1px_2px_rgba(15,23,42,0.03)]">
            <PlainTable
              rows={b.receipts}
              empty="Receipts appear here once a payment is confirmed."
              columns={[
                { key: 'n', name: 'Receipt', render: (r) => <><div className="font-mono text-xs">{r.receiptNumber}</div><div className="text-xs text-muted-foreground">{dateOnly(r.issuedAt)}</div></> },
                { key: 'r', name: 'Reference', render: (r) => <span className="font-mono text-xs">{r.reference || '—'}</span> },
                { key: 'a', name: 'Amount', right: true, render: (r) => <span className="tabular-nums">{money(r.amountMinor, r.currency)}</span> },
                { key: 'x', name: '', render: (r) => !billingCan(b, 'invoices') ? null : <Button size="sm" variant="ghost" onClick={() => apiDownload(billingApi.receiptPath(workspaceId, r.id), `${r.receiptNumber}.pdf`).catch(onError)}>PDF</Button> },
              ]}
            />
          </div>
        </section>
      </div>
      {b.submissions.length > 0 && (
        <section>
          <h2 className="mb-3 text-[15px] font-semibold tracking-tight">Submitted payment references</h2>
          <div className="rounded-2xl border border-border/80 bg-surface/95 shadow-[0_4px_24px_-4px_rgba(15,23,42,0.05),0_1px_2px_rgba(15,23,42,0.03)]">
            <PlainTable
              rows={b.submissions}
              empty=""
              columns={[
                { key: 'd', name: 'Submitted', render: (x) => dateOnly(x.createdAt) },
                { key: 'r', name: 'Reference', render: (x) => <><span className="font-mono text-xs">{x.reference}</span><div className="text-xs text-muted-foreground">{x.method.label}</div></> },
                { key: 'a', name: 'Amount', right: true, render: (x) => <span className="tabular-nums">{money(x.amountMinor, x.currency)}</span> },
                { key: 's', name: 'Status', render: (x) => <><Status value={x.status} />{x.reviewNote && x.status !== 'APPROVED' && <div className="mt-1 max-w-[240px] text-xs text-muted-foreground">{x.reviewNote}</div>}</> },
              ]}
            />
          </div>
        </section>
      )}
    </div>
  );
}

// -------------------------------------------------------------- Pay order

function PayOrder({ b, workspaceId, paymentId, onClose, onSubmitted }: { b: ModularOverview; workspaceId: string; paymentId: string; onClose: () => void; onSubmitted: () => Promise<void> }) {
  const order = b.orders.find((o) => o.id === paymentId);
  const invoice = b.invoices.find((i) => i.paymentId === paymentId);
  const history = b.submissions.filter((x) => x.paymentId === paymentId);
  const methods = b.methods.filter((m) => !m.currency || m.currency === order?.currency);
  const [methodId, setMethodId] = useState(methods[0]?.id || '');
  const [reference, setReference] = useState('');
  const [amount, setAmount] = useState(order ? (order.amountMinor / 100).toFixed(2) : '');
  const [paidAt, setPaidAt] = useState(() => new Date().toISOString().slice(0, 10));
  const [note, setNote] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  if (!order) return null;
  const method = methods.find((m) => m.id === methodId);
  const canSubmit = order.status === 'PENDING' && billingCan(b, 'payments');
  return (
    <Drawer title={invoice ? `Pay invoice ${invoice.invoiceNumber}` : 'Pay order'} subtitle={<><span className="font-mono tabular-nums text-foreground">{money(order.amountMinor, order.currency)}</span>{order.expiresAt && <span>· due by {dateOnly(order.expiresAt)}</span>}<Status value={order.status} /></>} onClose={onClose}>
      <Statement heading="Order" lines={order.lines} currency={order.currency} subtotalMinor={order.subtotalMinor} discountMinor={order.discountMinor} taxDetails={order.taxDetails} totalMinor={order.amountMinor} footer="Pay this exact amount so it can be matched quickly." />

      <section>
        <h3 className="mb-3 text-sm font-medium">1. Pay {money(order.amountMinor, order.currency)}</h3>
        {methods.length > 1 && (
          <div role="radiogroup" aria-label="Payment method" className="mb-3 flex flex-wrap gap-2">
            {methods.map((m) => (
              <button key={m.id} type="button" role="radio" aria-checked={m.id === methodId} onClick={() => setMethodId(m.id)} className={cn('rounded-lg border px-3 py-1.5 text-sm transition-colors', m.id === methodId ? 'border-foreground/40 bg-surface-active text-foreground' : 'border-border text-muted-foreground hover:text-foreground')}>
                {m.label}
              </button>
            ))}
          </div>
        )}
        {method && <MethodCard workspaceId={workspaceId} method={method} />}
      </section>

      {canSubmit ? (
        <form
          className="space-y-4"
          onSubmit={async (e) => {
            e.preventDefault();
            const minor = toMinor(amount);
            if (!minor) return setErr('Enter the amount you paid.');
            setBusy(true);
            setErr(null);
            try {
              await billingApi.submit(workspaceId, order.id, { methodId, reference: reference.trim(), amountMinor: minor, paidAt: new Date(`${paidAt}T12:00:00`).toISOString(), note: note.trim() || undefined }, file);
              await onSubmitted();
              onClose();
            } catch (x) {
              setErr((x as Error).message);
              setBusy(false);
            }
          }}
        >
          <h3 className="text-sm font-medium">2. Tell us about the payment</h3>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field name="Transaction reference (UTR)" required value={reference} onChange={setReference} placeholder="As shown by your bank or UPI app" />
            <Field name="Amount paid" required value={amount} onChange={setAmount} hint={`Order total ${money(order.amountMinor, order.currency)}`} />
            <Field name="Paid on" type="date" required value={paidAt} onChange={setPaidAt} />
            <div>
              <label className="mb-1 block text-sm font-medium" htmlFor="proof">Proof of payment</label>
              <input id="proof" type="file" accept="image/png,image/jpeg,image/webp,application/pdf" onChange={(e) => setFile(e.target.files?.[0] || null)} className="block w-full text-sm text-muted-foreground file:mr-3 file:rounded-lg file:border file:border-border file:bg-surface file:px-3 file:py-1.5 file:text-sm file:text-foreground hover:file:bg-surface-hover" />
              <p className="mt-1 text-xs text-muted-foreground">Screenshot or PDF, up to 10 MB</p>
            </div>
          </div>
          <Field name="Note (optional)" rows={2} value={note} onChange={setNote} />
          {err && <Notice>{err}</Notice>}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={onClose} disabled={busy}>Later</Button>
            <Button type="submit" loading={busy} disabled={!methodId || reference.trim().length < 6}>Submit for verification</Button>
          </div>
        </form>
      ) : (
        <Notice tone="info">{order.status === 'UNDER_REVIEW' ? 'Your payment is being verified. You will be notified when it is confirmed.' : 'This order is closed.'}</Notice>
      )}

      {history.length > 0 && (
        <section>
          <h3 className="mb-2 text-sm font-medium">Earlier submissions</h3>
          <ul className="divide-y divide-border rounded-lg border border-border text-sm">
            {history.map((x) => (
              <li key={x.id} className="space-y-2 px-4 py-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-mono text-xs">{x.reference}</span>
                  <Status value={x.status} />
                </div>
                {x.reviewNote && <p className="text-xs text-muted-foreground">{x.reviewNote}</p>}
                {x.hasProof && <ProtectedFile path={billingApi.proofPath(workspaceId, x.id)} alt="Payment proof" className="max-h-48" />}
              </li>
            ))}
          </ul>
        </section>
      )}
    </Drawer>
  );
}

function MethodCard({ workspaceId, method }: { workspaceId: string; method: import('@/lib/api/billing.api').PaymentMethod }) {
  const d = method.details;
  const rows: Array<[string, string]> = (
    [
      ['UPI ID', d.upiId],
      ['Payee', d.payeeName],
      ['Account name', d.accountName],
      ['Account number', d.accountNumber],
      ['IFSC', d.ifsc],
      ['Bank', d.bankName],
      ['Branch', d.branch],
      ['SWIFT', d.swift],
      ['IBAN', d.iban],
    ] as Array<[string, string | undefined]>
  ).filter((r): r is [string, string] => Boolean(r[1]));
  return (
    <div className="grid gap-4 rounded-2xl border border-border/80 bg-surface/95 shadow-[0_4px_24px_-4px_rgba(15,23,42,0.05),0_1px_2px_rgba(15,23,42,0.03)] p-5 sm:grid-cols-[minmax(0,1fr)_auto]">
      <div className="min-w-0 space-y-3">
        <dl className="space-y-2 text-sm">
          {rows.map(([k, v]) => (
            <div key={k} className="flex items-center justify-between gap-3">
              <dt className="text-muted-foreground">{k}</dt>
              <dd className="flex min-w-0 items-center gap-1.5">
                <span className="truncate font-mono">{v}</span>
                <CopyButton value={v} label={k} />
              </dd>
            </div>
          ))}
        </dl>
        {method.instructions && <p className="whitespace-pre-line text-xs text-muted-foreground">{method.instructions}</p>}
        {d.note && <p className="text-xs text-muted-foreground">{d.note}</p>}
      </div>
      {method.hasQr && <ProtectedFile path={billingApi.qrPath(workspaceId, method.id)} alt={`QR code for ${method.label}`} className="h-40 w-40 bg-white p-2" />}
    </div>
  );
}

function CopyButton({ value, label: name }: { value: string; label: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      aria-label={`Copy ${name}`}
      onClick={() => {
        void navigator.clipboard?.writeText(value).then(() => {
          setDone(true);
          setTimeout(() => setDone(false), 1500);
        });
      }}
      className="rounded-md p-1 text-muted-foreground transition-colors hover:bg-surface-hover hover:text-foreground"
    >
      {done ? <CheckIcon className="h-3.5 w-3.5" strokeWidth={1.5} /> : <Copy className="h-3.5 w-3.5" strokeWidth={1.5} />}
    </button>
  );
}
