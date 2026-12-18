'use client';

/**
 * AI Management: Limits & Quotas (this page), plus the plan, pack, request and credit-account panels that the
 * AI Pricing & Billing page shows.
 */
import React, { useState } from 'react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { useAdminAccess } from '@/components/admin/AdminShell';
import { ActionDialog, Check, Choice, Drawer, Field, LoadState, PageHeader, Panel, PlainTable, Status, adminSend, useAdmin } from '@/components/admin/kit';
import { label, money, queryString, when } from '@/lib/admin/format';
import { AI, FEATURE_RULE_LABEL, KeyValue, adminDelete, featureRuleOptions, inr, newKey, usd } from '@/components/admin/ai/shared';
import { LIMIT_METRICS, LIMIT_PERIODS, BILLING_MODES, limitPayload, limitUnit, modeLabel, periodWord, ratesToText, textToRates } from '@/lib/admin/ai-control';

export const METRICS = LIMIT_METRICS;
const unit = limitUnit;
const per = (r: any) => `per ${periodWord(r.period)}${r.period === 'MONTH' && r.resetAnchorDay ? `, from day ${r.resetAnchorDay}` : ''}`;

export function AiLimitsPage() {
  const { can } = useAdminAccess();
  return (
    <>
      <PageHeader
        title="Limits & quotas"
        hint="Requests, charges, tokens and voice minutes per day, week, month or year, for every workspace, a plan, one workspace, a role or a person. Workspace-specific limits and exceptions are also set under Workspace management"
      />
      <Limits canManage={can('ai.manage')} />
    </>
  );
}

// ---- limits ---------------------------------------------------------------------------------------------------

function Limits({ canManage }: { canManage: boolean }) {
  const limits = useAdmin<any[]>(`${AI}/limits`);
  const routes = useAdmin<any>(`${AI}/routes`);
  const plans = useAdmin<any[]>(`${AI}/plans`);
  const [edit, setEdit] = useState<any | null>(null);
  const [removing, setRemoving] = useState<any | null>(null);
  const catalog = routes.data?.features;
  return (
    <LoadState error={limits.error} loading={limits.loading} has={Boolean(limits.data)} onRetry={limits.reload}>
      <div className="mb-4 flex items-center justify-between gap-4">
        <p className="max-w-3xl text-sm text-muted-foreground">Every limit that applies to a request is checked; the strictest one stops it. Hard limits refuse, soft limits only raise an alert. Global, plan and workspace limits count each workspace separately.</p>
        {canManage && <Button onClick={() => setEdit({})}>Add limit</Button>}
      </div>
      <Panel>
        <PlainTable
          onRow={canManage ? setEdit : undefined}
          columns={[
            { key: 'name', name: 'Name' },
            { key: 'feature', name: 'Feature', render: (r) => FEATURE_RULE_LABEL(r.featureRule, catalog) },
            { key: 'scope', name: 'Applies to', render: (r) => `${label(r.scopeType)}${r.scopeId ? ` · ${r.scopeId.length > 20 ? `${r.scopeId.slice(0, 8)}…` : r.scopeId}` : ''}${r.perMember ? ', per member' : ''}` },
            { key: 'limit', name: 'Limit', right: true, render: (r) => `${unit(r.metric, r.limitValue)} ${per(r)}` },
            { key: 'enforcement', name: 'Type', render: (r) => <Badge variant={r.enforcement === 'HARD' ? 'destructive' : 'warning'}>{r.enforcement === 'HARD' ? 'Hard' : 'Soft'}</Badge> },
            { key: 'alert', name: 'Alert at', right: true, render: (r) => (r.alertAtPct ? `${r.alertAtPct}%` : '—') },
            { key: 'active', name: 'State', render: (r) => <Status value={r.isActive ? 'ACTIVE' : 'DISABLED'} /> },
            ...(canManage
              ? [{ key: 'x', name: '', render: (r: any) => <button type="button" className="text-xs text-muted-foreground hover:text-destructive" onClick={() => setRemoving(r)}>Delete</button> }]
              : []),
          ]}
          rows={limits.data || []}
          empty="No platform limits. Budgets and per-minute limits still apply."
        />
      </Panel>
      {edit && <LimitDialog limit={edit} catalog={catalog || []} plans={plans.data || []} owner="PLATFORM" onClose={() => setEdit(null)} onSaved={limits.reload} />}
      {removing && (
        <ActionDialog
          title={`Delete limit "${removing.name}"`}
          confirm="Delete"
          danger
          onClose={() => setRemoving(null)}
          onConfirm={async (reason) => {
            await adminDelete(`${AI}/limits/${removing.id}`, { reason });
            await limits.reload();
          }}
        />
      )}
    </LoadState>
  );
}

/** Shared by the platform page and the workspace settings panel (which posts without a reason). */
export function LimitForm({ value, onChange, catalog, plans, owner, roles, members }: { value: any; onChange: (v: any) => void; catalog: any[]; plans?: any[]; owner: 'PLATFORM' | 'WORKSPACE'; roles?: Array<{ key: string; name: string }>; members?: Array<{ userId: string; name: string }> }) {
  const set = (k: string) => (v: any) => onChange({ ...value, [k]: v });
  const scopes: Array<[string, string]> =
    owner === 'PLATFORM'
      ? [['GLOBAL', 'Each workspace'], ['PLAN', 'Workspaces on a plan'], ['WORKSPACE', 'One workspace'], ['ROLE', 'A role'], ['USER', 'One person']]
      : [['WORKSPACE', 'This workspace'], ['ROLE', 'A role'], ['USER', 'One member']];
  const featureOptions = featureRuleOptions(catalog, ['', 'All AI features']);
  const perMemberChoice = value.scopeType === 'GLOBAL' || value.scopeType === 'PLAN' || value.scopeType === 'WORKSPACE';
  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
      <Field name="Name" value={value.name || ''} onChange={set('name')} required />
      <Choice name="Feature" value={value.featureRule || ''} onChange={set('featureRule')} options={featureOptions} />
      <Choice name="Applies to" value={value.scopeType} onChange={(v) => onChange({ ...value, scopeType: v, scopeId: '' })} options={scopes} />
      {value.scopeType === 'PLAN' && <Choice name="Plan" value={value.scopeId || ''} onChange={set('scopeId')} options={[['', 'Choose'], ...(plans || []).map((p: any) => [p.planCode, p.planName] as [string, string])]} />}
      {value.scopeType === 'ROLE' &&
        (roles ? (
          <Choice name="Role" value={value.scopeId || ''} onChange={set('scopeId')} options={[['', 'Choose'], ...roles.map((r) => [r.key, r.name] as [string, string])]} />
        ) : (
          <Field name="Role key" value={value.scopeId || ''} onChange={set('scopeId')} placeholder="MEMBER" />
        ))}
      {value.scopeType === 'USER' &&
        (members ? (
          <Choice name="Member" value={value.scopeId || ''} onChange={set('scopeId')} options={[['', 'Choose'], ...members.map((m) => [m.userId, m.name] as [string, string])]} />
        ) : (
          <Field name="User id" value={value.scopeId || ''} onChange={set('scopeId')} />
        ))}
      {value.scopeType === 'WORKSPACE' && owner === 'PLATFORM' && <Field name="Workspace id" value={value.scopeId || ''} onChange={set('scopeId')} />}
      <Choice name="Measure" value={value.metric} onChange={set('metric')} options={METRICS} />
      <Choice name="Period (UTC)" value={value.period} onChange={set('period')} options={LIMIT_PERIODS} />
      {value.period === 'MONTH' && <Field name="Resets on day" type="number" value={String(value.resetAnchorDay ?? '')} onChange={set('resetAnchorDay')} hint="1–28; empty is the 1st" />}
      <Field
        name={
          value.metric === 'COST_USD' || value.metric === 'CHARGE_USD'
            ? 'Limit, USD'
            : value.metric === 'AUDIO_MINUTES'
              ? 'Limit, minutes'
              : value.metric === 'SPEECH_CHARS'
                ? 'Limit, characters'
                : 'Limit'
        }
        type="number"
        value={String(value.limitValue ?? '')}
        onChange={set('limitValue')}
        required
        hint={value.metric === 'COST_USD' ? 'What the platform pays AI providers' : value.metric === 'CHARGE_USD' ? 'What the workspace is charged' : undefined}
      />
      <Choice name="Type" value={value.enforcement} onChange={set('enforcement')} options={[['HARD', 'Hard: refuse'], ['SOFT', 'Soft: alert only']]} />
      <Field name="Alert at, %" type="number" value={String(value.alertAtPct ?? '')} onChange={set('alertAtPct')} hint="Optional early warning" />
      <div className="space-y-3 pt-6">
        {perMemberChoice && <Check name="Count each member separately" checked={Boolean(value.perMember)} onChange={set('perMember')} />}
        <Check name="Active" checked={value.isActive !== false} onChange={set('isActive')} />
      </div>
    </div>
  );
}

export { limitPayload } from '@/lib/admin/ai-control';

function LimitDialog({ limit, catalog, plans, owner, onClose, onSaved }: { limit: any; catalog: any[]; plans: any[]; owner: 'PLATFORM'; onClose: () => void; onSaved: () => void }) {
  const [v, setV] = useState<any>({ scopeType: 'GLOBAL', metric: 'REQUESTS', period: 'DAY', enforcement: 'HARD', isActive: true, ...limit });
  return (
    <ActionDialog
      title={limit.id ? `Edit limit "${limit.name}"` : 'Add limit'}
      confirm="Save limit"
      disabled={!String(v.name || '').trim() || v.limitValue === '' || v.limitValue === undefined}
      onClose={onClose}
      onConfirm={async (reason) => {
        await adminSend(limit.id ? 'PUT' : 'POST', `${AI}/limits${limit.id ? `/${limit.id}` : ''}`, { ...limitPayload(v), reason });
        onSaved();
      }}
    >
      <LimitForm value={v} onChange={setV} catalog={catalog} plans={plans} owner={owner} />
    </ActionDialog>
  );
}

// ---- plans --------------------------------------------------------------------------------------------------

export function Plans({ canManage }: { canManage: boolean }) {
  const { data, error, loading, reload } = useAdmin<any[]>(`${AI}/plans`);
  const [edit, setEdit] = useState<any | null>(null);
  return (
    <LoadState error={error} loading={loading} has={Boolean(data)} onRetry={reload}>
      <p className="mb-4 max-w-3xl text-sm text-muted-foreground">
        Workspaces on a plan with credits switched on can use the platform key only while they have AI credit. Included credits renew each month and unused ones expire; trial credits are granted once and expire after the trial.
      </p>
      <Panel>
        <PlainTable
          onRow={canManage ? setEdit : undefined}
          columns={[
            { key: 'planName', name: 'Plan' },
            { key: 'ai', name: 'AI in plan', render: (r) => (r.aiIncluded ? 'Yes' : <span className="text-destructive">No</span>) },
            { key: 'mode', name: 'Pays with', render: (r) => (r.enforceCredits ? 'Prepaid credits' : 'Included (budget)') },
            { key: 'included', name: 'Included / month', right: true, render: (r) => usd(r.monthlyIncludedUsd) },
            { key: 'trial', name: 'Trial', right: true, render: (r) => (r.trialUsd ? `${usd(r.trialUsd)} · ${r.trialDays} days` : '—') },
            { key: 'status', name: 'Plan status', render: (r) => <Status value={r.planStatus} /> },
          ]}
          rows={(data || []).map((p) => ({ ...p, id: p.planCode }))}
          empty="No subscription plans yet"
        />
      </Panel>
      {edit && <PlanDialog plan={edit} onClose={() => setEdit(null)} onSaved={reload} />}
    </LoadState>
  );
}

function PlanDialog({ plan, onClose, onSaved }: { plan: any; onClose: () => void; onSaved: () => void }) {
  const [ai, setAi] = useState<boolean>(plan.aiIncluded);
  const [credits, setCredits] = useState<boolean>(plan.enforceCredits);
  const [included, setIncluded] = useState(String(plan.monthlyIncludedUsd));
  const [trial, setTrial] = useState(String(plan.trialUsd));
  const [days, setDays] = useState(String(plan.trialDays));
  return (
    <ActionDialog
      title={`AI on the ${plan.planName} plan`}
      confirm="Save"
      onClose={onClose}
      onConfirm={async (reason) => {
        await adminSend('PUT', `${AI}/plans/${plan.planCode}`, { aiIncluded: ai, enforceCredits: credits, monthlyIncludedUsd: Number(included) || 0, trialUsd: Number(trial) || 0, trialDays: Number(days) || 14, reason });
        onSaved();
      }}
    >
      <Check name="AI features included" checked={ai} onChange={setAi} />
      <Check name="Pay with AI credits" hint="Off: AI is limited only by monthly budgets" checked={credits} onChange={setCredits} />
      <div className="grid gap-4 sm:grid-cols-3">
        <Field name="Included per month, USD" type="number" value={included} onChange={setIncluded} />
        <Field name="Trial credit, USD" type="number" value={trial} onChange={setTrial} />
        <Field name="Trial length, days" type="number" value={days} onChange={setDays} />
      </div>
    </ActionDialog>
  );
}

// ---- add-ons --------------------------------------------------------------------------------------------------

export function Addons({ canManage }: { canManage: boolean }) {
  const { data, error, loading, reload } = useAdmin<any[]>(`${AI}/addons`);
  const [edit, setEdit] = useState<any | null>(null);
  return (
    <LoadState error={error} loading={loading} has={Boolean(data)} onRetry={reload}>
      <div className="mb-4 flex items-center justify-between gap-4">
        <p className="max-w-3xl text-sm text-muted-foreground">Packs of AI credit that workspace owners can request. Credits arrive when an administrator approves the request; there is no online payment yet.</p>
        {canManage && <Button onClick={() => setEdit({})}>Add pack</Button>}
      </div>
      <Panel>
        <PlainTable
          onRow={canManage ? setEdit : undefined}
          columns={[
            { key: 'name', name: 'Pack' },
            { key: 'code', name: 'Code', render: (r) => <span className="font-mono text-xs">{r.code}</span> },
            { key: 'credits', name: 'Credit', right: true, render: (r) => usd(r.creditsUsd) },
            { key: 'price', name: 'Price', right: true, render: (r) => money(r.priceMinor, r.currency) },
            { key: 'margin', name: 'Price vs credit', right: true, render: (r) => (r.currency === 'USD' && r.creditsUsd ? `${Math.round((r.price / r.creditsUsd - 1) * 100)}%` : '—') },
            { key: 'status', name: 'Status', render: (r) => <Status value={r.status} /> },
          ]}
          rows={data || []}
          empty="No add-on packs yet"
        />
      </Panel>
      {edit && <AddonDialog addon={edit} onClose={() => setEdit(null)} onSaved={reload} />}
    </LoadState>
  );
}

function AddonDialog({ addon, onClose, onSaved }: { addon: any; onClose: () => void; onSaved: () => void }) {
  const [v, setV] = useState<any>({ code: '', name: '', description: '', currency: 'INR', status: 'DRAFT', ...addon, creditsUsd: addon.creditsUsd ?? '', price: addon.price ?? '' });
  const set = (k: string) => (x: any) => setV({ ...v, [k]: x });
  return (
    <ActionDialog
      title={addon.id ? `Edit ${addon.name}` : 'Add AI credit pack'}
      confirm="Save pack"
      disabled={!v.code || !v.name || !(Number(v.creditsUsd) > 0) || v.price === ''}
      onClose={onClose}
      onConfirm={async (reason) => {
        await adminSend(addon.id ? 'PUT' : 'POST', `${AI}/addons${addon.id ? `/${addon.id}` : ''}`, {
          code: v.code,
          name: v.name,
          description: v.description || null,
          creditsUsd: Number(v.creditsUsd),
          price: Number(v.price),
          currency: v.currency,
          status: v.status,
          reason,
        });
        onSaved();
      }}
    >
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Field name="Name" value={v.name} onChange={set('name')} required />
        <Field name="Code" value={v.code} onChange={set('code')} required hint="Lower-case, digits, - and _" />
        <Field name="AI credit, USD" type="number" value={String(v.creditsUsd)} onChange={set('creditsUsd')} required />
        <Field name="Price" type="number" value={String(v.price)} onChange={set('price')} required />
        <Choice name="Currency" value={v.currency} onChange={set('currency')} options={[['INR', 'INR'], ['USD', 'USD']]} />
        <Choice name="Status" value={v.status} onChange={set('status')} options={[['DRAFT', 'Draft'], ['PUBLISHED', 'Published'], ['ARCHIVED', 'Archived']]} />
      </div>
      <Field name="Description" rows={2} value={v.description || ''} onChange={set('description')} />
    </ActionDialog>
  );
}

export function Orders({ canManage, onChange }: { canManage: boolean; onChange: () => void }) {
  const [status, setStatus] = useState('PENDING');
  const { data, error, loading, reload } = useAdmin<any[]>(`${AI}/addon-orders${queryString({ status: status || undefined })}`);
  const [deciding, setDeciding] = useState<{ order: any; decision: 'APPROVED' | 'REJECTED' } | null>(null);
  return (
    <LoadState error={error} loading={loading} has={Boolean(data)} onRetry={reload}>
      <div className="mb-4">
        <select aria-label="Status" value={status} onChange={(e) => setStatus(e.target.value)} className="h-9 rounded-xl border border-border bg-input px-2.5 text-sm outline-none focus:border-primary">
          <option value="PENDING">Waiting</option>
          <option value="APPROVED">Approved</option>
          <option value="REJECTED">Rejected</option>
          <option value="CANCELLED">Cancelled</option>
          <option value="">All</option>
        </select>
      </div>
      <Panel>
        <PlainTable
          columns={[
            { key: 'createdAt', name: 'Requested', render: (r) => when(r.createdAt) },
            { key: 'workspaceName', name: 'Workspace' },
            { key: 'by', name: 'By', render: (r) => r.requestedByName || '—' },
            { key: 'planName', name: 'Pack' },
            { key: 'credits', name: 'Credit', right: true, render: (r) => usd(r.creditsUsd) },
            { key: 'price', name: 'Price', right: true, render: (r) => money(r.priceMinor, r.currency) },
            { key: 'note', name: 'Note', render: (r) => <span className="text-muted-foreground">{r.note || '—'}</span> },
            {
              key: 'status',
              name: 'Status',
              render: (r) =>
                r.status === 'PENDING' && canManage ? (
                  <span className="flex gap-2">
                    <Button size="sm" onClick={() => setDeciding({ order: r, decision: 'APPROVED' })}>
                      Approve
                    </Button>
                    <Button size="sm" variant="secondary" onClick={() => setDeciding({ order: r, decision: 'REJECTED' })}>
                      Reject
                    </Button>
                  </span>
                ) : (
                  <Status value={r.status} />
                ),
            },
          ]}
          rows={data || []}
          empty={status === 'PENDING' ? 'No requests waiting' : 'None'}
        />
      </Panel>
      {deciding && (
        <ActionDialog
          title={deciding.decision === 'APPROVED' ? `Approve ${deciding.order.planName} for ${deciding.order.workspaceName}` : 'Reject request'}
          description={deciding.decision === 'APPROVED' ? `Confirm the payment of ${money(deciding.order.priceMinor, deciding.order.currency)} was received. ${usd(deciding.order.creditsUsd)} of AI credit is added once.` : 'The workspace sees the request as rejected with your reason.'}
          confirm={deciding.decision === 'APPROVED' ? 'Approve and add credit' : 'Reject'}
          danger={deciding.decision === 'REJECTED'}
          onClose={() => setDeciding(null)}
          onConfirm={async (reason) => {
            await adminSend('POST', `${AI}/addon-orders/${deciding.order.id}/decision`, { decision: deciding.decision, reason });
            await reload();
            onChange();
          }}
        />
      )}
    </LoadState>
  );
}

// ---- credit accounts ----------------------------------------------------------------------------------------

export function Credits({ canManage }: { canManage: boolean }) {
  const [search, setSearch] = useState('');
  const { data, error, loading, reload } = useAdmin<any>(`${AI}/credits${queryString({ search: search.trim() || undefined, limit: 50 })}`);
  const [open, setOpen] = useState<string | null>(null);
  return (
    <LoadState error={error} loading={loading} has={Boolean(data)} onRetry={reload}>
      <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search workspaces" aria-label="Search workspaces" className="mb-4 h-9 w-72 max-w-full rounded-xl border border-border bg-input px-3 text-sm outline-none focus:border-primary" />
      <Panel>
        <PlainTable
          onRow={(r) => setOpen(r.workspaceId)}
          columns={[
            { key: 'workspaceName', name: 'Workspace' },
            { key: 'mode', name: 'Billing', render: (r) => (r.modeOverride ? modeLabel(r.modeOverride) : 'From plan') },
            { key: 'flags', name: 'Pricing', render: (r) => [r.unlimited ? 'Unlimited' : null, r.customPricing ? 'Custom' : null].filter(Boolean).join(' · ') || 'Standard' },
            { key: 'balance', name: 'Balance', right: true, render: (r) => usd(r.balanceUsd) },
            { key: 'included', name: 'Included', right: true, render: (r) => usd(r.includedUsd) },
            { key: 'trial', name: 'Trial', right: true, render: (r) => usd(r.trialUsd) },
            { key: 'purchased', name: 'Purchased', right: true, render: (r) => usd(r.purchasedUsd) },
            { key: 'updatedAt', name: 'Updated', render: (r) => when(r.updatedAt) },
          ]}
          rows={(data?.items || []).map((r: any) => ({ ...r, id: r.workspaceId }))}
          empty="No credit accounts yet. One opens the first time a workspace uses AI."
        />
      </Panel>
      {open && <AccountDrawer workspaceId={open} canManage={canManage} onClose={() => setOpen(null)} onChanged={reload} />}
    </LoadState>
  );
}

function AccountDrawer({ workspaceId, canManage, onClose, onChanged }: { workspaceId: string; canManage: boolean; onClose: () => void; onChanged: () => void }) {
  const { data, error, loading, reload } = useAdmin<any>(`${AI}/credits/${workspaceId}?limit=50`);
  const [dialog, setDialog] = useState<null | 'adjust' | 'options'>(null);
  const [amount, setAmount] = useState('');
  const [key] = useState(newKey);
  const [mode, setMode] = useState('');
  const [low, setLow] = useState('');
  const [unlimited, setUnlimited] = useState(false);
  const [markup, setMarkup] = useState('');
  const [fee, setFee] = useState('');
  const [rates, setRates] = useState('');
  const [note, setNote] = useState('');
  const [refunding, setRefunding] = useState<any | null>(null);
  const parsedRates = textToRates(rates);
  const s = data?.summary;
  const refunded = new Set<string>((data?.entries.items || []).filter((e: any) => e.refundOf).map((e: any) => e.refundOf));
  return (
    <Drawer title="AI credits" subtitle={s ? `${modeLabel(s.mode)} · plan ${s.planCode || '—'}${s.unlimited ? ' · unlimited' : ''}` : undefined} onClose={onClose}>
      <LoadState error={error} loading={loading} has={Boolean(data)} onRetry={reload}>
        {s && (
          <>
            <Panel>
              <p className="text-xs text-muted-foreground">Balance</p>
              <p className="mt-1 text-3xl font-semibold tabular-nums tracking-tight">{usd(s.balanceUsd)}</p>
              <p className="mt-1 text-sm text-muted-foreground">{s.balanceInr !== null ? inr(s.balanceInr) : 'Set a USD → INR rate for rupees'}</p>
              <div className="mt-4">
                <KeyValue
                  items={[
                    ['Included this month', `${usd(s.buckets.includedUsd)} of ${usd(s.monthlyIncludedUsd)}`],
                    ['Trial', `${usd(s.buckets.trialUsd)}${s.trialExpiresAt ? ` · until ${when(s.trialExpiresAt)}` : ''}`],
                    ['Purchased', usd(s.buckets.purchasedUsd)],
                    ['Low-balance warning', usd(s.lowBalanceUsd)],
                    ['Markup', `${s.markupBps / 100}%${s.overrides.markupBps !== null ? ' (custom)' : ''}`],
                    ['Fee per request', `${usd(s.fixedFeeUsd)}${s.overrides.fixedFeeUsd !== null ? ' (custom)' : ''}`],
                    ['Feature rates', Object.keys(s.featureRates).length ? Object.entries(s.featureRates).map(([k, v]: any) => `${k} ×${v / 10_000}`).join(', ') : 'All features 1×'],
                  ]}
                />
              </div>
              {canManage && (
                <div className="mt-4 flex gap-2">
                  <Button size="sm" onClick={() => setDialog('adjust')}>
                    Adjust credit
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => {
                      setMode(s.modeOverride || '');
                      setLow(String(s.lowBalanceUsd));
                      setUnlimited(Boolean(s.unlimited));
                      setMarkup(s.overrides.markupBps === null ? '' : String(s.overrides.markupBps / 100));
                      setFee(s.overrides.fixedFeeUsd === null ? '' : String(s.overrides.fixedFeeUsd));
                      setRates(ratesToText(s.overrides.featureRates));
                      setNote(s.overrides.pricingNote || '');
                      setDialog('options');
                    }}
                  >
                    Billing and pricing
                  </Button>
                </div>
              )}
            </Panel>
            <Panel title="Ledger" hint="Every change, newest first; usage entries link to one request each">
              <PlainTable
                columns={[
                  { key: 'createdAt', name: 'Time', render: (r) => <span className="font-mono text-xs">{when(r.createdAt)}</span> },
                  { key: 'entryType', name: 'Entry', render: (r) => label(r.entryType) },
                  { key: 'ref', name: 'Detail', render: (r) => <span className="text-xs text-muted-foreground">{r.reference || r.reason || '—'}</span> },
                  { key: 'cost', name: 'Provider cost', right: true, render: (r) => (r.costUsd === null || r.costUsd === undefined ? '—' : usd(r.costUsd)) },
                  { key: 'amount', name: 'Amount', right: true, render: (r) => <span className={r.amountUsd < 0 ? '' : 'text-success'}>{r.amountUsd > 0 ? '+' : ''}{usd(r.amountUsd)}</span> },
                  { key: 'after', name: 'Balance', right: true, render: (r) => (r.bucket === 'POSTPAID' ? 'Postpaid' : usd(r.balanceAfterUsd)) },
                  ...(canManage
                    ? [
                        {
                          key: 'refund',
                          name: '',
                          render: (r: any) =>
                            r.entryType === 'USAGE' && !refunded.has(r.id) ? (
                              <button type="button" className="text-xs text-muted-foreground hover:text-foreground" onClick={() => setRefunding(r)}>
                                Refund
                              </button>
                            ) : null,
                        },
                      ]
                    : []),
                ]}
                rows={data.entries.items}
                empty="No entries yet"
              />
            </Panel>
          </>
        )}
      </LoadState>
      {dialog === 'adjust' && (
        <ActionDialog
          title="Adjust AI credit"
          description="A positive amount adds purchased credit; a negative one removes credit. Retrying this form never applies it twice."
          confirm="Apply"
          disabled={!Number(amount)}
          onClose={() => setDialog(null)}
          onConfirm={async (reason) => {
            await adminSend('POST', `${AI}/credits/${workspaceId}/adjust`, { amountUsd: Number(amount), idempotencyKey: key, reason });
            await reload();
            onChanged();
          }}
        >
          <Field name="Amount, USD" type="number" value={amount} onChange={setAmount} required />
        </ActionDialog>
      )}
      {dialog === 'options' && (
        <ActionDialog
          title="Billing and pricing"
          description="Workspace pricing overrides the platform defaults field by field. Leave a field empty to follow the platform."
          confirm="Save"
          disabled={parsedRates.errors.length > 0}
          onClose={() => setDialog(null)}
          onConfirm={async (reason) => {
            await adminSend('PUT', `${AI}/credits/${workspaceId}/options`, {
              modeOverride: mode || null,
              lowBalanceUsd: low === '' ? null : Number(low),
              unlimited,
              markupBps: markup === '' ? null : Math.round(Number(markup) * 100),
              fixedFeeUsd: fee === '' ? null : Number(fee),
              featureRates: parsedRates.rates,
              pricingNote: note.trim() || null,
              reason,
            });
            await reload();
            onChanged();
          }}
        >
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Choice name="Billing" value={mode} onChange={setMode} options={[['', 'Follow the plan'], ...BILLING_MODES]} />
            <Field name="Warn below, USD" type="number" value={low} onChange={setLow} />
            <Field name="Markup, %" type="number" value={markup} onChange={setMarkup} hint={s ? `Platform: ${s.platformDefaults.markupBps / 100}%` : undefined} />
            <Field name="Fee per successful request, USD" type="number" value={fee} onChange={setFee} hint={s ? `Platform: ${usd(s.platformDefaults.fixedFeeUsd)}` : undefined} />
          </div>
          <Field name="Feature rates" rows={3} value={rates} onChange={setRates} placeholder={'ideas.ai_voice = 1.5\nreports = 2'} hint={parsedRates.errors[0] || 'One per line: feature or group = multiplier of the normal charge'} />
          <Check name="Unlimited" hint="No platform-wide or plan limits and no credit checks; limits set for this workspace still apply" checked={unlimited} onChange={setUnlimited} />
          <Field name="Pricing note" value={note} onChange={setNote} hint="Internal, e.g. the contract it comes from" />
        </ActionDialog>
      )}
      {refunding && (
        <ActionDialog
          title="Refund this charge"
          description={`${usd(-refunding.amountUsd)} goes back to the workspace (${refunding.bucket === 'POSTPAID' ? 'credited on the usage bill' : 'to its credit balance'}). A charge can be refunded once.`}
          confirm="Refund"
          onClose={() => setRefunding(null)}
          onConfirm={async (reason) => {
            await adminSend('POST', `${AI}/credits/refund`, { entryId: refunding.id, reason });
            await reload();
            onChanged();
          }}
        />
      )}
    </Drawer>
  );
}
