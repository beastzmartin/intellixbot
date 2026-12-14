import {evaluateCapability, type CapabilityId, type OrganizationAnswers} from '../access/capabilities';
import {isModuleAvailableForScope, type ConfirmedScope} from '../features/workspaces';

export interface RouteRef {
  readonly name: string;
  readonly params?: Readonly<Record<string, unknown>> | undefined;
}

/**
 * Authoritative screen/tab authorization requirements for active-session
 * navigation recovery when permissions, modules or org answers change.
 * Any route requiring one or more capabilities succeeds ONLY if at least
 * one listed capability evaluates strictly to `'allowed'`.
 */
const SCREEN_REQUIREMENTS: Readonly<Record<string, ReadonlyArray<CapabilityId>>> = {
  TasksTab: ['tasks.read'],
  ApprovalsTab: ['approvals.read'],
  ProjectsTab: ['projects.read'],
  TasksHome: ['tasks.read'],
  TaskInbox: ['tasks.inbox'],
  SavedViews: ['views.read'],
  TaskTemplates: ['templates.read'],
  ChecklistReview: ['checklist.reviewQueue'],
  TaskArchive: ['tasks.archiveView'],
  TaskTrash: ['tasks.trashView'],
  TaskDetail: ['tasks.read'],
  ApprovalsInbox: ['approvals.read'],
  ApprovalDetail: ['approvals.read'],
  ProjectsHome: ['projects.read'],
  Projects: ['projects.read'],
  ProjectDetail: ['projects.read'],
  IdeasHome: ['ideas.read'],
  IdeaDetail: ['ideas.read'],
  IdeaConvert: ['ideas.promote'],
  AiAssistant: ['ai.use', 'ai.read'],
  AiTaskCreator: ['ai.tasks'],
  Search: ['search.read'],
  ActivityFeed: ['activity.feed'],
  Dashboard: ['dashboard.read', 'dashboard.custom'],
  // Analytics opens on the Personal view (GET /me/analytics, no analytics.read needed); team/department views assert inside the screen.
  Analytics: ['analytics.personal', 'analytics.read'],
  Workload: ['workload.read'],
  WorkloadMember: ['workload.read'],
  Reports: ['reports.access'],
  ReportDetail: ['reports.access'],
  ReportGenerate: ['reports.create'],
  Attendance: ['attendance.view'],
  AttendanceHistory: ['attendance.view'],
  AttendancePolicy: ['attendance.view'],
  AttendanceRequests: ['attendance.view'],
  TeamAttendance: ['attendance.team', 'attendance.ops', 'attendance.field'],
  MyTracking: ['locationIntel.self'],
  TeamLocation: ['locationIntel.live'],
  Leave: ['leave.view'],
  LeaveApply: ['leave.create'],
  LeaveApprovals: ['leave.decide', 'leave.approve', 'leave.reject'],
  HrmsHome: ['hrms.view'],
  HrmsSelfService: ['hrms.selfService'],
  HrmsManagerHub: ['hrms.managerHub'],
  HrmsDirectory: ['hrms.directory'],
  HrmsEmployeeProfile: ['hrms.directory'],
  HrmsOrgChart: ['hrms.org'],
  HrmsDocuments: ['hrms.documents'],
  HrmsLeave: ['hrms.leave'],
  HrmsShifts: ['hrms.shifts'],
  HrmsPolicies: ['hrms.policies'],
  HrmsApprovals: ['hrms.leaveApprove', 'hrms.workforceApprove', 'hrms.expensesApprove'],
  HrmsPayslips: ['hrms.payslipsSelf'],
  HrmsExpenses: ['hrms.expensesApply', 'hrms.expensesApprove', 'hrms.payroll'],
  HrmsOnboarding: ['hrms.onboarding'],
  HrmsPerformance: ['hrms.performance'],
  HrmsLearningAssets: ['hrms.learning', 'hrms.assets'],
  HrmsHelpdesk: ['hrms.helpdesk', 'hrms.grievancesSubmit'],
  HrmsAnalytics: ['hrms.analytics'],
  MyWorkplace: ['workplace.home'],
  DirectoryHome: ['directory.people', 'directory.departments', 'directory.teams'],
  PersonDetail: ['directory.people'],
  DepartmentDetail: ['directory.departments'],
  TeamDetail: ['directory.teams'],
  AddPeople: ['people.add'],
  OrgChart: ['hierarchy.read'],
  OrganizationInvitations: ['invitations.organization'],
  WorkspaceRoles: ['roles.read'],
  WorkspaceModules: ['settings.workspace'],
  AttendanceSettingsSummary: ['attendance.manage'],
  Billing: ['billing.read'],
  NotificationCommandCenter: ['notifications.commandCenter'],
  InviteCreate: ['invitations.create'],
};

const ACCOUNT_ALLOWED_SCREENS = new Set([
  'WorkspaceHome',
  'MoreHub',
  'MyWork',
  'Inbox',
  'NotificationSettings',
  'Invitations',
  'AccountHome',
  'AccountSecurity',
  'Profile',
  'Devices',
  'Identities',
  'Preferences',
  'SecurityEvents',
  'SignInMethods',
  'TwoFactor',
  'ChangePassword',
  'ReceivedInvitations',
]);

export function requiredCapabilitiesForRoute(
  name: string,
  params?: Readonly<Record<string, unknown>>,
): ReadonlyArray<CapabilityId> | null {
  if (name === 'Analytics' && params == null) {
    // Analytics supports personal self-view in any workspace without analytics.read.
    return null;
  }
  if (name === 'DirectoryHome' && params?.segment != null) {
    if (params.segment === 'people') {return ['directory.people'];}
    if (params.segment === 'departments') {return ['directory.departments'];}
    if (params.segment === 'teams') {return ['directory.teams'];}
  }
  if (name === 'TeamAttendance' && params?.initialTab != null) {
    if (params.initialTab === 'FIELD') {return ['attendance.field'];}
    if (params.initialTab === 'OPS') {return ['attendance.ops'];}
    if (params.initialTab === 'DAILY' || params.initialTab === 'MATRIX' || params.initialTab === 'CREW') {
      return ['attendance.team'];
    }
  }
  if (name === 'MyWorkplace' && typeof params?.section === 'string') {
    const map: Record<string, CapabilityId> = {
      profile: 'workplace.profile',
      attendance: 'workplace.attendance',
      shifts: 'workplace.shifts',
      leave: 'workplace.leave',
      holidays: 'workplace.holidays',
      payslips: 'workplace.payslips',
      expenses: 'workplace.expenses',
      assets: 'workplace.assets',
      documents: 'workplace.documents',
      policies: 'workplace.policies',
      helpdesk: 'workplace.helpdesk',
      grievances: 'workplace.grievances',
      onboarding: 'workplace.onboarding',
      training: 'workplace.training',
      requests: 'workplace.requests',
      reports: 'workplace.reports',
    };
    const cap = map[params.section];
    if (cap != null) {
      return [cap];
    }
  }
  return SCREEN_REQUIREMENTS[name] ?? null;
}

export function isRouteAuthorized(
  route: RouteRef,
  scope: ConfirmedScope,
  answers: OrganizationAnswers,
): boolean {
  if (route.params != null) {
    const paramWs = route.params.workspaceId;
    if (typeof paramWs === 'string' && paramWs !== scope.workspaceId) {
      return false;
    }
    const paramOrg = route.params.organizationId;
    if (typeof paramOrg === 'string' && paramOrg !== scope.organizationId) {
      return false;
    }
  }
  if (route.name === 'Analytics') {
    return (
      evaluateCapability('analytics.personal', scope, answers) === 'allowed' ||
      evaluateCapability('analytics.read', scope, answers) === 'allowed'
    );
  }
  if (route.name === 'Invitations' && route.params?.initialTab === 'sent') {
    return evaluateCapability('invitations.sent', scope, answers) === 'allowed';
  }
  if (route.name === 'TeamAttendance' && route.params?.initialTab === 'FIELD') {
    return evaluateCapability('attendance.field', scope, answers) === 'allowed';
  }
  if (route.name.startsWith('Hrms') && !isModuleAvailableForScope('hrms', scope)) {
    return false;
  }
  if (
    (route.name.startsWith('Attendance') || route.name === 'TeamAttendance' || route.name.startsWith('Leave')) &&
    scope.isPersonal
  ) {
    return false;
  }
  if (ACCOUNT_ALLOWED_SCREENS.has(route.name)) {
    return true;
  }
  const reqs = requiredCapabilitiesForRoute(route.name, route.params);
  if (reqs == null) {
    return true;
  }
  return reqs.some(cap => evaluateCapability(cap, scope, answers) === 'allowed');
}

interface NavStateLike {
  index?: number | undefined;
  routes?: ReadonlyArray<{
    name: string;
    params?: Readonly<Record<string, unknown>> | undefined;
    state?: NavStateLike | undefined;
  }> | undefined;
}

/** Walks React Navigation state down to the currently focused leaf route. */
export function extractActiveRouteChain(state: NavStateLike | undefined): RouteRef[] {
  const chain: RouteRef[] = [];
  let cursor = state;
  while (cursor?.routes != null && cursor.routes.length > 0) {
    const idx = typeof cursor.index === 'number' && cursor.index >= 0 && cursor.index < cursor.routes.length ? cursor.index : 0;
    const node = cursor.routes[idx];
    if (node == null) {
      break;
    }
    chain.push({name: node.name, params: node.params});
    cursor = node.state;
  }
  return chain;
}

/** True when any active tab or focused screen in the chain is no longer authorized. */
export function needsNavigationRecovery(
  state: NavStateLike | undefined,
  scope: ConfirmedScope,
  answers: OrganizationAnswers,
): boolean {
  const chain = extractActiveRouteChain(state);
  return chain.some(r => !isRouteAuthorized(r, scope, answers));
}
