/**
 * Tenant shell: native bottom tabs, one native stack per tab, all rendered
 * from the typed registry and the same capability state that gates requests.
 *
 * Mounted under the root group keyed `${accountId}:${epoch}`, so every scope
 * change (switch, revocation, changed grants) replaces this whole tree:
 * detail stacks, search text, cursors and selections start empty.
 */

import {createBottomTabNavigator} from '@react-navigation/bottom-tabs';
import {createNativeStackNavigator, type NativeStackNavigationOptions} from '@react-navigation/native-stack';
import React, {useMemo, useSyncExternalStore} from 'react';

import {evaluateCapability, type CapabilityId} from '../access/capabilities';
import {organizationAnswers} from '../access/organizationAnswers';
import {Glyph} from '../design/components/Glyph';
import {useTheme} from '../design/theme';
import {fontFamilies} from '../design/typography';
import {AccountSecurityScreen} from '../features/account/screens/AccountSecurityScreen';
import {ChangePasswordScreen} from '../features/account/screens/ChangePasswordScreen';
import {DepartmentDetailScreen, PersonDetailScreen, TeamDetailScreen} from '../features/directory/screens/DetailScreens';
import {DirectoryHomeScreen} from '../features/directory/screens/DirectoryHomeScreen';
import {InvitationsScreen} from '../features/invitations/screens/InvitationsScreen';
import {InviteCreateScreen} from '../features/invitations/screens/InviteCreateScreen';
import {TasksHomeScreen} from '../features/tasks/views/TasksHomeScreen';
import {TaskDetailScreen} from '../features/tasks/detail/TaskDetailScreen';
import {useScope} from '../features/workspaces';
import {WorkspaceHeaderTitle} from '../features/workspaces/screens/WorkspaceHeaderTitle';
import {WorkspaceHomeScreen} from '../features/workspaces/screens/WorkspaceHomeScreen';

import {isTabAvailable, type TenantTabDefinition} from './registry';
import type {AccountStackParamList, DirectoryStackParamList, TasksStackParamList, TenantTabParamList, WorkspaceStackParamList} from './types';
import {useReducedMotion} from './useReducedMotion';

const Tabs = createBottomTabNavigator<TenantTabParamList>();

/** Stable header renderer (defined once, not per render). */
function renderWorkspaceHeader(): React.JSX.Element {
  return <WorkspaceHeaderTitle />;
}
const WorkspaceStack = createNativeStackNavigator<WorkspaceStackParamList>();
const DirectoryStack = createNativeStackNavigator<DirectoryStackParamList>();
const TasksStack = createNativeStackNavigator<TasksStackParamList>();
const AccountStack = createNativeStackNavigator<AccountStackParamList>();

export function useStackOptions(): NativeStackNavigationOptions {
  const tokens = useTheme();
  const reduced = useReducedMotion();
  return {
    headerStyle: {backgroundColor: tokens.surface},
    headerTintColor: tokens.textPrimary,
    headerTitleStyle: {fontFamily: fontFamilies.sansSemiBold, color: tokens.textPrimary},
    headerShadowVisible: false,
    contentStyle: {backgroundColor: tokens.canvas},
    animation: reduced ? 'none' : 'default',
  };
}

function WorkspaceTabStack(): React.JSX.Element {
  const options = useStackOptions();
  return (
    <WorkspaceStack.Navigator screenOptions={options}>
      <WorkspaceStack.Screen name="WorkspaceHome" component={WorkspaceHomeScreen} options={{headerTitle: renderWorkspaceHeader}} />
      <WorkspaceStack.Screen name="Invitations" options={{title: 'Invitations'}}>
        {({route}) => <InvitationsScreen initialTab={route.params?.initialTab ?? 'received'} />}
      </WorkspaceStack.Screen>
      <WorkspaceStack.Screen name="InviteCreate" component={InviteCreateScreen} options={{title: 'Invite someone'}} />
    </WorkspaceStack.Navigator>
  );
}

function DirectoryTabStack(): React.JSX.Element {
  const options = useStackOptions();
  return (
    <DirectoryStack.Navigator screenOptions={options}>
      <DirectoryStack.Screen name="DirectoryHome" component={DirectoryHomeScreen} options={{headerTitle: renderWorkspaceHeader}} />
      <DirectoryStack.Screen name="PersonDetail" component={PersonDetailScreen} options={({route}) => ({title: route.params.name})} />
      <DirectoryStack.Screen name="DepartmentDetail" component={DepartmentDetailScreen} options={({route}) => ({title: route.params.name})} />
      <DirectoryStack.Screen name="TeamDetail" component={TeamDetailScreen} options={({route}) => ({title: route.params.name})} />
    </DirectoryStack.Navigator>
  );
}

export function AccountStackScreens({withWorkspaceHeader}: {withWorkspaceHeader: boolean}): React.JSX.Element {
  const options = useStackOptions();
  return (
    <AccountStack.Navigator screenOptions={options}>
      <AccountStack.Screen
        name="AccountSecurity"
        component={AccountSecurityScreen}
        options={withWorkspaceHeader ? {headerTitle: renderWorkspaceHeader} : {title: 'Account'}}
      />
      <AccountStack.Screen name="ChangePassword" component={ChangePasswordScreen} options={{title: 'Password'}} />
      <AccountStack.Screen name="ReceivedInvitations" options={{title: 'Invitations'}}>
        {() => <InvitationsScreen initialTab="received" />}
      </AccountStack.Screen>
    </AccountStack.Navigator>
  );
}

function TasksTabStack(): React.JSX.Element {
  const options = useStackOptions();
  return (
    <TasksStack.Navigator screenOptions={options}>
      <TasksStack.Screen name="TasksHome" component={TasksHomeScreen} options={{headerTitle: renderWorkspaceHeader}} />
      <TasksStack.Screen name="TaskDetail" component={TaskDetailScreen} options={{title: 'Task'}} />
    </TasksStack.Navigator>
  );
}

function AccountTabStack(): React.JSX.Element {
  return <AccountStackScreens withWorkspaceHeader />;
}

const glyphRenderers = new Map<TenantTabDefinition['glyph'], (p: {color: string}) => React.JSX.Element>();
function glyphRenderer(name: TenantTabDefinition['glyph']): (p: {color: string}) => React.JSX.Element {
  let r = glyphRenderers.get(name);
  if (r == null) {
    r = ({color}) => <Glyph name={name} color={color} />;
    glyphRenderers.set(name, r);
  }
  return r;
}

/** Tab order: Workspace, Tasks, Directory, Account. */
export const TENANT_TABS: ReadonlyArray<TenantTabDefinition> = [
  {name: 'WorkspaceTab', title: 'Workspace', glyph: 'workspace', anyOf: null, component: WorkspaceTabStack},
  {name: 'TasksTab', title: 'Tasks', glyph: 'tasks', anyOf: ['tasks.read'], component: TasksTabStack},
  {
    name: 'DirectoryTab',
    title: 'Directory',
    glyph: 'directory',
    anyOf: ['directory.people', 'directory.departments', 'directory.teams'],
    component: DirectoryTabStack,
  },
  {name: 'AccountTab', title: 'Account', glyph: 'account', anyOf: null, component: AccountTabStack},
];

export function TenantNavigator(): React.JSX.Element {
  const tokens = useTheme();
  const scope = useScope();
  const answers = useSyncExternalStore(organizationAnswers.subscribe, organizationAnswers.get);
  const tabs = useMemo(() => {
    const state = (id: CapabilityId) => evaluateCapability(id, scope, answers);
    return TENANT_TABS.filter(t => isTabAvailable(t, state));
  }, [scope, answers]);

  return (
    <Tabs.Navigator
      screenOptions={({route}) => {
        const def = TENANT_TABS.find(t => t.name === route.name);
        return {
          headerShown: false,
          tabBarActiveTintColor: tokens.textPrimary,
          tabBarInactiveTintColor: tokens.textMuted,
          tabBarStyle: {backgroundColor: tokens.surface, borderTopColor: tokens.hairline},
          tabBarLabelStyle: {fontFamily: fontFamilies.sansMedium, fontSize: 11},
          ...(def != null ? {tabBarIcon: glyphRenderer(def.glyph)} : {}),
        };
      }}
    >
      {tabs.map(t => (
        <Tabs.Screen key={t.name} name={t.name} component={t.component} options={{title: t.title, tabBarAccessibilityLabel: t.title}} />
      ))}
    </Tabs.Navigator>
  );
}
