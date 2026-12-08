/**
 * Navigation type maps.
 *
 * Root: session-driven screens (Parts 1–2) plus the Part 3 shell surfaces.
 * Tenant routes live under a keyed group (`${accountId}:${epoch}`), so a scope
 * change removes every tenant route and Back can never reach an earlier workspace.
 * Tenant detail routes carry the scope ids they were opened for; screens refuse
 * params that do not match the confirmed scope.
 */

import type {NavigatorScreenParams} from '@react-navigation/native';

/** Task detail route params. `tab` opens Comments / Files / Activity directly (repo unit 10 links). */
export type TaskDetailParams = {taskId: string; workspaceId: string; tab?: 'details' | 'comments' | 'files' | 'activity'};

export type TasksStackParamList = {
  TasksHome: undefined;
  // Repo unit 11
  ChecklistReview: undefined;
  TaskTemplates: undefined;
  // Repo unit 14
  SavedViews: undefined;
  ViewTasks: {viewId?: string; presetKey?: string; name: string};
  TaskDetail: TaskDetailParams;
  AiTaskCreator:
    | {
        ideaId?: string;
        initialInstruction?: string;
        projectId?: string;
        confirmShare?: boolean;
      }
    | undefined;
};

export type ApprovalsStackParamList = {
  ApprovalsInbox: undefined;
  ApprovalDetail: {approvalId: string; workspaceId: string};
  TaskDetail: TaskDetailParams;
};

export type IdeasStackParamList = {
  IdeasHome: undefined;
  IdeaDetail: {ideaId: string; workspaceId: string};
  IdeaConvert: {ideaId: string; workspaceId: string};
  AiTaskCreator:
    | {
        ideaId?: string;
        initialInstruction?: string;
        projectId?: string;
        confirmShare?: boolean;
      }
    | undefined;
  TaskDetail: TaskDetailParams;
};

export type WorkspaceStackParamList = {
  WorkspaceHome: undefined;
  Invitations: {initialTab?: 'received' | 'sent'} | undefined;
  InviteCreate: undefined;
  AutomationsHome: undefined;
  AutomationDetail: {automationId: string; workspaceId: string};
  AutomationSimulate: {automationId: string; workspaceId: string};
  AutomationExecutions: {automationId: string; workspaceId: string};
  AutomationEdit: {automationId?: string | undefined; workspaceId: string};
  AutomationRun: {runId: string; workspaceId: string};
  AiAssistant: undefined;
  AiTaskCreator:
    | {
        ideaId?: string;
        initialInstruction?: string;
        projectId?: string;
        confirmShare?: boolean;
      }
    | undefined;
  // Part 9 — dashboard destinations (reached from the Workspace home "More" list)
  TaskDetail: TaskDetailParams;
  Analytics: undefined;
  // Repo unit 12 — projects
  Projects: undefined;
  ProjectDetail: {projectId: string; workspaceId: string; tab?: 'overview' | 'tasks' | 'milestones' | 'people' | 'files' | 'discussion' | 'activity'};
  Workload: undefined;
  WorkloadMember: {workspaceId: string; userId: string; name: string};
  Attendance: undefined;
  AttendanceHistory: {initialTab?: 'CALENDAR' | 'PUNCHES' | 'CORRECTIONS' | undefined; targetDate?: string | undefined} | undefined;
  AttendancePolicy: undefined;
  AttendanceRequests:
    | {initialType?: string | undefined; targetDate?: string | undefined; recordId?: string | undefined}
    | undefined;
  TeamAttendance: {initialTab?: 'DAILY' | 'MATRIX' | 'OPS' | 'CREW' | 'FIELD' | undefined} | undefined;
  HrmsShifts: {initialTab?: 'ROSTER' | 'REQUESTS' | 'OPEN_SHIFTS' | 'AVAILABILITY' | 'HOLIDAYS' | undefined} | undefined;
  MyTracking: undefined;
  TeamLocation: undefined;
  Leave: undefined;
  LeaveApply: undefined;
  LeaveApprovals: undefined;
  Reports: undefined;
  ReportGenerate: {reportType?: string} | undefined;
  ReportDetail: {reportId: string; workspaceId: string};
  // Repo units 13–14
  Inbox: undefined;
  NotificationSettings: undefined;
  Search: {q?: string} | undefined;
  MyWork: undefined;
  Dashboard: undefined;
  ActivityFeed: undefined;
  // HRMS module
  HrmsHome: undefined;
  HrmsDirectory: undefined;
  HrmsEmployeeProfile: {workspaceId: string; employeeId: string; name: string};
  HrmsOrgChart: undefined;
  HrmsDocuments: undefined;
  HrmsLeave: undefined;
  HrmsPolicies: undefined;
  HrmsApprovals: undefined;
  HrmsPayslips: undefined;
  HrmsExpenses: undefined;
  HrmsOnboarding: undefined;
  HrmsPerformance: undefined;
  HrmsLearningAssets: undefined;
  HrmsHelpdesk: undefined;
  HrmsSelfService: undefined;
  HrmsManagerHub: undefined;
  HrmsAnalytics: undefined;
};

export type DirectoryStackParamList = {
  DirectoryHome: undefined;
  PersonDetail: {workspaceId: string; memberId: string; name: string};
  DepartmentDetail: {workspaceId: string; departmentId: string; name: string};
  TeamDetail: {organizationId: string; teamId: string; name: string};
  // Repo unit 16
  AddPeople: undefined;
  OrgChart: undefined;
  OrganizationInvitations: undefined;
};

export type AccountStackParamList = {
  AccountSecurity: undefined;
  ChangePassword: undefined;
  ReceivedInvitations: undefined;
  // Repo unit 15
  Profile: undefined;
  TwoFactor: undefined;
  SecurityEvents: undefined;
  // Account & Security Center
  Preferences: undefined;
  NotificationSettings: undefined;
  Identities: undefined;
  SignInMethods: undefined;
  Devices: undefined;
  Billing: undefined;
};

export type TenantTabParamList = {
  WorkspaceTab: NavigatorScreenParams<WorkspaceStackParamList> | undefined;
  TasksTab: NavigatorScreenParams<TasksStackParamList> | undefined;
  ApprovalsTab: NavigatorScreenParams<ApprovalsStackParamList> | undefined;
  IdeasTab: NavigatorScreenParams<IdeasStackParamList> | undefined;
  DirectoryTab: NavigatorScreenParams<DirectoryStackParamList> | undefined;
  AccountTab: NavigatorScreenParams<AccountStackParamList> | undefined;
};

export type RootStackParamList = {
  Bootstrap: undefined;
  Locked: undefined;
  Restoring: undefined;
  Offline: undefined;
  AuthFlow: undefined;
  PhoneGate: undefined;
  Onboarding: undefined;
  // Part 3 shell surfaces (no tenant content)
  ShellPending: undefined;
  ScopeError: undefined;
  ChooseWorkspace: undefined;
  NoWorkspace: undefined;
  // Account screens reachable without a confirmed workspace
  OutsideAccount: NavigatorScreenParams<AccountStackParamList> | undefined;
  // Tenant (keyed by scope)
  Tenant: NavigatorScreenParams<TenantTabParamList> | undefined;
  WorkspaceSwitcher: undefined;
};

/** Internal auth flow stack — not exposed to the root navigator. */
export type AuthStackParamList = {
  MethodPicker: undefined;
  PhoneInput: undefined;
  OtpVerify: undefined;
  EmailInput: undefined;
  Password: undefined;
  EmailOtpVerify: undefined;
  AccountLink: undefined;
  PreAuthPhoneGate: undefined;
  Mfa: undefined;
  /** Repo unit 15: registration, recovery, activation and invitation preview. */
  AccountFlow: undefined;
};

declare global {
  namespace ReactNavigation {
    interface RootParamList extends RootStackParamList {}
  }
}
