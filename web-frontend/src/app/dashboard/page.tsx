'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import dynamic from 'next/dynamic';
import { useRouter } from 'next/navigation';
import {
  AlertCircle,
  AlertTriangle,
  FolderKanban,
  Info,
  Layers,
  LayoutGrid,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  UserPlus,
  X,
} from 'lucide-react';
import { useAuth } from '@/lib/auth/AuthContext';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import { canOpenRoute } from '@/lib/workspace/route-access';
import { queryCache } from '@/lib/data/query-cache';
import { TONE_CLASSES } from '@/lib/ui/status-tokens';
import { cn } from '@/lib/utils';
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
import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/automations/shared';
import { PageHeader } from '@/components/workspace-ui/PageHeader';
import { useShortcuts } from '@/components/workspace-ui/useShortcuts';
import { DashboardViewSwitcher } from '@/components/dashboards/DashboardViewSwitcher';
import { DashboardQuickActions } from '@/components/dashboards/DashboardQuickActions';
import { DashboardFilterBar } from '@/components/dashboards/DashboardFilterBar';
import { CustomizableDashboardCanvas } from '@/components/dashboards/CustomizableDashboardCanvas';
import {
  DashboardLoadingGrid,
  DashboardUnavailableBanner,
} from '@/components/dashboards/DashboardWidgetShell';
import { useRealtimeChannel } from '@/lib/realtime/useRealtime';

const TaskDetailDrawer = dynamic(
  () => import('@/components/tasks/TaskDetailDrawer').then((m) => m.TaskDetailDrawer),
  { ssr: false },
);
const AddWidgetModal = dynamic(
  () => import('@/components/dashboards/DashboardCustomizationModals').then((m) => m.AddWidgetModal),
  { ssr: false },
);
const ConfigureWidgetModal = dynamic(
  () => import('@/components/dashboards/DashboardCustomizationModals').then((m) => m.ConfigureWidgetModal),
  { ssr: false },
);

const PRIMARY_CTA_CLS =
  'gap-1.5 text-xs font-semibold bg-brand-gradient text-white shadow-[0_4px_12px_-4px_rgba(109,40,217,0.5)] hover:brightness-110 border-0';

let cacheListenersBound = false;
function ensureDashboardCacheListeners() {
  if (cacheListenersBound || typeof window === 'undefined') return;
  cacheListenersBound = true;
  const reset = () => queryCache.clear();
  window.addEventListener('atmp:workspace-switched', reset);
  window.addEventListener('atmp:session-expired', reset);
}

export default function DashboardPage() {
  const router = useRouter();
  useAuth();
  const {
    activeWorkspace,
    activeWorkspaceId,
    workspaceEpoch,
    dashboardContext,
    securityContext,
    isExternalClientOnly,
    permissionRevision,
    hasPermission,
    isModuleEnabled,
    refreshContext,
    registerUnsavedGuard,
  } = useWorkspace();

  ensureDashboardCacheListeners();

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
  const [quickTaskModalOpen, setQuickTaskModalOpen] = useState(false);
  const [confirmDiscardEdit, setConfirmDiscardEdit] = useState(false);
  const [layoutNotice, setLayoutNotice] = useState<{
    type: 'info' | 'warning' | 'error';
    text: string;
    canReload?: boolean;
  } | null>(null);

  const [isLoading, setIsLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);
  const [checklistDismissed, setChecklistDismissed] = useState(false);
  const [dismissedAlertIds, setDismissedAlertIds] = useState<string[]>([]);

  const reqSeqRef = useRef(0);
  const layoutSeqRef = useRef(0);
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

  // Reset edit mode, filters, and transient state cleanly on workspace or perspective switch
  useEffect(() => {
    setEditMode(false);
    setIsDirty(false);
    setLayoutNotice(null);
    setDismissedAlertIds([]);
    setSelectedTaskId(null);
    setConfigTarget(null);
    setAddModalOpen(false);
    const defaultFilters: DashboardOverviewQuery = { period: 'THIS_MONTH' };
    setFilters(defaultFilters);
    setDebouncedFilters(defaultFilters);
    if (activeWorkspaceId) {
      const cachedOverview = queryCache.get<DashboardOverviewResponse>([
        activeWorkspaceId,
        'dashboard',
        activePerspective,
        permissionRevision,
        JSON.stringify(defaultFilters),
      ]);
      if (cachedOverview) {
        setOverview(cachedOverview.data);
        setIsLoading(false);
      } else {
        setOverview(null);
        setIsLoading(true);
      }
      const cachedLayout = queryCache.get<ResolvedLayoutResponse>([
        activeWorkspaceId,
        'dashboard',
        'layout',
        activePerspective,
        permissionRevision,
      ]);
      setResolvedLayout(cachedLayout?.data || null);
      const cachedOpts = queryCache.get<DashboardFilterOptionsResponse>([
        activeWorkspaceId,
        'dashboard',
        'filter-options',
        activePerspective,
        permissionRevision,
      ]);
      setFilterOptions(cachedOpts?.data || null);
    } else {
      setOverview(null);
      setResolvedLayout(null);
      setFilterOptions(null);
    }
  }, [activeWorkspaceId, activePerspective, permissionRevision]);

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

  const applyLayoutRes = useCallback(
    (layoutRes: ResolvedLayoutResponse) => {
      setResolvedLayout(layoutRes);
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
    },
    [editMode, isDirty],
  );

  // Load saved layout + authorized filter options with stale-while-revalidate caching
  const loadLayoutAndOptions = useCallback(
    async (force = false) => {
      if (!activeWorkspaceId || isExternalClientOnly) return;
      const seq = ++layoutSeqRef.current;
      const layoutKey = [
        activeWorkspaceId,
        'dashboard',
        'layout',
        activePerspective,
        permissionRevision,
      ] as const;
      const optsKey = [
        activeWorkspaceId,
        'dashboard',
        'filter-options',
        activePerspective,
        permissionRevision,
      ] as const;

      const cachedLayout = !force ? queryCache.get<ResolvedLayoutResponse>(layoutKey) : undefined;
      const cachedOpts = !force ? queryCache.get<DashboardFilterOptionsResponse>(optsKey) : undefined;
      if (cachedLayout) applyLayoutRes(cachedLayout.data);
      if (cachedOpts) setFilterOptions(cachedOpts.data);

      try {
        const [layoutRes, filterOptsRes] = await Promise.all([
          queryCache.fetch(
            layoutKey,
            () => dashboardsApi.getLayout(activeWorkspaceId, activePerspective),
            { staleMs: 30_000, force: force || Boolean(cachedLayout?.stale) },
          ),
          queryCache.fetch(
            optsKey,
            () => dashboardsApi.getFilterOptions(activeWorkspaceId, activePerspective),
            { staleMs: 30_000, force: force || Boolean(cachedOpts?.stale) },
          ),
        ]);
        if (seq !== layoutSeqRef.current) return;
        applyLayoutRes(layoutRes);
        setFilterOptions(filterOptsRes);
      } catch {
        // Soft fallback handled by overview response metadata
      }
    },
    [activeWorkspaceId, activePerspective, permissionRevision, workspaceEpoch, isExternalClientOnly, applyLayoutRes],
  );

  useEffect(() => {
    void loadLayoutAndOptions(false);
  }, [loadLayoutAndOptions]);

  // Load permission-scoped overview data with queryCache SWR + out-of-order protection
  const loadDashboardData = useCallback(
    async (silent = false, opts: { fresh?: boolean } = {}) => {
      if (!activeWorkspaceId || isExternalClientOnly) {
        setIsLoading(false);
        return;
      }

      const seq = ++reqSeqRef.current;
      const overviewKey = [
        activeWorkspaceId,
        'dashboard',
        activePerspective,
        permissionRevision,
        JSON.stringify(debouncedFilters),
      ] as const;
      const cached = !opts.fresh ? queryCache.get<DashboardOverviewResponse>(overviewKey) : undefined;

      try {
        if (cached) {
          setOverview(cached.data);
          setIsLoading(false);
          setRefreshing(true);
        } else if (silent) {
          setRefreshing(true);
        } else {
          setIsLoading(true);
        }
        setError(null);

        const data = await queryCache.fetch(
          overviewKey,
          () =>
            dashboardsApi.getOverview(activeWorkspaceId, {
              ...debouncedFilters,
              perspective: activePerspective,
              ...(opts.fresh ? { fresh: true } : {}),
            }),
          { staleMs: 15_000, force: true },
        );
        if (seq !== reqSeqRef.current) return;
        setOverview(data);
      } catch (err: any) {
        if (seq !== reqSeqRef.current) return;
        if (err?.status === 403 || err?.statusCode === 403 || err?.code === 'DASHBOARD_PERSPECTIVE_FORBIDDEN') {
          setOverview(null);
          void refreshContext();
        }
        if (!cached) {
          setError(err?.message || 'Unable to load authorized dashboard data.');
        }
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
      refreshContext,
    ],
  );

  useEffect(() => {
    void loadDashboardData(false);
  }, [loadDashboardData]);

  const invalidateAndRefresh = useCallback(
    async (fresh = false) => {
      if (activeWorkspaceId) {
        queryCache.invalidate([activeWorkspaceId, 'dashboard']);
      }
      await loadDashboardData(true, { fresh });
    },
    [activeWorkspaceId, loadDashboardData],
  );

  // Listen to local task/workspace mutations, permission invalidations & socket reconnect recovery
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleMutation = () => {
      void invalidateAndRefresh(true);
    };
    const handlePermChange = () => {
      if (activeWorkspaceId) queryCache.invalidate([activeWorkspaceId, 'dashboard']);
      void loadLayoutAndOptions(true);
      void loadDashboardData(true, { fresh: true });
    };
    const handleReconnect = () => {
      if (activeWorkspaceId) queryCache.invalidate([activeWorkspaceId, 'dashboard']);
      void loadLayoutAndOptions(true);
      void loadDashboardData(true, { fresh: true });
    };
    window.addEventListener('task:created', handleMutation);
    window.addEventListener('task:updated', handleMutation);
    window.addEventListener('atmp:permissions-changed', handlePermChange);
    window.addEventListener('atmp:realtime-reconnected', handleReconnect);
    return () => {
      window.removeEventListener('task:created', handleMutation);
      window.removeEventListener('task:updated', handleMutation);
      window.removeEventListener('atmp:permissions-changed', handlePermChange);
      window.removeEventListener('atmp:realtime-reconnected', handleReconnect);
    };
  }, [activeWorkspaceId, invalidateAndRefresh, loadDashboardData, loadLayoutAndOptions]);

  // Comprehensive Workspace Real-Time Room Subscriptions
  useRealtimeChannel(activeWorkspaceId ? `workspace:${activeWorkspaceId}` : null, {
    'task.created': () => void invalidateAndRefresh(true),
    'task.updated': () => void invalidateAndRefresh(true),
    'task.status.changed': () => void invalidateAndRefresh(true),
    'task.completed': () => void invalidateAndRefresh(true),
    'task.reopened': () => void invalidateAndRefresh(true),
    'task.deleted': () => void invalidateAndRefresh(true),
    'task.checklist.updated': () => void invalidateAndRefresh(true),
    'project.created': () => void invalidateAndRefresh(true),
    'project.updated': () => void invalidateAndRefresh(true),
    'project.completed': () => void invalidateAndRefresh(true),
    'approval.requested': () => void invalidateAndRefresh(true),
    'approval.decided': () => void invalidateAndRefresh(true),
    'attendance.checked_in': () => void invalidateAndRefresh(true),
    'attendance.checked_out': () => void invalidateAndRefresh(true),
    'leave.requested': () => void invalidateAndRefresh(true),
    'leave.decided': () => void invalidateAndRefresh(true),
    'member.joined': () => void invalidateAndRefresh(true),
    'permissions.changed': () => {
      if (activeWorkspaceId) queryCache.invalidate([activeWorkspaceId, 'dashboard']);
      void refreshContext();
      void loadLayoutAndOptions(true);
      void loadDashboardData(true, { fresh: true });
    },
  });

  const handleMutationRefresh = useCallback(async () => {
    await invalidateAndRefresh(true);
  }, [invalidateAndRefresh]);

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

  const enterEditMode = useCallback(() => {
    setDraftWidgets(activeWidgets);
    setIsDirty(false);
    setLayoutNotice(null);
    setEditMode(true);
  }, [activeWidgets]);

  const handleCancelEdit = useCallback(() => {
    setDraftWidgets(resolvedLayout?.widgets || []);
    setIsDirty(false);
    setLayoutNotice(null);
    setEditMode(false);
  }, [resolvedLayout?.widgets]);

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
      queryCache.set(
        [activeWorkspaceId, 'dashboard', 'layout', activePerspective, permissionRevision],
        saved,
      );
      setResolvedLayout(saved);
      setDraftWidgets(saved.widgets);
      setIsDirty(false);
      setEditMode(false);
      setLayoutNotice({ type: 'info', text: 'Dashboard layout saved and synchronized.' });
    } catch (err: any) {
      const isConflict =
        err?.code === 'LAYOUT_REVISION_CONFLICT' ||
        err?.status === 409 ||
        err?.statusCode === 409;
      setLayoutNotice({
        type: 'error',
        text: isConflict
          ? 'Your dashboard layout was updated in another session or tab. Reload the latest layout before saving.'
          : err?.message || 'Could not save dashboard layout.',
        canReload: isConflict,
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
      queryCache.set(
        [activeWorkspaceId, 'dashboard', 'layout', activePerspective, permissionRevision],
        resetRes,
      );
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
      queryCache.set(
        [activeWorkspaceId, 'dashboard', 'layout', activePerspective, permissionRevision],
        saved,
      );
      setResolvedLayout(saved);
      setLayoutNotice({ type: 'info', text: 'Default global filters saved for this perspective.' });
    } catch (err: any) {
      setLayoutNotice({ type: 'error', text: err?.message || 'Unable to save default filters.' });
    } finally {
      setSavingLayout(false);
    }
  };

  const timezone =
    overview?.workspaceMeta?.timezone ||
    securityContext?.timezone ||
    activeWorkspace?.timezone ||
    'UTC';

  const formattedDate = useMemo(() => {
    try {
      return new Intl.DateTimeFormat('en-US', {
        weekday: 'long',
        month: 'short',
        day: 'numeric',
        year: 'numeric',
        timeZone: timezone,
      }).format(new Date());
    } catch {
      return new Intl.DateTimeFormat('en-US', {
        weekday: 'long',
        month: 'short',
        day: 'numeric',
        year: 'numeric',
      }).format(new Date());
    }
  }, [timezone]);

  const quickActionIds = overview?.definition?.quickActions || [];
  const canCheckInOut = Boolean(
    securityContext?.enabledModules?.includes('attendance') &&
      (securityContext?.isOwner || securityContext?.effectivePermissions?.includes('attendance.create')),
  );
  const myAtt = overview?.sections?.myAttendance || {};
  const availableWidgetsList =
    resolvedLayout?.availableWidgets || overview?.authorizedWidgets || [];

  const canCreateTask = Boolean(
    activeWorkspaceId &&
      !isExternalClientOnly &&
      isModuleEnabled('tasks') &&
      (Boolean(activeWorkspace?.isOwner) || hasPermission('task.create')) &&
      (quickActionIds.length === 0 || quickActionIds.includes('create_task')),
  );

  // Keyboard shortcuts: / focuses filter search, j/k step rows + Enter opens, n new task, r refresh, e edit mode.
  useShortcuts(
    {
      n: canCreateTask ? () => setQuickTaskModalOpen(true) : undefined,
      r: () => void invalidateAndRefresh(true),
      e:
        availableWidgetsList.length > 0
          ? () => {
              if (!editMode) {
                enterEditMode();
              } else if (!isDirty) {
                handleCancelEdit();
              } else {
                setConfirmDiscardEdit(true);
              }
            }
          : undefined,
    },
    Boolean(activeWorkspaceId && !isExternalClientOnly),
  );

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

  const roleLabel = overview?.context?.role
    ? `${overview.context.role.name}${overview.context.isCustomRole ? ' (Custom)' : ''}`
    : null;
  const designationLabel = securityContext?.designation || overview?.context?.designation || null;

  const visibleAlerts = useMemo(
    () => (overview?.alerts || []).filter((a) => !dismissedAlertIds.includes(a.id)),
    [overview?.alerts, dismissedAlertIds],
  );

  return (
    <div className="space-y-4">
      {/* Borderless Header on Canvas */}
      <PageHeader
        title={
          <span className="inline-flex flex-wrap items-center gap-2">
            <span>{perspectiveLabel}</span>
            {resolvedLayout?.isCustomized && (
              <span className="inline-flex h-5 items-center rounded-full border border-border bg-surface px-2 font-mono text-[11px] font-medium text-muted-foreground tabular-nums">
                Custom layout · v{resolvedLayout.revision}
              </span>
            )}
          </span>
        }
        context={
          <>
            <span className="tabular-nums">{formattedDate}</span>
            <span> · {timezone}</span>
            {roleLabel && <span> · {roleLabel}</span>}
            {designationLabel && <span> · {designationLabel}</span>}
          </>
        }
        actions={
          editMode ? (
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
                className={PRIMARY_CTA_CLS}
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
                onClick={() => {
                  if (isDirty) setConfirmDiscardEdit(true);
                  else handleCancelEdit();
                }}
                className="gap-1 text-xs"
              >
                <X className="h-3.5 w-3.5" strokeWidth={1.5} /> Cancel
              </Button>
            </>
          ) : (
            <>
              <Button
                size="sm"
                variant="outline"
                onClick={() => void invalidateAndRefresh(true)}
                disabled={refreshing}
                title="Refresh dashboard telemetry (R)"
                className="gap-1.5 text-xs"
              >
                <RefreshCw
                  className={cn('h-3.5 w-3.5', refreshing && 'animate-spin')}
                  strokeWidth={1.5}
                />
                <span className="hidden sm:inline">Refresh</span>
              </Button>
              {availableWidgetsList.length > 0 && (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={enterEditMode}
                  title="Edit dashboard layout (E)"
                  className="gap-1.5 text-xs"
                >
                  <LayoutGrid className="h-3.5 w-3.5" strokeWidth={1.5} /> Edit dashboard
                </Button>
              )}
              <DashboardQuickActions
                actionIds={quickActionIds}
                canCheckInOut={canCheckInOut}
                alreadyCheckedIn={Boolean(myAtt.checkedIn)}
                alreadyCheckedOut={Boolean(myAtt.checkedOut)}
                taskModalOpen={quickTaskModalOpen}
                onTaskModalOpenChange={setQuickTaskModalOpen}
                onNotice={(msg) =>
                  setLayoutNotice({
                    type: msg.type === 'ok' ? 'info' : 'error',
                    text: msg.text,
                  })
                }
                onMutated={handleMutationRefresh}
              />
            </>
          )
        }
      />

      {/* Perspective Underline Tabs */}
      <DashboardViewSwitcher />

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
          role={layoutNotice.type === 'error' ? 'alert' : 'status'}
          className={cn(
            'rounded-[14px] border px-3.5 py-2.5 text-xs flex items-center justify-between gap-3',
            layoutNotice.type === 'error'
              ? 'border-destructive/30 bg-destructive/10 text-destructive-ink'
              : layoutNotice.type === 'warning'
                ? 'border-warning/30 bg-warning/10 text-warning-ink'
                : 'border-border bg-surface text-foreground',
          )}
        >
          <span>{layoutNotice.text}</span>
          <div className="flex items-center gap-3 shrink-0">
            {layoutNotice.canReload && (
              <button
                type="button"
                onClick={() => {
                  setLayoutNotice(null);
                  void loadDashboardData(true, { fresh: true });
                }}
                className="text-xs font-semibold text-primary-ink hover:underline cursor-pointer"
              >
                Reload latest layout
              </button>
            )}
            <button
              type="button"
              onClick={() => setLayoutNotice(null)}
              className="text-xs font-medium text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      {/* Global Permission-Scoped Filter Bar */}
      <DashboardFilterBar
        filters={filters}
        options={filterOptions}
        timezone={timezone}
        onChange={setFilters}
        onReset={() => setFilters({ period: 'THIS_MONTH' })}
        canSaveFilters={availableWidgetsList.length > 0}
        onSaveWithLayout={() => void handleSaveFilters()}
        isSavingFilters={savingLayout}
        allowApprovalFilter={Boolean(isModuleEnabled('approvals') && hasPermission('approval.read'))}
      />

      {/* Onboarding Checklist for Newly Created Empty Workspaces */}
      {isBrandNewOwner && (
        <div className="rounded-[14px] border border-indigo-200/80 bg-surface bg-gradient-to-br from-indigo-50 to-transparent p-4 shadow-card dark:border-indigo-400/20 dark:from-indigo-500/[0.12] flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <Layers className="h-4 w-4 text-primary-ink" strokeWidth={1.5} />
              <p className="text-sm font-semibold text-foreground">
                Setup checklist for {activeWorkspace?.name}
              </p>
            </div>
            <p className="text-xs text-muted-foreground">
              Invite teammates, create your first project, and configure modules to start tracking execution.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <Link href="/projects">
              <Button size="sm" variant="primary" className="gap-1.5 text-xs">
                <FolderKanban className="h-3.5 w-3.5" strokeWidth={1.5} /> First project
              </Button>
            </Link>
            <Link href="/people">
              <Button size="sm" variant="outline" className="gap-1.5 text-xs">
                <UserPlus className="h-3.5 w-3.5" strokeWidth={1.5} /> Add member
              </Button>
            </Link>
            <Button size="sm" variant="ghost" onClick={dismissChecklist} className="text-xs">
              Dismiss
            </Button>
          </div>
        </div>
      )}

      {/* Server-Resolved Workspace Alerts Strip */}
      {visibleAlerts.length > 0 && (
        <ul className="space-y-2" aria-label="Workspace alerts">
          {visibleAlerts.map((alert) => {
            const toneKey =
              alert.severity === 'ERROR'
                ? 'danger'
                : alert.severity === 'WARNING'
                  ? 'warning'
                  : 'info';
            const tone = TONE_CLASSES[toneKey];
            const Icon =
              alert.severity === 'ERROR'
                ? AlertCircle
                : alert.severity === 'WARNING'
                  ? AlertTriangle
                  : Info;
            const clickableHref =
              alert.href && canOpenRoute(alert.href, hasPermission) ? alert.href : undefined;

            return (
              <li
                key={alert.id}
                className={cn(
                  'flex flex-wrap items-center justify-between gap-2 rounded-[14px] border px-3.5 py-2 text-xs',
                  tone.pill,
                )}
              >
                <div className="flex min-w-0 flex-1 items-center gap-2">
                  <Icon className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                  <span className="font-semibold shrink-0">{alert.title}</span>
                  {alert.detail && (
                    <span className="truncate opacity-90 hidden sm:inline">· {alert.detail}</span>
                  )}
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {clickableHref && (
                    <Link
                      href={clickableHref}
                      className="font-semibold underline-offset-2 hover:underline"
                    >
                      Open
                    </Link>
                  )}
                  <button
                    type="button"
                    onClick={() => setDismissedAlertIds((prev) => [...prev, alert.id])}
                    aria-label={`Dismiss ${alert.title}`}
                    className="inline-flex h-5 w-5 items-center justify-center rounded-full hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
                  >
                    <X className="h-3 w-3" strokeWidth={1.75} />
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {/* Error State (Explicit Retry — Never Faked Empty State) */}
      {error && (
        <div
          role="alert"
          className="rounded-[14px] border border-destructive/30 bg-destructive/10 p-4 flex items-center justify-between gap-3 text-xs text-destructive-ink"
        >
          <div className="flex items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0" strokeWidth={1.5} />
            <span className="font-medium">{error}</span>
          </div>
          <Button size="sm" variant="outline" onClick={() => void loadDashboardData(false, { fresh: true })}>
            Retry
          </Button>
        </div>
      )}

      {/* Customizable Responsive Widget Grid */}
      {isLoading && !overview ? (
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

      {/* Lazy-loaded Modals & Task Drawer (mounted only when open) */}
      {addModalOpen && (
        <AddWidgetModal
          isOpen
          onClose={() => setAddModalOpen(false)}
          availableWidgets={availableWidgetsList}
          currentWidgets={draftWidgets}
          onAddWidget={handleAddWidget}
        />
      )}

      {configTarget && (
        <ConfigureWidgetModal
          isOpen
          onClose={() => setConfigTarget(null)}
          placement={configTarget}
          descriptor={configDescriptor}
          onSave={handleSaveWidgetConfig}
        />
      )}

      {selectedTaskId && activeWorkspaceId && (
        <TaskDetailDrawer
          taskId={selectedTaskId}
          isOpen
          onClose={() => setSelectedTaskId(null)}
          workspaceId={activeWorkspaceId}
          onTaskUpdated={() => void handleMutationRefresh()}
        />
      )}

      <ConfirmDialog
        open={confirmDiscardEdit}
        title="Discard unsaved layout changes?"
        body="Your widget rearrangements and configuration edits for this perspective have not been saved yet."
        confirmLabel="Discard changes"
        destructive
        onClose={() => setConfirmDiscardEdit(false)}
        onConfirm={() => {
          setConfirmDiscardEdit(false);
          handleCancelEdit();
        }}
      />
    </div>
  );
}
