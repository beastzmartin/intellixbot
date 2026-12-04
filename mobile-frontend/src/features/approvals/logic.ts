/**
 * Pure presentation rules of the Approvals inbox and review screen.
 *
 * Nothing here decides anything: which actions exist comes from the server's
 * `actions` block, which levels exist from `levels`, and a request is only
 * final when the server's status says so.
 */

import type {ApiError} from '../../api/client';

import type {ApprovalDetails, ApprovalInboxItem, ApprovalLevelDetail} from './types';

export type Tone = 'info' | 'success' | 'warning' | 'danger' | 'neutral';

const STATUS: Record<string, [string, Tone]> = {
  PENDING: ['Pending', 'info'],
  IN_PROGRESS: ['In review', 'info'],
  IN_REVIEW: ['In review', 'info'],
  APPROVED: ['Approved', 'success'],
  CHANGES_REQUESTED: ['Changes requested', 'warning'],
  INVALIDATED: ['Work changed', 'warning'],
  REJECTED: ['Rejected', 'danger'],
  OVERDUE: ['Overdue', 'danger'],
  ESCALATED: ['Escalated', 'warning'],
  BLOCKED: ['Blocked', 'danger'],
  WITHDRAWN: ['Withdrawn', 'neutral'],
  CANCELLED: ['Cancelled', 'neutral'],
  EXPIRED: ['Expired', 'neutral'],
  UPCOMING: ['Upcoming', 'neutral'],
  WAITING: ['Upcoming', 'neutral'],
  ACTIVE: ['Current', 'info'],
  SKIPPED: ['Not needed', 'neutral'],
};

export function humanize(value: string): string {
  const t = value.replace(/_/g, ' ').toLowerCase();
  return t.charAt(0).toUpperCase() + t.slice(1);
}

export function statusMeta(status: string): {label: string; tone: Tone} {
  const hit = STATUS[status];
  return hit != null ? {label: hit[0], tone: hit[1]} : {label: humanize(status), tone: 'neutral'};
}

export const isOpenStatus = (status: string): boolean => status === 'PENDING' || status === 'IN_REVIEW';

const CHECKPOINT: Record<string, string> = {
  COMPLETION: 'Task completion',
  CREATION: 'New task',
  ASSIGNMENT: 'Assignment',
  START: 'Start of work',
  STATUS: 'Status change',
  MILESTONE: 'Milestone',
  REOPEN: 'Reopen task',
};

/** What kind of request this is. Unknown checkpoints from a newer server fall back to their name. */
export function typeLabel(item: {checkpoint?: string | null | undefined; module?: string | null | undefined}): string {
  if (item.checkpoint != null && item.checkpoint !== '') {
    return CHECKPOINT[item.checkpoint] ?? humanize(item.checkpoint);
  }
  return item.module != null ? humanize(item.module) : 'Approval';
}

export function requestTitle(item: {title?: string | null | undefined; task?: {title: string} | null | undefined}): string {
  return item.task?.title ?? item.title ?? 'Approval request';
}

// ------------------------------------------------------------------ time

export function formatDuration(minutes: number): string {
  const m = Math.max(0, Math.round(minutes));
  if (m < 60) {
    return `${m}m`;
  }
  if (m < 1440) {
    return `${Math.floor(m / 60)}h`;
  }
  return `${Math.floor(m / 1440)}d`;
}

export function relativeTime(iso: string | null | undefined, now: number = Date.now()): string {
  if (iso == null) {
    return '';
  }
  const diff = (now - new Date(iso).getTime()) / 60_000;
  if (Number.isNaN(diff)) {
    return '';
  }
  return diff < 1 ? 'just now' : `${formatDuration(diff)} ago`;
}

export function deadlineText(due: string | null | undefined, status: string, now: number = Date.now()): {text: string; late: boolean} | null {
  if (due == null || !(isOpenStatus(status) || status === 'CHANGES_REQUESTED')) {
    return null;
  }
  const diff = (new Date(due).getTime() - now) / 60_000;
  return diff < 0 ? {text: `${formatDuration(-diff)} overdue`, late: true} : {text: `Due in ${formatDuration(diff)}`, late: false};
}

export function stamp(iso: string | null | undefined): string {
  if (iso == null) {
    return '';
  }
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleString(undefined, {dateStyle: 'medium', timeStyle: 'short'});
}

/** "Level 1 of 2 · Waiting on Priya +1" — only what the server disclosed. */
export function stageLine(item: ApprovalInboxItem): string | null {
  if (!isOpenStatus(item.status)) {
    return null;
  }
  const parts: string[] = [];
  if (item.totalStages > 1) {
    parts.push(`Level ${item.currentStage} of ${item.totalStages}`);
  }
  if (item.canDecide) {
    parts.push('Waiting on you');
  } else if (item.currentApprovers.length > 0) {
    const more = item.currentApprovers.length - 1;
    parts.push(`Waiting on ${item.currentApprovers[0]?.displayName ?? 'a reviewer'}${more > 0 ? ` +${more}` : ''}`);
  }
  return parts.length > 0 ? parts.join(' · ') : null;
}

// ------------------------------------------------------------------ views

export interface ViewDef {
  key: string;
  label: string;
}

export const MAIN_VIEWS: ReadonlyArray<ViewDef> = [
  {key: 'AWAITING_MY_APPROVAL', label: 'Needs review'},
  {key: 'SUBMITTED_BY_ME', label: 'My requests'},
  {key: 'HISTORY', label: 'History'},
];

/** Same list and visibility rules as the web Approval Center. */
export function moreViews(permissions: {viewAll?: boolean | null | undefined; viewDepartment?: boolean | null | undefined; manage?: boolean | null | undefined; reassign?: boolean | null | undefined; override?: boolean | null | undefined} | undefined): ViewDef[] {
  const out: ViewDef[] = [
    {key: 'MY_APPROVED', label: 'Approved by me'},
    {key: 'CHANGES_REQUESTED', label: 'Changes requested'},
    {key: 'REJECTED', label: 'Rejected'},
    {key: 'OVERDUE', label: 'Overdue'},
    {key: 'ESCALATED', label: 'Escalated'},
    {key: 'DELEGATED', label: 'Delegated'},
  ];
  if (permissions?.reassign === true || permissions?.override === true) {
    out.push({key: 'BLOCKED', label: 'Blocked'});
  }
  if (permissions?.viewAll === true || permissions?.viewDepartment === true || permissions?.manage === true) {
    out.push({key: 'ALL', label: 'All requests'});
  }
  return out;
}

export const SORTS = [
  {value: '', label: 'Most urgent'},
  {value: 'dueAt', label: 'Deadline'},
  {value: '-requestedAt', label: 'Newest'},
  {value: 'requestedAt', label: 'Oldest'},
  {value: 'title', label: 'Title'},
] as const;

export interface InboxFilters {
  priority: string;
  status: string;
  projectId: string;
  projectName: string;
  employeeId: string;
  employeeName: string;
  /** '', '7' or '30' days. */
  within: '' | '7' | '30';
  sort: string;
}

export const NO_FILTERS: InboxFilters = {priority: '', status: '', projectId: '', projectName: '', employeeId: '', employeeName: '', within: '', sort: ''};

export function activeFilterCount(f: InboxFilters): number {
  return [f.priority, f.status, f.projectId, f.employeeId, f.within].filter(v => v !== '').length;
}

export function fromDate(within: InboxFilters['within'], now: number = Date.now()): string | undefined {
  return within === '' ? undefined : new Date(now - Number(within) * 86_400_000).toISOString();
}

// ------------------------------------------------------------------ actions

export type ActionKey =
  | 'approve'
  | 'requestChanges'
  | 'reject'
  | 'requestProof'
  | 'delegate'
  | 'reassign'
  | 'escalate'
  | 'override'
  | 'resubmit'
  | 'withdraw'
  | 'cancel'
  | 'retryBlocked'
  | 'retryActions';

export interface ActionDef {
  key: ActionKey;
  label: string;
  title: string;
  explain: string;
  /** 'required' mirrors the server's *_REQUIRED refusals; 'none' sends no text. */
  note: 'required' | 'optional' | 'none';
  noteLabel: string;
  danger: boolean;
  done: string;
}

const DEFS: Record<ActionKey, Omit<ActionDef, 'key'>> = {
  approve: {label: 'Approve', title: 'Approve this request?', explain: 'Your approval is recorded and cannot be edited.', note: 'optional', noteLabel: 'Comment', danger: false, done: 'Your approval was recorded.'},
  requestChanges: {label: 'Request changes', title: 'Send back for changes', explain: 'The work goes back to the person who did it.', note: 'required', noteLabel: 'What has to change', danger: false, done: 'Sent back for changes.'},
  reject: {label: 'Reject', title: 'Reject this request?', explain: 'The requester sees your reason.', note: 'required', noteLabel: 'Reason for rejecting', danger: true, done: 'Rejection recorded.'},
  requestProof: {label: 'Request proof', title: 'Ask for more proof', explain: 'The work goes back until the proof is added.', note: 'required', noteLabel: 'Which proof is missing', danger: false, done: 'Proof requested.'},
  delegate: {label: 'Delegate', title: 'Delegate this approval', explain: 'The person you choose decides instead of you.', note: 'required', noteLabel: 'Reason', danger: false, done: 'Approval delegated.'},
  reassign: {label: 'Reassign', title: 'Reassign this approval', explain: 'Moves an open seat to another person.', note: 'required', noteLabel: 'Reason', danger: false, done: 'Approver changed.'},
  escalate: {label: 'Escalate', title: 'Escalate this approval', explain: 'Hands the request to the next authorized reviewer. It is not an approval.', note: 'required', noteLabel: 'Reason', danger: false, done: 'Request escalated.'},
  override: {label: 'Override and approve', title: 'Override the reviewers', explain: 'Decides the current level instead of its reviewers. The reason stays in the audit trail.', note: 'required', noteLabel: 'Reason', danger: true, done: 'Override recorded.'},
  resubmit: {label: 'Submit again', title: 'Submit again', explain: 'Starts a new review of the updated work.', note: 'optional', noteLabel: 'What you changed', danger: false, done: 'Submitted again.'},
  withdraw: {label: 'Withdraw', title: 'Withdraw this request?', explain: 'This is neither a rejection nor a completion. You can submit again later.', note: 'optional', noteLabel: 'Reason', danger: true, done: 'Request withdrawn.'},
  cancel: {label: 'Cancel request', title: 'Cancel this request?', explain: 'The work needs a new submission afterwards.', note: 'required', noteLabel: 'Why it is cancelled', danger: true, done: 'Request cancelled.'},
  retryBlocked: {label: 'Look for approvers again', title: 'Look for approvers again?', explain: 'The server re-evaluates who can approve the blocked level.', note: 'none', noteLabel: '', danger: false, done: 'Approvers checked again.'},
  retryActions: {label: 'Run failed actions again', title: 'Run the failed actions again?', explain: 'Repeats the automatic actions that did not work.', note: 'none', noteLabel: '', danger: false, done: 'Actions run again.'},
};

export const actionDef = (key: ActionKey): ActionDef => ({key, ...DEFS[key]});

/** The level waiting on the signed-in person, if any. */
export function myLevel(details: ApprovalDetails): ApprovalLevelDetail | null {
  const id = details.actions.stageId;
  return id == null ? null : (details.levels.find(l => l.stageId === id) ?? null);
}

/** Primary actions sit in the bottom bar, the rest behind "More". Only the server's flags count. */
export function availableActions(details: ApprovalDetails): {primary: ActionDef[]; more: ActionDef[]} {
  const a = details.actions;
  const pick = (keys: ActionKey[]): ActionDef[] => keys.filter(k => a[k] === true).map(actionDef);
  const primary = pick(['approve', 'requestChanges', 'reject', 'resubmit']);
  const more = pick(['requestProof', 'delegate', 'reassign', 'escalate', 'override', 'retryBlocked', 'retryActions', 'withdraw', 'cancel']);
  const level = myLevel(details);
  return {
    primary: primary.map(d => (d.key === 'approve' && level?.requireComment === true ? {...d, note: 'required' as const} : d)),
    more,
  };
}

export function validateAction(
  def: ActionDef,
  input: {note: string; checked: ReadonlyArray<string>; target: string | null},
  level: ApprovalLevelDetail | null,
): string | null {
  if ((def.key === 'delegate' || def.key === 'reassign') && input.target == null) {
    return 'Choose a person.';
  }
  if (def.note === 'required' && input.note.trim() === '') {
    return `${def.noteLabel} is required.`;
  }
  if (def.key === 'approve' && level != null) {
    const missing = level.reviewChecklist.filter(c => c.required !== false && !input.checked.includes(c.id));
    if (missing.length > 0) {
      return `Confirm every review point: ${missing.map(m => m.label).join(', ')}.`;
    }
  }
  return null;
}

// ------------------------------------------------------------------ failures

export type FailureKind = 'unknown_outcome' | 'conflict' | 'gone' | 'denied' | 'reauth' | 'session' | 'invalid';

const CONFLICT_CODES = new Set([
  'APPROVAL_ALREADY_RESOLVED',
  'ALREADY_RESPONDED',
  'APPROVAL_STALE',
  'TASK_NOT_AVAILABLE',
  'STAGE_ALREADY_DECIDED',
  'APPROVAL_ALREADY_PENDING',
  'INVALID_RESUBMIT_STATE',
  'CANNOT_WITHDRAW',
  'NOT_BLOCKED',
  'NOT_AWAITING_REVIEW',
  'IDEA_CHANGED',
]);

/** What a refused or failed write means for the screen. */
export function classifyFailure(error: ApiError): {kind: FailureKind; message: string; refetch: boolean} {
  const detail = error.problem.detail ?? 'Something went wrong.';
  const code = error.problem.code;
  if (error.isNetworkError || error.status >= 500) {
    return {kind: 'unknown_outcome', message: 'The server did not confirm, so the result is unknown. Nothing is queued. Check the latest status before trying again.', refetch: true};
  }
  if (error.status === 401) {
    return {kind: 'session', message: 'Your session ended. Sign in again.', refetch: false};
  }
  if (error.status === 403 && code === 'REAUTH_REQUIRED') {
    return {kind: 'reauth', message: detail, refetch: false};
  }
  if (error.status === 409 || (code != null && CONFLICT_CODES.has(code))) {
    return {kind: 'conflict', message: detail, refetch: true};
  }
  if (error.status === 404) {
    return {kind: 'gone', message: 'This item no longer exists, or you can no longer see it.', refetch: true};
  }
  if (error.status === 403) {
    return {kind: 'denied', message: detail, refetch: true};
  }
  return {kind: 'invalid', message: detail, refetch: false};
}

// ------------------------------------------------------------------ proposed changes

export interface ChangeRow {
  label: string;
  before: string | null;
  after: string;
}

export interface ChangeLookups {
  statusName: (id: string) => string | null;
  personName: (id: string) => string | null;
}

const str = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null);

/**
 * The step held until approval, described per `pendingChange.type`. Unknown
 * types are named, never dumped as raw data. "Before" is shown only when the
 * request itself carries the current value.
 */
export function proposedChange(details: ApprovalDetails, lookups: ChangeLookups): {rows: ChangeRow[]; note: string | null} | null {
  const change = details.pendingChange;
  if (change == null || typeof change !== 'object') {
    return null;
  }
  const c = change as Record<string, unknown>;
  const row = (label: string, before: string | null, after: string) => ({rows: [{label, before, after}], note: null});
  switch (c.type) {
    case 'STATUS': {
      const id = str(c.statusId);
      return row('Status', details.task?.status?.name ?? null, (id != null ? lookups.statusName(id) : null) ?? 'A different status');
    }
    case 'ASSIGN': {
      const ids = Array.isArray(c.userIds) ? c.userIds.filter((x): x is string => typeof x === 'string') : [];
      const current = (details.task?.assignments ?? []).map(a => a.user?.displayName ?? 'Member').join(', ');
      const names = ids.map(lookups.personName);
      const added = names.every((n): n is string => n != null) ? names.join(', ') : `${ids.length} ${ids.length === 1 ? 'person' : 'people'}`;
      return row('Assignees added', current === '' ? 'Unassigned' : current, added);
    }
    case 'REOPEN':
      return row('Task', details.task?.status?.name ?? 'Completed', 'Reopened');
    case 'RELEASE':
      return row('Task', 'Held until approved', 'Released to the team');
    case 'MILESTONE': {
      const status = str(c.status);
      return row('Milestone status', null, status != null ? humanize(status) : 'Changed');
    }
    default:
      return {rows: [], note: 'This request holds a change this app cannot describe yet. Open it on the web before deciding.'};
  }
}

// ------------------------------------------------------------------ timeline

/** A level's state in words. Levels never reached on a closed request are not "upcoming". */
export function levelState(level: {status: string}, requestStatus: string): {label: string; tone: Tone; phase: 'done' | 'current' | 'upcoming'} {
  const s = level.status;
  if (s === 'UPCOMING' || s === 'WAITING') {
    const closed = !(isOpenStatus(requestStatus) || requestStatus === 'CHANGES_REQUESTED');
    return {label: closed ? 'Not reached' : 'Upcoming', tone: 'neutral', phase: 'upcoming'};
  }
  const meta = statusMeta(s);
  return {...meta, phase: s === 'ACTIVE' || s === 'BLOCKED' ? 'current' : 'done'};
}
