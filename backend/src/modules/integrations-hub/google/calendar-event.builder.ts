import * as crypto from 'crypto';
import { DEFAULT_CALENDAR_REMINDERS } from '../catalog';

/** What a person chose to put on their calendar. Empty lists mean "all". */
export interface CalendarSyncSettings {
  calendarId?: string;
  calendarName?: string;
  timezone?: string | null;
  reminders: number[];
  workspaceIds: string[];
  projectIds: string[];
  departmentIds: string[];
  priorities: string[];
  statusCategories: string[];
  includeOverdue: boolean;
  markOverdue: boolean;
  autoSync: boolean;
  removeCalendarOnDisconnect: boolean;
  defaultDurationMinutes: number;
}

export const DEFAULT_SYNC_SETTINGS: CalendarSyncSettings = {
  reminders: DEFAULT_CALENDAR_REMINDERS,
  workspaceIds: [],
  projectIds: [],
  departmentIds: [],
  priorities: [],
  statusCategories: ['NOT_STARTED', 'ACTIVE'],
  includeOverdue: true,
  markOverdue: true,
  autoSync: true,
  removeCalendarOnDisconnect: true,
  defaultDurationMinutes: 30,
  timezone: null,
};

export function normalizeSettings(raw: Partial<CalendarSyncSettings> | null | undefined): CalendarSyncSettings {
  const s = { ...DEFAULT_SYNC_SETTINGS, ...(raw || {}) };
  const list = (v: unknown) => (Array.isArray(v) ? v.map(String).filter(Boolean).slice(0, 200) : []);
  const reminders = Array.isArray(s.reminders) ? s.reminders : DEFAULT_CALENDAR_REMINDERS;
  return {
    ...s,
    reminders: [...new Set(reminders.map((m) => Math.round(Number(m))).filter((m) => Number.isFinite(m) && m >= 0 && m <= 40320))]
      .sort((a, b) => a - b)
      .slice(0, 5),
    workspaceIds: list(s.workspaceIds),
    projectIds: list(s.projectIds),
    departmentIds: list(s.departmentIds),
    priorities: list(s.priorities).map((p) => p.toUpperCase()),
    statusCategories: list(s.statusCategories).map((p) => p.toUpperCase()).filter((c) => c === 'NOT_STARTED' || c === 'ACTIVE'),
    includeOverdue: s.includeOverdue !== false,
    markOverdue: s.markOverdue !== false,
    autoSync: s.autoSync !== false,
    removeCalendarOnDisconnect: s.removeCalendarOnDisconnect !== false,
    defaultDurationMinutes: Math.min(480, Math.max(5, Math.round(Number(s.defaultDurationMinutes) || 30))),
  };
}

export interface SyncTask {
  id: string;
  workspaceId: string;
  workspaceName?: string | null;
  taskKey: string;
  title: string;
  description?: string | null;
  priority: string;
  dueDate: Date | null;
  startDate?: Date | null;
  isAllDay: boolean;
  dueTimezone?: string | null;
  estimatedMinutes?: number | null;
  projectId: string | null;
  projectName?: string | null;
  departmentIds: string[];
  statusName?: string | null;
  statusCategory: string;
  assigneeIds: string[];
  deletedAt: Date | null;
  isArchived: boolean;
  recurrenceSummary?: string | null;
}

export type SyncDecision = { sync: true } | { sync: false; reason: string };

/** Pure rule: should this task be on this person's calendar right now? */
export function decide(task: SyncTask | null, userId: string, s: CalendarSyncSettings, activeWorkspaceIds: Set<string>, now = new Date()): SyncDecision {
  if (!task) return { sync: false, reason: 'Task no longer exists' };
  if (task.deletedAt) return { sync: false, reason: 'Task deleted' };
  if (task.isArchived) return { sync: false, reason: 'Task archived' };
  if (!task.assigneeIds.includes(userId)) return { sync: false, reason: 'No longer assigned to you' };
  if (!task.dueDate) return { sync: false, reason: 'No due date' };
  const cat = (task.statusCategory || '').toUpperCase();
  if (cat === 'DONE') return { sync: false, reason: 'Task completed' };
  if (cat === 'CANCELLED') return { sync: false, reason: 'Task cancelled' };
  if (!activeWorkspaceIds.has(task.workspaceId)) return { sync: false, reason: 'Not a member of the workspace' };
  if (s.workspaceIds.length && !s.workspaceIds.includes(task.workspaceId)) return { sync: false, reason: 'Workspace filtered out' };
  if (s.projectIds.length && !(task.projectId && s.projectIds.includes(task.projectId))) return { sync: false, reason: 'Project filtered out' };
  if (s.departmentIds.length && !task.departmentIds.some((d) => s.departmentIds.includes(d))) return { sync: false, reason: 'Department filtered out' };
  if (s.priorities.length && !s.priorities.includes((task.priority || 'NONE').toUpperCase())) return { sync: false, reason: 'Priority filtered out' };
  if (s.statusCategories.length && !s.statusCategories.includes(cat)) return { sync: false, reason: 'Status filtered out' };
  if (!s.includeOverdue && task.dueDate.getTime() < now.getTime()) return { sync: false, reason: 'Overdue tasks are not synced' };
  return { sync: true };
}

/** Deterministic Google event id (base32hex alphabet) so a retried insert can never create a second event. */
export function eventIdFor(connectionId: string, taskId: string): string {
  return `itb${crypto.createHash('sha256').update(`${connectionId}:${taskId}`).digest('hex').slice(0, 40)}`;
}

function datePartIn(date: Date, timeZone: string): string {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(date);
    const get = (t: string) => parts.find((p) => p.type === t)?.value;
    return `${get('year')}-${get('month')}-${get('day')}`;
  } catch {
    return date.toISOString().slice(0, 10);
  }
}

function addDays(ymd: string, days: number): string {
  const d = new Date(`${ymd}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function validTimeZone(tz: string | null | undefined): string | null {
  if (!tz) return null;
  try {
    new Intl.DateTimeFormat('en', { timeZone: tz });
    return tz;
  } catch {
    return null;
  }
}

const PRIORITY_COLOR: Record<string, string> = { URGENT: '11', HIGH: '6', MEDIUM: '5', LOW: '2' };

/** Google Calendar event body for a task. Pure; the hash of this body decides whether Google is called. */
export function buildEvent(
  task: SyncTask,
  ctx: { settings: CalendarSyncSettings; userTimeZone: string; webUrl: string; connectionId: string; now?: Date },
) {
  const now = ctx.now || new Date();
  const tz = validTimeZone(ctx.settings.timezone) || validTimeZone(task.dueTimezone) || validTimeZone(ctx.userTimeZone) || 'UTC';
  const due = task.dueDate as Date;
  const overdue = due.getTime() < now.getTime();
  const prefix = overdue && ctx.settings.markOverdue ? 'Overdue · ' : '';
  const link = `${ctx.webUrl}/tasks/${encodeURIComponent(task.id)}`;
  const lines = [
    `${task.taskKey} · ${humanPriority(task.priority)} priority${task.statusName ? ` · ${task.statusName}` : ''}`,
    task.projectName ? `Project: ${task.projectName}` : null,
    task.workspaceName ? `Workspace: ${task.workspaceName}` : null,
    task.recurrenceSummary ? `Repeats: ${task.recurrenceSummary}` : null,
    '',
    task.description ? stripMarkup(task.description).slice(0, 1500) : null,
    '',
    `Open in Intellix.Bot: ${link}`,
    'This event is managed by Intellix.Bot. Changes made here are replaced at the next sync.',
  ].filter((l) => l !== null);

  let start: Record<string, string>;
  let end: Record<string, string>;
  if (task.isAllDay) {
    const day = datePartIn(due, tz);
    start = { date: day };
    end = { date: addDays(day, 1) };
  } else {
    const minutes = Math.min(480, Math.max(5, task.estimatedMinutes || ctx.settings.defaultDurationMinutes));
    const startAt = new Date(due.getTime() - minutes * 60_000);
    start = { dateTime: startAt.toISOString(), timeZone: tz };
    end = { dateTime: due.toISOString(), timeZone: tz };
  }

  const body = {
    summary: `${prefix}${task.title}`.slice(0, 250),
    description: lines.join('\n'),
    start,
    end,
    transparency: 'transparent',
    colorId: overdue ? '11' : PRIORITY_COLOR[(task.priority || '').toUpperCase()] || undefined,
    reminders: {
      useDefault: false,
      overrides: ctx.settings.reminders.map((minutes) => ({ method: 'popup', minutes })),
    },
    source: { title: 'Intellix.Bot', url: link },
    extendedProperties: { private: { intellixTaskId: task.id, intellixWorkspaceId: task.workspaceId } },
  };
  return { body, hash: hashEvent(body), timeZone: tz, overdue };
}

export function hashEvent(body: unknown): string {
  return crypto.createHash('sha256').update(JSON.stringify(body)).digest('hex');
}

function humanPriority(p: string) {
  const v = (p || 'NONE').toUpperCase();
  return v === 'NONE' ? 'No' : v.charAt(0) + v.slice(1).toLowerCase();
}

function stripMarkup(s: string) {
  return s.replace(/<[^>]+>/g, ' ').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
}
