/**
 * "Fill with AI" for the phone's New task sheet.
 *
 * One AI draft becomes the sheet's own field values. The phone form is smaller than the web one: it has no
 * department, new tags, custom fields, per-subtask people/dates, yearly repeats, repeat end dates or
 * site/signature/before-after/manager-sign-off proof. Anything the form cannot hold is listed in
 * `notCarried`; the sheet then opens the full draft review instead of filling the form, so nothing the AI
 * read is silently lost (the old AI mode kept only title, description, priority and due date).
 */

import type {TaskDraft} from '../../ai/types';

import {EMPTY_ADVANCED, WEEKDAY_CODES, type AdvancedCreateState, type ProofType, type RecurrenceKind} from './advanced/advancedCreate';

export interface SheetFill {
  title: string;
  description: string;
  priority: string | null;
  projectId: string | null;
  assigneeIds: string[];
  labelIds: string[];
  /** "YYYY-MM-DD" (all day) or "YYYY-MM-DDTHH:mm:00" wall-clock with `dueTimezone`, as the deadline picker produces. */
  dueDate: string | null;
  isAllDay: boolean;
  dueTimezone: string | null;
  advanced: AdvancedCreateState;
  /** Readable names of what was filled. */
  filled: string[];
  /** Readable names of what the phone form cannot hold. Empty = the form carries the whole draft. */
  notCarried: string[];
}

const PHONE_RECURRENCE: ReadonlyArray<RecurrenceKind> = ['DAILY', 'WEEKDAYS', 'WEEKLY', 'MONTHLY'];

/** Same layout the server uses for an AI-created task's description. */
export function composeDraftDescription(d: Pick<TaskDraft, 'description' | 'objectives' | 'deliverables' | 'acceptanceCriteria'>): string {
  const parts: string[] = [];
  if (d.description.trim() !== '') {
    parts.push(d.description.trim());
  }
  const section = (title: string, items: ReadonlyArray<string>, check = false): void => {
    const clean = items.map(i => i.trim()).filter(i => i !== '');
    if (clean.length > 0) {
      parts.push(`**${title}**\n${clean.map(i => `- ${check ? '[ ] ' : ''}${i}`).join('\n')}`);
    }
  };
  section('Objectives', d.objectives);
  section('Deliverables', d.deliverables);
  section('Acceptance criteria', d.acceptanceCriteria, true);
  return parts.join('\n\n');
}

export function draftToSheet(
  d: TaskDraft,
  opts: {defaultDueTime: string | null; timezone: string | null; canAssign: boolean; canLabel: boolean},
): SheetFill {
  const filled: string[] = [];
  const notCarried: string[] = [];
  const advanced: AdvancedCreateState = {
    ...EMPTY_ADVANCED,
    recurrence: {...EMPTY_ADVANCED.recurrence},
    proof: {...EMPTY_ADVANCED.proof},
  };

  const title = d.title.trim();
  const description = composeDraftDescription(d);
  if (title !== '') {
    filled.push('title');
  }
  if (description !== '') {
    filled.push('description');
  }

  const priority = d.priority !== 'NONE' ? d.priority : null;
  if (priority != null) {
    filled.push('priority');
  }
  if (d.projectId != null) {
    filled.push('project');
  }

  let assigneeIds: string[] = [];
  if (d.assigneeIds.length > 0) {
    if (opts.canAssign) {
      assigneeIds = [...d.assigneeIds];
      filled.push('assignees');
    } else {
      notCarried.push('assignees');
    }
  }
  let labelIds: string[] = [];
  if (d.labelIds.length > 0) {
    if (opts.canLabel) {
      labelIds = [...d.labelIds];
      filled.push('tags');
    } else {
      notCarried.push('tags');
    }
  }

  let dueDate: string | null = null;
  let isAllDay = true;
  let dueTimezone: string | null = null;
  if (d.dueDate != null && d.dueDate !== '') {
    const time = d.dueTime ?? opts.defaultDueTime;
    if (time != null && time !== '') {
      dueDate = `${d.dueDate}T${time.slice(0, 5)}:00`;
      isAllDay = false;
      dueTimezone = opts.timezone;
    } else {
      dueDate = d.dueDate;
    }
    filled.push('due date');
  }

  if (d.startDate != null && d.startDate !== '') {
    advanced.startDate = d.startDate;
    filled.push('start date');
  }
  if (d.estimatedMinutes != null && d.estimatedMinutes > 0) {
    advanced.estimateMinutes = String(d.estimatedMinutes);
    filled.push('estimate');
  }
  const checklist = d.checklist.map(i => i.trim()).filter(i => i !== '');
  if (checklist.length > 0) {
    advanced.checklistItems = checklist;
    filled.push('checklist');
  }
  const subtasks = d.subtasks.filter(s => s.title.trim() !== '');
  if (subtasks.length > 0) {
    advanced.subtasks = subtasks.map(s => s.title.trim());
    filled.push('subtasks');
    if (subtasks.some(s => (s.assigneeId != null && s.assigneeId !== '') || (s.dueDate != null && s.dueDate !== ''))) {
      notCarried.push('subtask assignees and dates');
    }
  }

  const r = d.recurrence;
  if (r != null) {
    if (PHONE_RECURRENCE.includes(r.type as RecurrenceKind)) {
      advanced.recurrence = {
        kind: r.type as RecurrenceKind,
        interval: Math.max(1, r.interval),
        weekdays: r.daysOfWeek
          .map(code => WEEKDAY_CODES.indexOf(code.toUpperCase() as (typeof WEEKDAY_CODES)[number]))
          .filter(i => i >= 0),
        count: r.count ?? null,
      };
      filled.push('repeat');
      if (r.endDate != null && r.endDate !== '') {
        notCarried.push('repeat end date');
      }
    } else {
      notCarried.push('yearly repeat');
    }
  }

  const p = d.proof;
  if (p != null) {
    const types: ProofType[] = [];
    if (p.photo || p.beforeAfter) {
      types.push('PHOTO');
    }
    if (p.note) {
      types.push('COMMENT');
    }
    if (types.length > 0) {
      advanced.proof = {required: true, types, mode: types.length > 1 ? 'ALL_SELECTED' : 'ANY_ONE', prompt: ''};
      filled.push('proof of completion');
    }
    if (p.beforeAfter) {
      notCarried.push('before and after photos');
    }
    if (p.location) {
      notCarried.push('being on site');
    }
    if (p.signature) {
      notCarried.push('signature');
    }
    if (p.approval) {
      notCarried.push('manager sign-off');
    }
  }

  if (d.departmentId != null && d.departmentId !== '') {
    notCarried.push('department');
  }
  if (d.newTags.some(t => t.trim() !== '')) {
    notCarried.push('new tags');
  }
  if (d.customFieldValues.some(v => v.value !== '')) {
    notCarried.push('custom fields');
  }
  if (d.taskType !== '' && d.taskType.toUpperCase() !== 'TASK') {
    notCarried.push('task type');
  }

  return {
    title,
    description,
    priority,
    projectId: d.projectId ?? null,
    assigneeIds,
    labelIds,
    dueDate,
    isAllDay,
    dueTimezone,
    advanced,
    filled,
    notCarried,
  };
}

/** "title, assignees, due date and 3 more". */
export function listSummary(names: ReadonlyArray<string>, max = 4): string {
  if (names.length === 0) {
    return '';
  }
  if (names.length === 1) {
    return names[0] ?? '';
  }
  if (names.length <= max) {
    return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1] ?? ''}`;
  }
  return `${names.slice(0, max).join(', ')} and ${names.length - max} more`;
}

export function instructionFromSheet(title: string, description: string): string {
  return [title.trim(), description.trim()].filter(t => t !== '').join('\n');
}
