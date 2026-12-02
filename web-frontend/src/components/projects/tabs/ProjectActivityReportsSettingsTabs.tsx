'use client';

import { ProjectApprovalSettings } from '@/components/hierarchy/Hierarchy';
import React, { useEffect, useState, useCallback } from 'react';
import {
  Activity,
  BarChart3,
  Settings,
  Download,
  Copy,
  BookmarkPlus,
  Archive,
  RotateCcw,
  Trash2,
  AlertCircle,
  Lock,
  Globe,
  Shield,
  Sliders,
  Bell,
  Briefcase,
  History,
  FileJson,
} from 'lucide-react';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Input } from '@/components/ui/Input';
import {
  projectsApi,
  Project,
  ProjectActivity,
  ProjectProgressStatus,
  ProgressCalculationMode,
  TaskAssignmentPolicy,
  ProjectProgressHistoryEntry,
  ProjectNotificationPreference,
} from '@/lib/api/projects.api';
import { workspacesApi, WorkspaceMember } from '@/lib/api/workspaces.api';

// ==========================================
// 1. ACTIVITY TAB (FILTERABLE)
// ==========================================

export function ProjectActivityTab({ projectId }: { projectId: string }) {
  const [activities, setActivities] = useState<ProjectActivity[]>([]);
  const [loading, setLoading] = useState(true);
  const [activityTypeFilter, setActivityTypeFilter] = useState('');
  const [dateFrom, setDateFrom] = useState('');

  const loadActivity = useCallback(async () => {
    setLoading(true);
    try {
      const list = await projectsApi.getActivity(projectId, {
        activityType: activityTypeFilter || undefined,
        dateFrom: dateFrom ? new Date(dateFrom).toISOString() : undefined,
        limit: 120,
      }).catch(() => []);
      setActivities(list || []);
    } finally {
      setLoading(false);
    }
  }, [projectId, activityTypeFilter, dateFrom]);

  useEffect(() => {
    loadActivity();
  }, [loadActivity]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <select
          value={activityTypeFilter}
          onChange={(e) => setActivityTypeFilter(e.target.value)}
          className="h-8 rounded-lg border border-border bg-input px-2.5 text-xs"
        >
          <option value="">All Event Types</option>
          <option value="project">Project Changes</option>
          <option value="task">Tasks & Approvals</option>
          <option value="client">Client Portal & Sign-offs</option>
          <option value="milestone">Milestones</option>
          <option value="file">Files & Versions</option>
          <option value="member">Team & Departments</option>
        </select>
        <input
          type="date"
          value={dateFrom}
          onChange={(e) => setDateFrom(e.target.value)}
          className="h-8 rounded-lg border border-border bg-input px-2.5 text-xs"
          title="Filter from date"
        />
        {(activityTypeFilter || dateFrom) && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => {
              setActivityTypeFilter('');
              setDateFrom('');
            }}
            className="h-8 text-xs"
          >
            Reset
          </Button>
        )}
      </div>

      <Card className="p-5 space-y-3">
        <div className="flex items-center justify-between border-b border-border pb-3">
          <h3 className="text-sm font-bold text-foreground flex items-center gap-1.5">
            <Activity className="w-4 h-4 text-primary" />
            <span>Project Audit & Activity Timeline</span>
          </h3>
          <span className="text-xs text-muted-foreground">{activities.length} recorded events</span>
        </div>

        {loading ? (
          <div className="p-8 text-center text-xs text-muted-foreground">Loading activity log...</div>
        ) : activities.length === 0 ? (
          <p className="text-xs text-muted-foreground py-8 text-center">No project activity matches this filter.</p>
        ) : (
          <div className="divide-y divide-border">
            {activities.map((a) => (
              <div key={a.id} className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                <div className="space-y-0.5">
                  <div>
                    <span className="font-bold text-foreground">{a.actor?.displayName || 'System'}</span>{' '}
                    <span className="text-muted-foreground">{a.activityType.replace(/\./g, ' ')}</span>
                    {a.fieldChanged && <Badge variant="outline" className="ml-2 text-[10px]">{a.fieldChanged}</Badge>}
                  </div>
                  {(a.previousValue || a.newValue) && (
                    <p className="text-[11px] text-muted-foreground">
                      {a.previousValue && <span className="line-through mr-2 text-destructive/80">{a.previousValue}</span>}
                      {a.newValue && <span className="text-emerald-600 font-medium">{a.newValue}</span>}
                    </p>
                  )}
                </div>
                <span className="text-[10px] font-mono text-muted-foreground shrink-0">
                  {new Date(a.createdAt).toLocaleString()}
                </span>
              </div>
            ))}
          </div>
        )}
      </Card>
    </div>
  );
}

// ==========================================
// 2. REPORTS TAB (CONSOLIDATED INTO SETTINGS / DRAWER OR SUBVIEW)
// ==========================================

export function ProjectReportsTab({
  project,
  departments,
  members,
}: {
  project: Project;
  departments: any[];
  members: any[];
}) {
  const [report, setReport] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [filterDept, setFilterDept] = useState('');
  const [filterMember, setFilterMember] = useState('');
  const [filterPriority, setFilterPriority] = useState('');
  const [filterStatusCat, setFilterStatusCat] = useState('');

  const loadReports = async () => {
    setLoading(true);
    try {
      const params: Record<string, string> = {};
      if (filterDept) params.departmentId = filterDept;
      if (filterMember) params.employeeId = filterMember;
      if (filterPriority) params.priority = filterPriority;
      if (filterStatusCat) params.statusCategory = filterStatusCat;
      const res = await projectsApi.getReports(project.id, params).catch(() => null);
      setReport(res);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadReports();
  }, [project.id, filterDept, filterMember, filterPriority, filterStatusCat]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h4 className="text-sm font-bold text-foreground flex items-center gap-1.5">
            <BarChart3 className="w-4 h-4 text-primary" />
            <span>Reports & CSV Analytics</span>
          </h4>
        </div>
        <Button
          size="sm"
          variant="outline"
          onClick={() => projectsApi.downloadReportCsv(project.id, `${project.slug}-report.csv`)}
          className="h-8 text-xs gap-1.5"
        >
          <Download className="w-3.5 h-3.5" />
          <span>Export CSV Report</span>
        </Button>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
        <select value={filterDept} onChange={(e) => setFilterDept(e.target.value)} className="h-8 rounded-lg border border-border bg-input px-2 text-xs">
          <option value="">All Departments</option>
          {departments.map((d) => (
            <option key={d.departmentId} value={d.departmentId}>{d.department?.name || d.name}</option>
          ))}
        </select>
        <select value={filterMember} onChange={(e) => setFilterMember(e.target.value)} className="h-8 rounded-lg border border-border bg-input px-2 text-xs">
          <option value="">All Members</option>
          {members.map((m) => (
            <option key={m.userId} value={m.userId}>{m.user?.displayName || m.userId}</option>
          ))}
        </select>
        <select value={filterPriority} onChange={(e) => setFilterPriority(e.target.value)} className="h-8 rounded-lg border border-border bg-input px-2 text-xs">
          <option value="">All Priorities</option>
          <option value="URGENT">Urgent</option>
          <option value="HIGH">High</option>
          <option value="MEDIUM">Medium</option>
          <option value="LOW">Low</option>
        </select>
        <select value={filterStatusCat} onChange={(e) => setFilterStatusCat(e.target.value)} className="h-8 rounded-lg border border-border bg-input px-2 text-xs">
          <option value="">All Status Categories</option>
          <option value="NOT_STARTED">Not Started</option>
          <option value="ACTIVE">In Progress</option>
          <option value="DONE">Done</option>
        </select>
      </div>

      {loading ? (
        <div className="p-6 text-center text-xs text-muted-foreground">Generating report...</div>
      ) : report ? (() => {
        const metrics = report?.metrics || {
          totalTasks: report?.projectCompletionReport?.totalTasks ?? report?.projectCompletionReport?.totalEligibleTasks ?? 0,
          completedTasks: report?.projectCompletionReport?.completedTasks ?? 0,
          completionRate: report?.projectCompletionReport?.completionPercentage ?? (
            report?.projectCompletionReport?.totalEligibleTasks
              ? Math.round(((report?.projectCompletionReport?.completedTasks || 0) / report?.projectCompletionReport?.totalEligibleTasks) * 100)
              : 0
          ),
          overdueTasks: report?.projectCompletionReport?.overdueTasks ?? 0,
          totalTrackedHours: report?.hoursComparisonReport?.actualHoursLogged ?? report?.timeTrackingSummary?.totalLoggedHours ?? 0,
        };

        return (
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
            {[
              { label: 'Tasks', value: metrics.totalTasks ?? 0 },
              { label: 'Completed', value: metrics.completedTasks ?? 0 },
              { label: 'Completion rate', value: `${metrics.completionRate ?? 0}%` },
              { label: 'Overdue', value: metrics.overdueTasks ?? 0 },
              { label: 'Tracked hours', value: `${metrics.totalTrackedHours ?? 0}h` },
            ].map((m) => (
              <Card key={m.label} className="p-3.5 text-center bg-surface border border-border rounded-xl">
                <p className="text-[11px] font-medium text-muted-foreground">{m.label}</p>
                <p className="text-lg font-semibold font-mono tabular-nums mt-1 text-foreground">{m.value}</p>
              </Card>
            ))}
          </div>
        );
      })() : null}
    </div>
  );
}

// ==========================================
// 3. SETTINGS TAB (COMPREHENSIVE CONTROL PANEL)
// ==========================================

export function ProjectSettingsTab({
  project,
  canManageSettings,
  onUpdated,
  onDuplicate,
  onSaveTemplate,
  onDelete,
}: {
  project: Project;
  canManageSettings: boolean;
  onUpdated: () => void;
  onDuplicate: () => void;
  onSaveTemplate: () => void;
  onDelete: () => void;
}) {
  const [name, setName] = useState(project.name);
  const [description, setDescription] = useState((project.description || '').replace(/<[^>]+>/g, ' ').trim());
  const [startDate, setStartDate] = useState(project.startDate ? project.startDate.slice(0, 10) : '');
  const [dueDate, setDueDate] = useState(project.dueDate ? project.dueDate.slice(0, 10) : '');
  const [priority, setPriority] = useState(project.priority || 'MEDIUM');
  const [status, setStatus] = useState(project.status);
  const [visibility, setVisibility] = useState<'PUBLIC' | 'PRIVATE' | 'RESTRICTED'>(
    project.visibility === 'WORKSPACE' ? 'PUBLIC' : (project.visibility as any),
  );
  const [clientPortalEnabled, setClientPortalEnabled] = useState(project.clientPortalEnabled !== false);

  // Progress settings & history
  const [progressCalcMode, setProgressCalcMode] = useState<ProgressCalculationMode>(
    project.progressCalculationMode || 'AUTOMATIC',
  );
  const [progressMode, setProgressMode] = useState(project.progressMode || 'TASK_COUNT');
  const [manualPct, setManualPct] = useState<number>(Math.round(project.progress || 0));
  const [manualStatus, setManualStatus] = useState<ProjectProgressStatus>(project.progressStatus || 'IN_PROGRESS');
  const [manualNote, setManualNote] = useState('');
  const [progressHistory, setProgressHistory] = useState<ProjectProgressHistoryEntry[]>([]);

  // Task Assignment Rules
  const [taskAssignmentPolicy, setTaskAssignmentPolicy] = useState<TaskAssignmentPolicy>(
    project.taskAssignmentPolicy || 'ANY_WORKSPACE_MEMBER',
  );
  const [allowedUserIds, setAllowedUserIds] = useState<string[]>([]);
  const [allowedDeptIds, setAllowedDeptIds] = useState<string[]>([]);
  const [wsMembers, setWsMembers] = useState<WorkspaceMember[]>([]);
  const [wsDepartments, setWsDepartments] = useState<any[]>([]);

  // Notification Preferences
  const [notifPref, setNotifPref] = useState<ProjectNotificationPreference>({
    inAppEnabled: true,
    emailEnabled: true,
    whatsappEnabled: false,
    frequency: 'INSTANT',
  });

  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    Promise.all([
      projectsApi.getProgressHistory(project.id).catch(() => []),
      projectsApi.getNotificationPreferences(project.id).catch(() => null),
      workspacesApi.getMembers(project.workspaceId).catch(() => []),
      workspacesApi.getDepartments(project.workspaceId).catch(() => []),
    ]).then(([hist, prefs, mList, dList]) => {
      setProgressHistory(hist || []);
      if (prefs) setNotifPref(prefs);
      setWsMembers(mList || []);
      setWsDepartments(dList || []);
    });

    try {
      setAllowedUserIds(project.allowedAssigneeUserIds ? JSON.parse(project.allowedAssigneeUserIds) : []);
    } catch {
      setAllowedUserIds([]);
    }
    try {
      setAllowedDeptIds(project.allowedAssigneeDeptIds ? JSON.parse(project.allowedAssigneeDeptIds) : []);
    } catch {
      setAllowedDeptIds([]);
    }
  }, [project.id, project.workspaceId, project.allowedAssigneeUserIds, project.allowedAssigneeDeptIds]);

  const handleSaveGeneral = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      setSaving(true);
      setError(null);
      setMsg(null);
      await projectsApi.updateProject(project.id, {
        name: name.trim(),
        description: description.trim() || null,
        startDate: startDate ? new Date(startDate).toISOString() : null,
        dueDate: dueDate ? new Date(dueDate).toISOString() : null,
        priority,
        status,
        progressCalculationMode: progressCalcMode,
        progressMode,
        clientPortalEnabled,
      });
      await projectsApi.updateAccess(project.id, {
        visibility,
        taskAssignmentPolicy,
        allowedAssigneeUserIds: allowedUserIds,
        allowedAssigneeDeptIds: allowedDeptIds,
        clientPortalEnabled,
      });
      setMsg('Project configuration saved.');
      onUpdated();
    } catch (err: any) {
      setError(err?.message || 'Failed to update settings');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveManualProgress = async () => {
    try {
      setSaving(true);
      await projectsApi.updateManualProgress(project.id, {
        progress: Number(manualPct),
        progressStatus: manualStatus,
        note: manualNote.trim() || undefined,
      });
      setManualNote('');
      const hist = await projectsApi.getProgressHistory(project.id).catch(() => []);
      setProgressHistory(hist || []);
      setMsg('Manual progress updated & recorded.');
      onUpdated();
    } catch (err: any) {
      setError(err?.message || 'Failed to save manual progress');
    } finally {
      setSaving(false);
    }
  };

  const handleExportJson = async () => {
    const data = await projectsApi.exportProjectData(project.id);
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${project.slug || 'project'}-export.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      {msg && (
        <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/20 text-xs text-emerald-600">
          {msg}
        </div>
      )}
      {error && (
        <div className="p-3 rounded-xl bg-destructive/10 border border-destructive/20 text-xs text-destructive flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* General, Progress & Access Configuration */}
      <form onSubmit={handleSaveGeneral} className="space-y-5">
        <Card className="p-5 space-y-4">
          <h3 className="text-sm font-bold text-foreground flex items-center gap-1.5">
            <Settings className="w-4 h-4 text-primary" />
            <span>General Project Settings</span>
          </h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <div className="sm:col-span-2">
              <label className="font-semibold block mb-1">Project Name</label>
              <Input value={name} onChange={(e) => setName(e.target.value)} disabled={!canManageSettings} />
            </div>
            <div className="sm:col-span-2">
              <label className="font-semibold block mb-1">Description</label>
              <textarea
                rows={2}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                disabled={!canManageSettings}
                className="w-full rounded-xl border border-border bg-input p-2.5 text-xs"
              />
            </div>
            <div>
              <label className="font-semibold block mb-1">Start Date</label>
              <input
                type="date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                disabled={!canManageSettings}
                className="w-full h-9 rounded-xl border border-border bg-input px-3"
              />
            </div>
            <div>
              <label className="font-semibold block mb-1">Due Date</label>
              <input
                type="date"
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
                disabled={!canManageSettings}
                className="w-full h-9 rounded-xl border border-border bg-input px-3"
              />
            </div>
            <div>
              <label className="font-semibold block mb-1">Priority</label>
              <select
                value={priority}
                onChange={(e) => setPriority(e.target.value as any)}
                disabled={!canManageSettings}
                className="w-full h-9 rounded-xl border border-border bg-input px-3"
              >
                <option value="LOW">Low</option>
                <option value="MEDIUM">Medium</option>
                <option value="HIGH">High</option>
                <option value="URGENT">Urgent</option>
              </select>
            </div>
            <div>
              <label className="font-semibold block mb-1">Lifecycle Status</label>
              <select
                value={status}
                onChange={(e) => setStatus(e.target.value as any)}
                disabled={!canManageSettings}
                className="w-full h-9 rounded-lg border border-border bg-surface px-3 text-xs text-foreground"
              >
                {project.status === 'ACTIVE' && <option value="ACTIVE">Active</option>}
                <option value="PLANNING">Planning</option>
                <option value="IN_PROGRESS">In progress</option>
                <option value="ON_HOLD">On hold</option>
                <option value="UNDER_REVIEW">Under review</option>
                <option value="COMPLETED">Completed</option>
                <option value="CANCELLED">Cancelled</option>
                <option value="ARCHIVED">Archived</option>
              </select>
            </div>
          </div>
        </Card>

        {/* Access & Client Portal Controls */}
        <Card className="p-5 space-y-4">
          <h3 className="text-sm font-bold text-foreground flex items-center gap-1.5">
            <Shield className="w-4 h-4 text-primary" />
            <span>Visibility, Client Portal & Task Assignment Rules</span>
          </h3>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            {(
              [
                { id: 'PUBLIC', label: 'Public', desc: 'All workspace members', icon: Globe },
                { id: 'PRIVATE', label: 'Private', desc: 'Explicit project members only', icon: Lock },
                { id: 'RESTRICTED', label: 'Restricted', desc: 'Authorized departments & members', icon: Shield },
              ] as const
            ).map((v) => {
              const Icon = v.icon;
              return (
                <button
                  key={v.id}
                  type="button"
                  disabled={!canManageSettings}
                  onClick={() => setVisibility(v.id)}
                  className={`p-3 rounded-xl border text-left transition-colors ${
                    visibility === v.id ? 'border-primary bg-primary/5' : 'border-border'
                  }`}
                >
                  <div className="flex items-center gap-1.5 font-bold text-xs">
                    <Icon className="w-3.5 h-3.5" /> {v.label}
                  </div>
                  <p className="text-[11px] text-muted-foreground mt-0.5">{v.desc}</p>
                </button>
              );
            })}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-border text-xs">
            <div>
              <label className="font-semibold block mb-1 flex items-center gap-1">
                <Sliders className="w-3.5 h-3.5 text-primary" /> Who Can Be Assigned Project Tasks?
              </label>
              <select
                value={taskAssignmentPolicy}
                onChange={(e) => setTaskAssignmentPolicy(e.target.value as TaskAssignmentPolicy)}
                disabled={!canManageSettings}
                className="w-full h-9 rounded-xl border border-border bg-input px-3"
              >
                <option value="ANY_WORKSPACE_MEMBER">Any Workspace Member</option>
                <option value="PROJECT_MEMBERS_ONLY">Project Members & Connected Departments Only</option>
                <option value="SELECTED_DEPARTMENTS_ONLY">Selected Departments Only</option>
                <option value="SELECTED_EMPLOYEES_ONLY">Selected Employees Only</option>
              </select>
            </div>

            <div className="flex items-end pb-1">
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={clientPortalEnabled}
                  disabled={!canManageSettings}
                  onChange={(e) => setClientPortalEnabled(e.target.checked)}
                />
                <Briefcase className="w-3.5 h-3.5 text-amber-500" />
                <span className="font-semibold">Enable External Client Portal for this project</span>
              </label>
            </div>
          </div>

          {taskAssignmentPolicy === 'SELECTED_DEPARTMENTS_ONLY' && (
            <div className="flex flex-wrap gap-1.5">
              {wsDepartments.map((d) => (
                <label key={d.id} className="flex items-center gap-1.5 px-2 py-1 rounded border border-border text-xs cursor-pointer">
                  <input
                    type="checkbox"
                    checked={allowedDeptIds.includes(d.id)}
                    onChange={(e) =>
                      setAllowedDeptIds(
                        e.target.checked ? [...allowedDeptIds, d.id] : allowedDeptIds.filter((x) => x !== d.id),
                      )
                    }
                  />
                  <span>{d.name}</span>
                </label>
              ))}
            </div>
          )}

          {taskAssignmentPolicy === 'SELECTED_EMPLOYEES_ONLY' && (
            <div className="max-h-32 overflow-y-auto flex flex-wrap gap-1.5 p-2 rounded-xl border border-border">
              {wsMembers.map((m) => (
                <label key={m.userId} className="flex items-center gap-1.5 px-2 py-1 rounded border border-border text-xs cursor-pointer">
                  <input
                    type="checkbox"
                    checked={allowedUserIds.includes(m.userId)}
                    onChange={(e) =>
                      setAllowedUserIds(
                        e.target.checked ? [...allowedUserIds, m.userId] : allowedUserIds.filter((x) => x !== m.userId),
                      )
                    }
                  />
                  <span>{m.user.displayName || m.user.phoneNumber}</span>
                </label>
              ))}
            </div>
          )}
        </Card>

        {/* Progress Mode Configuration */}
        <Card className="p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-foreground">Progress Calculation & Manual Override</h3>
              <p className="text-xs text-muted-foreground">
                Automatic mode calculates completion excluding cancelled or approval-pending tasks. Manual mode preserves owner updates with history.
              </p>
            </div>
            <div className="flex items-center gap-2">
              {(['AUTOMATIC', 'MANUAL'] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  disabled={!canManageSettings}
                  onClick={() => setProgressCalcMode(m)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold border ${
                    progressCalcMode === m ? 'bg-primary text-primary-foreground border-primary' : 'border-border'
                  }`}
                >
                  {m === 'AUTOMATIC' ? 'Automatic' : 'Manual'}
                </button>
              ))}
            </div>
          </div>

          {progressCalcMode === 'AUTOMATIC' ? (
            <div className="text-xs">
              <label className="font-semibold block mb-1">Automatic Weighting Formula</label>
              <select
                value={progressMode}
                onChange={(e) => setProgressMode(e.target.value as any)}
                disabled={!canManageSettings}
                className="h-9 rounded-xl border border-border bg-input px-3"
              >
                <option value="TASK_COUNT">Task Completion Count (Excludes Cancelled & Unapproved)</option>
                <option value="MILESTONE_BASED">Milestone Weighted Progress</option>
                <option value="WEIGHTED">Task Complexity Weights</option>
              </select>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 p-3 rounded-xl bg-muted/30 border border-border text-xs items-end">
              <div>
                <label className="font-semibold block mb-1">Progress %</label>
                <Input
                  type="number"
                  min={0}
                  max={100}
                  value={manualPct}
                  onChange={(e) => setManualPct(Number(e.target.value))}
                />
              </div>
              <div>
                <label className="font-semibold block mb-1">Health Status</label>
                <select
                  value={manualStatus}
                  onChange={(e) => setManualStatus(e.target.value as ProjectProgressStatus)}
                  className="w-full h-9 rounded-xl border border-border bg-input px-2.5"
                >
                  <option value="NOT_STARTED">Not Started</option>
                  <option value="IN_PROGRESS">In Progress</option>
                  <option value="ON_TRACK">On Track</option>
                  <option value="AT_RISK">At Risk</option>
                  <option value="DELAYED">Delayed</option>
                  <option value="COMPLETED">Completed</option>
                </select>
              </div>
              <div>
                <label className="font-semibold block mb-1">Update Note</label>
                <Input value={manualNote} onChange={(e) => setManualNote(e.target.value)} placeholder="Reason..." />
              </div>
              <Button type="button" size="sm" onClick={handleSaveManualProgress} isLoading={saving}>
                Record Manual Progress
              </Button>
            </div>
          )}

          {progressHistory.length > 0 && (
            <div className="pt-2 border-t border-border space-y-1.5">
              <p className="text-[11px] font-bold uppercase text-muted-foreground flex items-center gap-1">
                <History className="w-3 h-3" /> Progress Update History
              </p>
              <div className="max-h-32 overflow-y-auto divide-y divide-border text-xs">
                {progressHistory.map((h) => (
                  <div key={h.id} className="py-1.5 flex items-center justify-between gap-2">
                    <span>
                      <strong>{h.actor?.displayName || 'User'}</strong>: {h.previousProgress}% ({h.previousStatus}) →{' '}
                      <strong>{h.newProgress}% ({h.newStatus})</strong>
                      {h.note ? ` — "${h.note}"` : ''}
                    </span>
                    <span className="text-[10px] font-mono text-muted-foreground">
                      {new Date(h.createdAt).toLocaleDateString()}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </Card>

        {canManageSettings && (
          <div className="flex justify-end">
            <Button type="submit" size="sm" isLoading={saving}>
              Save All Project Settings
            </Button>
          </div>
        )}
      </form>

      <ProjectApprovalSettings projectId={project.id} workspaceId={project.workspaceId} />

      {/* Personal Notification Preferences for this Project */}
      <Card className="p-5 space-y-3 text-xs">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-bold text-foreground flex items-center gap-1.5">
            <Bell className="w-4 h-4 text-primary" />
            <span>Your Project Notification Preferences</span>
          </h3>
          <Button
            size="sm"
            variant="outline"
            onClick={async () => {
              await projectsApi.updateNotificationPreferences(project.id, notifPref);
              setMsg('Notification preferences updated.');
            }}
            className="h-7 text-xs"
          >
            Save Notification Rules
          </Button>
        </div>
        <div className="flex flex-wrap items-center gap-5">
          <label className="flex items-center gap-1.5 cursor-pointer">
            <input
              type="checkbox"
              checked={notifPref.inAppEnabled}
              onChange={(e) => setNotifPref({ ...notifPref, inAppEnabled: e.target.checked })}
            />
            <span>In-app notifications</span>
          </label>
          <label className="flex items-center gap-1.5 cursor-pointer">
            <input
              type="checkbox"
              checked={notifPref.emailEnabled}
              onChange={(e) => setNotifPref({ ...notifPref, emailEnabled: e.target.checked })}
            />
            <span>Email updates</span>
          </label>
          <label className="flex items-center gap-1.5 cursor-pointer">
            <input
              type="checkbox"
              checked={notifPref.whatsappEnabled}
              onChange={(e) => setNotifPref({ ...notifPref, whatsappEnabled: e.target.checked })}
            />
            <span>WhatsApp updates</span>
          </label>
          <select
            value={notifPref.frequency}
            onChange={(e) => setNotifPref({ ...notifPref, frequency: e.target.value })}
            className="h-8 rounded-lg border border-border bg-input px-2.5"
          >
            <option value="INSTANT">Instant Alerts</option>
            <option value="IMPORTANT_ONLY">Important Events Only</option>
            <option value="DAILY_SUMMARY">Daily Digest</option>
            <option value="WEEKLY_SUMMARY">Weekly Digest</option>
          </select>
        </div>
      </Card>

      {/* Consolidated Reports & Export */}
      <Card className="p-5">
        <ProjectReportsTab
          project={project}
          departments={project.departments || []}
          members={project.members || []}
        />
      </Card>

      {/* Lifecycle Actions */}
      {canManageSettings && (
        <Card className="p-5 space-y-3 border-destructive/20">
          <h3 className="text-sm font-bold text-foreground">Data Export & Project Lifecycle</h3>
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" size="sm" onClick={handleExportJson} className="gap-1.5 text-xs">
              <FileJson className="w-3.5 h-3.5" /> Export Full Project JSON
            </Button>
            <Button type="button" variant="outline" size="sm" onClick={onDuplicate} className="gap-1.5 text-xs">
              <Copy className="w-3.5 h-3.5" /> Duplicate Project
            </Button>
            <Button type="button" variant="outline" size="sm" onClick={onSaveTemplate} className="gap-1.5 text-xs">
              <BookmarkPlus className="w-3.5 h-3.5" /> Save as Template
            </Button>
            {project.status === 'ARCHIVED' ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={async () => {
                  await projectsApi.restoreProject(project.id);
                  onUpdated();
                }}
                className="gap-1.5 text-xs"
              >
                <RotateCcw className="w-3.5 h-3.5" /> Restore Project
              </Button>
            ) : (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={async () => {
                  await projectsApi.archiveProject(project.id);
                  onUpdated();
                }}
                className="gap-1.5 text-xs"
              >
                <Archive className="w-3.5 h-3.5" /> Archive Project
              </Button>
            )}
            <Button type="button" variant="destructive" size="sm" onClick={onDelete} className="gap-1.5 text-xs">
              <Trash2 className="w-3.5 h-3.5" /> Delete Project
            </Button>
          </div>
        </Card>
      )}
    </div>
  );
}
