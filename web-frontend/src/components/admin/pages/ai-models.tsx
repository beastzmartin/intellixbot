'use client';

/**
 * AI Control Center:
 * - AiModelsPage: Unified OpenRouter + Groq model catalog (capability & availability filters, cited Groq prices,
 *   verified capability overrides, active-route disable warning, price history), Intelligent Feature Routing
 *   (PRIMARY_WITH_FALLBACK / COST_FIRST / LATENCY_FIRST, provider scopes, optimistic concurrency), Defaults, Voice.
 * - AiFeatureControlsPage: Central-registry-driven feature policies with required capabilities & privacy rules.
 */
import React, { useMemo, useState } from 'react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Notice } from '@/components/auth/AuthShell';
import { useAdminAccess } from '@/components/admin/AdminShell';
import {
  ActionDialog,
  Check,
  Choice,
  Drawer,
  Field,
  LoadState,
  PageHeader,
  Panel,
  PlainTable,
  Tabs,
  adminSend,
  useAdmin,
} from '@/components/admin/kit';
import { label, queryString, when } from '@/lib/admin/format';
import {
  MODEL_CAPABILITY_OPTIONS,
  PROVIDER_SCOPES,
  SELECTION_STRATEGIES,
  formatModelPricing,
  type AiFeatureCatalog,
} from '@/lib/admin/ai-control';
import {
  AI,
  AI_PROVIDERS,
  Dot,
  FEATURE_RULE_LABEL,
  adminDelete,
  featureRuleOptions,
  ms,
  pct,
  providerLabel,
  usd,
} from '@/components/admin/ai/shared';
import { VoiceSettings } from '@/components/admin/ai/VoiceSettings';

// ==== Models =======================================================================================================

export function AiModelsPage() {
  const { can } = useAdminAccess();
  const [tab, setTab] = useState<'models' | 'routes' | 'defaults' | 'voice'>('models');
  return (
    <>
      <PageHeader
        title="Model Catalog & Intelligent Routing"
        hint="Unified OpenRouter and Groq catalog with unit-verified pricing, capability badges, routing strategies and optimistic concurrency control"
      />
      <Tabs
        tabs={[
          ['models', 'Model Catalog'],
          ['routes', 'Feature Routing'],
          ['defaults', 'Platform Defaults'],
          ['voice', 'Voice Policy'],
        ]}
        value={tab}
        onChange={setTab}
      />
      <div className="mt-6">
        {tab === 'models' && <Catalog canManage={can('ai.manage')} />}
        {tab === 'routes' && <Routes canManage={can('ai.manage')} />}
        {tab === 'defaults' && <Defaults canManage={can('ai.manage')} />}
        {tab === 'voice' && <VoiceSettings canManage={can('ai.manage')} />}
      </div>
    </>
  );
}

function capabilityBadges(m: any): string[] {
  const c = m.capabilities || {};
  const params: string[] = m.supportedParameters || [];
  const badges: string[] = [];
  if (m.kind === 'TEXT') badges.push('Text');
  if (m.kind === 'TRANSCRIPTION') badges.push('STT');
  if (m.kind === 'SPEECH') badges.push('TTS');
  if (m.kind === 'MODERATION') badges.push('Moderation');
  if ((c.reasoningEfforts?.length ?? 0) > 0 || params.includes('reasoning') || params.includes('include_reasoning'))
    badges.push('Reasoning');
  if (m.provider === 'OPENROUTER' ? (m.inputModalities || []).includes('image') : Boolean(c.vision))
    badges.push('Vision');
  if (c.translation) badges.push('Translate');
  if (m.provider === 'OPENROUTER' ? m.supportsStructuredOutput || m.supportsResponseFormat : Boolean(c.structuredOutputs || c.jsonObject))
    badges.push('JSON');
  if (m.provider === 'OPENROUTER' ? params.includes('tools') : Boolean(c.tools))
    badges.push('Tools');
  return badges;
}

function Catalog({ canManage }: { canManage: boolean }) {
  const [provider, setProvider] = useState<'' | 'OPENROUTER' | 'GROQ'>('');
  const [kind, setKind] = useState<'' | 'TEXT' | 'TRANSCRIPTION' | 'SPEECH' | 'MODERATION'>('');
  const [capability, setCapability] = useState('');
  const [availability, setAvailability] = useState<'AVAILABLE' | 'ALL' | 'UNAVAILABLE'>('AVAILABLE');
  const [search, setSearch] = useState('');
  const [onlyUsed, setOnlyUsed] = useState(false);

  const { data, error, loading, reload } = useAdmin<any[]>(
    `${AI}/models${queryString({
      provider: provider || undefined,
      kind: kind || undefined,
      capability: capability || undefined,
      availability,
      search: search.trim() || undefined,
    })}`,
  );
  const [edit, setEdit] = useState<any | null>(null);
  const [syncing, setSyncing] = useState<string | null>(null);
  const [syncResult, setSyncResult] = useState<string | null>(null);

  const rows = (data || []).filter((m) => !onlyUsed || m.usedAs.length || m.usage30d);

  const sync = async (target: 'OPENROUTER' | 'GROQ') => {
    setSyncing(target);
    setSyncResult(null);
    try {
      if (target === 'OPENROUTER') {
        const r = await adminSend<any>('POST', `${AI}/models/sync`);
        setSyncResult(`OpenRouter synced: ${r.text} text & ${r.transcription} STT models (${r.priceChanges} price changes).`);
      } else {
        const r = await adminSend<any>('POST', `${AI_PROVIDERS}/groq/models/sync`);
        setSyncResult(
          `Groq synced: ${r.result?.listed ?? 0} models listed (${r.result?.added ?? 0} added, ${r.result?.retired ?? 0} retired).`,
        );
      }
      await reload();
    } catch (e) {
      setSyncResult((e as Error).message);
    } finally {
      setSyncing(null);
    }
  };

  const control = 'h-9 rounded-xl border border-border bg-input px-2.5 text-sm outline-none focus:border-primary';

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <select aria-label="Provider filter" value={provider} onChange={(e) => setProvider(e.target.value as any)} className={control}>
          <option value="">All providers</option>
          <option value="OPENROUTER">OpenRouter</option>
          <option value="GROQ">Groq</option>
        </select>
        <select aria-label="Model modality" value={kind} onChange={(e) => setKind(e.target.value as any)} className={control}>
          <option value="">All modalities</option>
          <option value="TEXT">Text / Chat / Vision</option>
          <option value="TRANSCRIPTION">Speech-to-text</option>
          <option value="SPEECH">Text-to-speech</option>
          <option value="MODERATION">Moderation</option>
        </select>
        <select aria-label="Capability filter" value={capability} onChange={(e) => setCapability(e.target.value)} className={control}>
          {MODEL_CAPABILITY_OPTIONS.map(([k, l]) => (
            <option key={k} value={k}>
              {l}
            </option>
          ))}
        </select>
        <select aria-label="Availability filter" value={availability} onChange={(e) => setAvailability(e.target.value as any)} className={control}>
          <option value="AVAILABLE">Available</option>
          <option value="ALL">All (incl. retired)</option>
          <option value="UNAVAILABLE">Retired / unavailable</option>
        </select>
        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search id or name"
          aria-label="Search models"
          className="h-9 min-w-44 flex-1 rounded-xl border border-border bg-input px-3 text-sm outline-none focus:border-primary"
        />
        <Check name="In use only" checked={onlyUsed} onChange={setOnlyUsed} />
        {canManage && (
          <div className="flex gap-2">
            <Button size="sm" variant="secondary" onClick={() => void sync('OPENROUTER')} loading={syncing === 'OPENROUTER'}>
              Sync OpenRouter
            </Button>
            <Button size="sm" variant="secondary" onClick={() => void sync('GROQ')} loading={syncing === 'GROQ'}>
              Sync Groq
            </Button>
          </div>
        )}
      </div>
      {syncResult && <p className="text-sm text-muted-foreground">{syncResult}</p>}
      <LoadState error={error} loading={loading} has={Boolean(data)} onRetry={reload}>
        <Panel>
          <PlainTable
            onRow={(r) => setEdit(r)}
            columns={[
              {
                key: 'id',
                name: 'Model',
                render: (r) => (
                  <div>
                    <span className="font-mono text-xs">{r.label || r.id}</span>
                    {r.label && <span className="block font-mono text-[11px] text-muted-foreground">{r.id}</span>}
                  </div>
                ),
              },
              {
                key: 'provider',
                name: 'Provider',
                render: (r) => <Badge variant="outline">{providerLabel(r.provider)}</Badge>,
              },
              {
                key: 'state',
                name: 'State',
                render: (r) =>
                  !r.isAvailable ? (
                    <Dot tone="off" label="Unavailable" />
                  ) : r.enabled ? (
                    r.allowListed ? (
                      <Dot tone="ok" label="Enabled" />
                    ) : (
                      <Dot tone="off" label="Not allow-listed" />
                    )
                  ) : (
                    <Dot tone="bad" label="Disabled" />
                  ),
              },
              {
                key: 'caps',
                name: 'Verified capabilities',
                render: (r) => (
                  <div className="flex max-w-52 flex-wrap gap-1">
                    {capabilityBadges(r).map((b) => (
                      <Badge key={b} variant="secondary">
                        {b}
                      </Badge>
                    ))}
                  </div>
                ),
              },
              {
                key: 'price',
                name: 'Pricing',
                right: true,
                render: (r) => (
                  <div className="text-right">
                    <span className="text-xs tabular-nums">{formatModelPricing(r)}</span>
                    <span className="block text-[10px] text-muted-foreground">
                      {r.pricing?.status === 'ADMIN' ? 'Admin cited' : r.pricing?.status === 'PUBLISHED' ? 'Published' : 'Unverified'}
                    </span>
                  </div>
                ),
              },
              {
                key: 'usedAs',
                name: 'Used as',
                render: (r) =>
                  r.usedAs.length ? (
                    <span className="text-xs">{r.usedAs.join(', ')}</span>
                  ) : (
                    <span className="text-muted-foreground">—</span>
                  ),
              },
              {
                key: 'p',
                name: '30d p95',
                right: true,
                render: (r) => (r.usage30d ? ms(r.usage30d.p95LatencyMs) : '—'),
              },
            ]}
            rows={rows}
            empty="No models match the selected filters."
          />
        </Panel>
      </LoadState>
      {edit && <ModelDrawer model={edit} canManage={canManage} onClose={() => setEdit(null)} onSaved={reload} />}
    </div>
  );
}

function ModelDrawer({ model, canManage, onClose, onSaved }: { model: any; canManage: boolean; onClose: () => void; onSaved: () => void }) {
  const history = useAdmin<any[]>(`${AI}/models/prices${queryString({ model: model.id })}`);
  const [enabled, setEnabled] = useState<boolean>(model.enabled);
  const [allowListed, setAllowListed] = useState<boolean>(model.allowListed);
  const [tier, setTier] = useState<string>(model.tier || '');
  const [lbl, setLbl] = useState<string>(model.label || '');
  const [notes, setNotes] = useState<string>(model.notes || '');
  const [confirm, setConfirm] = useState(false);

  // Groq cited price entry & capability override dialogs
  const [priceModal, setPriceModal] = useState(false);
  const [clearPriceModal, setClearPriceModal] = useState(false);
  const [promptM, setPromptM] = useState(String(model.pricing?.promptPerMillionUsd ?? ''));
  const [compM, setCompM] = useState(String(model.pricing?.completionPerMillionUsd ?? ''));
  const [hourUsd, setHourUsd] = useState(String(model.pricing?.audioPerHourUsd ?? ''));
  const [charM, setCharM] = useState(String(model.pricing?.perMillionCharactersUsd ?? ''));
  const [sourceUrl, setSourceUrl] = useState(model.pricing?.source || '');

  const [capsModal, setCapsModal] = useState(false);
  const [caps, setCaps] = useState(() => ({
    structuredOutputs: Boolean(model.capabilities?.structuredOutputs),
    jsonObject: Boolean(model.capabilities?.jsonObject),
    tools: Boolean(model.capabilities?.tools),
    parallelTools: Boolean(model.capabilities?.parallelTools),
    vision: Boolean(model.capabilities?.vision),
    hideReasoning: Boolean(model.capabilities?.hideReasoning),
    reasoningEfforts: (model.capabilities?.reasoningEfforts || []).join(', '),
    docsUrl: model.capabilities?.docsUrl || '',
  }));

  const isGroq = model.provider === 'GROQ';
  const activeRouteRefs = (model.usedAs || []).filter((u: string) => u !== 'Default' && u !== 'Fallback');

  return (
    <Drawer
      title={model.name}
      subtitle={
        <>
          <Badge variant="outline">{providerLabel(model.provider)}</Badge>
          <span className="font-mono text-xs">{model.id}</span>
        </>
      }
      onClose={onClose}
    >
      {activeRouteRefs.length > 0 && !enabled && (
        <Notice tone="error">
          Warning: disabling this model affects active feature route(s): {activeRouteRefs.join(', ')}. Requests will skip it and fall back to compatible alternatives.
        </Notice>
      )}

      <Panel title="Verified capabilities & limits">
        <dl className="grid grid-cols-2 gap-3 text-sm">
          <div>
            <dt className="text-xs text-muted-foreground">Kind</dt>
            <dd>{model.kind}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">Context length</dt>
            <dd className="tabular-nums">{model.contextLength?.toLocaleString() ?? '—'}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">Max output tokens</dt>
            <dd className="tabular-nums">{model.maxCompletionTokens?.toLocaleString() ?? '—'}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">Pricing verification</dt>
            <dd>{model.pricing?.status || 'UNKNOWN'} ({formatModelPricing(model)})</dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">Verified flags</dt>
            <dd>{capabilityBadges(model).join(', ') || 'None verified'}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">Last catalog sync</dt>
            <dd>{when(model.lastSeenAt)}</dd>
          </div>
        </dl>
        {canManage && isGroq && (
          <div className="mt-4 flex flex-wrap gap-2">
            <Button size="sm" variant="secondary" onClick={() => setPriceModal(true)}>
              {model.pricing?.status === 'ADMIN' ? 'Update cited price' : 'Set cited price'}
            </Button>
            {model.pricing?.status === 'ADMIN' && (
              <Button size="sm" variant="ghost" onClick={() => setClearPriceModal(true)}>
                Clear price (to Unknown)
              </Button>
            )}
            <Button size="sm" variant="outline" onClick={() => setCapsModal(true)}>
              Override capabilities
            </Button>
          </div>
        )}
      </Panel>

      <Panel title="Historical price snapshots" hint="Preserved for usage accounting accuracy">
        <PlainTable
          columns={[
            { key: 'capturedAt', name: 'Recorded', render: (r) => when(r.capturedAt) },
            { key: 'source', name: 'Source', render: (r) => r.sourceNote || r.source || 'Catalog' },
            {
              key: 'p',
              name: model.kind === 'TEXT' ? 'Input / 1M' : model.kind === 'SPEECH' ? '/ 1M chars' : '/ second',
              right: true,
              render: (r) =>
                model.kind === 'TEXT' || model.kind === 'SPEECH'
                  ? usd(Number(r.promptPrice) * 1e6)
                  : usd(Number(r.audioPrice) || Number(r.promptPrice)),
            },
            ...(model.kind === 'TEXT'
              ? [{ key: 'c', name: 'Output / 1M', right: true, render: (r: any) => usd(Number(r.completionPrice) * 1e6) }]
              : []),
          ]}
          rows={history.data || []}
          empty="No price snapshots recorded yet."
        />
      </Panel>

      {canManage && (
        <Panel title="Model governance">
          <div className="space-y-4">
            <Check
              name="Model enabled"
              hint={activeRouteRefs.length ? `Referenced by: ${activeRouteRefs.join(', ')}. Disabling affects active routes.` : 'Off: excluded from all chains including fallbacks'}
              checked={enabled}
              onChange={setEnabled}
            />
            {(model.kind === 'TEXT' || model.kind === 'TRANSCRIPTION') && (
              <Check
                name="Included in workspace allow-list"
                hint="Workspaces may select it when allow-listing is active"
                checked={allowListed}
                onChange={setAllowListed}
              />
            )}
            <Choice
              name="Routing tier"
              value={tier}
              onChange={setTier}
              options={[
                ['', 'None'],
                ['ECONOMY', 'Economy'],
                ['BALANCED', 'Balanced'],
                ['QUALITY', 'Quality'],
              ]}
            />
            <Field name="Display label" value={lbl} onChange={setLbl} />
            <Field name="Administrator notes" rows={2} value={notes} onChange={setNotes} />
            <Button onClick={() => setConfirm(true)}>Save model governance</Button>
          </div>
        </Panel>
      )}

      {confirm && (
        <ActionDialog
          title="Save model governance"
          description={
            !enabled && activeRouteRefs.length
              ? `Caution: disabling ${model.id} impacts active route(s): ${activeRouteRefs.join(', ')}.`
              : undefined
          }
          confirm="Save"
          danger={!enabled && activeRouteRefs.length > 0}
          onClose={() => setConfirm(false)}
          onConfirm={async (reason) => {
            await adminSend('PUT', `${AI}/models/override`, {
              modelId: model.id,
              enabled,
              ...((model.kind === 'TEXT' || model.kind === 'TRANSCRIPTION') ? { allowListed } : {}),
              tier: tier || null,
              label: lbl || null,
              notes: notes || null,
              reason,
            });
            onSaved();
            onClose();
          }}
        />
      )}

      {priceModal && (
        <ActionDialog
          title={`Set cited price for ${model.id}`}
          description="Groq does not publish prices in its API. Cite the official pricing source URL & date."
          confirm="Save cited price"
          disabled={!sourceUrl.trim()}
          onClose={() => setPriceModal(false)}
          onConfirm={async (reason) => {
            await adminSend('PUT', `${AI_PROVIDERS}/models/price`, {
              modelId: model.id,
              ...(model.kind === 'TEXT'
                ? {
                    promptPerMillionUsd: Number(promptM),
                    completionPerMillionUsd: Number(compM),
                  }
                : model.kind === 'TRANSCRIPTION'
                  ? { audioPerHourUsd: Number(hourUsd) }
                  : { perMillionCharactersUsd: Number(charM) }),
              source: sourceUrl.trim(),
              reason,
            });
            onSaved();
            onClose();
          }}
        >
          {model.kind === 'TEXT' && (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Field name="Input USD / 1M tokens" type="number" value={promptM} onChange={setPromptM} required />
              <Field name="Output USD / 1M tokens" type="number" value={compM} onChange={setCompM} required />
            </div>
          )}
          {model.kind === 'TRANSCRIPTION' && (
            <Field name="Audio USD / hour" type="number" value={hourUsd} onChange={setHourUsd} required />
          )}
          {model.kind === 'SPEECH' && (
            <Field name="Speech USD / 1M characters" type="number" value={charM} onChange={setCharM} required />
          )}
          <Field
            name="Pricing citation (URL & date)"
            value={sourceUrl}
            onChange={setSourceUrl}
            placeholder="https://groq.com/pricing (checked YYYY-MM-DD)"
            required
          />
        </ActionDialog>
      )}

      {clearPriceModal && (
        <ActionDialog
          title={`Clear price for ${model.id}`}
          description="Resets priceStatus to UNKNOWN. This model will stop running on platform credits until a cited price is entered again."
          confirm="Clear price"
          danger
          onClose={() => setClearPriceModal(false)}
          onConfirm={async (reason) => {
            await adminDelete(`${AI_PROVIDERS}/models/price`, { modelId: model.id, reason });
            onSaved();
            onClose();
          }}
        />
      )}

      {capsModal && (
        <ActionDialog
          title={`Capabilities for ${model.id}`}
          description="Only enable capabilities documented by Groq for this model."
          confirm="Save capabilities"
          onClose={() => setCapsModal(false)}
          onConfirm={async (reason) => {
            await adminSend('PUT', `${AI_PROVIDERS}/models/capabilities`, {
              modelId: model.id,
              structuredOutputs: caps.structuredOutputs,
              jsonObject: caps.jsonObject,
              tools: caps.tools,
              parallelTools: caps.parallelTools,
              vision: caps.vision,
              hideReasoning: caps.hideReasoning,
              reasoningEfforts: caps.reasoningEfforts
                .split(',')
                .map((x: string) => x.trim().toLowerCase())
                .filter(Boolean),
              docsUrl: caps.docsUrl.trim() || null,
              reason,
            });
            onSaved();
            onClose();
          }}
        >
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <Check name="Structured JSON outputs (json_schema)" checked={caps.structuredOutputs} onChange={(v) => setCaps({ ...caps, structuredOutputs: v })} />
            <Check name="JSON object mode" checked={caps.jsonObject} onChange={(v) => setCaps({ ...caps, jsonObject: v })} />
            <Check name="Tool calling" checked={caps.tools} onChange={(v) => setCaps({ ...caps, tools: v })} />
            <Check name="Parallel tools" checked={caps.parallelTools} onChange={(v) => setCaps({ ...caps, parallelTools: v })} />
            <Check name="Vision (image input)" checked={caps.vision} onChange={(v) => setCaps({ ...caps, vision: v })} />
            <Check name="Hide reasoning traces" checked={caps.hideReasoning} onChange={(v) => setCaps({ ...caps, hideReasoning: v })} />
          </div>
          <Field
            name="Reasoning efforts (comma-separated)"
            value={caps.reasoningEfforts}
            onChange={(v) => setCaps({ ...caps, reasoningEfforts: v })}
            placeholder="low, medium, high"
          />
          <Field name="Provider documentation URL" value={caps.docsUrl} onChange={(v) => setCaps({ ...caps, docsUrl: v })} />
        </ActionDialog>
      )}
    </Drawer>
  );
}

function ModelPicker({
  value,
  onChange,
  kind,
  name,
  hint,
  allowEmpty = true,
  filterProvider,
}: {
  value: string;
  onChange: (v: string) => void;
  kind: 'TEXT' | 'TRANSCRIPTION' | 'SPEECH';
  name: string;
  hint?: string;
  allowEmpty?: boolean;
  filterProvider?: 'OPENROUTER' | 'GROQ' | null;
}) {
  const { data } = useAdmin<any[]>(`${AI}/models${queryString({ kind })}`);
  const pool = (data || []).filter((m) => m.enabled && (!filterProvider || m.provider === filterProvider));
  const options: Array<[string, string]> = [
    ...(allowEmpty ? ([['', 'Platform default / fallback']] as Array<[string, string]>) : []),
    ...pool.map((m) => [
      m.id,
      `${m.label || m.id} (${providerLabel(m.provider)} · ${formatModelPricing(m)})`,
    ] as [string, string]),
  ];
  if (value && !options.some(([v]) => v === value)) options.push([value, `${value} (not in active catalog)`]);
  return <Choice name={name} hint={hint} value={value} onChange={onChange} options={options} />;
}

function Routes({ canManage }: { canManage: boolean }) {
  const { data, error, loading, reload } = useAdmin<any>(`${AI}/routes`);
  const [edit, setEdit] = useState<{ feature: any; route: any | null } | null>(null);
  return (
    <LoadState error={error} loading={loading} has={Boolean(data)} onRetry={reload}>
      {data && (
        <div className="space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="max-w-3xl text-sm text-muted-foreground">
              Per-feature routing overrides platform defaults ({data.platformRouting?.routingStrategy || 'AUTO'}, cross-provider fallback{' '}
              {data.platformRouting?.crossProviderFallback ? 'on' : 'off'}). Cost-first compares only unit-verified candidates; latency-first uses measured p50 once ≥5 samples exist.
            </p>
          </div>
          {data.features
            .filter((g: any) => !g.crossGroup)
            .map((g: any) => (
              <Panel key={g.key} title={g.label}>
                <PlainTable
                  onRow={canManage ? (r) => setEdit({ feature: r.meta, route: r.route }) : undefined}
                  columns={[
                    {
                      key: 'label',
                      name: 'Feature',
                      render: (r) => (
                        <div>
                          <span className="font-medium">{r.label}</span>
                          <span className="block font-mono text-[11px] text-muted-foreground">{r.key}</span>
                        </div>
                      ),
                    },
                    {
                      key: 'state',
                      name: 'State',
                      render: (r) => (
                        <Dot tone={r.meta.enabled ? 'ok' : 'off'} label={r.meta.enabled ? 'On' : 'Off'} />
                      ),
                    },
                    {
                      key: 'req',
                      name: 'Requirement',
                      render: (r) => <Badge variant="outline">{r.meta.requiredCapability || 'TEXT'}</Badge>,
                    },
                    {
                      key: 'strategy',
                      name: 'Strategy · Scope',
                      render: (r) =>
                        r.route ? (
                          <span className="text-xs">
                            {label(r.route.selectionStrategy || 'PRIMARY_WITH_FALLBACK')} · {r.route.routingStrategy || 'Platform'}
                          </span>
                        ) : (
                          <span className="text-xs text-muted-foreground">Default chain</span>
                        ),
                    },
                    {
                      key: 'chain',
                      name: 'Primary → Fallbacks',
                      render: (r) =>
                        r.route ? (
                          <span className="font-mono text-xs">
                            {[r.route.primaryModel || `${label(r.route.profile)} profile`, ...r.route.fallbackModels].join(' → ')}
                          </span>
                        ) : (
                          <span className="text-xs text-muted-foreground">Platform defaults</span>
                        ),
                    },
                    {
                      key: 'ceiling',
                      name: 'Ceiling / 1M',
                      right: true,
                      render: (r) =>
                        r.route?.maxPromptPerMillion != null
                          ? `${usd(r.route.maxPromptPerMillion)} / ${usd(r.route.maxOutputPerMillion)}`
                          : '—',
                    },
                  ]}
                  rows={g.features.map((f: any) => ({
                    id: f.key,
                    key: f.key,
                    label: f.label,
                    meta: f,
                    route: data.routes.find((r: any) => r.feature === f.key) || null,
                  }))}
                  empty="No features"
                />
              </Panel>
            ))}
        </div>
      )}
      {edit && (
        <RouteDialog
          feature={edit.feature}
          route={edit.route}
          onClose={() => setEdit(null)}
          onSaved={reload}
        />
      )}
    </LoadState>
  );
}

function RouteDialog({
  feature,
  route,
  onClose,
  onSaved,
}: {
  feature: any;
  route: any | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const kind: 'TEXT' | 'TRANSCRIPTION' | 'SPEECH' =
    feature.kind === 'SPEECH' ? 'SPEECH' : feature.kind === 'TRANSCRIPTION' ? 'TRANSCRIPTION' : 'TEXT';
  const [primary, setPrimary] = useState<string>(route?.primaryModel || '');
  const [fb1, setFb1] = useState<string>(route?.fallbackModels?.[0] || '');
  const [fb2, setFb2] = useState<string>(route?.fallbackModels?.[1] || '');
  const [profile, setProfile] = useState<string>(route?.profile || 'BALANCED');
  const [selectionStrategy, setSelectionStrategy] = useState<string>(
    route?.selectionStrategy || 'PRIMARY_WITH_FALLBACK',
  );
  const [routingStrategy, setRoutingStrategy] = useState<string>(route?.routingStrategy || '');
  const [crossFallback, setCrossFallback] = useState<string>(
    route?.crossProviderFallback === true ? 'true' : route?.crossProviderFallback === false ? 'false' : '',
  );
  const [maxIn, setMaxIn] = useState<string>(route?.maxPromptPerMillion?.toString() ?? '');
  const [maxOut, setMaxOut] = useState<string>(route?.maxOutputPerMillion?.toString() ?? '');
  const [tokensCap, setTokensCap] = useState<string>(route?.maxOutputTokens?.toString() ?? '');
  const [only, setOnly] = useState<string>((route?.providerOnly || []).join(', '));
  const [ignore, setIgnore] = useState<string>((route?.providerIgnore || []).join(', '));
  const [temperature, setTemperature] = useState<string>(route?.temperature?.toString() ?? '');
  const [reasoning, setReasoning] = useState<string>(route?.reasoningEffort || '');
  const [timeout, setTimeoutS] = useState<string>(route?.timeoutMs ? String(route.timeoutMs / 1000) : '');
  const [retries, setRetries] = useState<string>(route?.maxRetries?.toString() ?? '');
  const [remove, setRemove] = useState(false);

  const list = (s: string) => s.split(',').map((x) => x.trim()).filter(Boolean);
  const numOrNull = (s: string) => (s.trim() === '' ? null : Number(s));
  const scopeFilter = routingStrategy === 'GROQ' || routingStrategy === 'OPENROUTER' ? routingStrategy : null;

  if (remove) {
    return (
      <ActionDialog
        title={`Use defaults for ${feature.label}`}
        confirm="Remove route"
        danger
        onClose={onClose}
        onConfirm={async (reason) => {
          await adminDelete(`${AI}/routes/${feature.key}`, { reason });
          onSaved();
        }}
      />
    );
  }
  return (
    <ActionDialog
      title={`Routing for ${feature.label}`}
      description={`Capability required: ${feature.requiredCapability || kind}. Privacy: ${feature.privacyRestriction || 'Standard workspace isolation'}. Protected by optimistic concurrency.`}
      confirm="Save route"
      onClose={onClose}
      onConfirm={async (reason) => {
        await adminSend('PUT', `${AI}/routes/${feature.key}`, {
          primaryModel: primary || null,
          fallbackModels: [fb1, fb2].filter(Boolean),
          profile,
          selectionStrategy,
          routingStrategy: routingStrategy || null,
          crossProviderFallback: crossFallback === '' ? null : crossFallback === 'true',
          maxPromptPerMillion: numOrNull(maxIn),
          maxOutputPerMillion: numOrNull(maxOut),
          maxOutputTokens: numOrNull(tokensCap),
          providerOnly: list(only),
          providerIgnore: list(ignore),
          temperature: numOrNull(temperature),
          reasoningEffort: reasoning || null,
          timeoutMs: timeout.trim() === '' ? null : Math.round(Number(timeout) * 1000),
          maxRetries: numOrNull(retries),
          expectedUpdatedAt: route?.updatedAt ?? 'NONE',
          reason,
        });
        onSaved();
      }}
    >
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Choice
          name="Candidate selection strategy"
          value={selectionStrategy}
          onChange={setSelectionStrategy}
          options={SELECTION_STRATEGIES}
          hint="Cost-first compares compatible units only; Latency-first uses p50 when ≥5 samples exist"
        />
        <Choice
          name="Provider scope"
          value={routingStrategy}
          onChange={setRoutingStrategy}
          options={[['', 'Follow platform setting'], ...PROVIDER_SCOPES]}
        />
        <ModelPicker kind={kind} filterProvider={scopeFilter} name="Primary model" value={primary} onChange={setPrimary} />
        <Choice
          name="OpenRouter profile"
          value={profile}
          onChange={setProfile}
          options={[
            ['ECONOMY', 'Economy'],
            ['BALANCED', 'Balanced'],
            ['QUALITY', 'Quality'],
          ]}
        />
        <ModelPicker kind={kind} filterProvider={scopeFilter} name="First fallback" value={fb1} onChange={setFb1} />
        <ModelPicker kind={kind} filterProvider={scopeFilter} name="Second fallback" value={fb2} onChange={setFb2} />
        <Choice
          name="Cross-provider fallback"
          value={crossFallback}
          onChange={setCrossFallback}
          options={[
            ['', 'Follow platform setting'],
            ['true', 'Allowed'],
            ['false', 'Same provider only'],
          ]}
        />
        {kind === 'TEXT' && (
          <>
            <Field name="Input ceiling, USD / 1M" value={maxIn} onChange={setMaxIn} type="number" />
            <Field name="Output ceiling, USD / 1M" value={maxOut} onChange={setMaxOut} type="number" />
            <Field name="Max output tokens" value={tokensCap} onChange={setTokensCap} type="number" />
            <Field name="Temperature" value={temperature} onChange={setTemperature} type="number" hint="0–1.5" />
            <Choice
              name="Reasoning"
              value={reasoning}
              onChange={setReasoning}
              options={[
                ['', 'Model default'],
                ['NONE', 'Off'],
                ['LOW', 'Low'],
                ['MEDIUM', 'Medium'],
                ['HIGH', 'High'],
              ]}
            />
          </>
        )}
        <Field name="Timeout, seconds" value={timeout} onChange={setTimeoutS} type="number" hint="2–180" />
        <Field name="Retries per model" value={retries} onChange={setRetries} type="number" hint="0–5" />
        <Field name="Only these OpenRouter hosts" value={only} onChange={setOnly} placeholder="groq, deepinfra" />
        <Field name="Exclude OpenRouter hosts" value={ignore} onChange={setIgnore} />
      </div>
      {route && (
        <button type="button" onClick={() => setRemove(true)} className="text-sm text-destructive hover:underline">
          Remove route override and use platform defaults
        </button>
      )}
    </ActionDialog>
  );
}

function Defaults({ canManage }: { canManage: boolean }) {
  const { data, error, loading, reload } = useAdmin<any>(`${AI}/routes`);
  const [text, setText] = useState<string[] | null>(null);
  const [stt, setStt] = useState<string[] | null>(null);
  const [confirm, setConfirm] = useState(false);
  const t = text || data?.defaults.text || [];
  const s = stt || data?.defaults.transcription || [];
  const slot = (arr: string[], i: number, set: (a: string[]) => void, v: string) => {
    const next = [...arr];
    next[i] = v;
    set(next.filter((x, k) => x || k === 0));
  };
  return (
    <LoadState error={error} loading={loading} has={Boolean(data)} onRetry={reload}>
      <div className="grid max-w-4xl grid-cols-1 gap-6 md:grid-cols-2">
        <Panel title="Text defaults" hint="Used when no feature route is defined">
          <div className="space-y-3">
            <ModelPicker kind="TEXT" allowEmpty={false} name="Default" value={t[0] || ''} onChange={(v) => slot(t, 0, setText, v)} />
            <ModelPicker kind="TEXT" name="Fallback 1" value={t[1] || ''} onChange={(v) => slot(t, 1, setText, v)} />
            <ModelPicker kind="TEXT" name="Fallback 2" value={t[2] || ''} onChange={(v) => slot(t, 2, setText, v)} />
          </div>
        </Panel>
        <Panel title="Speech-to-text defaults">
          <div className="space-y-3">
            <ModelPicker kind="TRANSCRIPTION" allowEmpty={false} name="Default" value={s[0] || ''} onChange={(v) => slot(s, 0, setStt, v)} />
            <ModelPicker kind="TRANSCRIPTION" name="Fallback" value={s[1] || ''} onChange={(v) => slot(s, 1, setStt, v)} />
          </div>
        </Panel>
      </div>
      {canManage && (
        <Button className="mt-6" disabled={!text && !stt} onClick={() => setConfirm(true)}>
          Save defaults
        </Button>
      )}
      {confirm && (
        <ActionDialog
          title="Save platform default models"
          confirm="Save"
          onClose={() => setConfirm(false)}
          onConfirm={async (reason) => {
            await adminSend('PUT', `${AI}/models/defaults`, {
              ...(text ? { defaultTextModel: t[0], textFallbackModels: t.slice(1).filter(Boolean) } : {}),
              ...(stt ? { defaultTranscriptionModel: s[0], transcriptionFallbackModels: s.slice(1).filter(Boolean) } : {}),
              reason,
            });
            setText(null);
            setStt(null);
            await reload();
          }}
        />
      )}
    </LoadState>
  );
}

// ==== Feature controls =============================================================================================

const SCOPES: Array<[string, string]> = [
  ['GLOBAL', 'Every workspace'],
  ['PLAN', 'A plan'],
  ['MODULE', 'Workspaces with a module'],
  ['WORKSPACE', 'One workspace'],
  ['ROLE', 'A role'],
  ['USER', 'One person'],
];

export function AiFeatureControlsPage() {
  const { can } = useAdminAccess();
  const overview = useAdmin<any>(`${AI}/overview`);
  const routes = useAdmin<any>(`${AI}/routes`);
  const policies = useAdmin<any[]>(`${AI}/policies`);
  const plans = useAdmin<any[]>(`${AI}/plans`);
  const [adding, setAdding] = useState<null | { featureRule: string }>(null);
  const [removing, setRemoving] = useState<any | null>(null);
  const [kill, setKill] = useState(false);
  const [explain, setExplain] = useState(false);
  const catalog = routes.data?.features as AiFeatureCatalog | undefined;
  const rulesFor = (key: string) => (policies.data || []).filter((p) => p.featureRule === key);
  const enabled = overview.data?.enabled;

  return (
    <>
      <PageHeader
        title="Feature controls"
        hint="Central-registry controls across tasks, ideas, reports, WhatsApp assistant, speech and HRMS. Platform denials always supersede workspace overrides"
        actions={
          <>
            <Button variant="secondary" onClick={() => setExplain(true)}>
              Check a person
            </Button>
            {can('ai.manage') && <Button onClick={() => setAdding({ featureRule: '*' })}>Add rule</Button>}
          </>
        }
      />
      <LoadState
        error={policies.error || routes.error}
        loading={policies.loading || routes.loading}
        has={Boolean(policies.data && catalog)}
        onRetry={() => void Promise.all([policies.reload(), routes.reload()])}
      >
        <div className="space-y-6">
          <Panel>
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div>
                <p className="text-sm font-semibold">Global AI kill switch</p>
                <p className="mt-1 text-sm text-muted-foreground">Authoritative switch across all workspaces and features.</p>
              </div>
              <div className="flex items-center gap-4">
                {enabled !== undefined && <Dot tone={enabled ? 'ok' : 'bad'} label={enabled ? 'On' : 'Off'} />}
                {can('ai.manage') && enabled !== undefined && (
                  <Button variant={enabled ? 'destructive' : 'primary'} onClick={() => setKill(true)}>
                    {enabled ? 'Switch off' : 'Switch on'}
                  </Button>
                )}
              </div>
            </div>
            {rulesFor('*').length > 0 && (
              <RuleList plans={plans.data || []} rules={rulesFor('*')} onRemove={can('ai.manage') ? setRemoving : undefined} />
            )}
          </Panel>

          {catalog?.map((g) => (
            <Panel
              key={g.key}
              title={g.label}
              actions={
                can('ai.manage') && (
                  <Button size="sm" variant="secondary" aria-label={`Add rule for all of ${g.label}`} onClick={() => setAdding({ featureRule: g.key })}>
                    Add group rule
                  </Button>
                )
              }
            >
              {rulesFor(g.key).length > 0 && (
                <div className="mb-4">
                  <p className="mb-1 text-xs text-muted-foreground">Whole group</p>
                  <RuleList plans={plans.data || []} rules={rulesFor(g.key)} onRemove={can('ai.manage') ? setRemoving : undefined} />
                </div>
              )}
              {g.crossGroup ? (
                <p className="text-sm text-muted-foreground">
                  Cross-group switch covering: {g.features.map((f) => f.label.toLowerCase()).join(', ') || 'none'}. Specific feature rules override group rules.
                </p>
              ) : (
                <ul className="divide-y divide-border">
                  {g.features.map((f) => {
                    const rules = rulesFor(f.key);
                    return (
                      <li key={f.key} className="py-3">
                        <div className="flex items-start justify-between gap-4">
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <p className="text-sm font-medium">{f.label}</p>
                              {f.requiredCapability && <Badge variant="outline">{f.requiredCapability}</Badge>}
                              {f.enabled === false && <Badge variant="warning">Global switch off</Badge>}
                            </div>
                            <p className="mt-0.5 font-mono text-[11px] text-muted-foreground">{f.key}</p>
                            {f.privacyRestriction && (
                              <p className="mt-0.5 text-xs text-muted-foreground">{f.privacyRestriction}</p>
                            )}
                          </div>
                          {can('ai.manage') && (
                            <button type="button" aria-label={`Add rule for ${f.label}`} className="shrink-0 text-sm text-primary hover:underline" onClick={() => setAdding({ featureRule: f.key })}>
                              Add rule
                            </button>
                          )}
                        </div>
                        {rules.length > 0 && (
                          <RuleList plans={plans.data || []} rules={rules} onRemove={can('ai.manage') ? setRemoving : undefined} />
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
            </Panel>
          ))}
        </div>
      </LoadState>
      {adding && catalog && (
        <RuleDialog initial={adding.featureRule} catalog={catalog} plans={plans.data || []} onClose={() => setAdding(null)} onSaved={policies.reload} />
      )}
      {removing && (
        <ActionDialog
          title="Remove rule"
          description={`${removing.effect === 'DENY' ? 'Deny' : 'Allow'} ${FEATURE_RULE_LABEL(removing.featureRule, catalog)} for ${removing.describes}`}
          confirm="Remove"
          danger
          onClose={() => setRemoving(null)}
          onConfirm={async (reason) => {
            await adminDelete(`${AI}/policies/${removing.id}`, { reason });
            await policies.reload();
          }}
        />
      )}
      {kill && (
        <ActionDialog
          title={enabled ? 'Switch all AI off' : 'Switch AI back on'}
          confirm={enabled ? 'Switch off' : 'Switch on'}
          danger={enabled}
          onClose={() => setKill(false)}
          onConfirm={async (reason) => {
            await adminSend('PUT', `${AI}/kill-switch`, { enabled: !enabled, reason });
            await overview.reload();
          }}
        />
      )}
      {explain && catalog && <ExplainDrawer onClose={() => setExplain(false)} />}
    </>
  );
}

function RuleList({ rules, onRemove, plans = [] }: { rules: any[]; onRemove?: (r: any) => void; plans?: any[] }) {
  return (
    <ul className="mt-2 space-y-1.5">
      {rules.map((r) => (
        <li key={r.id} className="flex items-center justify-between gap-3 rounded-lg bg-surface-hover px-3 py-2 text-sm">
          <span className="min-w-0">
            <Badge variant={r.effect === 'DENY' ? 'destructive' : 'success'}>{r.effect === 'DENY' ? 'Deny' : 'Allow'}</Badge>{' '}
            <span className="ml-1">{label(r.scopeType)}</span>
            {r.scopeId && (
              <span className="ml-1 text-muted-foreground">
                · {r.scopeType === 'PLAN' ? plans.find((p) => p.planCode === r.scopeId)?.planName || r.scopeLabel : r.scopeLabel}
              </span>
            )}
            {r.reason && <span className="ml-2 text-xs text-muted-foreground">{r.reason}</span>}
          </span>
          {onRemove && (
            <button type="button" className="shrink-0 text-xs text-muted-foreground hover:text-destructive" onClick={() => onRemove(r)}>
              Remove
            </button>
          )}
        </li>
      ))}
    </ul>
  );
}

function RuleDialog({
  initial,
  catalog,
  plans,
  onClose,
  onSaved,
}: {
  initial: string;
  catalog: AiFeatureCatalog;
  plans: any[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const [featureRule, setFeatureRule] = useState(initial);
  const [scopeType, setScopeType] = useState('PLAN');
  const [scopeId, setScopeId] = useState('');
  const [effect, setEffect] = useState<'ALLOW' | 'DENY'>('DENY');
  const [note, setNote] = useState('');
  const workspaces = useAdmin<any>(scopeType === 'WORKSPACE' ? '/workspaces?limit=100' : null);
  const featureOptions = useMemo<Array<[string, string]>>(
    () => featureRuleOptions(catalog, ['*', 'All AI features']),
    [catalog],
  );
  const ROLES: Array<[string, string]> = [
    ['OWNER', 'Owner'],
    ['ADMIN', 'Admin'],
    ['MANAGER', 'Manager'],
    ['DEPARTMENT_HEAD', 'Department head'],
    ['PROJECT_MANAGER', 'Project manager'],
    ['HR_MANAGER', 'HR manager'],
    ['MEMBER', 'Member'],
  ];
  return (
    <ActionDialog
      title="Add feature rule"
      confirm="Save rule"
      disabled={scopeType !== 'GLOBAL' && !scopeId.trim()}
      onClose={onClose}
      onConfirm={async (reason) => {
        await adminSend('PUT', `${AI}/policies`, {
          featureRule,
          scopeType,
          scopeId: scopeType === 'GLOBAL' ? null : scopeId.trim(),
          effect,
          note: note || undefined,
          reason,
        });
        onSaved();
      }}
    >
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Choice name="Feature" value={featureRule} onChange={setFeatureRule} options={featureOptions} />
        <Choice
          name="Effect"
          value={effect}
          onChange={(v) => setEffect(v as 'ALLOW' | 'DENY')}
          options={[
            ['DENY', 'Deny'],
            ['ALLOW', 'Allow'],
          ]}
        />
        <Choice
          name="Applies to"
          value={scopeType}
          onChange={(v) => {
            setScopeType(v);
            setScopeId('');
          }}
          options={SCOPES}
        />
        {scopeType === 'PLAN' && (
          <Choice
            name="Plan"
            value={scopeId}
            onChange={setScopeId}
            options={[['', 'Choose a plan'], ...plans.map((p) => [p.planCode, p.planName] as [string, string])]}
          />
        )}
        {scopeType === 'ROLE' && (
          <Choice name="Role" value={scopeId} onChange={setScopeId} options={[['', 'Choose a role'], ...ROLES]} />
        )}
        {scopeType === 'MODULE' && (
          <Field name="Module key" value={scopeId} onChange={setScopeId} placeholder="ideas" hint="Entitlement key" />
        )}
        {scopeType === 'WORKSPACE' && (
          <Choice
            name="Workspace"
            value={scopeId}
            onChange={setScopeId}
            options={[
              ['', workspaces.loading ? 'Loading' : 'Choose a workspace'],
              ...((workspaces.data?.items || []) as any[]).map((w) => [w.id, w.name] as [string, string]),
            ]}
          />
        )}
        {scopeType === 'USER' && <Field name="User id" value={scopeId} onChange={setScopeId} hint="UUID from All users" />}
      </div>
      <Field name="Note" value={note} onChange={setNote} hint="Shown next to the rule" />
    </ActionDialog>
  );
}

function ExplainDrawer({ onClose }: { onClose: () => void }) {
  const [workspaceId, setWorkspaceId] = useState('');
  const [userId, setUserId] = useState('');
  const [query, setQuery] = useState<string | null>(null);
  const workspaces = useAdmin<any>('/workspaces?limit=100');
  const result = useAdmin<any>(query);
  return (
    <Drawer title="Check a person" subtitle="What one member gets for every AI feature, and which rule decided" onClose={onClose}>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Choice
          name="Workspace"
          value={workspaceId}
          onChange={setWorkspaceId}
          options={[['', 'Choose'], ...((workspaces.data?.items || []) as any[]).map((w) => [w.id, w.name] as [string, string])]}
        />
        <Field name="User id" value={userId} onChange={setUserId} />
      </div>
      <Button
        disabled={!workspaceId || !/^[0-9a-f-]{36}$/i.test(userId.trim())}
        onClick={() => setQuery(`${AI}/explain${queryString({ workspaceId, userId: userId.trim() })}`)}
      >
        Check
      </Button>
      {result.error && <Notice>{result.error}</Notice>}
      {result.data && (
        <div className="space-y-4">
          <p className="text-sm text-muted-foreground">
            Plan <span className="font-mono">{result.data.subject.planCode || '—'}</span> · role{' '}
            <span className="font-mono">{result.data.subject.roleKey || '—'}</span>
          </p>
          {result.data.features.map((g: any) => (
            <Panel key={g.key} title={g.label}>
              <ul className="divide-y divide-border text-sm">
                {g.features.map((f: any) => (
                  <li key={f.key} className="flex items-start justify-between gap-3 py-2">
                    <span>{f.label}</span>
                    <span className="text-right">
                      <Dot tone={f.available === false ? 'bad' : f.allowedByPolicy ? 'ok' : 'bad'} label={f.available === false ? 'Unavailable' : 'Available'} />
                      {f.reason && <span className="mt-0.5 block text-xs text-muted-foreground">{f.reason}</span>}
                    </span>
                  </li>
                ))}
              </ul>
            </Panel>
          ))}
        </div>
      )}
    </Drawer>
  );
}
