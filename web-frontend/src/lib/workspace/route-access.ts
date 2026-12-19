/**
 * Canonical route access rules covering workspace permissions, enabled modules,
 * personal/guest restrictions, and external client isolation. The server
 * enforces identical authorization; this keeps protected routes and nested
 * sub-pages from mounting or fetching unauthorized data on direct links or
 * workspace switches.
 */
import { resolveFallbackWebMyWorkplaceFeatures } from './my-workplace-access.ts';

export type RouteResourceScope =
  | 'ACCOUNT'
  | 'WORKSPACE'
  | 'DEPARTMENT'
  | 'TEAM'
  | 'PROJECT'
  | 'OWN'
  | 'CLIENT_PROJECTS'
  | 'SHARED_GUEST';

export interface RouteAccessRule {
  prefix: string;
  permission: string;
  section: string;
  scope?: RouteResourceScope;
  accountLevel?: boolean;
  requiredAllPermissions?: string[];
  orPermission?: string;
  orPermissions?: string[];
  requiredModule?: string;
  excludeInPersonal?: boolean;
  excludeForGuest?: boolean;
}

const ROUTE_PERMISSIONS: RouteAccessRule[] = [
  // Specific nested routes first (longest-prefix specificity)
  { prefix: '/attendance/calendar', permission: 'attendance.view', requiredModule: 'attendance', excludeInPersonal: true, excludeForGuest: true, scope: 'WORKSPACE', section: 'Attendance Calendar & Matrix' },
  { prefix: '/attendance/field', permission: 'attendance.approve', orPermissions: ['attendance.edit', 'attendance.manage', 'location_intel.live_view', 'location_intel.places_manage'], requiredModule: 'attendance', excludeInPersonal: true, excludeForGuest: true, scope: 'TEAM', section: 'Field Workforce & Locations' },
  { prefix: '/attendance/operations', permission: 'attendance.approve', orPermissions: ['attendance.edit', 'attendance.manage'], requiredModule: 'attendance', excludeInPersonal: true, excludeForGuest: true, scope: 'TEAM', section: 'Attendance Operations & Approval Center' },
  { prefix: '/attendance/leave', permission: 'leave.view', requiredModule: 'leave', excludeInPersonal: true, excludeForGuest: true, scope: 'OWN', section: 'Leave Management' },
  { prefix: '/attendance/devices', permission: 'attendance.devices.manage', orPermissions: ['attendance.manage'], requiredModule: 'attendance', excludeInPersonal: true, excludeForGuest: true, scope: 'WORKSPACE', section: 'Attendance Devices' },
  { prefix: '/attendance/settings', permission: 'attendance.settings.manage', orPermissions: ['attendance.manage'], requiredModule: 'attendance', excludeInPersonal: true, excludeForGuest: true, scope: 'WORKSPACE', section: 'Attendance Settings' },
  { prefix: '/attendance/employees', permission: 'employees.view', requiredModule: 'employees', excludeInPersonal: true, excludeForGuest: true, scope: 'WORKSPACE', section: 'Employees' },
  { prefix: '/attendance/reports', permission: 'reports.view', requiredAllPermissions: ['reports.view', 'attendance.view'], requiredModule: 'attendance', excludeInPersonal: true, excludeForGuest: true, scope: 'WORKSPACE', section: 'HR Reports' },
  { prefix: '/attendance', permission: 'attendance.view', requiredModule: 'attendance', excludeInPersonal: true, excludeForGuest: true, scope: 'OWN', section: 'Attendance' },
  { prefix: '/leave', permission: 'leave.view', requiredModule: 'leave', excludeInPersonal: true, excludeForGuest: true, scope: 'OWN', section: 'Leave Management' },
  { prefix: '/my-workplace', permission: 'workplace.profile.view', excludeInPersonal: true, excludeForGuest: true, scope: 'OWN', section: 'My Workplace' },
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
    orPermissions: [
      'location_intel.live_view',
      'location_intel.history_view',
      'location_intel.reports_view',
      'location_intel.reports_export',
      'location_intel.exceptions_review',
      'location_intel.settings_manage',
      'location_intel.places_manage',
    ],
    excludeInPersonal: true,
    excludeForGuest: true,
    section: 'Location Intelligence',
  },
  { prefix: '/reports/analytics', permission: 'reports.view', requiredModule: 'reports', excludeForGuest: true, scope: 'WORKSPACE', section: 'Live analytics' },
  { prefix: '/reports', permission: 'reports.view', orPermission: 'reports.view_own', requiredModule: 'reports', excludeForGuest: true, scope: 'WORKSPACE', section: 'Reports & Analytics' },
  { prefix: '/analytics', permission: 'task.read', orPermission: 'analytics.read', requiredModule: 'tasks', excludeForGuest: true, scope: 'OWN', section: 'Personal Analytics' },
  { prefix: '/approvals', permission: 'approval.read', requiredModule: 'approvals', excludeInPersonal: true, excludeForGuest: true, scope: 'TEAM', section: 'Approvals' },
  { prefix: '/ideas', permission: 'idea.read', requiredModule: 'ideas', excludeForGuest: true, scope: 'OWN', section: 'Ideas' },
  { prefix: '/clients', permission: 'clients.read', requiredModule: 'clients', excludeInPersonal: true, excludeForGuest: true, scope: 'WORKSPACE', section: 'Clients' },
  { prefix: '/checklists', permission: 'task.read', requiredModule: 'checklists', excludeForGuest: true, scope: 'WORKSPACE', section: 'Checklists' },
  { prefix: '/my-tasks', permission: 'task.read', requiredModule: 'tasks', scope: 'OWN', section: 'My Tasks' },
  { prefix: '/today', permission: 'task.read', requiredModule: 'tasks', excludeForGuest: true, scope: 'OWN', section: 'Today' },
  { prefix: '/upcoming', permission: 'task.read', requiredModule: 'tasks', excludeForGuest: true, scope: 'OWN', section: 'Upcoming' },
  { prefix: '/overdue', permission: 'task.read', requiredModule: 'tasks', excludeForGuest: true, scope: 'OWN', section: 'Overdue' },
  { prefix: '/inbox', permission: 'task.read', requiredModule: 'tasks', excludeForGuest: true, scope: 'OWN', section: 'Inbox' },
  { prefix: '/tasks', permission: 'task.read', requiredModule: 'tasks', scope: 'WORKSPACE', section: 'Tasks' },
  { prefix: '/projects', permission: 'project.read', requiredModule: 'projects', scope: 'PROJECT', section: 'Projects' },
  { prefix: '/calendar', permission: 'calendar.view', orPermission: 'task.read', requiredModule: 'calendar', excludeForGuest: true, scope: 'WORKSPACE', section: 'Calendar' },
  { prefix: '/templates', permission: 'task.read', requiredModule: 'templates', excludeForGuest: true, scope: 'WORKSPACE', section: 'Templates' },
  { prefix: '/people', permission: 'employees.view', requiredAllPermissions: ['employees.view', 'workspace.members.read'], requiredModule: 'employees', excludeInPersonal: true, excludeForGuest: true, scope: 'WORKSPACE', section: 'Members & Roles' },
  { prefix: '/members', permission: 'employees.view', requiredAllPermissions: ['employees.view', 'workspace.members.read'], requiredModule: 'employees', excludeInPersonal: true, excludeForGuest: true, scope: 'WORKSPACE', section: 'Members & Roles' },
  { prefix: '/departments', permission: 'departments.view', requiredModule: 'departments', excludeInPersonal: true, excludeForGuest: true, scope: 'DEPARTMENT', section: 'Departments' },
  { prefix: '/teams', permission: 'team.read', excludeInPersonal: true, excludeForGuest: true, scope: 'TEAM', section: 'Teams' },
  { prefix: '/workload', permission: 'workload.read', requiredModule: 'tasks', excludeInPersonal: true, excludeForGuest: true, scope: 'TEAM', section: 'Workload' },
  { prefix: '/automations/new', permission: 'automation.create', requiredModule: 'automation', excludeInPersonal: true, excludeForGuest: true, scope: 'WORKSPACE', section: 'New Automation' },
  { prefix: '/automations', permission: 'automation.read', requiredModule: 'automation', excludeInPersonal: true, excludeForGuest: true, scope: 'WORKSPACE', section: 'Automations' },
  { prefix: '/activity', permission: 'activity.view', requiredModule: 'activity', excludeForGuest: true, scope: 'WORKSPACE', section: 'Activity' },
  { prefix: '/archive', permission: 'archive.view', requiredModule: 'tasks', excludeForGuest: true, scope: 'WORKSPACE', section: 'Archive' },
  { prefix: '/trash', permission: 'trash.view', requiredModule: 'tasks', excludeForGuest: true, scope: 'WORKSPACE', section: 'Trash' },
  { prefix: '/dashboards', permission: 'dashboard.view', orPermission: 'dashboard.manage', excludeForGuest: true, scope: 'WORKSPACE', section: 'Custom Dashboards' },
  { prefix: '/dashboard', permission: 'dashboard.view', orPermission: 'workspace.read', scope: 'WORKSPACE', section: 'Dashboard' },
  { prefix: '/alerts-wallet', permission: 'notifications.manage', orPermissions: ['notifications.logs.view', 'billing.view', 'integrations.read'], excludeInPersonal: true, excludeForGuest: true, scope: 'WORKSPACE', section: 'Notification Command Center' },
  { prefix: '/integrations/whatsapp-assistant', permission: 'integrations.manage', requiredModule: 'integrations', excludeInPersonal: true, excludeForGuest: true, scope: 'WORKSPACE', section: 'WhatsApp Assistant' },
  { prefix: '/integrations/settings', permission: 'integrations.manage', requiredModule: 'integrations', excludeInPersonal: true, excludeForGuest: true, scope: 'WORKSPACE', section: 'Integration Settings' },
  { prefix: '/integrations', permission: 'integrations.read', orPermission: 'integrations.manage', requiredModule: 'integrations', excludeInPersonal: true, excludeForGuest: true, scope: 'WORKSPACE', section: 'Integrations' },
  { prefix: '/records/import', permission: 'records.import', orPermission: 'records.create', requiredModule: 'records', excludeForGuest: true, scope: 'WORKSPACE', section: 'Import Records' },
  { prefix: '/records/types', permission: 'records.types.read', orPermission: 'records.types.manage', requiredModule: 'records', excludeForGuest: true, scope: 'WORKSPACE', section: 'Record Types & Schema' },
  { prefix: '/records', permission: 'records.read', orPermission: 'records.types.read', requiredModule: 'records', excludeForGuest: true, scope: 'WORKSPACE', section: 'Records' },
  { prefix: '/inventory/categories', permission: 'inventory.read', orPermission: 'inventory.categories.manage', requiredModule: 'inventory', excludeInPersonal: true, excludeForGuest: true, scope: 'WORKSPACE', section: 'Inventory Categories' },
  { prefix: '/inventory/locations', permission: 'inventory.locations.read', orPermission: 'inventory.locations.manage', requiredModule: 'inventory', excludeInPersonal: true, excludeForGuest: true, scope: 'WORKSPACE', section: 'Warehouses & Locations' },
  { prefix: '/inventory/units', permission: 'inventory.uom.read', orPermission: 'inventory.uom.manage', requiredModule: 'inventory', excludeInPersonal: true, excludeForGuest: true, scope: 'WORKSPACE', section: 'Units of Measure' },
  { prefix: '/inventory/stock', permission: 'inventory.stock.read', requiredModule: 'inventory', excludeInPersonal: true, excludeForGuest: true, scope: 'WORKSPACE', section: 'Stock' },
  { prefix: '/inventory/replenishment', permission: 'inventory.stock.read', requiredModule: 'inventory', excludeInPersonal: true, excludeForGuest: true, scope: 'WORKSPACE', section: 'Replenishment' },
  { prefix: '/inventory/kits', permission: 'inventory.requirements.read', orPermissions: ['inventory.recipes.manage'], requiredModule: 'inventory', excludeInPersonal: true, excludeForGuest: true, scope: 'WORKSPACE', section: 'Service Kits' },
  { prefix: '/inventory/requests', permission: 'inventory.materials.read', orPermissions: ['inventory.materials.request', 'inventory.materials.use', 'inventory.materials.issue', 'inventory.materials.approve'], requiredModule: 'inventory', excludeInPersonal: true, excludeForGuest: true, scope: 'WORKSPACE', section: 'Material Requests' },
  { prefix: '/inventory/templates', permission: 'resources.templates.view', requiredModule: 'inventory', excludeInPersonal: true, excludeForGuest: true, scope: 'WORKSPACE', section: 'Industry Templates' },
  { prefix: '/inventory', permission: 'inventory.read', requiredModule: 'inventory', excludeInPersonal: true, excludeForGuest: true, scope: 'WORKSPACE', section: 'Inventory Catalog' },
  { prefix: '/settings/resources', permission: 'resources.settings.read', orPermissions: ['resources.settings.manage', 'settings.security'], excludeForGuest: true, scope: 'WORKSPACE', section: 'Records & Inventory Setup' },
  { prefix: '/settings/tasks', permission: 'settings.update', orPermissions: ['workspace.update', 'task_settings.reminders.manage', 'task_settings.approvals.manage', 'task_settings.checklists.manage', 'task_settings.filters.manage', 'task_settings.workload.manage', 'task_settings.time_tracking.manage', 'task_settings.fields.manage'], requiredModule: 'tasks', excludeForGuest: true, scope: 'WORKSPACE', section: 'Tasks Settings' },
  { prefix: '/settings/notifications', permission: 'workspace.read', scope: 'WORKSPACE', section: 'Notification Settings' },
  { prefix: '/settings/locations', permission: 'workspace.read', excludeForGuest: true, scope: 'WORKSPACE', section: 'Saved Locations' },
  { prefix: '/settings/data-retention', permission: 'settings.security', orPermissions: ['settings.update', 'workspace.update'], excludeForGuest: true, scope: 'WORKSPACE', section: 'Data & Retention' },
  { prefix: '/settings', permission: 'settings.update', orPermission: 'workspace.update', excludeForGuest: true, scope: 'WORKSPACE', section: 'Workspace Settings' },
  { prefix: '/billing', permission: 'billing.view', orPermissions: ['billing.manage', 'billing.subscription.manage', 'billing.seats.manage', 'billing.payments.make', 'billing.invoices.download', 'billing.details.update', 'billing.ai.request', 'personal.billing.manage'], excludeForGuest: true, scope: 'WORKSPACE', section: 'Billing & Plan' },
  { prefix: '/workspaces', permission: 'workspaces.view', excludeForGuest: true, scope: 'WORKSPACE', section: 'Workspaces' },
  { prefix: '/organizations', permission: 'organization.update', orPermissions: ['organization.archive', 'organization.restore', 'organization.transfer_ownership', 'organization.members.manage_roles', 'organization.members.suspend', 'organization.members.remove', 'workspace.create'], excludeInPersonal: true, excludeForGuest: true, scope: 'WORKSPACE', section: 'Organizations' },
  // Account-level and platform-admin boundaries: never locked by workspace-only guards
  { prefix: '/account', permission: 'workspace.read', accountLevel: true, scope: 'ACCOUNT', section: 'Account' },
  { prefix: '/super-admin', permission: 'workspace.read', accountLevel: true, scope: 'ACCOUNT', section: 'Platform administration' },
  { prefix: '/notifications', permission: 'notifications.view', orPermissions: ['notifications.manage', 'workspace.read'], accountLevel: true, scope: 'ACCOUNT', section: 'Notifications' },
  { prefix: '/support', permission: 'workspace.read', orPermission: 'settings.security', accountLevel: true, scope: 'ACCOUNT', section: 'Support' },
  { prefix: '/affiliate', permission: 'workspace.read', accountLevel: true, excludeForGuest: true, scope: 'ACCOUNT', section: 'Affiliate Program' },
];

export function getRoutePermission(href?: string | null): RouteAccessRule | null {
  if (!href) return null;
  const path = href.split('?')[0];
  return ROUTE_PERMISSIONS.find((r) => path === r.prefix || path.startsWith(`${r.prefix}/`)) || null;
}

export function canOpenRoute(href: string | null | undefined, hasPermission: (key: string) => boolean): boolean {
  const rule = getRoutePermission(href);
  if (!rule) return true;
  if (rule.accountLevel) return true;
  if (rule.prefix === '/my-workplace') {
    return resolveFallbackWebMyWorkplaceFeatures({ hasPermission }).workplaceAvailable;
  }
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
  scope?: RouteResourceScope;
  reason?:
    | 'client_only'
    | 'external_client_blocked'
    | 'personal_excluded'
    | 'guest_excluded'
    | 'module_disabled'
    | 'permission_denied';
  redirectTo: string;
}

export function evaluateRouteAccess(params: {
  href?: string | null;
  workspaceType?: string | null;
  memberType?: string | null;
  roleKey?: string | null;
  isExternalClientOnly?: boolean;
  hasClientPortalAccess?: boolean;
  isOwner?: boolean;
  enabledModules?: readonly string[] | null;
  memberModuleAccess?: Record<string, boolean> | null;
  workplaceAvailable?: boolean;
  hasPermission: (key: string) => boolean;
  hasWorkplacePermission?: (key: string) => boolean;
  isModuleVisible?: (moduleKey: string) => boolean;
}): RouteAccessDecision {
  const path = (params.href || '').split('?')[0];
  const isClientPortal = path === '/client-portal' || path.startsWith('/client-portal/');
  const isAccountPortal = path === '/account' || path.startsWith('/account/');
  const isSuperAdminPortal = path === '/super-admin' || path.startsWith('/super-admin/');
  const rule = getRoutePermission(path);
  const section = rule?.section || 'this page';
  const scope = rule?.scope;
  const requiredModule = rule?.requiredModule;
  const excludeInPersonal = Boolean(rule?.excludeInPersonal);
  const excludeForGuest = Boolean(rule?.excludeForGuest);

  const isPersonal = (params.workspaceType || '').toUpperCase() === 'PERSONAL';
  const mType = (params.memberType || '').toUpperCase();
  const rKey = (params.roleKey || '').toUpperCase();
  const isGuest = ['GUEST', 'PROJECT_COLLABORATOR'].includes(mType) || ['GUEST', 'PROJECT_COLLABORATOR'].includes(rKey);
  const isClient = ['CLIENT', 'EXTERNAL_CLIENT', 'CLIENT_EXTERNAL'].includes(mType);

  if (isSuperAdminPortal) {
    return { allowed: true, section: 'Platform administration', scope: 'ACCOUNT', redirectTo: '/super-admin' };
  }

  if (isAccountPortal) {
    return {
      allowed: true,
      section: 'Account',
      scope: 'ACCOUNT',
      redirectTo: params.isExternalClientOnly ? '/client-portal' : '/dashboard',
    };
  }

  if (params.isExternalClientOnly) {
    const allowedAccountRoute = Boolean(rule?.accountLevel && !excludeForGuest);
    if (isClientPortal || allowedAccountRoute) {
      return { allowed: true, section: isClientPortal ? 'Client Portal' : section, scope: scope || 'CLIENT_PROJECTS', redirectTo: '/client-portal' };
    }
    return {
      allowed: false,
      section: rule?.section || 'Workspace',
      scope,
      reason: 'external_client_blocked',
      redirectTo: '/client-portal',
    };
  }
  if (isClientPortal) {
    if (isClient || params.hasClientPortalAccess) {
      return { allowed: true, section: 'Client Portal', scope: 'CLIENT_PROJECTS', redirectTo: '/client-portal' };
    }
    return { allowed: false, section: 'Client Portal', scope: 'CLIENT_PROJECTS', reason: 'client_only', redirectTo: '/dashboard' };
  }

  if (rule?.accountLevel) {
    if (isGuest && excludeForGuest) {
      return { allowed: false, section, scope, reason: 'guest_excluded', redirectTo: '/dashboard' };
    }
    if (isClient && excludeForGuest) {
      return { allowed: false, section, scope, reason: 'client_only', redirectTo: '/projects' };
    }
    return { allowed: true, section, scope, redirectTo: '/dashboard' };
  }

  if (isClient && !isClientPortal && !isAccountPortal && path !== '/projects' && !path.startsWith('/projects/') && path !== '/tasks' && !path.startsWith('/tasks/') && path !== '/approvals' && !path.startsWith('/approvals/')) {
    return { allowed: false, section, scope, reason: 'client_only', redirectTo: '/projects' };
  }
  if (isPersonal && excludeInPersonal) {
    return { allowed: false, section, scope, reason: 'personal_excluded', redirectTo: '/dashboard' };
  }
  if (isGuest && excludeForGuest) {
    return { allowed: false, section, scope, reason: 'guest_excluded', redirectTo: '/dashboard' };
  }
  if (rule?.prefix === '/my-workplace') {
    const allowedWorkplace =
      typeof params.workplaceAvailable === 'boolean'
        ? params.workplaceAvailable
        : resolveFallbackWebMyWorkplaceFeatures({
            workspaceType: params.workspaceType,
            memberType: params.memberType,
            isExternalClientOnly: params.isExternalClientOnly,
            isOwner: params.isOwner,
            enabledModules: params.enabledModules,
            memberModuleAccess: params.memberModuleAccess,
            hasPermission: params.hasWorkplacePermission || params.hasPermission,
            isModuleVisible: params.isModuleVisible,
          }).workplaceAvailable;
    if (!allowedWorkplace) {
      return { allowed: false, section, scope, reason: 'permission_denied', redirectTo: '/dashboard' };
    }
    return { allowed: true, section, scope, redirectTo: '/dashboard' };
  }
  if (rule?.prefix === '/billing') {
    if (isGuest || isClient) {
      return { allowed: false, section, scope, reason: isGuest ? 'guest_excluded' : 'client_only', redirectTo: '/dashboard' };
    }
    if (isPersonal) {
      const canManagePersonal =
        Boolean(params.isOwner) || params.hasPermission('personal.billing.manage');
      if (!canManagePersonal) {
        return { allowed: false, section: 'Plan & Usage', scope: 'OWN', reason: 'permission_denied', redirectTo: '/dashboard' };
      }
      return { allowed: true, section: 'Plan & Usage', scope: 'OWN', redirectTo: '/dashboard' };
    }
    if (params.isModuleVisible && !params.isModuleVisible('billing')) {
      return { allowed: false, section, scope, reason: 'module_disabled', redirectTo: '/dashboard' };
    }
    const canOrgBilling =
      params.hasPermission('billing.view') ||
      params.hasPermission('billing.manage') ||
      params.hasPermission('billing.subscription.manage') ||
      params.hasPermission('billing.seats.manage') ||
      params.hasPermission('billing.payments.make') ||
      params.hasPermission('billing.invoices.download') ||
      params.hasPermission('billing.details.update') ||
      params.hasPermission('billing.ai.request');
    if (!canOrgBilling) {
      return { allowed: false, section, scope, reason: 'permission_denied', redirectTo: '/dashboard' };
    }
    return { allowed: true, section, scope, redirectTo: '/dashboard' };
  }
  if (requiredModule && params.isModuleVisible && !params.isModuleVisible(requiredModule)) {
    return { allowed: false, section, scope, reason: 'module_disabled', redirectTo: '/dashboard' };
  }
  if ((requiredModule === 'records' || requiredModule === 'inventory') && !params.isModuleVisible) {
    const mods = params.enabledModules;
    if (!Array.isArray(mods) || !mods.includes(requiredModule) || (requiredModule === 'inventory' && !mods.includes('records'))) {
      return { allowed: false, section, scope, reason: 'module_disabled', redirectTo: '/dashboard' };
    }
  }
  if (!canOpenRoute(path, params.hasPermission)) {
    return { allowed: false, section, scope, reason: 'permission_denied', redirectTo: '/dashboard' };
  }
  return { allowed: true, section, scope, redirectTo: '/dashboard' };
}
