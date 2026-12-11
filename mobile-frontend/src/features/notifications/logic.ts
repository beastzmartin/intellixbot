/**
 * Repo unit 13 — pure inbox rules (no I/O; unit-tested).
 */

import type {DeepLinkTarget} from '../../infrastructure/deep-linking';

import type {AppNotification, PreferenceRow} from './schemas';

// ------------------------------------------------------------ tabs and filters

export type InboxTab = 'all' | 'unread' | 'mentions' | 'important' | 'needs_ack' | 'archived';
export const INBOX_PAGE_SIZE = 30;

/**
 * Each tab is a server filter, never a client-side filter of a partial page.
 * Mentions, Important and Needs acknowledgement are server views (Engine V2):
 * mentions also match `*.mentioned` events, important means high, urgent or
 * required by the workspace.
 */
export function tabQuery(
  tab: InboxTab,
  filters: {category?: string | null; workspaceId?: string | null},
): {view?: 'mentions' | 'important' | 'needs_ack'; unreadOnly?: boolean; isArchived?: boolean; category?: string; workspaceId?: string} {
  const base = {
    ...(filters.workspaceId != null ? {workspaceId: filters.workspaceId} : {}),
    ...(filters.category != null && tab !== 'mentions' ? {category: filters.category} : {}),
  };
  switch (tab) {
    case 'all':
      return base;
    case 'unread':
      return {...base, unreadOnly: true};
    case 'mentions':
      return {...base, view: 'mentions'};
    case 'important':
      return {...base, view: 'important'};
    case 'needs_ack':
      return {...base, view: 'needs_ack'};
    case 'archived':
      return {...base, isArchived: true};
  }
}

export const isMention = (n: Pick<AppNotification, 'category' | 'eventKey'>): boolean => n.category === 'MENTION' || (n.eventKey ?? '').endsWith('.mentioned');
export const isImportant = (n: Pick<AppNotification, 'priority' | 'isMandatory'>): boolean => n.priority === 'HIGH' || n.priority === 'URGENT' || n.isMandatory === true;
export const needsAck = (n: Pick<AppNotification, 'requiresAck' | 'acknowledgedAt'>): boolean => n.requiresAck === true && n.acknowledgedAt == null;

/** Resource types a person may mute (server allow-list). */
export const MUTABLE_TYPES: ReadonlySet<string> = new Set(['TASK', 'PROJECT', 'APPROVAL', 'IDEA', 'DEPARTMENT']);
export const canMute = (n: Pick<AppNotification, 'resourceType' | 'resourceId' | 'workspaceId'>): boolean =>
  n.resourceId != null && n.workspaceId != null && MUTABLE_TYPES.has((n.resourceType ?? '').toUpperCase());

/** Categories offered as inbox filters (notification-event-registry.ts categories). */
export const NOTIFICATION_CATEGORIES = [
  'ASSIGNMENT',
  'MENTION',
  'COMMENT',
  'TASK_UPDATE',
  'STATUS_CHANGE',
  'REMINDER',
  'APPROVAL',
  'ESCALATION',
  'PROJECT_UPDATE',
  'DEPARTMENT_UPDATE',
  'IDEA_UPDATE',
  'HR',
  'REPORT',
  'MEMBERSHIP',
  'INVITATION',
  'ANNOUNCEMENT',
  'SECURITY',
  'BILLING',
] as const;

export const categoryLabel = (c: string): string => c.charAt(0) + c.slice(1).toLowerCase().replace(/_/g, ' ');

// ------------------------------------------------------------ merging (dedupe by id)

/**
 * Pages and live answers merge by id; the newer copy of an item wins, so a
 * duplicate socket event or an overlapping page can never show twice.
 * Newest first.
 */
export function mergeNotifications(current: ReadonlyArray<AppNotification>, incoming: ReadonlyArray<AppNotification>): AppNotification[] {
  const byId = new Map<string, AppNotification>();
  for (const n of current) {
    byId.set(n.id, n);
  }
  for (const n of incoming) {
    byId.set(n.id, n);
  }
  return [...byId.values()].sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0));
}

/** Whether an item still belongs in a tab after a local change (read/archive). */
export function belongsInTab(n: AppNotification, tab: InboxTab): boolean {
  if (tab === 'archived') {
    return n.archivedAt != null;
  }
  if (n.archivedAt != null) {
    return false;
  }
  if (tab === 'unread') {
    return n.readAt == null;
  }
  if (tab === 'mentions') {
    return isMention(n);
  }
  if (tab === 'important') {
    return isImportant(n);
  }
  if (tab === 'needs_ack') {
    return needsAck(n);
  }
  return true;
}

/** Optimistic local copy after an action (the server answer replaces it). */
export function applyLocal(n: AppNotification, action: 'read' | 'unread' | 'archive' | 'restore', now: string): AppNotification {
  switch (action) {
    case 'read':
      return {...n, readAt: n.readAt ?? now};
    case 'unread':
      return {...n, readAt: null};
    case 'archive':
      return {...n, archivedAt: now};
    case 'restore':
      return {...n, archivedAt: null};
  }
}

// ------------------------------------------------------------ realtime

/** Events that change the inbox or the counts (realtime.gateway.ts: user room `user:{id}`). */
export const NOTIFICATION_EVENT_TYPES: ReadonlySet<string> = new Set(['notification.created', 'notification.read', 'notification.updated', 'notification.unread_count.changed']);

export function isNotificationEvent(eventType: string): boolean {
  return NOTIFICATION_EVENT_TYPES.has(eventType);
}

/**
 * Remembers recently seen event ids so a redelivered event (reconnect, a
 * second socket) triggers at most one refresh. Bounded LRU.
 */
export class SeenEvents {
  private readonly seen = new Map<string, true>();
  constructor(private readonly max = 200) {}

  /** True when this id is new (and records it). Events without an id always count as new. */
  first(id: string | null | undefined): boolean {
    if (id == null || id === '') {
      return true;
    }
    if (this.seen.has(id)) {
      return false;
    }
    this.seen.set(id, true);
    if (this.seen.size > this.max) {
      const oldest = this.seen.keys().next().value;
      if (oldest !== undefined) {
        this.seen.delete(oldest);
      }
    }
    return true;
  }
}

// ------------------------------------------------------------ tap targets

/**
 * Invitations belong to the account, not to a workspace the person is in yet, so they open
 * Received invitations (which re-checks every invitation with the server) instead of a tenant screen.
 */
export function isInvitationNotification(n: Pick<AppNotification, 'resourceType'>): boolean {
  const t = (n.resourceType ?? '').toLowerCase();
  return t === 'invitation' || t === 'workspace_invitation' || t === 'organization_invitation';
}

/**
 * The entity a notification points at, as an existing in-app destination.
 * Unknown resources open nothing (the inbox row is the whole message).
 */
export function notificationTarget(n: Pick<AppNotification, 'resourceType' | 'resourceId' | 'workspaceId'>): DeepLinkTarget | null {
  const id = n.resourceId ?? null;
  const workspaceId = n.workspaceId ?? undefined;
  switch ((n.resourceType ?? '').toLowerCase()) {
    case 'task':
      return id != null ? {kind: 'task', workspaceId, taskId: id} : null;
    case 'project':
      return id != null ? {kind: 'project', workspaceId, projectId: id} : null;
    case 'approval':
    case 'approval_request':
      return id != null ? {kind: 'approval', workspaceId, approvalId: id} : {kind: 'approvals_home', workspaceId};
    case 'idea':
      return id != null ? {kind: 'idea', workspaceId, ideaId: id} : {kind: 'ideas_home', workspaceId};
    case 'leave_request':
    case 'leave':
    case 'hrms_leave':
      return {kind: 'leave_home', workspaceId};
    case 'milestone':
      // The id is the milestone's; the project list is the nearest safe screen.
      return {kind: 'projects_home', workspaceId};
    case 'attendance':
    case 'attendance_record':
    case 'attendance_correction':
    case 'attendance_dispute':
    case 'verification_review':
      return {
        kind: 'attendance_home',
        workspaceId,
        tab: (n.resourceType ?? '').toLowerCase().includes('review')
          ? 'approvals'
          : (n.resourceType ?? '').toLowerCase().includes('correction') ||
              (n.resourceType ?? '').toLowerCase().includes('dispute')
            ? 'requests'
            : 'history',
        ...(id != null ? {recordId: id} : {}),
      };
    case 'hrms_workforce_request':
      return {kind: 'attendance_home', workspaceId, tab: 'requests', ...(id != null ? {requestId: id} : {})};
    case 'field_client_visit':
    case 'field_location_authorization':
      return {kind: 'attendance_home', workspaceId, tab: 'field'};
    case 'hrms_roster':
    case 'hrms_roster_publication':
    case 'hrms_open_shift':
    case 'hrms_shift_roster_entry':
      return {kind: 'hrms_home', workspaceId, tab: 'shifts'};
    case 'hrms_policy':
      return {kind: 'hrms_home', workspaceId, tab: 'policies'};
    case 'hrms_payslip':
    case 'hrms_payroll':
      return {kind: 'hrms_home', workspaceId, tab: 'payslips'};
    case 'hrms_expense':
    case 'hrms_loan':
    case 'hrms_employee':
    case 'hrms_document':
    case 'hrms_profile_correction':
      return {kind: 'hrms_home', workspaceId, tab: 'self_service'};
    case 'report':
    case 'generated_report':
      return id != null ? {kind: 'report', workspaceId, reportId: id} : {kind: 'reports_home', workspaceId};
    case 'checklist':
      return {kind: 'checklist_reviews', workspaceId};
    default:
      return null;
  }
}

export type TapDecision =
  | {kind: 'open'; target: DeepLinkTarget}
  | {kind: 'switch'; target: DeepLinkTarget; workspaceId: string}
  | {kind: 'no-target'}
  | {kind: 'not-member'};

/**
 * Same workspace → open. Another workspace the person still belongs to →
 * ask before switching. A workspace not in their list (revoked) → safe
 * message, no navigation.
 */
export function decideTap(target: DeepLinkTarget | null, activeWorkspaceId: string, memberWorkspaceIds: ReadonlySet<string>): TapDecision {
  if (target == null) {
    return {kind: 'no-target'};
  }
  const ws = target.workspaceId;
  if (ws == null || ws === activeWorkspaceId) {
    return {kind: 'open', target};
  }
  if (!memberWorkspaceIds.has(ws)) {
    return {kind: 'not-member'};
  }
  return {kind: 'switch', target, workspaceId: ws};
}

// ------------------------------------------------------------ snooze

export function snoozeOptions(now: Date): Array<{label: string; until: Date}> {
  const at = (h: number, addDays: number): Date => {
    const d = new Date(now);
    d.setDate(d.getDate() + addDays);
    d.setHours(h, 0, 0, 0);
    return d;
  };
  return [
    {label: 'In 1 hour', until: new Date(now.getTime() + 3_600_000)},
    {label: 'In 3 hours', until: new Date(now.getTime() + 3 * 3_600_000)},
    {label: 'Tomorrow 9:00', until: at(9, 1)},
    {label: 'Next week', until: at(9, 7)},
  ];
}

// ------------------------------------------------------------ preferences and quiet hours

export const PREFERENCE_CHANNELS = ['IN_APP', 'EMAIL', 'WHATSAPP', 'MOBILE_PUSH'] as const;
export type PreferenceChannel = (typeof PREFERENCE_CHANNELS)[number];
export const CHANNEL_LABELS: Readonly<Record<PreferenceChannel, string>> = {IN_APP: 'In app', EMAIL: 'Email', WHATSAPP: 'WhatsApp', MOBILE_PUSH: 'Push'};

/** Categories whose messages the server always sends (classification MANDATORY). */
export const MANDATORY_CATEGORIES: ReadonlySet<string> = new Set(['SECURITY']);

export interface MatrixCell {
  enabled: boolean;
  /** True when the person set it; false means the workspace / event default applies. */
  overridden: boolean;
  locked: boolean;
}

/** Category × channel matrix from the person's overrides (eventKey "*" for the category). */
export function preferenceMatrix(rows: ReadonlyArray<PreferenceRow>, workspaceId: string | null): Record<string, Record<PreferenceChannel, MatrixCell>> {
  const out: Record<string, Record<PreferenceChannel, MatrixCell>> = {};
  for (const category of NOTIFICATION_CATEGORIES) {
    const cells = {} as Record<PreferenceChannel, MatrixCell>;
    for (const channel of PREFERENCE_CHANNELS) {
      const pick = (ws: string | null): PreferenceRow | undefined => rows.find(r => r.category === category && r.channel === channel && (r.eventKey === '*' || r.eventKey === '') && (r.workspaceId ?? null) === ws);
      const row = (workspaceId != null ? pick(workspaceId) : undefined) ?? pick(null);
      const locked = MANDATORY_CATEGORIES.has(category) && channel === 'IN_APP';
      cells[channel] = {enabled: locked ? true : row?.enabled ?? channel === 'IN_APP', overridden: row != null, locked};
    }
    out[category] = cells;
  }
  return out;
}

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
export const isTime = (v: string): boolean => HHMM.test(v);

/**
 * The server stores any time zone string, so the app checks it is a real IANA
 * zone before saving (Intl throws a RangeError for unknown zones).
 */
export function isIanaTimeZone(tz: string): boolean {
  if (!/^[A-Za-z_]+(\/[A-Za-z0-9_+-]+)*$/.test(tz)) {
    return false;
  }
  try {
    new Intl.DateTimeFormat('en-US', {timeZone: tz});
    return true;
  } catch {
    return false;
  }
}

export function validateQuietHours(q: {enabled: boolean; startTime: string; endTime: string; timezone: string}): string | null {
  if (!q.enabled) {
    return null;
  }
  if (!isTime(q.startTime) || !isTime(q.endTime)) {
    return 'Use 24-hour times such as 22:00.';
  }
  if (q.startTime === q.endTime) {
    return 'Start and end must differ.';
  }
  if (!isIanaTimeZone(q.timezone)) {
    return 'Use a time zone such as Asia/Kolkata.';
  }
  return null;
}
