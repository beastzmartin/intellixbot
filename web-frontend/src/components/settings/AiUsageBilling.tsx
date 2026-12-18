'use client';

/**
 * Settings → AI usage & billing. Read-only for workspace owners and admins: allowance, credits, limits and what
 * is left, charges by feature and member, activity, credit transactions, invoices and enabled features. Provider
 * costs, prices, keys, models and limits are managed by the platform; the only actions here are asking for more
 * credits or a higher limit, requesting an add-on pack, CSV exports and invoice downloads.
 */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Download } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { ActionDialog, Choice, Field, Meter, Panel, PlainTable, Stat, Status, Tabs } from '@/components/admin/kit';
import { Dot, RangePicker, Ranked, SpendChart, inr, lastDays, tokens, usd } from '@/components/admin/ai/shared';
import type { Range } from '@/components/admin/ai/shared';
import { label, money, when } from '@/lib/admin/format';
import { limitUnit, ownershipLabel, periodWord } from '@/lib/admin/ai-control';
import { aiBillingApi, AiBillingOverview, AiBillingRequest, AiUsageRow, exportPath, saveProtectedFile } from '@/lib/api/ai-billing.api';
import { useLiveRefresh } from '@/lib/hooks/useLiveRefresh';

type Tab = 'usage' | 'activity' | 'credits' | 'invoices' | 'requests' | 'features';

const errorText = (e: unknown) => (e as { message?: string })?.message || 'Something went wrong. Try again.';
const date = (d: string | null | undefined) => (d ? new Date(d).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '—');

export function AiUsageBilling({ workspaceId }: { workspaceId: string }) {
  const [overview, setOverview] = useState<AiBillingOverview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>('usage');
  const [asking, setAsking] = useState<null | 'CREDITS' | 'LIMIT_INCREASE' | 'ADDON'>(null);
  const [requestsKey, setRequestsKey] = useState(0);
  const [liveTick, setLiveTick] = useState(0);

  const load = useCallback(() => {
    setError(null);
    aiBillingApi.overview(workspaceId).then(setOverview, (e) => setError(errorText(e)));
  }, [workspaceId]);
  useEffect(load, [load]);
  // Credits, limits and charges move as members use AI: keep them current while the page is open
  const refresh = useCallback(() => {
    aiBillingApi.overview(workspaceId).then(setOverview, () => undefined);
    setLiveTick((t) => t + 1);
  }, [workspaceId]);
  useLiveRefresh(refresh, 30_000);

  if (error && !overview)
    return (
      <Panel>
        <p className="text-sm text-muted-foreground">
          {error}{' '}
          <button type="button" className="font-medium text-foreground underline" onClick={load}>
            Try again
          </button>
        </p>
      </Panel>
    );
  if (!overview) return <div className="h-64 animate-pulse rounded-2xl bg-muted/40" aria-busy="true" aria-label="Loading AI usage and billing" />;

  const o = overview;
  const credits = o.billing.mode === 'CREDITS';
  const lowCredit = credits && o.credits.balanceUsd < o.credits.lowBalanceUsd;
  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <h2 className="text-lg font-semibold">AI usage &amp; billing</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            {o.plan ? `${o.plan.name} · ` : ''}
            {o.billing.modeLabel}
            {o.billing.unlimited ? ' · no plan limits' : ''}
            {o.nextResetAt ? ` · next reset ${date(o.nextResetAt)}` : ''}
          </p>
        </div>
        {o.rights.canRequest && (
          <div className="flex flex-wrap gap-2">
            {credits && <Button onClick={() => setAsking('CREDITS')}>Request credits</Button>}
            <Button variant="secondary" onClick={() => setAsking('LIMIT_INCREASE')} disabled={!o.limits.length} title={o.limits.length ? undefined : 'No limits apply to this workspace'}>
              Request a higher limit
            </Button>
            {credits && (
              <Button variant="ghost" onClick={() => setAsking('ADDON')}>
                Add-on packs
              </Button>
            )}
          </div>
        )}
      </header>

      <Panel>
        <dl className="grid grid-cols-2 gap-x-8 lg:grid-cols-4">
          {credits ? (
            <Stat
              name="Credit balance"
              value={<span className={lowCredit ? 'text-warning' : undefined}>{usd(o.credits.balanceUsd)}</span>}
              note={o.credits.balanceInr !== null ? inr(o.credits.balanceInr) : `Included ${usd(o.credits.includedUsd)} · purchased ${usd(o.credits.purchasedUsd)}`}
            />
          ) : (
            <Stat name="Billing" value={o.billing.modeLabel} note={o.billing.mode === 'USAGE' ? 'Charges are invoiced each month' : 'No AI charges'} />
          )}
          <Stat name="Charged this month" value={usd(o.thisMonth.chargedUsd)} note={o.thisMonth.chargedInr !== null && o.thisMonth.chargedUsd > 0 ? inr(o.thisMonth.chargedInr) : `${o.thisMonth.requests.toLocaleString()} requests`} />
          <Stat
            name="Requests left"
            value={o.requestsRemaining === null ? 'No request limit' : o.requestsRemaining.toLocaleString()}
            note={`${o.thisMonth.succeeded.toLocaleString()} succeeded · ${o.thisMonth.failed.toLocaleString()} failed this month`}
          />
          <Stat
            name="Voice minutes"
            value={`${o.voice.usedMinutes.toLocaleString(undefined, { maximumFractionDigits: 1 })} used`}
            note={o.voice.remainingMinutes === null ? 'No voice limit' : `${o.voice.remainingMinutes.toLocaleString(undefined, { maximumFractionDigits: 1 })} min left`}
          />
        </dl>
        {credits && (o.credits.includedUsd > 0 || o.billing.monthlyIncludedUsd > 0 || o.credits.trialUsd > 0) && (
          <p className="mt-2 border-t border-border pt-3 text-xs text-muted-foreground">
            Included {usd(o.credits.includedUsd)} of {usd(o.billing.monthlyIncludedUsd)} this month
            {o.credits.trialUsd > 0 ? ` · trial ${usd(o.credits.trialUsd)}${o.billing.trialExpiresAt ? ` until ${date(o.billing.trialExpiresAt)}` : ''}` : ''}
            {' · purchased '}
            {usd(o.credits.purchasedUsd)}. Included credit is used first and expires at the end of the month.
          </p>
        )}
        {o.credentialGovernance && (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-3 border-t border-border pt-3 text-xs text-muted-foreground">
            <div className="flex flex-wrap items-center gap-3">
              <span>
                Credentials:{' '}
                <strong className="font-medium text-foreground">
                  {ownershipLabel(o.credentialGovernance.effectiveOwnership)}
                </strong>
              </span>
              <span>
                Fallback:{' '}
                <strong className="font-medium text-foreground">
                  {o.credentialGovernance.platformFallbackAllowed ? 'Platform-funded fallback allowed' : 'No platform-funded fallback'}
                </strong>
              </span>
              <span>
                Voice:{' '}
                <strong className="font-medium text-foreground">
                  {o.credentialGovernance.voiceProcessing === 'DEVICE_ONLY' ? 'On-device only' : 'Cloud & device allowed'}
                </strong>
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              {o.credentialGovernance.providers.map((p) => (
                <span key={p.provider} className="inline-flex items-center gap-1.5">
                  <Dot
                    tone={
                      p.effectiveOwnership === 'WORKSPACE' || p.effectiveOwnership === 'PLATFORM'
                        ? 'ok'
                        : p.effectiveOwnership === 'DISABLED'
                          ? 'warn'
                          : 'off'
                    }
                    label={`${p.label}: ${ownershipLabel(p.effectiveOwnership)}`}
                  />
                </span>
              ))}
            </div>
          </div>
        )}
      </Panel>

        {o.limits.length > 0 && (
        <Panel title="Limits" hint="Set by the platform for this workspace. Requests stop when a hard limit is reached">
          <ul className="grid grid-cols-1 gap-x-8 gap-y-4 md:grid-cols-2">
            {o.limits.map((l) => (
              <li key={l.id}>
                <Meter name={`${l.name} · per ${periodWord(l.period)}${l.enforcement === 'SOFT' ? ' (warning only)' : ''}`} used={l.used} limit={l.limit} />
                <p className="mt-1 text-xs text-muted-foreground">
                  {limitUnit(l.metric, l.remaining)} left · resets {date(l.resetsAt)}
                </p>
              </li>
            ))}
          </ul>
        </Panel>
      )}

      <Tabs
        tabs={[
          ['usage', 'Usage'],
          ['activity', 'Activity'],
          ['credits', 'Transactions'],
          ['invoices', 'Invoices'],
          ['requests', o.pendingRequests ? `Requests (${o.pendingRequests})` : 'Requests'],
          ['features', 'Features'],
        ]}
        value={tab}
        onChange={setTab}
      />
      {tab === 'usage' && <Usage workspaceId={workspaceId} tick={liveTick} />}
      {tab === 'activity' && <Activity workspaceId={workspaceId} tick={liveTick} />}
      {tab === 'credits' && <Transactions workspaceId={workspaceId} tick={liveTick} />}
      {tab === 'invoices' && <Invoices workspaceId={workspaceId} />}
      {tab === 'requests' && <Requests key={requestsKey} workspaceId={workspaceId} canRequest={o.rights.canRequest} onChanged={load} />}
      {tab === 'features' && <Features groups={o.features} />}

      {(asking === 'CREDITS' || asking === 'LIMIT_INCREASE') && (
        <RequestDialog
          kind={asking}
          workspaceId={workspaceId}
          limits={o.limits}
          onClose={() => setAsking(null)}
          onSent={() => {
            load();
            setRequestsKey((k) => k + 1);
            setTab('requests');
          }}
        />
      )}
      {asking === 'ADDON' && <AddonDialog workspaceId={workspaceId} onClose={() => setAsking(null)} />}
    </div>
  );
}

// ---- usage --------------------------------------------------------------------------------------------------

function useFilters() {
  const [range, setRange] = useState<Range>(lastDays(30));
  const [userId, setUserId] = useState('');
  const [feature, setFeature] = useState('');
  return { range, setRange, userId, setUserId, feature, setFeature, filter: { from: range.from, to: range.to, userId: userId || undefined, feature: feature || undefined } };
}

function Usage({ workspaceId, tick }: { workspaceId: string; tick: number }) {
  const f = useFilters();
  const [data, setData] = useState<{ totals: AiUsageRow; byFeature: AiUsageRow[]; byMember: AiUsageRow[]; byDay: AiUsageRow[] } | null>(null);
  const [members, setMembers] = useState<AiUsageRow[]>([]);
  const [features, setFeatures] = useState<AiUsageRow[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [exporting, setExporting] = useState<string | null>(null);
  useEffect(() => {
    setError(null);
    aiBillingApi.usage(workspaceId, f.filter).then(
      (d) => {
        setData(d);
        // Filter choices come from the unfiltered period, so picking one does not hide the others
        if (!f.userId) setMembers(d.byMember);
        if (!f.feature) setFeatures(d.byFeature);
      },
      (e) => setError(errorText(e)),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workspaceId, f.range.from, f.range.to, f.userId, f.feature, tick]);
  const download = async (dataset: 'requests' | 'members' | 'features' | 'credits') => {
    setExporting(dataset);
    try {
      await saveProtectedFile(exportPath(workspaceId, dataset, f.filter), `ai-${dataset}-${f.range.from}-${f.range.to}.csv`);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setExporting(null);
    }
  };
  const select = 'h-9 rounded-xl border border-border bg-input px-2.5 text-sm outline-none focus:border-primary';
  const t = data?.totals;
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <RangePicker value={f.range} onChange={f.setRange} />
          <select aria-label="Member" value={f.userId} onChange={(e) => f.setUserId(e.target.value)} className={select}>
            <option value="">All members</option>
            {members.map((m) => (
              <option key={m.key} value={m.key}>
                {m.label}
              </option>
            ))}
          </select>
          <select aria-label="Feature" value={f.feature} onChange={(e) => f.setFeature(e.target.value)} className={select}>
            <option value="">All features</option>
            {features.map((m) => (
              <option key={m.key} value={m.key}>
                {m.label}
              </option>
            ))}
          </select>
        </div>
        <div className="flex flex-wrap gap-2">
          {(['requests', 'members', 'features'] as const).map((d) => (
            <Button key={d} size="sm" variant="ghost" onClick={() => download(d)} loading={exporting === d}>
              <Download className="mr-1.5 h-4 w-4" strokeWidth={1.5} />
              {label(d)} CSV
            </Button>
          ))}
        </div>
      </div>
      {error && <p className="text-sm text-destructive">{error}</p>}
      {t && data && (
        <>
          <Panel>
            <dl className="mb-4 grid grid-cols-2 gap-x-8 border-b border-border pb-2 lg:grid-cols-4">
              <Stat name="Charged" value={usd(t.chargedUsd)} note={t.chargedInr !== null && t.chargedUsd > 0 ? inr(t.chargedInr) : undefined} />
              <Stat name="Requests" value={t.requests.toLocaleString()} note={`${t.failed.toLocaleString()} failed · ${t.retried.toLocaleString()} retried`} />
              <Stat name="Tokens in / out" value={`${tokens(t.promptTokens)} / ${tokens(t.completionTokens)}`} />
              <Stat name="Voice" value={`${t.audioMinutes.toLocaleString()} min`} />
            </dl>
            <SpendChart range={f.range} days={data.byDay.map((d) => ({ key: d.key, costUsd: d.chargedUsd, requests: d.requests, failed: d.failed }))} />
          </Panel>
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <Panel title="By feature" hint="Charges in the period">
              <Ranked items={data.byFeature.map((x) => ({ ...x }))} value="chargedUsd" format={usd} />
            </Panel>
            <Panel title="By member" hint="Charges in the period">
              <Ranked items={data.byMember.map((x) => ({ ...x }))} value="chargedUsd" format={usd} />
            </Panel>
          </div>
          <Panel title="Member detail">
            <PlainTable
              columns={[
                { key: 'label', name: 'Member' },
                { key: 'requests', name: 'Requests', right: true, render: (r) => r.requests.toLocaleString() },
                { key: 'failed', name: 'Failed', right: true, render: (r) => r.failed.toLocaleString() },
                { key: 'tokens', name: 'Tokens in / out', right: true, render: (r) => `${tokens(r.promptTokens)} / ${tokens(r.completionTokens)}` },
                { key: 'audio', name: 'Voice', right: true, render: (r) => `${r.audioMinutes} min` },
                { key: 'charged', name: 'Charged', right: true, render: (r) => usd(r.chargedUsd) },
              ]}
              rows={data.byMember.map((r) => ({ ...r, id: r.key }))}
              empty="No AI use in this period"
            />
          </Panel>
        </>
      )}
    </div>
  );
}

// ---- activity, transactions, invoices -----------------------------------------------------------------------

function Paged({ load, columns, empty, extra, tick = 0 }: { load: (page: number) => Promise<{ items: any[]; meta: { page: number; totalPages: number; total: number } }>; columns: any[]; empty: string; extra?: React.ReactNode; tick?: number }) {
  const [page, setPage] = useState(1);
  const [data, setData] = useState<{ items: any[]; meta: { page: number; totalPages: number; total: number } } | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setError(null);
    load(page).then(setData, (e) => setError(errorText(e)));
  }, [load, page, tick]);
  return (
    <div className="space-y-4">
      {extra}
      {error && <p className="text-sm text-destructive">{error}</p>}
      <Panel>
        <PlainTable columns={columns} rows={data?.items || []} empty={data ? empty : 'Loading…'} />
        {data && data.meta.totalPages > 1 && (
          <div className="mt-4 flex items-center justify-between text-xs text-muted-foreground">
            <span className="tabular-nums">
              Page {data.meta.page} of {data.meta.totalPages} · {data.meta.total.toLocaleString()} entries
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
    </div>
  );
}

function Activity({ workspaceId, tick }: { workspaceId: string; tick: number }) {
  const [range, setRange] = useState<Range>(lastDays(30));
  const load = useCallback((page: number) => aiBillingApi.activity(workspaceId, { from: range.from, to: range.to, page }), [workspaceId, range]);
  return (
    <Paged
      tick={tick}
      load={load}
      extra={<RangePicker value={range} onChange={setRange} />}
      empty="No AI activity in this period"
      columns={[
        { key: 'createdAt', name: 'Time', render: (r: any) => <span className="font-mono text-xs">{when(r.createdAt)}</span> },
        { key: 'userName', name: 'Member', render: (r: any) => r.userName || '—' },
        { key: 'feature', name: 'Feature', render: (r: any) => <span className="font-mono text-xs">{r.feature}</span> },
        { key: 'status', name: 'Result', render: (r: any) => <Status value={r.status} /> },
        { key: 'tokens', name: 'Tokens in / out', right: true, render: (r: any) => (r.audioSeconds ? `${Math.round(r.audioSeconds)} s audio` : `${tokens(r.inputTokens)} / ${tokens(r.outputTokens)}`) },
        { key: 'charged', name: 'Charged', right: true, render: (r: any) => (r.chargedUsd === null ? '—' : usd(r.chargedUsd)) },
      ]}
    />
  );
}

function Transactions({ workspaceId, tick }: { workspaceId: string; tick: number }) {
  const [range, setRange] = useState<Range>(lastDays(90));
  const [busy, setBusy] = useState(false);
  const load = useCallback((page: number) => aiBillingApi.credits(workspaceId, { from: range.from, to: range.to, page }), [workspaceId, range]);
  return (
    <Paged
      tick={tick}
      load={load}
      extra={
        <div className="flex flex-wrap items-center justify-between gap-2">
          <RangePicker value={range} onChange={setRange} />
          <Button
            size="sm"
            variant="ghost"
            loading={busy}
            onClick={async () => {
              setBusy(true);
              try {
                await saveProtectedFile(exportPath(workspaceId, 'credits', range), `ai-transactions-${range.from}-${range.to}.csv`);
              } finally {
                setBusy(false);
              }
            }}
          >
            <Download className="mr-1.5 h-4 w-4" strokeWidth={1.5} />
            Transactions CSV
          </Button>
        </div>
      }
      empty="No credit transactions in this period"
      columns={[
        { key: 'createdAt', name: 'Time', render: (r: any) => <span className="font-mono text-xs">{when(r.createdAt)}</span> },
        { key: 'entryType', name: 'Entry', render: (r: any) => (r.bucket === 'POSTPAID' && r.entryType === 'USAGE' ? 'Usage (billed monthly)' : label(r.entryType)) },
        { key: 'ref', name: 'Detail', render: (r: any) => <span className="text-xs text-muted-foreground">{r.reference || r.reason || '—'}</span> },
        { key: 'amount', name: 'Amount', right: true, render: (r: any) => <span className={r.amountUsd > 0 ? 'text-success' : undefined}>{r.amountUsd > 0 ? '+' : ''}{usd(r.amountUsd)}</span> },
        { key: 'after', name: 'Balance', right: true, render: (r: any) => (r.bucket === 'POSTPAID' ? '—' : usd(r.balanceAfterUsd)) },
      ]}
    />
  );
}

function Invoices({ workspaceId }: { workspaceId: string }) {
  const [data, setData] = useState<{ canDownload: boolean; items: any[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  useEffect(() => {
    aiBillingApi.invoices(workspaceId).then(setData, (e) => setError(errorText(e)));
  }, [workspaceId]);
  return (
    <Panel hint="Invoices for AI credits, add-ons and usage. They are also listed under Billing & plan">
      {error && <p className="mb-3 text-sm text-destructive">{error}</p>}
      <PlainTable
        columns={[
          { key: 'invoiceNumber', name: 'Invoice', render: (r) => <span className="font-mono text-xs">{r.invoiceNumber}</span> },
          { key: 'description', name: 'For' },
          { key: 'issuedAt', name: 'Issued', render: (r) => date(r.issuedAt) },
          { key: 'amount', name: 'Amount', right: true, render: (r) => money(Math.round(r.amount * 100), r.currency) },
          { key: 'status', name: 'Status', render: (r) => <Status value={r.status} /> },
          ...(data?.canDownload
            ? [
                {
                  key: 'pdf',
                  name: '',
                  render: (r: any) => (
                    <Button
                      size="sm"
                      variant="ghost"
                      loading={busy === r.id}
                      onClick={async () => {
                        setBusy(r.id);
                        try {
                          await saveProtectedFile(r.pdfPath, `${r.invoiceNumber}.pdf`);
                        } catch (e) {
                          setError(errorText(e));
                        } finally {
                          setBusy(null);
                        }
                      }}
                    >
                      PDF
                    </Button>
                  ),
                },
              ]
            : []),
        ]}
        rows={data?.items || []}
        empty={data ? 'No AI invoices yet' : 'Loading…'}
      />
    </Panel>
  );
}

// ---- requests ------------------------------------------------------------------------------------------------

function Requests({ workspaceId, canRequest, onChanged }: { workspaceId: string; canRequest: boolean; onChanged: () => void }) {
  const [rows, setRows] = useState<AiBillingRequest[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => aiBillingApi.requests(workspaceId).then(setRows, (e) => setError(errorText(e))), [workspaceId]);
  useEffect(() => {
    load();
  }, [load]);
  return (
    <Panel hint="A platform administrator approves or rejects each request. Credits arrive and limits change only after approval">
      {error && <p className="mb-3 text-sm text-destructive">{error}</p>}
      <PlainTable
        columns={[
          { key: 'createdAt', name: 'Asked', render: (r) => date(r.createdAt) },
          { key: 'kind', name: 'For', render: (r) => (r.kind === 'CREDITS' ? `${usd(r.creditsUsd)} of AI credit` : `${r.limit?.name || 'A limit'}: ${r.requestedLimitValue !== null ? limitUnit(r.limit?.metric || '', r.requestedLimitValue) : 'higher'}`) },
          { key: 'by', name: 'By', render: (r) => r.requestedBy || '—' },
          { key: 'status', name: 'Status', render: (r) => <Status value={r.status} /> },
          { key: 'note', name: 'Answer', render: (r) => <span className="text-xs text-muted-foreground">{r.decisionNote || (r.status === 'PENDING' ? 'Waiting' : '—')}</span> },
          ...(canRequest
            ? [
                {
                  key: 'x',
                  name: '',
                  render: (r: any) =>
                    r.status === 'PENDING' ? (
                      <button
                        type="button"
                        className="text-xs text-muted-foreground hover:text-destructive"
                        onClick={async () => {
                          try {
                            await aiBillingApi.cancelRequest(workspaceId, r.id);
                            await load();
                            onChanged();
                          } catch (e) {
                            setError(errorText(e));
                          }
                        }}
                      >
                        Cancel
                      </button>
                    ) : null,
                },
              ]
            : []),
        ]}
        rows={rows || []}
        empty={rows ? 'No requests yet' : 'Loading…'}
      />
    </Panel>
  );
}

function RequestDialog({ kind, workspaceId, limits, onClose, onSent }: { kind: 'CREDITS' | 'LIMIT_INCREASE'; workspaceId: string; limits: AiBillingOverview['limits']; onClose: () => void; onSent: () => void }) {
  const [amount, setAmount] = useState('');
  const [limitId, setLimitId] = useState(limits[0]?.id || '');
  const [value, setValue] = useState('');
  const [message, setMessage] = useState('');
  const [reference, setReference] = useState('');
  const limit = limits.find((l) => l.id === limitId);
  const valid = message.trim().length >= 3 && (kind === 'CREDITS' ? Number(amount) > 0 : Boolean(limitId) && (!value || Number(value) > (limit?.limit ?? 0)));
  return (
    <ActionDialog
      title={kind === 'CREDITS' ? 'Request AI credits' : 'Request a higher limit'}
      description={kind === 'CREDITS' ? 'Pay the platform outside the app if they asked you to, and add the reference. Credits are added once the payment is confirmed.' : 'The platform decides the new limit. Nothing changes until it is approved.'}
      confirm="Send request"
      reason={false}
      disabled={!valid}
      onClose={onClose}
      onConfirm={async () => {
        await aiBillingApi.createRequest(workspaceId, {
          kind,
          message: message.trim(),
          ...(kind === 'CREDITS' ? { creditsUsd: Number(amount), paymentReference: reference.trim() || undefined } : { limitId, requestedLimitValue: value ? Number(value) : undefined }),
        });
        onSent();
      }}
    >
      {kind === 'CREDITS' ? (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field name="Credit, USD" type="number" value={amount} onChange={setAmount} required />
          <Field name="Payment reference" value={reference} onChange={setReference} hint="Optional: UTR or transfer id" />
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Choice name="Limit" value={limitId} onChange={setLimitId} options={limits.map((l) => [l.id, `${l.name} (${limitUnit(l.metric, l.limit)} per ${periodWord(l.period)})`] as [string, string])} />
          <Field name="New limit" type="number" value={value} onChange={setValue} hint={limit ? `Now ${limitUnit(limit.metric, limit.limit)}` : undefined} />
        </div>
      )}
      <Field name="Why you need it" rows={3} value={message} onChange={setMessage} required />
    </ActionDialog>
  );
}

function AddonDialog({ workspaceId, onClose }: { workspaceId: string; onClose: () => void }) {
  const [data, setData] = useState<{ plans: any[]; orders: any[] } | null>(null);
  const [pick, setPick] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    aiBillingApi.addons(workspaceId).then(
      (d) => {
        setData(d);
        setPick(d.plans[0]?.id || '');
      },
      (e) => setError(errorText(e)),
    );
  }, [workspaceId]);
  const pending = useMemo(() => (data?.orders || []).filter((o) => o.status === 'PENDING'), [data]);
  return (
    <ActionDialog
      title="AI add-on packs"
      description="Choose a pack and pay the platform as they instruct. The credit is added when they approve the request."
      confirm="Request pack"
      reason={false}
      disabled={!pick}
      onClose={onClose}
      onConfirm={() => aiBillingApi.requestAddon(workspaceId, pick, note.trim() || undefined)}
    >
      {error && <p className="text-sm text-destructive">{error}</p>}
      {data && !data.plans.length && <p className="text-sm text-muted-foreground">No add-on packs are offered right now. Use Request credits instead.</p>}
      <ul className="space-y-2" role="radiogroup" aria-label="Pack">
        {(data?.plans || []).map((p) => (
          <li key={p.id}>
            <label className="flex cursor-pointer items-center justify-between gap-4 rounded-xl border border-border px-4 py-3 transition-colors has-[:checked]:border-primary has-[:checked]:bg-surface-hover">
              <span className="flex items-center gap-3">
                <input type="radio" name="pack" value={p.id} checked={pick === p.id} onChange={() => setPick(p.id)} className="accent-[var(--primary)]" />
                <span>
                  <span className="block text-sm font-medium">{p.name}</span>
                  <span className="block text-xs text-muted-foreground">{usd(p.creditsUsd)} of AI credit{p.description ? ` · ${p.description}` : ''}</span>
                </span>
              </span>
              <span className="text-sm tabular-nums">{money(p.priceMinor, p.currency)}</span>
            </label>
          </li>
        ))}
      </ul>
      {pending.length > 0 && <p className="text-xs text-muted-foreground">{pending.length} pack request{pending.length > 1 ? 's' : ''} waiting for approval</p>}
      <Field name="Note" rows={2} value={note} onChange={setNote} hint="Optional, for example the payment reference" />
    </ActionDialog>
  );
}

// ---- features ------------------------------------------------------------------------------------------------

function Features({ groups }: { groups: AiBillingOverview['features'] }) {
  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
      {groups.map((g) => (
        <Panel key={g.key} title={g.label}>
          <ul className="space-y-2.5 text-sm">
            {g.features.map((f) => (
              <li key={f.key} className="flex items-start justify-between gap-3">
                <span className="min-w-0">{f.label}</span>
                <span className="shrink-0 text-xs text-muted-foreground" title={f.reason || undefined}>
                  <Dot tone={f.available ? 'ok' : 'off'} label={f.available ? 'On' : 'Unavailable'} />
                </span>
              </li>
            ))}
          </ul>
          {g.features.some((f) => f.reason) && (
            <p className="mt-3 border-t border-border pt-3 text-xs text-muted-foreground">{Array.from(new Set(g.features.map((f) => f.reason).filter(Boolean))).join(' ')}</p>
          )}
        </Panel>
      ))}
    </div>
  );
}
