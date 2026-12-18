export type WorkspaceModuleKey =
  | 'tasks'
  | 'projects'
  | 'ideas'
  | 'employees'
  | 'departments'
  | 'clients'
  | 'templates'
  | 'checklists'
  | 'attendance'
  | 'leave'
  | 'hrms'
  | 'approvals'
  | 'automation'
  | 'reports'
  | 'activity'
  | 'time_tracking'
  | 'calendar'
  | 'integrations'
  | 'billing'
  | 'records'
  | 'inventory';

export interface WorkspaceModuleMeta {
  key: WorkspaceModuleKey;
  label: string;
  description: string;
  organizationalOnly?: boolean;
  optInByDefault?: boolean;
  dependsOn?: WorkspaceModuleKey[];
}

export const WORKSPACE_MODULE_CATALOG: WorkspaceModuleMeta[] = [
  { key: 'tasks', label: 'Tasks & My Work', description: 'Personal and workspace task lists, boards, and priorities' },
  { key: 'projects', label: 'Projects & Milestones', description: 'Project tracking, folders, progress, and deliverables' },
  { key: 'ideas', label: 'Ideas Backlog', description: 'Capture brainstormed concepts and convert ideas to tasks' },
  { key: 'checklists', label: 'Checklists', description: 'Task checklist items, templates, and proof verification' },
  { key: 'templates', label: 'Templates', description: 'Reusable task and project blueprints' },
  { key: 'calendar', label: 'Calendar & Deadlines', description: 'Monthly/weekly calendar across due tasks and milestones' },
  { key: 'time_tracking', label: 'Time Tracking', description: 'Task stopwatch timers, manual logs, and billable estimates' },
  { key: 'reports', label: 'Reports & Analytics', description: 'Executive insights, performance, and scheduled exports' },
  { key: 'activity', label: 'Activity Feed', description: 'Live workspace audit stream and timeline diffs' },
  { key: 'departments', label: 'Departments', description: 'Organizational functional teams and heads', organizationalOnly: true },
  { key: 'employees', label: 'Employees Directory', description: 'Internal workforce roster shared across modules', organizationalOnly: true },
  { key: 'clients', label: 'Client Management', description: 'External clients and isolated Client Portal delivery', organizationalOnly: true },
  { key: 'approvals', label: 'Approvals & Workflows', description: 'Multi-stage sign-offs for tasks, projects, and HR', organizationalOnly: true },
  { key: 'automation', label: 'Automations', description: 'Trigger-action workflow automation rules', organizationalOnly: true },
  { key: 'attendance', label: 'Attendance & Devices', description: 'Clock-in/out logs, punches, and biometric devices', organizationalOnly: true },
  { key: 'leave', label: 'Leave Management', description: 'Employee leave requests, balances, and policies', organizationalOnly: true },
  { key: 'hrms', label: 'HRMS', description: 'Centralized employee records, org structure, org chart, and employee documents', organizationalOnly: true },
  { key: 'integrations', label: 'Integrations', description: 'WhatsApp, Email, Google Calendar, and webhooks', organizationalOnly: true },
  { key: 'billing', label: 'Billing & Plan', description: 'Subscription seats, storage limits, wallet, and invoices', organizationalOnly: true },
  {
    key: 'records',
    label: 'Records Database',
    description: 'Configurable business records, dynamic custom fields, relationships, and bulk import/export',
    optInByDefault: true,
  },
  {
    key: 'inventory',
    label: 'Inventory Master Data',
    description: 'Items, variants, categories, units of measure, and warehouse hierarchy (requires Records)',
    organizationalOnly: true,
    optInByDefault: true,
    dependsOn: ['records'],
  },
];

export const OPT_IN_WORKSPACE_MODULES = new Set<string>(
  WORKSPACE_MODULE_CATALOG.filter((m) => m.optInByDefault).map((m) => m.key),
);

export const DEFAULT_ACTIVE_WORKSPACE_MODULES: WorkspaceModuleKey[] =
  WORKSPACE_MODULE_CATALOG.filter((m) => !m.optInByDefault).map((m) => m.key);

export const PERSONAL_DEFAULT_MODULES: WorkspaceModuleKey[] = [
  'tasks',
  'projects',
  'ideas',
  'checklists',
  'templates',
  'calendar',
  'time_tracking',
  'reports',
  'activity',
];

export const ORGANIZATIONAL_ONLY_MODULES = new Set<string>(
  WORKSPACE_MODULE_CATALOG.filter((m) => m.organizationalOnly).map((m) => m.key),
);

export const ROUTE_TO_MODULE: Array<{ prefix: string; module: WorkspaceModuleKey }> = [
  { prefix: '/hrms', module: 'hrms' },
  { prefix: '/attendance/employees', module: 'employees' },
  { prefix: '/attendance/leave', module: 'leave' },
  { prefix: '/leave', module: 'leave' },
  { prefix: '/attendance', module: 'attendance' },
  { prefix: '/people', module: 'employees' },
  { prefix: '/members', module: 'employees' },
  { prefix: '/departments', module: 'departments' },
  { prefix: '/clients', module: 'clients' },
  { prefix: '/approvals', module: 'approvals' },
  { prefix: '/automations', module: 'automation' },
  { prefix: '/reports', module: 'reports' },
  { prefix: '/activity', module: 'activity' },
  { prefix: '/ideas', module: 'ideas' },
  { prefix: '/calendar', module: 'calendar' },
  { prefix: '/templates', module: 'templates' },
  { prefix: '/checklists', module: 'checklists' },
  { prefix: '/projects', module: 'projects' },
  { prefix: '/my-tasks', module: 'tasks' },
  { prefix: '/today', module: 'tasks' },
  { prefix: '/upcoming', module: 'tasks' },
  { prefix: '/overdue', module: 'tasks' },
  { prefix: '/inbox', module: 'tasks' },
  { prefix: '/archive', module: 'tasks' },
  { prefix: '/trash', module: 'tasks' },
  { prefix: '/settings/tasks', module: 'tasks' },
  { prefix: '/records', module: 'records' },
  { prefix: '/inventory', module: 'inventory' },
  { prefix: '/tasks', module: 'tasks' },
  { prefix: '/integrations', module: 'integrations' },
];

export function isWorkspaceModuleVisible(params: {
  moduleKey: WorkspaceModuleKey;
  workspaceType?: string | null;
  enabledModules?: string[] | null;
  memberModuleAccess?: Record<string, boolean> | null;
  isOwner?: boolean;
}): boolean {
  const { moduleKey, workspaceType, enabledModules, memberModuleAccess, isOwner } = params;
  const isPersonal = (workspaceType || '').toUpperCase() === 'PERSONAL';

  if (isPersonal && ORGANIZATIONAL_ONLY_MODULES.has(moduleKey)) {
    return false;
  }

  if (OPT_IN_WORKSPACE_MODULES.has(moduleKey)) {
    if (!Array.isArray(enabledModules) || !enabledModules.includes(moduleKey)) {
      return false;
    }
    const meta = WORKSPACE_MODULE_CATALOG.find((m) => m.key === moduleKey);
    if (meta?.dependsOn?.some((dep) => !enabledModules.includes(dep))) {
      return false;
    }
  } else if (Array.isArray(enabledModules) && !enabledModules.includes(moduleKey)) {
    return false;
  }

  if (!isOwner && memberModuleAccess && memberModuleAccess[moduleKey] === false) {
    return false;
  }

  return true;
}

/**
 * Module visibility for the signed-in person's current context (P1-7). Fails closed: while the
 * active workspace is unknown (hydrating, switching, revoked, or none at all) no workspace module
 * is visible, so navigation and data requests never run ahead of a confirmed membership.
 * Account-level pages (/account, /invitations, /onboarding) do not depend on modules.
 */
export function isModuleVisibleInContext(params: {
  moduleKey: WorkspaceModuleKey;
  isExternalClientOnly: boolean;
  workspace: {
    type?: string | null;
    enabledModules?: string[] | null;
    memberModuleAccess?: Record<string, boolean> | null;
    isOwner?: boolean;
  } | null;
}): boolean {
  if (params.isExternalClientOnly || !params.workspace) return false;
  return isWorkspaceModuleVisible({
    moduleKey: params.moduleKey,
    workspaceType: params.workspace.type,
    enabledModules: params.workspace.enabledModules,
    memberModuleAccess: params.workspace.memberModuleAccess,
    isOwner: params.workspace.isOwner,
  });
}

export function getRequiredModuleForRoute(pathname?: string | null): WorkspaceModuleKey | null {
  if (!pathname) return null;
  for (const r of ROUTE_TO_MODULE) {
    if (pathname === r.prefix || pathname.startsWith(`${r.prefix}/`)) {
      return r.module;
    }
  }
  return null;
}

export function resolveWorkspaceTypeLabel(type?: string | null): 'Personal' | 'Team' | 'Business' {
  const upper = (type || 'TEAM').toUpperCase();
  if (upper === 'PERSONAL') return 'Personal';
  if (upper === 'ORGANIZATION' || upper === 'BUSINESS') return 'Business';
  return 'Team';
}
