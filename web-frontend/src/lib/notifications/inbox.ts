import type { AppNotification, NotificationView } from '@/lib/api/notifications.api';

export const INBOX_VIEWS: Array<{ id: NotificationView | 'archived'; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'unread', label: 'Unread' },
  { id: 'mentions', label: 'Mentions' },
  { id: 'important', label: 'Important' },
  { id: 'needs_ack', label: 'Needs acknowledgement' },
  { id: 'archived', label: 'Archived' },
];

export const MODULE_FILTERS: Array<{ value: string; label: string }> = [
  { value: '', label: 'All modules' },
  { value: 'TASKS', label: 'Tasks' },
  { value: 'PROJECTS', label: 'Projects' },
  { value: 'APPROVALS', label: 'Approvals' },
  { value: 'DEPARTMENTS_EMPLOYEES', label: 'People & departments' },
  { value: 'ATTENDANCE', label: 'Attendance' },
  { value: 'HRMS', label: 'HR & payroll' },
  { value: 'IDEAS', label: 'Ideas' },
  { value: 'REPORTS', label: 'Reports' },
  { value: 'WORKSPACE_ACCOUNT', label: 'Workspace & account' },
];

export const PRIORITY_FILTERS: Array<{ value: string; label: string }> = [
  { value: '', label: 'Any priority' },
  { value: 'URGENT', label: 'Urgent' },
  { value: 'HIGH', label: 'High' },
  { value: 'MEDIUM', label: 'Medium' },
  { value: 'LOW', label: 'Low' },
];

/** Resource types a person can mute from the inbox (matches the server's allow-list). */
export const MUTABLE_RESOURCE_TYPES = new Set(['TASK', 'PROJECT', 'APPROVAL', 'IDEA', 'DEPARTMENT']);

/**
 * Only same-app paths are followed. A notification link that is absolute,
 * protocol-relative or a script URL falls back to a path built from the
 * resource, so a crafted deep link can never send someone off-site.
 */
export function isSafeInternalPath(path: string | null | undefined): path is string {
  if (!path || typeof path !== 'string') return false;
  if (!path.startsWith('/') || path.startsWith('//') || path.startsWith('/\\')) return false;
  return !/[\u0000-\u001f]/.test(path);
}

export function resolveNotificationTargetPath(n: Pick<AppNotification, 'deepLink' | 'resourceType' | 'resourceId'>): string {
  if (isSafeInternalPath(n.deepLink)) return n.deepLink;
  const type = (n.resourceType || '').toUpperCase();
  const id = n.resourceId ? encodeURIComponent(n.resourceId) : '';
  if (type === 'TASK' && id) return `/tasks/${id}`;
  if (type === 'PROJECT' && id) return `/projects/${id}`;
  if (type === 'MILESTONE') return '/projects';
  if (type === 'APPROVAL') return id ? `/approvals?request=${id}` : '/approvals';
  if (type === 'DEPARTMENT' && id) return `/departments/${id}`;
  if (type === 'LEAVE') return '/attendance/leave';
  if (type === 'ATTENDANCE') return '/attendance';
  if (type === 'INVITATION') return '/account?tab=invitations';
  if (type === 'IDEA') return id ? `/ideas?idea=${id}` : '/ideas';
  if (type === 'REPORT') return id ? `/reports?report=${id}` : '/reports';
  const hr = HR_RESOURCE_PATHS[type];
  if (hr) return hr;
  return '/notifications';
}

/**
 * HR and field resources open their module screen. These screens load the person's own records and
 * check access server-side, so no record id is put in the URL.
 */
export const HR_RESOURCE_PATHS: Record<string, string> = {
  HRMS_PAYSLIP: '/hrms/payroll/payslips',
  HRMS_PAYROLL: '/hrms/payroll',
  HRMS_LEAVE: '/hrms/leave',
  HRMS_EXPENSE: '/hrms/payroll/expenses',
  HRMS_LOAN: '/hrms/payroll/expenses',
  HRMS_ROSTER: '/hrms/shifts',
  HRMS_ROSTER_PUBLICATION: '/hrms/shifts',
  HRMS_SHIFT_ROSTER_ENTRY: '/hrms/shifts',
  HRMS_OPEN_SHIFT: '/hrms/shifts',
  HRMS_WORKFORCE_REQUEST: '/hrms/shifts',
  HRMS_EMPLOYEE: '/hrms/me',
  HRMS_DOCUMENT: '/hrms/documents',
  HRMS_POLICY: '/hrms/policies',
  HRMS_PERFORMANCE_REVIEW: '/hrms/performance',
  HRMS_TRAINING_ENROLLMENT: '/hrms/learning',
  HRMS_CERTIFICATION: '/hrms/learning',
  HRMS_ONBOARDING_TASK: '/hrms/onboarding',
  HRMS_ASSET_ASSIGNMENT: '/hrms/assets',
  HRMS_HELPDESK_TICKET: '/hrms/helpdesk',
  FIELD_CLIENT_VISIT: '/attendance/field',
  FIELD_LOCATION_AUTHORIZATION: '/attendance/field',
};

export interface NotificationGroup {
  key: string;
  latest: AppNotification;
  items: AppNotification[];
  unreadCount: number;
}

/**
 * Groups notifications about the same item (same resource) so a busy task
 * shows as one row with a count. Order follows each group's newest item.
 */
export function groupNotifications(list: AppNotification[]): NotificationGroup[] {
  const groups = new Map<string, NotificationGroup>();
  for (const n of list) {
    const groupable = n.resourceType && n.resourceId && MUTABLE_RESOURCE_TYPES.has(n.resourceType.toUpperCase());
    const key = groupable ? `${n.workspaceId}:${n.resourceType.toUpperCase()}:${n.resourceId}` : `single:${n.id}`;
    const g = groups.get(key);
    if (g) {
      g.items.push(n);
      if (!n.readAt) g.unreadCount += 1;
      if (new Date(n.createdAt).getTime() > new Date(g.latest.createdAt).getTime()) g.latest = n;
    } else {
      groups.set(key, { key, latest: n, items: [n], unreadCount: n.readAt ? 0 : 1 });
    }
  }
  return Array.from(groups.values()).sort(
    (a, b) => new Date(b.latest.createdAt).getTime() - new Date(a.latest.createdAt).getTime(),
  );
}

export function formatRelativeTime(isoString: string, now: number = Date.now()): string {
  const diff = Math.max(0, Math.floor((now - new Date(isoString).getTime()) / 1000));
  if (diff < 60) return 'just now';
  if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
  if (diff < 7 * 86400) return `${Math.floor(diff / 86400)}d ago`;
  return new Date(isoString).toLocaleDateString();
}

export function needsAcknowledgement(n: Pick<AppNotification, 'requiresAck' | 'acknowledgedAt'>): boolean {
  return Boolean(n.requiresAck && !n.acknowledgedAt);
}
