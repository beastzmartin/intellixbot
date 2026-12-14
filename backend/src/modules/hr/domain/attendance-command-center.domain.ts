import { UserWorkspaceSecurityContext } from '../../rbac/services/authorization.service';
import { PermissionKey, PermissionScope } from '../../rbac/constants/permissions.constant';
import {
  dateKeyToUtcDate,
  eachDateKey,
  formatDateKeyInTz,
  getIsoWeekdayForKey,
  localDateTimeInTzToUtc,
  parseHhMmMinutes,
  resolveTimeZone,
} from '../../hrms/domain/workforce-calculator';

export function parseDateKeyUtc(dateKey: string): Date {
  return dateKeyToUtcDate(dateKey);
}

export function addDaysToDateKey(dateKey: string, deltaDays: number): string {
  const dt = dateKeyToUtcDate(dateKey);
  dt.setUTCDate(dt.getUTCDate() + deltaDays);
  return dt.toISOString().slice(0, 10);
}
import { expandRotationPattern } from '../../hrms/domain/scheduling-engine.domain';
import {
  deriveAttendanceLiveState,
  resolveAssignedShiftAssignment,
} from './attendance-calculator';

export type AttendanceExperienceMode =
  | 'EXECUTIVE'
  | 'HR_ADMIN'
  | 'DEPARTMENT_MANAGER'
  | 'REPORTING_MANAGER'
  | 'EMPLOYEE';

export interface AttendanceCommandCapabilities {
  experienceMode: AttendanceExperienceMode;
  canViewTeamOrOrgMetrics: boolean;
  canViewLiveBoard: boolean;
  canViewActivityFeed: boolean;
  canViewExceptionInbox: boolean;
  canViewOrgBreakdown: boolean;
  canViewAnalyticsCharts: boolean;
  canViewRecordsTable: boolean;
  canApproveAttendance: boolean;
  canResolveDiscrepancy: boolean;
  canDecideVerification: boolean;
  canDecideCorrection: boolean;
  canManualEntry: boolean;
  canBulkCorrect: boolean;
  canExportAttendance: boolean;
  canManageSettings: boolean;
  canManageDevices: boolean;
  canManagePolicies: boolean;
  canManageShifts: boolean;
  canViewPayrollReadiness: boolean;
  canCustomizeDashboard: boolean;
  isSelfServiceOnly: boolean;
  canManageEvidence: boolean;
  canViewEvidence: boolean;
  canManageField: boolean;
  hasWorkspaceScope: boolean;
}

export interface CommandCenterFilterInput {
  period?: string;
  startDate?: string;
  endDate?: string;
  date?: string;
  branchId?: string;
  locationId?: string;
  departmentId?: string;
  teamId?: string;
  employeeId?: string;
  managerId?: string;
  employmentType?: string;
  shiftId?: string;
  policyId?: string;
  workMode?: string;
  status?: string;
  verificationMethod?: string;
  verificationStatus?: string;
  captureSource?: string;
  search?: string;
}

export interface NormalizedEmployeeContext {
  id: string;
  userId: string | null;
  employeeCode: string | null;
  fullName: string;
  firstName?: string | null;
  lastName?: string | null;
  avatarUrl?: string | null;
  designation?: string | null;
  employmentType: string;
  workMode?: string | null;
  workLocation?: string | null;
  status: string;
  joiningDate?: Date | string | null;
  exitDate?: Date | string | null;
  departmentId?: string | null;
  departmentName?: string | null;
  branchId?: string | null;
  branchName?: string | null;
  teamId?: string | null;
  teamName?: string | null;
  primaryManagerEmployeeId?: string | null;
  reportingManagerId?: string | null;
  managerName?: string | null;
}

export interface LiveWorkforceRow {
  employeeId: string;
  userId: string | null;
  employeeCode: string | null;
  fullName: string;
  avatarUrl: string | null;
  designation: string | null;
  employmentType: string;
  departmentId: string | null;
  departmentName: string | null;
  branchId: string | null;
  branchName: string | null;
  teamId: string | null;
  teamName: string | null;
  managerName: string | null;
  assignedShift: {
    id: string | null;
    name: string;
    shiftType: string;
    startTime: string;
    endTime: string;
    isOvernight: boolean;
  };
  scheduledToWork: boolean;
  liveState:
    | 'WORKING'
    | 'ON_BREAK'
    | 'CHECKED_OUT'
    | 'PENDING_VERIFICATION'
    | 'MISSING_PUNCH'
    | 'PENDING_OFFLINE_SYNC'
    | 'AWAITING_SHIFT'
    | 'NOT_CHECKED_IN'
    | 'ON_LEAVE'
    | 'ABSENT'
    | 'NOT_SCHEDULED';
  mutuallyExclusiveStatus:
    | 'PRESENT_ON_TIME'
    | 'LATE_PRESENT'
    | 'HALF_DAY'
    | 'ABSENT'
    | 'APPROVED_LEAVE'
    | 'NOT_YET_CHECKED_IN'
    | 'NOT_SCHEDULED';
  dailyStatus: string;
  recordId: string | null;
  firstCheckInAt: string | null;
  latestCheckOutAt: string | null;
  latestPunchAt: string | null;
  activeSessionId: string | null;
  activeSessionType: string | null;
  activeSessionStartedAt: string | null;
  activeSessionDurationMinutes: number;
  breakDurationMinutes: number;
  paidBreakMinutes: number;
  unpaidBreakMinutes: number;
  totalWorkMinutes: number;
  liveWorkMinutes: number;
  expectedWorkMinutes: number;
  rawOvertimeMinutes: number;
  approvedOvertimeMinutes: number;
  undertimeMinutes: number;
  lateMinutes: number;
  earlyLeaveMinutes: number;
  shiftCompletionPct: number | null;
  workMode: string;
  isOnDuty: boolean;
  verificationStatus: string;
  riskLevel: string;
  riskScore: number;
  openExceptionCount: number;
  latestCaptureMethod: string | null;
  latestCaptureSource: string | null;
  geofenceStatus: string | null;
  locationName: string | null;
  activeLocationName?: string | null;
  fieldAvailabilityState?: string | null;
  fieldWorkMinutes?: number;
  travelMinutes?: number;
  officeMinutes?: number;
  policyId: string | null;
  policyName: string | null;
  offlinePendingCount: number;
  serverTimestamp: string;
}

export interface CommandCenterMetricsSummary {
  totalActiveEmployees: number;
  scheduledWorkforce: number;
  presentEmployees: number;
  presentOnTime: number;
  currentlyWorking: number;
  employeesOnBreak: number;
  checkedOutEmployees: number;
  notYetCheckedIn: number;
  awaitingShiftStart: number;
  notScheduled: number;
  lateArrivals: number;
  earlyDepartures: number;
  absentEmployees: number;
  halfDayAttendance: number;
  approvedLeave: number;
  remoteAndWfhEmployees: number;
  fieldEmployees: number;
  onDutyEmployees: number;
  missingPunches: number;
  pendingOfflineSync: number;
  pendingVerification: number;
  attendanceExceptions: number;
  pendingCorrectionsAndApprovals: number;
  totalExpectedWorkingMinutes: number;
  totalExpectedWorkingHours: number;
  totalActualWorkingMinutes: number;
  totalActualWorkingHours: number;
  approvedOvertimeMinutes: number;
  approvedOvertimeHours: number;
  rawOvertimeMinutes: number;
  rawOvertimeHours: number;
  undertimeMinutes: number;
  undertimeHours: number;
  attendanceRate: number | null;
  attendanceRateDenominator: number;
  scheduleAdherence: number | null;
  scheduleAdherenceDenominator: number;
  dateKey: string;
  timezone: string;
  serverTimestamp: string;
  metricSemantics: Record<
    string,
    { label: string; category: 'MUTUALLY_EXCLUSIVE' | 'LIVE_STATE' | 'OVERLAPPING_INDICATOR' | 'HOURS' | 'RATE'; definition: string }
  >;
}

const EXCLUDED_EMP_STATUSES = new Set(['RESIGNED', 'TERMINATED', 'DEACTIVATED']);

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

export function resolveAttendanceExperienceMode(
  secCtx: UserWorkspaceSecurityContext,
): AttendanceCommandCapabilities {
  const permSet = new Set(secCtx.effectivePermissions || []);
  const modSet = new Set((secCtx.enabledModules || []).map((m) => m.toLowerCase()));
  const hasPerm = (p: string) => secCtx.isOwner || permSet.has(p);
  const hasAny = (list: string[]) => secCtx.isOwner || list.some((p) => permSet.has(p));
  const hasMod = (m: string) =>
    modSet.has(m.toLowerCase()) && (!secCtx.memberModuleAccess || secCtx.memberModuleAccess[m] !== false);

  const attScope = (secCtx.permissionScopes?.[PermissionKey.ATTENDANCE_VIEW] || (secCtx.isOwner ? 'ALL' : 'OWN')).toUpperCase();
  const manageScope = (secCtx.permissionScopes?.[PermissionKey.ATTENDANCE_MANAGE] || (secCtx.isOwner ? 'ALL' : 'NO_ACCESS')).toUpperCase();

  const canTeamScope = secCtx.isOwner || ['ALL', 'DEPARTMENT', 'TEAM', 'REPORTING'].includes(attScope);
  const canManageAll = secCtx.isOwner || (hasPerm(PermissionKey.ATTENDANCE_MANAGE) && manageScope === 'ALL');

  let experienceMode: AttendanceExperienceMode = 'EMPLOYEE';
  if (
    secCtx.isOwner ||
    (canManageAll && hasAny([PermissionKey.ANALYTICS_READ, PermissionKey.HRMS_ANALYTICS_VIEW, PermissionKey.WORKSPACE_ROLES_UPDATE]))
  ) {
    experienceMode = 'EXECUTIVE';
  } else if (hasPerm(PermissionKey.ATTENDANCE_MANAGE) || (attScope === 'ALL' && hasAny([PermissionKey.ATTENDANCE_APPROVE, PermissionKey.ATTENDANCE_EDIT, PermissionKey.LEAVE_APPROVE]))) {
    experienceMode = 'HR_ADMIN';
  } else if (
    canTeamScope &&
    ((secCtx.managedDepartmentIds?.length || 0) > 0 ||
      attScope === 'DEPARTMENT' ||
      hasPerm(PermissionKey.DEPARTMENT_VIEW_REPORTS))
  ) {
    experienceMode = 'DEPARTMENT_MANAGER';
  } else if (
    canTeamScope &&
    ((secCtx.managedTeamScope?.length || 0) > 0 ||
      hasAny([PermissionKey.ATTENDANCE_APPROVE, PermissionKey.ATTENDANCE_EDIT, PermissionKey.LEAVE_APPROVE, PermissionKey.HRMS_WORKFORCE_REQUEST_APPROVE]))
  ) {
    experienceMode = 'REPORTING_MANAGER';
  }

  const isSelfServiceOnly = experienceMode === 'EMPLOYEE';
  const canViewTeamOrOrgMetrics = !isSelfServiceOnly && hasPerm(PermissionKey.ATTENDANCE_VIEW);

  return {
    experienceMode,
    canViewTeamOrOrgMetrics,
    canViewLiveBoard: canViewTeamOrOrgMetrics,
    canViewActivityFeed: hasPerm(PermissionKey.ATTENDANCE_VIEW),
    canViewExceptionInbox:
      hasPerm(PermissionKey.ATTENDANCE_VIEW) &&
      (canViewTeamOrOrgMetrics || hasAny([PermissionKey.ATTENDANCE_CREATE, PermissionKey.ATTENDANCE_APPROVE])),
    canViewOrgBreakdown:
      canViewTeamOrOrgMetrics &&
      (experienceMode === 'EXECUTIVE' || experienceMode === 'HR_ADMIN' || experienceMode === 'DEPARTMENT_MANAGER'),
    canViewAnalyticsCharts: hasPerm(PermissionKey.ATTENDANCE_VIEW),
    canViewRecordsTable: hasPerm(PermissionKey.ATTENDANCE_VIEW),
    canApproveAttendance: hasPerm(PermissionKey.ATTENDANCE_APPROVE),
    canResolveDiscrepancy: hasPerm(PermissionKey.ATTENDANCE_APPROVE),
    canDecideVerification: hasAny([PermissionKey.ATTENDANCE_APPROVE, PermissionKey.ATTENDANCE_MANAGE]),
    canDecideCorrection: hasAny([PermissionKey.ATTENDANCE_APPROVE, PermissionKey.HRMS_WORKFORCE_REQUEST_APPROVE]),
    canManualEntry: hasPerm(PermissionKey.ATTENDANCE_EDIT),
    canBulkCorrect: hasAny([PermissionKey.ATTENDANCE_EDIT, PermissionKey.ATTENDANCE_APPROVE]),
    canExportAttendance: hasAny([PermissionKey.ATTENDANCE_EXPORT, PermissionKey.REPORTS_EXPORT, PermissionKey.REPORTS_EXPORT_CSV]),
    canManageSettings: hasAny([PermissionKey.ATTENDANCE_SETTINGS_MANAGE, PermissionKey.ATTENDANCE_MANAGE]),
    canManageDevices: hasAny([PermissionKey.ATTENDANCE_DEVICES_MANAGE, PermissionKey.ATTENDANCE_MANAGE]),
    canManageEvidence: hasAny([PermissionKey.ATTENDANCE_EVIDENCE_MANAGE, PermissionKey.ATTENDANCE_MANAGE]),
    canViewEvidence: hasAny([
      PermissionKey.ATTENDANCE_EVIDENCE_VIEW,
      PermissionKey.ATTENDANCE_EVIDENCE_MANAGE,
      PermissionKey.ATTENDANCE_MANAGE,
      PermissionKey.ATTENDANCE_APPROVE,
    ]),
    canManageField: hasAny([PermissionKey.ATTENDANCE_FIELD_MANAGE, PermissionKey.ATTENDANCE_MANAGE]),
    hasWorkspaceScope: secCtx.isOwner || attScope === 'ALL',
    canManagePolicies: hasAny([PermissionKey.ATTENDANCE_MANAGE, PermissionKey.HRMS_POLICIES_MANAGE, PermissionKey.HRMS_POLICIES_VIEW]),
    canManageShifts: hasMod('hrms') && hasAny([PermissionKey.HRMS_SHIFTS_MANAGE, PermissionKey.HRMS_SHIFTS_VIEW]),
    canViewPayrollReadiness:
      hasMod('hrms') &&
      hasAny([PermissionKey.HRMS_PAYROLL_VIEW, PermissionKey.HRMS_PAYROLL_PREPARE, PermissionKey.ATTENDANCE_MANAGE]),
    canCustomizeDashboard: hasPerm(PermissionKey.ATTENDANCE_VIEW) && !secCtx.guestAccess?.isGuest && secCtx.workspaceType !== 'PERSONAL',
    isSelfServiceOnly,
  };
}

export function isEmployeeEligibleOnDateKey(
  emp: { status?: string | null; joiningDate?: Date | string | null; exitDate?: Date | string | null; archivedAt?: Date | string | null },
  dateKey: string,
  timezone: string,
): boolean {
  if (emp.archivedAt) return false;
  if (EXCLUDED_EMP_STATUSES.has(String(emp.status || '').toUpperCase())) return false;
  if (emp.joiningDate) {
    const joinKey = formatDateKeyInTz(new Date(emp.joiningDate), timezone);
    if (dateKey < joinKey) return false;
  }
  if (emp.exitDate) {
    const exitKey = formatDateKeyInTz(new Date(emp.exitDate), timezone);
    if (dateKey > exitKey) return false;
  }
  return true;
}

function parseIntArraySafe(val: unknown, fallback: number[]): number[] {
  if (Array.isArray(val)) return val.map((n) => Number(n)).filter((n) => Number.isFinite(n));
  if (typeof val === 'string') {
    try {
      const parsed = JSON.parse(val);
      if (Array.isArray(parsed)) return parsed.map((n) => Number(n)).filter((n) => Number.isFinite(n));
    } catch {
      return fallback;
    }
  }
  return fallback;
}

export function resolveScheduleForEmployeeOnDate(params: {
  employee: {
    id: string;
    departmentId?: string | null;
    branchId?: string | null;
    teamId?: string | null;
    workLocation?: string | null;
  };
  dateKey: string;
  timezone: string;
  wsSettings: { workStartTime?: string | null; workEndTime?: string | null; workingDays?: unknown; weeklyHolidays?: unknown } | null;
  rosterEntry?: any | null;
  assignments: any[];
  defaultShift?: any | null;
  shiftById: Map<string, any>;
  holidays: Array<{ dateKey: string; branchId?: string | null; locationId?: string | null; isOptional?: boolean }>;
}): {
  shift: {
    id: string | null;
    name: string;
    shiftType: string;
    startTime: string;
    endTime: string;
    isOvernight: boolean;
    graceMinutes: number;
    expectedMinutes: number;
    weeklyOffDays: number[];
    paidBreakMinutes: number;
    breakMinutes: number;
  };
  scheduledToWork: boolean;
  isHoliday: boolean;
  isWeeklyOff: boolean;
  shiftStartUtc: Date;
  shiftEndUtc: Date;
} {
  const { employee, dateKey, timezone, wsSettings, rosterEntry, assignments, defaultShift, shiftById, holidays } = params;
  const publishedRoster = rosterEntry && rosterEntry.publishState === 'DRAFT' ? null : rosterEntry;

  const matchedAssignment = resolveAssignedShiftAssignment(
    assignments,
    employee,
    new Date(`${dateKey}T00:00:00.000Z`),
  );

  let rotationOff = false;
  let rotationShift: any = null;
  if (!publishedRoster?.shiftId && matchedAssignment?.rotationPattern?.isActive) {
    const rp = matchedAssignment.rotationPattern;
    const expanded = expandRotationPattern({
      pattern: {
        name: rp.name,
        code: rp.code,
        patternType: rp.patternType,
        cycleDays: rp.cycleDays,
        sequence: Array.isArray(rp.sequence) ? rp.sequence : [],
        effectiveFrom: rp.effectiveFrom,
        effectiveTo: rp.effectiveTo,
        defaultOffsetDays: rp.defaultOffsetDays,
      },
      fromKey: dateKey,
      toKey: dateKey,
      employeeOffsetDays: matchedAssignment.rotationOffsetDays || 0,
    });
    const slot = expanded[0];
    if (slot) {
      if (slot.isOff) rotationOff = true;
      else if (slot.shiftId) rotationShift = shiftById.get(slot.shiftId) || null;
    }
  }

  const pickedShift =
    (publishedRoster?.shift && !publishedRoster.shift.deletedAt ? publishedRoster.shift : null) ||
    rotationShift ||
    matchedAssignment?.shift ||
    defaultShift;

  const wsStart = wsSettings?.workStartTime || '09:00';
  const wsEnd = wsSettings?.workEndTime || '18:00';
  const wsWeeklyOffs = parseIntArraySafe(wsSettings?.weeklyHolidays, [6, 7]);
  const wsWorkingDays = parseIntArraySafe(wsSettings?.workingDays, []);

  const startTime = pickedShift?.startTime || wsStart;
  const endTime = pickedShift?.endTime || wsEnd;
  const startMins = parseHhMmMinutes(startTime || '09:00');
  const endMins = parseHhMmMinutes(endTime || '18:00');
  const isOvernight = Boolean(pickedShift?.isOvernight || pickedShift?.shiftType === 'OVERNIGHT' || endMins <= startMins);
  const breakMinutes = Number(pickedShift?.breakMinutes ?? 0);
  const paidBreakMinutes = Number(pickedShift?.paidBreakMinutes ?? 0);
  const graceMinutes = Number(pickedShift?.graceMinutes ?? 15);
  const spanMins = endMins <= startMins ? 24 * 60 - startMins + endMins : endMins - startMins;
  const defaultMinWork = Math.max(60, spanMins - Math.max(0, breakMinutes - paidBreakMinutes));
  const expectedMinutes = Number(pickedShift?.minWorkMinutes ?? defaultMinWork);

  const weeklyOffDays = pickedShift
    ? parseIntArraySafe(pickedShift.weeklyOffDays, wsWeeklyOffs)
    : wsWorkingDays.length > 0
      ? [1, 2, 3, 4, 5, 6, 7].filter((d) => !wsWorkingDays.includes(d))
      : wsWeeklyOffs;

  const isoWeekday = getIsoWeekdayForKey(dateKey);
  const rosterDayType = publishedRoster?.dayType ? String(publishedRoster.dayType).toUpperCase() : null;
  const matchingHoliday = holidays.find(
    (h) =>
      h.dateKey === dateKey &&
      !h.isOptional &&
      (!h.branchId || h.branchId === employee.branchId) &&
      (!(h as any).departmentId || (h as any).departmentId === employee.departmentId),
  );

  let isHoliday = Boolean(matchingHoliday);
  let isWeeklyOff = weeklyOffDays.includes(isoWeekday) || rotationOff;

  if (rosterDayType === 'HOLIDAY') {
    isHoliday = true;
    isWeeklyOff = false;
  } else if (rosterDayType === 'OFF' || rosterDayType === 'WEEKLY_OFF') {
    isWeeklyOff = true;
  } else if (rosterDayType === 'WORKING') {
    isHoliday = false;
    isWeeklyOff = false;
  }

  const scheduledToWork = !isHoliday && !isWeeklyOff;

  const shiftStartUtc = localDateTimeInTzToUtc(dateKey, startTime, timezone);
  const endDateKey = isOvernight ? addDaysToDateKey(dateKey, 1) : dateKey;
  const shiftEndUtc = localDateTimeInTzToUtc(endDateKey, endTime, timezone);

  return {
    shift: {
      id: pickedShift?.id || null,
      name: pickedShift?.name || 'Workspace Hours',
      shiftType: pickedShift?.shiftType || (isOvernight ? 'OVERNIGHT' : 'FIXED'),
      startTime,
      endTime,
      isOvernight,
      graceMinutes,
      expectedMinutes,
      weeklyOffDays,
      paidBreakMinutes,
      breakMinutes,
    },
    scheduledToWork,
    isHoliday,
    isWeeklyOff,
    shiftStartUtc,
    shiftEndUtc,
  };
}

export function buildLiveWorkforceAndMetrics(params: {
  employees: NormalizedEmployeeContext[];
  records: any[];
  openSessions: any[];
  approvedLeaves: any[];
  pendingReviews: any[];
  pendingCorrectionCount: number;
  offlinePendingByEmp: Map<string, number>;
  assignments: any[];
  rosterByEmpDate: Map<string, any>;
  shiftById: Map<string, any>;
  defaultShift: any | null;
  holidays: Array<{ dateKey: string; branchId?: string | null; isOptional?: boolean }>;
  wsSettings: any | null;
  policyByEmp: Map<string, { policyId: string | null; policyName: string | null }>;
  dateKey: string;
  timezone: string;
  now?: Date;
  filters?: CommandCenterFilterInput;
}): {
  rows: LiveWorkforceRow[];
  summary: CommandCenterMetricsSummary;
} {
  const now = params.now || new Date();
  const tz = resolveTimeZone(params.timezone);
  const { dateKey } = params;

  const recByEmp = new Map<string, any>();
  const recByUser = new Map<string, any>();
  for (const r of params.records || []) {
    if (r?.employeeId && !recByEmp.has(r.employeeId)) recByEmp.set(r.employeeId, r);
    if (r?.userId && !recByUser.has(r.userId)) recByUser.set(r.userId, r);
  }

  const openSessionsByEmp = new Map<string, any[]>();
  for (const s of params.openSessions || []) {
    if (!s?.employeeId) continue;
    const list = openSessionsByEmp.get(s.employeeId) || [];
    list.push(s);
    openSessionsByEmp.set(s.employeeId, list);
  }

  const leaveByEmp = new Set<string>();
  const leaveByUser = new Set<string>();
  for (const l of params.approvedLeaves || []) {
    if (l?.employeeId) leaveByEmp.add(l.employeeId);
    if (l?.userId) leaveByUser.add(l.userId);
  }

  const pendingReviewsByEmp = new Map<string, any[]>();
  for (const rv of params.pendingReviews || []) {
    if (!rv?.employeeId) continue;
    const list = pendingReviewsByEmp.get(rv.employeeId) || [];
    list.push(rv);
    pendingReviewsByEmp.set(rv.employeeId, list);
  }

  let scheduledWorkforce = 0;
  let presentEmployees = 0;
  let presentOnTime = 0;
  let currentlyWorking = 0;
  let employeesOnBreak = 0;
  let checkedOutEmployees = 0;
  let notYetCheckedIn = 0;
  let awaitingShiftStart = 0;
  let notScheduled = 0;
  let lateArrivals = 0;
  let earlyDepartures = 0;
  let absentEmployees = 0;
  let halfDayAttendance = 0;
  let approvedLeave = 0;
  let remoteAndWfhEmployees = 0;
  let fieldEmployees = 0;
  let onDutyEmployees = 0;
  let missingPunches = 0;
  let pendingOfflineSync = 0;
  let pendingVerification = 0;
  let attendanceExceptions = 0;
  let totalExpectedWorkingMinutes = 0;
  let totalActualWorkingMinutes = 0;
  let approvedOvertimeMinutes = 0;
  let rawOvertimeMinutes = 0;
  let undertimeMinutes = 0;
  let attendanceRateDenominator = 0;
  let scheduleAdherenceDenominator = 0;
  let scheduleCompliantCount = 0;

  const rows: LiveWorkforceRow[] = [];

  for (const emp of params.employees) {
    if (!isEmployeeEligibleOnDateKey(emp, dateKey, tz)) continue;

    const rosterEntry = params.rosterByEmpDate.get(`${emp.id}:${dateKey}`) || null;
    const sched = resolveScheduleForEmployeeOnDate({
      employee: emp,
      dateKey,
      timezone: tz,
      wsSettings: params.wsSettings,
      rosterEntry,
      assignments: params.assignments,
      defaultShift: params.defaultShift,
      shiftById: params.shiftById,
      holidays: params.holidays,
    });

    const rec = recByEmp.get(emp.id) || (emp.userId ? recByUser.get(emp.userId) : undefined) || null;
    const empSessions = rec?.sessions?.length ? rec.sessions : openSessionsByEmp.get(emp.id) || [];
    const activeSessions = empSessions.filter((s: any) => !s.endedAt);
    const activeBreakSess = activeSessions.find((s: any) => String(s.sessionType).toUpperCase() === 'BREAK') || null;
    const activeWorkSess =
      activeSessions.find((s: any) => String(s.sessionType).toUpperCase() !== 'BREAK') || null;

    const hasApprovedLeave =
      leaveByEmp.has(emp.id) ||
      Boolean(emp.userId && leaveByUser.has(emp.userId)) ||
      String(rec?.status || '').toUpperCase() === 'ON_LEAVE';

    const empReviews = pendingReviewsByEmp.get(emp.id) || [];
    const offlinePendingCount = params.offlinePendingByEmp.get(emp.id) || 0;

    const derived = rec
      ? deriveAttendanceLiveState({
          record: rec,
          sessions: empSessions,
        })
      : null;

    const recStatus = rec ? String(rec.status || '').toUpperCase() : null;
    const verStatus = rec ? String(rec.verificationStatus || 'NONE').toUpperCase() : empReviews.length > 0 ? 'PENDING' : 'NONE';
    const isPendingVer =
      empReviews.length > 0 || ['PENDING', 'REVIEW_REQUIRED', 'FLAGGED', 'FAILED'].includes(verStatus);

    const workMode = String(rec?.workMode || emp.workMode || 'ON_SITE').toUpperCase();
    const isRemoteWfh = Boolean(
      workMode === 'REMOTE' || rec?.isWfh || recStatus === 'REMOTE',
    );
    const isField = workMode === 'FIELD';
    const isOnDuty = Boolean(rec?.isOnDuty);

    let liveState: LiveWorkforceRow['liveState'];
    let mutuallyExclusiveStatus: LiveWorkforceRow['mutuallyExclusiveStatus'];
    let dailyStatus = recStatus || 'NOT_CHECKED_IN';

    if (activeBreakSess) {
      liveState = 'ON_BREAK';
    } else if (rec?.discrepancyCode === 'MISSING_PUNCH' && rec?.discrepancyStatus === 'OPEN') {
      liveState = 'MISSING_PUNCH';
    } else if (activeWorkSess) {
      liveState = isPendingVer ? 'PENDING_VERIFICATION' : 'WORKING';
    } else if (offlinePendingCount > 0 && !rec?.checkInAt) {
      liveState = 'PENDING_OFFLINE_SYNC';
    } else if (isPendingVer && rec?.checkInAt) {
      liveState = 'PENDING_VERIFICATION';
    } else if (derived && derived.liveState === 'CHECKED_OUT') {
      liveState = 'CHECKED_OUT';
    } else if (recStatus === 'ON_LEAVE' || (!rec?.checkInAt && hasApprovedLeave)) {
      liveState = 'ON_LEAVE';
      dailyStatus = 'ON_LEAVE';
    } else if (recStatus === 'ABSENT') {
      liveState = 'ABSENT';
    } else if (!sched.scheduledToWork && !rec?.checkInAt) {
      liveState = 'NOT_SCHEDULED';
      dailyStatus = sched.isHoliday ? 'HOLIDAY' : 'WEEKLY_OFF';
    } else if (!rec?.checkInAt) {
      if (now.getTime() < sched.shiftStartUtc.getTime()) {
        liveState = 'AWAITING_SHIFT';
        dailyStatus = 'AWAITING_SHIFT';
      } else if (now.getTime() <= sched.shiftEndUtc.getTime()) {
        liveState = 'NOT_CHECKED_IN';
        dailyStatus = 'PENDING_CHECK_IN';
      } else {
        liveState = 'ABSENT';
        dailyStatus = 'ABSENT';
      }
    } else {
      liveState = rec?.checkOutAt ? 'CHECKED_OUT' : 'WORKING';
    }

    // Mutually exclusive daily bucket
    if (dailyStatus === 'ON_LEAVE' || liveState === 'ON_LEAVE') {
      mutuallyExclusiveStatus = 'APPROVED_LEAVE';
    } else if (recStatus === 'HALF_DAY') {
      mutuallyExclusiveStatus = 'HALF_DAY';
    } else if (recStatus === 'LATE' || (rec?.checkInAt && Number(rec?.lateMinutes || 0) > 0)) {
      mutuallyExclusiveStatus = 'LATE_PRESENT';
    } else if (rec?.checkInAt || isOnDuty || ['PRESENT', 'REMOTE'].includes(recStatus || '')) {
      mutuallyExclusiveStatus = 'PRESENT_ON_TIME';
    } else if (liveState === 'ABSENT') {
      mutuallyExclusiveStatus = 'ABSENT';
    } else if (!sched.scheduledToWork) {
      mutuallyExclusiveStatus = 'NOT_SCHEDULED';
    } else {
      mutuallyExclusiveStatus = 'NOT_YET_CHECKED_IN';
    }

    // Apply Post-Status/WorkMode filters cleanly when specified
    const f = params.filters || {};
    if (f.shiftId && sched.shift.id !== f.shiftId) continue;
    const empPolicy = params.policyByEmp.get(emp.id) || { policyId: null, policyName: null };
    if (f.policyId && empPolicy.policyId !== f.policyId) continue;
    if (f.workMode && f.workMode !== 'ALL' && workMode !== f.workMode.toUpperCase()) continue;
    if (f.status && f.status !== 'ALL' && dailyStatus !== f.status.toUpperCase() && liveState !== f.status.toUpperCase()) {
      continue;
    }
    if (f.verificationStatus && f.verificationStatus !== 'ALL' && verStatus !== f.verificationStatus.toUpperCase()) {
      continue;
    }
    const latestMethod = empSessions[empSessions.length - 1]?.method || rec?.rawSource || null;
    if (f.verificationMethod && f.verificationMethod !== 'ALL') {
      const mUpper = f.verificationMethod.toUpperCase();
      const summaryArr = Array.isArray(rec?.verificationSummary) ? rec.verificationSummary : [];
      const matchedFactor = summaryArr.some((item: any) => String(item?.method || '').toUpperCase() === mUpper);
      if (!matchedFactor && String(latestMethod || '').toUpperCase() !== mUpper) continue;
    }
    const latestSource = rec?.source || empSessions[empSessions.length - 1]?.source || null;
    if (f.captureSource && f.captureSource !== 'ALL' && String(latestSource || '').toUpperCase() !== f.captureSource.toUpperCase()) {
      continue;
    }

    const activeSess = activeBreakSess || activeWorkSess || null;
    const activeSessionDurationMinutes = activeSess?.startedAt
      ? Math.max(0, Math.round((now.getTime() - new Date(activeSess.startedAt).getTime()) / 60_000))
      : 0;

    const closedBreakMins = Number(rec?.breakMinutes || 0);
    const activeBreakMins = activeBreakSess?.startedAt
      ? Math.max(0, Math.round((now.getTime() - new Date(activeBreakSess.startedAt).getTime()) / 60_000))
      : 0;
    const totalBreakMinutes = closedBreakMins > 0 ? closedBreakMins : activeBreakMins;

    const expectedWorkMinutes =
      rec?.expectedMinutes != null && Number(rec.expectedMinutes) > 0
        ? Number(rec.expectedMinutes)
        : sched.scheduledToWork && !hasApprovedLeave
          ? sched.shift.expectedMinutes
          : 0;

    const loggedWorkMinutes = Number(rec?.workMinutes || 0);
    const activeWorkAddMins = activeWorkSess?.startedAt && loggedWorkMinutes === 0
      ? Math.max(0, Math.round((now.getTime() - new Date(activeWorkSess.startedAt).getTime()) / 60_000) - activeBreakMins)
      : 0;
    const liveWorkMinutes = Math.max(loggedWorkMinutes, activeWorkAddMins);

    const openExceptionCount =
      (rec?.discrepancyStatus === 'OPEN' ? 1 : 0) +
      empReviews.length +
      (liveState === 'MISSING_PUNCH' && rec?.discrepancyStatus !== 'OPEN' ? 1 : 0);

    // Accumulate organizational summary counters
    if (sched.scheduledToWork) scheduledWorkforce++;

    if (liveState === 'WORKING') currentlyWorking++;
    else if (liveState === 'ON_BREAK') employeesOnBreak++;
    else if (liveState === 'CHECKED_OUT') checkedOutEmployees++;
    else if (liveState === 'AWAITING_SHIFT') {
      awaitingShiftStart++;
      notYetCheckedIn++;
    } else if (liveState === 'NOT_CHECKED_IN') {
      notYetCheckedIn++;
    } else if (liveState === 'NOT_SCHEDULED') {
      notScheduled++;
    }

    if (mutuallyExclusiveStatus === 'PRESENT_ON_TIME') {
      presentEmployees++;
      presentOnTime++;
    } else if (mutuallyExclusiveStatus === 'LATE_PRESENT') {
      presentEmployees++;
      lateArrivals++;
    } else if (mutuallyExclusiveStatus === 'HALF_DAY') {
      presentEmployees++;
      halfDayAttendance++;
    } else if (mutuallyExclusiveStatus === 'ABSENT') {
      absentEmployees++;
    } else if (mutuallyExclusiveStatus === 'APPROVED_LEAVE') {
      approvedLeave++;
    }

    if (rec?.earlyLeaveMinutes > 0) earlyDepartures++;
    if (isRemoteWfh && (rec?.checkInAt || liveState === 'WORKING' || liveState === 'CHECKED_OUT' || recStatus === 'REMOTE')) {
      remoteAndWfhEmployees++;
    }
    if (isField && rec?.checkInAt) fieldEmployees++;
    if (isOnDuty) onDutyEmployees++;
    if (liveState === 'MISSING_PUNCH' || rec?.discrepancyCode === 'MISSING_PUNCH') missingPunches++;
    if (offlinePendingCount > 0 || rec?.offlineSynced) {
      if (offlinePendingCount > 0) pendingOfflineSync++;
    }
    if (isPendingVer) pendingVerification++;
    if (openExceptionCount > 0) attendanceExceptions++;

    if (sched.scheduledToWork && !hasApprovedLeave) {
      attendanceRateDenominator++;
      if (mutuallyExclusiveStatus === 'PRESENT_ON_TIME' || mutuallyExclusiveStatus === 'LATE_PRESENT' || mutuallyExclusiveStatus === 'HALF_DAY') {
        // Already counted in presentEmployees
      }
      scheduleAdherenceDenominator++;
      if (mutuallyExclusiveStatus === 'PRESENT_ON_TIME') {
        scheduleCompliantCount++;
      }
    }

    totalExpectedWorkingMinutes += expectedWorkMinutes;
    totalActualWorkingMinutes += liveWorkMinutes;
    approvedOvertimeMinutes += Number(rec?.approvedOvertimeMinutes || 0);
    rawOvertimeMinutes += Number(rec?.rawOvertimeMinutes ?? rec?.overtimeMinutes ?? 0);
    undertimeMinutes += Number(rec?.undertimeMinutes || 0);

    const lastSess = empSessions[empSessions.length - 1];
    rows.push({
      employeeId: emp.id,
      userId: emp.userId,
      employeeCode: emp.employeeCode,
      fullName: emp.fullName,
      avatarUrl: emp.avatarUrl || null,
      designation: emp.designation || null,
      employmentType: emp.employmentType,
      departmentId: emp.departmentId || null,
      departmentName: emp.departmentName || null,
      branchId: emp.branchId || null,
      branchName: emp.branchName || null,
      teamId: emp.teamId || null,
      teamName: emp.teamName || null,
      managerName: emp.managerName || null,
      assignedShift: {
        id: sched.shift.id,
        name: sched.shift.name,
        shiftType: sched.shift.shiftType,
        startTime: sched.shift.startTime,
        endTime: sched.shift.endTime,
        isOvernight: sched.shift.isOvernight,
      },
      scheduledToWork: sched.scheduledToWork,
      liveState,
      mutuallyExclusiveStatus,
      dailyStatus,
      recordId: rec?.id || null,
      firstCheckInAt: rec?.checkInAt ? new Date(rec.checkInAt).toISOString() : null,
      latestCheckOutAt: rec?.checkOutAt ? new Date(rec.checkOutAt).toISOString() : null,
      latestPunchAt: rec?.checkOutAt
        ? new Date(rec.checkOutAt).toISOString()
        : activeSess?.startedAt
          ? new Date(activeSess.startedAt).toISOString()
          : rec?.checkInAt
            ? new Date(rec.checkInAt).toISOString()
            : null,
      activeSessionId: activeSess?.id || null,
      activeSessionType: activeSess?.sessionType || null,
      activeSessionStartedAt: activeSess?.startedAt ? new Date(activeSess.startedAt).toISOString() : null,
      activeSessionDurationMinutes,
      breakDurationMinutes: totalBreakMinutes,
      paidBreakMinutes: Number(rec?.paidBreakMinutes || 0),
      unpaidBreakMinutes: Number(rec?.unpaidBreakMinutes || 0),
      totalWorkMinutes: loggedWorkMinutes,
      liveWorkMinutes,
      expectedWorkMinutes,
      rawOvertimeMinutes: Number(rec?.rawOvertimeMinutes ?? rec?.overtimeMinutes ?? 0),
      approvedOvertimeMinutes: Number(rec?.approvedOvertimeMinutes || 0),
      undertimeMinutes: Number(rec?.undertimeMinutes || 0),
      lateMinutes: Number(rec?.lateMinutes || 0),
      earlyLeaveMinutes: Number(rec?.earlyLeaveMinutes || 0),
      shiftCompletionPct:
        expectedWorkMinutes > 0 ? Math.min(100, Math.round((liveWorkMinutes / expectedWorkMinutes) * 100)) : null,
      workMode,
      isOnDuty,
      verificationStatus: verStatus,
      riskLevel: String(rec?.riskLevel || 'LOW').toUpperCase(),
      riskScore: Number(rec?.riskScore || 0),
      openExceptionCount,
      latestCaptureMethod: latestMethod ? String(latestMethod) : null,
      latestCaptureSource: latestSource ? String(latestSource) : null,
      geofenceStatus: lastSess?.geofenceStatus || null,
      locationName: rec?.activeLocationName || emp.workLocation || null,
      activeLocationName: rec?.activeLocationName || null,
      fieldAvailabilityState:
        activeBreakSess
          ? 'ON_BREAK'
          : activeSess?.sessionType === 'TRAVEL'
            ? 'TRAVELLING'
            : activeSess?.sessionType === 'FIELD' || (workMode === 'FIELD' && activeWorkSess)
              ? 'FIELD_DUTY_ACTIVE'
              : activeWorkSess
                ? 'WORKING_OFFICE'
                : derived?.liveState === 'CHECKED_OUT'
                  ? 'CHECKED_OUT'
                  : openExceptionCount > 0
                    ? 'EXCEPTION_REVIEW'
                    : 'NOT_CHECKED_IN',
      fieldWorkMinutes: Number(rec?.fieldWorkMinutes || 0),
      travelMinutes: Number(rec?.travelMinutes || 0),
      officeMinutes: Number(rec?.officeMinutes || 0),
      policyId: empPolicy.policyId,
      policyName: empPolicy.policyName,
      offlinePendingCount,
      serverTimestamp: now.toISOString(),
    });
  }

  const attendanceRate =
    attendanceRateDenominator > 0 ? round2((presentEmployees / attendanceRateDenominator) * 100) : null;
  const scheduleAdherence =
    scheduleAdherenceDenominator > 0 ? round2((scheduleCompliantCount / scheduleAdherenceDenominator) * 100) : null;

  return {
    rows,
    summary: {
      totalActiveEmployees: rows.length,
      scheduledWorkforce,
      presentEmployees,
      presentOnTime,
      currentlyWorking,
      employeesOnBreak,
      checkedOutEmployees,
      notYetCheckedIn,
      awaitingShiftStart,
      notScheduled,
      lateArrivals,
      earlyDepartures,
      absentEmployees,
      halfDayAttendance,
      approvedLeave,
      remoteAndWfhEmployees,
      fieldEmployees,
      onDutyEmployees,
      missingPunches,
      pendingOfflineSync,
      pendingVerification,
      attendanceExceptions,
      pendingCorrectionsAndApprovals: params.pendingCorrectionCount,
      totalExpectedWorkingMinutes,
      totalExpectedWorkingHours: round2(totalExpectedWorkingMinutes / 60),
      totalActualWorkingMinutes,
      totalActualWorkingHours: round2(totalActualWorkingMinutes / 60),
      approvedOvertimeMinutes,
      approvedOvertimeHours: round2(approvedOvertimeMinutes / 60),
      rawOvertimeMinutes,
      rawOvertimeHours: round2(rawOvertimeMinutes / 60),
      undertimeMinutes,
      undertimeHours: round2(undertimeMinutes / 60),
      attendanceRate,
      attendanceRateDenominator,
      scheduleAdherence,
      scheduleAdherenceDenominator,
      dateKey,
      timezone: tz,
      serverTimestamp: now.toISOString(),
      metricSemantics: {
        attendanceRate: {
          label: 'Attendance Rate',
          category: 'RATE',
          definition: 'Present employees (on-time, late, half-day, remote, on-duty) divided by scheduled active employees excluding approved leave. Null when denominator is 0.',
        },
        scheduleAdherence: {
          label: 'Schedule Adherence',
          category: 'RATE',
          definition: 'Employees arriving on time within policy/shift grace divided by scheduled active employees excluding approved leave.',
        },
        notYetCheckedIn: {
          label: 'Not Yet Checked In',
          category: 'MUTUALLY_EXCLUSIVE',
          definition: 'Scheduled employees whose shift has not started yet or is still underway without an absent mark.',
        },
        absentEmployees: {
          label: 'Absent Employees',
          category: 'MUTUALLY_EXCLUSIVE',
          definition: 'Explicit ABSENT records or scheduled employees whose shift window elapsed without punch, leave, or on-duty cover.',
        },
        currentlyWorking: {
          label: 'Currently Working',
          category: 'LIVE_STATE',
          definition: 'Derived strictly from open non-break AttendanceSession rows (endedAt IS NULL).',
        },
        employeesOnBreak: {
          label: 'On Break',
          category: 'LIVE_STATE',
          definition: 'Derived strictly from open BREAK AttendanceSession rows (endedAt IS NULL).',
        },
        lateArrivals: {
          label: 'Late Arrivals',
          category: 'OVERLAPPING_INDICATOR',
          definition: 'Operational indicator counting checked-in employees whose check-in exceeded shift start + grace minutes.',
        },
        approvedOvertimeHours: {
          label: 'Approved Overtime',
          category: 'HOURS',
          definition: 'Approved payable overtime hours separated cleanly from unapproved raw overtime.',
        },
      },
    },
  };
}

export function buildOrgUnitBreakdown(params: {
  groupBy: 'DEPARTMENT' | 'BRANCH' | 'TEAM';
  liveRows: LiveWorkforceRow[];
  units: Array<{ id: string; name: string }>;
  staffingRequirements: any[];
  rosterEntries: any[];
  dateKey: string;
}) {
  const { groupBy, liveRows, units, staffingRequirements, rosterEntries, dateKey } = params;
  const map = new Map<
    string,
    {
      id: string;
      name: string;
      totalEmployees: number;
      scheduledCount: number;
      presentCount: number;
      currentlyWorkingCount: number;
      onBreakCount: number;
      absentCount: number;
      approvedLeaveCount: number;
      lateArrivalsCount: number;
      expectedWorkMinutes: number;
      actualWorkMinutes: number;
      approvedOvertimeMinutes: number;
      pendingExceptionsCount: number;
      leaveExpectedCount: number;
      understaffedShiftsCount: number | null;
    }
  >();

  for (const u of units) {
    map.set(u.id, {
      id: u.id,
      name: u.name,
      totalEmployees: 0,
      scheduledCount: 0,
      presentCount: 0,
      currentlyWorkingCount: 0,
      onBreakCount: 0,
      absentCount: 0,
      approvedLeaveCount: 0,
      lateArrivalsCount: 0,
      expectedWorkMinutes: 0,
      actualWorkMinutes: 0,
      approvedOvertimeMinutes: 0,
      pendingExceptionsCount: 0,
      leaveExpectedCount: 0,
      understaffedShiftsCount: null,
    });
  }

  for (const row of liveRows) {
    const unitId =
      groupBy === 'DEPARTMENT'
        ? row.departmentId || '__unassigned__'
        : groupBy === 'BRANCH'
          ? row.branchId || '__unassigned__'
          : row.teamId || '__unassigned__';
    const unitName =
      groupBy === 'DEPARTMENT'
        ? row.departmentName || 'Unassigned Department'
        : groupBy === 'BRANCH'
          ? row.branchName || 'Unassigned Branch'
          : row.teamName || 'Unassigned Team';

    if (!map.has(unitId)) {
      map.set(unitId, {
        id: unitId,
        name: unitName,
        totalEmployees: 0,
        scheduledCount: 0,
        presentCount: 0,
        currentlyWorkingCount: 0,
        onBreakCount: 0,
        absentCount: 0,
        approvedLeaveCount: 0,
        lateArrivalsCount: 0,
        expectedWorkMinutes: 0,
        actualWorkMinutes: 0,
        approvedOvertimeMinutes: 0,
        pendingExceptionsCount: 0,
        leaveExpectedCount: 0,
        understaffedShiftsCount: null,
      });
    }

    const bucket = map.get(unitId)!;
    bucket.totalEmployees++;
    if (row.scheduledToWork) bucket.scheduledCount++;
    if (['PRESENT_ON_TIME', 'LATE_PRESENT', 'HALF_DAY'].includes(row.mutuallyExclusiveStatus)) bucket.presentCount++;
    if (row.liveState === 'WORKING') bucket.currentlyWorkingCount++;
    if (row.liveState === 'ON_BREAK') bucket.onBreakCount++;
    if (row.mutuallyExclusiveStatus === 'ABSENT') bucket.absentCount++;
    if (row.mutuallyExclusiveStatus === 'APPROVED_LEAVE') {
      bucket.approvedLeaveCount++;
      if (row.scheduledToWork) bucket.leaveExpectedCount++;
    }
    if (row.lateMinutes > 0 || row.mutuallyExclusiveStatus === 'LATE_PRESENT') bucket.lateArrivalsCount++;
    bucket.expectedWorkMinutes += row.expectedWorkMinutes;
    bucket.actualWorkMinutes += row.liveWorkMinutes;
    bucket.approvedOvertimeMinutes += row.approvedOvertimeMinutes;
    bucket.pendingExceptionsCount += row.openExceptionCount;
  }

  const isoDow = getIsoWeekdayForKey(dateKey);
  if (staffingRequirements.length > 0) {
    for (const [unitId, bucket] of map.entries()) {
      const relevantReqs = staffingRequirements.filter((req: any) => {
        if (req.isActive === false) return false;
        if (req.dayOfWeek != null && Number(req.dayOfWeek) !== isoDow) return false;
        if (groupBy === 'DEPARTMENT' && req.departmentId) return req.departmentId === unitId;
        if (groupBy === 'BRANCH' && req.branchId) return req.branchId === unitId;
        return false;
      });
      if (relevantReqs.length === 0) continue;
      let understaffed = 0;
      for (const req of relevantReqs) {
        const minHeadcount = Number(req.minStaffCount ?? req.minHeadcount ?? 0);
        if (minHeadcount <= 0) continue;
        const unitEmployees = liveRows.filter((r) =>
          (groupBy === 'DEPARTMENT' ? r.departmentId === unitId : groupBy === 'BRANCH' ? r.branchId === unitId : r.teamId === unitId) &&
          (!req.shiftId || r.assignedShift.id === req.shiftId) &&
          r.scheduledToWork &&
          r.mutuallyExclusiveStatus !== 'APPROVED_LEAVE',
        );
        const rosterWorking = rosterEntries.filter(
          (re: any) =>
            unitEmployees.some((u) => u.employeeId === re.employeeId) &&
            re.publishState !== 'DRAFT' &&
            String(re.dayType || 'WORKING').toUpperCase() === 'WORKING',
        ).length;
        const effectiveCount = Math.max(unitEmployees.length, rosterWorking);
        if (effectiveCount < minHeadcount) understaffed++;
      }
      bucket.understaffedShiftsCount = understaffed;
    }
  }

  return Array.from(map.values())
    .filter((b) => b.id !== '__unassigned__' || b.totalEmployees > 0)
    .map((b) => {
      const denom = Math.max(0, b.scheduledCount - b.leaveExpectedCount);
      return {
        id: b.id,
        name: b.name,
        totalEmployees: b.totalEmployees,
        scheduledCount: b.scheduledCount,
        presentCount: b.presentCount,
        attendanceRate: denom > 0 ? round2((b.presentCount / denom) * 100) : null,
        attendanceRateDenominator: denom,
        currentlyWorkingCount: b.currentlyWorkingCount,
        onBreakCount: b.onBreakCount,
        absentCount: b.absentCount,
        approvedLeaveCount: b.approvedLeaveCount,
        lateArrivalsCount: b.lateArrivalsCount,
        expectedWorkHours: round2(b.expectedWorkMinutes / 60),
        actualWorkHours: round2(b.actualWorkMinutes / 60),
        approvedOvertimeHours: round2(b.approvedOvertimeMinutes / 60),
        understaffedShiftsCount: b.understaffedShiftsCount,
        pendingExceptionsCount: b.pendingExceptionsCount,
      };
    })
    .sort((a, b) => b.totalEmployees - a.totalEmployees || a.name.localeCompare(b.name));
}

export function buildCommandCenterAnalytics(params: {
  fromKey: string;
  toKey: string;
  timezone: string;
  records: any[];
  sessions: any[];
  punchEvents: any[];
  verificationReviews: any[];
  liveRows: LiveWorkforceRow[];
  employees: NormalizedEmployeeContext[];
  departmentBreakdown: any[];
  branchBreakdown: any[];
  now?: Date;
}) {
  const tz = resolveTimeZone(params.timezone);
  const now = params.now || new Date();
  const keys = eachDateKey(params.fromKey, params.toKey, 366);
  const empById = new Map(params.employees.map((e) => [e.id, e]));

  // 1. Trend buckets (group by week if > 45 days to remain compact & legible)
  const useWeekly = keys.length > 45;
  const bucketKeyForDay = (dk: string) => {
    if (!useWeekly) return dk;
    const dow = getIsoWeekdayForKey(dk);
    return addDaysToDateKey(dk, 1 - dow);
  };

  const trendMap = new Map<
    string,
    {
      dateKey: string;
      label: string;
      present: number;
      late: number;
      halfDay: number;
      onLeave: number;
      absent: number;
      expectedMinutes: number;
      actualMinutes: number;
      rawOvertimeMinutes: number;
      approvedOvertimeMinutes: number;
      undertimeMinutes: number;
      lateCount: number;
      lateMinutes: number;
      discrepancies: number;
      verificationFlags: number;
      missingPunches: number;
      recordCount: number;
    }
  >();

  for (const dk of keys) {
    const bk = bucketKeyForDay(dk);
    if (!trendMap.has(bk)) {
      trendMap.set(bk, {
        dateKey: bk,
        label: useWeekly ? `Wk ${bk.slice(5)}` : bk.slice(5),
        present: 0,
        late: 0,
        halfDay: 0,
        onLeave: 0,
        absent: 0,
        expectedMinutes: 0,
        actualMinutes: 0,
        rawOvertimeMinutes: 0,
        approvedOvertimeMinutes: 0,
        undertimeMinutes: 0,
        lateCount: 0,
        lateMinutes: 0,
        discrepancies: 0,
        verificationFlags: 0,
        missingPunches: 0,
        recordCount: 0,
      });
    }
  }

  let distPresentOnTime = 0;
  let distLate = 0;
  let distHalfDay = 0;
  let distAbsent = 0;
  let distOnLeave = 0;
  let distOther = 0;

  const checkInHourBuckets = new Map<string, number>();
  for (let h = 0; h < 24; h++) {
    const lbl = `${String(h).padStart(2, '0')}:00`;
    checkInHourBuckets.set(lbl, 0);
  }

  const breakBuckets = { zero: 0, upTo15: 0, upTo30: 0, upTo60: 0, over60: 0 };
  const breakCategories = new Map<string, { category: string; count: number; totalMinutes: number }>();
  const verificationDist = new Map<string, number>();
  const methodDist = new Map<string, number>();

  for (const rec of params.records || []) {
    const dk = formatDateKeyInTz(new Date(rec.date), tz);
    const bk = bucketKeyForDay(dk);
    const b = trendMap.get(bk);
    const status = String(rec.status || '').toUpperCase();
    const lateMins = Number(rec.lateMinutes || 0);

    if (status === 'HALF_DAY') distHalfDay++;
    else if (status === 'LATE' || (rec.checkInAt && lateMins > 0)) distLate++;
    else if (['PRESENT', 'REMOTE'].includes(status)) distPresentOnTime++;
    else if (status === 'ON_LEAVE') distOnLeave++;
    else if (status === 'ABSENT') distAbsent++;
    else distOther++;

    const ver = String(rec.verificationStatus || 'NONE').toUpperCase();
    verificationDist.set(ver, (verificationDist.get(ver) || 0) + 1);

    const bMins = Number(rec.breakMinutes || 0);
    if (bMins <= 0) breakBuckets.zero++;
    else if (bMins <= 15) breakBuckets.upTo15++;
    else if (bMins <= 30) breakBuckets.upTo30++;
    else if (bMins <= 60) breakBuckets.upTo60++;
    else breakBuckets.over60++;

    if (rec.checkInAt) {
      const hm = new Intl.DateTimeFormat('en-GB', {
        timeZone: tz,
        hour: '2-digit',
        hour12: false,
      }).format(new Date(rec.checkInAt));
      const hourNum = Number(hm) % 24;
      const hKey = `${String(hourNum).padStart(2, '0')}:00`;
      checkInHourBuckets.set(hKey, (checkInHourBuckets.get(hKey) || 0) + 1);
    }

    if (b) {
      b.recordCount++;
      if (status === 'HALF_DAY') b.halfDay++;
      else if (status === 'LATE' || (rec.checkInAt && lateMins > 0)) b.late++;
      else if (['PRESENT', 'REMOTE'].includes(status)) b.present++;
      else if (status === 'ON_LEAVE') b.onLeave++;
      else if (status === 'ABSENT') b.absent++;

      b.expectedMinutes += Number(rec.expectedMinutes || 0);
      b.actualMinutes += Number(rec.workMinutes || 0);
      b.rawOvertimeMinutes += Number(rec.rawOvertimeMinutes ?? rec.overtimeMinutes ?? 0);
      b.approvedOvertimeMinutes += Number(rec.approvedOvertimeMinutes || 0);
      b.undertimeMinutes += Number(rec.undertimeMinutes || 0);
      if (lateMins > 0 || status === 'LATE') {
        b.lateCount++;
        b.lateMinutes += lateMins;
      }
      if (rec.discrepancyStatus === 'OPEN') b.discrepancies++;
      if (['FLAGGED', 'FAILED', 'REVIEW_REQUIRED'].includes(ver)) b.verificationFlags++;
      if (rec.discrepancyCode === 'MISSING_PUNCH') b.missingPunches++;
    }
  }

  for (const s of params.sessions || []) {
    if (String(s.sessionType).toUpperCase() === 'BREAK') {
      const cat = String(s.breakCategory || 'GENERAL').toUpperCase();
      const prev = breakCategories.get(cat) || { category: cat, count: 0, totalMinutes: 0 };
      prev.count++;
      prev.totalMinutes += Number(s.durationMinutes || 0);
      breakCategories.set(cat, prev);
    }
  }

  for (const ev of params.punchEvents || []) {
    const m = String(ev.method || 'WEB').toUpperCase();
    methodDist.set(m, (methodDist.get(m) || 0) + 1);
  }
  if (methodDist.size === 0) {
    for (const rec of params.records || []) {
      const m = String(rec.rawSource || rec.source || 'TRACKER').toUpperCase();
      methodDist.set(m, (methodDist.get(m) || 0) + 1);
    }
  }

  const trendValues = Array.from(trendMap.values());
  const attendanceTrend = trendValues.map((t) => {
    const denom = t.present + t.late + t.halfDay + t.absent;
    return {
      dateKey: t.dateKey,
      label: t.label,
      present: t.present,
      late: t.late,
      halfDay: t.halfDay,
      onLeave: t.onLeave,
      absent: t.absent,
      attendanceRate: denom > 0 ? round2(((t.present + t.late + t.halfDay) / denom) * 100) : null,
      hasData: t.recordCount > 0,
    };
  });

  const lateArrivalTrend = trendValues.map((t) => ({
    dateKey: t.dateKey,
    label: t.label,
    lateCount: t.lateCount,
    totalLateMinutes: t.lateMinutes,
    avgLateMinutes: t.lateCount > 0 ? round2(t.lateMinutes / t.lateCount) : null,
    hasData: t.recordCount > 0,
  }));

  const expectedVsActualHours = trendValues.map((t) => ({
    dateKey: t.dateKey,
    label: t.label,
    expectedHours: t.recordCount > 0 ? round2(t.expectedMinutes / 60) : null,
    actualHours: t.recordCount > 0 ? round2(t.actualMinutes / 60) : null,
    hasData: t.recordCount > 0,
  }));

  const overtimeTrend = trendValues.map((t) => ({
    dateKey: t.dateKey,
    label: t.label,
    approvedOvertimeHours: t.recordCount > 0 ? round2(t.approvedOvertimeMinutes / 60) : null,
    rawOvertimeHours: t.recordCount > 0 ? round2(t.rawOvertimeMinutes / 60) : null,
    undertimeHours: t.recordCount > 0 ? round2(t.undertimeMinutes / 60) : null,
    hasData: t.recordCount > 0,
  }));

  const exceptionTrends = trendValues.map((t) => ({
    dateKey: t.dateKey,
    label: t.label,
    discrepancies: t.discrepancies,
    verificationFlags: t.verificationFlags,
    missingPunches: t.missingPunches,
    totalExceptions: t.discrepancies + t.verificationFlags,
    hasData: t.recordCount > 0,
  }));

  // Hourly workforce availability (computed from today's/recent live sessions & scheduled shifts in workspace TZ)
  const latestDay = params.toKey;
  const hourlyWorkforceAvailability = Array.from({ length: 24 }, (_, hour) => {
    const bucketStart = localDateTimeInTzToUtc(latestDay, `${String(hour).padStart(2, '0')}:00`, tz);
    const bucketEnd = new Date(bucketStart.getTime() + 3600_000);
    let activeCount = 0;
    let onBreakCount = 0;
    let scheduledCount = 0;

    const activeEmpSet = new Set<string>();
    const breakEmpSet = new Set<string>();

    for (const s of params.sessions || []) {
      const start = new Date(s.startedAt).getTime();
      const end = s.endedAt ? new Date(s.endedAt).getTime() : now.getTime();
      if (start < bucketEnd.getTime() && end >= bucketStart.getTime()) {
        if (String(s.sessionType).toUpperCase() === 'BREAK') breakEmpSet.add(s.employeeId);
        else activeEmpSet.add(s.employeeId);
      }
    }

    for (const row of params.liveRows) {
      if (!row.scheduledToWork) continue;
      const stMins = parseHhMmMinutes(row.assignedShift.startTime || '09:00');
      const enMins = parseHhMmMinutes(row.assignedShift.endTime || '18:00');
      const curMins = hour * 60;
      const inShift =
        enMins <= stMins ? curMins >= stMins || curMins < enMins : curMins >= stMins && curMins < enMins;
      if (inShift && empById.has(row.employeeId)) scheduledCount++;
    }

    activeCount = activeEmpSet.size;
    onBreakCount = breakEmpSet.size;

    return {
      hour,
      label: `${String(hour).padStart(2, '0')}:00`,
      activeCount,
      onBreakCount,
      scheduledCount,
    };
  });

  // Weekly heatmap across weekdays (Mon..Sun)
  const weekdayNames = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  const weeklyHeatmap = Array.from({ length: 7 }, (_, idx) => {
    const isoDay = idx + 1;
    const dayRecs = (params.records || []).filter((r) => getIsoWeekdayForKey(formatDateKeyInTz(new Date(r.date), tz)) === isoDay);
    const present = dayRecs.filter((r) => ['PRESENT', 'LATE', 'HALF_DAY', 'REMOTE'].includes(String(r.status || '').toUpperCase())).length;
    const absent = dayRecs.filter((r) => String(r.status || '').toUpperCase() === 'ABSENT').length;
    const late = dayRecs.filter((r) => String(r.status || '').toUpperCase() === 'LATE' || Number(r.lateMinutes || 0) > 0).length;
    const denom = present + absent;
    return {
      weekday: isoDay,
      label: weekdayNames[idx],
      present,
      late,
      absent,
      totalRecords: dayRecs.length,
      attendanceRate: denom > 0 ? round2((present / denom) * 100) : null,
    };
  });

  return {
    range: { fromKey: params.fromKey, toKey: params.toKey, timezone: tz, bucketType: useWeekly ? 'WEEK' : 'DAY' },
    attendanceTrend,
    presentVsAbsentDistribution: [
      { key: 'PRESENT_ON_TIME', label: 'Present On Time', count: distPresentOnTime },
      { key: 'LATE', label: 'Late Arrival', count: distLate },
      { key: 'HALF_DAY', label: 'Half Day', count: distHalfDay },
      { key: 'ON_LEAVE', label: 'On Leave', count: distOnLeave },
      { key: 'ABSENT', label: 'Absent', count: distAbsent },
      ...(distOther > 0 ? [{ key: 'OTHER', label: 'Holiday / Off / Unmarked', count: distOther }] : []),
    ],
    lateArrivalTrend,
    checkInTimeDistribution: Array.from(checkInHourBuckets.entries())
      .map(([hourLabel, count]) => ({ hour: hourLabel, count }))
      .filter((b) => b.count > 0 || (b.hour >= '07:00' && b.hour <= '12:00')),
    expectedVsActualHours,
    breakDurationDistribution: {
      buckets: [
        { label: '0m', count: breakBuckets.zero },
        { label: '1–15m', count: breakBuckets.upTo15 },
        { label: '16–30m', count: breakBuckets.upTo30 },
        { label: '31–60m', count: breakBuckets.upTo60 },
        { label: '>60m', count: breakBuckets.over60 },
      ],
      byCategory: Array.from(breakCategories.values()),
    },
    overtimeTrend,
    departmentComparison: (params.departmentBreakdown || []).slice(0, 12),
    branchComparison: (params.branchBreakdown || []).slice(0, 12),
    methodDistribution: Array.from(methodDist.entries())
      .map(([method, count]) => ({ method, count }))
      .sort((a, b) => b.count - a.count),
    verificationOutcomeDistribution: Array.from(verificationDist.entries())
      .map(([status, count]) => ({ status, count }))
      .sort((a, b) => b.count - a.count),
    exceptionTrends,
    weeklyHeatmap,
    hourlyWorkforceAvailability,
    pendingReviewsCount: (params.verificationReviews || []).filter((r) => ['PENDING', 'MORE_EVIDENCE_REQUESTED', 'APPEALED'].includes(r.status)).length,
  };
}

export type UnifiedExceptionCategory =
  | 'MISSING_CHECKOUT'
  | 'MISSING_CHECKIN'
  | 'UNRESOLVED_ABSENCE'
  | 'LATE_EXCEPTION'
  | 'EARLY_DEPARTURE'
  | 'EXCESSIVE_BREAK'
  | 'UNAPPROVED_OVERTIME'
  | 'GEOFENCE_FAILURE'
  | 'VERIFICATION_FAILURE'
  | 'OFFLINE_CONFLICT'
  | 'PENDING_REGULARIZATION'
  | 'SHIFT_DISCREPANCY';

export interface UnifiedExceptionItem {
  exceptionKey: string;
  category: UnifiedExceptionCategory;
  severity: 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW';
  reason: string;
  employeeId: string;
  employeeName: string;
  employeeCode: string | null;
  departmentName: string | null;
  branchName: string | null;
  reportingManagerName: string | null;
  dateKey: string;
  ageHours: number;
  resolutionStatus: string;
  recordId: string | null;
  reviewId: string | null;
  requestId: string | null;
  approvalRequestId: string | null;
  assignedApproverUserId: string | null;
  availableActions: string[];
  deepLink: string;
}

export function buildUnifiedExceptionInbox(params: {
  records: any[];
  verificationReviews: any[];
  offlineConflicts: any[];
  workforceRequests: any[];
  employeeMap: Map<string, NormalizedEmployeeContext>;
  timezone: string;
  capabilities: AttendanceCommandCapabilities;
  now?: Date;
}): UnifiedExceptionItem[] {
  const tz = resolveTimeZone(params.timezone);
  const now = params.now || new Date();
  const items: UnifiedExceptionItem[] = [];
  const dedupe = new Set<string>();

  const pushUnique = (item: UnifiedExceptionItem) => {
    const dkKey = `${item.employeeId}:${item.dateKey}:${item.category}:${item.recordId || item.reviewId || item.requestId || 'x'}`;
    if (dedupe.has(dkKey)) return;
    dedupe.add(dkKey);
    items.push(item);
  };

  for (const rev of params.verificationReviews || []) {
    if (!['PENDING', 'MORE_EVIDENCE_REQUESTED', 'APPEALED'].includes(String(rev.status || '').toUpperCase())) continue;
    const emp = params.employeeMap.get(rev.employeeId);
    const createdAt = rev.createdAt ? new Date(rev.createdAt) : now;
    const cat: UnifiedExceptionCategory =
      rev.queueCategory === 'LOCATION_DISCREPANCY'
        ? 'GEOFENCE_FAILURE'
        : rev.queueCategory === 'PENDING_OFFLINE'
          ? 'OFFLINE_CONFLICT'
          : 'VERIFICATION_FAILURE';
    const sev =
      rev.riskLevel === 'CRITICAL'
        ? 'CRITICAL'
        : rev.riskLevel === 'HIGH'
          ? 'HIGH'
          : 'MEDIUM';
    const actions: string[] = ['VIEW_TIMELINE'];
    if (params.capabilities.canDecideVerification) actions.unshift('DECIDE_REVIEW');
    pushUnique({
      exceptionKey: `rev:${rev.id}`,
      category: cat,
      severity: sev,
      reason: `Verification ${String(rev.queueCategory || '').replace(/_/g, ' ')} (${rev.riskLevel || 'MEDIUM'})`,
      employeeId: rev.employeeId,
      employeeName: emp?.fullName || rev.employee?.fullName || 'Employee',
      employeeCode: emp?.employeeCode || rev.employee?.employeeCode || null,
      departmentName: emp?.departmentName || null,
      branchName: emp?.branchName || null,
      reportingManagerName: emp?.managerName || null,
      dateKey: rev.dateKey,
      ageHours: Math.max(0, Math.round((now.getTime() - createdAt.getTime()) / 3_600_000)),
      resolutionStatus: rev.status,
      recordId: rev.attendanceRecordId || null,
      reviewId: rev.id,
      requestId: null,
      approvalRequestId: rev.approvalRequestId || null,
      assignedApproverUserId: null,
      availableActions: actions,
      deepLink: '/attendance/corrections',
    });
  }

  for (const conf of params.offlineConflicts || []) {
    const emp = params.employeeMap.get(conf.employeeId);
    const createdAt = conf.receivedAt ? new Date(conf.receivedAt) : now;
    pushUnique({
      exceptionKey: `offline:${conf.id}`,
      category: 'OFFLINE_CONFLICT',
      severity: 'HIGH',
      reason: conf.conflictReason || `Offline ${conf.eventType || 'punch'} sync conflict`,
      employeeId: conf.employeeId,
      employeeName: emp?.fullName || 'Employee',
      employeeCode: emp?.employeeCode || null,
      departmentName: emp?.departmentName || null,
      branchName: emp?.branchName || null,
      reportingManagerName: emp?.managerName || null,
      dateKey: conf.dateKey || formatDateKeyInTz(createdAt, tz),
      ageHours: Math.max(0, Math.round((now.getTime() - createdAt.getTime()) / 3_600_000)),
      resolutionStatus: conf.conflictStatus || 'CONFLICT',
      recordId: conf.attendanceRecordId || null,
      reviewId: null,
      requestId: null,
      approvalRequestId: null,
      assignedApproverUserId: null,
      availableActions: params.capabilities.canManualEntry ? ['OPEN_DETAIL', 'MANUAL_ADJUST'] : ['OPEN_DETAIL'],
      deepLink: '/attendance',
    });
  }

  for (const req of params.workforceRequests || []) {
    if (String(req.status || '').toUpperCase() !== 'PENDING') continue;
    const rType = String(req.requestType || '').toUpperCase();
    if (!['ATTENDANCE_REGULARIZATION', 'OVERTIME', 'POLICY_EXCEPTION', 'SHIFT_SWAP', 'SHIFT_CHANGE'].includes(rType)) {
      continue;
    }
    const emp = params.employeeMap.get(req.employeeId);
    const createdAt = req.createdAt ? new Date(req.createdAt) : now;
    const cat: UnifiedExceptionCategory =
      rType === 'OVERTIME'
        ? 'UNAPPROVED_OVERTIME'
        : rType === 'SHIFT_SWAP' || rType === 'SHIFT_CHANGE'
          ? 'SHIFT_DISCREPANCY'
          : 'PENDING_REGULARIZATION';
    const actions: string[] = ['OPEN_CORRECTIONS'];
    if (params.capabilities.canDecideCorrection) actions.unshift('DECIDE_CORRECTION');
    pushUnique({
      exceptionKey: `req:${req.id}`,
      category: cat,
      severity: rType === 'ATTENDANCE_REGULARIZATION' ? 'HIGH' : 'MEDIUM',
      reason: req.reason || `${rType.replace(/_/g, ' ')} awaiting approval`,
      employeeId: req.employeeId,
      employeeName: emp?.fullName || req.employee?.fullName || 'Employee',
      employeeCode: emp?.employeeCode || null,
      departmentName: emp?.departmentName || null,
      branchName: emp?.branchName || null,
      reportingManagerName: emp?.managerName || null,
      dateKey: req.effectiveDate ? formatDateKeyInTz(new Date(req.effectiveDate), tz) : formatDateKeyInTz(createdAt, tz),
      ageHours: Math.max(0, Math.round((now.getTime() - createdAt.getTime()) / 3_600_000)),
      resolutionStatus: req.status,
      recordId: req.targetAttendanceRecordId || null,
      reviewId: null,
      requestId: req.id,
      approvalRequestId: req.approvalRequestId || null,
      assignedApproverUserId: req.assignedApproverUserId || null,
      availableActions: actions,
      deepLink: '/attendance/corrections',
    });
  }

  for (const rec of params.records || []) {
    const emp = params.employeeMap.get(rec.employeeId);
    const dateKey = formatDateKeyInTz(new Date(rec.date), tz);
    const refTime = rec.updatedAt ? new Date(rec.updatedAt) : rec.checkInAt ? new Date(rec.checkInAt) : new Date(rec.date);
    const ageHours = Math.max(0, Math.round((now.getTime() - refTime.getTime()) / 3_600_000));
    const discCode = String(rec.discrepancyCode || '').toUpperCase();
    const discStatus = String(rec.discrepancyStatus || 'NONE').toUpperCase();
    const unapprovedOt = Math.max(0, Number(rec.rawOvertimeMinutes ?? rec.overtimeMinutes ?? 0) - Number(rec.approvedOvertimeMinutes || 0));

    let category: UnifiedExceptionCategory | null = null;
    let severity: UnifiedExceptionItem['severity'] = 'MEDIUM';
    let reason = '';

    if (discStatus === 'OPEN' && discCode) {
      if (discCode.includes('MISSING_CHECKOUT') || discCode === 'MISSING_PUNCH') {
        category = 'MISSING_CHECKOUT';
        severity = 'CRITICAL';
        reason = 'Missing check-out punch';
      } else if (discCode.includes('MISSING_CHECKIN')) {
        category = 'MISSING_CHECKIN';
        severity = 'HIGH';
        reason = 'Missing check-in punch';
      } else if (discCode.includes('GEOFENCE')) {
        category = 'GEOFENCE_FAILURE';
        severity = 'HIGH';
        reason = 'Outside authorized geofence';
      } else if (discCode.includes('BREAK')) {
        category = 'EXCESSIVE_BREAK';
        severity = 'MEDIUM';
        reason = 'Break duration exceeded allowance';
      } else if (discCode.includes('UNLOGGED') || discCode.includes('ABSENT')) {
        category = 'UNRESOLVED_ABSENCE';
        severity = 'HIGH';
        reason = 'Unlogged scheduled workday';
      } else if (discCode.includes('SEGMENT') || discCode.includes('CORE') || discCode.includes('SHIFT')) {
        category = 'SHIFT_DISCREPANCY';
        severity = 'MEDIUM';
        reason = discCode.replace(/_/g, ' ');
      } else if (discCode.includes('LATE')) {
        category = 'LATE_EXCEPTION';
        severity = 'MEDIUM';
        reason = `Late arrival (${rec.lateMinutes || 0}m)`;
      } else if (discCode.includes('EARLY')) {
        category = 'EARLY_DEPARTURE';
        severity = 'MEDIUM';
        reason = `Early departure (${rec.earlyLeaveMinutes || 0}m)`;
      } else {
        category = 'SHIFT_DISCREPANCY';
        severity = 'MEDIUM';
        reason = discCode.replace(/_/g, ' ');
      }
    } else if (String(rec.status).toUpperCase() === 'ABSENT' && !rec.approvedAt && discStatus !== 'WAIVED' && discStatus !== 'RESOLVED') {
      category = 'UNRESOLVED_ABSENCE';
      severity = 'HIGH';
      reason = 'Absent shift requires verification or regularization';
    } else if (unapprovedOt >= 30 && !rec.approvedAt) {
      category = 'UNAPPROVED_OVERTIME';
      severity = 'LOW';
      reason = `${unapprovedOt}m overtime awaiting approval`;
    } else if (Number(rec.lateMinutes || 0) >= 30 && !rec.approvedAt && discStatus !== 'RESOLVED' && discStatus !== 'WAIVED') {
      category = 'LATE_EXCEPTION';
      severity = 'LOW';
      reason = `Late arrival by ${rec.lateMinutes}m`;
    } else if (Number(rec.earlyLeaveMinutes || 0) >= 30 && !rec.approvedAt && discStatus !== 'RESOLVED' && discStatus !== 'WAIVED') {
      category = 'EARLY_DEPARTURE';
      severity = 'LOW';
      reason = `Early departure by ${rec.earlyLeaveMinutes}m`;
    } else if (Number(rec.unpaidBreakMinutes || 0) >= 60 && !rec.approvedAt && discStatus !== 'RESOLVED') {
      category = 'EXCESSIVE_BREAK';
      severity = 'LOW';
      reason = `${rec.unpaidBreakMinutes}m unpaid break recorded`;
    }

    if (!category) continue;

    const actions: string[] = ['OPEN_DETAIL'];
    if (params.capabilities.canResolveDiscrepancy && discStatus === 'OPEN') actions.unshift('RESOLVE_DISCREPANCY');
    if (params.capabilities.canApproveAttendance && !rec.approvedAt) actions.unshift('APPROVE_ATTENDANCE');

    pushUnique({
      exceptionKey: `rec:${rec.id}:${category}`,
      category,
      severity,
      reason,
      employeeId: rec.employeeId,
      employeeName: emp?.fullName || rec.employee?.fullName || 'Employee',
      employeeCode: emp?.employeeCode || rec.employee?.employeeCode || null,
      departmentName: emp?.departmentName || null,
      branchName: emp?.branchName || null,
      reportingManagerName: emp?.managerName || null,
      dateKey,
      ageHours,
      resolutionStatus: discStatus === 'OPEN' ? 'OPEN' : rec.approvedAt ? 'APPROVED' : 'PENDING',
      recordId: rec.id,
      reviewId: null,
      requestId: null,
      approvalRequestId: null,
      assignedApproverUserId: null,
      availableActions: actions,
      deepLink: '/attendance',
    });
  }

  const sevOrder: Record<string, number> = { CRITICAL: 0, HIGH: 1, MEDIUM: 2, LOW: 3 };
  return items.sort((a, b) => (sevOrder[a.severity] ?? 9) - (sevOrder[b.severity] ?? 9) || b.ageHours - a.ageHours);
}
