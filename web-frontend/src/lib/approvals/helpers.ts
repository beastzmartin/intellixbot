import type { Condition, ConditionGroup, Escalation, GraphEdge, GraphNode, Level, RuleDefinition } from '../api/approvals.api';

export const STATUS_TEXT: Record<string, string> = {
  NOT_REQUIRED: 'Not required', PENDING: 'Pending', IN_PROGRESS: 'In progress', IN_REVIEW: 'In progress', SUBMITTED: 'Submitted', APPROVED: 'Approved',
  CHANGES_REQUESTED: 'Changes requested', REJECTED: 'Rejected', OVERDUE: 'Overdue', ESCALATED: 'Escalated', BLOCKED: 'Blocked', WITHDRAWN: 'Withdrawn',
  CANCELLED: 'Cancelled', INVALIDATED: 'Work changed', EXPIRED: 'Expired', NONE: 'Not submitted', UPCOMING: 'Not reached', ACTIVE: 'In review',
  SKIPPED: 'Not needed', DONE: 'Done', DRAFT: 'Draft', PUBLISHED: 'Published', DISABLED: 'Turned off', ARCHIVED: 'Archived',
};
export type Tone = 'neutral' | 'info' | 'good' | 'warn' | 'bad';
const TONES: Record<string, Tone> = {
  PENDING: 'info', IN_PROGRESS: 'info', IN_REVIEW: 'info', SUBMITTED: 'info', ACTIVE: 'info', APPROVED: 'good', PUBLISHED: 'good', CHANGES_REQUESTED: 'warn',
  INVALIDATED: 'warn', ESCALATED: 'warn', OVERDUE: 'bad', REJECTED: 'bad', BLOCKED: 'bad',
};
export const toneOf = (s: string): Tone => TONES[s] || 'neutral';

export const CHECKPOINT_TEXT: Record<string, string> = {
  COMPLETION: 'When work is submitted for completion', CREATION: 'Before a new task is released', ASSIGNMENT: 'Before somebody is assigned',
  START: 'Before work begins', STATUS: 'When a task enters a status', MILESTONE: 'When a milestone is completed', REOPEN: 'Before a completed task is reopened',
};
export const CHECKPOINT_SHORT: Record<string, string> = { COMPLETION: 'Completion', CREATION: 'New task', ASSIGNMENT: 'Assignment', START: 'Start of work', STATUS: 'Status change', MILESTONE: 'Milestone', REOPEN: 'Reopening' };
export const MODE_TEXT: Record<string, string> = {
  SINGLE: 'One designated approver', EVERYONE: 'Everyone must approve', FIRST_RESPONSE: 'First response decides', ANY_ONE: 'Any one approval is enough',
  MIN_COUNT: 'A minimum number of approvals', MAJORITY: 'Majority must approve',
};
export const OPERATOR_TEXT: Record<string, string> = {
  equals: 'is', not_equals: 'is not', contains: 'contains', not_contains: 'does not contain', any_of: 'is any of', none_of: 'is none of', gt: 'is greater than', lt: 'is less than',
  between: 'is between', empty: 'is empty', not_empty: 'is not empty', before: 'is before', after: 'is after', is_true: 'is true', is_false: 'is false',
};
export const NO_VALUE = ['empty', 'not_empty', 'is_true', 'is_false'];
export const ESCALATION_TEXT: Record<string, string> = {
  REMIND: 'Remind the approver', NOTIFY_MANAGER: "Notify the approver's manager", NOTIFY_DEPARTMENT_HEAD: 'Notify the department head', NOTIFY_ADMIN: 'Notify workspace administrators',
  REASSIGN_BACKUP: 'Reassign to the backup approver', ADD_APPROVER: 'Add an approver', NEXT_REVIEWER: 'Hand over to the next reviewer', MARK_OVERDUE: 'Mark as overdue', BLOCK: 'Stop and wait for an administrator',
};
export const ACTION_TEXT: Record<string, string> = {
  COMPLETE_TASK: 'Complete the task', REOPEN_TASK: 'Reopen the task', UPDATE_STATUS: 'Change the status', ADD_COMMENT: 'Add a comment', ADD_TAG: 'Add a tag', REMOVE_TAG: 'Remove a tag',
  UPDATE_FIELD: 'Set a custom field', CREATE_TASK: 'Create a follow-up task', ASSIGN_TASK: 'Assign the next task', ACTIVATE_DEPENDENTS: 'Start dependent tasks', TRIGGER_AUTOMATION: 'Run an automation', SEND_NOTIFICATION: 'Send a notification',
};
export const SCOPE_TEXT: Record<string, string> = {
  DEPARTMENTS: 'Departments', PROJECTS: 'Projects', EMPLOYEES: 'Employees (assignee or creator)', TEAMS: 'Teams', CREATORS: 'Task creators', ASSIGNEES: 'Assignees', ROLES: 'Roles of the assignee',
  TAGS: 'Tags', CATEGORIES: 'Categories', RECURRING: 'Recurring tasks', CUSTOM_FIELD: 'Custom field value',
};
export const PART_TEXT: Record<string, string> = {
  title: 'Title', description: 'Description', checklists: 'Checklist', customValues: 'Custom fields', attachments: 'Attachments', proof: 'Completion proof', assignees: 'Assignees',
  project: 'Project', department: 'Department', priority: 'Priority', dueDate: 'Due date', timeLogs: 'Time logs', tags: 'Tags',
};
export const POSITION_TEXT: Record<string, string> = {
  HEAD: 'Department head', MANAGER: 'Manager', ASSISTANT_MANAGER: 'Assistant manager', TEAM_LEAD: 'Team lead', QUALITY_REVIEWER: 'Quality reviewer', BACKUP_APPROVER: 'Backup approver',
  LEAD: 'Project lead', REVIEWER: 'Project reviewer', DEFAULT_APPROVER: 'Default approver',
};
export const DEADLINES: Array<[number | null, string]> = [
  [null, 'No deadline'], [30, '30 minutes'], [60, '1 hour'], [120, '2 hours'], [240, '4 hours'], [480, '8 hours'], [720, '12 hours'], [1440, '1 day'], [2880, '2 days'], [4320, '3 days'], [10080, '1 week'],
];
export const DEPARTMENT_TYPES = ['DEPARTMENT_HEAD', 'DEPARTMENT_MANAGER', 'ASSISTANT_MANAGER', 'TEAM_LEAD', 'QUALITY_REVIEWER', 'BACKUP_APPROVER', 'DEPARTMENT_MEMBERS'];
export const PERSON_TYPES = ['REPORTING_MANAGER', 'MANAGERS_MANAGER', 'SECONDARY_MANAGER'];

export function duration(minutes: number): string {
  const m = Math.abs(Math.round(minutes));
  if (m < 60) return `${m} min`;
  if (m < 1440) return `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}`;
  const d = Math.floor(m / 1440);
  const h = Math.floor((m % 1440) / 60);
  return `${d} day${d === 1 ? '' : 's'}${h ? ` ${h} h` : ''}`;
}
/** "in 3 h" or "2 days overdue" for a deadline. */
export function deadline(due: string | Date | null | undefined, now = Date.now()): { text: string; late: boolean; soon: boolean } | null {
  if (!due) return null;
  const diff = (new Date(due).getTime() - now) / 60_000;
  return diff < 0 ? { text: `${duration(diff)} overdue`, late: true, soon: false } : { text: `due in ${duration(diff)}`, late: false, soon: diff < 240 };
}

export const isGroup = (c: Condition | ConditionGroup): c is ConditionGroup => Array.isArray((c as ConditionGroup).items);
export const newId = (prefix: string) => `${prefix}-${Math.random().toString(36).slice(2, 8)}`;
export const emptyLevel = (n: number): Level => ({
  id: newId('level'), name: `Level ${n}`, approvers: [{ type: 'REPORTING_MANAGER' }], mode: 'ANY_ONE', deadlineMinutes: 2880, remindBefore: [240], escalations: [], mandatory: true,
  fallback: [{ type: 'DEPARTMENT_HEAD' }, { type: 'WORKSPACE_ADMIN' }, { type: 'WORKSPACE_OWNER' }], rejectionPolicy: 'TERMINATE', onReject: 'REJECT', allowDelegation: true, allowReassign: true, allowEscalate: true,
});
export const emptyDefinition = (): RuleDefinition => ({
  builder: 'BASIC', trigger: { type: 'COMPLETION' }, scope: { include: [], exclude: [] }, conditions: null, method: 'APPROVAL', chain: 'SEQUENTIAL', levels: [emptyLevel(1)], graph: null, requirements: {},
  rejection: { mode: 'RETURN' }, resubmission: { mode: 'RESTART' }, statuses: {}, actions: { approved: [], rejected: [], changes: [], timeout: [], cancelled: [] }, mutedEvents: [], allowBulk: false, allowSelf: false, overridable: true, cumulative: false, completeOnApprove: true,
});

/** Changes one part of a nested condition. `path` is the list of positions that leads to it; null removes it. */
export function patchCondition(group: ConditionGroup, path: number[], next: Condition | ConditionGroup | null): ConditionGroup {
  const [i, ...rest] = path;
  if (i === undefined) return (next as ConditionGroup) || { op: 'AND', items: [] };
  const items = group.items.slice();
  if (rest.length) items[i] = patchCondition(items[i] as ConditionGroup, rest, next);
  else if (next === null) items.splice(i, 1);
  else items[i] = next;
  return { ...group, items };
}
export function move<T>(list: T[], from: number, to: number): T[] {
  if (to < 0 || to >= list.length || from === to) return list;
  const out = list.slice();
  out.splice(to, 0, out.splice(from, 1)[0]);
  return out;
}

export const NODE_TEXT: Record<string, string> = {
  START: 'Start', TRIGGER: 'Trigger', CONDITION: 'Condition', BRANCH: 'Conditional branch', APPROVAL: 'Approval', PARALLEL_APPROVAL: 'Parallel approval', MERGE: 'Merge', REMINDER: 'Reminder', WAIT: 'Wait',
  ESCALATION: 'Escalation', REASSIGN: 'Reassign approver', NOTIFY: 'Send notification', REQUEST_CHANGES: 'Request changes', UPDATE_STATUS: 'Update status', ADD_COMMENT: 'Add comment', ADD_TAG: 'Add tag',
  UPDATE_FIELD: 'Update custom field', COMPLETE_TASK: 'Complete task', REOPEN_TASK: 'Reopen task', TRIGGER_AUTOMATION: 'Run automation', END: 'End',
};
export const NODE_GROUPS: Array<[string, string[]]> = [
  ['Flow', ['TRIGGER', 'CONDITION', 'BRANCH', 'MERGE', 'WAIT', 'END']],
  ['People', ['APPROVAL', 'PARALLEL_APPROVAL', 'REASSIGN', 'ESCALATION', 'REQUEST_CHANGES']],
  ['Messages', ['NOTIFY', 'REMINDER']],
  ['Task', ['UPDATE_STATUS', 'ADD_COMMENT', 'ADD_TAG', 'UPDATE_FIELD', 'COMPLETE_TASK', 'REOPEN_TASK', 'TRIGGER_AUTOMATION']],
];
export function ports(n: GraphNode): Array<{ id: string; label: string }> {
  if (n.type === 'CONDITION') return [{ id: 'yes', label: 'Yes' }, { id: 'no', label: 'No' }];
  if (n.type === 'BRANCH') return [...((n.config?.branches || []) as Array<{ id: string; name?: string }>).map((b) => ({ id: b.id, label: b.name || 'Branch' })), { id: 'else', label: 'Otherwise' }];
  if (n.type === 'APPROVAL' || n.type === 'PARALLEL_APPROVAL') return [{ id: 'approved', label: 'Approved' }, { id: 'rejected', label: 'Rejected' }];
  return n.type === 'END' || n.type === 'REQUEST_CHANGES' ? [] : [{ id: 'next', label: '' }];
}
export const portOf = (e: GraphEdge, n?: GraphNode) => e.port || (n?.type === 'APPROVAL' || n?.type === 'PARALLEL_APPROVAL' ? 'approved' : 'next');
/** Would this connection close a circle? */
export function closesCircle(edges: GraphEdge[], from: string, to: string): boolean {
  const seen = new Set<string>();
  const stack = [to];
  while (stack.length) {
    const id = stack.pop()!;
    if (id === from) return true;
    if (seen.has(id)) continue;
    seen.add(id);
    for (const e of edges) if (e.from === id) stack.push(e.to);
  }
  return false;
}
/** Layers from left to right: every step stands right of everything that leads to it. */
export function autoLayout(nodes: GraphNode[], edges: GraphEdge[], gapX = 260, gapY = 150): GraphNode[] {
  const depth = new Map<string, number>(nodes.map((n) => [n.id, 0]));
  for (let i = 0; i < nodes.length; i++) {
    let moved = false;
    for (const e of edges) {
      const d = (depth.get(e.from) ?? 0) + 1;
      if (depth.has(e.to) && d > depth.get(e.to)! && d <= nodes.length) {
        depth.set(e.to, d);
        moved = true;
      }
    }
    if (!moved) break;
  }
  const rows = new Map<number, number>();
  return nodes.map((n) => {
    const d = depth.get(n.id) ?? 0;
    const r = rows.get(d) ?? 0;
    rows.set(d, r + 1);
    return { ...n, x: 40 + d * gapX, y: 40 + r * gapY };
  });
}
/** The levels of the basic builder as a drawing, for switching to the advanced builder. */
export function graphFromLevels(levels: Level[], parallel: boolean): { nodes: GraphNode[]; edges: GraphEdge[] } {
  const nodes: GraphNode[] = [{ id: 'start', type: 'START' }, ...levels.map((l) => ({ id: l.id, type: 'APPROVAL', name: l.name, config: l as unknown as Record<string, unknown> }))];
  const edges: GraphEdge[] = [];
  const link = (from: string, to: string, port?: string) => edges.push({ id: newId('edge'), from, to, port });
  if (parallel && levels.length > 1) {
    nodes.push({ id: 'merge', type: 'MERGE' });
    levels.forEach((l) => {
      link('start', l.id);
      link(l.id, 'merge', 'approved');
    });
    link('merge', 'end');
  } else {
    link('start', levels[0]?.id || 'end');
    levels.forEach((l, i) => link(l.id, levels[i + 1]?.id || 'end', 'approved'));
  }
  nodes.push({ id: 'end', type: 'END', config: { outcome: 'APPROVED' } });
  return { nodes: autoLayout(nodes, edges), edges };
}

/** Undo and redo for the editor. */
export interface History<T> { past: T[]; now: T; future: T[] }
export const historyOf = <T>(now: T): History<T> => ({ past: [], now, future: [] });
export const push = <T>(h: History<T>, next: T): History<T> => (next === h.now ? h : { past: [...h.past.slice(-49), h.now], now: next, future: [] });
export const undo = <T>(h: History<T>): History<T> => (h.past.length ? { past: h.past.slice(0, -1), now: h.past[h.past.length - 1], future: [h.now, ...h.future] } : h);
export const redo = <T>(h: History<T>): History<T> => (h.future.length ? { past: [...h.past, h.now], now: h.future[0], future: h.future.slice(1) } : h);

/** The steps an escalation plan describes, in order of time. */
export const sortEscalations = (list: Escalation[]) => list.slice().sort((a, b) => a.afterMinutes - b.afterMinutes);
/** Text that the organization of people never needs: the changes a submission brought. */
export const changedText = (parts: string[]) => parts.map((p) => PART_TEXT[p] || p).join(', ');
