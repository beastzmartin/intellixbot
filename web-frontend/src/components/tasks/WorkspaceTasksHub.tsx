'use client';

import { CustomFieldDefinition, FieldMember, customFieldsApi } from '@/lib/api/custom-fields.api';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { BoardSkeleton, ListSkeleton } from '@/components/workspace-ui/Skeletons';
import { PageHeader } from '@/components/workspace-ui/PageHeader';
import { ViewSwitcher } from '@/components/workspace-ui/ViewSwitcher';
import { FilterBar } from '@/components/workspace-ui/FilterBar';
import { useShortcuts } from '@/components/workspace-ui/useShortcuts';
import { queryCache } from '@/lib/data/query-cache';
import { groupByDue, todayIn } from '@/lib/tasks/due-buckets';
import { TaskListRow } from './list/TaskListRow';
import { QuickAddRow } from './list/QuickAddRow';
import {
  AlertCircle,
  ArrowDownWideNarrow,
  ArrowUpNarrowWide,
  Calendar as CalendarIcon,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Copy,
  Kanban,
  Layers,
  List,
  ListChecks,
  Pencil,
  Pin,
  Plus,
  Search,
  Star,
  Table2,
  Trash2,
  X,
} from 'lucide-react';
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
import { statsFromCounts } from '@/lib/tasks/task-format';
import { useRealtimeChannel } from '@/lib/realtime/useRealtime';
import { useTaskCompletionAction } from '@/hooks/useTaskCompletionAction';
import { BulkActionToolbar } from './BulkActionToolbar';
import { TaskAdvancedFilterDrawer, countActiveAdvancedFilters } from './TaskAdvancedFilterDrawer';
import { TaskKpiCards } from './TaskKpiCards';
import { TaskMoreActionsMenu } from './TaskMoreActionsMenu';
import {
  DEFAULT_TABLE_COLUMN_ORDER,
  DEFAULT_TABLE_COLUMN_WIDTHS,
  TableColumnKey,
  TaskTableView,
} from './TaskTableView';

// Loaded on first use, not with the page: the task form (~4.4k lines), the detail drawer (~3.7k lines),
// the board and calendar views and the small modals. The table (default view) and list stay in the page.
const AdvancedAddTaskModal = dynamic(() => import('./AdvancedAddTaskModal').then((m) => m.AdvancedAddTaskModal), { ssr: false });
const TaskDetailDrawer = dynamic(() => import('./TaskDetailDrawer').then((m) => m.TaskDetailDrawer), { ssr: false });
const TaskKanbanView = dynamic(() => import('./TaskKanbanView').then((m) => m.TaskKanbanView), { ssr: false, loading: () => <BoardSkeleton /> });
const TaskCalendarView = dynamic(() => import('./TaskCalendarView').then((m) => m.TaskCalendarView), { ssr: false, loading: () => <ListSkeleton rows={6} leading="none" /> });
const SavedViewsModal = dynamic(() => import('./SavedViewsModal').then((m) => m.SavedViewsModal), { ssr: false });
const LogTimeModal = dynamic(() => import('./LogTimeModal').then((m) => m.LogTimeModal), { ssr: false });
const TaskMoveModal = dynamic(() => import('./TaskMoveModal').then((m) => m.TaskMoveModal), { ssr: false });
const TaskDuplicateModal = dynamic(() => import('./TaskDuplicateModal').then((m) => m.TaskDuplicateModal), { ssr: false });

const newQuickKey = () => `quick_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;

/** First and last day (±7 days for the padded grid) of a calendar month, as ISO strings. */
function monthRange(year: number, month: number): { dueAfter: string; dueBefore: string } {
  const start = new Date(Date.UTC(year, month, 1) - 7 * 86_400_000);
  const end = new Date(Date.UTC(year, month + 1, 1) + 7 * 86_400_000);
  return { dueAfter: start.toISOString(), dueBefore: end.toISOString() };
}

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

/** Colour of each status pill: tinted fill, matching border, count badge, and the ring when selected. */
const tint = (pill: string, count: string, ring: string) => ({ pill, count, ring });
const SLATE = tint(
  'border-slate-200 bg-slate-50 text-slate-700 dark:border-slate-400/20 dark:bg-slate-400/10 dark:text-slate-300',
  'bg-slate-200/70 dark:bg-slate-400/20',
  'ring-slate-400/40',
);
const ORANGE = tint(
  'border-orange-200 bg-orange-50 text-orange-800 dark:border-orange-400/20 dark:bg-orange-400/10 dark:text-orange-200',
  'bg-orange-100 dark:bg-orange-400/20',
  'ring-orange-500/40',
);
const CHIP_TONE: Record<string, ReturnType<typeof tint>> = {
  ALL: tint(
    'border-indigo-200 bg-indigo-50 text-indigo-700 dark:border-indigo-400/20 dark:bg-indigo-400/10 dark:text-indigo-200',
    'bg-indigo-100 dark:bg-indigo-400/20',
    'ring-indigo-500/40',
  ),
  PENDING: tint(
    'border-sky-200 bg-sky-50 text-sky-800 dark:border-sky-400/20 dark:bg-sky-400/10 dark:text-sky-200',
    'bg-sky-100 dark:bg-sky-400/20',
    'ring-sky-500/40',
  ),
  IN_PROGRESS: tint(
    'border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-400/20 dark:bg-amber-400/10 dark:text-amber-200',
    'bg-amber-100 dark:bg-amber-400/20',
    'ring-amber-500/40',
  ),
  COMPLETED: tint(
    'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-400/20 dark:bg-emerald-400/10 dark:text-emerald-200',
    'bg-emerald-100 dark:bg-emerald-400/20',
    'ring-emerald-500/40',
  ),
  OVERDUE: tint(
    'border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-400/20 dark:bg-rose-400/10 dark:text-rose-200',
    'bg-rose-100 dark:bg-rose-400/20',
    'ring-rose-500/40',
  ),
  AWAITING_APPROVAL: tint(
    'border-violet-200 bg-violet-50 text-violet-700 dark:border-violet-400/20 dark:bg-violet-400/10 dark:text-violet-200',
    'bg-violet-100 dark:bg-violet-400/20',
    'ring-violet-500/40',
  ),
  REPEATING: tint(
    'border-teal-200 bg-teal-50 text-teal-800 dark:border-teal-400/20 dark:bg-teal-400/10 dark:text-teal-200',
    'bg-teal-100 dark:bg-teal-400/20',
    'ring-teal-500/40',
  ),
  BLOCKED: tint(
    'border-red-200 bg-red-50 text-red-700 dark:border-red-400/20 dark:bg-red-400/10 dark:text-red-200',
    'bg-red-100 dark:bg-red-400/20',
    'ring-red-500/40',
  ),
  ON_HOLD: ORANGE,
  CHANGES_REQUESTED: ORANGE,
  CANCELLED: SLATE,
  ARCHIVED: SLATE,
};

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
  const [editingTask, setEditingTask] = useState<TaskItem | null>(null);
  const [quickCreateDueDate, setQuickCreateDueDate] = useState<string | undefined>(undefined);
  const [quickCreateTitle, setQuickCreateTitle] = useState<string | undefined>(undefined);
  // Calendar loads the month on screen; the board loads each column on its own
  const [calendarMonth, setCalendarMonth] = useState(() => {
    const d = new Date();
    return { year: d.getFullYear(), month: d.getMonth() };
  });
  const [columnTotals, setColumnTotals] = useState<Record<string, number> | undefined>(undefined);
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

  // Build effective query payload & fetch tasks.
  // Results are cached per query (stale-while-revalidate): coming back to the page shows the last list at
  // once while a fresh one loads. Realtime and mutation refreshes always go to the server.
  const fetchTasks = useCallback(async () => {
    if (!activeWorkspaceId || !prefsLoaded) return;
    const ws = activeWorkspaceId;
    type Loaded = {
      data: TaskItem[];
      groups: TaskQueryResponse['groups'];
      total: number;
      scopeCounts: Record<string, number>;
      statusCounts: Record<string, number>;
      columnTotals?: Record<string, number>;
    };
    const apply = (r: Loaded) => {
      setTasks(r.data);
      setGroups(r.groups);
      setTotal(r.total);
      setScopeCounts(r.scopeCounts);
      setStatusCounts(r.statusCounts);
      setColumnTotals(r.columnTotals);
    };
    const fromResponse = (res: TaskQueryResponse): Loaded => ({
      data: res.data || [],
      groups: res.groups,
      total: res.meta?.total ?? (res.data?.length || 0),
      scopeCounts: res.meta?.scopeCounts || {},
      statusCounts: res.meta?.statusCounts || {},
    });

    const basePayload: TaskQueryFilter = normalizeFiltersForQuery({
      ...advancedFilters,
      workspaceId: ws,
      scope: isPersonalWorkspace && scope === 'DEPT' ? 'ALL' : scope,
      mineMode: scope === 'MINE' ? mineMode : undefined,
      statusFilter,
      search: debouncedSearch || undefined,
      sortBy,
      sortDirection,
      groupBy: groupBy !== 'NONE' ? groupBy : undefined,
      includeCounts: true,
      limit,
      offset,
    });

    let load: () => Promise<Loaded>;
    let keyParts: unknown;
    if (activeSavedView?.id) {
      const viewLimit = viewMode === 'BOARD' || viewMode === 'CALENDAR' ? 200 : limit;
      keyParts = ['view', activeSavedView.id, viewLimit, offset];
      load = async () => fromResponse(await tasksApi.executeSavedView(activeSavedView.id, { limit: viewLimit, offset }));
    } else if (viewMode === 'CALENDAR') {
      // The month on screen (up to 500 tasks), plus the first page for counts and the "Unscheduled" list
      const range = monthRange(calendarMonth.year, calendarMonth.month);
      keyParts = ['calendar', basePayload, range];
      load = async () => {
        const [inMonth, page] = await Promise.all([
          tasksApi.queryTasks({ ...basePayload, ...range, groupBy: undefined, includeCounts: false, limit: 500, offset: 0 }),
          tasksApi.queryTasks({ ...basePayload, groupBy: undefined, limit, offset: 0 }),
        ]);
        const seen = new Set((inMonth.data || []).map((t) => t.id));
        const unscheduled = (page.data || []).filter((t) => !t.dueDate && !seen.has(t.id));
        return { ...fromResponse(page), data: [...(inMonth.data || []), ...unscheduled], groups: undefined };
      };
    } else if (viewMode === 'BOARD' && groupBy !== 'PRIORITY' && statuses.length > 0) {
      // Each column loads its own first 50, so one busy column can't push the others off the board
      keyParts = ['board', basePayload, statuses.map((st) => st.id)];
      load = async () => {
        const [counts, ...cols] = await Promise.all([
          tasksApi.queryTasks({ ...basePayload, groupBy: undefined, limit: 1, offset: 0 }),
          ...statuses.map((st) =>
            tasksApi.queryTasks({ ...basePayload, statusIds: [st.id], groupBy: undefined, includeCounts: false, limit: 50, offset: 0 }),
          ),
        ]);
        const totals: Record<string, number> = {};
        statuses.forEach((st, i) => {
          totals[st.id] = cols[i]?.meta?.total ?? (cols[i]?.data?.length || 0);
        });
        return {
          ...fromResponse(counts),
          data: cols.flatMap((c) => c.data || []),
          groups: undefined,
          columnTotals: totals,
        };
      };
    } else {
      const effectiveLimit = viewMode === 'BOARD' ? 200 : limit;
      const payload = { ...basePayload, limit: effectiveLimit };
      keyParts = ['query', payload];
      load = async () => fromResponse(await tasksApi.queryTasks(payload));
    }

    const cacheKey = [ws, 'tasks', 'hub', contextKey, JSON.stringify(keyParts)];
    const cached = queryCache.get<Loaded>(cacheKey);
    try {
      setQueryError(null);
      if (cached) {
        apply(cached.data);
        setIsLoading(false);
      } else {
        setIsLoading(true);
      }
      apply(await queryCache.fetch(cacheKey, load, { force: true }));
    } catch (err: any) {
      setQueryError(err?.message || 'Failed to load workspace tasks');
      if (!cached) setTasks([]);
    } finally {
      setIsLoading(false);
    }
  }, [
    activeWorkspaceId,
    prefsLoaded,
    contextKey,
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
    calendarMonth,
    statuses,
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
  const toggleSelectTask = useCallback((id: string) => {
    setSelectedTaskIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }, []);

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

  const openCreateTaskModal = (opts?: { dueDate?: string; title?: string }) => {
    setEditingTask(null);
    setQuickCreateDueDate(opts?.dueDate);
    setQuickCreateTitle(opts?.title);
    setAddEditModalOpen(true);
  };

  /** Resolves true when the task is done afterwards (a completion gate such as proof may stop it). */
  // The gate object changes every render; keep the handler stable so list rows can skip re-rendering
  const gateRef = useRef(completionGate);
  gateRef.current = completionGate;
  const toggleQuickComplete = useCallback(async (task: TaskItem): Promise<boolean> => {
    const wasDone = task.status?.category === 'DONE';
    const updated = wasDone ? await gateRef.current.attemptReopen(task) : await gateRef.current.attemptComplete(task);
    if (!updated) return wasDone;
    return updated.status?.category === 'DONE';
  }, []);
  const openTask = useCallback((id: string) => setSelectedTaskId(id), []);

  // Load a task's detail while the pointer rests on its row, so the drawer usually opens filled.
  // Only the row the pointer settles on is fetched (not every row it passes over).
  const prefetchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const prefetchTask = useCallback(
    (id: string) => {
      if (!activeWorkspaceId) return;
      const ws = activeWorkspaceId;
      if (prefetchTimer.current) clearTimeout(prefetchTimer.current);
      prefetchTimer.current = setTimeout(() => {
        queryCache.fetch([ws, 'task', id], () => tasksApi.getTask(id), { staleMs: 15_000 }).catch(() => undefined);
      }, 180);
    },
    [activeWorkspaceId],
  );
  useEffect(() => () => {
    if (prefetchTimer.current) clearTimeout(prefetchTimer.current);
  }, []);

  /** Quick add from the list: title only (plus today's date in the Today group); the rest stays at defaults. */
  const quickAddTask = useCallback(
    async (title: string, dueToday: boolean) => {
      if (!activeWorkspaceId) return;
      const tz = activeWorkspace?.timezone || undefined;
      const created = await tasksApi.createUnifiedTask(activeWorkspaceId, {
        title,
        idempotencyKey: newQuickKey(),
        ...(dueToday ? { dueDate: todayIn(tz), dueTimezone: tz, applyDefaultDueTime: true } : {}),
        // In "Mine" the new task should land in the list it was typed into
        ...(scope === 'MINE' && user?.id ? { assigneeIds: [user.id] } : {}),
      });
      notify(`Created "${created.primaryTask?.title || title}"`);
      emitWorkspaceTaskChanged(created.primaryTask);
    },
    [activeWorkspaceId, activeWorkspace?.timezone, scope, user?.id, notify, emitWorkspaceTaskChanged],
  );

  const timezone = activeWorkspace?.timezone || null;
  const selecting = selectedTaskIds.length > 0;
  const renderListRow = (task: TaskItem) => (
    <TaskListRow
      key={task.id}
      task={task}
      timezone={timezone}
      selected={selectedTaskIds.includes(task.id)}
      selecting={selecting}
      isPersonalWorkspace={isPersonalWorkspace}
      onToggleSelect={toggleSelectTask}
      onToggleComplete={toggleQuickComplete}
      onOpen={openTask}
      onPrefetch={prefetchTask}
      actions={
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
      }
    />
  );

  // N new task · / search · J/K move between list rows, Enter opens
  useShortcuts({ n: canCreateTask ? () => openCreateTaskModal() : undefined }, Boolean(activeWorkspaceId));

  if (!activeWorkspaceId) {
    return (
      <div className="rounded-2xl border border-dashed border-border p-10 text-center text-sm text-muted-foreground">
        Select or create a workspace to view and manage tasks.
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <PageHeader
        title={title || (contextKey === 'MY_TASKS' ? 'My tasks' : 'Tasks')}
        context={
          <>
            {subtitle ||
              (contextKey === 'MY_TASKS'
                ? 'Work assigned to you, delegated by you, or followed by you'
                : `Every task in ${activeWorkspace?.name || 'this workspace'}`)}
            {isPersonalWorkspace && ' · Personal workspace'}
            <span className="tabular-nums"> · {total} {total === 1 ? 'task' : 'tasks'}</span>
          </>
        }
        actions={
          <>
            <ViewSwitcher
              label="Layout"
              value={viewMode}
              onChange={handleViewModeChange}
              options={[
                { key: 'TABLE', label: 'Table', icon: Table2 },
                { key: 'LIST', label: 'List', icon: List },
                { key: 'BOARD', label: 'Board', icon: Kanban },
                { key: 'CALENDAR', label: 'Calendar', icon: CalendarIcon },
              ]}
            />
            {canCreateTask && (
              <Button
                onClick={() => openCreateTaskModal()}
                className="gap-1.5 bg-brand-gradient text-white shadow-[0_4px_12px_-4px_rgba(109,40,217,0.5)] hover:brightness-110"
                title="New task (N)"
              >
                <Plus className="h-4 w-4" strokeWidth={1.75} />
                New task
              </Button>
            )}
          </>
        }
      />

      {/* Headline figures: each one is also the filter that lists those tasks */}
      {!activeSavedView && (
        <TaskKpiCards
          stats={stats}
          loading={isLoading && !Object.keys(statusCounts).length}
          selected={statusFilter}
          onSelect={(key) => {
            setActiveSavedView(null);
            setStatusFilter(key || 'ALL');
            setOffset(0);
          }}
        />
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
                  className={`relative inline-flex h-10 items-center gap-2 text-sm transition-colors after:absolute after:inset-x-0 after:bottom-0 after:h-0.5 after:rounded-full after:bg-primary after:transition-transform after:duration-200 after:ease-unslop focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                    active
                      ? 'font-semibold text-primary-ink after:scale-x-100'
                      : 'font-medium text-muted-foreground after:scale-x-0 hover:text-foreground'
                  }`}
                >
                  <span>{tab.label}</span>
                  {typeof tab.count === 'number' && (
                    <span
                      className={`inline-flex h-5 min-w-5 items-center justify-center rounded-full px-1.5 text-[11px] font-semibold tabular-nums ${
                        active ? 'bg-primary/10 text-primary-ink' : 'bg-surface-active text-muted-foreground'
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
              <Plus className="h-3.5 w-3.5" strokeWidth={1.75} />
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
      <div role="group" aria-label="Status" className="-mx-1 flex items-center gap-2 overflow-x-auto px-1 py-1 [scrollbar-width:thin]">
        {STATUS_CHIPS.map((chip) => {
          const active = statusFilter === chip.key && !activeSavedView;
          const cnt = statusCounts[chip.key];
          const tone = CHIP_TONE[chip.key] || CHIP_TONE.ALL;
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
              className={`inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border px-3 text-xs font-medium transition-[box-shadow,filter,background-color] duration-150 hover:brightness-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:hover:brightness-125 ${tone.pill} ${
                active ? `font-semibold ring-2 ${tone.ring}` : ''
              }`}
            >
              <span>{chip.label}</span>
              {typeof cnt === 'number' && (
                <span className={`inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-full px-1 text-[11px] font-semibold tabular-nums ${tone.count}`}>{cnt}</span>
              )}
            </button>
          );
        })}
      </div>

      {/* Search, filters in force, sort, grouping and the advanced filter drawer */}
      <FilterBar
        search={debouncedSearch}
        onSearch={(v) => {
          setSearchInput(v);
          setDebouncedSearch(v.trim());
          setOffset(0);
        }}
        placeholder="Search tasks..."
        className="gap-3 [&_input[type=search]]:h-9"
        filters={activeFilterPills.map((p) => ({ key: p.key, label: p.label }))}
        onRemoveFilter={(key) => activeFilterPills.find((p) => p.key === key)?.onClear()}
        onClearAll={handleResetAllFilters}
        trailing={
          <div className="flex flex-wrap items-center gap-2">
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
        }
      />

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
        <div role="status" aria-busy="true">
          <span className="sr-only">Loading tasks</span>
          <ListSkeleton rows={6} leading="check" />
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
          columnTotals={columnTotals}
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
          month={calendarMonth}
          onMonthChange={setCalendarMonth}
          onSelectTask={(t) => setSelectedTaskId(t.id)}
          onQuickCreateForDate={(dateIso) => openCreateTaskModal({ dueDate: dateIso })}
          onTaskChanged={() => emitWorkspaceTaskChanged()}
          onNotify={notify}
        />
      ) : (
        /* LIST VIEW: grouped by when work is due, unless another grouping is chosen */
        <div className="overflow-hidden rounded-xl border border-border bg-surface">
          <div className="flex items-center justify-between border-b border-border px-4 py-2 text-xs text-muted-foreground">
            <label className="inline-flex cursor-pointer items-center gap-2">
              <input
                type="checkbox"
                checked={tasks.length > 0 && tasks.every((t) => selectedTaskIds.includes(t.id))}
                onChange={toggleSelectAll}
                className="h-4 w-4 rounded border-border accent-[var(--primary)]"
              />
              <span>Select all on this page ({tasks.length})</span>
            </label>
            <span className="tabular-nums">{total} in total</span>
          </div>

          {canCreateTask && (
            <QuickAddRow
              label={scope === 'MINE' ? 'Add a task for yourself' : 'Add a task'}
              onCreate={(t) => quickAddTask(t, false)}
              onOpenComposer={(t) => openCreateTaskModal({ title: t })}
            />
          )}

          {(groups && groups.length > 0
            ? groups.map((grp) => ({ key: grp.key, label: grp.label, items: grp.tasks as TaskItem[] }))
            : groupByDue(tasks, timezone)
          ).map((grp) => {
            const isCollapsed = Boolean(collapsedListGroups[grp.key]);
            const isToday = !(groups && groups.length > 0) && grp.key === 'today';
            return (
              <section key={grp.key} aria-label={grp.label}>
                <button
                  type="button"
                  aria-expanded={!isCollapsed}
                  onClick={() => setCollapsedListGroups((prev) => ({ ...prev, [grp.key]: !prev[grp.key] }))}
                  className="sticky top-0 z-[1] flex w-full items-center gap-2 border-b border-border bg-muted/60 px-4 py-1.5 text-left text-xs font-medium text-foreground backdrop-blur-sm hover:bg-muted"
                >
                  <ChevronDown className={`h-3.5 w-3.5 text-muted-foreground transition-transform duration-150 ${isCollapsed ? '-rotate-90' : ''}`} strokeWidth={1.75} />
                  <span className={grp.key === 'overdue' ? 'text-destructive-ink' : undefined}>{grp.label}</span>
                  <span className="tabular-nums text-muted-foreground">{grp.items.length}</span>
                </button>
                {!isCollapsed && isToday && canCreateTask && (
                  <QuickAddRow
                    label="Add a task due today"
                    onCreate={(t) => quickAddTask(t, true)}
                    onOpenComposer={(t) => openCreateTaskModal({ title: t, dueDate: todayIn(timezone) })}
                  />
                )}
                {!isCollapsed && grp.items.map(renderListRow)}
              </section>
            );
          })}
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
      {selectedTaskId && (
        <TaskDetailDrawer
          taskId={selectedTaskId}
          isOpen
          onClose={() => setSelectedTaskId(null)}
          workspaceId={activeWorkspaceId}
          onTaskUpdated={(updated) => emitWorkspaceTaskChanged(updated)}
        />
      )}

      {addEditModalOpen && (
      <AdvancedAddTaskModal
        isOpen
        defaultTitle={quickCreateTitle}
        onClose={() => {
          setAddEditModalOpen(false);
          setEditingTask(null);
          setQuickCreateDueDate(undefined);
          setQuickCreateTitle(undefined);
        }}
        workspaceId={activeWorkspaceId}
        mode={editingTask ? 'edit' : 'create'}
        taskId={editingTask?.id}
        initialTask={editingTask}
        defaultDueDate={quickCreateDueDate}
        onCreated={() => emitWorkspaceTaskChanged()}
        onAiCreated={(r) => notify(r.created.length === 1 ? `Created "${r.created[0].title}"` : `Created ${r.created.length} tasks`)}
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
      )}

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

      {savedViewModalOpen && (
      <SavedViewsModal
        isOpen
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
      )}
      {completionGate.renderGateModals()}
    </div>
  );
}
