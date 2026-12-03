/**
 * Browser-side helpers for the AI Task Creator. They only shape and pre-check what the person edits;
 * the server re-checks every draft before anything is created.
 */
import type { AiTaskContext, DraftSection, DraftWarning, TaskDraft } from '../api/ai-tasks.api';

export const SECTION_LABELS: Record<DraftSection, string> = {
  title: 'Title',
  description: 'Description',
  details: 'Objectives, deliverables and criteria',
  people: 'Assignees, project and department',
  schedule: 'Dates, priority and repeat',
  checklist: 'Checklist',
  subtasks: 'Subtasks',
  tags: 'Tags',
  customFields: 'Custom fields',
};

export const OUTPUT_LANGUAGES = [
  { value: '', label: 'Same as my words' },
  { value: 'English', label: 'English' },
  { value: 'Hindi', label: 'Hindi' },
  { value: 'Hinglish', label: 'Hinglish' },
] as const;

export const TRANSLATE_TARGETS = ['English', 'Hindi', 'Hinglish', 'Marathi', 'Gujarati', 'Bengali', 'Tamil', 'Telugu', 'Urdu', 'Arabic', 'Spanish', 'French'];

export const SPEECH_LANGUAGES = [
  { value: 'auto', label: 'Detect language' },
  { value: 'en', label: 'English' },
  { value: 'hi', label: 'Hindi' },
  { value: 'hinglish', label: 'Hinglish' },
] as const;

/** The warnings the review screen can compute itself, so they update while the person types. */
export function localWarnings(d: TaskDraft, ctx: Pick<AiTaskContext, 'today' | 'customFields'>): DraftWarning[] {
  const out: DraftWarning[] = [];
  if (!d.title.trim()) out.push({ field: 'title', code: 'MISSING_TITLE', message: 'A title is required.', severity: 'error' });
  if (!d.assigneeIds.length) out.push({ field: 'assigneeIds', code: 'MISSING_ASSIGNEE', message: 'Nobody is assigned yet.', severity: 'warning' });
  if (!d.dueDate) {
    out.push({ field: 'dueDate', code: 'MISSING_DUE_DATE', message: d.recurrence ? 'A repeating task needs a first deadline.' : 'No deadline yet.', severity: d.recurrence ? 'error' : 'warning' });
  } else if (d.dueDate < ctx.today) {
    out.push({ field: 'dueDate', code: 'DUE_IN_PAST', message: 'The deadline is in the past.', severity: 'warning' });
  }
  if (d.startDate && d.dueDate && d.startDate > d.dueDate) {
    out.push({ field: 'startDate', code: 'START_AFTER_DUE', message: 'The start date is after the deadline.', severity: 'error' });
  }
  for (const f of ctx.customFields) {
    if (f.isRequired && !d.customFieldValues.some((v) => v.customFieldId === f.id && v.value.trim())) {
      out.push({ field: `customField:${f.id}`, code: 'MISSING_REQUIRED_FIELD', message: `"${f.name}" is required.`, severity: 'error' });
    }
  }
  return out;
}

const LOCAL_CODES = new Set(['MISSING_TITLE', 'MISSING_ASSIGNEE', 'MISSING_DUE_DATE', 'DUE_IN_PAST', 'START_AFTER_DUE', 'MISSING_REQUIRED_FIELD']);

/** Server notes that still apply, plus fresh local checks. Server errors about ids stay until the next check. */
export function mergeWarnings(server: DraftWarning[], local: DraftWarning[]): DraftWarning[] {
  const kept = server.filter((w) => !LOCAL_CODES.has(w.code));
  const seen = new Set<string>();
  return [...local, ...kept].filter((w) => {
    const k = `${w.code}:${w.field}:${w.message}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

export function hasBlockingIssue(warnings: DraftWarning[]): boolean {
  return warnings.some((w) => w.severity === 'error');
}

/** A field edit clears server errors about that field; they are checked again on confirm. */
export function clearFieldWarnings(d: TaskDraft, field: string): TaskDraft {
  return { ...d, warnings: d.warnings.filter((w) => w.field !== field || LOCAL_CODES.has(w.code)) };
}

export function newIdempotencyKey(): string {
  const rnd = typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID().replace(/-/g, '') : Math.random().toString(36).slice(2) + Date.now().toString(36);
  return `ai-${rnd}`.slice(0, 60);
}

export function formatClock(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

/** The most widely supported recording format of this browser. */
export function pickRecordingMime(isSupported: (t: string) => boolean): { mimeType: string; extension: string } | null {
  const candidates: Array<[string, string]> = [
    ['audio/webm;codecs=opus', 'webm'],
    ['audio/webm', 'webm'],
    ['audio/ogg;codecs=opus', 'ogg'],
    ['audio/mp4', 'm4a'],
  ];
  for (const [mimeType, extension] of candidates) {
    try {
      if (isSupported(mimeType)) return { mimeType, extension };
    } catch {
      // keep looking
    }
  }
  return null;
}

/** Turns analyser samples (0–255, centred on 128) into a loudness level from 0 to 1. */
export function levelFromSamples(samples: ArrayLike<number>): number {
  if (!samples.length) return 0;
  let sum = 0;
  for (let i = 0; i < samples.length; i++) {
    const v = (samples[i] - 128) / 128;
    sum += v * v;
  }
  return Math.min(1, Math.sqrt(sum / samples.length) * 3);
}

/** Keeps the latest `count` levels for the waveform, padding with silence at the start. */
export function pushLevel(levels: number[], level: number, count: number): number[] {
  const next = [...levels, level].slice(-count);
  return next.length < count ? [...Array(count - next.length).fill(0), ...next] : next;
}

/** Accepted audio uploads; the server checks the real format from the bytes. */
export const AUDIO_ACCEPT = 'audio/*,.mp3,.m4a,.wav,.webm,.ogg,.flac,.aac';

export function audioUploadProblem(file: { size: number; type: string; name: string }, maxBytes: number): string | null {
  if (!file.size) return 'This file is empty.';
  if (file.size > maxBytes) return `This file is larger than ${Math.floor(maxBytes / 1_048_576)} MB.`;
  if (file.type && !file.type.startsWith('audio/') && !/\.(mp3|m4a|wav|webm|ogg|flac|aac)$/i.test(file.name)) {
    return 'Choose an audio file (MP3, M4A, WAV, WebM, OGG, FLAC or AAC).';
  }
  return null;
}

/** "Mo Member, Ana Alpha +2" for compact summaries. */
export function namesSummary(ids: string[], members: Array<{ id: string; name: string }>, max = 2): string {
  const names = ids.map((id) => members.find((m) => m.id === id)?.name).filter((n): n is string => Boolean(n));
  if (!names.length) return 'Unassigned';
  return names.length > max ? `${names.slice(0, max).join(', ')} +${names.length - max}` : names.join(', ');
}

/** "Fri, 5 Dec · 10:30" or "Fri, 5 Dec · 19:00 (default)". */
export function deadlineLabel(d: Pick<TaskDraft, 'dueDate' | 'dueTime'>, defaultDueTime: string): string {
  if (!d.dueDate) return 'No deadline';
  const date = new Date(`${d.dueDate}T12:00:00Z`);
  const day = date.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
  return d.dueTime ? `${day} · ${d.dueTime}` : `${day} · ${defaultDueTime} (default)`;
}

export function priorityLabel(p: string): string {
  return p === 'NONE' ? 'No priority' : p.charAt(0) + p.slice(1).toLowerCase();
}

export function recurrenceLabel(r: TaskDraft['recurrence']): string {
  if (!r) return 'Does not repeat';
  const every = r.interval > 1 ? `Every ${r.interval} ` : 'Every ';
  const unit = { DAILY: 'day', WEEKDAYS: 'weekday', WEEKLY: 'week', MONTHLY: 'month', YEARLY: 'year' }[r.type];
  const days = r.daysOfWeek.length ? ` on ${r.daysOfWeek.map((d) => d.charAt(0) + d.slice(1).toLowerCase()).join(', ')}` : '';
  const month = r.dayOfMonth ? ` on day ${r.dayOfMonth}` : '';
  const end = r.endDate ? `, until ${r.endDate}` : r.count ? `, ${r.count} times` : '';
  return r.type === 'WEEKDAYS' ? `Every weekday${end}` : `${every}${r.interval > 1 ? `${unit}s` : unit}${days}${month}${end}`;
}

/** An empty draft for "Add a task by hand" in the review list. */
export function blankDraft(existingRefs: string[]): TaskDraft {
  let n = 1;
  while (existingRefs.includes(`T${n}`)) n++;
  return {
    ref: `T${n}`, title: '', description: '', objectives: [], deliverables: [], acceptanceCriteria: [], assigneeIds: [], projectId: null, departmentId: null,
    priority: 'MEDIUM', taskType: 'TASK', startDate: null, dueDate: null, dueTime: null, estimatedMinutes: null, labelIds: [], newTags: [], checklist: [],
    subtasks: [], dependsOn: [], recurrence: null, customFieldValues: [], warnings: [],
  };
}

/** Removing a draft also removes dependencies on it. */
export function withoutDraft(drafts: TaskDraft[], ref: string): TaskDraft[] {
  return drafts.filter((d) => d.ref !== ref).map((d) => (d.dependsOn.includes(ref) ? { ...d, dependsOn: d.dependsOn.filter((r) => r !== ref) } : d));
}

/** Drafts that will be created: included ones, with dependencies on excluded drafts dropped. */
export function draftsToCreate(drafts: TaskDraft[], excluded: Set<string>): TaskDraft[] {
  const kept = drafts.filter((d) => !excluded.has(d.ref));
  const refs = new Set(kept.map((d) => d.ref));
  return kept.map((d) => ({ ...d, dependsOn: d.dependsOn.filter((r) => refs.has(r)) }));
}
