'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import dynamic from 'next/dynamic';
import { AlertCircle, LayoutGrid, List, Plus, Users } from 'lucide-react';
import { Department, DepartmentStatus } from '@/types/department';
import { DepartmentCard } from '@/components/departments/DepartmentCard';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import { apiClient } from '@/lib/api/client';
import { WorkspaceMember, workspacesApi } from '@/lib/api/workspaces.api';
import { Button } from '@/components/ui/Button';
import { EmptyStatePanel } from '@/components/ui/EmptyIllustration';
import { cn } from '@/lib/utils';
import { CardGridSkeleton } from '@/components/workspace-ui/Skeletons';
import { PageHeader } from '@/components/workspace-ui/PageHeader';
import { StatStrip } from '@/components/workspace-ui/StatStrip';
import { FilterBar } from '@/components/workspace-ui/FilterBar';
import { ViewSwitcher } from '@/components/workspace-ui/ViewSwitcher';

// Dialogs, the org chart and the task form load when first used
const modals = () => import('@/components/departments/DepartmentModals');
const CreateDepartmentModal = dynamic(() => modals().then((m) => m.CreateDepartmentModal), { ssr: false });
const EditDepartmentModal = dynamic(() => modals().then((m) => m.EditDepartmentModal), { ssr: false });
const DeleteDepartmentModal = dynamic(() => modals().then((m) => m.DeleteDepartmentModal), { ssr: false });
const ChangeManagerModal = dynamic(() => modals().then((m) => m.ChangeManagerModal), { ssr: false });
const AddMemberModal = dynamic(() => modals().then((m) => m.AddMemberModal), { ssr: false });
const OrgChart = dynamic(() => import('@/components/hierarchy/Hierarchy').then((m) => m.OrgChart), { ssr: false });
const AdvancedAddTaskModal = dynamic(() => import('@/components/tasks/AdvancedAddTaskModal').then((m) => m.AdvancedAddTaskModal), { ssr: false });
const AddPersonModal = dynamic(() => import('@/components/people/AddPersonModal').then((m) => m.AddPersonModal), { ssr: false });

export default function DepartmentsPage() {
  const { activeWorkspaceId, workspaceEpoch, hasPermission, isModuleEnabled, hasResolvedContext } =
    useWorkspace();
  const canAddPerson = hasResolvedContext && hasPermission('invitation.create');
  const canCreateDepartment = hasResolvedContext && hasPermission('departments.create');
  const canUpdateDepartment = hasResolvedContext && hasPermission('departments.update');
  const canManageMembers = hasResolvedContext && hasPermission('departments.manage_members');
  const canDeleteDepartment = hasResolvedContext && hasPermission('departments.delete');
  const canCreateTask =
    hasResolvedContext && isModuleEnabled('tasks') && hasPermission('task.create');
  const [departments, setDepartments] = useState<Department[]>([]);
  const [workspaceMembers, setWorkspaceMembers] = useState<WorkspaceMember[]>([]);
  const [loading, setLoading] = useState(true);
  // From the server's summary: people in the workspace who are in no department
  const [unassigned, setUnassigned] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [taskDeptId, setTaskDeptId] = useState<string | null>(null);
  const [createTaskOpen, setCreateTaskOpen] = useState(false);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | DepartmentStatus>('ALL');
  const [sortBy, setSortBy] = useState<'name' | 'tasks' | 'completion' | 'members'>('name');
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');

  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [editingDept, setEditingDept] = useState<Department | null>(null);
  const [deletingDept, setDeletingDept] = useState<Department | null>(null);
  const [changingHeadDept, setChangingHeadDept] = useState<Department | null>(null);
  const [addingMemberDept, setAddingMemberDept] = useState<Department | null>(null);

  const loadDepartments = useCallback(async () => {
    if (!activeWorkspaceId) {
      setDepartments([]);
      setWorkspaceMembers([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const [list, mems, summary] = await Promise.all([
        workspacesApi.getDepartments(activeWorkspaceId),
        workspacesApi.getMembersAssignable(activeWorkspaceId).catch(() => []),
        apiClient<{ unassignedEmployees?: number }>(`/workspaces/${activeWorkspaceId}/departments/summary-stats`).catch(() => null),
      ]);
      setUnassigned(typeof summary?.unassignedEmployees === 'number' ? summary.unassignedEmployees : null);
      setDepartments(Array.isArray(list) ? list : []);
      setWorkspaceMembers(Array.isArray(mems) ? mems : []);
    } catch (err: any) {
      setError(err?.message || 'Unable to load departments.');
      setDepartments([]);
    } finally {
      setLoading(false);
    }
  }, [activeWorkspaceId]);

  useEffect(() => {
    void loadDepartments();
  }, [loadDepartments, workspaceEpoch]);

  const stats = useMemo(() => {
    const sum = (f: (d: Department) => number) => departments.reduce((acc, d) => acc + (f(d) || 0), 0);
    return {
      totalDepartments: departments.length,
      activeDepartments: departments.filter((d) => d.status === 'ACTIVE').length,
      totalMembers: sum((d) => d.memberCount),
      openTasks: sum((d) => d.metrics?.pendingTasks),
      overdueTasks: sum((d) => d.metrics?.overdueTasks),
    };
  }, [departments]);

  const filteredDepartments = useMemo(() => {
    return departments
      .filter((dept) => {
        const matchesSearch =
          dept.name.toLowerCase().includes(search.toLowerCase()) ||
          dept.code.toLowerCase().includes(search.toLowerCase()) ||
          (dept.description && dept.description.toLowerCase().includes(search.toLowerCase()));

        const matchesStatus = statusFilter === 'ALL' || dept.status === statusFilter;
        return matchesSearch && matchesStatus;
      })
      .sort((a, b) => {
        if (sortBy === 'name') return a.name.localeCompare(b.name);
        if (sortBy === 'tasks') return b.metrics.totalTasks - a.metrics.totalTasks;
        if (sortBy === 'completion') return b.metrics.completionRate - a.metrics.completionRate;
        if (sortBy === 'members') return b.memberCount - a.memberCount;
        return 0;
      });
  }, [departments, search, statusFilter, sortBy]);

  const handleCreate = async (payload: any) => {
    if (!activeWorkspaceId) return;
    await apiClient(`/workspaces/${activeWorkspaceId}/departments`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    await loadDepartments();
  };

  const handleUpdate = async (id: string, payload: any) => {
    await apiClient(`/departments/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
    await loadDepartments();
  };

  const handleArchive = async (dept: Department) => {
    const endpoint = dept.status === 'ARCHIVED' ? 'restore' : 'archive';
    await apiClient(`/departments/${dept.id}/${endpoint}`, { method: 'POST' });
    await loadDepartments();
  };

  const handleDelete = async (id: string) => {
    await apiClient(`/departments/${id}`, { method: 'DELETE' });
    await loadDepartments();
  };

  const handleChangeHead = async (departmentId: string, managerId: string | null) => {
    await apiClient(`/departments/${departmentId}`, {
      method: 'PATCH',
      body: JSON.stringify({ managerId }),
    });
    await loadDepartments();
  };

  const handleAddMember = async (
    departmentId: string,
    payload: { userId: string; departmentRole?: string },
  ) => {
    await apiClient(`/departments/${departmentId}/members`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    await loadDepartments();
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Departments"
        context="Teams that share work. Assign tasks to a whole department or one of its people."
        actions={
          <>
            {canAddPerson && (
              <Button type="button" variant="outline" size="sm" onClick={() => setInviteOpen(true)}>
                <Users className="h-3.5 w-3.5" aria-hidden="true" />
                Add person
              </Button>
            )}
            {canCreateTask && (
              <Button type="button" variant="outline" size="sm" onClick={() => { setTaskDeptId(null); setCreateTaskOpen(true); }}>
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                Add task
              </Button>
            )}
            {canCreateDepartment && (
              <Button type="button" onClick={() => setIsCreateOpen(true)} className="gap-1.5">
                <Plus className="h-4 w-4" strokeWidth={1.75} aria-hidden="true" />
                New department
              </Button>
            )}
          </>
        }
      />

      {/* Real figures from the departments' own task counts; "Active" filters the cards */}
      <StatStrip
        label="Departments overview"
        loading={loading && departments.length === 0}
        selected={statusFilter === 'ACTIVE' ? 'active' : statusFilter === 'ALL' ? 'all' : null}
        onSelect={(key) => setStatusFilter(key === 'active' ? 'ACTIVE' : 'ALL')}
        items={[
          { key: 'all', label: 'Departments', value: stats.totalDepartments },
          { key: 'active', label: 'Active', value: stats.activeDepartments },
          { key: 'members', label: 'Members', value: stats.totalMembers, readOnly: true, hint: 'Across all departments' },
          { key: 'unassigned', label: 'Not in a department', value: unassigned, readOnly: true, tone: unassigned ? 'warning' : undefined },
          { key: 'open', label: 'Open tasks', value: stats.openTasks, readOnly: true },
          { key: 'overdue', label: 'Overdue tasks', value: stats.overdueTasks, readOnly: true, tone: stats.overdueTasks > 0 ? 'danger' : undefined },
        ]}
      />

      {error && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-destructive/25 bg-destructive/10 px-4 py-3 text-sm text-destructive"
        >
          <div className="flex items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{error}</span>
          </div>
          <Button type="button" variant="outline" size="sm" onClick={() => void loadDepartments()}>
            Retry
          </Button>
        </div>
      )}

      <FilterBar
        search={search}
        onSearch={setSearch}
        debounceMs={0}
        placeholder="Search by name or code"
        trailing={
          <div className="flex flex-wrap items-center gap-2 sm:ml-auto">
            <select
              aria-label="Filter by department status"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as 'ALL' | DepartmentStatus)}
              className="h-8 rounded-lg border border-input-border bg-input px-2.5 text-xs font-medium text-foreground focus:outline-none focus:ring-2 focus:ring-ring"
            >
              <option value="ALL">All statuses</option>
              <option value="ACTIVE">Active</option>
              <option value="INACTIVE">Inactive</option>
              <option value="ARCHIVED">Archived</option>
            </select>
            <select
              aria-label="Sort departments"
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as 'name' | 'tasks' | 'completion' | 'members')}
              className="h-8 rounded-lg border border-input-border bg-input px-2.5 text-xs font-medium text-foreground focus:outline-none focus:ring-2 focus:ring-ring"
            >
              <option value="name">Sort by name</option>
              <option value="tasks">Sort by tasks</option>
              <option value="completion">Sort by completion</option>
              <option value="members">Sort by members</option>
            </select>
            <ViewSwitcher
              label="Layout"
              value={viewMode}
              onChange={setViewMode}
              options={[
                { key: 'grid', label: 'Cards', icon: LayoutGrid },
                { key: 'list', label: 'List', icon: List },
              ]}
            />
          </div>
        }
      />

      {/* Department cards */}
      {loading ? (
        <div role="status" aria-busy="true">
          <span className="sr-only">Loading departments</span>
          <CardGridSkeleton cards={3} className="md:grid-cols-2 lg:grid-cols-3" />
        </div>
      ) : filteredDepartments.length > 0 ? (
        <div
          className={cn(
            viewMode === 'grid' ? 'grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3' : 'space-y-2.5',
          )}
        >
          {filteredDepartments.map((dept) => (
            <DepartmentCard
              key={dept.id}
              department={dept}
              viewMode={viewMode}
              canEdit={canUpdateDepartment}
              canManageMembers={canManageMembers}
              canChangeHead={canUpdateDepartment}
              canArchive={canUpdateDepartment}
              canDelete={canDeleteDepartment}
              onEdit={setEditingDept}
              onManageMembers={setAddingMemberDept}
              onChangeHead={setChangingHeadDept}
              onArchive={handleArchive}
              onDelete={setDeletingDept}
              onAssignTask={
                canCreateTask
                  ? (d) => {
                      setTaskDeptId(d.id);
                      setCreateTaskOpen(true);
                    }
                  : undefined
              }
            />
          ))}
        </div>
      ) : (
        <EmptyStatePanel
          variant="people"
          title="No departments found"
          description={
            search || statusFilter !== 'ALL'
              ? 'No departments match your current search or status filter.'
              : canCreateDepartment
                ? 'Create your first department to organize members and assign work by team.'
                : 'No departments are visible for your role yet.'
          }
          action={
            canCreateDepartment ? (
              <Button type="button" size="sm" onClick={() => setIsCreateOpen(true)}>
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                Create department
              </Button>
            ) : undefined
          }
        />
      )}

      {/* Modals */}
      {canCreateDepartment && isCreateOpen && (
        <CreateDepartmentModal
          isOpen
          onClose={() => setIsCreateOpen(false)}
          onCreate={handleCreate}
          existingDepartments={departments}
          members={workspaceMembers}
        />
      )}

      {!!editingDept && (
        <EditDepartmentModal
          isOpen
          onClose={() => setEditingDept(null)}
          department={editingDept}
          onUpdate={handleUpdate}
          existingDepartments={departments}
        />
      )}

      {!!deletingDept && (
        <DeleteDepartmentModal
          isOpen
          onClose={() => setDeletingDept(null)}
          department={deletingDept}
          onConfirm={handleDelete}
        />
      )}

      {activeWorkspaceId && <OrgChart workspaceId={activeWorkspaceId} />}

      {!!changingHeadDept && (
        <ChangeManagerModal
          isOpen
          onClose={() => setChangingHeadDept(null)}
          department={changingHeadDept}
          onSave={handleChangeHead}
          members={workspaceMembers}
        />
      )}

      {!!addingMemberDept && (
        <AddMemberModal
          isOpen
          onClose={() => setAddingMemberDept(null)}
          department={addingMemberDept}
          onAdd={handleAddMember}
          members={workspaceMembers}
        />
      )}

      {createTaskOpen && (
        <AdvancedAddTaskModal
          isOpen
          onClose={() => setCreateTaskOpen(false)}
          workspaceId={activeWorkspaceId || undefined}
          defaultDepartmentId={taskDeptId}
          sourceModule="DEPARTMENTS"
          sourceRecordId={taskDeptId || undefined}
          onTaskCreated={() => void loadDepartments()}
        />
      )}

      {activeWorkspaceId && inviteOpen && (
        <AddPersonModal
          isOpen
          onClose={() => setInviteOpen(false)}
          workspaceId={activeWorkspaceId}
          departments={departments}
          members={workspaceMembers}
          defaultInvitationType="DEPARTMENT_MEMBER"
          onInvited={() => void loadDepartments()}
        />
      )}
    </div>
  );
}
