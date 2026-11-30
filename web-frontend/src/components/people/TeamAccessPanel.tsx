'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Check, X } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Skeleton } from '@/components/ui/Skeleton';
import { projectsApi } from '@/lib/api/projects.api';
import { MemberAccess, ProjectVisibilityMode, TeamAccess, teamAccessApi } from '@/lib/api/team-access.api';
import type { WorkspaceMember } from '@/lib/api/workspaces.api';
import { cn } from '@/lib/utils';

type Tier = 'team' | 'leads';
const TIERS: Array<{ key: Tier; label: string; hint: string }> = [
  { key: 'team', label: 'Team', hint: 'Members and viewers' },
  { key: 'leads', label: 'Managers', hint: 'Managers, department heads, project managers, HR' },
];
const SELECT = 'h-10 rounded-xl border border-border bg-input px-3 text-sm focus:outline-none focus:ring-2 focus:ring-primary/30';

function Switch({ on, label, busy, onChange }: { on: boolean; label: string; busy: boolean; onChange: () => void }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      disabled={busy}
      onClick={onChange}
      className={cn(
        'relative h-6 w-10 rounded-full transition-colors disabled:opacity-50',
        on ? 'bg-primary' : 'border border-border bg-muted',
      )}
    >
      <span className={cn(
          'absolute left-0.5 h-5 w-5 rounded-full transition-transform',
          on ? 'top-0.5 translate-x-4 bg-white' : 'top-px bg-muted-foreground',
        )} />
    </button>
  );
}

function MemberPreview({ workspaceId, members }: { workspaceId: string; members: WorkspaceMember[] }) {
  const [memberId, setMemberId] = useState('');
  const [data, setData] = useState<MemberAccess | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const seq = useRef(0);

  const load = useCallback(async () => {
    const n = ++seq.current;
    if (!memberId) return setData(null);
    try {
      const res = await teamAccessApi.member(workspaceId, memberId);
      if (n === seq.current) {
        setData(res);
        setError(null);
      }
    } catch (e) {
      if (n === seq.current) setError(e instanceof Error ? e.message : 'Access could not be loaded.');
    }
  }, [workspaceId, memberId]);
  useEffect(() => {
    setData(null);
    void load();
  }, [load]);

  const change = async (p: MemberAccess['projects'][number]) => {
    if (!data) return;
    setBusy(p.id);
    try {
      if (p.direct) await projectsApi.removeMember(p.id, data.userId);
      else await projectsApi.addMembers(p.id, [{ userId: data.userId, role: 'MEMBER' }]);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Project access could not be changed.');
    } finally {
      setBusy(null);
    }
  };

  return (
    <section className="space-y-4 rounded-2xl border border-border bg-card p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-bold">Check one person</h2>
          <p className="mt-0.5 text-sm text-muted-foreground">What they can open right now, and which projects they see.</p>
        </div>
        <select aria-label="Person" value={memberId} onChange={(e) => setMemberId(e.target.value)} className={SELECT}>
          <option value="">Choose a person</option>
          {members
            .filter((m) => m.status === 'ACTIVE')
            .map((m) => (
              <option key={m.id} value={m.id}>
                {m.user?.displayName || m.user?.phoneNumber || 'Unnamed'} ({typeof m.role === 'string' ? m.role : m.role?.name || 'No role'})
              </option>
            ))}
        </select>
      </div>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      {memberId && !data && !error && <Skeleton className="h-32 rounded-xl" />}
      {data && (
        <>
          <ul className="flex flex-wrap gap-2" aria-label="Sections">
            {data.sections.map((s) => (
              <li
                key={s.key}
                className={cn(
                  'flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-sm',
                  s.allowed ? 'border-border' : 'border-border text-muted-foreground',
                )}
              >
                {s.allowed ? <Check className="h-4 w-4 text-success" aria-hidden /> : <X className="h-4 w-4" aria-hidden />}
                {s.label}
                <span className="sr-only">{s.allowed ? 'allowed' : 'hidden'}</span>
              </li>
            ))}
          </ul>
          {data.projects.length === 0 ? (
            <p className="text-sm text-muted-foreground">There are no active projects yet.</p>
          ) : (
            <ul className="max-h-96 divide-y divide-border overflow-y-auto rounded-xl border border-border">
              {data.projects.map((p) => (
                <li key={p.id} className="flex items-center justify-between gap-3 px-4 py-2.5">
                  <div className="min-w-0">
                    <p className={cn('truncate text-sm font-medium', !p.allowed && 'text-muted-foreground')}>{p.name}</p>
                    <p className="text-xs text-muted-foreground">{p.allowed ? p.reason : 'Cannot see this project'}</p>
                  </div>
                  {data.tier !== 'full' && p.projectRole !== 'OWNER' && (p.direct || !p.projectRole) && (
                    <Button
                      size="sm"
                      variant={p.direct ? 'ghost' : 'secondary'}
                      disabled={busy !== null}
                      onClick={() => void change(p)}
                    >
                      {busy === p.id ? 'Saving' : p.direct ? 'Remove' : 'Add to project'}
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  );
}

export function TeamAccessPanel({ workspaceId, members }: { workspaceId: string; members: WorkspaceMember[] }) {
  const [data, setData] = useState<TeamAccess | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    let live = true;
    teamAccessApi
      .get(workspaceId)
      .then((res) => live && setData(res))
      .catch((e) => live && setError(e instanceof Error ? e.message : 'Team access could not be loaded.'));
    return () => {
      live = false;
    };
  }, [workspaceId]);

  const save = async (body: Parameters<typeof teamAccessApi.update>[1]) => {
    setSaving(true);
    setError(null);
    try {
      setData(await teamAccessApi.update(workspaceId, body));
      setVersion((v) => v + 1);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The change was not saved.');
    } finally {
      setSaving(false);
    }
  };

  if (!data) return error ? <p role="alert" className="text-sm text-destructive">{error}</p> : <Skeleton className="h-64 rounded-2xl" />;

  return (
    <div className="space-y-6">
      <p className="max-w-2xl text-sm text-muted-foreground">
        Owners and administrators always have everything. Choose what the rest of the workspace can open. A hidden
        section disappears from the menu, search and dashboard, and its data cannot be opened by link.
      </p>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}

      <section className="rounded-2xl border border-border bg-card">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-border text-left">
              <th scope="col" className="px-5 py-3 font-semibold">Section</th>
              {TIERS.map((t) => (
                <th key={t.key} scope="col" className="w-28 px-3 py-3 text-center font-semibold" title={t.hint}>{t.label}</th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            <tr>
              <td className="px-5 py-3">
                <p className="font-medium">All open projects</p>
                <p className="text-xs text-muted-foreground">Off: people see only projects they belong to or have work in</p>
              </td>
              {TIERS.map((t) => (
                <td key={t.key} className="px-3 py-3 text-center">
                  <Switch
                    on={data.projects[t.key] === 'WORKSPACE'}
                    label={`All open projects for ${t.label}`}
                    busy={saving}
                    onChange={() =>
                      void save({
                        projects: {
                          [t.key]: (data.projects[t.key] === 'WORKSPACE' ? 'ASSIGNED' : 'WORKSPACE') as ProjectVisibilityMode,
                        },
                      })
                    }
                  />
                </td>
              ))}
            </tr>
            {data.sections.map((s) => (
              <tr key={s.key}>
                <td className="px-5 py-3">
                  <p className="font-medium">{s.label}</p>
                  <p className="text-xs text-muted-foreground">{s.description}</p>
                </td>
                {TIERS.map((t) => (
                  <td key={t.key} className="px-3 py-3 text-center">
                    <Switch
                      on={s[t.key]}
                      label={`${s.label} for ${t.label}`}
                      busy={saving}
                      onChange={() => void save({ sections: [{ key: s.key, [t.key]: !s[t.key] }] })}
                    />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
        <p className="border-t border-border px-5 py-3 text-xs text-muted-foreground">
          Managers means managers, department heads, project managers and HR; their role still limits whose data they
          see. Guests and collaborators never get these sections. Custom roles use their own permissions.
        </p>
      </section>

      <MemberPreview key={version} workspaceId={workspaceId} members={members} />
    </div>
  );
}
