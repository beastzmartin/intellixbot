'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Building2,
  CheckCircle2,
  LayoutGrid,
  List,
  Plus,
  Search,
  UserX,
  Users,
} from 'lucide-react';
import { OrgChart } from '@/components/hierarchy/Hierarchy';
import { Department, DepartmentStatus, DepartmentSummaryStats } from '@/types/department';
import { DepartmentCard } from '@/components/departments/DepartmentCard';
import {
  AddMemberModal,
  ChangeManagerModal,
  CreateDepartmentModal,
  DeleteDepartmentModal,
  EditDepartmentModal,
} from '@/components/departments/DepartmentModals';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import { apiClient } from '@/lib/api/client';
import { WorkspaceMember, workspacesApi } from '@/lib/api/workspaces.api';
import { AdvancedAddTaskModal } from '@/components/tasks/AdvancedAddTaskModal';
import { AddPersonModal } from '@/components/people/AddPersonModal';
import { Button } from '@/components/ui/Button';
import { EmptyStatePanel } from '@/components/ui/EmptyIllustration';
import { Skeleton } from '@/components/ui/Skeleton';
import { cn } from '@/lib/utils';

export default function DepartmentsPage() {
  const { activeWorkspaceId, workspaceEpoch, hasPermission } = useWorkspace();
  const canAddPerson = hasPermission('invitation.create');
  const [departments, setDepartments] = useState<Department[]>([]);
  const [workspaceMembers, setWorkspaceMembers] = useState<WorkspaceMember[]>([]);
  const [loading, setLoading] = useState(true);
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
      const [list, mems] = await Promise.all([
        workspacesApi.getDepartments(activeWorkspaceId),
        workspacesApi.getMembersAssignable(activeWorkspaceId).catch(() => []),
      ]);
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

  const stats: DepartmentSummaryStats = useMemo(() => {
    const totalDepartments = departments.length;
    const activeDepartments = departments.filter((d) => d.status === 'ACTIVE').length;
    const totalMembers = departments.reduce((acc, curr) => acc + (curr.memberCount || 0), 0);
    return {
      totalDepartments,
      activeDepartments,
      totalMembers,
      unassignedEmployees: 0,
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
      {/* Page header */}
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div>
          <div className="flex items-center gap-2.5">
            <Building2 className="h-5 w-5 text-primary-ink" aria-hidden="true" />
            <h1 className="text-xl font-medium tracking-tight text-foreground">Departments</h1>
          </div>
          <p className="mt-1 text-sm text-muted-foreground">
            Group people into functional teams to assign and track work together.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {canAddPerson && (
            <Button type="button" variant="outline" size="sm" onClick={() => setInviteOpen(true)}>
              <Users className="h-3.5 w-3.5" aria-hidden="true" />
              Add person
            </Button>
          )}
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => {
              setTaskDeptId(null);
              setCreateTaskOpen(true);
            }}
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            Add task
          </Button>
          <Button type="button" size="sm" onClick={() => setIsCreateOpen(true)}>
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            New department
          </Button>
        </div>
      </div>

      {/* Hairline KPI ledger */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="rounded-xl border border-border bg-surface p-4">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>Total departments</span>
            <Building2 className="h-3.5 w-3.5" aria-hidden="true" />
          </div>
          <div className="mt-1.5 text-xl font-semibold text-foreground tabular-nums">
            {stats.totalDepartments}
          </div>
          <p className="mt-0.5 text-[11px] text-muted-foreground">Across this workspace</p>
        </div>

        <div className="rounded-xl border border-border bg-surface p-4">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>Active</span>
            <CheckCircle2 className="h-3.5 w-3.5 text-success" aria-hidden="true" />
          </div>
          <div className="mt-1.5 text-xl font-semibold text-success tabular-nums">
            {stats.activeDepartments}
          </div>
          <p className="mt-0.5 text-[11px] text-muted-foreground">Currently active teams</p>
        </div>

        <div className="rounded-xl border border-border bg-surface p-4">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>Assigned members</span>
            <Users className="h-3.5 w-3.5 text-primary-ink" aria-hidden="true" />
          </div>
          <div className="mt-1.5 text-xl font-semibold text-primary-ink tabular-nums">
            {stats.totalMembers}
          </div>
          <p className="mt-0.5 text-[11px] text-muted-foreground">Across all departments</p>
        </div>

        <div className="rounded-xl border border-border bg-surface p-4">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>Unassigned</span>
            <UserX className="h-3.5 w-3.5 text-warning" aria-hidden="true" />
          </div>
          <div className="mt-1.5 text-xl font-semibold text-warning tabular-nums">
            {stats.unassignedEmployees}
          </div>
          <p className="mt-0.5 text-[11px] text-muted-foreground">Available for placement</p>
        </div>
      </div>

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

      {/* Toolbar */}
      <div className="flex flex-col justify-between gap-3 rounded-xl border border-border bg-surface p-3 sm:flex-row sm:items-center">
        <div className="relative min-w-[200px] flex-1">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground"
            aria-hidden="true"
          />
          <input
            type="search"
            aria-label="Search departments"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search departments by name or code..."
            className="h-8 w-full rounded-lg border border-input-border bg-input pl-9 pr-3 text-[13px] text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring focus:border-primary"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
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

          <div className="flex items-center rounded-lg border border-border bg-muted p-0.5">
            <button
              type="button"
              onClick={() => setViewMode('grid')}
              aria-pressed={viewMode === 'grid'}
              aria-label="Grid view"
              className={cn(
                'flex h-7 w-7 items-center justify-center rounded-md transition-colors',
                viewMode === 'grid'
                  ? 'bg-surface text-foreground shadow-xs'
                  : 'text-muted-foreground hover:text-foreground',
              )}
              title="Grid view"
            >
              <LayoutGrid className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => setViewMode('list')}
              aria-pressed={viewMode === 'list'}
              aria-label="List view"
              className={cn(
                'flex h-7 w-7 items-center justify-center rounded-md transition-colors',
                viewMode === 'list'
                  ? 'bg-surface text-foreground shadow-xs'
                  : 'text-muted-foreground hover:text-foreground',
              )}
              title="List view"
            >
              <List className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        </div>
      </div>

      {/* Department cards */}
      {loading ? (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
          <Skeleton className="h-52 rounded-xl" />
          <Skeleton className="h-52 rounded-xl" />
          <Skeleton className="h-52 rounded-xl" />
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
              onEdit={setEditingDept}
              onManageMembers={setAddingMemberDept}
              onChangeHead={setChangingHeadDept}
              onArchive={handleArchive}
              onDelete={setDeletingDept}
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
              : 'Create your first department to organize members and assign work by team.'
          }
          action={
            <Button type="button" size="sm" onClick={() => setIsCreateOpen(true)}>
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              Create department
            </Button>
          }
        />
      )}

      {/* Modals */}
      <CreateDepartmentModal
        isOpen={isCreateOpen}
        onClose={() => setIsCreateOpen(false)}
        onCreate={handleCreate}
        existingDepartments={departments}
        members={workspaceMembers}
      />

      <EditDepartmentModal
        isOpen={!!editingDept}
        onClose={() => setEditingDept(null)}
        department={editingDept}
        onUpdate={handleUpdate}
        existingDepartments={departments}
      />

      <DeleteDepartmentModal
        isOpen={!!deletingDept}
        onClose={() => setDeletingDept(null)}
        department={deletingDept}
        onConfirm={handleDelete}
      />

      {activeWorkspaceId && <OrgChart workspaceId={activeWorkspaceId} />}

      <ChangeManagerModal
        isOpen={!!changingHeadDept}
        onClose={() => setChangingHeadDept(null)}
        department={changingHeadDept}
        onSave={handleChangeHead}
        members={workspaceMembers}
      />

      <AddMemberModal
        isOpen={!!addingMemberDept}
        onClose={() => setAddingMemberDept(null)}
        department={addingMemberDept}
        onAdd={handleAddMember}
        members={workspaceMembers}
      />

      <AdvancedAddTaskModal
        isOpen={createTaskOpen}
        onClose={() => setCreateTaskOpen(false)}
        workspaceId={activeWorkspaceId || undefined}
        defaultDepartmentId={taskDeptId}
        sourceModule="DEPARTMENTS"
        sourceRecordId={taskDeptId || undefined}
        onTaskCreated={() => void loadDepartments()}
      />

      {activeWorkspaceId && (
        <AddPersonModal
          isOpen={inviteOpen}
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
