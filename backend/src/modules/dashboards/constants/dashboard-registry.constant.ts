export type DashboardPerspectiveKey =
  | 'OWNER_OVERVIEW'
  | 'ADMIN_OVERVIEW'
  | 'MANAGER_OVERVIEW'
  | 'DEPARTMENT_HEAD_OVERVIEW'
  | 'PROJECT_MANAGER_OVERVIEW'
  | 'MY_WORK'
  | 'HR_ATTENDANCE_OVERVIEW'
  | 'CLIENT_PORTAL'
  | 'GUEST_WORKSPACE'
  | 'PERSONAL_OVERVIEW';

export type DashboardResourceScope =
  | 'WORKSPACE'
  | 'DEPARTMENT'
  | 'TEAM'
  | 'PROJECT'
  | 'OWN'
  | 'CLIENT_PROJECTS'
  | 'SHARED_GUEST'
  | 'PERSONAL';

export interface DashboardLayoutSlot {
  widgetId: string;
  colSpan: 4 | 6 | 8 | 12;
  rowOrder: number;
}

export interface DashboardDefinition {
  key: DashboardPerspectiveKey;
  label: string;
  shortLabel: string;
  description: string;
  route: string;
  moduleGroup: 'tasks' | 'attendance' | 'client' | 'personal' | 'guest';
  icon: string;
  priority: number;
  supportedWorkspaceTypes: Array<'PERSONAL' | 'TEAM' | 'ORGANIZATION' | 'BUSINESS' | 'EXTERNAL_CLIENT'>;
  requiredCapabilities: string[];
  requiredModules: string[];
  resourceScope: DashboardResourceScope;
  defaultLayout: DashboardLayoutSlot[];
  availableWidgets: string[];
  quickActions: string[];
  supportedFilters: string[];
}

export interface DashboardWidgetDescriptor {
  id: string;
  title: string;
  category: 'SUMMARY' | 'CHART' | 'LIST' | 'OPERATIONS' | 'PORTAL' | 'PERSONAL';
  defaultColSpan: 4 | 6 | 8 | 12;
  requiredPermissions?: string[];
  requiredModule?: string;
}

export const DASHBOARD_WIDGET_CATALOG: Record<string, DashboardWidgetDescriptor> = {
  workspace_kpis: { id: 'workspace_kpis', title: 'Workspace KPIs', category: 'SUMMARY', defaultColSpan: 12 },
  admin_governance_kpis: { id: 'admin_governance_kpis', title: 'Administration Governance', category: 'SUMMARY', defaultColSpan: 12 },
  team_kpis: { id: 'team_kpis', title: 'Team & Department KPIs', category: 'SUMMARY', defaultColSpan: 12 },
  project_portfolio_kpis: { id: 'project_portfolio_kpis', title: 'Project Portfolio Summary', category: 'SUMMARY', defaultColSpan: 12 },
  hr_attendance_kpis: { id: 'hr_attendance_kpis', title: 'Attendance Overview', category: 'SUMMARY', defaultColSpan: 12, requiredModule: 'attendance' },
  personal_focus_kpis: { id: 'personal_focus_kpis', title: 'Personal Focus KPIs', category: 'PERSONAL', defaultColSpan: 12 },
  task_completion_trend: { id: 'task_completion_trend', title: 'Task Completion Trends', category: 'CHART', defaultColSpan: 8 },
  status_distribution: { id: 'status_distribution', title: 'Task Status Distribution', category: 'CHART', defaultColSpan: 4 },
  priority_distribution: { id: 'priority_distribution', title: 'Priority Distribution', category: 'CHART', defaultColSpan: 4 },
  deadline_buckets: { id: 'deadline_buckets', title: 'Upcoming Deadlines', category: 'CHART', defaultColSpan: 4 },
  department_performance: { id: 'department_performance', title: 'Department Performance', category: 'OPERATIONS', defaultColSpan: 6, requiredModule: 'departments' },
  project_health_list: { id: 'project_health_list', title: 'Project Health & Progress', category: 'OPERATIONS', defaultColSpan: 6, requiredModule: 'projects' },
  team_workload_table: { id: 'team_workload_table', title: 'Team Workload Distribution', category: 'OPERATIONS', defaultColSpan: 6 },
  approval_review_queue: { id: 'approval_review_queue', title: 'Approvals & Proof Queue', category: 'LIST', defaultColSpan: 6, requiredModule: 'approvals' },
  operations_health: { id: 'operations_health', title: 'Automations, Billing & Integration Health', category: 'OPERATIONS', defaultColSpan: 6 },
  recent_activity: { id: 'recent_activity', title: 'Recent Activity', category: 'LIST', defaultColSpan: 6 },
  my_work_queues: { id: 'my_work_queues', title: 'My Work & Focus Queues', category: 'LIST', defaultColSpan: 8 },
  my_time_tracker: { id: 'my_time_tracker', title: 'My Time Tracker', category: 'LIST', defaultColSpan: 4, requiredModule: 'time_tracking' },
  my_checklists: { id: 'my_checklists', title: 'My Checklists & Proof', category: 'LIST', defaultColSpan: 6, requiredModule: 'checklists' },
  my_attendance_card: { id: 'my_attendance_card', title: 'My Attendance & Leave', category: 'OPERATIONS', defaultColSpan: 6, requiredModule: 'attendance' },
  personal_ideas_notes: { id: 'personal_ideas_notes', title: 'Personal Ideas', category: 'PERSONAL', defaultColSpan: 6, requiredModule: 'ideas' },
  client_portal_summary: { id: 'client_portal_summary', title: 'Shared Client Projects', category: 'PORTAL', defaultColSpan: 12 },
  guest_shared_scope: { id: 'guest_shared_scope', title: 'Shared Guest Workspace', category: 'PORTAL', defaultColSpan: 12 },
};

export const DASHBOARD_REGISTRY: Record<DashboardPerspectiveKey, DashboardDefinition> = {
  PERSONAL_OVERVIEW: {
    key: 'PERSONAL_OVERVIEW',
    label: 'Personal Overview',
    shortLabel: 'Personal',
    description: 'Private personal tasks, projects, ideas, checklists, time tracking, and focus schedule.',
    route: '/dashboard?view=PERSONAL_OVERVIEW',
    moduleGroup: 'personal',
    icon: 'User',
    priority: 100,
    supportedWorkspaceTypes: ['PERSONAL'],
    requiredCapabilities: [],
    requiredModules: ['tasks'],
    resourceScope: 'PERSONAL',
    defaultLayout: [
      { widgetId: 'personal_focus_kpis', colSpan: 12, rowOrder: 1 },
      { widgetId: 'my_work_queues', colSpan: 8, rowOrder: 2 },
      { widgetId: 'my_time_tracker', colSpan: 4, rowOrder: 2 },
      { widgetId: 'personal_ideas_notes', colSpan: 6, rowOrder: 3 },
      { widgetId: 'project_health_list', colSpan: 6, rowOrder: 3 },
    ],
    availableWidgets: ['personal_focus_kpis', 'my_work_queues', 'my_time_tracker', 'my_checklists', 'personal_ideas_notes', 'project_health_list', 'task_completion_trend'],
    quickActions: ['create_task', 'add_idea', 'create_project', 'open_calendar', 'view_reports'],
    supportedFilters: ['dateRange', 'projectId', 'status', 'priority'],
  },
  OWNER_OVERVIEW: {
    key: 'OWNER_OVERVIEW',
    label: 'Business Overview',
    shortLabel: 'Owner',
    description: 'Organization-wide tasks, projects, members, approvals, billing, and operational health.',
    route: '/dashboard?view=OWNER_OVERVIEW',
    moduleGroup: 'tasks',
    icon: 'Crown',
    priority: 95,
    supportedWorkspaceTypes: ['ORGANIZATION', 'BUSINESS', 'TEAM'],
    requiredCapabilities: ['workspace.owner'],
    requiredModules: [],
    resourceScope: 'WORKSPACE',
    defaultLayout: [
      { widgetId: 'workspace_kpis', colSpan: 12, rowOrder: 1 },
      { widgetId: 'task_completion_trend', colSpan: 8, rowOrder: 2 },
      { widgetId: 'status_distribution', colSpan: 4, rowOrder: 2 },
      { widgetId: 'department_performance', colSpan: 6, rowOrder: 3 },
      { widgetId: 'project_health_list', colSpan: 6, rowOrder: 3 },
      { widgetId: 'operations_health', colSpan: 6, rowOrder: 4 },
      { widgetId: 'recent_activity', colSpan: 6, rowOrder: 4 },
    ],
    availableWidgets: ['workspace_kpis', 'task_completion_trend', 'status_distribution', 'priority_distribution', 'deadline_buckets', 'department_performance', 'project_health_list', 'team_workload_table', 'approval_review_queue', 'operations_health', 'recent_activity'],
    quickActions: ['create_task', 'create_project', 'invite_people', 'create_department', 'add_client', 'generate_report', 'view_approvals', 'manage_workspace', 'manage_billing'],
    supportedFilters: ['dateRange', 'departmentId', 'projectId', 'status', 'priority'],
  },
  ADMIN_OVERVIEW: {
    key: 'ADMIN_OVERVIEW',
    label: 'Administration Overview',
    shortLabel: 'Admin',
    description: 'Workspace governance, invitations, member provisioning, automations, and integration health.',
    route: '/dashboard?view=ADMIN_OVERVIEW',
    moduleGroup: 'tasks',
    icon: 'ShieldCheck',
    priority: 90,
    supportedWorkspaceTypes: ['ORGANIZATION', 'BUSINESS', 'TEAM'],
    requiredCapabilities: ['workspace.settings.update', 'workspace.members.manage_roles', 'roles.manage', 'workspace.update'],
    requiredModules: [],
    resourceScope: 'WORKSPACE',
    defaultLayout: [
      { widgetId: 'admin_governance_kpis', colSpan: 12, rowOrder: 1 },
      { widgetId: 'task_completion_trend', colSpan: 8, rowOrder: 2 },
      { widgetId: 'status_distribution', colSpan: 4, rowOrder: 2 },
      { widgetId: 'department_performance', colSpan: 6, rowOrder: 3 },
      { widgetId: 'operations_health', colSpan: 6, rowOrder: 3 },
      { widgetId: 'recent_activity', colSpan: 12, rowOrder: 4 },
    ],
    availableWidgets: ['admin_governance_kpis', 'task_completion_trend', 'status_distribution', 'department_performance', 'project_health_list', 'approval_review_queue', 'operations_health', 'recent_activity'],
    quickActions: ['invite_people', 'manage_members', 'manage_departments', 'manage_roles', 'view_approvals', 'manage_projects', 'generate_report', 'manage_workspace'],
    supportedFilters: ['dateRange', 'departmentId', 'projectId', 'status', 'priority'],
  },
  DEPARTMENT_HEAD_OVERVIEW: {
    key: 'DEPARTMENT_HEAD_OVERVIEW',
    label: 'My Department',
    shortLabel: 'Department',
    description: 'Authorized department workload, KPIs, bottlenecks, approvals, and member deliverables.',
    route: '/dashboard?view=DEPARTMENT_HEAD_OVERVIEW',
    moduleGroup: 'tasks',
    icon: 'Building2',
    priority: 80,
    supportedWorkspaceTypes: ['ORGANIZATION', 'BUSINESS', 'TEAM'],
    requiredCapabilities: ['departments.view_reports', 'departments.manage_members', 'departments.update'],
    requiredModules: ['departments'],
    resourceScope: 'DEPARTMENT',
    defaultLayout: [
      { widgetId: 'team_kpis', colSpan: 12, rowOrder: 1 },
      { widgetId: 'team_workload_table', colSpan: 6, rowOrder: 2 },
      { widgetId: 'approval_review_queue', colSpan: 6, rowOrder: 2 },
      { widgetId: 'department_performance', colSpan: 6, rowOrder: 3 },
      { widgetId: 'task_completion_trend', colSpan: 6, rowOrder: 3 },
    ],
    availableWidgets: ['team_kpis', 'team_workload_table', 'approval_review_queue', 'department_performance', 'task_completion_trend', 'my_attendance_card'],
    quickActions: ['create_task', 'view_workload', 'view_approvals', 'generate_report'],
    supportedFilters: ['dateRange', 'departmentId', 'projectId', 'status', 'priority'],
  },
  MANAGER_OVERVIEW: {
    key: 'MANAGER_OVERVIEW',
    label: 'My Team',
    shortLabel: 'Team',
    description: 'Direct reports, delegated tasks, team capacity, checklist proof reviews, and approvals.',
    route: '/dashboard?view=MANAGER_OVERVIEW',
    moduleGroup: 'tasks',
    icon: 'Users',
    priority: 75,
    supportedWorkspaceTypes: ['ORGANIZATION', 'BUSINESS', 'TEAM'],
    requiredCapabilities: ['employees.view', 'task.read'],
    requiredModules: ['tasks'],
    resourceScope: 'TEAM',
    defaultLayout: [
      { widgetId: 'team_kpis', colSpan: 12, rowOrder: 1 },
      { widgetId: 'team_workload_table', colSpan: 6, rowOrder: 2 },
      { widgetId: 'approval_review_queue', colSpan: 6, rowOrder: 2 },
      { widgetId: 'task_completion_trend', colSpan: 8, rowOrder: 3 },
      { widgetId: 'deadline_buckets', colSpan: 4, rowOrder: 3 },
    ],
    availableWidgets: ['team_kpis', 'team_workload_table', 'approval_review_queue', 'task_completion_trend', 'deadline_buckets', 'my_attendance_card'],
    quickActions: ['create_task', 'view_workload', 'view_approvals', 'view_checklists', 'generate_report'],
    supportedFilters: ['dateRange', 'projectId', 'status', 'priority'],
  },
  PROJECT_MANAGER_OVERVIEW: {
    key: 'PROJECT_MANAGER_OVERVIEW',
    label: 'My Projects',
    shortLabel: 'Projects',
    description: 'Managed project timelines, project health, milestones, deliverables, and time tracking.',
    route: '/dashboard?view=PROJECT_MANAGER_OVERVIEW',
    moduleGroup: 'tasks',
    icon: 'FolderKanban',
    priority: 70,
    supportedWorkspaceTypes: ['ORGANIZATION', 'BUSINESS', 'TEAM'],
    requiredCapabilities: ['project.create', 'project.manage_members'],
    requiredModules: ['projects'],
    resourceScope: 'PROJECT',
    defaultLayout: [
      { widgetId: 'project_portfolio_kpis', colSpan: 12, rowOrder: 1 },
      { widgetId: 'project_health_list', colSpan: 8, rowOrder: 2 },
      { widgetId: 'status_distribution', colSpan: 4, rowOrder: 2 },
      { widgetId: 'team_workload_table', colSpan: 6, rowOrder: 3 },
      { widgetId: 'approval_review_queue', colSpan: 6, rowOrder: 3 },
    ],
    availableWidgets: ['project_portfolio_kpis', 'project_health_list', 'status_distribution', 'team_workload_table', 'approval_review_queue', 'task_completion_trend'],
    quickActions: ['create_task', 'create_project', 'view_approvals', 'generate_report'],
    supportedFilters: ['dateRange', 'projectId', 'status', 'priority'],
  },
  HR_ATTENDANCE_OVERVIEW: {
    key: 'HR_ATTENDANCE_OVERVIEW',
    label: 'Attendance Overview',
    shortLabel: 'HR & Attendance',
    description: 'Attendance records, leave approvals, shifts, exceptions, and HR analytics.',
    route: '/attendance',
    moduleGroup: 'attendance',
    icon: 'Clock',
    priority: 65,
    supportedWorkspaceTypes: ['ORGANIZATION', 'BUSINESS', 'TEAM'],
    requiredCapabilities: ['attendance.manage', 'leave.approve', 'attendance.reports.view', 'hr.manage'],
    requiredModules: ['attendance'],
    resourceScope: 'WORKSPACE',
    defaultLayout: [
      { widgetId: 'hr_attendance_kpis', colSpan: 12, rowOrder: 1 },
      { widgetId: 'my_attendance_card', colSpan: 6, rowOrder: 2 },
      { widgetId: 'recent_activity', colSpan: 6, rowOrder: 2 },
    ],
    availableWidgets: ['hr_attendance_kpis', 'my_attendance_card', 'department_performance'],
    quickActions: ['open_attendance', 'review_leave', 'generate_hr_report', 'open_employees'],
    supportedFilters: ['dateRange', 'departmentId'],
  },
  MY_WORK: {
    key: 'MY_WORK',
    label: 'My Work',
    shortLabel: 'My Work',
    description: 'Assigned tasks, daily focus priorities, checklists, timer, attendance, and personal performance.',
    route: '/dashboard?view=MY_WORK',
    moduleGroup: 'tasks',
    icon: 'CheckSquare',
    priority: 50,
    supportedWorkspaceTypes: ['ORGANIZATION', 'BUSINESS', 'TEAM'],
    requiredCapabilities: [],
    requiredModules: ['tasks'],
    resourceScope: 'OWN',
    defaultLayout: [
      { widgetId: 'personal_focus_kpis', colSpan: 12, rowOrder: 1 },
      { widgetId: 'my_work_queues', colSpan: 8, rowOrder: 2 },
      { widgetId: 'my_time_tracker', colSpan: 4, rowOrder: 2 },
      { widgetId: 'my_checklists', colSpan: 6, rowOrder: 3 },
      { widgetId: 'my_attendance_card', colSpan: 6, rowOrder: 3 },
    ],
    availableWidgets: ['personal_focus_kpis', 'my_work_queues', 'my_time_tracker', 'my_checklists', 'my_attendance_card', 'project_health_list', 'task_completion_trend'],
    quickActions: ['create_task', 'open_my_tasks', 'open_checklists', 'add_idea', 'open_calendar', 'request_leave', 'check_in_out', 'view_projects'],
    supportedFilters: ['dateRange', 'projectId', 'status', 'priority'],
  },
  CLIENT_PORTAL: {
    key: 'CLIENT_PORTAL',
    label: 'Client Portal',
    shortLabel: 'Client Portal',
    description: 'Shared client projects, milestones, deliverables, feedback, and approvals.',
    route: '/client-portal',
    moduleGroup: 'client',
    icon: 'Globe',
    priority: 40,
    supportedWorkspaceTypes: ['EXTERNAL_CLIENT', 'ORGANIZATION', 'BUSINESS', 'TEAM'],
    requiredCapabilities: [],
    requiredModules: [],
    resourceScope: 'CLIENT_PROJECTS',
    defaultLayout: [
      { widgetId: 'client_portal_summary', colSpan: 12, rowOrder: 1 },
    ],
    availableWidgets: ['client_portal_summary'],
    quickActions: ['open_client_portal'],
    supportedFilters: ['projectId'],
  },
  GUEST_WORKSPACE: {
    key: 'GUEST_WORKSPACE',
    label: 'Shared Workspace',
    shortLabel: 'Guest View',
    description: 'Explicitly shared projects, tasks, milestones, and documents for temporary collaboration.',
    route: '/dashboard?view=GUEST_WORKSPACE',
    moduleGroup: 'guest',
    icon: 'Eye',
    priority: 30,
    supportedWorkspaceTypes: ['ORGANIZATION', 'BUSINESS', 'TEAM'],
    requiredCapabilities: [],
    requiredModules: [],
    resourceScope: 'SHARED_GUEST',
    defaultLayout: [
      { widgetId: 'guest_shared_scope', colSpan: 12, rowOrder: 1 },
    ],
    availableWidgets: ['guest_shared_scope'],
    quickActions: [],
    supportedFilters: ['projectId'],
  },
};

export interface DashboardResolutionInput {
  workspaceId: string;
  workspaceType: string;
  isOwner: boolean;
  isExternalClientOnly?: boolean;
  membershipStatus: string;
  memberType?: string;
  roleKey?: string | null;
  enabledModules: string[];
  memberModuleAccess?: Record<string, boolean>;
  effectivePermissions: string[];
  permissionScopes?: Record<string, string>;
  departmentIds?: string[];
  managedDepartmentIds?: string[];
  managedTeamScope?: string[];
  projectAccess?: Array<{ projectId: string; role: string }>;
  clientAccess?: Array<{ projectId: string; clientId: string }>;
}

export interface ResolvedDashboardContext {
  workspaceId: string;
  eligibleDashboards: DashboardDefinition[];
  defaultDashboard: DashboardPerspectiveKey;
  activeDashboard: DashboardPerspectiveKey;
  preferredDashboard: DashboardPerspectiveKey | null;
  redirectPath: string;
}

export function resolveDashboardsForContext(
  ctx: DashboardResolutionInput,
  savedPreferredDashboard?: string | null,
): ResolvedDashboardContext {
  const permSet = new Set(ctx.effectivePermissions || []);
  const modSet = new Set((ctx.enabledModules || []).map((m) => m.toLowerCase()));
  const scopes = ctx.permissionScopes || {};

  const isModAvailable = (mod: string): boolean => {
    if (!modSet.has(mod.toLowerCase())) return false;
    if (ctx.memberModuleAccess && ctx.memberModuleAccess[mod] === false) return false;
    return true;
  };
  const hasAny = (keys: string[]) => ctx.isOwner || keys.some((k) => permSet.has(k));

  const wsType = (ctx.workspaceType || '').toUpperCase();
  const memberType = (ctx.memberType || '').toUpperCase();
  const roleKey = (ctx.roleKey || '').toUpperCase();

  const eligibleKeys: DashboardPerspectiveKey[] = [];

  if (ctx.isExternalClientOnly) {
    eligibleKeys.push('CLIENT_PORTAL');
  } else if (wsType === 'PERSONAL') {
    if (ctx.isOwner) {
      eligibleKeys.push('PERSONAL_OVERVIEW');
    }
  } else if (memberType === 'GUEST' || roleKey === 'GUEST') {
    eligibleKeys.push('GUEST_WORKSPACE');
  } else if (ctx.membershipStatus === 'ACTIVE' || ctx.isOwner) {
    if (ctx.isOwner) {
      eligibleKeys.push('OWNER_OVERVIEW');
    } else if (
      hasAny(['workspace.settings.update', 'workspace.members.manage_roles', 'roles.manage', 'workspace.update'])
    ) {
      eligibleKeys.push('ADMIN_OVERVIEW');
    }

    const managedDepts = ctx.managedDepartmentIds || [];
    if (
      isModAvailable('departments') &&
      (managedDepts.length > 0 ||
        hasAny(['departments.view_reports', 'departments.manage_members', 'departments.update']))
    ) {
      eligibleKeys.push('DEPARTMENT_HEAD_OVERVIEW');
    }

    const managedTeam = ctx.managedTeamScope || [];
    const taskScope = scopes['task.read'] || '';
    if (
      managedTeam.length > 0 ||
      roleKey === 'MANAGER' ||
      (permSet.has('employees.view') && ['TEAM', 'DEPARTMENT', 'ALL'].includes(taskScope))
    ) {
      eligibleKeys.push('MANAGER_OVERVIEW');
    }

    const managedProjects = (ctx.projectAccess || []).filter((p) =>
      ['OWNER', 'MANAGER', 'PROJECT_MANAGER'].includes((p.role || '').toUpperCase()),
    );
    if (
      isModAvailable('projects') &&
      (managedProjects.length > 0 || hasAny(['project.create', 'project.manage_members']))
    ) {
      eligibleKeys.push('PROJECT_MANAGER_OVERVIEW');
    }

    if (
      isModAvailable('attendance') &&
      hasAny(['attendance.manage', 'leave.approve', 'attendance.reports.view', 'hr.manage'])
    ) {
      eligibleKeys.push('HR_ATTENDANCE_OVERVIEW');
    }

    eligibleKeys.push('MY_WORK');

    if ((ctx.clientAccess || []).length > 0) {
      eligibleKeys.push('CLIENT_PORTAL');
    }
  }

  const uniqueKeys = Array.from(new Set(eligibleKeys));
  const eligibleDashboards = uniqueKeys.map((k) => DASHBOARD_REGISTRY[k]);

  let defaultDashboard: DashboardPerspectiveKey = 'MY_WORK';
  if (ctx.isExternalClientOnly) {
    defaultDashboard = 'CLIENT_PORTAL';
  } else if (wsType === 'PERSONAL') {
    defaultDashboard = 'PERSONAL_OVERVIEW';
  } else if (memberType === 'GUEST' || roleKey === 'GUEST') {
    defaultDashboard = 'GUEST_WORKSPACE';
  } else if (uniqueKeys.includes('OWNER_OVERVIEW')) {
    defaultDashboard = 'OWNER_OVERVIEW';
  } else if (uniqueKeys.includes('ADMIN_OVERVIEW')) {
    defaultDashboard = 'ADMIN_OVERVIEW';
  } else if (roleKey === 'MANAGER' && uniqueKeys.includes('MANAGER_OVERVIEW')) {
    // Managers also hold department permissions; their own dashboard still comes first
    defaultDashboard = 'MANAGER_OVERVIEW';
  } else if (roleKey === 'HR_MANAGER' && uniqueKeys.includes('HR_ATTENDANCE_OVERVIEW')) {
    defaultDashboard = 'HR_ATTENDANCE_OVERVIEW';
  } else if (roleKey === 'PROJECT_MANAGER' && uniqueKeys.includes('PROJECT_MANAGER_OVERVIEW')) {
    defaultDashboard = 'PROJECT_MANAGER_OVERVIEW';
  } else if (uniqueKeys.includes('DEPARTMENT_HEAD_OVERVIEW')) {
    defaultDashboard = 'DEPARTMENT_HEAD_OVERVIEW';
  } else if (uniqueKeys.includes('MANAGER_OVERVIEW')) {
    defaultDashboard = 'MANAGER_OVERVIEW';
  } else if (
    uniqueKeys.includes('HR_ATTENDANCE_OVERVIEW') &&
    !hasAny(['project.create', 'task.create'])
  ) {
    defaultDashboard = 'HR_ATTENDANCE_OVERVIEW';
  } else if (uniqueKeys.includes('PROJECT_MANAGER_OVERVIEW')) {
    defaultDashboard = 'PROJECT_MANAGER_OVERVIEW';
  } else if (uniqueKeys.length > 0) {
    defaultDashboard = uniqueKeys[0];
  }

  const normalizedPref = savedPreferredDashboard
    ? (savedPreferredDashboard.toUpperCase() as DashboardPerspectiveKey)
    : null;
  const preferredIsValid = Boolean(normalizedPref && uniqueKeys.includes(normalizedPref));
  const activeDashboard = preferredIsValid ? (normalizedPref as DashboardPerspectiveKey) : defaultDashboard;
  const redirectPath = DASHBOARD_REGISTRY[activeDashboard]?.route || '/dashboard';

  return {
    workspaceId: ctx.workspaceId,
    eligibleDashboards,
    defaultDashboard,
    activeDashboard,
    preferredDashboard: preferredIsValid ? normalizedPref : null,
    redirectPath,
  };
}
