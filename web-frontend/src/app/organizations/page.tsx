'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  AlertTriangle,
  Archive,
  Briefcase,
  Building2,
  CheckCircle2,
  Crown,
  ExternalLink,
  Layers,
  LogOut,
  Plus,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  UserCheck,
  UserMinus,
  UserX,
  Users,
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
import { useAuth } from '@/lib/auth/AuthContext';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import {
  ORG_STALE_ISSUE_LABEL,
  canUserAdministerAnyOrganization,
  organizationsApi,
  resolveOrganizationCapabilities,
  type OrganizationLifecycleApplyResult,
  type OrganizationLifecyclePreview,
  type OrganizationMemberRecord,
  type OrganizationRecord,
  type OrganizationWorkspaceSummary,
} from '@/lib/api/organizations.api';
import type { WorkspaceRole } from '@/lib/api/rbac.api';
import {
  CreateOrganizationDialog,
  CreateOrganizationWorkspaceDialog,
  TransferOrgOwnershipDialog,
} from '@/components/organizations/OrganizationDialogs';
import { cn } from '@/lib/utils';

type OrgTab = 'overview' | 'workspaces' | 'members' | 'reconcile';

function extractErr(e: unknown, fallback: string): string {
  const err = e as { detail?: string; message?: string; error?: string };
  return err?.detail || err?.message || err?.error || fallback;
}

export default function OrganizationsPage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { user } = useAuth();
  const {
    organizations: contextOrgs,
    workspaces: userWorkspaces,
    activeWorkspace,
    isExternalClientOnly,
    hasResolvedContext,
    hasPermission,
    switchWorkspace,
    refreshContext,
  } = useWorkspace();

  const [tab, setTab] = useState<OrgTab>('overview');
  const [orgs, setOrgs] = useState<OrganizationRecord[]>([]);
  const [selectedOrgId, setSelectedOrgId] = useState<string>(searchParams.get('org') || '');
  const [orgDetail, setOrgDetail] = useState<OrganizationRecord | null>(null);
  const [orgWorkspaces, setOrgWorkspaces] = useState<OrganizationWorkspaceSummary[]>([]);
  const [members, setMembers] = useState<OrganizationMemberRecord[]>([]);
  const [roles, setRoles] = useState<WorkspaceRole[]>([]);
  const [preview, setPreview] = useState<OrganizationLifecyclePreview | null>(null);
  const [applyResult, setApplyResult] = useState<OrganizationLifecycleApplyResult | null>(null);

  const [loadingList, setLoadingList] = useState(true);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Editable details form
  const [nameInput, setNameInput] = useState('');
  const [descInput, setDescInput] = useState('');
  const [logoInput, setLogoInput] = useState('');
  const [tzInput, setTzInput] = useState('UTC');
  const [localeInput, setLocaleInput] = useState('en');
  const [restrictWsCreate, setRestrictWsCreate] = useState(false);
  const [defaultWsVisibility, setDefaultWsVisibility] = useState('ORGANIZATION');

  const [createOrgOpen, setCreateOrgOpen] = useState(false);
  const [createWsOpen, setCreateWsOpen] = useState(false);
  const [transferOpen, setTransferOpen] = useState(false);

  const accessibleWsIds = useMemo(
    () => new Set((userWorkspaces || []).map((w) => w.id)),
    [userWorkspaces],
  );

  const canAnyContextAdmin = useMemo(
    () =>
      canUserAdministerAnyOrganization({
        organizations: contextOrgs,
        isExternalClientOnly,
        hasPermission,
      }),
    [contextOrgs, isExternalClientOnly, hasPermission],
  );

  const adminOrgs = useMemo(() => {
    if (!user?.id) return [];
    return orgs.filter((o) => resolveOrganizationCapabilities(o, user.id).canAdminister);
  }, [orgs, user?.id]);

  const loadOrganizations = useCallback(async () => {
    setLoadingList(true);
    setError(null);
    try {
      const list = await organizationsApi.list();
      const safe = Array.isArray(list) ? list : [];
      setOrgs(safe);
      setSelectedOrgId((prev) => {
        if (prev && safe.some((o) => o.id === prev)) return prev;
        const adminFirst = user?.id
          ? safe.find((o) => resolveOrganizationCapabilities(o, user.id).canAdminister)
          : undefined;
        return adminFirst?.id || safe[0]?.id || '';
      });
    } catch (e) {
      setError(extractErr(e, 'Unable to load organizations.'));
    } finally {
      setLoadingList(false);
    }
  }, [user?.id]);

  useEffect(() => {
    if (hasResolvedContext) {
      void loadOrganizations();
    }
  }, [hasResolvedContext, loadOrganizations]);

  const selectedListOrg = useMemo(
    () => orgs.find((o) => o.id === selectedOrgId) || null,
    [orgs, selectedOrgId],
  );

  const activeOrg = orgDetail || selectedListOrg;
  const caps = useMemo(
    () => resolveOrganizationCapabilities(activeOrg, user?.id),
    [activeOrg, user?.id],
  );

  const loadSelectedDetails = useCallback(async () => {
    if (!selectedOrgId) {
      setOrgDetail(null);
      setOrgWorkspaces([]);
      setMembers([]);
      setRoles([]);
      return;
    }
    setLoadingDetail(true);
    setError(null);
    setPreview(null);
    setApplyResult(null);
    try {
      const [detail, wsList, memberList, roleList] = await Promise.all([
        organizationsApi.get(selectedOrgId),
        organizationsApi.listWorkspaces(selectedOrgId).catch(() => []),
        organizationsApi.listMembers(selectedOrgId).catch(() => []),
        organizationsApi.listRoles(selectedOrgId).catch(() => []),
      ]);
      setOrgDetail(detail);
      setOrgWorkspaces(Array.isArray(wsList) ? wsList : []);
      setMembers(Array.isArray(memberList) ? memberList : detail.members || []);
      setRoles(Array.isArray(roleList) ? roleList : []);

      setNameInput(detail.name || '');
      setDescInput(detail.description || '');
      setLogoInput(detail.logoUrl || '');
      setTzInput(detail.timezone || 'UTC');
      setLocaleInput(detail.locale || 'en');
      const s = (detail.settings || {}) as Record<string, unknown>;
      setRestrictWsCreate(Boolean(s.restrictWorkspaceCreationToAdmins));
      setDefaultWsVisibility(
        typeof s.defaultWorkspaceVisibility === 'string'
          ? s.defaultWorkspaceVisibility
          : 'ORGANIZATION',
      );
    } catch (e) {
      setError(extractErr(e, 'Unable to load organization details.'));
    } finally {
      setLoadingDetail(false);
    }
  }, [selectedOrgId]);

  useEffect(() => {
    if (selectedOrgId) {
      void loadSelectedDetails();
    }
  }, [selectedOrgId, loadSelectedDetails]);

  const handleSaveDetails = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeOrg || !caps.canUpdate) return;
    if (!nameInput.trim()) {
      setError('Organization name cannot be empty.');
      return;
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const nextSettings: Record<string, unknown> = {
        ...(activeOrg.settings || {}),
        restrictWorkspaceCreationToAdmins: restrictWsCreate,
        defaultWorkspaceVisibility: defaultWsVisibility,
      };
      await organizationsApi.update(activeOrg.id, {
        name: nameInput.trim(),
        description: descInput.trim(),
        logoUrl: logoInput.trim(),
        timezone: tzInput.trim() || 'UTC',
        locale: localeInput.trim() || 'en',
        settings: nextSettings,
      });
      setNotice('Organization details and governance settings saved.');
      await Promise.all([loadOrganizations(), loadSelectedDetails(), refreshContext()]);
    } catch (err) {
      setError(extractErr(err, 'Unable to save organization updates.'));
    } finally {
      setBusy(false);
    }
  };

  const handleArchiveToggle = async () => {
    if (!activeOrg || !caps.canArchiveOrRestore) return;
    const isArchived = activeOrg.status === 'ARCHIVED';
    if (!isArchived && typeof window !== 'undefined') {
      const confirmed = window.confirm(
        `Archive organization "${activeOrg.name}"? Workspaces and members become read-only until restored.`,
      );
      if (!confirmed) return;
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      if (isArchived) {
        await organizationsApi.restore(activeOrg.id);
        setNotice('Organization restored to active state.');
      } else {
        await organizationsApi.archive(activeOrg.id);
        setNotice('Organization archived.');
      }
      await Promise.all([loadOrganizations(), loadSelectedDetails(), refreshContext()]);
    } catch (err) {
      setError(extractErr(err, 'Failed to change organization status.'));
    } finally {
      setBusy(false);
    }
  };

  const handleLeaveOrg = async () => {
    if (!activeOrg || !caps.canLeave) return;
    if (typeof window !== 'undefined') {
      const ok = window.confirm(`Leave organization "${activeOrg.name}"?`);
      if (!ok) return;
    }
    setBusy(true);
    setError(null);
    try {
      await organizationsApi.leave(activeOrg.id);
      setNotice(`Left ${activeOrg.name}.`);
      setSelectedOrgId('');
      await Promise.all([loadOrganizations(), refreshContext()]);
    } catch (err) {
      setError(extractErr(err, 'Cannot leave organization while owning org workspaces.'));
    } finally {
      setBusy(false);
    }
  };

  const handleRoleChange = async (member: OrganizationMemberRecord, roleId: string) => {
    if (!activeOrg || !caps.canManageRoles) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await organizationsApi.updateMemberRole(activeOrg.id, member.id, roleId);
      setNotice(`Updated organization role for ${member.user.displayName || member.user.email}.`);
      await loadSelectedDetails();
    } catch (err) {
      setError(extractErr(err, 'Unable to update organization role.'));
    } finally {
      setBusy(false);
    }
  };

  const handleSuspendOrReactivate = async (member: OrganizationMemberRecord) => {
    if (!activeOrg || !caps.canSuspendMembers) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      if (member.status === 'SUSPENDED') {
        const res = await organizationsApi.reactivateMember(activeOrg.id, member.id);
        const restored = res.restoredWorkspaceIds?.length || 0;
        const blocked = res.seatBlockedWorkspaceIds?.length || 0;
        setNotice(
          `Reactivated ${member.user.displayName || 'member'}: ${restored} workspace access restored${blocked ? `, ${blocked} blocked by seat limit` : ''}.`,
        );
      } else {
        await organizationsApi.suspendMember(activeOrg.id, member.id);
        setNotice(`Suspended ${member.user.displayName || 'member'} across organization workspaces.`);
      }
      await loadSelectedDetails();
    } catch (err) {
      setError(extractErr(err, 'Failed to change member suspension state.'));
    } finally {
      setBusy(false);
    }
  };

  const handleRemoveMember = async (member: OrganizationMemberRecord) => {
    if (!activeOrg || !caps.canRemoveMembers) return;
    if (typeof window !== 'undefined') {
      const ok = window.confirm(
        `Remove ${member.user.displayName || member.user.email} from ${activeOrg.name}?`,
      );
      if (!ok) return;
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await organizationsApi.removeMember(activeOrg.id, member.id);
      setNotice(`Removed ${member.user.displayName || 'member'} from organization.`);
      await loadSelectedDetails();
    } catch (err) {
      setError(extractErr(err, 'Unable to remove member from organization.'));
    } finally {
      setBusy(false);
    }
  };

  const handlePreviewReconcile = async () => {
    if (!activeOrg || !caps.canUpdate) return;
    setBusy(true);
    setError(null);
    try {
      const p = await organizationsApi.previewReconciliation(activeOrg.id);
      setPreview(p);
    } catch (err) {
      setError(extractErr(err, 'Unable to preview lifecycle reconciliation.'));
    } finally {
      setBusy(false);
    }
  };

  const handleApplyReconcile = async () => {
    if (!activeOrg || !caps.canUpdate) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await organizationsApi.applyReconciliation(activeOrg.id);
      setApplyResult(res);
      setNotice('Organization lifecycle reconciliation applied.');
      const refreshedPreview = await organizationsApi.previewReconciliation(activeOrg.id).catch(() => null);
      if (refreshedPreview) setPreview(refreshedPreview);
    } catch (err) {
      setError(extractErr(err, 'Failed to apply reconciliation.'));
    } finally {
      setBusy(false);
    }
  };

  if (!hasResolvedContext || loadingList) {
    return (
      <PremiumPage width="max-w-7xl">
        <div className="space-y-4">
          <Skeleton className="h-28 rounded-2xl" />
          <Skeleton className="h-64 rounded-2xl" />
        </div>
      </PremiumPage>
    );
  }

  // Ordinary workspace members with no organization administration authority are blocked cleanly.
  const hasAnyOrgAdmin = adminOrgs.length > 0 || canAnyContextAdmin;
  if (isExternalClientOnly || !hasAnyOrgAdmin) {
    return (
      <PremiumPage width="max-w-4xl">
        <EmptyState
          icon={ShieldAlert}
          title="Organization administration requires executive access"
          description="Only organization owners, admins, or managers can open organization administration. Switch to an authorized organization or ask your administrator for role access."
          action={
            <Link href="/dashboard">
              <Button variant="outline">Back to dashboard</Button>
            </Link>
          }
        />
      </PremiumPage>
    );
  }

  const tabItems = [
    { id: 'overview' as OrgTab, label: 'Overview & settings', icon: Building2 },
    { id: 'workspaces' as OrgTab, label: `Workspaces (${orgWorkspaces.length})`, icon: Layers },
    { id: 'members' as OrgTab, label: `Members & roles (${members.length})`, icon: Users },
    ...(caps.canUpdate ? [{ id: 'reconcile' as OrgTab, label: 'Lifecycle audit', icon: ShieldCheck }] : []),
  ];

  return (
    <PremiumPage width="max-w-7xl">
      <PageHero
        icon={Building2}
        crumbs={[{ label: 'Workspaces', href: '/workspaces' }, { label: 'Organizations' }]}
        title="Organizations & governance"
        description="Manage organization settings, multi-workspace structure, inherited organization roles, and member lifecycle reconciliation."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {orgs.length > 0 && (
              <select
                aria-label="Select organization"
                value={selectedOrgId}
                onChange={(e) => setSelectedOrgId(e.target.value)}
                className="h-9 rounded-lg border border-border bg-background px-3 text-sm text-foreground"
              >
                {orgs.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.name} ({o.status === 'ARCHIVED' ? 'Archived' : 'Active'})
                  </option>
                ))}
              </select>
            )}
            <Button
              size="sm"
              variant="outline"
              onClick={() => void loadSelectedDetails()}
              disabled={loadingDetail || busy}
            >
              <RefreshCw className="mr-1.5 h-3.5 w-3.5" aria-hidden /> Refresh
            </Button>
            {(canAnyContextAdmin || activeWorkspace?.isOwner) && (
              <Button size="sm" onClick={() => setCreateOrgOpen(true)}>
                <Plus className="mr-1.5 h-4 w-4" aria-hidden /> New organization
              </Button>
            )}
          </div>
        }
      />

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

      {!activeOrg ? (
        <EmptyState
          icon={Building2}
          title="No organizations yet"
          description="Create an organization to unify multiple workspaces, organization-wide roles, and cross-functional teams."
          action={
            (canAnyContextAdmin || activeWorkspace?.isOwner) && (
              <Button onClick={() => setCreateOrgOpen(true)}>
                <Plus className="mr-1.5 h-4 w-4" aria-hidden /> Create first organization
              </Button>
            )
          }
        />
      ) : (
        <div className="space-y-5">
          {!caps.canAdminister && (
            <div className="flex items-start gap-2.5 rounded-xl border border-warning/40 bg-warning/10 px-4 py-3 text-xs text-foreground">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning-ink" aria-hidden />
              <p>
                You hold a non-administrative role ({caps.roleKey || 'MEMBER'}) in{' '}
                <strong>{activeOrg.name}</strong>. Administrative settings and role mutations are
                locked to organization Owners, Admins, and Managers.
              </p>
            </div>
          )}

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <StatCard
              label="Organization status"
              value={activeOrg.status === 'ARCHIVED' ? 'Archived' : 'Active'}
              icon={Building2}
              tone={activeOrg.status === 'ARCHIVED' ? 'warning' : 'success'}
            />
            <StatCard
              label="Workspaces"
              value={String(orgWorkspaces.length || activeOrg._count?.workspaces || 0)}
              icon={Layers}
              tone="primary"
            />
            <StatCard
              label="Members"
              value={String(members.length || activeOrg._count?.members || 0)}
              icon={Users}
              tone="info"
            />
            <StatCard
              label="Your org role"
              value={caps.isOwner ? 'Owner' : caps.roleKey || 'Member'}
              icon={Crown}
              tone={caps.canAdminister ? 'success' : 'neutral'}
            />
          </div>

          <SegmentedTabs label="Organization sections" items={tabItems} value={tab} onChange={setTab} />

          {loadingDetail ? (
            <Skeleton className="h-64 rounded-2xl" />
          ) : (
            <>
              {tab === 'overview' && (
                <div className="grid gap-5 lg:grid-cols-3">
                  <form onSubmit={handleSaveDetails} className={cn(premiumCard, 'space-y-4 p-5 lg:col-span-2')}>
                    <div className="flex items-center justify-between">
                      <h2 className="text-sm font-semibold text-foreground">Profile &amp; governance settings</h2>
                      <StatusPill tone={activeOrg.status === 'ARCHIVED' ? 'warning' : 'success'}>
                        {activeOrg.status}
                      </StatusPill>
                    </div>
                    <div className="grid gap-4 sm:grid-cols-2">
                      <div className="space-y-1.5">
                        <label htmlFor="org-edit-name" className="text-xs font-medium text-foreground">
                          Name
                        </label>
                        <Input
                          id="org-edit-name"
                          value={nameInput}
                          onChange={(e) => setNameInput(e.target.value)}
                          disabled={!caps.canUpdate || busy}
                          required
                        />
                      </div>
                      <div className="space-y-1.5">
                        <label htmlFor="org-edit-slug" className="text-xs font-medium text-muted-foreground">
                          Slug
                        </label>
                        <Input id="org-edit-slug" value={activeOrg.slug} disabled />
                      </div>
                    </div>
                    <div className="space-y-1.5">
                      <label htmlFor="org-edit-desc" className="text-xs font-medium text-foreground">
                        Description
                      </label>
                      <textarea
                        id="org-edit-desc"
                        value={descInput}
                        onChange={(e) => setDescInput(e.target.value)}
                        rows={2}
                        disabled={!caps.canUpdate || busy}
                        className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground disabled:opacity-60"
                      />
                    </div>
                    <div className="grid gap-4 sm:grid-cols-3">
                      <div className="space-y-1.5">
                        <label htmlFor="org-edit-logo" className="text-xs font-medium text-foreground">
                          Logo URL
                        </label>
                        <Input
                          id="org-edit-logo"
                          value={logoInput}
                          onChange={(e) => setLogoInput(e.target.value)}
                          disabled={!caps.canUpdate || busy}
                          placeholder="https://…"
                        />
                      </div>
                      <div className="space-y-1.5">
                        <label htmlFor="org-edit-tz" className="text-xs font-medium text-foreground">
                          Timezone
                        </label>
                        <Input
                          id="org-edit-tz"
                          value={tzInput}
                          onChange={(e) => setTzInput(e.target.value)}
                          disabled={!caps.canUpdate || busy}
                        />
                      </div>
                      <div className="space-y-1.5">
                        <label htmlFor="org-edit-locale" className="text-xs font-medium text-foreground">
                          Locale
                        </label>
                        <Input
                          id="org-edit-locale"
                          value={localeInput}
                          onChange={(e) => setLocaleInput(e.target.value)}
                          disabled={!caps.canUpdate || busy}
                        />
                      </div>
                    </div>

                    <div className="space-y-2.5 rounded-xl border border-border bg-muted/30 p-3.5">
                      <p className="text-xs font-semibold text-foreground">Supported governance preferences</p>
                      <div className="grid gap-3 sm:grid-cols-2">
                        <label className="flex items-start gap-2 text-xs text-foreground">
                          <input
                            type="checkbox"
                            checked={restrictWsCreate}
                            onChange={(e) => setRestrictWsCreate(e.target.checked)}
                            disabled={!caps.canUpdate || busy}
                            className="mt-0.5"
                          />
                          <span>
                            Restrict new workspace creation to organization Admins &amp; Owners
                          </span>
                        </label>
                        <div className="space-y-1">
                          <label htmlFor="org-def-vis" className="text-xs font-medium text-muted-foreground">
                            Default workspace visibility
                          </label>
                          <select
                            id="org-def-vis"
                            value={defaultWsVisibility}
                            onChange={(e) => setDefaultWsVisibility(e.target.value)}
                            disabled={!caps.canUpdate || busy}
                            className="h-8 w-full rounded-md border border-border bg-background px-2 text-xs text-foreground"
                          >
                            <option value="ORGANIZATION">Organization</option>
                            <option value="RESTRICTED">Restricted</option>
                            <option value="PRIVATE">Private</option>
                          </select>
                        </div>
                      </div>
                    </div>

                    {caps.canUpdate && (
                      <div className="flex justify-end">
                        <Button type="submit" size="sm" disabled={busy}>
                          {busy ? 'Saving…' : 'Save organization'}
                        </Button>
                      </div>
                    )}
                  </form>

                  <div className={cn(premiumCard, 'space-y-4 p-5')}>
                    <h2 className="text-sm font-semibold text-foreground">Authority &amp; lifecycle actions</h2>
                    <div className="space-y-2 text-xs text-muted-foreground">
                      <p>
                        Organization-level roles govern org administration and workspace provisioning, while
                        workspace-level memberships isolate project data within each workspace.
                      </p>
                      <p>Teams in this organization: {activeOrg._count?.teams ?? 0}</p>
                    </div>
                    <div className="space-y-2 pt-2">
                      {caps.canArchiveOrRestore && (
                        <Button
                          size="sm"
                          variant="outline"
                          className="w-full justify-start"
                          disabled={busy}
                          onClick={() => void handleArchiveToggle()}
                        >
                          {activeOrg.status === 'ARCHIVED' ? (
                            <>
                              <RotateCcw className="mr-2 h-4 w-4" aria-hidden /> Restore organization
                            </>
                          ) : (
                            <>
                              <Archive className="mr-2 h-4 w-4" aria-hidden /> Archive organization
                            </>
                          )}
                        </Button>
                      )}
                      {caps.canTransferOwnership && (
                        <Button
                          size="sm"
                          variant="outline"
                          className="w-full justify-start"
                          disabled={busy}
                          onClick={() => setTransferOpen(true)}
                        >
                          <Crown className="mr-2 h-4 w-4" aria-hidden /> Transfer ownership
                        </Button>
                      )}
                      {caps.canLeave && (
                        <Button
                          size="sm"
                          variant="destructive"
                          className="w-full justify-start"
                          disabled={busy}
                          onClick={() => void handleLeaveOrg()}
                        >
                          <LogOut className="mr-2 h-4 w-4" aria-hidden /> Leave organization
                        </Button>
                      )}
                      {caps.canAdminister && (
                        <Link href="/teams" className="block pt-1">
                          <Button size="sm" variant="ghost" className="w-full justify-start">
                            <Users className="mr-2 h-4 w-4" aria-hidden /> Manage organization teams
                          </Button>
                        </Link>
                      )}
                    </div>
                  </div>
                </div>
              )}

              {tab === 'workspaces' && (
                <section className={cn(premiumCard, 'space-y-4 p-5')}>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h2 className="text-sm font-semibold text-foreground">Authorized organization workspaces</h2>
                      <p className="text-xs text-muted-foreground">
                        Only workspaces where you hold an active membership can be opened directly.
                      </p>
                    </div>
                    {caps.canCreateWorkspace && activeOrg.status === 'ACTIVE' && (
                      <Button size="sm" onClick={() => setCreateWsOpen(true)}>
                        <Plus className="mr-1.5 h-4 w-4" aria-hidden /> New workspace in org
                      </Button>
                    )}
                  </div>
                  {orgWorkspaces.length === 0 ? (
                    <EmptyState
                      icon={Briefcase}
                      title="No workspaces in this organization"
                      description="Create an organization workspace to separate teams, projects, or regional operations."
                    />
                  ) : (
                    <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
                      {orgWorkspaces.map((ws) => {
                        const canOpen = accessibleWsIds.has(ws.id);
                        return (
                          <div
                            key={ws.id}
                            className="flex flex-col justify-between gap-3 rounded-xl border border-border bg-card p-4"
                          >
                            <div className="space-y-1.5">
                              <div className="flex items-start justify-between gap-2">
                                <p className="text-sm font-semibold text-foreground">{ws.name}</p>
                                <StatusPill tone={ws.status === 'ACTIVE' ? 'success' : 'warning'}>
                                  {ws.status}
                                </StatusPill>
                              </div>
                              <p className="text-xs text-muted-foreground">
                                /{ws.slug} · {ws.type} · {ws.visibility || 'ORGANIZATION'}
                              </p>
                              {ws.description && (
                                <p className="line-clamp-2 text-xs text-muted-foreground">{ws.description}</p>
                              )}
                            </div>
                            <div className="flex items-center justify-between border-t border-border pt-2.5 text-xs">
                              <span className="text-muted-foreground">
                                {ws._count?.members ?? 0} members · {ws._count?.projects ?? 0} projects
                              </span>
                              {canOpen ? (
                                <Button
                                  size="sm"
                                  variant="outline"
                                  onClick={() => {
                                    void switchWorkspace(ws.id).then(() => router.push('/dashboard'));
                                  }}
                                >
                                  Open <ExternalLink className="ml-1 h-3 w-3" aria-hidden />
                                </Button>
                              ) : (
                                <span className="text-[11px] font-medium text-muted-foreground">
                                  Workspace invite needed
                                </span>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </section>
              )}

              {tab === 'members' && (
                <div className="space-y-5">
                  <section className={cn(premiumCard, 'space-y-3 p-5')}>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h2 className="text-sm font-semibold text-foreground">Organization members</h2>
                        <p className="text-xs text-muted-foreground">
                          Suspending or removing an organization member revokes workspace seats inside this organization.
                        </p>
                      </div>
                    </div>
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-sm">
                        <thead className="border-b border-border text-xs text-muted-foreground">
                          <tr>
                            <th className="py-2 pr-4 font-medium">Member</th>
                            <th className="py-2 pr-4 font-medium">Organization role</th>
                            <th className="py-2 pr-4 font-medium">Status</th>
                            <th className="py-2 text-right font-medium">Actions</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-border">
                          {members.map((m) => {
                            const isOrgOwner = m.userId === activeOrg.ownerId || m.role?.key === 'OWNER';
                            return (
                              <tr key={m.id}>
                                <td className="py-2.5 pr-4">
                                  <p className="font-medium text-foreground">
                                    {m.user.displayName || m.user.email || m.userId}
                                  </p>
                                  <p className="text-xs text-muted-foreground">
                                    {m.user.email || m.user.phoneNumber || m.userId}
                                  </p>
                                </td>
                                <td className="py-2.5 pr-4">
                                  {caps.canManageRoles && !isOrgOwner && roles.length > 0 ? (
                                    <select
                                      aria-label={`Organization role for ${m.user.displayName || m.userId}`}
                                      value={m.role?.id || m.roleId || ''}
                                      disabled={busy}
                                      onChange={(e) => void handleRoleChange(m, e.target.value)}
                                      className="h-8 rounded-md border border-border bg-background px-2 text-xs text-foreground"
                                    >
                                      {roles
                                        .filter((r) => r.key !== 'OWNER')
                                        .map((r) => (
                                          <option key={r.id} value={r.id}>
                                            {r.name}
                                          </option>
                                        ))}
                                    </select>
                                  ) : (
                                    <span className="text-xs font-medium text-foreground">
                                      {m.role?.name || (isOrgOwner ? 'Owner' : 'Member')}
                                    </span>
                                  )}
                                </td>
                                <td className="py-2.5 pr-4">
                                  <StatusPill
                                    tone={
                                      m.status === 'ACTIVE'
                                        ? 'success'
                                        : m.status === 'SUSPENDED'
                                          ? 'warning'
                                          : 'danger'
                                    }
                                  >
                                    {m.status}
                                  </StatusPill>
                                </td>
                                <td className="py-2.5 text-right">
                                  {!isOrgOwner && (
                                    <div className="inline-flex items-center gap-1.5">
                                      {caps.canSuspendMembers && m.status !== 'REMOVED' && (
                                        <Button
                                          size="sm"
                                          variant="outline"
                                          disabled={busy}
                                          onClick={() => void handleSuspendOrReactivate(m)}
                                        >
                                          {m.status === 'SUSPENDED' ? (
                                            <>
                                              <UserCheck className="mr-1 h-3.5 w-3.5" aria-hidden /> Reactivate
                                            </>
                                          ) : (
                                            <>
                                              <UserX className="mr-1 h-3.5 w-3.5" aria-hidden /> Suspend
                                            </>
                                          )}
                                        </Button>
                                      )}
                                      {caps.canRemoveMembers && m.status !== 'REMOVED' && (
                                        <Button
                                          size="sm"
                                          variant="destructive"
                                          disabled={busy}
                                          onClick={() => void handleRemoveMember(m)}
                                        >
                                          <UserMinus className="mr-1 h-3.5 w-3.5" aria-hidden /> Remove
                                        </Button>
                                      )}
                                    </div>
                                  )}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </section>

                  {roles.length > 0 && (
                    <section className={cn(premiumCard, 'space-y-3 p-5')}>
                      <h3 className="text-sm font-semibold text-foreground">Inherited organization role definitions</h3>
                      <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
                        {roles.map((r) => (
                          <div key={r.id} className="rounded-xl border border-border p-3.5 text-xs">
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-semibold text-foreground">{r.name}</span>
                              <StatusPill tone={r.isSystemRole ? 'neutral' : 'info'}>
                                {r.key}
                              </StatusPill>
                            </div>
                            {r.description && (
                              <p className="mt-1 text-muted-foreground">{r.description}</p>
                            )}
                            <p className="mt-2 font-medium text-muted-foreground">
                              {r.permissions?.length ?? 0} assigned permissions
                            </p>
                          </div>
                        ))}
                      </div>
                    </section>
                  )}
                </div>
              )}

              {tab === 'reconcile' && caps.canUpdate && (
                <section className={cn(premiumCard, 'space-y-4 p-5')}>
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h2 className="text-sm font-semibold text-foreground">
                        Membership &amp; workspace lifecycle reconciliation
                      </h2>
                      <p className="text-xs text-muted-foreground">
                        Audits stale workspace access for inactive org members, workspace owner mismatches,
                        and orphaned approval seats.
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <Button size="sm" variant="outline" disabled={busy} onClick={() => void handlePreviewReconcile()}>
                        Preview reconciliation
                      </Button>
                      <Button size="sm" disabled={busy} onClick={() => void handleApplyReconcile()}>
                        Apply reconciliation
                      </Button>
                    </div>
                  </div>

                  {applyResult && (
                    <div className="flex items-center gap-2 rounded-xl border border-success/30 bg-success/10 px-4 py-2.5 text-xs text-success-ink">
                      <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden />
                      <span>
                        Reconciliation completed: {applyResult.reconciledCount} stale access record(s) reconciled,{' '}
                        {applyResult.repairedSeatCount} pending approval seat(s) repaired.
                      </span>
                    </div>
                  )}

                  {preview && (
                    <div className="space-y-4">
                      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                        <StatCard
                          label="Stale workspace access"
                          value={String(preview.summary.staleCount)}
                          icon={UserX}
                          tone={preview.summary.staleCount > 0 ? 'warning' : 'success'}
                        />
                        <StatCard
                          label="Owner conflicts"
                          value={String(preview.summary.ownerConflictCount)}
                          icon={AlertTriangle}
                          tone={preview.summary.ownerConflictCount > 0 ? 'danger' : 'success'}
                        />
                        <StatCard
                          label="Orphaned approval seats"
                          value={String(preview.summary.orphanedSeatCount)}
                          icon={ShieldAlert}
                          tone={preview.summary.orphanedSeatCount > 0 ? 'warning' : 'success'}
                        />
                        <StatCard
                          label="Admin-owned workspaces"
                          value={String(preview.summary.adminOwnedWorkspaceCount)}
                          icon={Briefcase}
                          tone="info"
                        />
                      </div>

                      {preview.summary.staleCount +
                        preview.summary.ownerConflictCount +
                        preview.summary.orphanedSeatCount ===
                      0 ? (
                        <p className="rounded-xl border border-border bg-muted/30 p-4 text-xs text-muted-foreground">
                          All workspace memberships, ownership bindings, and approval seats are consistent.
                        </p>
                      ) : (
                        <div className="grid gap-3 md:grid-cols-2 text-xs">
                          {preview.staleWorkspaceAccess.length > 0 && (
                            <div className="rounded-xl border border-border p-3.5 space-y-1.5">
                              <p className="font-semibold text-foreground">Stale workspace access</p>
                              {preview.staleWorkspaceAccess.map((item) => {
                                const wsName = orgWorkspaces.find((w) => w.id === item.workspaceId)?.name || item.workspaceId;
                                const memberName = members.find((m) => m.userId === item.userId)?.user.displayName || item.userId;
                                return (
                                  <p key={item.membershipId} className="text-muted-foreground">
                                    <span className="font-medium text-foreground">{wsName}</span> · {memberName}:{' '}
                                    {ORG_STALE_ISSUE_LABEL[item.issue] || item.issue}
                                  </p>
                                );
                              })}
                            </div>
                          )}
                          {preview.ownerConflicts.length > 0 && (
                            <div className="rounded-xl border border-border p-3.5 space-y-1.5">
                              <p className="font-semibold text-foreground">Owner conflicts</p>
                              {preview.ownerConflicts.map((item, idx) => {
                                const wsName = orgWorkspaces.find((w) => w.id === item.workspaceId)?.name || item.workspaceId;
                                const memberName = members.find((m) => m.userId === item.userId)?.user.displayName || item.userId;
                                return (
                                  <p key={`${item.workspaceId}-${item.userId}-${idx}`} className="text-muted-foreground">
                                    <span className="font-medium text-foreground">{wsName}</span> · {memberName} (org status:{' '}
                                    {item.orgMemberStatus})
                                  </p>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      )}
                      {preview.adminOwnedWorkspaces.length > 0 && (
                        <div className="rounded-xl border border-border p-3.5 space-y-1.5 text-xs">
                          <p className="font-semibold text-foreground">Admin-owned workspaces</p>
                          {preview.adminOwnedWorkspaces.map((ws) => (
                            <p key={ws.workspaceId} className="text-muted-foreground">
                              <span className="font-medium text-foreground">{ws.name}</span> · visibility: {ws.visibility || 'ORGANIZATION'}
                            </p>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </section>
              )}
            </>
          )}
        </div>
      )}

      <CreateOrganizationDialog
        isOpen={createOrgOpen}
        onClose={() => setCreateOrgOpen(false)}
        onCreated={async (created) => {
          setNotice(`Organization "${created.name}" created.`);
          setSelectedOrgId(created.id);
          await Promise.all([loadOrganizations(), refreshContext()]);
        }}
      />

      <CreateOrganizationWorkspaceDialog
        organization={activeOrg}
        isOpen={createWsOpen}
        onClose={() => setCreateWsOpen(false)}
        onCreated={async (ws) => {
          setNotice(`Workspace "${ws.name}" created under ${activeOrg?.name}.`);
          await Promise.all([loadSelectedDetails(), refreshContext()]);
        }}
      />

      <TransferOrgOwnershipDialog
        organization={activeOrg}
        members={members}
        isOpen={transferOpen}
        onClose={() => setTransferOpen(false)}
        onTransferred={async () => {
          setNotice('Organization ownership transferred.');
          await Promise.all([loadOrganizations(), loadSelectedDetails(), refreshContext()]);
        }}
      />
    </PremiumPage>
  );
}
