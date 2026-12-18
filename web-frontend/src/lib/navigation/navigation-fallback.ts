import type { NavigationGroupOutput, NavigationRegistryItem } from '../api/workspaces.api';
import { resolveFallbackWebMyWorkplaceFeatures } from '../workspace/my-workplace-access.ts';

export const FALLBACK_NAVIGATION_REGISTRY: NavigationRegistryItem[] = [
  { id: 'client-portal', label: 'Client Portal', href: '/client-portal', icon: 'Globe', group: 'client', moduleGroup: 'client', clientOnly: true, order: 1 },
  { id: 'my-workplace', label: 'My Workplace', href: '/my-workplace', icon: 'UserCheck', group: 'workplace', moduleGroup: 'tasks', excludeInPersonal: true, excludeForGuest: true, order: 35 },
  { id: 'dashboard', label: 'Dashboard', href: '/dashboard', icon: 'LayoutDashboard', group: 'overview', moduleGroup: 'tasks', requiredAnyPermissions: ['dashboard.view', 'workspace.read'], order: 10 },
  { id: 'dashboards', label: 'Custom Dashboards', href: '/dashboards', icon: 'LayoutGrid', group: 'overview', moduleGroup: 'tasks', excludeForGuest: true, requiredAnyPermissions: ['dashboard.view', 'dashboard.manage'], order: 15 },
  { id: 'inbox', label: 'Inbox', href: '/inbox', icon: 'Inbox', group: 'overview', moduleGroup: 'tasks', requiredModule: 'tasks', excludeForGuest: true, requiredPermissions: ['task.read'], order: 20, badgeSource: 'inbox' },
  { id: 'notifications', label: 'Notifications', href: '/notifications', icon: 'Bell', group: 'overview', moduleGroup: 'tasks', requiredAnyPermissions: ['notifications.view', 'notifications.manage'], order: 30, badgeSource: 'notifications' },
  { id: 'personal-analytics', label: 'My Analytics', href: '/analytics', icon: 'BarChart3', group: 'overview', moduleGroup: 'tasks', requiredModule: 'tasks', requiredAnyPermissions: ['task.read', 'analytics.read'], excludeForGuest: true, order: 35 },
  { id: 'activity', label: 'Activity', href: '/activity', icon: 'Activity', group: 'overview', moduleGroup: 'tasks', requiredModule: 'activity', excludeForGuest: true, requiredPermissions: ['activity.view'], order: 40 },
  { id: 'tasks', label: 'Tasks', href: '/tasks', icon: 'CheckSquare', group: 'work', moduleGroup: 'tasks', requiredModule: 'tasks', requiredAnyPermissions: ['task.read'], order: 48 },
  { id: 'my-tasks', label: 'My Tasks', href: '/my-tasks', icon: 'CheckSquare', group: 'work', moduleGroup: 'tasks', requiredModule: 'tasks', requiredPermissions: ['task.read'], order: 50, badgeSource: 'myTasks' },
  { id: 'today', label: 'Today', href: '/today', icon: 'Sun', group: 'work', moduleGroup: 'tasks', requiredModule: 'tasks', excludeForGuest: true, requiredPermissions: ['task.read'], order: 55, badgeSource: 'today' },
  { id: 'upcoming', label: 'Upcoming', href: '/upcoming', icon: 'CalendarRange', group: 'work', moduleGroup: 'tasks', requiredModule: 'tasks', excludeForGuest: true, requiredPermissions: ['task.read'], order: 60, badgeSource: 'upcoming' },
  { id: 'projects', label: 'Projects', href: '/projects', icon: 'FolderKanban', group: 'work', moduleGroup: 'tasks', requiredModule: 'projects', requiredAnyPermissions: ['project.read', 'projects.view'], order: 70, badgeSource: 'projects' },
  { id: 'calendar', label: 'Calendar', href: '/calendar', icon: 'CalendarDays', group: 'work', moduleGroup: 'tasks', requiredModule: 'calendar', excludeForGuest: true, requiredAnyPermissions: ['calendar.view', 'task.read'], order: 80 },
  { id: 'ideas', label: 'Ideas', href: '/ideas', icon: 'Lightbulb', group: 'work', moduleGroup: 'tasks', requiredModule: 'ideas', excludeForGuest: true, requiredPermissions: ['idea.read'], order: 90 },
  { id: 'checklists', label: 'Checklists', href: '/checklists', icon: 'CheckCircle2', group: 'work', moduleGroup: 'tasks', requiredModule: 'checklists', excludeForGuest: true, requiredPermissions: ['task.read'], order: 100 },
  { id: 'approvals', label: 'Approvals', href: '/approvals', icon: 'FileCheck2', group: 'work', moduleGroup: 'tasks', requiredModule: 'approvals', excludeInPersonal: true, excludeForGuest: true, requiredPermissions: ['approval.read'], order: 110, badgeSource: 'approvals' },
  { id: 'templates', label: 'Templates', href: '/templates', icon: 'LayoutTemplate', group: 'work', moduleGroup: 'tasks', requiredModule: 'templates', excludeForGuest: true, requiredPermissions: ['task.create'], order: 115 },
  { id: 'people', label: 'Members & Roles', href: '/people', icon: 'Users', group: 'team', moduleGroup: 'tasks', requiredModule: 'employees', excludeInPersonal: true, excludeForGuest: true, requiredPermissions: ['workspace.members.read', 'employees.view'], order: 120 },
  { id: 'departments', label: 'Departments', href: '/departments', icon: 'Building2', group: 'team', moduleGroup: 'tasks', requiredModule: 'departments', excludeInPersonal: true, excludeForGuest: true, requiredPermissions: ['departments.view'], order: 130 },
  { id: 'teams', label: 'Teams', href: '/teams', icon: 'UsersRound', group: 'team', moduleGroup: 'tasks', excludeInPersonal: true, excludeForGuest: true, requiredPermissions: ['team.read'], order: 135 },
  { id: 'clients', label: 'Clients', href: '/clients', icon: 'Briefcase', group: 'team', moduleGroup: 'tasks', requiredPermissions: ['clients.read'], requiredModule: 'clients', excludeInPersonal: true, excludeForGuest: true, order: 140 },
  { id: 'workload', label: 'Workload', href: '/workload', icon: 'BarChart2', group: 'team', moduleGroup: 'tasks', requiredModule: 'tasks', excludeInPersonal: true, excludeForGuest: true, requiredPermissions: ['workload.read'], order: 145 },
  { id: 'reports', label: 'Reports & Analytics', href: '/reports', icon: 'BarChart3', group: 'operations', moduleGroup: 'tasks', requiredModule: 'reports', excludeForGuest: true, requiredAnyPermissions: ['reports.view', 'reports.view_own'], order: 150 },
  { id: 'automations', label: 'Automations', href: '/automations', icon: 'Zap', group: 'operations', moduleGroup: 'tasks', requiredModule: 'automation', excludeInPersonal: true, excludeForGuest: true, requiredPermissions: ['automation.read'], order: 160 },
  { id: 'resources-records', label: 'Records', href: '/records', icon: 'Database', group: 'operations', moduleGroup: 'tasks', requiredModule: 'records', excludeForGuest: true, requiredAnyPermissions: ['records.read', 'records.types.read'], order: 162 },
  { id: 'inventory-items', label: 'Inventory Catalog', href: '/inventory', icon: 'Package', group: 'operations', moduleGroup: 'tasks', requiredModule: 'inventory', excludeInPersonal: true, excludeForGuest: true, requiredPermissions: ['inventory.read'], order: 163 },
  { id: 'inventory-locations', label: 'Warehouses & Locations', href: '/inventory/locations', icon: 'Warehouse', group: 'operations', moduleGroup: 'tasks', requiredModule: 'inventory', excludeInPersonal: true, excludeForGuest: true, requiredPermissions: ['inventory.locations.read'], order: 164 },
  { id: 'inventory-stock', label: 'Stock', href: '/inventory/stock', icon: 'Boxes', group: 'operations', moduleGroup: 'tasks', requiredModule: 'inventory', excludeInPersonal: true, excludeForGuest: true, requiredPermissions: ['inventory.stock.read'], order: 165 },
  { id: 'inventory-requests', label: 'Material Requests', href: '/inventory/requests', icon: 'ClipboardList', group: 'operations', moduleGroup: 'tasks', requiredModule: 'inventory', excludeInPersonal: true, excludeForGuest: true, requiredAnyPermissions: ['inventory.materials.read', 'inventory.materials.request', 'inventory.materials.use'], order: 166 },
  { id: 'inventory-scan', label: 'Scan', href: '/inventory/scan', icon: 'ScanLine', group: 'operations', moduleGroup: 'tasks', requiredModule: 'inventory', excludeInPersonal: true, excludeForGuest: true, requiredPermissions: ['inventory.read'], order: 167 },
  { id: 'location-intelligence', label: 'Location Intelligence', href: '/location-intelligence', icon: 'MapPinned', group: 'operations', moduleGroup: 'tasks', excludeInPersonal: true, excludeForGuest: true, requiredAnyPermissions: ['location_intel.tracked', 'location_intel.live_view', 'location_intel.history_view', 'location_intel.reports_view', 'location_intel.exceptions_review', 'location_intel.settings_manage', 'location_intel.places_manage'], order: 175 },
  { id: 'archive', label: 'Archive', href: '/archive', icon: 'Archive', group: 'operations', moduleGroup: 'tasks', requiredModule: 'tasks', excludeForGuest: true, requiredPermissions: ['archive.view'], order: 170 },
  { id: 'trash', label: 'Trash', href: '/trash', icon: 'Trash2', group: 'operations', moduleGroup: 'tasks', requiredModule: 'tasks', excludeForGuest: true, requiredPermissions: ['trash.view'], order: 180 },
  { id: 'integrations-all', label: 'All Integrations', href: '/integrations', icon: 'Plug', group: 'integrations', moduleGroup: 'tasks', requiredModule: 'integrations', excludeInPersonal: true, excludeForGuest: true, requiredAnyPermissions: ['integrations.read', 'integrations.manage'], order: 185 },
  { id: 'integrations-connected', label: 'Connected', href: '/integrations/connected', icon: 'Link2', group: 'integrations', moduleGroup: 'tasks', requiredModule: 'integrations', excludeInPersonal: true, excludeForGuest: true, requiredAnyPermissions: ['integrations.read', 'integrations.manage'], order: 186 },
  { id: 'integrations-activity', label: 'Activity Logs', href: '/integrations/activity', icon: 'ScrollText', group: 'integrations', moduleGroup: 'tasks', requiredModule: 'integrations', excludeInPersonal: true, excludeForGuest: true, requiredAnyPermissions: ['integrations.read', 'integrations.manage'], order: 187 },
  { id: 'integrations-settings', label: 'Integration Settings', href: '/integrations/settings', icon: 'SlidersHorizontal', group: 'integrations', moduleGroup: 'tasks', requiredModule: 'integrations', excludeInPersonal: true, excludeForGuest: true, requiredPermissions: ['integrations.manage'], order: 188 },
  { id: 'integrations-whatsapp-assistant', label: 'WhatsApp Assistant', href: '/integrations/whatsapp-assistant', icon: 'MessageCircle', group: 'integrations', moduleGroup: 'tasks', requiredModule: 'integrations', excludeInPersonal: true, excludeForGuest: true, requiredPermissions: ['integrations.manage'], order: 189 },
  { id: 'workspaces', label: 'Workspaces', href: '/workspaces', icon: 'Layers', group: 'admin', moduleGroup: 'tasks', excludeForGuest: true, requiredPermissions: ['workspaces.view'], order: 190 },
  { id: 'organizations', label: 'Organizations', href: '/organizations', icon: 'Building2', group: 'admin', moduleGroup: 'tasks', excludeInPersonal: true, excludeForGuest: true, requiredAnyPermissions: ['organization.update', 'organization.archive', 'organization.restore', 'organization.transfer_ownership', 'organization.members.manage_roles', 'organization.members.suspend', 'organization.members.remove', 'workspace.create'], order: 192 },
  { id: 'settings', label: 'Workspace Settings', href: '/settings', icon: 'Settings', group: 'admin', moduleGroup: 'tasks', excludeForGuest: true, requiredAnyPermissions: ['settings.update', 'workspace.update'], order: 200 },
  { id: 'alerts-wallet', label: 'Notification Command Center', href: '/alerts-wallet', icon: 'BellRing', group: 'admin', moduleGroup: 'tasks', excludeInPersonal: true, excludeForGuest: true, requiredAnyPermissions: ['notifications.manage', 'notifications.logs.view', 'billing.view', 'integrations.read'], order: 204 },
  { id: 'billing', label: 'Billing & Plan', href: '/billing', icon: 'CreditCard', group: 'admin', moduleGroup: 'tasks', excludeForGuest: true, requiredPermissions: ['billing.view'], order: 205 },
  { id: 'task-settings', label: 'Tasks Settings', href: '/settings/tasks', icon: 'SlidersHorizontal', group: 'admin', moduleGroup: 'tasks', requiredModule: 'tasks', excludeForGuest: true, requiredAnyPermissions: ['settings.update', 'workspace.update', 'task_settings.reminders.manage', 'task_settings.approvals.manage', 'task_settings.checklists.manage', 'task_settings.filters.manage', 'task_settings.workload.manage', 'task_settings.time_tracking.manage', 'task_settings.fields.manage'], order: 210 },
  { id: 'resources-settings', label: 'Records & Inventory', href: '/settings/resources', icon: 'Layers', group: 'admin', moduleGroup: 'tasks', excludeForGuest: true, requiredAnyPermissions: ['resources.settings.read', 'resources.settings.manage', 'settings.security'], order: 212 },
  { id: 'attendance-home', label: 'Attendance Dashboard', href: '/attendance', icon: 'Clock', group: 'attendance', moduleGroup: 'attendance', requiredPermissions: ['attendance.view'], requiredModule: 'attendance', excludeInPersonal: true, excludeForGuest: true, order: 220 },
  { id: 'attendance-calendar', label: 'Calendar & Matrix', href: '/attendance/calendar', icon: 'CalendarDays', group: 'attendance', moduleGroup: 'attendance', requiredPermissions: ['attendance.view'], requiredModule: 'attendance', excludeInPersonal: true, excludeForGuest: true, order: 225 },
  { id: 'attendance-leave', label: 'Leave Management', href: '/attendance/leave', icon: 'CalendarOff', group: 'attendance', moduleGroup: 'attendance', requiredPermissions: ['leave.view'], requiredModule: 'leave', excludeInPersonal: true, excludeForGuest: true, order: 230 },
  { id: 'attendance-corrections', label: 'Corrections', href: '/attendance/corrections', icon: 'FileEdit', group: 'attendance', moduleGroup: 'attendance', requiredPermissions: ['attendance.view'], requiredModule: 'attendance', excludeInPersonal: true, excludeForGuest: true, order: 240 },
  { id: 'attendance-operations', label: 'Operations & Approvals', href: '/attendance/operations', icon: 'ClipboardCheck', group: 'attendance', moduleGroup: 'attendance', requiredAnyPermissions: ['attendance.approve', 'attendance.edit', 'attendance.manage'], requiredModule: 'attendance', excludeInPersonal: true, excludeForGuest: true, order: 242 },
  { id: 'attendance-field', label: 'Field Workforce', href: '/attendance/field', icon: 'MapPin', group: 'attendance', moduleGroup: 'attendance', requiredAnyPermissions: ['attendance.approve', 'attendance.edit', 'attendance.manage', 'location_intel.live_view', 'location_intel.places_manage'], requiredModule: 'attendance', excludeInPersonal: true, excludeForGuest: true, order: 244 },
  { id: 'attendance-employees', label: 'Employees', href: '/attendance/employees', icon: 'Users', group: 'attendance', moduleGroup: 'attendance', requiredModule: 'employees', excludeInPersonal: true, excludeForGuest: true, requiredPermissions: ['workspace.members.read', 'employees.view'], order: 250 },
  { id: 'attendance-reports', label: 'HR Reports', href: '/attendance/reports', icon: 'BarChart3', group: 'attendance', moduleGroup: 'attendance', requiredModule: 'attendance', excludeInPersonal: true, excludeForGuest: true, requiredPermissions: ['reports.view', 'attendance.view'], order: 260 },
  { id: 'attendance-devices', label: 'Fingerprint / Devices', href: '/attendance/devices', icon: 'Fingerprint', group: 'attendance', moduleGroup: 'attendance', requiredAnyPermissions: ['attendance.devices.manage', 'attendance.manage'], requiredModule: 'attendance', excludeInPersonal: true, excludeForGuest: true, order: 270 },
  { id: 'attendance-settings', label: 'Attendance Settings', href: '/attendance/settings', icon: 'SlidersHorizontal', group: 'attendance', moduleGroup: 'attendance', requiredAnyPermissions: ['attendance.settings.manage', 'attendance.manage'], requiredModule: 'attendance', excludeInPersonal: true, excludeForGuest: true, order: 280 },
  { id: 'hrms-me', label: 'My HR Portal', href: '/hrms/me', icon: 'UserCheck', group: 'hrms', moduleGroup: 'hrms', requiredPermissions: ['hrms.view'], requiredModule: 'hrms', excludeInPersonal: true, excludeForGuest: true, order: 302 },
  { id: 'hrms-team', label: 'Manager Hub', href: '/hrms/team', icon: 'UsersRound', group: 'hrms', moduleGroup: 'hrms', requiredAnyPermissions: ['hrms.leave.approve', 'hrms.workforce.approve', 'hrms.expenses.approve'], requiredModule: 'hrms', excludeInPersonal: true, excludeForGuest: true, order: 303 },
  { id: 'hrms-dashboard', label: 'HRMS Dashboard', href: '/hrms', icon: 'LayoutDashboard', group: 'hrms', moduleGroup: 'hrms', requiredPermissions: ['hrms.view'], requiredModule: 'hrms', excludeInPersonal: true, excludeForGuest: true, order: 310 },
  { id: 'hrms-directory', label: 'People Directory', href: '/hrms/directory', icon: 'Users', group: 'hrms', moduleGroup: 'hrms', requiredPermissions: ['hrms.directory.view'], requiredModule: 'hrms', excludeInPersonal: true, excludeForGuest: true, order: 320 },
  { id: 'hrms-leave', label: 'Leave & Balances', href: '/hrms/leave', icon: 'CalendarOff', group: 'hrms', moduleGroup: 'hrms', requiredAnyPermissions: ['hrms.leave.view'], requiredModule: 'hrms', excludeInPersonal: true, excludeForGuest: true, order: 324 },
  { id: 'hrms-shifts', label: 'Shift Planner', href: '/hrms/shifts', icon: 'CalendarClock', group: 'hrms', moduleGroup: 'hrms', requiredAnyPermissions: ['hrms.shifts.view', 'hrms.attendance.sync'], requiredModule: 'hrms', excludeInPersonal: true, excludeForGuest: true, order: 326 },
  { id: 'hrms-holidays', label: 'Holidays', href: '/hrms/holidays', icon: 'CalendarDays', group: 'hrms', moduleGroup: 'hrms', requiredAnyPermissions: ['hrms.shifts.view', 'hrms.leave.view', 'hrms.view'], requiredModule: 'hrms', excludeInPersonal: true, excludeForGuest: true, order: 328 },
  { id: 'hrms-policies', label: 'Workforce Policies', href: '/hrms/policies', icon: 'BookOpenCheck', group: 'hrms', moduleGroup: 'hrms', requiredAnyPermissions: ['hrms.policies.view', 'hrms.view'], requiredModule: 'hrms', excludeInPersonal: true, excludeForGuest: true, order: 332 },
  { id: 'hrms-approvals', label: 'Approval Inbox', href: '/hrms/approvals', icon: 'FileCheck2', group: 'hrms', moduleGroup: 'hrms', requiredAnyPermissions: ['hrms.leave.approve', 'hrms.workforce.approve', 'leave.approve'], requiredModule: 'hrms', excludeInPersonal: true, excludeForGuest: true, order: 334 },
  { id: 'hrms-org-chart', label: 'Organization Chart', href: '/hrms/org-chart', icon: 'Network', group: 'hrms', moduleGroup: 'hrms', requiredPermissions: ['hrms.org.view'], requiredModule: 'hrms', excludeInPersonal: true, excludeForGuest: true, order: 336 },
  { id: 'hrms-payroll', label: 'Payroll', href: '/hrms/payroll', icon: 'Wallet', group: 'hrms', moduleGroup: 'hrms', requiredAnyPermissions: ['hrms.payroll.view', 'hrms.compensation.view', 'hrms.payroll.prepare', 'hrms.payroll.approve'], requiredModule: 'hrms', excludeInPersonal: true, excludeForGuest: true, order: 337 },
  { id: 'hrms-expenses', label: 'Expenses & Benefits', href: '/hrms/payroll/expenses', icon: 'Receipt', group: 'hrms', moduleGroup: 'hrms', requiredAnyPermissions: ['hrms.expenses.apply', 'hrms.expenses.approve', 'hrms.loans.manage', 'hrms.payroll.view'], requiredModule: 'hrms', excludeInPersonal: true, excludeForGuest: true, order: 338 },
  { id: 'hrms-payslips', label: 'Payslips', href: '/hrms/payroll/payslips', icon: 'FileSpreadsheet', group: 'hrms', moduleGroup: 'hrms', requiredAnyPermissions: ['hrms.payslips.self', 'hrms.payroll.view'], requiredModule: 'hrms', excludeInPersonal: true, excludeForGuest: true, order: 339 },
  { id: 'hrms-recruitment', label: 'Recruitment', href: '/hrms/recruitment', icon: 'Briefcase', group: 'hrms', moduleGroup: 'hrms', requiredAnyPermissions: ['hrms.recruitment.view', 'hrms.recruitment.manage'], requiredModule: 'hrms', excludeInPersonal: true, excludeForGuest: true, order: 341 },
  { id: 'hrms-onboarding', label: 'Onboarding', href: '/hrms/onboarding', icon: 'UserPlus', group: 'hrms', moduleGroup: 'hrms', requiredAnyPermissions: ['hrms.onboarding.view', 'hrms.onboarding.manage'], requiredModule: 'hrms', excludeInPersonal: true, excludeForGuest: true, order: 342 },
  { id: 'hrms-performance', label: 'Performance', href: '/hrms/performance', icon: 'Target', group: 'hrms', moduleGroup: 'hrms', requiredAnyPermissions: ['hrms.performance.view', 'hrms.performance.manage'], requiredModule: 'hrms', excludeInPersonal: true, excludeForGuest: true, order: 343 },
  { id: 'hrms-learning', label: 'Learning', href: '/hrms/learning', icon: 'GraduationCap', group: 'hrms', moduleGroup: 'hrms', requiredAnyPermissions: ['hrms.learning.view', 'hrms.learning.manage'], requiredModule: 'hrms', excludeInPersonal: true, excludeForGuest: true, order: 344 },
  { id: 'hrms-assets', label: 'Assets', href: '/hrms/assets', icon: 'Laptop', group: 'hrms', moduleGroup: 'hrms', requiredAnyPermissions: ['hrms.assets.view', 'hrms.assets.manage'], requiredModule: 'hrms', excludeInPersonal: true, excludeForGuest: true, order: 345 },
  { id: 'hrms-helpdesk', label: 'HR Helpdesk', href: '/hrms/helpdesk', icon: 'LifeBuoy', group: 'hrms', moduleGroup: 'hrms', requiredAnyPermissions: ['hrms.helpdesk.submit', 'hrms.helpdesk.manage', 'hrms.grievances.submit', 'hrms.grievances.manage'], requiredModule: 'hrms', excludeInPersonal: true, excludeForGuest: true, order: 346 },
  { id: 'hrms-offboarding', label: 'Offboarding', href: '/hrms/offboarding', icon: 'LogOut', group: 'hrms', moduleGroup: 'hrms', requiredAnyPermissions: ['hrms.offboarding.view', 'hrms.offboarding.manage'], requiredModule: 'hrms', excludeInPersonal: true, excludeForGuest: true, order: 347 },
  { id: 'hrms-analytics', label: 'HR Analytics', href: '/hrms/analytics', icon: 'BarChart3', group: 'hrms', moduleGroup: 'hrms', requiredPermissions: ['hrms.analytics.view'], requiredModule: 'hrms', excludeInPersonal: true, excludeForGuest: true, order: 348 },
  { id: 'hrms-documents', label: 'Documents', href: '/hrms/documents', icon: 'FileText', group: 'hrms', moduleGroup: 'hrms', requiredPermissions: ['hrms.documents.view'], requiredModule: 'hrms', excludeInPersonal: true, excludeForGuest: true, order: 340 },
  { id: 'hrms-settings', label: 'HR Settings', href: '/hrms/settings', icon: 'SlidersHorizontal', group: 'hrms', moduleGroup: 'hrms', requiredAnyPermissions: ['hrms.settings.manage', 'hrms.audit.view'], requiredModule: 'hrms', excludeInPersonal: true, excludeForGuest: true, order: 350 },
];

const GROUP_LABELS: Record<string, string> = {
  client: 'Client Portal',
  personal: 'Personal Space',
  guest: 'Shared Access',
  overview: 'Overview',
  workplace: 'Self-Service',
  work: 'Work Management',
  team: 'Team Management',
  operations: 'Business Operations',
  admin: 'Administration',
  integrations: 'Integrations',
  attendance: 'Attendance & HR',
  hrms: 'HRMS',
};

export interface NavigationFallbackParams {
  workspaceType?: string;
  isOwner: boolean;
  isExternalClientOnly: boolean;
  memberType?: string;
  roleKey?: string | null;
  enabledModules?: string[] | null;
  memberModuleAccess?: Record<string, boolean> | null;
  workplaceAvailable?: boolean;
  hasPermission: (key: string) => boolean;
  hasWorkplacePermission?: (key: string) => boolean;
}

export type ModuleVisibilityPredicate = (params: {
  moduleKey: string;
  workspaceType?: string | null;
  enabledModules?: string[] | null;
  memberModuleAccess?: Record<string, boolean> | null;
  isOwner?: boolean;
}) => boolean;

/**
 * Pure navigation registry filter with injected module visibility predicate so both
 * Next.js UI components and Node native unit tests can run the exact same logic.
 */
export function filterFallbackNavigationGroups(
  params: NavigationFallbackParams,
  isModuleVisible: ModuleVisibilityPredicate,
): NavigationGroupOutput[] {
  const isPersonal = (params.workspaceType || '').toUpperCase() === 'PERSONAL';
  const mType = (params.memberType || '').toUpperCase();
  const rKey = (params.roleKey || '').toUpperCase();
  const isGuest = ['GUEST', 'PROJECT_COLLABORATOR'].includes(mType) || ['GUEST', 'PROJECT_COLLABORATOR'].includes(rKey);
  const isClient = ['CLIENT', 'EXTERNAL_CLIENT', 'CLIENT_EXTERNAL'].includes(mType);
  const isRestrictedMember = isGuest || isClient;
  const workplaceAvailable =
    typeof params.workplaceAvailable === 'boolean'
      ? params.workplaceAvailable
      : resolveFallbackWebMyWorkplaceFeatures({
          workspaceType: params.workspaceType,
          memberType: params.memberType,
          isExternalClientOnly: params.isExternalClientOnly,
          isOwner: params.isOwner,
          enabledModules: params.enabledModules || null,
          memberModuleAccess: params.memberModuleAccess || null,
          hasPermission: params.hasWorkplacePermission || params.hasPermission,
          isModuleVisible: (m) =>
            isModuleVisible({
              moduleKey: m,
              workspaceType: params.workspaceType,
              enabledModules: params.enabledModules || null,
              memberModuleAccess: params.memberModuleAccess || null,
              isOwner: params.isOwner,
            }),
        }).workplaceAvailable;

  const items = FALLBACK_NAVIGATION_REGISTRY.filter((item) => {
    if (params.isExternalClientOnly) return Boolean(item.clientOnly);
    if (item.clientOnly) return false;
    if (item.id === 'my-workplace') return workplaceAvailable;
    if (item.id === 'billing') {
      if (isRestrictedMember) return false;
      if (isPersonal) return Boolean(params.isOwner);
      const billingVisible = isModuleVisible({
        moduleKey: 'billing',
        workspaceType: params.workspaceType,
        enabledModules: params.enabledModules || null,
        memberModuleAccess: params.memberModuleAccess || null,
        isOwner: params.isOwner,
      });
      return billingVisible && (params.isOwner || params.hasPermission('billing.view'));
    }
    if (isPersonal && item.excludeInPersonal) return false;
    if (isRestrictedMember && item.excludeForGuest) return false;
    if (item.requiredModule) {
      const ok = isModuleVisible({
        moduleKey: item.requiredModule,
        workspaceType: params.workspaceType,
        enabledModules: params.enabledModules || null,
        memberModuleAccess: params.memberModuleAccess || null,
        isOwner: params.isOwner,
      });
      if (!ok) return false;
    }
    // DEC-337 (mirrors the server): no HRMS item without hrms.view.
    if (item.moduleGroup === 'hrms' && !params.isOwner && !params.hasPermission('hrms.view')) return false;
    if (item.requiredPermissions && !params.isOwner) {
      if (!item.requiredPermissions.every((p) => params.hasPermission(p))) return false;
    }
    if (item.requiredAnyPermissions && !params.isOwner) {
      if (!item.requiredAnyPermissions.some((p) => params.hasPermission(p))) return false;
    }
    return true;
  }).sort((a, b) => a.order - b.order);

  const buckets = new Map<string, NavigationRegistryItem[]>();
  for (const item of items) {
    const resolvedItem =
      isPersonal && item.id === 'billing'
        ? { ...item, label: 'Plan & Usage', group: 'personal' as const }
        : item;
    const gk =
      isPersonal && (resolvedItem.group === 'overview' || resolvedItem.group === 'work')
        ? 'personal'
        : isRestrictedMember && resolvedItem.group === 'overview'
          ? 'guest'
          : resolvedItem.group;
    const arr = buckets.get(gk) || [];
    arr.push(resolvedItem);
    buckets.set(gk, arr);
  }

  return ['client', 'personal', 'guest', 'overview', 'workplace', 'work', 'team', 'operations', 'integrations', 'admin', 'attendance', 'hrms']
    .filter((k) => (buckets.get(k) || []).length > 0)
    .map((k) => ({
      key: k,
      label: GROUP_LABELS[k] || k,
      items: buckets.get(k)!,
    }));
}
