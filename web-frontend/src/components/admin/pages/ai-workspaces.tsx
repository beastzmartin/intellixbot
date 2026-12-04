'use client';

/**
 * AI Management: Workspace Management. Everything about AI in one workspace, set by platform administrators only:
 * AI on or off, features, models and budget, its own OpenRouter key, rules and limits inside the workspace (the
 * workspace, a role or a member), billing mode and custom pricing, requests, and 30 days of figures.
 * Workspaces themselves only see this read-only.
 */
import React, { useState } from 'react';
import { Button } from '@/components/ui/Button';
import { useAdminAccess } from '@/components/admin/AdminShell';
import { ActionDialog, Check, Choice, Drawer, Field, LoadState, PageHeader, Panel, PlainTable, Stat, Status, Tabs, adminSend, useAdmin } from '@/components/admin/kit';
import { label, queryString, when } from '@/lib/admin/format';
import { BILLING_MODES, limitPayload, limitUnit, modeLabel, periodWord } from '@/lib/admin/ai-control';
import { AI, Dot, FEATURE_RULE_LABEL, KeyValue, adminDelete, pct, usd } from '@/components/admin/ai/shared';
import { LimitForm } from '@/components/admin/pages/ai-limits';

export function AiWorkspacesPage() {
  const { can } = useAdminAccess();
  const [search, setSearch] = useState('');
  const [mode, setMode] = useState('');
  const [page, setPage] = useState(1);
  const { data, error, loading, reload } = useAdmin<any>(`${AI}/workspaces${queryString({ search: search.trim() || undefined, mode: mode || undefined, page, limit: 25 })}`);
  const [open, setOpen] = useState<{ id: string; name: string } | null>(null);
  const control = 'h-9 rounded-xl border border-border bg-input px-2.5 text-sm outline-none focus:border-primary';
  return (
    <>
      <PageHeader title="Workspace management" hint="AI settings, rules, limits, pricing and figures for one workspace. Workspaces see their AI usage and billing read-only and can only ask for more" />
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <input
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setPage(1);
          }}
          placeholder="Search workspaces"
          aria-label="Search workspaces"
          className={`${control} w-72 max-w-full px-3`}
        />
        <select
          aria-label="Billing"
          value={mode}
          onChange={(e) => {
            setMode(e.target.value);
            setPage(1);
          }}
          className={control}
        >
          <option value="">Every billing mode</option>
          {BILLING_MODES.map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
      </div>
      <LoadState error={error} loading={loading} has={Boolean(data)} onRetry={reload}>
        <Panel>
          <PlainTable
            onRow={(r) => setOpen({ id: r.workspaceId, name: r.name })}
            columns={[
              { key: 'name', name: 'Workspace' },
              { key: 'plan', name: 'Plan', render: (r) => r.plan || '—' },
              { key: 'mode', name: 'Billing', render: (r) => <span title={r.modeOverride ? 'Set for this workspace' : 'From the plan'}>{modeLabel(r.mode)}</span> },
              { key: 'pricing', name: 'Pricing', render: (r) => [r.unlimited ? 'Unlimited' : null, r.customPricing ? 'Custom' : null].filter(Boolean).join(' · ') || 'Standard' },
              { key: 'balance', name: 'Credit', right: true, render: (r) => (r.mode === 'CREDITS' ? usd(r.balanceUsd) : '—') },
              { key: 'requests', name: 'Requests this month', right: true, render: (r) => r.monthRequests.toLocaleString() },
              { key: 'cost', name: 'Provider spend', right: true, render: (r) => usd(r.monthCostUsd) },
              { key: 'charged', name: 'Charged', right: true, render: (r) => usd(r.monthChargedUsd) },
              { key: 'pending', name: 'Requests', right: true, render: (r) => (r.pendingRequests ? <span className="text-warning">{r.pendingRequests} waiting</span> : '—') },
            ]}
            rows={(data?.items || []).map((r: any) => ({ ...r, id: r.workspaceId }))}
            empty="No workspaces match"
          />
          {data && data.meta.totalPages > 1 && (
            <div className="mt-4 flex items-center justify-between text-xs text-muted-foreground">
              <span className="tabular-nums">
                Page {data.meta.page} of {data.meta.totalPages} · {data.meta.total.toLocaleString()} workspaces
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
      {open && <WorkspaceDrawer id={open.id} name={open.name} canManage={can('ai.manage')} onClose={() => setOpen(null)} onChanged={reload} />}
    </>
  );
}

type Tab = 'overview' | 'settings' | 'rules' | 'limits' | 'pricing';

function WorkspaceDrawer({ id, name, canManage, onClose, onChanged }: { id: string; name: string; canManage: boolean; onClose: () => void; onChanged: () => void }) {
  const { data, error, loading, reload } = useAdmin<any>(`${AI}/workspaces/${id}`);
  const routes = useAdmin<any>(`${AI}/routes`);
  const [tab, setTab] = useState<Tab>('overview');
  const changed = async () => {
    await reload();
    onChanged();
  };
  const catalog: any[] = routes.data?.features || [];
  return (
    <Drawer title={name} subtitle={data ? `${modeLabel(data.account.mode)}${data.account.unlimited ? ' · unlimited' : ''} · plan ${data.account.planCode || '—'}` : undefined} onClose={onClose}>
      <LoadState error={error} loading={loading} has={Boolean(data)} onRetry={reload}>
        {data && (
          <div className="space-y-6">
            <Tabs
              tabs={[
                ['overview', 'Overview'],
                ['settings', 'Settings'],
                ['rules', 'Feature rules'],
                ['limits', 'Limits'],
                ['pricing', 'Billing'],
              ]}
              value={tab}
              onChange={setTab}
            />
            {tab === 'overview' && <Overview d={data} />}
            {tab === 'settings' && <Settings d={data} workspaceId={id} canManage={canManage} onChanged={changed} />}
            {tab === 'rules' && <Rules d={data} workspaceId={id} catalog={catalog} canManage={canManage} onChanged={changed} />}
            {tab === 'limits' && <Limits d={data} workspaceId={id} catalog={catalog} canManage={canManage} onChanged={changed} />}
            {tab === 'pricing' && <Billing d={data} />}
          </div>
        )}
      </LoadState>
    </Drawer>
  );
}

function Overview({ d }: { d: any }) {
  const t = d.last30Days;
  const f = d.forecast;
  return (
    <>
      <Panel title="Last 30 days">
        <dl className="grid grid-cols-2 gap-x-6">
          <Stat name="Provider spend" value={usd(t.platformCostUsd)} note={t.costUsd !== t.platformCostUsd ? `${usd(t.costUsd)} incl. own key` : undefined} />
          <Stat name="Revenue" value={usd(t.revenueUsd)} note={`Margin ${pct(t.profitMarginPct)} · refunds ${usd(t.refundsUsd)}`} />
          <Stat name="Requests" value={t.requests.toLocaleString()} note={`${t.activeMembers} members · success ${pct(t.successRate)}`} />
          <Stat name="Voice" value={`${t.audioMinutes} min`} note={`${t.retried} retried · ${t.fallbacks} fell back`} />
        </dl>
        <p className="mt-3 border-t border-border pt-3 text-xs text-muted-foreground">
          {f.month}: {usd(f.costToDateUsd)} spent so far, {usd(f.projectedCostUsd)} projected, {usd(f.projectedRevenueUsd)} projected revenue
        </p>
      </Panel>
      <Panel title="Limits in force" hint="Every limit that applies to the workspace as a whole">
        {d.limitStatus.length ? (
          <ul className="space-y-3 text-sm">
            {d.limitStatus.map((l: any) => (
              <li key={l.id} className="flex items-baseline justify-between gap-3">
                <span className="min-w-0 truncate">
                  {l.name} <span className="text-xs text-muted-foreground">per {periodWord(l.period)}</span>
                </span>
                <span className="shrink-0 tabular-nums text-muted-foreground">
                  {limitUnit(l.metric, l.used)} of {limitUnit(l.metric, l.limitValue)} · {l.percent}%
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">No workspace-wide limits</p>
        )}
      </Panel>
      <Panel title="Features">
        <ul className="grid grid-cols-1 gap-2 text-sm sm:grid-cols-2">
          {d.features.flatMap((g: any) =>
            g.features.map((x: any) => (
              <li key={x.key} className="flex justify-between gap-2" title={x.reason || undefined}>
                <span className="min-w-0 truncate">
                  {g.label} · {x.label}
                </span>
                <span className="shrink-0 text-xs text-muted-foreground">
                  <Dot tone={x.available ? 'ok' : 'off'} label={x.available ? 'On' : 'Off'} />
                </span>
              </li>
            )),
          )}
        </ul>
      </Panel>
      <Panel title="Requests from the workspace">
        <PlainTable
          columns={[
            { key: 'createdAt', name: 'Asked', render: (r) => when(r.createdAt) },
            { key: 'kind', name: 'For', render: (r) => (r.kind === 'CREDITS' ? `${usd(r.creditsUsd)} credit` : r.limit?.name || 'Limit') },
            { key: 'status', name: 'Status', render: (r) => <Status value={r.status} /> },
          ]}
          rows={d.requests}
          empty="None. Decide requests under AI pricing & billing"
        />
      </Panel>
    </>
  );
}

function Settings({ d, workspaceId, canManage, onChanged }: { d: any; workspaceId: string; canManage: boolean; onChanged: () => void }) {
  const c = d.config;
  const [edit, setEdit] = useState(false);
  const [key, setKey] = useState<null | 'set' | 'remove'>(null);
  const [v, setV] = useState<any>({});
  const [apiKey, setApiKey] = useState('');
  const groups: Array<[string, string]> = d.features.flatMap((g: any) => [[g.key, `${g.label} (all)`], ...g.features.map((f: any) => [f.key, `${g.label} · ${f.label}`])]);
  return (
    <>
      <Panel
        title="AI settings"
        actions={
          canManage ? (
            <Button
              size="sm"
              variant="secondary"
              onClick={() => {
                setV({
                  enabled: c.enabled,
                  monthlyBudgetUsd: c.monthlyBudgetUsd ?? '',
                  perUserDailyRequests: c.perUserDailyRequests ?? '',
                  cacheEnabled: c.cacheEnabled,
                  requireOwnKey: c.requireOwnKey,
                  dataCollection: c.dataCollection || '',
                  voiceProcessing: c.voiceProcessing || 'CLOUD',
                  disabledFeatures: c.disabledFeatures || [],
                });
                setEdit(true);
              }}
            >
              Edit
            </Button>
          ) : undefined
        }
      >
        <KeyValue
          items={[
            ['AI', c.enabled ? 'On' : 'Off'],
            ['Switched off', c.disabledFeatures?.length ? c.disabledFeatures.map((x: string) => FEATURE_RULE_LABEL(x, d.features)).join(', ') : 'Nothing'],
            ['Monthly budget (provider cost)', c.monthlyBudgetUsd === null ? 'Platform default' : usd(c.monthlyBudgetUsd)],
            ['Requests per member per day', c.perUserDailyRequests ?? 'No cap'],
            ['Cache', c.cacheEnabled ? 'On' : 'Off'],
            ['Data policy', c.dataCollection ? label(c.dataCollection) : 'Platform setting'],
            ['Voice', c.voiceProcessing === 'DEVICE_ONLY' ? 'Device only (no cloud transcription)' : 'Cloud transcription allowed'],
            ['Own OpenRouter key', d.key?.configured ? `${d.key.hint || 'Set'}${c.requireOwnKey ? ' · required' : ''}` : 'None'],
          ]}
        />
        {canManage && (
          <div className="mt-4 flex gap-2">
            <Button size="sm" variant="secondary" onClick={() => setKey('set')}>
              {d.key?.configured ? 'Replace key' : 'Add own key'}
            </Button>
            {d.key?.configured && (
              <Button size="sm" variant="ghost" onClick={() => setKey('remove')}>
                Remove key
              </Button>
            )}
          </div>
        )}
      </Panel>
      {edit && (
        <ActionDialog
          title="AI settings for this workspace"
          confirm="Save"
          onClose={() => setEdit(false)}
          onConfirm={async (reason) => {
            await adminSend('PUT', `${AI}/workspaces/${workspaceId}/settings`, {
              enabled: v.enabled,
              monthlyBudgetUsd: v.monthlyBudgetUsd === '' ? null : Number(v.monthlyBudgetUsd),
              perUserDailyRequests: v.perUserDailyRequests === '' ? null : Number(v.perUserDailyRequests),
              cacheEnabled: v.cacheEnabled,
              requireOwnKey: v.requireOwnKey,
              dataCollection: v.dataCollection || null,
              voiceProcessing: v.voiceProcessing,
              disabledFeatures: v.disabledFeatures,
              reason,
            });
            onChanged();
          }}
        >
          <Check name="AI on in this workspace" checked={v.enabled} onChange={(x) => setV({ ...v, enabled: x })} />
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field name="Monthly budget, USD" type="number" value={String(v.monthlyBudgetUsd)} onChange={(x) => setV({ ...v, monthlyBudgetUsd: x })} hint="Provider cost; empty uses the platform default" />
            <Field name="Requests per member per day" type="number" value={String(v.perUserDailyRequests)} onChange={(x) => setV({ ...v, perUserDailyRequests: x })} hint="Empty: no cap" />
            <Choice name="Data policy" value={v.dataCollection} onChange={(x) => setV({ ...v, dataCollection: x })} options={[['', 'Platform setting'], ['deny', 'Providers may not keep data'], ['allow', 'Allow']]} />
          </div>
          <fieldset>
            <legend className="mb-2 text-xs text-muted-foreground">Switch off</legend>
            <div className="grid max-h-56 grid-cols-1 gap-1 overflow-y-auto sm:grid-cols-2">
              {groups.map(([k, l]) => (
                <Check key={k} name={l} checked={v.disabledFeatures.includes(k)} onChange={(on) => setV({ ...v, disabledFeatures: on ? [...v.disabledFeatures, k] : v.disabledFeatures.filter((x: string) => x !== k) })} />
              ))}
            </div>
          </fieldset>
          <Check name="Cache identical answers" checked={v.cacheEnabled} onChange={(x) => setV({ ...v, cacheEnabled: x })} />
          <Check name="Only use the workspace’s own key" checked={v.requireOwnKey} onChange={(x) => setV({ ...v, requireOwnKey: x })} />
          <Check
            name="Keep voice on the device"
            hint="Refuses cloud transcription for this workspace; only on-device dictation remains"
            checked={v.voiceProcessing === 'DEVICE_ONLY'}
            onChange={(x) => setV({ ...v, voiceProcessing: x ? 'DEVICE_ONLY' : 'CLOUD' })}
          />
        </ActionDialog>
      )}
      {key === 'set' && (
        <ActionDialog
          title="Workspace OpenRouter key"
          description="Checked with OpenRouter, then stored encrypted and sealed to this workspace. Requests on it are paid by the workspace and never charged credits."
          confirm="Save key"
          disabled={apiKey.trim().length < 10}
          onClose={() => {
            setKey(null);
            setApiKey('');
          }}
          onConfirm={async (reason) => {
            await adminSend('PUT', `${AI}/workspaces/${workspaceId}/key`, { apiKey: apiKey.trim(), reason });
            setApiKey('');
            onChanged();
          }}
        >
          <Field name="API key" type="password" value={apiKey} onChange={setApiKey} required />
        </ActionDialog>
      )}
      {key === 'remove' && (
        <ActionDialog
          title="Remove the workspace key"
          description="The workspace goes back to the platform key, unless it is required to use its own."
          confirm="Remove key"
          danger
          onClose={() => setKey(null)}
          onConfirm={async (reason) => {
            await adminDelete(`${AI}/workspaces/${workspaceId}/key?${new URLSearchParams({ reason })}`);
            onChanged();
          }}
        />
      )}
    </>
  );
}

function Rules({ d, workspaceId, catalog, canManage, onChanged }: { d: any; workspaceId: string; catalog: any[]; canManage: boolean; onChanged: () => void }) {
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<any | null>(null);
  const [v, setV] = useState<any>({ featureRule: '*', scopeType: 'ROLE', scopeId: '', effect: 'DENY' });
  const scopeName = (r: any) => (r.scopeType === 'WORKSPACE' ? 'Whole workspace' : r.scopeType === 'ROLE' ? d.roles.find((x: any) => x.key === r.scopeId)?.name || r.scopeId : r.scopeName || d.members.find((m: any) => m.userId === r.scopeId)?.name || 'Member');
  const featureOptions: Array<[string, string]> = [['*', 'All AI features'], ...catalog.flatMap((g: any) => [[g.key, `${g.label} (all)`] as [string, string], ...g.features.map((f: any) => [f.key, `${g.label} · ${f.label}`] as [string, string])])];
  return (
    <>
      <Panel
        title="Rules inside this workspace"
        hint="Narrow AI for the whole workspace, a role or one member, or make an exception for one member. Platform-wide denials always win"
        actions={canManage ? <Button size="sm" onClick={() => setAdding(true)}>Add rule</Button> : undefined}
      >
        <PlainTable
          columns={[
            { key: 'feature', name: 'Feature', render: (r) => FEATURE_RULE_LABEL(r.featureRule, catalog) },
            { key: 'scope', name: 'For', render: (r) => scopeName(r) },
            { key: 'effect', name: 'Effect', render: (r) => (r.effect === 'DENY' ? 'Off' : 'On (exception)') },
            ...(canManage ? [{ key: 'x', name: '', render: (r: any) => <button type="button" className="text-xs text-muted-foreground hover:text-destructive" onClick={() => setRemoving(r)}>Delete</button> }] : []),
          ]}
          rows={d.rules}
          empty="No rules: every feature the platform allows is on"
        />
      </Panel>
      {adding && (
        <ActionDialog
          title="Add rule"
          confirm="Save rule"
          disabled={v.scopeType !== 'WORKSPACE' && !v.scopeId}
          onClose={() => setAdding(false)}
          onConfirm={async (reason) => {
            await adminSend('PUT', `${AI}/workspaces/${workspaceId}/rules`, { ...v, scopeId: v.scopeType === 'WORKSPACE' ? null : v.scopeId, reason });
            onChanged();
          }}
        >
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Choice name="Feature" value={v.featureRule} onChange={(x) => setV({ ...v, featureRule: x })} options={featureOptions} />
            <Choice name="Effect" value={v.effect} onChange={(x) => setV({ ...v, effect: x })} options={[['DENY', 'Switch off'], ['ALLOW', 'Exception: keep on']]} />
            <Choice name="For" value={v.scopeType} onChange={(x) => setV({ ...v, scopeType: x, scopeId: '' })} options={[['WORKSPACE', 'Whole workspace'], ['ROLE', 'A role'], ['USER', 'One member']]} />
            {v.scopeType === 'ROLE' && <Choice name="Role" value={v.scopeId} onChange={(x) => setV({ ...v, scopeId: x })} options={[['', 'Choose'], ...d.roles.map((r: any) => [r.key, r.name] as [string, string])]} />}
            {v.scopeType === 'USER' && <Choice name="Member" value={v.scopeId} onChange={(x) => setV({ ...v, scopeId: x })} options={[['', 'Choose'], ...d.members.map((m: any) => [m.userId, m.name] as [string, string])]} />}
          </div>
        </ActionDialog>
      )}
      {removing && (
        <ActionDialog
          title="Delete rule"
          confirm="Delete"
          danger
          onClose={() => setRemoving(null)}
          onConfirm={async (reason) => {
            await adminDelete(`${AI}/workspaces/${workspaceId}/rules/${removing.id}?${new URLSearchParams({ reason })}`);
            onChanged();
          }}
        />
      )}
    </>
  );
}

function Limits({ d, workspaceId, catalog, canManage, onChanged }: { d: any; workspaceId: string; catalog: any[]; canManage: boolean; onChanged: () => void }) {
  const [edit, setEdit] = useState<any | null>(null);
  const [removing, setRemoving] = useState<any | null>(null);
  const own = (r: any) => r.ownerType === 'WORKSPACE';
  return (
    <>
      <Panel
        title="Limits for this workspace"
        hint="Custom limits and exceptions. A limit raised through an approved request replaces the wider one for this workspace"
        actions={canManage ? <Button size="sm" onClick={() => setEdit({})}>Add limit</Button> : undefined}
      >
        <PlainTable
          onRow={canManage ? (r) => own(r) && setEdit(r) : undefined}
          columns={[
            { key: 'name', name: 'Name' },
            { key: 'feature', name: 'Feature', render: (r) => FEATURE_RULE_LABEL(r.featureRule, catalog) },
            { key: 'scope', name: 'Counts', render: (r) => (r.scopeType === 'ROLE' ? `Role ${r.scopeId}` : r.scopeType === 'USER' ? d.members.find((m: any) => m.userId === r.scopeId)?.name || 'One member' : r.perMember ? 'Each member' : 'Whole workspace') },
            { key: 'limit', name: 'Limit', right: true, render: (r) => `${limitUnit(r.metric, r.limitValue)} per ${periodWord(r.period)}` },
            { key: 'type', name: 'Type', render: (r) => (r.enforcement === 'HARD' ? 'Hard' : 'Soft') },
            { key: 'source', name: 'Set', render: (r) => (own(r) ? 'Here' : 'Platform, for this workspace') },
            ...(canManage ? [{ key: 'x', name: '', render: (r: any) => (own(r) ? <button type="button" className="text-xs text-muted-foreground hover:text-destructive" onClick={() => setRemoving(r)}>Delete</button> : null) }] : []),
          ]}
          rows={d.limits}
          empty="No limits only for this workspace; platform and plan limits still apply"
        />
      </Panel>
      {edit && (
        <LimitEdit
          limit={edit}
          catalog={catalog}
          roles={d.roles}
          members={d.members}
          onClose={() => setEdit(null)}
          onSave={async (body) => {
            await adminSend(edit.id ? 'PUT' : 'POST', `${AI}/workspaces/${workspaceId}/limits${edit.id ? `/${edit.id}` : ''}`, body);
            onChanged();
          }}
        />
      )}
      {removing && (
        <ActionDialog
          title={`Delete limit "${removing.name}"`}
          confirm="Delete"
          danger
          onClose={() => setRemoving(null)}
          onConfirm={async (reason) => {
            await adminDelete(`${AI}/workspaces/${workspaceId}/limits/${removing.id}?${new URLSearchParams({ reason })}`);
            onChanged();
          }}
        />
      )}
    </>
  );
}

function LimitEdit({ limit, catalog, roles, members, onClose, onSave }: { limit: any; catalog: any[]; roles: any[]; members: any[]; onClose: () => void; onSave: (body: object) => Promise<void> }) {
  const [v, setV] = useState<any>({ scopeType: 'WORKSPACE', metric: 'REQUESTS', period: 'MONTH', enforcement: 'HARD', isActive: true, ...limit });
  return (
    <ActionDialog
      title={limit.id ? `Edit limit "${limit.name}"` : 'Add limit for this workspace'}
      confirm="Save limit"
      disabled={!String(v.name || '').trim() || v.limitValue === '' || v.limitValue === undefined}
      onClose={onClose}
      onConfirm={(reason) => onSave({ ...limitPayload(v), reason })}
    >
      <LimitForm value={v} onChange={setV} catalog={catalog} owner="WORKSPACE" roles={roles} members={members} />
    </ActionDialog>
  );
}

function Billing({ d }: { d: any }) {
  const a = d.account;
  return (
    <>
      <Panel title="Billing and pricing" hint="Change these under AI pricing & billing → Credit accounts">
        <KeyValue
          items={[
            ['Billing', `${modeLabel(a.mode)}${a.modeOverride ? ' (set for this workspace)' : ' (from the plan)'}`],
            ['Unlimited', a.unlimited ? 'Yes' : 'No'],
            ['Credit balance', usd(a.balanceUsd)],
            ['Markup', `${a.markupBps / 100}%${a.overrides.markupBps !== null ? ' (custom)' : ''}`],
            ['Fee per request', `${usd(a.fixedFeeUsd)}${a.overrides.fixedFeeUsd !== null ? ' (custom)' : ''}`],
            ['Feature rates', Object.keys(a.featureRates).length ? Object.entries(a.featureRates).map(([k, v]: any) => `${k} ×${v / 10_000}`).join(', ') : 'All 1×'],
            ['Note', a.overrides.pricingNote || '—'],
          ]}
        />
      </Panel>
      <Panel title="Ledger" hint="Latest 25 entries">
        <PlainTable
          columns={[
            { key: 'createdAt', name: 'Time', render: (r) => <span className="font-mono text-xs">{when(r.createdAt)}</span> },
            { key: 'entryType', name: 'Entry', render: (r) => label(r.entryType) },
            { key: 'cost', name: 'Provider cost', right: true, render: (r) => (r.costUsd === null || r.costUsd === undefined ? '—' : usd(r.costUsd)) },
            { key: 'amount', name: 'Amount', right: true, render: (r) => `${r.amountUsd > 0 ? '+' : ''}${usd(r.amountUsd)}` },
          ]}
          rows={d.entries.items}
          empty="No entries yet"
        />
      </Panel>
    </>
  );
}
