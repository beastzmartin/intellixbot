import {z} from 'zod';

import type {ApiResult} from '../../../api/client';
import {scopedRead, scopedWrite, type ScopedWriteResult} from '../../../api/scoped';
import {apiPaths} from '../../../config/api';
import type {ConfirmedScope} from '../../workspaces/types';
import {
  ApprovalAckSchema,
  ApprovalDashboardSchema,
  ApprovalDetailsSchema,
  ApprovalInboxResponseSchema,
  TaskApprovalSummarySchema,
  type ApprovalDashboard,
  type ApprovalDecisionType,
  type ApprovalDetails,
  type ApprovalInboxResponse,
  type ApprovalTab,
  type TaskApprovalSummary,
} from '../types';

export interface ApprovalInboxQuery {
  readonly tab: ApprovalTab;
  readonly search?: string | undefined;
  readonly priority?: string | undefined;
  readonly status?: string | undefined;
  readonly sort?: string | undefined;
  readonly projectId?: string | undefined;
  readonly employeeId?: string | undefined;
  readonly from?: string | undefined;
  readonly page?: number | undefined;
  readonly limit?: number | undefined;
}

export function fetchApprovalDashboard(
  scope: ConfirmedScope,
  signal?: AbortSignal,
): Promise<ApiResult<ApprovalDashboard> | null> {
  return scopedRead(scope, apiPaths.workspaceApprovalDashboard(scope.workspaceId), ApprovalDashboardSchema, {
    signal,
  });
}

export function fetchApprovalInbox(
  scope: ConfirmedScope,
  query: ApprovalInboxQuery,
  signal?: AbortSignal,
): Promise<ApiResult<ApprovalInboxResponse> | null> {
  return scopedRead(scope, apiPaths.workspaceApprovals(scope.workspaceId), ApprovalInboxResponseSchema, {
    signal,
    query: {
      tab: query.tab,
      search: query.search,
      priority: query.priority,
      status: query.status,
      sort: query.sort,
      projectId: query.projectId,
      employeeId: query.employeeId,
      from: query.from,
      page: query.page ?? 1,
      limit: query.limit ?? 25,
    },
  });
}

export function fetchApprovalDetails(
  scope: ConfirmedScope,
  approvalId: string,
  signal?: AbortSignal,
): Promise<ApiResult<ApprovalDetails> | null> {
  return scopedRead(scope, apiPaths.approvalDetail(approvalId), ApprovalDetailsSchema, {signal});
}

export function fetchTaskApprovalSummary(
  scope: ConfirmedScope,
  taskId: string,
  signal?: AbortSignal,
): Promise<ApiResult<TaskApprovalSummary> | null> {
  return scopedRead(scope, apiPaths.taskApproval(taskId), TaskApprovalSummarySchema, {signal});
}

export function submitApprovalDecision(
  scope: ConfirmedScope,
  approvalId: string,
  body: {
    decision: ApprovalDecisionType | 'REQUEST_PROOF';
    comment?: string | undefined;
    rejectionReason?: string | undefined;
    revisionInstructions?: string | undefined;
    stageId?: string | undefined;
    submissionVersion?: number | undefined;
    checklist?: ReadonlyArray<string> | undefined;
    idempotencyKey: string;
  },
): Promise<ScopedWriteResult<z.infer<typeof ApprovalAckSchema>>> {
  return scopedWrite(scope, apiPaths.approvalDecisions(approvalId), ApprovalAckSchema, {
    method: 'POST',
    idempotencyKey: body.idempotencyKey,
    body,
  });
}

export function addApprovalComment(
  scope: ConfirmedScope,
  approvalId: string,
  content: string,
): Promise<ScopedWriteResult<unknown>> {
  return scopedWrite(scope, apiPaths.approvalComments(approvalId), z.unknown(), {
    method: 'POST',
    body: {content},
  });
}

export function resubmitApprovalRequest(
  scope: ConfirmedScope,
  approvalId: string,
  notes?: string,
): Promise<ScopedWriteResult<z.infer<typeof ApprovalAckSchema>>> {
  return scopedWrite(scope, apiPaths.approvalResubmit(approvalId), ApprovalAckSchema, {
    method: 'POST',
    body: notes ? {notes} : {},
  });
}

export function withdrawApprovalRequest(
  scope: ConfirmedScope,
  approvalId: string,
  reason?: string,
): Promise<ScopedWriteResult<z.infer<typeof ApprovalAckSchema>>> {
  return scopedWrite(scope, apiPaths.approvalWithdraw(approvalId), ApprovalAckSchema, {
    method: 'POST',
    body: reason ? {reason} : {},
  });
}

export function cancelApprovalRequest(
  scope: ConfirmedScope,
  approvalId: string,
  reason: string,
): Promise<ScopedWriteResult<z.infer<typeof ApprovalAckSchema>>> {
  return scopedWrite(scope, apiPaths.approvalCancel(approvalId), ApprovalAckSchema, {
    method: 'POST',
    body: {reason},
  });
}

export function delegateApprovalRequest(
  scope: ConfirmedScope,
  approvalId: string,
  body: {stageId?: string | undefined; toUserId: string; reason: string},
): Promise<ScopedWriteResult<z.infer<typeof ApprovalAckSchema>>> {
  return scopedWrite(scope, apiPaths.approvalDelegate(approvalId), ApprovalAckSchema, {
    method: 'POST',
    body,
  });
}

export function escalateApprovalRequest(
  scope: ConfirmedScope,
  approvalId: string,
  body: {stageId?: string | undefined; reason: string},
): Promise<ScopedWriteResult<z.infer<typeof ApprovalAckSchema>>> {
  return scopedWrite(scope, apiPaths.approvalEscalate(approvalId), ApprovalAckSchema, {
    method: 'POST',
    body,
  });
}

export function retryBlockedApprovers(
  scope: ConfirmedScope,
  approvalId: string,
): Promise<ScopedWriteResult<z.infer<typeof ApprovalAckSchema>>> {
  return scopedWrite(scope, apiPaths.approvalResolveApprovers(approvalId), ApprovalAckSchema, {
    method: 'POST',
    body: {},
  });
}

export function reassignApprovalRequest(
  scope: ConfirmedScope,
  approvalId: string,
  body: {fromUserId?: string | undefined; toUserId: string; reason: string},
) {
  return scopedWrite(scope, apiPaths.approvalReassign(approvalId), ApprovalAckSchema, {method: 'POST', body});
}

export function overrideApprovalRequest(
  scope: ConfirmedScope,
  approvalId: string,
  body: {decision: 'APPROVE'; stageId?: string | undefined; reason: string},
) {
  return scopedWrite(scope, apiPaths.approvalOverride(approvalId), ApprovalAckSchema, {method: 'POST', body});
}

export function retryApprovalActions(scope: ConfirmedScope, approvalId: string) {
  return scopedWrite(scope, apiPaths.approvalRetryActions(approvalId), ApprovalAckSchema, {method: 'POST', body: {}});
}
