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
  /** Events the person adds to the Intellix.Bot calendar in Google become tasks; title and time edits flow back. */
  importFromGoogle: boolean;
  /** Workspace that new tasks from Google go to. Null: the only workspace in the filter, or the only one they have. */
  importWorkspaceId: string | null;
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
  importFromGoogle: true,
  importWorkspaceId: null,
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
    importFromGoogle: s.importFromGoogle !== false,
    importWorkspaceId: typeof s.importWorkspaceId === 'string' && s.importWorkspaceId.trim() ? s.importWorkspaceId.trim().slice(0, 64) : null,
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

/**
 * Pure rule: should this task be on this person's calendar right now? A task that came from a Google event stays
 * there whatever the filters say (they choose which app tasks go to Google, not which of the person's own events
 * may stay); it still leaves when it is completed, cancelled, deleted, archived or reassigned.
 */
export function decide(
  task: SyncTask | null,
  userId: string,
  s: CalendarSyncSettings,
  activeWorkspaceIds: Set<string>,
  now = new Date(),
  opts: { importedFromGoogle?: boolean } = {},
): SyncDecision {
  if (!task) return { sync: false, reason: 'Task no longer exists' };
  if (task.deletedAt) return { sync: false, reason: 'Task deleted' };
  if (task.isArchived) return { sync: false, reason: 'Task archived' };
  if (!task.assigneeIds.includes(userId)) return { sync: false, reason: 'No longer assigned to you' };
  if (!task.dueDate) return { sync: false, reason: 'No due date' };
  const cat = (task.statusCategory || '').toUpperCase();
  if (cat === 'DONE') return { sync: false, reason: 'Task completed' };
  if (cat === 'CANCELLED') return { sync: false, reason: 'Task cancelled' };
  if (!activeWorkspaceIds.has(task.workspaceId)) return { sync: false, reason: 'Not a member of the workspace' };
  if (opts.importedFromGoogle) return { sync: true };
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
    ctx.settings.importFromGoogle
      ? 'Title and time changes made here are copied to the task in Intellix.Bot.'
      : 'This event is managed by Intellix.Bot. Changes made here are replaced at the next sync.',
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

// ---- Google -> Intellix.Bot ------------------------------------------------------------------------------------

export const OVERDUE_PREFIX = 'Overdue · ';
const TITLE_MAX = 250;

export type ReadEvent =
  | { kind: 'skip'; id: string | null; reason: string }
  | { kind: 'cancelled'; id: string; managedTaskId: string | null }
  | {
      kind: 'event';
      id: string;
      managedTaskId: string | null;
      /** Summary as written in Google, trimmed; never empty. */
      title: string;
      description: string | null;
      allDay: boolean;
      /** All-day events: the local day (YYYY-MM-DD). */
      day: string | null;
      /** Timed events: the end, which is the task's deadline. */
      due: Date | null;
      minutes: number | null;
      timeZone: string;
    };

/** Reads one item of a Google events.list page. Pure. */
export function readEvent(ev: any, fallbackTimeZone: string): ReadEvent {
  const id = ev && typeof ev.id === 'string' && ev.id ? ev.id : null;
  if (!id) return { kind: 'skip', id: null, reason: 'No event id' };
  const managed = ev.extendedProperties?.private?.intellixTaskId;
  const managedTaskId = typeof managed === 'string' && managed ? managed : null;
  if (ev.status === 'cancelled') return { kind: 'cancelled', id, managedTaskId };
  if (ev.recurrence || ev.recurringEventId) return { kind: 'skip', id, reason: 'Repeating events are not imported' };
  const title = String(ev.summary || '').replace(/\s+/g, ' ').trim().slice(0, TITLE_MAX) || '(No title)';
  const description = typeof ev.description === 'string' && ev.description.trim() ? stripMarkup(ev.description).slice(0, 5000) : null;
  const timeZone = validTimeZone(ev.end?.timeZone) || validTimeZone(ev.start?.timeZone) || validTimeZone(fallbackTimeZone) || 'UTC';
  if (typeof ev.start?.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(ev.start.date)) {
    return { kind: 'event', id, managedTaskId, title, description, allDay: true, day: ev.start.date, due: null, minutes: null, timeZone };
  }
  const start = ev.start?.dateTime ? new Date(ev.start.dateTime) : null;
  const end = ev.end?.dateTime ? new Date(ev.end.dateTime) : start;
  if (!start || !end || Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return { kind: 'skip', id, reason: 'The event has no usable time' };
  const minutes = Math.max(0, Math.round((end.getTime() - start.getTime()) / 60_000));
  return { kind: 'event', id, managedTaskId, title, description, allDay: false, day: null, due: end, minutes, timeZone };
}

/** An exact moment that the task deadline parser never mistakes for a date-only value. */
export function instantForApi(d: Date): string {
  return d.toISOString().replace(/Z$/, '+00:00');
}

const clampMinutes = (m: number) => Math.min(480, Math.max(5, Math.round(m)));

/** Fields for a new task made from a Google event. */
export function taskInputFromEvent(e: Extract<ReadEvent, { kind: 'event' }>) {
  return e.allDay
    ? { title: e.title, description: e.description || undefined, dueDate: e.day as string, isAllDay: true, dueTimezone: e.timeZone }
    : {
        title: e.title,
        description: e.description || undefined,
        dueDate: instantForApi(e.due as Date),
        isAllDay: false,
        dueTimezone: e.timeZone,
        estimatedMinutes: e.minutes !== null ? clampMinutes(e.minutes) : undefined,
      };
}

/**
 * What to change on a task so it matches its event after the person edited the event in Google. Null when they
 * already match, which is also what happens when the event was just written from the task: that is the loop guard.
 */
export function eventChanges(
  task: SyncTask,
  e: Extract<ReadEvent, { kind: 'event' }>,
  ctx: { settings: CalendarSyncSettings; userTimeZone: string },
): { title?: string; dueDate?: string; isAllDay?: boolean; dueTimezone?: string; estimatedMinutes?: number } | null {
  const patch: { title?: string; dueDate?: string; isAllDay?: boolean; dueTimezone?: string; estimatedMinutes?: number } = {};
  const title = e.title.startsWith(OVERDUE_PREFIX) ? e.title.slice(OVERDUE_PREFIX.length).trim() || task.title : e.title;
  // The event title may be the task title cut short; only a real edit counts
  const current = task.title.replace(/\s+/g, ' ').trim();
  if (title !== current && !(title.length >= TITLE_MAX - OVERDUE_PREFIX.length - 1 && current.startsWith(title))) patch.title = title;

  const tz = validTimeZone(ctx.settings.timezone) || validTimeZone(task.dueTimezone) || validTimeZone(ctx.userTimeZone) || 'UTC';
  if (e.allDay) {
    if (!task.isAllDay || !task.dueDate || datePartIn(task.dueDate, tz) !== e.day) {
      Object.assign(patch, { dueDate: e.day as string, isAllDay: true, dueTimezone: tz });
    }
  } else {
    const due = e.due as Date;
    if (task.isAllDay || !task.dueDate || Math.abs(task.dueDate.getTime() - due.getTime()) >= 60_000) {
      Object.assign(patch, { dueDate: instantForApi(due), isAllDay: false, dueTimezone: e.timeZone });
    }
    if (e.minutes !== null) {
      const shown = clampMinutes(task.estimatedMinutes || ctx.settings.defaultDurationMinutes);
      const wanted = clampMinutes(e.minutes);
      if (wanted !== shown) patch.estimatedMinutes = wanted;
    }
  }
  return Object.keys(patch).length ? patch : null;
}
