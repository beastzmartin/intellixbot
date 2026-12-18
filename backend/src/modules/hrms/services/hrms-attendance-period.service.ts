import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  Optional,
  forwardRef,
} from '@nestjs/common';
import * as crypto from 'crypto';
import { Prisma } from '@prisma/client';
import { dec, roundDec } from '../../../common/utils/decimal.util';
import { PrismaService } from '../../../core/database/prisma.service';
import { ApprovalEngineService } from '../../approvals/services/approval-engine.service';
import { OutboxService } from '../../events/services/outbox.service';
import { PermissionKey } from '../../rbac/constants/permissions.constant';
import { AttendanceReconciliationService } from '../../hr/services/attendance-reconciliation.service';
import {
  dateKeyToUtcDate,
  eachDateKey,
  formatDateKeyInTz,
  getIsoWeekdayForKey,
} from '../domain/workforce-calculator';
import { decideLinkedApproval } from '../../approvals/services/linked-approval.helper';
import { HrmsAccessService } from './hrms-access.service';
import { HrmsAuditService } from './hrms-audit.service';
import {
  categorizeOvertimeMinutes,
  classifyLeaveAttendanceConflicts,
  computeLateDeductionDays,
  computeShiftAndWorkAllowances,
  computeUnifiedPayableAndLop,
  evaluateCompOffLotsFifo,
  evaluatePeriodReadiness,
  resolveLeaveDurationUnits,
  resolveShiftDailyMinutes,
} from '../domain/hrms-attendance-integration.domain';
import { resolveAttendancePolicy } from '../../hr/domain/attendance-calculator';
import { resolveTimeZone } from '../domain/workforce-calculator';

export interface ComputedEmployeePeriodMetrics {
  employeeId: string;
  employeeCode: string;
  fullName: string;
  departmentId: string | null;
  branchId: string | null;
  calendarDays: number;
  scheduledDays: number;
  presentDays: number;
  halfDays: number;
  wfhDays: number;
  onDutyDays: number;
  paidLeaveDays: number;
  unpaidLeaveDays: number;
  holidayDays: number;
  weeklyOffDays: number;
  compOffDaysEarned: number;
  absentDays: number;
  lopDays: number;
  payableDays: number;
  approvedAdjustmentDays: number;
  expectedMinutes: number;
  totalWorkMinutes: number;
  paidBreakMinutes: number;
  unpaidBreakMinutes: number;
  rawOvertimeMinutes: number;
  approvedOvertimeMinutes: number;
  weekdayOvertimeMinutes: number;
  weekendOvertimeMinutes: number;
  holidayOvertimeMinutes: number;
  nightOvertimeMinutes: number;
  lateDeductionDays: number;
  lopDayBasisApplied: string;
  shiftAllowanceAmount: number;
  nightAllowanceAmount: number;
  weekendAllowanceAmount: number;
  holidayAllowanceAmount: number;
  fieldAllowanceAmount: number;
  allowanceBreakdownJson: Array<{
    code: string;
    label: string;
    amount: number;
    reason: string;
    units: number;
    rate: number;
  }>;
  undertimeMinutes: number;
  lateMinutes: number;
  earlyDepartureMinutes: number;
  discrepancyCount: number;
  regularizedCount: number;
  rowHash: string;
}

function round2(n: number | Prisma.Decimal.Value): number {
  return roundDec(n, 2).toNumber();
}

function canonicalStringify(val: unknown): string {
  if (val === null || val === undefined || typeof val !== 'object') return JSON.stringify(val);
  if (val instanceof Date) return JSON.stringify(val.toISOString());
  if (Array.isArray(val)) return `[${val.map(canonicalStringify).join(',')}]`;
  const rec = val as Record<string, unknown>;
  const sortedKeys = Object.keys(rec).sort();
  return `{${sortedKeys
    .filter((k) => rec[k] !== undefined)
    .map((k) => `${JSON.stringify(k)}:${canonicalStringify(rec[k])}`)
    .join(',')}}`;
}

function sha256Hex(obj: unknown): string {
  return crypto.createHash('sha256').update(canonicalStringify(obj)).digest('hex');
}

@Injectable()
export class HrmsAttendancePeriodService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: HrmsAccessService,
    private readonly audit: HrmsAuditService,
    @Optional() private readonly attendanceReconciliation?: AttendanceReconciliationService,
    @Inject(forwardRef(() => ApprovalEngineService))
    @Optional()
    private readonly approvalEngine?: ApprovalEngineService,
    @Optional() private readonly outbox?: OutboxService,
  ) {}

  private parsePeriodKey(periodKey: string) {
    const clean = (periodKey || '').trim();
    const m = /^(\d{4})-(\d{2})$/.exec(clean);
    if (!m) {
      throw new BadRequestException({ code: 'INVALID_PERIOD_KEY', message: 'periodKey must be formatted YYYY-MM.' });
    }
    const year = Number(m[1]);
    const month = Number(m[2]);
    if (month < 1 || month > 12) {
      throw new BadRequestException({ code: 'INVALID_PERIOD_KEY', message: 'Month must be between 01 and 12.' });
    }
    const startKey = `${year}-${String(month).padStart(2, '0')}-01`;
    const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
    const endKey = `${year}-${String(month).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;
    return {
      periodKey: `${year}-${String(month).padStart(2, '0')}`,
      startKey,
      endKey,
      periodStart: dateKeyToUtcDate(startKey),
      periodEnd: dateKeyToUtcDate(endKey),
      calendarDays: lastDay,
    };
  }

  public async previewPeriodData(
    workspaceId: string,
    periodKey: string,
    runReconcile = false,
    reconcileScope?: { employeeIds?: string[]; departmentId?: string; branchId?: string; teamId?: string },
  ) {
    return this.computeWorkspacePeriodData(workspaceId, periodKey, runReconcile, reconcileScope);
  }

  private async computeWorkspacePeriodData(
    workspaceId: string,
    periodKey: string,
    runReconcile: boolean,
    reconcileScope?: { employeeIds?: string[]; departmentId?: string; branchId?: string; teamId?: string },
  ) {
    const { startKey, endKey, periodStart, periodEnd, calendarDays } = this.parsePeriodKey(periodKey);
    const state = await this.access.getSubscriptionState(workspaceId);

    const hasTargetedFilter = Boolean(
      reconcileScope &&
        ((reconcileScope.employeeIds && reconcileScope.employeeIds.length > 0) ||
          reconcileScope.departmentId ||
          reconcileScope.branchId ||
          reconcileScope.teamId),
    );

    if (runReconcile && state.features.attendanceModuleSubscribed && this.attendanceReconciliation) {
      if (hasTargetedFilter) {
        const targetEmployees = await this.prisma.employee.findMany({
          where: {
            workspaceId,
            deletedAt: null,
            ...(reconcileScope?.employeeIds?.length ? { id: { in: reconcileScope.employeeIds } } : {}),
            ...(reconcileScope?.departmentId ? { departmentId: reconcileScope.departmentId } : {}),
            ...(reconcileScope?.branchId ? { branchId: reconcileScope.branchId } : {}),
            ...(reconcileScope?.teamId ? { teamId: reconcileScope.teamId } : {}),
          },
          select: { id: true },
        });
        const dateList = eachDateKey(startKey, endKey);
        for (const te of targetEmployees) {
          for (const dk of dateList) {
            await this.attendanceReconciliation.recalculateEmployeeDay(workspaceId, te.id, dk, { createIfMissing: true }).catch(() => null);
          }
        }
      } else {
        await this.attendanceReconciliation.reconcileWorkspaceRange(workspaceId, startKey, endKey).catch(() => null);
      }
    }

    const employees = await this.prisma.employee.findMany({
      where: {
        workspaceId,
        deletedAt: null,
        AND: [
          {
            OR: [
              { joiningDate: null },
              { joiningDate: { lte: periodEnd } },
            ],
          },
          {
            OR: [
              { archivedAt: null, status: { in: ['ACTIVE', 'PROBATION', 'CONTRACTUAL', 'INTERNSHIP', 'ON_LEAVE', 'SUSPENDED'] } },
              { exitDate: { gte: periodStart, lte: periodEnd } },
              { attendanceRecords: { some: { workspaceId, date: { gte: periodStart, lte: periodEnd } } } },
            ],
          },
        ],
      },
      select: {
        id: true,
        employeeCode: true,
        fullName: true,
        departmentId: true,
        branchId: true,
        teamId: true,
        categoryId: true,
        workLocation: true,
        joiningDate: true,
        exitDate: true,
        status: true,
      },
      orderBy: [{ employeeCode: 'asc' }, { fullName: 'asc' }],
    });
    const empIds = employees.map((e) => e.id);

    const [
      attRecords,
      approvedLeaves,
      pendingLeaveCount,
      holidays,
      compOffLedgerRows,
      workforceReqs,
      pendingWorkforceRequestCount,
      retroRows,
      payrollInputs,
      wsSettings,
      publishedRosterEntries,
      payrollSettings,
      allShifts,
      workforcePolicies,
      pendingVerificationReviewCount,
      activeComps,
      unverifiedStatutoryCount,
      pendingRetroCount,
      allEmpCompOffLedgers,
      allPendingOrApprovedLeavesForConflicts,
      fnfSettledItems,
      workspaceMeta,
      allPeriodWorkforceReqsForConflicts,
    ] = await Promise.all([
      empIds.length > 0
        ? this.prisma.attendanceRecord.findMany({
            where: { workspaceId, employeeId: { in: empIds }, date: { gte: periodStart, lte: periodEnd } },
            include: { shift: { select: { id: true, code: true, name: true, isOvernight: true, minWorkMinutes: true, weeklyOffDays: true } } },
          })
        : Promise.resolve([]),
      empIds.length > 0
        ? this.prisma.leaveRequest.findMany({
            where: { workspaceId, employeeId: { in: empIds }, status: 'APPROVED', startDate: { lte: periodEnd }, endDate: { gte: periodStart } },
            include: { leaveTypeConfig: { select: { isPaid: true } } },
          })
        : Promise.resolve([]),
      this.prisma.leaveRequest.count({
        where: { workspaceId, status: 'PENDING', startDate: { lte: periodEnd }, endDate: { gte: periodStart } },
      }),
      this.prisma.hrmsHoliday.findMany({
        where: { workspaceId, date: { gte: periodStart, lte: periodEnd }, isOptional: false },
        include: { calendar: { select: { scopeType: true, branchId: true, departmentId: true } } },
      }),
      empIds.length > 0
        ? this.prisma.hrmsLeaveLedger.findMany({
            where: {
              workspaceId,
              employeeId: { in: empIds },
              entryType: 'COMP_OFF_CREDIT',
              effectiveDate: { gte: periodStart, lte: new Date(periodEnd.getTime() + 86_400_000) },
            },
          })
        : Promise.resolve([]),
      empIds.length > 0
        ? this.prisma.hrmsWorkforceRequest.findMany({
            where: {
              workspaceId,
              employeeId: { in: empIds },
              status: 'APPROVED',
              requestType: { in: ['WORK_FROM_HOME', 'ON_DUTY', 'OVERTIME', 'ATTENDANCE_REGULARIZATION'] },
              targetDate: { lte: periodEnd },
              OR: [{ endDate: null, targetDate: { gte: periodStart } }, { endDate: { gte: periodStart } }],
            },
          })
        : Promise.resolve([]),
      this.prisma.hrmsWorkforceRequest.count({
        where: {
          workspaceId,
          status: { in: ['PENDING', 'IN_REVIEW'] },
          targetDate: { lte: periodEnd },
          OR: [{ endDate: null, targetDate: { gte: periodStart } }, { endDate: { gte: periodStart } }],
        },
      }),
      empIds.length > 0
        ? this.prisma.hrmsPayrollRetroAdjustment.findMany({
            where: { workspaceId, employeeId: { in: empIds }, targetPeriodKey: periodKey, status: 'APPROVED' },
          })
        : Promise.resolve([]),
      empIds.length > 0
        ? this.prisma.hrmsPayrollInput.findMany({
            where: { workspaceId, periodKey, employeeId: { in: empIds } },
          })
        : Promise.resolve([]),
      this.prisma.workspaceSettings.findUnique({
        where: { workspaceId },
        select: { weeklyHolidays: true, attendanceRules: true },
      }),
      empIds.length > 0 && typeof (this.prisma as any).hrmsShiftRosterEntry?.findMany === 'function'
        ? (this.prisma.hrmsShiftRosterEntry as any).findMany({
            where: {
              workspaceId,
              employeeId: { in: empIds },
              date: { gte: periodStart, lte: periodEnd },
              publishState: 'PUBLISHED',
            },
            select: { employeeId: true, date: true, status: true, shiftId: true },
          })
        : Promise.resolve([]),
      typeof (this.prisma as any).hrmsPayrollSettings?.findUnique === 'function'
        ? this.prisma.hrmsPayrollSettings.findUnique({ where: { workspaceId } })
        : Promise.resolve(null),
      typeof (this.prisma as any).hrmsShiftDefinition?.findMany === 'function'
        ? this.prisma.hrmsShiftDefinition.findMany({
            where: { workspaceId, deletedAt: null },
            select: {
              id: true,
              code: true,
              name: true,
              startTime: true,
              endTime: true,
              isOvernight: true,
              minWorkMinutes: true,
              weeklyOffDays: true,
              shiftAllowanceAmount: true,
              shiftAllowanceMode: true,
              nightAllowanceAmount: true,
              weekendAllowanceAmount: true,
              holidayAllowanceAmount: true,
              fieldAllowanceAmount: true,
            },
          })
        : Promise.resolve([]),
      typeof (this.prisma as any).hrmsWorkforcePolicy?.findMany === 'function'
        ? this.prisma.hrmsWorkforcePolicy.findMany({
            where: { workspaceId, status: 'ACTIVE', category: { in: ['ATTENDANCE', 'OVERTIME'] } },
          })
        : Promise.resolve([]),
      typeof (this.prisma as any).attendanceVerificationReview?.count === 'function'
        ? (this.prisma as any).attendanceVerificationReview
            .count({ where: { workspaceId, status: { in: ['PENDING', 'FLAGGED', 'APPEALED'] } } })
            .catch(() => 0)
        : Promise.resolve(0),
      empIds.length > 0 && typeof (this.prisma as any).hrmsEmployeeCompensation?.findMany === 'function'
        ? this.prisma.hrmsEmployeeCompensation.findMany({
            where: { workspaceId, employeeId: { in: empIds }, status: 'ACTIVE' },
            select: { employeeId: true },
          })
        : Promise.resolve([]),
      typeof (this.prisma as any).hrmsStatutoryRuleSet?.count === 'function'
        ? this.prisma.hrmsStatutoryRuleSet.count({
            where: { workspaceId, status: 'DRAFT' },
          })
        : Promise.resolve(0),
      typeof (this.prisma as any).hrmsPayrollRetroAdjustment?.count === 'function'
        ? this.prisma.hrmsPayrollRetroAdjustment.count({
            where: { workspaceId, status: 'PENDING_REVIEW' },
          })
        : Promise.resolve(0),
      empIds.length > 0 && typeof (this.prisma as any).hrmsLeaveLedger?.findMany === 'function'
        ? this.prisma.hrmsLeaveLedger.findMany({
            where: { workspaceId, employeeId: { in: empIds } },
            select: {
              id: true,
              employeeId: true,
              entryType: true,
              deltaDays: true,
              effectiveDate: true,
              expiresAt: true,
              expiredAt: true,
              attendanceRecordId: true,
              workforceRequestId: true,
            },
          })
        : Promise.resolve([]),
      empIds.length > 0 && typeof (this.prisma as any).leaveRequest?.findMany === 'function'
        ? this.prisma.leaveRequest.findMany({
            where: {
              workspaceId,
              employeeId: { in: empIds },
              status: { in: ['APPROVED', 'PENDING'] },
              startDate: { lte: periodEnd },
              endDate: { gte: periodStart },
            },
            select: {
              id: true,
              employeeId: true,
              leaveType: true,
              status: true,
              durationMode: true,
              halfDaySlot: true,
              startTime: true,
              endTime: true,
              startDate: true,
              endDate: true,
              conflictStatus: true,
            },
          })
        : Promise.resolve([]),
      typeof (this.prisma as any).hrmsPayrollRunItem?.findMany === 'function'
        ? this.prisma.hrmsPayrollRunItem.findMany({
            where: {
              workspaceId,
              payrollRun: { workspaceId, periodKey, runType: 'FULL_AND_FINAL', status: 'FINALIZED', reversedByRunId: null },
            },
            select: { employeeId: true },
          })
        : Promise.resolve([]),
      typeof (this.prisma as any).workspace?.findUnique === 'function'
        ? this.prisma.workspace.findUnique({ where: { id: workspaceId }, select: { timezone: true } })
        : Promise.resolve(null),
      empIds.length > 0 && typeof (this.prisma as any).hrmsWorkforceRequest?.findMany === 'function'
        ? this.prisma.hrmsWorkforceRequest.findMany({
            where: {
              workspaceId,
              employeeId: { in: empIds },
              status: { in: ['APPROVED', 'PENDING'] },
              requestType: { in: ['WORK_FROM_HOME', 'ON_DUTY', 'OVERTIME'] },
              targetDate: { lte: periodEnd },
              OR: [{ endDate: null, targetDate: { gte: periodStart } }, { endDate: { gte: periodStart } }],
            },
            select: { id: true, employeeId: true, requestType: true, status: true, targetDate: true, endDate: true, grantCompOff: true },
          })
        : Promise.resolve([]),
    ]);

    const wsTz = resolveTimeZone(workspaceMeta?.timezone);
    const stdDailyHours = Math.max(1, Number(payrollSettings?.standardDailyHours || 8));
    const stdDailyMinutes = resolveShiftDailyMinutes(null, stdDailyHours);
    const stdWorkingDays = Math.max(1, Number(payrollSettings?.standardWorkingDays || 26));
    const lopDayBasis = String(payrollSettings?.lopDayBasis || 'CALENDAR_DAYS');
    const overtimeMultipliers = {
      weekday: 1.5,
      weekend: Number((payrollSettings as any)?.weekendOvertimeMultiplier || 2.0),
      holiday: Number((payrollSettings as any)?.holidayOvertimeMultiplier || 2.5),
      night: Number((payrollSettings as any)?.nightOvertimeMultiplier || 1.75),
    };
    const shiftsById = new Map<string, any>(
      (allShifts || []).map((s: any) => [
        s.id,
        {
          ...s,
          shiftAllowanceAmount: Number(s.shiftAllowanceAmount || 0),
          nightAllowanceAmount: Number(s.nightAllowanceAmount || 0),
          weekendAllowanceAmount: Number(s.weekendAllowanceAmount || 0),
          holidayAllowanceAmount: Number(s.holidayAllowanceAmount || 0),
          fieldAllowanceAmount: Number(s.fieldAllowanceAmount || 0),
        },
      ]),
    );
    const fnfSettledIds = new Set(fnfSettledItems.map((i) => i.employeeId));
    const compEmpIds = new Set(activeComps.map((c) => c.employeeId));
    const wsLegacyRules = (() => {
      try {
        return wsSettings?.attendanceRules ? JSON.parse(String(wsSettings.attendanceRules)) : {};
      } catch {
        return {};
      }
    })();

    let missingPunchCount = 0;
    let pendingOvertimeApprovalCount = 0;
    let leaveConflictBlockingCount = 0;
    let leaveConflictWarningCount = 0;
    let compOffInconsistencyCount = 0;
    let employeesWithoutCompCount = 0;

    let weeklyOffNums = [6, 7];
    try {
      const parsed = JSON.parse(wsSettings?.weeklyHolidays || '[6,7]');
      if (Array.isArray(parsed)) weeklyOffNums = parsed.map(Number);
    } catch {
      weeklyOffNums = [6, 7];
    }

    const inputMap = new Map(payrollInputs.map((i) => [i.employeeId, i]));
    const rosterMap = new Map<string, any>(
      (publishedRosterEntries || []).map((r: any) => [`${r.employeeId}:${new Date(r.date).toISOString().slice(0, 10)}`, r]),
    );
    const dateKeys = eachDateKey(startKey, endKey);
    let openDiscrepancyCount = 0;
    const todayKey = formatDateKeyInTz(new Date(), wsTz);

    const rows: ComputedEmployeePeriodMetrics[] = employees.map((emp) => {
      const empRecs = attRecords.filter((r) => r.employeeId === emp.id);
      const recByDate = new Map(empRecs.map((r) => [new Date(r.date).toISOString().slice(0, 10), r]));
      const empLeaves = approvedLeaves.filter((l) => l.employeeId === emp.id);
      const empReqs = workforceReqs.filter((w) => w.employeeId === emp.id);
      const empConflictReqs = (allPeriodWorkforceReqsForConflicts || []).filter((w: any) => w.employeeId === emp.id);
      const empPolicy = resolveAttendancePolicy({
        employee: emp,
        policies: workforcePolicies,
        workspaceSettings: wsLegacyRules,
        referenceDate: periodEnd,
      });

      if (!compEmpIds.has(emp.id) && !fnfSettledIds.has(emp.id)) {
        employeesWithoutCompCount += 1;
      }

      const compOffDaysEarned = round2(
        compOffLedgerRows
          .filter((l) => l.employeeId === emp.id)
          .reduce((s, l) => s.plus(Prisma.Decimal.max(dec(0), dec(l.deltaDays))), dec(0)),
      );
      const approvedAdjustmentDays = round2(
        retroRows
          .filter((r) => r.employeeId === emp.id)
          .reduce((s, r) => s.plus(dec(r.deltaPayableDays || 0)), dec(0)),
      );

      const joinKey = emp.joiningDate ? new Date(emp.joiningDate).toISOString().slice(0, 10) : null;
      const exitKey = emp.exitDate ? new Date(emp.exitDate).toISOString().slice(0, 10) : null;

      let activeDaysInPeriod = 0;
      let scheduledDays = 0;
      let workedOnScheduledDays = dec(0);
      let paidOffsAndHolidays = 0;
      let presentDays = 0;
      let halfDays = 0;
      let wfhDays = 0;
      let onDutyDays = 0;
      let paidLeaveDays = dec(0);
      let unpaidLeaveDays = dec(0);
      let holidayDays = 0;
      let weeklyOffDays = 0;
      let absentDays = 0;
      let lopDays = dec(0);
      let payableDays = dec(0);
      let expectedMinutes = 0;
      let totalWorkMinutes = 0;
      let paidBreakMinutes = 0;
      let unpaidBreakMinutes = 0;
      let rawOvertimeMinutes = 0;
      let approvedOvertimeMinutes = 0;
      let weekdayOvertimeMinutes = 0;
      let weekendOvertimeMinutes = 0;
      let holidayOvertimeMinutes = 0;
      let nightOvertimeMinutes = 0;
      let undertimeMinutes = 0;
      let lateMinutes = 0;
      let earlyDepartureMinutes = 0;
      let discrepancyCount = 0;
      let regularizedCount = 0;

      const empHolidaysSet = new Set<string>();
      const paidOtDates = new Set<string>();
      const seenFallbackLeaves = new Set<string>();

      for (const dk of dateKeys) {
        if ((joinKey && dk < joinKey) || (exitKey && dk > exitKey)) continue;
        activeDaysInPeriod += 1;

        const rec: any = recByDate.get(dk);
        const dayLeaves = empLeaves.filter((l) => {
          const ls = new Date(l.startDate).toISOString().slice(0, 10);
          const le = new Date(l.endDate).toISOString().slice(0, 10);
          return ls <= dk && le >= dk;
        });
        const dayLeave = dayLeaves[0];
        const dayOnDuty = empReqs.some(
          (r) =>
            r.requestType === 'ON_DUTY' &&
            r.targetDate &&
            new Date(r.targetDate).toISOString().slice(0, 10) <= dk &&
            new Date(r.endDate || r.targetDate).toISOString().slice(0, 10) >= dk,
        );
        const explicitRoster = rosterMap.get(`${emp.id}:${dk}`);
        const rosterStatus = explicitRoster ? String(explicitRoster.status || '').toUpperCase() : null;
        const rosterOff = rosterStatus === 'OFF' || rosterStatus === 'WEEKLY_OFF';
        const rosterHoliday = rosterStatus === 'HOLIDAY';
        const rosterWorking =
          rosterStatus !== null && ['SCHEDULED', 'MODIFIED', 'SWAPPED', 'REMOTE', 'ON_DUTY'].includes(rosterStatus);

        const isHoliday =
          Boolean(rec?.isHoliday) ||
          rosterHoliday ||
          holidays.some(
            (h) =>
              new Date(h.date).toISOString().slice(0, 10) === dk &&
              (h.calendar?.scopeType === 'WORKSPACE' ||
                (h.calendar?.scopeType === 'BRANCH' && emp.branchId && h.calendar.branchId === emp.branchId) ||
                (h.calendar?.scopeType === 'DEPARTMENT' && emp.departmentId && h.calendar.departmentId === emp.departmentId)),
          );
        if (isHoliday) empHolidaysSet.add(dk);
        const isWeeklyOff =
          Boolean(rec?.isWeeklyOff) ||
          (!isHoliday && (rosterOff || (!rosterWorking && weeklyOffNums.includes(getIsoWeekdayForKey(dk)))));

        if (!isHoliday && !isWeeklyOff) scheduledDays += 1;

        if (rec) {
          if (rec.discrepancyStatus === 'OPEN') {
            discrepancyCount += 1;
            openDiscrepancyCount += 1;
          }
          if (rec.checkInAt && !rec.checkOutAt && dk < todayKey && !['WAIVED', 'RESOLVED'].includes(String(rec.discrepancyStatus || ''))) {
            missingPunchCount += 1;
          }
          if (rec.source === 'REGULARIZATION' || empReqs.some((r) => r.requestType === 'ATTENDANCE_REGULARIZATION' && r.targetDate?.toISOString().slice(0, 10) === dk)) {
            regularizedCount += 1;
          }

          const recExpectedMins = Number(rec.expectedMinutes || stdDailyMinutes);
          expectedMinutes += Number(rec.expectedMinutes || 0);
          totalWorkMinutes += Number(rec.workMinutes || 0);
          paidBreakMinutes += Number(rec.paidBreakMinutes || 0);
          unpaidBreakMinutes += Number(rec.unpaidBreakMinutes || 0);
          const recRawOt = Number(rec.rawOvertimeMinutes || rec.overtimeMinutes || 0);
          const recApprovedOt = Number(rec.approvedOvertimeMinutes || 0);
          const dayOtReq = empReqs
            .filter(
              (r) =>
                r.requestType === 'OVERTIME' &&
                !r.grantCompOff &&
                r.targetDate &&
                new Date(r.targetDate).toISOString().slice(0, 10) === dk,
            )
            .reduce((s, r) => s + Math.max(0, Number((r as any).approvedMinutes ?? r.requestedMinutes ?? 0)), 0);
          const effectiveApprovedOt = Math.max(recApprovedOt, dayOtReq);

          rawOvertimeMinutes += recRawOt;
          approvedOvertimeMinutes += effectiveApprovedOt;
          if (effectiveApprovedOt > 0) {
            paidOtDates.add(dk);
            const catSum =
              Number(rec.weekdayOvertimeMinutes || 0) +
              Number(rec.weekendOvertimeMinutes || 0) +
              Number(rec.holidayOvertimeMinutes || 0) +
              Number(rec.nightOvertimeMinutes || 0);
            if (catSum > 0 && recApprovedOt >= dayOtReq) {
              weekdayOvertimeMinutes += Number(rec.weekdayOvertimeMinutes || 0);
              weekendOvertimeMinutes += Number(rec.weekendOvertimeMinutes || 0);
              holidayOvertimeMinutes += Number(rec.holidayOvertimeMinutes || 0);
              nightOvertimeMinutes += Number(rec.nightOvertimeMinutes || 0);
            } else {
              const cat = categorizeOvertimeMinutes({
                overtimeMinutes: effectiveApprovedOt,
                workStart: rec.checkInAt,
                workEnd: rec.checkOutAt,
                isHoliday,
                isWeeklyOff,
                nightWindowStart: empPolicy.nightWindowStart,
                nightWindowEnd: empPolicy.nightWindowEnd,
                timeZone: wsTz,
                multipliers: overtimeMultipliers,
              });
              weekdayOvertimeMinutes += cat.weekdayMinutes;
              weekendOvertimeMinutes += cat.weekendMinutes;
              holidayOvertimeMinutes += cat.holidayMinutes;
              nightOvertimeMinutes += cat.nightMinutes;
            }
          } else if (
            empPolicy.overtimeEnabled &&
            empPolicy.overtimeRequiresApproval &&
            recRawOt > 0
          ) {
            pendingOvertimeApprovalCount += 1;
          }

          undertimeMinutes += Number(rec.undertimeMinutes || 0);
          lateMinutes += Number(rec.lateMinutes || 0);
          earlyDepartureMinutes += Number(rec.earlyLeaveMinutes || 0);

          if (rec.isOnDuty) onDutyDays += 1;
          if (rec.isWfh || rec.workMode === 'REMOTE') wfhDays += 1;

          if (rec.status === 'HOLIDAY' || isHoliday) {
            holidayDays += 1;
            paidOffsAndHolidays += 1;
          } else if (rec.status === 'WEEKLY_OFF' || isWeeklyOff) {
            weeklyOffDays += 1;
            paidOffsAndHolidays += 1;
          } else if (rec.status === 'HALF_DAY') halfDays += 1;
          else if (['PRESENT', 'LATE', 'REMOTE'].includes(rec.status)) presentDays += 1;
          else if (rec.status === 'ABSENT') absentDays += 1;

          const pUnits = dec(rec.payableUnits ?? 1);
          payableDays = payableDays.plus(pUnits);
          if (!isHoliday && !isWeeklyOff) {
            const pLeaveDay = rec.paidLeaveMinutes
              ? Prisma.Decimal.min(dec(1), dec(rec.paidLeaveMinutes).dividedBy(Math.max(1, recExpectedMins)))
              : dec(0);
            const uLeaveDay = rec.unpaidLeaveMinutes
              ? Prisma.Decimal.min(dec(1), dec(rec.unpaidLeaveMinutes).dividedBy(Math.max(1, recExpectedMins)))
              : dec(0);
            paidLeaveDays = paidLeaveDays.plus(pLeaveDay);
            unpaidLeaveDays = unpaidLeaveDays.plus(uLeaveDay);
            lopDays = lopDays.plus(Prisma.Decimal.max(dec(0), dec(1).minus(pUnits)));
            workedOnScheduledDays = workedOnScheduledDays.plus(Prisma.Decimal.max(dec(0), pUnits.minus(pLeaveDay)));
          }
        } else {
          // Check approved OT request on dates without AttendanceRecord
          const fallbackOtReqs = empReqs.filter(
            (r) =>
              r.requestType === 'OVERTIME' &&
              !r.grantCompOff &&
              r.targetDate &&
              new Date(r.targetDate).toISOString().slice(0, 10) === dk,
          );
          if (fallbackOtReqs.length > 0) {
            const mins = fallbackOtReqs.reduce((s, r) => s + Math.max(0, Number((r as any).approvedMinutes ?? r.requestedMinutes ?? 0)), 0);
            if (mins > 0) {
              approvedOvertimeMinutes += mins;
              paidOtDates.add(dk);
              const firstCat = String((fallbackOtReqs[0] as any)?.overtimeCategory || '').toUpperCase();
              if (firstCat === 'HOLIDAY' || isHoliday) holidayOvertimeMinutes += mins;
              else if (firstCat === 'WEEKEND' || isWeeklyOff) weekendOvertimeMinutes += mins;
              else if (firstCat === 'NIGHT') nightOvertimeMinutes += mins;
              else weekdayOvertimeMinutes += mins;
            }
          }

          // Fallback when AttendanceRecord hasn't been created for dk
          if (isHoliday) {
            holidayDays += 1;
            paidOffsAndHolidays += 1;
            payableDays = payableDays.plus(1);
          } else if (isWeeklyOff) {
            weeklyOffDays += 1;
            paidOffsAndHolidays += 1;
            payableDays = payableDays.plus(1);
          } else if (dayOnDuty) {
            onDutyDays += 1;
            presentDays += 1;
            workedOnScheduledDays = workedOnScheduledDays.plus(1);
            payableDays = payableDays.plus(1);
          } else if (dayLeave && !seenFallbackLeaves.has(dk)) {
            seenFallbackLeaves.add(dk);
            const isPaid = dayLeave.leaveTypeConfig ? dayLeave.leaveTypeConfig.isPaid : dayLeave.leaveType !== 'UNPAID';
            const mode = (dayLeave.durationMode || 'FULL_DAY').toUpperCase();
            const rosterShift = explicitRoster?.shiftId ? shiftsById.get(explicitRoster.shiftId) : null;
            const units = dec(resolveLeaveDurationUnits({
              durationMode: mode,
              totalHours: (dayLeave as any).totalHours,
              startTime: (dayLeave as any).startTime,
              endTime: (dayLeave as any).endTime,
              shiftMinWorkMinutes: rosterShift?.minWorkMinutes ?? null,
              standardDailyHours: stdDailyHours,
            }));
            if (isPaid) {
              paidLeaveDays = paidLeaveDays.plus(units);
              payableDays = payableDays.plus(mode === 'FULL_DAY' ? dec(1) : state.features.attendanceModuleSubscribed ? units : dec(1));
              if (state.features.attendanceModuleSubscribed && mode !== 'FULL_DAY' && dk <= todayKey) {
                lopDays = lopDays.plus(Prisma.Decimal.max(dec(0), dec(1).minus(units)));
              }
            } else {
              unpaidLeaveDays = unpaidLeaveDays.plus(units);
              payableDays = payableDays.plus(Prisma.Decimal.max(dec(0), dec(1).minus(units)));
              lopDays = lopDays.plus(units);
            }
          } else if (state.features.attendanceModuleSubscribed) {
            if (dk <= todayKey) {
              absentDays += 1;
              lopDays = lopDays.plus(1);
            } else {
              workedOnScheduledDays = workedOnScheduledDays.plus(1);
              payableDays = payableDays.plus(1);
            }
          } else {
            workedOnScheduledDays = workedOnScheduledDays.plus(1);
            payableDays = payableDays.plus(1);
          }
        }
      }

      const lateRes = computeLateDeductionDays({
        records: empRecs,
        lateDeduction: empPolicy.lateDeduction,
      });

      const allowances = computeShiftAndWorkAllowances({
        records: empRecs as any[],
        shiftsById,
        activeDaysInPeriod: activeDaysInPeriod || calendarDays,
        totalCalendarDaysInPeriod: calendarDays,
      });

      const unified = computeUnifiedPayableAndLop({
        lopDayBasis,
        calendarDaysInPeriod: calendarDays,
        activeDaysInPeriod: activeDaysInPeriod || calendarDays,
        scheduledWorkingDays: scheduledDays || stdWorkingDays,
        standardWorkingDays: stdWorkingDays,
        rawCalendarPayableDays: Prisma.Decimal.max(dec(0), payableDays).toNumber(),
        rawLopDays: lopDays.toNumber(),
        lateDeductionDays: lateRes.lateDeductionDays,
        workedOnScheduledDays: workedOnScheduledDays.toNumber(),
        paidLeaveDays: paidLeaveDays.toNumber(),
        paidOffsAndHolidays,
      });
      let finalPayableDays = unified.payableDays;
      let finalLopDays = unified.lopDays;

      // Apply manual HrmsPayrollInput overrides when Attendance module isn't authoritative
      const empInput = inputMap.get(emp.id);
      if (empInput && !state.features.attendanceModuleSubscribed) {
        if (empInput.lopDays !== null && empInput.lopDays !== undefined) {
          finalLopDays = round2(dec(empInput.lopDays));
          finalPayableDays = round2(Prisma.Decimal.max(dec(0), dec(unified.basisDays).minus(dec(finalLopDays))));
        }
        if (empInput.payableDays !== null && empInput.payableDays !== undefined) {
          finalPayableDays = round2(dec(empInput.payableDays));
          finalLopDays = round2(Prisma.Decimal.max(dec(0), dec(unified.basisDays).minus(dec(finalPayableDays))));
        }
        if (empInput.paidHours !== null && empInput.paidHours !== undefined) {
          totalWorkMinutes = Math.round(Number(empInput.paidHours) * 60);
        }
        if (empInput.overtimeHours !== null && empInput.overtimeHours !== undefined) {
          approvedOvertimeMinutes = Math.round(Number(empInput.overtimeHours) * 60);
          weekdayOvertimeMinutes = approvedOvertimeMinutes;
          weekendOvertimeMinutes = 0;
          holidayOvertimeMinutes = 0;
          nightOvertimeMinutes = 0;
        }
      }

      // Check leave-attendance conflicts & comp-off ledger integrity for Readiness Center
      const empConflictLeaves = (allPendingOrApprovedLeavesForConflicts || []).filter((l) => l.employeeId === emp.id);
      const firstShiftWithTimes = Array.from(shiftsById.values())[0];
      const empConflicts = classifyLeaveAttendanceConflicts({
        employeeId: emp.id,
        timeZone: wsTz,
        shiftStartTime: firstShiftWithTimes?.startTime || '09:00',
        shiftEndTime: firstShiftWithTimes?.endTime || '18:00',
        leaves: empConflictLeaves,
        records: empRecs,
        holidaysSet: empHolidaysSet,
        weeklyOffDays: weeklyOffNums,
        workforceRequests: empConflictReqs,
      });
      for (const cf of empConflicts) {
        if (cf.resolutionStatus !== 'OPEN') continue;
        if (cf.severity === 'BLOCKING') leaveConflictBlockingCount += 1;
        else leaveConflictWarningCount += 1;
      }

      const empLedgerEntries = (allEmpCompOffLedgers || []).filter((l) => l.employeeId === emp.id);
      const fifo = evaluateCompOffLotsFifo({ entries: empLedgerEntries, asOfDate: periodEnd });
      if (fifo.expiredUnprocessedDays > 0) {
        compOffInconsistencyCount += 1;
      }
      if (!payrollSettings?.overtimePayWithCompOffAllowed) {
        const hasDoubleClaim = empLedgerEntries.some(
          (l) => l.entryType === 'COMP_OFF_CREDIT' && paidOtDates.has(new Date(l.effectiveDate).toISOString().slice(0, 10)),
        );
        if (hasDoubleClaim) compOffInconsistencyCount += 1;
      }

      const payload = {
        employeeId: emp.id,
        employeeCode: emp.employeeCode,
        fullName: emp.fullName,
        departmentId: emp.departmentId ?? null,
        branchId: emp.branchId ?? null,
        calendarDays,
        scheduledDays: round2(scheduledDays),
        presentDays: round2(presentDays),
        halfDays: round2(halfDays),
        wfhDays: round2(wfhDays),
        onDutyDays: round2(onDutyDays),
        paidLeaveDays: round2(paidLeaveDays),
        unpaidLeaveDays: round2(unpaidLeaveDays),
        holidayDays: round2(holidayDays),
        weeklyOffDays: round2(weeklyOffDays),
        compOffDaysEarned,
        absentDays: round2(absentDays),
        lopDays: round2(finalLopDays),
        payableDays: round2(Math.max(0, finalPayableDays)),
        approvedAdjustmentDays,
        expectedMinutes,
        totalWorkMinutes,
        paidBreakMinutes,
        unpaidBreakMinutes,
        rawOvertimeMinutes,
        approvedOvertimeMinutes,
        weekdayOvertimeMinutes,
        weekendOvertimeMinutes,
        holidayOvertimeMinutes,
        nightOvertimeMinutes,
        lateDeductionDays: lateRes.lateDeductionDays,
        lopDayBasisApplied: lopDayBasis,
        shiftAllowanceAmount: allowances.shiftAllowanceAmount,
        nightAllowanceAmount: allowances.nightAllowanceAmount,
        weekendAllowanceAmount: allowances.weekendAllowanceAmount,
        holidayAllowanceAmount: allowances.holidayAllowanceAmount,
        fieldAllowanceAmount: allowances.fieldAllowanceAmount,
        allowanceBreakdownJson: allowances.explanations,
        undertimeMinutes,
        lateMinutes,
        earlyDepartureMinutes,
        discrepancyCount,
        regularizedCount,
      };
      return { ...payload, rowHash: sha256Hex(payload) };
    });

    const readiness = evaluatePeriodReadiness({
      periodKey,
      attendanceModuleSubscribed: state.features.attendanceModuleSubscribed,
      openDiscrepancyCount,
      missingPunchCount,
      leaveConflictBlockingCount,
      leaveConflictWarningCount,
      pendingLeaveCount,
      pendingWorkforceRequestCount,
      pendingVerificationReviewCount,
      pendingOvertimeApprovalCount,
      compOffInconsistencyCount,
      employeesWithoutCompCount,
      unverifiedStatutoryCount,
      pendingRetroCount,
    });

    const totalShiftAllowance = round2(
      rows.reduce(
        (s, r) =>
          s
            .plus(dec(r.shiftAllowanceAmount))
            .plus(dec(r.nightAllowanceAmount))
            .plus(dec(r.weekendAllowanceAmount))
            .plus(dec(r.holidayAllowanceAmount))
            .plus(dec(r.fieldAllowanceAmount)),
        dec(0),
      ),
    );
    const totalApprovedOvertimeHours = round2(rows.reduce((s, r) => s + r.approvedOvertimeMinutes, 0) / 60);

    const summary = {
      periodKey,
      startKey,
      endKey,
      calendarDays,
      lopDayBasis,
      standardWorkingDays: stdWorkingDays,
      standardDailyHours: stdDailyHours,
      employeeCount: rows.length,
      attendanceModuleSubscribed: state.features.attendanceModuleSubscribed,
      openDiscrepancyCount,
      pendingLeaveCount,
      pendingWorkforceRequestCount,
      totalPayableDays: round2(rows.reduce((s, r) => s.plus(dec(r.payableDays)), dec(0))),
      totalLopDays: round2(rows.reduce((s, r) => s.plus(dec(r.lopDays)), dec(0))),
      totalApprovedOvertimeHours,
      totalOvertimePayHours: totalApprovedOvertimeHours,
      weekdayOvertimeHours: round2(rows.reduce((s, r) => s + r.weekdayOvertimeMinutes, 0) / 60),
      weekendOvertimeHours: round2(rows.reduce((s, r) => s + r.weekendOvertimeMinutes, 0) / 60),
      holidayOvertimeHours: round2(rows.reduce((s, r) => s + r.holidayOvertimeMinutes, 0) / 60),
      nightOvertimeHours: round2(rows.reduce((s, r) => s + r.nightOvertimeMinutes, 0) / 60),
      totalShiftAllowance,
      totalWorkHours: round2(rows.reduce((s, r) => s + r.totalWorkMinutes, 0) / 60),
      readiness,
    };

    return {
      periodStart,
      periodEnd,
      openDiscrepancyCount,
      pendingLeaveCount,
      pendingWorkforceRequestCount,
      counts: {
        openDiscrepancyCount,
        missingPunchCount,
        leaveConflictBlockingCount,
        leaveConflictWarningCount,
        pendingLeaveCount,
        pendingWorkforceRequestCount,
        pendingVerificationReviewCount,
        pendingOvertimeApprovalCount,
        compOffInconsistencyCount,
        employeesWithoutCompCount,
        unverifiedStatutoryCount,
        pendingRetroCount,
      },
      readiness,
      totalShiftAllowance,
      totalOvertimePayHours: totalApprovedOvertimeHours,
      rows,
      summary,
    };
  }

  async listPeriods(actorId: string, workspaceId: string) {
    await this.access.assertAnyAccess(
      actorId,
      workspaceId,
      [
        PermissionKey.HRMS_ATTENDANCE_SYNC,
        PermissionKey.HRMS_PAYROLL_PREPARE,
        PermissionKey.HRMS_PAYROLL_APPROVE,
        PermissionKey.HRMS_PAYROLL_VIEW,
        PermissionKey.HRMS_SHIFTS_VIEW,
      ],
    );
    return (this.prisma as any).hrmsAttendancePeriod.findMany({
      where: { workspaceId },
      orderBy: [{ periodKey: 'desc' }],
      take: 24,
    });
  }

  async getPeriodDetail(actorId: string, workspaceId: string, periodKey: string) {
    await this.access.assertAnyAccess(
      actorId,
      workspaceId,
      [
        PermissionKey.HRMS_ATTENDANCE_SYNC,
        PermissionKey.HRMS_PAYROLL_PREPARE,
        PermissionKey.HRMS_PAYROLL_APPROVE,
        PermissionKey.HRMS_PAYROLL_VIEW,
        PermissionKey.HRMS_SHIFTS_VIEW,
      ],
    );
    const { periodKey: cleanKey } = this.parsePeriodKey(periodKey);
    const period = await (this.prisma as any).hrmsAttendancePeriod.findUnique({
      where: { workspaceId_periodKey: { workspaceId, periodKey: cleanKey } },
    });

    if (period?.status === 'LOCKED') {
      const snapshots = await (this.prisma as any).hrmsAttendancePeriodSnapshot.findMany({
        where: { periodId: period.id, version: period.version },
        include: { employee: { select: { id: true, employeeCode: true, fullName: true } } },
        orderBy: [{ employeeCode: 'asc' }],
      });
      return {
        period,
        isLocked: true,
        readiness: period.closingChecklistJson || (period.summaryJson as any)?.readiness || null,
        totalShiftAllowance: Number(period.totalShiftAllowance ?? 0),
        totalOvertimePayHours: Number(period.totalOvertimePayHours ?? 0),
        rows: snapshots.map((s: any) => ({ ...s, fullName: s.employee?.fullName || s.employeeCode })),
        summary: period.summaryJson || {},
        history: await (this.prisma as any).hrmsAttendancePeriodSnapshot.findMany({
          where: { periodId: period.id },
          distinct: ['version'],
          select: { version: true, createdAt: true, isLocked: true },
          orderBy: { version: 'desc' },
        }),
      };
    }

    const live = await this.computeWorkspacePeriodData(workspaceId, cleanKey, false);
    return {
      period: period || null,
      isLocked: false,
      readiness: live.readiness,
      totalShiftAllowance: live.totalShiftAllowance,
      totalOvertimePayHours: live.totalOvertimePayHours,
      rows: live.rows,
      summary: live.summary,
      history: period
        ? await (this.prisma as any).hrmsAttendancePeriodSnapshot.findMany({
            where: { periodId: period.id },
            distinct: ['version'],
            select: { version: true, createdAt: true, isLocked: true },
            orderBy: { version: 'desc' },
          })
        : [],
    };
  }

  async prepareOrReviewPeriod(
    actorId: string,
    workspaceId: string,
    periodKey: string,
    notes?: string,
    options?: { employeeIds?: string[]; departmentId?: string; branchId?: string; teamId?: string },
  ) {
    await this.access.assertAnyAccess(
      actorId,
      workspaceId,
      [
        PermissionKey.HRMS_ATTENDANCE_SYNC,
        PermissionKey.HRMS_PAYROLL_PREPARE,
        PermissionKey.HRMS_SHIFTS_MANAGE,
      ],
      { write: true },
    );

    const { periodKey: cleanKey, periodStart, periodEnd } = this.parsePeriodKey(periodKey);
    const existing = await (this.prisma as any).hrmsAttendancePeriod.findUnique({
      where: { workspaceId_periodKey: { workspaceId, periodKey: cleanKey } },
    });
    if (existing?.status === 'LOCKED') {
      throw new ConflictException({
        code: 'ATTENDANCE_PERIOD_LOCKED',
        message: `Attendance period ${cleanKey} is already locked (v${existing.version}). Reopen the period first before re-preparing.`,
      });
    }

    const live = await this.computeWorkspacePeriodData(workspaceId, cleanKey, true, options);
    const period = await (this.prisma as any).hrmsAttendancePeriod.upsert({
      where: { workspaceId_periodKey: { workspaceId, periodKey: cleanKey } },
      create: {
        workspaceId,
        periodKey: cleanKey,
        periodStart,
        periodEnd,
        status: 'UNDER_REVIEW',
        version: 1,
        employeeCount: live.rows.length,
        openDiscrepancyCount: live.openDiscrepancyCount,
        pendingLeaveCount: live.pendingLeaveCount,
        pendingWorkforceRequestCount: live.pendingWorkforceRequestCount,
        readinessScore: live.readiness.readinessScore,
        closingChecklistJson: live.readiness as unknown as Prisma.InputJsonValue,
        blockerCount: live.readiness.blockerCount,
        warningCount: live.readiness.warningCount,
        totalShiftAllowance: live.totalShiftAllowance,
        totalOvertimePayHours: live.totalOvertimePayHours,
        summaryJson: live.summary as unknown as Prisma.InputJsonValue,
        preparedById: actorId,
        preparedAt: new Date(),
        notes: notes?.trim() || null,
      },
      update: {
        status: existing?.status === 'REOPENED' ? 'REOPENED' : 'UNDER_REVIEW',
        employeeCount: live.rows.length,
        openDiscrepancyCount: live.openDiscrepancyCount,
        pendingLeaveCount: live.pendingLeaveCount,
        pendingWorkforceRequestCount: live.pendingWorkforceRequestCount,
        readinessScore: live.readiness.readinessScore,
        closingChecklistJson: live.readiness as unknown as Prisma.InputJsonValue,
        blockerCount: live.readiness.blockerCount,
        warningCount: live.readiness.warningCount,
        totalShiftAllowance: live.totalShiftAllowance,
        totalOvertimePayHours: live.totalOvertimePayHours,
        summaryJson: live.summary as unknown as Prisma.InputJsonValue,
        preparedById: actorId,
        preparedAt: new Date(),
        ...(notes !== undefined ? { notes: notes.trim() || null } : {}),
      },
    });

    await this.audit.log({
      workspaceId,
      actorId,
      category: 'PAYROLL',
      action: 'ATTENDANCE_PERIOD_REVIEWED',
      resourceType: 'HrmsAttendancePeriod',
      resourceId: period.id,
      summary: `Prepared & reviewed monthly attendance closing for ${cleanKey} (${live.rows.length} employees, readiness ${live.readiness.readinessScore}%)`,
      metadata: {
        periodKey: cleanKey,
        targeted: Boolean(options?.employeeIds?.length || options?.departmentId || options?.branchId || options?.teamId),
        blockers: {
          openDiscrepancyCount: live.openDiscrepancyCount,
          pendingLeaveCount: live.pendingLeaveCount,
          pendingWorkforceRequestCount: live.pendingWorkforceRequestCount,
        },
        readinessScore: live.readiness.readinessScore,
      },
    });

    await this.outbox
      ?.recordEvent({
        eventType: live.readiness.canCloseSafely ? 'hrms.attendance_period.ready' : 'hrms.payroll.readiness_blocked',
        workspaceId,
        actorId,
        resourceType: 'hrms_attendance_period',
        resourceId: period.id,
        resourceVersion: period.version,
        data: {
          periodKey: cleanKey,
          readinessScore: live.readiness.readinessScore,
          blockerCount: live.readiness.blockerCount,
          warningCount: live.readiness.warningCount,
        },
      })
      ?.catch(() => null);

    return { period, rows: live.rows, summary: live.summary, readiness: live.readiness };
  }

  async submitPeriodForApproval(actorId: string, workspaceId: string, periodKey: string, comment?: string) {
    await this.access.assertAnyAccess(
      actorId,
      workspaceId,
      [
        PermissionKey.HRMS_ATTENDANCE_SYNC,
        PermissionKey.HRMS_PAYROLL_PREPARE,
        PermissionKey.HRMS_SHIFTS_MANAGE,
      ],
      { write: true },
    );

    const { periodKey: cleanKey } = this.parsePeriodKey(periodKey);
    const prepared = await this.prepareOrReviewPeriod(actorId, workspaceId, cleanKey, comment);
    const period = prepared.period;

    if (period.openDiscrepancyCount > 0 || period.pendingLeaveCount > 0 || period.pendingWorkforceRequestCount > 0) {
      throw new ConflictException({
        code: 'ATTENDANCE_PERIOD_BLOCKERS',
        message: `Cannot submit ${cleanKey} for closing approval: ${period.openDiscrepancyCount} open attendance discrepancies, ${period.pendingLeaveCount} pending leaves, and ${period.pendingWorkforceRequestCount} pending workforce requests must be resolved first.`,
        blockers: {
          openDiscrepancyCount: period.openDiscrepancyCount,
          pendingLeaveCount: period.pendingLeaveCount,
          pendingWorkforceRequestCount: period.pendingWorkforceRequestCount,
        },
      });
    }

    let approvalRequestId: string | null = period.approvalRequestId;
    if (this.approvalEngine) {
      try {
        const req = await this.approvalEngine.submit(actorId, {
          workspaceId,
          checkpoint: 'STATUS',
          checkpointKey: `attendance_period:${period.id}:v${period.version}`,
          module: 'HRMS',
          entityType: 'HRMS_ATTENDANCE_PERIOD',
          entityId: period.id,
          title: `Monthly Attendance Closing ${cleanKey} (v${period.version})`,
          remarks: comment?.trim() || null,
          idempotencyKey: `hrms_att_period_submit:${period.id}:v${period.version}`,
          pendingChange: {
            type: 'HRMS_WORKFORCE',
            entityType: 'HRMS_ATTENDANCE_PERIOD',
            entityId: period.id,
          },
          skipReadiness: true,
        });
        approvalRequestId = req?.id || null;
      } catch {
        // Fallback allows authorized direct approval route
      }
    }

    const updated = await (this.prisma as any).hrmsAttendancePeriod.update({
      where: { id: period.id },
      data: {
        status: 'PENDING_APPROVAL',
        submittedById: actorId,
        submittedAt: new Date(),
        approvalRequestId,
      },
    });

    await this.audit.log({
      workspaceId,
      actorId,
      category: 'PAYROLL',
      action: 'ATTENDANCE_PERIOD_SUBMITTED',
      resourceType: 'HrmsAttendancePeriod',
      resourceId: period.id,
      summary: `Submitted monthly attendance period ${cleanKey} v${period.version} for closing approval`,
    });

    await this.outbox
      ?.recordEvent({
        eventType: 'attendance.period.closing',
        workspaceId,
        actorId,
        resourceType: 'hrms_attendance_period',
        resourceId: period.id,
        resourceVersion: period.version,
        data: { periodKey: cleanKey, version: period.version },
      })
      ?.catch(() => null);

    return updated;
  }

  async decidePeriodApproval(
    actorId: string,
    workspaceId: string,
    periodKey: string,
    decision: 'APPROVE' | 'REJECT',
    comment?: string,
  ) {
    await this.access.assertAnyAccess(
      actorId,
      workspaceId,
      [
        PermissionKey.HRMS_PAYROLL_APPROVE,
        PermissionKey.HRMS_ATTENDANCE_SYNC,
        PermissionKey.HRMS_SHIFTS_MANAGE,
      ],
      { write: true },
    );

    const { periodKey: cleanKey } = this.parsePeriodKey(periodKey);
    const period = await (this.prisma as any).hrmsAttendancePeriod.findUnique({
      where: { workspaceId_periodKey: { workspaceId, periodKey: cleanKey } },
    });
    if (!period) throw new NotFoundException({ code: 'PERIOD_NOT_FOUND', message: `Attendance period ${cleanKey} not found.` });
    if (period.status === 'LOCKED') {
      throw new ConflictException({ code: 'ATTENDANCE_PERIOD_LOCKED', message: 'Locked attendance periods cannot be re-decided without reopening.' });
    }
    if (!['UNDER_REVIEW', 'PENDING_APPROVAL', 'REOPENED'].includes(period.status)) {
      throw new ConflictException({ code: 'INVALID_PERIOD_TRANSITION', message: `Cannot decide period in status ${period.status}.` });
    }

    // The approval engine has the final word: its refusals are never overridden here.
    const linked = await decideLinkedApproval(
      { prisma: this.prisma, engine: this.approvalEngine },
      { actorId, workspaceId, approvalRequestId: period.approvalRequestId, decision, comment },
    );
    if (linked.outcome === 'IN_REVIEW') return period;

    return this.reconcilePeriodApproval(period.id, decision === 'APPROVE' ? 'APPROVED' : 'REJECTED', actorId, comment);
  }

  async reconcilePeriodApproval(
    periodId: string,
    outcome: 'APPROVED' | 'REJECTED' | 'CANCELLED',
    actorId: string | null,
    comment?: string | null,
  ) {
    const period = await (this.prisma as any).hrmsAttendancePeriod.findUnique({ where: { id: periodId } });
    if (!period) return null;
    if (period.status === 'LOCKED') return period;

    const nextStatus = outcome === 'APPROVED' ? 'APPROVED' : 'UNDER_REVIEW';
    const updated = await (this.prisma as any).hrmsAttendancePeriod.update({
      where: { id: period.id },
      data: {
        status: nextStatus,
        ...(outcome === 'APPROVED' ? { approvedById: actorId, approvedAt: new Date() } : {}),
        ...(comment ? { notes: `${period.notes ? `${period.notes}\n` : ''}${outcome}: ${comment}` } : {}),
      },
    });

    await this.audit.log({
      workspaceId: period.workspaceId,
      actorId,
      category: 'PAYROLL',
      action: outcome === 'APPROVED' ? 'ATTENDANCE_PERIOD_APPROVED' : 'ATTENDANCE_PERIOD_REJECTED',
      resourceType: 'HrmsAttendancePeriod',
      resourceId: period.id,
      summary: `Monthly attendance period ${period.periodKey} v${period.version} ${outcome.toLowerCase()}`,
    });

    return updated;
  }

  async lockPeriod(actorId: string, workspaceId: string, periodKey: string) {
    await this.access.assertAnyAccess(
      actorId,
      workspaceId,
      [
        PermissionKey.HRMS_PAYROLL_APPROVE,
        PermissionKey.HRMS_ATTENDANCE_SYNC,
        PermissionKey.HRMS_SHIFTS_MANAGE,
      ],
      { write: true },
    );

    const { periodKey: cleanKey } = this.parsePeriodKey(periodKey);
    const existing = await (this.prisma as any).hrmsAttendancePeriod.findUnique({
      where: { workspaceId_periodKey: { workspaceId, periodKey: cleanKey } },
    });
    if (!existing) throw new NotFoundException({ code: 'PERIOD_NOT_FOUND', message: `Attendance period ${cleanKey} has not been prepared.` });
    if (existing.status === 'LOCKED') return existing;
    if (existing.status !== 'APPROVED') {
      throw new ConflictException({
        code: 'ATTENDANCE_PERIOD_NOT_APPROVED',
        message: `Attendance period ${cleanKey} must be APPROVED before locking and freezing payroll snapshots.`,
      });
    }

    const live = await this.computeWorkspacePeriodData(workspaceId, cleanKey, true);
    if (live.openDiscrepancyCount > 0 || live.pendingLeaveCount > 0 || live.pendingWorkforceRequestCount > 0) {
      throw new ConflictException({
        code: 'ATTENDANCE_PERIOD_BLOCKERS',
        message: `Cannot lock ${cleanKey}: ${live.openDiscrepancyCount} open attendance discrepancies, ${live.pendingLeaveCount} pending leaves, and ${live.pendingWorkforceRequestCount} pending workforce requests must be resolved before locking.`,
        blockers: {
          openDiscrepancyCount: live.openDiscrepancyCount,
          pendingLeaveCount: live.pendingLeaveCount,
          pendingWorkforceRequestCount: live.pendingWorkforceRequestCount,
        },
      });
    }

    const now = new Date();
    const snapshotHash = sha256Hex({ periodKey: cleanKey, version: existing.version, rows: live.rows.map((r) => r.rowHash) });

    const locked = await this.prisma.$transaction(async (tx) => {
      await (tx as any).hrmsAttendancePeriodSnapshot.deleteMany({
        where: { periodId: existing.id, version: existing.version },
      });

      for (const r of live.rows) {
        await (tx as any).hrmsAttendancePeriodSnapshot.create({
          data: {
            workspaceId,
            periodId: existing.id,
            periodKey: cleanKey,
            version: existing.version,
            employeeId: r.employeeId,
            employeeCode: r.employeeCode,
            departmentId: r.departmentId,
            branchId: r.branchId,
            calendarDays: r.calendarDays,
            scheduledDays: r.scheduledDays,
            presentDays: r.presentDays,
            halfDays: r.halfDays,
            wfhDays: r.wfhDays,
            onDutyDays: r.onDutyDays,
            paidLeaveDays: r.paidLeaveDays,
            unpaidLeaveDays: r.unpaidLeaveDays,
            holidayDays: r.holidayDays,
            weeklyOffDays: r.weeklyOffDays,
            compOffDaysEarned: r.compOffDaysEarned,
            absentDays: r.absentDays,
            lopDays: r.lopDays,
            payableDays: r.payableDays,
            approvedAdjustmentDays: r.approvedAdjustmentDays,
            expectedMinutes: r.expectedMinutes,
            totalWorkMinutes: r.totalWorkMinutes,
            paidBreakMinutes: r.paidBreakMinutes,
            unpaidBreakMinutes: r.unpaidBreakMinutes,
            rawOvertimeMinutes: r.rawOvertimeMinutes,
            approvedOvertimeMinutes: r.approvedOvertimeMinutes,
            weekdayOvertimeMinutes: r.weekdayOvertimeMinutes,
            weekendOvertimeMinutes: r.weekendOvertimeMinutes,
            holidayOvertimeMinutes: r.holidayOvertimeMinutes,
            nightOvertimeMinutes: r.nightOvertimeMinutes,
            lateDeductionDays: r.lateDeductionDays,
            lopDayBasisApplied: r.lopDayBasisApplied,
            shiftAllowanceAmount: r.shiftAllowanceAmount,
            nightAllowanceAmount: r.nightAllowanceAmount,
            weekendAllowanceAmount: r.weekendAllowanceAmount,
            holidayAllowanceAmount: r.holidayAllowanceAmount,
            fieldAllowanceAmount: r.fieldAllowanceAmount,
            allowanceBreakdownJson: r.allowanceBreakdownJson as unknown as Prisma.InputJsonValue,
            undertimeMinutes: r.undertimeMinutes,
            lateMinutes: r.lateMinutes,
            earlyDepartureMinutes: r.earlyDepartureMinutes,
            discrepancyCount: r.discrepancyCount,
            regularizedCount: r.regularizedCount,
            breakdownJson: r as unknown as Prisma.InputJsonValue,
            rowHash: r.rowHash,
            isLocked: true,
          },
        });
      }

      await (tx.attendanceRecord as any).updateMany({
        where: { workspaceId, date: { gte: live.periodStart, lte: live.periodEnd } },
        data: { lockedPeriodId: existing.id, periodLockedAt: now, updatedAt: now },
      });

      const lockedTimestamp = new Date();
      return (tx as any).hrmsAttendancePeriod.update({
        where: { id: existing.id },
        data: {
          status: 'LOCKED',
          lockedById: actorId,
          lockedAt: lockedTimestamp,
          employeeCount: live.rows.length,
          openDiscrepancyCount: 0,
          readinessScore: live.readiness.readinessScore,
          closingChecklistJson: live.readiness as unknown as Prisma.InputJsonValue,
          blockerCount: live.readiness.blockerCount,
          warningCount: live.readiness.warningCount,
          totalShiftAllowance: live.totalShiftAllowance,
          totalOvertimePayHours: live.totalOvertimePayHours,
          snapshotHash,
          summaryJson: live.summary as unknown as Prisma.InputJsonValue,
        },
      });
    });

    await this.audit.log({
      workspaceId,
      actorId,
      category: 'PAYROLL',
      action: 'ATTENDANCE_PERIOD_LOCKED',
      resourceType: 'HrmsAttendancePeriod',
      resourceId: existing.id,
      summary: `Locked monthly attendance period ${cleanKey} v${existing.version} (${live.rows.length} employee snapshots, SHA-256 ${snapshotHash.slice(0, 12)})`,
      metadata: { periodKey: cleanKey, version: existing.version, snapshotHash },
    });

    await this.outbox
      ?.recordEvent({
        eventType: 'attendance.period.locked',
        workspaceId,
        actorId,
        resourceType: 'hrms_attendance_period',
        resourceId: existing.id,
        resourceVersion: existing.version,
        data: { periodKey: cleanKey, version: existing.version, snapshotHash, employeeCount: live.rows.length },
      })
      ?.catch(() => null);

    await this.outbox
      ?.recordEvent({
        eventType: 'hrms.attendance_period.locked',
        workspaceId,
        actorId,
        resourceType: 'hrms_attendance_period',
        resourceId: existing.id,
        resourceVersion: existing.version,
        data: {
          periodKey: cleanKey,
          version: existing.version,
          snapshotHash,
          employeeCount: live.rows.length,
          totalShiftAllowance: live.totalShiftAllowance,
          totalOvertimePayHours: live.totalOvertimePayHours,
        },
      })
      ?.catch(() => null);

    return locked;
  }

  async reopenPeriod(actorId: string, workspaceId: string, periodKey: string, reason: string) {
    await this.access.assertAnyAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_PAYROLL_APPROVE, PermissionKey.HRMS_ATTENDANCE_SYNC, PermissionKey.HRMS_SHIFTS_MANAGE],
      { write: true },
    );

    const cleanReason = (reason || '').trim();
    if (cleanReason.length < 5) {
      throw new BadRequestException({
        code: 'REOPEN_REASON_REQUIRED',
        message: 'A clear audit reason (at least 5 characters) is required to reopen a locked attendance period.',
      });
    }

    const { periodKey: cleanKey, periodStart, periodEnd } = this.parsePeriodKey(periodKey);
    const existing = await (this.prisma as any).hrmsAttendancePeriod.findUnique({
      where: { workspaceId_periodKey: { workspaceId, periodKey: cleanKey } },
    });
    if (!existing) throw new NotFoundException({ code: 'PERIOD_NOT_FOUND', message: `Attendance period ${cleanKey} not found.` });
    if (existing.status !== 'LOCKED') {
      throw new ConflictException({
        code: 'PERIOD_NOT_LOCKED',
        message: `Attendance period ${cleanKey} is currently ${existing.status}, not LOCKED.`,
      });
    }

    const activeFinalizedRun = await this.prisma.hrmsPayrollRun.findFirst({
      where: { workspaceId, periodKey: cleanKey, status: 'FINALIZED', reversedByRunId: null },
      select: { id: true, runNumber: true },
    });
    if (activeFinalizedRun) {
      throw new ConflictException({
        code: 'FINALIZED_PAYROLL_BLOCKS_REOPEN',
        message: `Cannot reopen attendance period ${cleanKey} because payroll run ${activeFinalizedRun.runNumber} is FINALIZED. Reverse that payroll run or process retro adjustments instead.`,
      });
    }

    const nextVersion = (existing.version || 1) + 1;
    const reopened = await this.prisma.$transaction(async (tx) => {
      await (tx as any).hrmsAttendancePeriodSnapshot.updateMany({
        where: { periodId: existing.id, version: existing.version },
        data: { isLocked: false },
      });

      await (tx.attendanceRecord as any).updateMany({
        where: {
          workspaceId,
          date: { gte: periodStart, lte: periodEnd },
          lockedPeriodId: existing.id,
          payrollLockedAt: null,
        },
        data: { lockedPeriodId: null, periodLockedAt: null },
      });

      return (tx as any).hrmsAttendancePeriod.update({
        where: { id: existing.id },
        data: {
          status: 'REOPENED',
          version: nextVersion,
          reopenedById: actorId,
          reopenedAt: new Date(),
          reopenReason: cleanReason,
          reopenCount: (existing.reopenCount || 0) + 1,
        },
      });
    });

    await this.audit.log({
      workspaceId,
      actorId,
      category: 'PAYROLL',
      action: 'ATTENDANCE_PERIOD_REOPENED',
      resourceType: 'HrmsAttendancePeriod',
      resourceId: existing.id,
      summary: `Controlled reopen of attendance period ${cleanKey} (next snapshot v${nextVersion}): ${cleanReason}`,
      metadata: { periodKey: cleanKey, previousVersion: existing.version, nextVersion, reason: cleanReason },
    });

    await this.outbox
      ?.recordEvent({
        eventType: 'attendance.period.reopened',
        workspaceId,
        actorId,
        resourceType: 'hrms_attendance_period',
        resourceId: existing.id,
        resourceVersion: nextVersion,
        data: { periodKey: cleanKey, nextVersion, reason: cleanReason },
      })
      ?.catch(() => null);

    return reopened;
  }

  async verifyPeriodSnapshotIntegrity(actorId: string, workspaceId: string, periodKey: string, version?: number) {
    await this.access.assertAnyAccess(
      actorId,
      workspaceId,
      [
        PermissionKey.HRMS_ATTENDANCE_SYNC,
        PermissionKey.HRMS_PAYROLL_VIEW,
        PermissionKey.HRMS_PAYROLL_PREPARE,
        PermissionKey.HRMS_PAYROLL_APPROVE,
        PermissionKey.HRMS_SHIFTS_VIEW,
      ],
    );

    const { periodKey: cleanKey, periodStart, periodEnd } = this.parsePeriodKey(periodKey);
    const period = await (this.prisma as any).hrmsAttendancePeriod.findUnique({
      where: { workspaceId_periodKey: { workspaceId, periodKey: cleanKey } },
    });
    if (!period) {
      throw new NotFoundException({ code: 'PERIOD_NOT_FOUND', message: `Attendance period ${cleanKey} not found.` });
    }

    const targetVersion = version && Number.isFinite(version) ? Number(version) : Number(period.version || 1);
    const snapshots = await (this.prisma as any).hrmsAttendancePeriodSnapshot.findMany({
      where: { periodId: period.id, version: targetVersion },
      include: { employee: { select: { employeeCode: true, fullName: true } } },
      orderBy: [{ employeeCode: 'asc' }, { employee: { fullName: 'asc' } }],
    });

    const mismatchedRows: Array<{ employeeId: string; employeeCode: string; expectedHash: string; actualHash: string }> = [];
    for (const s of snapshots) {
      const payload = {
        employeeId: s.employeeId,
        employeeCode: s.employeeCode,
        fullName: s.breakdownJson?.fullName ?? s.employee?.fullName ?? s.employeeCode,
        departmentId: s.departmentId ?? null,
        branchId: s.branchId ?? null,
        calendarDays: Number(s.calendarDays),
        scheduledDays: round2(Number(s.scheduledDays)),
        presentDays: round2(Number(s.presentDays)),
        halfDays: round2(Number(s.halfDays)),
        wfhDays: round2(Number(s.wfhDays)),
        onDutyDays: round2(Number(s.onDutyDays)),
        paidLeaveDays: round2(Number(s.paidLeaveDays)),
        unpaidLeaveDays: round2(Number(s.unpaidLeaveDays)),
        holidayDays: round2(Number(s.holidayDays)),
        weeklyOffDays: round2(Number(s.weeklyOffDays)),
        compOffDaysEarned: round2(Number(s.compOffDaysEarned)),
        absentDays: round2(Number(s.absentDays)),
        lopDays: round2(Number(s.lopDays)),
        payableDays: round2(Number(s.payableDays)),
        approvedAdjustmentDays: round2(Number(s.approvedAdjustmentDays)),
        expectedMinutes: Number(s.expectedMinutes),
        totalWorkMinutes: Number(s.totalWorkMinutes),
        paidBreakMinutes: Number(s.paidBreakMinutes),
        unpaidBreakMinutes: Number(s.unpaidBreakMinutes),
        rawOvertimeMinutes: Number(s.rawOvertimeMinutes),
        approvedOvertimeMinutes: Number(s.approvedOvertimeMinutes),
        weekdayOvertimeMinutes: Number(s.weekdayOvertimeMinutes || 0),
        weekendOvertimeMinutes: Number(s.weekendOvertimeMinutes || 0),
        holidayOvertimeMinutes: Number(s.holidayOvertimeMinutes || 0),
        nightOvertimeMinutes: Number(s.nightOvertimeMinutes || 0),
        lateDeductionDays: round2(Number(s.lateDeductionDays || 0)),
        lopDayBasisApplied: String(s.lopDayBasisApplied || 'CALENDAR_DAYS'),
        shiftAllowanceAmount: round2(Number(s.shiftAllowanceAmount || 0)),
        nightAllowanceAmount: round2(Number(s.nightAllowanceAmount || 0)),
        weekendAllowanceAmount: round2(Number(s.weekendAllowanceAmount || 0)),
        holidayAllowanceAmount: round2(Number(s.holidayAllowanceAmount || 0)),
        fieldAllowanceAmount: round2(Number(s.fieldAllowanceAmount || 0)),
        allowanceBreakdownJson: Array.isArray(s.allowanceBreakdownJson) ? s.allowanceBreakdownJson : [],
        undertimeMinutes: Number(s.undertimeMinutes),
        lateMinutes: Number(s.lateMinutes),
        earlyDepartureMinutes: Number(s.earlyDepartureMinutes),
        discrepancyCount: Number(s.discrepancyCount),
        regularizedCount: Number(s.regularizedCount),
      };
      const computed = sha256Hex(payload);
      if (computed !== s.rowHash) {
        mismatchedRows.push({
          employeeId: s.employeeId,
          employeeCode: s.employeeCode,
          expectedHash: s.rowHash,
          actualHash: computed,
        });
      }
    }

    const computedPeriodHash =
      snapshots.length > 0
        ? sha256Hex({ periodKey: cleanKey, version: targetVersion, rows: snapshots.map((s: any) => s.rowHash) })
        : null;
    const periodHashValid =
      targetVersion === period.version && period.snapshotHash
        ? computedPeriodHash === period.snapshotHash
        : snapshots.length > 0;

    const postLockModifiedCount =
      period.lockedAt
        ? await this.prisma.attendanceRecord.count({
            where: {
              workspaceId,
              date: { gte: periodStart, lte: periodEnd },
              updatedAt: { gt: period.lockedAt },
            },
          })
        : 0;

    let versionDiff: Array<{
      employeeId: string;
      employeeCode: string;
      fullName: string;
      prevPayableDays: number;
      currentPayableDays: number;
      deltaPayableDays: number;
      prevOvertimeMinutes: number;
      currentOvertimeMinutes: number;
      deltaOvertimeMinutes: number;
    }> = [];
    if (targetVersion > 1) {
      const prevSnaps = await (this.prisma as any).hrmsAttendancePeriodSnapshot.findMany({
        where: { periodId: period.id, version: targetVersion - 1 },
        include: { employee: { select: { fullName: true } } },
      });
      const prevMap = new Map<string, any>(prevSnaps.map((p: any) => [p.employeeId, p]));
      for (const cur of snapshots) {
        const p = prevMap.get(cur.employeeId);
        const deltaDays = roundDec(dec(cur.payableDays).minus(dec(p?.payableDays ?? cur.payableDays)), 2).toNumber();
        const deltaOt = Number(cur.approvedOvertimeMinutes) - Number(p?.approvedOvertimeMinutes ?? cur.approvedOvertimeMinutes);
        if (Math.abs(deltaDays) > 0 || Math.abs(deltaOt) > 0) {
          versionDiff.push({
            employeeId: cur.employeeId,
            employeeCode: cur.employeeCode,
            fullName: cur.employee?.fullName || cur.employeeCode,
            prevPayableDays: Number(p?.payableDays ?? 0),
            currentPayableDays: Number(cur.payableDays),
            deltaPayableDays: deltaDays,
            prevOvertimeMinutes: Number(p?.approvedOvertimeMinutes ?? 0),
            currentOvertimeMinutes: Number(cur.approvedOvertimeMinutes),
            deltaOvertimeMinutes: deltaOt,
          });
        }
      }
    }

    return {
      periodKey: cleanKey,
      status: period.status,
      version: targetVersion,
      snapshotCount: snapshots.length,
      storedSnapshotHash: period.snapshotHash || null,
      computedPeriodHash,
      periodHashValid,
      rowIntegrityValid: mismatchedRows.length === 0,
      integrityPassed: mismatchedRows.length === 0 && (period.status !== 'LOCKED' || periodHashValid),
      mismatchedRows,
      postLockModifiedCount,
      versionDiff,
    };
  }
}
