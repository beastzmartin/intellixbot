'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Archive,
  Building2,
  GitBranch,
  Info,
  Layers,
  Lock,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldCheck,
  Users,
  UsersRound,
} from 'lucide-react';
import {
  EmptyState,
  PageHero,
  PremiumPage,
  SegmentedTabs,
  StatCard,
  StatusPill,
  premiumCard,
} from '@/components/premium/kit';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Skeleton } from '@/components/ui/Skeleton';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import { canUserAdministerAnyOrganization } from '@/lib/api/organizations.api';
import {
  TEAM_MIGRATION_REASON_LABEL,
  teamsApi,
  type TeamBackfillResult,
  type TeamMigrationPreview,
  type TeamRecord,
  type TeamScopePolicySummary,
  type TeamVisibility,
} from '@/lib/api/teams.api';
import { TeamFormDialog } from '@/components/teams/TeamDialogs';
import { TeamDetailDrawer } from '@/components/teams/TeamDetailDrawer';
import { cn } from '@/lib/utils';

type TeamsTab = 'workspace' | 'organization' | 'policy' | 'migration';

function extractErr(e: unknown, fallback: string): string {
  const err = e as { detail?: string; message?: string; error?: string };
  return err?.detail || err?.message || err?.error || fallback;
}

export default function TeamsPage() {
  const {
    activeWorkspaceId,
    activeWorkspace,
    workspaces,
    organizations,
    isExternalClientOnly,
    workspaceEpoch,
    hasResolvedContext,
    hasPermission,
  } = useWorkspace();

  const orgId = activeWorkspace?.organizationId || null;
  const isOwner = Boolean(activeWorkspace?.isOwner);
  const canRead = isOwner || hasPermission('team.read');
  const canCreate = isOwner || hasPermission('team.create');
  const canUpdate = isOwner || hasPermission('team.update');
  const canArchive = isOwner || hasPermission('team.archive');
  const canManageMembers = isOwner || hasPermission('team.manage_members');

  const canAdministerMigration = useMemo(
    () =>
      Boolean(orgId) &&
      (canUpdate || isOwner) &&
      canUserAdministerAnyOrganization({
        organizations,
        isExternalClientOnly,
        hasPermission,
      }),
    [orgId, canUpdate, isOwner, organizations, isExternalClientOnly, hasPermission],
  );

  const [tab, setTab] = useState<TeamsTab>('workspace');
  const [wsTeams, setWsTeams] = useState<TeamRecord[]>([]);
  const [orgTeams, setOrgTeams] = useState<TeamRecord[]>([]);
  const [scopePolicy, setScopePolicy] = useState<TeamScopePolicySummary | null>(null);
  const [migrationPreview, setMigrationPreview] = useState<TeamMigrationPreview | null>(null);
  const [lastBackfill, setLastBackfill] = useState<TeamBackfillResult | null>(null);

  const [search, setSearch] = useState('');
  const [visFilter, setVisFilter] = useState<'ALL' | TeamVisibility>('ALL');
  const [statusFilter, setStatusFilter] = useState<'ACTIVE' | 'ARCHIVED' | 'ALL'>('ACTIVE');
  const [orgWsFilter, setOrgWsFilter] = useState<string>('');

  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [formState, setFormState] = useState<{ open: boolean; mode: 'create' | 'edit'; team?: TeamRecord | null }>({
    open: false,
    mode: 'create',
  });
  const [selectedTeamId, setSelectedTeamId] = useState<string | null>(null);

  // Explicit exception mappings & rollback input for authorized migration admins
  const [exceptionMap, setExceptionMap] = useState<Record<string, string>>({});
  const [rollbackBatchId, setRollbackBatchId] = useState('');

  const orgWorkspaces = useMemo(
    () =>
      (workspaces || []).filter(
        (w) =>
          w.status === 'ACTIVE' &&
          (!orgId || w.organizationId === orgId || w.id === activeWorkspaceId),
      ),
    [workspaces, orgId, activeWorkspaceId],
  );

  const loadWorkspaceTeams = useCallback(async () => {
    if (!activeWorkspaceId || !canRead) {
      setWsTeams([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const list = await teamsApi.listByWorkspace(activeWorkspaceId);
      setWsTeams(Array.isArray(list) ? list : []);
    } catch (err) {
      setError(extractErr(err, 'Unable to load workspace teams.'));
    } finally {
      setLoading(false);
    }
  }, [activeWorkspaceId, canRead]);

  const loadOrgTeams = useCallback(async () => {
    if (!orgId) return;
    try {
      const list = await teamsApi.listByOrganization(orgId, orgWsFilter || undefined);
      setOrgTeams(Array.isArray(list) ? list : []);
    } catch (err) {
      setError(extractErr(err, 'Unable to load organization teams directory.'));
    }
  }, [orgId, orgWsFilter]);

  const loadScopePolicy = useCallback(async () => {
    if (!orgId) return;
    try {
      setScopePolicy(await teamsApi.getScopePolicy(orgId));
    } catch (err) {
      setError(extractErr(err, 'Unable to load team scope policy matrix.'));
    }
  }, [orgId]);

  const loadMigrationPreview = useCallback(async () => {
    if (!orgId || !canAdministerMigration) return;
    try {
      const prev = await teamsApi.previewLegacyMigration(orgId);
      setMigrationPreview(prev);
    } catch (err) {
      setError(extractErr(err, 'Unable to preview legacy team migration.'));
    }
  }, [orgId, canAdministerMigration]);

  useEffect(() => {
    if (hasResolvedContext) {
      void loadWorkspaceTeams();
    }
  }, [hasResolvedContext, workspaceEpoch, loadWorkspaceTeams]);

  useEffect(() => {
    if (tab === 'organization' && orgId) void loadOrgTeams();
    if (tab === 'policy' && orgId && !scopePolicy) void loadScopePolicy();
    if (tab === 'migration' && orgId && canAdministerMigration) void loadMigrationPreview();
  }, [tab, orgId, scopePolicy, canAdministerMigration, loadOrgTeams, loadScopePolicy, loadMigrationPreview]);

  const visibleTeams = useMemo(() => {
    const source = tab === 'organization' ? orgTeams : wsTeams;
    const q = search.trim().toLowerCase();
    return source.filter((t) => {
      if (statusFilter !== 'ALL' && t.status !== statusFilter) return false;
      if (visFilter !== 'ALL' && t.visibility !== visFilter) return false;
      if (!q) return true;
      return (
        t.name.toLowerCase().includes(q) ||
        t.slug.toLowerCase().includes(q) ||
        (t.description || '').toLowerCase().includes(q) ||
        (t.department?.name || '').toLowerCase().includes(q)
      );
    });
  }, [tab, wsTeams, orgTeams, search, visFilter, statusFilter]);

  const handleBackfill = async () => {
    if (!orgId || !canAdministerMigration || !migrationPreview) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const mappings = Object.entries(exceptionMap)
        .filter(([, ws]) => Boolean(ws))
        .map(([teamId, workspaceId]) => ({ teamId, workspaceId }));
      const res = await teamsApi.backfillLegacyMigration(orgId, {
        ...(mappings.length > 0 ? { mappings } : {}),
      });
      setLastBackfill(res);
      setRollbackBatchId(res.batchId);
      setNotice(`Backfill batch ${res.batchId} applied (${res.appliedCount} team(s) mapped).`);
      await Promise.all([loadMigrationPreview(), loadWorkspaceTeams(), loadOrgTeams()]);
    } catch (err) {
      setError(extractErr(err, 'Failed to backfill legacy teams.'));
    } finally {
      setBusy(false);
    }
  };

  const handleRollback = async () => {
    if (!orgId || !canAdministerMigration || !rollbackBatchId.trim()) return;
    if (typeof window !== 'undefined') {
      const ok = window.confirm(
        `Rollback team backfill batch "${rollbackBatchId.trim()}"? Mapped teams will revert to unlinked org-only teams.`,
      );
      if (!ok) return;
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await teamsApi.rollbackLegacyMigration(orgId, rollbackBatchId.trim());
      setNotice(`Rolled back batch ${res.batchId}: reverted ${res.revertedCount} team(s).`);
      await Promise.all([loadMigrationPreview(), loadWorkspaceTeams(), loadOrgTeams()]);
    } catch (err) {
      setError(extractErr(err, 'Unable to rollback backfill batch.'));
    } finally {
      setBusy(false);
    }
  };

  const activeCount = useMemo(
    () => wsTeams.filter((t) => t.status === 'ACTIVE').length,
    [wsTeams],
  );
  const leaderCount = useMemo(
    () =>
      wsTeams.reduce(
        (acc, t) => acc + (t.members || []).filter((m) => m.role === 'LEADER').length,
        0,
      ),
    [wsTeams],
  );
  const privateCount = useMemo(
    () => wsTeams.filter((t) => t.visibility === 'PRIVATE').length,
    [wsTeams],
  );

  const tabItems = [
    { id: 'workspace' as TeamsTab, label: `Workspace teams (${wsTeams.length})`, icon: UsersRound },
    ...(orgId
      ? [
          { id: 'organization' as TeamsTab, label: 'Organization directory', icon: Layers },
          { id: 'policy' as TeamsTab, label: 'Scope policy matrix', icon: ShieldCheck },
        ]
      : []),
    ...(canAdministerMigration
      ? [{ id: 'migration' as TeamsTab, label: 'Legacy migration', icon: GitBranch }]
      : []),
  ];

  return (
    <PremiumPage width="max-w-7xl">
      <PageHero
        icon={UsersRound}
        crumbs={[{ label: 'Team & members', href: '/people' }, { label: 'Teams' }]}
        title="Cross-functional teams"
        description="Coordinate working groups across departments and projects while honoring PRIVATE team boundaries and manager scope."
        actions={
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              variant="outline"
              onClick={() => void loadWorkspaceTeams()}
              disabled={loading || busy}
            >
              <RefreshCw className="mr-1.5 h-3.5 w-3.5" aria-hidden /> Refresh
            </Button>
            {canCreate && (
              <Button
                size="sm"
                onClick={() => setFormState({ open: true, mode: 'create', team: null })}
              >
                <Plus className="mr-1.5 h-4 w-4" aria-hidden /> New team
              </Button>
            )}
          </div>
        }
      />

      <div className="flex items-start gap-2.5 rounded-xl border border-border bg-muted/30 px-4 py-3 text-xs text-muted-foreground">
        <Info className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden />
        <p>
          <strong className="text-foreground">Distinct from Departments &amp; Projects:</strong>{' '}
          <strong>Departments</strong> represent reporting lines and HR hierarchy,{' '}
          <strong>Projects</strong> track deliverables, and <strong>Teams</strong> group cross-functional
          peers with shared team leaders and optional department links.
        </p>
      </div>

      {error && (
        <p role="alert" className="rounded-xl border border-destructive/30 bg-destructive/10 px-4 py-2.5 text-sm text-destructive-ink">
          {error}
        </p>
      )}
      {notice && (
        <p role="status" className="rounded-xl border border-success/30 bg-success/10 px-4 py-2.5 text-sm text-success-ink">
          {notice}
        </p>
      )}

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <StatCard label="Active workspace teams" value={String(activeCount)} icon={UsersRound} tone="primary" />
        <StatCard label="Private teams" value={String(privateCount)} icon={Lock} tone="info" />
        <StatCard label="Team leaders" value={String(leaderCount)} icon={Users} tone="warning" />
        <StatCard
          label="Org directory"
          value={orgId ? 'Linked' : 'Standalone workspace'}
          icon={Building2}
          tone={orgId ? 'success' : 'neutral'}
        />
      </div>

      <SegmentedTabs label="Team views" items={tabItems} value={tab} onChange={setTab} />

      {(tab === 'workspace' || tab === 'organization') && (
        <div className="space-y-4">
          <div className={cn(premiumCard, 'flex flex-wrap items-center gap-3 p-3.5')}>
            <div className="relative min-w-[220px] flex-1">
              <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" aria-hidden />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search teams, slugs, or linked departments…"
                className="pl-9"
              />
            </div>

            {tab === 'organization' && orgId && (
              <select
                aria-label="Filter organization teams by workspace"
                value={orgWsFilter}
                onChange={(e) => setOrgWsFilter(e.target.value)}
                className="h-9 rounded-lg border border-border bg-background px-2.5 text-xs text-foreground"
              >
                <option value="">All accessible workspaces</option>
                {orgWorkspaces.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name}
                  </option>
                ))}
              </select>
            )}

            <select
              aria-label="Filter by visibility"
              value={visFilter}
              onChange={(e) => setVisFilter(e.target.value as 'ALL' | TeamVisibility)}
              className="h-9 rounded-lg border border-border bg-background px-2.5 text-xs text-foreground"
            >
              <option value="ALL">All visibilities</option>
              <option value="WORKSPACE">Workspace</option>
              <option value="ORGANIZATION">Organization</option>
              <option value="PRIVATE">Private</option>
            </select>

            <select
              aria-label="Filter by status"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as 'ACTIVE' | 'ARCHIVED' | 'ALL')}
              className="h-9 rounded-lg border border-border bg-background px-2.5 text-xs text-foreground"
            >
              <option value="ACTIVE">Active only</option>
              <option value="ARCHIVED">Archived</option>
              <option value="ALL">All statuses</option>
            </select>
          </div>

          {loading ? (
            <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
              <Skeleton className="h-36 rounded-2xl" />
              <Skeleton className="h-36 rounded-2xl" />
              <Skeleton className="h-36 rounded-2xl" />
            </div>
          ) : visibleTeams.length === 0 ? (
            <EmptyState
              icon={UsersRound}
              title="No matching teams"
              description="Create a cross-functional team or relax your search and status filters."
              action={
                canCreate && (
                  <Button
                    size="sm"
                    onClick={() => setFormState({ open: true, mode: 'create', team: null })}
                  >
                    <Plus className="mr-1.5 h-4 w-4" aria-hidden /> New team
                  </Button>
                )
              }
            />
          ) : (
            <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
              {visibleTeams.map((t) => {
                const memberCount = t._count?.members ?? t.members?.length ?? 0;
                return (
                  <div
                    key={t.id}
                    className={cn(
                      premiumCard,
                      'flex flex-col justify-between gap-3 p-4 transition-colors hover:border-primary/40',
                    )}
                  >
                    <div className="space-y-2">
                      <div className="flex items-start justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => setSelectedTeamId(t.id)}
                          className="text-left text-sm font-semibold text-foreground hover:text-primary hover:underline"
                        >
                          {t.name}
                        </button>
                        <StatusPill tone={t.status === 'ARCHIVED' ? 'warning' : 'success'}>
                          {t.status}
                        </StatusPill>
                      </div>
                      {t.description && (
                        <p className="line-clamp-2 text-xs text-muted-foreground">{t.description}</p>
                      )}
                      <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
                        <StatusPill tone={t.visibility === 'PRIVATE' ? 'info' : 'neutral'}>
                          {t.visibility === 'PRIVATE' && (
                            <Lock className="mr-1 inline h-3 w-3" aria-hidden />
                          )}
                          {t.visibility}
                        </StatusPill>
                        {t.workspace && (
                          <span className="rounded-md bg-muted px-1.5 py-0.5">{t.workspace.name}</span>
                        )}
                        {t.department && (
                          <span className="inline-flex items-center gap-1 rounded-md bg-muted px-1.5 py-0.5">
                            <Building2 className="h-3 w-3" aria-hidden /> {t.department.name}
                          </span>
                        )}
                      </div>
                    </div>
                    <div className="flex items-center justify-between border-t border-border pt-2.5 text-xs">
                      <span className="text-muted-foreground">
                        {memberCount} member{memberCount === 1 ? '' : 's'}
                      </span>
                      <div className="flex items-center gap-1.5">
                        {canArchive && (
                          <Button
                            size="sm"
                            variant="ghost"
                            disabled={busy}
                            onClick={async () => {
                              setBusy(true);
                              setError(null);
                              try {
                                if (t.status === 'ARCHIVED') await teamsApi.restore(t.id);
                                else await teamsApi.archive(t.id);
                                await Promise.all([loadWorkspaceTeams(), loadOrgTeams()]);
                              } catch (err) {
                                setError(extractErr(err, 'Failed to change team status.'));
                              } finally {
                                setBusy(false);
                              }
                            }}
                            title={t.status === 'ARCHIVED' ? 'Restore team' : 'Archive team'}
                          >
                            {t.status === 'ARCHIVED' ? (
                              <RotateCcw className="h-3.5 w-3.5" aria-hidden />
                            ) : (
                              <Archive className="h-3.5 w-3.5" aria-hidden />
                            )}
                          </Button>
                        )}
                        <Button size="sm" variant="outline" onClick={() => setSelectedTeamId(t.id)}>
                          Manage
                        </Button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {tab === 'policy' && (
        <section className={cn(premiumCard, 'space-y-4 p-5')}>
          <div>
            <h2 className="text-sm font-semibold text-foreground">
              Team scope vs. department scope policy
            </h2>
            <p className="text-xs text-muted-foreground">
              Authoritative workspace permission scope rules separating team leadership from department management and project membership.
            </p>
          </div>
          {!scopePolicy ? (
            <Skeleton className="h-40 rounded-xl" />
          ) : (
            <>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-border text-muted-foreground">
                    <tr>
                      <th className="py-2 pr-4 font-medium">Domain</th>
                      <th className="py-2 pr-4 font-medium">TEAM scope includes</th>
                      <th className="py-2 pr-4 font-medium">DEPARTMENT scope includes</th>
                      <th className="py-2 font-medium">Excluded by design</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {(scopePolicy.matrix || []).map((row) => (
                      <tr key={row.domain}>
                        <td className="py-2.5 pr-4 font-semibold text-foreground">{row.domain}</td>
                        <td className="py-2.5 pr-4 text-foreground">{row.teamScopeIncludes}</td>
                        <td className="py-2.5 pr-4 text-foreground">{row.departmentScopeIncludes}</td>
                        <td className="py-2.5 text-muted-foreground">{row.excludesByDesign}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {scopePolicy.rules?.length > 0 && (
                <ul className="space-y-1 rounded-xl border border-border bg-muted/20 p-3.5 text-xs text-muted-foreground">
                  {scopePolicy.rules.map((r, i) => (
                    <li key={i}>• {r}</li>
                  ))}
                </ul>
              )}
            </>
          )}
        </section>
      )}

      {tab === 'migration' && canAdministerMigration && (
        <section className={cn(premiumCard, 'space-y-5 p-5')}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-foreground">Legacy org-only team backfill</h2>
              <p className="text-xs text-muted-foreground">
                Maps legacy unlinked organization teams to authorized workspaces idempotently. Ambiguous exceptions require an explicit workspace choice.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <Button size="sm" variant="outline" disabled={busy} onClick={() => void loadMigrationPreview()}>
                Refresh preview
              </Button>
              <Button size="sm" disabled={busy || !migrationPreview} onClick={() => void handleBackfill()}>
                Apply backfill
              </Button>
            </div>
          </div>

          {!migrationPreview ? (
            <Skeleton className="h-40 rounded-xl" />
          ) : (
            <div className="space-y-4 text-xs">
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <StatCard label="Total org teams" value={String(migrationPreview.summary.totalTeams ?? 0)} icon={UsersRound} tone="neutral" />
                <StatCard label="Already mapped" value={String(migrationPreview.summary.alreadyWorkspaceLinked ?? 0)} icon={Layers} tone="success" />
                <StatCard label="Auto-mappable" value={String(migrationPreview.summary.autoMappableCount ?? 0)} icon={GitBranch} tone="info" />
                <StatCard label="Needs manual choice" value={String(migrationPreview.summary.exceptionCount ?? 0)} icon={ShieldCheck} tone="warning" />
              </div>

              {migrationPreview.autoMappable.length > 0 && (
                <div className="rounded-xl border border-border p-3.5 space-y-2">
                  <p className="font-semibold text-foreground">Auto-mappable teams ({migrationPreview.autoMappable.length})</p>
                  <ul className="space-y-1 text-muted-foreground">
                    {migrationPreview.autoMappable.map((item) => (
                      <li key={item.teamId}>
                        <strong className="text-foreground">{item.name}</strong> → {item.targetWorkspaceName || item.targetWorkspaceId} ({item.memberCount} active member{item.memberCount === 1 ? '' : 's'})
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {migrationPreview.exceptions.length > 0 && (
                <div className="rounded-xl border border-border p-3.5 space-y-2">
                  <p className="font-semibold text-foreground">Ambiguous exceptions ({migrationPreview.exceptions.length})</p>
                  <div className="space-y-2">
                    {migrationPreview.exceptions.map((item) => (
                      <div key={item.teamId} className="flex flex-wrap items-center justify-between gap-2 border-b border-border/60 pb-2 last:border-b-0">
                        <div>
                          <p className="font-medium text-foreground">{item.name}</p>
                          <p className="text-[11px] text-muted-foreground">
                            {TEAM_MIGRATION_REASON_LABEL[item.reason] || item.reason} ({item.memberCount} member{item.memberCount === 1 ? '' : 's'})
                          </p>
                        </div>
                        <select
                          aria-label={`Target workspace for ${item.name}`}
                          value={exceptionMap[item.teamId] || ''}
                          onChange={(e) =>
                            setExceptionMap((prev) => ({ ...prev, [item.teamId]: e.target.value }))
                          }
                          className="h-8 rounded-md border border-border bg-background px-2 text-xs text-foreground"
                        >
                          <option value="">Skip for now</option>
                          {(item.candidateWorkspaceIds.length > 0
                            ? orgWorkspaces.filter((w) => item.candidateWorkspaceIds.includes(w.id))
                            : orgWorkspaces
                          ).map((w) => (
                            <option key={w.id} value={w.id}>
                              {w.name}
                            </option>
                          ))}
                        </select>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {lastBackfill && (
                <p className="rounded-lg border border-success/30 bg-success/10 px-3 py-2 text-success-ink">
                  Last applied batch: <code>{lastBackfill.batchId}</code> ({lastBackfill.appliedCount} mapped).
                </p>
              )}

              <div className="flex flex-wrap items-center gap-2 rounded-xl border border-border bg-muted/20 p-3.5">
                <Input
                  value={rollbackBatchId}
                  onChange={(e) => setRollbackBatchId(e.target.value)}
                  placeholder="Enter batchId to rollback…"
                  className="h-8 max-w-xs text-xs"
                />
                <Button
                  size="sm"
                  variant="destructive"
                  disabled={busy || !rollbackBatchId.trim()}
                  onClick={() => void handleRollback()}
                >
                  Rollback batch
                </Button>
              </div>
            </div>
          )}
        </section>
      )}

      <TeamFormDialog
        isOpen={formState.open}
        mode={formState.mode}
        team={formState.team}
        activeWorkspaceId={activeWorkspaceId}
        organizationId={orgId}
        orgWorkspaces={orgWorkspaces}
        onClose={() => setFormState({ open: false, mode: 'create', team: null })}
        onSaved={async (saved) => {
          setNotice(
            formState.mode === 'edit'
              ? `Updated team "${saved.name}".`
              : `Created team "${saved.name}".`,
          );
          await Promise.all([loadWorkspaceTeams(), loadOrgTeams()]);
        }}
      />

      {selectedTeamId && (
        <TeamDetailDrawer
          teamId={selectedTeamId}
          activeWorkspaceId={activeWorkspaceId}
          organizationId={orgId}
          canUpdate={canUpdate}
          canArchive={canArchive}
          canManageMembers={canManageMembers}
          onClose={() => setSelectedTeamId(null)}
          onEditTeam={(t) => {
            setSelectedTeamId(null);
            setFormState({ open: true, mode: 'edit', team: t });
          }}
          onChanged={async () => {
            await Promise.all([loadWorkspaceTeams(), loadOrgTeams()]);
          }}
        />
      )}
    </PremiumPage>
  );
}
