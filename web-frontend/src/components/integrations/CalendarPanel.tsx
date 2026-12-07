'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ExternalLink, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Skeleton } from '@/components/ui/Skeleton';
import { integrationsApi, type Connection, type JobRow } from '@/lib/api/integrations.api';
import { projectsApi } from '@/lib/api/projects.api';
import { workspacesApi } from '@/lib/api/workspaces.api';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import { cn } from '@/lib/utils';
import { HubField, InlineNotice, Section, StatusLamp, Toggle, errorText, statusText, when } from './kit';

const REMINDER_PRESETS: Array<[number, string]> = [
  [10, '10 min'],
  [30, '30 min'],
  [60, '1 hour'],
  [180, '3 hours'],
  [1440, '1 day'],
  [2880, '2 days'],
];
const PRIORITIES = ['URGENT', 'HIGH', 'MEDIUM', 'LOW', 'NONE'];
const label = (s: string) => s.charAt(0) + s.slice(1).toLowerCase().replace('_', ' ');

function Chips<T extends string | number>({ options, value, onChange, all }: { options: Array<[T, string]>; value: T[]; onChange: (v: T[]) => void; all?: string }) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {all && (
        <button
          type="button"
          aria-pressed={value.length === 0}
          onClick={() => onChange([])}
          className={cn('h-7 rounded-md border px-2.5 text-xs transition-colors', value.length === 0 ? 'border-primary bg-primary/10 text-foreground' : 'border-border text-muted-foreground hover:bg-surface-hover')}
        >
          {all}
        </button>
      )}
      {options.map(([v, l]) => {
        const on = value.includes(v);
        return (
          <button
            key={String(v)}
            type="button"
            aria-pressed={on}
            onClick={() => onChange(on ? value.filter((x) => x !== v) : [...value, v])}
            className={cn('h-7 rounded-md border px-2.5 text-xs transition-colors', on ? 'border-primary bg-primary/10 text-foreground' : 'border-border text-muted-foreground hover:bg-surface-hover')}
          >
            {l}
          </button>
        );
      })}
    </div>
  );
}

/** Personal Google Calendar connection, settings and sync history. */
export function CalendarPanel({ onChanged }: { onChanged?: () => void }) {
  const { workspaces, activeWorkspaceId } = useWorkspace();
  const [data, setData] = useState<{ connection: Connection | null; setup: { configured: boolean; redirectUri: string } } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ tone: 'success' | 'error'; text: string } | null>(null);
  const [form, setForm] = useState<any>(null);
  const [history, setHistory] = useState<JobRow[]>([]);
  const [projects, setProjects] = useState<Array<{ id: string; name: string }>>([]);
  const [departments, setDepartments] = useState<Array<{ id: string; name: string }>>([]);

  const load = useCallback(async () => {
    setError(null);
    try {
      const d = await integrationsApi.calendar();
      setData(d);
      setForm(d.connection ? { ...d.connection.config } : null);
      if (d.connection) setHistory((await integrationsApi.calendarHistory(d.connection.id).catch(() => ({ jobs: [] as JobRow[] }))).jobs);
    } catch (e) {
      setError(errorText(e));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!activeWorkspaceId) return;
    projectsApi.getProjects(activeWorkspaceId).then((p: any[]) => setProjects((p || []).map((x) => ({ id: x.id, name: x.name })))).catch(() => setProjects([]));
    workspacesApi.getDepartments(activeWorkspaceId).then((d) => setDepartments(d.map((x: any) => ({ id: x.id, name: x.name })))).catch(() => setDepartments([]));
  }, [activeWorkspaceId]);

  const conn = data?.connection || null;
  const dirty = useMemo(() => conn && form && JSON.stringify(form) !== JSON.stringify(conn.config), [conn, form]);

  const run = async (what: string, fn: () => Promise<unknown>, ok?: string) => {
    setBusy(what);
    setNotice(null);
    try {
      await fn();
      if (ok) setNotice({ tone: 'success', text: ok });
      await load();
      onChanged?.();
    } catch (e) {
      setNotice({ tone: 'error', text: errorText(e) });
    } finally {
      setBusy(null);
    }
  };

  const connect = () =>
    run('connect', async () => {
      const { authorizeUrl } = await integrationsApi.calendarConnect('/integrations/connected');
      window.location.assign(authorizeUrl);
    });

  if (error) {
    return (
      <InlineNotice tone="error">
        {error}{' '}
        <button type="button" className="font-medium underline" onClick={() => void load()}>
          Try again
        </button>
      </InlineNotice>
    );
  }
  if (!data) {
    return (
      <div className="space-y-3" aria-busy="true">
        <Skeleton className="h-20" />
        <Skeleton className="h-40" />
      </div>
    );
  }

  if (!conn) {
    return (
      <div className="space-y-5">
        <InlineNotice>
          Intellix.Bot creates its own calendar called Intellix.Bot in your Google account and works only there: your tasks appear on it, and events you add to it become tasks. It cannot see your other calendars or events.
        </InlineNotice>
        {!data.setup.configured && (
          <InlineNotice tone="warning">Google Calendar is not set up on this platform yet. A platform administrator adds its Google OAuth client under Super Admin, Integrations Hub, Policies.</InlineNotice>
        )}
        {notice && <InlineNotice tone={notice.tone}>{notice.text}</InlineNotice>}
        <Button onClick={connect} loading={busy === 'connect'} disabled={!data.setup.configured}>
          <ExternalLink className="h-4 w-4" strokeWidth={1.5} />
          Connect Google Calendar
        </Button>
      </div>
    );
  }

  const set = (k: string, v: unknown) => setForm((f: any) => ({ ...f, [k]: v }));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-surface px-4 py-3">
        <div className="min-w-0">
          <div className="text-[13px] font-medium text-foreground">{conn.externalAccount || 'Google account'}</div>
          <div className="mt-0.5 flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
            <StatusLamp health={conn.health} />
            <span>{statusText(conn.status)}</span>
            <span>Last sync {when(conn.lastSyncAt)}</span>
          </div>
        </div>
        <dl className="flex gap-6 text-right">
          {[
            ['On calendar', conn.stats?.synced ?? 0],
            ['Waiting', conn.stats?.pending ?? 0],
            ['Failed', conn.stats?.failed ?? 0],
          ].map(([k, v]) => (
            <div key={k as string}>
              <dt className="text-[11px] text-muted-foreground">{k}</dt>
              <dd className="font-mono text-sm tabular-nums text-foreground">{v}</dd>
            </div>
          ))}
        </dl>
      </div>

      {conn.lastError && conn.health !== 'HEALTHY' && <InlineNotice tone="error">{conn.lastError}</InlineNotice>}
      {notice && <InlineNotice tone={notice.tone}>{notice.text}</InlineNotice>}

      <div className="flex flex-wrap gap-2">
        {conn.status === 'NEEDS_REAUTH' ? (
          <Button onClick={connect} loading={busy === 'connect'}>
            Reconnect Google
          </Button>
        ) : (
          <Button variant="outline" onClick={() => run('resync', () => integrationsApi.calendarResync(conn.id), 'Resync queued. Events update within a minute.')} loading={busy === 'resync'} disabled={!conn.isEnabled}>
            <RefreshCw className="h-4 w-4" strokeWidth={1.5} />
            Sync now
          </Button>
        )}
        <Button variant="outline" onClick={() => run('test', async () => {
          const r = await integrationsApi.personalTest(conn.id);
          if (!r.ok) throw new Error(r.message);
        }, 'Google Calendar answered.')} loading={busy === 'test'}>
          Test
        </Button>
        <Button variant="ghost" onClick={() => run('pause', () => integrationsApi.personalEnabled(conn.id, !conn.isEnabled), conn.isEnabled ? 'Sync paused.' : 'Sync resumed.')} loading={busy === 'pause'}>
          {conn.isEnabled ? 'Pause sync' : 'Resume sync'}
        </Button>
      </div>

      <Section title="Reminders" hint="Pop-up reminders before each deadline. Up to five.">
        <Chips options={REMINDER_PRESETS} value={form.reminders || []} onChange={(v) => set('reminders', [...v].sort((a, b) => a - b).slice(0, 5))} />
      </Section>

      <Section title="What goes on the calendar" hint="Tasks assigned to you with a due date. Completed, cancelled, deleted and unassigned tasks are removed.">
        <div className="space-y-4">
          <div>
            <div className="mb-1.5 text-xs text-muted-foreground">Workspaces</div>
            <Chips options={workspaces.map((w) => [w.id, w.name] as [string, string])} value={form.workspaceIds || []} onChange={(v) => set('workspaceIds', v)} all="All my workspaces" />
          </div>
          {projects.length > 0 && (
            <div>
              <div className="mb-1.5 text-xs text-muted-foreground">Projects in this workspace</div>
              <Chips options={projects.slice(0, 40).map((p) => [p.id, p.name] as [string, string])} value={form.projectIds || []} onChange={(v) => set('projectIds', v)} all="All projects" />
            </div>
          )}
          {departments.length > 0 && (
            <div>
              <div className="mb-1.5 text-xs text-muted-foreground">Departments</div>
              <Chips options={departments.map((d) => [d.id, d.name] as [string, string])} value={form.departmentIds || []} onChange={(v) => set('departmentIds', v)} all="All departments" />
            </div>
          )}
          <div>
            <div className="mb-1.5 text-xs text-muted-foreground">Priority</div>
            <Chips options={PRIORITIES.map((p) => [p, p === 'NONE' ? 'No priority' : label(p)] as [string, string])} value={form.priorities || []} onChange={(v) => set('priorities', v)} all="Any priority" />
          </div>
          <div>
            <div className="mb-1.5 text-xs text-muted-foreground">Status</div>
            <Chips options={[['NOT_STARTED', 'Not started'], ['ACTIVE', 'In progress']] as Array<[string, string]>} value={form.statusCategories || []} onChange={(v) => set('statusCategories', v)} all="Any open status" />
          </div>
        </div>
      </Section>

      <Section
        title="From Google Calendar"
        hint="Events you add to the Intellix.Bot calendar in Google become tasks assigned to you. Changing an event's title or time there updates its task. Deleting an event never deletes a task, and repeating events are not imported. Changes arrive within about two minutes."
      >
        <div className="divide-y divide-border">
          <Toggle label="Create tasks from Google events" hint="Also copies title and time edits made in Google to the task" checked={form.importFromGoogle !== false} onChange={(v) => set('importFromGoogle', v)} />
        </div>
        {form.importFromGoogle !== false && (
          <div className="mt-3">
            <div className="mb-1.5 text-xs text-muted-foreground">Workspace for new tasks</div>
            <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Workspace for new tasks">
              {([[null, 'Automatic'] as [string | null, string], ...workspaces.map((w) => [w.id, w.name] as [string | null, string])]).map(([id, name]) => {
                const on = (form.importWorkspaceId || null) === id;
                return (
                  <button
                    key={id || 'auto'}
                    type="button"
                    role="radio"
                    aria-checked={on}
                    onClick={() => set('importWorkspaceId', id)}
                    className={cn('h-7 rounded-md border px-2.5 text-xs transition-colors', on ? 'border-primary bg-primary/10 text-foreground' : 'border-border text-muted-foreground hover:bg-surface-hover')}
                  >
                    {name}
                  </button>
                );
              })}
            </div>
            <p className="mt-1.5 text-xs text-muted-foreground">Automatic uses the workspace selected above when there is only one, otherwise the one you used last.</p>
          </div>
        )}
      </Section>

      <Section title="Time and overdue tasks">
        <div className="grid gap-3 sm:grid-cols-2">
          <HubField label="Time zone" value={form.timezone || ''} onChange={(v) => set('timezone', v || null)} placeholder="Uses your profile time zone" hint="For example Asia/Kolkata" mono />
          <HubField label="Event length, minutes" type="number" value={String(form.defaultDurationMinutes ?? 30)} onChange={(v) => set('defaultDurationMinutes', Number(v) || 30)} hint="When a task has no estimate" />
        </div>
        <div className="divide-y divide-border">
          <Toggle label="Keep overdue tasks" hint="Leave tasks past their deadline on the calendar" checked={form.includeOverdue !== false} onChange={(v) => set('includeOverdue', v)} />
          <Toggle label="Mark overdue tasks" hint="Prefix the title with Overdue and color the event red" checked={form.markOverdue !== false} onChange={(v) => set('markOverdue', v)} />
          <Toggle label="Sync automatically" hint="Update the calendar whenever a task changes" checked={form.autoSync !== false} onChange={(v) => set('autoSync', v)} />
          <Toggle label="Delete the calendar when disconnecting" hint="Otherwise the Intellix.Bot calendar stays in Google with its last events" checked={form.removeCalendarOnDisconnect !== false} onChange={(v) => set('removeCalendarOnDisconnect', v)} />
        </div>
      </Section>

      <div className="sticky bottom-0 -mx-6 flex justify-end gap-2 border-t border-border bg-background px-6 py-3">
        <Button variant="ghost" onClick={() => setForm({ ...conn.config })} disabled={!dirty}>
          Discard
        </Button>
        <Button
          onClick={() =>
            run(
              'save',
              () =>
                integrationsApi.calendarSettings(conn.id, {
                  reminders: form.reminders,
                  workspaceIds: form.workspaceIds,
                  projectIds: form.projectIds,
                  departmentIds: form.departmentIds,
                  priorities: form.priorities,
                  statusCategories: form.statusCategories,
                  timezone: form.timezone || null,
                  defaultDurationMinutes: form.defaultDurationMinutes,
                  includeOverdue: form.includeOverdue,
                  markOverdue: form.markOverdue,
                  autoSync: form.autoSync,
                  removeCalendarOnDisconnect: form.removeCalendarOnDisconnect,
                  importFromGoogle: form.importFromGoogle !== false,
                  importWorkspaceId: form.importWorkspaceId || null,
                }),
              'Saved. The calendar is being updated.',
            )
          }
          loading={busy === 'save'}
          disabled={!dirty}
        >
          Save settings
        </Button>
      </div>

      <Section title="Sync history">
        {history.length === 0 ? (
          <p className="text-xs text-muted-foreground">No syncs yet.</p>
        ) : (
          <ul className="divide-y divide-border rounded-xl border border-border">
            {history.slice(0, 10).map((j) => (
              <li key={j.id} className="flex items-start justify-between gap-3 px-3 py-2 text-xs">
                <div className="min-w-0">
                  <div className="text-foreground">{j.kind === 'CALENDAR_FULL_RESYNC' ? 'Full sync' : j.kind === 'CALENDAR_IMPORT' ? 'From Google' : 'Task update'}</div>
                  {j.result && typeof j.result === 'object' && 'created' in j.result && (
                    <div className="text-muted-foreground">
                      {j.kind === 'CALENDAR_IMPORT'
                        ? `${j.result.created} tasks added, ${j.result.updated} tasks updated`
                        : `${j.result.created} added, ${j.result.updated} updated, ${j.result.removed} removed`}
                    </div>
                  )}
                  {j.result && typeof j.result === 'object' && typeof j.result.note === 'string' && <div className="text-muted-foreground">{j.result.note}</div>}
                  {j.lastError && <div className="truncate text-destructive">{j.lastError}</div>}
                </div>
                <div className="shrink-0 text-right text-muted-foreground">
                  <div>{j.status === 'SUCCEEDED' ? 'Done' : j.status === 'DEAD' ? 'Gave up' : label(j.status)}</div>
                  <div>{when(j.finishedAt || j.createdAt)}</div>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Section>
    </div>
  );
}
