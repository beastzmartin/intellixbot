'use client';

import React, { useEffect, useState, useCallback, useMemo, useRef } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  AlertCircle,
  Calendar,
  FolderKanban,
  Layers,
  LayoutGrid,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Shield,
  UserPlus,
  X,
} from 'lucide-react';
import { useAuth } from '@/lib/auth/AuthContext';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import {
  dashboardsApi,
  type DashboardFilterOptionsResponse,
  type DashboardOverviewQuery,
  type DashboardOverviewResponse,
  type DashboardWidgetPlacement,
  type ResolvedLayoutResponse,
  type WidgetColSpan,
  type WidgetRegistryDescriptor,
} from '@/lib/api/dashboards.api';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card, CardContent } from '@/components/ui/Card';
import { DashboardViewSwitcher } from '@/components/dashboards/DashboardViewSwitcher';
import { DashboardQuickActions } from '@/components/dashboards/DashboardQuickActions';
import { DashboardFilterBar } from '@/components/dashboards/DashboardFilterBar';
import { CustomizableDashboardCanvas } from '@/components/dashboards/CustomizableDashboardCanvas';
import {
  AddWidgetModal,
  ConfigureWidgetModal,
} from '@/components/dashboards/DashboardCustomizationModals';
import {
  DashboardLoadingGrid,
  DashboardUnavailableBanner,
} from '@/components/dashboards/DashboardWidgetShell';
import { TaskDetailDrawer } from '@/components/tasks/TaskDetailDrawer';
import { useRealtimeChannel } from '@/lib/realtime/useRealtime';

export default function DashboardPage() {
  const router = useRouter();
  const { user } = useAuth();
  const {
    activeWorkspace,
    activeWorkspaceId,
    workspaceEpoch,
    dashboardContext,
    securityContext,
    isExternalClientOnly,
    permissionRevision,
    refreshContext,
    registerUnsavedGuard,
  } = useWorkspace();

  const [overview, setOverview] = useState<DashboardOverviewResponse | null>(null);
  const [resolvedLayout, setResolvedLayout] = useState<ResolvedLayoutResponse | null>(null);
  const [filterOptions, setFilterOptions] = useState<DashboardFilterOptionsResponse | null>(null);

  const [filters, setFilters] = useState<DashboardOverviewQuery>({ period: 'THIS_MONTH' });
  const [debouncedFilters, setDebouncedFilters] = useState<DashboardOverviewQuery>({
    period: 'THIS_MONTH',
  });

  // Dashboard Customization State
  const [editMode, setEditMode] = useState(false);
  const [draftWidgets, setDraftWidgets] = useState<DashboardWidgetPlacement[]>([]);
  const [isDirty, setIsDirty] = useState(false);
  const [savingLayout, setSavingLayout] = useState(false);
  const [addModalOpen, setAddModalOpen] = useState(false);
  const [configTarget, setConfigTarget] = useState<DashboardWidgetPlacement | null>(null);
  const [layoutNotice, setLayoutNotice] = useState<{
    type: 'info' | 'warning' | 'error';
    text: string;
  } | null>(null);

  const [isLoading, setIsLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);
  const [checklistDismissed, setChecklistDismissed] = useState(false);

  const reqSeqRef = useRef(0);
  const activePerspective = dashboardContext?.activeDashboard || 'MY_WORK';

  useEffect(() => {
    if (isExternalClientOnly) {
      router.replace('/client-portal');
    }
  }, [isExternalClientOnly, router]);

  useEffect(() => {
    if (!activeWorkspaceId || typeof window === 'undefined') {
      setChecklistDismissed(false);
      return;
    }
    setChecklistDismissed(
      localStorage.getItem(`ws_checklist_dismissed:${activeWorkspaceId}`) === '1',
    );
  }, [activeWorkspaceId]);

  const dismissChecklist = () => {
    setChecklistDismissed(true);
    if (activeWorkspaceId && typeof window !== 'undefined') {
      localStorage.setItem(`ws_checklist_dismissed:${activeWorkspaceId}`, '1');
    }
  };

  // Validate deep-link ?view= against server-resolved eligible perspectives
  useEffect(() => {
    if (typeof window === 'undefined' || !dashboardContext?.eligibleDashboards?.length) return;
    const reqView = new URLSearchParams(window.location.search).get('view')?.toUpperCase();
    if (reqView && !dashboardContext.eligibleDashboards.some((d) => d.key === reqView)) {
      window.history.replaceState(null, '', dashboardContext.redirectPath || '/dashboard');
    }
  }, [dashboardContext]);

  // Reset edit mode & filters cleanly on workspace or perspective switch
  useEffect(() => {
    setEditMode(false);
    setIsDirty(false);
    setLayoutNotice(null);
    setFilters({ period: 'THIS_MONTH' });
    setDebouncedFilters({ period: 'THIS_MONTH' });
  }, [activeWorkspaceId, activePerspective]);

  // Debounce rapid filter edits (avoid request flooding + preserve cancellation sequence)
  useEffect(() => {
    const t = setTimeout(() => {
      setDebouncedFilters(filters);
    }, 180);
    return () => clearTimeout(t);
  }, [filters]);

  // Register unsaved customization warning with WorkspaceContext & browser unload
  useEffect(() => {
    registerUnsavedGuard('dashboard_layout', editMode && isDirty);
    if (typeof window === 'undefined' || !editMode || !isDirty) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => {
      registerUnsavedGuard('dashboard_layout', false);
      window.removeEventListener('beforeunload', onBeforeUnload);
    };
  }, [editMode, isDirty, registerUnsavedGuard]);

  // Load saved layout + authorized filter options for workspace/perspective/permissionRevision
  const loadLayoutAndOptions = useCallback(async () => {
    if (!activeWorkspaceId || isExternalClientOnly) return;
    try {
      const [layoutRes, filterOptsRes] = await Promise.all([
        dashboardsApi.getLayout(activeWorkspaceId, activePerspective),
        dashboardsApi.getFilterOptions(activeWorkspaceId, activePerspective),
      ]);
      setResolvedLayout(layoutRes);
      setFilterOptions(filterOptsRes);
      if (!editMode || !isDirty) {
        setDraftWidgets(layoutRes.widgets || []);
      }
      if (layoutRes.removedWidgetIds?.length > 0) {
        setLayoutNotice({
          type: 'info',
          text: `Security reconciliation removed ${layoutRes.removedWidgetIds.length} widget(s) no longer permitted by your current role or enabled modules.`,
        });
      }
      if (layoutRes.savedFilters && Object.keys(layoutRes.savedFilters).length > 0) {
        const merged = {
          period: 'THIS_MONTH',
          ...(layoutRes.savedFilters as DashboardOverviewQuery),
        } as DashboardOverviewQuery;
        setFilters(merged);
        setDebouncedFilters(merged);
      }
    } catch {
      // Soft fallback handled by overview response metadata
    }
  }, [activeWorkspaceId, activePerspective, permissionRevision, workspaceEpoch, isExternalClientOnly]);

  useEffect(() => {
    void loadLayoutAndOptions();
  }, [loadLayoutAndOptions]);

  // Load permission-scoped overview data (protected against out-of-order responses)
  const loadDashboardData = useCallback(
    async (silent = false) => {
      if (!activeWorkspaceId || isExternalClientOnly) {
        setIsLoading(false);
        return;
      }

      const seq = ++reqSeqRef.current;
      try {
        if (silent) setRefreshing(true);
        else setIsLoading(true);
        setError(null);

        const data = await dashboardsApi.getOverview(activeWorkspaceId, {
          ...debouncedFilters,
          perspective: activePerspective,
        });
        if (seq !== reqSeqRef.current) return;
        setOverview(data);
      } catch (err: any) {
        if (seq !== reqSeqRef.current) return;
        if (err?.status === 403 || err?.statusCode === 403 || err?.code === 'DASHBOARD_PERSPECTIVE_FORBIDDEN') {
          setOverview(null);
          void refreshContext();
        }
        setError(err?.message || 'Unable to load authorized dashboard data.');
      } finally {
        if (seq === reqSeqRef.current) {
          setIsLoading(false);
          setRefreshing(false);
        }
      }
    },
    [
      activeWorkspaceId,
      activePerspective,
      debouncedFilters,
      workspaceEpoch,
      permissionRevision,
      isExternalClientOnly,
    ],
  );

  useEffect(() => {
    void loadDashboardData(false);
  }, [loadDashboardData]);

  // Listen to local task/workspace mutations, permission invalidations & socket reconnect recovery
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleMutation = () => {
      void loadDashboardData(true);
    };
    const handlePermChange = () => {
      void loadLayoutAndOptions();
      void loadDashboardData(true);
    };
    const handleReconnect = () => {
      void loadLayoutAndOptions();
      void loadDashboardData(true);
    };
    window.addEventListener('task:created', handleMutation);
    window.addEventListener('atmp:permissions-changed', handlePermChange);
    window.addEventListener('atmp:realtime-reconnected', handleReconnect);
    return () => {
      window.removeEventListener('task:created', handleMutation);
      window.removeEventListener('atmp:permissions-changed', handlePermChange);
      window.removeEventListener('atmp:realtime-reconnected', handleReconnect);
    };
  }, [loadDashboardData, loadLayoutAndOptions]);

  // Comprehensive Workspace Real-Time Room Subscriptions
  useRealtimeChannel(activeWorkspaceId ? `workspace:${activeWorkspaceId}` : null, {
    'task.created': () => void loadDashboardData(true),
    'task.updated': () => void loadDashboardData(true),
    'task.status.changed': () => void loadDashboardData(true),
    'task.completed': () => void loadDashboardData(true),
    'task.reopened': () => void loadDashboardData(true),
    'task.deleted': () => void loadDashboardData(true),
    'task.checklist.updated': () => void loadDashboardData(true),
    'project.created': () => void loadDashboardData(true),
    'project.updated': () => void loadDashboardData(true),
    'project.completed': () => void loadDashboardData(true),
    'approval.requested': () => void loadDashboardData(true),
    'approval.decided': () => void loadDashboardData(true),
    'attendance.checked_in': () => void loadDashboardData(true),
    'attendance.checked_out': () => void loadDashboardData(true),
    'leave.requested': () => void loadDashboardData(true),
    'leave.decided': () => void loadDashboardData(true),
    'member.joined': () => void loadDashboardData(true),
    'permissions.changed': () => {
      void refreshContext();
      void loadLayoutAndOptions();
      void loadDashboardData(true);
    },
  });

  const handleMutationRefresh = useCallback(async () => {
    await loadDashboardData(true);
  }, [loadDashboardData]);

  // Layout Editing Handlers
  const activeWidgets = useMemo(() => {
    if (editMode) return draftWidgets;
    if (resolvedLayout?.widgets?.length) return resolvedLayout.widgets;
    if (overview?.authorizedWidgets?.length) {
      return overview.authorizedWidgets.slice(0, 6).map((w, idx) => ({
        instanceId: `${w.id}__fallback`,
        widgetId: w.id,
        title: w.title,
        size: w.defaultSize,
        colSpan: w.defaultColSpan,
        rowOrder: idx + 1,
        config: {},
      }));
    }
    return [];
  }, [editMode, draftWidgets, resolvedLayout, overview]);

  const enterEditMode = () => {
    setDraftWidgets(activeWidgets);
    setIsDirty(false);
    setLayoutNotice(null);
    setEditMode(true);
  };

  const handleCancelEdit = () => {
    setDraftWidgets(resolvedLayout?.widgets || []);
    setIsDirty(false);
    setLayoutNotice(null);
    setEditMode(false);
  };

  const handleReorderWidget = (fromIndex: number, toIndex: number) => {
    if (fromIndex === toIndex || toIndex < 0 || toIndex >= draftWidgets.length) return;
    const copy = [...draftWidgets];
    const [moved] = copy.splice(fromIndex, 1);
    copy.splice(toIndex, 0, moved);
    setDraftWidgets(copy.map((w, idx) => ({ ...w, rowOrder: idx + 1 })));
    setIsDirty(true);
  };

  const handleResizeWidget = (instanceId: string, colSpan: WidgetColSpan) => {
    setDraftWidgets((prev) =>
      prev.map((w) =>
        w.instanceId === instanceId
          ? {
            ...w,
            colSpan,
            size: colSpan === 4 ? 'COMPACT' : colSpan === 6 ? 'STANDARD' : colSpan === 8 ? 'WIDE' : 'FULL',
          }
          : w,
      ),
    );
    setIsDirty(true);
  };

  const handleRemoveWidget = (instanceId: string) => {
    if (draftWidgets.length <= 1) {
      setLayoutNotice({
        type: 'warning',
        text: 'At least one widget must remain on your dashboard.',
      });
      return;
    }
    setDraftWidgets((prev) =>
      prev.filter((w) => w.instanceId !== instanceId).map((w, idx) => ({ ...w, rowOrder: idx + 1 })),
    );
    setIsDirty(true);
  };

  const handleAddWidget = (desc: WidgetRegistryDescriptor) => {
    const newItem: DashboardWidgetPlacement = {
      instanceId: `${desc.id}__${Date.now()}`,
      widgetId: desc.id,
      title: desc.title,
      size: desc.defaultSize,
      colSpan: desc.defaultColSpan,
      rowOrder: draftWidgets.length + 1,
      config: Object.fromEntries((desc.configSchema?.fields || []).map((f) => [f.key, f.defaultValue])),
    };
    setDraftWidgets((prev) => [...prev, newItem]);
    setIsDirty(true);
    setAddModalOpen(false);
  };

  const handleSaveWidgetConfig = (updated: DashboardWidgetPlacement) => {
    setDraftWidgets((prev) =>
      prev.map((w) => (w.instanceId === updated.instanceId ? updated : w)),
    );
    setIsDirty(true);
  };

  const handleSaveLayout = async (includeCurrentFilters = false) => {
    if (!activeWorkspaceId) return;
    try {
      setSavingLayout(true);
      setLayoutNotice(null);
      const saved = await dashboardsApi.saveLayout(activeWorkspaceId, {
        perspective: activePerspective,
        widgets: draftWidgets,
        savedFilters: includeCurrentFilters ? filters : resolvedLayout?.savedFilters || undefined,
        expectedRevision: resolvedLayout?.revision,
      });
      setResolvedLayout(saved);
      setDraftWidgets(saved.widgets);
      setIsDirty(false);
      setEditMode(false);
      setLayoutNotice({ type: 'info', text: 'Dashboard layout saved and synchronized.' });
    } catch (err: any) {
      setLayoutNotice({
        type: 'error',
        text: err?.message || 'Could not save dashboard layout (another device may have updated it).',
      });
    } finally {
      setSavingLayout(false);
    }
  };

  const handleResetLayout = async () => {
    if (!activeWorkspaceId) return;
    try {
      setSavingLayout(true);
      const resetRes = await dashboardsApi.resetLayout(activeWorkspaceId, activePerspective);
      setResolvedLayout(resetRes);
      setDraftWidgets(resetRes.widgets);
      setIsDirty(false);
      setEditMode(false);
      setLayoutNotice({ type: 'info', text: 'Restored default role-based dashboard preset.' });
    } catch (err: any) {
      setLayoutNotice({ type: 'error', text: err?.message || 'Unable to reset layout.' });
    } finally {
      setSavingLayout(false);
    }
  };

  const handleSaveFilters = async () => {
    if (!activeWorkspaceId) return;
    try {
      setSavingLayout(true);
      const targetWidgets = editMode ? draftWidgets : resolvedLayout?.widgets || activeWidgets;
      if (targetWidgets.length === 0) return;
      const saved = await dashboardsApi.saveLayout(activeWorkspaceId, {
        perspective: activePerspective,
        widgets: targetWidgets,
        savedFilters: filters,
        expectedRevision: resolvedLayout?.revision,
      });
      setResolvedLayout(saved);
      setLayoutNotice({ type: 'info', text: 'Default global filters saved for this perspective.' });
    } catch (err: any) {
      setLayoutNotice({ type: 'error', text: err?.message || 'Unable to save default filters.' });
    } finally {
      setSavingLayout(false);
    }
  };

  const formattedDate = useMemo(
    () =>
      new Intl.DateTimeFormat('en-US', {
        weekday: 'long',
        month: 'short',
        day: 'numeric',
        year: 'numeric',
      }).format(new Date()),
    [],
  );

  const quickActionIds = overview?.definition?.quickActions || [];
  const canCheckInOut = Boolean(
    securityContext?.enabledModules?.includes('attendance') &&
    (securityContext?.isOwner || securityContext?.effectivePermissions?.includes('attendance.create')),
  );
  const myAtt = overview?.sections?.myAttendance || {};
  const availableWidgetsList =
    resolvedLayout?.availableWidgets || overview?.authorizedWidgets || [];

  const isBrandNewOwner =
    activeWorkspace?.isOwner &&
    activePerspective === 'OWNER_OVERVIEW' &&
    overview &&
    (overview.summary?.totalTasks ?? 0) === 0 &&
    (overview.summary?.totalProjects ?? 0) === 0 &&
    !checklistDismissed;

  const configDescriptor = configTarget
    ? availableWidgetsList.find((w) => w.id === configTarget.widgetId) || null
    : null;

  const perspectiveLabel =
    overview?.definition?.label ||
    dashboardContext?.eligibleDashboards?.find((d) => d.key === activePerspective)?.label ||
    'Workspace overview';

  return (
    <div className="space-y-5">
      {/* Workspace Perspective Header & Quick Controls */}
      <section className="rounded-xl border border-border bg-surface p-5 shadow-card space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex items-start sm:items-center gap-3.5 min-w-0">
            {overview?.workspaceMeta?.logoUrl ? (
              <img
                src={overview.workspaceMeta.logoUrl}
                alt={activeWorkspace?.name || 'Workspace logo'}
                className="w-9 h-9 rounded-lg object-cover border border-border shrink-0"
              />
            ) : (
              <div className="w-9 h-9 rounded-lg bg-muted border border-border text-foreground flex items-center justify-center font-medium text-sm shrink-0">
                {(activeWorkspace?.name || 'W').slice(0, 1).toUpperCase()}
              </div>
            )}

            <div className="min-w-0 space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-xl font-medium text-foreground tracking-tight truncate">
                  {perspectiveLabel}
                </h1>
                {securityContext?.designation && (
                  <Badge variant="default">{securityContext.designation}</Badge>
                )}
                {overview?.context?.role && (
                  <Badge variant="secondary" className="gap-1">
                    <Shield className="h-3 w-3" strokeWidth={1.5} />
                    {overview.context.role.name}
                    {overview.context.isCustomRole ? ' (Custom)' : ''}
                  </Badge>
                )}
                {resolvedLayout?.isCustomized && (
                  <Badge variant="outline" className="font-mono tabular-nums">
                    Custom layout · v{resolvedLayout.revision}
                  </Badge>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-muted-foreground">
                <span className="font-medium text-foreground">
                  {activeWorkspace?.name || 'Workspace'}
                </span>
                {user?.displayName && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>{user.displayName}</span>
                  </>
                )}
                <span aria-hidden="true">·</span>
                <span className="inline-flex items-center gap-1.5 font-mono tabular-nums">
                  <Calendar className="h-3.5 w-3.5" strokeWidth={1.5} />
                  {formattedDate}
                </span>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {editMode ? (
              <>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setAddModalOpen(true)}
                  className="gap-1.5 text-xs"
                >
                  <Plus className="h-3.5 w-3.5" strokeWidth={1.5} /> Add widget
                </Button>
                <Button
                  size="sm"
                  variant="primary"
                  isLoading={savingLayout}
                  onClick={() => void handleSaveLayout(false)}
                  className="gap-1.5 text-xs"
                >
                  <Save className="h-3.5 w-3.5" strokeWidth={1.5} /> Save layout
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={savingLayout}
                  onClick={() => void handleResetLayout()}
                  className="gap-1.5 text-xs"
                >
                  <RotateCcw className="h-3.5 w-3.5" strokeWidth={1.5} /> Reset default
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={handleCancelEdit}
                  className="gap-1 text-xs"
                >
                  <X className="h-3.5 w-3.5" strokeWidth={1.5} /> Cancel
                </Button>
              </>
            ) : (
              <>
                {availableWidgetsList.length > 0 && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={enterEditMode}
                    className="gap-1.5 text-xs"
                  >
                    <LayoutGrid className="h-3.5 w-3.5" strokeWidth={1.5} /> Edit dashboard
                  </Button>
                )}
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => void loadDashboardData(true)}
                  isLoading={refreshing}
                  title="Refresh dashboard telemetry"
                  className="gap-1.5 text-xs"
                >
                  <RefreshCw className="h-3.5 w-3.5" strokeWidth={1.5} />
                  <span className="hidden sm:inline">Refresh</span>
                </Button>
              </>
            )}
          </div>
        </div>

        {/* Role Perspective Switcher + Centralized Functional Quick Actions */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 pt-3.5 border-t border-border">
          <DashboardViewSwitcher />
          <DashboardQuickActions
            actionIds={quickActionIds}
            canCheckInOut={canCheckInOut}
            alreadyCheckedIn={Boolean(myAtt.checkedIn)}
            alreadyCheckedOut={Boolean(myAtt.checkedOut)}
            onMutated={handleMutationRefresh}
          />
        </div>
      </section>

      {/* Edit Mode Banner */}
      {editMode && (
        <DashboardUnavailableBanner
          tone="info"
          title="Edit dashboard mode active"
          message="Drag widgets by the handle or use the arrow and size controls to adjust your layout without modifying workspace records. Click Save layout when finished."
        />
      )}

      {/* Layout Notices / Reconciliation / Optimistic Conflict Errors */}
      {layoutNotice && (
        <div
          className={`rounded-xl border px-3.5 py-2.5 text-xs flex items-center justify-between gap-3 ${layoutNotice.type === 'error'
            ? 'border-destructive/30 bg-destructive/10 text-destructive'
            : layoutNotice.type === 'warning'
              ? 'border-warning/30 bg-warning/10 text-warning'
              : 'border-border bg-surface text-foreground'
            }`}
        >
          <span>{layoutNotice.text}</span>
          <button
            type="button"
            onClick={() => setLayoutNotice(null)}
            className="text-xs font-medium text-muted-foreground hover:text-foreground transition-colors"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Global Permission-Scoped Filter Bar */}
      <DashboardFilterBar
        filters={filters}
        options={filterOptions}
        timezone={overview?.workspaceMeta?.timezone || securityContext?.timezone || 'UTC'}
        onChange={setFilters}
        onReset={() => setFilters({ period: 'THIS_MONTH' })}
        canSaveFilters={availableWidgetsList.length > 0}
        onSaveWithLayout={() => void handleSaveFilters()}
        isSavingFilters={savingLayout}
      />

      {/* Onboarding Checklist for Newly Created Empty Workspaces */}
      {isBrandNewOwner && (
        <Card>
          <CardContent className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <Layers className="h-4 w-4 text-primary-ink" strokeWidth={1.5} />
                <p className="text-sm font-medium text-foreground">
                  Setup checklist for {activeWorkspace?.name}
                </p>
              </div>
              <p className="text-xs text-muted-foreground">
                Invite teammates, create your first project, and configure modules to start tracking execution.
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <Link href="/projects">
                <Button size="sm" variant="primary" className="gap-1.5 text-xs">
                  <FolderKanban className="h-3.5 w-3.5" strokeWidth={1.5} /> First project
                </Button>
              </Link>
              <Link href="/people">
                <Button size="sm" variant="outline" className="gap-1.5 text-xs">
                  <UserPlus className="h-3.5 w-3.5" strokeWidth={1.5} /> Add person
                </Button>
              </Link>
              <Button size="sm" variant="ghost" onClick={dismissChecklist} className="text-xs">
                Dismiss
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Error State (Explicit Retry — Never Faked Empty State) */}
      {error && (
        <Card className="border-destructive/30 bg-destructive/10">
          <CardContent className="p-4 flex items-center justify-between gap-3 text-xs text-destructive">
            <div className="flex items-center gap-2">
              <AlertCircle className="h-4 w-4 shrink-0" strokeWidth={1.5} />
              <span className="font-medium">{error}</span>
            </div>
            <Button size="sm" variant="outline" onClick={() => void loadDashboardData(false)}>
              Retry
            </Button>
          </CardContent>
        </Card>
      )}

      {/* Customizable Responsive Widget Grid */}
      {isLoading ? (
        <DashboardLoadingGrid />
      ) : !overview || !activeWorkspaceId ? null : (
        <CustomizableDashboardCanvas
          layout={activeWidgets}
          availableWidgets={availableWidgetsList}
          overview={overview}
          workspaceId={activeWorkspaceId}
          editMode={editMode}
          activeFilters={debouncedFilters}
          onOpenTask={(id) => setSelectedTaskId(id)}
          onRefresh={handleMutationRefresh}
          onReorder={handleReorderWidget}
          onResize={handleResizeWidget}
          onRemove={handleRemoveWidget}
          onConfigure={(pl) => setConfigTarget(pl)}
        />
      )}

      {/* Add Widget Selection Modal (Strict Server-Authorized Catalog) */}
      <AddWidgetModal
        isOpen={addModalOpen}
        onClose={() => setAddModalOpen(false)}
        availableWidgets={availableWidgetsList}
        currentWidgets={draftWidgets}
        onAddWidget={handleAddWidget}
      />

      {/* Per-Widget Configuration Modal */}
      <ConfigureWidgetModal
        isOpen={Boolean(configTarget)}
        onClose={() => setConfigTarget(null)}
        placement={configTarget}
        descriptor={configDescriptor}
        onSave={handleSaveWidgetConfig}
      />

      {/* Real Task Detail Drawer for Clickable Metric & Task Drilldowns */}
      {activeWorkspaceId && (
        <TaskDetailDrawer
          taskId={selectedTaskId}
          isOpen={Boolean(selectedTaskId)}
          onClose={() => setSelectedTaskId(null)}
          workspaceId={activeWorkspaceId}
          onTaskUpdated={() => void handleMutationRefresh()}
        />
      )}
    </div>
  );
}
