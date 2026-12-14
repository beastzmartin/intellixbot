import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { isModuleVisibleInContext } from '../../src/lib/workspace/module-visibility.ts';
import { resolveNotificationTargetPath } from '../../src/lib/notifications/inbox.ts';

/**
 * Member lifecycle regressions on the web client (audit P0-1, P1-1, P1-2, P1-7, P2-1, P2-2).
 * Pure logic is called directly; screen wiring that has no pure seam is checked in the source,
 * the same way other suites here do.
 */
const src = (p: string) => fs.readFileSync(path.join(import.meta.dirname, '../../src', p), 'utf8');

describe('P1-7 module visibility fails closed without a confirmed workspace', () => {
  it('shows no module while the active workspace is unknown', () => {
    for (const moduleKey of ['tasks', 'projects', 'hrms', 'billing'] as const) {
      assert.equal(isModuleVisibleInContext({ moduleKey, isExternalClientOnly: false, workspace: null }), false);
    }
  });

  it('shows no workspace module to client-portal-only accounts', () => {
    assert.equal(
      isModuleVisibleInContext({ moduleKey: 'tasks', isExternalClientOnly: true, workspace: { type: 'TEAM' } }),
      false,
    );
  });

  it('once confirmed, follows the workspace and member settings', () => {
    const workspace = { type: 'TEAM', enabledModules: ['tasks', 'projects'], memberModuleAccess: { projects: false } };
    assert.equal(isModuleVisibleInContext({ moduleKey: 'tasks', isExternalClientOnly: false, workspace }), true);
    assert.equal(isModuleVisibleInContext({ moduleKey: 'projects', isExternalClientOnly: false, workspace }), false);
    assert.equal(isModuleVisibleInContext({ moduleKey: 'hrms', isExternalClientOnly: false, workspace }), false);
  });

  it('WorkspaceContext uses the fail-closed helper', () => {
    const ctx = src('lib/workspace/WorkspaceContext.tsx');
    assert.match(ctx, /isModuleVisibleInContext\(/);
    assert.doesNotMatch(ctx, /if \(!activeWorkspace\) return !ORGANIZATIONAL_ONLY_MODULES/);
  });
});

describe('P1-1 account center invitation links carry a destination that works', () => {
  it('opens the invitation inbox, never the token page without a token', () => {
    const modal = src('components/layout/AccountCenterModal.tsx');
    assert.doesNotMatch(modal, /href="\/invitations\/accept"/);
    assert.match(modal, /href="\/account\?tab=invitations"/);
  });

  it('invitation notifications open the same inbox', () => {
    assert.equal(
      resolveNotificationTargetPath({ deepLink: null, resourceType: 'INVITATION', resourceId: 'i1' }),
      '/account?tab=invitations',
    );
  });
});

describe('P1-2 any non-owner member can leave from the account center', () => {
  const tabs = src('components/account/AccessTabs.tsx');
  it('offers Leave for non-personal, non-owned workspaces with a confirmation', () => {
    assert.match(tabs, /const canLeave = w\.type !== 'PERSONAL' && !w\.isOwner;/);
    assert.match(tabs, /workspacesApi\.leaveWorkspace\(/);
    assert.match(tabs, /Leave workspace/);
  });
  it('does not require a workspace-administration permission', () => {
    const block = tabs.slice(tabs.indexOf('export function WorkspacesTab'), tabs.indexOf('export function InvitationsTab'));
    assert.doesNotMatch(block, /hasPermission\(/);
  });
});

describe('P0-1 activation handles the mobile-verification gate', () => {
  const page = src('app/activate/page.tsx');
  it('routes a phone-gate outcome to the shared verification step instead of failing', () => {
    assert.match(page, /if \(isPhoneGate\(r\)\)/);
    assert.match(page, /<PhoneGateStep/);
  });
  it('sign-in and activation share one implementation of the gate', () => {
    assert.match(src('app/(auth)/login/page.tsx'), /<PhoneGateStep/);
  });
});

describe('P2-1 /workspaces only shows actions the person can use', () => {
  const page = src('app/workspaces/page.tsx');
  it('guards Settings by role or settings.read', () => {
    assert.match(page, /isActive && hasPermission\('settings\.read'\)/);
  });
  it('asks before leaving and never offers Leave on a personal workspace', () => {
    assert.match(page, /setLeaveTargetWs\(ws\)/);
    assert.match(page, /!ws\.isOwner && \(ws\.type \|\| ''\)\.toUpperCase\(\) !== 'PERSONAL'/);
  });
});

describe('P2-2 the My work dashboard opens the list it counted', () => {
  it('links the open-work card to mineMode MY_WORK', () => {
    assert.match(src('components/dashboards/CustomizableDashboardCanvas.tsx'), /href="\/my-tasks\?mine=MY_WORK"/);
    assert.match(src('components/tasks/WorkspaceTasksHub.tsx'), /key: 'MY_WORK'/);
  });
});
