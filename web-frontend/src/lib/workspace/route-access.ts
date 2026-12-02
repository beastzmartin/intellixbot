/**
 * Pages that need a permission beyond workspace membership. The server enforces the same permissions on
 * the data; this keeps the page itself from opening through a direct link.
 */
const ROUTE_PERMISSIONS: Array<{ prefix: string; permission: string; section: string; orPermission?: string }> = [
  { prefix: '/people', permission: 'employees.view', section: 'Members & Roles' },
  { prefix: '/members', permission: 'employees.view', section: 'Members & Roles' },
  { prefix: '/departments', permission: 'departments.view', section: 'Departments' },
  { prefix: '/workload', permission: 'workload.view', section: 'Workload' },
  { prefix: '/reports/analytics', permission: 'reports.view', section: 'Live analytics' },
  { prefix: '/reports', permission: 'reports.view', orPermission: 'reports.view_own', section: 'Reports & Analytics' },
  { prefix: '/attendance/reports', permission: 'reports.view', section: 'HR Reports' },
  { prefix: '/attendance/employees', permission: 'employees.view', section: 'Employees' },
  { prefix: '/automations', permission: 'automation.read', section: 'Automations' },
  { prefix: '/activity', permission: 'activity.view', section: 'Activity' },
  { prefix: '/archive', permission: 'archive.view', section: 'Archive' },
  { prefix: '/trash', permission: 'trash.view', section: 'Trash' },
  { prefix: '/settings/tasks', permission: 'settings.update', orPermission: 'task.create', section: 'Tasks Settings' },
  { prefix: '/billing', permission: 'billing.view', section: 'Billing' },
  { prefix: '/workspaces', permission: 'workspaces.view', section: 'Workspaces' },
];

export function getRoutePermission(href?: string | null): { permission: string; section: string; orPermission?: string } | null {
  if (!href) return null;
  const path = href.split('?')[0];
  return ROUTE_PERMISSIONS.find((r) => path === r.prefix || path.startsWith(`${r.prefix}/`)) || null;
}

export function canOpenRoute(href: string | null | undefined, hasPermission: (key: string) => boolean): boolean {
  const rule = getRoutePermission(href);
  return !rule || hasPermission(rule.permission) || Boolean(rule.orPermission && hasPermission(rule.orPermission));
}
