/**
 * Replay of queued project writes (repo unit 12, DEC-141). Only project
 * comments and milestone status are queued; structural moves and file
 * operations stay online.
 *  - project.comment: POST has no idempotency key, so replay first reads the
 *    discussion and skips posting when the person's identical comment from
 *    after the queue time is already there.
 *  - milestone.status: replay re-reads milestones; already in the wanted
 *    status → done; changed by someone else since (≠ fromStatus) → conflict,
 *    never overwritten.
 */

import type {ApiError} from '../../api/client';
import {invalidateScoped} from '../../api/scoped';
import type {OutboxMutation} from '../../infrastructure/offline/outboxQueue';
import {offlineSyncEngine, type SyncHandlerOutcome} from '../../infrastructure/offline/syncEngine';
import type {ConfirmedScope} from '../workspaces/types';

import {fetchMilestones, fetchProjectComments, postProjectComment, updateMilestone} from './api';

const SKEW_MS = 5 * 60_000;

function failure(error: ApiError, fallback: string): SyncHandlerOutcome {
  if (error.isNetworkError || error.isCancelled || error.status >= 500) {
    return {outcome: 'retry_later', message: 'Network unavailable.'};
  }
  if (error.status === 403 && error.problem.code === 'REAUTH_REQUIRED') {
    return {outcome: 'reauth_required'};
  }
  if (error.status === 409) {
    return {outcome: 'conflict', code: error.problem.code ?? 'CONFLICT', message: error.problem.detail ?? fallback};
  }
  return {outcome: 'failed', code: error.problem.code, message: error.problem.detail ?? fallback};
}

export function milestoneReplayDecision(current: string | null, wanted: string, from: string): 'send' | 'already_done' | 'conflict' | 'gone' {
  if (current == null) {
    return 'gone';
  }
  if (current === wanted) {
    return 'already_done';
  }
  return current === from ? 'send' : 'conflict';
}

export async function replayProjectComment(scope: ConfirmedScope, m: OutboxMutation): Promise<SyncHandlerOutcome> {
  if (m.kind !== 'project.comment') {
    return {outcome: 'failed', message: 'Not a queued project comment.'};
  }
  if (
    m.accountId !== scope.accountId ||
    m.workspaceId !== scope.workspaceId ||
    m.organizationId !== scope.organizationId
  ) {
    return {outcome: 'retry_later', message: 'Queued project comment belongs to another workspace.'};
  }
  const {projectId, content} = m.payload;
  const r = await fetchProjectComments(scope, projectId, undefined);
  if (r == null) {
    return {outcome: 'retry_later', message: 'Workspace changed.'};
  }
  if (!r.ok) {
    return failure(r, 'This project is no longer available to you.');
  }
  const since = Date.parse(m.queuedAt) - SKEW_MS;
  invalidateScoped(['project-comments', projectId], scope);
  if (r.data.comments.some(c => c.authorId === scope.accountId && c.content === content && Date.parse(c.createdAt) >= since)) {
    return {outcome: 'succeeded'};
  }
  const sent = await postProjectComment(scope, projectId, {content});
  return sent.result.ok ? {outcome: 'succeeded'} : failure(sent.result, 'The comment could not be posted.');
}

export async function replayMilestoneStatus(scope: ConfirmedScope, m: OutboxMutation): Promise<SyncHandlerOutcome> {
  if (m.kind !== 'milestone.status') {
    return {outcome: 'failed', message: 'Not a queued milestone change.'};
  }
  if (
    m.accountId !== scope.accountId ||
    m.workspaceId !== scope.workspaceId ||
    m.organizationId !== scope.organizationId
  ) {
    return {outcome: 'retry_later', message: 'Queued milestone update belongs to another workspace.'};
  }
  const {projectId, milestoneId, status, fromStatus} = m.payload;
  const r = await fetchMilestones(scope, projectId, undefined);
  if (r == null) {
    return {outcome: 'retry_later', message: 'Workspace changed.'};
  }
  if (!r.ok) {
    return failure(r, 'This project is no longer available to you.');
  }
  invalidateScoped(['project-milestones', projectId], scope);
  const decision = milestoneReplayDecision(r.data.find(x => x.id === milestoneId)?.status ?? null, status, fromStatus);
  if (decision === 'already_done') {
    return {outcome: 'succeeded'};
  }
  if (decision === 'gone') {
    return {outcome: 'failed', code: 'MILESTONE_NOT_FOUND', message: 'This milestone was removed.'};
  }
  if (decision === 'conflict') {
    return {outcome: 'conflict', code: 'MILESTONE_CHANGED', message: 'Someone changed this milestone meanwhile; your change was not applied.'};
  }
  const sent = await updateMilestone(scope, projectId, milestoneId, {status});
  return sent.result.ok ? {outcome: 'succeeded'} : failure(sent.result, 'The milestone could not be updated.');
}

let registered = false;
export function registerProjectSyncHandlers(): void {
  if (registered) {
    return;
  }
  registered = true;
  offlineSyncEngine.registerKind('project.comment', replayProjectComment);
  offlineSyncEngine.registerKind('milestone.status', replayMilestoneStatus);
}
