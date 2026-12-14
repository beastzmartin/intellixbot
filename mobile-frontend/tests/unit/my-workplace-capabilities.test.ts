import {CAPABILITIES, evaluateCapability, type CapabilityId} from '../../src/access/capabilities';
import {PERMISSION_KEYS} from '../../src/access/permissionKeys.generated';
import {buildMoreHub} from '../../src/features/workspaces/moreHub';
import type {ConfirmedScope} from '../../src/features/workspaces/types';
import {parseDeepLink} from '../../src/infrastructure/deep-linking/deepLinkParser';
import {isRouteAuthorized} from '../../src/navigation/navigationRecovery';
import {requiredCapabilitiesForTarget, routeForTarget} from '../../src/navigation/targetRoutes';

const NO_ORG = new Map<string, 'allowed' | 'denied'>();

const makeScope = (overrides: Partial<ConfirmedScope> = {}): ConfirmedScope => ({
  epoch: 1,
  accountId: 'acc_1',
  workspaceId: 'ws_1',
  workspaceName: 'Acme Corp',
  workspaceType: 'TEAM',
  isPersonal: false,
  isOwner: false,
  organizationId: 'org_1',
  organizationName: 'Acme Org',
  memberType: 'EMPLOYEE',
  roleName: 'Project Manager',
  grants: new Set(['workspace.read', 'task.read', 'project.read']),
  workplaceGrants: new Set([
    'workplace.profile.view',
    'workplace.profile.edit',
    'hrms.payslips.self',
    'hrms.documents.view',
    'hrms.helpdesk.submit',
  ]),
  enabledModules: ['tasks', 'projects', 'hrms'],
  memberModuleAccess: {tasks: true, projects: true, hrms: false},
  navigationAttendanceAvailable: false,
  navigationHrmsAvailable: false,
  navigationWorkplaceAvailable: null,
  navigationWorkplaceFeatures: null,
  confirmedAt: Date.now(),
  ...overrides,
});

describe('My Workplace Mobile Capabilities, MoreHub & Deep-Link Isolation', () => {
  it('all workplace.* capabilities reference valid generated backend permission keys', () => {
    const wpCaps = (Object.keys(CAPABILITIES) as CapabilityId[]).filter(k => k.startsWith('workplace.'));
    expect(wpCaps.length).toBeGreaterThanOrEqual(18);
    for (const id of wpCaps) {
      const cap = CAPABILITIES[id];
      if (cap.scope === 'workspace') {
        const anyKeys: ReadonlyArray<string> = 'any' in cap ? cap.any : [];
        for (const p of [...cap.all, ...anyKeys]) {
          expect(PERMISSION_KEYS).toContain(p);
        }
      }
    }
  });

  it('unlocks granted My Workplace self-service without hrms.view and with memberModuleAccess.hrms=false while keeping HR Admin denied', () => {
    const s = makeScope();
    expect(evaluateCapability('workplace.home', s, NO_ORG)).toBe('allowed');
    expect(evaluateCapability('workplace.profile', s, NO_ORG)).toBe('allowed');
    expect(evaluateCapability('workplace.profileEdit', s, NO_ORG)).toBe('allowed');
    expect(evaluateCapability('workplace.payslips', s, NO_ORG)).toBe('allowed');
    expect(evaluateCapability('workplace.documents', s, NO_ORG)).toBe('allowed');
    expect(evaluateCapability('workplace.helpdesk', s, NO_ORG)).toBe('allowed');

    // Ungranted features remain denied
    expect(evaluateCapability('workplace.expenses', s, NO_ORG)).toBe('denied');
    expect(evaluateCapability('workplace.grievances', s, NO_ORG)).toBe('denied');

    // Administrative HRMS stays strictly hidden (DEC-337)
    expect(evaluateCapability('hrms.view', s, NO_ORG)).toBe('denied');
    expect(evaluateCapability('hrms.payslipsSelf', s, NO_ORG)).toBe('denied');
    expect(evaluateCapability('hrms.directory', s, NO_ORG)).toBe('denied');

    // MoreHub renders My Workplace group without HR Admin rows
    const groups = buildMoreHub({
      can: id => evaluateCapability(id, s, NO_ORG),
      activeModule: 'tasks',
      isPersonal: false,
      hasOrganization: true,
      receivedInvitations: 0,
    });
    const wpGroup = groups.find(g => g.id === 'workplace');
    expect(wpGroup?.items.some(i => i.key === 'my-workplace')).toBe(true);
    expect(wpGroup?.items.some(i => i.key === 'my-workplace-payslips')).toBe(true);
    expect(groups.some(g => g.items.some(i => i.key === 'hrms-home'))).toBe(false);
  });

  it('parses My Workplace deep links, maps exact per-section capabilities, and blocks workspace mismatch / personal / guest / unresolved', () => {
    expect(evaluateCapability('workplace.home', null, NO_ORG)).toBe('unresolved');
    expect(evaluateCapability('workplace.home', makeScope({isPersonal: true}), NO_ORG)).toBe('denied');
    expect(evaluateCapability('workplace.home', makeScope({memberType: 'GUEST'}), NO_ORG)).toBe('denied');
    expect(evaluateCapability('workplace.home', makeScope({memberType: 'EXTERNAL_CLIENT'}), NO_ORG)).toBe('denied');

    const rootLink = parseDeepLink('atmp://my-workplace');
    expect(rootLink).toEqual({kind: 'my_workplace', workspaceId: undefined});
    if (rootLink == null) {
      throw new Error('Expected rootLink to parse');
    }
    expect(requiredCapabilitiesForTarget(rootLink)).toEqual(['workplace.home']);
    expect(routeForTarget(rootLink, 'ws_1')).toEqual({
      tab: 'WorkspaceTab',
      screen: 'MyWorkplace',
      params: {workspaceId: 'ws_1'},
    });

    const payLink = parseDeepLink('atmp://workspaces/ws_1/my-workplace/payslips');
    expect(payLink).toEqual({kind: 'my_workplace', workspaceId: 'ws_1', section: 'payslips'});
    if (payLink == null) {
      throw new Error('Expected payLink to parse');
    }
    expect(requiredCapabilitiesForTarget(payLink)).toEqual(['workplace.payslips']);
    expect(routeForTarget(payLink, 'ws_1')).toEqual({
      tab: 'WorkspaceTab',
      screen: 'MyWorkplace',
      params: {workspaceId: 'ws_1', section: 'payslips'},
    });

    // Screen navigation recovery checks workspace switch revocation
    const pmScope = makeScope();
    expect(isRouteAuthorized({name: 'MyWorkplace'}, pmScope, NO_ORG)).toBe(true);
    expect(isRouteAuthorized({name: 'MyWorkplace', params: {section: 'payslips', workspaceId: 'ws_1'}}, pmScope, NO_ORG)).toBe(true);
    expect(isRouteAuthorized({name: 'MyWorkplace', params: {section: 'expenses', workspaceId: 'ws_1'}}, pmScope, NO_ORG)).toBe(false);
    expect(isRouteAuthorized({name: 'MyWorkplace', params: {workspaceId: 'ws_other'}}, pmScope, NO_ORG)).toBe(false);

    const switchedNoWorkplace = makeScope({
      workspaceId: 'ws_2',
      workplaceGrants: new Set(),
      grants: new Set(['workspace.read', 'task.read']),
      navigationWorkplaceAvailable: false,
    });
    expect(isRouteAuthorized({name: 'MyWorkplace'}, switchedNoWorkplace, NO_ORG)).toBe(false);
  });
});
