/**
 * DEC-336 render checks for the member and admin personas:
 *  - Home: module-driven hero (My HR Portal / Manager Hub / HRMS Hub, never Team attendance),
 *    no "More workspace tools" list, no location-tracking snapshot on mount.
 *  - useHomeDashboard: no GET /me/analytics for guests or external clients.
 *  - More hub: Workspace administration only for admin capabilities; search.
 */
import {act, fireEvent, render, renderHook} from '@testing-library/react-native';
import React from 'react';
import {SafeAreaProvider} from 'react-native-safe-area-context';

import {useHomeDashboard} from '../../../src/features/dashboards/useHomeDashboard';
import {ScopeContext, type ConfirmedScope} from '../../../src/features/workspaces';
import {MoreHubScreen} from '../../../src/features/workspaces/screens/MoreHubScreen';
import {WorkspaceHomeScreen} from '../../../src/features/workspaces/screens/WorkspaceHomeScreen';

// jest.mock calls below are hoisted above these imports by babel-jest.

const mockNavigate = jest.fn();
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({navigate: mockNavigate}),
}));
jest.mock('../../../src/infrastructure/haptics/hapticsAdapter', () => ({triggerHaptic: jest.fn()}));

const mockTrackingSnapshot = jest.fn(() => ({reason: 'OK'}));
jest.mock('../../../src/features/location-intel/useLocationTracking', () => ({
  useTrackingSnapshot: (...a: unknown[]) => mockTrackingSnapshot(...(a as [])),
  useLocationTrackingHost: jest.fn(),
}));
jest.mock('../../../src/features/notifications/AnnouncementsCard', () => ({AnnouncementsCard: () => null}));
jest.mock('../../../src/features/onboarding/ChecklistCard', () => ({ChecklistCard: () => null}));
jest.mock('../../../src/features/daily/screens/ActionCenterPanel', () => ({ActionCenterPanel: () => null}));

// useHomeDashboard data layer: record which queries are enabled, never hit the network.
const mockQueries: Array<{key: ReadonlyArray<unknown>; enabled: boolean}> = [];
const idle = {status: 'disabled', data: null, error: null, refreshing: false, stale: false, syncedAt: null, refresh: () => undefined};
jest.mock('../../../src/infrastructure/offline/useCachedScopedQuery', () => ({
  useCachedScopedQuery: (args: {key: ReadonlyArray<unknown>; enabled: boolean}) => {
    mockQueries.push({key: args.key, enabled: args.enabled});
    return idle;
  },
}));
jest.mock('../../../src/api/scoped', () => {
  const actual = jest.requireActual('../../../src/api/scoped');
  return {
    ...actual,
    useScopedQuery: (args: {key: ReadonlyArray<unknown>; enabled: boolean}) => {
      mockQueries.push({key: args.key, enabled: args.enabled});
      return idle;
    },
  };
});
jest.mock('../../../src/features/attendance/useTodayAttendance', () => ({
  useTodayAttendance: () => ({state: null, refresh: () => undefined}),
}));
jest.mock('../../../src/infrastructure/realtime', () => ({useRealtimeEventSubscription: jest.fn()}));

const SAFE = {frame: {x: 0, y: 0, width: 390, height: 844}, insets: {top: 44, left: 0, right: 0, bottom: 34}};

const MEMBER = ['workspace.read', 'task.read', 'project.read', 'approval.read', 'idea.read', 'hrms.view', 'hrms.directory.view', 'hrms.payslips.self', 'hrms.leave.view'];
const MANAGER = [...MEMBER, 'hrms.leave.approve'];
const ADMIN = [
  ...MANAGER,
  'workspace.update',
  'settings.update',
  'invitation.read',
  'invitation.create',
  'workspace.roles.read',
  'billing.view',
  'attendance.view',
  'attendance.manage',
  'hrms.analytics.view',
  'employees.view',
  'workspace.members.read',
];

function scope(grants: string[], over: Partial<ConfirmedScope> = {}): ConfirmedScope {
  return {
    epoch: 1,
    accountId: 'acc_1',
    workspaceId: 'ws_1',
    workspaceName: 'Acme Ops',
    workspaceType: 'ORGANIZATION',
    isPersonal: false,
    isOwner: false,
    organizationId: 'org_1',
    organizationName: 'Acme',
    memberType: 'MEMBER',
    roleName: 'Member',
    grants: new Set(grants),
    enabledModules: ['tasks', 'projects', 'ideas', 'employees', 'attendance', 'leave', 'hrms', 'approvals'],
    memberModuleAccess: null,
    navigationAttendanceAvailable: true,
    navigationHrmsAvailable: true,
    activeModule: 'tasks',
    confirmedAt: 0,
    ...over,
  };
}

function renderIn(s: ConfirmedScope, ui: React.ReactElement): ReturnType<typeof render> {
  return render(
    <SafeAreaProvider initialMetrics={SAFE}>
      <ScopeContext.Provider value={s}>{ui}</ScopeContext.Provider>
    </SafeAreaProvider>,
  );
}

const stubProps = {navigation: {navigate: mockNavigate}, route: {key: 'k', name: 'x'}};
const homeProps = stubProps as unknown as Parameters<typeof WorkspaceHomeScreen>[0];
const moreProps = stubProps as unknown as Parameters<typeof MoreHubScreen>[0];

beforeEach(() => {
  mockNavigate.mockReset();
  mockTrackingSnapshot.mockClear();
  mockQueries.length = 0;
});

describe('useHomeDashboard: personal analytics only where it applies', () => {
  const personalEnabled = (s: ConfirmedScope): boolean | undefined => {
    mockQueries.length = 0;
    renderHook(() => useHomeDashboard(s), {
      wrapper: ({children}) => <ScopeContext.Provider value={s}>{children}</ScopeContext.Provider>,
    });
    return mockQueries.find(q => q.key[0] === 'home' && q.key[1] === 'personal')?.enabled;
  };

  it('asks for /me/analytics for a member', () => {
    expect(personalEnabled(scope(MEMBER))).toBe(true);
  });

  it('never asks for guests or external clients', () => {
    expect(personalEnabled(scope(MEMBER, {memberType: 'GUEST'}))).toBe(false);
    expect(personalEnabled(scope(MEMBER, {memberType: 'CLIENT'}))).toBe(false);
  });
});

describe('Home (WorkspaceHomeScreen)', () => {
  it('has no "More workspace tools" list and makes no tracking request on mount', async () => {
    const ui = renderIn(scope(MEMBER), <WorkspaceHomeScreen {...homeProps} />);
    await act(async () => undefined);
    expect(ui.queryByText('More workspace tools')).toBeNull();
    expect(mockTrackingSnapshot).not.toHaveBeenCalled();
    fireEvent.press(ui.getByText('All tools'));
    expect(mockNavigate).toHaveBeenCalledWith('Tenant', {screen: 'MoreTab', params: {screen: 'MoreHub'}});
  });

  it('HRMS module, member: hero is My HR Portal and opens self-service', async () => {
    const ui = renderIn(scope(MEMBER, {activeModule: 'hrms'}), <WorkspaceHomeScreen {...homeProps} />);
    await act(async () => undefined);
    expect(ui.getByText('My HR Portal')).toBeTruthy();
    fireEvent.press(ui.getByText('Open my HR portal'));
    expect(mockNavigate).toHaveBeenCalledWith('HrmsSelfService');
    expect(mockNavigate).not.toHaveBeenCalledWith('TeamAttendance');
  });

  it('HRMS module, approver: hero is Manager Hub', async () => {
    const ui = renderIn(scope(MANAGER, {activeModule: 'hrms'}), <WorkspaceHomeScreen {...homeProps} />);
    await act(async () => undefined);
    expect(ui.getByText('Manager Hub')).toBeTruthy();
    fireEvent.press(ui.getByText('Open manager hub'));
    expect(mockNavigate).toHaveBeenCalledWith('HrmsManagerHub');
  });

  it('HRMS module, HR admin: hero is HRMS Hub', async () => {
    const ui = renderIn(scope(ADMIN, {activeModule: 'hrms', roleName: 'Admin'}), <WorkspaceHomeScreen {...homeProps} />);
    await act(async () => undefined);
    expect(ui.getByText('HRMS Hub')).toBeTruthy();
    fireEvent.press(ui.getByText('Open HRMS hub'));
    expect(mockNavigate).toHaveBeenCalledWith('HrmsHome');
  });

  it('Tasks module: Projects and Ideas quick tiles open the new tab locations', async () => {
    const ui = renderIn(scope(MEMBER), <WorkspaceHomeScreen {...homeProps} />);
    await act(async () => undefined);
    fireEvent.press(ui.getByLabelText('Projects'));
    expect(mockNavigate).toHaveBeenCalledWith('Tenant', {screen: 'ProjectsTab', params: {screen: 'ProjectsHome'}});
    fireEvent.press(ui.getByLabelText('Ideas'));
    expect(mockNavigate).toHaveBeenCalledWith('Tenant', {screen: 'MoreTab', params: {screen: 'IdeasHome'}});
  });
});

describe('More hub screen', () => {
  it('member: no Workspace administration group', async () => {
    const ui = renderIn(scope(MEMBER), <MoreHubScreen {...moreProps} />);
    await act(async () => undefined);
    expect(ui.getByText('Tasks shortcuts')).toBeTruthy();
    expect(ui.queryByText('Workspace administration')).toBeNull();
    expect(ui.getByText('Switch workspace')).toBeTruthy();
  });

  it('admin: administration rows open their viewers; search narrows the list', async () => {
    const ui = renderIn(scope(ADMIN, {roleName: 'Admin'}), <MoreHubScreen {...moreProps} />);
    await act(async () => undefined);
    expect(ui.getByText('Workspace administration')).toBeTruthy();
    fireEvent.press(ui.getByText('Roles'));
    expect(mockNavigate).toHaveBeenCalledWith('WorkspaceRoles', undefined);
    fireEvent.press(ui.getByText('Attendance settings'));
    expect(mockNavigate).toHaveBeenCalledWith('AttendanceSettingsSummary', undefined);

    fireEvent.changeText(ui.getByLabelText('Search More'), 'billing');
    expect(ui.getByText('Billing & plan')).toBeTruthy();
    expect(ui.queryByText('Roles')).toBeNull();
  });
});
