/**
 * Tenant shell: native bottom tabs, one native stack per tab, all rendered
 * from the typed registry and the same capability state that gates requests.
 *
 * Mounted under the root group keyed `${accountId}:${epoch}`, so every scope
 * change (switch, revocation, changed grants) replaces this whole tree:
 * detail stacks, search text, cursors and selections start empty.
 */

import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { useNavigation } from '@react-navigation/native';
import { createNativeStackNavigator, type NativeStackNavigationOptions } from '@react-navigation/native-stack';
import React, { useEffect, useMemo, useRef, useSyncExternalStore } from 'react';
import { Alert, Linking, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { evaluateCapability, type CapabilityId } from '../access/capabilities';
import { organizationAnswers } from '../access/organizationAnswers';
import { Glyph, type GlyphName } from '../design/components/Glyph';
import { IconButton } from '../design/components/IconButton';
import { useTheme } from '../design/theme';
import { fontFaces, typographyScale } from '../design/typography';
import { AccountHomeScreen } from '../features/account/screens/AccountHomeScreen';
import { ChangePasswordScreen } from '../features/account/screens/ChangePasswordScreen';
import { DevicesScreen } from '../features/account/screens/DevicesScreen';
import { IdentitiesScreen } from '../features/account/screens/IdentitiesScreen';
import { PreferencesScreen } from '../features/account/screens/PreferencesScreen';
import { ProfileScreen } from '../features/account/screens/ProfileScreen';
import { SecurityEventsScreen } from '../features/account/screens/SecurityEventsScreen';
import { SignInMethodsScreen } from '../features/account/screens/SignInMethodsScreen';
import { TwoFactorScreen } from '../features/account/screens/TwoFactorScreen';
import { AiAskScreen } from '../features/ai/screens/AiAskScreen';
import { AiAssistantScreen } from '../features/ai/screens/AiAssistantScreen';
import { AiTaskCreatorScreen } from '../features/ai/screens/AiTaskCreatorScreen';
import { AnalyticsScreen } from '../features/analytics/screens/AnalyticsScreen';
import { useApprovalDashboard } from '../features/approvals/hooks/useApprovals';
import { ApprovalDetailScreen } from '../features/approvals/screens/ApprovalDetailScreen';
import { ApprovalReportsScreen } from '../features/approvals/screens/ApprovalReportsScreen';
import { ApprovalsInboxScreen } from '../features/approvals/screens/ApprovalsInboxScreen';
import { registerApprovalSyncHandlers } from '../features/approvals/services/approvalOfflineService';
import { registerAttendanceSyncHandlers } from '../features/attendance/attendanceOfflineService';
import { AttendanceHistoryScreen } from '../features/attendance/screens/AttendanceHistoryScreen';
import { AttendanceHomeScreen } from '../features/attendance/screens/AttendanceHomeScreen';
import { AttendancePolicyScreen } from '../features/attendance/screens/AttendancePolicyScreen';
import { AttendanceRequestsScreen } from '../features/attendance/screens/AttendanceRequestsScreen';
import { TeamAttendanceScreen } from '../features/attendance/screens/TeamAttendanceScreen';
import { parseAccountLink } from '../features/auth/accountFlows/logic';
import { AutomationsScreen } from '../features/automations/screens/AutomationsScreen';
import { BillingScreen } from '../features/billing/BillingScreen';
import { ActivityFeedScreen } from '../features/daily/screens/ActivityFeedScreen';
import { DashboardScreen } from '../features/daily/screens/DashboardScreen';
import { MyWorkScreen } from '../features/daily/screens/MyWorkScreen';
import { SavedViewsScreen, ViewTasksScreen } from '../features/daily/screens/SavedViewsScreens';
import { SearchScreen } from '../features/daily/screens/SearchScreen';
import { DepartmentDetailScreen, PersonDetailScreen, TeamDetailScreen } from '../features/directory/screens/DetailScreens';
import { DirectoryHomeScreen } from '../features/directory/screens/DirectoryHomeScreen';
import { HrmsAnalyticsScreen } from '../features/hrms/screens/HrmsAnalyticsScreen';
import { HrmsApprovalsScreen } from '../features/hrms/screens/HrmsApprovalsScreen';
import { HrmsDirectoryScreen } from '../features/hrms/screens/HrmsDirectoryScreen';
import { HrmsDocumentsScreen } from '../features/hrms/screens/HrmsDocumentsScreen';
import { HrmsEmployeeProfileScreen } from '../features/hrms/screens/HrmsEmployeeProfileScreen';
import { HrmsExpensesScreen } from '../features/hrms/screens/HrmsExpensesScreen';
import { HrmsHelpdeskScreen } from '../features/hrms/screens/HrmsHelpdeskScreen';
import { HrmsHomeScreen } from '../features/hrms/screens/HrmsHomeScreen';
import { HrmsLearningAssetsScreen } from '../features/hrms/screens/HrmsLearningAssetsScreen';
import { HrmsLeaveScreen } from '../features/hrms/screens/HrmsLeaveScreen';
import { HrmsManagerHubScreen } from '../features/hrms/screens/HrmsManagerHubScreen';
import { HrmsOnboardingScreen } from '../features/hrms/screens/HrmsOnboardingScreen';
import { HrmsOrgChartScreen } from '../features/hrms/screens/HrmsOrgChartScreen';
import { HrmsPayslipsScreen } from '../features/hrms/screens/HrmsPayslipsScreen';
import { HrmsPerformanceScreen } from '../features/hrms/screens/HrmsPerformanceScreen';
import { HrmsPoliciesScreen } from '../features/hrms/screens/HrmsPoliciesScreen';
import { HrmsSelfServiceScreen } from '../features/hrms/screens/HrmsSelfServiceScreen';
import { HrmsShiftsScreen } from '../features/hrms/screens/HrmsShiftsScreen';
import { IdeaConvertScreen } from '../features/ideas/screens/IdeaConvertScreen';
import { IdeaDetailScreen } from '../features/ideas/screens/IdeaDetailScreen';
import { IdeasHomeScreen } from '../features/ideas/screens/IdeasHomeScreen';
import { IntegrationsHubScreen } from '../features/integrations/IntegrationsHubScreen';
import { registerInventorySyncHandlers } from '../features/inventory/offlineService';
import { InventoryScanScreen } from '../features/inventory/screens/InventoryScanScreen';
import { MaterialRequestScreen } from '../features/inventory/screens/MaterialRequestScreen';
import { MyMaterialsScreen } from '../features/inventory/screens/MyMaterialsScreen';
import { NewMaterialRequestScreen } from '../features/inventory/screens/NewMaterialRequestScreen';
import { OfflineWorkScreen } from '../features/inventory/screens/OfflineWorkScreen';
import { StockMovementsScreen } from '../features/inventory/screens/StockMovementsScreen';
import { StockPostScreen } from '../features/inventory/screens/StockPostScreen';
import { StockScreen } from '../features/inventory/screens/StockScreen';
import { InvitationsScreen } from '../features/invitations/screens/InvitationsScreen';
import { InviteCreateScreen } from '../features/invitations/screens/InviteCreateScreen';
import { LeaveApplyScreen } from '../features/leave/screens/LeaveApplyScreen';
import { LeaveApprovalsScreen } from '../features/leave/screens/LeaveApprovalsScreen';
import { MyLeaveScreen } from '../features/leave/screens/MyLeaveScreen';
import { MyTrackingScreen } from '../features/location-intel/screens/MyTrackingScreen';
import { TeamLocationScreen } from '../features/location-intel/screens/TeamLocationScreen';
import { useLocationTrackingHost } from '../features/location-intel/useLocationTracking';
import { NotificationAnalyticsScreen } from '../features/notification-center/NotificationAnalyticsScreen';
import { NotificationCommandCenterScreen } from '../features/notification-center/NotificationCommandCenterScreen';
import { NotificationDeliveriesScreen } from '../features/notification-center/NotificationDeliveriesScreen';
import { notificationTarget } from '../features/notifications/logic';
import { notificationCenter } from '../features/notifications/notificationCenter';
import { registerNotificationSyncHandlers } from '../features/notifications/notificationOfflineService';
import { pushRegistration } from '../features/notifications/pushRegistration';
import { InboxScreen } from '../features/notifications/screens/InboxScreen';
import { NotificationSettingsScreen } from '../features/notifications/screens/NotificationSettingsScreen';
import { OrganizationHubScreen } from '../features/organization/screens/OrganizationHubScreen';
import { AddPeopleScreen } from '../features/people/screens/AddPeopleScreen';
import { OrganizationInvitationsScreen } from '../features/people/screens/OrganizationInvitationsScreen';
import { OrgChartScreen } from '../features/people/screens/OrgChartScreen';
import { registerProjectSyncHandlers } from '../features/projects/projectOfflineService';
import { ProjectDetailScreen } from '../features/projects/screens/ProjectDetailScreen';
import { ProjectsHomeScreen } from '../features/projects/screens/ProjectsHomeScreen';
import { ReportDetailScreen } from '../features/reports/screens/ReportDetailScreen';
import { ReportGenerateScreen } from '../features/reports/screens/ReportGenerateScreen';
import { ReportsHomeScreen } from '../features/reports/screens/ReportsHomeScreen';
import { registerChecklistSyncHandlers } from '../features/tasks/collab/checklistOfflineService';
import { registerTaskSyncHandlers } from '../features/tasks/collab/taskOfflineService';
import { TaskDetailScreen } from '../features/tasks/detail/TaskDetailScreen';
import { registerLocationSyncHandlers } from '../features/tasks/location/locationOfflineService';
import { ArchiveView } from '../features/tasks/views/ArchiveView';
import { ChecklistReviewScreen } from '../features/tasks/views/ChecklistReviewScreen';
import { InboxView } from '../features/tasks/views/InboxView';
import { TasksHomeScreen } from '../features/tasks/views/TasksHomeScreen';
import { TaskTemplatesScreen } from '../features/tasks/views/TaskTemplatesScreen';
import { TrashView } from '../features/tasks/views/TrashView';
import { WorkloadMemberScreen } from '../features/workload/screens/WorkloadMemberScreen';
import { WorkloadScreen } from '../features/workload/screens/WorkloadScreen';
import { MyWorkplaceScreen } from '../features/workplace/screens/MyWorkplaceScreen';
import { useScope, useShellState, workspaceContext } from '../features/workspaces';
import { openAcrossWorkspaces } from '../features/workspaces/openAcrossWorkspaces';
import { MoreHubScreen } from '../features/workspaces/screens/MoreHubScreen';
import {
  AttendanceSettingsSummaryScreen,
  WorkspaceModulesScreen,
  WorkspaceRolesScreen,
} from '../features/workspaces/screens/WorkspaceAdminScreens';
import { TenantRootTopBar } from '../features/workspaces/screens/WorkspaceHeaderTitle';
import { WorkspaceHomeScreen } from '../features/workspaces/screens/WorkspaceHomeScreen';
import { isDeepLinkInScope, parseDeepLink } from '../infrastructure/deep-linking';
import type { DeepLinkTarget } from '../infrastructure/deep-linking';
import { offlineSyncEngine, type OutboxMutationKind } from '../infrastructure/offline';
import { getPushAdapter, type OpenedPush } from '../infrastructure/push/pushAdapter';
import { useRealtimeLifecycle } from '../infrastructure/realtime';

import { needsNavigationRecovery } from './navigationRecovery';
import { consumePendingTarget, setTargetHandler } from './openTarget';
import { isTabAvailable, type TenantTabDefinition } from './registry';
import { requiredCapabilitiesForTarget, routeForTarget } from './targetRoutes';
import type {
  AccountStackParamList,
  ApprovalsStackParamList,
  ModuleStackParamList,
  MoreStackParamList,
  ProjectsStackParamList,
  TasksStackParamList,
  TenantTabParamList,
  WorkspaceStackParamList,
} from './types';
import { useReducedMotion } from './useReducedMotion';

const Tabs = createBottomTabNavigator<TenantTabParamList>();

/** Stable header renderer (defined once, not per render). */
function renderRootTopBar(): React.JSX.Element {
  return <TenantRootTopBar />;
}

const ROOT_HEADER_OPTIONS: NativeStackNavigationOptions = {
  header: renderRootTopBar,
};

const WorkspaceStack = createNativeStackNavigator<WorkspaceStackParamList>();
const TasksStack = createNativeStackNavigator<TasksStackParamList>();
const ApprovalsStack = createNativeStackNavigator<ApprovalsStackParamList>();
const ProjectsStack = createNativeStackNavigator<ProjectsStackParamList>();
const MoreStack = createNativeStackNavigator<MoreStackParamList>();
/**
 * Only its typed `Screen` is used: react-navigation's Screen is a plain config element shared by
 * every navigator, so the module screens below are declared once and mounted in both the Home and
 * More stacks (DEC-336).
 */
const ModuleScreen = createNativeStackNavigator<ModuleStackParamList>().Screen;
const AccountStack = createNativeStackNavigator<AccountStackParamList>();

export function useStackOptions(): NativeStackNavigationOptions {
  const tokens = useTheme();
  const reduced = useReducedMotion();
  return {
    headerStyle: { backgroundColor: tokens.surface },
    headerTintColor: tokens.textPrimary,
    headerTitleStyle: { ...fontFaces.sansSemiBold, fontSize: typographyScale.headingSm.fontSize, color: tokens.textPrimary },
    // A hairline under the header only, never a drop shadow; back shows the arrow without the previous title.
    headerShadowVisible: false,
    headerBackTitleVisible: false,
    contentStyle: { backgroundColor: tokens.canvas },
    animation: reduced ? 'none' : 'default',
  };
}

/**
 * Module destinations shared by the Home and More stacks (called as a function so the
 * navigator sees plain Screen children). Opening one from More keeps the More tab active.
 */
function moduleScreens(): React.JSX.Element {
  return (
    <>
      <ModuleScreen name="Invitations" options={{ title: 'Invitations' }}>
        {({ route }) => <InvitationsScreen initialTab={route.params?.initialTab ?? 'received'} />}
      </ModuleScreen>
      <ModuleScreen name="InviteCreate" component={InviteCreateScreen} options={{ title: 'Invite someone' }} />
      <ModuleScreen name="AiAssistant" component={AiAssistantScreen} options={{ title: 'AI Assistant' }} />
      <ModuleScreen name="AiAsk" component={AiAskScreen} options={{ title: 'Ask about my work' }} />
      <ModuleScreen name="AiTaskCreator" component={AiTaskCreatorScreen} options={{ title: 'AI Task Creator' }} />
      <ModuleScreen name="TaskDetail" component={TaskDetailScreen} options={{ title: 'Task' }} />
      <ModuleScreen name="Analytics" component={AnalyticsScreen} options={{ title: 'Analytics' }} />
      <ModuleScreen name="Projects" component={ProjectsHomeScreen} options={{ title: 'Projects' }} />
      <ModuleScreen name="ProjectDetail" component={ProjectDetailScreen} options={{ title: 'Project' }} />
      <ModuleScreen name="Workload" component={WorkloadScreen} options={{ title: 'Team workload' }} />
      <ModuleScreen name="WorkloadMember" component={WorkloadMemberScreen} options={({ route }) => ({ title: route.params.name })} />
      <ModuleScreen name="Attendance" component={AttendanceHomeScreen} options={{ title: 'Attendance' }} />
      <ModuleScreen name="AttendanceHistory" component={AttendanceHistoryScreen} options={{ title: 'Attendance calendar' }} />
      <ModuleScreen name="AttendancePolicy" component={AttendancePolicyScreen} options={{ title: 'My policy & rules' }} />
      <ModuleScreen name="AttendanceRequests" component={AttendanceRequestsScreen} options={{ title: 'Attendance requests' }} />
      <ModuleScreen name="TeamAttendance" component={TeamAttendanceScreen} options={{ title: 'Team attendance' }} />
      <ModuleScreen name="MyTracking" component={MyTrackingScreen} options={{ title: 'My location tracking' }} />
      <ModuleScreen name="TeamLocation" component={TeamLocationScreen} options={{ title: 'Team locations' }} />
      <ModuleScreen name="Leave" component={MyLeaveScreen} options={{ title: 'My leave' }} />
      <ModuleScreen name="LeaveApply" component={LeaveApplyScreen} options={{ title: 'Apply for leave' }} />
      <ModuleScreen name="LeaveApprovals" component={LeaveApprovalsScreen} options={{ title: 'Leave approvals' }} />
      <ModuleScreen name="HrmsHome" component={HrmsHomeScreen} options={{ title: 'HRMS' }} />
      <ModuleScreen name="HrmsDirectory" component={HrmsDirectoryScreen} options={{ title: 'People directory' }} />
      <ModuleScreen name="HrmsEmployeeProfile" component={HrmsEmployeeProfileScreen} options={({ route }) => ({ title: route.params.name })} />
      <ModuleScreen name="HrmsOrgChart" component={HrmsOrgChartScreen} options={{ title: 'Organization chart' }} />
      <ModuleScreen name="HrmsDocuments" component={HrmsDocumentsScreen} options={{ title: 'Employee documents' }} />
      <ModuleScreen name="HrmsLeave" component={HrmsLeaveScreen} options={{ title: 'Leave & balances' }} />
      <ModuleScreen name="HrmsShifts" component={HrmsShiftsScreen} options={{ title: 'Shifts & schedules' }} />
      <ModuleScreen name="HrmsPolicies" component={HrmsPoliciesScreen} options={{ title: 'Workforce policies' }} />
      <ModuleScreen name="HrmsApprovals" component={HrmsApprovalsScreen} options={{ title: 'HRMS approvals' }} />
      <ModuleScreen name="HrmsPayslips" component={HrmsPayslipsScreen} options={{ title: 'Payslips' }} />
      <ModuleScreen name="HrmsExpenses" component={HrmsExpensesScreen} options={{ title: 'Expenses & loans' }} />
      <ModuleScreen name="HrmsOnboarding" component={HrmsOnboardingScreen} options={{ title: 'Onboarding' }} />
      <ModuleScreen name="HrmsPerformance" component={HrmsPerformanceScreen} options={{ title: 'Performance' }} />
      <ModuleScreen name="HrmsLearningAssets" component={HrmsLearningAssetsScreen} options={{ title: 'Learning & assets' }} />
      <ModuleScreen name="HrmsHelpdesk" component={HrmsHelpdeskScreen} options={{ title: 'HR Helpdesk' }} />
      <ModuleScreen name="HrmsSelfService" component={HrmsSelfServiceScreen} options={{ title: 'My HR portal' }} />
      <ModuleScreen name="HrmsManagerHub" component={HrmsManagerHubScreen} options={{ title: 'Manager hub' }} />
      <ModuleScreen name="HrmsAnalytics" component={HrmsAnalyticsScreen} options={{ title: 'HR analytics' }} />
      <ModuleScreen name="MyWorkplace" component={MyWorkplaceScreen} options={{ title: 'My Workplace' }} />
      <ModuleScreen name="Reports" component={ReportsHomeScreen} options={{ title: 'Reports' }} />
      <ModuleScreen name="Inbox" component={InboxScreen} options={{ title: 'Inbox' }} />
      <ModuleScreen name="NotificationSettings" component={NotificationSettingsScreen} options={{ title: 'Notification settings' }} />
      <ModuleScreen name="Search" component={SearchScreen} options={{ title: 'Search' }} />
      <ModuleScreen name="MyWork" component={MyWorkScreen} options={{ title: 'My Work' }} />
      <ModuleScreen name="Dashboard" component={DashboardScreen} options={{ title: 'Dashboard' }} />
      <ModuleScreen name="ActivityFeed" component={ActivityFeedScreen} options={{ title: 'Activity' }} />
      <ModuleScreen name="ReportGenerate" component={ReportGenerateScreen} options={{ title: 'Generate report' }} />
      <ModuleScreen name="ReportDetail" component={ReportDetailScreen} options={{ title: 'Report' }} />
    </>
  );
}

function WorkspaceTabStack(): React.JSX.Element {
  const options = useStackOptions();
  return (
    <WorkspaceStack.Navigator screenOptions={options}>
      <WorkspaceStack.Screen name="WorkspaceHome" component={WorkspaceHomeScreen} options={ROOT_HEADER_OPTIONS} />
      {moduleScreens()}
    </WorkspaceStack.Navigator>
  );
}

function ProjectsTabStack(): React.JSX.Element {
  const options = useStackOptions();
  return (
    <ProjectsStack.Navigator screenOptions={options}>
      <ProjectsStack.Screen name="ProjectsHome" component={ProjectsHomeScreen} options={ROOT_HEADER_OPTIONS} />
      <ProjectsStack.Screen name="ProjectDetail" component={ProjectDetailScreen} options={{ title: 'Project' }} />
      <ProjectsStack.Screen name="TaskDetail" component={TaskDetailScreen} options={{ title: 'Task' }} />
    </ProjectsStack.Navigator>
  );
}

/** More tab (DEC-336): hub, Ideas and Directory (formerly tabs), workspace administration, module screens. */
function MoreTabStack(): React.JSX.Element {
  const options = useStackOptions();
  return (
    <MoreStack.Navigator screenOptions={options}>
      <MoreStack.Screen name="MoreHub" component={MoreHubScreen} options={ROOT_HEADER_OPTIONS} />
      <MoreStack.Screen name="IdeasHome" component={IdeasHomeScreen} options={{ title: 'Ideas' }} />
      <MoreStack.Screen name="IdeaDetail" component={IdeaDetailScreen} options={{ title: 'Idea' }} />
      <MoreStack.Screen name="IdeaConvert" component={IdeaConvertScreen} options={{ title: 'Convert idea' }} />
      <MoreStack.Screen name="DirectoryHome" component={DirectoryHomeScreen} options={{ title: 'Directory' }} />
      <MoreStack.Screen name="PersonDetail" component={PersonDetailScreen} options={({ route }) => ({ title: route.params.name })} />
      <MoreStack.Screen name="DepartmentDetail" component={DepartmentDetailScreen} options={({ route }) => ({ title: route.params.name })} />
      <MoreStack.Screen name="TeamDetail" component={TeamDetailScreen} options={({ route }) => ({ title: route.params.name })} />
      <MoreStack.Screen name="AddPeople" component={AddPeopleScreen} options={{ title: 'Add people' }} />
      <MoreStack.Screen name="OrgChart" component={OrgChartScreen} options={{ title: 'Org chart' }} />
      <MoreStack.Screen name="OrganizationInvitations" component={OrganizationInvitationsScreen} options={{ title: 'Organization invitations' }} />
      <MoreStack.Screen name="OrganizationHub" component={OrganizationHubScreen} options={{ title: 'Organization' }} />
      <MoreStack.Screen name="Automations" component={AutomationsScreen} options={{ title: 'Automations' }} />
      <MoreStack.Screen name="ApprovalReports" component={ApprovalReportsScreen} options={{ title: 'Approval reports' }} />
      <MoreStack.Screen name="WorkspaceRoles" component={WorkspaceRolesScreen} options={{ title: 'Roles' }} />
      <MoreStack.Screen name="WorkspaceModules" component={WorkspaceModulesScreen} options={{ title: 'Workspace settings' }} />
      <MoreStack.Screen name="AttendanceSettingsSummary" component={AttendanceSettingsSummaryScreen} options={{ title: 'Attendance settings' }} />
      <MoreStack.Screen name="Billing" component={BillingScreen} options={{ title: 'Billing & plan' }} />
      <MoreStack.Screen name="NotificationCommandCenter" component={NotificationCommandCenterScreen} options={{ title: 'Alerts & wallet' }} />
      <MoreStack.Screen name="NotificationDeliveries" component={NotificationDeliveriesScreen} options={{ title: 'Delivery center' }} />
      <MoreStack.Screen name="NotificationAnalytics" component={NotificationAnalyticsScreen} options={{ title: 'Notification analytics' }} />
      <MoreStack.Screen name="InventoryScan" component={InventoryScanScreen} options={{ title: 'Scan' }} />
      <MoreStack.Screen name="InventoryStock" component={StockScreen} options={{ title: 'Stock' }} />
      <MoreStack.Screen name="InventoryStockPost" component={StockPostScreen} options={({ route }) => ({ title: route.params.kind === 'receive' ? 'Receive stock' : route.params.kind === 'issue' ? 'Issue stock' : 'Adjust stock' })} />
      <MoreStack.Screen name="InventoryMovements" component={StockMovementsScreen} options={{ title: 'Stock movements' }} />
      <MoreStack.Screen name="IntegrationsHub" component={IntegrationsHubScreen} options={{ title: 'Integrations' }} />
      <MoreStack.Screen name="InventoryMyMaterials" component={MyMaterialsScreen} options={{ title: 'My materials' }} />
      <MoreStack.Screen name="InventoryMaterialRequest" component={MaterialRequestScreen} options={({ route }) => ({ title: route.params.reference ?? 'Material request' })} />
      <MoreStack.Screen name="InventoryNewRequest" component={NewMaterialRequestScreen} options={{ title: 'Request materials' }} />
      <MoreStack.Screen name="InventoryOfflineWork" component={OfflineWorkScreen} options={{ title: 'Offline work' }} />
      {moduleScreens()}
    </MoreStack.Navigator>
  );
}

function ApprovalsTabStack(): React.JSX.Element {
  const options = useStackOptions();
  return (
    <ApprovalsStack.Navigator screenOptions={options}>
      <ApprovalsStack.Screen name="ApprovalsInbox" component={ApprovalsInboxScreen} options={ROOT_HEADER_OPTIONS} />
      <ApprovalsStack.Screen name="ApprovalDetail" component={ApprovalDetailScreen} options={{ title: 'Approval' }} />
      <ApprovalsStack.Screen name="TaskDetail" component={TaskDetailScreen} options={{ title: 'Task' }} />
    </ApprovalsStack.Navigator>
  );
}

export function AccountStackScreens({
  withWorkspaceHeader,
  showBackToTenant = false,
}: {
  withWorkspaceHeader: boolean;
  showBackToTenant?: boolean;
}): React.JSX.Element {
  const options = useStackOptions();
  const rootNavigation = useNavigation();
  const backButton = showBackToTenant
    ? (): React.JSX.Element => <IconButton icon="arrow-left" label="Back" onPress={() => rootNavigation.goBack()} />
    : undefined;
  return (
    <AccountStack.Navigator screenOptions={options}>
      <AccountStack.Screen
        name="AccountSecurity"
        component={AccountHomeScreen}
        options={
          withWorkspaceHeader
            ? ROOT_HEADER_OPTIONS
            : {
              title: 'Account',
              ...(backButton != null ? { headerLeft: backButton } : {}),
            }
        }
      />
      <AccountStack.Screen name="Preferences" component={PreferencesScreen} options={{ title: 'Preferences' }} />
      <AccountStack.Screen name="NotificationSettings" component={NotificationSettingsScreen} options={{ title: 'Notification settings' }} />
      <AccountStack.Screen name="Identities" component={IdentitiesScreen} options={{ title: 'Sign-in identities' }} />
      <AccountStack.Screen name="SignInMethods" component={SignInMethodsScreen} options={{ title: 'Sign-in methods' }} />
      <AccountStack.Screen name="Devices" component={DevicesScreen} options={{ title: 'Devices and sessions' }} />
      <AccountStack.Screen name="Billing" component={BillingScreen} options={{ title: 'Billing' }} />
      <AccountStack.Screen name="ChangePassword" component={ChangePasswordScreen} options={{ title: 'Password' }} />
      <AccountStack.Screen name="Profile" component={ProfileScreen} options={{ title: 'Profile' }} />
      <AccountStack.Screen name="TwoFactor" component={TwoFactorScreen} options={{ title: 'Two-factor authentication' }} />
      <AccountStack.Screen name="SecurityEvents" component={SecurityEventsScreen} options={{ title: 'Security history' }} />
      <AccountStack.Screen name="ReceivedInvitations" options={{ title: 'Invitations' }}>
        {() => <InvitationsScreen initialTab="received" />}
      </AccountStack.Screen>
    </AccountStack.Navigator>
  );
}

function TasksTabStack(): React.JSX.Element {
  const options = useStackOptions();
  return (
    <TasksStack.Navigator screenOptions={options}>
      <TasksStack.Screen name="TasksHome" component={TasksHomeScreen} options={ROOT_HEADER_OPTIONS} />
      <TasksStack.Screen name="TaskInbox" component={InboxView} options={{ title: 'Inbox' }} />
      <TasksStack.Screen name="TaskArchive" component={ArchiveView} options={{ title: 'Archive' }} />
      <TasksStack.Screen name="TaskTrash" component={TrashView} options={{ title: 'Trash' }} />
      <TasksStack.Screen name="TaskDetail" component={TaskDetailScreen} options={{ title: 'Task' }} />
      <TasksStack.Screen name="AiTaskCreator" component={AiTaskCreatorScreen} options={{ title: 'AI Task Creator' }} />
      <TasksStack.Screen name="ChecklistReview" component={ChecklistReviewScreen} options={{ title: 'Checklist reviews' }} />
      <TasksStack.Screen name="TaskTemplates" component={TaskTemplatesScreen} options={{ title: 'Task templates' }} />
      <TasksStack.Screen name="SavedViews" component={SavedViewsScreen} options={{ title: 'Saved views' }} />
      <TasksStack.Screen name="ViewTasks" component={ViewTasksScreen} options={({ route }) => ({ title: route.params.name })} />
    </TasksStack.Navigator>
  );
}

/** Bottom tab height above the device safe area (the bar grows by the inset). */
const TAB_BAR_HEIGHT = 60;
const TAB_ICON_SIZE = 20;

/**
 * Graphite 2.0 compact active indicator: active pill uses inverse surface
 * (`#202124` light / `#F2F3F5` dark) with crisp inverse glyph contrast.
 */
function TabIcon({ name, focused, color }: { name: GlyphName; focused: boolean; color: string }): React.JSX.Element {
  const tokens = useTheme();
  return (
    <View style={[styles.tabPill, focused ? { backgroundColor: tokens.surfaceInverse } : null]}>
      <Glyph name={name} color={focused ? tokens.textInverse : color} size={TAB_ICON_SIZE} />
    </View>
  );
}

type TabIconProps = { focused: boolean; color: string };
const tabIconRenderers = new Map<GlyphName, (p: TabIconProps) => React.JSX.Element>();
/** Cached per glyph so the navigator sees a stable component type across renders. */
function tabIconRenderer(name: GlyphName): (p: TabIconProps) => React.JSX.Element {
  let r = tabIconRenderers.get(name);
  if (r == null) {
    r = ({ focused, color }) => <TabIcon name={name} focused={focused} color={color} />;
    tabIconRenderers.set(name, r);
  }
  return r;
}

const styles = StyleSheet.create({
  tabPill: {
    minWidth: 52,
    paddingHorizontal: 12,
    height: 28,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
});

/**
 * At most 5 bottom tabs (DEC-336): Home, Tasks, Approvals, Projects, More. Ideas, Directory and every
 * other destination live in More; Account stays in the header avatar. More is always available.
 */
export const TENANT_TABS: ReadonlyArray<TenantTabDefinition> = [
  { name: 'WorkspaceTab', title: 'Home', glyph: 'workspace', anyOf: null, component: WorkspaceTabStack },
  { name: 'TasksTab', title: 'Tasks', glyph: 'tasks', anyOf: ['tasks.read'], component: TasksTabStack },
  { name: 'ApprovalsTab', title: 'Approvals', glyph: 'approvals', anyOf: ['approvals.read'], component: ApprovalsTabStack },
  { name: 'ProjectsTab', title: 'Projects', glyph: 'projects', anyOf: ['projects.read'], component: ProjectsTabStack },
  { name: 'MoreTab', title: 'More', glyph: 'more', anyOf: null, component: MoreTabStack },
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
    registerInventorySyncHandlers();
    offlineSyncEngine.configure({
      executor: async () => ({ outcome: 'failed', code: 'DECISION_NOT_SENT', message: 'Decisions are no longer sent from the queue. Open the request and decide again.' }),
      revalidator: async s => {
        if (!workspaceContext.isCurrent(s.epoch)) {
          return false;
        }
        await workspaceContext.revalidate();
        return workspaceContext.isCurrent(s.epoch);
      },
      isScopeCurrent: currentScope => workspaceContext.isCurrent(currentScope.epoch),
      canExecuteKind: (kind, currentScope) => {
        const capMap: Partial<Record<OutboxMutationKind, CapabilityId>> = {
          'approval.decision': 'approvals.decide',
          'task.comment': 'tasks.comment',
          'task.patch': 'tasks.update',
          'checklist.toggle': 'checklist.toggle',
          'checklist.reorder': 'checklist.edit',
          'project.comment': 'projects.comment',
          'milestone.status': 'projects.update',
          'location.reading': 'tasks.location',
          'attendance.punch': 'attendance.checkIn',
          'inventory.command': 'inventory.materials',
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
    // Destinations per tab live in targetRoutes.ts (DEC-336 layout).
    const route = (target: DeepLinkTarget): void => {
      if (!isDeepLinkInScope(target, scope.workspaceId)) {
        Alert.alert(
          'Different workspace',
          'This link belongs to another workspace. Switch to that workspace before opening it.',
        );
        return;
      }
      const reqCaps = requiredCapabilitiesForTarget(target);
      if (reqCaps.length > 0) {
        const currentAnswers = organizationAnswers.get();
        const states = reqCaps.map(c => evaluateCapability(c, scope, currentAnswers));
        if (!states.some(st => st === 'allowed')) {
          const allUnresolved = states.every(st => st === 'unresolved');
          Alert.alert(
            'Not available',
            allUnresolved
              ? 'Access to this item has not been confirmed for this workspace yet.'
              : 'You no longer have permission to open this item.',
          );
          return;
        }
      }
      const r = routeForTarget(target, scope.workspaceId);
      // targetRoutes.test.ts checks every (tab, screen) pair against the registered stacks.
      (rootNavigation.navigate as (name: 'Tenant', params: object) => void)('Tenant', {
        screen: r.tab,
        params: r.params != null ? { screen: r.screen, params: r.params } : { screen: r.screen },
      });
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
        rootNavigation.navigate('TenantAccount', { screen: 'ReceivedInvitations' });
        return;
      }
      const target = parseDeepLink(url);
      if (target == null) {
        Alert.alert(
          'Unsupported link',
          'This link could not be opened or is not a recognized Intellix.Bot destination.',
        );
        return;
      }
      route(target);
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

  // Recover cleanly if a module/capability/organization answer revokes the focused destination mid-session.
  useEffect(() => {
    const nav = rootNavigation as unknown as {
      getState?: () => Parameters<typeof needsNavigationRecovery>[0];
      navigate?: (name: 'Tenant', params: object) => void;
    };
    const state = nav.getState?.();
    if (state != null && needsNavigationRecovery(state, scope, answers)) {
      nav.navigate?.('Tenant', { screen: 'WorkspaceTab', params: { screen: 'WorkspaceHome' } });
    }
  }, [rootNavigation, scope, answers, tabs]);

  return (
    <Tabs.Navigator
      screenOptions={({ route }) => {
        const def = TENANT_TABS.find(t => t.name === route.name);
        return {
          headerShown: false,
          tabBarActiveTintColor: tokens.textPrimary,
          tabBarInactiveTintColor: tokens.textSecondary,
          tabBarHideOnKeyboard: true,
          // Always stacked (icon over label): side-by-side labels crowd tablet and web widths.
          tabBarLabelPosition: 'below-icon',
          tabBarStyle: {
            display: tabs.length <= 1 ? 'none' : 'flex',
            backgroundColor: tokens.surface,
            borderTopColor: tokens.hairline,
            borderTopWidth: StyleSheet.hairlineWidth,
            height: TAB_BAR_HEIGHT + insets.bottom,
            paddingTop: 6,
            paddingBottom: insets.bottom,
            elevation: 0,
            shadowOpacity: 0,
          },
          tabBarItemStyle: { paddingVertical: 0 },
          tabBarLabelStyle: { ...fontFaces.sansMedium, fontSize: typographyScale.caption.fontSize, lineHeight: 14, marginTop: 2 },
          ...(def != null ? { tabBarIcon: tabIconRenderer(def.glyph) } : {}),
        };
      }}
    >
      {tabs.map(t => (
        <Tabs.Screen key={t.name} name={t.name} component={t.component} options={
          t.name === 'ApprovalsTab' && awaiting > 0
            ? { title: t.title, tabBarBadge: awaiting > 99 ? '99+' : awaiting, tabBarAccessibilityLabel: `${t.title}, ${awaiting} awaiting your decision`, tabBarBadgeStyle: { backgroundColor: tokens.dangerFill, color: tokens.textOnBrand, fontSize: typographyScale.caption.fontSize, ...fontFaces.sansMedium } }
            : { title: t.title, tabBarAccessibilityLabel: t.title }
        } />
      ))}
    </Tabs.Navigator>
  );
}
