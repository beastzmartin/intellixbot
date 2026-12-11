'use client';

import { CustomFieldDefinition, FieldMember, customFieldsApi } from '@/lib/api/custom-fields.api';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowDownWideNarrow,
  ArrowUpNarrowWide,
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
  Pencil,
  MapPin,
  Pin,
  Plus,
  Repeat,
  Search,
  Star,
  Table2,
  Trash2,
  Wand2,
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
import { useAuth } from '@/lib/auth/AuthContext';
import { formatDue, humanize, priorityLabel, statsFromCounts } from '@/lib/tasks/task-format';
import { useRealtimeChannel } from '@/lib/realtime/useRealtime';
import { useTaskCompletionAction } from '@/hooks/useTaskCompletionAction';
import { AdvancedAddTaskModal } from './AdvancedAddTaskModal';
import { AiTaskCreatorDialog } from './ai/AiTaskCreatorDialog';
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
type MineModeType = 'ALL' | 'MY_WORK' | 'ASSIGNED_TO_ME' | 'ASSIGNED_BY_ME' | 'CREATED_BY_ME' | 'FOLLOWING';
const MINE_MODE_KEYS: MineModeType[] = ['ALL', 'MY_WORK', 'ASSIGNED_TO_ME', 'ASSIGNED_BY_ME', 'CREATED_BY_ME', 'FOLLOWING'];

const STATUS_CHIPS: Array<{ key: string; label: string }> = [
  { key: 'ALL', label: 'All' },
  { key: 'PENDING', label: 'Pending' },
  { key: 'IN_PROGRESS', label: 'In progress' },
  { key: 'COMPLETED', label: 'Completed' },
  { key: 'OVERDUE', label: 'Overdue' },
  { key: 'AWAITING_APPROVAL', label: 'Awaiting approval' },
  { key: 'REPEATING', label: 'Repeating' },
  { key: 'BLOCKED', label: 'Blocked' },
  { key: 'ON_HOLD', label: 'On hold' },
  { key: 'CHANGES_REQUESTED', label: 'Changes requested' },
  { key: 'CANCELLED', label: 'Cancelled' },
  { key: 'ARCHIVED', label: 'Archived' },
];

const SORT_OPTIONS: Array<{ value: string; label: string }> = [
  { value: 'NEWEST', label: 'Newest' },
  { value: 'OLDEST', label: 'Oldest' },
  { value: 'DUE_DATE', label: 'Due date' },
  { value: 'PRIORITY', label: 'Priority' },
  { value: 'RECENTLY_UPDATED', label: 'Recently updated' },
  { value: 'RECENTLY_COMPLETED', label: 'Recently completed' },
  { value: 'ALPHABETICAL', label: 'Title A–Z' },
  { value: 'OVERDUE_FIRST', label: 'Overdue first' },
];

const GROUP_OPTIONS: Array<{ value: string; label: string; hideInPersonal?: boolean }> = [
  { value: 'NONE', label: 'None' },
  { value: 'STATUS', label: 'Status' },
  { value: 'PRIORITY', label: 'Priority' },
  { value: 'PROJECT', label: 'Project' },
  { value: 'DEPARTMENT', label: 'Department', hideInPersonal: true },
  { value: 'ASSIGNEE', label: 'Assignee' },
  { value: 'DUE_DATE', label: 'Due date' },
];

const MINE_MODES: Array<{ key: MineModeType; label: string }> = [
  { key: 'ASSIGNED_TO_ME', label: 'Assigned to me' },
  // Assigned to me or owned by me: exactly what the My work dashboard counts (UIX-024)
  { key: 'MY_WORK', label: 'My work' },
  { key: 'ASSIGNED_BY_ME', label: 'Assigned by me' },
  { key: 'CREATED_BY_ME', label: 'Created by me' },
  { key: 'FOLLOWING', label: 'Following' },
  { key: 'ALL', label: 'All of these' },
];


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
  const { user } = useAuth();
  const isPersonalWorkspace = useMemo(
    () => (activeWorkspace?.type || '').toUpperCase() === 'PERSONAL',
    [activeWorkspace?.type],
  );

  // Core navigation/view state
  const [scope, setScope] = useState<'ALL' | 'MINE' | 'DEPT'>(initialScope);
  // "My tasks" opens on the work assigned to this person; the wider sets are one click away
  const [mineMode, setMineMode] = useState<MineModeType>('ASSIGNED_TO_ME');
  // Dashboard cards open the list they counted: /my-tasks?mine=MY_WORK
  useEffect(() => {
    const wanted = new URLSearchParams(window.location.search).get('mine') as MineModeType | null;
    if (wanted && MINE_MODE_KEYS.includes(wanted)) setMineMode(wanted);
  }, []);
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
  const [customFields, setCustomFields] = useState<CustomFieldDefinition[]>([]);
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
  const [aiCreatorOpen, setAiCreatorOpen] = useState(false);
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
      const [ctx, viewsRes, prefRes, fieldsRes] = await Promise.all([
        tasksApi.getCreateContext(activeWorkspaceId).catch(() => null),
        tasksApi.getSavedViews(activeWorkspaceId).catch(() => []),
        tasksApi.getTaskTablePreference(activeWorkspaceId, contextKey).catch(() => null),
        customFieldsApi.list(activeWorkspaceId).catch(() => []),
      ]);

      if (ctx) {
        setStatuses(Array.isArray(ctx.statuses) ? ctx.statuses : []);
        setProjects(Array.isArray(ctx.projects) ? ctx.projects : []);
        setDepartments(Array.isArray(ctx.allWorkspaceDepartments) ? ctx.allWorkspaceDepartments : []);
        setMembers(Array.isArray(ctx.allWorkspaceMembers) ? ctx.allWorkspaceMembers : []);
        setLabels(Array.isArray(ctx.labels) ? ctx.labels : []);
        setCapabilities(ctx.capabilities || {});
      }

      setCustomFields(Array.isArray(fieldsRes) ? fieldsRes : []);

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
        const knownSort =
          !prefRes.sortBy?.startsWith('cf_') || (fieldsRes || []).some((f) => `cf_${f.id}` === prefRes.sortBy);
        if (prefRes.sortBy && knownSort) setSortBy(prefRes.sortBy);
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

  const fieldMembers = useMemo<FieldMember[]>(
    () =>
      members.map((m: any) => ({
        id: m.userId,
        displayName: m.user?.displayName || null,
        avatarUrl: m.user?.avatarUrl || null,
      })),
    [members],
  );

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
      nextDir = nextSort === 'ALPHABETICAL' || nextSort === 'DUE_DATE' || nextSort === 'OLDEST' || nextSort === 'OVERDUE_FIRST' || nextSort.startsWith('cf_') ? 'asc' : 'desc';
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

  const stats = useMemo(() => statsFromCounts(statusCounts), [statusCounts]);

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
            <CheckCircle2 className="h-4 w-4 text-success" strokeWidth={1.75} />
          ) : (
            <Circle className="h-4 w-4" strokeWidth={1.5} />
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
              <span title="Repeats" className="shrink-0 text-muted-foreground">
                <Repeat className="h-3.5 w-3.5" strokeWidth={1.5} />
              </span>
            )}
            {task.requiresLocationVerification && (
              <span title="On-site check required" className="shrink-0 text-muted-foreground">
                <MapPin className="h-3.5 w-3.5" strokeWidth={1.5} />
              </span>
            )}
            {task.untilDone && (
              <span className="shrink-0 text-[11px] text-muted-foreground">Until done</span>
            )}
            {Number((task as any).carriedForwardCount || 0) > 0 && (
              <span className="shrink-0 text-[11px] text-amber-700 dark:text-amber-400">
                Carried {(task as any).carriedForwardCount}d
              </span>
            )}
            {task.approvalStatus && task.approvalStatus !== 'NONE' && (
              <span className="inline-flex shrink-0 items-center gap-1 text-[11px] text-muted-foreground">
                <FileCheck2 className="h-3 w-3" strokeWidth={1.5} />
                {humanize(task.approvalStatus)}
              </span>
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
              <span className="text-xs text-muted-foreground">{task.project.name}</span>
            )}
            {!isPersonalWorkspace &&
              deptNames.slice(0, 2).map((dName, idx) => (
                <span key={idx} className="text-xs text-muted-foreground">
                  · {dName}
                </span>
              ))}
            {task.labels?.slice(0, 3).map((lRel) => {
              const lbl = lRel.label || (lRel as any);
              const color = lbl?.color || '#64748b';
              return (
                <span
                  key={lRel.labelId || lbl?.id}
                  className="inline-flex items-center gap-1 rounded-md border border-border px-1.5 text-[11px] text-muted-foreground"
                >
                  <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: color }} aria-hidden />
                  {lbl?.name}
                </span>
              );
            })}
          </div>
        </button>

        <div className="flex items-center gap-2 shrink-0">
          {checklistTotal > 0 && (
            <span className="hidden items-center gap-1 font-mono text-[11px] tabular-nums text-muted-foreground sm:inline-flex">
              <ListChecks className="h-3.5 w-3.5" strokeWidth={1.5} />
              {checklistDone}/{checklistTotal}
            </span>
          )}

          {task.status && (
            <span className="hidden items-center gap-1.5 whitespace-nowrap text-xs text-foreground md:inline-flex">
              <span className="h-2 w-2 rounded-full" style={{ backgroundColor: task.status.color || '#71717a' }} aria-hidden />
              {task.status.name}
            </span>
          )}

          {task.priority && task.priority !== 'NONE' && (
            <span
              className={`hidden whitespace-nowrap text-xs sm:inline ${
                task.priority === 'URGENT'
                  ? 'font-medium text-destructive'
                  : task.priority === 'HIGH'
                    ? 'font-medium text-amber-700 dark:text-amber-400'
                    : 'text-muted-foreground'
              }`}
            >
              {priorityLabel(task.priority)}
            </span>
          )}

          {task.dueDate && (
            <span
              className={`whitespace-nowrap text-xs tabular-nums ${isOverdue ? 'font-medium text-destructive' : 'text-muted-foreground'}`}
            >
              {formatDue(task.dueDate, task.dueTimezone || activeWorkspace?.timezone)}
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
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0">
          <div className="flex items-baseline gap-3">
            <h1 className="text-2xl font-semibold tracking-tight">
              {title || (contextKey === 'MY_TASKS' ? 'My tasks' : 'Tasks')}
            </h1>
            <span className="font-mono text-sm tabular-nums text-muted-foreground">
              {total} {total === 1 ? 'task' : 'tasks'}
            </span>
          </div>
          <p className="mt-1 text-sm text-muted-foreground">
            {subtitle ||
              (contextKey === 'MY_TASKS'
                ? 'Work assigned to you, delegated by you, or followed by you'
                : `Every task in ${activeWorkspace?.name || 'this workspace'}`)}
            {isPersonalWorkspace && ' · Personal workspace'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* View Mode Switcher */}
          <div role="tablist" aria-label="Layout" className="inline-flex h-9 items-center rounded-lg border border-border bg-muted p-0.5">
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
                role="tab"
                aria-selected={viewMode === key}
                aria-label={label}
                onClick={() => handleViewModeChange(key)}
                className={`inline-flex h-8 items-center gap-1.5 rounded-md px-2.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                  viewMode === key
                    ? 'bg-surface text-foreground shadow-xs'
                    : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                <Icon className="h-3.5 w-3.5" strokeWidth={1.5} />
                <span className="hidden md:inline">{label}</span>
              </button>
            ))}
          </div>

          {canCreateTask && (
            <Button variant="outline" onClick={() => setAiCreatorOpen(true)} className="gap-1.5">
              <Wand2 className="h-4 w-4" strokeWidth={1.5} />
              <span className="hidden sm:inline">Create with AI</span>
              <span className="sm:hidden">AI</span>
            </Button>
          )}
          {canCreateTask && (
            <Button onClick={() => openCreateTaskModal()} className="gap-1.5">
              <Plus className="h-4 w-4" strokeWidth={1.75} />
              New task
            </Button>
          )}
        </div>
      </div>

      {/* Headline figures: each one is also the filter that lists those tasks */}
      {!activeSavedView && (
        <dl className="grid grid-cols-2 overflow-hidden rounded-xl border border-border bg-surface sm:grid-cols-4">
          {(
            [
              { key: 'PENDING', label: 'Open', value: stats.open, hint: 'Not started or in progress', filter: null },
              { key: 'OVERDUE', label: 'Overdue', value: stats.overdue, hint: 'Past the due time', filter: 'OVERDUE' },
              {
                key: 'AWAITING_APPROVAL',
                label: 'Awaiting approval',
                value: stats.awaitingApproval,
                hint: 'Submitted for review',
                filter: 'AWAITING_APPROVAL',
              },
              { key: 'COMPLETED', label: 'Completed', value: stats.completed, hint: 'Done in this view', filter: 'COMPLETED' },
            ] as const
          ).map((f, i) => {
            const active = Boolean(f.filter) && statusFilter === f.filter;
            const Tag = f.filter ? 'button' : 'div';
            return (
              <Tag
                key={f.key}
                {...(f.filter
                  ? {
                      type: 'button' as const,
                      'aria-pressed': active,
                      title: active ? 'Show all tasks' : `Show only ${f.label.toLowerCase()} tasks`,
                      onClick: () => {
                        setActiveSavedView(null);
                        setStatusFilter(active ? 'ALL' : (f.filter as string));
                        setOffset(0);
                      },
                    }
                  : {})}
                className={`group px-4 py-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring ${
                  i > 0 ? 'border-l border-border' : ''
                } ${i === 2 ? 'max-sm:border-l-0 max-sm:border-t' : ''} ${i === 3 ? 'max-sm:border-t' : ''} ${
                  active ? 'bg-surface-active' : f.filter ? 'hover:bg-surface-hover' : ''
                }`}
              >
                <dt className="text-xs text-muted-foreground">{f.label}</dt>
                <dd
                  className={`mt-1 text-2xl font-medium tabular-nums ${
                    f.key === 'OVERDUE' && f.value > 0 ? 'text-destructive' : 'text-foreground'
                  }`}
                >
                  {isLoading && !Object.keys(statusCounts).length ? '–' : f.value}
                </dd>
                <dd className="mt-0.5 truncate text-[11px] text-muted-foreground">{f.hint}</dd>
              </Tag>
            );
          })}
        </dl>
      )}

      {/* Scope Tabs */}
      <div className="flex flex-col gap-2">
        <div className="flex flex-wrap items-end justify-between gap-2 border-b border-border">
          <div role="tablist" aria-label="Scope" className="-mb-px flex flex-wrap items-center gap-4">
            {(
              [
                { key: 'ALL', label: 'All tasks', count: scopeCounts.ALL },
                { key: 'MINE', label: 'Mine', count: scopeCounts.MINE },
                ...(!isPersonalWorkspace
                  ? [{ key: 'DEPT' as const, label: 'By department', count: scopeCounts.DEPT }]
                  : []),
              ] as Array<{ key: 'ALL' | 'MINE' | 'DEPT'; label: string; count?: number }>
            ).map((tab) => {
              const active = scope === tab.key && !activeSavedView;
              return (
                <button
                  key={tab.key}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => {
                    setActiveSavedView(null);
                    setScope(tab.key);
                    setOffset(0);
                  }}
                  className={`inline-flex h-10 items-center gap-2 border-b-2 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                    active
                      ? 'border-foreground font-medium text-foreground'
                      : 'border-transparent text-muted-foreground hover:text-foreground'
                  }`}
                >
                  <span>{tab.label}</span>
                  {typeof tab.count === 'number' && (
                    <span className="font-mono text-xs tabular-nums text-muted-foreground">{tab.count}</span>
                  )}
                </button>
              );
            })}
          </div>

          {/* Saved Views Quick Selector */}
          <div className="flex flex-wrap items-center gap-1.5 pb-1.5">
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
                    <Pencil className="h-3 w-3" />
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
              className="h-8 gap-1.5 text-xs"
            >
              <Bookmark className="h-3.5 w-3.5" strokeWidth={1.5} />
              Save view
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
                aria-pressed={mineMode === m.key}
                className={`inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs transition-colors ${
                  mineMode === m.key
                    ? 'bg-surface-active font-medium text-foreground'
                    : 'text-muted-foreground hover:bg-surface-hover hover:text-foreground'
                }`}
              >
                {m.label}
                {typeof scopeCounts[m.key === 'ALL' ? 'MINE' : m.key] === 'number' && (
                  <span className="font-mono tabular-nums text-muted-foreground">
                    {scopeCounts[m.key === 'ALL' ? 'MINE' : m.key]}
                  </span>
                )}
              </button>
            ))}
          </div>
        )}

        {/* Department Focus Pills */}
        {scope === 'DEPT' && !isPersonalWorkspace && !activeSavedView && departments.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="mr-1 text-xs text-muted-foreground">Departments</span>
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
                  aria-pressed={selected}
                  className={`h-8 rounded-lg border px-2.5 text-xs transition-colors ${
                    selected
                      ? 'border-border-strong bg-surface-active font-medium text-foreground'
                      : 'border-border bg-surface text-muted-foreground hover:text-foreground'
                  }`}
                >
                  {dept.name}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Status filter */}
      <div role="group" aria-label="Status" className="-mx-1 flex items-center gap-1 overflow-x-auto px-1 pb-1">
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
              aria-pressed={active}
              className={`inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg px-2.5 text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                active
                  ? 'bg-surface-active font-medium text-foreground'
                  : 'text-muted-foreground hover:bg-surface-hover hover:text-foreground'
              } ${cnt === 0 && !active ? 'opacity-60' : ''}`}
            >
              <span>{chip.label}</span>
              {typeof cnt === 'number' && (
                <span className="font-mono tabular-nums text-muted-foreground">{cnt}</span>
              )}
            </button>
          );
        })}
      </div>

      {/* Search, Sort, GroupBy & Advanced Filters Toolbar */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-[200px] flex-1">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" strokeWidth={1.5} />
          <input
            type="search"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder="Search tasks"
            aria-label="Search by title, key, description or label"
            className="h-9 w-full rounded-lg border border-input-border bg-input pl-9 pr-8 text-[13px] placeholder:text-muted-foreground focus:border-primary focus:outline-none focus:ring-2 focus:ring-ring [&::-webkit-search-cancel-button]:hidden"
          />
          {searchInput && (
            <button
              type="button"
              onClick={() => {
                setSearchInput('');
                setDebouncedSearch('');
              }}
              aria-label="Clear search"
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
                val === 'ALPHABETICAL' || val === 'DUE_DATE' || val === 'OLDEST' || val === 'OVERDUE_FIRST' || val.startsWith('cf_')
                  ? 'asc'
                  : 'desc';
              setSortDirection(defaultDir);
              setActiveSavedView(null);
              setOffset(0);
              persistPreferences({ sortBy: val, sortDirection: defaultDir });
            }}
            className="h-9 rounded-lg border border-input-border bg-input px-2.5 text-[13px] focus:border-primary focus:outline-none focus:ring-2 focus:ring-ring"
          >
            {SORT_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                Sort: {opt.label}
              </option>
            ))}
            {customFields.map((f) => (
              <option key={f.id} value={`cf_${f.id}`}>
                Sort: {f.name}
              </option>
            ))}
          </select>

          <button
            type="button"
            title={sortDirection === 'asc' ? 'Ascending' : 'Descending'}
            aria-label={sortDirection === 'asc' ? 'Sorted ascending, switch to descending' : 'Sorted descending, switch to ascending'}
            onClick={() => {
              const nextDir = sortDirection === 'asc' ? 'desc' : 'asc';
              setSortDirection(nextDir);
              setActiveSavedView(null);
              persistPreferences({ sortDirection: nextDir });
            }}
            className="flex h-9 w-9 items-center justify-center rounded-lg border border-input-border bg-input text-muted-foreground transition-colors hover:bg-surface-hover hover:text-foreground"
          >
            {sortDirection === 'asc' ? (
              <ArrowUpNarrowWide className="h-4 w-4" strokeWidth={1.5} />
            ) : (
              <ArrowDownWideNarrow className="h-4 w-4" strokeWidth={1.5} />
            )}
          </button>
        </div>

        {/* Group By Selector */}
        <div className="flex items-center gap-1">
          <Layers className="ml-1 h-4 w-4 text-muted-foreground" strokeWidth={1.5} aria-hidden />
          <select
            aria-label="Group tasks"
            value={groupBy}
            onChange={(e) => handleGroupByChange(e.target.value)}
            className="h-9 rounded-lg border border-input-border bg-input px-2.5 text-[13px] focus:border-primary focus:outline-none focus:ring-2 focus:ring-ring"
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
          <span className="text-xs text-muted-foreground">Filtered by</span>
          {activeFilterPills.map((pill) => (
            <span
              key={pill.key}
              className="inline-flex h-7 items-center gap-1 rounded-lg border border-border bg-surface pl-2.5 pr-1 text-xs text-foreground"
            >
              {pill.label}
              <button
                type="button"
                onClick={pill.onClear}
                aria-label={`Remove ${pill.label}`}
                className="rounded p-1 text-muted-foreground hover:bg-surface-hover hover:text-foreground"
              >
                <X className="h-3 w-3" />
              </button>
            </span>
          ))}
          <button
            type="button"
            onClick={handleResetAllFilters}
            className="ml-1 text-xs font-medium text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
          >
            Clear all
          </button>
        </div>
      )}

      {/* Notifications & Partial Bulk Error Banner */}
      {toastMessage && (
        <div
          role="status"
          className="fixed bottom-6 left-1/2 z-50 flex -translate-x-1/2 items-center gap-3 rounded-xl border border-border bg-surface-elevated px-4 py-2.5 text-[13px] text-foreground shadow-popover animate-step-in"
        >
          <CheckCircle2 className="h-4 w-4 shrink-0 text-success" strokeWidth={1.75} aria-hidden />
          <span>{toastMessage}</span>
          <button type="button" onClick={() => setToastMessage(null)} aria-label="Dismiss">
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
        <div role="alert" className="flex items-center justify-between gap-3 rounded-xl border border-destructive/30 bg-destructive/10 px-4 py-3 text-[13px] text-destructive">
          <span className="inline-flex items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0" strokeWidth={1.75} />
            Tasks could not be loaded. {queryError}
          </span>
          <Button size="sm" variant="outline" onClick={() => fetchTasks()}>
            Try again
          </Button>
        </div>
      )}

      {/* Main Content Area */}
      {isLoading && tasks.length === 0 ? (
        <div aria-busy="true" aria-label="Loading tasks" className="overflow-hidden rounded-xl border border-border bg-surface">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="flex h-14 items-center gap-4 border-b border-border-subtle px-4 last:border-b-0">
              <div className="h-4 w-4 rounded-full bg-surface-active" />
              <div className="h-3 rounded bg-surface-active" style={{ width: `${32 - (i % 3) * 6}%` }} />
              <div className="ml-auto h-3 w-16 rounded bg-surface-active" />
              <div className="h-3 w-12 rounded bg-surface-active" />
            </div>
          ))}
        </div>
      ) : tasks.length === 0 && !queryError ? (
        <div className="rounded-xl border border-dashed border-border-strong bg-surface px-6 py-14 text-center">
          {(() => {
            const filtered =
              activeFilterPills.length > 0 || activeAdvancedCount > 0 || statusFilter !== 'ALL' || Boolean(debouncedSearch);
            return (
              <>
                <ListChecks className="mx-auto h-6 w-6 text-muted-foreground" strokeWidth={1.5} aria-hidden />
                <p className="mt-3 text-sm font-medium text-foreground">
                  {filtered
                    ? 'No tasks match these filters'
                    : scope === 'MINE'
                      ? 'Nothing here yet'
                      : 'No tasks in this workspace yet'}
                </p>
                <p className="mx-auto mt-1 max-w-sm text-[13px] text-muted-foreground">
                  {filtered
                    ? 'Clear the filters or search to see more.'
                    : scope === 'MINE'
                      ? 'Tasks assigned to you, or created or followed by you, will appear here.'
                      : 'Create the first task to start tracking work.'}
                </p>
                <div className="mt-5 flex items-center justify-center gap-2">
                  {filtered && (
                    <Button
                      variant="outline"
                      onClick={() => {
                        handleResetAllFilters();
                        setStatusFilter('ALL');
                        setSearchInput('');
                      }}
                    >
                      Clear filters
                    </Button>
                  )}
                  {canCreateTask && (
                    <Button onClick={() => openCreateTaskModal()} className="gap-1.5">
                      <Plus className="h-4 w-4" />
                      New task
                    </Button>
                  )}
                </div>
              </>
            );
          })()}
        </div>
      ) : viewMode === 'TABLE' ? (
        <TaskTableView
          customFields={customFields}
          members={fieldMembers}
          timezone={activeWorkspace?.timezone || 'UTC'}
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
          sortDirection={sortDirection}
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
          customFields={customFields}
          members={fieldMembers}
          timezone={activeWorkspace?.timezone || 'UTC'}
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

      <AiTaskCreatorDialog
        isOpen={aiCreatorOpen}
        onClose={() => setAiCreatorOpen(false)}
        workspaceId={activeWorkspaceId}
        onCreated={(r) => {
          emitWorkspaceTaskChanged();
          notify(r.created.length === 1 ? `Created "${r.created[0].title}"` : `Created ${r.created.length} tasks with AI`);
        }}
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
        onTaskCreated={(created: TaskItem | undefined) => {
          if (!created?.title) return;
          const mineOnly = scope === 'MINE' && mineMode === 'ASSIGNED_TO_ME';
          const notMine = !(created.assignments || []).some((a) => a.userId === user?.id);
          notify(
            mineOnly && notMine
              ? `Created "${created.title}". It is not assigned to you, so find it under Created by me`
              : `Created "${created.title}"`,
          );
        }}
        onUpdated={(updated) => {
          emitWorkspaceTaskChanged(updated);
          if (updated?.title) notify(`Saved "${updated.title}"`);
        }}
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
