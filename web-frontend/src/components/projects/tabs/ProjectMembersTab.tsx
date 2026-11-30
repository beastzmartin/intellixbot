'use client';

import React, { useState, useEffect } from 'react';
import {
  Users,
  Building2,
  UserPlus,
  Search,
  Trash2,
  History,
  ShieldCheck,
  Plus,
} from 'lucide-react';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Avatar } from '@/components/ui/Avatar';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/Dialog';
import {
  projectsApi,
  ProjectMember,
  ProjectDepartmentLink,
  ProjectRole,
} from '@/lib/api/projects.api';
import { workspacesApi, WorkspaceMember } from '@/lib/api/workspaces.api';

interface ProjectMembersTabProps {
  projectId: string;
  workspaceId: string;
  ownerId: string;
  canManageMembers: boolean;
  onRefresh: () => void;
}

export function ProjectMembersTab({
  projectId,
  workspaceId,
  ownerId,
  canManageMembers,
  onRefresh,
}: ProjectMembersTabProps) {
  const [members, setMembers] = useState<ProjectMember[]>([]);
  const [departments, setDepartments] = useState<ProjectDepartmentLink[]>([]);
  const [history, setHistory] = useState<any[]>([]);
  const [matrix, setMatrix] = useState<Record<string, Record<string, boolean>>>({});

  const [wsMembers, setWsMembers] = useState<WorkspaceMember[]>([]);
  const [wsDepartments, setWsDepartments] = useState<any[]>([]);

  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState('');
  const [sourceFilter, setSourceFilter] = useState('');
  const [subView, setSubView] = useState<'members' | 'departments' | 'history' | 'matrix'>('members');

  // Add members modal
  const [addMembersOpen, setAddMembersOpen] = useState(false);
  const [selectedUserIds, setSelectedUserIds] = useState<string[]>([]);
  const [addRole, setAddRole] = useState<ProjectRole>('MEMBER');

  // Assign departments modal
  const [assignDeptsOpen, setAssignDeptsOpen] = useState(false);
  const [selectedDeptIds, setSelectedDeptIds] = useState<string[]>([]);
  const [deptDefaultRole, setDeptDefaultRole] = useState<'MEMBER' | 'TEAM_LEAD' | 'MANAGER' | 'VIEWER'>('MEMBER');

  // Transfer tasks on remove modal
  const [removingMember, setRemovingMember] = useState<ProjectMember | null>(null);
  const [transferToUserId, setTransferToUserId] = useState('');

  const loadAll = async () => {
    const [mems, depts, hist, mat] = await Promise.all([
      projectsApi.getMembers(projectId, {
        search: search || undefined,
        role: roleFilter || undefined,
        source: sourceFilter || undefined,
      }).catch(() => []),
      projectsApi.getDepartments(projectId).catch(() => []),
      projectsApi.getMemberHistory(projectId).catch(() => []),
      projectsApi.getPermissionMatrix().catch(() => ({})),
    ]);
    setMembers(mems);
    setDepartments(depts);
    setHistory(hist);
    setMatrix(mat);
  };

  useEffect(() => {
    loadAll();
  }, [projectId, search, roleFilter, sourceFilter]);

  useEffect(() => {
    if (!workspaceId) return;
    workspacesApi.getMembers(workspaceId).then(setWsMembers).catch(() => []);
    workspacesApi.getDepartments(workspaceId).then(setWsDepartments).catch(() => []);
  }, [workspaceId]);

  const handleAddMembers = async () => {
    if (selectedUserIds.length === 0) return;
    await projectsApi.addMembers(
      projectId,
      selectedUserIds.map((userId) => ({ userId, role: addRole })),
    );
    setSelectedUserIds([]);
    setAddMembersOpen(false);
    await loadAll();
    onRefresh();
  };

  const handleAssignDepartments = async () => {
    if (selectedDeptIds.length === 0) return;
    await projectsApi.assignDepartments(projectId, selectedDeptIds, deptDefaultRole);
    setSelectedDeptIds([]);
    setAssignDeptsOpen(false);
    await loadAll();
    onRefresh();
  };

  const handleConfirmRemove = async () => {
    if (!removingMember) return;
    await projectsApi.removeMember(
      projectId,
      removingMember.userId,
      transferToUserId || undefined,
    );
    setRemovingMember(null);
    setTransferToUserId('');
    await loadAll();
    onRefresh();
  };

  return (
    <div className="space-y-5">
      {/* Sub-navigation */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-1 rounded-xl border border-border bg-muted/30 p-1">
          {[
            ['members', `Members (${members.length})`, Users],
            ['departments', `Departments (${departments.length})`, Building2],
            ['history', 'Participation History', History],
            ['matrix', 'Permission Matrix', ShieldCheck],
          ].map(([id, label, Icon]: any) => (
            <button
              key={id}
              type="button"
              onClick={() => setSubView(id)}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                subView === id ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{label}</span>
            </button>
          ))}
        </div>

        {canManageMembers && (
          <div className="flex gap-2">
            <Button
              size="sm"
              variant="outline"
              onClick={() => setAssignDeptsOpen(true)}
              className="text-xs gap-1.5"
            >
              <Building2 className="w-3.5 h-3.5" />
              <span>Assign Departments</span>
            </Button>
            <Button size="sm" onClick={() => setAddMembersOpen(true)} className="text-xs gap-1.5">
              <UserPlus className="w-3.5 h-3.5" />
              <span>Add Members</span>
            </Button>
          </div>
        )}
      </div>

      {subView === 'members' && (
        <div className="space-y-4">
          <div className="flex flex-wrap gap-2">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="w-3.5 h-3.5 absolute left-3 top-2.5 text-muted-foreground" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search project members..."
                className="w-full h-9 rounded-xl border border-border bg-card pl-8 pr-3 text-xs"
              />
            </div>
            <select
              value={roleFilter}
              onChange={(e) => setRoleFilter(e.target.value)}
              className="h-9 rounded-xl border border-border bg-card px-3 text-xs"
            >
              <option value="">All Roles</option>
              <option value="OWNER">Project Owner</option>
              <option value="MANAGER">Project Manager</option>
              <option value="TEAM_LEAD">Team Lead</option>
              <option value="MEMBER">Project Member</option>
              <option value="VIEWER">Viewer</option>
            </select>
            <select
              value={sourceFilter}
              onChange={(e) => setSourceFilter(e.target.value)}
              className="h-9 rounded-xl border border-border bg-card px-3 text-xs"
            >
              <option value="">All Sources</option>
              <option value="DIRECT">Direct Member</option>
              <option value="DEPARTMENT">Department Inherited</option>
              <option value="BOTH">Direct + Department</option>
            </select>
          </div>

          <div className="rounded-2xl border border-border bg-card overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-muted/40 border-b border-border text-muted-foreground uppercase font-semibold">
                <tr>
                  <th className="p-3">Employee</th>
                  <th className="p-3">Project Role</th>
                  <th className="p-3">Membership Source</th>
                  <th className="p-3">Workload</th>
                  <th className="p-3">Joined</th>
                  {canManageMembers && <th className="p-3 text-right">Actions</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {members.map((m) => (
                  <tr key={m.id} className="hover:bg-muted/20">
                    <td className="p-3 flex items-center gap-2.5">
                      <Avatar name={m.user.displayName || 'U'} src={m.user.avatarUrl || undefined} size="sm" />
                      <div>
                        <p className="font-semibold text-foreground">{m.user.displayName || 'Unnamed'}</p>
                        <p className="text-[10px] text-muted-foreground">{m.user.phoneNumber}</p>
                      </div>
                    </td>
                    <td className="p-3">
                      {canManageMembers && m.userId !== ownerId ? (
                        <select
                          value={m.role}
                          onChange={async (e) => {
                            await projectsApi.updateMemberRole(projectId, m.userId, e.target.value);
                            await loadAll();
                            onRefresh();
                          }}
                          className="h-7 rounded-lg border border-border bg-input px-2 text-xs font-medium"
                        >
                          <option value="OWNER">Project Owner</option>
                          <option value="MANAGER">Project Manager</option>
                          <option value="TEAM_LEAD">Team Lead</option>
                          <option value="MEMBER">Project Member</option>
                          <option value="VIEWER">Viewer</option>
                        </select>
                      ) : (
                        <Badge variant="secondary" className="text-[10px]">{m.role}</Badge>
                      )}
                    </td>
                    <td className="p-3">
                      <Badge variant="outline" className="text-[10px]">
                        {m.membershipSource || (m.isDirect ? 'DIRECT' : 'DEPARTMENT')}
                      </Badge>
                    </td>
                    <td className="p-3 text-muted-foreground font-mono">
                      {m.workload?.activeTasks ?? 0} active · {m.workload?.estimatedHours ?? 0}h
                    </td>
                    <td className="p-3 text-muted-foreground font-mono">
                      {new Date(m.joinedAt).toLocaleDateString()}
                    </td>
                    {canManageMembers && (
                      <td className="p-3 text-right">
                        {m.userId !== ownerId && (
                          <button
                            type="button"
                            onClick={() => {
                              setRemovingMember(m);
                              setTransferToUserId('');
                            }}
                            className="p-1.5 rounded-lg text-muted-foreground hover:text-destructive hover:bg-destructive/10"
                            title="Remove or transfer member"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        )}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {subView === 'departments' && (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {departments.length === 0 ? (
            <div className="col-span-full rounded-xl border border-dashed border-border p-8 text-center text-xs text-muted-foreground">
              No departments assigned to this project yet.
            </div>
          ) : (
            departments.map((pd) => (
              <Card key={pd.id} className="p-4 flex items-start justify-between gap-3">
                <div className="flex items-start gap-3">
                  <div
                    className="w-9 h-9 rounded-xl flex items-center justify-center text-white font-bold text-xs shrink-0"
                    style={{ backgroundColor: pd.department.color || '#4f46e5' }}
                  >
                    <Building2 className="w-4 h-4" />
                  </div>
                  <div>
                    <h4 className="text-sm font-bold text-foreground">{pd.department.name}</h4>
                    <p className="text-[11px] text-muted-foreground">
                      {pd.department._count?.members ?? 0} employees · Default role: {pd.defaultRole}
                    </p>
                  </div>
                </div>
                {canManageMembers && (
                  <button
                    type="button"
                    onClick={async () => {
                      await projectsApi.removeDepartment(projectId, pd.departmentId);
                      await loadAll();
                      onRefresh();
                    }}
                    className="p-1.5 rounded-lg text-muted-foreground hover:text-destructive hover:bg-destructive/10"
                    title="Unassign department"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                )}
              </Card>
            ))
          )}
        </div>
      )}

      {subView === 'history' && (
        <Card className="p-4 divide-y divide-border">
          {history.length === 0 ? (
            <p className="text-xs text-muted-foreground py-6 text-center">No membership changes recorded yet.</p>
          ) : (
            history.map((h) => (
              <div key={h.id} className="py-2.5 flex items-center justify-between text-xs">
                <div>
                  <span className="font-semibold">{h.user?.displayName || h.userId}</span>{' '}
                  <span className="text-muted-foreground">({h.action.replace(/_/g, ' ')})</span>
                  {h.newRole && <Badge variant="outline" className="ml-2 text-[10px]">{h.newRole}</Badge>}
                  <Badge variant="secondary" className="ml-1 text-[10px]">{h.source}</Badge>
                </div>
                <span className="text-[10px] font-mono text-muted-foreground">
                  {new Date(h.createdAt).toLocaleString()}
                </span>
              </div>
            ))
          )}
        </Card>
      )}

      {subView === 'matrix' && (
        <div className="rounded-2xl border border-border bg-card overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-muted/40 border-b border-border text-muted-foreground uppercase font-semibold">
              <tr>
                <th className="p-3">Capability</th>
                {Object.keys(matrix).map((role) => (
                  <th key={role} className="p-3 text-center">{role.replace(/_/g, ' ')}</th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {Object.keys(Object.values(matrix)[0] || {}).map((action) => (
                <tr key={action}>
                  <td className="p-3 font-medium capitalize">{action.replace(/_/g, ' ')}</td>
                  {Object.keys(matrix).map((role) => (
                    <td key={role} className="p-3 text-center">
                      {matrix[role]?.[action] ? '✅' : '—'}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Add Members Modal */}
      <Dialog open={addMembersOpen} onOpenChange={(o) => !o && setAddMembersOpen(false)} className="max-w-md">
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="text-base">Add Project Members</DialogTitle>
          </DialogHeader>
          <div className="space-y-3 mt-3">
            <div>
              <label className="text-xs font-semibold block mb-1">Role for Added Members</label>
              <select
                value={addRole}
                onChange={(e) => setAddRole(e.target.value as ProjectRole)}
                className="w-full h-9 rounded-xl border border-border bg-input px-3 text-xs"
              >
                <option value="MANAGER">Project Manager</option>
                <option value="TEAM_LEAD">Team Lead</option>
                <option value="MEMBER">Project Member</option>
                <option value="VIEWER">Viewer</option>
              </select>
            </div>
            <div className="max-h-60 overflow-y-auto space-y-1 border border-border rounded-xl p-2">
              {wsMembers.map((wm) => (
                <label key={wm.userId} className="flex items-center gap-2 p-1.5 rounded hover:bg-muted text-xs cursor-pointer">
                  <input
                    type="checkbox"
                    checked={selectedUserIds.includes(wm.userId)}
                    onChange={(e) => {
                      if (e.target.checked) setSelectedUserIds([...selectedUserIds, wm.userId]);
                      else setSelectedUserIds(selectedUserIds.filter((id) => id !== wm.userId));
                    }}
                  />
                  <span>{wm.user.displayName || wm.user.phoneNumber}</span>
                </label>
              ))}
            </div>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" size="sm" onClick={() => setAddMembersOpen(false)}>
              Cancel
            </Button>
            <Button type="button" size="sm" onClick={handleAddMembers}>
              Add Selected ({selectedUserIds.length})
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Assign Departments Modal */}
      <Dialog open={assignDeptsOpen} onOpenChange={(o) => !o && setAssignDeptsOpen(false)} className="max-w-md">
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="text-base">Assign Departments to Project</DialogTitle>
          </DialogHeader>
          <div className="space-y-3 mt-3">
            <div>
              <label className="text-xs font-semibold block mb-1">Default Role for Department Members</label>
              <select
                value={deptDefaultRole}
                onChange={(e) => setDeptDefaultRole(e.target.value as any)}
                className="w-full h-9 rounded-xl border border-border bg-input px-3 text-xs"
              >
                <option value="MEMBER">Project Member</option>
                <option value="TEAM_LEAD">Team Lead</option>
                <option value="MANAGER">Project Manager</option>
                <option value="VIEWER">Viewer</option>
              </select>
            </div>
            <div className="max-h-60 overflow-y-auto space-y-1 border border-border rounded-xl p-2">
              {wsDepartments.map((d: any) => (
                <label key={d.id} className="flex items-center gap-2 p-1.5 rounded hover:bg-muted text-xs cursor-pointer">
                  <input
                    type="checkbox"
                    checked={selectedDeptIds.includes(d.id)}
                    onChange={(e) => {
                      if (e.target.checked) setSelectedDeptIds([...selectedDeptIds, d.id]);
                      else setSelectedDeptIds(selectedDeptIds.filter((id) => id !== d.id));
                    }}
                  />
                  <span>{d.name}</span>
                </label>
              ))}
            </div>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" size="sm" onClick={() => setAssignDeptsOpen(false)}>
              Cancel
            </Button>
            <Button type="button" size="sm" onClick={handleAssignDepartments}>
              Assign ({selectedDeptIds.length})
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Remove / Transfer Member Modal */}
      <Dialog open={Boolean(removingMember)} onOpenChange={(o) => !o && setRemovingMember(null)} className="max-w-md">
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="text-base">Remove or Transfer Member</DialogTitle>
          </DialogHeader>
          <div className="space-y-3 mt-3 text-xs">
            <p className="text-muted-foreground">
              Optionally transfer <strong>{removingMember?.user.displayName}</strong>&apos;s assigned project tasks to another member before removal:
            </p>
            <select
              value={transferToUserId}
              onChange={(e) => setTransferToUserId(e.target.value)}
              className="w-full h-9 rounded-xl border border-border bg-input px-3 text-xs"
            >
              <option value="">Do not transfer tasks (keep unassigned)</option>
              {members
                .filter((m) => m.userId !== removingMember?.userId)
                .map((m) => (
                  <option key={m.userId} value={m.userId}>
                    Transfer to {m.user.displayName || m.user.phoneNumber}
                  </option>
                ))}
            </select>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" size="sm" onClick={() => setRemovingMember(null)}>
              Cancel
            </Button>
            <Button type="button" variant="destructive" size="sm" onClick={handleConfirmRemove}>
              Remove Member
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
