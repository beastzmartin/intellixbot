import {fireEvent, render} from '@testing-library/react-native';
import React from 'react';
import {SafeAreaProvider} from 'react-native-safe-area-context';

import {
  ScopeContext,
  WorkspaceContextStore,
  isModuleAvailableForScope,
  type ConfirmedScope,
  type ContextStoreDeps,
} from '../../src/features/workspaces';
import {
  TenantRootTopBar,
  WorkspaceModuleBar,
  resolveAvailableModules,
} from '../../src/features/workspaces/screens/WorkspaceHeaderTitle';

const mockNavigate = jest.fn();

jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({navigate: mockNavigate}),
}));

jest.mock('../../src/infrastructure/haptics/hapticsAdapter', () => ({
  triggerHaptic: jest.fn(),
}));

const SAFE_METRICS = {
  frame: {x: 0, y: 0, width: 390, height: 844},
  insets: {top: 44, left: 0, right: 0, bottom: 34},
};

function makeScope(overrides: Partial<ConfirmedScope> = {}): ConfirmedScope {
  return {
    epoch: 1,
    accountId: 'acc_1',
    workspaceId: 'ws_1',
    workspaceName: 'Acme Ops',
    workspaceType: 'ORGANIZATION',
    isPersonal: false,
    isOwner: false,
    organizationId: 'org_1',
    organizationName: 'Acme Corp',
    memberType: 'MEMBER',
    roleName: 'Member',
    grants: new Set(['task.read', 'search.read', 'attendance.view', 'hrms.view']),
    enabledModules: ['tasks', 'attendance', 'hrms'],
    memberModuleAccess: {tasks: true, attendance: true, hrms: true},
    navigationAttendanceAvailable: true,
    navigationHrmsAvailable: true,
    activeModule: 'tasks',
    confirmedAt: Date.now(),
    ...overrides,
  };
}

describe('Top-Bar Module Switcher & 4-Layer Gating (UIX-014)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('excludes attendance & hrms for PERSONAL, GUEST, CLIENT, disabled modules, and revoked memberModuleAccess', () => {
    expect(isModuleAvailableForScope('attendance', makeScope({isPersonal: true}))).toBe(false);
    expect(isModuleAvailableForScope('hrms', makeScope({memberType: 'GUEST'}))).toBe(false);
    expect(isModuleAvailableForScope('attendance', makeScope({memberType: 'CLIENT'}))).toBe(false);
    expect(isModuleAvailableForScope('hrms', makeScope({enabledModules: ['tasks', 'attendance']}))).toBe(false);
    expect(isModuleAvailableForScope('hrms', makeScope({memberModuleAccess: {hrms: false}}))).toBe(false);
    expect(isModuleAvailableForScope('hrms', makeScope({isOwner: true, memberModuleAccess: {hrms: false}}))).toBe(true);
    expect(
      resolveAvailableModules(
        makeScope({
          enabledModules: ['tasks', 'attendance', 'hrms'],
          memberModuleAccess: {attendance: true, hrms: false},
        }),
      ).map(m => m.key),
    ).toEqual(['tasks', 'attendance']);
  });

  it('renders WorkspaceModuleBar directly inside TenantRootTopBar below workspace pill and switches module', () => {
    const scope = makeScope();
    const ui = render(
      <SafeAreaProvider initialMetrics={SAFE_METRICS}>
        <ScopeContext.Provider value={scope}>
          <TenantRootTopBar />
        </ScopeContext.Provider>
      </SafeAreaProvider>,
    );

    expect(ui.getByText('Acme Ops')).toBeTruthy();
    expect(ui.getByLabelText('Tasks module')).toBeTruthy();
    expect(ui.getByLabelText('Attendance module')).toBeTruthy();
    expect(ui.getByLabelText('HRMS module')).toBeTruthy();
  });

  it('hides module switcher when only Tasks is available and navigates to WorkspaceHome on switch', () => {
    const tasksOnly = render(
      <ScopeContext.Provider value={makeScope({enabledModules: ['tasks'], grants: new Set(['task.read'])})}>
        <WorkspaceModuleBar />
      </ScopeContext.Provider>,
    );
    expect(tasksOnly.queryByLabelText('Attendance module')).toBeNull();

    const multi = render(
      <ScopeContext.Provider value={makeScope()}>
        <WorkspaceModuleBar />
      </ScopeContext.Provider>,
    );
    fireEvent.press(multi.getByLabelText('Attendance module'));
    expect(mockNavigate).toHaveBeenCalledWith('Tenant', {
      screen: 'WorkspaceTab',
      params: {screen: 'WorkspaceHome'},
    });
  });

  it('propagates navigation item IDs from /me/context into ConfirmedScope and revalidates changes', async () => {
    let navItems = [{id: 'tasks'}, {id: 'attendance-home'}];
    const fetchContext: ContextStoreDeps['fetchContext'] = async () => ({
      ok: true,
      status: 200,
      data: {
        user: {id: 'acc_1', displayName: 'Zed', phoneNumber: null, email: null, avatarUrl: null, accountType: null, locale: null, timezone: null, timeFormat: null},
        accountType: null,
        activeContext: {
          activeWorkspaceId: 'ws_1',
          lastActiveRestored: true,
          personalWorkspaceId: null,
          defaultWorkspaceId: 'ws_1',
          lastActiveModule: 'tasks',
          permissionRevision: 1,
        },
        activePermissions: ['task.read', 'attendance.view'],
        navigation: {
          attendanceAvailable: true,
          hrmsAvailable: false,
          groups: [{key: 'overview', items: navItems}],
        },
        organizations: [{id: 'org_1', name: 'Acme', slug: 'acme', logoUrl: null, isOwner: false, role: null}],
        workspaces: [
          {
            id: 'ws_1',
            name: 'Acme Ops',
            slug: 'acme-ops',
            type: 'ORGANIZATION',
            status: 'ACTIVE',
            isOwner: false,
            isPersonal: false,
            memberType: 'MEMBER',
            memberCount: null,
            color: null,
            brandColor: null,
            logoUrl: null,
            enabledModules: ['tasks', 'attendance'],
            timezone: null,
            access: null,
            expiresAt: null,
            organization: {id: 'org_1', name: 'Acme', slug: 'acme'},
            role: null,
          },
        ],
        pendingInvitations: [],
      },
    });
    const deps: ContextStoreDeps = {
      fetchContext,
      postSwitch: async () => {
        throw new Error('not needed');
      },
      fetchPermissions: async () => ({ok: true, status: 200, data: ['task.read', 'attendance.view']}),
      hints: {read: async () => null, write: async () => undefined, clear: async () => undefined},
      announce: () => undefined,
    };

    const store = new WorkspaceContextStore(deps);
    store.start('sess_1');
    await new Promise(r => setTimeout(r, 15));

    const first = store.currentScope();
    const epochBefore = first?.epoch ?? 0;
    expect(first?.navigationItemIds?.has('attendance-home')).toBe(true);
    expect(epochBefore).toBeGreaterThan(0);

    navItems = [{id: 'tasks'}];
    await store.revalidate();
    const second = store.currentScope();
    expect(second?.epoch).toBeGreaterThan(epochBefore);
    expect(second?.navigationItemIds?.has('attendance-home')).toBe(false);
  });
});
