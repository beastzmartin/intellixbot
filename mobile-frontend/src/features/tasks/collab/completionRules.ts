/**
 * Completion readiness, proof and reminder rules (repo unit 11). The server
 * decides; these helpers only turn its answers into actions and mirror its
 * validation so the person hears about a gap before sending.
 *
 * Sources: task-completion-engine.service.ts (evaluateCompletionReadiness,
 * submitCompletionProof, findMissingProofTypesInSubmission,
 * attachmentsNeeded), task-reminders.service.ts (custom reminders).
 */

import type {ProofAttachmentInput, ReminderInput} from '../api/unit11';
import type {CompletionBlocker, CompletionReadiness, TaskReminder} from '../api/unit11Schemas';

// ---------------------------------------------------------------- readiness → actions

export type CompletionStep =
  | {kind: 'complete'}
  | {kind: 'already_done'}
  | {kind: 'submit_proof'; blocker: CompletionBlocker; resubmit: boolean}
  | {kind: 'verify_location'; blocker: CompletionBlocker}
  | {kind: 'await_location_exception'; blocker: CompletionBlocker}
  | {kind: 'request_approval'; blocker: CompletionBlocker}
  | {kind: 'await_approval'; blocker: CompletionBlocker; approvalRequestId: string | null}
  | {kind: 'info'; blocker: CompletionBlocker};

/** Turns the readiness answer into the steps the screen offers, in the server's order. */
export function stepsFromReadiness(r: CompletionReadiness): CompletionStep[] {
  if (r.actionRequired === 'ALREADY_DONE') {
    return [{kind: 'already_done'}];
  }
  if (r.canComplete) {
    return [{kind: 'complete'}];
  }
  return r.blockers.map((b): CompletionStep => {
    switch (b.nextAction) {
      case 'SUBMIT_PROOF':
        return {kind: 'submit_proof', blocker: b, resubmit: false};
      case 'RESUBMIT_PROOF':
        return {kind: 'submit_proof', blocker: b, resubmit: true};
      case 'VERIFY_LOCATION':
        return {kind: 'verify_location', blocker: b};
      case 'AWAIT_LOCATION_EXCEPTION':
        return {kind: 'await_location_exception', blocker: b};
      case 'SUBMIT_FOR_APPROVAL':
        return {kind: 'request_approval', blocker: b};
      case 'AWAIT_APPROVAL': {
        const id = b.metadata?.approvalRequestId;
        return {kind: 'await_approval', blocker: b, approvalRequestId: typeof id === 'string' ? id : null};
      }
      default:
        return {kind: 'info', blocker: b};
    }
  });
}

// ---------------------------------------------------------------- proof requirement

export interface ProofRequirement {
  mode: 'ANY_ONE' | 'ALL_SELECTED';
  types: string[];
  minAttachments: number;
  prompt: string;
}

const PROOF_LABEL: Record<string, string> = {
  COMMENT: 'a note',
  LINK: 'a link',
  PHOTO: 'a photo',
  VIDEO: 'a video',
  VOICE_NOTE: 'a voice note',
  DOCUMENT: 'a document',
  FILE: 'a file',
  MULTI: 'any evidence',
  CUSTOM: 'evidence',
};

export function proofRequirementFrom(blocker: CompletionBlocker): ProofRequirement {
  const m = blocker.metadata ?? {};
  const types = Array.isArray(m.requiredTypes) ? m.requiredTypes.filter((t): t is string => typeof t === 'string').map(t => t.toUpperCase()) : ['COMMENT'];
  return {
    mode: m.mode === 'ALL_SELECTED' ? 'ALL_SELECTED' : 'ANY_ONE',
    types: types.length > 0 ? types : ['COMMENT'],
    minAttachments: typeof m.minAttachments === 'number' ? m.minAttachments : 0,
    prompt: blocker.message,
  };
}

export function describeRequirement(req: ProofRequirement): string {
  const parts = req.types.filter(t => t !== 'NO_PROOF').map(t => PROOF_LABEL[t] ?? t.toLowerCase());
  const joined = parts.length <= 1 ? parts.join('') : `${parts.slice(0, -1).join(', ')} ${req.mode === 'ALL_SELECTED' ? 'and' : 'or'} ${parts[parts.length - 1]}`;
  const files = req.minAttachments > 0 ? ` (at least ${req.minAttachments} file${req.minAttachments === 1 ? '' : 's'})` : '';
  return `Add ${joined}${files}.`;
}

/** Mirror of findMissingProofTypesInSubmission. */
export function missingProofTypes(types: ReadonlyArray<string>, sub: {notes: string; externalUrl: string; attachments: ReadonlyArray<Pick<ProofAttachmentInput, 'mimeType' | 'mediaType'>>}): string[] {
  const missing: string[] = [];
  const has = (prefix: string, media: string): boolean => sub.attachments.some(a => a.mimeType.startsWith(prefix) || a.mediaType === media);
  for (const raw of types) {
    const t = raw.toUpperCase();
    if (t === 'NO_PROOF') {
      continue;
    }
    if (t === 'COMMENT' && sub.notes.trim() === '') {
      missing.push(t);
    } else if (t === 'LINK' && sub.externalUrl.trim() === '' && !/https?:\/\/\S+/i.test(sub.notes)) {
      missing.push(t);
    } else if (t === 'PHOTO' && !has('image/', 'PHOTO')) {
      missing.push(t);
    } else if (t === 'VIDEO' && !has('video/', 'VIDEO')) {
      missing.push(t);
    } else if (t === 'VOICE_NOTE' && !has('audio/', 'VOICE_NOTE')) {
      missing.push(t);
    } else if ((t === 'DOCUMENT' || t === 'FILE') && sub.attachments.length === 0) {
      missing.push(t);
    } else if ((t === 'MULTI' || t === 'CUSTOM') && sub.attachments.length === 0 && sub.notes.trim() === '' && sub.externalUrl.trim() === '') {
      missing.push(t);
    }
  }
  return missing;
}

/** Mirror of attachmentsNeeded. */
export function attachmentsNeeded(types: ReadonlyArray<string>, mode: string, min: number, given: number): number {
  const textual = types.filter(t => t === 'COMMENT' || t === 'LINK');
  const files = types.filter(t => !['COMMENT', 'LINK', 'NONE', 'NO_PROOF'].includes(t));
  if (files.length === 0) {
    return 0;
  }
  if (mode !== 'ALL_SELECTED' && textual.length > 0 && given === 0) {
    return 0;
  }
  return min;
}

/** The first problem the server would report, or null. */
export function checkProof(
  req: ProofRequirement,
  sub: {notes: string; externalUrl: string; attachments: ReadonlyArray<ProofAttachmentInput>},
): string | null {
  if (sub.notes.trim() === '' && sub.externalUrl.trim() === '' && sub.attachments.length === 0) {
    return 'Add a note, a link or a file.';
  }
  if (sub.externalUrl.trim() !== '' && !/^https?:\/\/\S+$/i.test(sub.externalUrl.trim())) {
    return 'Links must start with http:// or https://.';
  }
  if (sub.notes.length > 4000) {
    return 'Notes can be at most 4000 characters.';
  }
  const need = attachmentsNeeded(req.types, req.mode, req.minAttachments, sub.attachments.length);
  if (sub.attachments.length < need) {
    return `Attach at least ${need} file${need === 1 ? '' : 's'}.`;
  }
  if (req.mode === 'ALL_SELECTED') {
    const missing = missingProofTypes(req.types, sub);
    if (missing.length > 0) {
      return `Still missing: ${missing.map(t => PROOF_LABEL[t] ?? t).join(', ')}.`;
    }
  } else if (!req.types.includes('NO_PROOF') && req.types.every(t => missingProofTypes([t], sub).length > 0)) {
    return `This proof does not match what the task asks for: ${req.types.map(t => PROOF_LABEL[t] ?? t).join(' or ')}.`;
  }
  return null;
}

export function mediaTypeFor(mimeType: string): NonNullable<ProofAttachmentInput['mediaType']> {
  if (mimeType.startsWith('image/')) {
    return 'PHOTO';
  }
  if (mimeType.startsWith('video/')) {
    return 'VIDEO';
  }
  if (mimeType.startsWith('audio/')) {
    return 'VOICE_NOTE';
  }
  return 'DOCUMENT';
}

/** Review states are kept apart: pending review is never shown as accepted. */
export function proofStatusLabel(status: string): {label: string; tone: 'info' | 'success' | 'warning' | 'danger' | 'neutral'} {
  switch (status) {
    case 'SUBMITTED':
    case 'PENDING_REVIEW':
    case 'SUBMITTED_FOR_REVIEW': // checklist items (checklists.service.ts submitItemProof)
      return {label: 'Waiting for review', tone: 'info'};
    case 'PENDING': // checklist item: proof not submitted yet
      return {label: 'Proof needed', tone: 'warning'};
    case 'NOT_REQUIRED':
      return {label: 'No review needed', tone: 'neutral'};
    case 'APPROVED':
      return {label: 'Accepted', tone: 'success'};
    case 'CHANGES_REQUESTED':
      return {label: 'Changes requested', tone: 'warning'};
    case 'REJECTED':
      return {label: 'Rejected', tone: 'danger'};
    case 'SUPERSEDED':
      return {label: 'Replaced by a newer submission', tone: 'neutral'};
    default:
      return {label: status.toLowerCase().replace(/_/g, ' '), tone: 'neutral'};
  }
}

export function locationStatusLabel(status: string): {label: string; tone: 'info' | 'success' | 'warning' | 'danger' | 'neutral'} {
  switch (status) {
    case 'VERIFIED':
      return {label: 'Verified on site', tone: 'success'};
    case 'EXCEPTION_APPROVED':
      return {label: 'Exception approved', tone: 'success'};
    case 'EXCEPTION_REQUESTED':
      return {label: 'Exception waiting for review', tone: 'info'};
    case 'EXCEPTION_REJECTED':
      return {label: 'Exception rejected', tone: 'danger'};
    case 'OUTSIDE_RADIUS':
      return {label: 'Outside the site area', tone: 'warning'};
    case 'LOW_ACCURACY':
      return {label: 'Location not accurate enough', tone: 'warning'};
    case 'PERMISSION_DENIED':
      return {label: 'Location permission denied', tone: 'warning'};
    case 'UNCERTAIN':
      return {label: 'Too close to the edge to confirm', tone: 'warning'};
    case 'STALE':
      return {label: 'Reading too old', tone: 'warning'};
    case 'CLOCK_INVALID':
      return {label: 'Device time is wrong', tone: 'warning'};
    case 'RISK_FLAGGED':
      return {label: 'Simulated location reported', tone: 'danger'};
    case 'PENDING_REVIEW':
      return {label: 'Taken offline, waiting for review', tone: 'info'};
    default:
      return {label: 'Could not verify', tone: 'warning'};
  }
}

// ---------------------------------------------------------------- reminders

export const MAX_REMINDER_OFFSET_MINUTES = 43_200; // CreateTaskReminderInputDto @Max

/** Reminder choices the server honours for custom reminders (AT_DUE_DATE and BEFORE_DUE_DATE; SPECIFIC_TIME is ignored). */
export const REMINDER_PRESETS: ReadonlyArray<{offset: number; label: string}> = [
  {offset: 0, label: 'At due time'},
  {offset: 15, label: '15 minutes before'},
  {offset: 60, label: '1 hour before'},
  {offset: 180, label: '3 hours before'},
  {offset: 1440, label: '1 day before'},
  {offset: 10_080, label: '1 week before'},
];

export function reminderLabel(offsetMinutes: number): string {
  const preset = REMINDER_PRESETS.find(p => p.offset === offsetMinutes);
  if (preset != null) {
    return preset.label;
  }
  if (offsetMinutes % 1440 === 0) {
    return `${offsetMinutes / 1440} days before`;
  }
  if (offsetMinutes % 60 === 0) {
    return `${offsetMinutes / 60} hours before`;
  }
  return `${offsetMinutes} minutes before`;
}

export function remindersBody(offsets: ReadonlyArray<number>): ReminderInput[] {
  return [...new Set(offsets)]
    .filter(o => Number.isInteger(o) && o >= 0 && o <= MAX_REMINDER_OFFSET_MINUTES)
    .sort((a, b) => a - b)
    .map(o => (o === 0 ? {reminderType: 'AT_DUE_DATE' as const} : {reminderType: 'BEFORE_DUE_DATE' as const, offsetMinutes: o}));
}

/**
 * What the server actually scheduled compared with what was asked. The PUT
 * answer carries no warnings, so the app re-reads and explains the difference
 * (workspace maximum, customisation turned off, or no due date).
 */
export function explainScheduled(
  requested: ReadonlyArray<number>,
  scheduled: ReadonlyArray<Pick<TaskReminder, 'offsetMinutes' | 'status' | 'isOverdueReminder'>>,
  hasDueDate: boolean,
  hasRecipients = true,
): string | null {
  if (requested.length === 0) {
    return null;
  }
  if (!hasDueDate) {
    return 'Reminders need a due date. Add one, then save the reminders again.';
  }
  // task-reminders.service.ts sends reminders to direct assignees and assigned department members only.
  if (!hasRecipients) {
    return 'Reminders go to the people assigned to this task. Assign someone, then save the reminders again.';
  }
  const active = new Set(scheduled.filter(r => r.status === 'PENDING' && r.isOverdueReminder !== true).map(r => r.offsetMinutes));
  const kept = [...new Set(requested)].filter(o => active.has(o));
  if (kept.length === new Set(requested).size) {
    return null;
  }
  if (active.size === 0) {
    return 'The workspace did not schedule these reminders (its reminder limit or settings apply).';
  }
  const extra = [...active].filter(o => !requested.includes(o));
  if (extra.length > 0 && kept.length === 0) {
    return 'This workspace uses its own default reminders; your choice was not applied.';
  }
  return `The workspace kept ${kept.length} of ${new Set(requested).size} reminders (its maximum per task applies; the ones closest to the deadline are kept).`;
}
