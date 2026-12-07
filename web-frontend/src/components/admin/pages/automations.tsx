'use client';

import React, { useEffect, useState } from 'react';
import { Button } from '@/components/ui/Button';
import { useAdminAccess } from '@/components/admin/AdminShell';
import { adminGet, adminSend, Check, Facts, Field, LoadState, PageHeader, Panel, PlainTable, Stat, Tabs, useAdmin } from '@/components/admin/kit';

type TabKey = 'policy' | 'workspace' | 'queue' | 'finance' | 'templates';
const numOrNull = (s: string) => (s.trim() === '' ? null : Math.max(0, Math.floor(Number(s))));
const str = (v: unknown) => (v === null || v === undefined ? '' : String(v));
const LIMITS: Array<[string, string]> = [
  ['maxActiveRules', 'Active automations per workspace'],
  ['minScheduleIntervalMinutes', 'Shortest schedule interval (minutes)'],
  ['maxStepsPerWorkflow', 'Steps per workflow'],
  ['maxConcurrentSteps', 'Steps running at once per workspace'],
  ['aiStepsPerDay', 'AI steps per day'],
  ['messageStepsPerDay', 'Messages per day'],
];

/** Super Admin: automation availability, limits, retention, pauses, queue, finance and global templates. */
export function AutomationsAdminPage() {
  const me = useAdminAccess() as { can?: (p: string) => boolean };
  const can = (p: string) => !!me.can?.(p);
  const [tab, setTab] = useState<TabKey>('policy');
  const tabs: Array<[TabKey, string]> = [
    ['policy', 'Platform policy'],
    ['workspace', 'One workspace'],
    ['queue', 'Queue'],
    ...(can('automations.finance') ? ([['finance', 'Charges']] as Array<[TabKey, string]>) : []),
    ['templates', 'Global templates'],
  ];
  return (
    <div className="space-y-6">
      <PageHeader title="Automations" hint="Platform limits apply to every workspace; a workspace can only be stricter. Pauses stop the worker from starting new steps." />
      <Tabs tabs={tabs} value={tab} onChange={setTab} />
      {tab === 'policy' && <PolicyTab path="/automations/controls" canManage={can('automations.manage')} global />}
      {tab === 'workspace' && <WorkspaceTab canManage={can('automations.manage')} />}
      {tab === 'queue' && <QueueTab />}
      {tab === 'finance' && <FinanceTab />}
      {tab === 'templates' && <TemplatesTab canManage={can('automations.manage')} />}
    </div>
  );
}

function PolicyTab({ path, canManage, global }: { path: string; canManage: boolean; global?: boolean }) {
  const data = useAdmin<any>(path);
  const [form, setForm] = useState<Record<string, string>>({});
  const [enabled, setEnabled] = useState(true);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const row = global ? data.data?.global : data.data?.workspace;
  const settings = (global ? row?.settings : row?.platformSettings) ?? {};
  useEffect(() => {
    if (!row) return;
    const f: Record<string, string> = {};
    for (const [k] of LIMITS) f[k] = str(settings[k]);
    f.allowedModules = (settings.allowedModules ?? []).join(', ');
    f.blockedCapabilities = (settings.blockedCapabilities ?? []).join(', ');
    if (global) f.runRetentionDays = str(settings.runRetentionDays);
    setForm(f);
    setEnabled(settings.enabled !== false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data.data]);
  const send = async (body: object, ok: string) => {
    setErr(null);
    setMsg(null);
    try {
      await adminSend('PUT', path, { expectedRevision: row?.revision ?? 0, ...body });
      setMsg(ok);
      await data.reload();
    } catch (e: any) {
      setErr(e?.detail || e?.message || 'That did not work.');
    }
  };
  const list = (s: string) => s.split(',').map((x) => x.trim()).filter(Boolean);
  const save = () => {
    const out: Record<string, unknown> = { enabled };
    for (const [k] of LIMITS) out[k] = numOrNull(form[k] ?? '');
    out.allowedModules = form.allowedModules?.trim() ? list(form.allowedModules) : null;
    out.blockedCapabilities = list(form.blockedCapabilities ?? '');
    if (global) out.runRetentionDays = numOrNull(form.runRetentionDays ?? '');
    return send({ settings: out }, 'Saved.');
  };
  return (
    <LoadState error={data.error} loading={data.loading} has={!!row} onRetry={data.reload}>
      {err && <p className="text-sm text-destructive">{err}</p>}
      {msg && <p className="text-sm text-success">{msg}</p>}
      <Panel title="Emergency controls">
        <Facts
          items={[
            ['Execution', row?.executionPaused ? `Paused${row.executionPausedReason ? `: ${row.executionPausedReason}` : ''}` : 'Running'],
            ...(global ? ([['Spending', row?.spendPaused ? `Paused${row.spendPausedReason ? `: ${row.spendPausedReason}` : ''}` : 'Allowed']] as Array<[string, string]>) : []),
          ]}
        />
        {canManage && (
          <div className="mt-3 flex flex-wrap gap-2">
            <Button size="sm" variant={row?.executionPaused ? 'outline' : 'destructive'} onClick={() => send(row?.executionPaused ? { executionPaused: false } : { executionPaused: true, executionPausedReason: 'Paused by platform administrator' }, 'Updated.')}>
              {row?.executionPaused ? 'Resume execution' : 'Pause execution'}
            </Button>
            {global && (
              <Button size="sm" variant="outline" onClick={() => send(row?.spendPaused ? { spendPaused: false } : { spendPaused: true, spendPausedReason: 'Paused by platform administrator' }, 'Updated.')}>
                {row?.spendPaused ? 'Allow spending' : 'Pause spending'}
              </Button>
            )}
          </div>
        )}
      </Panel>
      <Panel title="Availability and limits" hint="Empty means no limit at this level.">
        <Check name="Automations available" checked={enabled} onChange={setEnabled} disabled={!canManage} />
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          {LIMITS.map(([k, l]) => (
            <Field key={k} name={l} value={form[k] ?? ''} onChange={(v) => setForm((f) => ({ ...f, [k]: v }))} disabled={!canManage} />
          ))}
          <Field name="Allowed modules (comma separated; empty = all)" value={form.allowedModules ?? ''} onChange={(v) => setForm((f) => ({ ...f, allowedModules: v }))} disabled={!canManage} />
          <Field name="Blocked capabilities (keys)" value={form.blockedCapabilities ?? ''} onChange={(v) => setForm((f) => ({ ...f, blockedCapabilities: v }))} disabled={!canManage} />
          {global && <Field name="Keep finished runs (days)" value={form.runRetentionDays ?? ''} onChange={(v) => setForm((f) => ({ ...f, runRetentionDays: v }))} disabled={!canManage} hint="Runs with open or disputed billing are always kept." />}
        </div>
        {canManage && <Button className="mt-3" size="sm" onClick={save}>Save</Button>}
      </Panel>
    </LoadState>
  );
}

function WorkspaceTab({ canManage }: { canManage: boolean }) {
  const [id, setId] = useState('');
  const [picked, setPicked] = useState<string | null>(null);
  return (
    <div className="space-y-4">
      <Panel title="Workspace" hint="Paste a workspace id from the Workspaces page.">
        <div className="flex gap-2">
          <Field name="Workspace id" value={id} onChange={setId} />
          <Button className="self-end" size="sm" onClick={() => setPicked(id.trim() || null)}>Open</Button>
        </div>
      </Panel>
      {picked && <PolicyTab key={picked} path={`/automations/workspaces/${picked}/controls`} canManage={canManage} />}
    </div>
  );
}

function QueueTab() {
  const q = useAdmin<any>('/automations/queue');
  const steps = q.data?.steps ?? {};
  return (
    <LoadState error={q.error} loading={q.loading} has={!!q.data} onRetry={q.reload}>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {['READY', 'RUNNING', 'WAITING', 'HELD'].map((s) => (
          <Stat key={s} name={s.charAt(0) + s.slice(1).toLowerCase()} value={steps[s] ?? 0} />
        ))}
      </div>
      <Panel title="Oldest waiting step">
        <Facts items={[['Age', q.data?.oldestReady ? `${q.data.oldestReady.ageSeconds} s` : 'Nothing waiting'], ['Workspace', q.data?.oldestReady?.workspaceId ?? '—']]} />
      </Panel>
      <Panel title="Busiest workspaces">
        <PlainTable rows={q.data?.busiestWorkspaces ?? []} empty="No open work." columns={[{ key: 'workspaceId', name: 'Workspace' }, { key: 'openSteps', name: 'Open steps', right: true }]} />
      </Panel>
      <Panel title="Paused">
        <PlainTable rows={q.data?.paused ?? []} empty="Nothing is paused." columns={[{ key: 'scopeKey', name: 'Scope' }, { key: 'executionPausedBy', name: 'By' }, { key: 'executionPausedReason', name: 'Reason' }]} />
      </Panel>
    </LoadState>
  );
}

function FinanceTab() {
  const f = useAdmin<any>('/automations/finance');
  return (
    <LoadState error={f.error} loading={f.loading} has={!!f.data} onRetry={f.reload}>
      <Panel title="Last 30 days (UTC)" hint={f.data?.note}>
        <PlainTable
          rows={f.data?.currencies ?? []}
          empty="No automation charges."
          columns={[
            { key: 'currency', name: 'Currency' },
            { key: 'customerChargedMinor', name: 'Charged to customers', right: true },
            { key: 'refundedMinor', name: 'Refunded', right: true },
            { key: 'pendingMinor', name: 'Pending', right: true },
            { key: 'p', name: 'Provider cost', right: true, render: (r) => (r.providerCostRecorded ? r.providerCostMinor : 'Not recorded') },
            { key: 'm', name: 'Margin', right: true, render: (r) => (r.providerCostRecorded ? r.marginMinor : 'Not recorded') },
          ]}
        />
        <p className="mt-2 text-xs text-muted-foreground">Reconciliation issues: {f.data?.reconciliation?.issues ?? 0}</p>
      </Panel>
    </LoadState>
  );
}

function TemplatesTab({ canManage }: { canManage: boolean }) {
  const t = useAdmin<any[]>('/automations/templates');
  const [err, setErr] = useState<string | null>(null);
  const setStatus = async (row: any, status: string) => {
    setErr(null);
    try {
      const full = await adminGet<any[]>('/automations/templates');
      const cur = full.find((x) => x.id === row.id);
      await adminSend('PUT', `/automations/templates/${row.id}`, {
        name: cur.name,
        description: cur.description ?? undefined,
        category: cur.category,
        definition: cur.definition,
        requiredModules: cur.requiredModules,
        status,
        expectedVersion: cur.version,
      });
      await t.reload();
    } catch (e: any) {
      setErr(e?.detail || e?.message || 'That did not work.');
    }
  };
  return (
    <LoadState error={t.error} loading={t.loading} has={!!t.data} onRetry={t.reload}>
      {err && <p className="text-sm text-destructive">{err}</p>}
      <Panel title="Global templates" hint="Workspaces clone these into private drafts. Ids of people and records never travel in a template.">
        <PlainTable
          rows={t.data ?? []}
          empty="No global templates."
          columns={[
            { key: 'name', name: 'Name' },
            { key: 'category', name: 'Category' },
            { key: 'status', name: 'Status' },
            { key: 'version', name: 'Version', right: true },
            ...(canManage
              ? [{ key: 'a', name: '', right: true, render: (r: any) => (
                  <Button size="sm" variant="outline" onClick={() => setStatus(r, r.status === 'PUBLISHED' ? 'ARCHIVED' : 'PUBLISHED')}>
                    {r.status === 'PUBLISHED' ? 'Archive' : 'Publish'}
                  </Button>
                ) }]
              : []),
          ]}
        />
      </Panel>
    </LoadState>
  );
}
