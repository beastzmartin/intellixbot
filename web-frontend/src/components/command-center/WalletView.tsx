'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowUpRight, Pause, Play } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Dialog, DialogFooter } from '@/components/ui/Dialog';
import { commandCenterApi, money, num, toMinor, type Overview, type WalletAlert } from '@/lib/api/command-center.api';
import { ErrorState, LoadingBlock, Metric, Panel, Toast, errorMessage, fieldIssues } from './primitives';

const METRIC_LABEL: Record<string, string> = {
  whatsapp_messages: 'WhatsApp message (official sender)',
  platform_email_messages: 'Email (official sender)',
  platform_push_messages: 'Push notification',
};

/** Warns before leaving with unsaved edits. */
function useUnsavedGuard(dirty: boolean) {
  useEffect(() => {
    if (!dirty) return;
    const h = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', h);
    return () => window.removeEventListener('beforeunload', h);
  }, [dirty]);
}

export function WalletView({ ws, overview, reload }: { ws: string; overview: Overview; reload: () => Promise<void> }) {
  const f = overview.financial!;
  const canManage = overview.access.billingManage;
  const [notice, setNotice] = useState<{ tone: 'success' | 'error'; text: string } | null>(null);

  return (
    <div className="space-y-4">
      <Toast notice={notice} onClose={() => setNotice(null)} />
      <div className="grid gap-4 lg:grid-cols-3">
        <Panel
          className="lg:col-span-2"
          title="Wallet"
          hint="Promotional credits are spent first, then prepaid, then cash."
          action={
            <Link href="/billing?tab=wallet" className="inline-flex items-center gap-1 text-xs text-primary hover:underline">
              Recharge and full ledger
              <ArrowUpRight className="h-3.5 w-3.5" aria-hidden />
            </Link>
          }
        >
          <div className="grid grid-cols-2 gap-x-6 gap-y-4 sm:grid-cols-3">
            <Metric label="Total balance" value={money(f.balances.totalMinor, f.currency)} />
            <Metric label="Reserved" value={money(f.reservedMinor, f.currency)} note={`${num(f.activeHolds)} send${f.activeHolds === 1 ? '' : 's'} in progress`} />
            <Metric label="Spendable now" value={money(f.availableMinor, f.currency)} />
            <Metric label="Cash" value={money(f.balances.cashMinor, f.currency)} />
            <Metric label="Prepaid credits" value={money(f.balances.prepaidMinor, f.currency)} />
            <Metric label="Promotional credits" value={money(f.balances.promoMinor, f.currency)} />
          </div>
        </Panel>
        <Panel title="Official sender prices" hint="Charged only when the Intellix.Bot sender carries a message and the plan allowance is used up. Your own accounts are never charged by Intellix.Bot.">
          {f.rates.length === 0 ? (
            <p className="text-xs text-muted-foreground">No prices are set; official messages are free on this platform.</p>
          ) : (
            <dl className="-my-1 divide-y divide-border">
              {f.rates.map((r) => (
                <div key={r.metric} className="flex items-baseline justify-between gap-3 py-2">
                  <dt className="text-xs text-muted-foreground">{METRIC_LABEL[r.metric] || r.metric}</dt>
                  <dd className="text-right text-xs tabular-nums text-foreground">
                    {r.isActive && r.amountMinor > 0 ? `${money(r.amountMinor, r.currency)}${r.unitSize > 1 ? ` / ${num(r.unitSize)}` : ''}` : 'Free'}
                  </dd>
                </div>
              ))}
            </dl>
          )}
        </Panel>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <SpendControls ws={ws} overview={overview} canManage={canManage} onDone={async (text) => { setNotice({ tone: 'success', text }); await reload(); }} onError={(text) => setNotice({ tone: 'error', text })} />
        <LowBalanceAlert ws={ws} canManage={canManage} currency={f.currency} onSaved={async (text) => { setNotice({ tone: 'success', text }); await reload(); }} />
      </div>
    </div>
  );
}

function SpendControls({
  ws,
  overview,
  canManage,
  onDone,
  onError,
}: {
  ws: string;
  overview: Overview;
  canManage: boolean;
  onDone: (t: string) => Promise<void>;
  onError: (t: string) => void;
}) {
  const f = overview.financial!;
  const s = f.notificationSpend;
  const [budget, setBudget] = useState(s?.monthlyBudgetMinor !== null && s?.monthlyBudgetMinor !== undefined ? String(s.monthlyBudgetMinor / 100) : '');
  const [budgetError, setBudgetError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [confirmPause, setConfirmPause] = useState(false);
  const original = s?.monthlyBudgetMinor !== null && s?.monthlyBudgetMinor !== undefined ? String(s.monthlyBudgetMinor / 100) : '';
  useUnsavedGuard(budget !== original);

  const run = async (what: string, body: Parameters<typeof commandCenterApi.setNotificationSpend>[1], text: string) => {
    if (busy) return;
    setBusy(what);
    try {
      await commandCenterApi.setNotificationSpend(ws, body);
      await onDone(text);
    } catch (e) {
      onError(errorMessage(e));
    } finally {
      setBusy(null);
    }
  };

  const used = s?.monthlyUsedMinor ?? 0;
  const cap = s?.monthlyBudgetMinor ?? null;
  const pct = cap ? Math.min(100, Math.round((used / cap) * 100)) : null;

  return (
    <Panel title="Notification spending" hint="Applies to paid official email and WhatsApp. In-app notifications and your own accounts are never stopped by this.">
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-[13px] font-medium text-foreground">{s?.paused ? 'Spending is paused' : 'Spending is on'}</p>
            <p className="text-xs text-muted-foreground">{s?.paused ? s.pausedReason || 'Paid official messages are held back; the free in-app copy still goes out.' : 'Paid official messages are sent while the wallet and budget allow.'}</p>
          </div>
          {canManage &&
            (s?.paused ? (
              <Button size="sm" variant="outline" loading={busy === 'resume'} onClick={() => void run('resume', { paused: false, pausedReason: null }, 'Notification spending resumed.')}>
                <Play className="h-3.5 w-3.5" aria-hidden />
                Resume
              </Button>
            ) : (
              <Button size="sm" variant="outline" onClick={() => setConfirmPause(true)}>
                <Pause className="h-3.5 w-3.5" aria-hidden />
                Pause
              </Button>
            ))}
        </div>

        <div>
          <div className="flex justify-between text-xs">
            <span className="text-muted-foreground">Spent this month</span>
            <span className="tabular-nums text-foreground">
              {money(used, f.currency)}
              {cap !== null && ` of ${money(cap, f.currency)}`}
            </span>
          </div>
          {pct !== null && (
            <div className="mt-1 h-1.5 rounded-full bg-muted" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label="Monthly budget used">
              <div className={pct >= 100 ? 'h-full rounded-full bg-destructive' : pct >= 80 ? 'h-full rounded-full bg-warning' : 'h-full rounded-full bg-primary'} style={{ width: `${pct}%` }} />
            </div>
          )}
        </div>

        {canManage ? (
          <form
            className="flex flex-wrap items-end gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              const minor = budget.trim() === '' ? null : toMinor(budget);
              if (budget.trim() !== '' && minor === null) {
                setBudgetError('Enter an amount like 500 or 499.50, or leave it empty for no limit.');
                return;
              }
              setBudgetError(null);
              void run('budget', { monthlyBudgetMinor: minor }, minor === null ? 'Monthly budget removed.' : 'Monthly budget saved.');
            }}
          >
            <label className="min-w-[12rem] flex-1 text-xs text-muted-foreground">
              Monthly budget ({f.currency || 'INR'})
              <input
                value={budget}
                onChange={(e) => setBudget(e.target.value)}
                inputMode="decimal"
                placeholder="No limit"
                aria-invalid={Boolean(budgetError) || undefined}
                className="mt-1 h-9 w-full rounded-md border border-input-border bg-input px-3 text-[13px] text-foreground"
              />
            </label>
            <Button size="sm" type="submit" disabled={budget === original} loading={busy === 'budget'}>
              Save budget
            </Button>
            {budgetError && <p className="w-full text-[11px] text-destructive">{budgetError}</p>}
          </form>
        ) : (
          <p className="text-xs text-muted-foreground">Only people who manage billing can change these controls.</p>
        )}
      </div>

      <Dialog isOpen={confirmPause} onClose={() => setConfirmPause(false)} title="Pause notification spending?" description="Paid official email and WhatsApp messages will not be sent until you resume. In-app notifications and your own WhatsApp/SMTP accounts keep working.">
        <DialogFooter>
          <Button variant="outline" onClick={() => setConfirmPause(false)}>
            Cancel
          </Button>
          <Button
            variant="destructive"
            loading={busy === 'pause'}
            onClick={async () => {
              await run('pause', { paused: true, pausedReason: 'Paused from the Notification Command Center' }, 'Notification spending paused.');
              setConfirmPause(false);
            }}
          >
            Pause spending
          </Button>
        </DialogFooter>
      </Dialog>
    </Panel>
  );
}

const CHANNELS: Array<{ id: 'IN_APP' | 'EMAIL' | 'WHATSAPP'; label: string; note?: string }> = [
  { id: 'IN_APP', label: 'In-app', note: 'Always on, free' },
  { id: 'EMAIL', label: 'Email' },
  { id: 'WHATSAPP', label: 'WhatsApp' },
];

function LowBalanceAlert({ ws, canManage, currency, onSaved }: { ws: string; canManage: boolean; currency: string | null; onSaved: (t: string) => Promise<void> }) {
  const [data, setData] = useState<WalletAlert | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [threshold, setThreshold] = useState('');
  const [mode, setMode] = useState<WalletAlert['recipientMode']>('OWNER_AND_ADMINS');
  const [channels, setChannels] = useState<WalletAlert['channels']>(['IN_APP', 'EMAIL']);
  const [busy, setBusy] = useState(false);
  const [fields, setFields] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);

  const apply = useCallback((d: WalletAlert) => {
    setData(d);
    setThreshold(d.thresholdMinor === null ? '' : String(d.thresholdMinor / 100));
    setMode(d.recipientMode === 'SELECTED' ? 'OWNER_AND_ADMINS' : d.recipientMode);
    setChannels(d.channels);
  }, []);

  const load = useCallback(async () => {
    try {
      apply(await commandCenterApi.walletAlert(ws));
      setError(null);
    } catch (e) {
      setError(errorMessage(e));
    }
  }, [ws, apply]);

  useEffect(() => {
    void load();
  }, [load]);

  const dirty =
    !!data &&
    (threshold !== (data.thresholdMinor === null ? '' : String(data.thresholdMinor / 100)) ||
      (data.recipientMode !== 'SELECTED' && mode !== data.recipientMode) ||
      channels.slice().sort().join() !== data.channels.slice().sort().join());
  useUnsavedGuard(dirty);

  const save = async (turnOff = false) => {
    if (busy) return;
    const minor = turnOff || threshold.trim() === '' ? null : toMinor(threshold);
    if (!turnOff && threshold.trim() !== '' && minor === null) {
      setFields({ thresholdMinor: 'Enter an amount like 500 or 499.50.' });
      return;
    }
    setBusy(true);
    setFields({});
    setFormError(null);
    try {
      const body = turnOff
        ? { thresholdMinor: null }
        : { thresholdMinor: minor, ...(data?.recipientMode === 'SELECTED' ? {} : { recipientMode: mode }), channels };
      apply(await commandCenterApi.setWalletAlert(ws, body));
      await onSaved(turnOff || minor === null ? 'Low-balance alert turned off.' : 'Low-balance alert saved.');
    } catch (e) {
      setFields(fieldIssues(e));
      setFormError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Panel title="Low-balance alert" hint="Compared with the total balance of all wallet kinds, before reserved money. You get one alert when the balance falls to the level; it re-arms after the balance rises above it again.">
      {error ? (
        <ErrorState message={error} onRetry={() => void load()} />
      ) : !data ? (
        <LoadingBlock rows={2} />
      ) : (
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="text-muted-foreground">Status:</span>
            <span className={data.state === 'TRIGGERED' ? 'font-medium text-destructive' : data.state === 'ARMED' ? 'text-foreground' : 'text-muted-foreground'}>
              {data.state === 'TRIGGERED' ? 'Balance is at or below the alert level' : data.state === 'ARMED' ? 'Armed' : 'Off'}
            </span>
            {data.lastAlertAt && (
              <span className="text-muted-foreground">
                · last alert {new Date(data.lastAlertAt).toLocaleString()} at {money(data.lastAlertBalanceMinor, currency)} ({num(data.alertCount)} in total)
              </span>
            )}
          </div>

          <fieldset disabled={!canManage || busy} className="space-y-4 disabled:opacity-70">
            <label className="block text-xs text-muted-foreground">
              Alert me when the balance falls to ({currency || 'INR'})
              <input
                value={threshold}
                onChange={(e) => setThreshold(e.target.value)}
                inputMode="decimal"
                placeholder="Off"
                aria-invalid={Boolean(fields.thresholdMinor) || undefined}
                className="mt-1 h-9 w-full max-w-xs rounded-md border border-input-border bg-input px-3 text-[13px] text-foreground"
              />
              {fields.thresholdMinor && <span className="mt-1 block text-[11px] text-destructive">{fields.thresholdMinor}</span>}
            </label>

            <div>
              <p className="text-xs text-muted-foreground">Who gets it</p>
              {data.recipientMode === 'SELECTED' ? (
                <p className="mt-1 text-xs text-foreground">{num(data.recipientUserIds.length)} selected people (set through the API)</p>
              ) : (
                <div className="mt-1 flex flex-wrap gap-3" role="radiogroup" aria-label="Who gets the alert">
                  {(['OWNER_AND_ADMINS', 'OWNER_ONLY'] as const).map((m) => (
                    <label key={m} className="inline-flex items-center gap-1.5 text-[13px] text-foreground">
                      <input type="radio" name="recipientMode" checked={mode === m} onChange={() => setMode(m)} />
                      {m === 'OWNER_ONLY' ? 'Workspace owner' : 'Owner and admins'}
                    </label>
                  ))}
                </div>
              )}
              {fields.recipientUserIds && <span className="mt-1 block text-[11px] text-destructive">{fields.recipientUserIds}</span>}
            </div>

            <div>
              <p className="text-xs text-muted-foreground">Channels</p>
              <div className="mt-1 flex flex-wrap gap-3">
                {CHANNELS.map((c) => (
                  <label key={c.id} className="inline-flex items-center gap-1.5 text-[13px] text-foreground">
                    <input
                      type="checkbox"
                      checked={channels.includes(c.id)}
                      disabled={c.id === 'IN_APP'}
                      onChange={(e) => setChannels((all) => (e.target.checked ? (all.includes(c.id) ? all : [...all, c.id]) : all.filter((x) => x !== c.id)))}
                    />
                    {c.label}
                    {c.note && <span className="text-[11px] text-muted-foreground">({c.note})</span>}
                  </label>
                ))}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">Email and WhatsApp on the official sender are paid like any message. If the wallet cannot pay, the in-app alert still arrives.</p>
            </div>
          </fieldset>

          {formError && !Object.keys(fields).length && <p className="text-[11px] text-destructive">{formError}</p>}

          {canManage ? (
            <div className="flex flex-wrap justify-end gap-2 border-t border-border pt-3">
              {data.enabled && (
                <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => void save(true)}>
                  Turn off
                </Button>
              )}
              <Button type="submit" size="sm" disabled={!dirty} loading={busy}>
                Save alert
              </Button>
            </div>
          ) : (
            <p className="text-xs text-muted-foreground">Only people who manage billing can change the alert.</p>
          )}
        </form>
      )}
    </Panel>
  );
}
