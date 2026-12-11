/**
 * Member lifecycle parity on mobile (P1-2, P1-5, P1-6, P0-1): pure helpers that decide what a
 * member can do and where a notification opens. Screens are covered by existing render tests.
 */
import {activationNeedsSignIn, ActivationVerifyResultSchema} from '../../../src/features/auth/accountFlows/schemas';
import {isInvitationNotification, notificationTarget} from '../../../src/features/notifications/logic';
import {assignableModules, moduleLabel, WORKSPACE_MODULES} from '../../../src/features/people/screens/PersonAdminPanel';
import {canLeaveWorkspace} from '../../../src/features/workspaces/api';

describe('P1-6 module access list comes from the server', () => {
  it('knows every backend module, including hrms, automation, integrations and billing', () => {
    for (const m of ['hrms', 'automation', 'integrations', 'billing']) {
      expect(WORKSPACE_MODULES).toContain(m);
    }
  });

  it('lists only the modules the workspace uses, in registry order', () => {
    expect(assignableModules(['billing', 'tasks', 'hrms'], {})).toEqual(['tasks', 'hrms', 'billing']);
  });

  it('keeps a member setting for a module the workspace no longer lists, so saving drops nothing', () => {
    expect(assignableModules(['tasks'], {calendar: false})).toEqual(['tasks', 'calendar']);
  });

  it('shows unknown future modules after the known ones instead of hiding them', () => {
    expect(assignableModules(['tasks', 'zeta_module', 'alpha_module'], null)).toEqual(['tasks', 'alpha_module', 'zeta_module']);
  });

  it('falls back to the full registry when the server sent no list', () => {
    expect(assignableModules(null, null)).toEqual([...WORKSPACE_MODULES]);
  });

  it('labels modules readably', () => {
    expect(moduleLabel('hrms')).toBe('HRMS');
    expect(moduleLabel('time_tracking')).toBe('Time tracking');
    expect(moduleLabel('integrations')).toBe('Integrations');
  });
});

describe('P1-2 who may leave a workspace', () => {
  it('any non-owner member of a team or business workspace', () => {
    expect(canLeaveWorkspace({type: 'TEAM', isOwner: false})).toBe(true);
    expect(canLeaveWorkspace({type: 'business', isOwner: false})).toBe(true);
  });
  it('never the owner, never a personal workspace', () => {
    expect(canLeaveWorkspace({type: 'TEAM', isOwner: true})).toBe(false);
    expect(canLeaveWorkspace({type: 'PERSONAL', isOwner: false})).toBe(false);
  });
});

describe('P1-5 invitation notifications open the account, not a workspace', () => {
  it('recognises invitation resources', () => {
    expect(isInvitationNotification({resourceType: 'INVITATION'})).toBe(true);
    expect(isInvitationNotification({resourceType: 'workspace_invitation'})).toBe(true);
    expect(isInvitationNotification({resourceType: 'task'})).toBe(false);
    expect(isInvitationNotification({resourceType: null})).toBe(false);
  });
  it('task targets are unchanged', () => {
    expect(notificationTarget({resourceType: 'task', resourceId: 't1', workspaceId: 'w'})).toEqual({kind: 'task', workspaceId: 'w', taskId: 't1'});
  });
});

describe('P0-1 activation outcomes', () => {
  it('a token answer is a completed activation', () => {
    const r = ActivationVerifyResultSchema.parse({invitationId: 'i', tokens: {accessToken: 'a', expiresInSeconds: 900}});
    expect(activationNeedsSignIn(r)).toBe(false);
  });
  it('the phone gate and two-factor answers need a full sign-in', () => {
    expect(activationNeedsSignIn(ActivationVerifyResultSchema.parse({invitationId: 'i', phoneVerificationRequired: true, phoneVerificationToken: 'x'}))).toBe(true);
    expect(activationNeedsSignIn(ActivationVerifyResultSchema.parse({invitationId: 'i', mfaRequired: true, mfaToken: 'x'}))).toBe(true);
  });
  it('anything else is rejected rather than guessed', () => {
    expect(ActivationVerifyResultSchema.safeParse({invitationId: 'i'}).success).toBe(false);
  });
});
