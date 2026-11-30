import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

type ContentVisibility = 'INTERNAL_ONLY' | 'CLIENT_VISIBLE' | 'SELECTED_CLIENTS';

interface ClientPortalItem {
  id: string;
  visibility: ContentVisibility;
  visibleClientIds?: string[];
}

function isClientVisible(item: ClientPortalItem, clientId: string): boolean {
  if (item.visibility === 'CLIENT_VISIBLE') return true;
  if (item.visibility === 'SELECTED_CLIENTS') {
    return Array.isArray(item.visibleClientIds) && item.visibleClientIds.includes(clientId);
  }
  return false;
}

function resolvePostOtpRedirect(params: {
  onboardingCompleted: boolean;
  postAuthRedirect?: string | null;
}): string {
  if (params.postAuthRedirect && params.postAuthRedirect.startsWith('/invitations/')) {
    return params.postAuthRedirect;
  }
  if (!params.onboardingCompleted) return '/onboarding';
  if (params.postAuthRedirect && params.postAuthRedirect.startsWith('/')) {
    return params.postAuthRedirect;
  }
  return '/dashboard';
}

function computeClientPortalTabs(perms: Record<string, boolean>, counts: { approvals: number; comments: number }) {
  return [
    { id: 'overview', visible: true },
    { id: 'approvals', visible: Boolean(perms.approveDeliverables || perms.submitFeedback || counts.approvals > 0) },
    { id: 'tasks', visible: Boolean(perms.viewSharedTasks) },
    { id: 'milestones', visible: Boolean(perms.viewMilestones) },
    { id: 'files', visible: Boolean(perms.viewSharedFiles || perms.uploadFiles) },
    { id: 'comments', visible: Boolean(perms.addComments || counts.comments > 0) },
    { id: 'settings', visible: true },
  ]
    .filter((t) => t.visible)
    .map((t) => t.id);
}

describe('Project Clients, Visibility Isolation & Portal Routing', () => {
  it('routes external client invitation links directly before workspace onboarding', () => {
    const dest = resolvePostOtpRedirect({
      onboardingCompleted: false,
      postAuthRedirect: '/invitations/client/accept?token=abc123',
    });
    assert.equal(dest, '/invitations/client/accept?token=abc123');
  });

  it('keeps normal un-onboarded workspace owners on /onboarding when no invite redirect is active', () => {
    const dest = resolvePostOtpRedirect({
      onboardingCompleted: false,
      postAuthRedirect: null,
    });
    assert.equal(dest, '/onboarding');
  });

  it('strictly filters INTERNAL_ONLY and non-matching SELECTED_CLIENTS items from Client Portal view', () => {
    const items: ClientPortalItem[] = [
      { id: 'internal-1', visibility: 'INTERNAL_ONLY' },
      { id: 'shared-all', visibility: 'CLIENT_VISIBLE' },
      { id: 'shared-client-a', visibility: 'SELECTED_CLIENTS', visibleClientIds: ['client_A'] },
      { id: 'shared-client-b', visibility: 'SELECTED_CLIENTS', visibleClientIds: ['client_B'] },
    ];

    const visibleForA = items.filter((item) => isClientVisible(item, 'client_A')).map((x) => x.id);
    assert.deepEqual(visibleForA, ['shared-all', 'shared-client-a']);
  });

  it('shows only permission-authorized tabs in Client Portal', () => {
    const viewerTabs = computeClientPortalTabs(
      {
        viewSharedTasks: true,
        viewMilestones: false,
        viewSharedFiles: true,
        uploadFiles: false,
        addComments: false,
        approveDeliverables: false,
        submitFeedback: false,
      },
      { approvals: 0, comments: 0 },
    );
    assert.deepEqual(viewerTabs, ['overview', 'tasks', 'files', 'settings']);
  });
});
