'use client';

/** AI Management: Usage & Analytics and Request Logs. Every number is read from the request and credit ledgers. */
import React, { useState } from 'react';
import { Button } from '@/components/ui/Button';
import { Notice } from '@/components/auth/AuthShell';
import { useAdminAccess } from '@/components/admin/AdminShell';
import { ActionDialog, Check, Choice, Drawer, Field, LoadState, PageHeader, Panel, PlainTable, Stat, Status, Tabs, adminSend, useAdmin } from '@/components/admin/kit';
import { label, queryString, when } from '@/lib/admin/format';
import { AI, AI_LIVE_MS, KeyValue, Range, RangePicker, Ranked, SpendChart, inr, lastDays, ms, pct, rangeQuery, tokens, usd } from '@/components/admin/ai/shared';
import { AlertList } from '@/components/admin/pages/ai-ops';
import { Download } from 'lucide-react';
import { apiDownloadBlob } from '@/lib/api/client';

type Grain = 'day' | 'week' | 'month' | 'year';

type Dim = 'workspace' | 'member' | 'model' | 'feature' | 'provider';

export function AiUsagePage() {
  const { can } = useAdminAccess();
  const [range, setRange] = useState<Range>(lastDays(30));
  const [filters, setFilters] = useState<{ workspaceId?: string; feature?: string; model?: string }>({});
  const [dim, setDim] = useState<Dim>('workspace');
  const q = (extra: Record<string, string | number | undefined> = {}) => rangeQuery(range, { ...filters, ...extra });
  const totals = useAdmin<any>(`${AI}/usage${q()}`, { live: AI_LIVE_MS });
  const daily = useAdmin<any[]>(`${AI}/usage/breakdown${q({ by: 'day', limit: 400 })}`, { live: AI_LIVE_MS });
  const breakdown = useAdmin<any[]>(`${AI}/usage/breakdown${q({ by: dim, limit: 12 })}`, { live: AI_LIVE_MS });
  const alerts = useAdmin<any[]>(`${AI}/alerts?status=OPEN`, { live: AI_LIVE_MS });
  const workspaces = useAdmin<any[]>(`${AI}/usage/breakdown${rangeQuery(range, { by: 'workspace', limit: 100 })}`);
  const money = useAdmin<any>(`${AI}/analytics/financials${q()}`, { live: AI_LIVE_MS });
  const forecast = useAdmin<any>(`${AI}/analytics/forecast${queryString({ workspaceId: filters.workspaceId })}`);
  const [grain, setGrain] = useState<Grain>('day');
  const trend = useAdmin<any[]>(grain === 'day' ? null : `${AI}/analytics/trend${q({ granularity: grain })}`);
  const [exporting, setExporting] = useState<string | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  const exportCsv = async (dataset: string) => {
    setExporting(dataset);
    setExportError(null);
    try {
      const { blob } = await apiDownloadBlob(`/platform${AI}/analytics/export${q({ dataset })}`);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `ai-${dataset}-${range.from}-${range.to}.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 2_000);
    } catch (e) {
      setExportError((e as Error).message || 'Export failed');
    } finally {
      setExporting(null);
    }
  };
  const t = totals.data;
  const m = money.data;
  const f = forecast.data;
  const dimLabel: Record<Dim, string> = { workspace: 'Workspaces', member: 'Members', model: 'Models', feature: 'Features', provider: 'Providers' };
  return (
    <>
      <PageHeader
        title="Usage & analytics"
        hint="Provider spend, customer charges and margin per request, with tokens, audio, latency and outcome. INR uses the rate in force when each request ran"
        actions={
          <>
            {(['requests', 'workspaces', 'members', 'features', 'models'] as const).map((d) => (
              <Button key={d} size="sm" variant="ghost" loading={exporting === d} onClick={() => exportCsv(d)}>
                <Download className="mr-1.5 h-4 w-4" strokeWidth={1.5} />
                {label(d)}
              </Button>
            ))}
          </>
        }
      />
      {exportError && <Notice>{exportError}</Notice>}
      <div className="mb-6 flex flex-wrap items-center gap-2">
        <RangePicker value={range} onChange={setRange} />
        <select aria-label="Workspace" value={filters.workspaceId || ''} onChange={(e) => setFilters({ ...filters, workspaceId: e.target.value || undefined })} className="h-9 max-w-56 rounded-xl border border-border bg-input px-2.5 text-sm outline-none focus:border-primary">
          <option value="">All workspaces</option>
          {(workspaces.data || []).filter((w) => w.key !== 'platform').map((w) => (
            <option key={w.key} value={w.key}>
              {w.label}
            </option>
          ))}
        </select>
        {(filters.workspaceId || filters.feature || filters.model) && (
          <Button size="sm" variant="ghost" onClick={() => setFilters({})}>
            Clear filters
          </Button>
        )}
      </div>
      <LoadState error={totals.error} loading={totals.loading} has={Boolean(t)} onRetry={totals.reload}>
        {t && (
          <div className="space-y-6">
            <section className="grid grid-cols-2 gap-x-6 rounded-2xl border border-border bg-surface px-5 md:grid-cols-4">
              <Stat name="Provider spend" value={usd(t.platformCostUsd)} note={t.costInr !== null ? `${inr(t.costInr)} incl. workspace keys` : t.unratedRequests ? `${t.unratedRequests} requests have no INR rate` : `${usd(t.costUsd)} incl. workspace keys`} />
              <Stat name="Revenue" value={m ? usd(m.revenueUsd) : '—'} note={m ? `${usd(m.chargedUsd)} charged · ${usd(m.refundsUsd)} refunded` : undefined} />
              <Stat name="Profit" value={m ? <span className={m.profitUsd < 0 ? 'text-destructive' : undefined}>{usd(m.profitUsd)}</span> : '—'} note={m ? `Margin ${pct(m.profitMarginPct)}` : undefined} />
              <Stat name="Requests" value={t.requests.toLocaleString()} note={`${t.activeWorkspaces.toLocaleString()} workspaces · ${t.activeMembers.toLocaleString()} members`} />
              <Stat name="Success rate" value={pct(t.successRate)} note={`${t.failed.toLocaleString()} failed · ${t.retried.toLocaleString()} retried · ${t.fallbacks.toLocaleString()} fell back`} />
              <Stat name="Cost per success" value={usd(t.costPerSuccessUsd)} note={`${t.cached.toLocaleString()} from cache · ${t.rejected.toLocaleString()} refused`} />
              <Stat name="Tokens in / out" value={`${tokens(t.promptTokens)} / ${tokens(t.completionTokens)}`} note={t.reasoningTokens ? `${tokens(t.reasoningTokens)} reasoning` : undefined} />
              <Stat name="Audio" value={`${t.audioMinutes.toLocaleString()} min`} note={`p95 ${ms(t.p95LatencyMs)}`} />
              <Stat
                name="Text · transcription"
                value={`${(t.textRequests ?? 0).toLocaleString()} · ${(t.transcriptionRequests ?? 0).toLocaleString()}`}
                note={t.transcriptionCostUsd !== undefined ? `${usd(t.transcriptionCostUsd)} on transcription` : undefined}
              />
              <Stat
                name="Free · paid"
                value={`${(t.freeRequests ?? 0).toLocaleString()} · ${(t.paidRequests ?? 0).toLocaleString()}`}
                note={t.unconfirmedCostRequests ? `${t.unconfirmedCostRequests.toLocaleString()} with cost not yet confirmed (estimated)` : 'All costs confirmed by the provider'}
              />
            </section>
            <Panel
              title={grain === 'day' ? 'Daily spend' : `Spend by ${grain}`}
              hint={grain === 'day' ? 'Line: provider spend in USD. Bars: requests' : 'Provider spend, charges and margin per period'}
              actions={
                <div className="flex rounded-xl border border-border p-0.5" role="group" aria-label="Group by">
                  {(['day', 'week', 'month', 'year'] as Grain[]).map((g) => (
                    <button key={g} type="button" aria-pressed={grain === g} onClick={() => setGrain(g)} className={`rounded-lg px-2.5 py-1 text-xs transition-colors ${grain === g ? 'bg-surface-hover font-medium text-foreground' : 'text-muted-foreground hover:text-foreground'}`}>
                      {label(g)}
                    </button>
                  ))}
                </div>
              }
            >
              {grain === 'day' ? (
                daily.data ? <SpendChart days={daily.data} range={range} /> : <div className="h-56" />
              ) : (
                <PlainTable
                  columns={[
                    { key: 'key', name: label(grain), render: (r) => <span className="font-mono text-xs">{grain === 'year' ? r.key.slice(0, 4) : grain === 'month' ? r.key.slice(0, 7) : `Week of ${r.key}`}</span> },
                    { key: 'requests', name: 'Requests', right: true, render: (r) => r.requests.toLocaleString() },
                    { key: 'success', name: 'Success', right: true, render: (r) => pct(r.successRate) },
                    { key: 'tokens', name: 'Tokens', right: true, render: (r) => tokens(r.promptTokens + r.completionTokens) },
                    { key: 'spend', name: 'Provider spend', right: true, render: (r) => usd(r.platformCostUsd) },
                    { key: 'charged', name: 'Charged', right: true, render: (r) => usd(r.chargedUsd) },
                    { key: 'margin', name: 'Margin', right: true, render: (r) => usd(r.grossMarginUsd) },
                  ]}
                  rows={(trend.data || []).map((r) => ({ ...r, id: r.key }))}
                  empty={trend.loading ? 'Loading…' : 'No usage in this period'}
                />
              )}
            </Panel>
            <div className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,1fr)_380px]">
              <Panel
                title={`By ${dimLabel[dim].toLowerCase()}`}
                actions={
                  <div className="flex flex-wrap gap-1">
                    {(Object.keys(dimLabel) as Dim[]).map((d) => (
                      <button key={d} type="button" aria-pressed={dim === d} onClick={() => setDim(d)} className={`rounded-lg px-2 py-1 text-xs transition-colors ${dim === d ? 'bg-surface-hover font-medium' : 'text-muted-foreground hover:text-foreground'}`}>
                        {dimLabel[d]}
                      </button>
                    ))}
                  </div>
                }
              >
                <PlainTable
                  onRow={dim === 'workspace' || dim === 'model' || dim === 'feature' ? (r) => setFilters({ ...filters, [dim === 'workspace' ? 'workspaceId' : dim]: r.key }) : undefined}
                  columns={[
                    { key: 'label', name: dimLabel[dim].replace(/s$/, ''), render: (r) => <span className={dim === 'model' || dim === 'feature' ? 'font-mono text-xs' : ''}>{r.label}</span> },
                    { key: 'requests', name: 'Requests', right: true, render: (r) => r.requests.toLocaleString() },
                    { key: 'success', name: 'Success', right: true, render: (r) => pct(r.successRate) },
                    { key: 'tokens', name: 'Tokens', right: true, render: (r) => tokens(r.promptTokens + r.completionTokens) },
                    { key: 'audio', name: 'Audio min', right: true, render: (r) => r.audioMinutes || '—' },
                    { key: 'latency', name: 'p95', right: true, render: (r) => ms(r.p95LatencyMs) },
                    { key: 'cost', name: 'Spend', right: true, render: (r) => usd(r.costUsd) },
                    { key: 'charged', name: 'Charged', right: true, render: (r) => usd(r.chargedUsd) },
                    { key: 'margin', name: 'Margin', right: true, render: (r) => usd(r.grossMarginUsd) },
                  ]}
                  rows={breakdown.data || []}
                  empty="No usage in this period"
                />
              </Panel>
              <div className="space-y-6">
                {f && (
                  <Panel title={`Forecast for ${f.month}`} hint="Month to date, projected on a straight line">
                    <KeyValue
                      items={[
                        ['Provider spend so far', usd(f.costToDateUsd)],
                        ['Projected spend', usd(f.projectedCostUsd)],
                        ['Projected revenue', usd(f.projectedRevenueUsd)],
                        ['Projected profit', usd(f.projectedProfitUsd)],
                        ...(f.platformBudgetUsd !== null
                          ? ([
                              ['Platform budget', usd(f.platformBudgetUsd)],
                              ['Budget used', `${pct(f.budgetUsedPct)} now · ${pct(f.projectedBudgetPct)} projected`],
                            ] as Array<[string, React.ReactNode]>)
                          : []),
                      ]}
                    />
                  </Panel>
                )}
                <Panel title="Estimated vs actual" hint="How close reservations are to the bill">
                  <KeyValue
                    items={[
                      ['Reserved before calls', usd(t.estimatedUsd)],
                      ['Actually spent', usd(t.costUsd)],
                      ['Still our estimate', t.costStillEstimatedUsd ? usd(t.costStillEstimatedUsd) : 'None'],
                    ]}
                  />
                  <p className="mt-3 text-xs text-muted-foreground">Reservations cover the costliest model in a request’s fallback chain, so they are higher than the bill by design.</p>
                </Panel>
                <Panel title="Top features">
                  <FeatureRanking range={range} filters={filters} />
                </Panel>
              </div>
            </div>
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
              <Panel title="Alerts" hint="Budgets, credits, quotas, keys and models">
                <AlertList
                  alerts={alerts.data || []}
                  onAck={
                    can('ai.manage')
                      ? async (id) => {
                          await adminSend('POST', `${AI}/alerts/${id}/acknowledge`);
                          await alerts.reload();
                        }
                      : undefined
                  }
                />
              </Panel>
              <Panel title="Model performance" hint="Requests, success and latency per model">
                <ModelPerformance range={range} filters={filters} />
              </Panel>
            </div>
          </div>
        )}
      </LoadState>
    </>
  );
}

function FeatureRanking({ range, filters }: { range: Range; filters: Record<string, string | undefined> }) {
  const { data } = useAdmin<any[]>(`${AI}/usage/breakdown${rangeQuery(range, { ...filters, by: 'feature', limit: 8 })}`);
  return <Ranked items={data || []} value="costUsd" format={usd} />;
}

function ModelPerformance({ range, filters }: { range: Range; filters: Record<string, string | undefined> }) {
  const { data } = useAdmin<any[]>(`${AI}/usage/breakdown${rangeQuery(range, { ...filters, by: 'model', limit: 10 })}`);
  return (
    <PlainTable
      columns={[
        { key: 'label', name: 'Model', render: (r) => <span className="font-mono text-xs">{r.label}</span> },
        { key: 'requests', name: 'Requests', right: true, render: (r) => r.requests.toLocaleString() },
        { key: 'success', name: 'Success', right: true, render: (r) => pct(r.successRate) },
        { key: 'avg', name: 'Avg', right: true, render: (r) => ms(r.avgLatencyMs) },
        { key: 'p95', name: 'p95', right: true, render: (r) => ms(r.p95LatencyMs) },
      ]}
      rows={data || []}
      empty="No usage in this period"
    />
  );
}

/** Exchange rate, budgets, alert thresholds and credit warnings; shown on AI Pricing & Billing. */
export function MoneySettings({ canManage }: { canManage: boolean }) {
  const settings = useAdmin<any>(`${AI}/settings`);
  const rates = useAdmin<any[]>(`${AI}/fx-rates`);
  const platform = useAdmin<any>('/ai/settings');
  const [dialog, setDialog] = useState<null | 'rate' | 'alerts' | 'budget'>(null);
  const [rate, setRate] = useState('');
  const [from, setFrom] = useState('');
  const [percents, setPercents] = useState('');
  const [markup, setMarkup] = useState('');
  const [lowCredit, setLowCredit] = useState('');
  const [providerLow, setProviderLow] = useState('');
  const [adminEmails, setAdminEmails] = useState(true);
  const [failures, setFailures] = useState('');
  const [budget, setBudget] = useState('');
  const [wsBudget, setWsBudget] = useState('');
  const c = settings.data?.config;
  const p = platform.data?.config || platform.data;
  return (
    <Panel title="Money settings">
      <LoadState error={settings.error} loading={settings.loading} has={Boolean(c)} onRetry={settings.reload}>
        {c && (
          <>
            <KeyValue
              items={[
                ['USD → INR now', settings.data.rate ? `₹${settings.data.rate.rate} since ${when(settings.data.rate.effectiveFrom)}` : 'Not set'],
                ['Platform budget / month', p?.platformMonthlyBudgetUsd === null || p?.platformMonthlyBudgetUsd === undefined ? 'No limit' : usd(p.platformMonthlyBudgetUsd)],
                ['Default workspace budget', p?.defaultWorkspaceMonthlyBudgetUsd === null || p?.defaultWorkspaceMonthlyBudgetUsd === undefined ? 'No limit' : usd(p.defaultWorkspaceMonthlyBudgetUsd)],
                ['Budget alerts at', c.budgetAlertPercents.map((x: number) => `${x}%`).join(', ') || 'None'],
                ['Credit markup', `${(c.defaultMarkupBps / 100).toLocaleString()}%`],
                ['Low-credit warning below', usd(c.lowCreditUsd)],
                ['OpenRouter low-limit warning', usd(c.providerLowCreditUsd)],
                ['Outage alert after', `${c.providerFailureThreshold ?? 5} failed requests in 15 minutes`],
                ['E-mail administrators', c.adminAlertEmails === false ? 'Off' : 'Key, credit, outage and model alerts'],
              ]}
            />
            {canManage && (
              <div className="mt-4 flex flex-wrap gap-2">
                <Button size="sm" variant="secondary" onClick={() => setDialog('rate')}>
                  Set exchange rate
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => {
                    setBudget(p?.platformMonthlyBudgetUsd?.toString() ?? '');
                    setWsBudget(p?.defaultWorkspaceMonthlyBudgetUsd?.toString() ?? '');
                    setDialog('budget');
                  }}
                >
                  Budgets
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => {
                    setPercents(c.budgetAlertPercents.join(', '));
                    setMarkup(String(c.defaultMarkupBps / 100));
                    setLowCredit(String(c.lowCreditUsd));
                    setProviderLow(String(c.providerLowCreditUsd));
                    setAdminEmails(c.adminAlertEmails !== false);
                    setFailures(String(c.providerFailureThreshold ?? 5));
                    setDialog('alerts');
                  }}
                >
                  Alerts and markup
                </Button>
              </div>
            )}
            {rates.data && rates.data.length > 1 && (
              <details className="mt-4 text-sm">
                <summary className="cursor-pointer text-muted-foreground">Rate history</summary>
                <ul className="mt-2 space-y-1 font-mono text-xs">
                  {rates.data.map((r) => (
                    <li key={r.id} className="flex justify-between">
                      <span>₹{r.rate}</span>
                      <span className="text-muted-foreground">from {when(r.effectiveFrom)}</span>
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </>
        )}
      </LoadState>
      {dialog === 'rate' && (
        <ActionDialog
          title="Set USD → INR rate"
          description="Requests keep the rate that was in force when they ran; a new rate never rewrites history."
          confirm="Save rate"
          disabled={!(Number(rate) > 0)}
          onClose={() => setDialog(null)}
          onConfirm={async (reason) => {
            await adminSend('POST', `${AI}/fx-rates`, { rate: Number(rate), ...(from ? { effectiveFrom: new Date(from).toISOString() } : {}), reason });
            await Promise.all([settings.reload(), rates.reload()]);
          }}
        >
          <Field name="Rupees per US dollar" type="number" value={rate} onChange={setRate} required />
          <Field name="In force from" type="datetime-local" value={from} onChange={setFrom} hint="Empty: from now" />
        </ActionDialog>
      )}
      {dialog === 'budget' && (
        <ActionDialog
          title="Monthly budgets"
          description="Requests are refused once a budget would be exceeded. Empty means no limit."
          confirm="Save budgets"
          onClose={() => setDialog(null)}
          onConfirm={async (reason) => {
            await adminSend('PUT', '/ai/settings', {
              platformMonthlyBudgetUsd: budget.trim() === '' ? null : Number(budget),
              defaultWorkspaceMonthlyBudgetUsd: wsBudget.trim() === '' ? null : Number(wsBudget),
              reason,
            });
            await platform.reload();
          }}
        >
          <Field name="Platform budget, USD per month" type="number" value={budget} onChange={setBudget} hint="All requests on the platform key" />
          <Field name="Default workspace budget, USD per month" type="number" value={wsBudget} onChange={setWsBudget} hint="When a workspace sets none of its own" />
        </ActionDialog>
      )}
      {dialog === 'alerts' && (
        <ActionDialog
          title="Alerts and markup"
          confirm="Save"
          onClose={() => setDialog(null)}
          onConfirm={async (reason) => {
            await adminSend('PUT', `${AI}/settings`, {
              budgetAlertPercents: percents.split(',').map((x) => Number(x.trim())).filter((x) => Number.isInteger(x) && x > 0 && x <= 100),
              defaultMarkupBps: Math.round(Number(markup) * 100) || 0,
              lowCreditUsd: Number(lowCredit) || 0,
              providerLowCreditUsd: Number(providerLow) || 0,
              adminAlertEmails: adminEmails,
              providerFailureThreshold: Math.min(1000, Math.max(2, Math.round(Number(failures)) || 5)),
              reason,
            });
            await settings.reload();
          }}
        >
          <Field name="Budget alerts at, %" value={percents} onChange={setPercents} hint="Comma-separated, for example 50, 80, 100" />
          <Field name="Markup on credits, %" type="number" value={markup} onChange={setMarkup} hint="Added to provider cost when a workspace pays with credits" />
          <Field name="Low-credit warning below, USD" type="number" value={lowCredit} onChange={setLowCredit} />
          <Field name="OpenRouter limit warning below, USD" type="number" value={providerLow} onChange={setProviderLow} />
          <Field name="Outage alert after failed requests" type="number" value={failures} onChange={setFailures} hint="Failures on the platform key within 15 minutes, when at least half of the requests failed" />
          <Check name="E-mail platform administrators with AI access about key, credit, outage and model alerts" checked={adminEmails} onChange={setAdminEmails} />
        </ActionDialog>
      )}
    </Panel>
  );
}

// ==== Request logs =================================================================================================

export function AiLogsPage() {
  const { can } = useAdminAccess();
  const [tab, setTab] = useState<'log' | 'errors' | 'privacy'>('log');
  return (
    <>
      <PageHeader title="Request logs" hint="Every AI request, refusal and failure. Prompt and answer text are not stored unless redacted previews are switched on" />
      <Tabs
        tabs={[
          ['log', 'Requests'],
          ['errors', 'Error diagnostics'],
          ['privacy', 'Privacy & retention'],
        ]}
        value={tab}
        onChange={setTab}
      />
      <div className="mt-6">
        {tab === 'log' && <RequestLog />}
        {tab === 'errors' && <Errors />}
        {tab === 'privacy' && <Privacy canManage={can('ai.manage')} />}
      </div>
    </>
  );
}

function RequestLog() {
  const [range, setRange] = useState<Range>(lastDays(7));
  const [status, setStatus] = useState('');
  const [feature, setFeature] = useState('');
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState<any | null>(null);
  const { data, error, loading, reload } = useAdmin<any>(`${AI}/requests${rangeQuery(range, { status: status || undefined, feature: feature.trim() || undefined, page, limit: 25 })}`, { live: AI_LIVE_MS });
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <RangePicker
          value={range}
          onChange={(r) => {
            setRange(r);
            setPage(1);
          }}
        />
        <select aria-label="Status" value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }} className="h-9 rounded-xl border border-border bg-input px-2.5 text-sm outline-none focus:border-primary">
          <option value="">Any status</option>
          {['SUCCESS', 'FAILED', 'REJECTED', 'CACHED', 'PENDING'].map((s) => (
            <option key={s} value={s}>
              {label(s)}
            </option>
          ))}
        </select>
        <input value={feature} onChange={(e) => { setFeature(e.target.value); setPage(1); }} placeholder="Feature, e.g. tasks" aria-label="Feature" className="h-9 w-48 rounded-xl border border-border bg-input px-3 text-sm outline-none focus:border-primary" />
      </div>
      <LoadState error={error} loading={loading} has={Boolean(data)} onRetry={reload}>
        <Panel>
          <PlainTable
            onRow={setOpen}
            columns={[
              { key: 'createdAt', name: 'Time', render: (r) => <span className="font-mono text-xs">{when(r.createdAt)}</span> },
              { key: 'workspaceName', name: 'Workspace', render: (r) => r.workspaceName || 'Platform' },
              { key: 'feature', name: 'Feature', render: (r) => <span className="font-mono text-xs">{r.feature}</span> },
              { key: 'model', name: 'Model', render: (r) => <span className="font-mono text-xs">{r.model || r.requestedModel || '—'}</span> },
              { key: 'status', name: 'Status', render: (r) => <Status value={r.status} /> },
              { key: 'tokens', name: 'Tokens', right: true, render: (r) => (r.promptTokens || r.completionTokens ? `${tokens(r.promptTokens)} / ${tokens(r.completionTokens)}` : r.audioSeconds ? `${r.audioSeconds}s audio` : '—') },
              { key: 'latency', name: 'Latency', right: true, render: (r) => ms(r.latencyMs) },
              { key: 'cost', name: 'Cost', right: true, render: (r) => usd(r.costUsd) },
            ]}
            rows={data?.items || []}
            empty="No requests in this period"
          />
          {data && data.meta.total > 0 && (
            <div className="mt-3 flex items-center justify-between text-xs text-muted-foreground">
              <span>
                {data.meta.total.toLocaleString()} requests · page {data.meta.page} of {data.meta.totalPages}
              </span>
              <span className="flex gap-2">
                <Button size="sm" variant="secondary" disabled={page <= 1} onClick={() => setPage(page - 1)}>
                  Previous
                </Button>
                <Button size="sm" variant="secondary" disabled={page >= data.meta.totalPages} onClick={() => setPage(page + 1)}>
                  Next
                </Button>
              </span>
            </div>
          )}
        </Panel>
      </LoadState>
      {open && (
        <Drawer title={open.feature} subtitle={<><Status value={open.status} /> <span className="font-mono text-xs">{open.id}</span></>} onClose={() => setOpen(null)}>
          <Panel title="Request">
            <KeyValue
              items={[
                ['Time', when(open.createdAt)],
                ['Workspace', open.workspaceName || 'Platform'],
                ['Member', open.userName || '—'],
                ['Operation', label(open.operation)],
                ['Prompt template', open.template || '—'],
                ['Key', open.keySource === 'WORKSPACE' ? 'Workspace’s own key' : 'Platform key'],
                ['Language', open.language || '—'],
                ['Input', open.inputChars ? `${open.inputChars.toLocaleString()} characters` : open.inputBytes ? `${open.inputBytes.toLocaleString()} bytes` : '—'],
              ]}
            />
          </Panel>
          <Panel title="Model and outcome">
            <KeyValue
              items={[
                ['Requested model', <span key="r" className="font-mono text-xs">{open.requestedModel || '—'}</span>],
                ['Answered by', <span key="m" className="font-mono text-xs">{open.model || '—'}</span>],
                ['Provider', open.provider || '—'],
                ['Attempts', open.attempts],
                ['Fell back', open.fallbackUsed ? 'Yes' : 'No'],
                ['From cache', open.cacheHit ? 'Yes' : 'No'],
                ['Error', open.errorCode ? `${open.errorCode}${open.errorMessage ? ` · ${open.errorMessage}` : ''}` : 'None'],
                ['Latency', ms(open.latencyMs)],
              ]}
            />
          </Panel>
          <Panel title="Cost">
            <KeyValue
              items={[
                ['Tokens in / out / reasoning', `${open.promptTokens} / ${open.completionTokens} / ${open.reasoningTokens}`],
                ['Audio', open.audioSeconds ? `${open.audioSeconds} s` : '—'],
                ['Reserved estimate', usd(open.estimatedUsd)],
                ['Actual cost', `${usd(open.costUsd)} · ${label(open.costSource)}`],
                ['INR', inr(open.costInr)],
                ['Charged to credits', open.billedUsd === null ? 'Not charged' : usd(open.billedUsd)],
              ]}
            />
          </Panel>
          <Panel title="Redacted previews">
            {open.inputPreview || open.outputPreview ? (
              <div className="space-y-3 text-sm">
                <div>
                  <p className="text-xs text-muted-foreground">Input</p>
                  <p className="mt-1 whitespace-pre-wrap break-words rounded-lg bg-surface-hover p-3 font-mono text-xs">{open.inputPreview || '—'}</p>
                </div>
                <div>
                  <p className="text-xs text-muted-foreground">Answer</p>
                  <p className="mt-1 whitespace-pre-wrap break-words rounded-lg bg-surface-hover p-3 font-mono text-xs">{open.outputPreview || '—'}</p>
                </div>
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">Not kept for this request</p>
            )}
          </Panel>
        </Drawer>
      )}
    </div>
  );
}

function Errors() {
  const [range, setRange] = useState<Range>(lastDays(7));
  const { data, error, loading, reload } = useAdmin<any[]>(`${AI}/errors${rangeQuery(range)}`);
  const hint: Record<string, string> = {
    AI_KEY_INVALID: 'Rotate the OpenRouter key under API connections',
    AI_PROVIDER_CREDITS: 'Top up the OpenRouter account',
    AI_MODEL_UNAVAILABLE: 'Pick another model or add a fallback under Models',
    AI_TIMEOUT: 'Raise the timeout or route to a faster model',
    AI_INVALID_OUTPUT: 'Try a model that supports structured output',
    AI_BUDGET_EXCEEDED: 'A budget or cost limit was reached',
    AI_QUOTA_EXCEEDED: 'A limit under Limits & plans was reached',
    AI_CREDITS_EXHAUSTED: 'The workspace has no credits left',
    AI_DISABLED: 'Switched off by a feature rule or the global switch',
    AI_NOT_CONFIGURED: 'No active OpenRouter key',
    AI_RATE_LIMITED: 'Per-minute limit; usually harmless',
    AI_DAILY_LIMIT_REACHED: 'A daily limit was reached',
  };
  return (
    <div className="space-y-4">
      <RangePicker value={range} onChange={setRange} />
      <LoadState error={error} loading={loading} has={Boolean(data)} onRetry={reload}>
        <Panel>
          <PlainTable
            columns={[
              { key: 'code', name: 'Code', render: (r) => <span className="font-mono text-xs">{r.code}</span> },
              { key: 'model', name: 'Model', render: (r) => <span className="font-mono text-xs">{r.model}</span> },
              { key: 'n', name: 'Count', right: true, render: (r) => r.n.toLocaleString() },
              { key: 'last', name: 'Last seen', render: (r) => when(r.last) },
              { key: 'what', name: 'What to do', render: (r) => <span className="text-muted-foreground">{hint[r.code] || r.sample || '—'}</span> },
            ]}
            rows={(data || []).map((r, i) => ({ ...r, id: `${r.code}-${r.model}-${i}` }))}
            empty="No failures or refusals in this period"
          />
        </Panel>
      </LoadState>
    </div>
  );
}

function Privacy({ canManage }: { canManage: boolean }) {
  const settings = useAdmin<any>(`${AI}/settings`);
  const platform = useAdmin<any>('/ai/settings');
  const [store, setStore] = useState<boolean | null>(null);
  const [chars, setChars] = useState('');
  const [previewDays, setPreviewDays] = useState('');
  const [logDays, setLogDays] = useState('');
  const [retries, setRetries] = useState('');
  const [timeout, setTimeout_] = useState('');
  const [dataCollection, setDataCollection] = useState('');
  const [confirm, setConfirm] = useState(false);
  const [running, setRunning] = useState<string | null>(null);
  const p = settings.data?.config.privacy;
  const engine = platform.data?.config || platform.data;
  const v = {
    store: store ?? p?.storePreviews ?? false,
    chars: chars || String(p?.previewChars ?? ''),
    previewDays: previewDays || String(p?.previewRetentionDays ?? ''),
    logDays: logDays || String(p?.requestRetentionDays ?? ''),
    retries: retries || String(engine?.maxRetries ?? ''),
    timeout: timeout || String(engine ? engine.requestTimeoutMs / 1000 : ''),
    dataCollection: dataCollection || engine?.provider?.dataCollection || 'allow',
  };
  return (
    <LoadState error={settings.error} loading={settings.loading} has={Boolean(p && engine)} onRetry={settings.reload}>
      <div className="grid max-w-4xl grid-cols-1 gap-6 md:grid-cols-2">
        <Panel title="Previews">
          <div className="space-y-4">
            <Check name="Keep redacted previews" hint="Short excerpts of input and answer for diagnosing failures. E-mail addresses, phone and account numbers, keys and secrets are removed first" checked={v.store} onChange={setStore} disabled={!canManage} />
            <Field name="Preview length, characters" type="number" value={v.chars} onChange={setChars} disabled={!canManage} />
            <Field name="Delete previews after, days" type="number" value={v.previewDays} onChange={setPreviewDays} disabled={!canManage} hint="1 to 90" />
          </div>
        </Panel>
        <Panel title="Retention and provider data">
          <div className="space-y-4">
            <Field name="Delete request log rows after, days" type="number" value={v.logDays} onChange={setLogDays} disabled={!canManage} hint="90 to 3650. Credit ledger entries keep their own amounts" />
            <Choice name="Providers that store or train on data" value={v.dataCollection} onChange={setDataCollection} disabled={!canManage} options={[['allow', 'Allowed'], ['deny', 'Never use them']]} />
          </div>
        </Panel>
        <Panel title="Retries and timeouts">
          <div className="space-y-4">
            <Field name="Retries per model" type="number" value={v.retries} onChange={setRetries} disabled={!canManage} hint="0 to 5, with backoff; 401 and 402 never retry" />
            <Field name="Text timeout, seconds" type="number" value={v.timeout} onChange={setTimeout_} disabled={!canManage} />
          </div>
        </Panel>
        <Panel title="Upkeep" hint="Runs every 30 minutes on its own">
          <p className="text-sm text-muted-foreground">Deletes expired previews and old log rows, records price changes, corrects credit charges made on estimates, and checks models and the key.</p>
          {canManage && (
            <Button
              className="mt-4"
              variant="secondary"
              onClick={async () => {
                setRunning('Running');
                try {
                  const r = await adminSend<any>('POST', `${AI}/upkeep`);
                  setRunning(`Done: ${r.previewsDeleted} previews and ${r.requestsDeleted} log rows deleted, ${r.priceChanges} price changes, ${r.creditCorrections} credit corrections`);
                } catch (e) {
                  setRunning((e as Error).message);
                }
              }}
            >
              Run now
            </Button>
          )}
          {running && <p className="mt-3 text-sm text-muted-foreground">{running}</p>}
        </Panel>
      </div>
      {canManage && (
        <Button className="mt-6" onClick={() => setConfirm(true)}>
          Save
        </Button>
      )}
      {confirm && (
        <ActionDialog
          title="Save privacy, retention and retries"
          confirm="Save"
          onClose={() => setConfirm(false)}
          onConfirm={async (reason) => {
            await adminSend('PUT', `${AI}/settings`, {
              privacy: { storePreviews: v.store, previewChars: Number(v.chars), previewRetentionDays: Number(v.previewDays), requestRetentionDays: Number(v.logDays) },
              reason,
            });
            await adminSend('PUT', '/ai/settings', {
              maxRetries: Number(v.retries),
              requestTimeoutMs: Math.round(Number(v.timeout) * 1000),
              provider: { ...engine.provider, dataCollection: v.dataCollection },
              reason,
            });
            await Promise.all([settings.reload(), platform.reload()]);
          }}
        />
      )}
      {!canManage && <Notice tone="info" className="mt-6">Your administrator role can view these settings but not change them.</Notice>}
    </LoadState>
  );
}
