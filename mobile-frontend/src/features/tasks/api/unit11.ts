/**
 * Repo unit 11 bindings: recurrence, reminders, completion readiness & proof,
 * location verification, approval request, task templates and the checklist
 * operations Part 4 did not bind. Paths come from `apiPaths` (relative to
 * getApiBase()) and are checked against contracts/api/openapi.json
 * (tests/unit/part11/contract-part11.test.ts).
 *
 * Mutating calls that the person did not explicitly ask for are never made:
 * POST /tasks/{id}/recurrence/next creates a task and is only sent from the
 * "Create next occurrence now" confirmation.
 */

import type {ApiResult} from '../../../api/client';
import {scopedRead, scopedWrite} from '../../../api/scoped';
import {apiPaths} from '../../../config/api';
import type {ConfirmedScope} from '../../workspaces/types';

import {AckSchema} from './schemas';
import {
  ChecklistSubmissionsSchema,
  ChecklistsFullSchema,
  CompletionProofsSchema,
  CompletionReadinessSchema,
  CreatedApprovalRequestSchema,
  CreatedOccurrenceSchema,
  IdOnlySchema,
  LocationStateSchema,
  LocationVerificationSchema,
  LocationVerificationsSchema,
  MaybeRecurrenceSchema,
  ProofWriteSchema,
  RecurrenceRuleSchema,
  ReminderLogsSchema,
  RemindersWithLogsSchema,
  ResolvedTemplateSchema,
  ReviewQueueSchema,
  TaskTemplateSchema,
  TaskTemplatesSchema,
  type ChecklistFull,
  type CompletionReadiness,
  type RecurrenceRule,
} from './unit11Schemas';

type Signal = AbortSignal | undefined;

// ---------------------------------------------------------------- recurrence

/** Body of PATCH/PUT /tasks/{id}/recurrence (UpsertTaskRecurrenceDto). */
export interface RecurrenceBody {
  recurrenceType: 'DAILY' | 'WEEKDAYS' | 'WEEKLY' | 'MONTHLY' | 'YEARLY' | 'CUSTOM';
  frequency?: number;
  intervalDays?: number | null;
  daysOfWeek?: string | null;
  dayOfMonth?: number | null;
  monthDayPolicy?: 'CLAMP' | 'LAST_DAY' | 'SKIP';
  behavior?: 'SCHEDULE_BASED' | 'COMPLETION_BASED';
  endMode?: 'NEVER' | 'UNTIL_DATE' | 'COUNT';
  timezone?: string;
  startsAt?: string;
  endsAt?: string | null;
  maxOccurrences?: number | null;
  status?: 'ACTIVE' | 'PAUSED' | 'COMPLETED';
  skipMissedOccurrences?: boolean;
  editScope?: 'THIS_ONLY' | 'THIS_AND_FOLLOWING' | 'ENTIRE_SERIES';
}

/** GET /tasks/{id}/recurrence → rule row or null (task.read). */
export function fetchRecurrence(scope: ConfirmedScope, taskId: string, signal: Signal): Promise<ApiResult<RecurrenceRule | null> | null> {
  return scopedRead(scope, apiPaths.taskRecurrence(taskId), MaybeRecurrenceSchema, {signal});
}

/** PUT /tasks/{id}/recurrence — full upsert (task.update + project edit). */
export function putRecurrence(scope: ConfirmedScope, taskId: string, body: RecurrenceBody) {
  return scopedWrite(scope, apiPaths.taskRecurrence(taskId), RecurrenceRuleSchema, {method: 'PUT', body});
}

/** PATCH /tasks/{id}/recurrence — partial change (pause / resume). Same service as PUT. */
export function patchRecurrence(scope: ConfirmedScope, taskId: string, body: Partial<RecurrenceBody>) {
  return scopedWrite(scope, apiPaths.taskRecurrence(taskId), RecurrenceRuleSchema, {method: 'PATCH', body});
}

/** DELETE /tasks/{id}/recurrence. */
export function deleteRecurrence(scope: ConfirmedScope, taskId: string) {
  return scopedWrite(scope, apiPaths.taskRecurrence(taskId), AckSchema, {method: 'DELETE'});
}

/** POST /tasks/{id}/recurrence/next — MUTATES: creates the next occurrence now. Explicit action only. */
export function createNextOccurrence(scope: ConfirmedScope, taskId: string) {
  return scopedWrite(scope, apiPaths.taskRecurrenceNext(taskId), CreatedOccurrenceSchema, {method: 'POST'});
}

// ---------------------------------------------------------------- reminders

export interface ReminderInput {
  reminderType: 'AT_DUE_DATE' | 'BEFORE_DUE_DATE';
  offsetMinutes?: number;
  channels?: string[];
}

/** GET /tasks/{id}/reminders → {reminders, deliveryLogs} (task read). */
export function fetchReminders(scope: ConfirmedScope, taskId: string, signal: Signal) {
  return scopedRead(scope, apiPaths.taskReminders(taskId), RemindersWithLogsSchema, {signal});
}

/** PUT /tasks/{id}/reminders {reminders?, remindersDisabled?} — runs updateTask (task.update). Answer is the task. */
export function putReminders(scope: ConfirmedScope, taskId: string, body: {reminders?: ReminderInput[]; remindersDisabled?: boolean}) {
  return scopedWrite(scope, apiPaths.taskReminders(taskId), AckSchema, {method: 'PUT', body});
}

/** GET /tasks/{id}/reminders/logs → latest 50 delivery attempts. */
export function fetchReminderLogs(scope: ConfirmedScope, taskId: string, signal: Signal) {
  return scopedRead(scope, apiPaths.taskReminderLogs(taskId), ReminderLogsSchema, {signal});
}

// ---------------------------------------------------------------- readiness & proof

/** GET /tasks/{id}/completion-readiness (the task must be readable; read-only; a PERMISSIONS blocker says if completion is denied). */
export function fetchCompletionReadiness(scope: ConfirmedScope, taskId: string, signal: Signal): Promise<ApiResult<CompletionReadiness> | null> {
  return scopedRead(scope, apiPaths.taskCompletionReadiness(taskId), CompletionReadinessSchema, {signal});
}

export interface ProofAttachmentInput {
  attachmentId?: string;
  originalFileName: string;
  mimeType: string;
  sizeBytes: number;
  mediaType?: 'PHOTO' | 'VIDEO' | 'DOCUMENT' | 'VOICE_NOTE' | 'FILE';
  /** Evidence v2 photo slot key (before, after, …). */
  slot?: string;
  /** Where the file came from; files already on the task are FILE. */
  captureSource?: 'CAMERA' | 'GALLERY' | 'FILE';
}

/** POST /tasks/{id}/completion-proof (task.update + project edit). Online only. */
export function submitCompletionProof(
  scope: ConfirmedScope,
  taskId: string,
  body: {
    proofType?: string;
    notes?: string;
    externalUrl?: string;
    attachments?: ProofAttachmentInput[];
    /** Evidence v2: {location, signature, formValues}; device GPS is reported evidence, checked by the server. */
    evidence?: Record<string, unknown>;
    /** Latest proof version seen in this cycle (0 = none); newer on the server → 409 PROOF_VERSION_CONFLICT. */
    expectedProofVersion?: number;
    completionCycle?: number;
    /** Reuse the same key when retrying after a dropped connection: the proof is stored once. */
    idempotencyKey?: string;
  },
) {
  return scopedWrite(scope, apiPaths.taskCompletionProof(taskId), ProofWriteSchema, {method: 'POST', body});
}

/** GET /tasks/{id}/completion-proofs — all versions, newest first (task.read). */
export function fetchCompletionProofs(scope: ConfirmedScope, taskId: string, signal: Signal) {
  return scopedRead(scope, apiPaths.taskCompletionProofs(taskId), CompletionProofsSchema, {signal});
}

/** POST /tasks/{id}/completion-proofs/review (task.approve). Reject needs a reason. */
export function reviewCompletionProof(
  scope: ConfirmedScope,
  taskId: string,
  body: {decision: 'APPROVE' | 'REQUEST_CHANGES' | 'REJECT'; comment?: string; rejectionReason?: string; proofId?: string},
) {
  return scopedWrite(scope, apiPaths.taskCompletionProofReview(taskId), ProofWriteSchema, {method: 'POST', body});
}

// ---------------------------------------------------------------- location

export interface VerifyLocationBody {
  latitude?: number;
  longitude?: number;
  accuracyMeters?: number;
  capturedAt?: string;
  /** MOBILE for the device GPS module, BROWSER for the web preview's browser reading. */
  deviceSource: 'MOBILE' | 'BROWSER';
  permissionDenied?: boolean;
  failureReason?: string;
  isMocked?: boolean | undefined;
  queuedOffline?: boolean;
  clientEventId?: string;
}

export type LocationPhase = 'CHECK_IN' | 'CHECK_OUT' | 'CHECKPOINT';

/** GET /tasks/{id}/location: rules, progress and the caller's next step. */
export function fetchLocationState(scope: ConfirmedScope, taskId: string, signal: Signal) {
  return scopedRead(scope, apiPaths.taskLocationState(taskId), LocationStateSchema, {signal});
}

/** POST check-in / check-out / checkpoint verify. Assignees only; the server decides and records every attempt. */
export function submitLocationReading(scope: ConfirmedScope, taskId: string, phase: LocationPhase, body: VerifyLocationBody, checkpointId?: string) {
  const path =
    phase === 'CHECK_IN'
      ? apiPaths.taskLocationCheckIn(taskId)
      : phase === 'CHECK_OUT'
        ? apiPaths.taskLocationCheckOut(taskId)
        : apiPaths.taskLocationCheckpoint(taskId, checkpointId ?? '');
  return scopedWrite(scope, path, LocationVerificationSchema, {method: 'POST', body});
}

/** POST /tasks/{id}/location/exceptions {reason, phase, checkpointId?}. */
export function requestStepException(scope: ConfirmedScope, taskId: string, body: {reason: string; phase: LocationPhase; checkpointId?: string}) {
  return scopedWrite(scope, apiPaths.taskLocationExceptions(taskId), LocationVerificationSchema, {method: 'POST', body});
}

/** POST /tasks/{id}/location/verify (task.read). The server decides the status. */
export function verifyLocation(scope: ConfirmedScope, taskId: string, body: VerifyLocationBody) {
  return scopedWrite(scope, apiPaths.taskLocationVerify(taskId), LocationVerificationSchema, {method: 'POST', body});
}

/** POST /tasks/{id}/location/exception {reason} (task.read). */
export function requestLocationException(scope: ConfirmedScope, taskId: string, reason: string) {
  return scopedWrite(scope, apiPaths.taskLocationException(taskId), LocationVerificationSchema, {method: 'POST', body: {reason}});
}

/** POST /tasks/{id}/location/exception/review {decision, note?} (task.approve). */
export function reviewLocationException(scope: ConfirmedScope, taskId: string, body: {decision: 'APPROVE' | 'REJECT'; note?: string; verificationId?: string}) {
  return scopedWrite(scope, apiPaths.taskLocationExceptionReview(taskId), LocationVerificationSchema, {method: 'POST', body});
}

/** GET /tasks/{id}/location/verifications (task.read). */
export function fetchLocationVerifications(scope: ConfirmedScope, taskId: string, signal: Signal) {
  return scopedRead(scope, apiPaths.taskLocationVerifications(taskId), LocationVerificationsSchema, {signal});
}

// ---------------------------------------------------------------- approval request

/**
 * POST /tasks/{id}/approval-requests (approvals.controller.ts → createApprovalRequest, module TASK).
 * `POST /tasks/{id}/approval/submit` calls the same service; this unit binds the inventory route only.
 */
export function requestTaskApproval(scope: ConfirmedScope, taskId: string, body: {notes?: string; idempotencyKey: string}) {
  return scopedWrite(scope, apiPaths.taskApprovalRequests(taskId), CreatedApprovalRequestSchema, {
    method: 'POST',
    body,
    idempotencyKey: body.idempotencyKey,
  });
}

// ---------------------------------------------------------------- templates

/** GET /workspaces/{id}/task-templates (task.read; personal templates of others hidden by the server). */
export function fetchTemplates(scope: ConfirmedScope, signal: Signal) {
  return scopedRead(scope, apiPaths.workspaceTaskTemplates(scope.workspaceId), TaskTemplatesSchema, {signal});
}

/** POST /workspaces/{id}/task-templates (task.create). */
export function createTemplate(
  scope: ConfirmedScope,
  body: {name: string; description?: string; scopeType: 'PERSONAL' | 'WORKSPACE'; templateData: Record<string, unknown>},
) {
  return scopedWrite(scope, apiPaths.workspaceTaskTemplates(scope.workspaceId), TaskTemplateSchema, {method: 'POST', body});
}

/** PATCH /task-templates/{id} (task.update; personal: owner only). */
export function updateTemplate(scope: ConfirmedScope, templateId: string, body: {name?: string; description?: string; isActive?: boolean}) {
  return scopedWrite(scope, apiPaths.taskTemplate(templateId), TaskTemplateSchema, {method: 'PATCH', body});
}

/** DELETE /task-templates/{id} (task.delete; personal: owner only). */
export function deleteTemplate(scope: ConfirmedScope, templateId: string) {
  return scopedWrite(scope, apiPaths.taskTemplate(templateId), AckSchema, {method: 'DELETE'});
}

/** POST /workspaces/{id}/task-templates/{tid}/resolve {projectId?} — read-like: resolves fields for the create form. */
export function resolveTemplate(scope: ConfirmedScope, templateId: string, projectId: string | null) {
  return scopedWrite(scope, apiPaths.workspaceTaskTemplateResolve(scope.workspaceId, templateId), ResolvedTemplateSchema, {
    method: 'POST',
    body: {projectId},
  });
}

// ---------------------------------------------------------------- checklists

/** GET /tasks/{id}/checklists[?includeArchived=true] with unit 11 item fields. */
export function fetchChecklistsFull(scope: ConfirmedScope, taskId: string, includeArchived: boolean, signal: Signal): Promise<ApiResult<ChecklistFull[]> | null> {
  return scopedRead(scope, apiPaths.taskChecklists(taskId), ChecklistsFullSchema, {
    signal,
    query: {includeArchived: includeArchived ? 'true' : undefined},
  });
}

/** PATCH /tasks/{id}/checklists/reorder {orderedChecklistIds} (checklist edit). */
export function reorderChecklists(scope: ConfirmedScope, taskId: string, orderedChecklistIds: string[]) {
  return scopedWrite(scope, apiPaths.taskChecklistsReorder(taskId), AckSchema, {method: 'PATCH', body: {orderedChecklistIds}});
}

/** PATCH /checklists/{id} {title} — rename. */
export function renameChecklist(scope: ConfirmedScope, checklistId: string, title: string) {
  return scopedWrite(scope, apiPaths.checklist(checklistId), AckSchema, {method: 'PATCH', body: {title}});
}

/** POST /checklists/{id}/duplicate. */
export function duplicateChecklist(scope: ConfirmedScope, checklistId: string) {
  return scopedWrite(scope, apiPaths.checklistDuplicate(checklistId), AckSchema, {method: 'POST'});
}

/** DELETE /checklists/{id} (mandatory items need configure rights; the server decides). */
export function deleteChecklist(scope: ConfirmedScope, checklistId: string) {
  return scopedWrite(scope, apiPaths.checklist(checklistId), AckSchema, {method: 'DELETE'});
}

/** PATCH /checklists/{id}/items/reorder {orderedItemIds} — the full current set (the server does not check membership). */
export function reorderChecklistItems(scope: ConfirmedScope, checklistId: string, orderedItemIds: string[]) {
  return scopedWrite(scope, apiPaths.checklistItemsReorder(checklistId), AckSchema, {method: 'PATCH', body: {orderedItemIds}});
}

export interface ChecklistItemPatch {
  title?: string;
  instructions?: string | null;
  isRequired?: boolean;
  isCompleted?: boolean;
  proofRequired?: boolean | null;
  proofType?: string | null;
  proofPrompt?: string | null;
}

/** PATCH /checklist-items/{id} (edit fields; isCompleted = complete permission). */
export function updateChecklistItem(scope: ConfirmedScope, itemId: string, body: ChecklistItemPatch) {
  return scopedWrite(scope, apiPaths.checklistItem(itemId), AckSchema, {method: 'PATCH', body});
}

/** DELETE /checklist-items/{id}. */
export function deleteChecklistItem(scope: ConfirmedScope, itemId: string) {
  return scopedWrite(scope, apiPaths.checklistItem(itemId), AckSchema, {method: 'DELETE'});
}

/** POST /checklist-items/{id}/duplicate|archive|restore. */
export function checklistItemAction(scope: ConfirmedScope, itemId: string, action: 'duplicate' | 'archive' | 'restore') {
  return scopedWrite(scope, apiPaths.checklistItemAction(itemId, action), AckSchema, {method: 'POST'});
}

export interface ChecklistProofFile {
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  storageKey: string;
  mediaType?: 'PHOTO' | 'VIDEO' | 'DOCUMENT' | 'VOICE_NOTE' | 'FILE';
}

/** POST /checklist-items/{id}/submit-proof (complete / submit_proof permission). Files need a server storage key. */
export function submitChecklistProof(
  scope: ConfirmedScope,
  itemId: string,
  body: {proofType?: string; comment?: string; attachments?: ChecklistProofFile[]; submitForReview?: boolean},
) {
  return scopedWrite(scope, apiPaths.checklistItemAction(itemId, 'submit-proof'), IdOnlySchema.partial(), {method: 'POST', body});
}

/** POST /checklist-items/{id}/review {decision, comment?, rejectionReason?} (checklist.review / manage / configure / task.approve). */
export function reviewChecklistItem(
  scope: ConfirmedScope,
  itemId: string,
  body: {decision: 'APPROVE' | 'REQUEST_CHANGES'; comment?: string; rejectionReason?: string},
) {
  return scopedWrite(scope, apiPaths.checklistItemAction(itemId, 'review'), AckSchema, {method: 'POST', body});
}

/** GET /checklist-items/{id}/submissions (newest version first). */
export function fetchChecklistSubmissions(scope: ConfirmedScope, itemId: string, signal: Signal) {
  return scopedRead(scope, apiPaths.checklistItemSubmissions(itemId), ChecklistSubmissionsSchema, {signal});
}

/** GET /workspaces/{id}/checklists/review-queue[?status&search] (task.read; at most 150 rows). */
export function fetchChecklistReviewQueue(scope: ConfirmedScope, query: {status?: string; search?: string}, signal: Signal) {
  return scopedRead(scope, apiPaths.workspaceChecklistReviewQueue(scope.workspaceId), ReviewQueueSchema, {signal, query});
}
