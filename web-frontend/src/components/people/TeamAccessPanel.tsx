'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Check, Eye, ShieldCheck, X } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Skeleton } from '@/components/ui/Skeleton';
import { projectsApi } from '@/lib/api/projects.api';
import {
  AccessDiagnosisCategory,
  AccessDiagnosisItem,
  MemberAccess,
  ProjectVisibilityMode,
  TeamAccess,
  TeamAccessRolesResponse,
  teamAccessApi,
} from '@/lib/api/team-access.api';
import type { WorkspaceMember } from '@/lib/api/workspaces.api';
import { cn } from '@/lib/utils';

type Tier = 'team' | 'leads';
type PreviewMode = 'team' | 'leads' | 'custom' | 'member';

const TIERS: Array<{ key: Tier; label: string; hint: string }> = [
  { key: 'team', label: 'Team members', hint: 'Members and viewers' },
  { key: 'leads', label: 'Lead roles', hint: 'Managers, department heads, project managers, HR' },
];
const SELECT = 'h-10 rounded-xl border border-border bg-input px-3 text-sm focus:outline-none focus:ring-2 focus:ring-primary/30';

const CAUSE_LABEL: Record<AccessDiagnosisCategory, string> = {
  GRANTED: 'Allowed',
  PLAN: 'Plan',
  MODULE: 'Module',
  ADMIN_CONFIG: 'Team access config',
  ROLE: 'Role',
  OVERRIDE: 'Override',
  PROJECT_MEMBERSHIP: 'Project membership',
  GUEST_OR_CLIENT: 'Guest / Client scope',
};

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
      <span
        className={cn(
          'absolute left-0.5 h-5 w-5 rounded-full transition-transform',
          on ? 'top-0.5 translate-x-4 bg-white' : 'top-px bg-muted-foreground',
        )}
      />
    </button>
  );
}

function DiagnosisRow({ item }: { item: AccessDiagnosisItem }) {
  const cause = item.category ? CAUSE_LABEL[item.category] || item.category : null;
  return (
    <li className="flex flex-col gap-1 rounded-xl border border-border bg-background/60 px-3.5 py-2.5">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          {item.allowed ? (
            <Check className="h-4 w-4 shrink-0 text-success" aria-hidden />
          ) : (
            <X className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
          )}
          <span className={cn('text-sm font-medium truncate', !item.allowed && 'text-muted-foreground')}>
            {item.label}
          </span>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          {cause && (
            <span
              className={cn(
                'rounded-md border px-2 py-0.5 text-[11px] font-medium',
                item.allowed
                  ? 'border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400'
                  : 'border-border bg-muted text-muted-foreground',
              )}
            >
              {cause}
            </span>
          )}
          {item.allowed && item.scope && item.scope !== 'NO_ACCESS' && (
            <span className="rounded-md border border-border bg-surface px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
              {item.scope}
            </span>
          )}
        </div>
      </div>
      {item.explanation && (
        <p className="pl-6 text-xs text-muted-foreground">{item.explanation}</p>
      )}
    </li>
  );
}

function AccessPreviewPanel({
  workspaceId,
  members,
  rolesData,
}: {
  workspaceId: string;
  members: WorkspaceMember[];
  rolesData: TeamAccessRolesResponse | null;
}) {
  const [mode, setMode] = useState<PreviewMode>('team');
  const [selectedLeadRoleId, setSelectedLeadRoleId] = useState('');
  const [selectedCustomRoleId, setSelectedCustomRoleId] = useState('');
  const [memberId, setMemberId] = useState('');
  const [data, setData] = useState<MemberAccess | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const seq = useRef(0);

  useEffect(() => {
    if (rolesData?.leadRoles?.length && !selectedLeadRoleId) {
      setSelectedLeadRoleId(rolesData.leadRoles[0].id);
    }
    if (rolesData?.customRoles?.length && !selectedCustomRoleId) {
      setSelectedCustomRoleId(rolesData.customRoles[0].id);
    }
  }, [rolesData, selectedLeadRoleId, selectedCustomRoleId]);

  const load = useCallback(async () => {
    const n = ++seq.current;
    let params: Parameters<typeof teamAccessApi.preview>[1] | null = null;

    if (mode === 'team') {
      params = { subjectType: 'TIER', tier: 'team' };
    } else if (mode === 'leads') {
      params = selectedLeadRoleId
        ? { subjectType: 'ROLE', roleId: selectedLeadRoleId }
        : { subjectType: 'TIER', tier: 'leads' };
    } else if (mode === 'custom') {
      if (!selectedCustomRoleId) {
        setData(null);
        setError(null);
        return;
      }
      params = { subjectType: 'ROLE', roleId: selectedCustomRoleId };
    } else if (mode === 'member') {
      if (!memberId) {
        setData(null);
        setError(null);
        return;
      }
      params = { subjectType: 'MEMBER', memberId };
    }

    if (!params) return;
    setLoading(true);
    try {
      const res = await teamAccessApi.preview(workspaceId, params);
      if (n === seq.current) {
        setData(res);
        setError(null);
      }
    } catch (e) {
      if (n === seq.current) {
        setData(null);
        setError(e instanceof Error ? e.message : 'Access preview could not be loaded.');
      }
    } finally {
      if (n === seq.current) setLoading(false);
    }
  }, [workspaceId, mode, selectedLeadRoleId, selectedCustomRoleId, memberId]);

  useEffect(() => {
    void load();
  }, [load]);

  const change = async (p: MemberAccess['projects'][number]) => {
    if (!data?.userId) return;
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
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <Eye className="h-4 w-4 text-primary" aria-hidden />
            <h2 className="text-base font-bold">Effective Access &amp; Permission Preview</h2>
          </div>
          <p className="mt-0.5 text-sm text-muted-foreground">
            Inspect effective sections, modules, and project visibility across Team members, Lead roles, Custom roles, or Individual members — with causes from plan, module, role, Team access config, overrides, and project membership.
          </p>
        </div>
        <span className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-muted/60 px-2.5 py-1 text-xs font-medium text-muted-foreground">
          <ShieldCheck className="h-3.5 w-3.5 text-primary" aria-hidden />
          Read-only preview · No impersonation
        </span>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-3">
        <div role="tablist" aria-label="Preview target type" className="flex flex-wrap gap-1.5">
          {([
            ['team', 'Team members'],
            ['leads', 'Lead roles'],
            ['custom', 'Custom roles'],
            ['member', 'Individual member'],
          ] as Array<[PreviewMode, string]>).map(([k, lbl]) => (
            <button
              key={k}
              type="button"
              role="tab"
              aria-selected={mode === k}
              onClick={() => setMode(k)}
              className={cn(
                'rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors',
                mode === k
                  ? 'border-primary bg-primary text-primary-foreground'
                  : 'border-border bg-background text-muted-foreground hover:text-foreground',
              )}
            >
              {lbl}
            </button>
          ))}
        </div>

        {mode === 'leads' && (rolesData?.leadRoles?.length || 0) > 0 && (
          <select
            aria-label="Lead role"
            value={selectedLeadRoleId}
            onChange={(e) => setSelectedLeadRoleId(e.target.value)}
            className={SELECT}
          >
            {rolesData!.leadRoles.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
              </option>
            ))}
          </select>
        )}

        {mode === 'custom' && (
          rolesData?.customRoles?.length ? (
            <select
              aria-label="Custom role"
              value={selectedCustomRoleId}
              onChange={(e) => setSelectedCustomRoleId(e.target.value)}
              className={SELECT}
            >
              {rolesData.customRoles.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
            </select>
          ) : (
            <span className="text-xs text-muted-foreground">No custom roles created yet.</span>
          )
        )}

        {mode === 'member' && (
          <select
            aria-label="Person"
            value={memberId}
            onChange={(e) => setMemberId(e.target.value)}
            className={SELECT}
          >
            <option value="">Choose a person</option>
            {members
              .filter((m) => m.status === 'ACTIVE')
              .map((m) => (
                <option key={m.id} value={m.id}>
                  {m.user?.displayName || m.user?.phoneNumber || 'Unnamed'} (
                  {typeof m.role === 'string' ? m.role : m.role?.name || 'No role'})
                </option>
              ))}
          </select>
        )}
      </div>

      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      {loading && !data && <Skeleton className="h-40 rounded-xl" />}

      {data && (
        <div className="space-y-4">
          {data.policyNote && (
            <div className="rounded-xl border border-border bg-muted/40 px-3.5 py-2.5 text-xs text-muted-foreground">
              <strong className="font-semibold text-foreground">{data.displayName || data.role?.name}:</strong>{' '}
              {data.policyNote}
            </div>
          )}

          <div>
            <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              Workspace Sections &amp; Navigation
            </h3>
            <ul className="grid gap-2 md:grid-cols-2" aria-label="Sections">
              {data.sections.map((s) => (
                <DiagnosisRow key={s.key} item={s} />
              ))}
            </ul>
          </div>

          {data.features && data.features.length > 0 && (
            <div>
              <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                Module &amp; Feature Access Breakdown
              </h3>
              <ul className="grid gap-2 md:grid-cols-2" aria-label="Module capabilities">
                {data.features.map((f) => (
                  <DiagnosisRow key={f.key} item={f} />
                ))}
              </ul>
            </div>
          )}

          <div>
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                Projects Visibility &amp; Membership
              </h3>
              {data.projectPolicy && (
                <span className="text-xs text-muted-foreground">{data.projectPolicy.explanation}</span>
              )}
            </div>
            {data.projects.length === 0 ? (
              <p className="text-sm text-muted-foreground">There are no active projects yet.</p>
            ) : (
              <ul className="max-h-96 divide-y divide-border overflow-y-auto rounded-xl border border-border">
                {data.projects.map((p) => (
                  <li key={p.id} className="flex items-center justify-between gap-3 px-4 py-2.5">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className={cn('truncate text-sm font-medium', !p.allowed && 'text-muted-foreground')}>
                          {p.name}
                        </p>
                        {p.visibility && (
                          <span className="rounded border border-border bg-muted/50 px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
                            {p.visibility === 'PUBLIC' ? 'Public' : p.visibility === 'RESTRICTED' ? 'Restricted' : 'Private'}
                          </span>
                        )}
                        {p.projectRole && (
                          <span className="rounded border border-border bg-surface px-1.5 py-0.5 text-[10px] font-medium text-foreground">
                            {p.projectRole}
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-muted-foreground">{p.reason || 'Cannot see this project'}</p>
                    </div>
                    {mode === 'member' &&
                      data.userId &&
                      data.tier !== 'full' &&
                      p.projectRole !== 'OWNER' &&
                      (p.direct || !p.projectRole || p.projectRole === 'VIEWER') && (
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
          </div>
        </div>
      )}
    </section>
  );
}

export function TeamAccessPanel({ workspaceId, members }: { workspaceId: string; members: WorkspaceMember[] }) {
  const [data, setData] = useState<TeamAccess | null>(null);
  const [rolesData, setRolesData] = useState<TeamAccessRolesResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    let live = true;
    Promise.all([teamAccessApi.get(workspaceId), teamAccessApi.roles(workspaceId).catch(() => null)])
      .then(([policyRes, rolesRes]) => {
        if (!live) return;
        setData(policyRes);
        setRolesData(rolesRes);
      })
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
      <p className="max-w-3xl text-sm text-muted-foreground">
        Owners and administrators retain full access within enabled plan modules. Configure default visibility and sections for Team members and Lead roles below. Opening all public projects grants read-only project visibility unless explicitly added as a project member. Custom roles and member overrides are evaluated explicitly.
      </p>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}

      <section className="rounded-2xl border border-border bg-card">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-border text-left">
              <th scope="col" className="px-5 py-3 font-semibold">
                Section
              </th>
              {TIERS.map((t) => (
                <th key={t.key} scope="col" className="w-32 px-3 py-3 text-center font-semibold" title={t.hint}>
                  {t.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            <tr>
              <td className="px-5 py-3">
                <p className="font-medium">All open (public) projects — read-only discovery</p>
                <p className="text-xs text-muted-foreground">
                  Off: people see only projects they belong to or have work in. On: public projects open read-only unless they hold project membership or workspace-wide edit rights.
                </p>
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
          Lead roles cover managers, department heads, project managers, and HR roles (subject to role scope). Guests and external clients remain isolated. Custom roles evaluate their explicit role permissions directly.
        </p>
      </section>

      <AccessPreviewPanel key={version} workspaceId={workspaceId} members={members} rolesData={rolesData} />
    </div>
  );
}
