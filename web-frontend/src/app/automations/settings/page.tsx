'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Skeleton } from '@/components/ui/Skeleton';
import { automationStudioApi } from '@/lib/api/automation-studio.api';
import { ApiError } from '@/lib/api/errors';
import type { WorkspaceControls } from '@/lib/automations/governance';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';

const INPUT =
  'h-8 w-full rounded-lg border border-input-border bg-input px-2.5 text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-ring disabled:opacity-60';
const CHANNELS = ['IN_APP', 'EMAIL', 'WHATSAPP', 'MOBILE_PUSH', 'WEB_PUSH'];
const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const numOrNull = (s: string) => (s.trim() === '' ? null : Math.max(0, Math.floor(Number(s))));
const str = (v: unknown) => (v === null || v === undefined ? '' : String(v));

/** Workspace automation controls. The server enforces them for the app, the API and the worker. */
export default function AutomationSettingsPage() {
  const { activeWorkspaceId } = useWorkspace();
  const [c, setC] = useState<WorkspaceControls | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState<Record<string, string>>({});
  const [channels, setChannels] = useState<string[] | null>(null);
  const [spend, setSpend] = useState<Record<string, string>>({});

  const load = useCallback(async () => {
    if (!activeWorkspaceId) return;
    setError(null);
    try {
      const v = await automationStudioApi.controls(activeWorkspaceId);
      setC(v);
      const s = v.settings as Record<string, unknown>;
      setForm({
        aiStepsPerDay: str(s.aiStepsPerDay),
        messageStepsPerDay: str(s.messageStepsPerDay),
        maxActiveRules: str(s.maxActiveRules),
        lowBalanceBehavior: str(s.lowBalanceBehavior),
        publishRoles: ((s.publishAccess as { roleKeys?: string[] } | null)?.roleKeys ?? []).join(', '),
        templatesEnabled: s.templatesEnabled === false ? 'false' : 'true',
      });
      setChannels((s.allowedChannels as string[] | null | undefined) ?? null);
      if (v.spending)
        setSpend({
          monthlyBudgetMinor: str(v.spending.monthlyBudgetMinor),
          dailyLimitMinor: str(v.spending.dailyLimitMinor),
          maxPerRunMinor: str(v.spending.maxPerRunMinor),
          warnAtPercents: v.spending.warnAtPercents.join(', '),
        });
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Controls could not be loaded.');
    }
  }, [activeWorkspaceId]);
  useEffect(() => void load(), [load]);

  const save = async (body: Record<string, unknown>, ok: string) => {
    if (!activeWorkspaceId || !c) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      setC(await automationStudioApi.updateControls(activeWorkspaceId, { expectedRevision: c.revision, ...body }));
      setNotice(ok);
      await load();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'That did not save.');
    } finally {
      setBusy(false);
    }
  };
  const saveSettings = () => {
    const roles = form.publishRoles.split(',').map((x) => x.trim()).filter(Boolean);
    const settings: Record<string, unknown> = {
      ...(c?.settings ?? {}),
      aiStepsPerDay: numOrNull(form.aiStepsPerDay),
      messageStepsPerDay: numOrNull(form.messageStepsPerDay),
      maxActiveRules: numOrNull(form.maxActiveRules),
      lowBalanceBehavior: form.lowBalanceBehavior || null,
      allowedChannels: channels,
      templatesEnabled: form.templatesEnabled !== 'false',
      publishAccess: roles.length ? { roleKeys: roles, userIds: [], departmentIds: [] } : null,
    };
    return save({ settings }, 'Controls saved.');
  };
  const saveSpending = () =>
    save(
      {
        spending: {
          monthlyBudgetMinor: numOrNull(spend.monthlyBudgetMinor),
          dailyLimitMinor: numOrNull(spend.dailyLimitMinor),
          maxPerRunMinor: numOrNull(spend.maxPerRunMinor),
          warnAtPercents: spend.warnAtPercents.split(',').map((x) => Number(x.trim())).filter((n) => Number.isInteger(n) && n > 0),
        },
      },
      'Spending limits saved.',
    );

  if (!c) return error ? <p role="alert" className="text-sm text-destructive">{error}</p> : <Skeleton className="h-64 rounded-xl" />;
  const manage = c.permissions.canManage;
  const pause = c.executionPause;
  return (
    <div className="max-w-3xl space-y-6">
      <div className="border-b border-border pb-4">
        <Link href="/automations" className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground">
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" /> Automations
        </Link>
        <h1 className="mt-1 text-lg text-foreground">Automation settings</h1>
      </div>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      {notice && <p role="status" className="text-sm text-success">{notice}</p>}

      <section className="space-y-2 rounded-xl border border-border p-4">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h2 className="text-sm text-foreground">Emergency pause</h2>
            <p className="text-xs text-muted-foreground">
              Stops new steps from starting. Steps already talking to a provider finish; waiting steps keep waiting; charges already made keep settling.
            </p>
          </div>
          {pause.paused ? <Badge variant="warning">Paused{pause.by === 'PLATFORM' ? ' by the platform' : ''}</Badge> : <Badge variant="success">Running</Badge>}
        </div>
        {pause.reason && <p className="text-xs text-muted-foreground">Reason: {pause.reason}</p>}
        {manage && (
          <Button
            size="sm"
            variant={pause.paused ? 'outline' : 'destructive'}
            disabled={busy || (pause.paused && !pause.canLift)}
            onClick={() => save(pause.paused ? { executionPaused: false } : { executionPaused: true, executionPausedReason: 'Paused from settings' }, pause.paused ? 'Automations resumed.' : 'Automations paused.')}
          >
            {pause.paused ? 'Resume automations' : 'Pause all automations'}
          </Button>
        )}
      </section>

      <section className="space-y-3 rounded-xl border border-border p-4">
        <h2 className="text-sm text-foreground">Limits and access</h2>
        <div className="grid gap-3 sm:grid-cols-3">
          {[
            ['aiStepsPerDay', 'AI steps per day'],
            ['messageStepsPerDay', 'Messages per day'],
            ['maxActiveRules', 'Active automations'],
          ].map(([k, l]) => (
            <label key={k} className="text-xs text-muted-foreground">
              {l}
              <input className={INPUT} inputMode="numeric" value={form[k] ?? ''} disabled={!manage} placeholder="No limit" onChange={(e) => setForm((f) => ({ ...f, [k]: e.target.value }))} />
              {c.effective.limitedBy[k] && c.effective.limitedBy[k] !== 'WORKSPACE' && <span className="text-[11px]">Platform limit applies</span>}
            </label>
          ))}
        </div>
        <fieldset disabled={!manage}>
          <legend className="text-xs text-muted-foreground">Channels automations may use</legend>
          <div className="mt-1 flex flex-wrap gap-3">
            {CHANNELS.map((ch) => (
              <label key={ch} className="inline-flex items-center gap-1.5 text-xs text-foreground">
                <input
                  type="checkbox"
                  checked={channels === null || channels.includes(ch)}
                  onChange={(e) => setChannels((cur) => {
                    const base = cur ?? CHANNELS;
                    const next = e.target.checked ? Array.from(new Set([...base, ch])) : base.filter((x) => x !== ch);
                    return next.length === CHANNELS.length ? null : next;
                  })}
                />
                {ch.replace('_', ' ').toLowerCase()}
              </label>
            ))}
          </div>
        </fieldset>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="text-xs text-muted-foreground">
            When a paid step lacks funds (if the automation does not say)
            <select className={INPUT} disabled={!manage} value={form.lowBalanceBehavior ?? ''} onChange={(e) => setForm((f) => ({ ...f, lowBalanceBehavior: e.target.value }))}>
              <option value="">Pause the run (default)</option>
              <option value="BLOCK">Fail the run</option>
              <option value="FALLBACK">Take the fallback path</option>
              <option value="SKIP">Skip optional steps</option>
            </select>
          </label>
          <label className="text-xs text-muted-foreground">
            Only these roles may publish (role keys)
            <input className={INPUT} disabled={!manage} value={form.publishRoles ?? ''} placeholder="Anyone who can manage automations" onChange={(e) => setForm((f) => ({ ...f, publishRoles: e.target.value }))} />
          </label>
        </div>
        <label className="inline-flex items-center gap-1.5 text-xs text-foreground">
          <input type="checkbox" disabled={!manage} checked={form.templatesEnabled !== 'false'} onChange={(e) => setForm((f) => ({ ...f, templatesEnabled: String(e.target.checked) }))} />
          Show platform templates
        </label>
        {manage && (
          <div>
            <Button size="sm" onClick={saveSettings} loading={busy} disabled={busy}>Save</Button>
          </div>
        )}
      </section>

      <section className="space-y-2 rounded-xl border border-border p-4">
        <h2 className="text-sm text-foreground">Business hours</h2>
        <p className="text-xs text-muted-foreground">
          {c.businessCalendar.workingDays.map((d) => DAYS[d - 1]).join(', ')} · {c.businessCalendar.start}–{c.businessCalendar.end} ({c.businessCalendar.timezone}) · {c.businessCalendar.holidays.length} holidays
        </p>
        <Link className="text-xs underline" href="/settings">Change in workspace settings</Link>
      </section>

      <section className="space-y-3 rounded-xl border border-border p-4">
        <h2 className="text-sm text-foreground">Spending</h2>
        {!c.spending ? (
          <p className="text-xs text-muted-foreground">You need billing access to see automation spending.</p>
        ) : (
          <>
            {c.spending.platformSpendPaused && <p className="text-xs text-warning">The platform has paused automation spending. Free steps keep running.</p>}
            <div className="grid gap-3 sm:grid-cols-2">
              {[
                ['monthlyBudgetMinor', 'Monthly budget (minor units)'],
                ['dailyLimitMinor', 'Daily limit (UTC day)'],
                ['maxPerRunMinor', 'Most one run may spend'],
                ['warnAtPercents', 'Alert at % of budget (e.g. 50, 80)'],
              ].map(([k, l]) => (
                <label key={k} className="text-xs text-muted-foreground">
                  {l}
                  <input className={INPUT} disabled={!c.permissions.canManageSpending} value={spend[k] ?? ''} placeholder="No limit" onChange={(e) => setSpend((s) => ({ ...s, [k]: e.target.value }))} />
                </label>
              ))}
            </div>
            {c.permissions.canManageSpending && (
              <div className="flex flex-wrap gap-2">
                <Button size="sm" onClick={saveSpending} loading={busy} disabled={busy}>Save limits</Button>
                <Button size="sm" variant="outline" disabled={busy} onClick={() => save({ spending: { paused: !c.spending!.paused } }, c.spending!.paused ? 'Spending resumed.' : 'Spending paused.')}>
                  {c.spending.paused ? 'Resume spending' : 'Pause spending'}
                </Button>
                <Link className="inline-flex h-8 items-center text-xs underline" href="/billing">Billing and credits</Link>
              </div>
            )}
          </>
        )}
      </section>
    </div>
  );
}
