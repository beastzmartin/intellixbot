'use client';

import React, { useState, useMemo } from 'react';
import {
  Shield,
  Plus,
  Copy,
  RotateCcw,
  Trash2,
  ChevronDown,
  ChevronRight,
  Save,
  Users,
  Lock,
  Search,
  Eye,
  AlertTriangle,
  Undo2,
} from 'lucide-react';
import { rbacApi, PermissionItem, PermissionScope, WorkspaceRole } from '@/lib/api/rbac.api';
import { WorkspaceMember } from '@/lib/api/workspaces.api';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Input } from '@/components/ui/Input';
import { Dialog } from '@/components/ui/Dialog';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/Card';
import {
  canDelegatePermissionAtScope,
  diffRoleDraftConfigs,
  explainPermissionSource,
  filterPermissionGroups,
  isOwnerOnlyPermissionKey,
  type MatrixScope,
  type RoleDraftEntry,
} from '@/lib/people/role-matrix-helpers';

interface RolesPermissionsPanelProps {
  workspaceId: string;
  roles: WorkspaceRole[];
  permissions: PermissionItem[];
  members: WorkspaceMember[];
  canManageRoles: boolean;
  onRefresh: () => void;
}

const SCOPE_OPTIONS: Array<{ value: PermissionScope; label: string }> = [
  { value: 'NO_ACCESS', label: 'No access' },
  { value: 'OWN', label: 'Own records' },
  { value: 'ASSIGNED', label: 'Assigned' },
  { value: 'TEAM', label: 'Team' },
  { value: 'DEPARTMENT', label: 'Department' },
  { value: 'SELECTED_PROJECTS', label: 'Selected projects' },
  { value: 'ALL', label: 'All workspace' },
];

export function RolesPermissionsPanel({
  workspaceId,
  roles,
  permissions,
  members,
  canManageRoles,
  onRefresh,
}: RolesPermissionsPanelProps) {
  const { activeWorkspace, activePermissionMatrix } = useWorkspace();
  const isActorOwner = Boolean(activeWorkspace?.isOwner || activePermissionMatrix?.isOwner);

  const [selectedRoleId, setSelectedRoleId] = useState<string>(roles[0]?.id || '');
  const [expandedModules, setExpandedModules] = useState<Record<string, boolean>>({
    Dashboard: true,
    Tasks: true,
    Projects: true,
    Members: true,
  });
  const [searchQuery, setSearchQuery] = useState('');
  const [filterMode, setFilterMode] = useState<'all' | 'granted' | 'changed'>('all');

  const [savedConfigs, setSavedConfigs] = useState<Record<string, RoleDraftEntry>>({});
  const [draftConfigs, setDraftConfigs] = useState<Record<string, RoleDraftEntry>>({});
  const [pendingSwitchRoleId, setPendingSwitchRoleId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Create / Duplicate modal
  const [createOpen, setCreateOpen] = useState(false);
  const [duplicateSourceId, setDuplicateSourceId] = useState<string | null>(null);
  const [newRoleName, setNewRoleName] = useState('');
  const [newRoleDesc, setNewRoleDesc] = useState('');

  // Rename modal
  const [renameRole, setRenameRole] = useState<WorkspaceRole | null>(null);
  const [renameValue, setRenameValue] = useState('');

  // Bulk assign modal
  const [assignRole, setAssignRole] = useState<WorkspaceRole | null>(null);
  const [selectedMemberIds, setSelectedMemberIds] = useState<string[]>([]);

  // Admin-only effective access explanation modal
  const [inspectOpen, setInspectOpen] = useState(false);
  const [inspectMemberId, setInspectMemberId] = useState<string>('');
  const [inspectSearch, setInspectSearch] = useState('');
  const [inspectLoading, setInspectLoading] = useState(false);
  const [inspectError, setInspectError] = useState<string | null>(null);
  const [inspectData, setInspectData] = useState<
    Awaited<ReturnType<typeof rbacApi.getMemberEffectivePermissions>> | null
  >(null);

  const selectedRole = useMemo(
    () => roles.find((r) => r.id === selectedRoleId) || roles[0] || null,
    [roles, selectedRoleId]
  );

  // Sync saved + draft configs when switching selected role or refreshing roles
  React.useEffect(() => {
    if (!selectedRole) return;
    const map: Record<string, RoleDraftEntry> = {};
    for (const rp of selectedRole.permissions || []) {
      map[rp.permission.key] = {
        granted: rp.granted !== false && rp.scope !== 'NO_ACCESS',
        scope: (rp.scope || 'ALL') as MatrixScope,
      };
    }
    setSavedConfigs(map);
    setDraftConfigs(map);
  }, [selectedRole?.id, roles]);

  const diffMap = useMemo(
    () => diffRoleDraftConfigs(savedConfigs, draftConfigs),
    [savedConfigs, draftConfigs],
  );
  const diffCount = useMemo(() => Object.keys(diffMap).length, [diffMap]);
  const dirty = diffCount > 0;

  const groupedByModule = useMemo(() => {
    const groups: Record<string, PermissionItem[]> = {};
    for (const p of permissions) {
      const mod = p.module || p.category || 'General';
      if (!groups[mod]) groups[mod] = [];
      groups[mod].push(p);
    }
    return Object.entries(groups).sort(([a], [b]) => a.localeCompare(b));
  }, [permissions]);

  const isOwnerRole = selectedRole?.key === 'OWNER';

  const visibleGroups = useMemo(
    () =>
      filterPermissionGroups({
        groups: groupedByModule,
        searchQuery,
        filterMode,
        draftConfigs,
        diffMap,
        isOwnerRole,
      }),
    [groupedByModule, searchQuery, filterMode, draftConfigs, diffMap, isOwnerRole],
  );

  const assignedMembers = useMemo(() => {
    if (!selectedRole) return [];
    return members.filter((m) => {
      const mRoleId = typeof m.role === 'object' ? m.role?.id : m.roleId;
      const mRoleKey = typeof m.role === 'object' ? m.role?.key : m.role;
      return mRoleId === selectedRole.id || (!mRoleId && mRoleKey === selectedRole.key);
    });
  }, [members, selectedRole]);

  const activeAssignedCount = useMemo(
    () =>
      selectedRole?._count?.workspaceMemberships ??
      assignedMembers.filter((m) => m.status === 'ACTIVE').length,
    [selectedRole, assignedMembers],
  );

  const selectRole = (roleId: string) => {
    if (roleId === selectedRole?.id) return;
    if (dirty) {
      setPendingSwitchRoleId(roleId);
      return;
    }
    setSelectedRoleId(roleId);
    setErrorMsg(null);
  };

  const confirmDiscardAndSwitch = () => {
    if (!pendingSwitchRoleId) return;
    setDraftConfigs(savedConfigs);
    setSelectedRoleId(pendingSwitchRoleId);
    setPendingSwitchRoleId(null);
    setErrorMsg(null);
  };

  const discardDraftChanges = () => {
    setDraftConfigs(savedConfigs);
    setErrorMsg(null);
  };

  const togglePermission = (key: string) => {
    if (!canManageRoles || isOwnerRole) return;
    setDraftConfigs((prev) => {
      const cur = prev[key];
      const nextGranted = !(cur?.granted ?? false);
      if (nextGranted) {
        const defaultScope: MatrixScope =
          cur?.scope && cur.scope !== 'NO_ACCESS' ? cur.scope : 'ALL';
        const ceiling = canDelegatePermissionAtScope({
          permissionKey: key,
          requestedScope: defaultScope,
          isOwner: isActorOwner,
          actorPermissions: activePermissionMatrix?.permissions,
        });
        const chosenScope: MatrixScope = ceiling.allowed
          ? defaultScope
          : ceiling.actorScope || 'NO_ACCESS';
        if (chosenScope === 'NO_ACCESS') {
          setErrorMsg(ceiling.reason || 'Exceeds your delegation ceiling.');
          return prev;
        }
        setErrorMsg(null);
        return { ...prev, [key]: { granted: true, scope: chosenScope } };
      }
      setErrorMsg(null);
      return { ...prev, [key]: { granted: false, scope: 'NO_ACCESS' } };
    });
  };

  const changeScope = (key: string, scope: PermissionScope) => {
    if (!canManageRoles || isOwnerRole) return;
    const ceiling = canDelegatePermissionAtScope({
      permissionKey: key,
      requestedScope: scope as MatrixScope,
      isOwner: isActorOwner,
      actorPermissions: activePermissionMatrix?.permissions,
    });
    if (!ceiling.allowed) {
      setErrorMsg(ceiling.reason || 'Cannot grant beyond your own scope ceiling.');
      return;
    }
    setErrorMsg(null);
    setDraftConfigs((prev) => ({
      ...prev,
      [key]: {
        granted: scope !== 'NO_ACCESS',
        scope: scope as MatrixScope,
      },
    }));
  };

  const handleSaveRoleMatrix = async () => {
    if (!selectedRole) return;
    try {
      setSaving(true);
      setErrorMsg(null);
      const permissionConfigs = Object.entries(draftConfigs)
        .filter(([, v]) => v.granted && v.scope !== 'NO_ACCESS')
        .map(([key, v]) => ({
          key,
          scope: v.scope as PermissionScope,
          granted: true,
        }));

      const updated = await rbacApi.updateWorkspaceRole(workspaceId, selectedRole.id, {
        permissionConfigs,
      });
      setSelectedRoleId(updated.id);
      setStatusMsg(
        `Saved ${permissionConfigs.length} permissions for "${updated.name}" (applies to ${activeAssignedCount} member(s)).`,
      );
      setTimeout(() => setStatusMsg(null), 4000);
      onRefresh();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to update role permissions');
    } finally {
      setSaving(false);
    }
  };

  const handleLoadMemberInspection = async (memberId: string) => {
    if (!canManageRoles || !memberId) return;
    setInspectMemberId(memberId);
    setInspectLoading(true);
    setInspectError(null);
    try {
      const res = await rbacApi.getMemberEffectivePermissions(workspaceId, memberId);
      setInspectData(res);
    } catch (err: any) {
      setInspectData(null);
      setInspectError(err?.message || 'Unable to load effective permissions explanation.');
    } finally {
      setInspectLoading(false);
    }
  };

  const openInspector = () => {
    if (!canManageRoles) return;
    const candidate =
      assignedMembers.find((m) => m.status === 'ACTIVE') ||
      members.find((m) => m.status === 'ACTIVE');
    setInspectOpen(true);
    setInspectSearch('');
    if (candidate) {
      void handleLoadMemberInspection(candidate.id);
    } else {
      setInspectData(null);
    }
  };

  const handleCreateOrDuplicate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newRoleName.trim()) return;
    try {
      setSaving(true);
      setErrorMsg(null);
      let created: WorkspaceRole;
      if (duplicateSourceId) {
        created = await rbacApi.duplicateWorkspaceRole(workspaceId, duplicateSourceId, {
          name: newRoleName.trim(),
          description: newRoleDesc.trim() || undefined,
        });
      } else {
        created = await rbacApi.createWorkspaceRole(workspaceId, {
          name: newRoleName.trim(),
          description: newRoleDesc.trim() || undefined,
          permissionConfigs: [{ key: 'workspace.read', scope: 'ALL', granted: true }],
        });
      }
      setCreateOpen(false);
      setDuplicateSourceId(null);
      setNewRoleName('');
      setNewRoleDesc('');
      setSelectedRoleId(created.id);
      onRefresh();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to save custom role');
    } finally {
      setSaving(false);
    }
  };

  const handleResetDefault = async (role: WorkspaceRole) => {
    try {
      setSaving(true);
      setErrorMsg(null);
      await rbacApi.resetWorkspaceRole(workspaceId, role.id);
      setStatusMsg(`Reset "${role.name}" to default permissions.`);
      setTimeout(() => setStatusMsg(null), 3000);
      onRefresh();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Reset is available on customized system roles.');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteRole = async (role: WorkspaceRole) => {
    try {
      await rbacApi.deleteWorkspaceRole(workspaceId, role.id);
      setSelectedRoleId(roles[0]?.id || '');
      onRefresh();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Cannot delete this role.');
    }
  };

  const handleRenameRole = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!renameRole || !renameValue.trim()) return;
    try {
      setSaving(true);
      await rbacApi.updateWorkspaceRole(workspaceId, renameRole.id, { name: renameValue.trim() });
      setRenameRole(null);
      onRefresh();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to rename role');
    } finally {
      setSaving(false);
    }
  };

  const handleBulkAssign = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!assignRole || selectedMemberIds.length === 0) return;
    try {
      setSaving(true);
      const res = await rbacApi.assignRoleToMembers(workspaceId, assignRole.id, selectedMemberIds);
      setAssignRole(null);
      setSelectedMemberIds([]);
      setStatusMsg(`Updated role assignment for ${res.updatedCount} member(s).`);
      setTimeout(() => setStatusMsg(null), 3000);
      onRefresh();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to assign role');
    } finally {
      setSaving(false);
    }
  };

  const inspectRows = useMemo(() => {
    if (!inspectData?.effective?.permissions) return [];
    const q = inspectSearch.trim().toLowerCase();
    const permMeta = new Map(permissions.map((p) => [p.key, p]));
    return Object.entries(inspectData.effective.permissions)
      .filter(([key, val]) => val?.granted || val?.source === 'OVERRIDE_DENY' || val?.source === 'MODULE_DISABLED')
      .filter(([key]) => {
        if (!q) return true;
        const meta = permMeta.get(key);
        return (
          key.toLowerCase().includes(q) ||
          (meta?.name || '').toLowerCase().includes(q) ||
          (meta?.module || '').toLowerCase().includes(q)
        );
      })
      .sort(([a], [b]) => a.localeCompare(b));
  }, [inspectData, inspectSearch, permissions]);

  return (
    <div className="grid grid-cols-1 lg:grid-cols-4 gap-6">
      {/* Left: Role List */}
      <Card className="lg:col-span-1 h-fit">
        <CardHeader className="p-4 border-b border-border flex flex-row items-center justify-between">
          <div>
            <CardTitle className="text-sm">Workspace Roles</CardTitle>
            <CardDescription className="text-[11px]">System & custom roles</CardDescription>
          </div>
          {canManageRoles && (
            <Button
              size="sm"
              variant="secondary"
              onClick={() => {
                setDuplicateSourceId(null);
                setNewRoleName('');
                setNewRoleDesc('');
                setCreateOpen(true);
              }}
              className="h-7 px-2 text-xs gap-1"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>New</span>
            </Button>
          )}
        </CardHeader>
        <CardContent className="p-2 space-y-1">
          {roles.map((r) => {
            const active = selectedRole?.id === r.id;
            const isCustomizedSystem = Boolean(r.isSystemRole && r.workspaceId);
            const count = r._count?.workspaceMemberships ?? 0;
            return (
              <button
                key={r.id}
                type="button"
                onClick={() => selectRole(r.id)}
                className={`w-full text-left px-3 py-2.5 rounded-xl text-xs transition-colors flex items-center justify-between ${
                  active ? 'bg-primary/10 text-primary font-semibold' : 'hover:bg-surface-hover text-foreground'
                }`}
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 truncate">
                    {r.key === 'OWNER' && <Lock className="w-3 h-3 text-warning-ink shrink-0" />}
                    <span className="truncate">{r.name}</span>
                  </div>
                  <div className="text-[10px] text-muted-foreground">
                    {isCustomizedSystem ? 'Workspace Override' : r.isSystemRole ? 'System Default' : 'Custom'} • {count} member(s)
                  </div>
                </div>
                <Badge variant={isCustomizedSystem ? 'warning' : 'secondary'} className="text-[10px] shrink-0">
                  {r.key}
                </Badge>
              </button>
            );
          })}
        </CardContent>
      </Card>

      {/* Right: Permission Matrix */}
      <Card className="lg:col-span-3">
        <CardHeader className="p-5 border-b border-border flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <Shield className="w-4 h-4 text-primary" />
              <CardTitle className="text-base">{selectedRole?.name || 'Select a Role'}</CardTitle>
              {isOwnerRole && <Badge variant="destructive">Protected Owner</Badge>}
              {selectedRole && !isOwnerRole && selectedRole.isSystemRole && selectedRole.workspaceId && (
                <Badge variant="warning">Customized System Role</Badge>
              )}
              {selectedRole && !isOwnerRole && selectedRole.isSystemRole && !selectedRole.workspaceId && (
                <Badge variant="secondary">Inherited System Default</Badge>
              )}
              {selectedRole && !selectedRole.isSystemRole && (
                <Badge variant="default">Custom Role</Badge>
              )}
              {selectedRole && (
                <Badge variant="outline" className="text-[11px]">
                  {activeAssignedCount} assigned member(s)
                </Badge>
              )}
            </div>
            <CardDescription className="text-xs mt-0.5">
              {selectedRole?.description || 'Configure module actions and data visibility scopes.'}
            </CardDescription>
          </div>

          {selectedRole && canManageRoles && (
            <div className="flex flex-wrap items-center gap-2">
              <Button
                size="sm"
                variant="secondary"
                onClick={openInspector}
                className="text-xs gap-1"
              >
                <Eye className="w-3.5 h-3.5" />
                <span>Inspect Effective Access</span>
              </Button>

              <Button
                size="sm"
                variant="secondary"
                onClick={() => {
                  setDuplicateSourceId(selectedRole.id);
                  setNewRoleName(`${selectedRole.name} Copy`);
                  setNewRoleDesc('');
                  setCreateOpen(true);
                }}
                className="text-xs gap-1"
              >
                <Copy className="w-3.5 h-3.5" />
                <span>Duplicate</span>
              </Button>

              {!isOwnerRole && (
                <>
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => {
                      setAssignRole(selectedRole);
                      setSelectedMemberIds([]);
                    }}
                    className="text-xs gap-1"
                  >
                    <Users className="w-3.5 h-3.5" />
                    <span>Assign Members</span>
                  </Button>

                  {!selectedRole.isSystemRole && (
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => {
                        setRenameRole(selectedRole);
                        setRenameValue(selectedRole.name);
                      }}
                      className="text-xs"
                    >
                      Rename
                    </Button>
                  )}

                  {selectedRole.isSystemRole && selectedRole.workspaceId && (
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => handleResetDefault(selectedRole)}
                      className="text-xs gap-1"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>Reset Default</span>
                    </Button>
                  )}

                  {!selectedRole.isSystemRole && (
                    <Button
                      size="sm"
                      variant="destructive"
                      onClick={() => handleDeleteRole(selectedRole)}
                      className="text-xs gap-1"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </Button>
                  )}
                </>
              )}
            </div>
          )}
        </CardHeader>

        <CardContent className="p-5 space-y-4">
          {statusMsg && (
            <div className="p-3 rounded-xl bg-success/10 border border-success/25 text-success-ink text-xs font-medium">
              {statusMsg}
            </div>
          )}
          {errorMsg && (
            <div className="p-3 rounded-xl bg-destructive/10 border border-destructive/25 text-destructive-ink text-xs font-medium">
              {errorMsg}
            </div>
          )}

          {dirty && !isOwnerRole && canManageRoles && (
            <div className="p-3 rounded-xl bg-warning/10 border border-warning/30 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-start gap-2 text-xs text-warning-ink">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden />
                <div>
                  <span className="font-semibold">
                    {diffCount} unsaved permission change(s)
                  </span>
                  <span className="block text-[11px] opacity-90">
                    {selectedRole?.isSystemRole && !selectedRole?.workspaceId
                      ? `Saving clones "${selectedRole.name}" into a workspace override and updates ${activeAssignedCount} active member(s).`
                      : `Saving immediately updates effective access for ${activeAssignedCount} active member(s).`}
                  </span>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <Button size="sm" variant="secondary" onClick={discardDraftChanges} className="text-xs gap-1">
                  <Undo2 className="w-3.5 h-3.5" />
                  <span>Discard</span>
                </Button>
                <Button size="sm" onClick={handleSaveRoleMatrix} loading={saving} className="text-xs gap-1">
                  <Save className="w-3.5 h-3.5" />
                  <span>Save Matrix ({diffCount})</span>
                </Button>
              </div>
            </div>
          )}

          {!isActorOwner && canManageRoles && !isOwnerRole && (
            <div className="px-3 py-2 rounded-xl bg-muted/50 border border-border text-[11px] text-muted-foreground">
              Delegation ceiling active: you can grant only permissions and visibility scopes up to your own effective level.
            </div>
          )}

          {/* Search & filter controls */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex h-9 min-w-[200px] flex-1 items-center gap-2 rounded-xl border border-border bg-input px-3">
              <Search className="w-4 h-4 shrink-0 text-muted-foreground" aria-hidden />
              <input
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search permissions, keys, or modules..."
                aria-label="Search permissions, keys, or modules"
                className="w-full min-w-0 bg-transparent text-xs text-foreground placeholder:text-muted-foreground outline-none"
              />
            </div>
            <div className="flex items-center gap-1 rounded-xl border border-border p-1 bg-muted/30 text-[11px]">
              {(
                [
                  { id: 'all', label: 'All' },
                  { id: 'granted', label: 'Granted' },
                  { id: 'changed', label: `Changed (${diffCount})` },
                ] as const
              ).map((pill) => (
                <button
                  key={pill.id}
                  type="button"
                  onClick={() => setFilterMode(pill.id)}
                  className={`px-2.5 py-1 rounded-lg font-medium transition-colors ${
                    filterMode === pill.id
                      ? 'bg-primary text-primary-foreground'
                      : 'text-muted-foreground hover:text-foreground'
                  }`}
                >
                  {pill.label}
                </button>
              ))}
            </div>
            <div className="flex items-center gap-1">
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={() =>
                  setExpandedModules(
                    Object.fromEntries(groupedByModule.map(([m]) => [m, true])),
                  )
                }
                className="h-8 text-[11px]"
              >
                Expand all
              </Button>
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={() => setExpandedModules({})}
                className="h-8 text-[11px]"
              >
                Collapse
              </Button>
            </div>
          </div>

          {visibleGroups.length === 0 && (
            <div className="py-8 text-center text-xs text-muted-foreground border border-dashed border-border rounded-xl">
              No permissions match the current search or filter.
            </div>
          )}

          {visibleGroups.map(([moduleName, perms]) => {
            const expanded =
              searchQuery.trim().length > 0 ||
              filterMode === 'changed' ||
              (expandedModules[moduleName] ?? false);
            const enabledCount = perms.filter((p) =>
              isOwnerRole ? true : draftConfigs[p.key]?.granted && draftConfigs[p.key]?.scope !== 'NO_ACCESS',
            ).length;
            const modChanges = perms.filter((p) => Boolean(diffMap[p.key])).length;

            return (
              <div key={moduleName} className="border border-border rounded-xl overflow-hidden">
                <button
                  type="button"
                  onClick={() =>
                    setExpandedModules((prev) => ({ ...prev, [moduleName]: !expanded }))
                  }
                  className="w-full px-4 py-2.5 bg-muted/40 hover:bg-muted/70 flex items-center justify-between text-xs font-bold text-foreground"
                >
                  <span className="flex items-center gap-2">
                    {expanded ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
                    <span>{moduleName}</span>
                    {modChanges > 0 && (
                      <Badge variant="warning" className="text-[10px]">
                        {modChanges} changed
                      </Badge>
                    )}
                  </span>
                  <span className="text-[11px] font-medium text-muted-foreground">
                    {enabledCount} / {perms.length} enabled
                  </span>
                </button>

                {expanded && (
                  <div className="divide-y divide-border">
                    {perms.map((p) => {
                      const entry = draftConfigs[p.key];
                      const granted = isOwnerRole
                        ? true
                        : Boolean(entry?.granted && entry.scope !== 'NO_ACCESS');
                      const scope = isOwnerRole ? 'ALL' : entry?.scope || 'ALL';
                      const diff = diffMap[p.key];
                      const ownerOnly = isOwnerOnlyPermissionKey(p.key);
                      const grantCheck = canDelegatePermissionAtScope({
                        permissionKey: p.key,
                        requestedScope: granted ? (scope as MatrixScope) : 'OWN',
                        isOwner: isActorOwner,
                        actorPermissions: activePermissionMatrix?.permissions,
                      });
                      const blockedByCeiling = !isActorOwner && !grantCheck.allowed && !granted;

                      return (
                        <div
                          key={p.key}
                          className={`px-4 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs hover:bg-surface-hover ${
                            diff ? 'bg-warning/10 border-l-2 border-l-warning' : ''
                          }`}
                        >
                          <label className="flex items-start gap-2.5 cursor-pointer flex-1">
                            <input
                              type="checkbox"
                              checked={granted}
                              disabled={!canManageRoles || isOwnerRole || ownerOnly || blockedByCeiling}
                              onChange={() => togglePermission(p.key)}
                              className="mt-0.5 w-4 h-4 rounded border-border text-primary"
                            />
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="font-semibold text-foreground">{p.name}</span>
                                <code className="text-[10px] text-muted-foreground bg-muted px-1.5 py-0.5 rounded">
                                  {p.key}
                                </code>
                                {ownerOnly && (
                                  <Badge variant="outline" className="text-[10px]">
                                    Owner only
                                  </Badge>
                                )}
                                {blockedByCeiling && !ownerOnly && (
                                  <Badge variant="outline" className="text-[10px] text-warning-ink border-warning/40">
                                    Exceeds ceiling
                                  </Badge>
                                )}
                                {diff?.kind === 'added' && (
                                  <Badge variant="success" className="text-[10px]">
                                    Pending grant
                                  </Badge>
                                )}
                                {diff?.kind === 'removed' && (
                                  <Badge variant="destructive" className="text-[10px]">
                                    Pending removal
                                  </Badge>
                                )}
                                {diff?.kind === 'scope_changed' && (
                                  <Badge variant="warning" className="text-[10px]">
                                    {diff.previous.scope} → {diff.next.scope}
                                  </Badge>
                                )}
                              </div>
                              {p.description && (
                                <div className="text-[11px] text-muted-foreground mt-0.5">{p.description}</div>
                              )}
                            </div>
                          </label>

                          <select
                            aria-label={`${p.name} scope`}
                            value={granted ? scope : 'NO_ACCESS'}
                            disabled={!canManageRoles || isOwnerRole || ownerOnly || !granted}
                            onChange={(e) => changeScope(p.key, e.target.value as PermissionScope)}
                            className="h-8 px-2.5 text-[11px] rounded-lg border border-border bg-input text-foreground shrink-0"
                          >
                            {SCOPE_OPTIONS.map((opt) => {
                              const optAllowed = canDelegatePermissionAtScope({
                                permissionKey: p.key,
                                requestedScope: opt.value as MatrixScope,
                                isOwner: isActorOwner,
                                actorPermissions: activePermissionMatrix?.permissions,
                              }).allowed;
                              return (
                                <option
                                  key={opt.value}
                                  value={opt.value}
                                  disabled={!optAllowed && opt.value !== scope}
                                >
                                  {opt.label}
                                  {!optAllowed ? ' (beyond ceiling)' : ''}
                                </option>
                              );
                            })}
                          </select>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </CardContent>
      </Card>

      {/* Unsaved Role-Switch Guard Dialog */}
      <Dialog
        isOpen={Boolean(pendingSwitchRoleId)}
        onClose={() => setPendingSwitchRoleId(null)}
        title="Unsaved permission changes"
        description={`You have ${diffCount} unsaved permission change(s) on "${selectedRole?.name || ''}".`}
      >
        <div className="p-6 space-y-4">
          <p className="text-xs text-muted-foreground">
            Save your changes before switching roles, or discard the draft edits.
          </p>
          <div className="flex justify-end gap-2 pt-2 border-t border-border">
            <Button type="button" variant="secondary" size="sm" onClick={() => setPendingSwitchRoleId(null)}>
              Stay on role
            </Button>
            <Button type="button" variant="destructive" size="sm" onClick={confirmDiscardAndSwitch}>
              Discard & switch
            </Button>
          </div>
        </div>
      </Dialog>

      {/* Admin-Only Effective Access Explanation Dialog */}
      {canManageRoles && (
        <Dialog
          isOpen={inspectOpen}
          onClose={() => setInspectOpen(false)}
          title="Effective Access Explanation"
          description="Inspect why a workspace member holds or lacks effective permissions across roles, organization inheritance, overrides, and modules."
        >
          <div className="p-6 space-y-4">
            <div className="flex flex-col sm:flex-row gap-2">
              <select
                aria-label="Select member to inspect"
                value={inspectMemberId}
                onChange={(e) => void handleLoadMemberInspection(e.target.value)}
                className="h-9 flex-1 rounded-xl border border-border bg-input px-3 text-xs text-foreground"
              >
                {members
                  .filter((m) => m.status === 'ACTIVE')
                  .map((m) => {
                    const rName = typeof m.role === 'object' ? m.role?.name : m.role;
                    return (
                      <option key={m.id} value={m.id}>
                        {m.user.displayName || m.user.phoneNumber || m.user.email} — {rName} ({m.memberType || 'EMPLOYEE'})
                      </option>
                    );
                  })}
              </select>
              <input
                value={inspectSearch}
                onChange={(e) => setInspectSearch(e.target.value)}
                placeholder="Filter permissions..."
                className="h-9 rounded-xl border border-border bg-input px-3 text-xs text-foreground outline-none sm:w-52"
              />
            </div>

            {inspectError && (
              <div className="p-3 rounded-xl bg-destructive/10 border border-destructive/25 text-destructive-ink text-xs">
                {inspectError}
              </div>
            )}

            {inspectLoading ? (
              <div className="py-8 text-center text-xs text-muted-foreground">
                Resolving effective permissions...
              </div>
            ) : inspectData ? (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                  <span>Role: <strong className="text-foreground">{inspectData.role?.name || 'None'}</strong></span>
                  <span>•</span>
                  <span>Overrides: <strong className="text-foreground">{inspectData.overrides?.length || 0}</strong></span>
                  {inspectData.effective?.isOwner && <Badge variant="destructive">Workspace Owner</Badge>}
                </div>
                <div className="max-h-72 overflow-y-auto divide-y divide-border rounded-xl border border-border">
                  {inspectRows.map(([key, entry]) => {
                    const meta = explainPermissionSource(entry.source);
                    return (
                      <div key={key} className="px-3 py-2 flex items-center justify-between gap-2 text-xs">
                        <div className="min-w-0">
                          <div className="font-mono text-[11px] text-foreground truncate">{key}</div>
                          <div
                            className={`text-[10px] ${
                              meta.tone === 'blocked'
                                ? 'text-destructive-ink'
                                : meta.tone === 'override'
                                  ? 'text-warning-ink'
                                  : 'text-muted-foreground'
                            }`}
                          >
                            {meta.label}
                          </div>
                        </div>
                        <Badge
                          variant={
                            meta.tone === 'blocked'
                              ? 'destructive'
                              : meta.tone === 'override'
                                ? 'warning'
                                : 'secondary'
                          }
                          className="text-[10px] shrink-0"
                        >
                          {entry.granted ? entry.scope : 'DENIED'}
                        </Badge>
                      </div>
                    );
                  })}
                  {inspectRows.length === 0 && (
                    <div className="px-3 py-6 text-center text-xs text-muted-foreground">
                      No matching effective permissions.
                    </div>
                  )}
                </div>
              </div>
            ) : null}
          </div>
        </Dialog>
      )}

      {/* Create / Duplicate Role Dialog */}
      <Dialog
        isOpen={createOpen}
        onClose={() => setCreateOpen(false)}
        title={duplicateSourceId ? 'Duplicate Role' : 'Create Custom Role'}
        description="Define a custom workspace role with granular module permissions."
      >
        <form onSubmit={handleCreateOrDuplicate} className="p-6 space-y-4">
          <Input
            label="Role Name"
            value={newRoleName}
            onChange={(e) => setNewRoleName(e.target.value)}
            placeholder="e.g. HR Manager, Team Leader, External Collaborator"
            required
          />
          <Input
            label="Description"
            value={newRoleDesc}
            onChange={(e) => setNewRoleDesc(e.target.value)}
            placeholder="Responsibilities and access scope"
          />
          <div className="flex justify-end gap-2 pt-3 border-t border-border">
            <Button type="button" variant="secondary" size="sm" onClick={() => setCreateOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" size="sm" loading={saving}>
              {duplicateSourceId ? 'Duplicate Role' : 'Create Role'}
            </Button>
          </div>
        </form>
      </Dialog>

      {/* Rename Role Dialog */}
      <Dialog
        isOpen={!!renameRole}
        onClose={() => setRenameRole(null)}
        title="Rename Custom Role"
      >
        <form onSubmit={handleRenameRole} className="p-6 space-y-4">
          <Input
            label="New Role Name"
            value={renameValue}
            onChange={(e) => setRenameValue(e.target.value)}
            required
          />
          <div className="flex justify-end gap-2 pt-3 border-t border-border">
            <Button type="button" variant="secondary" size="sm" onClick={() => setRenameRole(null)}>
              Cancel
            </Button>
            <Button type="submit" size="sm" loading={saving}>
              Save Name
            </Button>
          </div>
        </form>
      </Dialog>

      {/* Assign Role to Multiple Members Dialog */}
      <Dialog
        isOpen={!!assignRole}
        onClose={() => setAssignRole(null)}
        title={`Assign "${assignRole?.name}" to Members`}
        description="Select active members to receive this role and sync their effective workspace permissions."
      >
        <form onSubmit={handleBulkAssign} className="p-6 space-y-4">
          <div className="text-[11px] text-muted-foreground">
            Selected members will immediately inherit &ldquo;{assignRole?.name}&rdquo; permissions ({selectedMemberIds.length} selected).
          </div>
          <div className="max-h-64 overflow-y-auto divide-y divide-border border border-border rounded-xl">
            {members
              .filter((m) => m.status === 'ACTIVE' && (typeof m.role === 'object' ? m.role.key !== 'OWNER' : m.role !== 'OWNER'))
              .map((m) => {
                const currentRoleName = typeof m.role === 'object' ? m.role.name : m.role;
                return (
                  <label
                    key={m.id}
                    className="flex items-center justify-between px-3 py-2 text-xs hover:bg-surface-hover cursor-pointer"
                  >
                    <div>
                      <div className="font-semibold text-foreground">{m.user.displayName || m.user.phoneNumber}</div>
                      <div className="text-[11px] text-muted-foreground">
                        {m.user.email || m.user.phoneNumber} • Current: {currentRoleName}
                      </div>
                    </div>
                    <input
                      type="checkbox"
                      checked={selectedMemberIds.includes(m.id)}
                      onChange={(e) =>
                        setSelectedMemberIds((prev) =>
                          e.target.checked ? [...prev, m.id] : prev.filter((id) => id !== m.id)
                        )
                      }
                    />
                  </label>
                );
              })}
          </div>
          <div className="flex justify-end gap-2 pt-3 border-t border-border">
            <Button type="button" variant="secondary" size="sm" onClick={() => setAssignRole(null)}>
              Cancel
            </Button>
            <Button type="submit" size="sm" loading={saving} disabled={selectedMemberIds.length === 0}>
              Assign ({selectedMemberIds.length})
            </Button>
          </div>
        </form>
      </Dialog>
    </div>
  );
}
