'use client';

import React, { useState, useEffect, useCallback, Suspense } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import {
  Sliders,
  Bell,
  FileCheck2,
  CheckSquare,
  Filter,
  Gauge,
  Timer,
  Clock,
  Columns3,
  ArrowLeft,
  History,
  CheckCircle2,
  Loader2,
  AlertCircle,
  RotateCcw,
} from 'lucide-react';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/Dialog';
import {
  taskSettingsApi,
  WorkspaceTaskSettingsBundle,
} from '@/lib/api/task-settings.api';
import { projectsApi } from '@/lib/api/projects.api';
import { workspacesApi } from '@/lib/api/workspaces.api';
import { RemindersTab } from '@/components/settings/tasks/RemindersTab';
import { ApprovalTab } from '@/components/settings/tasks/ApprovalTab';
import { ChecklistsTab } from '@/components/settings/tasks/ChecklistsTab';
import { FiltersDefaultsTab } from '@/components/settings/tasks/FiltersDefaultsTab';
import { WorkloadTab } from '@/components/settings/tasks/WorkloadTab';
import { TimeTrackingTab } from '@/components/settings/tasks/TimeTrackingTab';
import { DueTimeTab } from '@/components/settings/tasks/DueTimeTab';
import { FieldsTab } from '@/components/settings/tasks/FieldsTab';

type TabId =
  | 'reminders'
  | 'approval'
  | 'checklists'
  | 'filters'
  | 'workload'
  | 'time-tracking'
  | 'fields'
  | 'due-time';

const TABS: Array<{ id: TabId; label: string; icon: any }> = [
  { id: 'reminders', label: 'Reminders', icon: Bell },
  { id: 'approval', label: 'Approvals', icon: FileCheck2 },
  { id: 'checklists', label: 'Checklists', icon: CheckSquare },
  { id: 'filters', label: 'Filters', icon: Filter },
  { id: 'workload', label: 'Workload', icon: Gauge },
  { id: 'time-tracking', label: 'Time Tracking', icon: Timer },
  { id: 'fields', label: 'Fields', icon: Columns3 },
  { id: 'due-time', label: 'Default due time', icon: Clock },
];

function TasksSettingsInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { activeWorkspace, activeWorkspaceId, workspaceEpoch, hasPermission } = useWorkspace();
  // Everybody has a due time of their own; the rest of this page belongs to people who manage settings
  const manager = hasPermission('settings.update');

  const initialTab = (searchParams.get('tab') as TabId) || 'reminders';
  const [activeTab, setActiveTab] = useState<TabId>(
    TABS.some((t) => t.id === initialTab) ? initialTab : 'reminders',
  );

  // Scoped Hierarchy preview
  const [scopeProjectId, setScopeProjectId] = useState('');
  const [scopeDeptId, setScopeDeptId] = useState('');
  const [projects, setProjects] = useState<any[]>([]);
  const [departments, setDepartments] = useState<any[]>([]);

  const [bundle, setBundle] = useState<WorkspaceTaskSettingsBundle | null>(null);
  const [loading, setLoading] = useState(true);
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const [showAuditModal, setShowAuditModal] = useState(false);
  const [auditLogs, setAuditLogs] = useState<any[]>([]);

  const tabs = TABS.filter(
    (t) =>
      manager ||
      t.id === 'due-time' ||
      (t.id === 'approval' && (hasPermission('approval_rule.edit') || hasPermission('approval.manage'))) ||
      (t.id === 'fields' && Boolean(bundle?.capabilities?.canManageFields)),
  );
  const shownTab: TabId = tabs.some((t) => t.id === activeTab) ? activeTab : 'due-time';

  const loadBundle = useCallback(async () => {
    if (!activeWorkspaceId) {
      setLoading(false);
      return;
    }
    try {
      setLoading(true);
      const [b, projs, depts] = await Promise.all([
        taskSettingsApi.getBundle(activeWorkspaceId, {
          projectId: scopeProjectId || undefined,
          departmentId: scopeDeptId || undefined,
        }),
        projectsApi.getProjects(activeWorkspaceId).catch(() => []),
        workspacesApi.getDepartments(activeWorkspaceId).catch(() => []),
      ]);
      setBundle(b);
      setProjects(projs);
      setDepartments(depts);
    } catch (err: any) {
      setSaveState('error');
      setStatusMessage(err?.message || 'Unable to load Tasks Settings');
    } finally {
      setLoading(false);
    }
  }, [activeWorkspaceId, workspaceEpoch, scopeProjectId, scopeDeptId]);

  useEffect(() => {
    loadBundle();
  }, [loadBundle]);

  const handleTabSelect = (id: TabId) => {
    setActiveTab(id);
    const params = new URLSearchParams(searchParams.toString());
    params.set('tab', id);
    router.replace(`/settings/tasks?${params.toString()}`);
  };

  const handleStatusChange = (state: 'idle' | 'saving' | 'saved' | 'error', msg?: string) => {
    setSaveState(state);
    if (msg) setStatusMessage(msg);
    if (state === 'saved') {
      setTimeout(() => setSaveState('idle'), 2500);
    }
  };

  const handleUpdatedBundle = (updated: WorkspaceTaskSettingsBundle, msg?: string) => {
    setBundle(updated);
    if (msg) setStatusMessage(msg);
  };

  const openAuditHistory = async () => {
    if (!activeWorkspaceId) return;
    setShowAuditModal(true);
    const logs = await taskSettingsApi.getAuditLogs(activeWorkspaceId).catch(() => []);
    setAuditLogs(logs);
  };

  return (
    <div className="space-y-6 max-w-6xl">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-border pb-5">
        <div>
          <div className="flex items-center gap-2 text-xs text-muted-foreground mb-1.5">
            <Link href="/settings" className="hover:text-foreground inline-flex items-center gap-1">
              <ArrowLeft className="w-3.5 h-3.5" /> Settings
            </Link>
            <span>/</span>
            <span className="text-foreground font-medium">
              {activeWorkspace?.name || 'Workspace'}
            </span>
          </div>
          <h1 className="text-2xl font-extrabold text-foreground tracking-tight flex items-center gap-2.5">
            <Sliders className="w-6 h-6 text-primary" />
            <span>Tasks Settings</span>
          </h1>
          <p className="text-xs text-muted-foreground mt-1">
            {manager
              ? 'Configure task fields, workload rules, approvals, reminders, checklists, time tracking, saved filters and default due times.'
              : 'Your own defaults for new tasks.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {saveState === 'saving' && (
            <Badge variant="outline" className="gap-1.5 text-xs">
              <Loader2 className="w-3 h-3 animate-spin" /> Saving...
            </Badge>
          )}
          {saveState === 'saved' && (
            <Badge role="status" variant="success" className="gap-1.5 text-xs">
              <CheckCircle2 className="w-3 h-3" /> {statusMessage || 'Saved'}
            </Badge>
          )}
          {saveState === 'error' && (
            <Badge role="alert" variant="destructive" className="gap-1.5 text-xs">
              <AlertCircle className="w-3 h-3" /> {statusMessage || 'Save error'}
            </Badge>
          )}
          {manager && (
            <Button variant="outline" size="sm" onClick={openAuditHistory} className="text-xs gap-1.5">
              <History className="w-3.5 h-3.5" /> Audit History
            </Button>
          )}
        </div>
      </div>

      {/* Hierarchy Scope Preview Bar */}
      {manager && shownTab !== 'fields' && shownTab !== 'due-time' && (
      <div className="p-3.5 rounded-2xl border border-border bg-muted/20 flex flex-wrap items-center justify-between gap-3 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-semibold text-foreground">Configuration Context Preview:</span>
          <select
            value={scopeDeptId}
            onChange={(e) => setScopeDeptId(e.target.value)}
            className="h-8 px-2.5 rounded-lg border border-border bg-card text-foreground"
          >
            <option value="">All Departments (Workspace Default)</option>
            {departments.map((d) => (
              <option key={d.id} value={d.id}>
                Dept: {d.name}
              </option>
            ))}
          </select>
          <select
            value={scopeProjectId}
            onChange={(e) => setScopeProjectId(e.target.value)}
            className="h-8 px-2.5 rounded-lg border border-border bg-card text-foreground"
          >
            <option value="">All Projects (Workspace Default)</option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                Project: {p.name}
              </option>
            ))}
          </select>
          {(scopeDeptId || scopeProjectId) && (
            <Button
              size="sm"
              variant="ghost"
              className="h-8 text-xs gap-1"
              onClick={async () => {
                if (activeWorkspaceId && scopeProjectId) {
                  await taskSettingsApi.resetScopedOverride(activeWorkspaceId, 'PROJECT', scopeProjectId);
                }
                if (activeWorkspaceId && scopeDeptId) {
                  await taskSettingsApi.resetScopedOverride(activeWorkspaceId, 'DEPARTMENT', scopeDeptId);
                }
                setScopeDeptId('');
                setScopeProjectId('');
              }}
            >
              <RotateCcw className="w-3 h-3" /> Reset Overrides
            </Button>
          )}
        </div>
        <span className="text-[11px] text-muted-foreground">
          Hierarchy: Platform &rarr; Workspace &rarr; Department &rarr; Project &rarr; Template &rarr; Just Me &rarr; Task
        </span>
      </div>
      )}

      {/* Navigation Tabs */}
      <div className="border-b border-border flex space-x-2 overflow-x-auto pb-0.5">
        {tabs.map((tab) => {
          const Icon = tab.icon;
          const active = shownTab === tab.id;
          return (
            <button
              key={tab.id}
              ref={active ? (el) => el?.scrollIntoView({ block: 'nearest', inline: 'nearest' }) : undefined}
              aria-current={active ? 'page' : undefined}
              onClick={() => handleTabSelect(tab.id)}
              className={`py-3 px-3 text-xs font-semibold border-b-2 flex items-center gap-2 transition-colors cursor-pointer shrink-0 whitespace-nowrap ${
                active
                  ? 'border-primary text-primary'
                  : 'border-transparent text-muted-foreground hover:text-foreground'
              }`}
            >
              <Icon className="w-4 h-4" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* Active Tab Content */}
      {loading || !bundle || !activeWorkspaceId ? (
        <div className="py-16 text-center text-xs text-muted-foreground">
          Loading centralized workspace task settings...
        </div>
      ) : (
        <div>
          {shownTab === 'reminders' && (
            <RemindersTab
              workspaceId={activeWorkspaceId}
              bundle={bundle}
              onUpdated={handleUpdatedBundle}
              onStatusChange={handleStatusChange}
            />
          )}
          {shownTab === 'approval' && (
            <ApprovalTab workspaceId={activeWorkspaceId} onStatusChange={handleStatusChange} />
          )}
          {shownTab === 'checklists' && (
            <ChecklistsTab
              workspaceId={activeWorkspaceId}
              bundle={bundle}
              onUpdated={handleUpdatedBundle}
              onStatusChange={handleStatusChange}
            />
          )}
          {shownTab === 'filters' && (
            <FiltersDefaultsTab
              workspaceId={activeWorkspaceId}
              bundle={bundle}
              onUpdated={handleUpdatedBundle}
              onStatusChange={handleStatusChange}
            />
          )}
          {shownTab === 'workload' && (
            <WorkloadTab
              workspaceId={activeWorkspaceId}
              bundle={bundle}
              onUpdated={handleUpdatedBundle}
              onStatusChange={handleStatusChange}
            />
          )}
          {shownTab === 'time-tracking' && (
            <TimeTrackingTab
              workspaceId={activeWorkspaceId}
              bundle={bundle}
              onUpdated={handleUpdatedBundle}
              onStatusChange={handleStatusChange}
            />
          )}
          {shownTab === 'fields' && (
            <FieldsTab
              workspaceId={activeWorkspaceId}
              bundle={bundle}
              onStatusChange={handleStatusChange}
            />
          )}
          {shownTab === 'due-time' && (
            <DueTimeTab key={activeWorkspaceId} workspaceId={activeWorkspaceId} onStatusChange={handleStatusChange} />
          )}
        </div>
      )}

      {/* Audit Log Trail Dialog */}
      <Dialog open={showAuditModal} onOpenChange={(o) => !o && setShowAuditModal(false)}>
        <DialogContent className="max-w-2xl max-h-[80vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Task Settings Change History</DialogTitle>
          </DialogHeader>
          <div className="space-y-2 text-xs">
            {auditLogs.length === 0 ? (
              <p className="py-6 text-center text-muted-foreground">No task settings changes logged yet.</p>
            ) : (
              auditLogs.map((log) => (
                <div key={log.id} className="p-3 rounded-xl border border-border bg-surface space-y-1">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <Badge variant="outline" className="text-[10px]">
                        {log.section}
                      </Badge>
                      <span className="font-bold text-foreground">{log.action}</span>
                    </div>
                    <span className="text-[10px] text-muted-foreground">
                      {new Date(log.createdAt).toLocaleString()}
                    </span>
                  </div>
                  <p className="text-[11px] text-muted-foreground">
                    Actor: {log.actor?.displayName || log.actor?.phoneNumber || log.actorId} • Scope: {log.scopeType}
                  </p>
                </div>
              ))
            )}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

export default function TasksSettingsPage() {
  return (
    <Suspense fallback={<div className="p-8 text-xs text-muted-foreground">Loading Tasks Settings...</div>}>
      <TasksSettingsInner />
    </Suspense>
  );
}
