/**
 * Turns one AI task draft into the values of the task composer's own form, so "Fill with AI" fills the
 * same fields a person fills by hand. Every draft field is carried over; nothing is dropped.
 * Framework-free so it can be unit tested; the server re-validates everything on create.
 */
import type { TaskDraft } from '@/lib/api/ai-tasks.api';

/** Index = JS weekday (0 = Sunday), same as `WEEKDAY_CODES` in scheduling-helpers. */
const JS_WEEKDAYS = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];

export type FormFieldKey =
  | 'title'
  | 'description'
  | 'priority'
  | 'taskType'
  | 'project'
  | 'department'
  | 'assignees'
  | 'startDate'
  | 'dueDate'
  | 'estimate'
  | 'tags'
  | 'checklist'
  | 'subtasks'
  | 'recurrence'
  | 'customFields'
  | 'proof';

export const FORM_FIELD_LABELS: Record<FormFieldKey, string> = {
  title: 'title',
  description: 'description',
  priority: 'priority',
  taskType: 'type',
  project: 'project',
  department: 'department',
  assignees: 'assignees',
  startDate: 'start date',
  dueDate: 'due date',
  estimate: 'estimate',
  tags: 'tags',
  checklist: 'checklist',
  subtasks: 'subtasks',
  recurrence: 'repeat',
  customFields: 'custom fields',
  proof: 'proof of completion',
};

export interface FormChecklist {
  title: string;
  items: Array<{ title: string; isRequired: boolean; sortOrder: number }>;
}

export interface FormRecurrence {
  type: 'DAILY' | 'WEEKDAYS' | 'WEEKLY' | 'MONTHLY' | 'YEARLY';
  frequency: number;
  /** JS weekday indexes (0 = Sunday). */
  daysOfWeek: number[];
  dayOfMonth: number;
  endMode: 'NEVER' | 'UNTIL_DATE' | 'COUNT';
  endsAt: string;
  maxOccurrences: number;
}

export interface FormProof {
  requiresCompletionProof: true;
  completionProofTypes: string[];
  completionProofType: string;
  completionProofMode: 'ANY_ONE' | 'ALL_SELECTED';
  completionProofMinAttachments: number;
  /** Evidence rules in the form's full shape, or null when the draft only asks for photos/notes. */
  completionEvidenceRules: {
    version: 1;
    location: { required: boolean; geofence: null; maxAccuracyMeters: null } | null;
    photoSlots: Array<{ key: string; label: string; required: boolean; minCount: number; liveCaptureOnly: boolean; selfie: boolean }>;
    signature: { required: boolean; label: string } | null;
    formFields: never[];
    maxCaptureAgeMinutes: null;
    requireApproval: boolean;
    retentionDays: null;
  } | null;
}

export interface DraftFormPatch {
  title: string;
  description: string;
  /** Null when the draft has no priority opinion ("NONE"): the form keeps what it has. */
  priority: string | null;
  taskType: string | null;
  projectId: string | null;
  departmentIds: string[] | null;
  assigneeIds: string[] | null;
  startDate: string | null;
  dueDate: string | null;
  dueTime: string | null;
  estimatedMinutes: string | null;
  labelIds: string[];
  newTags: string[];
  checklists: FormChecklist[];
  subtasks: Array<{ title: string; priority?: string; assigneeId?: string; dueDate?: string }>;
  recurrence: FormRecurrence | null;
  customFieldValues: Record<string, string>;
  proof: FormProof | null;
  /** Which parts of the form this patch fills (for the "AI filled …" note). */
  filled: FormFieldKey[];
}

/** Same layout the server uses when it creates an AI task (`composeDescription`). */
export function composeDraftDescription(d: Pick<TaskDraft, 'description' | 'objectives' | 'deliverables' | 'acceptanceCriteria'>): string {
  const parts: string[] = [];
  if (d.description.trim()) parts.push(d.description.trim());
  const section = (title: string, items: string[], check = false) => {
    const clean = items.map((i) => i.trim()).filter(Boolean);
    if (clean.length) parts.push(`**${title}**\n${clean.map((i) => `- ${check ? '[ ] ' : ''}${i}`).join('\n')}`);
  };
  section('Objectives', d.objectives);
  section('Deliverables', d.deliverables);
  section('Acceptance criteria', d.acceptanceCriteria, true);
  return parts.join('\n\n');
}

export function draftRecurrenceToForm(r: TaskDraft['recurrence'], dueDate: string | null): FormRecurrence | null {
  if (!r) return null;
  const days = r.daysOfWeek.map((code) => JS_WEEKDAYS.indexOf(code.toUpperCase())).filter((i) => i >= 0);
  const dueWeekday = dueDate ? new Date(`${dueDate}T12:00:00Z`).getUTCDay() : 1;
  const dueDayOfMonth = dueDate ? Number(dueDate.slice(8, 10)) || 1 : 1;
  return {
    type: r.type,
    frequency: Math.max(1, r.interval || 1),
    daysOfWeek: days.length ? days : [dueWeekday],
    dayOfMonth: r.dayOfMonth ?? dueDayOfMonth,
    endMode: r.endDate ? 'UNTIL_DATE' : r.count ? 'COUNT' : 'NEVER',
    endsAt: r.endDate ?? '',
    maxOccurrences: r.count ?? 10,
  };
}

/** Mirrors the server's `proofToTaskFields` so a filled form saves the same rules an AI-created task gets. */
export function draftProofToForm(proof: TaskDraft['proof']): FormProof | null {
  if (!proof || !Object.values(proof).some(Boolean)) return null;
  const types: string[] = [];
  if (proof.photo || proof.beforeAfter) types.push('PHOTO');
  if (proof.note) types.push('COMMENT');
  const needsRules = proof.beforeAfter || proof.location || proof.signature || proof.approval;
  return {
    requiresCompletionProof: true,
    completionProofTypes: types.length ? types : ['COMMENT'],
    completionProofType: types[0] || 'COMMENT',
    completionProofMode: types.length > 1 ? 'ALL_SELECTED' : 'ANY_ONE',
    completionProofMinAttachments: proof.photo && !proof.beforeAfter ? 1 : 0,
    completionEvidenceRules: needsRules
      ? {
          version: 1,
          location: proof.location ? { required: true, geofence: null, maxAccuracyMeters: null } : null,
          photoSlots: proof.beforeAfter
            ? [
                { key: 'before', label: 'Before photo', required: true, minCount: 1, liveCaptureOnly: true, selfie: false },
                { key: 'after', label: 'After photo', required: true, minCount: 1, liveCaptureOnly: true, selfie: false },
              ]
            : [],
          signature: proof.signature ? { required: true, label: 'Signature' } : null,
          formFields: [],
          maxCaptureAgeMinutes: null,
          requireApproval: Boolean(proof.approval),
          retentionDays: null,
        }
      : null,
  };
}

/**
 * @param defaultDueTime the workspace default the server would use for a due date without a time ("HH:mm").
 */
export function draftToFormPatch(d: TaskDraft, defaultDueTime: string | null = null): DraftFormPatch {
  const filled: FormFieldKey[] = [];
  const mark = (k: FormFieldKey, on: unknown) => {
    if (on) filled.push(k);
  };

  const description = composeDraftDescription(d);
  const priority = d.priority && d.priority !== 'NONE' ? d.priority : null;
  const taskType = d.taskType ? d.taskType.toUpperCase() : null;
  const checklistItems = d.checklist.map((t) => t.trim()).filter(Boolean);
  const subtasks = d.subtasks
    .filter((s) => s.title.trim())
    .map((s) => ({
      title: s.title.trim(),
      ...(s.priority && s.priority !== 'NONE' ? { priority: s.priority } : {}),
      ...(s.assigneeId ? { assigneeId: s.assigneeId } : {}),
      ...(s.dueDate ? { dueDate: s.dueDate } : {}),
    }));
  const customFieldValues: Record<string, string> = {};
  for (const v of d.customFieldValues) if (v.customFieldId && v.value !== '') customFieldValues[v.customFieldId] = v.value;
  const recurrence = draftRecurrenceToForm(d.recurrence, d.dueDate);
  const proof = draftProofToForm(d.proof);

  mark('title', d.title.trim());
  mark('description', description);
  mark('priority', priority);
  mark('taskType', taskType && taskType !== 'TASK');
  mark('project', d.projectId);
  mark('department', d.departmentId);
  mark('assignees', d.assigneeIds.length);
  mark('startDate', d.startDate);
  mark('dueDate', d.dueDate);
  mark('estimate', d.estimatedMinutes);
  mark('tags', d.labelIds.length || d.newTags.length);
  mark('checklist', checklistItems.length);
  mark('subtasks', subtasks.length);
  mark('recurrence', recurrence);
  mark('customFields', Object.keys(customFieldValues).length);
  mark('proof', proof);

  return {
    title: d.title.trim(),
    description,
    priority,
    taskType,
    projectId: d.projectId,
    departmentIds: d.departmentId ? [d.departmentId] : null,
    assigneeIds: d.assigneeIds.length ? [...d.assigneeIds] : null,
    startDate: d.startDate,
    dueDate: d.dueDate,
    dueTime: d.dueDate ? d.dueTime ?? defaultDueTime : null,
    estimatedMinutes: d.estimatedMinutes ? String(d.estimatedMinutes) : null,
    labelIds: [...d.labelIds],
    newTags: d.newTags.map((t) => t.trim()).filter(Boolean),
    checklists: checklistItems.length
      ? [{ title: 'Checklist', items: checklistItems.map((title, i) => ({ title, isRequired: true, sortOrder: i })) }]
      : [],
    subtasks,
    recurrence,
    customFieldValues,
    proof,
    filled,
  };
}

/** "title, assignees, due date and 4 more". */
export function filledSummary(fields: FormFieldKey[], max = 4): string {
  const names = fields.map((f) => FORM_FIELD_LABELS[f]);
  if (names.length <= max) return names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}` : names[0] || '';
  return `${names.slice(0, max).join(', ')} and ${names.length - max} more`;
}

/** The text sent to the AI from what the person typed in the form. */
export function instructionFromForm(title: string, description: string): string {
  return [title.trim(), description.trim()].filter(Boolean).join('\n');
}
