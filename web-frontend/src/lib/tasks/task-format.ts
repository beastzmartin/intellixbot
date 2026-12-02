/** Pure formatting shared by the task table, list and dashboard (framework-free so it can be unit tested). */

export const PRIORITY_META: Record<string, { label: string; rank: number; tone: 'urgent' | 'high' | 'quiet' }> = {
  URGENT: { label: 'Urgent', rank: 4, tone: 'urgent' },
  HIGH: { label: 'High', rank: 3, tone: 'high' },
  MEDIUM: { label: 'Medium', rank: 2, tone: 'quiet' },
  LOW: { label: 'Low', rank: 1, tone: 'quiet' },
  NONE: { label: 'None', rank: 0, tone: 'quiet' },
};

export function priorityLabel(priority?: string | null): string {
  return PRIORITY_META[(priority || 'NONE').toUpperCase()]?.label || 'None';
}

/** Calendar parts of an instant in a timezone. */
function partsIn(date: Date, timeZone: string) {
  const f = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' });
  const [y, m, d] = f.format(date).split('-').map(Number);
  return { y, m, d, key: y * 10000 + m * 100 + d };
}

function safeZone(timeZone?: string | null): string {
  try {
    new Intl.DateTimeFormat('en', { timeZone: timeZone || 'UTC' });
    return timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}

/** Whole days from today to the date, counted in the given timezone (negative when past). */
export function daysFromToday(iso: string, timeZone?: string | null, now = new Date()): number {
  const tz = safeZone(timeZone);
  const a = partsIn(now, tz);
  const b = partsIn(new Date(iso), tz);
  return Math.round((Date.UTC(b.y, b.m - 1, b.d) - Date.UTC(a.y, a.m - 1, a.d)) / 86_400_000);
}

/** "Today", "Tomorrow", "Yesterday", "7 Dec", or "7 Dec 2027" outside the current year. */
export function formatDue(iso: string, timeZone?: string | null, now = new Date()): string {
  const tz = safeZone(timeZone);
  const diff = daysFromToday(iso, tz, now);
  if (diff === 0) return 'Today';
  if (diff === 1) return 'Tomorrow';
  if (diff === -1) return 'Yesterday';
  const sameYear = partsIn(new Date(iso), tz).y === partsIn(now, tz).y;
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: tz,
    day: 'numeric',
    month: 'short',
    ...(sameYear ? {} : { year: 'numeric' }),
  }).format(new Date(iso));
}

export type DueState = 'none' | 'done' | 'overdue' | 'today' | 'soon' | 'later';

export function dueState(
  task: { dueDate?: string | null; status?: { category?: string } | null },
  timeZone?: string | null,
  now = new Date(),
): DueState {
  if (!task.dueDate) return 'none';
  const cat = task.status?.category;
  if (cat === 'DONE' || cat === 'CANCELLED') return 'done';
  if (new Date(task.dueDate).getTime() < now.getTime()) return 'overdue';
  const diff = daysFromToday(task.dueDate, timeZone, now);
  if (diff <= 0) return 'today';
  return diff <= 3 ? 'soon' : 'later';
}

/** "just now", "5m ago", "3h ago", "2d ago", then a date. */
export function timeAgo(iso: string, now = new Date()): string {
  const s = Math.max(0, Math.floor((now.getTime() - new Date(iso).getTime()) / 1000));
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86_400) return `${Math.floor(s / 3600)}h ago`;
  if (s < 7 * 86_400) return `${Math.floor(s / 86_400)}d ago`;
  return new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' }).format(new Date(iso));
}

/** "In review" from "IN_REVIEW", "Pending approval" from "PENDING_APPROVAL". */
export function humanize(value?: string | null): string {
  if (!value) return '';
  const s = value.replace(/_/g, ' ').toLowerCase();
  return s.charAt(0).toUpperCase() + s.slice(1);
}

export interface TaskStats {
  open: number;
  overdue: number;
  awaitingApproval: number;
  completed: number;
}

/** Headline figures from the status counts the task query already returns. */
export function statsFromCounts(counts: Record<string, number | undefined>): TaskStats {
  const n = (k: string) => counts[k] || 0;
  return {
    open: n('PENDING') + n('IN_PROGRESS'),
    overdue: n('OVERDUE'),
    awaitingApproval: n('AWAITING_APPROVAL'),
    completed: n('COMPLETED'),
  };
}
