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
} from 'lucide-react';
import { rbacApi, PermissionItem, PermissionScope, WorkspaceRole } from '@/lib/api/rbac.api';
import { WorkspaceMember } from '@/lib/api/workspaces.api';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Input } from '@/components/ui/Input';
import { Dialog } from '@/components/ui/Dialog';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/Card';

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
  const [selectedRoleId, setSelectedRoleId] = useState<string>(roles[0]?.id || '');
  const [expandedModules, setExpandedModules] = useState<Record<string, boolean>>({
    Dashboard: true,
    Tasks: true,
    Projects: true,
    Members: true,
  });
  const [draftConfigs, setDraftConfigs] = useState<
    Record<string, { granted: boolean; scope: PermissionScope }>
  >({});
  const [dirty, setDirty] = useState(false);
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

  const selectedRole = useMemo(
    () => roles.find((r) => r.id === selectedRoleId) || roles[0] || null,
    [roles, selectedRoleId]
  );

  // Sync draft configs when switching selected role
  React.useEffect(() => {
    if (!selectedRole) return;
    const map: Record<string, { granted: boolean; scope: PermissionScope }> = {};
    for (const rp of selectedRole.permissions || []) {
      map[rp.permission.key] = {
        granted: rp.granted !== false && rp.scope !== 'NO_ACCESS',
        scope: rp.scope || 'ALL',
      };
    }
    setDraftConfigs(map);
    setDirty(false);
  }, [selectedRole?.id, roles]);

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

  const togglePermission = (key: string) => {
    if (!canManageRoles || isOwnerRole) return;
    setDraftConfigs((prev) => {
      const cur = prev[key];
      const nextGranted = !(cur?.granted ?? false);
      return {
        ...prev,
        [key]: {
          granted: nextGranted,
          scope: nextGranted ? (cur?.scope && cur.scope !== 'NO_ACCESS' ? cur.scope : 'ALL') : 'NO_ACCESS',
        },
      };
    });
    setDirty(true);
  };

  const changeScope = (key: string, scope: PermissionScope) => {
    if (!canManageRoles || isOwnerRole) return;
    setDraftConfigs((prev) => ({
      ...prev,
      [key]: {
        granted: scope !== 'NO_ACCESS',
        scope,
      },
    }));
    setDirty(true);
  };

  const handleSaveRoleMatrix = async () => {
    if (!selectedRole) return;
    try {
      setSaving(true);
      setErrorMsg(null);
      const permissionConfigs = Object.entries(draftConfigs)
        .filter(([, v]) => v.granted)
        .map(([key, v]) => ({
          key,
          scope: v.scope,
          granted: true,
        }));

      const updated = await rbacApi.updateWorkspaceRole(workspaceId, selectedRole.id, {
        permissionConfigs,
      });
      setSelectedRoleId(updated.id);
      setDirty(false);
      setStatusMsg(`Saved permissions for "${updated.name}".`);
      setTimeout(() => setStatusMsg(null), 3000);
      onRefresh();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to update role permissions');
    } finally {
      setSaving(false);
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
      await rbacApi.assignRoleToMembers(workspaceId, assignRole.id, selectedMemberIds);
      setAssignRole(null);
      setSelectedMemberIds([]);
      onRefresh();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to assign role');
    } finally {
      setSaving(false);
    }
  };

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
            return (
              <button
                key={r.id}
                type="button"
                onClick={() => setSelectedRoleId(r.id)}
                className={`w-full text-left px-3 py-2.5 rounded-xl text-xs transition-colors flex items-center justify-between ${
                  active ? 'bg-primary/10 text-primary font-semibold' : 'hover:bg-surface-hover text-foreground'
                }`}
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 truncate">
                    {r.key === 'OWNER' && <Lock className="w-3 h-3 text-amber-500 shrink-0" />}
                    <span className="truncate">{r.name}</span>
                  </div>
                  <div className="text-[10px] text-muted-foreground">
                    {r.isSystemRole ? 'Default' : 'Custom'} • {r._count?.workspaceMemberships ?? 0} member(s)
                  </div>
                </div>
                <Badge variant="secondary" className="text-[10px]">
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
            <div className="flex items-center gap-2">
              <Shield className="w-4 h-4 text-primary" />
              <CardTitle className="text-base">{selectedRole?.name || 'Select a Role'}</CardTitle>
              {isOwnerRole && <Badge variant="destructive">Protected Owner</Badge>}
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

                  {dirty && (
                    <Button size="sm" onClick={handleSaveRoleMatrix} loading={saving} className="text-xs gap-1">
                      <Save className="w-3.5 h-3.5" />
                      <span>Save Matrix</span>
                    </Button>
                  )}
                </>
              )}
            </div>
          )}
        </CardHeader>

        <CardContent className="p-5 space-y-3">
          {statusMsg && (
            <div className="p-3 rounded-xl bg-success/10 border border-success/20 text-success text-xs">
              {statusMsg}
            </div>
          )}
          {errorMsg && (
            <div className="p-3 rounded-xl bg-destructive/10 border border-destructive/20 text-destructive text-xs">
              {errorMsg}
            </div>
          )}

          {groupedByModule.map(([moduleName, perms]) => {
            const expanded = expandedModules[moduleName] ?? false;
            const enabledCount = perms.filter((p) => draftConfigs[p.key]?.granted).length;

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
                  </span>
                  <span className="text-[11px] font-medium text-muted-foreground">
                    {enabledCount} / {perms.length} enabled
                  </span>
                </button>

                {expanded && (
                  <div className="divide-y divide-border">
                    {perms.map((p) => {
                      const entry = draftConfigs[p.key];
                      const granted = isOwnerRole ? true : entry?.granted ?? false;
                      const scope = isOwnerRole ? 'ALL' : entry?.scope || 'ALL';

                      return (
                        <div
                          key={p.key}
                          className="px-4 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs hover:bg-surface-hover"
                        >
                          <label className="flex items-start gap-2.5 cursor-pointer flex-1">
                            <input
                              type="checkbox"
                              checked={granted}
                              disabled={!canManageRoles || isOwnerRole}
                              onChange={() => togglePermission(p.key)}
                              className="mt-0.5 w-4 h-4 rounded border-border text-primary"
                            />
                            <div>
                              <div className="font-semibold text-foreground">{p.name}</div>
                              <div className="text-[11px] text-muted-foreground">{p.description}</div>
                            </div>
                          </label>

                          <select
                            value={granted ? scope : 'NO_ACCESS'}
                            disabled={!canManageRoles || isOwnerRole || !granted}
                            onChange={(e) => changeScope(p.key, e.target.value as PermissionScope)}
                            className="h-8 px-2.5 text-[11px] rounded-lg border border-border bg-input text-foreground"
                          >
                            {SCOPE_OPTIONS.map((opt) => (
                              <option key={opt.value} value={opt.value}>
                                {opt.label}
                              </option>
                            ))}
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
        description="Select workspace members to assign this role."
      >
        <form onSubmit={handleBulkAssign} className="p-6 space-y-4">
          <div className="max-h-64 overflow-y-auto divide-y divide-border border border-border rounded-xl">
            {members
              .filter((m) => m.status === 'ACTIVE' && (typeof m.role === 'object' ? m.role.key !== 'OWNER' : m.role !== 'OWNER'))
              .map((m) => (
                <label
                  key={m.id}
                  className="flex items-center justify-between px-3 py-2 text-xs hover:bg-surface-hover cursor-pointer"
                >
                  <div>
                    <div className="font-semibold text-foreground">{m.user.displayName || m.user.phoneNumber}</div>
                    <div className="text-[11px] text-muted-foreground">{m.user.email || m.user.phoneNumber}</div>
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
              ))}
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
