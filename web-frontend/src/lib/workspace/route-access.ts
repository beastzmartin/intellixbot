/**
 * Canonical route access rules covering workspace permissions, enabled modules,
 * personal/guest restrictions, and external client isolation. The server
 * enforces identical authorization; this keeps protected routes and nested
 * sub-pages from mounting or fetching unauthorized data on direct links or
 * workspace switches.
 */
export interface RouteAccessRule {
  prefix: string;
  permission: string;
  section: string;
  requiredAllPermissions?: string[];
  orPermission?: string;
  orPermissions?: string[];
  requiredModule?: string;
  excludeInPersonal?: boolean;
  excludeForGuest?: boolean;
}

const ROUTE_PERMISSIONS: RouteAccessRule[] = [
  // Specific nested routes first (longest-prefix specificity)
  { prefix: '/attendance/calendar', permission: 'attendance.view', requiredModule: 'attendance', excludeInPersonal: true, excludeForGuest: true, section: 'Attendance Calendar & Matrix' },
  { prefix: '/attendance/field', permission: 'attendance.view', requiredModule: 'attendance', excludeInPersonal: true, excludeForGuest: true, section: 'Field Workforce & Locations' },
  { prefix: '/attendance/operations', permission: 'attendance.view', requiredModule: 'attendance', excludeInPersonal: true, excludeForGuest: true, section: 'Attendance Operations & Approval Center' },
  { prefix: '/attendance/leave', permission: 'leave.view', requiredModule: 'leave', excludeInPersonal: true, excludeForGuest: true, section: 'Leave Management' },
  { prefix: '/attendance/devices', permission: 'attendance.devices.manage', orPermissions: ['attendance.manage'], requiredModule: 'attendance', excludeInPersonal: true, excludeForGuest: true, section: 'Attendance Devices' },
  { prefix: '/attendance/settings', permission: 'attendance.settings.manage', orPermissions: ['attendance.manage'], requiredModule: 'attendance', excludeInPersonal: true, excludeForGuest: true, section: 'Attendance Settings' },
  { prefix: '/attendance/employees', permission: 'employees.view', requiredModule: 'employees', excludeInPersonal: true, excludeForGuest: true, section: 'Employees' },
  { prefix: '/attendance/reports', permission: 'reports.view', orPermission: 'attendance.view', requiredModule: 'attendance', excludeInPersonal: true, excludeForGuest: true, section: 'HR Reports' },
  { prefix: '/attendance', permission: 'attendance.view', requiredModule: 'attendance', excludeInPersonal: true, excludeForGuest: true, section: 'Attendance' },
  { prefix: '/leave', permission: 'leave.view', requiredModule: 'leave', excludeInPersonal: true, excludeForGuest: true, section: 'Leave Management' },
  { prefix: '/hrms/me', permission: 'hrms.view', requiredModule: 'hrms', excludeInPersonal: true, excludeForGuest: true, section: 'My HR Portal' },
  { prefix: '/hrms/team', permission: 'hrms.leave.approve', orPermissions: ['hrms.workforce.approve', 'hrms.expenses.approve'], requiredModule: 'hrms', excludeInPersonal: true, excludeForGuest: true, section: 'Manager Hub' },
  { prefix: '/hrms/analytics', permission: 'hrms.analytics.view', requiredModule: 'hrms', excludeInPersonal: true, excludeForGuest: true, section: 'HR Analytics' },
  { prefix: '/hrms/payroll/settings', permission: 'hrms.payroll.settings', orPermissions: ['hrms.payroll.approve'], requiredModule: 'hrms', excludeInPersonal: true, excludeForGuest: true, section: 'Payroll Settings' },
  { prefix: '/hrms/payroll/structures', permission: 'hrms.compensation.view', orPermissions: ['hrms.compensation.manage', 'hrms.payroll.prepare'], requiredModule: 'hrms', excludeInPersonal: true, excludeForGuest: true, section: 'Salary Structures' },
  { prefix: '/hrms/payroll/compensation', permission: 'hrms.compensation.view', orPermissions: ['hrms.compensation.manage'], requiredModule: 'hrms', excludeInPersonal: true, excludeForGuest: true, section: 'Employee Compensation' },
  { prefix: '/hrms/payroll/runs', permission: 'hrms.payroll.view', orPermissions: ['hrms.payroll.prepare', 'hrms.payroll.approve', 'hrms.payroll.disburse'], requiredModule: 'hrms', excludeInPersonal: true, excludeForGuest: true, section: 'Payroll Runs' },
  { prefix: '/hrms/payroll/expenses', permission: 'hrms.expenses.apply', orPermissions: ['hrms.expenses.approve', 'hrms.loans.manage', 'hrms.payroll.view'], requiredModule: 'hrms', excludeInPersonal: true, excludeForGuest: true, section: 'Expenses & Benefits' },
  { prefix: '/hrms/payroll/payslips', permission: 'hrms.payslips.self', orPermissions: ['hrms.payroll.view'], requiredModule: 'hrms', excludeInPersonal: true, excludeForGuest: true, section: 'Payslips' },
  { prefix: '/hrms/payroll', permission: 'hrms.payroll.view', orPermissions: ['hrms.compensation.view', 'hrms.payroll.prepare', 'hrms.payroll.approve'], requiredModule: 'hrms', excludeInPersonal: true, excludeForGuest: true, section: 'Payroll Dashboard' },
  { prefix: '/hrms/recruitment', permission: 'hrms.recruitment.view', orPermissions: ['hrms.recruitment.manage'], requiredModule: 'hrms', excludeInPersonal: true, excludeForGuest: true, section: 'Recruitment Pipeline' },
  { prefix: '/hrms/onboarding', permission: 'hrms.onboarding.view', orPermissions: ['hrms.onboarding.manage'], requiredModule: 'hrms', excludeInPersonal: true, excludeForGuest: true, section: 'Employee Onboarding' },
  { prefix: '/hrms/performance', permission: 'hrms.performance.view', orPermissions: ['hrms.performance.manage'], requiredModule: 'hrms', excludeInPersonal: true, excludeForGuest: true, section: 'Performance Management' },
  { prefix: '/hrms/learning', permission: 'hrms.learning.view', orPermissions: ['hrms.learning.manage'], requiredModule: 'hrms', excludeInPersonal: true, excludeForGuest: true, section: 'Learning & Development' },
  { prefix: '/hrms/assets', permission: 'hrms.assets.view', orPermissions: ['hrms.assets.manage'], requiredModule: 'hrms', excludeInPersonal: true, excludeForGuest: true, section: 'Assets Management' },
  { prefix: '/hrms/helpdesk', permission: 'hrms.helpdesk.submit', orPermissions: ['hrms.helpdesk.manage', 'hrms.grievances.submit', 'hrms.grievances.manage'], requiredModule: 'hrms', excludeInPersonal: true, excludeForGuest: true, section: 'HR Helpdesk' },
  { prefix: '/hrms/offboarding', permission: 'hrms.offboarding.view', orPermissions: ['hrms.offboarding.manage'], requiredModule: 'hrms', excludeInPersonal: true, excludeForGuest: true, section: 'Offboarding' },
  { prefix: '/hrms/settings', permission: 'hrms.settings.manage', orPermission: 'hrms.audit.view', requiredModule: 'hrms', excludeInPersonal: true, excludeForGuest: true, section: 'HR Settings' },
  { prefix: '/hrms/documents', permission: 'hrms.documents.view', requiredModule: 'hrms', excludeInPersonal: true, excludeForGuest: true, section: 'HR Documents' },
  { prefix: '/hrms/org-chart', permission: 'hrms.org.view', requiredModule: 'hrms', excludeInPersonal: true, excludeForGuest: true, section: 'Organization Chart' },
  { prefix: '/hrms/directory', permission: 'hrms.directory.view', requiredModule: 'hrms', excludeInPersonal: true, excludeForGuest: true, section: 'HR Directory' },
  { prefix: '/hrms/employees', permission: 'hrms.directory.view', requiredModule: 'hrms', excludeInPersonal: true, excludeForGuest: true, section: 'Employee Profile' },
  { prefix: '/hrms', permission: 'hrms.view', requiredModule: 'hrms', excludeInPersonal: true, excludeForGuest: true, section: 'HRMS' },
  { prefix: '/location-intelligence/settings', permission: 'location_intel.settings_manage', excludeInPersonal: true, excludeForGuest: true, section: 'Location Intelligence Settings' },
  { prefix: '/location-intelligence/people', permission: 'location_intel.live_view', orPermission: 'location_intel.reports_view', excludeInPersonal: true, excludeForGuest: true, section: 'Location History' },
  { prefix: '/location-intelligence/reports', permission: 'location_intel.reports_view', excludeInPersonal: true, excludeForGuest: true, section: 'Location Reports' },
  { prefix: '/location-intelligence/exceptions', permission: 'location_intel.live_view', orPermission: 'location_intel.settings_manage', excludeInPersonal: true, excludeForGuest: true, section: 'Location Exceptions' },
  {
    prefix: '/location-intelligence',
    permission: 'location_intel.tracked',
    orPermissions: ['location_intel.live_view', 'location_intel.reports_view', 'location_intel.settings_manage'],
    excludeInPersonal: true,
    excludeForGuest: true,
    section: 'Location Intelligence',
  },
  { prefix: '/reports/analytics', permission: 'reports.view', requiredModule: 'reports', excludeForGuest: true, section: 'Live analytics' },
  { prefix: '/reports', permission: 'reports.view', orPermission: 'reports.view_own', requiredModule: 'reports', excludeForGuest: true, section: 'Reports & Analytics' },
  { prefix: '/analytics', permission: 'analytics.read', requiredModule: 'reports', excludeForGuest: true, section: 'Analytics' },
  { prefix: '/approvals', permission: 'approval.read', requiredModule: 'approvals', excludeInPersonal: true, excludeForGuest: true, section: 'Approvals' },
  { prefix: '/ideas', permission: 'idea.read', requiredModule: 'ideas', excludeForGuest: true, section: 'Ideas' },
  { prefix: '/clients', permission: 'clients.read', requiredModule: 'clients', excludeInPersonal: true, excludeForGuest: true, section: 'Clients' },
  { prefix: '/checklists', permission: 'task.read', requiredModule: 'checklists', excludeForGuest: true, section: 'Checklists' },
  { prefix: '/tasks', permission: 'task.read', requiredModule: 'tasks', section: 'Tasks' },
  { prefix: '/templates', permission: 'task.read', requiredModule: 'templates', excludeForGuest: true, section: 'Templates' },
  { prefix: '/people', permission: 'employees.view', requiredAllPermissions: ['employees.view', 'workspace.members.read'], requiredModule: 'employees', excludeInPersonal: true, excludeForGuest: true, section: 'Members & Roles' },
  { prefix: '/members', permission: 'employees.view', requiredAllPermissions: ['employees.view', 'workspace.members.read'], requiredModule: 'employees', excludeInPersonal: true, excludeForGuest: true, section: 'Members & Roles' },
  { prefix: '/departments', permission: 'departments.view', requiredModule: 'departments', excludeInPersonal: true, excludeForGuest: true, section: 'Departments' },
  { prefix: '/workload', permission: 'workload.read', excludeInPersonal: true, excludeForGuest: true, section: 'Workload' },
  { prefix: '/automations/new', permission: 'automation.create', requiredModule: 'automation', excludeInPersonal: true, excludeForGuest: true, section: 'New Automation' },
  { prefix: '/automations', permission: 'automation.read', requiredModule: 'automation', excludeInPersonal: true, excludeForGuest: true, section: 'Automations' },
  { prefix: '/activity', permission: 'activity.view', requiredModule: 'activity', excludeForGuest: true, section: 'Activity' },
  { prefix: '/archive', permission: 'archive.view', requiredModule: 'tasks', excludeForGuest: true, section: 'Archive' },
  { prefix: '/trash', permission: 'trash.view', requiredModule: 'tasks', excludeForGuest: true, section: 'Trash' },
  { prefix: '/integrations/settings', permission: 'integrations.manage', requiredModule: 'integrations', excludeInPersonal: true, excludeForGuest: true, section: 'Integration Settings' },
  { prefix: '/settings/tasks', permission: 'settings.update', orPermission: 'task.create', requiredModule: 'tasks', excludeForGuest: true, section: 'Tasks Settings' },
  { prefix: '/settings/notifications', permission: 'workspace.read', section: 'Notification Settings' },
  { prefix: '/settings/locations', permission: 'workspace.read', excludeForGuest: true, section: 'Saved Locations' },
  { prefix: '/settings', permission: 'settings.update', orPermission: 'workspace.update', excludeForGuest: true, section: 'Workspace Settings' },
  { prefix: '/billing', permission: 'billing.view', excludeInPersonal: true, excludeForGuest: true, section: 'Billing' },
  { prefix: '/workspaces', permission: 'workspaces.view', excludeForGuest: true, section: 'Workspaces' },
];

export function getRoutePermission(href?: string | null): RouteAccessRule | null {
  if (!href) return null;
  const path = href.split('?')[0];
  return ROUTE_PERMISSIONS.find((r) => path === r.prefix || path.startsWith(`${r.prefix}/`)) || null;
}

export function canOpenRoute(href: string | null | undefined, hasPermission: (key: string) => boolean): boolean {
  const rule = getRoutePermission(href);
  if (!rule) return true;
  // DEC-337: every HRMS page needs hrms.view first, whatever other HRMS keys the person holds.
  if (rule.requiredModule === 'hrms' && !hasPermission('hrms.view')) return false;
  if (rule.requiredAllPermissions?.length) {
    return rule.requiredAllPermissions.every((p) => hasPermission(p));
  }
  if (hasPermission(rule.permission)) return true;
  if (rule.orPermission && hasPermission(rule.orPermission)) return true;
  if (rule.orPermissions?.some((p) => hasPermission(p))) return true;
  return false;
}

export interface RouteAccessDecision {
  allowed: boolean;
  section: string;
  reason?:
    | 'client_only'
    | 'external_client_blocked'
    | 'personal_excluded'
    | 'guest_excluded'
    | 'module_disabled'
    | 'permission_denied';
  redirectTo: string;
}

const ROUTE_MODULE_FALLBACK: Array<{ prefix: string; module: string; section: string; excludeInPersonal?: boolean; excludeForGuest?: boolean }> = [
  { prefix: '/projects', module: 'projects', section: 'Projects' },
  { prefix: '/calendar', module: 'calendar', section: 'Calendar', excludeForGuest: true },
  { prefix: '/my-tasks', module: 'tasks', section: 'My Tasks' },
  { prefix: '/today', module: 'tasks', section: 'Today', excludeForGuest: true },
  { prefix: '/upcoming', module: 'tasks', section: 'Upcoming', excludeForGuest: true },
  { prefix: '/overdue', module: 'tasks', section: 'Overdue', excludeForGuest: true },
  { prefix: '/inbox', module: 'tasks', section: 'Inbox', excludeForGuest: true },
  { prefix: '/integrations', module: 'integrations', section: 'Integrations', excludeForGuest: true },
];

export function evaluateRouteAccess(params: {
  href?: string | null;
  workspaceType?: string | null;
  memberType?: string | null;
  isExternalClientOnly?: boolean;
  hasPermission: (key: string) => boolean;
  isModuleVisible?: (moduleKey: string) => boolean;
}): RouteAccessDecision {
  const path = (params.href || '').split('?')[0];
  const isClientPortal = path === '/client-portal' || path.startsWith('/client-portal/');

  if (params.isExternalClientOnly) {
    if (isClientPortal || path === '/account' || path.startsWith('/account/')) {
      return { allowed: true, section: 'Client Portal', redirectTo: '/client-portal' };
    }
    return {
      allowed: false,
      section: getRoutePermission(path)?.section || 'Workspace',
      reason: 'external_client_blocked',
      redirectTo: '/client-portal',
    };
  }
  if (isClientPortal) {
    return { allowed: false, section: 'Client Portal', reason: 'client_only', redirectTo: '/dashboard' };
  }

  const rule = getRoutePermission(path);
  const modFallback = !rule
    ? ROUTE_MODULE_FALLBACK.find((r) => path === r.prefix || path.startsWith(`${r.prefix}/`))
    : null;
  const section = rule?.section || modFallback?.section || 'this page';
  const requiredModule = rule?.requiredModule || modFallback?.module;
  const excludeInPersonal = Boolean(rule?.excludeInPersonal || modFallback?.excludeInPersonal);
  const excludeForGuest = Boolean(rule?.excludeForGuest || modFallback?.excludeForGuest);

  const isPersonal = (params.workspaceType || '').toUpperCase() === 'PERSONAL';
  const mType = (params.memberType || '').toUpperCase();
  const isGuest = mType === 'GUEST';
  const isClient = ['CLIENT', 'EXTERNAL_CLIENT', 'CLIENT_EXTERNAL'].includes(mType);

  if (isClient && !isClientPortal && path !== '/account' && !path.startsWith('/account/') && path !== '/projects' && !path.startsWith('/projects/') && path !== '/tasks' && !path.startsWith('/tasks/') && path !== '/approvals' && !path.startsWith('/approvals/')) {
    return { allowed: false, section, reason: 'client_only', redirectTo: '/projects' };
  }
  if (isPersonal && excludeInPersonal) {
    return { allowed: false, section, reason: 'personal_excluded', redirectTo: '/dashboard' };
  }
  if (isGuest && excludeForGuest) {
    return { allowed: false, section, reason: 'guest_excluded', redirectTo: '/dashboard' };
  }
  if (requiredModule && params.isModuleVisible && !params.isModuleVisible(requiredModule)) {
    return { allowed: false, section, reason: 'module_disabled', redirectTo: '/dashboard' };
  }
  if (!canOpenRoute(path, params.hasPermission)) {
    return { allowed: false, section, reason: 'permission_denied', redirectTo: '/dashboard' };
  }
  return { allowed: true, section, redirectTo: '/dashboard' };
}
