/**
 * Render checks for the root header Create button and the Quick Create sheet (Mobile Part 2, B7).
 */
import {fireEvent, render} from '@testing-library/react-native';
import React from 'react';
import {SafeAreaProvider} from 'react-native-safe-area-context';

import {ScopeContext, type ConfirmedScope} from '../../../src/features/workspaces';
import {QuickCreateSheet} from '../../../src/features/workspaces/screens/QuickCreateSheet';
import {TenantHeaderActions} from '../../../src/features/workspaces/screens/WorkspaceHeaderTitle';

const mockNavigate = jest.fn();
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({navigate: mockNavigate}),
}));
jest.mock('../../../src/infrastructure/haptics/hapticsAdapter', () => ({triggerHaptic: jest.fn()}));

const SAFE = {frame: {x: 0, y: 0, width: 390, height: 844}, insets: {top: 44, left: 0, right: 0, bottom: 34}};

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
    enabledModules: ['tasks', 'projects', 'ideas', 'leave', 'attendance'],
    memberModuleAccess: null,
    navigationAttendanceAvailable: true,
    activeModule: 'tasks',
    confirmedAt: 0,
    ...over,
  };
}

function wrap(s: ConfirmedScope, node: React.ReactElement): React.ReactElement {
  return (
    <SafeAreaProvider initialMetrics={SAFE}>
      <ScopeContext.Provider value={s}>{node}</ScopeContext.Provider>
    </SafeAreaProvider>
  );
}

beforeEach(() => mockNavigate.mockClear());

describe('Quick Create UI', () => {
  it('shows a Create button only when something can be created', () => {
    const member = render(wrap(scope(['workspace.read', 'task.read', 'task.create']), <TenantHeaderActions />));
    expect(member.getByLabelText('Create')).toBeTruthy();
    member.unmount();

    const viewer = render(wrap(scope(['workspace.read', 'task.read']), <TenantHeaderActions />));
    expect(viewer.queryByLabelText('Create')).toBeNull();
  });

  it('lists the permitted actions and opens the existing New task form', () => {
    const onClose = jest.fn();
    const screen = render(wrap(scope(['workspace.read', 'task.read', 'task.create', 'idea.read', 'idea.create']), <QuickCreateSheet visible onClose={onClose} />));
    expect(screen.getByTestId('quick-create-task')).toBeTruthy();
    expect(screen.getByTestId('quick-create-idea')).toBeTruthy();
    expect(screen.queryByTestId('quick-create-project')).toBeNull();
    expect(screen.queryByTestId('quick-create-invite')).toBeNull();

    fireEvent.press(screen.getByTestId('quick-create-task'));
    expect(onClose).toHaveBeenCalled();
    expect(mockNavigate).toHaveBeenCalledWith('Tenant', {screen: 'TasksTab', params: {screen: 'TasksHome', params: {compose: true}}});

    fireEvent.press(screen.getByTestId('quick-create-idea'));
    expect(mockNavigate).toHaveBeenLastCalledWith('Tenant', {screen: 'MoreTab', params: {screen: 'IdeasHome', params: {compose: true}, initial: false}});
  });

  it('renders nothing while closed', () => {
    const screen = render(wrap(scope(['workspace.read', 'task.read', 'task.create']), <QuickCreateSheet visible={false} onClose={jest.fn()} />));
    expect(screen.queryByTestId('quick-create-task')).toBeNull();
  });
});
