'use client';

import React, { useState, useEffect, useMemo } from 'react';
import {
  Building2,
  Plus,
  Search,
  Filter,
  LayoutGrid,
  List,
  Users,
  CheckCircle2,
  Clock,
  UserX,
  ArrowUpDown,
  Layers,
  Sparkles,
} from 'lucide-react';
import { Department, DepartmentSummaryStats, DepartmentStatus } from '@/types/department';
import { DepartmentCard } from '@/components/departments/DepartmentCard';
import {
  CreateDepartmentModal,
  EditDepartmentModal,
  DeleteDepartmentModal,
  ChangeManagerModal,
  AddMemberModal,
} from '@/components/departments/DepartmentModals';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import { apiClient } from '@/lib/api/client';
import { workspacesApi, WorkspaceMember } from '@/lib/api/workspaces.api';
import { AdvancedAddTaskModal } from '@/components/tasks/AdvancedAddTaskModal';
import { AddPersonModal } from '@/components/people/AddPersonModal';
import { cn } from '@/lib/utils';

export default function DepartmentsPage() {
  const { activeWorkspaceId, workspaceEpoch, hasPermission } = useWorkspace();
  const canAddPerson = hasPermission('invitation.create');
  const [departments, setDepartments] = useState<Department[]>([]);
  const [workspaceMembers, setWorkspaceMembers] = useState<WorkspaceMember[]>([]);
  const [taskDeptId, setTaskDeptId] = useState<string | null>(null);
  const [createTaskOpen, setCreateTaskOpen] = useState(false);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | DepartmentStatus>('ALL');
  const [sortBy, setSortBy] = useState<'name' | 'tasks' | 'completion' | 'members'>('name');
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');

  // Modals state
  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [editingDept, setEditingDept] = useState<Department | null>(null);
  const [deletingDept, setDeletingDept] = useState<Department | null>(null);
  const [changingHeadDept, setChangingHeadDept] = useState<Department | null>(null);
  const [addingMemberDept, setAddingMemberDept] = useState<Department | null>(null);

  const loadDepartments = async () => {
    if (!activeWorkspaceId) {
      setDepartments([]);
      setWorkspaceMembers([]);
      return;
    }
    try {
      const [list, mems] = await Promise.all([
        workspacesApi.getDepartments(activeWorkspaceId),
        workspacesApi.getMembersAssignable(activeWorkspaceId).catch(() => []),
      ]);
      setDepartments(Array.isArray(list) ? list : []);
      setWorkspaceMembers(Array.isArray(mems) ? mems : []);
    } catch {
      setDepartments([]);
    }
  };

  useEffect(() => {
    loadDepartments();
  }, [activeWorkspaceId, workspaceEpoch]);

  // Summary statistics calculation
  const stats: DepartmentSummaryStats = useMemo(() => {
    const totalDepartments = departments.length;
    const activeDepartments = departments.filter((d) => d.status === 'ACTIVE').length;
    const totalMembers = departments.reduce((acc, curr) => acc + (curr.memberCount || 0), 0);
    const unassignedEmployees = 0;
    return {
      totalDepartments,
      activeDepartments,
      totalMembers,
      unassignedEmployees,
    };
  }, [departments]);

  // Filtering and sorting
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

  // Handlers backed by real API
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
    payload: { userId: string; departmentRole?: string }
  ) => {
    await apiClient(`/departments/${departmentId}/members`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    await loadDepartments();
  };

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-2">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 tracking-tight flex items-center space-x-2.5">
            <Building2 className="w-6 h-6 text-indigo-600" />
            <span>Departments</span>
          </h1>
          <p className="text-sm text-slate-500 mt-1">
            Group people into teams to assign and track work together
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {canAddPerson && (
            <button
            onClick={() => setInviteOpen(true)}
            className="inline-flex items-center justify-center space-x-2 px-3.5 py-2.5 border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 rounded-xl text-sm font-semibold shadow-xs transition-colors"
          >
            <Users className="w-4 h-4 text-indigo-600" />
            <span>Add Person</span>
          </button>
          )}
          <button
            onClick={() => {
              setTaskDeptId(null);
              setCreateTaskOpen(true);
            }}
            className="inline-flex items-center justify-center space-x-2 px-3.5 py-2.5 border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 rounded-xl text-sm font-semibold shadow-xs transition-colors"
          >
            <Plus className="w-4 h-4 text-indigo-600" />
            <span>Add Task</span>
          </button>
          <button
            onClick={() => setIsCreateOpen(true)}
            className="inline-flex items-center justify-center space-x-2 px-4 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-sm font-semibold shadow-xs transition-colors"
          >
            <Plus className="w-4 h-4" />
            <span>New department</span>
          </button>
        </div>
      </div>

      {/* Summary Statistics Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs">
          <div className="flex items-center justify-between text-slate-500 mb-2">
            <span className="text-xs font-medium uppercase tracking-wider">Total Departments</span>
            <Building2 className="w-4 h-4 text-slate-400" />
          </div>
          <div className="text-2xl font-bold text-slate-900">{stats.totalDepartments}</div>
          <p className="text-[11px] text-slate-400 mt-1">Across this workspace</p>
        </div>

        <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs">
          <div className="flex items-center justify-between text-slate-500 mb-2">
            <span className="text-xs font-medium uppercase tracking-wider">Active Departments</span>
            <CheckCircle2 className="w-4 h-4 text-emerald-500" />
          </div>
          <div className="text-2xl font-bold text-emerald-600">{stats.activeDepartments}</div>
          <p className="text-[11px] text-slate-400 mt-1">In active production</p>
        </div>

        <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs">
          <div className="flex items-center justify-between text-slate-500 mb-2">
            <span className="text-xs font-medium uppercase tracking-wider">Total Members</span>
            <Users className="w-4 h-4 text-indigo-500" />
          </div>
          <div className="text-2xl font-bold text-indigo-600">{stats.totalMembers}</div>
          <p className="text-[11px] text-slate-400 mt-1">Assigned across departments</p>
        </div>

        <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs">
          <div className="flex items-center justify-between text-slate-500 mb-2">
            <span className="text-xs font-medium uppercase tracking-wider">Unassigned Employees</span>
            <UserX className="w-4 h-4 text-amber-500" />
          </div>
          <div className="text-2xl font-bold text-amber-600">{stats.unassignedEmployees}</div>
          <p className="text-[11px] text-slate-400 mt-1">Available for team assignment</p>
        </div>
      </div>

      {/* Filter and Search Bar */}
      <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        {/* Search */}
        <div className="relative flex-1 min-w-[200px]">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search departments by name or code..."
            className="w-full pl-9 pr-4 py-2 border border-slate-200 rounded-xl text-sm focus:outline-hidden focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 bg-slate-50/50"
          />
        </div>

        {/* Filters and View Controls */}
        <div className="flex items-center space-x-2">
          {/* Status Filter */}
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as any)}
            className="px-3 py-2 border border-slate-200 rounded-xl text-xs font-medium text-slate-700 bg-white focus:outline-hidden focus:ring-2 focus:ring-indigo-500"
          >
            <option value="ALL">All Statuses</option>
            <option value="ACTIVE">Active</option>
            <option value="INACTIVE">Inactive</option>
            <option value="ARCHIVED">Archived</option>
          </select>

          {/* Sort By */}
          <select
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as any)}
            className="px-3 py-2 border border-slate-200 rounded-xl text-xs font-medium text-slate-700 bg-white focus:outline-hidden focus:ring-2 focus:ring-indigo-500"
          >
            <option value="name">Sort by Name</option>
            <option value="tasks">Sort by Tasks</option>
            <option value="completion">Sort by Completion</option>
            <option value="members">Sort by Members</option>
          </select>

          {/* Grid/List View Toggle */}
          <div className="flex items-center bg-slate-100 p-1 rounded-xl border border-slate-200">
            <button
              onClick={() => setViewMode('grid')}
              className={cn(
                'p-1.5 rounded-lg transition-colors',
                viewMode === 'grid' ? 'bg-white shadow-xs text-indigo-600' : 'text-slate-500 hover:text-slate-900'
              )}
              title="Grid View"
            >
              <LayoutGrid className="w-4 h-4" />
            </button>
            <button
              onClick={() => setViewMode('list')}
              className={cn(
                'p-1.5 rounded-lg transition-colors',
                viewMode === 'list' ? 'bg-white shadow-xs text-indigo-600' : 'text-slate-500 hover:text-slate-900'
              )}
              title="List View"
            >
              <List className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>

      {/* Department Cards Grid / List */}
      {filteredDepartments.length > 0 ? (
        <div
          className={cn(
            viewMode === 'grid' ? 'grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5' : 'space-y-3'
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
        /* Empty State */
        <div className="bg-white border border-slate-200 rounded-3xl p-12 text-center shadow-xs">
          <div className="w-16 h-16 rounded-2xl bg-indigo-50 text-indigo-600 flex items-center justify-center mx-auto mb-4">
            <Building2 className="w-8 h-8" />
          </div>
          <h3 className="text-lg font-bold text-slate-900">No departments found</h3>
          <p className="text-sm text-slate-500 mt-1 max-w-sm mx-auto">
            {search || statusFilter !== 'ALL'
              ? 'No departments match your filter criteria. Try adjusting your search query.'
              : 'Create your first organizational department to group team members and assign tasks together.'}
          </p>
          <button
            onClick={() => setIsCreateOpen(true)}
            className="mt-6 inline-flex items-center space-x-2 px-5 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-sm font-semibold shadow-xs transition-colors"
          >
            <Plus className="w-4 h-4" />
            <span>Create Department</span>
          </button>
        </div>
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
        onTaskCreated={() => loadDepartments()}
      />

      {activeWorkspaceId && (
        <AddPersonModal
          isOpen={inviteOpen}
          onClose={() => setInviteOpen(false)}
          workspaceId={activeWorkspaceId}
          departments={departments}
          members={workspaceMembers}
          defaultInvitationType="DEPARTMENT_MEMBER"
          onInvited={() => loadDepartments()}
        />
      )}
    </div>
  );
}
