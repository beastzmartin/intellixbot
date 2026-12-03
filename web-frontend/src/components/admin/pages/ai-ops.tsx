'use client';

/** AI Management: Overview, API Connections and Testing. Every figure is read from recorded data. */
import React, { useState } from 'react';
import Link from 'next/link';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Notice } from '@/components/auth/AuthShell';
import { useAdminAccess } from '@/components/admin/AdminShell';
import { ActionDialog, Check, Field, LoadState, PageHeader, Panel, PlainTable, Stat, Status, adminSend, useAdmin } from '@/components/admin/kit';
import { label, when } from '@/lib/admin/format';
import { AI, AI_LIVE_MS, Dot, KeyValue, ms, pct, usd, inr } from '@/components/admin/ai/shared';

const SEVERITY_TONE: Record<string, 'ok' | 'warn' | 'bad' | 'off'> = { INFO: 'off', WARNING: 'warn', CRITICAL: 'bad' };

export function AlertList({ alerts, onAck }: { alerts: any[]; onAck?: (id: string) => void }) {
  if (!alerts.length) return <p className="py-6 text-center text-sm text-muted-foreground">No open alerts</p>;
  return (
    <ul className="divide-y divide-border">
      {alerts.map((a) => (
        <li key={a.id} className="flex items-start justify-between gap-4 py-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-sm">
              <Dot tone={a.status === 'OPEN' ? SEVERITY_TONE[a.severity] || 'warn' : 'off'} />
              <span className="font-medium">{label(a.kind)}</span>
              {a.workspaceName && <span className="truncate text-muted-foreground">· {a.workspaceName}</span>}
            </div>
            <p className="mt-1 text-sm text-muted-foreground">{a.message}</p>
            <p className="mt-1 font-mono text-[11px] text-muted-foreground">{when(a.updatedAt)}</p>
          </div>
          {onAck && a.status === 'OPEN' && (
            <Button size="sm" variant="secondary" onClick={() => onAck(a.id)}>
              Acknowledge
            </Button>
          )}
          {a.status !== 'OPEN' && <Status value={a.status} />}
        </li>
      ))}
    </ul>
  );
}

// ==== Overview =====================================================================================================

export function AiOverviewPage() {
  const { can } = useAdminAccess();
  const { data, error, loading, reload } = useAdmin<any>(`${AI}/overview`, { live: AI_LIVE_MS });
  const [kill, setKill] = useState(false);
  const d = data;
  return (
    <>
      <PageHeader
        title="AI overview"
        hint="Spend, health and open alerts for every AI feature on the platform"
        actions={
          d &&
          can('ai.manage') && (
            <Button variant={d.enabled ? 'destructive' : 'primary'} onClick={() => setKill(true)}>
              {d.enabled ? 'Switch all AI off' : 'Switch AI back on'}
            </Button>
          )
        }
      />
      <LoadState error={error} loading={loading} has={Boolean(d)} onRetry={reload}>
        {d && (
          <div className="space-y-6">
            {!d.enabled && <Notice>AI is switched off for every workspace. Requests are refused until it is switched back on.</Notice>}
            <section className="grid grid-cols-2 gap-x-6 rounded-2xl border border-border bg-surface px-5 md:grid-cols-4">
              <Stat name="Spend this month" value={usd(d.monthToDate.costUsd)} note={d.monthToDate.costInr !== null ? inr(d.monthToDate.costInr) : 'Set a USD → INR rate for rupees'} />
              <Stat name="Requests this month" value={d.monthToDate.requests.toLocaleString()} note={`${d.monthToDate.failed.toLocaleString()} failed`} />
              <Stat name="Workspaces using AI" value={d.monthToDate.workspaces.toLocaleString()} note="This month" />
              <Stat
                name="Platform budget"
                value={d.monthToDate.platformBudgetUsd === null ? 'No limit' : usd(d.monthToDate.platformBudgetUsd)}
                note={d.monthToDate.platformBudgetUsd ? `${pct((d.monthToDate.costUsd / d.monthToDate.platformBudgetUsd) * 100)} used` : 'Set under Usage & costs'}
              />
            </section>
            <div className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,1fr)_360px]">
              <Panel title="Open alerts" hint={`${d.openAlertCount} open`} actions={<Link href="/super-admin/ai/usage" className="text-sm text-primary hover:underline">Usage & costs</Link>}>
                <AlertList alerts={d.alerts} />
              </Panel>
              <div className="space-y-6">
                <Panel title="Connection">
                  <KeyValue
                    items={[
                      ['OpenRouter key', d.key.configured ? <Dot tone="ok" label={d.key.hint || 'From environment'} /> : <Dot tone={d.key.disabledAt ? 'warn' : 'bad'} label={d.key.disabledAt ? 'Disabled' : 'Not set'} />],
                      ['Verified', when(d.key.verifiedAt)],
                      ['USD → INR', d.usdInrRate ? `₹${d.usdInrRate.rate}` : 'Not set'],
                    ]}
                  />
                </Panel>
                <Panel title="Configuration">
                  <KeyValue
                    items={[
                      ['Platform feature rules', d.counts.platformPolicies],
                      ['Active limits', d.counts.activeLimits],
                      ['Feature routes', d.counts.featureRoutes],
                      ['Add-on requests waiting', d.pendingAddonOrders ? <Link className="text-primary hover:underline" href="/super-admin/ai/limits">{d.pendingAddonOrders}</Link> : 0],
                      ['Models in catalog', d.catalog.filter((c: any) => c.available).reduce((s: number, c: any) => s + c.count, 0)],
                    ]}
                  />
                </Panel>
              </div>
            </div>
          </div>
        )}
      </LoadState>
      {kill && d && (
        <ActionDialog
          title={d.enabled ? 'Switch all AI off' : 'Switch AI back on'}
          description={d.enabled ? 'Every AI feature stops for every workspace at once. Requests in progress finish.' : 'AI features run again under the current policies, limits and budgets.'}
          confirm={d.enabled ? 'Switch off' : 'Switch on'}
          danger={d.enabled}
          onClose={() => setKill(false)}
          onConfirm={async (reason) => {
            await adminSend('PUT', `${AI}/kill-switch`, { enabled: !d.enabled, reason });
            await reload();
          }}
        />
      )}
    </>
  );
}

// ==== API Connections ==============================================================================================

export function AiConnectionsPage() {
  const { can } = useAdminAccess();
  const { data, error, loading, reload } = useAdmin<any>(`${AI}/connection`);
  const history = useAdmin<any[]>(`${AI}/connection/history`);
  const [dialog, setDialog] = useState<null | 'key' | 'disable' | 'enable'>(null);
  const [key, setKey] = useState('');
  const c = data?.connection;
  const state: string = c?.state || 'UNKNOWN';
  const tone = state === 'CONNECTED' ? 'ok' : state === 'NOT_CONFIGURED' || state === 'DISABLED' ? 'warn' : 'bad';
  const stateText: Record<string, string> = {
    CONNECTED: 'Connected',
    NOT_CONFIGURED: 'No key',
    DISABLED: 'Key disabled',
    KEY_REJECTED: 'Key rejected by OpenRouter',
    UNREACHABLE: 'OpenRouter unreachable',
    UNKNOWN: 'Checking',
  };
  const path = AI;
  return (
    <>
      <PageHeader
        title="API connections"
        hint="The OpenRouter key every workspace uses unless it brings its own"
        actions={
          <>
            <Button variant="secondary" onClick={() => void reload()} loading={loading}>
              Check now
            </Button>
            {can('ai.manage') && <Button onClick={() => setDialog('key')}>{data?.key.hint ? 'Rotate key' : 'Add key'}</Button>}
          </>
        }
      />
      <LoadState error={error} loading={loading} has={Boolean(data)} onRetry={reload}>
        {data && (
          <div className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,1fr)_380px]">
            <div className="space-y-6">
              <Panel>
                <div className="flex flex-wrap items-center justify-between gap-4">
                  <div>
                    <p className="text-xs text-muted-foreground">OpenRouter</p>
                    <p className="mt-1 text-lg font-semibold">
                      <Dot tone={tone} label={stateText[state] || label(state)} />
                    </p>
                    <p className="mt-1 font-mono text-xs text-muted-foreground">
                      {data.key.hint ? `Key ${data.key.hint}` : data.key.origin === 'ENVIRONMENT' ? 'Key from server environment' : 'No key saved'}
                      {c?.latencyMs !== undefined && ` · ${ms(c.latencyMs)}`}
                    </p>
                  </div>
                  {can('ai.manage') && (data.key.hint || data.key.origin) && (
                    <Button variant="secondary" onClick={() => setDialog(data.key.disabledAt ? 'enable' : 'disable')}>
                      {data.key.disabledAt ? 'Enable key' : 'Disable key'}
                    </Button>
                  )}
                </div>
                {state === 'CONNECTED' && (
                  <dl className="mt-5 grid grid-cols-2 gap-x-6 border-t border-border pt-2 md:grid-cols-4">
                    <Stat name="Key limit left" value={c.limitRemainingUsd === null ? 'No limit' : usd(c.limitRemainingUsd)} note={c.limitUsd !== null ? `of ${usd(c.limitUsd)}` : undefined} />
                    <Stat name="Used on this key" value={usd(c.usageUsd)} />
                    <Stat name="Account credits left" value={c.creditsRemainingUsd === null || c.creditsRemainingUsd === undefined ? 'Not available' : usd(c.creditsRemainingUsd)} note={c.creditsTotalUsd ? `of ${usd(c.creditsTotalUsd)} bought` : 'This key cannot read account credits'} />
                    <Stat name="Free tier" value={c.isFreeTier === null ? '—' : c.isFreeTier ? 'Yes' : 'No'} />
                  </dl>
                )}
                {state === 'KEY_REJECTED' && <Notice className="mt-4">OpenRouter rejects this key. AI requests on the platform key fail until it is rotated.</Notice>}
              </Panel>
              <Panel title="Request health" hint="From the request ledger">
                <PlainTable
                  columns={[
                    { key: 'period', name: 'Period' },
                    { key: 'total', name: 'Requests', right: true },
                    { key: 'failed', name: 'Failed', right: true },
                    { key: 'rate', name: 'Success rate', right: true, render: (r) => pct(r.successRate) },
                    { key: 'p95', name: 'p95 latency', right: true, render: (r) => ms(r.p95LatencyMs) },
                  ]}
                  rows={['hour', 'day'].map((p) => ({ id: p, period: p === 'hour' ? 'Last hour' : 'Last 24 hours', ...(data.requests[p] || {}) }))}
                  empty="No requests yet"
                />
                {data.lastFailure && (
                  <p className="mt-3 text-xs text-muted-foreground">
                    Last failure: <span className="font-mono">{data.lastFailure.errorCode}</span> on {data.lastFailure.model || data.lastFailure.requestedModel} · {when(data.lastFailure.createdAt)}
                  </p>
                )}
              </Panel>
            </div>
            <div className="space-y-6">
              <Panel title="Model catalog">
                <KeyValue
                  items={[
                    ['Last sync', when(data.catalog.refreshedAt)],
                    ['Sync error', data.catalog.error || 'None'],
                  ]}
                />
                <Link href="/super-admin/ai/models" className="mt-3 inline-block text-sm text-primary hover:underline">
                  Models
                </Link>
              </Panel>
              <Panel title="Key history" hint="Masked hints only">
                {history.data?.length ? (
                  <ul className="space-y-2 text-sm">
                    {history.data.slice(0, 12).map((e) => (
                      <li key={e.id} className="flex justify-between gap-3">
                        <span>
                          {label(e.action)} {e.hint && <span className="font-mono text-xs text-muted-foreground">{e.hint}</span>}
                        </span>
                        <span className="shrink-0 font-mono text-[11px] text-muted-foreground">{when(e.createdAt)}</span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-sm text-muted-foreground">No changes yet</p>
                )}
              </Panel>
            </div>
          </div>
        )}
      </LoadState>
      {dialog === 'key' && (
        <ActionDialog
          title={data?.key.hint ? 'Rotate the OpenRouter key' : 'Add the OpenRouter key'}
          description="The key is checked with OpenRouter first. Only a working key replaces the current one, and it is stored encrypted and never shown again."
          confirm="Check and save"
          disabled={!/^sk-or-/.test(key.trim())}
          onClose={() => {
            setDialog(null);
            setKey('');
          }}
          onConfirm={async (reason) => {
            await adminSend('PUT', `${path}/connection/key`, { apiKey: key.trim(), reason });
            setKey('');
            await Promise.all([reload(), history.reload()]);
          }}
        >
          <Field name="API key" type="password" value={key} onChange={setKey} placeholder="sk-or-v1-…" required />
        </ActionDialog>
      )}
      {(dialog === 'disable' || dialog === 'enable') && (
        <ActionDialog
          title={dialog === 'disable' ? 'Disable the platform key' : 'Enable the platform key'}
          description={dialog === 'disable' ? 'Workspaces without their own key stop using AI until the key is enabled again. The key stays stored.' : 'Workspaces use the platform key again.'}
          confirm={dialog === 'disable' ? 'Disable' : 'Enable'}
          danger={dialog === 'disable'}
          onClose={() => setDialog(null)}
          onConfirm={async (reason) => {
            await adminSend('PUT', `${path}/connection/key/state`, { disabled: dialog === 'disable', reason });
            await Promise.all([reload(), history.reload()]);
          }}
        />
      )}
    </>
  );
}

// ==== Testing ======================================================================================================

export function AiTestingPage() {
  const { can } = useAdminAccess();
  const runs = useAdmin<any[]>(`${AI}/tests?kind=SMOKE`);
  const [stt, setStt] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      await adminSend('POST', `${AI}/tests/smoke`, { includeTranscription: stt });
      await runs.reload();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const latest = runs.data?.[0];
  return (
    <>
      <PageHeader title="Testing & diagnostics" hint="Live checks against OpenRouter with the platform key. Each call is real, recorded in the request log and counted as platform spend" />
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,1fr)_320px]">
        <Panel title={latest ? `Last run · ${when(latest.createdAt)}` : 'No runs yet'} actions={latest && <Status value={latest.status === 'PASSED' ? 'SUCCESS' : latest.status === 'FAILED' ? 'FAILED' : 'PENDING'} />}>
          <LoadState error={runs.error} loading={runs.loading} has={Boolean(runs.data)} onRetry={runs.reload}>
            {latest ? (
              <ol className="divide-y divide-border">
                {latest.steps.map((s: any) => (
                  <li key={s.name} className="grid grid-cols-[20px_minmax(0,1fr)_auto] items-start gap-3 py-3 text-sm">
                    <span className="pt-1.5">
                      <Dot tone={s.skipped ? 'off' : s.ok ? 'ok' : 'bad'} />
                    </span>
                    <div className="min-w-0">
                      <p className="font-medium">{s.name}</p>
                      <p className="mt-0.5 break-words text-muted-foreground">{s.detail}</p>
                      {s.model && <p className="mt-0.5 font-mono text-[11px] text-muted-foreground">{s.model}</p>}
                    </div>
                    <div className="text-right font-mono text-xs text-muted-foreground">
                      {s.latencyMs !== undefined && <div>{ms(s.latencyMs)}</div>}
                      {s.costUsd ? <div>{usd(s.costUsd)}</div> : null}
                    </div>
                  </li>
                ))}
              </ol>
            ) : (
              <p className="py-6 text-center text-sm text-muted-foreground">Run the checks to see results here</p>
            )}
          </LoadState>
        </Panel>
        <div className="space-y-6">
          <Panel title="Run checks">
            <p className="text-sm text-muted-foreground">Key, model catalog, a text answer, a structured answer checked against a schema, and speech-to-text on a one-second test tone.</p>
            <div className="mt-4 space-y-4">
              <Check name="Include speech-to-text" checked={stt} onChange={setStt} />
              {error && <Notice>{error}</Notice>}
              <Button className="w-full" onClick={run} loading={busy} disabled={!can('ai.manage')}>
                Run live checks
              </Button>
            </div>
          </Panel>
          <Panel title="Earlier runs">
            {runs.data && runs.data.length > 1 ? (
              <ul className="space-y-2 text-sm">
                {runs.data.slice(1, 10).map((r) => (
                  <li key={r.id} className="flex justify-between gap-3">
                    <Badge variant={r.status === 'PASSED' ? 'success' : r.status === 'FAILED' ? 'destructive' : 'warning'}>{label(r.status)}</Badge>
                    <span className="font-mono text-[11px] text-muted-foreground">
                      {when(r.createdAt)} · {usd(r.costUsd)}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-muted-foreground">None</p>
            )}
          </Panel>
        </div>
      </div>
    </>
  );
}
