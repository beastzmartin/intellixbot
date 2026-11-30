'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Bookmark,
  Calendar as CalendarIcon,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Circle,
  Copy,
  FileCheck2,
  GitBranch,
  Kanban,
  Layers,
  List,
  ListChecks,
  Loader2,
  MapPin,
  Pin,
  Plus,
  Repeat,
  Search,
  Sparkles,
  Star,
  Table2,
  Trash2,
  X,
} from 'lucide-react';
import { Avatar } from '@/components/ui/Avatar';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import {
  TaskItem,
  TaskQueryFilter,
  TaskQueryResponse,
  TaskStatus,
  tasksApi,
} from '@/lib/api/tasks.api';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import { useRealtimeChannel } from '@/lib/realtime/useRealtime';
import { useTaskCompletionAction } from '@/hooks/useTaskCompletionAction';
import { AdvancedAddTaskModal } from './AdvancedAddTaskModal';
import { BulkActionToolbar } from './BulkActionToolbar';
import { LogTimeModal } from './LogTimeModal';
import { SavedViewsModal } from './SavedViewsModal';
import { TaskAdvancedFilterDrawer, countActiveAdvancedFilters } from './TaskAdvancedFilterDrawer';
import { TaskCalendarView } from './TaskCalendarView';
import { TaskDetailDrawer } from './TaskDetailDrawer';
import { TaskDuplicateModal } from './TaskDuplicateModal';
import { TaskKanbanView } from './TaskKanbanView';
import { TaskMoreActionsMenu } from './TaskMoreActionsMenu';
import { TaskMoveModal } from './TaskMoveModal';
import {
  DEFAULT_TABLE_COLUMN_ORDER,
  DEFAULT_TABLE_COLUMN_WIDTHS,
  TableColumnKey,
  TaskTableView,
} from './TaskTableView';

export interface WorkspaceTasksHubProps {
  initialScope?: 'ALL' | 'MINE' | 'DEPT';
  contextKey?: 'TASKS_HUB' | 'MY_TASKS';
  title?: string;
  subtitle?: string;
}

type ViewModeType = 'TABLE' | 'LIST' | 'BOARD' | 'CALENDAR';
type MineModeType = 'ALL' | 'ASSIGNED_TO_ME' | 'ASSIGNED_BY_ME' | 'CREATED_BY_ME' | 'FOLLOWING';

const STATUS_CHIPS: Array<{ key: string; label: string }> = [
  { key: 'ALL', label: 'All' },
  { key: 'PENDING', label: 'Pending' },
  { key: 'IN_PROGRESS', label: 'In Progress' },
  { key: 'COMPLETED', label: 'Completed' },
  { key: 'OVERDUE', label: 'Overdue' },
  { key: 'AWAITING_APPROVAL', label: 'Awaiting Approval' },
  { key: 'REPEATING', label: 'Repeating' },
  { key: 'BLOCKED', label: 'Blocked' },
  { key: 'ON_HOLD', label: 'On Hold' },
  { key: 'CHANGES_REQUESTED', label: 'Changes Requested' },
  { key: 'CANCELLED', label: 'Cancelled' },
  { key: 'ARCHIVED', label: 'Archived' },
];

const SORT_OPTIONS: Array<{ value: string; label: string }> = [
  { value: 'NEWEST', label: 'Newest Created' },
  { value: 'OLDEST', label: 'Oldest Created' },
  { value: 'DUE_DATE', label: 'Due Date' },
  { value: 'PRIORITY', label: 'Priority' },
  { value: 'RECENTLY_UPDATED', label: 'Recently Updated' },
  { value: 'RECENTLY_COMPLETED', label: 'Recently Completed' },
  { value: 'ALPHABETICAL', label: 'Alphabetical (A-Z)' },
  { value: 'OVERDUE_FIRST', label: 'Overdue First' },
];

const GROUP_OPTIONS: Array<{ value: string; label: string; hideInPersonal?: boolean }> = [
  { value: 'NONE', label: 'No Grouping' },
  { value: 'STATUS', label: 'Status' },
  { value: 'PRIORITY', label: 'Priority' },
  { value: 'PROJECT', label: 'Project' },
  { value: 'DEPARTMENT', label: 'Department', hideInPersonal: true },
  { value: 'ASSIGNEE', label: 'Assignee' },
  { value: 'DUE_DATE', label: 'Due Date' },
];

const MINE_MODES: Array<{ key: MineModeType; label: string }> = [
  { key: 'ALL', label: 'All Mine' },
  { key: 'ASSIGNED_TO_ME', label: 'Assigned to Me' },
  { key: 'ASSIGNED_BY_ME', label: 'Assigned by Me' },
  { key: 'CREATED_BY_ME', label: 'Created by Me' },
  { key: 'FOLLOWING', label: 'Following' },
];

const PRIORITY_BADGE_MAP: Record<string, string> = {
  URGENT: 'border-rose-500/40 bg-rose-500/10 text-rose-600 dark:text-rose-400',
  HIGH: 'border-amber-500/40 bg-amber-500/10 text-amber-600 dark:text-amber-400',
  MEDIUM: 'border-blue-500/40 bg-blue-500/10 text-blue-600 dark:text-blue-400',
  LOW: 'border-slate-400/40 bg-slate-500/10 text-slate-600 dark:text-slate-300',
  NONE: 'border-border bg-muted text-muted-foreground',
};

function normalizeFiltersForQuery(filters: TaskQueryFilter): TaskQueryFilter {
  const clean: TaskQueryFilter = { ...filters };
  if (clean.approvalStatuses?.includes('PENDING') && !clean.approvalStatuses.includes('SUBMITTED')) {
    clean.approvalStatuses = Array.from(new Set([...clean.approvalStatuses, 'SUBMITTED']));
  }
  return clean;
}

export function WorkspaceTasksHub({
  initialScope = 'ALL',
  contextKey = 'TASKS_HUB',
  title,
  subtitle,
}: WorkspaceTasksHubProps) {
  const { activeWorkspace, activeWorkspaceId, workspaceEpoch, hasPermission } = useWorkspace();
  const isPersonalWorkspace = useMemo(
    () => (activeWorkspace?.type || '').toUpperCase() === 'PERSONAL',
    [activeWorkspace?.type],
  );

  // Core navigation/view state
  const [scope, setScope] = useState<'ALL' | 'MINE' | 'DEPT'>(initialScope);
  const [mineMode, setMineMode] = useState<MineModeType>('ALL');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [searchInput, setSearchInput] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [advancedFilters, setAdvancedFilters] = useState<TaskQueryFilter>({});
  const [viewMode, setViewMode] = useState<ViewModeType>('TABLE');
  const [sortBy, setSortBy] = useState<string>('NEWEST');
  const [sortDirection, setSortDirection] = useState<'asc' | 'desc'>('desc');
  const [groupBy, setGroupBy] = useState<string>('NONE');

  // Table preferences
  const [visibleColumns, setVisibleColumns] = useState<TableColumnKey[]>(DEFAULT_TABLE_COLUMN_ORDER);
  const [columnOrder, setColumnOrder] = useState<TableColumnKey[]>(DEFAULT_TABLE_COLUMN_ORDER);
  const [columnWidths, setColumnWidths] = useState<Record<string, number>>(DEFAULT_TABLE_COLUMN_WIDTHS);
  const [prefsLoaded, setPrefsLoaded] = useState(false);

  // Data state
  const [tasks, setTasks] = useState<TaskItem[]>([]);
  const [groups, setGroups] = useState<TaskQueryResponse['groups']>(undefined);
  const [total, setTotal] = useState(0);
  const [limit] = useState(50);
  const [offset, setOffset] = useState(0);
  const [scopeCounts, setScopeCounts] = useState<Record<string, number>>({});
  const [statusCounts, setStatusCounts] = useState<Record<string, number>>({});
  const [isLoading, setIsLoading] = useState(true);
  const [queryError, setQueryError] = useState<string | null>(null);

  // Workspace reference metadata
  const [statuses, setStatuses] = useState<TaskStatus[]>([]);
  const [members, setMembers] = useState<any[]>([]);
  const [departments, setDepartments] = useState<any[]>([]);
  const [projects, setProjects] = useState<any[]>([]);
  const [labels, setLabels] = useState<any[]>([]);
  const [customFields, setCustomFields] = useState<any[]>([]);
  const [capabilities, setCapabilities] = useState<Record<string, boolean>>({});
  const [collapsedListGroups, setCollapsedListGroups] = useState<Record<string, boolean>>({});

  // Saved Views
  const [savedViews, setSavedViews] = useState<any[]>([]);
  const [activeSavedView, setActiveSavedView] = useState<any | null>(null);
  const [savedViewModalOpen, setSavedViewModalOpen] = useState(false);
  const [editingSavedView, setEditingSavedView] = useState<any | null>(null);

  // Selection, bulk ops & modals
  const [selectedTaskIds, setSelectedTaskIds] = useState<string[]>([]);
  const [isBulkOperating, setIsBulkOperating] = useState(false);
  const [confirmBulkTrash, setConfirmBulkTrash] = useState(false);
  const [bulkErrors, setBulkErrors] = useState<Array<{ taskId: string; message: string }>>([]);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);
  const [addEditModalOpen, setAddEditModalOpen] = useState(false);
  const [editingTask, setEditingTask] = useState<TaskItem | null>(null);
  const [quickCreateDueDate, setQuickCreateDueDate] = useState<string | undefined>(undefined);
  const [duplicateTarget, setDuplicateTarget] = useState<TaskItem | null>(null);
  const [moveTarget, setMoveTarget] = useState<TaskItem | null>(null);
  const [logTimeTarget, setLogTimeTarget] = useState<TaskItem | null>(null);
  const [favoriteTaskIds, setFavoriteTaskIds] = useState<string[]>([]);

  const notify = useCallback((msg: string) => {
    setToastMessage(msg);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToastMessage(null), 4500);
  }, []);

  const completionGate = useTaskCompletionAction({
    onCompleted: (updated) => {
      notify(`Updated "${updated.title}"`);
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('task:updated', { detail: updated }));
      }
    },
    onTaskUpdated: () => {
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('task:updated', { detail: {} }));
      }
    },
    onOpenTaskDetail: (t) => setSelectedTaskId(t.id),
    onOpenEditTask: (t) => {
      setEditingTask(t);
      setAddEditModalOpen(true);
    },
    onError: (msg) => notify(msg),
  });

  // Load favorites from localStorage per workspace
  useEffect(() => {
    if (!activeWorkspaceId || typeof window === 'undefined') {
      setFavoriteTaskIds([]);
      return;
    }
    try {
      const raw = window.localStorage.getItem(`atmp_fav_tasks:${activeWorkspaceId}`);
      setFavoriteTaskIds(raw ? JSON.parse(raw) : []);
    } catch {
      setFavoriteTaskIds([]);
    }
  }, [activeWorkspaceId]);

  const toggleFavoriteTask = useCallback(
    (taskId: string) => {
      if (!activeWorkspaceId || typeof window === 'undefined') return;
      setFavoriteTaskIds((prev) => {
        const next = prev.includes(taskId) ? prev.filter((id) => id !== taskId) : [...prev, taskId];
        try {
          window.localStorage.setItem(`atmp_fav_tasks:${activeWorkspaceId}`, JSON.stringify(next));
        } catch {
          // ignore storage errors
        }
        return next;
      });
    },
    [activeWorkspaceId],
  );

  // Debounce search input
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(searchInput.trim());
      setOffset(0);
    }, 220);
    return () => clearTimeout(timer);
  }, [searchInput]);

  // Reset personal workspace disallowed modes if switching into Personal workspace
  useEffect(() => {
    if (isPersonalWorkspace) {
      if (scope === 'DEPT') setScope('ALL');
      if (groupBy === 'DEPARTMENT') setGroupBy('NONE');
      if (advancedFilters.departmentIds?.length) {
        setAdvancedFilters((prev) => ({ ...prev, departmentIds: undefined }));
      }
    }
  }, [isPersonalWorkspace, scope, groupBy, advancedFilters.departmentIds?.length]);

  // Reset page-level workspace state on switch
  useEffect(() => {
    setSelectedTaskIds([]);
    setSelectedTaskId(null);
    setActiveSavedView(null);
    setBulkErrors([]);
    setConfirmBulkTrash(false);
    setOffset(0);
    setPrefsLoaded(false);
  }, [activeWorkspaceId, workspaceEpoch]);

  const loadMetadataAndPrefs = useCallback(async () => {
    if (!activeWorkspaceId) {
      setPrefsLoaded(true);
      return;
    }
    try {
      const [ctx, viewsRes, prefRes] = await Promise.all([
        tasksApi.getCreateContext(activeWorkspaceId).catch(() => null),
        tasksApi.getSavedViews(activeWorkspaceId).catch(() => []),
        tasksApi.getTaskTablePreference(activeWorkspaceId, contextKey).catch(() => null),
      ]);

      if (ctx) {
        setStatuses(Array.isArray(ctx.statuses) ? ctx.statuses : []);
        setProjects(Array.isArray(ctx.projects) ? ctx.projects : []);
        setDepartments(Array.isArray(ctx.allWorkspaceDepartments) ? ctx.allWorkspaceDepartments : []);
        setMembers(Array.isArray(ctx.allWorkspaceMembers) ? ctx.allWorkspaceMembers : []);
        setLabels(Array.isArray(ctx.labels) ? ctx.labels : []);
        setCustomFields(Array.isArray(ctx.customFields) ? ctx.customFields : []);
        setCapabilities(ctx.capabilities || {});
      }

      const viewsList = Array.isArray(viewsRes) ? viewsRes : [];
      setSavedViews(viewsList);

      if (prefRes) {
        if (prefRes.viewMode && ['TABLE', 'LIST', 'BOARD', 'CALENDAR'].includes(prefRes.viewMode)) {
          setViewMode(prefRes.viewMode);
        }
        const visCols = prefRes.parsedVisibleColumns ?? prefRes.visibleColumns;
        if (Array.isArray(visCols) && visCols.length > 0) {
          setVisibleColumns(visCols as TableColumnKey[]);
        }
        const colOrd = prefRes.parsedColumnOrder ?? prefRes.columnOrder;
        if (Array.isArray(colOrd) && colOrd.length > 0) {
          setColumnOrder(colOrd as TableColumnKey[]);
        }
        const colWidths = prefRes.parsedColumnWidths ?? prefRes.columnWidths;
        if (colWidths && typeof colWidths === 'object') {
          setColumnWidths({ ...DEFAULT_TABLE_COLUMN_WIDTHS, ...colWidths });
        }
        if (prefRes.sortBy) setSortBy(prefRes.sortBy);
        if (prefRes.sortDirection === 'asc' || prefRes.sortDirection === 'desc') {
          setSortDirection(prefRes.sortDirection);
        }
        if (prefRes.groupBy) setGroupBy(prefRes.groupBy);

        if (prefRes.defaultSavedViewId) {
          const matchedDefault = viewsList.find((v: any) => v.id === prefRes.defaultSavedViewId);
          if (matchedDefault) {
            setActiveSavedView(matchedDefault);
          }
        }
      }
    } finally {
      setPrefsLoaded(true);
    }
  }, [activeWorkspaceId, contextKey]);

  useEffect(() => {
    loadMetadataAndPrefs();
  }, [loadMetadataAndPrefs, workspaceEpoch]);

  const persistPreferences = useCallback(
    async (patch: {
      viewMode?: ViewModeType;
      visibleColumns?: TableColumnKey[];
      columnOrder?: TableColumnKey[];
      columnWidths?: Record<string, number>;
      sortBy?: string;
      sortDirection?: 'asc' | 'desc';
      groupBy?: string;
      defaultSavedViewId?: string | null;
    }) => {
      if (!activeWorkspaceId) return;
      try {
        await tasksApi.upsertTaskTablePreference(activeWorkspaceId, {
          contextKey,
          ...patch,
        });
      } catch {
        // Non-blocking preference save
      }
    },
    [activeWorkspaceId, contextKey],
  );

  // Build effective query payload & fetch tasks
  const fetchTasks = useCallback(async () => {
    if (!activeWorkspaceId || !prefsLoaded) return;
    try {
      setIsLoading(true);
      setQueryError(null);
      const effectiveLimit = viewMode === 'BOARD' || viewMode === 'CALENDAR' ? 200 : limit;

      if (activeSavedView?.id) {
        const res = await tasksApi.executeSavedView(activeSavedView.id, {
          limit: effectiveLimit,
          offset,
        });
        setTasks(res.data || []);
        setGroups(res.groups);
        setTotal(res.meta?.total ?? (res.data?.length || 0));
        setScopeCounts(res.meta?.scopeCounts || {});
        setStatusCounts(res.meta?.statusCounts || {});
        return;
      }

      const queryPayload: TaskQueryFilter = normalizeFiltersForQuery({
        ...advancedFilters,
        workspaceId: activeWorkspaceId,
        scope: isPersonalWorkspace && scope === 'DEPT' ? 'ALL' : scope,
        mineMode: scope === 'MINE' ? mineMode : undefined,
        statusFilter,
        search: debouncedSearch || undefined,
        sortBy,
        sortDirection,
        groupBy: groupBy !== 'NONE' ? groupBy : undefined,
        includeCounts: true,
        limit: effectiveLimit,
        offset,
      });

      const res = await tasksApi.queryTasks(queryPayload);
      setTasks(res.data || []);
      setGroups(res.groups);
      setTotal(res.meta?.total ?? (res.data?.length || 0));
      setScopeCounts(res.meta?.scopeCounts || {});
      setStatusCounts(res.meta?.statusCounts || {});
    } catch (err: any) {
      setQueryError(err?.message || 'Failed to load workspace tasks');
      setTasks([]);
    } finally {
      setIsLoading(false);
    }
  }, [
    activeWorkspaceId,
    prefsLoaded,
    viewMode,
    limit,
    offset,
    activeSavedView?.id,
    advancedFilters,
    isPersonalWorkspace,
    scope,
    mineMode,
    statusFilter,
    debouncedSearch,
    sortBy,
    sortDirection,
    groupBy,
  ]);

  useEffect(() => {
    fetchTasks();
  }, [fetchTasks, workspaceEpoch]);

  // Cross-module & real-time sync listeners
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onRefreshEvent = () => {
      fetchTasks();
    };
    window.addEventListener('task:created', onRefreshEvent);
    window.addEventListener('task:updated', onRefreshEvent);
    return () => {
      window.removeEventListener('task:created', onRefreshEvent);
      window.removeEventListener('task:updated', onRefreshEvent);
    };
  }, [fetchTasks]);

  useRealtimeChannel(activeWorkspaceId ? `workspace:${activeWorkspaceId}` : null, {
    'task.created': () => fetchTasks(),
    'task.updated': () => fetchTasks(),
    'task.deleted': () => fetchTasks(),
    'task.status.changed': () => fetchTasks(),
    'task.assignee.added': () => fetchTasks(),
    'checklist.updated': () => fetchTasks(),
  });

  const emitWorkspaceTaskChanged = useCallback(
    (detail?: any) => {
      fetchTasks();
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('task:updated', { detail }));
      }
    },
    [fetchTasks],
  );

  // Column & view handlers
  const handleViewModeChange = (nextMode: ViewModeType) => {
    setViewMode(nextMode);
    setOffset(0);
    persistPreferences({ viewMode: nextMode });
  };

  const handleSortChange = (nextSort: string) => {
    let nextDir = sortDirection;
    if (nextSort === sortBy) {
      nextDir = sortDirection === 'asc' ? 'desc' : 'asc';
      setSortDirection(nextDir);
    } else {
      nextDir = nextSort === 'ALPHABETICAL' || nextSort === 'DUE_DATE' || nextSort === 'OLDEST' || nextSort === 'OVERDUE_FIRST' ? 'asc' : 'desc';
      setSortBy(nextSort);
      setSortDirection(nextDir);
    }
    setActiveSavedView(null);
    setOffset(0);
    persistPreferences({ sortBy: nextSort, sortDirection: nextDir });
  };

  const handleGroupByChange = (nextGroup: string) => {
    setGroupBy(nextGroup);
    setActiveSavedView(null);
    setOffset(0);
    persistPreferences({ groupBy: nextGroup });
  };

  const handleUpdateColumnConfig = (patch: {
    visibleColumns?: TableColumnKey[];
    columnOrder?: TableColumnKey[];
    columnWidths?: Record<string, number>;
  }) => {
    if (patch.visibleColumns) setVisibleColumns(patch.visibleColumns);
    if (patch.columnOrder) setColumnOrder(patch.columnOrder);
    if (patch.columnWidths) setColumnWidths(patch.columnWidths);
    persistPreferences(patch);
  };

  // Saved view actions
  const applySavedView = (view: any) => {
    setActiveSavedView(view);
    setOffset(0);
    if (view.viewType && ['TABLE', 'LIST', 'BOARD', 'CALENDAR'].includes(view.viewType)) {
      setViewMode(view.viewType);
    }
    const cfg = view.filters || view.filterConfig;
    if (cfg && typeof cfg === 'object') {
      if (cfg.scope) setScope(cfg.scope);
      if (cfg.mineMode) setMineMode(cfg.mineMode);
      if (cfg.statusFilter) setStatusFilter(cfg.statusFilter);
      setAdvancedFilters(cfg);
    }
    if (view.sortConfig?.sortBy) setSortBy(view.sortConfig.sortBy);
    if (view.sortConfig?.sortDirection) setSortDirection(view.sortConfig.sortDirection);
    if (view.groupBy) setGroupBy(view.groupBy);
  };

  const handleTogglePinView = async (view: any) => {
    try {
      await tasksApi.updateSavedView(view.id, { isPinned: !view.isPinned });
      const fresh = await tasksApi.getSavedViews(activeWorkspaceId!);
      setSavedViews(Array.isArray(fresh) ? fresh : []);
    } catch (err: any) {
      notify(err?.message || 'Failed to update saved view');
    }
  };

  const handleSetDefaultView = async (view: any) => {
    try {
      const nextDefault = !view.isDefault;
      await tasksApi.updateSavedView(view.id, { isDefault: nextDefault });
      await persistPreferences({ defaultSavedViewId: nextDefault ? view.id : null });
      const fresh = await tasksApi.getSavedViews(activeWorkspaceId!);
      setSavedViews(Array.isArray(fresh) ? fresh : []);
      notify(nextDefault ? `"${view.name}" set as default view` : 'Default view cleared');
    } catch (err: any) {
      notify(err?.message || 'Failed to set default view');
    }
  };

  const handleDuplicateView = async (view: any) => {
    try {
      await tasksApi.duplicateSavedView(view.id);
      const fresh = await tasksApi.getSavedViews(activeWorkspaceId!);
      setSavedViews(Array.isArray(fresh) ? fresh : []);
      notify(`Duplicated "${view.name}"`);
    } catch (err: any) {
      notify(err?.message || 'Failed to duplicate view');
    }
  };

  const handleDeleteView = async (view: any) => {
    try {
      await tasksApi.deleteSavedView(view.id);
      if (activeSavedView?.id === view.id) setActiveSavedView(null);
      const fresh = await tasksApi.getSavedViews(activeWorkspaceId!);
      setSavedViews(Array.isArray(fresh) ? fresh : []);
      notify(`Deleted view "${view.name}"`);
    } catch (err: any) {
      notify(err?.message || 'Failed to delete view');
    }
  };

  // Selection & bulk operations
  const toggleSelectTask = (id: string) => {
    setSelectedTaskIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const toggleSelectAll = () => {
    const visibleIds = tasks.map((t) => t.id);
    if (visibleIds.length === 0) return;
    const allSelected = visibleIds.every((id) => selectedTaskIds.includes(id));
    setSelectedTaskIds(allSelected ? [] : visibleIds);
  };

  const runBulkOperation = async (payload: Omit<Parameters<typeof tasksApi.bulkOperations>[0], 'taskIds'>, successLabel: string) => {
    if (selectedTaskIds.length === 0) return;
    try {
      setIsBulkOperating(true);
      setBulkErrors([]);
      const res = await tasksApi.bulkOperations({
        taskIds: selectedTaskIds,
        ...payload,
      });
      setSelectedTaskIds([]);
      setConfirmBulkTrash(false);
      if (res.errors && res.errors.length > 0) {
        setBulkErrors(res.errors);
        notify(`${res.count} updated, ${res.errors.length} could not be updated`);
      } else {
        notify(`${successLabel} (${res.count} task${res.count === 1 ? '' : 's'})`);
      }
      emitWorkspaceTaskChanged();
    } catch (err: any) {
      notify(err?.message || 'Bulk action failed');
    } finally {
      setIsBulkOperating(false);
    }
  };

  const handleResetAllFilters = () => {
    setStatusFilter('ALL');
    setSearchInput('');
    setDebouncedSearch('');
    setAdvancedFilters({});
    setActiveSavedView(null);
    setOffset(0);
  };

  const activeAdvancedCount = countActiveAdvancedFilters(advancedFilters);
  const canCreateTask = capabilities.canCreateTask ?? hasPermission('task.create');

  // Filter chips for active filter summary bar
  const activeFilterPills = useMemo(() => {
    const pills: Array<{ key: string; label: string; onClear: () => void }> = [];
    if (activeSavedView) {
      pills.push({
        key: 'savedView',
        label: `View: ${activeSavedView.name}`,
        onClear: () => setActiveSavedView(null),
      });
    }
    if (statusFilter !== 'ALL') {
      const chipLabel = STATUS_CHIPS.find((c) => c.key === statusFilter)?.label || statusFilter;
      pills.push({
        key: 'statusFilter',
        label: `Chip: ${chipLabel}`,
        onClear: () => setStatusFilter('ALL'),
      });
    }
    if (debouncedSearch) {
      pills.push({
        key: 'search',
        label: `Search: "${debouncedSearch}"`,
        onClear: () => {
          setSearchInput('');
          setDebouncedSearch('');
        },
      });
    }
    if (advancedFilters.projectIds?.length) {
      pills.push({
        key: 'projectIds',
        label: `Projects (${advancedFilters.projectIds.length})`,
        onClear: () => setAdvancedFilters((p) => ({ ...p, projectIds: undefined })),
      });
    }
    if (advancedFilters.departmentIds?.length) {
      pills.push({
        key: 'departmentIds',
        label: `Depts (${advancedFilters.departmentIds.length})`,
        onClear: () => setAdvancedFilters((p) => ({ ...p, departmentIds: undefined })),
      });
    }
    if (advancedFilters.assigneeIds?.length) {
      pills.push({
        key: 'assigneeIds',
        label: `Assignees (${advancedFilters.assigneeIds.length})`,
        onClear: () => setAdvancedFilters((p) => ({ ...p, assigneeIds: undefined })),
      });
    }
    if (advancedFilters.priorities?.length) {
      pills.push({
        key: 'priorities',
        label: `Priority: ${advancedFilters.priorities.join(', ')}`,
        onClear: () => setAdvancedFilters((p) => ({ ...p, priorities: undefined })),
      });
    }
    if (advancedFilters.labelIds?.length) {
      pills.push({
        key: 'labelIds',
        label: `Labels (${advancedFilters.labelIds.length})`,
        onClear: () => setAdvancedFilters((p) => ({ ...p, labelIds: undefined })),
      });
    }
    if (advancedFilters.approvalStatuses?.length) {
      pills.push({
        key: 'approvalStatuses',
        label: `Approval (${advancedFilters.approvalStatuses.length})`,
        onClear: () => setAdvancedFilters((p) => ({ ...p, approvalStatuses: undefined })),
      });
    }
    if (advancedFilters.checklistProgress) {
      pills.push({
        key: 'checklistProgress',
        label: `Checklist: ${advancedFilters.checklistProgress}`,
        onClear: () => setAdvancedFilters((p) => ({ ...p, checklistProgress: undefined })),
      });
    }
    if (advancedFilters.customFieldFilters?.length) {
      pills.push({
        key: 'customFields',
        label: `Custom Fields (${advancedFilters.customFieldFilters.length})`,
        onClear: () => setAdvancedFilters((p) => ({ ...p, customFieldFilters: undefined })),
      });
    }
    return pills;
  }, [activeSavedView, statusFilter, debouncedSearch, advancedFilters]);

  const sortedSavedViews = useMemo(() => {
    return [...savedViews].sort((a, b) => {
      if (a.isPinned !== b.isPinned) return a.isPinned ? -1 : 1;
      if (a.isDefault !== b.isDefault) return a.isDefault ? -1 : 1;
      return (a.sortOrder ?? 0) - (b.sortOrder ?? 0);
    });
  }, [savedViews]);

  const openEditTaskModal = async (task: TaskItem) => {
    setEditingTask(task);
    setQuickCreateDueDate(undefined);
    setAddEditModalOpen(true);
  };

  const openCreateTaskModal = (opts?: { dueDate?: string }) => {
    setEditingTask(null);
    setQuickCreateDueDate(opts?.dueDate);
    setAddEditModalOpen(true);
  };

  const toggleQuickComplete = async (task: TaskItem) => {
    const isDone = task.status?.category === 'DONE';
    if (isDone) {
      await completionGate.attemptReopen(task);
    } else {
      await completionGate.attemptComplete(task);
    }
  };

  const renderListRow = (task: TaskItem) => {
    const isSelected = selectedTaskIds.includes(task.id);
    const isDone = task.status?.category === 'DONE';
    const isOverdue = Boolean(!isDone && task.dueDate && new Date(task.dueDate).getTime() < Date.now());
    const checklistItems = (task.checklists || []).flatMap((cl) =>
      (cl.items || []).filter((i) => !i.isArchived),
    );
    const checklistDone = checklistItems.filter((i) => i.isCompleted).length;
    const checklistTotal = checklistItems.length;
    const deptNames =
      task.departments && task.departments.length > 0
        ? task.departments.map((d) => d.department?.name).filter(Boolean)
        : task.department?.name
          ? [task.department.name]
          : [];

    return (
      <div
        key={task.id}
        className="group flex flex-wrap sm:flex-nowrap items-center gap-3 px-4 py-2.5 border-b border-border/60 hover:bg-muted/30 transition-colors"
      >
        <input
          type="checkbox"
          checked={isSelected}
          onChange={() => toggleSelectTask(task.id)}
          aria-label={`Select ${task.title}`}
          className="h-4 w-4 rounded border-border accent-primary cursor-pointer shrink-0"
        />

        <button
          type="button"
          onClick={() => toggleQuickComplete(task)}
          title={isDone ? 'Reopen task' : 'Complete task'}
          className="shrink-0 text-muted-foreground hover:text-primary transition-colors"
        >
          {isDone ? (
            <CheckCircle2 className="h-4 w-4 text-emerald-500" />
          ) : (
            <Circle className="h-4 w-4" />
          )}
        </button>

        <button
          type="button"
          onClick={() => setSelectedTaskId(task.id)}
          className="flex-1 min-w-0 text-left"
        >
          <div className="flex items-center gap-2 min-w-0">
            {task.taskKey && (
              <span className="text-[11px] font-mono text-muted-foreground shrink-0">{task.taskKey}</span>
            )}
            <span className={`text-sm font-medium truncate ${isDone ? 'line-through text-muted-foreground' : 'text-foreground'}`}>
              {task.title}
            </span>
            {task.recurrenceRule && (
              <span title="Recurring Task" className="text-indigo-500 shrink-0">
                <Repeat className="h-3.5 w-3.5" />
              </span>
            )}
            {task.requiresLocationVerification && (
              <span title="Location Verification Required" className="text-amber-500 shrink-0">
                <MapPin className="h-3.5 w-3.5" />
              </span>
            )}
            {task.untilDone && (
              <Badge variant="outline" className="text-[10px] py-0 px-1.5 border-amber-500/40 text-amber-600 shrink-0">
                Until Done
              </Badge>
            )}
            {Number((task as any).carriedForwardCount || 0) > 0 && (
              <Badge variant="warning" className="text-[10px] py-0 px-1.5 shrink-0">
                +{(task as any).carriedForwardCount}d carried
              </Badge>
            )}
            {task.approvalStatus && task.approvalStatus !== 'NONE' && (
              <Badge variant="outline" className="text-[10px] py-0 px-1.5 shrink-0">
                <FileCheck2 className="h-3 w-3 mr-1" />
                {task.approvalStatus}
              </Badge>
            )}
            {(task._count?.subtasks || 0) > 0 && (
              <span className="inline-flex items-center gap-0.5 text-[11px] text-muted-foreground shrink-0">
                <GitBranch className="h-3 w-3" />
                {task._count?.subtasks}
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1.5 mt-1">
            {task.project?.name && (
              <Badge variant="outline" className="text-[10px] py-0 px-1.5 font-normal">
                {task.project.name}
              </Badge>
            )}
            {!isPersonalWorkspace &&
              deptNames.slice(0, 2).map((dName, idx) => (
                <Badge key={idx} variant="secondary" className="text-[10px] py-0 px-1.5 font-normal">
                  {dName}
                </Badge>
              ))}
            {task.labels?.slice(0, 3).map((lRel) => {
              const lbl = lRel.label || (lRel as any);
              const color = lbl?.color || '#64748b';
              return (
                <span
                  key={lRel.labelId || lbl?.id}
                  className="inline-flex items-center rounded-full px-2 py-0 text-[10px] font-medium border"
                  style={{
                    borderColor: color,
                    color,
                    backgroundColor: `${color}15`,
                  }}
                >
                  {lbl?.name}
                </span>
              );
            })}
          </div>
        </button>

        <div className="flex items-center gap-2 shrink-0">
          {checklistTotal > 0 && (
            <span className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-md bg-muted text-muted-foreground tabular-nums">
              <ListChecks className="h-3.5 w-3.5" />
              {checklistDone}/{checklistTotal}
            </span>
          )}

          {task.status && (
            <span
              className="inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium"
              style={{
                borderColor: `${task.status.color || '#64748b'}40`,
                backgroundColor: `${task.status.color || '#64748b'}15`,
                color: task.status.color || '#64748b',
              }}
            >
              {task.status.name}
            </span>
          )}

          {task.priority && task.priority !== 'NONE' && (
            <span
              className={`inline-flex items-center rounded-md border px-1.5 py-0.5 text-[10px] font-semibold ${PRIORITY_BADGE_MAP[task.priority] || PRIORITY_BADGE_MAP.NONE}`}
            >
              {task.priority}
            </span>
          )}

          {task.dueDate && (
            <span
              className={`text-xs tabular-nums ${isOverdue ? 'text-rose-600 dark:text-rose-400 font-semibold' : 'text-muted-foreground'}`}
            >
              {new Date(task.dueDate).toLocaleDateString()}
            </span>
          )}

          {task.assignments && task.assignments.length > 0 && (
            <div className="flex -space-x-1.5">
              {task.assignments.slice(0, 3).map((a) => (
                <Avatar
                  key={a.userId}
                  src={a.user?.avatarUrl || undefined}
                  name={a.user?.displayName || 'User'}
                  size="sm"
                  className="h-6 w-6 ring-2 ring-background"
                />
              ))}
            </div>
          )}

          <TaskMoreActionsMenu
            task={task}
            workspaceId={activeWorkspaceId || ''}
            statuses={statuses}
            isFavorite={favoriteTaskIds.includes(task.id)}
            onToggleFavorite={toggleFavoriteTask}
            onOpenDetails={(t) => setSelectedTaskId(t.id)}
            onOpenEditModal={(t) => openEditTaskModal(t)}
            onOpenDuplicateModal={(t) => setDuplicateTarget(t)}
            onOpenMoveModal={(t) => setMoveTarget(t)}
            onOpenLogTimeModal={(t) => setLogTimeTarget(t)}
            onTaskChanged={() => emitWorkspaceTaskChanged()}
            onTaskRemoved={() => emitWorkspaceTaskChanged()}
            onNotify={notify}
          />
        </div>
      </div>
    );
  };

  if (!activeWorkspaceId) {
    return (
      <div className="rounded-2xl border border-dashed border-border p-10 text-center text-sm text-muted-foreground">
        Select or create a workspace to view and manage tasks.
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Header Row */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-2xl font-bold tracking-tight">
              {title || (contextKey === 'MY_TASKS' ? 'My Tasks' : 'Tasks')}
            </h1>
            <Badge variant="outline" className="text-xs font-medium">
              {total} {total === 1 ? 'task' : 'tasks'}
            </Badge>
            {isPersonalWorkspace && (
              <Badge variant="secondary" className="text-[11px]">
                Personal Workspace
              </Badge>
            )}
          </div>
          <p className="text-xs text-muted-foreground mt-0.5">
            {subtitle ||
              (contextKey === 'MY_TASKS'
                ? 'Focused task workbench with saved views, multi-filters, and live progress.'
                : 'Centralized workspace task execution hub across all projects, checklists, and approvals.')}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* View Mode Switcher */}
          <div className="inline-flex items-center rounded-xl border border-border bg-card p-0.5">
            {(
              [
                { key: 'TABLE', label: 'Table', icon: Table2 },
                { key: 'LIST', label: 'List', icon: List },
                { key: 'BOARD', label: 'Board', icon: Kanban },
                { key: 'CALENDAR', label: 'Calendar', icon: CalendarIcon },
              ] as const
            ).map(({ key, label, icon: Icon }) => (
              <button
                key={key}
                type="button"
                onClick={() => handleViewModeChange(key)}
                className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors ${
                  viewMode === key
                    ? 'bg-primary text-primary-foreground shadow-xs'
                    : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                <span className="hidden md:inline">{label}</span>
              </button>
            ))}
          </div>

          {canCreateTask && (
            <Button size="sm" onClick={() => openCreateTaskModal()} className="gap-1.5">
              <Plus className="h-4 w-4" />
              Add Task
            </Button>
          )}
        </div>
      </div>

      {/* Scope Tabs */}
      <div className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-2">
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { key: 'ALL', label: 'All Tasks', count: scopeCounts.ALL },
                { key: 'MINE', label: 'My Tasks', count: scopeCounts.MINE },
                ...(!isPersonalWorkspace
                  ? [{ key: 'DEPT' as const, label: 'By Department', count: scopeCounts.DEPT }]
                  : []),
              ] as Array<{ key: 'ALL' | 'MINE' | 'DEPT'; label: string; count?: number }>
            ).map((tab) => {
              const active = scope === tab.key && !activeSavedView;
              return (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => {
                    setActiveSavedView(null);
                    setScope(tab.key);
                    setOffset(0);
                  }}
                  className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold transition-colors ${
                    active
                      ? 'bg-primary text-primary-foreground shadow-xs'
                      : 'bg-card border border-border text-muted-foreground hover:text-foreground'
                  }`}
                >
                  <span>{tab.label}</span>
                  {typeof tab.count === 'number' && (
                    <span
                      className={`rounded-full px-1.5 py-0.2 text-[10px] tabular-nums ${
                        active ? 'bg-primary-foreground/20 text-primary-foreground' : 'bg-muted text-muted-foreground'
                      }`}
                    >
                      {tab.count}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          {/* Saved Views Quick Selector */}
          <div className="flex flex-wrap items-center gap-1.5">
            {sortedSavedViews.slice(0, 5).map((view) => {
              const isActive = activeSavedView?.id === view.id;
              return (
                <div
                  key={view.id}
                  className={`inline-flex items-center rounded-lg border text-xs transition-colors ${
                    isActive
                      ? 'border-primary bg-primary/10 text-primary font-semibold'
                      : 'border-border bg-card text-muted-foreground hover:text-foreground'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => (isActive ? setActiveSavedView(null) : applySavedView(view))}
                    className="inline-flex items-center gap-1 px-2.5 py-1"
                  >
                    {view.isPinned && <Pin className="h-3 w-3 text-amber-500" />}
                    {view.isDefault && <Star className="h-3 w-3 text-primary" />}
                    <span className="truncate max-w-[120px]">{view.name}</span>
                  </button>
                  <button
                    type="button"
                    title={view.isPinned ? 'Unpin view' : 'Pin view'}
                    onClick={() => handleTogglePinView(view)}
                    className="px-1 py-1 text-muted-foreground hover:text-foreground border-l border-border/60"
                  >
                    <Pin className="h-3 w-3" />
                  </button>
                  <button
                    type="button"
                    title={view.isDefault ? 'Clear default' : 'Set as default view'}
                    onClick={() => handleSetDefaultView(view)}
                    className="px-1 py-1 text-muted-foreground hover:text-foreground"
                  >
                    <Star className="h-3 w-3" />
                  </button>
                  <button
                    type="button"
                    title="Edit view"
                    onClick={() => {
                      setEditingSavedView(view);
                      setSavedViewModalOpen(true);
                    }}
                    className="px-1 py-1 text-muted-foreground hover:text-foreground"
                  >
                    <Sparkles className="h-3 w-3" />
                  </button>
                  <button
                    type="button"
                    title="Duplicate view"
                    onClick={() => handleDuplicateView(view)}
                    className="px-1 py-1 text-muted-foreground hover:text-foreground"
                  >
                    <Copy className="h-3 w-3" />
                  </button>
                  <button
                    type="button"
                    title="Delete view"
                    onClick={() => handleDeleteView(view)}
                    className="px-1.5 py-1 text-muted-foreground hover:text-destructive"
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                </div>
              );
            })}

            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => {
                setEditingSavedView(null);
                setSavedViewModalOpen(true);
              }}
              className="h-7 text-xs gap-1"
            >
              <Bookmark className="h-3.5 w-3.5" />
              Save View
            </Button>
          </div>
        </div>

        {/* Mine Mode Sub-Tabs */}
        {scope === 'MINE' && !activeSavedView && (
          <div className="flex flex-wrap items-center gap-1.5">
            {MINE_MODES.map((m) => (
              <button
                key={m.key}
                type="button"
                onClick={() => {
                  setMineMode(m.key);
                  setOffset(0);
                }}
                className={`rounded-lg px-2.5 py-1 text-[11px] font-medium transition-colors ${
                  mineMode === m.key
                    ? 'bg-secondary text-secondary-foreground font-semibold'
                    : 'text-muted-foreground hover:bg-muted/60 hover:text-foreground'
                }`}
              >
                {m.label}
              </button>
            ))}
          </div>
        )}

        {/* Department Focus Pills */}
        {scope === 'DEPT' && !isPersonalWorkspace && !activeSavedView && departments.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] font-medium text-muted-foreground mr-1">Departments:</span>
            {departments.map((dept: any) => {
              const selected = (advancedFilters.departmentIds || []).includes(dept.id);
              return (
                <button
                  key={dept.id}
                  type="button"
                  onClick={() => {
                    const current = advancedFilters.departmentIds || [];
                    const next = selected
                      ? current.filter((d) => d !== dept.id)
                      : [...current, dept.id];
                    setAdvancedFilters((p) => ({
                      ...p,
                      departmentIds: next.length ? next : undefined,
                    }));
                    setOffset(0);
                  }}
                  className={`rounded-lg border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                    selected
                      ? 'border-primary bg-primary/10 text-primary'
                      : 'border-border bg-card text-muted-foreground hover:text-foreground'
                  }`}
                >
                  {dept.name}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* 12 Horizontal Status Filter Chips */}
      <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
        {STATUS_CHIPS.map((chip) => {
          const active = statusFilter === chip.key && !activeSavedView;
          const cnt = statusCounts[chip.key];
          return (
            <button
              key={chip.key}
              type="button"
              onClick={() => {
                setActiveSavedView(null);
                setStatusFilter(chip.key);
                setOffset(0);
              }}
              className={`shrink-0 inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition-colors ${
                active
                  ? 'border-primary bg-primary/15 text-primary font-semibold'
                  : 'border-border bg-card text-muted-foreground hover:text-foreground'
              }`}
            >
              <span>{chip.label}</span>
              {typeof cnt === 'number' && (
                <span className="rounded-full bg-background/80 px-1.5 text-[10px] tabular-nums text-foreground/80">
                  {cnt}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* Search, Sort, GroupBy & Advanced Filters Toolbar */}
      <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-border bg-card/70 p-2.5">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
          <input
            type="text"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder="Search tasks by title, key, description, or label..."
            className="w-full h-8 rounded-xl border border-border bg-background pl-8 pr-7 text-xs focus:outline-none focus:ring-2 focus:ring-primary/30"
          />
          {searchInput && (
            <button
              type="button"
              onClick={() => {
                setSearchInput('');
                setDebouncedSearch('');
              }}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        {/* Sort Selector */}
        <div className="flex items-center gap-1">
          <select
            aria-label="Sort tasks"
            value={sortBy}
            onChange={(e) => {
              const val = e.target.value;
              setSortBy(val);
              const defaultDir =
                val === 'ALPHABETICAL' || val === 'DUE_DATE' || val === 'OLDEST' || val === 'OVERDUE_FIRST'
                  ? 'asc'
                  : 'desc';
              setSortDirection(defaultDir);
              setActiveSavedView(null);
              setOffset(0);
              persistPreferences({ sortBy: val, sortDirection: defaultDir });
            }}
            className="h-8 rounded-xl border border-border bg-background px-2.5 text-xs focus:outline-none focus:ring-2 focus:ring-primary/30"
          >
            {SORT_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                Sort: {opt.label}
              </option>
            ))}
          </select>

          <button
            type="button"
            title={`Direction: ${sortDirection.toUpperCase()}`}
            onClick={() => {
              const nextDir = sortDirection === 'asc' ? 'desc' : 'asc';
              setSortDirection(nextDir);
              setActiveSavedView(null);
              persistPreferences({ sortDirection: nextDir });
            }}
            className="h-8 px-2 rounded-xl border border-border bg-background text-[11px] font-medium uppercase hover:bg-muted/50"
          >
            {sortDirection}
          </button>
        </div>

        {/* Group By Selector */}
        <div className="flex items-center gap-1">
          <Layers className="h-3.5 w-3.5 text-muted-foreground ml-1" />
          <select
            aria-label="Group tasks"
            value={groupBy}
            onChange={(e) => handleGroupByChange(e.target.value)}
            className="h-8 rounded-xl border border-border bg-background px-2.5 text-xs focus:outline-none focus:ring-2 focus:ring-primary/30"
          >
            {GROUP_OPTIONS.filter((g) => !(isPersonalWorkspace && g.hideInPersonal)).map((opt) => (
              <option key={opt.value} value={opt.value}>
                Group: {opt.label}
              </option>
            ))}
          </select>
        </div>

        <TaskAdvancedFilterDrawer
          filters={advancedFilters}
          onApply={(next) => {
            setActiveSavedView(null);
            setAdvancedFilters(next);
            setOffset(0);
          }}
          onReset={handleResetAllFilters}
          statuses={statuses}
          members={members}
          departments={departments}
          projects={projects}
          labels={labels}
          customFields={customFields}
          isPersonalWorkspace={isPersonalWorkspace}
          countMatches={async (draft) => {
            const res = await tasksApi.queryTasks(
              normalizeFiltersForQuery({
                ...draft,
                workspaceId: activeWorkspaceId as string,
                scope: isPersonalWorkspace && scope === 'DEPT' ? 'ALL' : scope,
                mineMode: scope === 'MINE' ? mineMode : undefined,
                statusFilter,
                search: debouncedSearch || undefined,
                limit: 1,
                offset: 0,
              }),
            );
            return res.meta?.total ?? res.data.length;
          }}
        />
      </div>

      {/* Active Filter Summary Chips */}
      {(activeFilterPills.length > 0 || activeAdvancedCount > 0) && (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[11px] text-muted-foreground">Active filters:</span>
          {activeFilterPills.map((pill) => (
            <span
              key={pill.key}
              className="inline-flex items-center gap-1 rounded-full bg-primary/10 text-primary px-2.5 py-0.5 text-[11px] font-medium"
            >
              {pill.label}
              <button type="button" onClick={pill.onClear} className="hover:text-primary/70">
                <X className="h-3 w-3" />
              </button>
            </span>
          ))}
          <button
            type="button"
            onClick={handleResetAllFilters}
            className="text-[11px] font-medium text-muted-foreground hover:text-foreground underline ml-1"
          >
            Clear all
          </button>
        </div>
      )}

      {/* Notifications & Partial Bulk Error Banner */}
      {toastMessage && (
        <div className="flex items-center justify-between gap-2 rounded-xl border border-primary/30 bg-primary/10 px-3.5 py-2 text-xs text-foreground">
          <span>{toastMessage}</span>
          <button type="button" onClick={() => setToastMessage(null)}>
            <X className="h-3.5 w-3.5 text-muted-foreground" />
          </button>
        </div>
      )}

      {bulkErrors.length > 0 && (
        <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-700 dark:text-rose-300 space-y-1">
          <div className="flex items-center justify-between font-semibold">
            <span className="inline-flex items-center gap-1.5">
              <AlertCircle className="h-4 w-4" />
              Some tasks could not be updated in bulk:
            </span>
            <button type="button" onClick={() => setBulkErrors([])}>
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
          <ul className="list-disc pl-5 space-y-0.5">
            {bulkErrors.map((e, i) => (
              <li key={`${e.taskId}-${i}`}>
                <span className="font-mono">{e.taskId.slice(0, 8)}</span>: {e.message}
              </li>
            ))}
          </ul>
        </div>
      )}

      {confirmBulkTrash && selectedTaskIds.length > 0 && (
        <div className="flex items-center justify-between gap-3 rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-2.5 text-xs">
          <span className="font-medium text-rose-700 dark:text-rose-300">
            Move {selectedTaskIds.length} selected task{selectedTaskIds.length === 1 ? '' : 's'} to trash?
          </span>
          <div className="flex items-center gap-2">
            <Button
              size="sm"
              variant="outline"
              onClick={() => setConfirmBulkTrash(false)}
              className="h-7 text-xs"
            >
              Cancel
            </Button>
            <Button
              size="sm"
              disabled={isBulkOperating}
              onClick={() => runBulkOperation({ moveToTrash: true }, 'Moved to trash')}
              className="h-7 text-xs bg-rose-600 text-white hover:bg-rose-700"
            >
              Confirm Trash
            </Button>
          </div>
        </div>
      )}

      {/* Bulk Action Toolbar */}
      <BulkActionToolbar
        selectedCount={selectedTaskIds.length}
        onClearSelection={() => {
          setSelectedTaskIds([]);
          setConfirmBulkTrash(false);
        }}
        statuses={statuses}
        members={members}
        departments={departments}
        labels={labels}
        isPersonalWorkspace={isPersonalWorkspace}
        onBulkStatusChange={(statusId) => runBulkOperation({ statusId }, 'Updated status')}
        onBulkPriorityChange={(priority) => runBulkOperation({ priority }, 'Updated priority')}
        onBulkDueDateChange={(dueDate) => runBulkOperation({ dueDate }, 'Updated due date')}
        onBulkAssigneeAdd={(addAssigneeId) => runBulkOperation({ addAssigneeId }, 'Added assignee')}
        onBulkDepartmentChange={(departmentId) => runBulkOperation({ departmentId }, 'Updated department')}
        onBulkLabelAdd={(labelId) => runBulkOperation({ addLabelIds: [labelId] }, 'Attached label')}
        onBulkComplete={() => runBulkOperation({ complete: true }, 'Completed')}
        onBulkReopen={() => runBulkOperation({ reopen: true }, 'Reopened')}
        onBulkDuplicate={() => runBulkOperation({ duplicate: true }, 'Duplicated')}
        onBulkArchive={() => runBulkOperation({ isArchived: true }, 'Archived')}
        onBulkDelete={() => setConfirmBulkTrash(true)}
        isOperating={isBulkOperating}
      />

      {/* Error State */}
      {queryError && (
        <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-4 text-xs text-rose-600 dark:text-rose-400">
          {queryError}
        </div>
      )}

      {/* Main Content Area */}
      {isLoading ? (
        <div className="flex items-center justify-center rounded-2xl border border-border bg-card/50 py-16 text-sm text-muted-foreground gap-2">
          <Loader2 className="h-4 w-4 animate-spin" />
          Loading workspace tasks...
        </div>
      ) : tasks.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-border bg-card/40 p-12 text-center space-y-3">
          <p className="text-sm font-medium text-foreground">No tasks match the current view or filters</p>
          <p className="text-xs text-muted-foreground">
            Try clearing active filters, switching scope tabs, or create a new task right here.
          </p>
          <div className="flex items-center justify-center gap-2 pt-1">
            {(activeFilterPills.length > 0 || activeAdvancedCount > 0) && (
              <Button size="sm" variant="outline" onClick={handleResetAllFilters}>
                Reset Filters
              </Button>
            )}
            {canCreateTask && (
              <Button size="sm" onClick={() => openCreateTaskModal()} className="gap-1.5">
                <Plus className="h-4 w-4" />
                Create Task
              </Button>
            )}
          </div>
        </div>
      ) : viewMode === 'TABLE' ? (
        <TaskTableView
          tasks={tasks}
          groups={groups}
          statuses={statuses}
          workspaceId={activeWorkspaceId}
          isPersonalWorkspace={isPersonalWorkspace}
          selectedTaskIds={selectedTaskIds}
          onToggleSelectTask={toggleSelectTask}
          onToggleSelectAll={toggleSelectAll}
          visibleColumns={visibleColumns}
          columnOrder={columnOrder}
          columnWidths={columnWidths}
          onUpdateColumnConfig={handleUpdateColumnConfig}
          sortBy={sortBy}
          onChangeSort={handleSortChange}
          onSelectTask={(t) => setSelectedTaskId(t.id)}
          onOpenEditModal={openEditTaskModal}
          onOpenDuplicateModal={(t) => setDuplicateTarget(t)}
          onOpenMoveModal={(t) => setMoveTarget(t)}
          onOpenLogTimeModal={(t) => setLogTimeTarget(t)}
          onTaskChanged={() => emitWorkspaceTaskChanged()}
          onNotify={notify}
        />
      ) : viewMode === 'BOARD' ? (
        <TaskKanbanView
          tasks={tasks}
          statuses={statuses}
          workspaceId={activeWorkspaceId}
          groupByPriority={groupBy === 'PRIORITY'}
          onSelectTask={(t) => setSelectedTaskId(t.id)}
          onQuickCreateInColumn={() => openCreateTaskModal()}
          onOpenEditModal={openEditTaskModal}
          onOpenDuplicateModal={(t) => setDuplicateTarget(t)}
          onOpenMoveModal={(t) => setMoveTarget(t)}
          onOpenLogTimeModal={(t) => setLogTimeTarget(t)}
          onTaskChanged={() => emitWorkspaceTaskChanged()}
          onNotify={notify}
        />
      ) : viewMode === 'CALENDAR' ? (
        <TaskCalendarView
          tasks={tasks}
          onSelectTask={(t) => setSelectedTaskId(t.id)}
          onQuickCreateForDate={(dateIso) => openCreateTaskModal({ dueDate: dateIso })}
          onTaskChanged={() => emitWorkspaceTaskChanged()}
          onNotify={notify}
        />
      ) : (
        /* LIST VIEW */
        <div className="rounded-2xl border border-border bg-card overflow-hidden">
          <div className="flex items-center justify-between px-4 py-2 border-b border-border bg-muted/30 text-xs text-muted-foreground">
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={tasks.length > 0 && tasks.every((t) => selectedTaskIds.includes(t.id))}
                onChange={toggleSelectAll}
                className="h-4 w-4 rounded border-border accent-primary"
              />
              <span>Select all on page ({tasks.length})</span>
            </label>
            <span className="tabular-nums">Total: {total}</span>
          </div>

          {groups && groups.length > 0 ? (
            groups.map((grp) => {
              const isCollapsed = Boolean(collapsedListGroups[grp.key]);
              return (
                <div key={grp.key}>
                  <button
                    type="button"
                    onClick={() =>
                      setCollapsedListGroups((prev) => ({ ...prev, [grp.key]: !prev[grp.key] }))
                    }
                    className="w-full flex items-center justify-between px-4 py-2 bg-muted/40 border-b border-border text-xs font-semibold hover:bg-muted/60"
                  >
                    <span className="inline-flex items-center gap-1.5">
                      <ChevronDown
                        className={`h-3.5 w-3.5 transition-transform ${isCollapsed ? '-rotate-90' : ''}`}
                      />
                      {grp.label}
                    </span>
                    <Badge variant="outline" className="text-[10px]">
                      {grp.count}
                    </Badge>
                  </button>
                  {!isCollapsed && grp.tasks.map(renderListRow)}
                </div>
              );
            })
          ) : (
            tasks.map(renderListRow)
          )}
        </div>
      )}

      {/* Pagination Bar (Table & List views) */}
      {(viewMode === 'TABLE' || viewMode === 'LIST') && total > limit && (
        <div className="flex items-center justify-between rounded-xl border border-border bg-card px-4 py-2 text-xs text-muted-foreground">
          <span className="tabular-nums">
            Showing {offset + 1}–{Math.min(offset + tasks.length, total)} of {total} tasks
          </span>
          <div className="flex items-center gap-1.5">
            <Button
              size="sm"
              variant="outline"
              disabled={offset === 0}
              onClick={() => setOffset((p) => Math.max(0, p - limit))}
              className="h-7 px-2 text-xs"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
              Prev
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={offset + limit >= total}
              onClick={() => setOffset((p) => p + limit)}
              className="h-7 px-2 text-xs"
            >
              Next
              <ChevronRight className="h-3.5 w-3.5" />
            </Button>
          </div>
        </div>
      )}

      {/* Drawers & Modals */}
      <TaskDetailDrawer
        taskId={selectedTaskId}
        isOpen={Boolean(selectedTaskId)}
        onClose={() => setSelectedTaskId(null)}
        workspaceId={activeWorkspaceId}
        onTaskUpdated={(updated) => emitWorkspaceTaskChanged(updated)}
      />

      <AdvancedAddTaskModal
        isOpen={addEditModalOpen}
        onClose={() => {
          setAddEditModalOpen(false);
          setEditingTask(null);
          setQuickCreateDueDate(undefined);
        }}
        workspaceId={activeWorkspaceId}
        mode={editingTask ? 'edit' : 'create'}
        taskId={editingTask?.id}
        initialTask={editingTask}
        defaultDueDate={quickCreateDueDate}
        onCreated={() => emitWorkspaceTaskChanged()}
        onUpdated={(updated) => emitWorkspaceTaskChanged(updated)}
      />

      {duplicateTarget && (
        <TaskDuplicateModal
          isOpen={Boolean(duplicateTarget)}
          onClose={() => setDuplicateTarget(null)}
          taskId={duplicateTarget.id}
          originalTitle={duplicateTarget.title}
          onDuplicated={(newTask) => {
            notify(`Duplicated "${duplicateTarget.title}"`);
            emitWorkspaceTaskChanged(newTask);
          }}
        />
      )}

      {moveTarget && (
        <TaskMoveModal
          isOpen={Boolean(moveTarget)}
          onClose={() => setMoveTarget(null)}
          taskId={moveTarget.id}
          taskTitle={moveTarget.title}
          workspaceId={activeWorkspaceId}
          currentProjectId={moveTarget.projectId}
          onMoved={() => {
            notify(`Moved "${moveTarget.title}"`);
            emitWorkspaceTaskChanged();
          }}
        />
      )}

      {logTimeTarget && (
        <LogTimeModal
          isOpen={Boolean(logTimeTarget)}
          onClose={() => setLogTimeTarget(null)}
          taskId={logTimeTarget.id}
          taskTitle={logTimeTarget.title}
          onTimeLogged={() => {
            notify(`Logged time on "${logTimeTarget.title}"`);
            emitWorkspaceTaskChanged();
          }}
        />
      )}

      <SavedViewsModal
        isOpen={savedViewModalOpen}
        onClose={() => {
          setSavedViewModalOpen(false);
          setEditingSavedView(null);
        }}
        workspaceId={activeWorkspaceId}
        currentViewType={viewMode}
        filters={{
          ...advancedFilters,
          scope,
          mineMode: scope === 'MINE' ? mineMode : undefined,
          statusFilter,
          search: debouncedSearch || undefined,
        }}
        sorting={{ sortBy, sortDirection }}
        grouping={{ groupBy }}
        visibleColumns={visibleColumns}
        editingView={editingSavedView}
        onViewSaved={async () => {
          const fresh = await tasksApi.getSavedViews(activeWorkspaceId).catch(() => []);
          setSavedViews(Array.isArray(fresh) ? fresh : []);
          notify(editingSavedView ? 'Saved view updated' : 'Saved view created');
        }}
      />
      {completionGate.renderGateModals()}
    </div>
  );
}
