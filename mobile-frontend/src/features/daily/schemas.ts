/**
 * Repo unit 14 — search, My Work, workspace list preferences, saved views,
 * table preferences, dashboards, action center, activity and insights.
 * Shapes confirmed on an isolated live API; list rows keep only display
 * fields (no phone numbers, storage keys or raw JSON strings).
 */

import {z} from 'zod';

const str = z.string();
const nstr = z.string().nullable().optional();
const named = z.object({id: str, name: str}).nullable().optional();

// ------------------------------------------------------------ search (productivity-views searchWorkspace)

export const SearchResultsSchema = z.object({
  tasks: z.array(z.object({id: str, title: str, taskKey: nstr, status: z.object({name: str}).nullable().optional(), project: named})),
  projects: z.array(z.object({id: str, name: str, status: nstr})),
  taskLists: z.array(z.object({id: str, name: str, projectId: nstr})),
  ideas: z.array(z.object({id: str, title: str})),
  employees: z.array(z.object({id: str, fullName: nstr, designation: nstr, membershipId: nstr})),
  departments: z.array(z.object({id: str, name: str})),
  clients: z.array(z.object({id: str, name: nstr, companyName: nstr})),
  files: z.array(z.object({id: str, originalFileName: str, taskId: nstr, projectId: nstr, entityType: nstr})),
});
export type SearchResults = z.infer<typeof SearchResultsSchema>;

// ------------------------------------------------------------ My Work and workspace list

export const MyWorkSchema = z.object({
  workspaces: z.array(z.object({id: str, name: str, type: nstr, color: nstr})),
  items: z.array(
    z.object({
      id: str,
      taskKey: nstr,
      title: str,
      priority: nstr,
      dueDate: nstr,
      status: z.object({name: str, category: nstr}).nullable().optional(),
      project: named,
      workspace: z.object({id: str, name: str}).nullable().optional(),
    }),
  ),
});
export type MyWork = z.infer<typeof MyWorkSchema>;

export const WorkspacePreferenceSchema = z.object({workspaceId: str, isFavorite: z.boolean(), isPinned: z.boolean(), sortOrder: z.number()});
export const ReorderWorkspacesResultSchema = z.object({success: z.boolean(), orderedWorkspaceIds: z.array(str)});

// ------------------------------------------------------------ saved views

export const VIEW_TYPES = ['LIST', 'BOARD', 'TABLE', 'CALENDAR', 'TIMELINE'] as const;

export const SavedViewSchema = z.object({
  id: str,
  workspaceId: str,
  projectId: nstr,
  ownerId: str,
  name: str,
  viewType: str,
  visibility: str,
  isDefault: z.boolean(),
  isPinned: z.boolean(),
  sortOrder: z.number(),
  presetKey: nstr,
  parsedFilters: z.record(z.unknown()).optional(),
  parsedSorting: z.record(z.unknown()).optional(),
});
export type SavedView = z.infer<typeof SavedViewSchema>;
export const SavedViewsSchema = z.array(SavedViewSchema);

const ViewTaskSchema = z.object({
  id: str,
  title: str,
  taskKey: nstr,
  dueDate: nstr,
  priority: nstr,
  status: z.object({name: str}).nullable().optional(),
  project: z.object({name: str}).nullable().optional(),
});
export type ViewTask = z.infer<typeof ViewTaskSchema>;

export const ViewTasksSchema = z.object({
  view: SavedViewSchema,
  data: z.array(ViewTaskSchema),
  meta: z.object({total: z.number(), limit: z.number(), offset: z.number()}),
});
export type ViewTasks = z.infer<typeof ViewTasksSchema>;

export const PresetTasksSchema = z.object({presetKey: str, timezone: nstr, count: z.number(), tasks: z.array(ViewTaskSchema)});
export type PresetTasks = z.infer<typeof PresetTasksSchema>;

/** productivity-views.service.ts preset switch (an unknown key falls back to PENDING_WORK). */
export const VIEW_PRESETS = ['MY_OPEN', 'DUE_TODAY', 'OVERDUE', 'URGENT_OPEN', 'UPCOMING_TASKS', 'UNASSIGNED_TASKS', 'AWAITING_APPROVAL', 'CHANGES_REQUESTED', 'COMPLETED_TODAY', 'RECURRING_TASKS', 'DEPARTMENT_TASKS', 'PENDING_WORK'] as const;

export const TablePreferenceSchema = z.object({
  contextKey: str,
  viewMode: str,
  sortBy: nstr,
  sortDirection: z.enum(['asc', 'desc']).nullable().optional(),
  groupBy: nstr,
  defaultSavedViewId: nstr,
});
export type TablePreference = z.infer<typeof TablePreferenceSchema>;

// ------------------------------------------------------------ dashboards

export const LayoutSlotSchema = z.object({instanceId: str, widgetId: str, title: nstr, colSpan: z.number(), size: nstr, rowOrder: z.number()});
export type LayoutSlot = z.infer<typeof LayoutSlotSchema>;

export const WidgetDefSchema = z.object({id: str, title: str, description: nstr, category: nstr, defaultColSpan: z.number(), allowMultiple: z.boolean().optional(), mobileBehavior: nstr});
export type WidgetDef = z.infer<typeof WidgetDefSchema>;

export const LayoutSchema = z.object({
  workspaceId: str,
  perspective: str,
  isCustomized: z.boolean(),
  revision: z.number(),
  widgets: z.array(LayoutSlotSchema),
  defaultWidgets: z.array(LayoutSlotSchema),
  availableWidgets: z.array(WidgetDefSchema).optional(),
});
export type Layout = z.infer<typeof LayoutSchema>;

export const WidgetCatalogSchema = z.object({workspaceId: str, perspective: str, widgets: z.array(WidgetDefSchema)});

export const ResolveSchema = z.object({
  workspaceId: str,
  eligibleDashboards: z.array(z.object({key: str, label: str, description: nstr})),
  defaultDashboard: str,
  activeDashboard: str,
  preferredDashboard: nstr,
});
export type DashboardResolve = z.infer<typeof ResolveSchema>;

const Labelled = z.array(z.object({key: str, label: str, count: z.number()}));
export const OverviewSchema = z.object({
  perspective: str,
  summary: z.record(z.unknown()).optional(),
  charts: z
    .object({
      completionTrend: z.array(z.object({date: str, created: z.number(), completed: z.number()})).optional(),
      statusDistribution: Labelled.optional(),
      priorityBreakdown: Labelled.optional(),
      upcomingDeadlines: z.array(z.object({bucket: str, label: str, count: z.number()})).optional(),
      projectCompletionRates: z.array(z.object({id: str, name: str, progress: z.number(), health: nstr})).optional(),
      workloadDistribution: z.array(z.object({userId: str, name: str, activeTasks: z.number(), overdueTasks: z.number(), loadBand: nstr})).optional(),
      departmentPerformance: z.array(z.object({id: str, name: str}).passthrough()).optional(),
    })
    .optional(),
  sections: z
    .object({
      projects: z.array(z.object({id: str, name: str, progress: z.number(), health: nstr})).optional(),
      pendingApprovals: z.array(z.object({id: str}).passthrough()).optional(),
      recentActivity: z.array(z.object({id: str}).passthrough()).optional(),
    })
    .passthrough()
    .optional(),
});
export type Overview = z.infer<typeof OverviewSchema>;

export const ACTION_CATEGORIES = ['CRITICAL', 'HIGH_PRIORITY', 'DUE_TODAY', 'UPCOMING', 'AWAITING_ACTION', 'INFORMATIONAL'] as const;

export const ActionItemSchema = z.object({
  actionKey: str,
  sourceModule: str,
  sourceResourceId: str,
  title: str,
  description: nstr,
  category: str,
  reason: nstr,
  deadline: nstr,
  workspaceId: str,
  canDismiss: z.boolean(),
  snoozedUntil: nstr,
});
export type ActionItem = z.infer<typeof ActionItemSchema>;

export const ActionCenterSchema = z.object({
  totalCount: z.number(),
  snoozedCount: z.number(),
  countsByCategory: z.record(z.number()),
  items: z.array(ActionItemSchema),
});
export type ActionCenter = z.infer<typeof ActionCenterSchema>;

export const ActionResultSchema = z.object({success: z.boolean()}).passthrough();

// ------------------------------------------------------------ activity and insights

export const ACTIVITY_CATEGORIES = ['ALL', 'CREATED', 'STATUS', 'COMMENTS', 'COMPLETED', 'ASSIGNED', 'PRIORITY', 'AUTOMATIONS', 'PROJECTS', 'DEPARTMENTS', 'CHECKLISTS', 'APPROVALS', 'PROOF', 'ATTACHMENTS', 'REMINDERS', 'DUE_DATE', 'TIME_TRACKING', 'CLIENTS', 'ARCHIVED', 'SETTINGS'] as const;

export const ActivityItemSchema = z.object({
  id: str,
  category: str,
  title: str,
  description: nstr,
  entityType: nstr,
  entityId: nstr,
  entityTitle: nstr,
  createdAt: str,
  actor: z.object({id: str, displayName: nstr, avatarUrl: nstr}).nullable().optional(),
});
export type ActivityItem = z.infer<typeof ActivityItemSchema>;

export const ActivityPageSchema = z.object({
  items: z.array(ActivityItemSchema),
  total: z.number(),
  hasMore: z.boolean(),
  categoryCounts: z.record(z.number()).optional(),
});
export type ActivityPage = z.infer<typeof ActivityPageSchema>;
export const ActivityCountsSchema = z.record(z.number());

export const InsightsSchema = z.object({
  insights: z.array(
    z.object({
      id: str,
      type: str,
      title: str,
      description: nstr,
      recommendation: nstr,
      resources: z.array(z.object({id: str, key: nstr, title: nstr})).optional(),
    }),
  ),
  generatedAt: str,
});
export type Insights = z.infer<typeof InsightsSchema>;
