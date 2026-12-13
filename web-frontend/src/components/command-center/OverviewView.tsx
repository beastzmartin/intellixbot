'use client';

import React from 'react';
import { AlertOctagon, AlertTriangle, ChevronRight, Info } from 'lucide-react';
import { cn } from '@/lib/utils';
import { money, num, SENDER_LABEL, type ChannelHealth, type Overview, type RoutePlan, type ViewId } from '@/lib/api/command-center.api';
import { Empty, Metric, Panel, Restricted, StatusDot, type Tone } from './primitives';

export function OverviewView({ overview, go }: { overview: Overview; go: (v: ViewId, q?: Record<string, string>) => void }) {
  const { financial: f, delivery: d, channels: c, actions } = overview;
  return (
    <div className="grid gap-4 lg:grid-cols-3">
      <div className="space-y-4 lg:col-span-2">
        <Panel title="Financial health" hint="Wallet balances in this workspace's currency. Reserved money is held for sends in progress.">
          {!f ? (
            <Restricted what="Wallet and spend information" />
          ) : (
            <div className="grid grid-cols-2 gap-x-6 gap-y-4 sm:grid-cols-4">
              <Metric label="Spendable now" value={money(f.availableMinor, f.currency)} note={`Total ${money(f.balances.totalMinor, f.currency)} minus ${money(f.reservedMinor, f.currency)} reserved`} />
              <Metric label="Cash" value={money(f.balances.cashMinor, f.currency)} />
              <Metric label="Prepaid credits" value={money(f.balances.prepaidMinor, f.currency)} />
              <Metric label="Promotional credits" value={money(f.balances.promoMinor, f.currency)} note="Spent first" />
              <Metric
                label="Notification spend this month"
                value={money(f.notificationSpend?.monthlyUsedMinor ?? 0, f.currency)}
                note={
                  f.notificationSpend?.monthlyBudgetMinor !== null && f.notificationSpend?.monthlyBudgetMinor !== undefined
                    ? `of ${money(f.notificationSpend.monthlyBudgetMinor, f.currency)} budget`
                    : 'No monthly budget set'
                }
                tone={f.notificationSpend?.paused ? 'warning' : 'default'}
              />
              <Metric
                label="Budget remaining"
                value={f.notificationSpend?.monthlyRemainingMinor === null || f.notificationSpend?.monthlyRemainingMinor === undefined ? 'No limit' : money(f.notificationSpend.monthlyRemainingMinor, f.currency)}
                tone={f.notificationSpend?.monthlyRemainingMinor === 0 ? 'destructive' : 'default'}
              />
              <Metric
                label="Wallet runway"
                value={f.runway.days === null ? 'Not enough data' : `${num(f.runway.days)} days`}
                note={f.runway.basis}
                tone={f.runway.days === null ? 'muted' : f.runway.days < 7 ? 'warning' : 'default'}
              />
              <Metric
                label="Low-balance alert"
                value={f.lowBalanceAlert.enabled ? money(f.lowBalanceAlert.thresholdMinor, f.currency) : 'Off'}
                note={f.lowBalanceAlert.state === 'TRIGGERED' ? 'Balance is at or below this level' : f.lowBalanceAlert.enabled ? 'Armed' : undefined}
                tone={f.lowBalanceAlert.state === 'TRIGGERED' ? 'destructive' : f.lowBalanceAlert.enabled ? 'default' : 'muted'}
              />
            </div>
          )}
          {f && f.allowances.some((a) => a.includedPerMonth !== null) && (
            <div className="mt-4 border-t border-border pt-3">
              <p className="mb-2 text-xs text-muted-foreground">Included in your plan this month</p>
              <div className="grid gap-2 sm:grid-cols-3">
                {f.allowances
                  .filter((a) => a.includedPerMonth !== null)
                  .map((a) => (
                    <Allowance key={a.metric} label={a.channel === 'PUSH' ? 'Push' : a.channel === 'EMAIL' ? 'Email' : 'WhatsApp'} used={a.usedThisMonth} limit={a.includedPerMonth!} />
                  ))}
              </div>
            </div>
          )}
        </Panel>

        <Panel title="Delivery health" hint={d ? `Last ${d.windowDays} days, every channel.` : undefined}>
          {!d ? (
            <Restricted what="Delivery information" />
          ) : d.generated === 0 ? (
            <Empty title="No notifications in the last 30 days" detail="Numbers appear here once the workspace sends notifications." />
          ) : (
            <>
              <div className="grid grid-cols-2 gap-x-6 gap-y-4 sm:grid-cols-4">
                <Metric label="Generated" value={num(d.generated)} />
                <Metric
                  label="Success rate"
                  value={d.successRate ? `${(d.successRate.value * 100).toFixed(1)} %` : '—'}
                  note={d.successRate ? `${num(d.successRate.numerator)} of ${num(d.successRate.denominator)} that reached a final provider outcome` : 'Nothing has reached a provider yet'}
                  tone={d.successRate && d.successRate.value < 0.9 ? 'warning' : 'default'}
                />
                <Metric label="Confirmed delivered" value={num(d.confirmedDelivered)} note="Receipt from the provider" />
                <Metric label="Accepted by provider" value={num(d.providerAccepted)} note="Handed over; no receipt yet" />
                <Metric label="Failed" value={num(d.failed)} tone={d.failed ? 'destructive' : 'default'} />
                <Metric label="Suppressed" value={num(d.suppressed)} note="By policy, preference, quota or billing" />
                <Metric label="Retried" value={num(d.retried)} />
                <Metric label="Queued" value={num(d.queued)} />
              </div>
              {d.externalTraffic.official + d.externalTraffic.workspaceOwned > 0 && (
                <div className="mt-4 border-t border-border pt-3">
                  <p className="mb-1.5 text-xs text-muted-foreground">Email and WhatsApp handed over, by sender</p>
                  <SplitBar a={d.externalTraffic.workspaceOwned} b={d.externalTraffic.official} aLabel="Your accounts" bLabel="Intellix.Bot official" />
                </div>
              )}
            </>
          )}
        </Panel>
      </div>

      <div className="space-y-4">
        <Panel title="Action center" hint="Most urgent first">
          {actions.length === 0 ? (
            <p className="text-xs text-muted-foreground">Nothing needs your attention right now.</p>
          ) : (
            <ul className="-my-1 divide-y divide-border">
              {actions.map((a) => (
                <li key={a.code}>
                  <button type="button" onClick={() => go(a.view, a.query)} className="group flex w-full items-start gap-2.5 py-2.5 text-left">
                    <SeverityIcon severity={a.severity} />
                    <span className="min-w-0 flex-1">
                      <span className="block text-[13px] font-medium text-foreground">{a.title}</span>
                      <span className="block text-xs text-muted-foreground">{a.detail}</span>
                    </span>
                    <ChevronRight className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground group-hover:text-foreground" aria-hidden />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Panel>

        <Panel title="Channel health" action={c ? <button type="button" className="text-xs text-primary hover:underline" onClick={() => go('channels')}>Manage</button> : undefined}>
          {!c ? <Restricted what="Channel status" /> : <ChannelList c={c} />}
        </Panel>
      </div>
    </div>
  );
}

function SeverityIcon({ severity }: { severity: 'critical' | 'warning' | 'info' }) {
  if (severity === 'critical') return <AlertOctagon className="mt-0.5 h-4 w-4 shrink-0 text-destructive" aria-label="Critical" />;
  if (severity === 'warning') return <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-label="Warning" />;
  return <Info className="mt-0.5 h-4 w-4 shrink-0 text-info" aria-label="Information" />;
}

function Allowance({ label, used, limit }: { label: string; used: number; limit: number }) {
  const pct = limit > 0 ? Math.min(100, Math.round((used / limit) * 100)) : 100;
  return (
    <div>
      <div className="flex justify-between text-xs">
        <span className="text-foreground">{label}</span>
        <span className="tabular-nums text-muted-foreground">
          {num(used)} / {num(limit)}
        </span>
      </div>
      <div className="mt-1 h-1.5 rounded-full bg-muted" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label={`${label} allowance used`}>
        <div className={cn('h-full rounded-full', pct >= 100 ? 'bg-destructive' : pct >= 80 ? 'bg-warning' : 'bg-primary')} style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

function SplitBar({ a, b, aLabel, bLabel }: { a: number; b: number; aLabel: string; bLabel: string }) {
  const total = a + b;
  const pa = total ? Math.round((a / total) * 100) : 0;
  return (
    <div>
      <div className="flex h-2 overflow-hidden rounded-full bg-muted" aria-hidden>
        <div className="bg-primary" style={{ width: `${pa}%` }} />
        <div className="bg-muted-foreground/50" style={{ width: `${100 - pa}%` }} />
      </div>
      <div className="mt-1.5 flex flex-wrap gap-x-4 text-xs text-muted-foreground">
        <span>
          <span className="mr-1 inline-block h-2 w-2 rounded-full bg-primary align-middle" aria-hidden />
          {aLabel}: <span className="tabular-nums text-foreground">{num(a)}</span>
        </span>
        <span>
          <span className="mr-1 inline-block h-2 w-2 rounded-full bg-muted-foreground/50 align-middle" aria-hidden />
          {bLabel}: <span className="tabular-nums text-foreground">{num(b)}</span>
        </span>
      </div>
    </div>
  );
}

function routeTone(r: RoutePlan | null): { tone: Tone; label: string } {
  if (!r) return { tone: 'off', label: 'Unknown' };
  if (r.primary === 'NONE') return { tone: 'bad', label: 'No sender available' };
  return { tone: 'ok', label: SENDER_LABEL[r.mode] };
}

/** Health is what was observed (status, errors, webhook calls), never just "credentials exist". */
export function ChannelList({ c }: { c: ChannelHealth }) {
  const wa = c.whatsapp.workspace;
  const waTone: { tone: Tone; label: string } = !wa
    ? { tone: 'off', label: 'Not connected' }
    : wa.status === 'CONNECTED'
    ? wa.webhook.state === 'ERROR'
      ? { tone: 'warn', label: 'Connected, webhook failing' }
      : { tone: 'ok', label: 'Connected' }
    : { tone: wa.status === 'ERROR' || wa.status === 'NEEDS_REAUTH' ? 'bad' : 'warn', label: wa.status === 'NEEDS_REAUTH' ? 'Needs new token' : wa.status.charAt(0) + wa.status.slice(1).toLowerCase() };
  const smtp = c.email.workspace;
  const rows: Array<{ name: string; detail: React.ReactNode }> = [
    { name: 'WhatsApp sender', detail: <StatusDot {...routeTone(c.whatsapp.route)} /> },
    {
      name: 'Intellix.Bot official WhatsApp',
      detail: <StatusDot tone={c.whatsapp.official.emergencyStopped ? 'bad' : c.whatsapp.official.enabled && c.whatsapp.official.configured ? 'ok' : 'off'} label={c.whatsapp.official.emergencyStopped ? 'Stopped by platform' : c.whatsapp.official.enabled && c.whatsapp.official.configured ? 'Available' : 'Unavailable'} />,
    },
    { name: 'Your WhatsApp Cloud API', detail: <StatusDot {...waTone} /> },
    { name: 'Email sender', detail: <StatusDot {...routeTone(c.email.route)} /> },
    {
      name: 'Intellix.Bot official email',
      detail: <StatusDot tone={c.email.official.emergencyStopped ? 'bad' : c.email.official.enabled ? 'ok' : 'off'} label={c.email.official.emergencyStopped ? 'Stopped by platform' : c.email.official.enabled ? 'Available' : 'Unavailable'} />,
    },
    {
      name: 'Your SMTP server',
      detail: <StatusDot tone={!smtp ? 'off' : smtp.status === 'CONNECTED' ? 'ok' : smtp.status === 'ERROR' ? 'bad' : 'warn'} label={!smtp ? 'Not connected' : smtp.status.charAt(0) + smtp.status.slice(1).toLowerCase()} />,
    },
    { name: 'Web push', detail: <StatusDot tone={c.webPush.enabled && c.webPush.configured ? 'ok' : 'off'} label={c.webPush.enabled && c.webPush.configured ? 'Available' : 'Not set up'} /> },
    { name: 'Mobile push', detail: <StatusDot tone={c.mobilePush.enabled && c.mobilePush.configured ? 'ok' : 'off'} label={c.mobilePush.enabled && c.mobilePush.configured ? 'Available' : 'Not set up'} /> },
    { name: 'In-app', detail: <StatusDot tone={c.inApp.enabled ? 'ok' : 'off'} label={c.inApp.enabled ? 'On' : 'Off'} /> },
  ];
  return (
    <dl className="-my-1 divide-y divide-border">
      {rows.map((r) => (
        <div key={r.name} className="flex items-center justify-between gap-3 py-2">
          <dt className="text-xs text-muted-foreground">{r.name}</dt>
          <dd className="text-right">{r.detail}</dd>
        </div>
      ))}
    </dl>
  );
}
