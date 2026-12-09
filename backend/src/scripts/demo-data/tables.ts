import { Prisma } from '@prisma/client';

/**
 * Rows the planner produces, typed by Prisma so a wrong column name fails to compile.
 * `WRITE_ORDER` is the insert order (parents before children); reset deletes in the reverse order.
 */
export interface Inputs {
  user: Prisma.UserCreateManyInput;
  department: Prisma.DepartmentCreateManyInput;
  hrmsLegalEntity: Prisma.HrmsLegalEntityCreateManyInput;
  hrmsBranch: Prisma.HrmsBranchCreateManyInput;
  hrmsJobGrade: Prisma.HrmsJobGradeCreateManyInput;
  hrmsDesignation: Prisma.HrmsDesignationCreateManyInput;
  hrmsEmployeeCategory: Prisma.HrmsEmployeeCategoryCreateManyInput;
  workspaceMembership: Prisma.WorkspaceMembershipCreateManyInput;
  employee: Prisma.EmployeeCreateManyInput;
  hrmsTeam: Prisma.HrmsTeamCreateManyInput;
  departmentMember: Prisma.DepartmentMemberCreateManyInput;
  moduleSeatAssignment: Prisma.ModuleSeatAssignmentCreateManyInput;
  workingCalendar: Prisma.WorkingCalendarCreateManyInput;
  hrmsShiftDefinition: Prisma.HrmsShiftDefinitionCreateManyInput;
  hrmsShiftDefinitionVersion: Prisma.HrmsShiftDefinitionVersionCreateManyInput;
  hrmsShiftAssignment: Prisma.HrmsShiftAssignmentCreateManyInput;
  hrmsHolidayCalendar: Prisma.HrmsHolidayCalendarCreateManyInput;
  hrmsHoliday: Prisma.HrmsHolidayCreateManyInput;
  workspaceLocation: Prisma.WorkspaceLocationCreateManyInput;
  leaveRequest: Prisma.LeaveRequestCreateManyInput;
  hrmsLeaveBalance: Prisma.HrmsLeaveBalanceCreateManyInput;
  hrmsLeaveLedger: Prisma.HrmsLeaveLedgerCreateManyInput;
  attendanceRecord: Prisma.AttendanceRecordCreateManyInput;
  label: Prisma.LabelCreateManyInput;
  client: Prisma.ClientCreateManyInput;
  project: Prisma.ProjectCreateManyInput;
  projectMember: Prisma.ProjectMemberCreateManyInput;
  projectDepartment: Prisma.ProjectDepartmentCreateManyInput;
  taskList: Prisma.TaskListCreateManyInput;
  milestone: Prisma.MilestoneCreateManyInput;
  task: Prisma.TaskCreateManyInput;
  taskAssignment: Prisma.TaskAssignmentCreateManyInput;
  taskLabel: Prisma.TaskLabelCreateManyInput;
  checklist: Prisma.ChecklistCreateManyInput;
  checklistItem: Prisma.ChecklistItemCreateManyInput;
  taskComment: Prisma.TaskCommentCreateManyInput;
  timeEntry: Prisma.TimeEntryCreateManyInput;
  taskActivity: Prisma.TaskActivityCreateManyInput;
  hrmsExpenseClaim: Prisma.HrmsExpenseClaimCreateManyInput;
  hrmsAsset: Prisma.HrmsAssetCreateManyInput;
  hrmsAssetAssignment: Prisma.HrmsAssetAssignmentCreateManyInput;
  hrmsHelpdeskTicket: Prisma.HrmsHelpdeskTicketCreateManyInput;
  hrmsJobOpening: Prisma.HrmsJobOpeningCreateManyInput;
  hrmsCandidate: Prisma.HrmsCandidateCreateManyInput;
  hrmsCandidateApplication: Prisma.HrmsCandidateApplicationCreateManyInput;
  hrmsPerformanceCycle: Prisma.HrmsPerformanceCycleCreateManyInput;
  hrmsEmployeeGoal: Prisma.HrmsEmployeeGoalCreateManyInput;
  hrmsSkill: Prisma.HrmsSkillCreateManyInput;
  hrmsEmployeeSkill: Prisma.HrmsEmployeeSkillCreateManyInput;
  hrmsTrainingProgram: Prisma.HrmsTrainingProgramCreateManyInput;
  hrmsTrainingEnrollment: Prisma.HrmsTrainingEnrollmentCreateManyInput;
  notification: Prisma.NotificationCreateManyInput;
  savedView: Prisma.SavedViewCreateManyInput;
  dashboard: Prisma.DashboardCreateManyInput;
  dashboardWidget: Prisma.DashboardWidgetCreateManyInput;
}

export type ModelName = keyof Inputs;

export const WRITE_ORDER: ModelName[] = [
  'user',
  'department',
  'hrmsLegalEntity',
  'hrmsBranch',
  'hrmsJobGrade',
  'hrmsDesignation',
  'hrmsEmployeeCategory',
  'workspaceMembership',
  'hrmsTeam',
  'employee',
  'departmentMember',
  'moduleSeatAssignment',
  'workingCalendar',
  'hrmsShiftDefinition',
  'hrmsShiftDefinitionVersion',
  'hrmsShiftAssignment',
  'hrmsHolidayCalendar',
  'hrmsHoliday',
  'workspaceLocation',
  'leaveRequest',
  'hrmsLeaveBalance',
  'hrmsLeaveLedger',
  'attendanceRecord',
  'label',
  'client',
  'project',
  'projectMember',
  'projectDepartment',
  'taskList',
  'milestone',
  'task',
  'taskAssignment',
  'taskLabel',
  'checklist',
  'checklistItem',
  'taskComment',
  'timeEntry',
  'taskActivity',
  'hrmsExpenseClaim',
  'hrmsAsset',
  'hrmsAssetAssignment',
  'hrmsHelpdeskTicket',
  'hrmsJobOpening',
  'hrmsCandidate',
  'hrmsCandidateApplication',
  'hrmsPerformanceCycle',
  'hrmsEmployeeGoal',
  'hrmsSkill',
  'hrmsEmployeeSkill',
  'hrmsTrainingProgram',
  'hrmsTrainingEnrollment',
  'notification',
  'savedView',
  'dashboard',
  'dashboardWidget',
];

/** An update applied after every insert, for rows that point at each other (a team and its lead). */
export interface Patch {
  model: 'hrmsTeam' | 'hrmsBranch';
  id: string;
  data: Record<string, string | null>;
}

export class TableSet {
  private readonly rows = new Map<ModelName, unknown[]>();
  readonly patches: Patch[] = [];

  patch(p: Patch): void {
    this.patches.push(p);
  }

  add<M extends ModelName>(model: M, row: Inputs[M]): Inputs[M] {
    let list = this.rows.get(model);
    if (!list) this.rows.set(model, (list = []));
    list.push(row);
    return row;
  }

  get<M extends ModelName>(model: M): Inputs[M][] {
    return (this.rows.get(model) as Inputs[M][]) || [];
  }

  count(model: ModelName): number {
    return this.rows.get(model)?.length || 0;
  }

  counts(): Record<string, number> {
    const out: Record<string, number> = {};
    for (const m of WRITE_ORDER) if (this.count(m)) out[m] = this.count(m);
    return out;
  }

  /** Frees a table after it was written (keeps memory flat on large runs). */
  release(model: ModelName): void {
    this.rows.delete(model);
  }
}
