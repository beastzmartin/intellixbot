/**
 * Where each deep-link / notification / search target opens (DEC-336 tab layout:
 * Home, Tasks, Approvals, Projects, More). Pure, so tests can check that every
 * `DeepLinkTarget` kind resolves to a registered tab + screen.
 *
 * The router in TenantNavigator still checks `isDeepLinkInScope` (no cross-workspace
 * opens) and the capability below before navigating.
 */

import type {CapabilityId} from '../access/capabilities';
import type {DeepLinkTarget} from '../infrastructure/deep-linking';

import type {TenantTabParamList} from './types';

export interface TargetRoute {
  readonly tab: keyof TenantTabParamList;
  readonly screen: string;
  readonly params?: Readonly<Record<string, unknown>>;
}

export function requiredCapabilitiesForTarget(target: DeepLinkTarget): ReadonlyArray<CapabilityId> {
  switch (target.kind) {
    case 'directory':
      if (target.segment === 'people') {return ['directory.people'];}
      if (target.segment === 'departments') {return ['directory.departments'];}
      if (target.segment === 'teams') {return ['directory.teams'];}
      return ['directory.people', 'directory.departments', 'directory.teams'];
    case 'attendance_home':
      if (target.tab === 'field') {return ['attendance.field'];}
      if (target.tab === 'approvals') {return ['attendance.ops'];}
      if (target.tab === 'team' || target.tab === 'crew') {return ['attendance.team'];}
      return ['attendance.view'];
    case 'leave_home':
      if (target.tab === 'approvals') {return ['leave.decide'];}
      if (target.tab === 'reject') {return ['leave.reject'];}
      if (target.tab === 'comp_off' || target.tab === 'conflicts') {return ['hrms.leave'];}
      return ['leave.view'];
    default: {
      const single = requiredCapabilityForTarget(target);
      return single != null ? [single] : [];
    }
  }
}

export function requiredCapabilityForTarget(target: DeepLinkTarget): CapabilityId | null {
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
    case 'ideas_home':
    case 'idea':
      return 'ideas.read';
    case 'projects_home':
    case 'project':
      return 'projects.read';
    case 'analytics_home':
      return 'analytics.personal';
    case 'workload_home':
      return 'workload.read';
    case 'attendance_home':
      if (target.tab === 'field') {return 'attendance.field';}
      if (target.tab === 'approvals') {return 'attendance.ops';}
      return target.tab === 'team' || target.tab === 'crew' ? 'attendance.team' : 'attendance.view';
    case 'leave_home':
      if (target.tab === 'approvals') {return 'leave.decide';}
      if (target.tab === 'reject') {return 'leave.reject';}
      if (target.tab === 'comp_off' || target.tab === 'conflicts') {return 'hrms.leave';}
      return 'leave.view';
    case 'hrms_home':
      return target.tab === 'shifts'
        ? 'hrms.shifts'
        : target.tab === 'leave'
          ? 'hrms.leave'
          : target.tab === 'policies'
            ? 'hrms.policies'
            : target.tab === 'payslips'
              ? 'hrms.payslipsSelf'
              : target.tab === 'manager_hub'
                ? 'hrms.managerHub'
                : target.tab === 'self_service'
                  ? 'hrms.selfService'
                  : 'hrms.view';
    case 'hrms_directory':
    case 'hrms_employee':
      return 'hrms.directory';
    case 'my_workplace': {
      switch (target.section) {
        case 'profile':
          return 'workplace.profile';
        case 'attendance':
          return 'workplace.attendance';
        case 'shifts':
          return 'workplace.shifts';
        case 'leave':
          return 'workplace.leave';
        case 'holidays':
          return 'workplace.holidays';
        case 'payslips':
          return 'workplace.payslips';
        case 'expenses':
          return 'workplace.expenses';
        case 'assets':
          return 'workplace.assets';
        case 'documents':
          return 'workplace.documents';
        case 'policies':
          return 'workplace.policies';
        case 'helpdesk':
          return 'workplace.helpdesk';
        case 'grievances':
          return 'workplace.grievances';
        case 'onboarding':
          return 'workplace.onboarding';
        case 'training':
          return 'workplace.training';
        case 'requests':
          return 'workplace.requests';
        case 'reports':
          return 'workplace.reports';
        default:
          return 'workplace.home';
      }
    }
    case 'directory':
      return target.segment === 'departments'
        ? 'directory.departments'
        : target.segment === 'teams'
          ? 'directory.teams'
          : 'directory.people';
    case 'directory_person':
      return 'directory.people';
    case 'search':
      return 'search.read';
    case 'dashboard':
      return 'dashboard.read';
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
}

const HRMS_SCREENS = {
  shifts: 'HrmsShifts',
  leave: 'HrmsLeave',
  policies: 'HrmsPolicies',
  payslips: 'HrmsPayslips',
  self_service: 'HrmsSelfService',
  manager_hub: 'HrmsManagerHub',
} as const;

/** `workspaceId` is the confirmed scope's id; a target without its own id opens there. */
export function routeForTarget(target: DeepLinkTarget, workspaceId: string): TargetRoute {
  const ws = target.workspaceId ?? workspaceId;
  const home = (screen: string, params?: Record<string, unknown>): TargetRoute =>
    params != null ? {tab: 'WorkspaceTab', screen, params} : {tab: 'WorkspaceTab', screen};
  switch (target.kind) {
    case 'approvals_home':
      return {tab: 'ApprovalsTab', screen: 'ApprovalsInbox'};
    case 'approval':
      return {tab: 'ApprovalsTab', screen: 'ApprovalDetail', params: {approvalId: target.approvalId, workspaceId: ws}};
    case 'task':
      return {
        tab: 'TasksTab',
        screen: 'TaskDetail',
        params: {taskId: target.taskId, workspaceId: ws, ...(target.tab != null ? {tab: target.tab} : {})},
      };
    case 'checklist_reviews':
      return {tab: 'TasksTab', screen: 'ChecklistReview'};
    case 'ai_tasks':
      // AI task creation lives in the New task sheet
      return {tab: 'TasksTab', screen: 'TasksHome', params: {compose: true}};
    // Ideas moved from its own tab into More (DEC-336).
    case 'ideas_home':
      return {tab: 'MoreTab', screen: 'IdeasHome'};
    case 'idea':
      return {tab: 'MoreTab', screen: 'IdeaDetail', params: {ideaId: target.ideaId, workspaceId: ws}};
    // Projects is a tab of its own (DEC-336).
    case 'projects_home':
      return {tab: 'ProjectsTab', screen: 'ProjectsHome'};
    case 'project':
      return {
        tab: 'ProjectsTab',
        screen: 'ProjectDetail',
        params: {projectId: target.projectId, workspaceId: ws, ...(target.tab != null ? {tab: target.tab} : {})},
      };
    case 'ai_home':
      return home('AiAssistant');
    case 'analytics_home':
      return home('Analytics');
    case 'workload_home':
      return home('Workload');
    case 'attendance_home':
      if (target.tab === 'history' || target.tab === 'calendar') {
        return home('AttendanceHistory', {initialTab: 'CALENDAR'});
      }
      if (target.tab === 'policy') {
        return home('AttendancePolicy');
      }
      if (target.tab === 'requests') {
        return home('AttendanceRequests');
      }
      if (target.tab === 'team' || target.tab === 'approvals' || target.tab === 'crew' || target.tab === 'field') {
        const initialTab = target.tab === 'approvals' ? 'OPS' : target.tab === 'crew' ? 'CREW' : target.tab === 'field' ? 'FIELD' : 'DAILY';
        return home('TeamAttendance', {initialTab});
      }
      return home('Attendance');
    case 'leave_home':
      return home(
        target.tab === 'approvals' || target.tab === 'reject'
          ? 'LeaveApprovals'
          : target.tab === 'comp_off' || target.tab === 'conflicts'
            ? 'HrmsLeave'
            : 'Leave',
      );
    case 'hrms_home':
      return home(target.tab != null ? HRMS_SCREENS[target.tab] : 'HrmsHome');
    case 'hrms_directory':
      return home('HrmsDirectory');
    case 'hrms_employee':
      return home('HrmsEmployeeProfile', {
        employeeId: target.employeeId,
        workspaceId: ws,
        name: target.name ?? 'Employee profile',
      });
    case 'my_workplace':
      return home('MyWorkplace', {
        workspaceId: ws,
        ...(target.section != null ? {section: target.section} : {}),
      });
    case 'directory':
      return {
        tab: 'MoreTab',
        screen: 'DirectoryHome',
        ...(target.segment != null ? {params: {segment: target.segment}} : {}),
      };
    case 'directory_person':
      return {
        tab: 'MoreTab',
        screen: 'PersonDetail',
        params: {memberId: target.memberId, workspaceId: ws, name: target.name ?? 'Person profile'},
      };
    case 'tracking_self':
      return home('MyTracking');
    case 'tracking_team':
      return home('TeamLocation');
    case 'notifications':
      return home('Inbox');
    case 'search':
      return home('Search', target.q != null ? {q: target.q} : undefined);
    case 'my_work':
      return home('MyWork');
    case 'dashboard':
      return home('Dashboard');
    case 'activity':
      return home('ActivityFeed');
    case 'reports_home':
      return home('Reports');
    case 'report':
      return home('ReportDetail', {reportId: target.reportId, workspaceId: ws});
  }
}
