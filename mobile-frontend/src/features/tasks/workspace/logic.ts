/**
 * Pure logic for the Tasks workspace: request building, grouping, labels and
 * counts. Every field sent matches TaskQueryDto (backend tasks/dto/task.dto.ts);
 * nothing here computes permissions or invents data.
 */

import type {TaskRow, TaskStatus} from '../api/schemas';

/**
 * Primary scopes (segmented control) plus secondary views from the task menu. All map onto
 * `POST /tasks/query` scope/mineMode, which the server applies on top of read access.
 */
export type TaskScopeTab = 'all' | 'mine' | 'created' | 'assigned_by_me' | 'watching' | 'team';
export const PRIMARY_SCOPE_TABS: ReadonlyArray<TaskScopeTab> = ['all', 'mine', 'created'];
export const SECONDARY_SCOPE_NAMES: Record<'assigned_by_me' | 'watching' | 'team', string> = {
  assigned_by_me: 'Assigned by me',
  watching: 'Watching',
  team: 'Team tasks',
};
export type ApprovalFilter = 'AWAITING_APPROVAL' | 'CHANGES_REQUESTED';
export const APPROVAL_NAMES: Record<ApprovalFilter, string> = {AWAITING_APPROVAL: 'Awaiting approval', CHANGES_REQUESTED: 'Changes requested'};
export type TaskLayout = 'list' | 'board';
export type GroupKey = 'status' | 'due' | 'priority' | 'project' | 'assignee';
export type SortKey = 'OVERDUE_FIRST' | 'DUE_DATE' | 'PRIORITY' | 'NEWEST' | 'RECENTLY_UPDATED' | 'ALPHABETICAL';
export type DueFilter = 'overdue' | 'today' | 'next7';
export type CompletionFilter = 'PENDING' | 'IN_PROGRESS' | 'COMPLETED';

export interface Named {
  id: string;
  name: string;
}

export interface TaskFilters {
  statuses: Named[];
  priorities: string[];
  assignee: Named | null;
  project: Named | null;
  due: DueFilter | null;
  completion: CompletionFilter | null;
  /** Optional so views saved before these filters existed still load. */
  recurring?: boolean;
  needsProof?: boolean;
  approval?: ApprovalFilter | null;
}

export const EMPTY_FILTERS: TaskFilters = {statuses: [], priorities: [], assignee: null, project: null, due: null, completion: null, recurring: false, needsProof: false, approval: null};

export const PAGE_SIZE = 50;

export const PRIORITY_NAMES: Record<string, string> = {URGENT: 'Urgent', HIGH: 'High', MEDIUM: 'Medium', LOW: 'Low', NONE: 'No priority'};
export const DUE_NAMES: Record<DueFilter, string> = {overdue: 'Overdue', today: 'Due today', next7: 'Next 7 days'};
export const COMPLETION_NAMES: Record<CompletionFilter, string> = {PENDING: 'Not started', IN_PROGRESS: 'In progress', COMPLETED: 'Completed'};
export const GROUP_NAMES: Record<GroupKey, string> = {status: 'Status', due: 'Due date', priority: 'Priority', project: 'Project', assignee: 'Assignee'};
export const SORT_NAMES: Record<SortKey, string> = {
  OVERDUE_FIRST: 'Urgency',
  DUE_DATE: 'Due date',
  PRIORITY: 'Priority',
  NEWEST: 'Newest',
  RECENTLY_UPDATED: 'Recently updated',
  ALPHABETICAL: 'A to Z',
};

export interface TaskQueryBody {
  scope?: 'ALL' | 'MINE' | 'DEPT';
  mineMode?: 'ASSIGNED_TO_ME' | 'CREATED_BY_ME' | 'ASSIGNED_BY_ME' | 'FOLLOWING';
  isRecurring?: boolean;
  requiresCompletionProof?: boolean;
  includeSubtasks?: boolean;
  statusIds?: string[];
  priorities?: string[];
  assigneeId?: string;
  projectId?: string;
  statusFilter?: string;
  presetKey?: string;
  dueAfter?: string;
  dueBefore?: string;
  search?: string;
  sortBy?: SortKey | 'RECENTLY_COMPLETED';
  limit?: number;
  offset?: number;
  includeCounts?: boolean;
}

export function scopeBody(tab: TaskScopeTab): TaskQueryBody {
  if (tab === 'mine') {
    // Assigned subtasks are personal work too (GET /me/tasks included them).
    return {scope: 'MINE', mineMode: 'ASSIGNED_TO_ME', includeSubtasks: true};
  }
  if (tab === 'created') {
    return {scope: 'MINE', mineMode: 'CREATED_BY_ME'};
  }
  if (tab === 'assigned_by_me') {
    return {scope: 'MINE', mineMode: 'ASSIGNED_BY_ME'};
  }
  if (tab === 'watching') {
    return {scope: 'MINE', mineMode: 'FOLLOWING'};
  }
  if (tab === 'team') {
    return {scope: 'DEPT'};
  }
  return {scope: 'ALL'};
}

export function buildQuery(args: {
  tab: TaskScopeTab;
  filters: TaskFilters;
  search: string;
  sort: SortKey;
  offset: number;
  limit?: number;
  now?: Date;
}): TaskQueryBody {
  const {tab, filters, offset} = args;
  const body: TaskQueryBody = {...scopeBody(tab), sortBy: args.sort, offset, limit: args.limit ?? PAGE_SIZE};
  const search = args.search.trim();
  if (search !== '') {
    body.search = search;
  }
  if (filters.statuses.length > 0) {
    body.statusIds = filters.statuses.map(s => s.id);
  }
  if (filters.priorities.length > 0) {
    body.priorities = [...filters.priorities];
  }
  // My Tasks is already limited to the signed-in person.
  if (filters.assignee != null && tab !== 'mine') {
    body.assigneeId = filters.assignee.id;
  }
  if (filters.project != null) {
    body.projectId = filters.project.id;
  }
  if (filters.completion != null) {
    body.statusFilter = filters.completion;
  }
  if (filters.recurring === true) {
    body.isRecurring = true;
  }
  if (filters.needsProof === true) {
    body.requiresCompletionProof = true;
  }
  const approval = filters.approval ?? null;
  if (approval != null) {
    body.presetKey = approval;
  }
  if (filters.due === 'overdue') {
    body.statusFilter = 'OVERDUE';
  } else if (filters.due === 'today' && approval == null) {
    body.presetKey = 'DUE_TODAY';
  } else if (filters.due === 'today') {
    // The approval preset already uses presetKey: ask for today's window by date instead.
    const now = args.now ?? new Date();
    const start = new Date(now);
    start.setHours(0, 0, 0, 0);
    const end = new Date(start);
    end.setHours(23, 59, 59, 999);
    body.dueAfter = start.toISOString();
    body.dueBefore = end.toISOString();
  } else if (filters.due === 'next7') {
    const now = args.now ?? new Date();
    const start = new Date(now);
    start.setHours(0, 0, 0, 0);
    const end = new Date(start);
    end.setDate(end.getDate() + 7);
    end.setHours(23, 59, 59, 999);
    body.dueAfter = start.toISOString();
    body.dueBefore = end.toISOString();
  }
  return body;
}

export interface FilterChip {
  key: string;
  label: string;
  next: TaskFilters;
}

/** One removable chip per active filter; `next` is the filter set without it. */
export function filterChips(f: TaskFilters): FilterChip[] {
  const chips: FilterChip[] = [];
  for (const s of f.statuses) {
    chips.push({key: `status-${s.id}`, label: s.name, next: {...f, statuses: f.statuses.filter(x => x.id !== s.id)}});
  }
  for (const p of f.priorities) {
    chips.push({key: `priority-${p}`, label: PRIORITY_NAMES[p] ?? p, next: {...f, priorities: f.priorities.filter(x => x !== p)}});
  }
  if (f.assignee != null) {
    chips.push({key: 'assignee', label: f.assignee.name, next: {...f, assignee: null}});
  }
  if (f.project != null) {
    chips.push({key: 'project', label: f.project.name, next: {...f, project: null}});
  }
  if (f.due != null) {
    chips.push({key: 'due', label: DUE_NAMES[f.due], next: {...f, due: null}});
  }
  if (f.recurring === true) {
    chips.push({key: 'recurring', label: 'Recurring', next: {...f, recurring: false}});
  }
  if (f.needsProof === true) {
    chips.push({key: 'proof', label: 'Needs proof', next: {...f, needsProof: false}});
  }
  if (f.approval != null) {
    chips.push({key: 'approval', label: APPROVAL_NAMES[f.approval], next: {...f, approval: null}});
  }
  if (f.completion != null) {
    chips.push({key: 'completion', label: COMPLETION_NAMES[f.completion], next: {...f, completion: null}});
  }
  return chips;
}

export interface Summary {
  open: number;
  overdue: number;
  completed: number;
}

/** From `meta.statusCounts` (counts within the tab and filters). Null when the server sent none. */
export function summaryFrom(counts: Record<string, number> | undefined): Summary | null {
  if (counts == null) {
    return null;
  }
  const completed = counts.COMPLETED ?? 0;
  return {open: Math.max(0, (counts.ALL ?? 0) - completed - (counts.CANCELLED ?? 0)), overdue: counts.OVERDUE ?? 0, completed};
}

export function isClosed(task: Pick<TaskRow, 'completedAt' | 'status'>): boolean {
  const c = task.status?.category;
  return task.completedAt != null || c === 'DONE' || c === 'CANCELLED';
}

function startOfDay(d: Date): number {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

/** Calendar date of a task deadline in the device's calendar. All-day values keep their written date. */
export function dueDay(task: Pick<TaskRow, 'dueDate' | 'isAllDay'>): number | null {
  if (task.dueDate == null) {
    return null;
  }
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(task.dueDate);
  if (task.isAllDay === true && m != null) {
    return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getTime();
  }
  const d = new Date(task.dueDate);
  return Number.isNaN(d.getTime()) ? null : startOfDay(d);
}

export type DueBucket = 'overdue' | 'today' | 'upcoming' | 'none' | 'completed';
export const BUCKET_NAMES: Record<DueBucket, string> = {overdue: 'Overdue', today: 'Today', upcoming: 'Upcoming', none: 'No due date', completed: 'Completed'};
const BUCKET_ORDER: DueBucket[] = ['overdue', 'today', 'upcoming', 'none', 'completed'];

export function dueBucket(task: TaskRow, now: Date = new Date()): DueBucket {
  if (isClosed(task)) {
    return 'completed';
  }
  const day = dueDay(task);
  if (day == null) {
    return 'none';
  }
  const today = startOfDay(now);
  if (day < today) {
    return 'overdue';
  }
  // A timed deadline earlier today has already passed.
  if (day === today) {
    return task.isAllDay !== true && task.dueDate != null && new Date(task.dueDate).getTime() < now.getTime() ? 'overdue' : 'today';
  }
  return 'upcoming';
}

export interface DueLabel {
  text: string;
  overdue: boolean;
}

/** Explicit human-readable due text so overdue rows never rely on color alone. */
export function explicitDueText(due: DueLabel | null | undefined): string | null {
  if (due == null) {
    return null;
  }
  return due.overdue ? `Overdue · ${due.text}` : due.text;
}

/** Checklist completion progress when checklists are included on the task object. */
export function checklistProgress(
  task: Pick<TaskRow, 'checklists'>,
): {done: number; total: number; ratio: number} | null {
  const lists = task.checklists;
  if (lists == null || lists.length === 0) {
    return null;
  }
  let total = 0;
  let done = 0;
  for (const list of lists) {
    for (const item of list.items) {
      total += 1;
      if (item.isCompleted) {
        done += 1;
      }
    }
  }
  if (total === 0) {
    return null;
  }
  return {done, total, ratio: done / total};
}

export function dueLabel(task: TaskRow, now: Date = new Date()): DueLabel | null {
  const day = dueDay(task);
  if (day == null) {
    return null;
  }
  const diff = Math.round((day - startOfDay(now)) / 86_400_000);
  const date = new Date(day);
  let text =
    diff === 0
      ? 'Today'
      : diff === 1
        ? 'Tomorrow'
        : diff === -1
          ? 'Yesterday'
          : date.toLocaleDateString([], {month: 'short', day: 'numeric', ...(date.getFullYear() !== now.getFullYear() ? {year: 'numeric'} : {})});
  if (diff === 0 && task.isAllDay !== true && task.dueDate != null) {
    text = new Date(task.dueDate).toLocaleTimeString([], {hour: 'numeric', minute: '2-digit'});
  }
  return {text, overdue: dueBucket(task, now) === 'overdue'};
}

export interface TaskGroup {
  key: string;
  title: string;
  /** Completed / cancelled groups start collapsed. */
  closed: boolean;
  tasks: TaskRow[];
}

const PRIORITY_ORDER = ['URGENT', 'HIGH', 'MEDIUM', 'LOW', 'NONE'];

/** Groups the loaded rows, keeping the server's order inside each group. */
export function groupTasks(tasks: ReadonlyArray<TaskRow>, by: GroupKey, now: Date = new Date()): TaskGroup[] {
  const map = new Map<string, TaskGroup & {rank: number}>();
  for (const t of tasks) {
    let key: string;
    let title: string;
    let rank = 0;
    let closed = false;
    if (by === 'due') {
      key = dueBucket(t, now);
      title = BUCKET_NAMES[key as DueBucket];
      rank = BUCKET_ORDER.indexOf(key as DueBucket);
      closed = key === 'completed';
    } else if (by === 'status') {
      key = t.status?.id ?? 'none';
      title = t.status?.name ?? 'No status';
      const cat = t.status?.category;
      closed = cat === 'DONE' || cat === 'CANCELLED';
      rank = (cat === 'ACTIVE' ? 0 : cat === 'NOT_STARTED' ? 1 : cat === 'DONE' ? 3 : cat === 'CANCELLED' ? 4 : 2) * 1000 + (t.status?.sortOrder ?? 0);
    } else if (by === 'priority') {
      key = t.priority ?? 'NONE';
      title = PRIORITY_NAMES[key] ?? key;
      rank = PRIORITY_ORDER.indexOf(key);
    } else if (by === 'project') {
      key = t.project?.id ?? 'none';
      title = t.project?.name ?? 'No project';
      rank = t.project == null ? 1 : 0;
    } else {
      const first = t.assignments?.[0];
      key = first?.userId ?? 'none';
      title = first == null ? 'Unassigned' : first.user?.displayName ?? 'Member';
      rank = first == null ? 1 : 0;
    }
    const g = map.get(key);
    if (g != null) {
      g.tasks.push(t);
    } else {
      map.set(key, {key, title, closed, rank, tasks: [t]});
    }
  }
  return [...map.values()].sort((a, b) => a.rank - b.rank || a.title.localeCompare(b.title)).map(({rank: _rank, ...g}) => g);
}

export interface BoardColumn {
  status: TaskStatus;
  tasks: TaskRow[];
}

/** Columns come from the workspace's configured statuses; statuses only seen on tasks are appended. */
export function boardColumns(statuses: ReadonlyArray<TaskStatus>, tasks: ReadonlyArray<TaskRow>): BoardColumn[] {
  const columns = new Map<string, BoardColumn>();
  for (const s of [...statuses].sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0))) {
    columns.set(s.id, {status: s, tasks: []});
  }
  for (const t of tasks) {
    if (t.status == null) {
      continue;
    }
    let col = columns.get(t.status.id);
    if (col == null) {
      col = {status: t.status, tasks: []};
      columns.set(t.status.id, col);
    }
    col.tasks.push(t);
  }
  return [...columns.values()];
}

/** `done / (done + still due)` for today; null when there is nothing due or done today. */
export function todayProgress(doneToday: number, openDueToday: number): {done: number; total: number; ratio: number} | null {
  const total = doneToday + openDueToday;
  return total === 0 ? null : {done: doneToday, total, ratio: doneToday / total};
}

export function dateOnly(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function rescheduleOptions(now: Date = new Date()): Array<{key: string; label: string; date: string}> {
  const plus = (days: number): Date => {
    const d = new Date(now);
    d.setDate(d.getDate() + days);
    return d;
  };
  const toMonday = ((8 - now.getDay()) % 7) || 7;
  return [
    {key: 'today', label: 'Today', date: dateOnly(now)},
    {key: 'tomorrow', label: 'Tomorrow', date: dateOnly(plus(1))},
    {key: 'next-week', label: 'Next Monday', date: dateOnly(plus(toMonday))},
  ];
}

export function initials(name: string | null | undefined): string {
  const parts = (name ?? '').trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) {
    return '?';
  }
  return ((parts[0] ?? '').charAt(0) + (parts.length > 1 ? (parts[parts.length - 1] ?? '').charAt(0) : '')).toUpperCase();
}
