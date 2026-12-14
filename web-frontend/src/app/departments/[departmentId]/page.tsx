'use client';

import { DepartmentStructure } from '@/components/hierarchy/Hierarchy';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { DetailPageSkeleton } from '@/components/workspace-ui/Skeletons';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import {
  Building2,
  Users,
  ArrowLeft,
  Settings,
  BarChart3,
  ListTodo,
  History,
  Info,
  Plus,
  Search,
  Trash2,
  Calendar,
} from 'lucide-react';
import { Department, DepartmentActivity, DepartmentMember, DepartmentReports, DepartmentRole } from '@/types/department';
import { cn } from '@/lib/utils';
import { apiClient } from '@/lib/api/client';
import {
  describeSectionError,
  normalizeDepartment,
  normalizeDepartmentMember,
  normalizeDepartmentReports,
} from '@/lib/api/departments.normalize';
import { workspacesApi, WorkspaceMember } from '@/lib/api/workspaces.api';
import { tasksApi, TaskItem } from '@/lib/api/tasks.api';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import dynamic from 'next/dynamic';

// The task form, task drawer and dialogs load when first opened (premium UI phase 6)
const AdvancedAddTaskModal = dynamic(() => import('@/components/tasks/AdvancedAddTaskModal').then((m) => m.AdvancedAddTaskModal), { ssr: false });
const TaskDetailDrawer = dynamic(() => import('@/components/tasks/TaskDetailDrawer').then((m) => m.TaskDetailDrawer), { ssr: false });
const AddPersonModal = dynamic(() => import('@/components/people/AddPersonModal').then((m) => m.AddPersonModal), { ssr: false });
const modals = () => import('@/components/departments/DepartmentModals');
const EditDepartmentModal = dynamic(() => modals().then((m) => m.EditDepartmentModal), { ssr: false });
const DeleteDepartmentModal = dynamic(() => modals().then((m) => m.DeleteDepartmentModal), { ssr: false });
const ChangeManagerModal = dynamic(() => modals().then((m) => m.ChangeManagerModal), { ssr: false });
const AddMemberModal = dynamic(() => modals().then((m) => m.AddMemberModal), { ssr: false });

type TabType = 'overview' | 'members' | 'tasks' | 'activity' | 'reports' | 'settings';

export default function DepartmentDetailPage() {
  const router = useRouter();
  const params = useParams();
  const departmentId = String(params?.departmentId || '');
  const { activeWorkspaceId, workspaceEpoch, hasPermission, isModuleEnabled, hasResolvedContext } =
    useWorkspace();
  const canAddPerson = hasResolvedContext && hasPermission('invitation.create');
  const canManageMembers = hasResolvedContext && hasPermission('departments.manage_members');
  const canUpdateDepartment = hasResolvedContext && hasPermission('departments.update');
  const canCreateTask =
    hasResolvedContext && isModuleEnabled('tasks') && hasPermission('task.create');
  const canViewActivity = hasResolvedContext && hasPermission('activity.view');
  const canViewReports = hasResolvedContext && hasPermission('reports.view');

  const [activeTab, setActiveTab] = useState<TabType>('overview');
  const [dept, setDept] = useState<Department | null>(null);
  const [members, setMembers] = useState<DepartmentMember[]>([]);
  const [workspaceMembers, setWorkspaceMembers] = useState<WorkspaceMember[]>([]);
  const [tasks, setTasks] = useState<TaskItem[]>([]);
  const [activities, setActivities] = useState<DepartmentActivity[]>([]);
  const [reports, setReports] = useState<DepartmentReports | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [sectionErrors, setSectionErrors] = useState<string[]>([]);

  const [memberSearch, setMemberSearch] = useState('');
  const [taskSearch, setTaskSearch] = useState('');
  const [taskStatusFilter, setTaskStatusFilter] = useState('ALL');
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);

  // Settings form fields
  const [settingsName, setSettingsName] = useState('');
  const [settingsCode, setSettingsCode] = useState('');
  const [settingsDesc, setSettingsDesc] = useState('');
  const [savingSettings, setSavingSettings] = useState(false);

  // Modals
  const [isEditOpen, setIsEditOpen] = useState(false);
  const [isDeleteOpen, setIsDeleteOpen] = useState(false);
  const [isChangeHeadOpen, setIsChangeHeadOpen] = useState(false);
  const [isAddMemberOpen, setIsAddMemberOpen] = useState(false);
  const [isInviteModalOpen, setIsInviteModalOpen] = useState(false);
  const [isCreateTaskOpen, setIsCreateTaskOpen] = useState(false);

  const loadDepartmentData = useCallback(async () => {
    if (!departmentId) return;
    try {
      setLoading(true);
      setError(null);
      // Each section fails on its own and says why, instead of quietly showing an empty list.
      const failed: string[] = [];
      const section = <T,>(name: string, p: Promise<T>, fallback: T) =>
        p.catch((err) => {
          failed.push(describeSectionError(name, err));
          return fallback;
        });
      // People to pick from (add member, change head) load alongside the rest, not after it
      const wsMembersError = (err: unknown) => {
        failed.push(describeSectionError('workspace members', err));
        return [] as WorkspaceMember[];
      };
      const wsMembersEarly = activeWorkspaceId
        ? workspacesApi.getMembersAssignable(activeWorkspaceId).catch(wsMembersError)
        : null;
      const [deptRes, membersRes, tasksRes, actRes, reportsRes] = await Promise.all([
        apiClient<Record<string, any>>(`/departments/${departmentId}`).then(normalizeDepartment),
        section('members', apiClient<Record<string, any>[]>(`/departments/${departmentId}/members`), null),
        section('tasks', apiClient<TaskItem[]>(`/departments/${departmentId}/tasks`), [] as TaskItem[]),
        section('activity', apiClient<DepartmentActivity[]>(`/departments/${departmentId}/activity`), [] as DepartmentActivity[]),
        section('reports', apiClient<Record<string, any>>(`/departments/${departmentId}/reports`).then(normalizeDepartmentReports), null),
      ]);
      setSectionErrors(failed);

      setDept(deptRes);
      setSettingsName(deptRes.name || '');
      setSettingsCode(deptRes.code || '');
      setSettingsDesc(deptRes.description || '');
      setMembers(
        (Array.isArray(membersRes) ? membersRes : deptRes.members || []).map(normalizeDepartmentMember),
      );
      setTasks(Array.isArray(tasksRes) ? tasksRes : []);
      setActivities(Array.isArray(actRes) ? actRes : []);
      setReports(reportsRes);

      // Only used to pick people to add; the page still works without it. Without an active workspace id
      // (rare), fall back to the department's own workspace after it is known.
      const wsMems = wsMembersEarly
        ? await wsMembersEarly
        : deptRes.workspaceId
          ? await workspacesApi.getMembersAssignable(deptRes.workspaceId).catch(wsMembersError)
          : [];
      setWorkspaceMembers(Array.isArray(wsMems) ? wsMems : []);
      setSectionErrors([...failed]);
    } catch (err: any) {
      setError(err?.message || 'Failed to load department details.');
    } finally {
      setLoading(false);
    }
  }, [departmentId, activeWorkspaceId, workspaceEpoch]);

  useEffect(() => {
    loadDepartmentData();
  }, [loadDepartmentData]);

  const filteredMembers = useMemo(
    () =>
      members.filter(
        (m) =>
          (m.user?.displayName || '').toLowerCase().includes(memberSearch.toLowerCase()) ||
          m.departmentRole.toLowerCase().includes(memberSearch.toLowerCase()),
      ),
    [members, memberSearch],
  );

  const filteredTasks = useMemo(
    () =>
      tasks.filter((t) => {
        const matchesSearch =
          t.title.toLowerCase().includes(taskSearch.toLowerCase()) ||
          t.taskKey.toLowerCase().includes(taskSearch.toLowerCase());
        const matchesStatus =
          taskStatusFilter === 'ALL' || t.status?.category === taskStatusFilter;
        return matchesSearch && matchesStatus;
      }),
    [tasks, taskSearch, taskStatusFilter],
  );

  const handleRemoveMember = async (userId: string) => {
    if (!dept) return;
    await apiClient(`/departments/${dept.id}/members/${userId}`, { method: 'DELETE' });
    await loadDepartmentData();
  };

  const handleChangeRole = async (userId: string, newRole: DepartmentRole) => {
    if (!dept) return;
    await apiClient(`/departments/${dept.id}/members/${userId}/role`, {
      method: 'PATCH',
      body: JSON.stringify({ departmentRole: newRole }),
    });
    await loadDepartmentData();
  };

  const handleSaveSettings = async () => {
    if (!dept) return;
    try {
      setSavingSettings(true);
      await apiClient(`/departments/${dept.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          name: settingsName.trim(),
          code: settingsCode.trim(),
          description: settingsDesc.trim(),
        }),
      });
      await loadDepartmentData();
    } finally {
      setSavingSettings(false);
    }
  };

  if (loading && !dept) {
    return (
      <DetailPageSkeleton label="Loading department" />
    );
  }

  if (error || !dept) {
    return (
      <div className="p-8 rounded-2xl border border-destructive/20 bg-destructive/5 text-center space-y-3">
        <p className="text-sm font-semibold text-destructive">{error || 'Department not found.'}</p>
        <Link href="/departments" className="text-xs font-semibold text-primary hover:underline inline-block">
          &larr; Back to Departments
        </Link>
      </div>
    );
  }

  const metrics = dept.metrics ?? {
    totalTasks: tasks.length,
    completedTasks: tasks.filter((t) => t.status?.category === 'DONE').length,
    pendingTasks: tasks.filter((t) => t.status?.category !== 'DONE').length,
    overdueTasks: 0,
    completionRate: 0,
  };

  return (
    <div className="space-y-6">
      {sectionErrors.length > 0 && (
        <div role="alert" className="flex items-start justify-between gap-3 rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2.5 text-xs">
          <ul className="space-y-0.5 text-destructive">
            {sectionErrors.map((m) => (
              <li key={m}>{m}</li>
            ))}
          </ul>
          <button type="button" onClick={() => void loadDepartmentData()} className="shrink-0 font-medium text-foreground hover:underline">
            Retry
          </button>
        </div>
      )}
      {/* Breadcrumb & Navigation */}
      <div className="flex items-center space-x-2 text-sm text-slate-500">
        <Link
          href="/departments"
          className="hover:text-slate-900 flex items-center space-x-1 font-medium transition-colors"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>Departments</span>
        </Link>
        <span>/</span>
        <span className="font-semibold text-slate-900">{dept.name}</span>
        <span className="text-xs font-mono bg-slate-100 text-slate-600 px-2 py-0.5 rounded border border-slate-200">
          {dept.code}
        </span>
      </div>

      {/* Header Banner */}
      <div className="bg-white border border-slate-200 rounded-2xl p-6 shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex items-center space-x-4">
          <div
            className="w-16 h-16 rounded-2xl flex items-center justify-center text-white shadow-xs font-bold shrink-0"
            style={{ backgroundColor: dept.color || '#4f46e5' }}
          >
            <Building2 className="w-8 h-8" />
          </div>
          <div>
            <div className="flex items-center space-x-3">
              <h1 className="text-2xl font-bold text-slate-900">{dept.name}</h1>
              <span className="text-xs font-mono px-2 py-0.5 rounded bg-slate-100 text-slate-600 border border-slate-200 font-semibold">
                {dept.code}
              </span>
              <span
                className={cn(
                  'text-xs px-2.5 py-0.5 rounded-full border font-medium',
                  dept.status === 'ACTIVE'
                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                    : 'bg-slate-100 text-slate-600 border-slate-200',
                )}
              >
                {dept.status}
              </span>
            </div>
            <p className="text-sm text-slate-500 mt-1 max-w-2xl">
              {dept.description || 'No description provided.'}
            </p>
          </div>
        </div>

        <div className="flex items-center space-x-2.5 shrink-0">
          {hasPermission('reports.view') && (
            <Link
              href={`/reports?tab=tasks&view=departments&departmentId=${dept.id}`}
              className="inline-flex items-center space-x-1.5 px-3.5 py-2 border border-slate-200 hover:bg-slate-50 text-slate-700 rounded-xl text-sm font-semibold transition-colors"
            >
              <BarChart3 className="w-4 h-4" />
              <span>View Reports</span>
            </Link>
          )}
          {canAddPerson && (
            <button
            onClick={() => setIsInviteModalOpen(true)}
            className="inline-flex items-center space-x-1.5 px-3.5 py-2 border border-indigo-200 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 rounded-xl text-sm font-semibold transition-colors"
          >
            <Plus className="w-4 h-4" />
            <span>Add Person</span>
          </button>
          )}
          {canManageMembers && (
            <button
              onClick={() => setIsAddMemberOpen(true)}
              className="inline-flex items-center space-x-1.5 px-3.5 py-2 border border-slate-200 hover:bg-slate-50 text-slate-700 rounded-xl text-sm font-semibold transition-colors"
            >
              <Users className="w-4 h-4" />
              <span>Add Member</span>
            </button>
          )}
          {canCreateTask && (
            <button
              onClick={() => setIsCreateTaskOpen(true)}
              className="inline-flex items-center space-x-1.5 px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-sm font-semibold shadow-xs transition-colors"
            >
              <Plus className="w-4 h-4" />
              <span>Create Task</span>
            </button>
          )}
        </div>
      </div>

      {/* Tabs Navigation */}
      <div className="border-b border-slate-200">
        <nav className="flex space-x-8 -mb-px overflow-x-auto">
          {[
            { id: 'overview', label: 'Overview', icon: Info },
            { id: 'members', label: `Members (${members.length})`, icon: Users },
            { id: 'tasks', label: `Tasks (${tasks.length})`, icon: ListTodo },
            ...(canViewActivity ? [{ id: 'activity', label: 'Activity', icon: History }] : []),
            ...(canViewReports ? [{ id: 'reports', label: 'Reports', icon: BarChart3 }] : []),
            ...(canUpdateDepartment ? [{ id: 'settings', label: 'Settings', icon: Settings }] : []),
          ].map((tab) => {
            const Icon = tab.icon;
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                onClick={() => setActiveTab(tab.id as TabType)}
                className={cn(
                  'flex items-center space-x-2 py-3 px-1 border-b-2 text-sm font-medium transition-colors shrink-0',
                  isActive
                    ? 'border-indigo-600 text-indigo-600 font-semibold'
                    : 'border-transparent text-slate-500 hover:text-slate-800 hover:border-slate-300',
                )}
              >
                <Icon className="w-4 h-4" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </nav>
      </div>

      {/* Tab 1: Overview */}
      {activeTab === 'overview' && (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          <div className="md:col-span-2 space-y-6">
            <div className="bg-white border border-slate-200 rounded-2xl p-6 shadow-xs">
              <div className="flex items-center justify-between mb-4">
                <h3 className="font-bold text-slate-900 text-base">Task Health & Progress</h3>
                <span className="text-sm font-semibold text-indigo-600">
                  {metrics.completionRate}% Done
                </span>
              </div>
              <div className="h-3 w-full bg-slate-100 rounded-full overflow-hidden mb-6">
                <div
                  className="h-full bg-indigo-600 rounded-full transition-all duration-500"
                  style={{ width: `${metrics.completionRate}%` }}
                />
              </div>

              <div className="grid grid-cols-4 gap-3 text-center">
                <div className="p-3 bg-slate-50 rounded-xl border border-slate-100">
                  <span className="block text-lg font-bold text-slate-900">{metrics.totalTasks}</span>
                  <span className="text-xs text-slate-500">Total Tasks</span>
                </div>
                <div className="p-3 bg-slate-50 rounded-xl border border-slate-100">
                  <span className="block text-lg font-bold text-amber-600">{metrics.pendingTasks}</span>
                  <span className="text-xs text-slate-500">Pending</span>
                </div>
                <div className="p-3 bg-slate-50 rounded-xl border border-slate-100">
                  <span className="block text-lg font-bold text-emerald-600">{metrics.completedTasks}</span>
                  <span className="text-xs text-slate-500">Completed</span>
                </div>
                <div className="p-3 bg-slate-50 rounded-xl border border-slate-100">
                  <span className="block text-lg font-bold text-rose-600">{metrics.overdueTasks}</span>
                  <span className="text-xs text-slate-500">Overdue</span>
                </div>
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-2xl p-6 shadow-xs">
              <div className="flex items-center justify-between mb-4">
                <h3 className="font-bold text-slate-900 text-base">Assigned Tasks</h3>
                <button
                  onClick={() => setActiveTab('tasks')}
                  className="text-xs font-semibold text-indigo-600 hover:text-indigo-800"
                >
                  View all tasks &rarr;
                </button>
              </div>
              {tasks.length === 0 ? (
                <p className="text-xs text-slate-500 py-4">
                  No tasks assigned to this department yet.
                </p>
              ) : (
                <div className="divide-y divide-slate-100">
                  {tasks.slice(0, 5).map((task) => (
                    <div
                      key={task.id}
                      onClick={() => setSelectedTaskId(task.id)}
                      className="py-3 flex items-center justify-between gap-4 cursor-pointer hover:bg-slate-50 px-2 rounded-lg"
                    >
                      <div className="flex items-center space-x-3 min-w-0">
                        <span className="text-xs font-mono font-bold text-indigo-600 bg-indigo-50 px-2 py-0.5 rounded border border-indigo-100 shrink-0">
                          {task.taskKey}
                        </span>
                        <span className="text-sm font-medium text-slate-900 truncate">
                          {task.title}
                        </span>
                      </div>
                      <span className="text-xs px-2.5 py-0.5 rounded-full font-medium bg-slate-100 text-slate-600 shrink-0">
                        {task.priority}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          <div className="space-y-6">
            <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-xs">
              <div className="flex items-center justify-between mb-3">
                <h4 className="text-xs font-bold text-slate-500 uppercase tracking-wider">
                  Department Head
                </h4>
                {canUpdateDepartment && (
                  <button
                    onClick={() => setIsChangeHeadOpen(true)}
                    className="text-xs font-semibold text-indigo-600 hover:text-indigo-800"
                  >
                    Change
                  </button>
                )}
              </div>
              <div className="flex items-center space-x-3 p-3 bg-slate-50 rounded-xl border border-slate-100">
                <div className="w-10 h-10 rounded-full bg-indigo-600 text-white flex items-center justify-center font-bold text-sm">
                  {dept.manager?.displayName ? dept.manager.displayName.charAt(0) : '?'}
                </div>
                <div className="min-w-0">
                  <h5 className="font-bold text-slate-900 text-sm truncate">
                    {dept.manager?.displayName || 'Unassigned'}
                  </h5>
                  <p className="text-xs text-slate-500 truncate">
                    {dept.manager?.email || dept.manager?.phoneNumber || 'Select a department head'}
                  </p>
                </div>
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-xs space-y-4">
              <h4 className="text-xs font-bold text-slate-500 uppercase tracking-wider">
                Department Details
              </h4>
              <div className="space-y-3 text-sm">
                <div className="flex justify-between">
                  <span className="text-slate-500">Department Code</span>
                  <span className="font-mono font-semibold text-slate-900">{dept.code}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Total Members</span>
                  <span className="font-semibold text-slate-900">{members.length} employees</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Created Date</span>
                  <span className="text-slate-900">
                    {dept.createdAt ? new Date(dept.createdAt).toLocaleDateString() : '-'}
                  </span>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Tab 2: Members */}
      {activeTab === 'members' && (
        <div className="bg-white border border-slate-200 rounded-2xl shadow-xs overflow-hidden">
          <div className="p-5 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="relative flex-1 max-w-sm">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={memberSearch}
                onChange={(e) => setMemberSearch(e.target.value)}
                placeholder="Search department members..."
                className="w-full pl-9 pr-4 py-2 border border-slate-200 rounded-xl text-sm"
              />
            </div>
            <button
              onClick={() => setIsAddMemberOpen(true)}
              className="inline-flex items-center space-x-1.5 px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-sm font-semibold shadow-xs"
            >
              <Plus className="w-4 h-4" />
              <span>Add Member</span>
            </button>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm text-slate-600">
              <thead className="bg-slate-50 text-slate-500 font-semibold text-xs border-b border-slate-200 uppercase tracking-wider">
                <tr>
                  <th className="px-6 py-3.5">Employee</th>
                  <th className="px-6 py-3.5">Department Role</th>
                  <th className="px-6 py-3.5">Active Workload</th>
                  <th className="px-6 py-3.5">Joined Date</th>
                  <th className="px-6 py-3.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredMembers.length > 0 ? (
                  filteredMembers.map((member) => (
                    <tr key={member.id} className="hover:bg-slate-50/70 transition-colors">
                      <td className="px-6 py-4 flex items-center space-x-3">
                        <div className="w-9 h-9 rounded-full bg-indigo-100 text-indigo-700 flex items-center justify-center font-bold text-xs">
                          {(member.user?.displayName || 'M').charAt(0)}
                        </div>
                        <div>
                          <div className="font-bold text-slate-900">
                            {member.user?.displayName || member.userId}
                          </div>
                          <div className="text-xs text-slate-400">
                            {member.user?.email || member.user?.phoneNumber || ''}
                          </div>
                        </div>
                      </td>
                      <td className="px-6 py-4">
                        <span className="text-xs px-2.5 py-0.5 rounded-full font-semibold bg-slate-100 text-slate-700 border border-slate-200">
                          {member.departmentRole}
                        </span>
                      </td>
                      <td className="px-6 py-4 font-semibold text-slate-800">
                        {member.activeWorkload || 0} active tasks
                      </td>
                      <td className="px-6 py-4 text-xs text-slate-500">
                        {member.joinedAt ? new Date(member.joinedAt).toLocaleDateString() : '-'}
                      </td>
                      <td className="px-6 py-4 text-right space-x-2">
                        {canManageMembers ? (
                          <>
                            <select
                              value={member.departmentRole}
                              onChange={(e) => handleChangeRole(member.userId, e.target.value as DepartmentRole)}
                              className="px-2 py-1 text-xs border border-slate-200 rounded-lg text-slate-600 bg-white"
                            >
                              <option value="MEMBER">Member</option>
                              <option value="MANAGER">Manager</option>
                              <option value="HEAD">Head</option>
                            </select>
                            <button
                              onClick={() => handleRemoveMember(member.userId)}
                              className="p-1 hover:text-rose-600 rounded-lg text-slate-400"
                              title="Remove from department"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </>
                        ) : (
                          <span className="text-xs text-slate-400">Read only</span>
                        )}
                      </td>
                    </tr>
                  ))
                ) : (
                  <tr>
                    <td colSpan={5} className="text-center py-8 text-slate-500">
                      No members in this department yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Tab 3: Tasks */}
      {activeTab === 'tasks' && (
        <div className="bg-white border border-slate-200 rounded-2xl shadow-xs overflow-hidden">
          <div className="p-5 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center space-x-3 flex-1 max-w-md">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={taskSearch}
                  onChange={(e) => setTaskSearch(e.target.value)}
                  placeholder="Search department tasks..."
                  className="w-full pl-9 pr-4 py-2 border border-slate-200 rounded-xl text-sm"
                />
              </div>
              <select
                value={taskStatusFilter}
                onChange={(e) => setTaskStatusFilter(e.target.value)}
                className="px-3 py-2 border border-slate-200 rounded-xl text-xs font-medium text-slate-700 bg-white"
              >
                <option value="ALL">All Statuses</option>
                <option value="NOT_STARTED">Not Started</option>
                <option value="ACTIVE">In Progress</option>
                <option value="DONE">Done</option>
              </select>
            </div>

            {canCreateTask && (
              <button
                onClick={() => setIsCreateTaskOpen(true)}
                className="inline-flex items-center space-x-1.5 px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-sm font-semibold shadow-xs shrink-0"
              >
                <Plus className="w-4 h-4" />
                <span>Create Task</span>
              </button>
            )}
          </div>

          <div className="divide-y divide-slate-100">
            {filteredTasks.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">
                No department tasks matched your filter criteria.
              </div>
            ) : (
              filteredTasks.map((task) => (
                <div
                  key={task.id}
                  onClick={() => setSelectedTaskId(task.id)}
                  className="p-4 hover:bg-slate-50 transition-colors flex flex-col md:flex-row md:items-center justify-between gap-3 cursor-pointer"
                >
                  <div className="flex items-center space-x-3 min-w-0">
                    <span className="text-xs font-mono font-bold text-indigo-600 bg-indigo-50 px-2.5 py-1 rounded-md border border-indigo-100 shrink-0">
                      {task.taskKey}
                    </span>
                    <span className="font-semibold text-slate-900 text-sm truncate">
                      {task.title}
                    </span>
                  </div>

                  <div className="flex items-center space-x-4 text-xs text-slate-600 shrink-0">
                    <span className="px-2.5 py-0.5 rounded-full font-medium border bg-slate-100 text-slate-700 border-slate-200">
                      {task.status?.name || 'Open'}
                    </span>
                    <span className="px-2 py-0.5 rounded-md font-bold bg-slate-100 text-slate-600">
                      {task.priority}
                    </span>
                    {task.dueDate && (
                      <span className="text-slate-500 font-medium inline-flex items-center gap-1">
                        <Calendar className="w-3.5 h-3.5" />
                        {new Date(task.dueDate).toLocaleDateString()}
                      </span>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* Tab 4: Activity */}
      {activeTab === 'activity' && (
        <div className="bg-white border border-slate-200 rounded-2xl p-6 shadow-xs">
          <h3 className="font-bold text-slate-900 text-base mb-6">Department Audit Timeline</h3>
          {activities.length === 0 ? (
            <p className="text-xs text-slate-500">No recorded department activity yet.</p>
          ) : (
            <div className="relative pl-6 space-y-6 before:absolute before:left-2.5 before:top-2 before:bottom-2 before:w-0.5 before:bg-slate-200">
              {activities.map((act) => (
                <div key={act.id} className="relative flex items-start space-x-4">
                  <div className="absolute -left-6 top-1 w-3 h-3 rounded-full bg-indigo-600 ring-4 ring-white" />
                  <div>
                    <p className="text-sm text-slate-900 font-medium">{act.activityType}</p>
                    <p className="text-xs text-slate-400 mt-0.5">
                      by <span className="font-semibold text-slate-700">{act.actor?.displayName || act.actorId}</span>{' '}
                      &bull; {new Date(act.createdAt).toLocaleString()}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Tab 5: Reports */}
      {activeTab === 'reports' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            <div className="bg-white border border-slate-200 rounded-2xl p-6 shadow-xs">
              <h4 className="text-xs font-bold text-slate-500 uppercase tracking-wider mb-2">
                Completion Rate
              </h4>
              <div className="text-3xl font-extrabold text-indigo-600">
                {reports?.completionRate ?? metrics.completionRate}%
              </div>
              <p className="text-xs text-slate-400 mt-1">
                {reports?.completedTasks ?? metrics.completedTasks} out of{' '}
                {reports?.totalTasks ?? metrics.totalTasks} tasks resolved
              </p>
            </div>

            <div className="bg-white border border-slate-200 rounded-2xl p-6 shadow-xs">
              <h4 className="text-xs font-bold text-slate-500 uppercase tracking-wider mb-2">
                Active Member Workload
              </h4>
              <div className="text-3xl font-extrabold text-slate-900">
                {((reports?.pendingTasks ?? metrics.pendingTasks) / Math.max(members.length, 1)).toFixed(1)}
              </div>
              <p className="text-xs text-slate-400 mt-1">Avg pending tasks per member</p>
            </div>

            <div className="bg-white border border-slate-200 rounded-2xl p-6 shadow-xs">
              <h4 className="text-xs font-bold text-slate-500 uppercase tracking-wider mb-2">
                Overdue Tasks
              </h4>
              <div className="text-3xl font-extrabold text-rose-600">
                {reports?.overdueTasks ?? metrics.overdueTasks}
              </div>
              <p className="text-xs text-slate-400 mt-1">Tasks needing attention</p>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-2xl p-6 shadow-xs">
            <h4 className="font-bold text-slate-900 text-base mb-4">
              Member Task Distribution Leaderboard
            </h4>
            {(() => {
              const rows = reports
                ? [...reports.memberWorkload].sort((a, b) => b.activeTasks - a.activeTasks)
                : members.map((m) => ({
                    userId: m.userId,
                    displayName: m.user?.displayName || m.userId,
                    role: m.departmentRole,
                    activeTasks: m.activeWorkload || 0,
                    completedTasks: 0,
                    overdueTasks: 0,
                  }));
              const peak = Math.max(1, ...rows.map((r) => r.activeTasks));
              if (rows.length === 0) {
                return <p className="text-xs text-slate-500">No members in this department yet.</p>;
              }
              return (
                <div className="space-y-4">
                  {rows.map((r) => (
                    <div key={r.userId}>
                      <div className="flex justify-between text-xs font-semibold text-slate-700 mb-1">
                        <span>
                          {r.displayName} ({r.role})
                        </span>
                        <span>
                          {r.activeTasks} active
                          {reports ? ` · ${r.completedTasks} done` : ''}
                          {r.overdueTasks ? ` · ${r.overdueTasks} overdue` : ''}
                        </span>
                      </div>
                      <div className="h-2 w-full bg-slate-100 rounded-full overflow-hidden">
                        <div
                          className="h-full bg-indigo-600 rounded-full"
                          style={{ width: `${Math.round((r.activeTasks / peak) * 100)}%` }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              );
            })()}
          </div>
        </div>
      )}

      {/* Tab 6: Settings */}
      {activeTab === 'settings' && canUpdateDepartment && (
        <div className="space-y-6">
          <DepartmentStructure departmentId={dept.id} workspaceId={activeWorkspaceId || dept.workspaceId} />
          <div className="bg-white border border-slate-200 rounded-2xl p-6 shadow-xs">
            <h3 className="font-bold text-slate-900 text-base mb-4">Department Configuration</h3>
            <div className="space-y-4 max-w-xl">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Department Name
                </label>
                <input
                  type="text"
                  value={settingsName}
                  onChange={(e) => setSettingsName(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg text-sm"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Code</label>
                <input
                  type="text"
                  value={settingsCode}
                  onChange={(e) => setSettingsCode(e.target.value.toUpperCase())}
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg text-sm font-mono uppercase"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Description</label>
                <textarea
                  value={settingsDesc}
                  onChange={(e) => setSettingsDesc(e.target.value)}
                  rows={3}
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg text-sm"
                />
              </div>

              <button
                onClick={handleSaveSettings}
                disabled={savingSettings}
                className="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-sm font-semibold disabled:opacity-50"
              >
                {savingSettings ? 'Saving...' : 'Save Changes'}
              </button>
            </div>
          </div>

          <div className="bg-rose-50 border border-rose-200 rounded-2xl p-6 shadow-xs">
            <h3 className="font-bold text-rose-900 text-base mb-1">Danger Zone</h3>
            <p className="text-xs text-rose-700 mb-4">
              Archiving or deleting this department preserves all historical tasks and employee records.
            </p>
            <div className="flex items-center space-x-3">
              <button
                onClick={async () => {
                  const endpoint = dept.status === 'ARCHIVED' ? 'restore' : 'archive';
                  await apiClient(`/departments/${dept.id}/${endpoint}`, { method: 'POST' });
                  await loadDepartmentData();
                }}
                className="px-4 py-2 bg-white border border-rose-300 text-rose-700 hover:bg-rose-100 rounded-lg text-sm font-semibold"
              >
                {dept.status === 'ARCHIVED' ? 'Restore Department' : 'Archive Department'}
              </button>
              <button
                onClick={() => setIsDeleteOpen(true)}
                className="px-4 py-2 bg-rose-600 hover:bg-rose-700 text-white rounded-lg text-sm font-semibold"
              >
                Delete Department
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modals */}
      {isEditOpen && (
        <EditDepartmentModal
          isOpen
          onClose={() => setIsEditOpen(false)}
          department={dept}
          onUpdate={async (id, payload) => {
            await apiClient(`/departments/${id}`, {
              method: 'PATCH',
              body: JSON.stringify(payload),
            });
            await loadDepartmentData();
          }}
        />
      )}

      {isDeleteOpen && (
        <DeleteDepartmentModal
          isOpen
          onClose={() => setIsDeleteOpen(false)}
          department={dept}
          onConfirm={async (id) => {
            await apiClient(`/departments/${id}`, { method: 'DELETE' });
            router.push('/departments');
          }}
        />
      )}

      {isChangeHeadOpen && (
        <ChangeManagerModal
          isOpen
          onClose={() => setIsChangeHeadOpen(false)}
          department={dept}
          members={workspaceMembers}
          onSave={async (id, managerId) => {
            await apiClient(`/departments/${id}/manager`, {
              method: 'POST',
              body: JSON.stringify({ managerId }),
            });
            await loadDepartmentData();
          }}
        />
      )}

      {isAddMemberOpen && (
        <AddMemberModal
          isOpen
          onClose={() => setIsAddMemberOpen(false)}
          department={dept}
          members={workspaceMembers}
          onAdd={async (id, payload) => {
            await apiClient(`/departments/${id}/members`, {
              method: 'POST',
              body: JSON.stringify(payload),
            });
            await loadDepartmentData();
          }}
        />
      )}

      {isCreateTaskOpen && (
        <AdvancedAddTaskModal
          isOpen
          onClose={() => setIsCreateTaskOpen(false)}
          workspaceId={activeWorkspaceId || dept.workspaceId}
          defaultDepartmentId={dept.id}
          sourceModule="DEPARTMENT"
          sourceRecordId={dept.id}
          onTaskCreated={() => loadDepartmentData()}
        />
      )}

      {selectedTaskId && (
        <TaskDetailDrawer
          taskId={selectedTaskId}
          isOpen
          onClose={() => setSelectedTaskId(null)}
          workspaceId={activeWorkspaceId || dept.workspaceId}
          onTaskUpdated={() => loadDepartmentData()}
        />
      )}

      {(activeWorkspaceId || dept.workspaceId) && isInviteModalOpen && (
        <AddPersonModal
          isOpen
          onClose={() => setIsInviteModalOpen(false)}
          workspaceId={activeWorkspaceId || dept.workspaceId}
          departments={[dept]}
          members={workspaceMembers}
          defaultInvitationType="DEPARTMENT_MEMBER"
          defaultDepartmentId={dept.id}
          onInvited={() => loadDepartmentData()}
        />
      )}
    </div>
  );
}
