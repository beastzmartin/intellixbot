'use client';

import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Building2,
  Check,
  Loader2,
  Search,
  Trash2,
  UserPlus,
  Users,
} from 'lucide-react';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/Dialog';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import {
  projectsApi,
  Project,
  ProjectDepartmentLink,
  ProjectMember,
  ProjectRole,
} from '@/lib/api/projects.api';
import { workspacesApi, WorkspaceMember } from '@/lib/api/workspaces.api';
import { cn } from '@/lib/utils';

const ASSIGNABLE_ROLES: Array<{ value: ProjectRole; label: string }> = [
  { value: 'MANAGER', label: 'Manager' },
  { value: 'TEAM_LEAD', label: 'Team lead' },
  { value: 'MEMBER', label: 'Member' },
  { value: 'VIEWER', label: 'Viewer' },
];

interface WorkspaceDepartmentOption {
  id: string;
  name: string;
  code?: string | null;
  color?: string | null;
  _count?: { members?: number };
}

interface ManageProjectMembersModalProps {
  isOpen: boolean;
  onClose: () => void;
  project: Project | null;
  workspaceId: string;
  workspaceMembers?: WorkspaceMember[];
  canManage?: boolean;
  onUpdated?: () => void;
}

export function ManageProjectMembersModal({
  isOpen,
  onClose,
  project,
  workspaceId,
  workspaceMembers: providedMembers,
  canManage = true,
  onUpdated,
}: ManageProjectMembersModalProps) {
  const [members, setMembers] = useState<ProjectMember[]>([]);
  const [wsMembers, setWsMembers] = useState<WorkspaceMember[]>(providedMembers || []);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [updatingUserId, setUpdatingUserId] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [selectedUserIds, setSelectedUserIds] = useState<string[]>([]);
  const [selectedRole, setSelectedRole] = useState<ProjectRole>('MEMBER');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (providedMembers && providedMembers.length > 0) {
      setWsMembers(providedMembers);
    }
  }, [providedMembers]);

  const loadData = async () => {
    if (!project) return;
    setLoading(true);
    setError(null);
    try {
      const [projMembers, loadedWsMembers] = await Promise.all([
        projectsApi.getMembers(project.id),
        providedMembers && providedMembers.length > 0
          ? Promise.resolve(providedMembers)
          : workspacesApi.getMembers(workspaceId).catch(() => []),
      ]);
      setMembers(Array.isArray(projMembers) ? projMembers : []);
      if (loadedWsMembers.length > 0) {
        setWsMembers(loadedWsMembers);
      }
    } catch (err: any) {
      setError(err?.message || 'Unable to load project members.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (isOpen && project) {
      setSelectedUserIds([]);
      setSearch('');
      loadData();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, project?.id]);

  const existingMemberIds = useMemo(() => new Set(members.map((m) => m.userId)), [members]);

  const availableWorkspaceMembers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return wsMembers.filter((wm) => {
      if (wm.status && !['ACTIVE', 'INVITED'].includes(wm.status)) return false;
      if (existingMemberIds.has(wm.userId)) return false;
      if (!q) return true;
      const name = (wm.user?.displayName || '').toLowerCase();
      const email = (wm.user?.email || '').toLowerCase();
      return name.includes(q) || email.includes(q);
    });
  }, [wsMembers, existingMemberIds, search]);

  const toggleSelectCandidate = (userId: string) => {
    setSelectedUserIds((prev) =>
      prev.includes(userId) ? prev.filter((id) => id !== userId) : [...prev, userId],
    );
  };

  const handleAddSelected = async () => {
    if (!project || selectedUserIds.length === 0) return;
    setSaving(true);
    setError(null);
    try {
      await projectsApi.addMembers(
        project.id,
        selectedUserIds.map((userId) => ({ userId, role: selectedRole })),
      );
      setSelectedUserIds([]);
      await loadData();
      onUpdated?.();
    } catch (err: any) {
      setError(err?.message || 'Unable to add selected members.');
    } finally {
      setSaving(false);
    }
  };

  const handleRoleChange = async (userId: string, role: ProjectRole) => {
    if (!project) return;
    setUpdatingUserId(userId);
    setError(null);
    try {
      await projectsApi.updateMemberRole(project.id, userId, role);
      setMembers((prev) => prev.map((m) => (m.userId === userId ? { ...m, role } : m)));
      onUpdated?.();
    } catch (err: any) {
      setError(err?.message || 'Unable to update member role.');
    } finally {
      setUpdatingUserId(null);
    }
  };

  const handleRemoveMember = async (member: ProjectMember) => {
    if (!project) return;
    setUpdatingUserId(member.userId);
    setError(null);
    try {
      await projectsApi.removeMember(project.id, member.userId);
      setMembers((prev) => prev.filter((m) => m.userId !== member.userId));
      onUpdated?.();
    } catch (err: any) {
      setError(err?.message || 'Unable to remove member from project.');
    } finally {
      setUpdatingUserId(null);
    }
  };

  if (!project) return null;

  return (
    <Dialog open={isOpen} onOpenChange={(o) => !o && onClose()} className="max-w-xl">
      <DialogContent className="p-0 overflow-hidden bg-surface border border-border rounded-xl">
        <DialogHeader className="px-5 py-4 border-b border-border bg-muted/20">
          <DialogTitle className="flex items-center gap-2 text-base font-semibold text-foreground">
            <Users className="h-4 w-4 text-primary" />
            <span>Manage project members</span>
            <span className="ml-auto text-xs font-normal text-muted-foreground font-mono tabular-nums">
              {members.length} assigned
            </span>
          </DialogTitle>
          <p className="text-xs text-muted-foreground mt-0.5 truncate">
            {project.name} ({project.identifierPrefix})
          </p>
        </DialogHeader>

        <div className="p-5 space-y-4 max-h-[70vh] overflow-y-auto">
          {error && (
            <div className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2.5 text-xs text-destructive">
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {canManage && (
            <div className="rounded-xl border border-border bg-background/60 p-3.5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-foreground flex items-center gap-1.5">
                  <UserPlus className="h-3.5 w-3.5 text-primary" />
                  Add workspace members
                </span>
                <div className="flex items-center gap-2">
                  <label htmlFor="member-add-role" className="text-[11px] text-muted-foreground">
                    Role
                  </label>
                  <select
                    id="member-add-role"
                    value={selectedRole}
                    onChange={(e) => setSelectedRole(e.target.value as ProjectRole)}
                    className="h-7 rounded-md border border-border bg-surface px-2 text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-primary/20"
                  >
                    {ASSIGNABLE_ROLES.map((r) => (
                      <option key={r.value} value={r.value}>
                        {r.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="relative">
                <Search className="h-3.5 w-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2" />
                <Input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Filter workspace members by name or email"
                  className="h-8 pl-8 text-xs bg-surface"
                />
              </div>

              <div className="max-h-36 overflow-y-auto rounded-lg border border-border bg-surface divide-y divide-border-subtle">
                {availableWorkspaceMembers.length === 0 ? (
                  <p className="py-3 px-3 text-xs text-muted-foreground text-center">
                    {wsMembers.length === 0
                      ? 'Loading workspace directory...'
                      : 'All matching workspace members are already on this project.'}
                  </p>
                ) : (
                  availableWorkspaceMembers.slice(0, 30).map((wm) => {
                    const checked = selectedUserIds.includes(wm.userId);
                    return (
                      <button
                        key={wm.userId}
                        type="button"
                        onClick={() => toggleSelectCandidate(wm.userId)}
                        className={cn(
                          'w-full flex items-center gap-2.5 px-3 py-2 text-left text-xs transition-colors hover:bg-muted/50',
                          checked && 'bg-primary/5',
                        )}
                      >
                        <span
                          className={cn(
                            'h-4 w-4 rounded border flex items-center justify-center shrink-0 transition-colors',
                            checked
                              ? 'bg-primary border-primary text-primary-foreground'
                              : 'border-border bg-surface',
                          )}
                        >
                          {checked && <Check className="h-3 w-3" />}
                        </span>
                        <span className="h-6 w-6 rounded-full bg-muted text-[10px] font-semibold flex items-center justify-center text-foreground shrink-0">
                          {(wm.user?.displayName || 'U').slice(0, 2).toUpperCase()}
                        </span>
                        <span className="flex-1 min-w-0">
                          <span className="block font-medium text-foreground truncate">
                            {wm.user?.displayName || wm.user?.email || 'Member'}
                          </span>
                          {wm.user?.email && (
                            <span className="block text-[11px] text-muted-foreground truncate">
                              {wm.user.email}
                            </span>
                          )}
                        </span>
                      </button>
                    );
                  })
                )}
              </div>

              {selectedUserIds.length > 0 && (
                <div className="flex items-center justify-between pt-0.5">
                  <span className="text-xs text-muted-foreground">
                    {selectedUserIds.length} member{selectedUserIds.length > 1 ? 's' : ''} selected
                  </span>
                  <Button
                    type="button"
                    size="sm"
                    onClick={handleAddSelected}
                    disabled={saving}
                    className="h-7 px-3 text-xs"
                  >
                    {saving && <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" />}
                    Add to project
                  </Button>
                </div>
              )}
            </div>
          )}

          <div className="space-y-2">
            <h4 className="text-xs font-semibold text-muted-foreground">Current team</h4>
            {loading ? (
              <div className="flex items-center justify-center py-8 text-xs text-muted-foreground gap-2">
                <Loader2 className="h-4 w-4 animate-spin" />
                Loading project roster...
              </div>
            ) : members.length === 0 ? (
              <div className="rounded-lg border border-dashed border-border py-6 text-center text-xs text-muted-foreground">
                No direct or inherited project members found.
              </div>
            ) : (
              <div className="rounded-xl border border-border bg-surface divide-y divide-border-subtle">
                {members.map((m) => {
                  const isOwner = m.role === 'OWNER' || m.userId === project.ownerId;
                  const busy = updatingUserId === m.userId;
                  const sourceLabel =
                    m.membershipSource === 'BOTH'
                      ? 'Direct + Department'
                      : m.membershipSource === 'DEPARTMENT'
                        ? 'Department sync'
                        : 'Direct';
                  return (
                    <div
                      key={m.id || m.userId}
                      className="flex items-center justify-between gap-3 px-3.5 py-2.5 text-xs"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span className="h-7 w-7 rounded-full bg-muted text-[11px] font-semibold text-foreground flex items-center justify-center shrink-0 border border-border">
                          {(m.user?.displayName || 'U').slice(0, 2).toUpperCase()}
                        </span>
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="font-medium text-foreground truncate">
                              {m.user?.displayName || 'Team Member'}
                            </span>
                            <span className="rounded border border-border bg-muted/60 px-1.5 py-0.5 text-[10px] text-muted-foreground shrink-0">
                              {sourceLabel}
                            </span>
                          </div>
                          {m.user?.email && (
                            <p className="text-[11px] text-muted-foreground truncate">{m.user.email}</p>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        {isOwner ? (
                          <span className="rounded-md border border-indigo-200 bg-indigo-50/70 px-2 py-1 text-[11px] font-medium text-indigo-700 dark:border-indigo-500/30 dark:bg-indigo-500/10 dark:text-indigo-300">
                            Owner
                          </span>
                        ) : canManage ? (
                          <>
                            <select
                              aria-label={`Role for ${m.user?.displayName || 'member'}`}
                              value={m.role}
                              disabled={busy}
                              onChange={(e) => handleRoleChange(m.userId, e.target.value as ProjectRole)}
                              className="h-7 rounded-md border border-border bg-surface px-2 text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-primary/20 disabled:opacity-50"
                            >
                              {ASSIGNABLE_ROLES.map((r) => (
                                <option key={r.value} value={r.value}>
                                  {r.label}
                                </option>
                              ))}
                            </select>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => handleRemoveMember(m)}
                              title="Remove from project"
                              aria-label={`Remove ${m.user?.displayName || 'member'}`}
                              className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-transparent text-muted-foreground hover:border-destructive/20 hover:bg-destructive/10 hover:text-destructive transition-colors disabled:opacity-40"
                            >
                              {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Trash2 className="h-3.5 w-3.5" />}
                            </button>
                          </>
                        ) : (
                          <span className="rounded-md border border-border bg-muted/40 px-2 py-1 text-[11px] text-muted-foreground">
                            {m.role.replace(/_/g, ' ').toLowerCase()}
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        <DialogFooter className="px-5 py-3 border-t border-border bg-muted/20">
          <Button type="button" variant="outline" size="sm" onClick={onClose}>
            Done
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

interface ManageProjectDepartmentsModalProps {
  isOpen: boolean;
  onClose: () => void;
  project: Project | null;
  workspaceId: string;
  workspaceDepartments?: WorkspaceDepartmentOption[];
  canManage?: boolean;
  onUpdated?: () => void;
}

export function ManageProjectDepartmentsModal({
  isOpen,
  onClose,
  project,
  workspaceId,
  workspaceDepartments: providedDepartments,
  canManage = false,
  onUpdated,
}: ManageProjectDepartmentsModalProps) {
  const [assigned, setAssigned] = useState<ProjectDepartmentLink[]>([]);
  const [allDepts, setAllDepts] = useState<WorkspaceDepartmentOption[]>(providedDepartments || []);
  const [selectedDeptIds, setSelectedDeptIds] = useState<string[]>([]);
  const [defaultRole, setDefaultRole] = useState<ProjectRole>('MEMBER');
  const [membershipMode, setMembershipMode] = useState<'DYNAMIC' | 'SELECTED_ONLY'>('DYNAMIC');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [removingId, setRemovingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (providedDepartments && providedDepartments.length > 0) {
      setAllDepts(providedDepartments);
    }
  }, [providedDepartments]);

  const loadData = async () => {
    if (!project) return;
    setLoading(true);
    setError(null);
    try {
      const [projDepts, wsDepts] = await Promise.all([
        projectsApi.getDepartments(project.id),
        providedDepartments && providedDepartments.length > 0
          ? Promise.resolve(providedDepartments)
          : workspacesApi.getDepartments(workspaceId).catch(() => []),
      ]);
      setAssigned(Array.isArray(projDepts) ? projDepts : []);
      if (Array.isArray(wsDepts) && wsDepts.length > 0) {
        setAllDepts(wsDepts);
      }
    } catch (err: any) {
      setError(err?.message || 'Unable to load project departments.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (isOpen && project) {
      setSelectedDeptIds([]);
      loadData();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, project?.id]);

  const assignedIds = useMemo(() => new Set(assigned.map((d) => d.departmentId)), [assigned]);
  const unassignedDepts = useMemo(
    () => allDepts.filter((d) => !assignedIds.has(d.id)),
    [allDepts, assignedIds],
  );

  const toggleDept = (deptId: string) => {
    setSelectedDeptIds((prev) =>
      prev.includes(deptId) ? prev.filter((id) => id !== deptId) : [...prev, deptId],
    );
  };

  const handleAssign = async () => {
    if (!project || selectedDeptIds.length === 0) return;
    setSaving(true);
    setError(null);
    try {
      await projectsApi.assignDepartments(project.id, selectedDeptIds, defaultRole, {
        membershipMode,
      });
      setSelectedDeptIds([]);
      await loadData();
      onUpdated?.();
    } catch (err: any) {
      setError(err?.message || 'Unable to assign selected departments.');
    } finally {
      setSaving(false);
    }
  };

  const handleRemoveDept = async (departmentId: string) => {
    if (!project) return;
    setRemovingId(departmentId);
    setError(null);
    try {
      await projectsApi.removeDepartment(project.id, departmentId);
      setAssigned((prev) => prev.filter((d) => d.departmentId !== departmentId));
      onUpdated?.();
    } catch (err: any) {
      setError(err?.message || 'Unable to unassign department.');
    } finally {
      setRemovingId(null);
    }
  };

  if (!project) return null;

  return (
    <Dialog open={isOpen} onOpenChange={(o) => !o && onClose()} className="max-w-lg">
      <DialogContent className="p-0 overflow-hidden bg-surface border border-border rounded-xl">
        <DialogHeader className="px-5 py-4 border-b border-border bg-muted/20">
          <DialogTitle className="flex items-center gap-2 text-base font-semibold text-foreground">
            <Building2 className="h-4 w-4 text-primary" />
            <span>Manage departments</span>
            <span className="ml-auto text-xs font-normal text-muted-foreground font-mono tabular-nums">
              {assigned.length} linked
            </span>
          </DialogTitle>
          <p className="text-xs text-muted-foreground mt-0.5 truncate">
            {project.name} ({project.identifierPrefix})
          </p>
        </DialogHeader>

        <div className="p-5 space-y-4 max-h-[70vh] overflow-y-auto">
          {error && (
            <div className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2.5 text-xs text-destructive">
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {canManage && (
            <div className="rounded-xl border border-border bg-background/60 p-3.5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold text-foreground">Assign departments</span>
                <div className="flex items-center gap-2">
                  <select
                    aria-label="Default role for department members"
                    value={defaultRole}
                    onChange={(e) => setDefaultRole(e.target.value as ProjectRole)}
                    className="h-7 rounded-md border border-border bg-surface px-2 text-xs text-foreground"
                  >
                    {ASSIGNABLE_ROLES.map((r) => (
                      <option key={r.value} value={r.value}>
                        {r.label}
                      </option>
                    ))}
                  </select>
                  <select
                    aria-label="Department membership sync mode"
                    value={membershipMode}
                    onChange={(e) => setMembershipMode(e.target.value as 'DYNAMIC' | 'SELECTED_ONLY')}
                    className="h-7 rounded-md border border-border bg-surface px-2 text-xs text-foreground"
                  >
                    <option value="DYNAMIC">Sync all members</option>
                    <option value="SELECTED_ONLY">Department tag only</option>
                  </select>
                </div>
              </div>

              <div className="max-h-36 overflow-y-auto rounded-lg border border-border bg-surface divide-y divide-border-subtle">
                {unassignedDepts.length === 0 ? (
                  <p className="py-3 px-3 text-xs text-muted-foreground text-center">
                    {allDepts.length === 0
                      ? 'No workspace departments configured yet.'
                      : 'All workspace departments are already linked to this project.'}
                  </p>
                ) : (
                  unassignedDepts.map((dept) => {
                    const checked = selectedDeptIds.includes(dept.id);
                    return (
                      <button
                        key={dept.id}
                        type="button"
                        onClick={() => toggleDept(dept.id)}
                        className={cn(
                          'w-full flex items-center justify-between gap-2.5 px-3 py-2 text-left text-xs hover:bg-muted/50 transition-colors',
                          checked && 'bg-primary/5',
                        )}
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <span
                            className={cn(
                              'h-4 w-4 rounded border flex items-center justify-center shrink-0',
                              checked ? 'bg-primary border-primary text-primary-foreground' : 'border-border bg-surface',
                            )}
                          >
                            {checked && <Check className="h-3 w-3" />}
                          </span>
                          <span
                            className="h-2.5 w-2.5 rounded-full shrink-0"
                            style={{ backgroundColor: dept.color || '#6366f1' }}
                          />
                          <span className="font-medium text-foreground truncate">{dept.name}</span>
                          {dept.code && (
                            <span className="font-mono text-[10px] text-muted-foreground">{dept.code}</span>
                          )}
                        </div>
                        {typeof dept._count?.members === 'number' && (
                          <span className="text-[11px] text-muted-foreground font-mono tabular-nums">
                            {dept._count.members} users
                          </span>
                        )}
                      </button>
                    );
                  })
                )}
              </div>

              {selectedDeptIds.length > 0 && (
                <div className="flex justify-end">
                  <Button type="button" size="sm" onClick={handleAssign} disabled={saving} className="h-7 px-3 text-xs">
                    {saving && <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" />}
                    Assign {selectedDeptIds.length} department{selectedDeptIds.length > 1 ? 's' : ''}
                  </Button>
                </div>
              )}
            </div>
          )}

          <div className="space-y-2">
            <h4 className="text-xs font-semibold text-muted-foreground">Assigned departments</h4>
            {loading ? (
              <div className="flex items-center justify-center py-8 text-xs text-muted-foreground gap-2">
                <Loader2 className="h-4 w-4 animate-spin" />
                Loading departments...
              </div>
            ) : assigned.length === 0 ? (
              <div className="rounded-lg border border-dashed border-border py-6 text-center text-xs text-muted-foreground">
                No departments assigned to this project.
              </div>
            ) : (
              <div className="rounded-xl border border-border bg-surface divide-y divide-border-subtle">
                {assigned.map((link) => {
                  const busy = removingId === link.departmentId;
                  return (
                    <div key={link.id || link.departmentId} className="flex items-center justify-between gap-3 px-3.5 py-2.5 text-xs">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span
                          className="h-2.5 w-2.5 rounded-full shrink-0"
                          style={{ backgroundColor: link.department?.color || '#6366f1' }}
                        />
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="font-medium text-foreground truncate">{link.department?.name}</span>
                            {link.department?.code && (
                              <span className="font-mono text-[10px] text-muted-foreground">{link.department.code}</span>
                            )}
                          </div>
                          <p className="text-[11px] text-muted-foreground">
                            Default role: {link.defaultRole.replace(/_/g, ' ').toLowerCase()} ·{' '}
                            {link.membershipMode === 'SELECTED_ONLY' ? 'Tag only' : 'Dynamic member sync'}
                          </p>
                        </div>
                      </div>
                      {canManage && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => handleRemoveDept(link.departmentId)}
                          title="Unassign department"
                          aria-label={`Unassign ${link.department?.name || 'department'}`}
                          className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-transparent text-muted-foreground hover:border-destructive/20 hover:bg-destructive/10 hover:text-destructive transition-colors disabled:opacity-40"
                        >
                          {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Trash2 className="h-3.5 w-3.5" />}
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        <DialogFooter className="px-5 py-3 border-t border-border bg-muted/20">
          <Button type="button" variant="outline" size="sm" onClick={onClose}>
            Done
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
