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

import type {DraftWarning, TaskDraft} from '../features/ai/types';

/** AI drafts handed from the New task sheet to the review screen, so they are not drafted twice. */
export type AiReviewPrefillParams = {instruction: string; drafts: TaskDraft[]; warnings: DraftWarning[]; aiRequestId?: string | undefined};

/** Task detail route params. `tab` opens Comments / Files / Activity directly (repo unit 10 links). */
export type TaskDetailParams = {taskId: string; workspaceId: string; tab?: 'details' | 'comments' | 'files' | 'activity'};

export type TasksStackParamList = {
  /** `compose`: open the New task sheet (where AI lives) on arrival; used by the old "Create with AI" links. */
  TasksHome: {compose?: boolean | undefined} | undefined;
  TaskInbox: undefined;
  TaskArchive: undefined;
  TaskTrash: undefined;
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
        prefill?: AiReviewPrefillParams;
      }
    | undefined;
};

export type ApprovalsStackParamList = {
  ApprovalsInbox: undefined;
  ApprovalDetail: {approvalId: string; workspaceId: string};
  TaskDetail: TaskDetailParams;
};

export type IdeasStackParamList = {
  /** `compose`: open New idea on arrival (Quick create). */
  IdeasHome: {compose?: boolean | undefined} | undefined;
  IdeaDetail: {ideaId: string; workspaceId: string};
  IdeaConvert: {ideaId: string; workspaceId: string};
  AiTaskCreator:
    | {
        ideaId?: string;
        initialInstruction?: string;
        projectId?: string;
        confirmShare?: boolean;
        prefill?: AiReviewPrefillParams;
      }
    | undefined;
  TaskDetail: TaskDetailParams;
};

/**
 * Module screens shared by the Home and More stacks (DEC-336). Registered once per stack from the
 * same list in TenantNavigator, so a destination opened from Home or from More keeps that tab active.
 */
export type ModuleStackParamList = {
  Invitations: {initialTab?: 'received' | 'sent'} | undefined;
  InviteCreate: undefined;
  AiAssistant: undefined;
  AiAsk: undefined;
  AiTaskCreator:
    | {
        ideaId?: string;
        initialInstruction?: string;
        projectId?: string;
        confirmShare?: boolean;
        prefill?: AiReviewPrefillParams;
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
  // My Workplace (Employee Self-Service)
  MyWorkplace: {section?: string | undefined; workspaceId?: string | undefined} | undefined;
};

export type WorkspaceStackParamList = {WorkspaceHome: undefined} & ModuleStackParamList;

/** Projects tab (DEC-336): list → detail, tasks open inside the tab. */
export type ProjectsStackParamList = {
  /** `compose`: open New project on arrival (Quick create). */
  ProjectsHome: {compose?: boolean | undefined} | undefined;
  ProjectDetail: ModuleStackParamList['ProjectDetail'];
  TaskDetail: TaskDetailParams;
};

/**
 * More tab (DEC-336): the hub, the destinations that used to be tabs (Ideas, Directory), workspace
 * administration, and every shared module screen.
 */
export type MoreStackParamList = ModuleStackParamList & {
  MoreHub: undefined;
  /** `compose`: open New idea on arrival (Quick create). */
  IdeasHome: {compose?: boolean | undefined} | undefined;
  IdeaDetail: IdeasStackParamList['IdeaDetail'];
  IdeaConvert: IdeasStackParamList['IdeaConvert'];
  /** `segment` opens a tab directly (More → Departments opens 'departments'). */
  DirectoryHome: {segment?: 'people' | 'departments' | 'teams' | undefined} | undefined;
  PersonDetail: DirectoryStackParamList['PersonDetail'];
  DepartmentDetail: DirectoryStackParamList['DepartmentDetail'];
  TeamDetail: DirectoryStackParamList['TeamDetail'];
  AddPeople: undefined;
  OrgChart: undefined;
  OrganizationInvitations: undefined;
  OrganizationHub: undefined;
  Automations: undefined;
  ApprovalReports: undefined;
  WorkspaceRoles: undefined;
  WorkspaceModules: undefined;
  AttendanceSettingsSummary: undefined;
  Billing: undefined;
  NotificationCommandCenter: undefined;
  NotificationDeliveries: {status?: string} | undefined;
  NotificationAnalytics: undefined;
  // Master Prompt 05 inventory
  InventoryScan: undefined;
  InventoryMyMaterials: undefined;
  InventoryMaterialRequest: {requestId: string; reference?: string | undefined};
  InventoryNewRequest: {itemId?: string | undefined; itemName?: string | undefined} | undefined;
  InventoryOfflineWork: undefined;
  InventoryStock: undefined;
  InventoryStockPost: {kind: 'receive' | 'issue' | 'adjust'; itemId?: string | undefined; itemName?: string | undefined};
  InventoryMovements: {itemId?: string | undefined} | undefined;
  IntegrationsHub: undefined;
};

export type DirectoryStackParamList = {
  /** `segment` opens a tab directly (More → Departments opens 'departments'). */
  DirectoryHome: {segment?: 'people' | 'departments' | 'teams' | undefined} | undefined;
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
  ProjectsTab: NavigatorScreenParams<ProjectsStackParamList> | undefined;
  MoreTab: NavigatorScreenParams<MoreStackParamList> | undefined;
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
  TenantAccount: NavigatorScreenParams<AccountStackParamList> | undefined;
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
