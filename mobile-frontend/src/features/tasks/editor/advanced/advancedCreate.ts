/**
 * Full Create: the advanced task settings of the create sheet, as plain data.
 *
 * Everything here is pure so it can be unit tested: the state shape, the
 * request fields it adds to POST /workspaces/{id}/tasks/unified (CreateTaskDto),
 * client-side checks that mirror the server's validation, the due-date presets,
 * the human-readable repeat preview and the requirement summary shown before
 * Create. The server stays authoritative: it re-validates every field, checks
 * workspace membership of every referenced id and rejects dependency cycles.
 */

export type DependencyDirection = 'BLOCKED_BY' | 'BLOCKING';
export type RecurrenceKind = 'NONE' | 'DAILY' | 'WEEKDAYS' | 'WEEKLY' | 'MONTHLY';
export type LocationMode = 'NONE' | 'START' | 'COMPLETION' | 'START_AND_COMPLETION';
export type ProofType = 'COMMENT' | 'PHOTO' | 'DOCUMENT' | 'VOICE_NOTE' | 'LINK';

export interface AdvancedCreateState {
  startDate: string | null; // YYYY-MM-DD
  estimateMinutes: string; // free text, validated
  reminderOffsets: number[]; // minutes before the due date; 0 = at the due time
  subtasks: string[];
  checklistItems: string[];
  recurrence: {kind: RecurrenceKind; interval: number; weekdays: number[]; count: number | null};
  dependencies: Array<{taskId: string; title: string; direction: DependencyDirection}>;
  watcherIds: string[];
  location: {mode: LocationMode; latitude: number | null; longitude: number | null; radiusMeters: number; label: string | null};
  proof: {required: boolean; types: ProofType[]; mode: 'ANY_ONE' | 'ALL_SELECTED'; prompt: string};
  approval: {required: boolean; submitOnCreate: boolean};
}

export const EMPTY_ADVANCED: AdvancedCreateState = {
  startDate: null,
  estimateMinutes: '',
  reminderOffsets: [],
  subtasks: [],
  checklistItems: [],
  recurrence: {kind: 'NONE', interval: 1, weekdays: [], count: null},
  dependencies: [],
  watcherIds: [],
  location: {mode: 'NONE', latitude: null, longitude: null, radiusMeters: 100, label: null},
  proof: {required: false, types: [], mode: 'ANY_ONE', prompt: ''},
  approval: {required: false, submitOnCreate: false},
};

export const REMINDER_CHOICES: ReadonlyArray<{minutes: number; label: string}> = [
  {minutes: 0, label: 'At due time'},
  {minutes: 15, label: '15 min before'},
  {minutes: 60, label: '1 hour before'},
  {minutes: 1440, label: '1 day before'},
];

export const PROOF_CHOICES: ReadonlyArray<{type: ProofType; label: string}> = [
  {type: 'PHOTO', label: 'Photo'},
  {type: 'DOCUMENT', label: 'Document'},
  {type: 'COMMENT', label: 'Comment'},
  {type: 'VOICE_NOTE', label: 'Voice note'},
  {type: 'LINK', label: 'Link'},
];

export const WEEKDAY_CODES = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'] as const;
const WEEKDAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** Server bounds (LOCATION_BOUNDS.radiusMeters in location-policy.ts). */
export const RADIUS_BOUNDS = {min: 20, max: 5000};
const MAX_ESTIMATE_MINUTES = 60 * 24 * 365;

// ---------------------------------------------------------------- dates

/** Calendar date (YYYY-MM-DD) of `now` in an IANA timezone; falls back to the device zone. */
export function dateInZone(now: Date, timeZone: string | null): string {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {timeZone: timeZone ?? undefined, year: 'numeric', month: '2-digit', day: '2-digit'}).formatToParts(now);
    const get = (t: string): string => parts.find(p => p.type === t)?.value ?? '';
    const out = `${get('year')}-${get('month')}-${get('day')}`;
    if (/^\d{4}-\d{2}-\d{2}$/.test(out)) {
      return out;
    }
  } catch {
    // unknown zone: use the device calendar below
  }
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/** Adds whole days to a YYYY-MM-DD date without touching time zones. */
export function addDays(date: string, days: number): string {
  const [y, m, d] = date.split('-').map(Number);
  const utc = new Date(Date.UTC(y ?? 1970, (m ?? 1) - 1, d ?? 1) + days * 86_400_000);
  return utc.toISOString().slice(0, 10);
}

export type DuePreset = 'today' | 'tomorrow' | 'next_week';

/** Today, Tomorrow, or next Monday, in the workspace timezone (all-day). */
export function duePresetDate(preset: DuePreset, now: Date, timeZone: string | null): string {
  const today = dateInZone(now, timeZone);
  if (preset === 'today') {
    return today;
  }
  if (preset === 'tomorrow') {
    return addDays(today, 1);
  }
  const [y, m, d] = today.split('-').map(Number);
  const weekday = new Date(Date.UTC(y ?? 1970, (m ?? 1) - 1, d ?? 1)).getUTCDay();
  const untilMonday = ((8 - weekday) % 7) || 7;
  return addDays(today, untilMonday);
}

// ---------------------------------------------------------------- recurrence preview

function ordinal(n: number): string {
  const s = ['th', 'st', 'nd', 'rd'];
  const v = n % 100;
  return `${n}${s[(v - 20) % 10] ?? s[v] ?? s[0]}`;
}

/** "Every 2 weeks on Mon and Thu, 10 times". Empty string when the task does not repeat. */
export function recurrencePreview(r: AdvancedCreateState['recurrence'], dueDate: string | null): string {
  if (r.kind === 'NONE') {
    return '';
  }
  const every = (unit: string): string => (r.interval > 1 ? `Every ${r.interval} ${unit}s` : `Every ${unit}`);
  let text: string;
  switch (r.kind) {
    case 'DAILY':
      text = every('day');
      break;
    case 'WEEKDAYS':
      text = 'Every weekday (Mon to Fri)';
      break;
    case 'WEEKLY': {
      const days = [...r.weekdays].sort((a, b) => a - b).map(i => WEEKDAY_NAMES[i]);
      const list = days.length <= 1 ? days.join('') : `${days.slice(0, -1).join(', ')} and ${days[days.length - 1]}`;
      text = `${every('week')}${list !== '' ? ` on ${list}` : ''}`;
      break;
    }
    case 'MONTHLY': {
      const day = dueDate != null ? Number(dueDate.slice(8, 10)) : NaN;
      text = `${every('month')}${Number.isFinite(day) && day > 0 ? ` on the ${ordinal(day)}` : ''}`;
      break;
    }
  }
  if (r.count != null) {
    text += `, ${r.count} time${r.count === 1 ? '' : 's'}`;
  }
  return text;
}

// ---------------------------------------------------------------- validation

export interface AdvancedIssue {
  field: string;
  message: string;
}

export function validateAdvanced(s: AdvancedCreateState, dueDate: string | null): AdvancedIssue[] {
  const issues: AdvancedIssue[] = [];
  const due = dueDate?.slice(0, 10) ?? null;
  if (s.startDate != null && due != null && s.startDate > due) {
    issues.push({field: 'startDate', message: 'Start date must be on or before the due date.'});
  }
  if (s.estimateMinutes.trim() !== '') {
    const n = Number(s.estimateMinutes.trim());
    if (!Number.isInteger(n) || n <= 0 || n > MAX_ESTIMATE_MINUTES) {
      issues.push({field: 'estimatedMinutes', message: 'Estimate must be a whole number of minutes.'});
    }
  }
  if (s.reminderOffsets.length > 0 && dueDate == null) {
    issues.push({field: 'reminders', message: 'Reminders need a due date.'});
  }
  if (s.recurrence.kind !== 'NONE') {
    if (dueDate == null) {
      issues.push({field: 'recurrenceRule', message: 'A repeating task needs a due date to repeat from.'});
    }
    if (!Number.isInteger(s.recurrence.interval) || s.recurrence.interval < 1 || s.recurrence.interval > 365) {
      issues.push({field: 'recurrenceRule', message: 'Repeat interval must be between 1 and 365.'});
    }
    if (s.recurrence.kind === 'WEEKLY' && s.recurrence.weekdays.length === 0) {
      issues.push({field: 'recurrenceRule', message: 'Pick at least one weekday.'});
    }
    if (s.recurrence.count != null && (s.recurrence.count < 1 || s.recurrence.count > 500)) {
      issues.push({field: 'recurrenceRule', message: 'Number of repeats must be between 1 and 500.'});
    }
  }
  const ids = s.dependencies.map(d => d.taskId);
  if (new Set(ids).size !== ids.length) {
    issues.push({field: 'dependencies', message: 'A task can only be linked once.'});
  }
  if (s.location.mode !== 'NONE') {
    if (s.location.latitude == null || s.location.longitude == null) {
      issues.push({field: 'locationVerificationConfig', message: 'Set the task location before requiring a check-in.'});
    }
    if (s.location.radiusMeters < RADIUS_BOUNDS.min || s.location.radiusMeters > RADIUS_BOUNDS.max) {
      issues.push({field: 'locationVerificationConfig', message: `Radius must be ${RADIUS_BOUNDS.min} to ${RADIUS_BOUNDS.max} m.`});
    }
  }
  if (s.proof.required && s.proof.types.length === 0) {
    issues.push({field: 'completionProofTypes', message: 'Choose at least one kind of completion evidence.'});
  }
  if (s.approval.submitOnCreate && !s.approval.required) {
    issues.push({field: 'submitForApprovalOnCreate', message: 'Turn on approval before submitting for it.'});
  }
  return issues;
}

// ---------------------------------------------------------------- payload

export interface AdvancedPayload {
  startDate?: string;
  estimatedMinutes?: number;
  reminders?: Array<{reminderType: 'AT_DUE_DATE' | 'BEFORE_DUE_DATE'; offsetMinutes: number; timezone?: string}>;
  subtasks?: Array<{title: string}>;
  checklists?: Array<{title: string; items: Array<{title: string}>}>;
  recurrenceRule?: {
    recurrenceType: Exclude<RecurrenceKind, 'NONE'>;
    frequency: number;
    daysOfWeek?: string;
    dayOfMonth?: number;
    behavior: 'SCHEDULE_BASED';
    endMode: 'NEVER' | 'COUNT';
    maxOccurrences?: number;
    timezone?: string;
  };
  dependencies?: Array<{taskId: string; direction: DependencyDirection}>;
  watcherIds?: string[];
  requiresLocationVerification?: boolean;
  locationVerificationConfig?: Record<string, unknown>;
  requiresCompletionProof?: boolean;
  completionProofType?: string;
  completionProofTypes?: string[];
  completionProofMode?: 'ANY_ONE' | 'ALL_SELECTED';
  completionProofPrompt?: string;
  requiresApproval?: boolean;
  submitForApprovalOnCreate?: boolean;
}

const clean = (xs: string[]): string[] => xs.map(x => x.trim()).filter(x => x !== '');

/** Only the fields the person actually set; nothing is sent for untouched sections. */
export function advancedPayload(s: AdvancedCreateState, opts: {dueDate: string | null; timezone: string | null}): AdvancedPayload {
  const out: AdvancedPayload = {};
  const tz = opts.timezone ?? undefined;
  if (s.startDate != null) {
    out.startDate = s.startDate;
  }
  if (s.estimateMinutes.trim() !== '') {
    out.estimatedMinutes = Number(s.estimateMinutes.trim());
  }
  if (s.reminderOffsets.length > 0 && opts.dueDate != null) {
    out.reminders = [...new Set(s.reminderOffsets)]
      .sort((a, b) => a - b)
      .map(m => ({reminderType: m === 0 ? 'AT_DUE_DATE' : 'BEFORE_DUE_DATE', offsetMinutes: m, ...(tz != null ? {timezone: tz} : {})}));
  }
  const subtasks = clean(s.subtasks);
  if (subtasks.length > 0) {
    out.subtasks = subtasks.map(title => ({title}));
  }
  const items = clean(s.checklistItems);
  if (items.length > 0) {
    out.checklists = [{title: 'Checklist', items: items.map(title => ({title}))}];
  }
  if (s.recurrence.kind !== 'NONE') {
    const day = opts.dueDate != null ? Number(opts.dueDate.slice(8, 10)) : NaN;
    out.recurrenceRule = {
      recurrenceType: s.recurrence.kind,
      frequency: s.recurrence.interval,
      ...(s.recurrence.kind === 'WEEKLY' ? {daysOfWeek: [...s.recurrence.weekdays].sort((a, b) => a - b).map(i => WEEKDAY_CODES[i]).join(',')} : {}),
      ...(s.recurrence.kind === 'MONTHLY' && Number.isFinite(day) && day > 0 ? {dayOfMonth: day} : {}),
      behavior: 'SCHEDULE_BASED',
      endMode: s.recurrence.count != null ? 'COUNT' : 'NEVER',
      ...(s.recurrence.count != null ? {maxOccurrences: s.recurrence.count} : {}),
      ...(tz != null ? {timezone: tz} : {}),
    };
  }
  if (s.dependencies.length > 0) {
    out.dependencies = s.dependencies.map(d => ({taskId: d.taskId, direction: d.direction}));
  }
  if (s.watcherIds.length > 0) {
    out.watcherIds = [...new Set(s.watcherIds)];
  }
  if (s.location.mode !== 'NONE' && s.location.latitude != null && s.location.longitude != null) {
    out.requiresLocationVerification = true;
    out.locationVerificationConfig = {
      version: 2,
      mode: s.location.mode,
      site: {
        name: s.location.label,
        latitude: s.location.latitude,
        longitude: s.location.longitude,
        radiusMeters: s.location.radiusMeters,
      },
      checkpoints: [],
    };
  }
  if (s.proof.required && s.proof.types.length > 0) {
    out.requiresCompletionProof = true;
    out.completionProofTypes = [...s.proof.types];
    out.completionProofType = s.proof.types.length === 1 ? s.proof.types[0] ?? 'MULTI' : 'MULTI';
    out.completionProofMode = s.proof.mode;
    if (s.proof.prompt.trim() !== '') {
      out.completionProofPrompt = s.proof.prompt.trim();
    }
  }
  if (s.approval.required) {
    out.requiresApproval = true;
    if (s.approval.submitOnCreate) {
      out.submitForApprovalOnCreate = true;
    }
  }
  return out;
}

// ---------------------------------------------------------------- summary

/** One line per requirement, shown above the Create button so nothing is a surprise. */
export function requirementSummary(s: AdvancedCreateState, dueDate: string | null): string[] {
  const lines: string[] = [];
  const repeat = recurrencePreview(s.recurrence, dueDate);
  if (repeat !== '') {
    lines.push(`Repeats: ${repeat}`);
  }
  if (s.reminderOffsets.length > 0) {
    lines.push(`${s.reminderOffsets.length} reminder${s.reminderOffsets.length === 1 ? '' : 's'}`);
  }
  const blockedBy = s.dependencies.filter(d => d.direction === 'BLOCKED_BY').length;
  const blocking = s.dependencies.length - blockedBy;
  if (blockedBy > 0) {
    lines.push(`Waits for ${blockedBy} task${blockedBy === 1 ? '' : 's'}`);
  }
  if (blocking > 0) {
    lines.push(`Blocks ${blocking} task${blocking === 1 ? '' : 's'}`);
  }
  if (s.location.mode !== 'NONE') {
    const when = s.location.mode === 'START' ? 'to start' : s.location.mode === 'COMPLETION' ? 'to complete' : 'to start and complete';
    lines.push(`On-site check ${when} (within ${s.location.radiusMeters} m)`);
  }
  if (s.proof.required && s.proof.types.length > 0) {
    const names = s.proof.types.map(t => PROOF_CHOICES.find(c => c.type === t)?.label ?? t);
    lines.push(`Evidence: ${names.join(s.proof.mode === 'ALL_SELECTED' ? ' and ' : ' or ')}`);
  }
  if (s.approval.required) {
    lines.push(s.approval.submitOnCreate ? 'Sent for approval when created' : 'Completion needs approval');
  }
  return lines;
}

/** Count of sections with something set, for the "Advanced settings (3)" badge. */
export function advancedCount(s: AdvancedCreateState): number {
  return [
    s.startDate != null || s.estimateMinutes.trim() !== '' || s.reminderOffsets.length > 0,
    clean(s.subtasks).length > 0 || clean(s.checklistItems).length > 0,
    s.recurrence.kind !== 'NONE' || s.dependencies.length > 0,
    s.location.mode !== 'NONE',
    s.proof.required,
    s.approval.required,
    s.watcherIds.length > 0,
  ].filter(Boolean).length;
}
