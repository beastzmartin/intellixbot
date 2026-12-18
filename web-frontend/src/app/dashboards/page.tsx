'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  AlertCircle,
  Building2,
  FolderKanban,
  Globe,
  LayoutDashboard,
  Lock,
  Plus,
  RefreshCw,
  Settings2,
  Star,
  Trash2,
} from 'lucide-react';
import { useAuth } from '@/lib/auth/AuthContext';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import {
  dashboardsApi,
  Dashboard,
  CreateWidgetDto,
  CustomWidgetType,
  DashboardFilterOptionsResponse,
} from '@/lib/api/dashboards.api';
import {
  canCreatePersonalDashboard,
  canCreateSharedDashboard,
  canMutateCustomDashboard,
  isSharedCustomDashboard,
  partitionCustomDashboards,
} from '@/lib/workspace/custom-dashboard-permissions';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { Skeleton } from '@/components/ui/Skeleton';
import { EmptyStatePanel } from '@/components/ui/EmptyIllustration';
import { ConfirmDialog } from '@/components/automations/shared';
import { cn } from '@/lib/utils';

type DashboardScopeOption = 'PERSONAL' | 'WORKSPACE' | 'PROJECT' | 'DEPARTMENT';
type WidgetColSpanOption = 4 | 6 | 8 | 12;

const WIDGET_TYPE_OPTIONS: Array<{
  value: CustomWidgetType;
  label: string;
  description: string;
}> = [
  { value: 'KPI_CARD', label: 'KPI Metric Card', description: 'Open, completed, overdue and completion rate' },
  { value: 'TASK_LIST', label: 'Open Task List', description: 'Upcoming open tasks scoped to this board' },
  { value: 'BAR_CHART', label: 'Priority Breakdown Bar', description: 'Task distribution across priorities' },
  { value: 'DONUT_CHART', label: 'Status Category Donut', description: 'Task counts across workflow categories' },
  { value: 'LINE_CHART', label: 'Completion Velocity Trend', description: 'Daily created vs completed tasks over time' },
  { value: 'WORKLOAD_SUMMARY', label: 'Team Workload Summary', description: 'Active and overdue tasks per teammate (requires workload permission)' },
  { value: 'APPROVAL_QUEUE', label: 'Approval Queue Feed', description: 'Pending approval requests assigned to you' },
  { value: 'RECENT_ACTIVITY', label: 'Recent Activity Feed', description: 'Latest task updates visible to you (requires activity permission)' },
];

const COL_SPAN_CLASS: Record<WidgetColSpanOption, string> = {
  4: 'md:col-span-6 lg:col-span-4',
  6: 'md:col-span-6 lg:col-span-6',
  8: 'md:col-span-12 lg:col-span-8',
  12: 'md:col-span-12 lg:col-span-12',
};

function resolveColSpanClass(colSpan?: number | null): string {
  if (colSpan === 6 || colSpan === 8 || colSpan === 12) return COL_SPAN_CLASS[colSpan];
  return COL_SPAN_CLASS[4];
}

export default function DashboardsPage() {
  const { user } = useAuth();
  const {
    activeWorkspace,
    activeWorkspaceId,
    activePermissionMatrix,
    hasResolvedContext,
    isLoading: workspaceLoading,
    isSwitching,
    isExternalClientOnly,
    hasPermission,
    refreshContext,
  } = useWorkspace();

  const [dashboards, setDashboards] = useState<Dashboard[]>([]);
  const [currentDashboard, setCurrentDashboard] = useState<Dashboard | null>(null);
  const [widgetData, setWidgetData] = useState<Record<string, any>>({});
  const [queryLoading, setQueryLoading] = useState(false);
  const [refreshedAt, setRefreshedAt] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [filterOptions, setFilterOptions] = useState<DashboardFilterOptionsResponse | null>(null);

  const [showCreateModal, setShowCreateModal] = useState(false);
  const [newName, setNewName] = useState('');
  const [newDescription, setNewDescription] = useState('');
  const [newVisibility, setNewVisibility] = useState<'PRIVATE' | 'WORKSPACE'>('PRIVATE');
  const [newScopeType, setNewScopeType] = useState<DashboardScopeOption>('PERSONAL');
  const [newScopeId, setNewScopeId] = useState('');
  const [newIsDefault, setNewIsDefault] = useState(false);
  const [creatingDashboard, setCreatingDashboard] = useState(false);

  const [showEditModal, setShowEditModal] = useState(false);
  const [editName, setEditName] = useState('');
  const [editDescription, setEditDescription] = useState('');
  const [editVisibility, setEditVisibility] = useState<'PRIVATE' | 'WORKSPACE'>('PRIVATE');
  const [editScopeType, setEditScopeType] = useState<DashboardScopeOption>('PERSONAL');
  const [editScopeId, setEditScopeId] = useState('');
  const [editIsDefault, setEditIsDefault] = useState(false);
  const [savingEdit, setSavingEdit] = useState(false);

  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [deletingDashboard, setDeletingDashboard] = useState(false);

  const [showAddWidgetModal, setShowAddWidgetModal] = useState(false);
  const [widgetTitle, setWidgetTitle] = useState('');
  const [widgetType, setWidgetType] = useState<CustomWidgetType>('KPI_CARD');
  const [widgetColSpan, setWidgetColSpan] = useState<WidgetColSpanOption>(4);
  const [widgetLimit, setWidgetLimit] = useState<number>(8);
  const [widgetDays, setWidgetDays] = useState<number>(14);
  const [addingWidget, setAddingWidget] = useState(false);

  const contextSettled =
    hasResolvedContext &&
    !workspaceLoading &&
    !isSwitching &&
    Boolean(activeWorkspaceId) &&
    !isExternalClientOnly;

  const memberTypeUpper = (
    activePermissionMatrix?.memberType ||
    activePermissionMatrix?.role?.key ||
    ''
  ).toUpperCase();

  const isGuest = memberTypeUpper === 'GUEST' || memberTypeUpper === 'PROJECT_COLLABORATOR';

  const isPersonalWorkspace = (activeWorkspace?.type || '').toUpperCase() === 'PERSONAL';

  const canReadCustomDashboards =
    contextSettled &&
    !isGuest &&
    (hasPermission('dashboard.view') || hasPermission('dashboard.manage'));

  const canCreatePersonal = canCreatePersonalDashboard({
    hasResolvedContext: contextSettled,
    isGuest,
    isExternalClientOnly,
    hasPermission,
  });

  const canCreateShared = canCreateSharedDashboard({
    hasResolvedContext: contextSettled,
    isGuest,
    isExternalClientOnly,
    workspaceType: activeWorkspace?.type,
    hasPermission,
  });

  const canEditCurrent = canMutateCustomDashboard({
    dashboard: currentDashboard,
    currentUserId: user?.id,
    hasResolvedContext: contextSettled,
    isGuest,
    isExternalClientOnly,
    hasPermission,
  });

  const { personalDashboards, sharedDashboards } = useMemo(
    () => partitionCustomDashboards(dashboards, user?.id),
    [dashboards, user?.id],
  );

  const loadScopeOptions = useCallback(async () => {
    if (!activeWorkspaceId || isPersonalWorkspace || !canReadCustomDashboards) {
      setFilterOptions(null);
      return;
    }
    try {
      const opts = await dashboardsApi.getFilterOptions(activeWorkspaceId);
      setFilterOptions(opts);
    } catch {
      setFilterOptions(null);
    }
  }, [activeWorkspaceId, isPersonalWorkspace, canReadCustomDashboards]);

  const loadWidgetData = useCallback(
    async (dashboard: Dashboard | null) => {
      if (!activeWorkspaceId || !dashboard || !dashboard.widgets?.length) {
        setWidgetData({});
        setRefreshedAt(null);
        return;
      }
      try {
        setQueryLoading(true);
        const queryRes = await dashboardsApi.queryDashboardData(activeWorkspaceId, dashboard.id);
        setWidgetData(queryRes?.widgetData || {});
        setRefreshedAt(queryRes?.refreshedAt || null);
      } catch (err: any) {
        if (err?.status === 403 || err?.statusCode === 403) {
          void refreshContext();
        }
        setError(err?.message || 'Unable to load widget data.');
      } finally {
        setQueryLoading(false);
      }
    },
    [activeWorkspaceId, refreshContext],
  );

  const selectDashboard = useCallback(
    async (dashboardId: string) => {
      if (!activeWorkspaceId) return;
      try {
        setError(null);
        const full = await dashboardsApi.getDashboard(activeWorkspaceId, dashboardId);
        setCurrentDashboard(full);
        await loadWidgetData(full);
      } catch (err: any) {
        if (err?.status === 403 || err?.statusCode === 403) {
          void refreshContext();
        }
        setError(err?.message || 'Unable to open the selected dashboard.');
      }
    },
    [activeWorkspaceId, refreshContext, loadWidgetData],
  );

  const loadDashboards = useCallback(async () => {
    if (!contextSettled || !activeWorkspaceId || !canReadCustomDashboards) {
      setDashboards([]);
      setCurrentDashboard(null);
      setWidgetData({});
      setRefreshedAt(null);
      setLoading(false);
      return;
    }
    try {
      setLoading(true);
      setError(null);
      const list = await dashboardsApi.listDashboards(activeWorkspaceId);
      const safeList = Array.isArray(list) ? list : [];
      setDashboards(safeList);
      if (safeList.length > 0) {
        const preferred =
          (currentDashboard && safeList.find((d) => d.id === currentDashboard.id)) ||
          safeList.find((d) => d.isDefault) ||
          safeList[0];
        const full = await dashboardsApi.getDashboard(activeWorkspaceId, preferred.id);
        setCurrentDashboard(full);
        await loadWidgetData(full);
      } else {
        setCurrentDashboard(null);
        setWidgetData({});
        setRefreshedAt(null);
      }
    } catch (err: any) {
      if (err?.status === 403 || err?.statusCode === 403) {
        void refreshContext();
      }
      setError(err?.message || 'Failed to load custom dashboards.');
      setDashboards([]);
      setCurrentDashboard(null);
      setWidgetData({});
      setRefreshedAt(null);
    } finally {
      setLoading(false);
    }
  }, [activeWorkspaceId, contextSettled, canReadCustomDashboards, refreshContext, loadWidgetData]);

  useEffect(() => {
    void loadDashboards();
  }, [loadDashboards]);

  useEffect(() => {
    void loadScopeOptions();
  }, [loadScopeOptions]);

  const handleOpenCreateModal = (defaultVisibility: 'PRIVATE' | 'WORKSPACE') => {
    const resolvedVisibility =
      defaultVisibility === 'WORKSPACE' && canCreateShared ? 'WORKSPACE' : 'PRIVATE';
    setNewName('');
    setNewDescription('');
    setNewVisibility(resolvedVisibility);
    setNewScopeType(resolvedVisibility === 'PRIVATE' ? 'PERSONAL' : 'WORKSPACE');
    setNewScopeId('');
    setNewIsDefault(false);
    setShowCreateModal(true);
  };

  const handleOpenEditModal = () => {
    if (!currentDashboard || !canEditCurrent) return;
    setEditName(currentDashboard.name || '');
    setEditDescription(currentDashboard.description || '');
    setEditVisibility(
      (currentDashboard.visibility || 'PRIVATE').toUpperCase() === 'WORKSPACE' ? 'WORKSPACE' : 'PRIVATE',
    );
    const scope = (currentDashboard.scopeType || 'PERSONAL').toUpperCase() as DashboardScopeOption;
    setEditScopeType(scope === 'PROJECT' || scope === 'DEPARTMENT' || scope === 'WORKSPACE' ? scope : 'PERSONAL');
    setEditScopeId(currentDashboard.scopeId || '');
    setEditIsDefault(Boolean(currentDashboard.isDefault));
    setShowEditModal(true);
  };

  const handleCreateDashboard = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeWorkspaceId || !newName.trim()) return;
    if (newVisibility === 'WORKSPACE' && !canCreateShared) return;
    if (newVisibility === 'PRIVATE' && !canCreatePersonal) return;
    if ((newScopeType === 'PROJECT' || newScopeType === 'DEPARTMENT') && !newScopeId) {
      setError(`Select a ${newScopeType === 'PROJECT' ? 'project' : 'department'} scope target.`);
      return;
    }

    try {
      setCreatingDashboard(true);
      setError(null);
      const created = await dashboardsApi.createDashboard(activeWorkspaceId, {
        name: newName.trim(),
        description: newDescription.trim() || undefined,
        visibility: newVisibility,
        scopeType: newScopeType,
        scopeId: newScopeType === 'PROJECT' || newScopeType === 'DEPARTMENT' ? newScopeId : undefined,
        isDefault: newIsDefault,
      });
      setShowCreateModal(false);
      await loadDashboards();
      const full = await dashboardsApi.getDashboard(activeWorkspaceId, created.id);
      setCurrentDashboard(full);
      await loadWidgetData(full);
    } catch (err: any) {
      if (err?.status === 403 || err?.statusCode === 403) {
        void refreshContext();
      }
      setError(err?.message || 'Unable to create dashboard.');
    } finally {
      setCreatingDashboard(false);
    }
  };

  const handleUpdateDashboard = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeWorkspaceId || !currentDashboard || !canEditCurrent || !editName.trim()) return;
    if ((editScopeType === 'PROJECT' || editScopeType === 'DEPARTMENT') && !editScopeId) {
      setError(`Select a ${editScopeType === 'PROJECT' ? 'project' : 'department'} scope target.`);
      return;
    }

    try {
      setSavingEdit(true);
      setError(null);
      await dashboardsApi.updateDashboard(activeWorkspaceId, currentDashboard.id, {
        name: editName.trim(),
        description: editDescription.trim() || undefined,
        visibility: editVisibility,
        scopeType: editScopeType,
        scopeId: editScopeType === 'PROJECT' || editScopeType === 'DEPARTMENT' ? editScopeId : null,
        isDefault: editIsDefault,
      });
      setShowEditModal(false);
      await loadDashboards();
    } catch (err: any) {
      if (err?.status === 403 || err?.statusCode === 403) {
        void refreshContext();
      }
      setError(err?.message || 'Unable to update dashboard.');
    } finally {
      setSavingEdit(false);
    }
  };

  const handleConfirmDeleteDashboard = async () => {
    if (!activeWorkspaceId || !currentDashboard || !canEditCurrent) return;
    try {
      setDeletingDashboard(true);
      setError(null);
      await dashboardsApi.deleteDashboard(activeWorkspaceId, currentDashboard.id);
      setShowDeleteConfirm(false);
      const remaining = dashboards.filter((d) => d.id !== currentDashboard.id);
      setDashboards(remaining);
      if (remaining.length > 0) {
        await selectDashboard(remaining[0].id);
      } else {
        setCurrentDashboard(null);
        setWidgetData({});
        setRefreshedAt(null);
      }
    } catch (err: any) {
      if (err?.status === 403 || err?.statusCode === 403) {
        void refreshContext();
      }
      setError(err?.message || 'Unable to delete dashboard.');
    } finally {
      setDeletingDashboard(false);
    }
  };

  const handleAddWidget = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeWorkspaceId || !currentDashboard || !widgetTitle.trim() || !canEditCurrent) return;

    try {
      setAddingWidget(true);
      setError(null);
      const queryConfig: Record<string, any> = {};
      if (widgetType === 'TASK_LIST') queryConfig.limit = widgetLimit;
      if (widgetType === 'LINE_CHART') queryConfig.days = widgetDays;

      const widgetPayload: CreateWidgetDto = {
        title: widgetTitle.trim(),
        widgetType,
        queryConfig,
        layoutConfig: { colSpan: widgetColSpan },
        sortOrder: currentDashboard.widgets.length,
      };
      await dashboardsApi.addWidget(activeWorkspaceId, currentDashboard.id, widgetPayload);
      setShowAddWidgetModal(false);
      setWidgetTitle('');
      const updated = await dashboardsApi.getDashboard(activeWorkspaceId, currentDashboard.id);
      setCurrentDashboard(updated);
      await loadWidgetData(updated);
    } catch (err: any) {
      if (err?.status === 403 || err?.statusCode === 403) {
        void refreshContext();
      }
      setError(err?.message || 'Unable to add widget.');
    } finally {
      setAddingWidget(false);
    }
  };

  const handleRemoveWidget = async (widgetId: string) => {
    if (!activeWorkspaceId || !currentDashboard || !canEditCurrent) return;
    try {
      setError(null);
      await dashboardsApi.removeWidget(activeWorkspaceId, currentDashboard.id, widgetId);
      const updated = await dashboardsApi.getDashboard(activeWorkspaceId, currentDashboard.id);
      setCurrentDashboard(updated);
      await loadWidgetData(updated);
    } catch (err: any) {
      if (err?.status === 403 || err?.statusCode === 403) {
        void refreshContext();
      }
      setError(err?.message || 'Unable to remove widget.');
    }
  };

  if (!contextSettled) {
    return (
      <div className="p-6 space-y-4">
        <Skeleton className="h-12 w-72 rounded-xl" />
        <Skeleton className="h-64 w-full rounded-xl" />
      </div>
    );
  }

  return (
    <div className="flex-1 overflow-y-auto bg-background text-foreground p-6 space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 border-b border-border pb-5">
        <div>
          <div className="flex flex-wrap items-center gap-2.5">
            <LayoutDashboard className="w-5 h-5 text-muted-foreground" strokeWidth={1.5} />
            <h1 className="text-xl font-medium tracking-tight text-foreground">
              {currentDashboard?.name || 'Custom dashboards'}
            </h1>
            {currentDashboard && (
              <>
                <span
                  className={cn(
                    'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium',
                    isSharedCustomDashboard(currentDashboard)
                      ? 'border-primary/25 bg-primary/10 text-primary'
                      : 'border-border bg-muted text-muted-foreground',
                  )}
                >
                  {isSharedCustomDashboard(currentDashboard) ? (
                    <>
                      <Globe className="h-3 w-3" strokeWidth={1.5} />
                      <span>{canEditCurrent ? 'Shared workspace' : 'Shared · Read only'}</span>
                    </>
                  ) : (
                    <>
                      <Lock className="h-3 w-3" strokeWidth={1.5} />
                      <span>Personal</span>
                    </>
                  )}
                </span>
                {currentDashboard.scopeType === 'PROJECT' && (
                  <span className="inline-flex items-center gap-1 rounded-full border border-border bg-surface px-2 py-0.5 text-[11px] text-muted-foreground">
                    <FolderKanban className="h-3 w-3" strokeWidth={1.5} />
                    <span>
                      {filterOptions?.options?.projects.find((p) => p.id === currentDashboard.scopeId)?.name ||
                        'Project scope'}
                    </span>
                  </span>
                )}
                {currentDashboard.scopeType === 'DEPARTMENT' && (
                  <span className="inline-flex items-center gap-1 rounded-full border border-border bg-surface px-2 py-0.5 text-[11px] text-muted-foreground">
                    <Building2 className="h-3 w-3" strokeWidth={1.5} />
                    <span>
                      {filterOptions?.options?.departments.find((d) => d.id === currentDashboard.scopeId)?.name ||
                        'Department scope'}
                    </span>
                  </span>
                )}
                {currentDashboard.isDefault && (
                  <span className="inline-flex items-center gap-1 rounded-full border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-[11px] font-medium text-warning-ink">
                    <Star className="h-3 w-3" strokeWidth={1.5} />
                    <span>Default</span>
                  </span>
                )}
              </>
            )}
          </div>
          <p className="text-xs text-muted-foreground mt-1">
            {currentDashboard?.description ||
              'Separate your private metric boards from workspace-wide shared executive dashboards.'}
            {refreshedAt && (
              <span className="ml-2 text-muted-foreground/80">
                · Updated {new Date(refreshedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
              </span>
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" size="sm" onClick={() => void loadDashboards()} className="gap-1.5 text-xs">
            <RefreshCw className={cn('w-3.5 h-3.5', queryLoading && 'animate-spin')} strokeWidth={1.5} />
            Refresh
          </Button>
          {(canCreatePersonal || canCreateShared) && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => handleOpenCreateModal('PRIVATE')}
              className="gap-1.5 text-xs"
            >
              <Plus className="w-3.5 h-3.5" strokeWidth={1.5} />
              New dashboard
            </Button>
          )}
          {currentDashboard && canEditCurrent && (
            <>
              <Button
                variant="outline"
                size="sm"
                onClick={handleOpenEditModal}
                className="gap-1.5 text-xs"
              >
                <Settings2 className="w-3.5 h-3.5" strokeWidth={1.5} />
                Settings
              </Button>
              <Button
                size="sm"
                onClick={() => setShowAddWidgetModal(true)}
                className="gap-1.5 text-xs"
              >
                <Plus className="w-3.5 h-3.5" strokeWidth={1.5} />
                Add widget
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => setShowDeleteConfirm(true)}
                className="gap-1.5 text-xs text-destructive-ink hover:text-destructive-ink"
              >
                <Trash2 className="w-3.5 h-3.5" strokeWidth={1.5} />
                Delete
              </Button>
            </>
          )}
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="flex items-center gap-2 rounded-xl border border-destructive/30 bg-destructive/10 px-4 py-3 text-xs text-destructive-ink"
        >
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Personal vs Shared Workspace Dashboards Switcher */}
      {(personalDashboards.length > 0 || (!isPersonalWorkspace && sharedDashboards.length > 0)) && (
        <div className={cn('grid grid-cols-1 gap-4', !isPersonalWorkspace && 'md:grid-cols-2')}>
          <div className="rounded-xl border border-border bg-surface p-4 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-medium text-foreground">
                <Lock className="h-3.5 w-3.5 text-muted-foreground" strokeWidth={1.5} />
                <span>Personal dashboards</span>
                <span className="font-mono text-muted-foreground tabular-nums">({personalDashboards.length})</span>
              </div>
              {canCreatePersonal && (
                <button
                  type="button"
                  onClick={() => handleOpenCreateModal('PRIVATE')}
                  className="text-xs font-medium text-primary hover:underline"
                >
                  + New personal
                </button>
              )}
            </div>
            {personalDashboards.length === 0 ? (
              <p className="text-xs text-muted-foreground">No private dashboards yet.</p>
            ) : (
              <div className="flex flex-wrap gap-1.5">
                {personalDashboards.map((d) => (
                  <button
                    key={d.id}
                    type="button"
                    onClick={() => void selectDashboard(d.id)}
                    className={cn(
                      'rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors',
                      currentDashboard?.id === d.id
                        ? 'border-primary bg-primary text-primary-foreground'
                        : 'border-border bg-background text-foreground hover:bg-surface-hover',
                    )}
                  >
                    {d.name}
                  </button>
                ))}
              </div>
            )}
          </div>

          {!isPersonalWorkspace && (
          <div className="rounded-xl border border-border bg-surface p-4 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-medium text-foreground">
                <Globe className="h-3.5 w-3.5 text-muted-foreground" strokeWidth={1.5} />
                <span>Shared workspace dashboards</span>
                <span className="font-mono text-muted-foreground tabular-nums">({sharedDashboards.length})</span>
              </div>
              {canCreateShared ? (
                <button
                  type="button"
                  onClick={() => handleOpenCreateModal('WORKSPACE')}
                  className="text-xs font-medium text-primary hover:underline"
                >
                  + New shared
                </button>
              ) : (
                <span className="text-[11px] text-muted-foreground">Managed by admins</span>
              )}
            </div>
            {sharedDashboards.length === 0 ? (
              <p className="text-xs text-muted-foreground">
                {canCreateShared
                  ? 'No shared workspace dashboards yet.'
                  : 'No shared workspace dashboards published yet.'}
              </p>
            ) : (
              <div className="flex flex-wrap gap-1.5">
                {sharedDashboards.map((d) => (
                  <button
                    key={d.id}
                    type="button"
                    onClick={() => void selectDashboard(d.id)}
                    className={cn(
                      'rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors',
                      currentDashboard?.id === d.id
                        ? 'border-primary bg-primary text-primary-foreground'
                        : 'border-border bg-background text-foreground hover:bg-surface-hover',
                    )}
                  >
                    {d.name}
                  </button>
                ))}
              </div>
            )}
          </div>
          )}
        </div>
      )}

      {loading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {[1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-40 rounded-xl" />
          ))}
        </div>
      ) : !currentDashboard ? (
        <EmptyStatePanel
          variant="reports"
          title="No custom dashboards yet"
          description={
            canCreateShared
              ? 'Create a personal board for your own tracking or publish a shared dashboard for your workspace.'
              : 'Create a personal dashboard to track your own metrics. Shared workspace dashboards require dashboard management permission.'
          }
          action={
            canCreatePersonal || canCreateShared ? (
              <div className="flex flex-wrap justify-center gap-2">
                {canCreatePersonal && (
                  <Button size="sm" variant="outline" onClick={() => handleOpenCreateModal('PRIVATE')}>
                    <Lock className="w-3.5 h-3.5" strokeWidth={1.5} />
                    Create personal dashboard
                  </Button>
                )}
                {canCreateShared && (
                  <Button size="sm" onClick={() => handleOpenCreateModal('WORKSPACE')}>
                    <Globe className="w-3.5 h-3.5" strokeWidth={1.5} />
                    Create shared dashboard
                  </Button>
                )}
              </div>
            ) : undefined
          }
        />
      ) : currentDashboard.widgets.length === 0 ? (
        <div className="border border-dashed border-border rounded-xl p-12 text-center max-w-sm mx-auto space-y-3 bg-surface">
          <p className="text-xs text-muted-foreground">
            {canEditCurrent
              ? 'No widgets configured on this dashboard.'
              : 'This shared dashboard has no widgets yet.'}
          </p>
          {canEditCurrent && (
            <Button size="sm" onClick={() => setShowAddWidgetModal(true)} className="text-xs gap-1.5">
              <Plus className="w-3.5 h-3.5" strokeWidth={1.5} />
              Add first widget
            </Button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-12 gap-4">
          {currentDashboard.widgets.map((widget) => {
            const payload = widgetData[widget.id] ?? widget.data;
            return (
              <div
                key={widget.id}
                className={cn(
                  'border border-border bg-surface rounded-xl p-5 shadow-card space-y-3 flex flex-col justify-between',
                  resolveColSpanClass(widget.layoutConfig?.colSpan),
                )}
              >
                <div className="flex items-center justify-between border-b border-border pb-2.5">
                  <span className="font-medium text-xs tracking-tight text-foreground">
                    {widget.title}
                  </span>
                  {canEditCurrent && (
                    <button
                      type="button"
                      aria-label={`Remove ${widget.title}`}
                      onClick={() => void handleRemoveWidget(widget.id)}
                      className="text-muted-foreground hover:text-destructive-ink p-1 rounded-md transition-colors duration-150"
                    >
                      <Trash2 className="w-3.5 h-3.5" strokeWidth={1.5} />
                    </button>
                  )}
                </div>

                <div className="flex-1 flex items-center justify-center py-2">
                  {queryLoading && payload === undefined ? (
                    <Skeleton className="h-24 w-full rounded-lg" />
                  ) : widget.widgetType === 'KPI_CARD' ? (
                    <div className="w-full space-y-3 text-center">
                      <div>
                        <div className="text-3xl font-medium tabular-nums text-foreground">
                          {payload?.total ?? payload?.count ?? 0}
                        </div>
                        <div className="text-xs text-muted-foreground">Total authorized tasks</div>
                      </div>
                      <div className="grid grid-cols-3 gap-2 border-t border-border pt-2.5 text-[11px]">
                        <div>
                          <div className="font-medium tabular-nums text-success-ink">{payload?.completed ?? 0}</div>
                          <div className="text-muted-foreground">Completed</div>
                        </div>
                        <div>
                          <div className="font-medium tabular-nums text-destructive-ink">{payload?.overdue ?? 0}</div>
                          <div className="text-muted-foreground">Overdue</div>
                        </div>
                        <div>
                          <div className="font-medium tabular-nums text-foreground">
                            {payload?.completionRate != null ? `${payload.completionRate}%` : '—'}
                          </div>
                          <div className="text-muted-foreground">Rate</div>
                        </div>
                      </div>
                    </div>
                  ) : widget.widgetType === 'TASK_LIST' ? (
                    <div className="w-full space-y-2 text-xs">
                      {!Array.isArray(payload) || payload.length === 0 ? (
                        <p className="text-center text-muted-foreground">No matching open tasks.</p>
                      ) : (
                        payload.map((task: any) => (
                          <Link
                            key={task.id}
                            href={`/tasks?taskId=${task.id}`}
                            className="flex items-center justify-between gap-2 rounded-lg border border-border/70 bg-background px-2.5 py-2 hover:bg-surface-hover transition-colors"
                          >
                            <div className="min-w-0">
                              <div className="truncate font-medium text-foreground">{task.title}</div>
                              <div className="truncate text-[11px] text-muted-foreground">
                                {task.taskKey || 'Task'} · {task.project?.name || 'Workspace'}
                              </div>
                            </div>
                            <span className="shrink-0 rounded-full border border-border px-2 py-0.5 text-[10px] font-medium text-muted-foreground">
                              {task.status?.name || task.priority || 'Open'}
                            </span>
                          </Link>
                        ))
                      )}
                    </div>
                  ) : widget.widgetType === 'DONUT_CHART' ? (
                    <div className="w-full space-y-2 text-xs">
                      {Object.entries(payload?.categories || {}).map(([cat, cnt]) => {
                        const total = Object.values(payload?.categories || {}).reduce(
                          (acc: number, v: any) => acc + Number(v || 0),
                          0,
                        );
                        const num = Number(cnt || 0);
                        const pct = total > 0 ? Math.round((num / total) * 100) : 0;
                        return (
                          <div key={cat} className="space-y-1">
                            <div className="flex justify-between items-center text-xs">
                              <span className="text-muted-foreground">{cat.replace(/_/g, ' ')}</span>
                              <span className="font-mono font-medium tabular-nums text-foreground">
                                {num} ({pct}%)
                              </span>
                            </div>
                            <div className="h-1.5 w-full rounded-full bg-muted overflow-hidden">
                              <div className="h-full rounded-full bg-primary" style={{ width: `${pct}%` }} />
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  ) : widget.widgetType === 'BAR_CHART' ? (
                    <div className="w-full space-y-2 text-xs">
                      {Object.entries(payload?.priorities || {}).map(([prio, cnt]) => {
                        const max = Math.max(
                          1,
                          ...Object.values(payload?.priorities || {}).map((v: any) => Number(v || 0)),
                        );
                        const num = Number(cnt || 0);
                        const widthPct = Math.round((num / max) * 100);
                        return (
                          <div key={prio} className="space-y-1">
                            <div className="flex justify-between items-center text-xs">
                              <span className="text-muted-foreground">{prio}</span>
                              <span className="font-mono font-medium tabular-nums text-foreground">
                                {num}
                              </span>
                            </div>
                            <div className="h-1.5 w-full rounded-full bg-muted overflow-hidden">
                              <div className="h-full rounded-full bg-primary/80" style={{ width: `${widthPct}%` }} />
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  ) : widget.widgetType === 'LINE_CHART' ? (
                    <div className="w-full space-y-3 text-xs">
                      <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                        <span>Created: <strong className="text-foreground tabular-nums">{payload?.totalCreated ?? 0}</strong></span>
                        <span>Completed: <strong className="text-success-ink tabular-nums">{payload?.totalCompleted ?? 0}</strong></span>
                      </div>
                      {Array.isArray(payload?.series) && payload.series.length > 0 ? (
                        <div className="grid grid-flow-col auto-cols-fr items-end gap-1 h-24 pt-2 border-b border-border">
                          {payload.series.slice(-14).map((pt: any) => {
                            const maxDay = Math.max(
                              1,
                              ...payload.series.slice(-14).map((s: any) => Math.max(Number(s.created || 0), Number(s.completed || 0))),
                            );
                            const completedH = Math.max(4, Math.round((Number(pt.completed || 0) / maxDay) * 76));
                            const createdH = Math.max(4, Math.round((Number(pt.created || 0) / maxDay) * 76));
                            return (
                              <div
                                key={pt.date}
                                title={`${pt.date}: ${pt.created} created, ${pt.completed} completed`}
                                className="flex items-end justify-center gap-0.5 h-full pb-1"
                              >
                                <div className="w-1.5 rounded-t bg-muted-foreground/40" style={{ height: `${createdH}%` }} />
                                <div className="w-1.5 rounded-t bg-primary" style={{ height: `${completedH}%` }} />
                              </div>
                            );
                          })}
                        </div>
                      ) : (
                        <p className="text-center text-muted-foreground">No velocity activity in selected window.</p>
                      )}
                    </div>
                  ) : widget.widgetType === 'WORKLOAD_SUMMARY' ? (
                    payload?.available === false ? (
                      <p className="text-center text-xs text-muted-foreground">
                        Workload metrics require `workload.read` permission.
                      </p>
                    ) : !Array.isArray(payload?.members) || payload.members.length === 0 ? (
                      <p className="text-center text-xs text-muted-foreground">No assigned member workload to display.</p>
                    ) : (
                      <div className="w-full space-y-2 text-xs">
                        {payload.members.slice(0, 6).map((m: any) => (
                          <div key={m.userId} className="flex items-center justify-between gap-2 rounded-lg border border-border/60 bg-background px-2.5 py-1.5">
                            <span className="truncate font-medium text-foreground">{m.displayName}</span>
                            <div className="flex items-center gap-2 shrink-0 font-mono text-[11px] tabular-nums">
                              <span className="text-foreground">{m.activeTasks} open</span>
                              {m.overdueTasks > 0 && (
                                <span className="text-destructive-ink">{m.overdueTasks} late</span>
                              )}
                              <span className="text-muted-foreground">{m.estimatedHours ?? 0}h</span>
                            </div>
                          </div>
                        ))}
                      </div>
                    )
                  ) : widget.widgetType === 'APPROVAL_QUEUE' ? (
                    !Array.isArray(payload) || payload.length === 0 ? (
                      <p className="text-center text-xs text-muted-foreground">No pending approvals assigned to you.</p>
                    ) : (
                      <div className="w-full space-y-2 text-xs">
                        {payload.map((req: any) => (
                          <Link
                            key={req.id}
                            href="/approvals"
                            className="flex items-center justify-between gap-2 rounded-lg border border-border/70 bg-background px-2.5 py-2 hover:bg-surface-hover transition-colors"
                          >
                            <div className="min-w-0">
                              <div className="truncate font-medium text-foreground">
                                {req.task?.title || 'Approval request'}
                              </div>
                              <div className="truncate text-[11px] text-muted-foreground">
                                Requested by {req.requester?.displayName || 'Teammate'}
                              </div>
                            </div>
                            <span className="shrink-0 text-[10px] font-medium text-warning-ink">
                              {req.status || 'PENDING'}
                            </span>
                          </Link>
                        ))}
                      </div>
                    )
                  ) : widget.widgetType === 'RECENT_ACTIVITY' ? (
                    payload?.available === false ? (
                      <p className="text-center text-xs text-muted-foreground">
                        Activity feed requires `activity.view` permission.
                      </p>
                    ) : !Array.isArray(payload?.items) || payload.items.length === 0 ? (
                      <p className="text-center text-xs text-muted-foreground">No recent task activity recorded.</p>
                    ) : (
                      <div className="w-full space-y-2 text-xs">
                        {payload.items.slice(0, 6).map((act: any) => (
                          <div key={act.id} className="flex items-start justify-between gap-2 border-b border-border/50 pb-1.5 last:border-0 last:pb-0">
                            <div className="min-w-0">
                              <div className="truncate font-medium text-foreground">
                                {act.task?.title || 'Workspace update'}
                              </div>
                              <div className="truncate text-[11px] text-muted-foreground">
                                {act.actor?.displayName || 'Member'} · {(act.activityType || '').toLowerCase().replace(/_/g, ' ')}
                              </div>
                            </div>
                            {act.task?.taskKey && (
                              <span className="shrink-0 font-mono text-[10px] text-muted-foreground">
                                {act.task.taskKey}
                              </span>
                            )}
                          </div>
                        ))}
                      </div>
                    )
                  ) : (
                    <div className="text-xs text-muted-foreground">
                      Unsupported widget type: {widget.widgetType}
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Create Dashboard Modal */}
      <Dialog
        isOpen={showCreateModal}
        onClose={() => setShowCreateModal(false)}
        title="New custom dashboard"
        className="max-w-md"
      >
        <form onSubmit={handleCreateDashboard} className="p-5 space-y-4 text-xs">
          <div>
            <label className="block font-medium text-foreground mb-1.5">Dashboard name</label>
            <input
              type="text"
              required
              placeholder="e.g., Weekly Execution Focus"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              className="w-full h-9 bg-input border border-input-border rounded-lg px-3 text-xs text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            />
          </div>

          <div>
            <label className="block font-medium text-foreground mb-1.5">Description (optional)</label>
            <input
              type="text"
              placeholder="Short summary of metrics tracked here"
              value={newDescription}
              onChange={(e) => setNewDescription(e.target.value)}
              className="w-full h-9 bg-input border border-input-border rounded-lg px-3 text-xs text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            />
          </div>

          <div>
            <label className="block font-medium text-foreground mb-1.5">Visibility</label>
            <div className="grid grid-cols-1 gap-2">
              {canCreatePersonal && (
                <label className="flex items-start gap-2 rounded-lg border border-border bg-background p-2.5 cursor-pointer">
                  <input
                    type="radio"
                    name="visibility"
                    value="PRIVATE"
                    checked={newVisibility === 'PRIVATE'}
                    onChange={() => {
                      setNewVisibility('PRIVATE');
                      if (newScopeType === 'WORKSPACE') setNewScopeType('PERSONAL');
                    }}
                    className="mt-0.5 accent-[var(--primary)]"
                  />
                  <span>
                    <span className="block font-medium text-foreground">Personal (only you)</span>
                    <span className="block text-muted-foreground">Visible and editable only by you.</span>
                  </span>
                </label>
              )}
              {canCreateShared ? (
                <label className="flex items-start gap-2 rounded-lg border border-border bg-background p-2.5 cursor-pointer">
                  <input
                    type="radio"
                    name="visibility"
                    value="WORKSPACE"
                    checked={newVisibility === 'WORKSPACE'}
                    onChange={() => {
                      setNewVisibility('WORKSPACE');
                      if (newScopeType === 'PERSONAL') setNewScopeType('WORKSPACE');
                    }}
                    className="mt-0.5 accent-[var(--primary)]"
                  />
                  <span>
                    <span className="block font-medium text-foreground">Shared workspace</span>
                    <span className="block text-muted-foreground">Visible across workspace members; managed with dashboard.manage.</span>
                  </span>
                </label>
              ) : (
                <p className="rounded-lg border border-border bg-muted/40 p-2.5 text-[11px] text-muted-foreground">
                  Shared workspace dashboards require dashboard management permission (`dashboard.manage`).
                </p>
              )}
            </div>
          </div>

          {!isPersonalWorkspace && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block font-medium text-foreground mb-1.5">Data scope</label>
                <select
                  value={newScopeType}
                  onChange={(e) => {
                    const nextScope = e.target.value as DashboardScopeOption;
                    setNewScopeType(nextScope);
                    setNewScopeId('');
                  }}
                  className="w-full h-9 bg-input border border-input-border rounded-lg px-2.5 text-xs text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <option value={newVisibility === 'PRIVATE' ? 'PERSONAL' : 'WORKSPACE'}>
                    {newVisibility === 'PRIVATE' ? 'Personal tasks' : 'Full authorized workspace'}
                  </option>
                  {filterOptions?.options && filterOptions.options.projects.length > 0 && (
                    <option value="PROJECT">Specific project</option>
                  )}
                  {filterOptions?.options && filterOptions.options.departments.length > 0 && (
                    <option value="DEPARTMENT">Specific department</option>
                  )}
                </select>
              </div>
              {(newScopeType === 'PROJECT' || newScopeType === 'DEPARTMENT') && (
                <div>
                  <label className="block font-medium text-foreground mb-1.5">
                    {newScopeType === 'PROJECT' ? 'Project' : 'Department'}
                  </label>
                  <select
                    required
                    value={newScopeId}
                    onChange={(e) => setNewScopeId(e.target.value)}
                    className="w-full h-9 bg-input border border-input-border rounded-lg px-2.5 text-xs text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <option value="">Select target...</option>
                    {newScopeType === 'PROJECT'
                      ? filterOptions?.options?.projects.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name}
                          </option>
                        ))
                      : filterOptions?.options?.departments.map((d) => (
                          <option key={d.id} value={d.id}>
                            {d.name}
                          </option>
                        ))}
                  </select>
                </div>
              )}
            </div>
          )}

          <label className="flex items-center gap-2 text-xs text-foreground cursor-pointer">
            <input
              type="checkbox"
              checked={newIsDefault}
              onChange={(e) => setNewIsDefault(e.target.checked)}
              className="accent-[var(--primary)]"
            />
            <span>Set as default custom dashboard</span>
          </label>

          <div className="flex items-center justify-end gap-2 pt-3 border-t border-border">
            <Button type="button" variant="outline" size="sm" onClick={() => setShowCreateModal(false)}>
              Cancel
            </Button>
            <Button type="submit" size="sm" loading={creatingDashboard}>
              Create dashboard
            </Button>
          </div>
        </form>
      </Dialog>

      {/* Edit / Settings Modal */}
      <Dialog
        isOpen={showEditModal && canEditCurrent}
        onClose={() => setShowEditModal(false)}
        title="Dashboard settings"
        className="max-w-md"
      >
        <form onSubmit={handleUpdateDashboard} className="p-5 space-y-4 text-xs">
          <div>
            <label className="block font-medium text-foreground mb-1.5">Dashboard name</label>
            <input
              type="text"
              required
              value={editName}
              onChange={(e) => setEditName(e.target.value)}
              className="w-full h-9 bg-input border border-input-border rounded-lg px-3 text-xs text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            />
          </div>

          <div>
            <label className="block font-medium text-foreground mb-1.5">Description</label>
            <input
              type="text"
              value={editDescription}
              onChange={(e) => setEditDescription(e.target.value)}
              className="w-full h-9 bg-input border border-input-border rounded-lg px-3 text-xs text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            />
          </div>

          {!isPersonalWorkspace && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block font-medium text-foreground mb-1.5">Data scope</label>
                <select
                  value={editScopeType}
                  onChange={(e) => {
                    const nextScope = e.target.value as DashboardScopeOption;
                    setEditScopeType(nextScope);
                    setEditScopeId('');
                  }}
                  className="w-full h-9 bg-input border border-input-border rounded-lg px-2.5 text-xs text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <option value={editVisibility === 'PRIVATE' ? 'PERSONAL' : 'WORKSPACE'}>
                    {editVisibility === 'PRIVATE' ? 'Personal tasks' : 'Full authorized workspace'}
                  </option>
                  {filterOptions?.options && filterOptions.options.projects.length > 0 && (
                    <option value="PROJECT">Specific project</option>
                  )}
                  {filterOptions?.options && filterOptions.options.departments.length > 0 && (
                    <option value="DEPARTMENT">Specific department</option>
                  )}
                </select>
              </div>
              {(editScopeType === 'PROJECT' || editScopeType === 'DEPARTMENT') && (
                <div>
                  <label className="block font-medium text-foreground mb-1.5">
                    {editScopeType === 'PROJECT' ? 'Project' : 'Department'}
                  </label>
                  <select
                    required
                    value={editScopeId}
                    onChange={(e) => setEditScopeId(e.target.value)}
                    className="w-full h-9 bg-input border border-input-border rounded-lg px-2.5 text-xs text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <option value="">Select target...</option>
                    {editScopeType === 'PROJECT'
                      ? filterOptions?.options?.projects.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name}
                          </option>
                        ))
                      : filterOptions?.options?.departments.map((d) => (
                          <option key={d.id} value={d.id}>
                            {d.name}
                          </option>
                        ))}
                  </select>
                </div>
              )}
            </div>
          )}

          {canCreateShared && (
            <div className="space-y-2">
              <label className="block font-medium text-foreground">Visibility</label>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setEditVisibility('PRIVATE')}
                  className={cn(
                    'rounded-lg border p-2 text-left transition-colors',
                    editVisibility === 'PRIVATE'
                      ? 'border-primary bg-primary/10 text-primary'
                      : 'border-border bg-background text-muted-foreground',
                  )}
                >
                  Personal
                </button>
                <button
                  type="button"
                  onClick={() => setEditVisibility('WORKSPACE')}
                  className={cn(
                    'rounded-lg border p-2 text-left transition-colors',
                    editVisibility === 'WORKSPACE'
                      ? 'border-primary bg-primary/10 text-primary'
                      : 'border-border bg-background text-muted-foreground',
                  )}
                >
                  Shared workspace
                </button>
              </div>
            </div>
          )}

          <label className="flex items-center gap-2 text-xs text-foreground cursor-pointer">
            <input
              type="checkbox"
              checked={editIsDefault}
              onChange={(e) => setEditIsDefault(e.target.checked)}
              className="accent-[var(--primary)]"
            />
            <span>Set as default custom dashboard</span>
          </label>

          <div className="flex items-center justify-end gap-2 pt-3 border-t border-border">
            <Button type="button" variant="outline" size="sm" onClick={() => setShowEditModal(false)}>
              Cancel
            </Button>
            <Button type="submit" size="sm" loading={savingEdit}>
              Save settings
            </Button>
          </div>
        </form>
      </Dialog>

      {/* Add Widget Modal */}
      <Dialog
        isOpen={showAddWidgetModal && canEditCurrent}
        onClose={() => setShowAddWidgetModal(false)}
        title="Add dashboard widget"
        className="max-w-md"
      >
        <form onSubmit={handleAddWidget} className="p-5 space-y-4 text-xs">
          <div>
            <label className="block font-medium text-foreground mb-1.5">Widget title</label>
            <input
              type="text"
              required
              placeholder="e.g., Open Tasks KPI"
              value={widgetTitle}
              onChange={(e) => setWidgetTitle(e.target.value)}
              className="w-full h-9 bg-input border border-input-border rounded-lg px-3 text-xs text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            />
          </div>

          <div>
            <label className="block font-medium text-foreground mb-1.5">Widget type</label>
            <select
              value={widgetType}
              onChange={(e) => setWidgetType(e.target.value as CustomWidgetType)}
              className="w-full h-9 bg-input border border-input-border rounded-lg px-3 text-xs text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              {WIDGET_TYPE_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
            <p className="mt-1 text-[11px] text-muted-foreground">
              {WIDGET_TYPE_OPTIONS.find((o) => o.value === widgetType)?.description}
            </p>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block font-medium text-foreground mb-1.5">Card width</label>
              <select
                value={widgetColSpan}
                onChange={(e) => setWidgetColSpan(Number(e.target.value) as WidgetColSpanOption)}
                className="w-full h-9 bg-input border border-input-border rounded-lg px-3 text-xs text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <option value={4}>Standard (1/3)</option>
                <option value={6}>Half width (1/2)</option>
                <option value={8}>Wide (2/3)</option>
                <option value={12}>Full width</option>
              </select>
            </div>

            {widgetType === 'TASK_LIST' && (
              <div>
                <label className="block font-medium text-foreground mb-1.5">Max tasks</label>
                <select
                  value={widgetLimit}
                  onChange={(e) => setWidgetLimit(Number(e.target.value))}
                  className="w-full h-9 bg-input border border-input-border rounded-lg px-3 text-xs text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <option value={5}>5 tasks</option>
                  <option value={8}>8 tasks</option>
                  <option value={12}>12 tasks</option>
                  <option value={20}>20 tasks</option>
                </select>
              </div>
            )}

            {widgetType === 'LINE_CHART' && (
              <div>
                <label className="block font-medium text-foreground mb-1.5">Trend window</label>
                <select
                  value={widgetDays}
                  onChange={(e) => setWidgetDays(Number(e.target.value))}
                  className="w-full h-9 bg-input border border-input-border rounded-lg px-3 text-xs text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <option value={7}>Last 7 days</option>
                  <option value={14}>Last 14 days</option>
                  <option value={30}>Last 30 days</option>
                </select>
              </div>
            )}
          </div>

          <div className="flex items-center justify-end gap-2 pt-3 border-t border-border">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setShowAddWidgetModal(false)}
            >
              Cancel
            </Button>
            <Button type="submit" size="sm" loading={addingWidget}>
              Add widget
            </Button>
          </div>
        </form>
      </Dialog>

      <ConfirmDialog
        open={showDeleteConfirm}
        title="Delete custom dashboard"
        body={
          currentDashboard
            ? `Delete "${currentDashboard.name}" and its configured widgets? This action cannot be undone.`
            : 'Delete this custom dashboard?'
        }
        confirmLabel="Delete dashboard"
        destructive
        busy={deletingDashboard}
        onConfirm={() => void handleConfirmDeleteDashboard()}
        onClose={() => setShowDeleteConfirm(false)}
      />
    </div>
  );
}
