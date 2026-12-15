'use client';

import React, { useState, useEffect, useCallback, Suspense } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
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
import { IconBadge, PageHero, PremiumPage, SegmentedTabs, premiumCard, premiumControl } from '@/components/premium/kit';
import { cn } from '@/lib/utils';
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
    <PremiumPage flush width="max-w-6xl" className="mx-0">
      {/* Header */}
      <PageHero
        icon={Sliders}
        crumbs={[{ label: 'Settings', href: '/settings' }, { label: activeWorkspace?.name || 'Workspace' }, { label: 'Tasks settings' }]}
        title="Tasks settings"
        description={
          manager
            ? 'Configure task fields, workload rules, approvals, reminders, checklists, time tracking, saved filters and default due times.'
            : 'Your own defaults for new tasks.'
        }
        actions={
          <>
            {saveState === 'saving' && (
              <span role="status" className="inline-flex items-center gap-1.5 rounded-full bg-muted px-2.5 py-1 text-xs font-medium text-muted-foreground">
                <Loader2 className="h-3 w-3 animate-spin" /> Saving…
              </span>
            )}
            {saveState === 'saved' && (
              <span role="status" className="inline-flex items-center gap-1.5 rounded-full bg-success/10 px-2.5 py-1 text-xs font-medium text-success-ink ring-1 ring-inset ring-success/20">
                <CheckCircle2 className="h-3 w-3" /> {statusMessage || 'Saved'}
              </span>
            )}
            {saveState === 'error' && (
              <span role="alert" className="inline-flex items-center gap-1.5 rounded-full bg-destructive/10 px-2.5 py-1 text-xs font-medium text-destructive-ink ring-1 ring-inset ring-destructive/20">
                <AlertCircle className="h-3 w-3" /> {statusMessage || 'Save error'}
              </span>
            )}
            {manager && (
              <Button variant="outline" size="sm" onClick={openAuditHistory} className="gap-1.5 text-xs">
                <History className="h-3.5 w-3.5" strokeWidth={1.75} /> Audit history
              </Button>
            )}
          </>
        }
      />

      {/* Hierarchy Scope Preview Bar */}
      {manager && shownTab !== 'fields' && shownTab !== 'due-time' && (
      <div className={cn(premiumCard, 'flex flex-wrap items-center justify-between gap-3 border-primary/15 bg-primary/[0.025] p-4 text-xs')}>
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-2 font-semibold text-foreground">
            <IconBadge icon={Filter} size="sm" />
            Configuration context preview
          </span>
          <select
            value={scopeDeptId}
            onChange={(e) => setScopeDeptId(e.target.value)}
            aria-label="Department scope"
            className={cn(premiumControl, 'h-9 w-auto bg-surface text-xs')}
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
            aria-label="Project scope"
            className={cn(premiumControl, 'h-9 w-auto bg-surface text-xs')}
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
      <SegmentedTabs
        label="Tasks settings sections"
        mode="nav"
        value={shownTab}
        onChange={(id) => handleTabSelect(id)}
        items={tabs.map((t) => ({ id: t.id, label: t.label, icon: t.icon }))}
      />

      {/* Active Tab Content */}
      {loading || !bundle || !activeWorkspaceId ? (
        <div className={cn(premiumCard, 'flex items-center justify-center gap-2 py-16 text-xs text-muted-foreground')} aria-busy="true">
          <Loader2 className="h-4 w-4 animate-spin text-primary-ink" />
          Loading centralized workspace task settings…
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
                <div key={log.id} className="space-y-1 rounded-xl border border-border/70 bg-surface p-3.5 transition-colors hover:bg-muted/30">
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
    </PremiumPage>
  );
}

export default function TasksSettingsPage() {
  return (
    <Suspense fallback={<div className="p-8 text-xs text-muted-foreground">Loading Tasks Settings...</div>}>
      <TasksSettingsInner />
    </Suspense>
  );
}
