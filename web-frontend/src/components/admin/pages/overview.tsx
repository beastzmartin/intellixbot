'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { bytes, label, money, moneyMap, num, when } from '@/lib/admin/format';
import { adminSend, Bars, Choice, Columns, Facts, LoadState, PageHeader, Panel, Stat, Status, useAdmin } from '../kit';
import { useAdminAccess } from '@/components/admin/AdminShell';

const percent = (v: number | null) => (v === null ? 'No paid customers yet' : `${(v * 100).toFixed(1)}%`);

export function DashboardPage() {
  const { data: d, error, loading, reload } = useAdmin<any>('/overview');
  const { data: t } = useAdmin<any>('/trends?limit=12');
  const { data: h } = useAdmin<any>('/health');
  return (
    <>
      <PageHeader title="Dashboard" hint={d ? `Counted from platform records at ${when(d.generatedAt)}.` : undefined} />
      <LoadState error={error} loading={loading} has={Boolean(d)} onRetry={reload}>
        {d && (
          <div className="space-y-6">
            <section className="rounded-2xl border border-border bg-surface px-5 py-3" aria-label="Revenue">
              <dl className="grid grid-cols-2 gap-x-6 md:grid-cols-4">
                <Stat name="Monthly recurring revenue" value={moneyMap(d.revenue.mrr)} title={d.definitions.mrr} />
                <Stat name="Annual recurring revenue" value={moneyMap(d.revenue.arr)} title={d.definitions.arr} />
                <Stat name="Collected" value={moneyMap(d.revenue.collected)} title={d.definitions.collected} />
                <Stat name="Outstanding invoices" value={moneyMap(d.revenue.outstanding)} note={`${num(d.revenue.outstandingCount)} open`} title={d.definitions.outstanding} />
                <Stat name="Failed payments, 30 days" value={num(d.revenue.failedPayments30d)} />
                <Stat name="Subscription churn, 30 days" value={percent(d.revenue.churn)} title={d.definitions.churn} />
                <Stat name="Customer retention, 30 days" value={percent(d.revenue.retention)} title={d.definitions.retention} />
                <Stat name="Expiring within 14 days" value={num(d.subscriptions.expiringSoon)} />
              </dl>
            </section>
            <div className="grid gap-6 lg:grid-cols-2">
              <Panel title="Accounts">
                <dl className="grid grid-cols-2 gap-x-6 sm:grid-cols-3">
                  <Stat name="Registered users" value={num(d.users.total)} />
                  <Stat name="Active users, 30 days" value={num(d.users.active)} title={d.definitions.activeUsers} />
                  <Stat name="New, 30 days" value={num(d.users.new30d)} title={d.definitions.newUsers} />
                  <Stat name="Workspaces" value={num(d.workspaces.total)} />
                  <Stat name="Active workspaces" value={num(d.workspaces.active)} />
                  <Stat name="Personal workspaces" value={num(d.workspaces.personal)} />
                </dl>
              </Panel>
              <Panel title="Subscriptions and operations">
                <dl className="grid grid-cols-2 gap-x-6 sm:grid-cols-3">
                  <Stat name="Paid" value={num(d.workspaces.paid)} />
                  <Stat name="Trial" value={num(d.workspaces.trial)} />
                  <Stat name="Free or complimentary" value={num(d.workspaces.free)} />
                  <Stat name="Suspended workspaces" value={num(d.workspaces.suspended)} />
                  <Stat name="Cancelled" value={num(d.subscriptions.cancelled)} />
                  <Stat name="Open support tickets" value={num(d.support.open)} />
                  <Stat name="WhatsApp, 30 days" value={num(d.usage.whatsapp30d)} />
                  <Stat name="Storage used" value={bytes(d.usage.storageBytes)} />
                  <Stat name="Failed jobs" value={num(d.jobs.failed)} />
                </dl>
              </Panel>
            </div>
            {h && (
              <Panel title="System health" actions={<Link href="/super-admin/health" className="text-sm text-primary hover:underline">Details</Link>}>
                <div className="flex flex-wrap gap-x-8 gap-y-2 text-sm">
                  {[['Application', h.application.status], ['Database', h.database.status], ['Redis', h.redis.status]].map(([n, v]) => (
                    <span key={n} className="inline-flex items-center gap-2">
                      {n} <Status value={v} />
                    </span>
                  ))}
                </div>
              </Panel>
            )}
            {t && (
              <div className="grid gap-6 lg:grid-cols-2">
                <Panel title="New users"><Columns labels={t.labels} series={[{ name: 'Users', values: t.users }]} /></Panel>
                <Panel title="New workspaces"><Columns labels={t.labels} series={[{ name: 'Workspaces', values: t.workspaces }]} /></Panel>
                <RevenueCharts t={t} />
                <Panel title="Workspaces by plan"><Bars items={t.plans.map((p: any) => ({ name: p.name, value: p.count }))} /></Panel>
              </div>
            )}
          </div>
        )}
      </LoadState>
    </>
  );
}

/** One chart per currency: amounts in different currencies never share an axis. */
function RevenueCharts({ t }: { t: any }) {
  const entries = Object.entries(t.revenue as Record<string, number[]>);
  if (!entries.length) return <Panel title="Revenue collected"><Columns labels={t.labels} series={[{ name: 'Revenue', values: t.labels.map(() => 0) }]} /></Panel>;
  return (
    <>
      {entries.map(([c, values]) => (
        <Panel key={c} title={entries.length > 1 ? `Revenue collected (${c})` : 'Revenue collected'}>
          <Columns labels={t.labels} series={[{ name: 'Revenue', values }]} format={(n) => money(n, c)} />
        </Panel>
      ))}
    </>
  );
}

export function AnalyticsPage() {
  const [months, setMonths] = useState('12');
  const { data: t, error, loading, reload } = useAdmin<any>(`/trends?limit=${months}`);
  const pick = (...keys: string[]) => keys.filter((k) => t.planChanges[k]).map((k) => ({ name: label(k), values: t.planChanges[k] as number[] }));
  return (
    <>
      <PageHeader title="Analytics" hint="Monthly totals in UTC, from stored records." actions={<div className="w-40"><Choice name="Period" value={months} onChange={setMonths} options={[['6', '6 months'], ['12', '12 months'], ['24', '24 months']]} /></div>} />
      <LoadState error={error} loading={loading} has={Boolean(t)} onRetry={reload}>
        {t && (
          <div className="grid gap-6 lg:grid-cols-2">
            <Panel title="User growth"><Columns labels={t.labels} series={[{ name: 'Users', values: t.users }]} /></Panel>
            <Panel title="Workspace growth"><Columns labels={t.labels} series={[{ name: 'Workspaces', values: t.workspaces }]} /></Panel>
            <RevenueCharts t={t} />
            <Panel title="Customer acquisition" hint="New billing customers"><Columns labels={t.labels} series={[{ name: 'Customers', values: t.customers }]} /></Panel>
            <Panel title="Customer activity" hint="People who signed in"><Columns labels={t.labels} series={[{ name: 'People', values: t.signIns }]} /></Panel>
            <Panel title="Plan upgrades and downgrades"><Columns labels={t.labels} series={pick('UPGRADED', 'PLAN_CHANGED', 'DOWNGRADED')} /></Panel>
            <Panel title="Trials and losses"><Columns labels={t.labels} series={pick('TRIAL_STARTED', 'CANCELLED', 'EXPIRED')} /></Panel>
            <Panel title="Subscription distribution"><Bars items={t.plans.map((p: any) => ({ name: p.name, value: p.count }))} /></Panel>
            {Object.entries(t.usage as Record<string, number[]>).map(([k, values]) => (
              <Panel key={k} title={`Feature usage: ${label(k).toLowerCase()}`}><Columns labels={t.labels} series={[{ name: label(k), values }]} /></Panel>
            ))}
          </div>
        )}
      </LoadState>
    </>
  );
}

export function HealthPage() {
  const { data: h, error, loading, reload } = useAdmin<any>('/health');
  const counts = (o: Record<string, number> | undefined) => {
    const e = Object.entries(o || {}).filter(([, v]) => typeof v === 'number');
    return e.length ? e.map(([k, v]) => `${label(k)} ${num(v)}`).join(' · ') : 'No activity';
  };
  return (
    <>
      <PageHeader title="System Health" hint="Live checks and the last 24 hours of operational records." />
      <LoadState error={error} loading={loading} has={Boolean(h)} onRetry={reload}>
        {h && (
          <div className="grid gap-6 lg:grid-cols-2">
            <Panel title="Core services">
              <Facts
                items={[
                  ['Application', <Status key="a" value={h.application.status} />],
                  ['Uptime', `${Math.floor(h.application.uptimeSeconds / 3600)} h ${Math.floor((h.application.uptimeSeconds % 3600) / 60)} min`],
                  ['Database', <span key="d"><Status value={h.database.status} /> {h.database.latencyMs} ms · {bytes(h.database.sizeBytes)}</span>],
                  ['Redis', <span key="r"><Status value={h.redis.status} /> {h.redis.note}</span>],
                  ['Memory', bytes(h.application.memoryBytes)],
                  ['Environment', `${h.application.environment} · Node ${h.application.node}`],
                ]}
              />
            </Panel>
            <Panel title="Storage and backup">
              <Facts
                items={[
                  ['Attachments', bytes(h.storage.attachmentBytes)],
                  ['Server disk free', h.storage.disk ? `${bytes(h.storage.disk.freeBytes)} of ${bytes(h.storage.disk.totalBytes)}` : 'Not available'],
                  ['Last recorded backup', h.backup.lastRecordedAt ? when(h.backup.lastRecordedAt) : h.backup.note],
                  ...(h.backup.configured
                    ? ([
                        ['Backup state', h.backup.state === 'OK' ? 'OK' : <span key="bs" className="font-medium text-destructive">{label(h.backup.state)}</span>],
                        ['Last backup run', h.backup.lastRun ? `${label(h.backup.lastRun.kind)} · ${label(h.backup.lastRun.status)} · ${when(h.backup.lastRun.finishedAt)}${h.backup.lastRun.sizeBytes ? ` · ${bytes(h.backup.lastRun.sizeBytes)}` : ''}` : 'None yet'],
                        ['Restore drill', h.backup.lastRestoreDrill ? `${label(h.backup.lastRestoreDrill.status)} · ${when(h.backup.lastRestoreDrill.at)}` : 'Not run yet'],
                        ['Schedule', h.backup.schedule],
                      ] as Array<[string, React.ReactNode]>)
                    : []),
                ]}
              />
              {h.backup.problems?.length > 0 && (
                <ul className="mt-3 list-disc space-y-1 pl-5 text-xs text-destructive" role="alert">
                  {h.backup.problems.map((p: string) => (
                    <li key={p}>{p}</li>
                  ))}
                </ul>
              )}
            </Panel>
            <Panel title="Messaging">
              <Facts
                items={[
                  ['WhatsApp', h.whatsapp.configured ? 'Configured' : 'Not configured'],
                  ['WhatsApp, 24 h', counts(h.whatsapp.last24h)],
                  ['Email', h.email.configured ? 'Configured' : 'Not configured'],
                  ['Email, 24 h', counts(h.email.last24h)],
                ]}
              />
            </Panel>
            <Panel title="Payments">
              <Facts items={[...h.payments.providers.map((p: any) => [label(p.provider), p.configured ? 'Configured' : 'Not configured'] as [string, string]), ['Webhooks, 24 h', counts(h.payments.webhooks24h)]]} />
            </Panel>
            <Panel title="Background work" className="lg:col-span-2" actions={<Link href="/super-admin/jobs" className="text-sm text-primary hover:underline">Failed jobs</Link>}>
              <Facts
                items={[
                  ['Event queue', counts(h.outbox)],
                  ['Oldest waiting event', h.outbox.oldestPendingAt ? when(h.outbox.oldestPendingAt) : 'None waiting'],
                  ['Reminders', counts(h.reminders)],
                  ['Scheduled reports, 24 h', counts(h.reports24h)],
                ]}
              />
            </Panel>
            <DataRetentionPanel />
          </div>
        )}
      </LoadState>
    </>
  );
}

/** Platform data retention (DEC-344): mode switch, notification cleanup and recent runs across workspaces. */
function DataRetentionPanel() {
  const { can } = useAdminAccess();
  const { data: r, reload } = useAdmin<any>('/data-retention');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  if (!r) return null;
  const switchMode = async () => {
    const next = r.mode === 'APPLY' ? 'REPORT' : 'APPLY';
    const reason = window.prompt(
      next === 'APPLY'
        ? 'Switch to APPLY: data older than the retention period will be exported to workspace admins and deleted 14 days later. Reason (recorded in the audit log):'
        : 'Switch back to REPORT-only (nothing is exported or deleted). Reason:',
    );
    if (!reason || reason.trim().length < 5) return;
    setBusy(true);
    setMessage(null);
    try {
      await adminSend('PUT', '/data-retention/mode', { mode: next, reason: reason.trim() });
      setMessage(`Retention mode is now ${next}.`);
      reload();
    } catch (e: any) {
      setMessage(e?.detail || e?.message || 'Could not change the mode.');
    } finally {
      setBusy(false);
    }
  };
  const retry = async (id: string) => {
    setBusy(true);
    try {
      await adminSend('POST', `/data-retention/runs/${id}/retry-export`, {});
      reload();
    } catch (e: any) {
      setMessage(e?.detail || e?.message || 'Retry failed.');
    } finally {
      setBusy(false);
    }
  };
  const runs: any[] = r.runs || [];
  const cleanup = r.notificationCleanup;
  return (
    <Panel
      title="Data retention"
      hint="Monthly per workspace: export to admins, delete 14 days later; completed tasks are only archived."
      className="lg:col-span-2"
      actions={
        can('settings.manage') ? (
          <button type="button" disabled={busy} onClick={switchMode} className="text-sm text-primary hover:underline disabled:opacity-50">
            {r.mode === 'APPLY' ? 'Switch to report-only' : 'Switch to apply'}
          </button>
        ) : undefined
      }
    >
      {message && (
        <p role="status" className="mb-3 text-sm">
          {message}
        </p>
      )}
      <Facts
        items={[
          ['Mode', r.mode === 'APPLY' ? <span key="m" className="font-medium text-destructive">Apply (exports and deletes)</span> : 'Report only'],
          ['Failed exports', num(r.failedExports)],
          [
            'Notification cleanup',
            cleanup
              ? `${label(cleanup.mode)} · ${when(cleanup.at)} · due ${num(cleanup.due.notifications + cleanup.due.deliveries + cleanup.due.outbox)} · deleted ${num(cleanup.deleted.notifications + cleanup.deleted.deliveries + cleanup.deleted.outbox)}`
              : 'Not run yet',
          ],
        ]}
      />
      {runs.length > 0 && (
        <div className="mt-4 overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="text-xs text-muted-foreground">
              <tr>
                <th className="py-1 pr-3 font-medium">Workspace</th>
                <th className="py-1 pr-3 font-medium">Month</th>
                <th className="py-1 pr-3 font-medium">Status</th>
                <th className="py-1 pr-3 font-medium">Items</th>
                <th className="py-1 font-medium" />
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {runs.slice(0, 25).map((run) => (
                <tr key={run.id}>
                  <td className="py-1 pr-3">{run.workspaceName || run.workspaceId}</td>
                  <td className="py-1 pr-3 tabular-nums">{run.cycleKey}</td>
                  <td className="py-1 pr-3">{label(run.status)}{run.error ? ` — ${run.error}` : ''}</td>
                  <td className="py-1 pr-3 text-muted-foreground">
                    {(run.items || [])
                      .filter((i: any) => (i.deleted ?? i.archived ?? i.due) > 0)
                      .map((i: any) => `${label(i.category)} ${num(i.deleted ?? i.archived ?? i.due)}`)
                      .join(' · ') || '—'}
                  </td>
                  <td className="py-1 text-right">
                    {run.status === 'EXPORT_FAILED' && can('settings.manage') && (
                      <button type="button" disabled={busy} onClick={() => retry(run.id)} className="text-primary hover:underline">
                        Retry export
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
  );
}
