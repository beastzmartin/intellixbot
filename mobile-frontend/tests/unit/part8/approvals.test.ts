import AsyncStorage from '@react-native-async-storage/async-storage';

import {
  canQueueDecisionOffline,
  isApprovalConflict,
  registerApprovalSyncHandlers,
} from '../../../src/features/approvals/services/approvalOfflineService';
import {
  ApprovalDetailsSchema,
  ApprovalDecisionEnum,
  TaskApprovalSummarySchema,
  type ApprovalDetails,
} from '../../../src/features/approvals/types';
import type {ConfirmedScope} from '../../../src/features/workspaces/types';
import {offlineSyncEngine, outboxQueue} from '../../../src/infrastructure/offline';

jest.mock('../../../src/features/approvals/api/approvalsApi', () => ({
  fetchApprovalDetails: jest.fn(),
  submitApprovalDecision: jest.fn(),
}));

jest.mock('../../../src/features/workspaces', () => ({
  workspaceContext: {
    isCurrent: jest.fn(() => true),
    revalidate: jest.fn().mockResolvedValue(undefined),
    onScopeChange: jest.fn(() => () => undefined),
  },
}));

const approvalsApi = jest.requireMock('../../../src/features/approvals/api/approvalsApi') as {
  fetchApprovalDetails: jest.Mock;
  submitApprovalDecision: jest.Mock;
};

const makeScope = (over: Partial<ConfirmedScope> = {}): ConfirmedScope => ({
  epoch: 1,
  accountId: 'user-1',
  workspaceId: 'ws-1',
  workspaceName: 'Workspace 1',
  workspaceType: 'ORGANIZATION',
  isPersonal: false,
  isOwner: false,
  organizationId: 'org-1',
  organizationName: 'Org',
  memberType: 'EMPLOYEE',
  roleName: 'Manager',
  grants: new Set(['approval.read', 'approval.decide']),
  confirmedAt: Date.now(),
  ...over,
});

const makeDetail = (over: Partial<ApprovalDetails> = {}): ApprovalDetails => ({
  id: 'apr-1',
  workspaceId: 'ws-1',
  title: 'Purchase laptop',
  module: 'TASK',
  priority: 'HIGH',
  status: 'IN_REVIEW',
  displayStatus: 'Awaiting your decision',
  checkpoint: 'BEFORE_COMPLETE',
  currentStage: 1,
  totalStages: 2,
  submissionVersion: 3,
  requestedAt: '2026-12-01T10:00:00.000Z',
  requester: {id: 'req-1', displayName: 'Alice'},
  levels: [
    {
      nodeId: 'node-1',
      stageId: 'stage-1',
      name: 'Manager review',
      levelNumber: 1,
      mode: 'ALL',
      status: 'AWAITING_DECISION',
      expected: [],
      requireComment: false,
      requireProof: false,
      allowDelegation: true,
      allowReassign: true,
      allowEscalate: true,
      reviewChecklist: [],
      approvers: [],
    },
  ],
  workflowStages: [],
  decisions: [],
  comments: [],
  timeline: [],
  actions: {
    approve: true,
    reject: true,
    requestChanges: true,
    delegate: false,
    reassign: false,
    escalate: false,
    override: false,
    withdraw: false,
    cancel: false,
    resubmit: false,
    retryActions: false,
    comment: true,
    stageId: 'stage-1',
  },
  ...over,
});

describe('Module A — Approvals', () => {
  beforeEach(async () => {
    await AsyncStorage.clear();
    await outboxQueue.__resetForTests();
    jest.clearAllMocks();
  });

  it('parses only contract decision values and strips extra untrusted properties', () => {
    expect(ApprovalDecisionEnum.safeParse('APPROVE').success).toBe(true);
    expect(ApprovalDecisionEnum.safeParse('REJECT').success).toBe(true);
    expect(ApprovalDecisionEnum.safeParse('REQUEST_CHANGES').success).toBe(true);
    expect(ApprovalDecisionEnum.safeParse('AUTO_BYPASS').success).toBe(false);

    const parsed = ApprovalDetailsSchema.parse({
      ...makeDetail(),
      internalProviderSecret: 'should-be-stripped',
      requester: {id: 'req-1', displayName: 'Alice', phoneNumber: '+15551234567'},
    });
    expect((parsed as Record<string, unknown>).internalProviderSecret).toBeUndefined();
    expect((parsed.requester as Record<string, unknown>).phoneNumber).toBeUndefined();

    const summary = TaskApprovalSummarySchema.parse({
      enabled: true,
      required: true,
      satisfied: false,
      approvalStatus: 'IN_REVIEW',
      request: {
        id: 'apr-1',
        status: 'IN_REVIEW',
        displayStatus: 'Awaiting review',
        ruleName: 'Finance Rule',
      },
    });
    expect(summary.request?.id).toBe('apr-1');
  });

  it('recognizes all backend 409 concurrency conflict codes', () => {
    expect(isApprovalConflict(409)).toBe(true);
    expect(isApprovalConflict(400, 'STAGE_ALREADY_DECIDED')).toBe(true);
    expect(isApprovalConflict(400, 'APPROVAL_ALREADY_RESOLVED')).toBe(true);
    expect(isApprovalConflict(400, 'ALREADY_RESPONDED')).toBe(true);
    expect(isApprovalConflict(400, 'APPROVAL_STALE')).toBe(true);
    expect(isApprovalConflict(400, 'TASK_NOT_AVAILABLE')).toBe(true);
    expect(isApprovalConflict(400, 'VALIDATION_ERROR')).toBe(false);
  });

  it('enforces offline policy gates for proof, required comments, and checklists', () => {
    const detail = makeDetail();
    const baseStage = detail.levels[0];
    if (baseStage == null) {
      throw new Error('Expected baseStage');
    }
    const proofStage = {...baseStage, requireProof: true};
    expect(canQueueDecisionOffline(detail, proofStage, 'APPROVE', 'ok', []).allowed).toBe(false);

    expect(canQueueDecisionOffline(detail, baseStage, 'REJECT', '', []).allowed).toBe(false);
    expect(canQueueDecisionOffline(detail, baseStage, 'REQUEST_CHANGES', ' ', []).allowed).toBe(false);

    const commentStage = {...baseStage, requireComment: true};
    expect(canQueueDecisionOffline(detail, commentStage, 'APPROVE', '', []).allowed).toBe(false);
    expect(canQueueDecisionOffline(detail, commentStage, 'APPROVE', 'Looks good', []).allowed).toBe(true);

    const checklistStage = {
      ...baseStage,
      reviewChecklist: [{id: 'c1', label: 'Check budget', required: true}],
    };
    expect(canQueueDecisionOffline(detail, checklistStage, 'APPROVE', 'ok', []).allowed).toBe(false);
    expect(canQueueDecisionOffline(detail, checklistStage, 'APPROVE', 'ok', ['c1']).allowed).toBe(true);
  });

  it('replays FIFO outbox items and marks 409/stale version conflicts without overwriting server state', async () => {
    const scope = makeScope();
    registerApprovalSyncHandlers();

    const m1 = await outboxQueue.enqueueApprovalDecision(scope, {
      approvalId: 'apr-1',
      decision: 'APPROVE',
      comment: 'Approved offline',
      stageId: 'stage-1',
      submissionVersion: 3,
    });
    const m2 = await outboxQueue.enqueueApprovalDecision(scope, {
      approvalId: 'apr-2',
      decision: 'APPROVE',
      comment: 'Approved second',
      stageId: 'stage-2',
      submissionVersion: 1,
    });

    expect(m1.idempotencyKey).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
    );

    // apr-1 succeeds
    approvalsApi.fetchApprovalDetails.mockResolvedValueOnce({ok: true, data: makeDetail({id: 'apr-1'})});
    approvalsApi.submitApprovalDecision.mockResolvedValueOnce({
      stillCurrent: true,
      result: {ok: true, data: {id: 'apr-1', status: 'APPROVED'}},
    });
    approvalsApi.fetchApprovalDetails.mockResolvedValueOnce({
      ok: true,
      data: makeDetail({id: 'apr-1', status: 'APPROVED', displayStatus: 'Approved'}),
    });

    // apr-2 already decided on server -> submissionVersion bumped to 2 -> conflict
    approvalsApi.fetchApprovalDetails.mockResolvedValueOnce({
      ok: true,
      data: makeDetail({id: 'apr-2', submissionVersion: 2, status: 'REJECTED', displayStatus: 'Rejected'}),
    });

    await offlineSyncEngine.flushScope(scope);

    // First decision was submitted with preserved idempotency key and removed
    expect(approvalsApi.submitApprovalDecision).toHaveBeenCalledTimes(1);
    expect(approvalsApi.submitApprovalDecision.mock.calls[0]?.[2]?.idempotencyKey).toBe(
      m1.idempotencyKey,
    );

    const remaining = outboxQueue.getForScope(scope);
    expect(remaining.map(r => r.localMutationId)).toEqual([m2.localMutationId]);
    expect(remaining[0]?.status).toBe('conflict');
    expect(remaining[0]?.conflictCode).toBe('STAGE_ALREADY_DECIDED');
  });
});
