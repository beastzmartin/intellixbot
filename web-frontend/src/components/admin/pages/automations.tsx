'use client';

import React, { useEffect, useState } from 'react';
import { Button } from '@/components/ui/Button';
import { useAdminAccess } from '../AdminShell';
import { ActionDialog, Check, Field, LoadState, PageHeader, Panel, PlainTable, Stat, adminSend, useAdmin } from '../kit';

interface Policy {
  enabled: boolean;
  disabledTriggers: string[];
  disabledActions: string[];
  maxActionsPerRule: number;
  maxRetries: number;
  maxRunsPerWorkspacePerHour: number;
  maxMessagesPerRecipientPerHour: number;
  maxRecipientsPerAction: number;
  retentionDays: number;
  skippedRetentionDays: number;
}
interface Overview {
  policy: Policy;
  catalog: { triggers: Array<{ key: string; label: string; module: string; available: boolean }>; actions: Array<{ key: string; label: string; module: string; available: boolean }>; examples: Array<{ id: string; name: string; category: string }> };
  rules: Record<string, number>;
  queue: { QUEUED?: number; RUNNING?: number; WAITING?: number; oldestDueAt: string | null };
  failingWorkspaces24h: Array<{ workspaceId: string; workspace: string; failedRuns: number }>;
  failureReasons24h: Array<{ actionKey: string; reason: string; count: number }>;
  integrations: { webhooks: { endpoints: number; rejectedCalls: number }; connections: Array<{ provider: string; status: string; count: number }> };
  usageThisMonth: Array<{ workspaceId: string; workspace: string; runs: number }>;
}

const LIMITS: Array<[keyof Policy, string, string]> = [
  ['maxActionsPerRule', 'Actions per rule', 'Upper bound on top of each plan'],
  ['maxRetries', 'Retries per action', 'Temporary errors only'],
  ['maxRunsPerWorkspacePerHour', 'Runs per workspace per hour', 'Further runs are recorded as skipped'],
  ['maxMessagesPerRecipientPerHour', 'Automation messages per person per hour', 'Per-recipient rate limit'],
  ['maxRecipientsPerAction', 'People one message action may reach', 'Bulk-messaging guard'],
  ['retentionDays', 'Keep finished runs (days)', ''],
  ['skippedRetentionDays', 'Keep skipped runs (days)', ''],
];

/** Super Admin: Automation Studio policy and health. Aggregates only, never workspace content or credentials. */
export function AutomationsAdminPage() {
  const me = useAdminAccess();
  const { data, error, loading, reload } = useAdmin<Overview>('/automations');
  const canManage = me.can('automations.manage');
  const [draft, setDraft] = useState<Policy | null>(null);
  const [confirm, setConfirm] = useState<'save' | 'retention' | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  useEffect(() => { if (data) setDraft(data.policy); }, [data]);
  const toggle = (list: 'disabledTriggers' | 'disabledActions', key: string) =>
    draft && setDraft({ ...draft, [list]: draft[list].includes(key) ? draft[list].filter((k) => k !== key) : [...draft[list], key] });
  const changed = data && draft && JSON.stringify(data.policy) !== JSON.stringify(draft);

  return (
    <div className="space-y-6">
      <PageHeader title="Automations" hint="Platform policy, availability, queue health and usage. Workspace rules and data are never shown here." />
      {notice && <p className="text-sm">{notice}</p>}
      <LoadState error={error} loading={loading} has={Boolean(data)} onRetry={reload}>
        {data && draft && (
          <>
            <div className="grid gap-3 sm:grid-cols-4">
              <Stat name="Rules on" value={data.rules.ACTIVE || 0} note={`${data.rules.PAUSED || 0} off · ${data.rules.DRAFT || 0} drafts`} />
              <Stat name="Queued now" value={(data.queue.QUEUED || 0) + (data.queue.RUNNING || 0)} note={data.queue.oldestDueAt ? `oldest since ${new Date(data.queue.oldestDueAt).toLocaleString()}` : 'nothing waiting'} />
              <Stat name="Waiting (delays)" value={data.queue.WAITING || 0} />
              <Stat name="Webhook calls refused" value={data.integrations.webhooks.rejectedCalls} note={`${data.integrations.webhooks.endpoints} endpoints`} />
            </div>

            <Panel title="Policy" hint="Applies to every workspace on top of its plan. Changes are written to the platform audit log.">
              <div className="space-y-4">
                <Check name="Automations run on this platform" checked={draft.enabled} disabled={!canManage} onChange={(v) => setDraft({ ...draft, enabled: v })} hint="Off is an emergency stop: no rule starts; runs are recorded as skipped with the reason." />
                <div className="grid gap-3 sm:grid-cols-2">
                  {LIMITS.map(([k, name, hint]) => (
                    <Field key={k} name={name} hint={hint} type="number" disabled={!canManage} value={String(draft[k])} onChange={(v) => setDraft({ ...draft, [k]: Number(v) })} />
                  ))}
                </div>
              </div>
            </Panel>

            <div className="grid gap-4 lg:grid-cols-2">
              <Panel title="Triggers" hint="Switch off a trigger everywhere, for example when its source is unhealthy.">
                <ul className="space-y-1.5">
                  {data.catalog.triggers.filter((t) => t.available).map((t) => (
                    <li key={t.key}><Check name={`${t.label} (${t.module})`} checked={!draft.disabledTriggers.includes(t.key)} disabled={!canManage} onChange={() => toggle('disabledTriggers', t.key)} /></li>
                  ))}
                </ul>
              </Panel>
              <Panel title="Actions" hint="Switch off an action everywhere, for example an unsafe integration.">
                <ul className="space-y-1.5">
                  {data.catalog.actions.filter((a) => a.available).map((a) => (
                    <li key={a.key}><Check name={`${a.label} (${a.module})`} checked={!draft.disabledActions.includes(a.key)} disabled={!canManage} onChange={() => toggle('disabledActions', a.key)} /></li>
                  ))}
                </ul>
              </Panel>
            </div>

            {canManage && (
              <div className="flex flex-wrap gap-2">
                <Button disabled={!changed} onClick={() => setConfirm('save')}>Save policy</Button>
                <Button variant="outline" onClick={() => setConfirm('retention')}>Apply retention now</Button>
              </div>
            )}

            <div className="grid gap-4 lg:grid-cols-2">
              <Panel title="Failing workspaces (24 h)">
                <PlainTable rows={data.failingWorkspaces24h} empty="No failed runs." columns={[{ key: 'workspace', name: 'Workspace' }, { key: 'failedRuns', name: 'Failed runs', right: true }]} />
              </Panel>
              <Panel title="Failure reasons (24 h)">
                <PlainTable rows={data.failureReasons24h} empty="No failures." columns={[{ key: 'actionKey', name: 'Action' }, { key: 'reason', name: 'Reason' }, { key: 'count', name: 'Count', right: true }]} />
              </Panel>
              <Panel title="Messaging connections" hint="Workspace-owned senders automations may use">
                <PlainTable rows={data.integrations.connections} empty="No workspace senders." columns={[{ key: 'provider', name: 'Provider' }, { key: 'status', name: 'Status' }, { key: 'count', name: 'Workspaces', right: true }]} />
              </Panel>
              <Panel title="Runs this month" hint="Counts toward each plan's monthly allowance">
                <PlainTable rows={data.usageThisMonth} empty="No runs this month." columns={[{ key: 'workspace', name: 'Workspace' }, { key: 'runs', name: 'Runs', right: true }]} />
              </Panel>
            </div>

            <Panel title="Example gallery" hint="Built-in examples every workspace sees">
              <PlainTable rows={data.catalog.examples} empty="No examples." columns={[{ key: 'name', name: 'Example' }, { key: 'category', name: 'Category' }]} />
            </Panel>
          </>
        )}
      </LoadState>

      {confirm === 'save' && draft && (
        <ActionDialog title="Save automation policy?" description="Applies to every workspace immediately." confirm="Save" onClose={() => setConfirm(null)}
          onConfirm={async (reason) => { await adminSend('PUT', '/automations/policy', { ...draft, reason }); setNotice('Policy saved.'); setConfirm(null); await reload(); }} />
      )}
      {confirm === 'retention' && (
        <ActionDialog title="Apply retention now?" description="Deletes finished runs older than the retention period. Queued and waiting runs are kept." confirm="Apply" danger onClose={() => setConfirm(null)}
          onConfirm={async () => { const r = await adminSend<{ removed: number }>('POST', '/automations/retention/run', {}); setNotice(`Removed ${r.removed} old runs.`); setConfirm(null); await reload(); }} />
      )}
    </div>
  );
}
