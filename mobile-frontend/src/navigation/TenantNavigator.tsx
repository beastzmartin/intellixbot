/**
 * Tenant shell: native bottom tabs, one native stack per tab, all rendered
 * from the typed registry and the same capability state that gates requests.
 *
 * Mounted under the root group keyed `${accountId}:${epoch}`, so every scope
 * change (switch, revocation, changed grants) replaces this whole tree:
 * detail stacks, search text, cursors and selections start empty.
 */

import {createBottomTabNavigator} from '@react-navigation/bottom-tabs';
import {useNavigation} from '@react-navigation/native';
import {createNativeStackNavigator, type NativeStackNavigationOptions} from '@react-navigation/native-stack';
import React, {useEffect, useMemo, useSyncExternalStore} from 'react';
import {Linking} from 'react-native';

import {evaluateCapability, type CapabilityId} from '../access/capabilities';
import {organizationAnswers} from '../access/organizationAnswers';
import {Glyph} from '../design/components/Glyph';
import {useTheme} from '../design/theme';
import {fontFamilies} from '../design/typography';
import {AccountSecurityScreen} from '../features/account/screens/AccountSecurityScreen';
import {ChangePasswordScreen} from '../features/account/screens/ChangePasswordScreen';
import {AiAssistantScreen} from '../features/ai/screens/AiAssistantScreen';
import {AiTaskCreatorScreen} from '../features/ai/screens/AiTaskCreatorScreen';
import {AnalyticsScreen} from '../features/analytics/screens/AnalyticsScreen';
import {ApprovalDetailScreen} from '../features/approvals/screens/ApprovalDetailScreen';
import {ApprovalsInboxScreen} from '../features/approvals/screens/ApprovalsInboxScreen';
import {registerApprovalSyncHandlers} from '../features/approvals/services/approvalOfflineService';
import {AttendanceHistoryScreen} from '../features/attendance/screens/AttendanceHistoryScreen';
import {AttendanceHomeScreen} from '../features/attendance/screens/AttendanceHomeScreen';
import {TeamAttendanceScreen} from '../features/attendance/screens/TeamAttendanceScreen';
import {AutomationDetailScreen} from '../features/automations/screens/AutomationDetailScreen';
import {AutomationExecutionsScreen} from '../features/automations/screens/AutomationExecutionsScreen';
import {AutomationSimulateScreen} from '../features/automations/screens/AutomationSimulateScreen';
import {AutomationsListScreen} from '../features/automations/screens/AutomationsListScreen';
import {DepartmentDetailScreen, PersonDetailScreen, TeamDetailScreen} from '../features/directory/screens/DetailScreens';
import {DirectoryHomeScreen} from '../features/directory/screens/DirectoryHomeScreen';
import {IdeaConvertScreen} from '../features/ideas/screens/IdeaConvertScreen';
import {IdeaDetailScreen} from '../features/ideas/screens/IdeaDetailScreen';
import {IdeasHomeScreen} from '../features/ideas/screens/IdeasHomeScreen';
import {InvitationsScreen} from '../features/invitations/screens/InvitationsScreen';
import {InviteCreateScreen} from '../features/invitations/screens/InviteCreateScreen';
import {LeaveApplyScreen} from '../features/leave/screens/LeaveApplyScreen';
import {LeaveApprovalsScreen} from '../features/leave/screens/LeaveApprovalsScreen';
import {MyLeaveScreen} from '../features/leave/screens/MyLeaveScreen';
import {ReportDetailScreen} from '../features/reports/screens/ReportDetailScreen';
import {ReportGenerateScreen} from '../features/reports/screens/ReportGenerateScreen';
import {ReportsHomeScreen} from '../features/reports/screens/ReportsHomeScreen';
import {registerChecklistSyncHandlers} from '../features/tasks/collab/checklistOfflineService';
import {registerTaskSyncHandlers} from '../features/tasks/collab/taskOfflineService';
import {TaskDetailScreen} from '../features/tasks/detail/TaskDetailScreen';
import {ChecklistReviewScreen} from '../features/tasks/views/ChecklistReviewScreen';
import {TasksHomeScreen} from '../features/tasks/views/TasksHomeScreen';
import {TaskTemplatesScreen} from '../features/tasks/views/TaskTemplatesScreen';
import {WorkloadMemberScreen} from '../features/workload/screens/WorkloadMemberScreen';
import {WorkloadScreen} from '../features/workload/screens/WorkloadScreen';
import {useScope} from '../features/workspaces';
import {WorkspaceHeaderTitle} from '../features/workspaces/screens/WorkspaceHeaderTitle';
import {WorkspaceHomeScreen} from '../features/workspaces/screens/WorkspaceHomeScreen';
import {isDeepLinkInScope, parseDeepLink} from '../infrastructure/deep-linking';
import {offlineSyncEngine} from '../infrastructure/offline';
import {useRealtimeLifecycle} from '../infrastructure/realtime';

import {isTabAvailable, type TenantTabDefinition} from './registry';
import type {
  AccountStackParamList,
  ApprovalsStackParamList,
  DirectoryStackParamList,
  IdeasStackParamList,
  TasksStackParamList,
  TenantTabParamList,
  WorkspaceStackParamList,
} from './types';
import {useReducedMotion} from './useReducedMotion';

const Tabs = createBottomTabNavigator<TenantTabParamList>();

/** Stable header renderer (defined once, not per render). */
function renderWorkspaceHeader(): React.JSX.Element {
  return <WorkspaceHeaderTitle />;
}
const WorkspaceStack = createNativeStackNavigator<WorkspaceStackParamList>();
const DirectoryStack = createNativeStackNavigator<DirectoryStackParamList>();
const TasksStack = createNativeStackNavigator<TasksStackParamList>();
const ApprovalsStack = createNativeStackNavigator<ApprovalsStackParamList>();
const IdeasStack = createNativeStackNavigator<IdeasStackParamList>();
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
      <WorkspaceStack.Screen name="AutomationsHome" component={AutomationsListScreen} options={{title: 'Automations'}} />
      <WorkspaceStack.Screen name="AutomationDetail" component={AutomationDetailScreen} options={{title: 'Automation'}} />
      <WorkspaceStack.Screen name="AutomationSimulate" component={AutomationSimulateScreen} options={{title: 'Simulate workflow'}} />
      <WorkspaceStack.Screen name="AutomationExecutions" component={AutomationExecutionsScreen} options={{title: 'Execution history'}} />
      <WorkspaceStack.Screen name="AiAssistant" component={AiAssistantScreen} options={{title: 'AI Assistant'}} />
      <WorkspaceStack.Screen name="AiTaskCreator" component={AiTaskCreatorScreen} options={{title: 'AI Task Creator'}} />
      {/* Part 9 */}
      <WorkspaceStack.Screen name="TaskDetail" component={TaskDetailScreen} options={{title: 'Task'}} />
      <WorkspaceStack.Screen name="Analytics" component={AnalyticsScreen} options={{title: 'Analytics'}} />
      <WorkspaceStack.Screen name="Workload" component={WorkloadScreen} options={{title: 'Team workload'}} />
      <WorkspaceStack.Screen name="WorkloadMember" component={WorkloadMemberScreen} options={({route}) => ({title: route.params.name})} />
      <WorkspaceStack.Screen name="Attendance" component={AttendanceHomeScreen} options={{title: 'Attendance'}} />
      <WorkspaceStack.Screen name="AttendanceHistory" component={AttendanceHistoryScreen} options={{title: 'Attendance history'}} />
      <WorkspaceStack.Screen name="TeamAttendance" component={TeamAttendanceScreen} options={{title: 'Team attendance'}} />
      <WorkspaceStack.Screen name="Leave" component={MyLeaveScreen} options={{title: 'My leave'}} />
      <WorkspaceStack.Screen name="LeaveApply" component={LeaveApplyScreen} options={{title: 'Apply for leave'}} />
      <WorkspaceStack.Screen name="LeaveApprovals" component={LeaveApprovalsScreen} options={{title: 'Leave approvals'}} />
      <WorkspaceStack.Screen name="Reports" component={ReportsHomeScreen} options={{title: 'Reports'}} />
      <WorkspaceStack.Screen name="ReportGenerate" component={ReportGenerateScreen} options={{title: 'Generate report'}} />
      <WorkspaceStack.Screen name="ReportDetail" component={ReportDetailScreen} options={{title: 'Report'}} />
    </WorkspaceStack.Navigator>
  );
}

function ApprovalsTabStack(): React.JSX.Element {
  const options = useStackOptions();
  return (
    <ApprovalsStack.Navigator screenOptions={options}>
      <ApprovalsStack.Screen name="ApprovalsInbox" component={ApprovalsInboxScreen} options={{headerTitle: renderWorkspaceHeader}} />
      <ApprovalsStack.Screen name="ApprovalDetail" component={ApprovalDetailScreen} options={{title: 'Approval'}} />
      <ApprovalsStack.Screen name="TaskDetail" component={TaskDetailScreen} options={{title: 'Task'}} />
    </ApprovalsStack.Navigator>
  );
}

function IdeasTabStack(): React.JSX.Element {
  const options = useStackOptions();
  return (
    <IdeasStack.Navigator screenOptions={options}>
      <IdeasStack.Screen name="IdeasHome" component={IdeasHomeScreen} options={{headerTitle: renderWorkspaceHeader}} />
      <IdeasStack.Screen name="IdeaDetail" component={IdeaDetailScreen} options={{title: 'Idea'}} />
      <IdeasStack.Screen name="IdeaConvert" component={IdeaConvertScreen} options={{title: 'Convert idea'}} />
      <IdeasStack.Screen name="AiTaskCreator" component={AiTaskCreatorScreen} options={{title: 'Plan tasks with AI'}} />
      <IdeasStack.Screen name="TaskDetail" component={TaskDetailScreen} options={{title: 'Task'}} />
    </IdeasStack.Navigator>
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
      <TasksStack.Screen name="AiTaskCreator" component={AiTaskCreatorScreen} options={{title: 'AI Task Creator'}} />
      <TasksStack.Screen name="ChecklistReview" component={ChecklistReviewScreen} options={{title: 'Checklist reviews'}} />
      <TasksStack.Screen name="TaskTemplates" component={TaskTemplatesScreen} options={{title: 'Task templates'}} />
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

/** Tab order: Workspace, Tasks, Approvals, Ideas, Directory, Account. */
export const TENANT_TABS: ReadonlyArray<TenantTabDefinition> = [
  {name: 'WorkspaceTab', title: 'Workspace', glyph: 'workspace', anyOf: null, component: WorkspaceTabStack},
  {name: 'TasksTab', title: 'Tasks', glyph: 'tasks', anyOf: ['tasks.read'], component: TasksTabStack},
  {name: 'ApprovalsTab', title: 'Approvals', glyph: 'approvals', anyOf: ['approvals.read'], component: ApprovalsTabStack},
  {name: 'IdeasTab', title: 'Ideas', glyph: 'ideas', anyOf: ['ideas.read'], component: IdeasTabStack},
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
  const rootNavigation = useNavigation();
  const answers = useSyncExternalStore(organizationAnswers.subscribe, organizationAnswers.get);

  useRealtimeLifecycle(scope);

  useEffect(() => {
    registerApprovalSyncHandlers();
    registerTaskSyncHandlers();
    registerChecklistSyncHandlers();
    void offlineSyncEngine.flushScope(scope);
    return offlineSyncEngine.startNetworkListener(() => scope);
  }, [scope]);

  useEffect(() => {
    const handleUrl = (url: string | null): void => {
      if (url == null) {
        return;
      }
      const target = parseDeepLink(url);
      if (target == null || !isDeepLinkInScope(target, scope.workspaceId)) {
        return;
      }
      const resolvedWorkspaceId = target.workspaceId ?? scope.workspaceId;
      if (target.kind === 'approvals_home') {
        rootNavigation.navigate('Tenant', {
          screen: 'ApprovalsTab',
          params: {screen: 'ApprovalsInbox'},
        });
      } else if (target.kind === 'approval') {
        rootNavigation.navigate('Tenant', {
          screen: 'ApprovalsTab',
          params: {screen: 'ApprovalDetail', params: {approvalId: target.approvalId, workspaceId: resolvedWorkspaceId}},
        });
      } else if (target.kind === 'task') {
        rootNavigation.navigate('Tenant', {
          screen: 'TasksTab',
          params: {
            screen: 'TaskDetail',
            params: {taskId: target.taskId, workspaceId: resolvedWorkspaceId, ...(target.tab != null ? {tab: target.tab} : {})},
          },
        });
      } else if (target.kind === 'automations_home') {
        rootNavigation.navigate('Tenant', {
          screen: 'WorkspaceTab',
          params: {screen: 'AutomationsHome'},
        });
      } else if (target.kind === 'automation') {
        rootNavigation.navigate('Tenant', {
          screen: 'WorkspaceTab',
          params: {
            screen: target.tab === 'executions' ? 'AutomationExecutions' : 'AutomationDetail',
            params: {automationId: target.automationId, workspaceId: resolvedWorkspaceId},
          },
        });
      } else if (target.kind === 'ideas_home') {
        rootNavigation.navigate('Tenant', {
          screen: 'IdeasTab',
          params: {screen: 'IdeasHome'},
        });
      } else if (target.kind === 'idea') {
        rootNavigation.navigate('Tenant', {
          screen: 'IdeasTab',
          params: {screen: 'IdeaDetail', params: {ideaId: target.ideaId, workspaceId: resolvedWorkspaceId}},
        });
      } else if (target.kind === 'ai_home') {
        rootNavigation.navigate('Tenant', {
          screen: 'WorkspaceTab',
          params: {screen: 'AiAssistant'},
        });
      } else if (target.kind === 'checklist_reviews') {
        rootNavigation.navigate('Tenant', {screen: 'TasksTab', params: {screen: 'ChecklistReview'}});
      } else if (target.kind === 'ai_tasks') {
        rootNavigation.navigate('Tenant', {
          screen: 'TasksTab',
          params: {screen: 'AiTaskCreator'},
        });
      } else if (target.kind === 'analytics_home') {
        rootNavigation.navigate('Tenant', {screen: 'WorkspaceTab', params: {screen: 'Analytics'}});
      } else if (target.kind === 'workload_home') {
        rootNavigation.navigate('Tenant', {screen: 'WorkspaceTab', params: {screen: 'Workload'}});
      } else if (target.kind === 'attendance_home') {
        rootNavigation.navigate('Tenant', {screen: 'WorkspaceTab', params: {screen: 'Attendance'}});
      } else if (target.kind === 'leave_home') {
        rootNavigation.navigate('Tenant', {
          screen: 'WorkspaceTab',
          params: {screen: target.tab === 'approvals' ? 'LeaveApprovals' : 'Leave'},
        });
      } else if (target.kind === 'reports_home') {
        rootNavigation.navigate('Tenant', {screen: 'WorkspaceTab', params: {screen: 'Reports'}});
      } else if (target.kind === 'report') {
        rootNavigation.navigate('Tenant', {
          screen: 'WorkspaceTab',
          params: {screen: 'ReportDetail', params: {reportId: target.reportId, workspaceId: resolvedWorkspaceId}},
        });
      }
    };

    void Linking.getInitialURL().then(handleUrl).catch(() => undefined);
    const sub = Linking.addEventListener('url', event => handleUrl(event.url));
    return () => sub.remove();
  }, [rootNavigation, scope.workspaceId]);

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
