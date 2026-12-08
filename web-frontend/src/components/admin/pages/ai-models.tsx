'use client';

/** AI Management: Models (catalog, switches, defaults, per-feature routes) and Feature Controls (rules). */
import React, { useMemo, useState } from 'react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Notice } from '@/components/auth/AuthShell';
import { useAdminAccess } from '@/components/admin/AdminShell';
import { ActionDialog, Check, Choice, Drawer, Field, LoadState, PageHeader, Panel, PlainTable, Tabs, adminSend, useAdmin } from '@/components/admin/kit';
import { label, queryString, when } from '@/lib/admin/format';
import { AI, AiFeatureCatalog, Dot, FEATURE_RULE_LABEL, adminDelete, featureRuleOptions, ms, pct, usd } from '@/components/admin/ai/shared';
import { VoiceSettings } from '@/components/admin/ai/VoiceSettings';

const perM = (n: number | null | undefined) => (n === null || n === undefined ? '—' : `$${n.toLocaleString('en-US', { maximumFractionDigits: 3 })}`);

// ==== Models =======================================================================================================

export function AiModelsPage() {
  const { can } = useAdminAccess();
  const [tab, setTab] = useState<'models' | 'routes' | 'defaults' | 'voice'>('models');
  return (
    <>
      <PageHeader title="AI models" hint="The live OpenRouter catalog with current prices, which models are switched on, and which model each AI feature uses" />
      <Tabs
        tabs={[
          ['models', 'Catalog'],
          ['routes', 'Feature routing'],
          ['defaults', 'Defaults'],
          ['voice', 'Voice'],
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

function Catalog({ canManage }: { canManage: boolean }) {
  const [kind, setKind] = useState<'TEXT' | 'TRANSCRIPTION'>('TEXT');
  const [search, setSearch] = useState('');
  const [onlyUsed, setOnlyUsed] = useState(false);
  const { data, error, loading, reload } = useAdmin<any[]>(`${AI}/models${queryString({ kind, search: search.trim() || undefined })}`);
  const [edit, setEdit] = useState<any | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [syncResult, setSyncResult] = useState<string | null>(null);
  const rows = (data || []).filter((m) => !onlyUsed || m.usedAs.length || m.usage30d);
  const sync = async () => {
    setSyncing(true);
    setSyncResult(null);
    try {
      const r = await adminSend<any>('POST', `${AI}/models/sync`);
      setSyncResult(`${r.text} text and ${r.transcription} speech-to-text models · ${r.priceChanges} price changes recorded`);
      await reload();
    } catch (e) {
      setSyncResult((e as Error).message);
    } finally {
      setSyncing(false);
    }
  };
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex rounded-xl border border-border p-0.5" role="group" aria-label="Kind">
          {(['TEXT', 'TRANSCRIPTION'] as const).map((k) => (
            <button key={k} type="button" aria-pressed={kind === k} onClick={() => setKind(k)} className={`rounded-lg px-3 py-1 text-xs transition-colors ${kind === k ? 'bg-surface-hover font-medium' : 'text-muted-foreground hover:text-foreground'}`}>
              {k === 'TEXT' ? 'Text' : 'Speech-to-text'}
            </button>
          ))}
        </div>
        <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search" aria-label="Search models" className="h-9 min-w-48 flex-1 rounded-xl border border-border bg-input px-3 text-sm outline-none focus:border-primary" />
        <Check name="In use only" checked={onlyUsed} onChange={setOnlyUsed} />
        {canManage && (
          <Button variant="secondary" onClick={sync} loading={syncing}>
            Sync from OpenRouter
          </Button>
        )}
      </div>
      {syncResult && <p className="text-sm text-muted-foreground">{syncResult}</p>}
      <LoadState error={error} loading={loading} has={Boolean(data)} onRetry={reload}>
        <Panel>
          <PlainTable
            onRow={(r) => setEdit(r)}
            columns={[
              { key: 'id', name: 'Model', render: (r) => <span className="font-mono text-xs">{r.label || r.id}</span> },
              { key: 'state', name: 'State', render: (r) => (r.enabled ? (r.allowListed ? <Dot tone="ok" label="On" /> : <Dot tone="off" label="Not added" />) : <Dot tone="bad" label="Switched off" />) },
              { key: 'usedAs', name: 'Used as', render: (r) => (r.usedAs.length ? <span className="text-xs">{r.usedAs.join(', ')}</span> : <span className="text-muted-foreground">—</span>) },
              ...(kind === 'TEXT'
                ? [
                    { key: 'in', name: 'Input / 1M', right: true, render: (r: any) => perM(r.pricing.promptPerMillionUsd) },
                    { key: 'out', name: 'Output / 1M', right: true, render: (r: any) => perM(r.pricing.completionPerMillionUsd) },
                  ]
                : [{ key: 'audio', name: 'Per minute', right: true, render: (r: any) => (r.pricing.audioPerSecondUsd ? usd(r.pricing.audioPerSecondUsd * 60) : '—') }]),
              { key: 'tier', name: 'Tier', render: (r) => (r.tier ? label(r.tier) : '—') },
              { key: 'u', name: 'Requests 30d', right: true, render: (r) => r.usage30d?.requests?.toLocaleString() ?? '—' },
              { key: 's', name: 'Success', right: true, render: (r) => pct(r.usage30d?.successRate) },
              { key: 'p', name: 'p95', right: true, render: (r) => ms(r.usage30d?.p95LatencyMs) },
            ]}
            rows={rows}
            empty="No models. Sync the catalog from OpenRouter."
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
  return (
    <Drawer title={model.name} subtitle={<span className="font-mono text-xs">{model.id}</span>} onClose={onClose}>
      <Panel title="Prices">
        <PlainTable
          columns={[
            { key: 'capturedAt', name: 'Seen', render: (r) => when(r.capturedAt) },
            { key: 'p', name: model.kind === 'TEXT' ? 'Input / 1M' : 'Per second', right: true, render: (r) => (model.kind === 'TEXT' ? perM(Number(r.promptPrice) * 1e6) : usd(Number(r.promptPrice) || Number(r.audioPrice))) },
            ...(model.kind === 'TEXT' ? [{ key: 'c', name: 'Output / 1M', right: true, render: (r: any) => perM(Number(r.completionPrice) * 1e6) }] : []),
          ]}
          rows={history.data || []}
          empty="No price history yet. It is recorded on every sync."
        />
      </Panel>
      <Panel title="Facts">
        <dl className="grid grid-cols-2 gap-3 text-sm">
          <div>
            <dt className="text-xs text-muted-foreground">Context</dt>
            <dd className="tabular-nums">{model.contextLength?.toLocaleString() ?? '—'}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">Max output</dt>
            <dd className="tabular-nums">{model.maxCompletionTokens?.toLocaleString() ?? '—'}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">Structured output</dt>
            <dd>{model.supportsStructuredOutput ? 'Yes' : model.supportsResponseFormat ? 'JSON mode only' : 'No'}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">Expires</dt>
            <dd>{model.expirationDate || '—'}</dd>
          </div>
        </dl>
      </Panel>
      {canManage && (
        <Panel title="Settings">
          <div className="space-y-4">
            <Check name="Switched on" hint="Off: never used, even as a fallback" checked={enabled} onChange={setEnabled} />
            <Check name="Added to the platform" hint="Workspaces may choose it. With nothing added, every available model can be chosen" checked={allowListed} onChange={setAllowListed} />
            <Choice name="Tier" value={tier} onChange={setTier} hint="Routing profiles pick from models of their tier" options={[['', 'None'], ['ECONOMY', 'Economy'], ['BALANCED', 'Balanced'], ['QUALITY', 'Quality']]} />
            <Field name="Display name" value={lbl} onChange={setLbl} />
            <Field name="Notes" rows={2} value={notes} onChange={setNotes} />
            <Button onClick={() => setConfirm(true)}>Save</Button>
          </div>
        </Panel>
      )}
      {confirm && (
        <ActionDialog
          title="Save model settings"
          confirm="Save"
          onClose={() => setConfirm(false)}
          onConfirm={async (reason) => {
            await adminSend('PUT', `${AI}/models/${model.id}`, { enabled, allowListed, tier: tier || null, label: lbl || null, notes: notes || null, reason });
            onSaved();
            onClose();
          }}
        />
      )}
    </Drawer>
  );
}

function ModelPicker({ value, onChange, kind, name, hint, allowEmpty = true }: { value: string; onChange: (v: string) => void; kind: 'TEXT' | 'TRANSCRIPTION'; name: string; hint?: string; allowEmpty?: boolean }) {
  const { data } = useAdmin<any[]>(`${AI}/models${queryString({ kind })}`);
  const options: Array<[string, string]> = [
    ...(allowEmpty ? ([['', 'Platform default']] as Array<[string, string]>) : []),
    ...(data || []).filter((m) => m.enabled).map((m) => [m.id, `${m.label || m.id}${kind === 'TEXT' && m.pricing.promptPerMillionUsd !== null ? ` · ${perM(m.pricing.promptPerMillionUsd)}/${perM(m.pricing.completionPerMillionUsd)}` : ''}`] as [string, string]),
  ];
  if (value && !options.some(([v]) => v === value)) options.push([value, `${value} (not available)`]);
  return <Choice name={name} hint={hint} value={value} onChange={onChange} options={options} />;
}

function Routes({ canManage }: { canManage: boolean }) {
  const { data, error, loading, reload } = useAdmin<any>(`${AI}/routes`);
  const [edit, setEdit] = useState<{ feature: string; label: string; route: any | null } | null>(null);
  return (
    <LoadState error={error} loading={loading} has={Boolean(data)} onRetry={reload}>
      {data && (
        <div className="space-y-6">
          <p className="max-w-3xl text-sm text-muted-foreground">
            A route gives a feature its own primary and fallback models, a routing profile, price ceilings and provider rules. Features without a route use the defaults: <span className="font-mono text-xs">{data.defaults.text.join(' → ')}</span>.
          </p>
          {data.features.filter((g: any) => !g.crossGroup).map((g: any) => (
            <Panel key={g.key} title={g.label}>
              <PlainTable
                onRow={canManage ? (r) => setEdit({ feature: r.key, label: r.label, route: r.route }) : undefined}
                columns={[
                  { key: 'label', name: 'Feature' },
                  { key: 'chain', name: 'Models', render: (r) => (r.route ? <span className="font-mono text-xs">{[r.route.primaryModel || `${label(r.route.profile)} profile`, ...r.route.fallbackModels].join(' → ')}</span> : <span className="text-muted-foreground">Defaults</span>) },
                  { key: 'profile', name: 'Profile', render: (r) => (r.route ? label(r.route.profile) : '—') },
                  { key: 'ceiling', name: 'Ceiling / 1M', right: true, render: (r) => (r.route?.maxPromptPerMillion !== null && r.route?.maxPromptPerMillion !== undefined ? `${perM(r.route.maxPromptPerMillion)} · ${perM(r.route.maxOutputPerMillion)}` : '—') },
                  { key: 'tokens', name: 'Max output', right: true, render: (r) => r.route?.maxOutputTokens?.toLocaleString() ?? '—' },
                ]}
                rows={g.features.map((f: any) => ({ id: f.key, key: f.key, label: f.label, route: data.routes.find((r: any) => r.feature === f.key) || null }))}
                empty="No features"
              />
            </Panel>
          ))}
        </div>
      )}
      {edit && <RouteDialog feature={edit.feature} title={edit.label} route={edit.route} onClose={() => setEdit(null)} onSaved={reload} />}
    </LoadState>
  );
}

function RouteDialog({ feature, title, route, onClose, onSaved }: { feature: string; title: string; route: any | null; onClose: () => void; onSaved: () => void }) {
  const kind = /(^|[._])voice$/.test(feature) ? 'TRANSCRIPTION' : 'TEXT';
  const [primary, setPrimary] = useState<string>(route?.primaryModel || '');
  const [fb1, setFb1] = useState<string>(route?.fallbackModels?.[0] || '');
  const [fb2, setFb2] = useState<string>(route?.fallbackModels?.[1] || '');
  const [profile, setProfile] = useState<string>(route?.profile || 'BALANCED');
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
  if (remove)
    return (
      <ActionDialog
        title={`Use defaults for ${title}`}
        confirm="Remove route"
        danger
        onClose={onClose}
        onConfirm={async (reason) => {
          await adminDelete(`${AI}/routes/${feature}`, { reason });
          onSaved();
        }}
      />
    );
  return (
    <ActionDialog
      title={`Routing for ${title}`}
      description="Models must be available in the catalog. A request moves to the next model when one fails or is above the price ceiling."
      confirm="Save route"
      onClose={onClose}
      onConfirm={async (reason) => {
        await adminSend('PUT', `${AI}/routes/${feature}`, {
          primaryModel: primary || null,
          fallbackModels: [fb1, fb2].filter(Boolean),
          profile,
          maxPromptPerMillion: numOrNull(maxIn),
          maxOutputPerMillion: numOrNull(maxOut),
          maxOutputTokens: numOrNull(tokensCap),
          providerOnly: list(only),
          providerIgnore: list(ignore),
          temperature: numOrNull(temperature),
          reasoningEffort: reasoning || null,
          timeoutMs: timeout.trim() === '' ? null : Math.round(Number(timeout) * 1000),
          maxRetries: numOrNull(retries),
          reason,
        });
        onSaved();
      }}
    >
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <ModelPicker kind={kind} name="Primary" value={primary} onChange={setPrimary} />
        <Choice name="Profile" value={profile} onChange={setProfile} hint="Economy sorts providers by price; quality by throughput" options={[['ECONOMY', 'Economy'], ['BALANCED', 'Balanced'], ['QUALITY', 'Quality']]} />
        <ModelPicker kind={kind} name="First fallback" value={fb1} onChange={setFb1} />
        <ModelPicker kind={kind} name="Second fallback" value={fb2} onChange={setFb2} />
        {kind === 'TEXT' && (
          <>
            <Field name="Input ceiling, USD / 1M" value={maxIn} onChange={setMaxIn} type="number" />
            <Field name="Output ceiling, USD / 1M" value={maxOut} onChange={setMaxOut} type="number" />
            <Field name="Max output tokens" value={tokensCap} onChange={setTokensCap} type="number" />
          </>
        )}
        {kind === 'TEXT' && (
          <>
            <Field name="Temperature" value={temperature} onChange={setTemperature} type="number" hint="0–1.5; empty keeps each feature’s own" />
            <Choice name="Reasoning" value={reasoning} onChange={setReasoning} options={[['', 'Model default'], ['NONE', 'Off'], ['LOW', 'Low'], ['MEDIUM', 'Medium'], ['HIGH', 'High']]} />
          </>
        )}
        <Field name="Timeout, seconds" value={timeout} onChange={setTimeoutS} type="number" hint="2–180; empty uses the platform setting" />
        <Field name="Retries per model" value={retries} onChange={setRetries} type="number" hint="0–5; empty uses the platform setting" />
        <Field name="Only these providers" value={only} onChange={setOnly} placeholder="groq, deepinfra" />
        <Field name="Never these providers" value={ignore} onChange={setIgnore} />
      </div>
      {route && (
        <button type="button" onClick={() => setRemove(true)} className="text-sm text-destructive hover:underline">
          Remove this route and use the defaults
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
        <Panel title="Text" hint="Used by features without their own route">
          <div className="space-y-3">
            <ModelPicker kind="TEXT" allowEmpty={false} name="Default" value={t[0] || ''} onChange={(v) => slot(t, 0, setText, v)} />
            <ModelPicker kind="TEXT" name="Fallback 1" value={t[1] || ''} onChange={(v) => slot(t, 1, setText, v)} />
            <ModelPicker kind="TEXT" name="Fallback 2" value={t[2] || ''} onChange={(v) => slot(t, 2, setText, v)} />
          </div>
        </Panel>
        <Panel title="Speech-to-text">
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
          title="Save default models"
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
        title="Feature management"
        hint="Which AI features run, for which plans, modules, workspaces, roles and people. The most specific rule wins; between equals, deny wins. Workspace owners can only narrow what is allowed here"
        actions={
          <>
            <Button variant="secondary" onClick={() => setExplain(true)}>
              Check a person
            </Button>
            {can('ai.manage') && <Button onClick={() => setAdding({ featureRule: '*' })}>Add rule</Button>}
          </>
        }
      />
      <LoadState error={policies.error || routes.error} loading={policies.loading || routes.loading} has={Boolean(policies.data && catalog)} onRetry={() => void Promise.all([policies.reload(), routes.reload()])}>
        <div className="space-y-6">
          <Panel>
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div>
                <p className="text-sm font-semibold">All AI features</p>
                <p className="mt-1 text-sm text-muted-foreground">The global switch. Off stops every AI request on the platform at once.</p>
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
            {rulesFor('*').length > 0 && <RuleList plans={plans.data || []} rules={rulesFor('*')} onRemove={can('ai.manage') ? setRemoving : undefined} />}
          </Panel>
          {catalog?.map((g) => (
            <Panel key={g.key} title={g.label} actions={can('ai.manage') && <Button size="sm" variant="secondary" aria-label={`Add rule for all of ${g.label}`} onClick={() => setAdding({ featureRule: g.key })}>Add group rule</Button>}>
              {rulesFor(g.key).length > 0 && (
                <div className="mb-4">
                  <p className="mb-1 text-xs text-muted-foreground">Whole group</p>
                  <RuleList plans={plans.data || []} rules={rulesFor(g.key)} onRemove={can('ai.manage') ? setRemoving : undefined} />
                </div>
              )}
              {g.crossGroup ? (
                <p className="text-sm text-muted-foreground">
                  One switch across groups. A group rule here covers {g.features.map((f) => f.label.toLowerCase()).join(', ') || 'no features yet'}; a rule on a single feature still decides for that feature.
                </p>
              ) : (
              <ul className="divide-y divide-border">
                {g.features.map((f) => {
                  const rules = rulesFor(f.key);
                  return (
                    <li key={f.key} className="py-3">
                      <div className="flex items-center justify-between gap-4">
                        <div className="min-w-0">
                          <p className="text-sm">{f.label}</p>
                          <p className="font-mono text-[11px] text-muted-foreground">{f.key}</p>
                        </div>
                        {can('ai.manage') && (
                          <button type="button" aria-label={`Add rule for ${f.label}`} className="shrink-0 text-sm text-primary hover:underline" onClick={() => setAdding({ featureRule: f.key })}>
                            Add rule
                          </button>
                        )}
                      </div>
                      {rules.length > 0 && <RuleList plans={plans.data || []} rules={rules} onRemove={can('ai.manage') ? setRemoving : undefined} />}
                    </li>
                  );
                })}
              </ul>
              )}
            </Panel>
          ))}
        </div>
      </LoadState>
      {adding && catalog && <RuleDialog initial={adding.featureRule} catalog={catalog} plans={plans.data || []} onClose={() => setAdding(null)} onSaved={policies.reload} />}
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
            {r.scopeId && <span className="ml-1 text-muted-foreground">· {r.scopeType === 'PLAN' ? plans.find((p) => p.planCode === r.scopeId)?.planName || r.scopeLabel : r.scopeLabel}</span>}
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

function RuleDialog({ initial, catalog, plans, onClose, onSaved }: { initial: string; catalog: AiFeatureCatalog; plans: any[]; onClose: () => void; onSaved: () => void }) {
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
  const ROLES: Array<[string, string]> = [['OWNER', 'Owner'], ['ADMIN', 'Admin'], ['MANAGER', 'Manager'], ['DEPARTMENT_HEAD', 'Department head'], ['PROJECT_MANAGER', 'Project manager'], ['HR_MANAGER', 'HR manager'], ['MEMBER', 'Member']];
  return (
    <ActionDialog
      title="Add feature rule"
      confirm="Save rule"
      disabled={scopeType !== 'GLOBAL' && !scopeId.trim()}
      onClose={onClose}
      onConfirm={async (reason) => {
        await adminSend('PUT', `${AI}/policies`, { featureRule, scopeType, scopeId: scopeType === 'GLOBAL' ? null : scopeId.trim(), effect, note: note || undefined, reason });
        onSaved();
      }}
    >
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Choice name="Feature" value={featureRule} onChange={setFeatureRule} options={featureOptions} />
        <Choice name="Effect" value={effect} onChange={(v) => setEffect(v as 'ALLOW' | 'DENY')} options={[['DENY', 'Deny'], ['ALLOW', 'Allow']]} />
        <Choice
          name="Applies to"
          value={scopeType}
          onChange={(v) => {
            setScopeType(v);
            setScopeId('');
          }}
          options={SCOPES}
        />
        {scopeType === 'PLAN' && <Choice name="Plan" value={scopeId} onChange={setScopeId} options={[['', 'Choose a plan'], ...plans.map((p) => [p.planCode, p.planName] as [string, string])]} />}
        {scopeType === 'ROLE' && <Choice name="Role" value={scopeId} onChange={setScopeId} options={[['', 'Choose a role'], ...ROLES]} />}
        {scopeType === 'MODULE' && <Field name="Module key" value={scopeId} onChange={setScopeId} placeholder="ideas" hint="The entitlement key of a billing module" />}
        {scopeType === 'WORKSPACE' && (
          <Choice name="Workspace" value={scopeId} onChange={setScopeId} options={[['', workspaces.loading ? 'Loading' : 'Choose a workspace'], ...((workspaces.data?.items || []) as any[]).map((w) => [w.id, w.name] as [string, string])]} />
        )}
        {scopeType === 'USER' && <Field name="User id" value={scopeId} onChange={setScopeId} hint="From All users" />}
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
        <Choice name="Workspace" value={workspaceId} onChange={setWorkspaceId} options={[['', 'Choose'], ...((workspaces.data?.items || []) as any[]).map((w) => [w.id, w.name] as [string, string])]} />
        <Field name="User id" value={userId} onChange={setUserId} />
      </div>
      <Button disabled={!workspaceId || !/^[0-9a-f-]{36}$/i.test(userId.trim())} onClick={() => setQuery(`${AI}/explain${queryString({ workspaceId, userId: userId.trim() })}`)}>
        Check
      </Button>
      {result.error && <Notice>{result.error}</Notice>}
      {result.data && (
        <div className="space-y-4">
          <p className="text-sm text-muted-foreground">
            Plan <span className="font-mono">{result.data.subject.planCode || '—'}</span> · role <span className="font-mono">{result.data.subject.roleKey || '—'}</span>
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
