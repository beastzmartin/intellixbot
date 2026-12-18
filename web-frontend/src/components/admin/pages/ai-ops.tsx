'use client';

/**
 * AI Control Center:
 * - AiOverviewPage: Multi-provider telemetry, date/provider filters, credit & cost breakdown, catalog & alerts.
 * - AiConnectionsPage: Independent OpenRouter & Groq credentials, multi-provider routing, speech/vision/tools,
 *   live 24h provider health, circuit-breaker snapshot/reset, and masked key event history.
 * - AiTestingPage: Controlled multi-modal AI playground (Text, Structured JSON, STT, Translation, Speech, Vision,
 *   Route check) routed through production governance & ledger + Provider Smoke Tests.
 */
import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import {
  Activity,
  AlertTriangle,
  Cpu,
  FlaskConical,
  Gauge,
  KeyRound,
  RefreshCw,
  ShieldAlert,
  Zap,
} from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Notice } from '@/components/auth/AuthShell';
import { useAdminAccess } from '@/components/admin/AdminShell';
import {
  ActionDialog,
  Check,
  Choice,
  Field,
  LoadState,
  PageHeader,
  Panel,
  PlainTable,
  Stat,
  Status,
  adminSend,
  useAdmin,
} from '@/components/admin/kit';
import {
  EmptyState,
  PremiumPage,
  SegmentedTabs,
  StatCard,
  StatusPill,
} from '@/components/premium/kit';
import { label, queryString, when } from '@/lib/admin/format';
import { lastDays, type Range } from '@/lib/admin/ai-control';
import {
  AI,
  AI_LIVE_MS,
  AI_PROVIDERS,
  Dot,
  KeyValue,
  RangePicker,
  adminDelete,
  healthLabel,
  healthTone,
  inr,
  ms,
  pct,
  providerLabel,
  rangeQuery,
  tokens,
  usd,
} from '@/components/admin/ai/shared';

const SEVERITY_TONE: Record<string, 'ok' | 'warn' | 'bad' | 'off'> = {
  INFO: 'off',
  WARNING: 'warn',
  CRITICAL: 'bad',
};

export function AlertList({ alerts, onAck }: { alerts: any[]; onAck?: (id: string) => void }) {
  if (!alerts.length) {
    return (
      <p className="py-6 text-center text-sm text-muted-foreground">No open alerts</p>
    );
  }
  return (
    <ul className="divide-y divide-border">
      {alerts.map((a) => (
        <li key={a.id} className="flex items-start justify-between gap-4 py-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-sm">
              <Dot tone={a.status === 'OPEN' ? SEVERITY_TONE[a.severity] || 'warn' : 'off'} />
              <span className="font-medium">{label(a.kind)}</span>
              {a.workspaceName && (
                <span className="truncate text-muted-foreground">· {a.workspaceName}</span>
              )}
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
  const [range, setRange] = useState<Range>(lastDays(30));
  const [provider, setProvider] = useState<'ALL' | 'OPENROUTER' | 'GROQ'>('ALL');
  const overview = useAdmin<any>(`${AI}/overview`, { live: AI_LIVE_MS });
  const usage = useAdmin<any>(
    `${AI}/usage${rangeQuery(range, {
      transportProvider: provider === 'ALL' ? undefined : provider,
    })}`,
    { live: AI_LIVE_MS },
  );
  const [kill, setKill] = useState(false);

  const d = overview.data;
  const u = usage.data;
  const reloadAll = () => Promise.all([overview.reload(), usage.reload()]);

  const catalogTotal = (d?.catalog || [])
    .filter((c: any) => c.available)
    .reduce((s: number, c: any) => s + c.count, 0);
  const openBreakers = (d?.circuitBreakers || []).filter((b: any) => b.state === 'OPEN').length;
  const totalTokens = (u?.promptTokens ?? d?.monthToDate?.totalTokens ?? 0) +
    (u?.completionTokens ?? 0);

  return (
    <PremiumPage flush width="max-w-none">
      <PageHeader
        icon={Gauge}
        title="AI Control Center Overview"
        hint="Unified telemetry, provider health, model availability, cost verification, and open operational alerts across OpenRouter and Groq"
        actions={
          d &&
          can('ai.manage') && (
            <Button variant={d.enabled ? 'destructive' : 'primary'} onClick={() => setKill(true)}>
              {d.enabled ? 'Switch all AI off' : 'Switch AI back on'}
            </Button>
          )
        }
      />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <RangePicker value={range} onChange={setRange} />
        <SegmentedTabs<'ALL' | 'OPENROUTER' | 'GROQ'>
          label="Filter by provider"
          value={provider}
          onChange={setProvider}
          items={[
            { id: 'ALL', label: 'All providers' },
            { id: 'OPENROUTER', label: 'OpenRouter' },
            { id: 'GROQ', label: 'Groq' },
          ]}
        />
      </div>

      <LoadState error={overview.error || usage.error} loading={overview.loading && !d} has={Boolean(d)} onRetry={reloadAll}>
        {d && (
          <div className="space-y-6">
            {!d.enabled && (
              <Notice>
                AI is switched off globally for every workspace. Requests are refused until switched back on.
              </Notice>
            )}

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <StatCard
                icon={Zap}
                tone="primary"
                label="Requests & invocations"
                value={u ? u.requests.toLocaleString() : d.monthToDate.requests.toLocaleString()}
                hint={
                  u
                    ? `${u.succeeded.toLocaleString()} ok · ${u.failed.toLocaleString()} failed · ${(u.providerInvocations ?? u.succeeded + u.failed).toLocaleString()} calls`
                    : `${d.monthToDate.succeeded?.toLocaleString() ?? 0} ok · ${d.monthToDate.failed.toLocaleString()} failed`
                }
              />
              <StatCard
                icon={Cpu}
                tone="info"
                label="Tokens & audio · speech"
                value={u ? tokens(totalTokens) : tokens(d.monthToDate.totalTokens)}
                hint={
                  u
                    ? `${u.audioMinutes.toLocaleString()} min audio · ${(u.speechChars ?? 0).toLocaleString()} TTS chars`
                    : `${Math.round((d.monthToDate.audioSeconds ?? 0) / 60)} min audio · ${(d.monthToDate.speechChars ?? 0).toLocaleString()} TTS chars`
                }
              />
              <StatCard
                icon={Activity}
                tone={u?.uncertainCostUsd > 0 ? 'warning' : 'success'}
                label="Provider spend (selected period)"
                value={u ? usd(u.costUsd) : usd(d.monthToDate.costUsd)}
                hint={
                  u
                    ? `Finalized ${usd(u.finalizedCostUsd ?? u.costUsd)} · est ${usd(u.costStillEstimatedUsd)} · unc ${usd(u.uncertainCostUsd ?? 0)}`
                    : d.monthToDate.costInr !== null
                      ? inr(d.monthToDate.costInr)
                      : 'INR rate not configured'
                }
              />
              <StatCard
                icon={openBreakers > 0 || d.openAlertCount > 0 ? AlertTriangle : Gauge}
                tone={openBreakers > 0 ? 'danger' : d.openAlertCount > 0 ? 'warning' : 'neutral'}
                label="Credits billed & system state"
                value={u ? usd(u.chargedUsd) : usd(d.monthToDate.chargedUsd)}
                hint={`${catalogTotal.toLocaleString()} models active · ${openBreakers} open circuits · ${d.openAlertCount} alerts`}
              />
            </div>

            <div className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,1fr)_380px]">
              <div className="space-y-6">
                <Panel
                  title="Providers & Credentials"
                  hint="Independent provider activation and key health"
                  actions={
                    <Link href="/super-admin/ai/connections" className="text-sm text-primary hover:underline">
                      Manage providers
                    </Link>
                  }
                >
                  <PlainTable
                    columns={[
                      {
                        key: 'provider',
                        name: 'Provider',
                        render: (r) => <span className="font-medium">{providerLabel(r.provider)}</span>,
                      },
                      {
                        key: 'enabled',
                        name: 'Switch',
                        render: (r) => (
                          <StatusPill tone={r.enabled ? 'success' : 'neutral'}>
                            {r.enabled ? 'Enabled' : 'Disabled'}
                          </StatusPill>
                        ),
                      },
                      {
                        key: 'cred',
                        name: 'Credential',
                        render: (r) =>
                          r.credential?.configured ? (
                            <Dot
                              tone={r.credential.disabledAt ? 'warn' : r.credential.status === 'FAILED' ? 'bad' : 'ok'}
                              label={
                                r.credential.disabledAt
                                  ? 'Key disabled'
                                  : r.credential.hint || 'From environment'
                              }
                            />
                          ) : (
                            <Dot tone="off" label="Not configured" />
                          ),
                      },
                      {
                        key: 'verified',
                        name: 'Last verified',
                        render: (r) => (
                          <span className="text-xs text-muted-foreground">
                            {r.credential?.verifiedAt ? when(r.credential.verifiedAt) : '—'}
                          </span>
                        ),
                      },
                    ]}
                    rows={(d.providers || []).map((p: any) => ({ ...p, id: p.provider }))}
                    empty="No providers"
                  />
                </Panel>

                <Panel
                  title="Open operational alerts"
                  hint={`${d.openAlertCount} unresolved`}
                  actions={
                    <Link href="/super-admin/ai/usage" className="text-sm text-primary hover:underline">
                      Usage & costs
                    </Link>
                  }
                >
                  <AlertList
                    alerts={d.alerts}
                    onAck={
                      can('ai.manage')
                        ? async (id) => {
                            await adminSend('POST', `${AI}/alerts/${id}/acknowledge`);
                            await reloadAll();
                          }
                        : undefined
                    }
                  />
                </Panel>
              </div>

              <div className="space-y-6">
                <Panel title="Month-to-date summary" hint="Across all workspaces">
                  <KeyValue
                    items={[
                      ['Total requests (MTD)', d.monthToDate.requests.toLocaleString()],
                      ['Succeeded · failed', `${(d.monthToDate.succeeded ?? 0).toLocaleString()} · ${d.monthToDate.failed.toLocaleString()}`],
                      ['Provider invocations', (d.monthToDate.providerInvocations ?? d.monthToDate.requests).toLocaleString()],
                      ['Active workspaces', d.monthToDate.workspaces.toLocaleString()],
                      ['Platform budget', d.monthToDate.platformBudgetUsd === null ? 'No limit' : usd(d.monthToDate.platformBudgetUsd)],
                      ['Customer charges (MTD)', usd(d.monthToDate.chargedUsd)],
                      ['Provider spend (MTD)', usd(d.monthToDate.costUsd)],
                      ['Uncertain exposure (MTD)', usd(d.monthToDate.uncertainCostUsd)],
                      ['USD → INR rate', d.usdInrRate ? `₹${d.usdInrRate.rate}` : 'Unavailable (not configured)'],
                    ]}
                  />
                </Panel>

                <Panel title="Model availability & governance">
                  <KeyValue
                    items={[
                      ['Global AI switch', d.enabled ? 'Enabled' : 'Switched off'],
                      ['Default routing scope', d.routingStrategy || 'AUTO'],
                      ['Cross-provider fallback', d.crossProviderFallback ? 'Allowed' : 'Disabled'],
                      ['Speech synthesis · Vision · Tools', `${d.speechEnabled ? 'On' : 'Off'} · ${d.visionEnabled ? 'On' : 'Off'} · ${d.toolsEnabled ? 'On' : 'Off'}`],
                      ['Platform feature rules', d.counts.platformPolicies],
                      ['Active quotas & limits', d.counts.activeLimits],
                      ['Custom feature routes', d.counts.featureRoutes],
                      [
                        'Pending add-on orders',
                        d.pendingAddonOrders ? (
                          <Link className="text-primary hover:underline" href="/super-admin/ai/billing">
                            {d.pendingAddonOrders}
                          </Link>
                        ) : (
                          0
                        ),
                      ],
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
          description={
            d.enabled
              ? 'Every AI feature stops for every workspace at once. Requests already in progress finish.'
              : 'AI features resume under current policies, limits and budgets.'
          }
          confirm={d.enabled ? 'Switch off' : 'Switch on'}
          danger={d.enabled}
          onClose={() => setKill(false)}
          onConfirm={async (reason) => {
            await adminSend('PUT', `${AI}/kill-switch`, { enabled: !d.enabled, reason });
            await reloadAll();
          }}
        />
      )}
    </PremiumPage>
  );
}

// ==== Providers, Credentials & Operational Health ==================================================================

export function AiConnectionsPage() {
  const { can } = useAdminAccess();
  const canManage = can('ai.manage');
  const health = useAdmin<any>(`${AI_PROVIDERS}/health`, { live: AI_LIVE_MS });
  const legacyConn = useAdmin<any>(`${AI}/connection`);
  const modelsRes = useAdmin<any[]>(`${AI}/models?availability=AVAILABLE&onlyEnabled=true`);

  const [keyModal, setKeyModal] = useState<null | { provider: 'OPENROUTER' | 'GROQ'; hasKey: boolean }>(null);
  const [apiKey, setApiKey] = useState('');
  const [keyStateModal, setKeyStateModal] = useState<null | { provider: 'OPENROUTER' | 'GROQ'; disable: boolean }>(null);
  const [removeKeyModal, setRemoveKeyModal] = useState<null | 'OPENROUTER' | 'GROQ'>(null);
  const [resetCircuitModal, setResetCircuitModal] = useState<null | 'OPENROUTER' | 'GROQ'>(null);
  const [routingDialog, setRoutingDialog] = useState(false);
  const [routingDraft, setRoutingDraft] = useState<any>({});
  const [speechDialog, setSpeechDialog] = useState(false);
  const [speechDraft, setSpeechDraft] = useState<any>({});
  const [intelDialog, setIntelDialog] = useState(false);
  const [intelDraft, setIntelDraft] = useState<any>({});
  const [opFeedback, setOpFeedback] = useState<{ tone: 'info' | 'error'; msg: string } | null>(null);
  const [busyOp, setBusyOp] = useState<string | null>(null);

  const d = health.data;
  const reloadAll = () => Promise.all([health.reload(), legacyConn.reload()]);

  const testProvider = async (p: 'OPENROUTER' | 'GROQ') => {
    setBusyOp(`test:${p}`);
    setOpFeedback(null);
    try {
      const r = await adminSend<any>('POST', `${AI_PROVIDERS}/${p.toLowerCase()}/key/test`);
      setOpFeedback({
        tone: 'info',
        msg: `${providerLabel(p)} key verified (${r.modelCount ?? 0} models visible, origin: ${r.origin || 'DATABASE'}).`,
      });
      await reloadAll();
    } catch (e) {
      setOpFeedback({ tone: 'error', msg: (e as Error).message });
      await reloadAll();
    } finally {
      setBusyOp(null);
    }
  };

  const syncProvider = async (p: 'OPENROUTER' | 'GROQ') => {
    setBusyOp(`sync:${p}`);
    setOpFeedback(null);
    try {
      const r = await adminSend<any>('POST', `${AI_PROVIDERS}/${p.toLowerCase()}/models/sync`);
      const detail =
        p === 'GROQ'
          ? `${r.result?.listed ?? 0} Groq models synced (${r.result?.added ?? 0} added, ${r.result?.retired ?? 0} retired)`
          : `${r.result?.text ?? 0} text & ${r.result?.transcription ?? 0} STT models synced`;
      setOpFeedback({ tone: 'info', msg: `${providerLabel(p)} catalog updated: ${detail}.` });
      await reloadAll();
    } catch (e) {
      setOpFeedback({ tone: 'error', msg: (e as Error).message });
    } finally {
      setBusyOp(null);
    }
  };

  const toggleProviderSwitch = async (p: 'OPENROUTER' | 'GROQ', nextEnabled: boolean) => {
    setBusyOp(`switch:${p}`);
    setOpFeedback(null);
    try {
      await adminSend('PUT', `${AI_PROVIDERS}/routing`, {
        providers: { [p]: { enabled: nextEnabled } },
        reason: `${nextEnabled ? 'Enable' : 'Disable'} ${providerLabel(p)} transport from Providers page`,
      });
      await reloadAll();
    } catch (e) {
      setOpFeedback({ tone: 'error', msg: (e as Error).message });
    } finally {
      setBusyOp(null);
    }
  };

  const speechModels = (modelsRes.data || []).filter((m) => m.kind === 'SPEECH' && m.enabled);
  const visionModels = (modelsRes.data || []).filter(
    (m) =>
      m.kind === 'TEXT' &&
      m.enabled &&
      (m.provider === 'OPENROUTER'
        ? (m.inputModalities || []).includes('image')
        : Boolean(m.capabilities?.vision)),
  );
  const pickedSpeech = speechModels.find((m) => m.id === speechDraft.defaultSpeechModel);
  const speechVoices: string[] = pickedSpeech?.capabilities?.voices || [];

  const openRouterKeyError =
    keyModal?.provider === 'OPENROUTER' && apiKey.trim() && !/^sk-or-/.test(apiKey.trim())
      ? 'OpenRouter keys usually begin with sk-or-.'
      : keyModal?.provider === 'GROQ' && apiKey.trim() && !/^gsk_/.test(apiKey.trim())
        ? 'Groq API keys begin with gsk_.'
        : undefined;

  return (
    <PremiumPage flush width="max-w-none">
      <PageHeader
        icon={KeyRound}
        title="Providers, Credentials & Health"
        hint="Independent credential storage, multi-provider routing policies, live error/429/timeout telemetry, and circuit-breaker state"
        actions={
          <Button variant="secondary" onClick={() => void reloadAll()} loading={health.loading}>
            <RefreshCw className="h-3.5 w-3.5" aria-hidden />
            Refresh health
          </Button>
        }
      />

      {opFeedback && (
        <Notice tone={opFeedback.tone} className="mb-2">
          {opFeedback.msg}
        </Notice>
      )}
      {!canManage && (
        <Notice tone="info" className="mb-2">
          Read-only view (`ai.read`). Modifying credentials, routing switches or resetting circuits requires `ai.manage`.
        </Notice>
      )}

      <LoadState error={health.error} loading={health.loading && !d} has={Boolean(d)} onRetry={reloadAll}>
        {d && (
          <div className="space-y-6">
            {/* Independent Provider Cards */}
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
              {(d.providers || []).map((p: any) => {
                const cred = p.credential || {};
                const m24 = p.metrics24h || {};
                const openCircuits = (p.circuitBreakers || []).filter((c: any) => c.state === 'OPEN').length;
                const isOr = p.provider === 'OPENROUTER';
                const orConn = isOr ? legacyConn.data?.connection : null;
                return (
                  <Panel
                    key={p.provider}
                    title={p.label}
                    hint={p.capabilities?.join(' · ') || undefined}
                    actions={
                      <StatusPill tone={healthTone(p.healthState) === 'ok' ? 'success' : healthTone(p.healthState) === 'bad' ? 'danger' : healthTone(p.healthState) === 'warn' ? 'warning' : 'neutral'}>
                        {healthLabel(p.healthState)}
                      </StatusPill>
                    }
                  >
                    {p.configurationError && (
                      <Notice tone="error" className="mb-4">
                        Provider configuration blocked: {p.configurationError}
                      </Notice>
                    )}
                    {cred.status === 'FAILED' && cred.lastError && (
                      <Notice tone="error" className="mb-4">
                        Credential verification error: {cred.lastError}
                      </Notice>
                    )}

                    <KeyValue
                      items={[
                        [
                          'Transport switch',
                          canManage ? (
                            <button
                              type="button"
                              disabled={busyOp === `switch:${p.provider}`}
                              onClick={() => void toggleProviderSwitch(p.provider, !p.enabled)}
                              className="text-sm font-medium text-primary hover:underline disabled:opacity-50"
                            >
                              {p.enabled ? 'Enabled (click to switch off)' : 'Disabled (click to switch on)'}
                            </button>
                          ) : p.enabled ? (
                            'Enabled'
                          ) : (
                            'Disabled'
                          ),
                        ],
                        [
                          'Credential',
                          cred.configured ? (
                            <Dot
                              tone={cred.disabledAt ? 'warn' : cred.status === 'FAILED' ? 'bad' : 'ok'}
                              label={
                                cred.disabledAt
                                  ? `Disabled (${cred.hint || 'env'})`
                                  : cred.hint
                                    ? `${cred.hint} (${cred.origin || 'DB'})`
                                    : 'Environment key'
                              }
                            />
                          ) : (
                            <Dot tone="off" label="Not configured" />
                          ),
                        ],
                        ['Last verified', cred.verifiedAt ? when(cred.verifiedAt) : 'Never verified'],
                        [
                          'Model catalog',
                          `${p.catalog?.available ?? 0} available · ${p.catalog?.unavailable ?? 0} retired · synced ${p.catalog?.lastSyncedAt ? when(p.catalog.lastSyncedAt) : 'never'}`,
                        ],
                        [
                          '24h invocations · error rate',
                          `${(m24.invocations ?? 0).toLocaleString()} · ${pct(m24.errorRatePct)}`,
                        ],
                        [
                          '24h 429 rate limits · timeouts',
                          `${(m24.rateLimited ?? 0).toLocaleString()} · ${(m24.timeouts ?? 0).toLocaleString()}`,
                        ],
                        [
                          '24h p50 · p95 latency',
                          m24.p50LatencyMs != null
                            ? `${ms(m24.p50LatencyMs)} · ${ms(m24.p95LatencyMs)}`
                            : m24.succeeded > 0
                              ? `Insufficient samples (${m24.succeeded}/5)`
                              : 'Unavailable',
                        ],
                        ['Active circuit breakers', openCircuits],
                      ]}
                    />

                    {isOr && orConn?.state === 'CONNECTED' && (
                      <div className="mt-4 grid grid-cols-3 gap-3 rounded-xl border border-border/70 bg-muted/40 p-3 text-xs">
                        <div>
                          <p className="text-muted-foreground">Key limit left</p>
                          <p className="mt-0.5 font-semibold tabular-nums">
                            {orConn.limitRemainingUsd === null ? 'No limit' : usd(orConn.limitRemainingUsd)}
                          </p>
                        </div>
                        <div>
                          <p className="text-muted-foreground">Account credits</p>
                          <p className="mt-0.5 font-semibold tabular-nums">
                            {orConn.creditsRemainingUsd == null ? 'Unavailable' : usd(orConn.creditsRemainingUsd)}
                          </p>
                        </div>
                        <div>
                          <p className="text-muted-foreground">Used on key</p>
                          <p className="mt-0.5 font-semibold tabular-nums">{usd(orConn.usageUsd)}</p>
                        </div>
                      </div>
                    )}

                    {canManage && (
                      <div className="mt-4 flex flex-wrap gap-2">
                        <Button
                          size="sm"
                          onClick={() => {
                            setApiKey('');
                            setKeyModal({ provider: p.provider, hasKey: Boolean(cred.configured) });
                          }}
                        >
                          {cred.configured ? 'Rotate key' : 'Configure key'}
                        </Button>
                        <Button
                          size="sm"
                          variant="secondary"
                          disabled={!cred.configured || Boolean(cred.disabledAt)}
                          loading={busyOp === `test:${p.provider}`}
                          onClick={() => void testProvider(p.provider)}
                        >
                          Test connection
                        </Button>
                        <Button
                          size="sm"
                          variant="secondary"
                          loading={busyOp === `sync:${p.provider}`}
                          onClick={() => void syncProvider(p.provider)}
                        >
                          Sync catalog
                        </Button>
                        {cred.configured && (
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() =>
                              setKeyStateModal({
                                provider: p.provider,
                                disable: !cred.disabledAt,
                              })
                            }
                          >
                            {cred.disabledAt ? 'Enable credential' : 'Disable credential'}
                          </Button>
                        )}
                        {cred.origin === 'DATABASE' && (
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => setRemoveKeyModal(p.provider)}
                          >
                            Remove key
                          </Button>
                        )}
                        {(p.circuitBreakers || []).length > 0 && (
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => setResetCircuitModal(p.provider)}
                          >
                            Reset circuit
                          </Button>
                        )}
                      </div>
                    )}
                  </Panel>
                );
              })}
            </div>

            {/* Policy Cards: Routing, Speech, Structured Intelligence */}
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
              <Panel
                title="Multi-provider routing"
                hint="Controls fallback boundaries & BYOK policy"
                actions={
                  canManage && (
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => {
                        setRoutingDraft({ ...d.routing });
                        setRoutingDialog(true);
                      }}
                    >
                      Edit
                    </Button>
                  )
                }
              >
                <KeyValue
                  items={[
                    ['Provider scope', d.routing.routingStrategy],
                    ['Cross-provider fallback', d.routing.crossProviderFallback ? 'Allowed' : 'Disabled'],
                    ['Free → paid text fallback', d.routing.textPaidFallback ? 'Allowed' : 'Blocked'],
                    ['Workspace provider choice', d.routing.allowWorkspaceProviderChoice ? 'Allowed' : 'Locked by platform'],
                    ['Workspace BYOK allowed', d.routing.allowWorkspaceKeys ? 'Yes' : 'Disabled'],
                  ]}
                />
              </Panel>

              <Panel
                title="Speech synthesis (TTS)"
                hint="Opt-in spoken responses (WAV)"
                actions={
                  canManage && (
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => {
                        setSpeechDraft({ ...d.speech });
                        setSpeechDialog(true);
                      }}
                    >
                      Edit
                    </Button>
                  )
                }
              >
                <KeyValue
                  items={[
                    ['Status', d.speech.speechEnabled ? <Dot tone="ok" label="Enabled" /> : <Dot tone="off" label="Off" />],
                    ['Default model', d.speech.defaultSpeechModel || 'Not selected'],
                    ['Default voice', d.speech.defaultSpeechVoice || 'Not selected'],
                    ['WhatsApp voice notes', 'Blocked (requires Opus/OGG converter)'],
                  ]}
                />
              </Panel>

              <Panel
                title="Vision & Tool Calling"
                hint="Safety boundaries for images & server tools"
                actions={
                  canManage && (
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => {
                        setIntelDraft({ ...d.intelligence });
                        setIntelDialog(true);
                      }}
                    >
                      Edit
                    </Button>
                  )
                }
              >
                <KeyValue
                  items={[
                    ['Tool calling (assistant lookups)', d.intelligence.toolsEnabled ? 'Enabled' : 'Disabled'],
                    ['Max tool execution hops', d.intelligence.maxToolHops ?? 3],
                    ['Agent deadline', ms(d.intelligence.agentDeadlineMs)],
                    ['Vision (image input)', d.intelligence.visionEnabled ? 'Enabled' : 'Disabled'],
                    ['Default vision model', d.intelligence.defaultVisionModel || 'Not set'],
                    ['Image caps', `${d.intelligence.maxImagesPerRequest} max · ${Math.round((d.intelligence.maxImageBytes || 0) / (1024 * 1024))} MB`],
                  ]}
                />
              </Panel>
            </div>

            {/* Circuit Breakers & Masked Key History */}
            <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
              <Panel
                title="Circuit breakers & recovery probes"
                hint="Shared model failures pause the model; workspace key rejections isolate only that workspace"
              >
                <PlainTable
                  columns={[
                    { key: 'provider', name: 'Provider', render: (r) => providerLabel(r.provider) },
                    { key: 'modelId', name: 'Model', render: (r) => <span className="font-mono text-xs">{r.modelId}</span> },
                    { key: 'scope', name: 'Scope', render: (r) => r.scope || 'Platform-wide' },
                    {
                      key: 'state',
                      name: 'State',
                      render: (r) => (
                        <StatusPill tone={r.state === 'OPEN' ? 'danger' : r.state === 'HALF_OPEN' ? 'warning' : 'neutral'}>
                          {r.state}
                        </StatusPill>
                      ),
                    },
                    { key: 'failures', name: 'Failures', right: true },
                    {
                      key: 'cooldownRemainingMs',
                      name: 'Cooldown',
                      right: true,
                      render: (r) => (r.cooldownRemainingMs > 0 ? ms(r.cooldownRemainingMs) : 'Ready for probe'),
                    },
                  ]}
                  rows={(d.circuitBreakers || []).map((c: any, idx: number) => ({
                    ...c,
                    id: `${c.provider}-${c.modelId}-${c.scope || 'pf'}-${idx}`,
                  }))}
                  empty="All model & credential circuits closed (healthy)."
                />
              </Panel>

              <Panel title="Credential audit history" hint="Masked key suffixes only — raw keys are never stored or returned">
                <PlainTable
                  columns={[
                    { key: 'createdAt', name: 'When', render: (r) => <span className="font-mono text-xs">{when(r.createdAt)}</span> },
                    { key: 'provider', name: 'Provider', render: (r) => providerLabel(r.provider) },
                    { key: 'scope', name: 'Scope', render: (r) => (r.scope === 'WORKSPACE' ? `WS ${String(r.scopeId || '').slice(0, 8)}…` : 'Platform') },
                    { key: 'action', name: 'Action', render: (r) => label(r.action) },
                    { key: 'hint', name: 'Masked key', render: (r) => <span className="font-mono text-xs">{r.hint || '—'}</span> },
                    { key: 'outcome', name: 'Outcome', render: (r) => r.outcome || '—' },
                  ]}
                  rows={d.keyEvents || []}
                  empty="No key events recorded yet."
                />
              </Panel>
            </div>
          </div>
        )}
      </LoadState>

      {/* Dialogs */}
      {keyModal && (
        <ActionDialog
          title={`${keyModal.hasKey ? 'Rotate' : 'Configure'} ${providerLabel(keyModal.provider)} platform key`}
          description="Write-only input. The key is verified with the provider first, encrypted at rest, and never returned to the browser."
          confirm="Verify and save"
          disabled={!apiKey.trim() || Boolean(openRouterKeyError)}
          onClose={() => {
            setKeyModal(null);
            setApiKey('');
          }}
          onConfirm={async (reason) => {
            await adminSend('PUT', `${AI_PROVIDERS}/${keyModal.provider.toLowerCase()}/key`, {
              apiKey: apiKey.trim(),
              reason,
            });
            setApiKey('');
            await reloadAll();
          }}
        >
          <Field
            name={`${providerLabel(keyModal.provider)} API key`}
            type="password"
            value={apiKey}
            onChange={setApiKey}
            placeholder={keyModal.provider === 'GROQ' ? 'gsk_…' : 'sk-or-v1-…'}
            autoComplete="off"
            spellCheck={false}
            error={openRouterKeyError}
            hint="Stored encrypted with provider-specific AAD."
            required
          />
        </ActionDialog>
      )}

      {keyStateModal && (
        <ActionDialog
          title={`${keyStateModal.disable ? 'Disable' : 'Enable'} ${providerLabel(keyStateModal.provider)} credential`}
          description={
            keyStateModal.disable
              ? 'Platform requests using this provider stop immediately unless a workspace brings its own key.'
              : 'Platform requests may use this credential again.'
          }
          confirm={keyStateModal.disable ? 'Disable credential' : 'Enable credential'}
          danger={keyStateModal.disable}
          onClose={() => setKeyStateModal(null)}
          onConfirm={async (reason) => {
            await adminSend(
              'PUT',
              `${AI_PROVIDERS}/${keyStateModal.provider.toLowerCase()}/key/disabled`,
              { disabled: keyStateModal.disable, reason },
            );
            await reloadAll();
          }}
        />
      )}

      {removeKeyModal && (
        <ActionDialog
          title={`Remove stored ${providerLabel(removeKeyModal)} key`}
          description="Deletes the encrypted platform key from the database. An environment fallback applies only if present."
          confirm="Remove key"
          danger
          onClose={() => setRemoveKeyModal(null)}
          onConfirm={async (reason) => {
            await adminDelete(`${AI_PROVIDERS}/${removeKeyModal.toLowerCase()}/key`, { reason });
            await reloadAll();
          }}
        />
      )}

      {resetCircuitModal && (
        <ActionDialog
          title={`Reset ${providerLabel(resetCircuitModal)} circuit breakers`}
          description="Clears paused/half-open states for this provider in this API instance."
          confirm="Reset circuits"
          onClose={() => setResetCircuitModal(null)}
          onConfirm={async (reason) => {
            await adminSend('POST', `${AI_PROVIDERS}/${resetCircuitModal.toLowerCase()}/circuit/reset`, { reason });
            await reloadAll();
          }}
        />
      )}

      {routingDialog && (
        <ActionDialog
          title="Multi-provider routing policy"
          confirm="Save routing policy"
          onClose={() => setRoutingDialog(false)}
          onConfirm={async (reason) => {
            await adminSend('PUT', `${AI_PROVIDERS}/routing`, {
              routingStrategy: routingDraft.routingStrategy,
              crossProviderFallback: Boolean(routingDraft.crossProviderFallback),
              textPaidFallback: Boolean(routingDraft.textPaidFallback),
              allowWorkspaceProviderChoice: Boolean(routingDraft.allowWorkspaceProviderChoice),
              reason,
            });
            await reloadAll();
          }}
        >
          <Choice
            name="Default provider scope"
            value={routingDraft.routingStrategy || 'AUTO'}
            onChange={(v) => setRoutingDraft({ ...routingDraft, routingStrategy: v })}
            options={[
              ['AUTO', 'Auto (all enabled providers)'],
              ['OPENROUTER', 'OpenRouter only'],
              ['GROQ', 'Groq only'],
            ]}
          />
          <Check
            name="Allow cross-provider fallback"
            hint="If the primary provider fails, allow falling back to an eligible model on the other enabled provider"
            checked={Boolean(routingDraft.crossProviderFallback)}
            onChange={(v) => setRoutingDraft({ ...routingDraft, crossProviderFallback: v })}
          />
          <Check
            name="Allow free → paid text fallback"
            checked={Boolean(routingDraft.textPaidFallback)}
            onChange={(v) => setRoutingDraft({ ...routingDraft, textPaidFallback: v })}
          />
          <Check
            name="Allow workspace provider choice"
            checked={Boolean(routingDraft.allowWorkspaceProviderChoice)}
            onChange={(v) => setRoutingDraft({ ...routingDraft, allowWorkspaceProviderChoice: v })}
          />
        </ActionDialog>
      )}

      {speechDialog && (
        <ActionDialog
          title="Speech synthesis settings"
          description="Text-to-speech requires a synced SPEECH model and documented voice."
          confirm="Save speech settings"
          disabled={Boolean(speechDraft.speechEnabled) && !speechDraft.defaultSpeechModel}
          onClose={() => setSpeechDialog(false)}
          onConfirm={async (reason) => {
            await adminSend('PUT', `${AI_PROVIDERS}/speech`, {
              speechEnabled: Boolean(speechDraft.speechEnabled),
              ...(speechDraft.defaultSpeechModel ? { defaultSpeechModel: speechDraft.defaultSpeechModel } : {}),
              ...(speechDraft.defaultSpeechVoice ? { defaultSpeechVoice: speechDraft.defaultSpeechVoice } : {}),
              reason,
            });
            await reloadAll();
          }}
        >
          <Check
            name="Enable speech synthesis"
            checked={Boolean(speechDraft.speechEnabled)}
            onChange={(v) => setSpeechDraft({ ...speechDraft, speechEnabled: v })}
          />
          <Choice
            name="Default speech model"
            value={speechDraft.defaultSpeechModel || ''}
            onChange={(v) => setSpeechDraft({ ...speechDraft, defaultSpeechModel: v, defaultSpeechVoice: '' })}
            options={[
              ['', speechModels.length ? 'Select speech model' : 'No SPEECH models synced'],
              ...speechModels.map((m) => [m.id, `${m.name} (${m.id})`] as [string, string]),
            ]}
          />
          {speechVoices.length > 0 ? (
            <Choice
              name="Default voice"
              value={speechDraft.defaultSpeechVoice || ''}
              onChange={(v) => setSpeechDraft({ ...speechDraft, defaultSpeechVoice: v })}
              options={[['', 'Model default'], ...speechVoices.map((v) => [v, v] as [string, string])]}
            />
          ) : (
            <Field
              name="Default voice id"
              value={speechDraft.defaultSpeechVoice || ''}
              onChange={(v) => setSpeechDraft({ ...speechDraft, defaultSpeechVoice: v })}
              placeholder="tara"
            />
          )}
        </ActionDialog>
      )}

      {intelDialog && (
        <ActionDialog
          title="Vision & tool-calling limits"
          confirm="Save settings"
          onClose={() => setIntelDialog(false)}
          onConfirm={async (reason) => {
            await adminSend('PUT', `${AI_PROVIDERS}/intelligence`, {
              toolsEnabled: Boolean(intelDraft.toolsEnabled),
              visionEnabled: Boolean(intelDraft.visionEnabled),
              ...(intelDraft.defaultVisionModel ? { defaultVisionModel: intelDraft.defaultVisionModel } : {}),
              maxImagesPerRequest: Number(intelDraft.maxImagesPerRequest) || 3,
              maxImageBytes: Math.round((Number(intelDraft.maxImageBytes) || 8 * 1024 * 1024)),
              agentDeadlineMs: Number(intelDraft.agentDeadlineMs) || 45_000,
              maxToolHops: Number(intelDraft.maxToolHops) || 3,
              reason,
            });
            await reloadAll();
          }}
        >
          <Check
            name="Enable server-owned read-only tool calling"
            checked={Boolean(intelDraft.toolsEnabled)}
            onChange={(v) => setIntelDraft({ ...intelDraft, toolsEnabled: v })}
          />
          <Check
            name="Enable image vision analysis"
            checked={Boolean(intelDraft.visionEnabled)}
            onChange={(v) => setIntelDraft({ ...intelDraft, visionEnabled: v })}
          />
          <Choice
            name="Default vision model"
            value={intelDraft.defaultVisionModel || ''}
            onChange={(v) => setIntelDraft({ ...intelDraft, defaultVisionModel: v })}
            options={[
              ['', 'None (route must specify a vision model)'],
              ...visionModels.map((m) => [m.id, `${m.label || m.id} (${m.provider})`] as [string, string]),
            ]}
          />
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <Field
              name="Max tool hops (1–3)"
              type="number"
              value={String(intelDraft.maxToolHops ?? 3)}
              onChange={(v) => setIntelDraft({ ...intelDraft, maxToolHops: v })}
            />
            <Field
              name="Max images / request"
              type="number"
              value={String(intelDraft.maxImagesPerRequest ?? 3)}
              onChange={(v) => setIntelDraft({ ...intelDraft, maxImagesPerRequest: v })}
            />
            <Field
              name="Agent deadline (ms)"
              type="number"
              value={String(intelDraft.agentDeadlineMs ?? 45000)}
              onChange={(v) => setIntelDraft({ ...intelDraft, agentDeadlineMs: v })}
            />
          </div>
        </ActionDialog>
      )}
    </PremiumPage>
  );
}

// ==== Controlled Testing Playground & Smoke Tests ==================================================================

type PlaygroundMode =
  | 'TEXT'
  | 'STRUCTURED_JSON'
  | 'TRANSCRIPTION'
  | 'TRANSLATION'
  | 'SPEECH'
  | 'VISION'
  | 'ROUTE_CHECK';

export function AiTestingPage() {
  const { can } = useAdminAccess();
  const canManage = can('ai.manage');
  const [tab, setTab] = useState<'playground' | 'smoke'>('playground');

  return (
    <PremiumPage flush width="max-w-none">
      <PageHeader
        icon={FlaskConical}
        title="Controlled AI Testing Playground"
        hint="Runs real modality tests and routing checks through production authorization, quotas, privacy filters and the request ledger"
      />
      <SegmentedTabs<'playground' | 'smoke'>
        label="Testing tools"
        value={tab}
        onChange={setTab}
        items={[
          { id: 'playground', label: 'Multi-modal playground' },
          { id: 'smoke', label: 'Provider smoke checks' },
        ]}
      />
      {tab === 'playground' ? (
        <ControlledPlayground canManage={canManage} />
      ) : (
        <SmokeSuite canManage={canManage} />
      )}
    </PremiumPage>
  );
}

function ControlledPlayground({ canManage }: { canManage: boolean }) {
  const workspaces = useAdmin<any>(`${AI}/workspaces?limit=100`);
  const modelsRes = useAdmin<any[]>(`${AI}/models?availability=AVAILABLE&onlyEnabled=true`);
  const routesRes = useAdmin<any>(`${AI}/routes`);

  const [workspaceId, setWorkspaceId] = useState('');
  const [mode, setMode] = useState<PlaygroundMode>('TEXT');
  const [feature, setFeature] = useState('');
  const [model, setModel] = useState('');
  const [prompt, setPrompt] = useState('');
  const [schemaText, setSchemaText] = useState(
    '{\n  "type": "object",\n  "properties": { "title": { "type": "string" }, "priority": { "type": "string", "enum": ["LOW", "MEDIUM", "HIGH"] } },\n  "required": ["title", "priority"],\n  "additionalProperties": false\n}',
  );
  const [language, setLanguage] = useState('en');
  const [voice, setVoice] = useState('');
  const [audioBase64, setAudioBase64] = useState('');
  const [imageBase64, setImageBase64] = useState('');
  const [imageMimeType, setImageMimeType] = useState('image/png');

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<any | null>(null);

  const wsList = workspaces.data?.items || [];
  useEffect(() => {
    if (!workspaceId && wsList.length) setWorkspaceId(wsList[0].workspaceId);
  }, [wsList, workspaceId]);

  const preflightUrl = workspaceId
    ? `${AI}/tests/preflight${queryString({
        mode,
        workspaceId,
        feature: feature || undefined,
        model: model || undefined,
      })}`
    : null;
  const preflight = useAdmin<any>(preflightUrl);

  const featureChoices: Array<[string, string]> = [
    ['', 'Default feature for mode'],
    ...((routesRes.data?.features || []) as any[])
      .filter((g) => !g.crossGroup)
      .flatMap((g) => g.features.map((f: any) => [f.key, `${g.label} · ${f.label}`] as [string, string])),
  ];

  const handleFile = (file: File | undefined, kind: 'audio' | 'image') => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result || '');
      const b64 = dataUrl.includes(',') ? dataUrl.split(',')[1] : dataUrl;
      if (kind === 'audio') setAudioBase64(b64);
      else {
        setImageBase64(b64);
        if (file.type) setImageMimeType(file.type);
      }
    };
    reader.readAsDataURL(file);
  };

  const runTest = async () => {
    if (!workspaceId) return;
    setBusy(true);
    setError(null);
    let parsedSchema: Record<string, unknown> | undefined;
    if (mode === 'STRUCTURED_JSON' && schemaText.trim()) {
      try {
        parsedSchema = JSON.parse(schemaText);
      } catch {
        setError('Schema JSON is invalid.');
        setBusy(false);
        return;
      }
    }
    try {
      const r = await adminSend<any>('POST', `${AI}/tests/run`, {
        mode,
        workspaceId,
        ...(feature ? { feature } : {}),
        ...(model ? { model } : {}),
        ...(prompt.trim() ? { prompt: prompt.trim() } : {}),
        ...(parsedSchema ? { schema: parsedSchema } : {}),
        ...(language.trim() ? { language: language.trim() } : {}),
        ...(voice.trim() ? { voice: voice.trim() } : {}),
        ...(audioBase64 && (mode === 'TRANSCRIPTION' || mode === 'TRANSLATION') ? { audioBase64 } : {}),
        ...(imageBase64 && mode === 'VISION' ? { imageBase64, imageMimeType } : {}),
      });
      setResult(r);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,1fr)_380px]">
      <div className="space-y-6">
        <Panel
          title="Test configuration"
          hint="No unrestricted tool execution endpoint is exposed; all calls honor workspace quotas, DEVICE_ONLY audio rules and redaction"
        >
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Choice
              name="Test type"
              value={mode}
              onChange={(v) => {
                setMode(v as PlaygroundMode);
                setResult(null);
              }}
              options={[
                ['TEXT', 'Text generation'],
                ['STRUCTURED_JSON', 'Structured JSON output'],
                ['TRANSCRIPTION', 'Audio transcription (STT)'],
                ['TRANSLATION', 'Audio translation (→ English)'],
                ['SPEECH', 'Speech synthesis (TTS)'],
                ['VISION', 'Vision image analysis'],
                ['ROUTE_CHECK', 'Compatible model routing check (no call)'],
              ]}
            />
            <Choice
              name="Target workspace"
              value={workspaceId}
              onChange={setWorkspaceId}
              options={
                wsList.length
                  ? wsList.map((w: any) => [w.workspaceId, w.name] as [string, string])
                  : [['', 'Loading workspaces…']]
              }
            />
            <Choice
              name="Feature policy scope"
              value={feature}
              onChange={setFeature}
              options={featureChoices}
            />
            <Choice
              name="Model override (optional)"
              value={model}
              onChange={setModel}
              options={[
                ['', 'Use routed model chain'],
                ...(modelsRes.data || [])
                  .filter((m) => m.enabled)
                  .map((m) => [m.id, `${m.id} (${m.kind} · ${m.provider})`] as [string, string]),
              ]}
            />
          </div>

          <div className="mt-4 space-y-4">
            {(mode === 'TEXT' || mode === 'STRUCTURED_JSON' || mode === 'SPEECH' || mode === 'VISION') && (
              <Field
                name={mode === 'SPEECH' ? 'Text to synthesize (max 200 chars)' : 'Prompt / input text'}
                rows={3}
                value={prompt}
                onChange={setPrompt}
                placeholder="Leave blank to run a built-in safe verification input"
              />
            )}
            {mode === 'STRUCTURED_JSON' && (
              <Field
                name="JSON Schema"
                rows={5}
                value={schemaText}
                onChange={setSchemaText}
                spellCheck={false}
              />
            )}
            {(mode === 'TRANSCRIPTION' || mode === 'TRANSLATION' || mode === 'SPEECH') && (
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <Field name="Language (ISO-639-1)" value={language} onChange={setLanguage} placeholder="en" />
                {mode === 'SPEECH' ? (
                  <Field name="Voice id (optional)" value={voice} onChange={setVoice} placeholder="tara" />
                ) : (
                  <div>
                    <label htmlFor="pg-audio-file" className="mb-1 block text-sm font-medium">
                      Audio file (optional; defaults to synthetic 1s WAV)
                    </label>
                    <input
                      id="pg-audio-file"
                      type="file"
                      accept="audio/*"
                      onChange={(e) => handleFile(e.target.files?.[0], 'audio')}
                      className="block w-full text-xs text-muted-foreground file:mr-3 file:rounded-lg file:border file:border-border file:bg-surface-active file:px-3 file:py-1.5 file:text-xs"
                    />
                  </div>
                )}
              </div>
            )}
            {mode === 'VISION' && (
              <div>
                <label htmlFor="pg-img-file" className="mb-1 block text-sm font-medium">
                  Image file (optional; defaults to synthetic 32x32 PNG)
                </label>
                <input
                  id="pg-img-file"
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  onChange={(e) => handleFile(e.target.files?.[0], 'image')}
                  className="block w-full text-xs text-muted-foreground file:mr-3 file:rounded-lg file:border file:border-border file:bg-surface-active file:px-3 file:py-1.5 file:text-xs"
                />
              </div>
            )}
          </div>

          {error && <Notice tone="error" className="mt-4">{error}</Notice>}

          <div className="mt-5 flex flex-wrap items-center gap-3">
            <Button onClick={() => void runTest()} loading={busy} disabled={!canManage || !workspaceId}>
              {mode === 'ROUTE_CHECK' ? 'Check route resolution' : 'Run controlled test'}
            </Button>
            {!canManage && (
              <span className="text-xs text-muted-foreground">
                Requires `ai.manage` permission to execute tests.
              </span>
            )}
          </div>
        </Panel>

        {result && (
          <Panel
            title="Test result"
            hint={result.requestId ? `Ledger request ${result.requestId}` : 'Route verification'}
            actions={
              <StatusPill tone={result.error ? 'danger' : 'success'}>
                {result.error ? result.error.code : 'Succeeded'}
              </StatusPill>
            }
          >
            {result.error ? (
              <Notice tone="error">{result.error.message}</Notice>
            ) : (
              <div className="space-y-4">
                <div>
                  <p className="mb-1 text-xs text-muted-foreground">Sanitized output</p>
                  <pre className="max-h-72 overflow-auto whitespace-pre-wrap break-words rounded-xl border border-border bg-muted/40 p-3 font-mono text-xs">
                    {result.sanitizedOutput || '—'}
                  </pre>
                </div>
                {result.extra?.audioBase64 && (
                  <audio
                    controls
                    src={`data:${result.extra.contentType || 'audio/wav'};base64,${result.extra.audioBase64}`}
                    className="w-full"
                  />
                )}
                {result.usage && (
                  <KeyValue
                    items={[
                      ['Model · transport', `${result.usage.model} · ${providerLabel(result.usage.transportProvider)}`],
                      ['Funding · billing mode', `${result.usage.keySource} · ${result.usage.billingMode || '—'}`],
                      ['Attempts · fallback', `${result.usage.attempts} · ${result.usage.fallbackUsed ? 'Yes' : 'No'}`],
                      ['Tokens in / out', `${result.usage.promptTokens} / ${result.usage.completionTokens}`],
                      ['Audio / Speech', `${result.usage.audioSeconds ?? 0}s · ${result.usage.speechChars ?? 0} chars`],
                      ['Cost · charged', `${usd(result.usage.costUsd)} (${result.usage.costSource}) · charged ${usd(result.usage.chargedUsd)}`],
                      [
                        'Timings (app vs provider)',
                        `App ${ms(result.timings?.latencyMs)} · Queue ${ms(result.timings?.queueMs)} · Prompt ${ms(result.timings?.promptMs)} · Gen ${ms(result.timings?.completionMs)}`,
                      ],
                    ]}
                  />
                )}
              </div>
            )}
          </Panel>
        )}
      </div>

      <div className="space-y-6">
        <Panel title="Pre-flight & paid-usage check" hint="Evaluated before sending">
          {preflight.data ? (
            <div className="space-y-4">
              <Notice
                tone="info"
                className={
                  preflight.data.paidUsage
                    ? 'border-amber-500/40 bg-amber-500/10 text-foreground'
                    : ''
                }
              >
                <span className="flex items-start gap-2 text-xs">
                  {preflight.data.paidUsage && (
                    <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" aria-hidden />
                  )}
                  <span>{preflight.data.warning}</span>
                </span>
              </Notice>
              <KeyValue
                items={[
                  ['Feature evaluated', <span key="f" className="font-mono text-xs">{preflight.data.feature}</span>],
                  ['Allowed for workspace', preflight.data.available ? <Dot tone="ok" label="Available" /> : <Dot tone="bad" label="Refused" />],
                  ['Resolved model', <span key="m" className="font-mono text-xs">{preflight.data.resolvedModel || '—'}</span>],
                  ['Provider', providerLabel(preflight.data.provider)],
                  ['Credential source', preflight.data.fundingSource],
                  ['Billing mode', preflight.data.billingMode],
                  ['Consumes paid usage', preflight.data.paidUsage ? 'Yes' : 'No ($0 / simulation)'],
                  ['Estimated cost', preflight.data.priceStatus === 'UNKNOWN' ? 'Unverified price' : usd(preflight.data.estimatedCostUsd)],
                ]}
              />
              {preflight.data.refusalReason && (
                <p className="text-xs text-destructive">{preflight.data.refusalReason}</p>
              )}
            </div>
          ) : (
            <EmptyState
              icon={FlaskConical}
              title="Select a workspace"
              description="Pre-flight checks routing, permissions and billing impact before any provider call."
            />
          )}
        </Panel>
      </div>
    </div>
  );
}

function SmokeSuite({ canManage }: { canManage: boolean }) {
  const runs = useAdmin<any[]>(`${AI}/tests`);
  const [provider, setProvider] = useState<'OPENROUTER' | 'GROQ'>('OPENROUTER');
  const [stt, setStt] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      await adminSend('POST', `${AI}/tests/smoke`, { provider, includeTranscription: stt });
      await runs.reload();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const smokeRuns = (runs.data || []).filter((r) => r.kind === 'SMOKE');
  const latest = smokeRuns[0];

  return (
    <div className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,1fr)_340px]">
      <Panel
        title={latest ? `Last run (${providerLabel(latest.provider || 'OPENROUTER')}) · ${when(latest.createdAt)}` : 'No smoke runs yet'}
        actions={
          latest && (
            <Status
              value={latest.status === 'PASSED' ? 'SUCCESS' : latest.status === 'FAILED' ? 'FAILED' : 'PENDING'}
            />
          )
        }
      >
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
            <p className="py-6 text-center text-sm text-muted-foreground">Run provider checks to inspect step results</p>
          )}
        </LoadState>
      </Panel>

      <div className="space-y-6">
        <Panel title="Run provider smoke check">
          <p className="mb-4 text-sm text-muted-foreground">
            Verifies platform credential, catalog sync, text completion, JSON schema validation and speech-to-text on a 1-second test tone.
          </p>
          <div className="space-y-4">
            <Choice
              name="Target provider"
              value={provider}
              onChange={(v) => setProvider(v as 'OPENROUTER' | 'GROQ')}
              options={[
                ['OPENROUTER', 'OpenRouter'],
                ['GROQ', 'Groq'],
              ]}
            />
            <Check name="Include speech-to-text step" checked={stt} onChange={setStt} />
            {error && <Notice tone="error">{error}</Notice>}
            <Button className="w-full" onClick={() => void run()} loading={busy} disabled={!canManage}>
              Run live checks ({providerLabel(provider)})
            </Button>
          </div>
        </Panel>
        <Panel title="Recent runs">
          {smokeRuns.length > 1 ? (
            <ul className="space-y-2 text-sm">
              {smokeRuns.slice(1, 10).map((r) => (
                <li key={r.id} className="flex items-center justify-between gap-2">
                  <Badge variant={r.status === 'PASSED' ? 'success' : r.status === 'FAILED' ? 'destructive' : 'warning'}>
                    {providerLabel(r.provider || 'OPENROUTER')} · {label(r.status)}
                  </Badge>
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
  );
}
