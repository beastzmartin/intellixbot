import AsyncStorage from '@react-native-async-storage/async-storage';

import {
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
      carriedOver: false,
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
    requestProof: false,
    retryBlocked: false,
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
  submissions: [],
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

  it('never sends a queued decision: it fails visibly and no write is made', async () => {
    await AsyncStorage.clear();
    await outboxQueue.ensureLoaded();
    registerApprovalSyncHandlers();
    const scope = makeScope();
    await outboxQueue.enqueueApprovalDecision(scope, {approvalId: 'apr-1', decision: 'APPROVE', submissionVersion: 3});

    await offlineSyncEngine.flushScope(scope);

    expect(approvalsApi.submitApprovalDecision).not.toHaveBeenCalled();
    expect(outboxQueue.getForScope(scope).map(m => m.status)).toEqual(['failed']);
  });
});
