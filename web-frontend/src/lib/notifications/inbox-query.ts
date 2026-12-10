import type { NotificationQuery } from '../api/notifications.api';

/** Inbox tabs: the server's views, plus two category shortcuts. */
export type InboxTab = 'all' | 'unread' | 'mentions' | 'assigned' | 'important' | 'needs_ack' | 'reminders' | 'archived';

export const INBOX_TABS: Array<{ id: InboxTab; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'unread', label: 'Unread' },
  { id: 'mentions', label: 'Mentions' },
  { id: 'assigned', label: 'Assigned to me' },
  { id: 'important', label: 'Important' },
  { id: 'needs_ack', label: 'Needs acknowledgement' },
  { id: 'reminders', label: 'Reminders' },
  { id: 'archived', label: 'Archived' },
];

/**
 * Query for one inbox tab. Assignment notices use the registry category `ASSIGNMENT`
 * (there is no `TASK_ASSIGNED` category); mentions use the server's `mentions` view, which
 * also matches `*.mentioned` events.
 */
export function buildInboxQuery(
  tab: InboxTab,
  opts: { workspaceId?: string; module?: string; priority?: string; search?: string; limit?: number },
): NotificationQuery {
  const q: NotificationQuery = {
    limit: opts.limit ?? 50,
    isArchived: tab === 'archived',
    ...(opts.workspaceId ? { workspaceId: opts.workspaceId } : {}),
    ...(opts.module ? { module: opts.module } : {}),
    ...(opts.priority ? { priority: opts.priority } : {}),
    ...(opts.search?.trim() ? { search: opts.search.trim() } : {}),
  };
  switch (tab) {
    case 'unread':
    case 'mentions':
    case 'important':
    case 'needs_ack':
      q.view = tab;
      break;
    case 'assigned':
      q.category = 'ASSIGNMENT';
      break;
    case 'reminders':
      q.category = 'REMINDER';
      break;
    default:
      break;
  }
  return q;
}
