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
  const { can } = useAdminAccess();
  const { data: h, error, loading, reload } = useAdmin<any>('/health', { live: 30_000 });
  const [busy, setBusy] = useState(false);
  const [opMsg, setOpMsg] = useState<string | null>(null);
  const counts = (o: Record<string, number> | undefined) => {
    const e = Object.entries(o || {}).filter(([, v]) => typeof v === 'number');
    return e.length ? e.map(([k, v]) => `${label(k)} ${num(v)}`).join(' · ') : 'No activity';
  };
  const triggerRecoverStale = async () => {
    const reason = window.prompt('Release expired background worker locks so stalled jobs retry. Reason (min 5 chars):');
    if (!reason || reason.trim().length < 5) return;
    setBusy(true);
    setOpMsg(null);
    try {
      const res = await adminSend<any>('POST', '/health/recover-stale-jobs', { reason: reason.trim() });
      setOpMsg(`Recovered ${num(res.total)} stale claim(s).`);
      reload();
    } catch (e: any) {
      setOpMsg(e?.detail || e?.message || 'Recovery action failed.');
    } finally {
      setBusy(false);
    }
  };
  const triggerBackupCheck = async () => {
    setBusy(true);
    setOpMsg(null);
    try {
      const res = await adminSend<any>('POST', '/health/check-backups', {});
      setOpMsg(`Backup check completed: ${label(res.state)}${res.alerted ? ' (alert sent)' : ''}.`);
      reload();
    } catch (e: any) {
      setOpMsg(e?.detail || e?.message || 'Backup check failed.');
    } finally {
      setBusy(false);
    }
  };
  const workerEntries = Object.entries((h?.workers || {}) as Record<string, any>);
  const alerts: Array<any> = h?.alerts || [];
  return (
    <>
      <PageHeader
        title="System Health"
        hint="Live infrastructure checks, PostgreSQL pool telemetry, Redis memory, worker leases, and backup DR verification."
        actions={
          <div className="flex flex-wrap gap-2">
            {can('health.read') && (
              <button
                type="button"
                disabled={busy}
                onClick={triggerBackupCheck}
                className="rounded-lg border border-border bg-surface px-3 py-1.5 text-xs font-medium hover:bg-muted disabled:opacity-50"
              >
                Verify backups
              </button>
            )}
            {can('jobs.manage') && (
              <button
                type="button"
                disabled={busy}
                onClick={triggerRecoverStale}
                className="rounded-lg border border-border bg-surface px-3 py-1.5 text-xs font-medium hover:bg-muted disabled:opacity-50"
              >
                Recover stale jobs
              </button>
            )}
          </div>
        }
      />
      <LoadState error={error} loading={loading} has={Boolean(h)} onRetry={reload}>
        {h && (
          <div className="grid gap-6 lg:grid-cols-2">
            {opMsg && (
              <p role="status" className="lg:col-span-2 rounded-xl border border-border bg-surface px-4 py-2 text-sm">
                {opMsg}
              </p>
            )}
            {alerts.length > 0 && (
              <Panel title={`Operational alerts (${num(alerts.length)})`} className="lg:col-span-2">
                <ul className="space-y-2 text-sm" role="alert">
                  {alerts.map((al) => (
                    <li key={al.code} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border px-3 py-2">
                      <span>
                        <Status value={al.severity === 'CRITICAL' ? 'FAILED' : 'DEGRADED'} />{' '}
                        <span className="ml-2 font-medium">{label(al.component)}:</span> {al.message}
                      </span>
                      {al.recoverable === 'RECOVER_STALE_CLAIMS' && can('jobs.manage') && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={triggerRecoverStale}
                          className="text-xs font-medium text-primary hover:underline"
                        >
                          Recover locks
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
              </Panel>
            )}
            <Panel title="Core services & PostgreSQL">
              <Facts
                items={[
                  ['Overall state', <Status key="ov" value={h.status || h.application?.state || h.application?.status} />],
                  ['Release', `${h.application?.version || h.release?.version || '—'}${h.application?.commitSha ? ` (${String(h.application.commitSha).slice(0, 7)})` : ''} · ${h.application?.releaseStage || h.release?.releaseStage || '—'}`],
                  ['Uptime', `${Math.floor(h.application.uptimeSeconds / 3600)} h ${Math.floor((h.application.uptimeSeconds % 3600) / 60)} min`],
                  ['Database', <span key="d"><Status value={h.database.state || h.database.status} /> {h.database.latencyMs !== null && h.database.latencyMs !== undefined ? `${h.database.latencyMs} ms` : '—'} · {bytes(h.database.sizeBytes)}</span>],
                  ['PG connections', h.database.maxConnections ? `${num(h.database.activeConnections)} active · ${num(h.database.idleConnections)} idle of ${num(h.database.maxConnections)} (${h.database.utilizationPercent ?? '—'}%)` : 'Unavailable'],
                  ['Prisma pool limit', h.database.poolConfig ? `${num(h.database.poolConfig.connectionLimit)} connections · ${num(h.database.poolConfig.poolTimeoutSeconds)}s timeout` : 'Unknown'],
                  ['Cache hit / dead tuples', `${h.database.cacheHitRatio !== null && h.database.cacheHitRatio !== undefined ? `${h.database.cacheHitRatio}%` : 'Unknown'} · ${h.database.deadTuples !== null && h.database.deadTuples !== undefined ? num(h.database.deadTuples) : 'Unknown'}`],
                  ['Query monitor', h.database.slowQueryMonitorState === 'AVAILABLE' ? `${num((h.database.slowQueries || []).length)} tracked queries` : label(h.database.slowQueryMonitorState || 'UNKNOWN')],
                  ['Process memory', bytes(h.application.memoryBytes)],
                  ['Environment', `${h.application.environment} · Node ${h.application.node}`],
                ]}
              />
            </Panel>
            <Panel title="Redis & caching">
              <Facts
                items={[
                  ['Redis state', <span key="r"><Status value={h.redis.state || h.redis.status} /> {h.redis.latencyMs !== null && h.redis.latencyMs !== undefined ? `${h.redis.latencyMs} ms` : ''} {h.redis.note}</span>],
                  ['Connection status', `${label(h.redis.connectionState || 'unknown')}${h.redis.reconnectAttempts ? ` · ${num(h.redis.reconnectAttempts)} reconnects` : ''}`],
                  ['Memory / limit', h.redis.usedMemoryBytes !== null && h.redis.usedMemoryBytes !== undefined ? `${bytes(h.redis.usedMemoryBytes)}${h.redis.maxMemoryBytes ? ` / ${bytes(h.redis.maxMemoryBytes)}` : ''}` : 'Unavailable'],
                  ['Eviction policy', h.redis.maxmemoryPolicy ? `${h.redis.maxmemoryPolicy} · ${num(h.redis.evictedKeys)} evicted` : 'Unknown'],
                  ['Hit rate / clients', `${h.redis.hitRatePercent !== null && h.redis.hitRatePercent !== undefined ? `${h.redis.hitRatePercent}%` : 'Unknown'} · ${h.redis.connectedClients !== null && h.redis.connectedClients !== undefined ? `${num(h.redis.connectedClients)} clients` : '—'}`],
                  ['Last Redis error', h.redis.lastError || 'None'],
                ]}
              />
            </Panel>
            <Panel title="Storage and disaster recovery" className="lg:col-span-2">
              <Facts
                items={[
                  ['Attachments', bytes(h.storage.attachmentBytes)],
                  ['Server disk free', h.storage.disk ? `${bytes(h.storage.disk.freeBytes)} of ${bytes(h.storage.disk.totalBytes)} (${h.storage.disk.freePercent ?? '—'}%)` : 'Not available'],
                  ['RPO / RTO targets', `${num(h.backup.rpoTargetHours)}h RPO · ${num(h.backup.rtoTargetMinutes)} min RTO · PITR ${label(h.backup.pitrStatus || 'UNAVAILABLE')}`],
                  ['Last recorded backup', h.backup.lastRecordedAt ? when(h.backup.lastRecordedAt) : h.backup.note],
                  ...(h.backup.configured
                    ? ([
                        ['Backup state', <Status key="bs" value={h.backup.state} />],
                        ['Recoverability', h.backup.verifiedRecoverable ? <Status key="vr" value="VERIFIED" /> : <Status key="ur" value={h.backup.drillFreshness || 'NOT_RUN'} />],
                        ['Coverage', `DB: ${h.backup.coverage?.database ? 'Yes' : 'No'} · Uploads: ${h.backup.coverage?.uploads ? 'Yes' : 'No'} · Config: ${h.backup.coverage?.config ? 'Yes' : 'No'}`],
                        ['Last backup run', h.backup.lastRun ? `${label(h.backup.lastRun.kind)} · ${label(h.backup.lastRun.status)} · ${when(h.backup.lastRun.finishedAt)}${h.backup.lastRun.sizeBytes ? ` · ${bytes(h.backup.lastRun.sizeBytes)}` : ''}` : 'None yet'],
                        ['Restore drill', h.backup.lastRestoreDrill ? `${label(h.backup.lastRestoreDrill.status)} · ${when(h.backup.lastRestoreDrill.at)}${h.backup.lastRestoreDrill.detail ? ` — ${h.backup.lastRestoreDrill.detail}` : ''}` : 'Not run yet'],
                        ['Schedule', h.backup.schedule],
                      ] as Array<[string, React.ReactNode]>)
                    : []),
                ]}
              />
              {h.backup.workspaceExportDistinction && (
                <p className="mt-3 text-xs text-muted-foreground">{h.backup.workspaceExportDistinction}</p>
              )}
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
            <Panel title="Background queues & workers" className="lg:col-span-2" actions={<Link href="/super-admin/jobs" className="text-sm text-primary hover:underline">Failed jobs</Link>}>
              <Facts
                items={[
                  ['Event queue', counts(h.outbox)],
                  ['Oldest waiting event', h.outbox.oldestPendingAt ? when(h.outbox.oldestPendingAt) : 'None waiting'],
                  ['Reminders', counts(h.reminders)],
                  ['Escalations', counts(h.escalations)],
                  ['Deliveries, 24 h', counts(h.deliveries24h)],
                  ['Automations, 24 h', counts(h.automations24h)],
                  ['Scheduled reports, 24 h', counts(h.reports24h)],
                  ...(workerEntries.map(([name, w]) => [
                    `Worker: ${label(name)}`,
                    <span key={name}><Status value={w.state || 'UNKNOWN'} /> last run {w.lastRunAt ? when(w.lastRunAt) : 'unknown'} · processed {num(w.processedCount)}{w.lastError ? ` · error: ${w.lastError}` : ''}</span>,
                  ]) as Array<[string, React.ReactNode]>),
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
