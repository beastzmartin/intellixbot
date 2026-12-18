import { PrismaService } from '../../../core/database/prisma.service';
import type { ApprovalEngineService, DecideInput } from './approval-engine.service';
import { OPEN, conflict, denied, synchronousLinkedDecide } from './approval-support';

export type LinkedDecision = 'APPROVE' | 'REJECT' | 'REQUEST_CHANGES' | 'REQUEST_PROOF';

/**
 * What the approval engine says about a record that is waiting for a decision.
 * - `NOT_LINKED`: no approval request exists, so the caller's own maker-checker rules decide.
 * - `IN_REVIEW`: this level is done, but another level still has to decide. The record must not change yet.
 * - the rest: the request is final and the caller may apply that outcome, and only that outcome.
 */
export type LinkedDecisionOutcome = 'NOT_LINKED' | 'IN_REVIEW' | 'APPROVED' | 'REJECTED' | 'CHANGES_REQUESTED';

const TARGET: Record<LinkedDecision, LinkedDecisionOutcome> = {
  APPROVE: 'APPROVED',
  REJECT: 'REJECTED',
  REQUEST_CHANGES: 'CHANGES_REQUESTED',
  REQUEST_PROOF: 'CHANGES_REQUESTED',
};

/**
 * The only way Attendance and HRMS records pass a decision to the approval engine.
 *
 * Every engine error reaches the caller unchanged (self-approval, not an approver, missing comment, stale request).
 * Nothing here writes to `approval_requests`: an administrator who has to step in uses the engine's audited override.
 *
 * Calling it again after the engine finished but the record failed to update returns the same final outcome, so an
 * interrupted decision can be completed and never has to be forced.
 */
export async function decideLinkedApproval(
  deps: { prisma: PrismaService; engine?: ApprovalEngineService | null },
  input: {
    actorId: string;
    workspaceId: string;
    approvalRequestId?: string | null;
    expectedEntityType?: string;
    expectedEntityId?: string;
    decision: LinkedDecision;
    comment?: string | null;
    idempotencyKey?: string;
  },
): Promise<{ outcome: LinkedDecisionOutcome; request: any | null }> {
  if (!input.approvalRequestId) return { outcome: 'NOT_LINKED', request: null };

  const request = await deps.prisma.approvalRequest.findFirst({
    where: { id: input.approvalRequestId, workspaceId: input.workspaceId },
  });
  if (!request) {
    throw conflict('APPROVAL_REQUEST_MISSING', 'The approval request for this record could not be found. Submit it again.');
  }
  if (
    (input.expectedEntityType && request.entityType !== input.expectedEntityType) ||
    (input.expectedEntityId && request.entityId !== input.expectedEntityId)
  ) {
    throw denied(
      'APPROVAL_LINKAGE_MISMATCH',
      'This approval request does not belong to the target record in this workspace.',
    );
  }

  let current: any = request;
  if (OPEN.includes(request.status)) {
    if (!deps.engine) {
      throw conflict('APPROVAL_ENGINE_UNAVAILABLE', 'Approvals are unavailable right now. Nothing was changed; try again.');
    }
    const payload: DecideInput = { decision: input.decision, comment: input.comment?.trim() || undefined };
    if (input.idempotencyKey) payload.idempotencyKey = input.idempotencyKey;
    current = await synchronousLinkedDecide.run(true, () => deps.engine!.decide(input.actorId, request.id, payload));
  }

  if (current && OPEN.includes(current.status)) return { outcome: 'IN_REVIEW', request: current };
  if (current?.status === TARGET[input.decision]) return { outcome: TARGET[input.decision], request: current };
  if (current?.status === 'CHANGES_REQUESTED') {
    throw conflict('APPROVAL_AWAITING_RESUBMISSION', 'This request was sent back. It has to be submitted again before it can be decided.');
  }
  throw conflict(
    'APPROVAL_ALREADY_RESOLVED',
    `This request is already ${String(current?.status || 'closed').toLowerCase().replace(/_/g, ' ')}.`,
  );
}

/** Everyone who may not decide a request: the person it is about and whoever submitted it, also on someone's behalf. */
export async function resolveRequestMakers(
  prisma: PrismaService,
  request: {
    userId?: string | null;
    employeeUserId?: string | null;
    payload?: unknown;
    approvalRequestId?: string | null;
    workspaceId: string;
  },
): Promise<Set<string>> {
  const payload = (request.payload && typeof request.payload === 'object' ? request.payload : {}) as Record<string, unknown>;
  const makers = new Set<string>();
  for (const id of [request.userId, request.employeeUserId, payload.submittedByUserId, payload.supervisorActorId]) {
    if (typeof id === 'string' && id) makers.add(id);
  }
  if (request.approvalRequestId) {
    const linked = await prisma.approvalRequest.findFirst({
      where: { id: request.approvalRequestId, workspaceId: request.workspaceId },
      select: { requestedById: true },
    });
    if (linked?.requestedById) makers.add(linked.requestedById);
  }
  return makers;
}

export async function assertNotRequestMaker(
  prisma: PrismaService,
  actorId: string,
  request: Parameters<typeof resolveRequestMakers>[1],
  message = 'Maker-checker policy blocks deciding a request that you submitted or that is about you.',
): Promise<void> {
  if ((await resolveRequestMakers(prisma, request)).has(actorId)) throw denied('SELF_APPROVAL_DISALLOWED', message);
}
