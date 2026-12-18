/**
 * Mobile Parts 5 & 6: project directory views and the Organization hub.
 */
import {fireEvent, render, waitFor} from '@testing-library/react-native';
import React from 'react';
import {Alert} from 'react-native';
import {SafeAreaProvider} from 'react-native-safe-area-context';

import {OrganizationMembersSchema} from '../../src/features/organization/api';
import {OrganizationHubScreen} from '../../src/features/organization/screens/OrganizationHubScreen';
import {ScopeContext, type ConfirmedScope} from '../../src/features/workspaces';
import {buildMoreHub} from '../../src/features/workspaces/moreHub';

const mockScopedRead = jest.fn();
const mockScopedWrite = jest.fn();
jest.mock('../../src/api/scoped', () => {
  const actual = jest.requireActual('../../src/api/scoped');
  return {
    ...actual,
    scopedRead: (...a: unknown[]) => mockScopedRead(...a),
    scopedWrite: (...a: unknown[]) => mockScopedWrite(...a),
  };
});
const mockNavigate = jest.fn();
jest.mock('@react-navigation/native', () => ({useNavigation: () => ({navigate: mockNavigate})}));
jest.mock('../../src/infrastructure/haptics/hapticsAdapter', () => ({triggerHaptic: jest.fn()}));

const SAFE = {frame: {x: 0, y: 0, width: 390, height: 844}, insets: {top: 44, left: 0, right: 0, bottom: 34}};

function scope(over: Partial<ConfirmedScope> = {}): ConfirmedScope {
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
    roleName: 'Admin',
    grants: new Set<string>(['workspace.read']),
    enabledModules: ['tasks', 'projects'],
    memberModuleAccess: null,
    activeModule: 'tasks',
    confirmedAt: 0,
    ...over,
  };
}

describe('Project directory views (A2)', () => {
  beforeEach(() => mockScopedRead.mockReset().mockResolvedValue(null));

  it('sends on-hold as a status, other views as quick filters, with an explicit page size', async () => {
    const {fetchProjects} = jest.requireActual('../../src/features/projects/api') as typeof import('../../src/features/projects/api');
    const signal = new AbortController().signal;
    await fetchProjects(scope(), {quickFilter: 'on_hold'}, signal);
    await fetchProjects(scope(), {quickFilter: 'client_projects'}, signal);
    const q1 = (mockScopedRead.mock.calls[0]?.[3] as {query: Record<string, unknown>}).query;
    const q2 = (mockScopedRead.mock.calls[1]?.[3] as {query: Record<string, unknown>}).query;
    expect(q1).toMatchObject({status: 'ON_HOLD', limit: '100'});
    expect(q1.quickFilter).toBeUndefined();
    expect(q2).toMatchObject({quickFilter: 'client_projects', limit: '100'});
  });
});

describe('Organization hub (B2/B3)', () => {
  const ORG = {id: 'org_1', name: 'Acme', status: 'ACTIVE', owner: {id: 'u_owner', displayName: 'Olu Owner'}, _count: {members: 2, workspaces: 1, teams: 3}};
  const MEMBERS = [
    {id: 'm1', userId: 'u1', suspendedAt: null, user: {id: 'u1', displayName: 'Asha', phoneNumber: '+919800000001'}, role: {id: 'r', name: 'Member'}},
    {id: 'm2', userId: 'u2', suspendedAt: '2026-12-01T00:00:00Z', user: {id: 'u2', displayName: 'Ravi', phoneNumber: '+919800000002'}, role: {id: 'r', name: 'Member'}},
  ];
  const ok = <T,>(data: T) => ({ok: true, status: 200, data});

  beforeEach(() => {
    mockScopedRead.mockReset();
    mockScopedWrite.mockReset();
    mockScopedRead.mockImplementation((_s: unknown, path: string) => {
      if (path.endsWith('/members')) return Promise.resolve(ok(OrganizationMembersSchema.parse(MEMBERS)));
      if (path.endsWith('/workspaces')) return Promise.resolve(ok([{id: 'ws_1', name: 'Acme Ops', status: 'ACTIVE', _count: {members: 2}}]));
      return Promise.resolve(ok(ORG));
    });
  });

  const renderHub = (s: ConfirmedScope = scope()) =>
    render(
      <SafeAreaProvider initialMetrics={SAFE}>
        <ScopeContext.Provider value={s}>
          <OrganizationHubScreen />
        </ScopeContext.Provider>
      </SafeAreaProvider>,
    );

  it('drops phone numbers before they reach the screen', () => {
    const parsed = OrganizationMembersSchema.parse(MEMBERS);
    expect(JSON.stringify(parsed)).not.toContain('+9198');
  });

  it('shows the organization, its workspaces and members without contact details', async () => {
    const screen = renderHub();
    await waitFor(() => expect(screen.getByText('Asha')).toBeTruthy());
    expect(screen.getByText('Acme')).toBeTruthy();
    expect(screen.getByText('2 members · 1 workspaces · 3 teams')).toBeTruthy();
    expect(screen.getByText('Owner: Olu Owner')).toBeTruthy();
    expect(screen.getByText('Member · Suspended')).toBeTruthy();
    expect(screen.queryByText(/\+9198/)).toBeNull();
  });

  it('suspends only after confirmation and reports the server answer', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation((_t, _m, buttons) => {
      buttons?.find(b => b.style === 'destructive')?.onPress?.();
    });
    mockScopedWrite.mockResolvedValue({stillCurrent: true, result: {ok: true, status: 200, data: {}}});
    const screen = renderHub();
    await waitFor(() => expect(screen.getByTestId('org-member-m1')).toBeTruthy());
    fireEvent.press(screen.getByTestId('org-member-m1'));
    fireEvent.press(screen.getByText('Suspend in organization'));
    expect(alert).toHaveBeenCalled();
    await waitFor(() => expect(mockScopedWrite).toHaveBeenCalledWith(expect.anything(), '/organizations/org_1/members/m1/suspend', expect.anything(), {method: 'POST'}));
    await waitFor(() => expect(screen.getByText('Member suspended.')).toBeTruthy());
    alert.mockRestore();
  });

  it('hides the member list when the server refuses it, and explains a personal workspace', async () => {
    mockScopedRead.mockImplementation((_s: unknown, path: string) =>
      path.endsWith('/members')
        ? Promise.resolve({ok: false, status: 403, problem: {status: 403, title: 'Forbidden'}, isNetworkError: false, isCancelled: false})
        : path.endsWith('/workspaces')
          ? Promise.resolve(ok([]))
          : Promise.resolve(ok(ORG)),
    );
    // A different workspace, so no member list cached by the earlier tests can show.
    const screen = renderHub(scope({workspaceId: 'ws_denied', epoch: 7}));
    await waitFor(() => expect(screen.getByText('Acme')).toBeTruthy());
    await waitFor(() => expect(mockScopedRead).toHaveBeenCalledWith(expect.anything(), '/organizations/org_1/members', expect.anything(), expect.anything()));
    expect(screen.queryByText(/Members \(/)).toBeNull();
    screen.unmount();

    const personal = renderHub(scope({organizationId: null, isPersonal: true, workspaceType: 'PERSONAL'}));
    expect(personal.getByText('This workspace isn’t part of an organization.')).toBeTruthy();
  });

  it('lists Organization in More only for organization workspaces, until the server denies it', () => {
    const keys = (hasOrganization: boolean, answer: 'allowed' | 'denied' | 'unresolved') =>
      buildMoreHub({can: id => (id === 'organization.read' ? answer : 'denied'), activeModule: 'tasks', isPersonal: !hasOrganization, hasOrganization, receivedInvitations: 0})
        .flatMap(g => g.items.map(i => i.key));
    expect(keys(true, 'unresolved')).toContain('organization');
    expect(keys(true, 'denied')).not.toContain('organization');
    expect(keys(false, 'allowed')).not.toContain('organization');
  });
});
