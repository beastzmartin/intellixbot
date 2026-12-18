import {
  ADMIN_OVERVIEW_CAPABILITIES,
  BILLING_DELEGATE_PERMISSIONS,
  DASHBOARD_REGISTRY,
  type DashboardPerspectiveKey,
  type DashboardResourceScope,
} from './dashboard-registry.constant';
import type { UserWorkspaceSecurityContext } from '../../rbac/services/authorization.service';
import { PermissionKey } from '../../rbac/constants/permissions.constant';
import { isClientMemberType, isScopedMemberType } from '../../people/member-types';
import { resolveAttendanceExperienceMode } from '../../hr/domain/attendance-command-center.domain';

export type WidgetDashboardKey = DashboardPerspectiveKey | 'ATTENDANCE_COMMAND_CENTER';

export type WidgetCategory =
  | 'PERSONAL'
  | 'TEAM'
  | 'PROJECT'
  | 'BUSINESS'
  | 'HR'
  | 'CLIENT'
  | 'GENERAL';

export type WidgetSizePreset = 'COMPACT' | 'STANDARD' | 'WIDE' | 'LARGE' | 'FULL';
export type WidgetColSpan = 4 | 6 | 8 | 12;

export interface WidgetConfigFieldSchema {
  key: string;
  label: string;
  type: 'select' | 'number' | 'boolean' | 'text';
  defaultValue: any;
  options?: Array<{ value: string; label: string }>;
  min?: number;
  max?: number;
}

export interface WidgetRegistryEntry {
  id: string;
  name: string;
  title: string;
  description: string;
  category: WidgetCategory;
  componentKey: string;
  supportedDashboards: WidgetDashboardKey[];
  supportedWorkspaceTypes: Array<'PERSONAL' | 'TEAM' | 'ORGANIZATION' | 'BUSINESS' | 'EXTERNAL_CLIENT'>;
  requiredPermissions: string[];
  requiredAnyPermissions?: string[];
  requiredModules: string[];
  requiredEntitlement?: string;
  ownerOrBillingOnly?: boolean;
  supportedScopes: DashboardResourceScope[];
  dataProvider: string;
  supportedFilters: string[];
  defaultSize: WidgetSizePreset;
  sizePresets: WidgetSizePreset[];
  defaultColSpan: WidgetColSpan;
  minColSpan: WidgetColSpan;
  maxColSpan: WidgetColSpan;
  allowMultiple: boolean;
  refreshPolicy: { intervalMs: number | null; realtimeEvents: string[] };
  cachePolicy: { tier: 'REALTIME_SHORT' | 'STANDARD' | 'ANALYTICAL'; ttlSeconds: number };
  configSchema: {
    version: number;
    fields: WidgetConfigFieldSchema[];
  };
  mobileBehavior: 'STACK' | 'COLLAPSIBLE' | 'HORIZONTAL_SCROLL';
  accessibility: { ariaRole: string; ariaLabel: string };
}

export interface DashboardWidgetPlacement {
  instanceId: string;
  widgetId: string;
  title?: string;
  size: WidgetSizePreset;
  colSpan: WidgetColSpan;
  rowOrder: number;
  config: Record<string, any>;
}

export const WIDGET_SIZE_TO_COLSPAN: Record<WidgetSizePreset, WidgetColSpan> = {
  COMPACT: 4,
  STANDARD: 6,
  WIDE: 8,
  LARGE: 8,
  FULL: 12,
};

export const COLSPAN_TO_WIDGET_SIZE: Record<WidgetColSpan, WidgetSizePreset> = {
  4: 'COMPACT',
  6: 'STANDARD',
  8: 'WIDE',
  12: 'FULL',
};

const ALL_BIZ_TYPES: Array<'TEAM' | 'ORGANIZATION' | 'BUSINESS'> = ['TEAM', 'ORGANIZATION', 'BUSINESS'];
const ALL_INTERNAL_TYPES: Array<'PERSONAL' | 'TEAM' | 'ORGANIZATION' | 'BUSINESS'> = [
  'PERSONAL',
  'TEAM',
  'ORGANIZATION',
  'BUSINESS',
];

/**
 * Authoritative Part 3 Centralized Widget Registry.
 * Strictly maps only verified, database-backed widgets with real providers.
 */
export const PART3_WIDGET_REGISTRY: Record<string, WidgetRegistryEntry> = {
  // ---- GENERAL / INTELLIGENT ACTION CENTER ----
  smart_action_center: {
    id: 'smart_action_center',
    name: 'Smart Action Center',
    title: 'Smart Action Center',
    description: 'Prioritized, deduplicated queue of overdue work, approvals, proofs, attendance, and deadlines.',
    category: 'GENERAL',
    componentKey: 'smart_action_center',
    supportedDashboards: [
      'OWNER_OVERVIEW',
      'ADMIN_OVERVIEW',
      'MANAGER_OVERVIEW',
      'DEPARTMENT_HEAD_OVERVIEW',
      'PROJECT_MANAGER_OVERVIEW',
      'MY_WORK',
      'HR_ATTENDANCE_OVERVIEW',
      'CLIENT_PORTAL',
      'PERSONAL_OVERVIEW',
    ],
    supportedWorkspaceTypes: ['PERSONAL', 'TEAM', 'ORGANIZATION', 'BUSINESS', 'EXTERNAL_CLIENT'],
    requiredPermissions: [],
    requiredModules: [],
    supportedScopes: ['WORKSPACE', 'DEPARTMENT', 'TEAM', 'PROJECT', 'OWN', 'CLIENT_PROJECTS', 'PERSONAL'],
    dataProvider: 'actionCenter.items',
    supportedFilters: ['dateRange', 'projectId', 'departmentId', 'priority'],
    defaultSize: 'FULL',
    sizePresets: ['STANDARD', 'WIDE', 'FULL'],
    defaultColSpan: 12,
    minColSpan: 6,
    maxColSpan: 12,
    allowMultiple: false,
    refreshPolicy: { intervalMs: null, realtimeEvents: ['task.*', 'approval.*', 'leave.*', 'client.*'] },
    cachePolicy: { tier: 'REALTIME_SHORT', ttlSeconds: 10 },
    configSchema: {
      version: 1,
      fields: [
        { key: 'maxItems', label: 'Visible Items', type: 'number', defaultValue: 6, min: 3, max: 15 },
        {
          key: 'categoryFilter',
          label: 'Focus Urgency',
          type: 'select',
          defaultValue: 'ALL',
          options: [
            { value: 'ALL', label: 'All Priorities' },
            { value: 'CRITICAL', label: 'Critical & High Priority Only' },
            { value: 'AWAITING_ACTION', label: 'Awaiting Action' },
          ],
        },
      ],
    },
    mobileBehavior: 'STACK',
    accessibility: { ariaRole: 'region', ariaLabel: 'Smart Action Center priority work queue' },
  },

  quick_actions_widget: {
    id: 'quick_actions_widget',
    name: 'Quick Actions',
    title: 'Context Quick Actions',
    description: 'Permission-checked shortcuts for task creation, project launch, invitations, check-in, and reports.',
    category: 'GENERAL',
    componentKey: 'quick_actions_widget',
    supportedDashboards: [
      'OWNER_OVERVIEW',
      'ADMIN_OVERVIEW',
      'MANAGER_OVERVIEW',
      'DEPARTMENT_HEAD_OVERVIEW',
      'PROJECT_MANAGER_OVERVIEW',
      'MY_WORK',
      'HR_ATTENDANCE_OVERVIEW',
      'PERSONAL_OVERVIEW',
    ],
    supportedWorkspaceTypes: ALL_INTERNAL_TYPES,
    requiredPermissions: [],
    requiredModules: [],
    supportedScopes: ['WORKSPACE', 'DEPARTMENT', 'TEAM', 'PROJECT', 'OWN', 'PERSONAL'],
    dataProvider: 'definition.quickActions',
    supportedFilters: [],
    defaultSize: 'FULL',
    sizePresets: ['STANDARD', 'FULL'],
    defaultColSpan: 12,
    minColSpan: 6,
    maxColSpan: 12,
    allowMultiple: false,
    refreshPolicy: { intervalMs: null, realtimeEvents: ['permissions.changed'] },
    cachePolicy: { tier: 'STANDARD', ttlSeconds: 30 },
    configSchema: { version: 1, fields: [] },
    mobileBehavior: 'HORIZONTAL_SCROLL',
    accessibility: { ariaRole: 'toolbar', ariaLabel: 'Authorized quick actions' },
  },

  notifications_widget: {
    id: 'notifications_widget',
    name: 'Notifications & Inbox',
    title: 'Workspace Notifications',
    description: 'Latest workspace-scoped assignments, mentions, approvals, and comment updates with inline mark-read.',
    category: 'GENERAL',
    componentKey: 'notifications_widget',
    supportedDashboards: [
      'OWNER_OVERVIEW',
      'ADMIN_OVERVIEW',
      'MANAGER_OVERVIEW',
      'DEPARTMENT_HEAD_OVERVIEW',
      'PROJECT_MANAGER_OVERVIEW',
      'MY_WORK',
      'HR_ATTENDANCE_OVERVIEW',
      'PERSONAL_OVERVIEW',
    ],
    supportedWorkspaceTypes: ALL_INTERNAL_TYPES,
    requiredPermissions: [],
    requiredModules: [],
    supportedScopes: ['WORKSPACE', 'DEPARTMENT', 'TEAM', 'PROJECT', 'OWN', 'PERSONAL'],
    dataProvider: 'sections.myInbox',
    supportedFilters: [],
    defaultSize: 'COMPACT',
    sizePresets: ['COMPACT', 'STANDARD'],
    defaultColSpan: 4,
    minColSpan: 4,
    maxColSpan: 8,
    allowMultiple: false,
    refreshPolicy: { intervalMs: null, realtimeEvents: ['notification.created', 'notification.unread_count.changed'] },
    cachePolicy: { tier: 'REALTIME_SHORT', ttlSeconds: 10 },
    configSchema: {
      version: 1,
      fields: [{ key: 'maxItems', label: 'Max Items', type: 'number', defaultValue: 6, min: 3, max: 12 }],
    },
    mobileBehavior: 'STACK',
    accessibility: { ariaRole: 'region', ariaLabel: 'Notifications feed' },
  },

  // ---- PERSONAL PRODUCTIVITY WIDGETS ----
  personal_focus_kpis: {
    id: 'personal_focus_kpis',
    name: 'Personal Focus KPIs',
    title: 'My Productivity Summary',
    description: 'Due today, open assigned tasks, personal completion rate, and pending checklists.',
    category: 'PERSONAL',
    componentKey: 'personal_focus_kpis',
    supportedDashboards: ['MY_WORK', 'PERSONAL_OVERVIEW'],
    supportedWorkspaceTypes: ALL_INTERNAL_TYPES,
    requiredPermissions: [PermissionKey.TASK_READ],
    requiredModules: ['tasks'],
    supportedScopes: ['OWN', 'PERSONAL'],
    dataProvider: 'summary',
    supportedFilters: ['dateRange', 'projectId', 'status', 'priority'],
    defaultSize: 'FULL',
    sizePresets: ['FULL'],
    defaultColSpan: 12,
    minColSpan: 8,
    maxColSpan: 12,
    allowMultiple: false,
    refreshPolicy: { intervalMs: null, realtimeEvents: ['task.*'] },
    cachePolicy: { tier: 'REALTIME_SHORT', ttlSeconds: 15 },
    configSchema: { version: 1, fields: [] },
    mobileBehavior: 'STACK',
    accessibility: { ariaRole: 'region', ariaLabel: 'Personal KPI cards' },
  },

  todays_focus: {
    id: 'todays_focus',
    name: "Today's Focus",
    title: "Today's Focus",
    description: 'Deterministic priority queue ordering urgent, overdue, due-today, and returned tasks.',
    category: 'PERSONAL',
    componentKey: 'todays_focus',
    supportedDashboards: ['MY_WORK', 'PERSONAL_OVERVIEW'],
    supportedWorkspaceTypes: ALL_INTERNAL_TYPES,
    requiredPermissions: [PermissionKey.TASK_READ],
    requiredModules: ['tasks'],
    supportedScopes: ['OWN', 'PERSONAL'],
    dataProvider: 'sections.todaysFocus',
    supportedFilters: ['projectId', 'priority', 'status'],
    defaultSize: 'WIDE',
    sizePresets: ['STANDARD', 'WIDE', 'FULL'],
    defaultColSpan: 8,
    minColSpan: 6,
    maxColSpan: 12,
    allowMultiple: false,
    refreshPolicy: { intervalMs: null, realtimeEvents: ['task.*'] },
    cachePolicy: { tier: 'REALTIME_SHORT', ttlSeconds: 15 },
    configSchema: {
      version: 1,
      fields: [{ key: 'maxItems', label: 'Max Focus Items', type: 'number', defaultValue: 6, min: 3, max: 12 }],
    },
    mobileBehavior: 'STACK',
    accessibility: { ariaRole: 'region', ariaLabel: 'Today focus task queue' },
  },

  my_work_queues: {
    id: 'my_work_queues',
    name: 'My Work Queues',
    title: 'My Tasks & Work Queues',
    description: 'Switch between assigned, due today, overdue, upcoming, recurring, approval, and returned tasks.',
    category: 'PERSONAL',
    componentKey: 'my_work_queues',
    supportedDashboards: ['MY_WORK', 'PERSONAL_OVERVIEW'],
    supportedWorkspaceTypes: ALL_INTERNAL_TYPES,
    requiredPermissions: [PermissionKey.TASK_READ],
    requiredModules: ['tasks'],
    supportedScopes: ['OWN', 'PERSONAL'],
    dataProvider: 'sections.workQueues',
    supportedFilters: ['dateRange', 'projectId', 'status', 'priority'],
    defaultSize: 'WIDE',
    sizePresets: ['STANDARD', 'WIDE', 'FULL'],
    defaultColSpan: 8,
    minColSpan: 6,
    maxColSpan: 12,
    allowMultiple: true,
    refreshPolicy: { intervalMs: null, realtimeEvents: ['task.*'] },
    cachePolicy: { tier: 'REALTIME_SHORT', ttlSeconds: 15 },
    configSchema: {
      version: 1,
      fields: [
        {
          key: 'defaultQueue',
          label: 'Default Tab',
          type: 'select',
          defaultValue: 'assigned',
          options: [
            { value: 'assigned', label: 'All Open' },
            { value: 'dueToday', label: 'Due Today' },
            { value: 'overdue', label: 'Overdue' },
            { value: 'upcoming', label: 'Upcoming' },
            { value: 'inProgress', label: 'In Progress' },
            { value: 'awaitingApproval', label: 'Awaiting Approval' },
            { value: 'returnedForCorrection', label: 'Returned' },
            { value: 'highPriority', label: 'High Priority' },
          ],
        },
        { key: 'maxItems', label: 'Visible Tasks', type: 'number', defaultValue: 8, min: 4, max: 20 },
      ],
    },
    mobileBehavior: 'STACK',
    accessibility: { ariaRole: 'region', ariaLabel: 'Personal work queues' },
  },

  my_time_tracker: {
    id: 'my_time_tracker',
    name: 'My Time Tracker',
    title: 'My Time Tracking',
    description: 'Live active timer control plus verified today and weekly logged hours.',
    category: 'PERSONAL',
    componentKey: 'my_time_tracker',
    supportedDashboards: ['MY_WORK', 'PERSONAL_OVERVIEW'],
    supportedWorkspaceTypes: ALL_INTERNAL_TYPES,
    requiredPermissions: [],
    requiredAnyPermissions: [
      PermissionKey.TIME_TRACKING_READ,
      PermissionKey.TIME_TRACKING_CREATE,
      PermissionKey.TIME_TRACKING_MANAGE,
    ],
    requiredModules: ['time_tracking'],
    supportedScopes: ['OWN', 'PERSONAL'],
    dataProvider: 'sections.myTime',
    supportedFilters: ['dateRange', 'projectId'],
    defaultSize: 'COMPACT',
    sizePresets: ['COMPACT', 'STANDARD'],
    defaultColSpan: 4,
    minColSpan: 4,
    maxColSpan: 6,
    allowMultiple: false,
    refreshPolicy: { intervalMs: null, realtimeEvents: ['time_tracking.*'] },
    cachePolicy: { tier: 'REALTIME_SHORT', ttlSeconds: 10 },
    configSchema: { version: 1, fields: [] },
    mobileBehavior: 'STACK',
    accessibility: { ariaRole: 'region', ariaLabel: 'Personal time tracker' },
  },

  my_checklists: {
    id: 'my_checklists',
    name: 'My Checklists',
    title: 'My Checklists & Proof Items',
    description: 'Pending checklist items and items requiring proof submission or revision.',
    category: 'PERSONAL',
    componentKey: 'my_checklists',
    supportedDashboards: ['MY_WORK', 'PERSONAL_OVERVIEW'],
    supportedWorkspaceTypes: ALL_INTERNAL_TYPES,
    requiredPermissions: [],
    requiredAnyPermissions: [
      PermissionKey.CHECKLIST_COMPLETE,
      PermissionKey.CHECKLIST_MANAGE,
      PermissionKey.CHECKLIST_CONFIGURE,
      PermissionKey.CHECKLIST_SUBMIT_PROOF,
      PermissionKey.TASK_READ,
    ],
    requiredModules: ['checklists'],
    supportedScopes: ['OWN', 'PERSONAL'],
    dataProvider: 'sections.myChecklists',
    supportedFilters: ['projectId'],
    defaultSize: 'STANDARD',
    sizePresets: ['COMPACT', 'STANDARD', 'WIDE'],
    defaultColSpan: 6,
    minColSpan: 4,
    maxColSpan: 12,
    allowMultiple: false,
    refreshPolicy: { intervalMs: null, realtimeEvents: ['task.checklist.updated'] },
    cachePolicy: { tier: 'STANDARD', ttlSeconds: 20 },
    configSchema: {
      version: 1,
      fields: [{ key: 'maxItems', label: 'Max Items', type: 'number', defaultValue: 8, min: 3, max: 15 }],
    },
    mobileBehavior: 'STACK',
    accessibility: { ariaRole: 'region', ariaLabel: 'My checklists widget' },
  },

  my_projects: {
    id: 'my_projects',
    name: 'My Projects',
    title: 'My Projects',
    description: 'Only projects where you hold assigned tasks or personal project ownership.',
    category: 'PERSONAL',
    componentKey: 'my_projects',
    supportedDashboards: ['MY_WORK', 'PERSONAL_OVERVIEW'],
    supportedWorkspaceTypes: ALL_INTERNAL_TYPES,
    requiredPermissions: [],
    requiredAnyPermissions: [PermissionKey.PROJECT_READ, PermissionKey.TASK_READ],
    requiredModules: ['projects'],
    supportedScopes: ['OWN', 'PERSONAL'],
    dataProvider: 'sections.myProjects',
    supportedFilters: [],
    defaultSize: 'COMPACT',
    sizePresets: ['COMPACT', 'STANDARD'],
    defaultColSpan: 4,
    minColSpan: 4,
    maxColSpan: 8,
    allowMultiple: false,
    refreshPolicy: { intervalMs: null, realtimeEvents: ['project.*', 'task.*'] },
    cachePolicy: { tier: 'STANDARD', ttlSeconds: 20 },
    configSchema: {
      version: 1,
      fields: [{ key: 'maxItems', label: 'Max Projects', type: 'number', defaultValue: 6, min: 3, max: 12 }],
    },
    mobileBehavior: 'STACK',
    accessibility: { ariaRole: 'region', ariaLabel: 'Assigned projects list' },
  },

  personal_ideas_notes: {
    id: 'personal_ideas_notes',
    name: 'Ideas Backlog',
    title: 'Ideas & Captures',
    description: 'Captured ideas convertible directly into tasks.',
    category: 'PERSONAL',
    componentKey: 'personal_ideas_notes',
    supportedDashboards: ['PERSONAL_OVERVIEW', 'MY_WORK'],
    supportedWorkspaceTypes: ALL_INTERNAL_TYPES,
    requiredPermissions: [],
    requiredAnyPermissions: [PermissionKey.IDEA_READ, PermissionKey.IDEA_CREATE, PermissionKey.IDEA_MANAGE],
    requiredModules: ['ideas'],
    supportedScopes: ['OWN', 'PERSONAL'],
    dataProvider: 'sections.personalIdeas',
    supportedFilters: [],
    defaultSize: 'STANDARD',
    sizePresets: ['COMPACT', 'STANDARD'],
    defaultColSpan: 6,
    minColSpan: 4,
    maxColSpan: 8,
    allowMultiple: false,
    refreshPolicy: { intervalMs: null, realtimeEvents: ['task.*'] },
    cachePolicy: { tier: 'STANDARD', ttlSeconds: 25 },
    configSchema: {
      version: 1,
      fields: [{ key: 'maxItems', label: 'Visible Ideas', type: 'number', defaultValue: 6, min: 3, max: 12 }],
    },
    mobileBehavior: 'STACK',
    accessibility: { ariaRole: 'region', ariaLabel: 'Ideas backlog' },
  },

  my_calendar_upcoming: {
    id: 'my_calendar_upcoming',
    name: 'Upcoming Schedule & Deadlines',
    title: 'Calendar & Upcoming Deadlines',
    description: 'Chronological upcoming task deadlines inside workspace timezone.',
    category: 'PERSONAL',
    componentKey: 'my_calendar_upcoming',
    supportedDashboards: ['PERSONAL_OVERVIEW', 'MY_WORK', 'MANAGER_OVERVIEW', 'OWNER_OVERVIEW'],
    supportedWorkspaceTypes: ALL_INTERNAL_TYPES,
    requiredPermissions: [],
    requiredModules: ['tasks'],
    supportedScopes: ['WORKSPACE', 'TEAM', 'OWN', 'PERSONAL'],
    dataProvider: 'charts.upcomingDeadlines',
    supportedFilters: ['dateRange', 'projectId', 'departmentId', 'priority'],
    defaultSize: 'COMPACT',
    sizePresets: ['COMPACT', 'STANDARD'],
    defaultColSpan: 4,
    minColSpan: 4,
    maxColSpan: 8,
    allowMultiple: false,
    refreshPolicy: { intervalMs: null, realtimeEvents: ['task.*'] },
    cachePolicy: { tier: 'STANDARD', ttlSeconds: 20 },
    configSchema: { version: 1, fields: [] },
    mobileBehavior: 'STACK',
    accessibility: { ariaRole: 'region', ariaLabel: 'Upcoming deadlines chart' },
  },

  // ---- TEAM & DEPARTMENT MANAGEMENT WIDGETS ----
  team_kpis: {
    id: 'team_kpis',
    name: 'Team & Department KPIs',
    title: 'Team Execution Summary',
    description: 'Team headcount, active workload, overdue team tasks, and pending reviews/proofs.',
    category: 'TEAM',
    componentKey: 'team_kpis',
    supportedDashboards: ['MANAGER_OVERVIEW', 'DEPARTMENT_HEAD_OVERVIEW'],
    supportedWorkspaceTypes: ALL_BIZ_TYPES,
    requiredPermissions: [],
    requiredAnyPermissions: ['employees.view', 'departments.view_reports', 'departments.manage_members', 'departments.update', 'task.read'],
    requiredModules: ['tasks'],
    supportedScopes: ['WORKSPACE', 'DEPARTMENT', 'TEAM'],
    dataProvider: 'summary',
    supportedFilters: ['dateRange', 'departmentId', 'projectId', 'employeeId', 'status', 'priority'],
    defaultSize: 'FULL',
    sizePresets: ['FULL'],
    defaultColSpan: 12,
    minColSpan: 8,
    maxColSpan: 12,
    allowMultiple: false,
    refreshPolicy: { intervalMs: null, realtimeEvents: ['task.*', 'approval.*'] },
    cachePolicy: { tier: 'REALTIME_SHORT', ttlSeconds: 15 },
    configSchema: { version: 1, fields: [] },
    mobileBehavior: 'STACK',
    accessibility: { ariaRole: 'region', ariaLabel: 'Team KPI summary' },
  },

  team_task_queues: {
    id: 'team_task_queues',
    name: 'Team Task Queues',
    title: 'Team Task Queues',
    description: 'Actionable queues: Assigned to Team, Assigned by Me, Overdue, Returned, and Unassigned.',
    category: 'TEAM',
    componentKey: 'team_task_queues',
    supportedDashboards: ['MANAGER_OVERVIEW', 'DEPARTMENT_HEAD_OVERVIEW', 'OWNER_OVERVIEW', 'ADMIN_OVERVIEW'],
    supportedWorkspaceTypes: ALL_BIZ_TYPES,
    requiredPermissions: ['task.read'],
    requiredModules: ['tasks'],
    supportedScopes: ['WORKSPACE', 'DEPARTMENT', 'TEAM'],
    dataProvider: 'sections.taskQueues',
    supportedFilters: ['dateRange', 'departmentId', 'projectId', 'employeeId', 'priority', 'status'],
    defaultSize: 'WIDE',
    sizePresets: ['STANDARD', 'WIDE', 'FULL'],
    defaultColSpan: 8,
    minColSpan: 6,
    maxColSpan: 12,
    allowMultiple: true,
    refreshPolicy: { intervalMs: null, realtimeEvents: ['task.*'] },
    cachePolicy: { tier: 'REALTIME_SHORT', ttlSeconds: 15 },
    configSchema: {
      version: 1,
      fields: [
        {
          key: 'defaultQueue',
          label: 'Default Queue',
          type: 'select',
          defaultValue: 'assignedToTeam',
          options: [
            { value: 'assignedToTeam', label: 'Team Queue' },
            { value: 'assignedByMe', label: 'Assigned by Me' },
            { value: 'overdueTeam', label: 'Overdue' },
            { value: 'returnedTasks', label: 'Returned' },
            { value: 'unassignedTasks', label: 'Unassigned' },
          ],
        },
        { key: 'maxItems', label: 'Visible Tasks', type: 'number', defaultValue: 8, min: 4, max: 20 },
      ],
    },
    mobileBehavior: 'STACK',
    accessibility: { ariaRole: 'region', ariaLabel: 'Team task queues' },
  },

  team_workload_table: {
    id: 'team_workload_table',
    name: 'Team Workload Distribution',
    title: 'Team Member Workload',
    description: 'Active tasks, overdue items, estimated hours, and workload bands across authorized members.',
    category: 'TEAM',
    componentKey: 'team_workload_table',
    supportedDashboards: ['OWNER_OVERVIEW', 'ADMIN_OVERVIEW', 'MANAGER_OVERVIEW', 'DEPARTMENT_HEAD_OVERVIEW', 'PROJECT_MANAGER_OVERVIEW'],
    supportedWorkspaceTypes: ALL_BIZ_TYPES,
    requiredPermissions: [],
    requiredAnyPermissions: ['workload.read'],
    requiredModules: ['tasks'],
    supportedScopes: ['WORKSPACE', 'DEPARTMENT', 'TEAM', 'PROJECT'],
    dataProvider: 'sections.teamWorkload',
    supportedFilters: ['departmentId', 'projectId', 'employeeId'],
    defaultSize: 'STANDARD',
    sizePresets: ['COMPACT', 'STANDARD', 'WIDE', 'FULL'],
    defaultColSpan: 6,
    minColSpan: 4,
    maxColSpan: 12,
    allowMultiple: false,
    refreshPolicy: { intervalMs: null, realtimeEvents: ['task.*'] },
    cachePolicy: { tier: 'STANDARD', ttlSeconds: 20 },
    configSchema: {
      version: 1,
      fields: [{ key: 'maxItems', label: 'Visible Members', type: 'number', defaultValue: 8, min: 4, max: 20 }],
    },
    mobileBehavior: 'STACK',
    accessibility: { ariaRole: 'region', ariaLabel: 'Team member workload distribution' },
  },

  approval_review_queue: {
    id: 'approval_review_queue',
    name: 'Approvals & Proof Reviews',
    title: 'Pending Approvals & Proof Queue',
    description: 'Submissions and checklist completion proofs awaiting supervisor decision.',
    category: 'TEAM',
    componentKey: 'approval_review_queue',
    supportedDashboards: ['OWNER_OVERVIEW', 'ADMIN_OVERVIEW', 'MANAGER_OVERVIEW', 'DEPARTMENT_HEAD_OVERVIEW', 'PROJECT_MANAGER_OVERVIEW'],
    supportedWorkspaceTypes: ALL_BIZ_TYPES,
    requiredPermissions: [],
    requiredAnyPermissions: ['approval.read', 'approval.decide', 'departments.view_reports'],
    requiredModules: ['approvals'],
    supportedScopes: ['WORKSPACE', 'DEPARTMENT', 'TEAM', 'PROJECT'],
    dataProvider: 'sections.approvalsQueue',
    supportedFilters: ['departmentId', 'projectId', 'approvalStatus'],
    defaultSize: 'STANDARD',
    sizePresets: ['COMPACT', 'STANDARD', 'WIDE', 'FULL'],
    defaultColSpan: 6,
    minColSpan: 4,
    maxColSpan: 12,
    allowMultiple: false,
    refreshPolicy: { intervalMs: null, realtimeEvents: ['approval.*', 'task.checklist.updated'] },
    cachePolicy: { tier: 'REALTIME_SHORT', ttlSeconds: 10 },
    configSchema: {
      version: 1,
      fields: [{ key: 'maxItems', label: 'Visible Items', type: 'number', defaultValue: 6, min: 3, max: 15 }],
    },
    mobileBehavior: 'STACK',
    accessibility: { ariaRole: 'region', ariaLabel: 'Pending approvals and proof queue' },
  },

  // ---- PROJECT MANAGEMENT WIDGETS ----
  project_portfolio_kpis: {
    id: 'project_portfolio_kpis',
    name: 'Project Portfolio Summary',
    title: 'Project Portfolio KPIs',
    description: 'Managed project counts, project tasks, upcoming milestones, and estimated vs recorded hours.',
    category: 'PROJECT',
    componentKey: 'project_portfolio_kpis',
    supportedDashboards: ['PROJECT_MANAGER_OVERVIEW', 'OWNER_OVERVIEW', 'ADMIN_OVERVIEW'],
    supportedWorkspaceTypes: ALL_BIZ_TYPES,
    requiredPermissions: ['project.read'],
    requiredModules: ['projects'],
    supportedScopes: ['WORKSPACE', 'PROJECT'],
    dataProvider: 'summary',
    supportedFilters: ['dateRange', 'projectId', 'status', 'priority'],
    defaultSize: 'FULL',
    sizePresets: ['FULL'],
    defaultColSpan: 12,
    minColSpan: 8,
    maxColSpan: 12,
    allowMultiple: false,
    refreshPolicy: { intervalMs: null, realtimeEvents: ['project.*', 'task.*'] },
    cachePolicy: { tier: 'STANDARD', ttlSeconds: 20 },
    configSchema: { version: 1, fields: [] },
    mobileBehavior: 'STACK',
    accessibility: { ariaRole: 'region', ariaLabel: 'Project portfolio summary KPIs' },
  },

  project_health_list: {
    id: 'project_health_list',
    name: 'Active Projects & Health',
    title: 'Project Health & Progress',
    description: 'Live project progress bars, health rules, overdue tasks, and team sizes.',
    category: 'PROJECT',
    componentKey: 'project_health_list',
    supportedDashboards: ['OWNER_OVERVIEW', 'ADMIN_OVERVIEW', 'MANAGER_OVERVIEW', 'DEPARTMENT_HEAD_OVERVIEW', 'PROJECT_MANAGER_OVERVIEW', 'PERSONAL_OVERVIEW'],
    supportedWorkspaceTypes: ALL_INTERNAL_TYPES,
    requiredPermissions: ['project.read'],
    requiredModules: ['projects'],
    supportedScopes: ['WORKSPACE', 'DEPARTMENT', 'TEAM', 'PROJECT', 'PERSONAL'],
    dataProvider: 'sections.projects',
    supportedFilters: ['projectId', 'departmentId', 'status'],
    defaultSize: 'WIDE',
    sizePresets: ['STANDARD', 'WIDE', 'FULL'],
    defaultColSpan: 8,
    minColSpan: 4,
    maxColSpan: 12,
    allowMultiple: false,
    refreshPolicy: { intervalMs: null, realtimeEvents: ['project.*', 'task.*'] },
    cachePolicy: { tier: 'STANDARD', ttlSeconds: 20 },
    configSchema: {
      version: 1,
      fields: [{ key: 'maxItems', label: 'Visible Projects', type: 'number', defaultValue: 6, min: 3, max: 16 }],
    },
    mobileBehavior: 'STACK',
    accessibility: { ariaRole: 'region', ariaLabel: 'Project health cards' },
  },

  project_health_donut: {
    id: 'project_health_donut',
    name: 'Project Health Breakdown',
    title: 'Project Health Distribution',
    description: 'On Track, At Risk, Delayed, On Hold, and Completed project breakdown.',
    category: 'PROJECT',
    componentKey: 'project_health_donut',
    supportedDashboards: ['PROJECT_MANAGER_OVERVIEW', 'OWNER_OVERVIEW', 'ADMIN_OVERVIEW'],
    supportedWorkspaceTypes: ALL_BIZ_TYPES,
    requiredPermissions: ['project.read'],
    requiredModules: ['projects'],
    supportedScopes: ['WORKSPACE', 'PROJECT'],
    dataProvider: 'charts.projectHealthChart',
    supportedFilters: ['projectId'],
    defaultSize: 'COMPACT',
    sizePresets: ['COMPACT', 'STANDARD'],
    defaultColSpan: 4,
    minColSpan: 4,
    maxColSpan: 6,
    allowMultiple: false,
    refreshPolicy: { intervalMs: null, realtimeEvents: ['project.*', 'task.*'] },
    cachePolicy: { tier: 'ANALYTICAL', ttlSeconds: 30 },
    configSchema: { version: 1, fields: [] },
    mobileBehavior: 'STACK',
    accessibility: { ariaRole: 'img', ariaLabel: 'Project health breakdown chart' },
  },

  upcoming_milestones: {
    id: 'upcoming_milestones',
    name: 'Upcoming Milestones',
    title: 'Project Milestones',
    description: 'Chronological upcoming milestones across authorized projects.',
    category: 'PROJECT',
    componentKey: 'upcoming_milestones',
    supportedDashboards: ['PROJECT_MANAGER_OVERVIEW', 'OWNER_OVERVIEW', 'ADMIN_OVERVIEW'],
    supportedWorkspaceTypes: ALL_BIZ_TYPES,
    requiredPermissions: ['project.read'],
    requiredModules: ['projects'],
    supportedScopes: ['WORKSPACE', 'PROJECT'],
    dataProvider: 'sections.upcomingMilestones',
    supportedFilters: ['projectId'],
    defaultSize: 'STANDARD',
    sizePresets: ['COMPACT', 'STANDARD', 'WIDE'],
    defaultColSpan: 6,
    minColSpan: 4,
    maxColSpan: 12,
    allowMultiple: false,
    refreshPolicy: { intervalMs: null, realtimeEvents: ['milestone.*', 'project.*'] },
    cachePolicy: { tier: 'STANDARD', ttlSeconds: 20 },
    configSchema: {
      version: 1,
      fields: [{ key: 'maxItems', label: 'Visible Milestones', type: 'number', defaultValue: 8, min: 3, max: 15 }],
    },
    mobileBehavior: 'STACK',
    accessibility: { ariaRole: 'region', ariaLabel: 'Upcoming milestones list' },
  },

  project_department_contributions: {
    id: 'project_department_contributions',
    name: 'Department Contributions',
    title: 'Department Contributions on Projects',
    description: 'Completion comparison across departments contributing to managed projects.',
    category: 'PROJECT',
    componentKey: 'project_department_contributions',
    supportedDashboards: ['PROJECT_MANAGER_OVERVIEW', 'OWNER_OVERVIEW'],
    supportedWorkspaceTypes: ALL_BIZ_TYPES,
    requiredPermissions: ['project.read'],
    requiredModules: ['projects', 'departments'],
    supportedScopes: ['WORKSPACE', 'PROJECT'],
    dataProvider: 'sections.departmentContributions',
    supportedFilters: ['projectId', 'departmentId'],
    defaultSize: 'STANDARD',
    sizePresets: ['STANDARD', 'WIDE'],
    defaultColSpan: 6,
    minColSpan: 4,
    maxColSpan: 12,
    allowMultiple: false,
    refreshPolicy: { intervalMs: null, realtimeEvents: ['task.*', 'project.*'] },
    cachePolicy: { tier: 'ANALYTICAL', ttlSeconds: 30 },
    configSchema: { version: 1, fields: [] },
    mobileBehavior: 'STACK',
    accessibility: { ariaRole: 'img', ariaLabel: 'Department contributions bar chart' },
  },

  // ---- BUSINESS MANAGEMENT WIDGETS ----
  workspace_kpis: {
    id: 'workspace_kpis',
    name: 'Business Overview KPIs',
    title: 'Executive Workspace KPIs',
    description: 'Tasks, overdue count, active projects, completion rate, active employees, and pending approvals.',
    category: 'BUSINESS',
    componentKey: 'workspace_kpis',
    supportedDashboards: ['OWNER_OVERVIEW'],
    supportedWorkspaceTypes: ALL_BIZ_TYPES,
    requiredPermissions: [],
    requiredAnyPermissions: ['workspace.read'],
    requiredModules: [],
    supportedScopes: ['WORKSPACE'],
    dataProvider: 'summary',
    supportedFilters: ['dateRange', 'departmentId', 'projectId', 'employeeId', 'status', 'priority'],
    defaultSize: 'FULL',
    sizePresets: ['FULL'],
    defaultColSpan: 12,
    minColSpan: 8,
    maxColSpan: 12,
    allowMultiple: false,
    refreshPolicy: { intervalMs: null, realtimeEvents: ['task.*', 'project.*', 'approval.*', 'member.*'] },
    cachePolicy: { tier: 'REALTIME_SHORT', ttlSeconds: 15 },
    configSchema: { version: 1, fields: [] },
    mobileBehavior: 'STACK',
    accessibility: { ariaRole: 'region', ariaLabel: 'Business overview KPI strip' },
  },

  admin_governance_kpis: {
    id: 'admin_governance_kpis',
    name: 'Administrator KPIs',
    title: 'Administration Governance KPIs',
    description: 'Operational workspace metrics, member roster counts, invitations, and review queues.',
    category: 'BUSINESS',
    componentKey: 'admin_governance_kpis',
    supportedDashboards: ['ADMIN_OVERVIEW'],
    supportedWorkspaceTypes: ALL_BIZ_TYPES,
    requiredPermissions: [],
    requiredAnyPermissions: [...ADMIN_OVERVIEW_CAPABILITIES],
    requiredModules: [],
    supportedScopes: ['WORKSPACE'],
    dataProvider: 'summary',
    supportedFilters: ['dateRange', 'departmentId', 'projectId', 'status', 'priority'],
    defaultSize: 'FULL',
    sizePresets: ['FULL'],
    defaultColSpan: 12,
    minColSpan: 8,
    maxColSpan: 12,
    allowMultiple: false,
    refreshPolicy: { intervalMs: null, realtimeEvents: ['task.*', 'member.*', 'invitation.*'] },
    cachePolicy: { tier: 'REALTIME_SHORT', ttlSeconds: 15 },
    configSchema: { version: 1, fields: [] },
    mobileBehavior: 'STACK',
    accessibility: { ariaRole: 'region', ariaLabel: 'Administrator governance KPIs' },
  },

  task_completion_trend: {
    id: 'task_completion_trend',
    name: 'Task Velocity & Completion Chart',
    title: 'Task Creation & Completion Trend',
    description: 'Time-series chart comparing created vs completed tasks in the active workspace timezone.',
    category: 'BUSINESS',
    componentKey: 'task_completion_trend',
    supportedDashboards: ['OWNER_OVERVIEW', 'ADMIN_OVERVIEW', 'MANAGER_OVERVIEW', 'DEPARTMENT_HEAD_OVERVIEW', 'PROJECT_MANAGER_OVERVIEW', 'MY_WORK', 'PERSONAL_OVERVIEW'],
    supportedWorkspaceTypes: ALL_INTERNAL_TYPES,
    requiredPermissions: [PermissionKey.TASK_READ],
    requiredModules: ['tasks'],
    supportedScopes: ['WORKSPACE', 'DEPARTMENT', 'TEAM', 'PROJECT', 'OWN', 'PERSONAL'],
    dataProvider: 'charts.completionTrend',
    supportedFilters: ['dateRange', 'departmentId', 'projectId', 'employeeId', 'priority'],
    defaultSize: 'WIDE',
    sizePresets: ['STANDARD', 'WIDE', 'FULL'],
    defaultColSpan: 8,
    minColSpan: 6,
    maxColSpan: 12,
    allowMultiple: false,
    refreshPolicy: { intervalMs: null, realtimeEvents: ['task.*'] },
    cachePolicy: { tier: 'ANALYTICAL', ttlSeconds: 30 },
    configSchema: { version: 1, fields: [] },
    mobileBehavior: 'STACK',
    accessibility: { ariaRole: 'img', ariaLabel: 'Task creation and completion chart' },
  },

  status_distribution: {
    id: 'status_distribution',
    name: 'Task Status Distribution',
    title: 'Task Status Breakdown',
    description: 'Donut breakdown across To Do, In Progress, Completed, and Cancelled statuses.',
    category: 'BUSINESS',
    componentKey: 'status_distribution',
    supportedDashboards: ['OWNER_OVERVIEW', 'ADMIN_OVERVIEW', 'MANAGER_OVERVIEW', 'DEPARTMENT_HEAD_OVERVIEW', 'PROJECT_MANAGER_OVERVIEW', 'MY_WORK', 'PERSONAL_OVERVIEW'],
    supportedWorkspaceTypes: ALL_INTERNAL_TYPES,
    requiredPermissions: [PermissionKey.TASK_READ],
    requiredModules: ['tasks'],
    supportedScopes: ['WORKSPACE', 'DEPARTMENT', 'TEAM', 'PROJECT', 'OWN', 'PERSONAL'],
    dataProvider: 'charts.statusDistribution',
    supportedFilters: ['dateRange', 'departmentId', 'projectId', 'employeeId', 'priority'],
    defaultSize: 'COMPACT',
    sizePresets: ['COMPACT', 'STANDARD'],
    defaultColSpan: 4,
    minColSpan: 4,
    maxColSpan: 6,
    allowMultiple: false,
    refreshPolicy: { intervalMs: null, realtimeEvents: ['task.*'] },
    cachePolicy: { tier: 'ANALYTICAL', ttlSeconds: 25 },
    configSchema: { version: 1, fields: [] },
    mobileBehavior: 'STACK',
    accessibility: { ariaRole: 'img', ariaLabel: 'Task status distribution donut' },
  },

  priority_distribution: {
    id: 'priority_distribution',
    name: 'Priority Distribution',
    title: 'Work Priority Breakdown',
    description: 'Distribution across Urgent, High, Medium, Low, and None tasks.',
    category: 'BUSINESS',
    componentKey: 'priority_distribution',
    supportedDashboards: ['OWNER_OVERVIEW', 'ADMIN_OVERVIEW', 'MANAGER_OVERVIEW', 'DEPARTMENT_HEAD_OVERVIEW', 'PROJECT_MANAGER_OVERVIEW', 'MY_WORK', 'PERSONAL_OVERVIEW'],
    supportedWorkspaceTypes: ALL_INTERNAL_TYPES,
    requiredPermissions: [PermissionKey.TASK_READ],
    requiredModules: ['tasks'],
    supportedScopes: ['WORKSPACE', 'DEPARTMENT', 'TEAM', 'PROJECT', 'OWN', 'PERSONAL'],
    dataProvider: 'charts.priorityBreakdown',
    supportedFilters: ['dateRange', 'departmentId', 'projectId', 'employeeId', 'status'],
    defaultSize: 'COMPACT',
    sizePresets: ['COMPACT', 'STANDARD'],
    defaultColSpan: 4,
    minColSpan: 4,
    maxColSpan: 6,
    allowMultiple: false,
    refreshPolicy: { intervalMs: null, realtimeEvents: ['task.*'] },
    cachePolicy: { tier: 'ANALYTICAL', ttlSeconds: 25 },
    configSchema: { version: 1, fields: [] },
    mobileBehavior: 'STACK',
    accessibility: { ariaRole: 'img', ariaLabel: 'Task priority distribution chart' },
  },

  department_performance: {
    id: 'department_performance',
    name: 'Department Performance',
    title: 'Department Overview & Comparison',
    description: 'Authorized departments, headcounts, task volume, overdue counts, and completion rates.',
    category: 'BUSINESS',
    componentKey: 'department_performance',
    supportedDashboards: ['OWNER_OVERVIEW', 'ADMIN_OVERVIEW', 'DEPARTMENT_HEAD_OVERVIEW', 'HR_ATTENDANCE_OVERVIEW'],
    supportedWorkspaceTypes: ALL_BIZ_TYPES,
    requiredPermissions: [],
    requiredAnyPermissions: [
      PermissionKey.DEPARTMENT_VIEW,
      PermissionKey.DEPARTMENT_VIEW_REPORTS,
      PermissionKey.DEPARTMENT_MANAGE_MEMBERS,
    ],
    requiredModules: ['departments'],
    supportedScopes: ['WORKSPACE', 'DEPARTMENT'],
    dataProvider: 'sections.departments',
    supportedFilters: ['dateRange', 'departmentId', 'projectId'],
    defaultSize: 'STANDARD',
    sizePresets: ['COMPACT', 'STANDARD', 'WIDE', 'FULL'],
    defaultColSpan: 6,
    minColSpan: 4,
    maxColSpan: 12,
    allowMultiple: false,
    refreshPolicy: { intervalMs: null, realtimeEvents: ['department.*', 'task.*'] },
    cachePolicy: { tier: 'STANDARD', ttlSeconds: 25 },
    configSchema: {
      version: 1,
      fields: [{ key: 'maxItems', label: 'Visible Departments', type: 'number', defaultValue: 6, min: 3, max: 15 }],
    },
    mobileBehavior: 'STACK',
    accessibility: { ariaRole: 'region', ariaLabel: 'Department overview widget' },
  },

  operations_health: {
    id: 'operations_health',
    name: 'Operations & Integration Health',
    title: 'Operations & Integrations Health',
    description: 'Messaging readiness (Intellix WhatsApp / Email) and subscription seat summary.',
    category: 'BUSINESS',
    componentKey: 'operations_health',
    supportedDashboards: ['OWNER_OVERVIEW', 'ADMIN_OVERVIEW'],
    supportedWorkspaceTypes: ALL_BIZ_TYPES,
    requiredPermissions: [],
    requiredAnyPermissions: [
      PermissionKey.SETTINGS_UPDATE,
      PermissionKey.INTEGRATIONS_READ,
      PermissionKey.INTEGRATIONS_MANAGE,
      PermissionKey.WORKSPACE_UPDATE,
    ],
    requiredModules: [],
    supportedScopes: ['WORKSPACE'],
    dataProvider: 'sections.operationsHealth',
    supportedFilters: [],
    defaultSize: 'STANDARD',
    sizePresets: ['STANDARD', 'WIDE', 'FULL'],
    defaultColSpan: 6,
    minColSpan: 4,
    maxColSpan: 12,
    allowMultiple: false,
    refreshPolicy: { intervalMs: null, realtimeEvents: ['permissions.changed'] },
    cachePolicy: { tier: 'STANDARD', ttlSeconds: 20 },
    configSchema: { version: 1, fields: [] },
    mobileBehavior: 'STACK',
    accessibility: { ariaRole: 'region', ariaLabel: 'Operations and integration health' },
  },

  subscription_usage_card: {
    id: 'subscription_usage_card',
    name: 'Subscription & Wallet Usage',
    title: 'Plan, Seats & Wallet Summary',
    description: 'Current subscription plan, member seat limits, storage quota, and workspace wallet balance (Owner/Billing authorized only).',
    category: 'BUSINESS',
    componentKey: 'subscription_usage_card',
    supportedDashboards: ['OWNER_OVERVIEW', 'ADMIN_OVERVIEW'],
    supportedWorkspaceTypes: ALL_BIZ_TYPES,
    requiredPermissions: [],
    requiredAnyPermissions: [...BILLING_DELEGATE_PERMISSIONS],
    requiredModules: [],
    ownerOrBillingOnly: true,
    supportedScopes: ['WORKSPACE'],
    dataProvider: 'sections.billingSummary',
    supportedFilters: [],
    defaultSize: 'COMPACT',
    sizePresets: ['COMPACT', 'STANDARD'],
    defaultColSpan: 4,
    minColSpan: 4,
    maxColSpan: 8,
    allowMultiple: false,
    refreshPolicy: { intervalMs: null, realtimeEvents: ['member.*'] },
    cachePolicy: { tier: 'STANDARD', ttlSeconds: 30 },
    configSchema: { version: 1, fields: [] },
    mobileBehavior: 'STACK',
    accessibility: { ariaRole: 'region', ariaLabel: 'Subscription usage summary' },
  },

  recent_activity: {
    id: 'recent_activity',
    name: 'Recent Activity & Pending Reviews',
    title: 'Recent Workspace Activity',
    description: 'Real workspace audit feed events and active pending approvals.',
    category: 'GENERAL',
    componentKey: 'recent_activity',
    supportedDashboards: ['OWNER_OVERVIEW', 'ADMIN_OVERVIEW', 'HR_ATTENDANCE_OVERVIEW', 'MANAGER_OVERVIEW'],
    supportedWorkspaceTypes: ALL_BIZ_TYPES,
    requiredPermissions: ['activity.view'],
    requiredModules: ['activity'],
    supportedScopes: ['WORKSPACE', 'DEPARTMENT', 'TEAM'],
    dataProvider: 'sections.recentActivity',
    supportedFilters: ['departmentId', 'projectId'],
    defaultSize: 'STANDARD',
    sizePresets: ['COMPACT', 'STANDARD', 'WIDE', 'FULL'],
    defaultColSpan: 6,
    minColSpan: 4,
    maxColSpan: 12,
    allowMultiple: false,
    refreshPolicy: { intervalMs: null, realtimeEvents: ['activity.created', 'task.*', 'approval.*'] },
    cachePolicy: { tier: 'REALTIME_SHORT', ttlSeconds: 10 },
    configSchema: {
      version: 1,
      fields: [{ key: 'maxItems', label: 'Max Events', type: 'number', defaultValue: 8, min: 4, max: 15 }],
    },
    mobileBehavior: 'STACK',
    accessibility: { ariaRole: 'feed', ariaLabel: 'Recent workspace activity' },
  },

  // ---- HR & ATTENDANCE WIDGETS ----
  hr_attendance_kpis: {
    id: 'hr_attendance_kpis',
    name: 'Attendance Overview KPIs',
    title: 'HR & Attendance Summary',
    description: 'Active headcount, present today, late arrivals, pending check-in, post-shift absences, and leave queue.',
    category: 'HR',
    componentKey: 'hr_attendance_kpis',
    supportedDashboards: ['HR_ATTENDANCE_OVERVIEW', 'OWNER_OVERVIEW', 'ADMIN_OVERVIEW'],
    supportedWorkspaceTypes: ALL_BIZ_TYPES,
    requiredPermissions: [],
    requiredAnyPermissions: [
      PermissionKey.ATTENDANCE_MANAGE,
      PermissionKey.ATTENDANCE_VIEW,
      PermissionKey.ATTENDANCE_APPROVE,
      PermissionKey.HRMS_ATTENDANCE_SYNC,
    ],
    requiredModules: ['attendance'],
    supportedScopes: ['WORKSPACE', 'DEPARTMENT'],
    dataProvider: 'summary',
    supportedFilters: ['dateRange', 'departmentId', 'employeeId'],
    defaultSize: 'FULL',
    sizePresets: ['FULL'],
    defaultColSpan: 12,
    minColSpan: 8,
    maxColSpan: 12,
    allowMultiple: false,
    refreshPolicy: { intervalMs: null, realtimeEvents: ['attendance.*', 'leave.*'] },
    cachePolicy: { tier: 'REALTIME_SHORT', ttlSeconds: 10 },
    configSchema: { version: 1, fields: [] },
    mobileBehavior: 'STACK',
    accessibility: { ariaRole: 'region', ariaLabel: 'Attendance summary KPIs' },
  },

  my_attendance_card: {
    id: 'my_attendance_card',
    name: 'My Attendance & Leave',
    title: 'My Attendance Today',
    description: 'One-click daily Check In / Check Out, logged shift hours, and quick Leave request.',
    category: 'HR',
    componentKey: 'my_attendance_card',
    supportedDashboards: ['MY_WORK', 'DEPARTMENT_HEAD_OVERVIEW', 'MANAGER_OVERVIEW', 'HR_ATTENDANCE_OVERVIEW'],
    supportedWorkspaceTypes: ALL_BIZ_TYPES,
    requiredPermissions: ['attendance.view'],
    requiredModules: ['attendance'],
    supportedScopes: ['WORKSPACE', 'DEPARTMENT', 'TEAM', 'OWN'],
    dataProvider: 'sections.myAttendance',
    supportedFilters: [],
    defaultSize: 'COMPACT',
    sizePresets: ['COMPACT', 'STANDARD'],
    defaultColSpan: 4,
    minColSpan: 4,
    maxColSpan: 6,
    allowMultiple: false,
    refreshPolicy: { intervalMs: null, realtimeEvents: ['attendance.*', 'leave.*'] },
    cachePolicy: { tier: 'REALTIME_SHORT', ttlSeconds: 10 },
    configSchema: { version: 1, fields: [] },
    mobileBehavior: 'STACK',
    accessibility: { ariaRole: 'region', ariaLabel: 'My attendance status card' },
  },

  attendance_daily_trend: {
    id: 'attendance_daily_trend',
    name: 'Attendance Trend Chart',
    title: '7-Day Attendance Trends',
    description: 'Present, late, on-leave, and absent employee trends in workspace timezone.',
    category: 'HR',
    componentKey: 'attendance_daily_trend',
    supportedDashboards: ['HR_ATTENDANCE_OVERVIEW', 'OWNER_OVERVIEW'],
    supportedWorkspaceTypes: ALL_BIZ_TYPES,
    requiredPermissions: [],
    requiredAnyPermissions: [
      PermissionKey.ATTENDANCE_MANAGE,
      PermissionKey.ATTENDANCE_APPROVE,
      PermissionKey.HRMS_ATTENDANCE_SYNC,
      PermissionKey.HRMS_ANALYTICS_VIEW,
    ],
    requiredModules: ['attendance'],
    supportedScopes: ['WORKSPACE', 'DEPARTMENT'],
    dataProvider: 'charts.dailyTrend',
    supportedFilters: ['departmentId'],
    defaultSize: 'WIDE',
    sizePresets: ['STANDARD', 'WIDE', 'FULL'],
    defaultColSpan: 8,
    minColSpan: 6,
    maxColSpan: 12,
    allowMultiple: false,
    refreshPolicy: { intervalMs: null, realtimeEvents: ['attendance.*', 'leave.*'] },
    cachePolicy: { tier: 'STANDARD', ttlSeconds: 20 },
    configSchema: { version: 1, fields: [] },
    mobileBehavior: 'STACK',
    accessibility: { ariaRole: 'img', ariaLabel: '7-day attendance trends bar chart' },
  },

  pending_leave_requests: {
    id: 'pending_leave_requests',
    name: 'Pending Leave Requests',
    title: 'Pending Leave Approvals',
    description: 'Authorize or decline employee leave applications with instant workspace notification updates.',
    category: 'HR',
    componentKey: 'pending_leave_requests',
    supportedDashboards: ['HR_ATTENDANCE_OVERVIEW', 'MANAGER_OVERVIEW', 'DEPARTMENT_HEAD_OVERVIEW', 'OWNER_OVERVIEW'],
    supportedWorkspaceTypes: ALL_BIZ_TYPES,
    requiredPermissions: ['leave.approve'],
    requiredModules: ['attendance', 'leave'],
    supportedScopes: ['WORKSPACE', 'DEPARTMENT', 'TEAM'],
    dataProvider: 'sections.pendingLeaveRequests',
    supportedFilters: ['departmentId'],
    defaultSize: 'COMPACT',
    sizePresets: ['COMPACT', 'STANDARD', 'WIDE'],
    defaultColSpan: 4,
    minColSpan: 4,
    maxColSpan: 12,
    allowMultiple: false,
    refreshPolicy: { intervalMs: null, realtimeEvents: ['leave.*'] },
    cachePolicy: { tier: 'REALTIME_SHORT', ttlSeconds: 10 },
    configSchema: { version: 1, fields: [] },
    mobileBehavior: 'STACK',
    accessibility: { ariaRole: 'region', ariaLabel: 'Pending leave approval queue' },
  },

  employee_attendance_today: {
    id: 'employee_attendance_today',
    name: 'Daily Roster & Exceptions',
    title: "Today's Attendance Roster",
    description: 'Real-time employee check-in/out table highlighting late arrivals, absences, and missing punches.',
    category: 'HR',
    componentKey: 'employee_attendance_today',
    supportedDashboards: ['HR_ATTENDANCE_OVERVIEW', 'OWNER_OVERVIEW'],
    supportedWorkspaceTypes: ALL_BIZ_TYPES,
    requiredPermissions: [],
    requiredAnyPermissions: [
      PermissionKey.ATTENDANCE_MANAGE,
      PermissionKey.ATTENDANCE_APPROVE,
      PermissionKey.HRMS_ATTENDANCE_SYNC,
    ],
    requiredModules: ['attendance'],
    supportedScopes: ['WORKSPACE', 'DEPARTMENT'],
    dataProvider: 'sections.employeeAttendanceToday',
    supportedFilters: ['departmentId', 'employeeId'],
    defaultSize: 'FULL',
    sizePresets: ['STANDARD', 'FULL'],
    defaultColSpan: 12,
    minColSpan: 6,
    maxColSpan: 12,
    allowMultiple: false,
    refreshPolicy: { intervalMs: null, realtimeEvents: ['attendance.*'] },
    cachePolicy: { tier: 'REALTIME_SHORT', ttlSeconds: 10 },
    configSchema: {
      version: 1,
      fields: [{ key: 'exceptionsOnly', label: 'Show Exceptions Only', type: 'boolean', defaultValue: false }],
    },
    mobileBehavior: 'HORIZONTAL_SCROLL',
    accessibility: { ariaRole: 'region', ariaLabel: 'Daily attendance roster' },
  },

  // ---- CLIENT PORTAL & GUEST WIDGETS ----
  client_portal_summary: {
    id: 'client_portal_summary',
    name: 'Client Portal Summary',
    title: 'Shared Projects & Deliverables',
    description: 'Client-scoped project progress, deliverables awaiting sign-off, milestones, and shared tasks.',
    category: 'CLIENT',
    componentKey: 'client_portal_summary',
    supportedDashboards: ['CLIENT_PORTAL'],
    supportedWorkspaceTypes: ['EXTERNAL_CLIENT', 'TEAM', 'ORGANIZATION', 'BUSINESS'],
    requiredPermissions: [],
    requiredModules: [],
    supportedScopes: ['CLIENT_PROJECTS'],
    dataProvider: 'sections.projects',
    supportedFilters: ['projectId'],
    defaultSize: 'FULL',
    sizePresets: ['FULL'],
    defaultColSpan: 12,
    minColSpan: 6,
    maxColSpan: 12,
    allowMultiple: false,
    refreshPolicy: { intervalMs: null, realtimeEvents: ['client.*', 'project.*'] },
    cachePolicy: { tier: 'REALTIME_SHORT', ttlSeconds: 15 },
    configSchema: { version: 1, fields: [] },
    mobileBehavior: 'STACK',
    accessibility: { ariaRole: 'region', ariaLabel: 'Shared client projects summary' },
  },

  guest_shared_scope: {
    id: 'guest_shared_scope',
    name: 'Guest Shared Workspace',
    title: 'Shared Projects & Tasks',
    description: 'Explicitly shared projects and tasks visible to temporary guest collaborators.',
    category: 'CLIENT',
    componentKey: 'guest_shared_scope',
    supportedDashboards: ['GUEST_WORKSPACE'],
    supportedWorkspaceTypes: ALL_BIZ_TYPES,
    requiredPermissions: [PermissionKey.TASK_READ],
    requiredModules: [],
    supportedScopes: ['SHARED_GUEST'],
    dataProvider: 'sections.sharedProjects',
    supportedFilters: ['projectId'],
    defaultSize: 'FULL',
    sizePresets: ['FULL'],
    defaultColSpan: 12,
    minColSpan: 8,
    maxColSpan: 12,
    allowMultiple: false,
    refreshPolicy: { intervalMs: null, realtimeEvents: ['task.*', 'project.*', 'permissions.changed'] },
    cachePolicy: { tier: 'REALTIME_SHORT', ttlSeconds: 15 },
    configSchema: { version: 1, fields: [] },
    mobileBehavior: 'STACK',
    accessibility: { ariaRole: 'region', ariaLabel: 'Guest shared workspace resources' },
  },

  // -------------------------------------------------------------------------
  // ATTENDANCE 3.0 PART 05: COMMAND CENTER WIDGETS
  // -------------------------------------------------------------------------
  att_self_service_hero: {
    id: 'att_self_service_hero',
    name: 'My Attendance & Shift Action',
    title: 'My Attendance & Shift Control',
    description: 'Live session timer, shift schedule, policy allowances, and direct check-in/break/check-out actions.',
    category: 'HR',
    componentKey: 'att_self_service_hero',
    supportedDashboards: ['ATTENDANCE_COMMAND_CENTER', 'MY_WORK'],
    supportedWorkspaceTypes: ALL_BIZ_TYPES,
    requiredPermissions: ['attendance.view'],
    requiredModules: ['attendance'],
    supportedScopes: ['OWN', 'WORKSPACE', 'DEPARTMENT', 'TEAM'],
    dataProvider: 'commandCenter.selfService',
    supportedFilters: [],
    defaultSize: 'FULL',
    sizePresets: ['STANDARD', 'WIDE', 'FULL'],
    defaultColSpan: 12,
    minColSpan: 6,
    maxColSpan: 12,
    allowMultiple: false,
    refreshPolicy: { intervalMs: 30000, realtimeEvents: ['attendance.*', 'leave.*', 'hrms.shift.*', 'hrms.roster.*'] },
    cachePolicy: { tier: 'REALTIME_SHORT', ttlSeconds: 15 },
    configSchema: { version: 1, fields: [] },
    mobileBehavior: 'STACK',
    accessibility: { ariaRole: 'region', ariaLabel: 'My attendance command hero' },
  },

  att_command_kpis: {
    id: 'att_command_kpis',
    name: 'Command Center KPIs',
    title: 'Workforce Attendance KPIs',
    description: 'Real-time mutually exclusive headcounts, attendance rate, schedule adherence, hours & overtime.',
    category: 'HR',
    componentKey: 'att_command_kpis',
    supportedDashboards: ['ATTENDANCE_COMMAND_CENTER', 'HR_ATTENDANCE_OVERVIEW', 'MANAGER_OVERVIEW', 'DEPARTMENT_HEAD_OVERVIEW', 'OWNER_OVERVIEW'],
    supportedWorkspaceTypes: ALL_BIZ_TYPES,
    requiredPermissions: ['attendance.view'],
    requiredModules: ['attendance'],
    supportedScopes: ['WORKSPACE', 'DEPARTMENT', 'TEAM', 'OWN'],
    dataProvider: 'commandCenter.overview',
    supportedFilters: ['period', 'startDate', 'endDate', 'branchId', 'departmentId', 'teamId', 'shiftId', 'workMode'],
    defaultSize: 'FULL',
    sizePresets: ['WIDE', 'FULL'],
    defaultColSpan: 12,
    minColSpan: 6,
    maxColSpan: 12,
    allowMultiple: false,
    refreshPolicy: { intervalMs: 30000, realtimeEvents: ['attendance.*', 'leave.*'] },
    cachePolicy: { tier: 'REALTIME_SHORT', ttlSeconds: 15 },
    configSchema: {
      version: 1,
      fields: [{ key: 'showSecondaryHours', label: 'Show Hours & Overtime', type: 'boolean', defaultValue: true }],
    },
    mobileBehavior: 'STACK',
    accessibility: { ariaRole: 'region', ariaLabel: 'Attendance command KPIs' },
  },

  att_live_workforce_board: {
    id: 'att_live_workforce_board',
    name: 'Live Workforce Board',
    title: 'Live Workforce Presence',
    description: 'Live active status directory grouped by Working, On Break, Checked Out, Awaiting Shift, Remote, and Exceptions.',
    category: 'HR',
    componentKey: 'att_live_workforce_board',
    supportedDashboards: ['ATTENDANCE_COMMAND_CENTER', 'HR_ATTENDANCE_OVERVIEW', 'MANAGER_OVERVIEW', 'DEPARTMENT_HEAD_OVERVIEW', 'OWNER_OVERVIEW'],
    supportedWorkspaceTypes: ALL_BIZ_TYPES,
    requiredPermissions: [PermissionKey.ATTENDANCE_VIEW],
    requiredAnyPermissions: [
      PermissionKey.ATTENDANCE_APPROVE,
      PermissionKey.ATTENDANCE_MANAGE,
      PermissionKey.ATTENDANCE_EDIT,
      PermissionKey.EMPLOYEES_MANAGE,
      PermissionKey.DEPARTMENT_VIEW_REPORTS,
      PermissionKey.DEPARTMENT_MANAGE_MEMBERS,
    ],
    requiredModules: ['attendance'],
    supportedScopes: ['WORKSPACE', 'DEPARTMENT', 'TEAM'],
    dataProvider: 'commandCenter.liveBoard',
    supportedFilters: ['date', 'branchId', 'departmentId', 'teamId', 'shiftId', 'workMode', 'liveStatus', 'search'],
    defaultSize: 'WIDE',
    sizePresets: ['STANDARD', 'WIDE', 'FULL'],
    defaultColSpan: 8,
    minColSpan: 4,
    maxColSpan: 12,
    allowMultiple: false,
    refreshPolicy: { intervalMs: 20000, realtimeEvents: ['attendance.*', 'leave.*'] },
    cachePolicy: { tier: 'REALTIME_SHORT', ttlSeconds: 15 },
    configSchema: {
      version: 1,
      fields: [{ key: 'defaultFilter', label: 'Initial Status Filter', type: 'select', defaultValue: 'ALL', options: [{ value: 'ALL', label: 'All' }, { value: 'WORKING', label: 'Working' }, { value: 'ON_BREAK', label: 'On Break' }, { value: 'LATE', label: 'Late' }, { value: 'NOT_CHECKED_IN', label: 'Not Checked In' }] }],
    },
    mobileBehavior: 'STACK',
    accessibility: { ariaRole: 'region', ariaLabel: 'Live workforce presence board' },
  },

  att_realtime_activity_feed: {
    id: 'att_realtime_activity_feed',
    name: 'Live Activity Stream',
    title: 'Real-Time Attendance Stream',
    description: 'Chronological stream of scoped punches, breaks, geofence events, and verification reviews.',
    category: 'HR',
    componentKey: 'att_realtime_activity_feed',
    supportedDashboards: ['ATTENDANCE_COMMAND_CENTER', 'HR_ATTENDANCE_OVERVIEW', 'MANAGER_OVERVIEW'],
    supportedWorkspaceTypes: ALL_BIZ_TYPES,
    requiredPermissions: [PermissionKey.ATTENDANCE_VIEW],
    requiredAnyPermissions: [
      PermissionKey.ATTENDANCE_APPROVE,
      PermissionKey.ATTENDANCE_MANAGE,
      PermissionKey.ATTENDANCE_EDIT,
      PermissionKey.EMPLOYEES_MANAGE,
      PermissionKey.DEPARTMENT_VIEW_REPORTS,
      PermissionKey.DEPARTMENT_MANAGE_MEMBERS,
    ],
    requiredModules: ['attendance'],
    supportedScopes: ['WORKSPACE', 'DEPARTMENT', 'TEAM'],
    dataProvider: 'commandCenter.activityFeed',
    supportedFilters: ['branchId', 'departmentId', 'teamId', 'workMode', 'verificationMethod'],
    defaultSize: 'COMPACT',
    sizePresets: ['COMPACT', 'STANDARD', 'FULL'],
    defaultColSpan: 4,
    minColSpan: 4,
    maxColSpan: 12,
    allowMultiple: false,
    refreshPolicy: { intervalMs: 20000, realtimeEvents: ['attendance.*'] },
    cachePolicy: { tier: 'REALTIME_SHORT', ttlSeconds: 15 },
    configSchema: { version: 1, fields: [] },
    mobileBehavior: 'STACK',
    accessibility: { ariaRole: 'log', ariaLabel: 'Real-time attendance activity stream' },
  },

  att_exception_inbox: {
    id: 'att_exception_inbox',
    name: 'Exception & Action Inbox',
    title: 'Attendance Exceptions & Approvals',
    description: 'Prioritized queue for verification flags, missing punches, late alerts, and regularizations.',
    category: 'HR',
    componentKey: 'att_exception_inbox',
    supportedDashboards: ['ATTENDANCE_COMMAND_CENTER', 'HR_ATTENDANCE_OVERVIEW', 'MANAGER_OVERVIEW', 'DEPARTMENT_HEAD_OVERVIEW'],
    supportedWorkspaceTypes: ALL_BIZ_TYPES,
    requiredPermissions: [PermissionKey.ATTENDANCE_VIEW],
    requiredAnyPermissions: [
      PermissionKey.ATTENDANCE_APPROVE,
      PermissionKey.ATTENDANCE_MANAGE,
      PermissionKey.ATTENDANCE_EDIT,
      PermissionKey.EMPLOYEES_MANAGE,
      PermissionKey.DEPARTMENT_VIEW_REPORTS,
      PermissionKey.DEPARTMENT_MANAGE_MEMBERS,
    ],
    requiredModules: ['attendance'],
    supportedScopes: ['WORKSPACE', 'DEPARTMENT', 'TEAM'],
    dataProvider: 'commandCenter.exceptions',
    supportedFilters: ['branchId', 'departmentId', 'teamId', 'category', 'severity'],
    defaultSize: 'STANDARD',
    sizePresets: ['COMPACT', 'STANDARD', 'WIDE', 'FULL'],
    defaultColSpan: 6,
    minColSpan: 4,
    maxColSpan: 12,
    allowMultiple: false,
    refreshPolicy: { intervalMs: 30000, realtimeEvents: ['attendance.*', 'hrms.workforce_request.*'] },
    cachePolicy: { tier: 'REALTIME_SHORT', ttlSeconds: 15 },
    configSchema: { version: 1, fields: [] },
    mobileBehavior: 'STACK',
    accessibility: { ariaRole: 'region', ariaLabel: 'Attendance exception and approval inbox' },
  },

  att_org_breakdown: {
    id: 'att_org_breakdown',
    name: 'Org Unit Comparison',
    title: 'Department & Branch Breakdown',
    description: 'Side-by-side attendance, punctuality, work hours, and staffing coverage by department, branch, or team.',
    category: 'HR',
    componentKey: 'att_org_breakdown',
    supportedDashboards: ['ATTENDANCE_COMMAND_CENTER', 'HR_ATTENDANCE_OVERVIEW', 'OWNER_OVERVIEW', 'DEPARTMENT_HEAD_OVERVIEW'],
    supportedWorkspaceTypes: ALL_BIZ_TYPES,
    requiredPermissions: [PermissionKey.ATTENDANCE_VIEW],
    requiredAnyPermissions: [
      PermissionKey.ATTENDANCE_APPROVE,
      PermissionKey.ATTENDANCE_MANAGE,
      PermissionKey.ATTENDANCE_EDIT,
      PermissionKey.EMPLOYEES_MANAGE,
      PermissionKey.DEPARTMENT_VIEW_REPORTS,
      PermissionKey.DEPARTMENT_MANAGE_MEMBERS,
    ],
    requiredModules: ['attendance'],
    supportedScopes: ['WORKSPACE', 'DEPARTMENT', 'TEAM'],
    dataProvider: 'commandCenter.orgBreakdown',
    supportedFilters: ['date', 'groupBy', 'branchId', 'departmentId', 'teamId'],
    defaultSize: 'STANDARD',
    sizePresets: ['COMPACT', 'STANDARD', 'WIDE', 'FULL'],
    defaultColSpan: 6,
    minColSpan: 4,
    maxColSpan: 12,
    allowMultiple: false,
    refreshPolicy: { intervalMs: 45000, realtimeEvents: ['attendance.*', 'leave.*'] },
    cachePolicy: { tier: 'STANDARD', ttlSeconds: 30 },
    configSchema: {
      version: 1,
      fields: [{ key: 'groupBy', label: 'Default Grouping', type: 'select', defaultValue: 'DEPARTMENT', options: [{ value: 'DEPARTMENT', label: 'Department' }, { value: 'BRANCH', label: 'Branch' }, { value: 'TEAM', label: 'Team' }] }],
    },
    mobileBehavior: 'HORIZONTAL_SCROLL',
    accessibility: { ariaRole: 'region', ariaLabel: 'Organization unit attendance breakdown' },
  },

  att_analytics_suite: {
    id: 'att_analytics_suite',
    name: 'Attendance Analytics Charts',
    title: 'Attendance Analytics & Trends',
    description: '14-chart operational suite covering attendance trends, check-in timing, hours vs target, overtime, and verification.',
    category: 'HR',
    componentKey: 'att_analytics_suite',
    supportedDashboards: ['ATTENDANCE_COMMAND_CENTER', 'HR_ATTENDANCE_OVERVIEW', 'OWNER_OVERVIEW'],
    supportedWorkspaceTypes: ALL_BIZ_TYPES,
    requiredPermissions: ['attendance.view'],
    requiredModules: ['attendance'],
    supportedScopes: ['WORKSPACE', 'DEPARTMENT', 'TEAM', 'OWN'],
    dataProvider: 'commandCenter.analytics',
    supportedFilters: ['period', 'startDate', 'endDate', 'branchId', 'departmentId', 'teamId', 'shiftId', 'workMode'],
    defaultSize: 'FULL',
    sizePresets: ['STANDARD', 'WIDE', 'FULL'],
    defaultColSpan: 12,
    minColSpan: 6,
    maxColSpan: 12,
    allowMultiple: false,
    refreshPolicy: { intervalMs: 60000, realtimeEvents: ['attendance.*', 'leave.*'] },
    cachePolicy: { tier: 'ANALYTICAL', ttlSeconds: 30 },
    configSchema: { version: 1, fields: [] },
    mobileBehavior: 'STACK',
    accessibility: { ariaRole: 'region', ariaLabel: 'Attendance analytics visualizations' },
  },

  att_device_sync_health: {
    id: 'att_device_sync_health',
    name: 'Channel & Payroll Health',
    title: 'Channels, Devices & Payroll Readiness',
    description: 'QR terminal readiness, hardware adapter sync status, offline conflicts, and payroll lock blockers.',
    category: 'HR',
    componentKey: 'att_device_sync_health',
    supportedDashboards: ['ATTENDANCE_COMMAND_CENTER', 'HR_ATTENDANCE_OVERVIEW'],
    supportedWorkspaceTypes: ALL_BIZ_TYPES,
    requiredPermissions: [PermissionKey.ATTENDANCE_VIEW],
    requiredAnyPermissions: [
      PermissionKey.ATTENDANCE_MANAGE,
      PermissionKey.ATTENDANCE_DEVICES_MANAGE,
      PermissionKey.ATTENDANCE_SETTINGS_MANAGE,
      PermissionKey.HRMS_ATTENDANCE_SYNC,
      PermissionKey.HRMS_PAYROLL_VIEW,
      PermissionKey.HRMS_PAYROLL_PREPARE,
      PermissionKey.HRMS_PAYROLL_APPROVE,
      PermissionKey.HRMS_PAYROLL_SETTINGS_MANAGE,
      PermissionKey.HRMS_PAYROLL_DISBURSE,
    ],
    requiredModules: ['attendance'],
    supportedScopes: ['WORKSPACE'],
    dataProvider: 'commandCenter.overview',
    supportedFilters: [],
    defaultSize: 'STANDARD',
    sizePresets: ['COMPACT', 'STANDARD', 'WIDE', 'FULL'],
    defaultColSpan: 6,
    minColSpan: 4,
    maxColSpan: 12,
    allowMultiple: false,
    refreshPolicy: { intervalMs: 60000, realtimeEvents: ['attendance.offline_synced', 'attendance.verification.decided'] },
    cachePolicy: { tier: 'STANDARD', ttlSeconds: 30 },
    configSchema: { version: 1, fields: [] },
    mobileBehavior: 'STACK',
    accessibility: { ariaRole: 'region', ariaLabel: 'Device sync and payroll readiness health' },
  },

  att_records_table: {
    id: 'att_records_table',
    name: 'Attendance Records Grid',
    title: 'Detailed Attendance Records',
    description: 'Server-paginated, sortable, exportable attendance log with drill-down evidence drawer.',
    category: 'HR',
    componentKey: 'att_records_table',
    supportedDashboards: ['ATTENDANCE_COMMAND_CENTER', 'HR_ATTENDANCE_OVERVIEW'],
    supportedWorkspaceTypes: ALL_BIZ_TYPES,
    requiredPermissions: ['attendance.view'],
    requiredModules: ['attendance'],
    supportedScopes: ['WORKSPACE', 'DEPARTMENT', 'TEAM', 'OWN'],
    dataProvider: 'commandCenter.records',
    supportedFilters: ['period', 'startDate', 'endDate', 'branchId', 'departmentId', 'teamId', 'employeeId', 'shiftId', 'status', 'verificationStatus', 'workMode', 'search'],
    defaultSize: 'FULL',
    sizePresets: ['WIDE', 'FULL'],
    defaultColSpan: 12,
    minColSpan: 8,
    maxColSpan: 12,
    allowMultiple: false,
    refreshPolicy: { intervalMs: null, realtimeEvents: ['attendance.*'] },
    cachePolicy: { tier: 'REALTIME_SHORT', ttlSeconds: 15 },
    configSchema: { version: 1, fields: [] },
    mobileBehavior: 'HORIZONTAL_SCROLL',
    accessibility: { ariaRole: 'region', ariaLabel: 'Paginated attendance records table' },
  },
};

export function validateDashboardRegistryPermissions(): string[] {
  const validKeys = new Set<string>(Object.values(PermissionKey));
  const invalidEntries: string[] = [];

  for (const def of Object.values(DASHBOARD_REGISTRY)) {
    for (const cap of def.requiredCapabilities || []) {
      if (!validKeys.has(cap)) {
        invalidEntries.push(`DASHBOARD_REGISTRY.${def.key}.requiredCapabilities:${cap}`);
      }
    }
  }

  for (const widget of Object.values(PART3_WIDGET_REGISTRY)) {
    for (const perm of widget.requiredPermissions || []) {
      if (!validKeys.has(perm)) {
        invalidEntries.push(`PART3_WIDGET_REGISTRY.${widget.id}.requiredPermissions:${perm}`);
      }
    }
    for (const perm of widget.requiredAnyPermissions || []) {
      if (!validKeys.has(perm)) {
        invalidEntries.push(`PART3_WIDGET_REGISTRY.${widget.id}.requiredAnyPermissions:${perm}`);
      }
    }
  }

  return invalidEntries;
}

export function isWidgetAuthorizedForContext(
  widget: WidgetRegistryEntry,
  secCtx: UserWorkspaceSecurityContext,
  perspective: WidgetDashboardKey,
): boolean {
  const wsType = (secCtx.workspaceType || '').toUpperCase() as any;
  const isExternalClientOnly =
    isClientMemberType(secCtx.memberType) ||
    (!secCtx.membershipId && (secCtx.clientAccess || []).length > 0);
  const isScopedGuest =
    isScopedMemberType(secCtx.memberType) || Boolean(secCtx.guestAccess?.isGuest);

  if (isExternalClientOnly && perspective !== 'CLIENT_PORTAL') {
    return false;
  }

  if (!widget.supportedDashboards.includes(perspective)) {
    return false;
  }

  if (!widget.supportedWorkspaceTypes.includes(wsType) && !(isExternalClientOnly && widget.supportedWorkspaceTypes.includes('EXTERNAL_CLIENT'))) {
    return false;
  }

  // Guests and project collaborators cannot ever load internal management widgets even via tampered config
  if (isScopedGuest && !widget.supportedScopes.includes('SHARED_GUEST')) {
    return false;
  }

  // Client Portal only exposes CLIENT / CLIENT_PROJECTS compatible widgets
  if (perspective === 'CLIENT_PORTAL' && !widget.supportedScopes.includes('CLIENT_PROJECTS')) {
    return false;
  }

  // Personal workspaces never expose team/org/HR/client widgets
  if (wsType === 'PERSONAL' && !widget.supportedScopes.includes('PERSONAL')) {
    return false;
  }

  const enabledModSet = new Set((secCtx.enabledModules || []).map((m) => m.toLowerCase()));
  for (const mod of widget.requiredModules || []) {
    if (!enabledModSet.has(mod.toLowerCase())) return false;
    if (secCtx.memberModuleAccess && secCtx.memberModuleAccess[mod] === false) return false;
  }

  const permSet = new Set(secCtx.effectivePermissions || []);
  const hasBillingPrivilege =
    secCtx.isOwner || BILLING_DELEGATE_PERMISSIONS.some((perm) => permSet.has(perm));
  if (widget.ownerOrBillingOnly && !hasBillingPrivilege) {
    return false;
  }

  if (!secCtx.isOwner) {
    for (const rp of widget.requiredPermissions || []) {
      if (!permSet.has(rp)) return false;
    }
    if (widget.requiredAnyPermissions && widget.requiredAnyPermissions.length > 0) {
      if (!widget.requiredAnyPermissions.some((rp) => permSet.has(rp))) return false;
    }
  }

  // Command Center multi-employee operational widgets require manager/HR/admin scope, not OWN-only employee mode
  if (
    [
      'att_live_workforce_board',
      'att_realtime_activity_feed',
      'att_exception_inbox',
      'att_org_breakdown',
      'att_device_sync_health',
    ].includes(widget.id) ||
    (widget.id === 'att_command_kpis' && perspective !== 'ATTENDANCE_COMMAND_CENTER')
  ) {
    const mode = resolveAttendanceExperienceMode(secCtx);
    if (mode.isSelfServiceOnly) return false;
    if (widget.id === 'att_org_breakdown' && !secCtx.isOwner && !mode.canViewOrgBreakdown && mode.isSelfServiceOnly) {
      return false;
    }
    if (
      widget.id === 'att_device_sync_health' &&
      !secCtx.isOwner &&
      !mode.canManageDevices &&
      !mode.canManageSettings &&
      !mode.canViewPayrollReadiness
    ) {
      return false;
    }
  }

  return true;
}

export function resolveAuthorizedWidgetsForContext(
  secCtx: UserWorkspaceSecurityContext,
  perspective: WidgetDashboardKey,
): WidgetRegistryEntry[] {
  return Object.values(PART3_WIDGET_REGISTRY).filter((w) =>
    isWidgetAuthorizedForContext(w, secCtx, perspective),
  );
}

/**
 * Generates sensible role-based or capability-driven (Custom Role) default widget placements.
 */
export function buildDynamicDefaultLayoutForContext(
  secCtx: UserWorkspaceSecurityContext,
  perspective: WidgetDashboardKey,
): DashboardWidgetPlacement[] {
  const authorized = resolveAuthorizedWidgetsForContext(secCtx, perspective);
  const byId = new Map(authorized.map((w) => [w.id, w]));

  const attMode = resolveAttendanceExperienceMode(secCtx);
  const attCommandDefault: Array<{ widgetId: string; colSpan?: WidgetColSpan }> =
    attMode.isSelfServiceOnly
      ? [
          { widgetId: 'att_self_service_hero', colSpan: 12 },
          { widgetId: 'att_command_kpis', colSpan: 12 },
          { widgetId: 'att_analytics_suite', colSpan: 12 },
          { widgetId: 'att_records_table', colSpan: 12 },
        ]
      : attMode.experienceMode === 'EXECUTIVE'
        ? [
            { widgetId: 'att_command_kpis', colSpan: 12 },
            { widgetId: 'att_org_breakdown', colSpan: 6 },
            { widgetId: 'att_device_sync_health', colSpan: 6 },
            { widgetId: 'att_live_workforce_board', colSpan: 8 },
            { widgetId: 'att_realtime_activity_feed', colSpan: 4 },
            { widgetId: 'att_exception_inbox', colSpan: 12 },
            { widgetId: 'att_analytics_suite', colSpan: 12 },
            { widgetId: 'att_self_service_hero', colSpan: 12 },
            { widgetId: 'att_records_table', colSpan: 12 },
          ]
        : attMode.experienceMode === 'HR_ADMIN'
          ? [
              { widgetId: 'att_command_kpis', colSpan: 12 },
              { widgetId: 'att_live_workforce_board', colSpan: 8 },
              { widgetId: 'att_realtime_activity_feed', colSpan: 4 },
              { widgetId: 'att_exception_inbox', colSpan: 6 },
              { widgetId: 'att_device_sync_health', colSpan: 6 },
              { widgetId: 'att_org_breakdown', colSpan: 12 },
              { widgetId: 'att_analytics_suite', colSpan: 12 },
              { widgetId: 'att_records_table', colSpan: 12 },
              { widgetId: 'att_self_service_hero', colSpan: 12 },
            ]
          : [
              { widgetId: 'att_self_service_hero', colSpan: 12 },
              { widgetId: 'att_command_kpis', colSpan: 12 },
              { widgetId: 'att_live_workforce_board', colSpan: 8 },
              { widgetId: 'att_realtime_activity_feed', colSpan: 4 },
              { widgetId: 'att_exception_inbox', colSpan: 6 },
              { widgetId: 'att_org_breakdown', colSpan: 6 },
              { widgetId: 'att_analytics_suite', colSpan: 12 },
              { widgetId: 'att_records_table', colSpan: 12 },
            ];

  const desiredByPerspective: Record<WidgetDashboardKey, Array<{ widgetId: string; colSpan?: WidgetColSpan }>> = {
    OWNER_OVERVIEW: [
      { widgetId: 'workspace_kpis', colSpan: 12 },
      { widgetId: 'smart_action_center', colSpan: 12 },
      { widgetId: 'task_completion_trend', colSpan: 8 },
      { widgetId: 'status_distribution', colSpan: 4 },
      { widgetId: 'department_performance', colSpan: 6 },
      { widgetId: 'project_health_list', colSpan: 6 },
      { widgetId: 'team_workload_table', colSpan: 6 },
      { widgetId: 'approval_review_queue', colSpan: 6 },
      { widgetId: 'operations_health', colSpan: 6 },
      { widgetId: 'recent_activity', colSpan: 6 },
    ],
    ADMIN_OVERVIEW: [
      { widgetId: 'admin_governance_kpis', colSpan: 12 },
      { widgetId: 'smart_action_center', colSpan: 12 },
      { widgetId: 'task_completion_trend', colSpan: 8 },
      { widgetId: 'status_distribution', colSpan: 4 },
      { widgetId: 'department_performance', colSpan: 6 },
      { widgetId: 'approval_review_queue', colSpan: 6 },
      { widgetId: 'operations_health', colSpan: 6 },
      { widgetId: 'recent_activity', colSpan: 6 },
    ],
    MANAGER_OVERVIEW: [
      { widgetId: 'team_kpis', colSpan: 12 },
      { widgetId: 'smart_action_center', colSpan: 12 },
      { widgetId: 'team_task_queues', colSpan: 8 },
      { widgetId: 'my_attendance_card', colSpan: 4 },
      { widgetId: 'team_workload_table', colSpan: 6 },
      { widgetId: 'approval_review_queue', colSpan: 6 },
      { widgetId: 'task_completion_trend', colSpan: 8 },
      { widgetId: 'my_calendar_upcoming', colSpan: 4 },
    ],
    DEPARTMENT_HEAD_OVERVIEW: [
      { widgetId: 'team_kpis', colSpan: 12 },
      { widgetId: 'smart_action_center', colSpan: 12 },
      { widgetId: 'team_task_queues', colSpan: 8 },
      { widgetId: 'my_attendance_card', colSpan: 4 },
      { widgetId: 'team_workload_table', colSpan: 6 },
      { widgetId: 'approval_review_queue', colSpan: 6 },
      { widgetId: 'department_performance', colSpan: 6 },
      { widgetId: 'task_completion_trend', colSpan: 6 },
    ],
    PROJECT_MANAGER_OVERVIEW: [
      { widgetId: 'project_portfolio_kpis', colSpan: 12 },
      { widgetId: 'smart_action_center', colSpan: 12 },
      { widgetId: 'project_health_list', colSpan: 8 },
      { widgetId: 'project_health_donut', colSpan: 4 },
      { widgetId: 'upcoming_milestones', colSpan: 6 },
      { widgetId: 'project_department_contributions', colSpan: 6 },
      { widgetId: 'team_workload_table', colSpan: 6 },
      { widgetId: 'approval_review_queue', colSpan: 6 },
    ],
    HR_ATTENDANCE_OVERVIEW: [
      { widgetId: 'hr_attendance_kpis', colSpan: 12 },
      { widgetId: 'smart_action_center', colSpan: 12 },
      { widgetId: 'attendance_daily_trend', colSpan: 8 },
      { widgetId: 'pending_leave_requests', colSpan: 4 },
      { widgetId: 'employee_attendance_today', colSpan: 12 },
    ],
    MY_WORK: [
      { widgetId: 'personal_focus_kpis', colSpan: 12 },
      { widgetId: 'smart_action_center', colSpan: 12 },
      { widgetId: 'todays_focus', colSpan: 8 },
      { widgetId: 'my_time_tracker', colSpan: 4 },
      { widgetId: 'my_work_queues', colSpan: 8 },
      { widgetId: 'my_attendance_card', colSpan: 4 },
      { widgetId: 'my_checklists', colSpan: 6 },
      { widgetId: 'my_projects', colSpan: 6 },
    ],
    PERSONAL_OVERVIEW: [
      { widgetId: 'personal_focus_kpis', colSpan: 12 },
      { widgetId: 'smart_action_center', colSpan: 12 },
      { widgetId: 'todays_focus', colSpan: 8 },
      { widgetId: 'my_time_tracker', colSpan: 4 },
      { widgetId: 'my_work_queues', colSpan: 8 },
      { widgetId: 'personal_ideas_notes', colSpan: 4 },
      { widgetId: 'my_checklists', colSpan: 6 },
      { widgetId: 'project_health_list', colSpan: 6 },
    ],
    CLIENT_PORTAL: [
      { widgetId: 'smart_action_center', colSpan: 12 },
      { widgetId: 'client_portal_summary', colSpan: 12 },
    ],
    GUEST_WORKSPACE: [
      { widgetId: 'guest_shared_scope', colSpan: 12 },
    ],
    ATTENDANCE_COMMAND_CENTER: attCommandDefault,
  };

  const presetList = desiredByPerspective[perspective] || [];
  const placements: DashboardWidgetPlacement[] = [];
  const seen = new Set<string>();

  for (const item of presetList) {
    const def = byId.get(item.widgetId);
    if (!def) continue;
    seen.add(def.id);
    const colSpan = item.colSpan || def.defaultColSpan;
    placements.push({
      instanceId: `${def.id}__default`,
      widgetId: def.id,
      title: def.title,
      colSpan,
      size: COLSPAN_TO_WIDGET_SIZE[colSpan] || def.defaultSize,
      rowOrder: placements.length + 1,
      config: buildDefaultWidgetConfig(def),
    });
  }

  // Custom Roles / unexpected capability subsets: automatically fill from authorized widgets if preset yielded < 2 items
  if (placements.length < 2 && authorized.length > 0) {
    for (const def of authorized) {
      if (seen.has(def.id)) continue;
      seen.add(def.id);
      placements.push({
        instanceId: `${def.id}__default`,
        widgetId: def.id,
        title: def.title,
        colSpan: def.defaultColSpan,
        size: def.defaultSize,
        rowOrder: placements.length + 1,
        config: buildDefaultWidgetConfig(def),
      });
      if (placements.length >= 6) break;
    }
  }

  return placements;
}

export function buildDefaultWidgetConfig(def: WidgetRegistryEntry): Record<string, any> {
  const cfg: Record<string, any> = {};
  for (const f of def.configSchema?.fields || []) {
    cfg[f.key] = f.defaultValue;
  }
  return cfg;
}

/**
 * Sanitizes and validates a user's saved widget layout against live permissions & widget schemas.
 * Returns both valid reconciled widgets and any removed unauthorized widget IDs.
 */
export function reconcileSavedLayout(
  rawItems: any[],
  authorizedWidgets: WidgetRegistryEntry[],
): {
  widgets: DashboardWidgetPlacement[];
  removedWidgetIds: string[];
} {
  const byId = new Map(authorizedWidgets.map((w) => [w.id, w]));
  const usedIds = new Set<string>();
  const widgets: DashboardWidgetPlacement[] = [];
  const removedWidgetIds: string[] = [];

  for (const item of (rawItems || []).slice(0, 24)) {
    const widgetId = String(item?.widgetId || '').trim();
    const def = byId.get(widgetId);
    if (!def) {
      if (widgetId) removedWidgetIds.push(widgetId);
      continue;
    }
    if (!def.allowMultiple && usedIds.has(widgetId)) {
      continue;
    }
    usedIds.add(widgetId);

    const rawSpan = Number(item?.colSpan || WIDGET_SIZE_TO_COLSPAN[item?.size as WidgetSizePreset] || def.defaultColSpan);
    const validSpans: WidgetColSpan[] = [4, 6, 8, 12];
    const snapped = validSpans.reduce((best, cand) =>
      Math.abs(cand - rawSpan) < Math.abs(best - rawSpan) ? cand : best,
    def.defaultColSpan);
    const clampedSpan = Math.min(def.maxColSpan, Math.max(def.minColSpan, snapped)) as WidgetColSpan;

    // Sanitize widget config strictly against schema
    const cleanConfig = buildDefaultWidgetConfig(def);
    if (item?.config && typeof item.config === 'object') {
      for (const field of def.configSchema.fields) {
        const supplied = item.config[field.key];
        if (supplied === undefined) continue;
        if (field.type === 'number') {
          const num = Number(supplied);
          if (!Number.isNaN(num)) {
            const min = field.min ?? 1;
            const max = field.max ?? 100;
            cleanConfig[field.key] = Math.min(max, Math.max(min, Math.round(num)));
          }
        } else if (field.type === 'boolean') {
          cleanConfig[field.key] = Boolean(supplied);
        } else if (field.type === 'select') {
          const allowed = new Set((field.options || []).map((o) => o.value));
          if (allowed.has(String(supplied))) cleanConfig[field.key] = String(supplied);
        } else if (field.type === 'text') {
          cleanConfig[field.key] = String(supplied).slice(0, 80);
        }
      }
    }

    const customTitle =
      typeof item?.title === 'string' && item.title.trim().length > 0
        ? item.title.trim().slice(0, 60)
        : def.title;

    widgets.push({
      instanceId:
        typeof item?.instanceId === 'string' && item.instanceId.trim().length > 0
          ? item.instanceId.trim().slice(0, 64)
          : `${def.id}__${widgets.length + 1}`,
      widgetId: def.id,
      title: customTitle,
      colSpan: clampedSpan,
      size: COLSPAN_TO_WIDGET_SIZE[clampedSpan] || def.defaultSize,
      rowOrder: widgets.length + 1,
      config: cleanConfig,
    });
  }

  return { widgets, removedWidgetIds };
}
