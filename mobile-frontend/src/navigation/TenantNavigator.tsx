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
import React, {useEffect, useMemo, useRef, useSyncExternalStore} from 'react';
import {Alert, Linking, StyleSheet, View} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';

import {evaluateCapability, type CapabilityId} from '../access/capabilities';
import {organizationAnswers} from '../access/organizationAnswers';
import {Glyph, type GlyphName} from '../design/components/Glyph';
import {useTheme} from '../design/theme';
import {fontFamilies} from '../design/typography';
import {AccountHomeScreen} from '../features/account/screens/AccountHomeScreen';
import {ChangePasswordScreen} from '../features/account/screens/ChangePasswordScreen';
import {DevicesScreen} from '../features/account/screens/DevicesScreen';
import {IdentitiesScreen} from '../features/account/screens/IdentitiesScreen';
import {PreferencesScreen} from '../features/account/screens/PreferencesScreen';
import {ProfileScreen} from '../features/account/screens/ProfileScreen';
import {SecurityEventsScreen} from '../features/account/screens/SecurityEventsScreen';
import {SignInMethodsScreen} from '../features/account/screens/SignInMethodsScreen';
import {TwoFactorScreen} from '../features/account/screens/TwoFactorScreen';
import {AiAssistantScreen} from '../features/ai/screens/AiAssistantScreen';
import {AiTaskCreatorScreen} from '../features/ai/screens/AiTaskCreatorScreen';
import {AnalyticsScreen} from '../features/analytics/screens/AnalyticsScreen';
import {useApprovalDashboard} from '../features/approvals/hooks/useApprovals';
import {ApprovalDetailScreen} from '../features/approvals/screens/ApprovalDetailScreen';
import {ApprovalsInboxScreen} from '../features/approvals/screens/ApprovalsInboxScreen';
import {registerApprovalSyncHandlers} from '../features/approvals/services/approvalOfflineService';
import {registerAttendanceSyncHandlers} from '../features/attendance/attendanceOfflineService';
import {AttendanceHistoryScreen} from '../features/attendance/screens/AttendanceHistoryScreen';
import {AttendanceHomeScreen} from '../features/attendance/screens/AttendanceHomeScreen';
import {AttendancePolicyScreen} from '../features/attendance/screens/AttendancePolicyScreen';
import {AttendanceRequestsScreen} from '../features/attendance/screens/AttendanceRequestsScreen';
import {TeamAttendanceScreen} from '../features/attendance/screens/TeamAttendanceScreen';
import {parseAccountLink} from '../features/auth/accountFlows/logic';
import {AutomationDetailScreen} from '../features/automations/screens/AutomationDetailScreen';
import {AutomationEditScreen} from '../features/automations/screens/AutomationEditScreen';
import {AutomationExecutionsScreen} from '../features/automations/screens/AutomationExecutionsScreen';
import {AutomationRunScreen} from '../features/automations/screens/AutomationRunScreen';
import {AutomationSimulateScreen} from '../features/automations/screens/AutomationSimulateScreen';
import {AutomationsListScreen} from '../features/automations/screens/AutomationsListScreen';
import {BillingScreen} from '../features/billing/BillingScreen';
import {ActivityFeedScreen} from '../features/daily/screens/ActivityFeedScreen';
import {DashboardScreen} from '../features/daily/screens/DashboardScreen';
import {MyWorkScreen} from '../features/daily/screens/MyWorkScreen';
import {SavedViewsScreen, ViewTasksScreen} from '../features/daily/screens/SavedViewsScreens';
import {SearchScreen} from '../features/daily/screens/SearchScreen';
import {DepartmentDetailScreen, PersonDetailScreen, TeamDetailScreen} from '../features/directory/screens/DetailScreens';
import {DirectoryHomeScreen} from '../features/directory/screens/DirectoryHomeScreen';
import {HrmsAnalyticsScreen} from '../features/hrms/screens/HrmsAnalyticsScreen';
import {HrmsApprovalsScreen} from '../features/hrms/screens/HrmsApprovalsScreen';
import {HrmsDirectoryScreen} from '../features/hrms/screens/HrmsDirectoryScreen';
import {HrmsDocumentsScreen} from '../features/hrms/screens/HrmsDocumentsScreen';
import {HrmsEmployeeProfileScreen} from '../features/hrms/screens/HrmsEmployeeProfileScreen';
import {HrmsExpensesScreen} from '../features/hrms/screens/HrmsExpensesScreen';
import {HrmsHelpdeskScreen} from '../features/hrms/screens/HrmsHelpdeskScreen';
import {HrmsHomeScreen} from '../features/hrms/screens/HrmsHomeScreen';
import {HrmsLearningAssetsScreen} from '../features/hrms/screens/HrmsLearningAssetsScreen';
import {HrmsLeaveScreen} from '../features/hrms/screens/HrmsLeaveScreen';
import {HrmsManagerHubScreen} from '../features/hrms/screens/HrmsManagerHubScreen';
import {HrmsOnboardingScreen} from '../features/hrms/screens/HrmsOnboardingScreen';
import {HrmsOrgChartScreen} from '../features/hrms/screens/HrmsOrgChartScreen';
import {HrmsPayslipsScreen} from '../features/hrms/screens/HrmsPayslipsScreen';
import {HrmsPerformanceScreen} from '../features/hrms/screens/HrmsPerformanceScreen';
import {HrmsPoliciesScreen} from '../features/hrms/screens/HrmsPoliciesScreen';
import {HrmsSelfServiceScreen} from '../features/hrms/screens/HrmsSelfServiceScreen';
import {HrmsShiftsScreen} from '../features/hrms/screens/HrmsShiftsScreen';
import {IdeaConvertScreen} from '../features/ideas/screens/IdeaConvertScreen';
import {IdeaDetailScreen} from '../features/ideas/screens/IdeaDetailScreen';
import {IdeasHomeScreen} from '../features/ideas/screens/IdeasHomeScreen';
import {InvitationsScreen} from '../features/invitations/screens/InvitationsScreen';
import {InviteCreateScreen} from '../features/invitations/screens/InviteCreateScreen';
import {LeaveApplyScreen} from '../features/leave/screens/LeaveApplyScreen';
import {LeaveApprovalsScreen} from '../features/leave/screens/LeaveApprovalsScreen';
import {MyLeaveScreen} from '../features/leave/screens/MyLeaveScreen';
import {MyTrackingScreen} from '../features/location-intel/screens/MyTrackingScreen';
import {TeamLocationScreen} from '../features/location-intel/screens/TeamLocationScreen';
import {useLocationTrackingHost} from '../features/location-intel/useLocationTracking';
import {notificationTarget} from '../features/notifications/logic';
import {notificationCenter} from '../features/notifications/notificationCenter';
import {registerNotificationSyncHandlers} from '../features/notifications/notificationOfflineService';
import {pushRegistration} from '../features/notifications/pushRegistration';
import {InboxScreen} from '../features/notifications/screens/InboxScreen';
import {NotificationSettingsScreen} from '../features/notifications/screens/NotificationSettingsScreen';
import {AddPeopleScreen} from '../features/people/screens/AddPeopleScreen';
import {OrganizationInvitationsScreen} from '../features/people/screens/OrganizationInvitationsScreen';
import {OrgChartScreen} from '../features/people/screens/OrgChartScreen';
import {registerProjectSyncHandlers} from '../features/projects/projectOfflineService';
import {ProjectDetailScreen} from '../features/projects/screens/ProjectDetailScreen';
import {ProjectsHomeScreen} from '../features/projects/screens/ProjectsHomeScreen';
import {ReportDetailScreen} from '../features/reports/screens/ReportDetailScreen';
import {ReportGenerateScreen} from '../features/reports/screens/ReportGenerateScreen';
import {ReportsHomeScreen} from '../features/reports/screens/ReportsHomeScreen';
import {registerChecklistSyncHandlers} from '../features/tasks/collab/checklistOfflineService';
import {registerTaskSyncHandlers} from '../features/tasks/collab/taskOfflineService';
import {TaskDetailScreen} from '../features/tasks/detail/TaskDetailScreen';
import {registerLocationSyncHandlers} from '../features/tasks/location/locationOfflineService';
import {ChecklistReviewScreen} from '../features/tasks/views/ChecklistReviewScreen';
import {TasksHomeScreen} from '../features/tasks/views/TasksHomeScreen';
import {TaskTemplatesScreen} from '../features/tasks/views/TaskTemplatesScreen';
import {WorkloadMemberScreen} from '../features/workload/screens/WorkloadMemberScreen';
import {WorkloadScreen} from '../features/workload/screens/WorkloadScreen';
import {useScope, useShellState, workspaceContext} from '../features/workspaces';
import {openAcrossWorkspaces} from '../features/workspaces/openAcrossWorkspaces';
import {WorkspaceHeaderTitle} from '../features/workspaces/screens/WorkspaceHeaderTitle';
import {WorkspaceHomeScreen} from '../features/workspaces/screens/WorkspaceHomeScreen';
import {isDeepLinkInScope, parseDeepLink} from '../infrastructure/deep-linking';
import type {DeepLinkTarget} from '../infrastructure/deep-linking';
import {offlineSyncEngine, type OutboxMutationKind} from '../infrastructure/offline';
import {getPushAdapter, type OpenedPush} from '../infrastructure/push/pushAdapter';
import {useRealtimeLifecycle} from '../infrastructure/realtime';

import {consumePendingTarget, setTargetHandler} from './openTarget';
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
    headerTitleStyle: {fontFamily: fontFamilies.sansSemiBold, fontSize: 17, color: tokens.textPrimary},
    // A hairline under the header only, never a drop shadow; back shows the arrow without the previous title.
    headerShadowVisible: false,
    headerBackTitleVisible: false,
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
      <WorkspaceStack.Screen name="AutomationEdit" component={AutomationEditScreen} options={{title: 'Automation'}} />
      <WorkspaceStack.Screen name="AutomationRun" component={AutomationRunScreen} options={{title: 'Run'}} />
      <WorkspaceStack.Screen name="AiAssistant" component={AiAssistantScreen} options={{title: 'AI Assistant'}} />
      <WorkspaceStack.Screen name="AiTaskCreator" component={AiTaskCreatorScreen} options={{title: 'AI Task Creator'}} />
      {/* Part 9 */}
      <WorkspaceStack.Screen name="TaskDetail" component={TaskDetailScreen} options={{title: 'Task'}} />
      <WorkspaceStack.Screen name="Analytics" component={AnalyticsScreen} options={{title: 'Analytics'}} />
      <WorkspaceStack.Screen name="Projects" component={ProjectsHomeScreen} options={{title: 'Projects'}} />
      <WorkspaceStack.Screen name="ProjectDetail" component={ProjectDetailScreen} options={{title: 'Project'}} />
      <WorkspaceStack.Screen name="Workload" component={WorkloadScreen} options={{title: 'Team workload'}} />
      <WorkspaceStack.Screen name="WorkloadMember" component={WorkloadMemberScreen} options={({route}) => ({title: route.params.name})} />
      <WorkspaceStack.Screen name="Attendance" component={AttendanceHomeScreen} options={{title: 'Attendance'}} />
      <WorkspaceStack.Screen name="AttendanceHistory" component={AttendanceHistoryScreen} options={{title: 'Attendance calendar'}} />
      <WorkspaceStack.Screen name="AttendancePolicy" component={AttendancePolicyScreen} options={{title: 'My policy & rules'}} />
      <WorkspaceStack.Screen name="AttendanceRequests" component={AttendanceRequestsScreen} options={{title: 'Attendance requests'}} />
      <WorkspaceStack.Screen name="TeamAttendance" component={TeamAttendanceScreen} options={{title: 'Team attendance'}} />
      <WorkspaceStack.Screen name="MyTracking" component={MyTrackingScreen} options={{title: 'My location tracking'}} />
      <WorkspaceStack.Screen name="TeamLocation" component={TeamLocationScreen} options={{title: 'Team locations'}} />
      <WorkspaceStack.Screen name="Leave" component={MyLeaveScreen} options={{title: 'My leave'}} />
      <WorkspaceStack.Screen name="LeaveApply" component={LeaveApplyScreen} options={{title: 'Apply for leave'}} />
      <WorkspaceStack.Screen name="LeaveApprovals" component={LeaveApprovalsScreen} options={{title: 'Leave approvals'}} />
      <WorkspaceStack.Screen name="HrmsHome" component={HrmsHomeScreen} options={{title: 'HRMS'}} />
      <WorkspaceStack.Screen name="HrmsDirectory" component={HrmsDirectoryScreen} options={{title: 'People directory'}} />
      <WorkspaceStack.Screen name="HrmsEmployeeProfile" component={HrmsEmployeeProfileScreen} options={({route}) => ({title: route.params.name})} />
      <WorkspaceStack.Screen name="HrmsOrgChart" component={HrmsOrgChartScreen} options={{title: 'Organization chart'}} />
      <WorkspaceStack.Screen name="HrmsDocuments" component={HrmsDocumentsScreen} options={{title: 'Employee documents'}} />
      <WorkspaceStack.Screen name="HrmsLeave" component={HrmsLeaveScreen} options={{title: 'Leave & balances'}} />
      <WorkspaceStack.Screen name="HrmsShifts" component={HrmsShiftsScreen} options={{title: 'Shifts & schedules'}} />
      <WorkspaceStack.Screen name="HrmsPolicies" component={HrmsPoliciesScreen} options={{title: 'Workforce policies'}} />
      <WorkspaceStack.Screen name="HrmsApprovals" component={HrmsApprovalsScreen} options={{title: 'HRMS approvals'}} />
      <WorkspaceStack.Screen name="HrmsPayslips" component={HrmsPayslipsScreen} options={{title: 'Payslips'}} />
      <WorkspaceStack.Screen name="HrmsExpenses" component={HrmsExpensesScreen} options={{title: 'Expenses & loans'}} />
      <WorkspaceStack.Screen name="HrmsOnboarding" component={HrmsOnboardingScreen} options={{title: 'Onboarding'}} />
      <WorkspaceStack.Screen name="HrmsPerformance" component={HrmsPerformanceScreen} options={{title: 'Performance'}} />
      <WorkspaceStack.Screen name="HrmsLearningAssets" component={HrmsLearningAssetsScreen} options={{title: 'Learning & assets'}} />
      <WorkspaceStack.Screen name="HrmsHelpdesk" component={HrmsHelpdeskScreen} options={{title: 'HR Helpdesk'}} />
      <WorkspaceStack.Screen name="HrmsSelfService" component={HrmsSelfServiceScreen} options={{title: 'My HR portal'}} />
      <WorkspaceStack.Screen name="HrmsManagerHub" component={HrmsManagerHubScreen} options={{title: 'Manager hub'}} />
      <WorkspaceStack.Screen name="HrmsAnalytics" component={HrmsAnalyticsScreen} options={{title: 'HR analytics'}} />
      <WorkspaceStack.Screen name="Reports" component={ReportsHomeScreen} options={{title: 'Reports'}} />
      <WorkspaceStack.Screen name="Inbox" component={InboxScreen} options={{title: 'Inbox'}} />
      <WorkspaceStack.Screen name="NotificationSettings" component={NotificationSettingsScreen} options={{title: 'Notification settings'}} />
      <WorkspaceStack.Screen name="Search" component={SearchScreen} options={{title: 'Search'}} />
      <WorkspaceStack.Screen name="MyWork" component={MyWorkScreen} options={{title: 'My Work'}} />
      <WorkspaceStack.Screen name="Dashboard" component={DashboardScreen} options={{title: 'Dashboard'}} />
      <WorkspaceStack.Screen name="ActivityFeed" component={ActivityFeedScreen} options={{title: 'Activity'}} />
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
      <DirectoryStack.Screen name="AddPeople" component={AddPeopleScreen} options={{title: 'Add people'}} />
      <DirectoryStack.Screen name="OrgChart" component={OrgChartScreen} options={{title: 'Org chart'}} />
      <DirectoryStack.Screen name="OrganizationInvitations" component={OrganizationInvitationsScreen} options={{title: 'Organization invitations'}} />
    </DirectoryStack.Navigator>
  );
}

export function AccountStackScreens({withWorkspaceHeader}: {withWorkspaceHeader: boolean}): React.JSX.Element {
  const options = useStackOptions();
  return (
    <AccountStack.Navigator screenOptions={options}>
      <AccountStack.Screen
        name="AccountSecurity"
        component={AccountHomeScreen}
        options={withWorkspaceHeader ? {headerTitle: renderWorkspaceHeader} : {title: 'Account'}}
      />
      <AccountStack.Screen name="Preferences" component={PreferencesScreen} options={{title: 'Preferences'}} />
      <AccountStack.Screen name="NotificationSettings" component={NotificationSettingsScreen} options={{title: 'Notification settings'}} />
      <AccountStack.Screen name="Identities" component={IdentitiesScreen} options={{title: 'Sign-in identities'}} />
      <AccountStack.Screen name="SignInMethods" component={SignInMethodsScreen} options={{title: 'Sign-in methods'}} />
      <AccountStack.Screen name="Devices" component={DevicesScreen} options={{title: 'Devices and sessions'}} />
      <AccountStack.Screen name="Billing" component={BillingScreen} options={{title: 'Billing'}} />
      <AccountStack.Screen name="ChangePassword" component={ChangePasswordScreen} options={{title: 'Password'}} />
      <AccountStack.Screen name="Profile" component={ProfileScreen} options={{title: 'Profile'}} />
      <AccountStack.Screen name="TwoFactor" component={TwoFactorScreen} options={{title: 'Two-factor authentication'}} />
      <AccountStack.Screen name="SecurityEvents" component={SecurityEventsScreen} options={{title: 'Security history'}} />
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
      <TasksStack.Screen name="SavedViews" component={SavedViewsScreen} options={{title: 'Saved views'}} />
      <TasksStack.Screen name="ViewTasks" component={ViewTasksScreen} options={({route}) => ({title: route.params.name})} />
    </TasksStack.Navigator>
  );
}

function AccountTabStack(): React.JSX.Element {
  return <AccountStackScreens withWorkspaceHeader />;
}

/** Bottom tab height above the device safe area (the bar grows by the inset). */
const TAB_BAR_HEIGHT = 60;
const TAB_ICON_SIZE = 22;

/**
 * Tab icon with a soft brand-tinted pill behind the active tab. The pill
 * fades in as focus changes, so the active tab reads without a heavy highlight.
 */
function TabIcon({name, focused, color}: {name: GlyphName; focused: boolean; color: string}): React.JSX.Element {
  const tokens = useTheme();
  return (
    <View style={[styles.tabPill, focused ? {backgroundColor: tokens.brandSubtle} : null]}>
      <Glyph name={name} color={color} size={TAB_ICON_SIZE} />
    </View>
  );
}

type TabIconProps = {focused: boolean; color: string};
const tabIconRenderers = new Map<GlyphName, (p: TabIconProps) => React.JSX.Element>();
/** Cached per glyph so the navigator sees a stable component type across renders. */
function tabIconRenderer(name: GlyphName): (p: TabIconProps) => React.JSX.Element {
  let r = tabIconRenderers.get(name);
  if (r == null) {
    r = ({focused, color}) => <TabIcon name={name} focused={focused} color={color} />;
    tabIconRenderers.set(name, r);
  }
  return r;
}

const styles = StyleSheet.create({
  tabPill: {
    width: 56,
    height: 30,
    borderRadius: 15,
    alignItems: 'center',
    justifyContent: 'center',
  },
});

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
  const insets = useSafeAreaInsets();
  const scope = useScope();
  const rootNavigation = useNavigation();
  const answers = useSyncExternalStore(organizationAnswers.subscribe, organizationAnswers.get);

  useRealtimeLifecycle(scope);
  // Location Intelligence: records only while the server authorises it, foreground only
  useLocationTrackingHost(scope);

  // The Approvals badge is the server's own "awaiting my decision" count.
  const awaiting = useApprovalDashboard(scope).data?.metrics.awaitingMyApproval ?? 0;

  // Repo unit 13: authoritative unread counts + live refresh; push registration follows
  // every confirmed scope (sign-in and each workspace switch).
  useEffect(() => {
    notificationCenter.start();
    void pushRegistration.reconcile();
    return () => {
      notificationCenter.stop();
    };
  }, [scope]);

  // Push taps use the same resolver as inbox taps (explicit switch for another workspace).
  const shellForPush = useShellState();
  const snapshotRef = useRef(shellForPush.phase === 'ready' ? shellForPush.snapshot : null);
  snapshotRef.current = shellForPush.phase === 'ready' ? shellForPush.snapshot : null;
  useEffect(() => {
    const adapter = getPushAdapter();
    const openPush = (p: OpenedPush): void => openAcrossWorkspaces(notificationTarget(p), scope, snapshotRef.current);
    const stop = adapter.onNotificationOpened(openPush);
    void adapter.getInitialNotification().then(p => p != null && openPush(p));
    return stop;
  }, [scope]);

  useEffect(() => {
    registerApprovalSyncHandlers();
    registerAttendanceSyncHandlers();
    registerTaskSyncHandlers();
    registerChecklistSyncHandlers();
    registerLocationSyncHandlers();
    registerProjectSyncHandlers();
    registerNotificationSyncHandlers();
    offlineSyncEngine.configure({
      executor: async () => ({outcome: 'failed', code: 'DECISION_NOT_SENT', message: 'Decisions are no longer sent from the queue. Open the request and decide again.'}),
      revalidator: async s => {
        if (!workspaceContext.isCurrent(s.epoch)) {
          return false;
        }
        await workspaceContext.revalidate();
        return workspaceContext.isCurrent(s.epoch);
      },
      canExecuteKind: (kind, currentScope) => {
        const capMap: Partial<Record<OutboxMutationKind, CapabilityId>> = {
          'approval.decision': 'approvals.decide',
          'task.comment': 'tasks.comment',
          'task.patch': 'tasks.update',
          'checklist.toggle': 'checklist.toggle',
          'checklist.reorder': 'checklist.edit',
          'project.comment': 'projects.read',
          'milestone.status': 'projects.update',
          'location.reading': 'tasks.location',
          'attendance.punch': 'attendance.checkIn',
        };
        const reqCap = capMap[kind];
        if (reqCap == null) {
          return true;
        }
        return evaluateCapability(reqCap, currentScope, organizationAnswers.get()) === 'allowed';
      },
    });
    void offlineSyncEngine.flushScope(scope);
    return offlineSyncEngine.startNetworkListener(() => scope);
  }, [scope]);

  useEffect(() => {
    // One router for deep links, inbox taps, search results and My Work (repo units 13–14).
    const requiredCapabilityForTarget = (target: DeepLinkTarget): CapabilityId | null => {
      switch (target.kind) {
        case 'approvals_home':
        case 'approval':
          return 'approvals.read';
        case 'task':
          return 'tasks.read';
        case 'ai_tasks':
          return 'ai.tasks';
        case 'ai_home':
          return 'ai.use';
        case 'checklist_reviews':
          return 'checklist.reviewQueue';
        case 'automations_home':
        case 'automation':
          return 'automations.read';
        case 'ideas_home':
        case 'idea':
          return 'ideas.read';
        case 'projects_home':
        case 'project':
          return 'projects.read';
        case 'analytics_home':
          return 'analytics.read';
        case 'workload_home':
          return 'workload.read';
        case 'attendance_home':
          return target.tab === 'team' || target.tab === 'approvals' || target.tab === 'crew'
            ? 'attendance.team'
            : 'attendance.view';
        case 'leave_home':
          return target.tab === 'approvals' ? 'leave.approve' : 'leave.view';
        case 'hrms_home':
          return target.tab === 'shifts'
            ? 'hrms.shifts'
            : target.tab === 'leave'
              ? 'hrms.leave'
              : target.tab === 'policies'
                ? 'hrms.policies'
                : target.tab === 'payslips'
                  ? 'hrms.payslipsSelf'
                  : 'hrms.view';
        case 'tracking_self':
          return 'locationIntel.self';
        case 'tracking_team':
          return 'locationIntel.live';
        case 'reports_home':
        case 'report':
          return 'reports.access';
        case 'activity':
          return 'activity.feed';
        default:
          return null;
      }
    };

    const route = (target: DeepLinkTarget): void => {
      if (!isDeepLinkInScope(target, scope.workspaceId)) {
        return;
      }
      const reqCap = requiredCapabilityForTarget(target);
      if (reqCap != null && evaluateCapability(reqCap, scope, organizationAnswers.get()) === 'denied') {
        Alert.alert('Not available', 'You no longer have permission to open this item.');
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
      } else if (target.kind === 'automation_run') {
        rootNavigation.navigate('Tenant', {
          screen: 'WorkspaceTab',
          params: {screen: 'AutomationRun', params: {runId: target.runId, workspaceId: resolvedWorkspaceId}},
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
      } else if (target.kind === 'projects_home') {
        rootNavigation.navigate('Tenant', {screen: 'WorkspaceTab', params: {screen: 'Projects'}});
      } else if (target.kind === 'project') {
        rootNavigation.navigate('Tenant', {
          screen: 'WorkspaceTab',
          params: {screen: 'ProjectDetail', params: {projectId: target.projectId, workspaceId: resolvedWorkspaceId, ...(target.tab != null ? {tab: target.tab} : {})}},
        });
      } else if (target.kind === 'analytics_home') {
        rootNavigation.navigate('Tenant', {screen: 'WorkspaceTab', params: {screen: 'Analytics'}});
      } else if (target.kind === 'workload_home') {
        rootNavigation.navigate('Tenant', {screen: 'WorkspaceTab', params: {screen: 'Workload'}});
      } else if (target.kind === 'attendance_home') {
        if (target.tab === 'history' || target.tab === 'calendar') {
          rootNavigation.navigate('Tenant', {
            screen: 'WorkspaceTab',
            params: {screen: 'AttendanceHistory', params: {initialTab: 'CALENDAR'}},
          });
        } else if (target.tab === 'policy') {
          rootNavigation.navigate('Tenant', {screen: 'WorkspaceTab', params: {screen: 'AttendancePolicy'}});
        } else if (target.tab === 'requests') {
          rootNavigation.navigate('Tenant', {screen: 'WorkspaceTab', params: {screen: 'AttendanceRequests'}});
        } else if (
          target.tab === 'team' ||
          target.tab === 'approvals' ||
          target.tab === 'crew' ||
          target.tab === 'field'
        ) {
          const teamTab =
            target.tab === 'approvals'
              ? 'OPS'
              : target.tab === 'crew'
                ? 'CREW'
                : target.tab === 'field'
                  ? 'FIELD'
                  : 'DAILY';
          rootNavigation.navigate('Tenant', {
            screen: 'WorkspaceTab',
            params: {screen: 'TeamAttendance', params: {initialTab: teamTab}},
          });
        } else {
          rootNavigation.navigate('Tenant', {screen: 'WorkspaceTab', params: {screen: 'Attendance'}});
        }
      } else if (target.kind === 'leave_home') {
        rootNavigation.navigate('Tenant', {
          screen: 'WorkspaceTab',
          params: {
            screen:
              target.tab === 'approvals'
                ? 'LeaveApprovals'
                : target.tab === 'comp_off' || target.tab === 'conflicts'
                  ? 'HrmsLeave'
                  : 'Leave',
          },
        });
      } else if (target.kind === 'hrms_home') {
        const screenMap = {
          shifts: 'HrmsShifts',
          leave: 'HrmsLeave',
          policies: 'HrmsPolicies',
          payslips: 'HrmsPayslips',
          self_service: 'HrmsSelfService',
          manager_hub: 'HrmsManagerHub',
        } as const;
        const targetScreen = target.tab != null ? screenMap[target.tab] : 'HrmsHome';
        rootNavigation.navigate('Tenant', {
          screen: 'WorkspaceTab',
          params: {screen: targetScreen},
        });
      } else if (target.kind === 'tracking_self') {
        rootNavigation.navigate('Tenant', {screen: 'WorkspaceTab', params: {screen: 'MyTracking'}});
      } else if (target.kind === 'tracking_team') {
        rootNavigation.navigate('Tenant', {screen: 'WorkspaceTab', params: {screen: 'TeamLocation'}});
      } else if (target.kind === 'notifications') {
        rootNavigation.navigate('Tenant', {screen: 'WorkspaceTab', params: {screen: 'Inbox'}});
      } else if (target.kind === 'search') {
        rootNavigation.navigate('Tenant', {screen: 'WorkspaceTab', params: {screen: 'Search', params: target.q != null ? {q: target.q} : undefined}});
      } else if (target.kind === 'my_work') {
        rootNavigation.navigate('Tenant', {screen: 'WorkspaceTab', params: {screen: 'MyWork'}});
      } else if (target.kind === 'dashboard') {
        rootNavigation.navigate('Tenant', {screen: 'WorkspaceTab', params: {screen: 'Dashboard'}});
      } else if (target.kind === 'activity') {
        rootNavigation.navigate('Tenant', {screen: 'WorkspaceTab', params: {screen: 'ActivityFeed'}});
      } else if (target.kind === 'reports_home') {
        rootNavigation.navigate('Tenant', {screen: 'WorkspaceTab', params: {screen: 'Reports'}});
      } else if (target.kind === 'report') {
        rootNavigation.navigate('Tenant', {
          screen: 'WorkspaceTab',
          params: {screen: 'ReportDetail', params: {reportId: target.reportId, workspaceId: resolvedWorkspaceId}},
        });
      }
    };
    const unregisterTargets = setTargetHandler(route);
    const pendingTarget = consumePendingTarget(scope.workspaceId);
    if (pendingTarget != null) {
      route(pendingTarget);
    }

    const handleUrl = (url: string | null): void => {
      if (url == null) {
        return;
      }
      // Repo unit 15: account links while already signed in. Activation belongs to
      // another (new) account; an invitation shows under Received invitations if it is for this account.
      const accountLink = parseAccountLink(url);
      if (accountLink?.kind === 'activate') {
        Alert.alert('You’re already signed in', 'To activate a different account, sign out first and open the link again.');
        return;
      }
      if (accountLink?.kind === 'invite') {
        rootNavigation.navigate('Tenant', {screen: 'AccountTab', params: {screen: 'ReceivedInvitations'}});
        return;
      }
      const target = parseDeepLink(url);
      if (target != null) {
        route(target);
      }
    };

    void Linking.getInitialURL().then(handleUrl).catch(() => undefined);
    const sub = Linking.addEventListener('url', event => handleUrl(event.url));
    return () => {
      sub.remove();
      unregisterTargets();
    };
  }, [rootNavigation, scope]);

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
          tabBarActiveTintColor: tokens.brandPrimary,
          tabBarInactiveTintColor: tokens.textSecondary,
          tabBarHideOnKeyboard: true,
          // Always stacked (icon over label): side-by-side labels crowd tablet and web widths.
          tabBarLabelPosition: 'below-icon',
          tabBarStyle: {
            backgroundColor: tokens.surface,
            borderTopColor: tokens.hairline,
            borderTopWidth: StyleSheet.hairlineWidth,
            height: TAB_BAR_HEIGHT + insets.bottom,
            paddingTop: 6,
            paddingBottom: insets.bottom,
            elevation: 0,
            shadowOpacity: 0,
          },
          tabBarItemStyle: {paddingVertical: 0},
          tabBarLabelStyle: {fontFamily: fontFamilies.sansMedium, fontSize: 11, lineHeight: 14, marginTop: 2},
          ...(def != null ? {tabBarIcon: tabIconRenderer(def.glyph)} : {}),
        };
      }}
    >
      {tabs.map(t => (
        <Tabs.Screen key={t.name} name={t.name} component={t.component} options={
            t.name === 'ApprovalsTab' && awaiting > 0
              ? {title: t.title, tabBarBadge: awaiting > 99 ? '99+' : awaiting, tabBarAccessibilityLabel: `${t.title}, ${awaiting} awaiting your decision`, tabBarBadgeStyle: {backgroundColor: tokens.brandFill, color: tokens.textOnBrand, fontSize: 11, fontFamily: fontFamilies.sansMedium}}
              : {title: t.title, tabBarAccessibilityLabel: t.title}
          } />
      ))}
    </Tabs.Navigator>
  );
}
