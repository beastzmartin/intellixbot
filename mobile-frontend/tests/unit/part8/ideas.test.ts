import AsyncStorage from '@react-native-async-storage/async-storage';

import {
  deleteIdeaDraft,
  loadIdeaDrafts,
  saveIdeaDraft,
} from '../../../src/features/ideas/services/ideaDraftStore';
import {
  IdeaAiActionResponseSchema,
  IdeaAiTaskPlanSchema,
  IdeaItemSchema,
  IdeaPrefillSchema,
} from '../../../src/features/ideas/types';
import type {ConfirmedScope} from '../../../src/features/workspaces/types';

const makeScope = (accountId: string, workspaceId: string): ConfirmedScope => ({
  epoch: 1,
  accountId,
  workspaceId,
  workspaceName: workspaceId,
  workspaceType: 'ORGANIZATION',
  isPersonal: false,
  isOwner: false,
  organizationId: 'org-1',
  organizationName: 'Org',
  memberType: 'EMPLOYEE',
  roleName: 'Member',
  grants: new Set(['idea.read', 'idea.create']),
  confirmedAt: Date.now(),
});

describe('Module C — Ideas & Conversion', () => {
  beforeEach(async () => {
    await AsyncStorage.clear();
  });

  it('isolates offline idea drafts strictly by accountId and workspaceId', async () => {
    const scopeA = makeScope('acct-1', 'ws-A');
    const scopeB = makeScope('acct-1', 'ws-B');
    const scopeOtherAcct = makeScope('acct-2', 'ws-A');

    const saved = await saveIdeaDraft(scopeA, {
      title: 'Offline mobile idea',
      description: 'Capture on flight',
      category: 'Product',
      priority: 'HIGH',
      visibility: 'PRIVATE',
      tags: ['mobile'],
    });

    expect(await loadIdeaDrafts(scopeA)).toHaveLength(1);
    expect(await loadIdeaDrafts(scopeB)).toHaveLength(0);
    expect(await loadIdeaDrafts(scopeOtherAcct)).toHaveLength(0);

    await deleteIdeaDraft(scopeA, saved.id);
    expect(await loadIdeaDrafts(scopeA)).toHaveLength(0);
  });

  it('validates Idea details, private share-confirmation prefill, and multi-task AI plan payloads', () => {
    const detail = IdeaItemSchema.parse({
      id: 'idea-1',
      workspaceId: 'ws-1',
      authorId: 'user-1',
      title: 'Unified offline queue',
      description: 'Queue approvals offline safely',
      category: 'Engineering',
      priority: 'HIGH',
      visibility: 'PRIVATE',
      status: 'OPEN',
      reviewStatus: 'NONE',
      voteCount: 5,
      commentCount: 2,
      createdAt: '2026-12-01T10:00:00.000Z',
      updatedAt: '2026-12-03T10:00:00.000Z',
    });
    expect(detail.visibility).toBe('PRIVATE');

    const prefill = IdeaPrefillSchema.parse({
      task: {
        title: 'Unified offline queue',
        description: 'desc',
        priority: 'HIGH',
        assigneeIds: [],
      },
      requiresShareConfirmation: true,
      approvalSatisfied: true,
    });
    expect(prefill.requiresShareConfirmation).toBe(true);

    const plan = IdeaAiTaskPlanSchema.parse({
      instruction: 'Create 2 tasks for unified offline queue',
      requiresShareConfirmation: false,
      projectId: null,
    });
    expect(plan.instruction).toContain('2 tasks');

    const aiAction = IdeaAiActionResponseSchema.parse({
      action: 'improve',
      result: {title: 'Sharper title', description: 'Sharper desc'},
      canApply: true,
      source: {ideaId: 'idea-1', updatedAt: '2026-12-03T10:00:00.000Z'},
    });
    expect(aiAction.canApply).toBe(true);
  });
});
