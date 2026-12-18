import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { dec, roundDec } from '../../../common/utils/decimal.util';
import { PrismaService } from '../../../core/database/prisma.service';
import { PermissionKey, PermissionScope } from '../../rbac/constants/permissions.constant';
import { OutboxService } from '../../events/services/outbox.service';
import { AttendanceReconciliationService } from '../../hr/services/attendance-reconciliation.service';
import {
  AdjustCompOffLedgerDto,
  ConsistencyRepairDto,
  ResolveLeaveConflictDto,
  SalaryImpactPreviewDto,
} from '../dto/hrms-part10.dto';
import {
  D,
  EmployeeStatutoryConfig,
  calculatePayrollItem,
  roundMoney,
  toMoneyString,
} from '../domain/payroll-calculator';
import {
  classifyLeaveAttendanceConflicts,
  computeAttendanceTaskUtilization,
  evaluateCompOffLotsFifo,
  resolveProrationBasisDays,
} from '../domain/hrms-attendance-integration.domain';
import { eachDateKey, resolveTimeZone } from '../domain/workforce-calculator';
import { HrmsAccessService } from './hrms-access.service';
import { HrmsAttendancePeriodService } from './hrms-attendance-period.service';
import { HrmsAuditService } from './hrms-audit.service';
import { HrmsCompensationService } from './hrms-compensation.service';
import { HrmsLeaveService } from './hrms-leave.service';
import { HrmsStatutoryService } from './hrms-statutory.service';

@Injectable()
export class HrmsWorkforceIntegrationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: HrmsAccessService,
    private readonly audit: HrmsAuditService,
    private readonly statutory: HrmsStatutoryService,
    private readonly compensation: HrmsCompensationService,
    private readonly attendancePeriods: HrmsAttendancePeriodService,
    private readonly hrmsLeave: HrmsLeaveService,
    @Optional() private readonly attendanceReconciliation?: AttendanceReconciliationService,
    @Optional() private readonly outbox?: OutboxService,
  ) {}

  private parsePeriodRange(periodKey?: string) {
    const cleanKey = (periodKey || new Date().toISOString().slice(0, 7)).trim();
    const match = /^(\d{4})-(\d{2})$/.exec(cleanKey);
    if (!match) {
      throw new BadRequestException({ code: 'INVALID_PERIOD_KEY', message: 'periodKey must follow YYYY-MM format.' });
    }
    const year = Number(match[1]);
    const month = Number(match[2]);
    if (month < 1 || month > 12) {
      throw new BadRequestException({ code: 'INVALID_PERIOD_KEY', message: 'periodKey month must be 01-12.' });
    }
    const periodStart = new Date(Date.UTC(year, month - 1, 1));
    const periodEnd = new Date(Date.UTC(year, month, 0, 23, 59, 59, 999));
    const startDayMs = Date.UTC(periodStart.getUTCFullYear(), periodStart.getUTCMonth(), periodStart.getUTCDate());
    const endDayMs = Date.UTC(periodEnd.getUTCFullYear(), periodEnd.getUTCMonth(), periodEnd.getUTCDate());
    const calendarDays = Math.max(1, Math.floor((endDayMs - startDayMs) / 86_400_000) + 1);
    return { periodKey: cleanKey, year, month, periodStart, periodEnd, calendarDays };
  }

  // ============================================================================
  // 1. Authorized Attendance-to-Payroll Salary Impact Preview Simulator (§11)
  // ============================================================================

  async previewSalaryImpact(actorId: string, workspaceId: string, dto: SalaryImpactPreviewDto) {
    await this.access.assertPayrollAccess(
      actorId,
      workspaceId,
      [
        PermissionKey.HRMS_PAYROLL_VIEW,
        PermissionKey.HRMS_PAYROLL_PREPARE,
        PermissionKey.HRMS_PAYROLL_APPROVE,
        PermissionKey.HRMS_COMPENSATION_VIEW,
      ],
      { feature: 'hrms_payroll' },
    );

    const { periodKey, year, month, periodStart, periodEnd, calendarDays } = this.parsePeriodRange(dto.periodKey);

    const employee = await this.prisma.employee.findFirst({
      where: { id: dto.employeeId, workspaceId, deletedAt: null },
      include: {
        branch: { select: { id: true, name: true, state: true } },
        department: { select: { id: true, name: true } },
        compensations: {
          where: { status: 'ACTIVE', effectiveFrom: { lte: periodEnd } },
          orderBy: { version: 'desc' },
          take: 1,
        },
      },
    });
    if (!employee) {
      throw new NotFoundException({ code: 'EMPLOYEE_NOT_FOUND', message: 'Employee not found in workspace.' });
    }

    const [statResolved, periodComputed, priorYtd] = await Promise.all([
      this.statutory.resolveEffectiveStatutoryRules(workspaceId, periodEnd, false),
      this.attendancePeriods.previewPeriodData(workspaceId, periodKey, false, { employeeIds: [employee.id] }),
      this.prisma.hrmsPayrollRunItem.findMany({
        where: {
          workspaceId,
          employeeId: employee.id,
          payrollRun: {
            status: 'FINALIZED',
            reversedByRunId: null,
            runType: { not: 'REVERSAL' },
            periodKey: { lt: periodKey },
          },
        },
        select: { grossPay: true, tdsDeduction: true },
      }),
    ]);

    const settings = statResolved.settings;
    const comp = employee.compensations[0] || null;
    const metric = periodComputed.rows[0] || null;
    const basisDays = resolveProrationBasisDays({
      lopDayBasis: String(settings.lopDayBasis || 'CALENDAR_DAYS'),
      calendarDaysInPeriod: calendarDays,
      standardWorkingDays: Number(settings.standardWorkingDays || 26),
    });

    if (!comp) {
      return {
        periodKey,
        employee: {
          id: employee.id,
          employeeCode: employee.employeeCode,
          fullName: employee.fullName,
          department: employee.department?.name || null,
        },
        hasCompensation: false,
        lopDayBasis: settings.lopDayBasis,
        basisDays,
        baseline: null,
        simulated: null,
        deltas: null,
      };
    }

    const components = this.compensation.openCompensationComponents(workspaceId, employee.id, comp.componentsEncrypted);
    const empStat = ((comp.statutoryConfig as EmployeeStatutoryConfig | null) || {}) as EmployeeStatutoryConfig;
    const ytdTaxable = priorYtd.reduce((s, y) => s.plus(D(y.grossPay)), D(0));
    const ytdTds = priorYtd.reduce((s, y) => s.plus(D(y.tdsDeduction)), D(0));
    const stdDailyHours = Number(settings.standardDailyHours || 8);

    const basePayable = metric ? Number(metric.payableDays) : basisDays;
    const baseLop = metric ? Number(metric.lopDays) : 0;
    const baseWdOtHrs = metric ? Number((metric.weekdayOvertimeMinutes || 0) / 60) : 0;
    const baseWkOtHrs = metric ? Number((metric.weekendOvertimeMinutes || 0) / 60) : 0;
    const baseHolOtHrs = metric ? Number((metric.holidayOvertimeMinutes || 0) / 60) : 0;
    const baseNgOtHrs = metric ? Number((metric.nightOvertimeMinutes || 0) / 60) : 0;
    const baseOtHrs = metric ? Number((metric.approvedOvertimeMinutes || 0) / 60) : 0;
    const baseShiftAllow = metric ? Number(metric.shiftAllowanceAmount || 0) : 0;
    const baseNightAllow = metric ? Number(metric.nightAllowanceAmount || 0) : 0;
    const baseWeekendAllow = metric ? Number(metric.weekendAllowanceAmount || 0) : 0;
    const baseHolidayAllow = metric ? Number(metric.holidayAllowanceAmount || 0) : 0;
    const baseFieldAllow = metric ? Number(metric.fieldAllowanceAmount || 0) : 0;

    const runCalc = (params: {
      payableDays: number;
      lopDays: number;
      overtimeHours: number;
      weekdayOvertimeHours: number;
      weekendOvertimeHours: number;
      holidayOvertimeHours: number;
      nightOvertimeHours: number;
      shiftAllowanceAmount: number;
      nightAllowanceAmount: number;
      weekendAllowanceAmount: number;
      holidayAllowanceAmount: number;
      fieldAllowanceAmount: number;
      bonusAmount?: number;
      incentiveAmount?: number;
      adhocEarnings?: number;
      adhocDeductions?: number;
    }) => {
      const calc = calculatePayrollItem({
        wageType: (comp.wageType as any) || 'MONTHLY',
        annualCtc: comp.annualCtc,
        monthlyGrossTarget: comp.monthlyGross,
        hourlyRate: comp.hourlyRate,
        dailyRate: comp.dailyRate,
        overtimeHourlyMultiplier: comp.overtimeHourlyMultiplier,
        weekendOvertimeMultiplier: (settings as any).weekendOvertimeMultiplier ?? 2.0,
        holidayOvertimeMultiplier: (settings as any).holidayOvertimeMultiplier ?? 2.5,
        nightOvertimeMultiplier: (settings as any).nightOvertimeMultiplier ?? 1.75,
        weekdayOvertimeHours: params.weekdayOvertimeHours,
        weekendOvertimeHours: params.weekendOvertimeHours,
        holidayOvertimeHours: params.holidayOvertimeHours,
        nightOvertimeHours: params.nightOvertimeHours,
        shiftAllowanceAmount: params.shiftAllowanceAmount,
        nightAllowanceAmount: params.nightAllowanceAmount,
        weekendAllowanceAmount: params.weekendAllowanceAmount,
        holidayAllowanceAmount: params.holidayAllowanceAmount,
        fieldAllowanceAmount: params.fieldAllowanceAmount,
        lopDayBasis: (settings.lopDayBasis as any) || 'CALENDAR_DAYS',
        roundingMode: (settings.roundingMode as any) || 'NEAREST_UNIT',
        calendarDays,
        workingDays: settings.standardWorkingDays,
        payableDays: params.payableDays,
        lopDays: params.lopDays,
        paidHours: D(params.payableDays).times(D(stdDailyHours)),
        overtimeHours: params.overtimeHours,
        standardDailyHours: stdDailyHours,
        components,
        incentiveAmount: params.incentiveAmount || 0,
        bonusAmount: params.bonusAmount || 0,
        adhocEarnings: params.adhocEarnings || 0,
        adhocDeductions: params.adhocDeductions || 0,
        statutoryEnabled: settings.statutoryEnabled,
        calendarMonth: month,
        branchState: employee.branch?.state || null,
        empStatutory: { ...empStat, taxRegime: (comp.taxRegime as any) || empStat.taxRegime || 'NEW' },
        pfRule: (statResolved.rules.pf?.config as any) || null,
        esiRule: (statResolved.rules.esi?.config as any) || null,
        ptRule: (statResolved.rules.pt?.config as any) || null,
        tdsRule: (statResolved.rules.tds?.config as any) || null,
        ytdTaxableBeforePeriod: ytdTaxable,
        ytdTdsBeforePeriod: ytdTds,
      });
      return {
        payableDays: params.payableDays,
        lopDays: params.lopDays,
        overtimeHours: params.overtimeHours,
        basicPay: toMoneyString(calc.basicPay),
        grossPay: toMoneyString(calc.grossPay),
        totalEarnings: toMoneyString(calc.totalEarnings),
        pfEmployee: toMoneyString(calc.pfEmployee),
        esiEmployee: toMoneyString(calc.esiEmployee),
        ptDeduction: toMoneyString(calc.ptDeduction),
        tdsDeduction: toMoneyString(calc.tdsDeduction),
        totalDeductions: toMoneyString(calc.totalDeductions),
        netPay: toMoneyString(calc.netPay),
        ctcForPeriod: toMoneyString(calc.ctcForPeriod),
        earningsLines: calc.earningsLines,
        deductionLines: calc.deductionLines,
      };
    };

    const baseline = runCalc({
      payableDays: basePayable,
      lopDays: baseLop,
      overtimeHours: baseOtHrs,
      weekdayOvertimeHours: baseWdOtHrs,
      weekendOvertimeHours: baseWkOtHrs,
      holidayOvertimeHours: baseHolOtHrs,
      nightOvertimeHours: baseNgOtHrs,
      shiftAllowanceAmount: baseShiftAllow,
      nightAllowanceAmount: baseNightAllow,
      weekendAllowanceAmount: baseWeekendAllow,
      holidayAllowanceAmount: baseHolidayAllow,
      fieldAllowanceAmount: baseFieldAllow,
    });

    let simPayable = dec(basePayable);
    let simLop = dec(baseLop);
    const basisDaysDec = dec(basisDays);
    if (dto.lopDaysOverride !== undefined) {
      simLop = Prisma.Decimal.max(dec(0), Prisma.Decimal.min(basisDaysDec, dec(dto.lopDaysOverride)));
      simPayable = Prisma.Decimal.max(dec(0), basisDaysDec.minus(simLop));
    }
    if (dto.payableDaysOverride !== undefined) {
      simPayable = Prisma.Decimal.max(dec(0), Prisma.Decimal.min(basisDaysDec, dec(dto.payableDaysOverride)));
      if (dto.lopDaysOverride === undefined) {
        simLop = Prisma.Decimal.max(dec(0), basisDaysDec.minus(simPayable));
      }
    }

    const simWdOt = dto.weekdayOvertimeHours ?? baseWdOtHrs;
    const simWkOt = dto.weekendOvertimeHours ?? baseWkOtHrs;
    const simHolOt = dto.holidayOvertimeHours ?? baseHolOtHrs;
    const simNgOt = dto.nightOvertimeHours ?? baseNgOtHrs;
    const hasCatOverrides =
      dto.weekdayOvertimeHours !== undefined ||
      dto.weekendOvertimeHours !== undefined ||
      dto.holidayOvertimeHours !== undefined ||
      dto.nightOvertimeHours !== undefined;
    const simOtTotal =
      dto.approvedOvertimeHoursOverride !== undefined
        ? dto.approvedOvertimeHoursOverride
        : hasCatOverrides
          ? roundDec(dec(simWdOt).plus(dec(simWkOt)).plus(dec(simHolOt)).plus(dec(simNgOt)), 2).toNumber()
          : baseOtHrs;

    const simulated = runCalc({
      payableDays: roundDec(simPayable, 2).toNumber(),
      lopDays: roundDec(simLop, 2).toNumber(),
      overtimeHours: simOtTotal,
      weekdayOvertimeHours:
        dto.approvedOvertimeHoursOverride !== undefined && !hasCatOverrides ? dto.approvedOvertimeHoursOverride : simWdOt,
      weekendOvertimeHours: dto.approvedOvertimeHoursOverride !== undefined && !hasCatOverrides ? 0 : simWkOt,
      holidayOvertimeHours: dto.approvedOvertimeHoursOverride !== undefined && !hasCatOverrides ? 0 : simHolOt,
      nightOvertimeHours: dto.approvedOvertimeHoursOverride !== undefined && !hasCatOverrides ? 0 : simNgOt,
      shiftAllowanceAmount: dto.shiftAllowanceOverride ?? baseShiftAllow,
      nightAllowanceAmount: dto.shiftAllowanceOverride !== undefined ? 0 : baseNightAllow,
      weekendAllowanceAmount: dto.shiftAllowanceOverride !== undefined ? 0 : baseWeekendAllow,
      holidayAllowanceAmount: dto.shiftAllowanceOverride !== undefined ? 0 : baseHolidayAllow,
      fieldAllowanceAmount: dto.shiftAllowanceOverride !== undefined ? 0 : baseFieldAllow,
      bonusAmount: dto.bonusAmount,
      incentiveAmount: dto.incentiveAmount,
      adhocEarnings: dto.adhocEarnings,
      adhocDeductions: dto.adhocDeductions,
    });

    await this.audit.log({
      workspaceId,
      actorId,
      employeeId: employee.id,
      category: 'PAYROLL',
      action: 'SALARY_IMPACT_PREVIEWED',
      resourceType: 'Employee',
      resourceId: employee.id,
      summary: `Simulated attendance-to-payroll impact for ${employee.employeeCode} (${periodKey})`,
      metadata: {
        periodKey,
        simPayable: roundDec(simPayable, 2).toNumber(),
        simLop: roundDec(simLop, 2).toNumber(),
        simOtTotal,
      },
    });

    return {
      periodKey,
      year,
      currency: comp.currency || settings.currency || 'INR',
      hasCompensation: true,
      lopDayBasis: settings.lopDayBasis,
      basisDays,
      employee: {
        id: employee.id,
        employeeCode: employee.employeeCode,
        fullName: employee.fullName,
        department: employee.department?.name || null,
      },
      baseline,
      simulated,
      deltas: {
        grossDelta: toMoneyString(D(simulated.grossPay).minus(D(baseline.grossPay))),
        netDelta: toMoneyString(D(simulated.netPay).minus(D(baseline.netPay))),
        employerCtcDelta: toMoneyString(D(simulated.ctcForPeriod).minus(D(baseline.ctcForPeriod))),
        tdsDelta: toMoneyString(D(simulated.tdsDeduction).minus(D(baseline.tdsDeduction))),
        lopDaysDelta: roundDec(dec(simulated.lopDays).minus(dec(baseline.lopDays)), 2).toNumber(),
        overtimePayHoursDelta: roundDec(dec(simulated.overtimeHours).minus(dec(baseline.overtimeHours)), 2).toNumber(),
      },
    };
  }

  // ============================================================================
  // 2. Unified Payroll Readiness & Closing Checklist Center (§13)
  // ============================================================================

  async getPayrollReadinessCenter(
    actorId: string,
    workspaceId: string,
    params: { periodKey?: string; departmentId?: string; branchId?: string },
  ) {
    const auth = await this.access.assertPayrollAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_PAYROLL_VIEW, PermissionKey.HRMS_PAYROLL_PREPARE, PermissionKey.HRMS_PAYROLL_APPROVE],
      { feature: 'hrms_payroll' },
    );

    const { periodKey } = this.parsePeriodRange(params.periodKey);
    const [periodData, periodRow, existingRuns, pendingRetros] = await Promise.all([
      this.attendancePeriods.previewPeriodData(workspaceId, periodKey, false, {
        departmentId: params.departmentId,
        branchId: params.branchId,
      }),
      (this.prisma as any).hrmsAttendancePeriod.findUnique({
        where: { workspaceId_periodKey: { workspaceId, periodKey } },
      }),
      this.prisma.hrmsPayrollRun.findMany({
        where: { workspaceId, periodKey },
        orderBy: { createdAt: 'desc' },
        select: {
          id: true,
          runNumber: true,
          runType: true,
          status: true,
          employeeCount: true,
          exceptionCount: true,
          attendancePeriodId: true,
          attendancePeriodVersion: true,
          attendanceReconciledAt: true,
          finalizedAt: true,
        },
      }),
      this.prisma.hrmsPayrollRetroAdjustment.findMany({
        where: { workspaceId, status: { in: ['PENDING_REVIEW', 'APPROVED'] }, targetPeriodKey: { lte: periodKey } },
        include: { employee: { select: { id: true, employeeCode: true, fullName: true } } },
        orderBy: { createdAt: 'desc' },
      }),
    ]);

    const r = periodData.readiness;
    const c = periodData.counts;
    const latestRun = existingRuns[0] || null;
    const checklist = [
      {
        step: 1,
        key: 'ATTENDANCE_CONFLICTS',
        title: 'Reconcile Attendance Discrepancies & Leave Conflicts',
        status:
          c.openDiscrepancyCount > 0 || c.leaveConflictBlockingCount > 0 || c.missingPunchCount > 0
            ? 'BLOCKED'
            : c.leaveConflictWarningCount > 0
              ? 'WARNING'
              : 'DONE',
        metrics: {
          openDiscrepancyCount: c.openDiscrepancyCount,
          missingPunchCount: c.missingPunchCount,
          leaveConflictBlockingCount: c.leaveConflictBlockingCount,
          leaveConflictWarningCount: c.leaveConflictWarningCount,
        },
      },
      {
        step: 2,
        key: 'PENDING_APPROVALS',
        title: 'Resolve Pending Leaves, Overtime & Workforce Requests',
        status:
          c.pendingLeaveCount > 0 ||
          c.pendingWorkforceRequestCount > 0 ||
          c.pendingOvertimeApprovalCount > 0 ||
          c.pendingVerificationReviewCount > 0
            ? c.pendingLeaveCount > 0 || c.pendingWorkforceRequestCount > 0
              ? 'BLOCKED'
              : 'WARNING'
            : 'DONE',
        metrics: {
          pendingLeaveCount: c.pendingLeaveCount,
          pendingWorkforceRequestCount: c.pendingWorkforceRequestCount,
          pendingOvertimeApprovalCount: c.pendingOvertimeApprovalCount,
          pendingVerificationReviewCount: c.pendingVerificationReviewCount,
        },
      },
      {
        step: 3,
        key: 'COMPENSATION_STATUTORY',
        title: 'Verify Employee Compensation & Statutory Rule Sets',
        status: c.unverifiedStatutoryCount > 0 || c.employeesWithoutCompCount > 0 ? 'BLOCKED' : 'DONE',
        metrics: {
          unverifiedStatutoryCount: c.unverifiedStatutoryCount,
          employeesWithoutCompCount: c.employeesWithoutCompCount,
        },
      },
      {
        step: 4,
        key: 'LOCK_ATTENDANCE_PERIOD',
        title: 'Lock Monthly Attendance Period Snapshot',
        status: periodRow?.status === 'LOCKED' ? 'DONE' : r.blockerCount === 0 ? 'READY' : 'PENDING',
        metrics: {
          periodStatus: periodRow?.status || 'OPEN',
          version: periodRow?.version || 1,
          snapshotLocked: periodRow?.status === 'LOCKED',
        },
      },
      {
        step: 5,
        key: 'RETRO_AND_RUN',
        title: 'Review Retro Adjustments & Finalize Payroll Run',
        status: latestRun?.status === 'FINALIZED' ? 'DONE' : c.pendingRetroCount > 0 ? 'WARNING' : 'PENDING',
        metrics: {
          pendingRetroCount: c.pendingRetroCount,
          latestRunStatus: latestRun?.status || null,
          latestRunNumber: latestRun?.runNumber || null,
        },
      },
    ];

    return {
      periodKey,
      attendanceModuleSubscribed: auth.state.features.attendanceModuleSubscribed,
      periodStatus: periodRow?.status || 'OPEN',
      periodVersion: periodRow?.version || 1,
      snapshotHash: periodRow?.snapshotHash || null,
      readiness: r,
      checklist,
      periodSummary: periodData.summary,
      existingRuns,
      pendingRetros,
    };
  }

  // ============================================================================
  // 3. Leave & Attendance Conflict Center (§5)
  // ============================================================================

  async listLeaveAttendanceConflicts(
    actorId: string,
    workspaceId: string,
    params: {
      from?: string;
      to?: string;
      severity?: string;
      conflictType?: string;
      status?: string;
      employeeId?: string;
      departmentId?: string;
    },
  ) {
    const auth = await this.access.assertAnyAccess(
      actorId,
      workspaceId,
      [
        PermissionKey.HRMS_LEAVE_VIEW,
        PermissionKey.HRMS_LEAVE_APPROVE,
        PermissionKey.HRMS_ATTENDANCE_SYNC,
        PermissionKey.ATTENDANCE_VIEW,
      ],
      { feature: 'hrms_leave', allowSelfServiceWhenRestricted: true },
    );
    const visibleIds = await this.access.resolveVisibleEmployeeIds(actorId, workspaceId, auth.scope);

    const endKey = (params.to || new Date().toISOString().slice(0, 10)).slice(0, 10);
    const startDefault = new Date(Date.now() - 45 * 86_400_000).toISOString().slice(0, 10);
    const startKey = (params.from || startDefault).slice(0, 10);
    const fromDate = new Date(`${startKey}T00:00:00.000Z`);
    const toDate = new Date(`${endKey}T23:59:59.999Z`);

    const [employees, ws, wsSettings, holidays, resolvedAudits] = await Promise.all([
      this.prisma.employee.findMany({
        where: {
          workspaceId,
          deletedAt: null,
          archivedAt: null,
          ...(visibleIds !== null ? { id: { in: visibleIds } } : {}),
          ...(params.employeeId ? { id: params.employeeId } : {}),
          ...(params.departmentId ? { departmentId: params.departmentId } : {}),
        },
        select: {
          id: true,
          employeeCode: true,
          fullName: true,
          departmentId: true,
          branchId: true,
          department: { select: { name: true } },
        },
        orderBy: { fullName: 'asc' },
      }),
      this.prisma.workspace.findUnique({ where: { id: workspaceId }, select: { timezone: true } }),
      this.prisma.workspaceSettings.findUnique({
        where: { workspaceId },
        select: { workStartTime: true, workEndTime: true, weeklyHolidays: true },
      }),
      this.prisma.hrmsHoliday.findMany({
        where: { workspaceId, date: { gte: fromDate, lte: toDate }, isOptional: false },
        include: { calendar: { select: { scopeType: true, branchId: true, departmentId: true } } },
      }),
      this.prisma.hrmsAuditLog.findMany({
        where: { workspaceId, action: 'LEAVE_ATTENDANCE_CONFLICT_RESOLVED' },
        orderBy: { createdAt: 'desc' },
        take: 500,
        select: { metadata: true, actorId: true, createdAt: true },
      }),
    ]);

    const empIds = employees.map((e) => e.id);
    if (empIds.length === 0) {
      return {
        range: { from: startKey, to: endKey },
        summary: { total: 0, blockingCount: 0, warningCount: 0, openCount: 0, resolvedCount: 0 },
        items: [],
      };
    }

    const [leaves, records, workforceReqs] = await Promise.all([
      this.prisma.leaveRequest.findMany({
        where: {
          workspaceId,
          employeeId: { in: empIds },
          status: { in: ['PENDING', 'APPROVED'] },
          startDate: { lte: toDate },
          endDate: { gte: fromDate },
        },
      }),
      this.prisma.attendanceRecord.findMany({
        where: { workspaceId, employeeId: { in: empIds }, date: { gte: fromDate, lte: toDate } },
      }),
      this.prisma.hrmsWorkforceRequest.findMany({
        where: {
          workspaceId,
          employeeId: { in: empIds },
          status: { in: ['PENDING', 'APPROVED'] },
          requestType: { in: ['ATTENDANCE_REGULARIZATION', 'WORK_FROM_HOME', 'ON_DUTY', 'OVERTIME'] },
          targetDate: { gte: fromDate, lte: toDate },
        },
      }),
    ]);

    const resolvedMap = new Map<string, { action: string; note?: string; actorId?: string | null; at: Date }>();
    for (const row of resolvedAudits) {
      let meta: Record<string, any> = {};
      try {
        meta = typeof row.metadata === 'string' ? JSON.parse(row.metadata) : ((row.metadata as any) || {});
      } catch {
        meta = {};
      }
      const key = meta.conflictKey;
      if (key && !resolvedMap.has(key)) {
        resolvedMap.set(key, {
          action: String(meta.action || 'MARK_RESOLVED'),
          note: meta.note,
          actorId: row.actorId,
          at: row.createdAt,
        });
      }
    }

    const wsTz = resolveTimeZone(ws?.timezone);
    let weeklyOffNums = [6, 7];
    try {
      const parsed = JSON.parse(wsSettings?.weeklyHolidays || '[6,7]');
      if (Array.isArray(parsed)) weeklyOffNums = parsed.map(Number);
    } catch {
      weeklyOffNums = [6, 7];
    }

    const empMap = new Map(employees.map((e) => [e.id, e]));
    const items: Array<Record<string, any>> = [];

    for (const emp of employees) {
      const empHolidays = new Set<string>(
        holidays
          .filter(
            (h) =>
              h.calendar?.scopeType === 'WORKSPACE' ||
              (h.calendar?.scopeType === 'BRANCH' && emp.branchId && h.calendar.branchId === emp.branchId) ||
              (h.calendar?.scopeType === 'DEPARTMENT' && emp.departmentId && h.calendar.departmentId === emp.departmentId),
          )
          .map((h) => h.date.toISOString().slice(0, 10)),
      );

      const detected = classifyLeaveAttendanceConflicts({
        employeeId: emp.id,
        timeZone: wsTz,
        shiftStartTime: wsSettings?.workStartTime || '09:00',
        shiftEndTime: wsSettings?.workEndTime || '18:00',
        leaves: leaves.filter((l) => l.employeeId === emp.id),
        records: records.filter((r) => r.employeeId === emp.id),
        holidaysSet: empHolidays,
        weeklyOffDays: weeklyOffNums,
        workforceRequests: workforceReqs.filter((w) => w.employeeId === emp.id),
      });

      for (const cf of detected) {
        const conflictKey = `${cf.employeeId}:${cf.dateKey}:${cf.code}`;
        const resolution = resolvedMap.get(conflictKey) || null;
        const resolutionStatus = resolution
          ? resolution.action === 'WAIVE_CONFLICT'
            ? 'WAIVED'
            : 'RESOLVED'
          : cf.resolutionStatus;
        items.push({
          ...cf,
          conflictType: cf.code,
          conflictKey,
          resolutionStatus,
          resolution,
          employee: {
            id: emp.id,
            employeeCode: emp.employeeCode,
            fullName: emp.fullName,
            departmentName: emp.department?.name || null,
          },
        });
      }
    }

    const filtered = items.filter((it) => {
      if (params.severity && params.severity !== 'ALL' && it.severity !== params.severity.toUpperCase()) return false;
      if (params.conflictType && params.conflictType !== 'ALL' && it.conflictType !== params.conflictType.toUpperCase()) return false;
      if (params.status && params.status !== 'ALL' && it.resolutionStatus !== params.status.toUpperCase()) return false;
      return empMap.has(it.employeeId);
    });

    filtered.sort((a, b) => {
      if (a.resolutionStatus === 'OPEN' && b.resolutionStatus !== 'OPEN') return -1;
      if (a.resolutionStatus !== 'OPEN' && b.resolutionStatus === 'OPEN') return 1;
      return String(b.dateKey).localeCompare(String(a.dateKey));
    });

    return {
      range: { from: startKey, to: endKey },
      summary: {
        total: filtered.length,
        blockingCount: filtered.filter((i) => i.severity === 'BLOCKING' && i.resolutionStatus === 'OPEN').length,
        warningCount: filtered.filter((i) => i.severity === 'WARNING' && i.resolutionStatus === 'OPEN').length,
        openCount: filtered.filter((i) => i.resolutionStatus === 'OPEN').length,
        resolvedCount: filtered.filter((i) => i.resolutionStatus !== 'OPEN').length,
      },
      items: filtered,
    };
  }

  async resolveLeaveAttendanceConflict(actorId: string, workspaceId: string, dto: ResolveLeaveConflictDto) {
    const auth = await this.access.assertAnyAccess(
      actorId,
      workspaceId,
      [
        PermissionKey.HRMS_LEAVE_APPROVE,
        PermissionKey.HRMS_ATTENDANCE_SYNC,
        PermissionKey.ATTENDANCE_APPROVE,
      ],
      { write: true, feature: 'hrms_leave' },
    );
    const visibleIds = await this.access.resolveVisibleEmployeeIds(actorId, workspaceId, auth.scope);
    if (visibleIds !== null && !visibleIds.includes(dto.employeeId)) {
      throw new ForbiddenException({
        code: 'CONFLICT_SCOPE_FORBIDDEN',
        message: 'You cannot resolve leave-attendance conflicts outside your authorized scope.',
      });
    }

    const emp = await this.prisma.employee.findFirst({
      where: { id: dto.employeeId, workspaceId, deletedAt: null },
      select: { id: true, employeeCode: true, fullName: true },
    });
    if (!emp) throw new NotFoundException({ code: 'EMPLOYEE_NOT_FOUND', message: 'Employee not found.' });

    const periodKey = dto.dateKey.slice(0, 7);
    const lockedPeriod = await (this.prisma as any).hrmsAttendancePeriod.findFirst({
      where: { workspaceId, periodKey, status: 'LOCKED' },
      select: { id: true },
    });
    const dayDate = new Date(`${dto.dateKey}T00:00:00.000Z`);
    const existingRec = await this.prisma.attendanceRecord.findFirst({
      where: { workspaceId, employeeId: emp.id, date: dayDate },
    });
    const isLocked = Boolean(lockedPeriod || existingRec?.payrollLockedAt || (existingRec as any)?.periodLockedAt);

    let reconciled = false;
    if (dto.action === 'RECONCILE_RECORD' && this.attendanceReconciliation && !isLocked) {
      await this.attendanceReconciliation.recalculateEmployeeDay(workspaceId, emp.id, dto.dateKey, {
        actorId,
        createIfMissing: false,
      });
      reconciled = true;
    }

    if (existingRec && !isLocked && existingRec.discrepancyStatus === 'OPEN') {
      await this.prisma.attendanceRecord.update({
        where: { id: existingRec.id },
        data: {
          discrepancyStatus: dto.action === 'WAIVE_CONFLICT' ? 'WAIVED' : 'RESOLVED',
          discrepancyResolutionNote: dto.note?.trim() || `${dto.conflictType} ${dto.action}`,
          resolvedById: actorId,
          resolvedAt: new Date(),
        },
      });
    }

    const conflictKey = `${dto.employeeId}:${dto.dateKey}:${dto.conflictType}`;
    await this.audit.log({
      workspaceId,
      actorId,
      employeeId: emp.id,
      category: 'LEAVE',
      action: 'LEAVE_ATTENDANCE_CONFLICT_RESOLVED',
      resourceType: 'LeaveAttendanceConflict',
      resourceId: dto.attendanceRecordId || dto.leaveRequestId || emp.id,
      summary: `${dto.action} on leave-attendance conflict ${dto.conflictType} for ${emp.employeeCode} (${dto.dateKey})`,
      metadata: {
        conflictKey,
        dateKey: dto.dateKey,
        conflictType: dto.conflictType,
        action: dto.action,
        leaveRequestId: dto.leaveRequestId || null,
        attendanceRecordId: dto.attendanceRecordId || existingRec?.id || null,
        note: dto.note?.trim() || null,
        isLockedPeriod: isLocked,
        reconciled,
      },
    });

    return {
      resolved: true,
      conflictKey,
      action: dto.action,
      reconciled,
      isLockedPeriod: isLocked,
    };
  }

  // ============================================================================
  // 4. Comp-Off FIFO Ledger & Expiry Center (§8–9)
  // ============================================================================

  async listCompOffLedgerAndSummary(
    actorId: string,
    workspaceId: string,
    params: { employeeId?: string; mineOnly?: string },
  ) {
    const auth = await this.access.assertAnyAccess(
      actorId,
      workspaceId,
      [
        PermissionKey.HRMS_LEAVE_VIEW,
        PermissionKey.HRMS_LEAVE_APPROVE,
        PermissionKey.HRMS_LEAVE_MANAGE,
        PermissionKey.HRMS_VIEW,
      ],
      { feature: 'hrms_leave', allowSelfServiceWhenRestricted: true },
    );
    const actorEmp = await this.access.resolveActorEmployee(actorId, workspaceId);
    const mineOnly = params.mineOnly === 'true' || auth.matchedPermission === PermissionKey.HRMS_VIEW;
    const visibleIds = mineOnly
      ? actorEmp
        ? [actorEmp.id]
        : []
      : await this.access.resolveVisibleEmployeeIds(actorId, workspaceId, auth.scope);

    if (visibleIds !== null && visibleIds.length === 0) {
      return { summary: { employeeCount: 0, totalActiveDays: 0, totalExpiringSoonDays: 0, totalExpiredUnprocessedDays: 0 }, employees: [], entries: [] };
    }

    const entries = await this.prisma.hrmsLeaveLedger.findMany({
      where: {
        workspaceId,
        ...(params.employeeId
          ? { employeeId: visibleIds !== null && !visibleIds.includes(params.employeeId) ? '__none__' : params.employeeId }
          : visibleIds !== null
            ? { employeeId: { in: visibleIds } }
            : {}),
        OR: [{ leaveType: { code: 'COMPENSATORY' } }, { entryType: { startsWith: 'COMP_OFF' } }],
      },
      include: {
        employee: { select: { id: true, employeeCode: true, fullName: true, department: { select: { name: true } } } },
        leaveType: { select: { id: true, code: true, name: true } },
      },
      orderBy: [{ effectiveDate: 'desc' }, { createdAt: 'desc' }],
      take: 500,
    });

    const byEmp = new Map<string, { employee: any; entries: any[] }>();
    for (const e of entries) {
      const bucket = byEmp.get(e.employeeId) || { employee: e.employee, entries: [] };
      bucket.entries.push(e);
      byEmp.set(e.employeeId, bucket);
    }

    const now = new Date();
    const employeeSummaries = Array.from(byEmp.values()).map(({ employee, entries: empEntries }) => {
      const fifo = evaluateCompOffLotsFifo({ entries: empEntries as any[], asOfDate: now });
      return {
        employee,
        ...fifo,
      };
    });

    return {
      summary: {
        employeeCount: employeeSummaries.length,
        totalActiveDays: roundDec(
          employeeSummaries.reduce((s, e) => s.plus(dec(e.activeDays)), dec(0)),
          4,
        ).toNumber(),
        totalExpiringSoonDays: roundDec(
          employeeSummaries.reduce((s, e) => s.plus(dec(e.nextExpiringDays)), dec(0)),
          4,
        ).toNumber(),
        totalExpiredUnprocessedDays: roundDec(
          employeeSummaries.reduce((s, e) => s.plus(dec(e.expiredUnprocessedDays)), dec(0)),
          4,
        ).toNumber(),
      },
      employees: employeeSummaries,
      entries,
    };
  }

  async adjustCompOffLedger(actorId: string, workspaceId: string, dto: AdjustCompOffLedgerDto) {
    await this.access.assertAnyAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_LEAVE_MANAGE, PermissionKey.HRMS_LEAVE_APPROVE],
      { write: true, feature: 'hrms_leave' },
    );

    const emp = await this.prisma.employee.findFirst({
      where: { id: dto.employeeId, workspaceId, deletedAt: null },
      select: { id: true, employeeCode: true, fullName: true },
    });
    if (!emp) throw new NotFoundException({ code: 'EMPLOYEE_NOT_FOUND', message: 'Employee not found.' });

    await this.hrmsLeave.ensureDefaultLeaveSetup(workspaceId);
    const compType = await this.prisma.hrmsLeaveType.findFirst({
      where: { workspaceId, code: 'COMPENSATORY', deletedAt: null },
    });
    if (!compType) throw new NotFoundException({ code: 'COMP_OFF_TYPE_NOT_FOUND', message: 'Compensatory Off leave type not configured.' });

    const effectiveDate = dto.effectiveDate ? new Date(dto.effectiveDate) : new Date();
    const year = effectiveDate.getUTCFullYear();
    const isDebit = dto.action === 'REVOKE' || dto.action === 'EXPIRE';
    const delta = isDebit ? -Math.abs(dto.days) : Math.abs(dto.days);
    const defaultExpiry = dto.expiresAt
      ? new Date(dto.expiresAt)
      : !isDebit
        ? new Date(effectiveDate.getTime() + 90 * 86_400_000)
        : null;

    const result = await this.prisma.$transaction(async (tx) => {
      const bal = await tx.hrmsLeaveBalance.upsert({
        where: {
          workspaceId_employeeId_leaveTypeId_year: {
            workspaceId,
            employeeId: emp.id,
            leaveTypeId: compType.id,
            year,
          },
        },
        create: {
          workspaceId,
          employeeId: emp.id,
          leaveTypeId: compType.id,
          year,
          adjusted: !isDebit ? Math.abs(dto.days) : 0,
          expired: dto.action === 'EXPIRE' ? Math.abs(dto.days) : 0,
        },
        update: {
          ...(dto.action === 'EXPIRE'
            ? { expired: { increment: Math.abs(dto.days) } }
            : { adjusted: { increment: delta } }),
        },
      });

      const availableDec = dec(bal.allocated)
        .plus(dec(bal.accrued))
        .plus(dec(bal.carriedForward))
        .plus(dec(bal.adjusted))
        .minus(dec(bal.used).plus(dec(bal.encashed)).plus(dec(bal.expired)));
      const available = availableDec.toNumber();
      if (available < -0.001) {
        throw new ConflictException({
          code: 'INSUFFICIENT_COMPOFF_BALANCE',
          message: 'Revoking or expiring this amount would reduce Comp-Off balance below 0.',
        });
      }

      const ledger = await (tx.hrmsLeaveLedger as any).create({
        data: {
          workspaceId,
          employeeId: emp.id,
          leaveTypeId: compType.id,
          year,
          entryType: dto.action === 'CREDIT' ? 'COMP_OFF_CREDIT' : dto.action === 'EXPIRE' ? 'COMP_OFF_EXPIRED' : 'REVERSAL',
          deltaDays: delta,
          balanceAfter: roundDec(availableDec, 4),
          effectiveDate,
          expiresAt: defaultExpiry,
          remainingDays: !isDebit ? Math.abs(dto.days) : null,
          note: dto.reason.trim(),
          actorId,
        },
      });

      return { balance: bal, ledger };
    });

    await this.audit.log({
      workspaceId,
      actorId,
      employeeId: emp.id,
      category: 'LEAVE',
      action: `COMPOFF_${dto.action}`,
      resourceType: 'HrmsLeaveLedger',
      resourceId: result.ledger.id,
      summary: `Manual Comp-Off ${dto.action.toLowerCase()} (${dto.days}d) for ${emp.employeeCode}: ${dto.reason.trim()}`,
    });

    if (dto.action === 'CREDIT') {
      await this.outbox
        ?.recordEvent({
          eventType: 'hrms.compoff.credited',
          workspaceId,
          actorId,
          resourceType: 'hrms_leave_ledger',
          resourceId: result.ledger.id,
          data: { employeeId: emp.id, days: Math.abs(dto.days), effectiveDate: effectiveDate.toISOString(), source: 'MANUAL_ADJUSTMENT' },
        })
        ?.catch(() => null);
    }

    return result;
  }

  // ============================================================================
  // 5. Attendance-Leave-Payroll Consistency Diagnostics & Repair Tool (§18)
  // ============================================================================

  async getConsistencyDiagnostics(
    actorId: string,
    workspaceId: string,
    params: { from?: string; to?: string },
  ) {
    await this.access.assertAnyAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_SETTINGS_MANAGE, PermissionKey.HRMS_PAYROLL_APPROVE, PermissionKey.HRMS_ATTENDANCE_SYNC],
      { feature: 'hrms_attendance_sync' },
    );
    return this.scanConsistency(workspaceId, params.from, params.to);
  }

  async runConsistencyRepair(actorId: string, workspaceId: string, dto: ConsistencyRepairDto) {
    await this.access.assertAnyAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_SETTINGS_MANAGE, PermissionKey.HRMS_PAYROLL_APPROVE, PermissionKey.HRMS_ATTENDANCE_SYNC],
      { write: true, feature: 'hrms_attendance_sync' },
    );

    const dryRun = dto.dryRun !== false;
    const scan = await this.scanConsistency(workspaceId, dto.from, dto.to);
    if (dryRun) {
      return { dryRun: true, scan, repairedCount: 0, skippedLockedCount: 0, actions: [] };
    }

    const allowedCats = dto.categories && dto.categories.length > 0 ? new Set(dto.categories) : null;
    const actions: Array<{ category: string; entityId: string; status: 'REPAIRED' | 'SKIPPED_LOCKED'; detail: string }> = [];
    let repairedCount = 0;
    let skippedLockedCount = 0;

    // 1. Backfill missing userId on AttendanceRecord (only if period unlocked)
    if (!allowedCats || allowedCats.has('MISSING_ATTENDANCE_USER')) {
      for (const item of scan.findings.filter((f) => f.category === 'MISSING_ATTENDANCE_USER')) {
        if (item.isLocked) {
          skippedLockedCount += 1;
          actions.push({ category: item.category, entityId: item.entityId, status: 'SKIPPED_LOCKED', detail: item.summary });
          continue;
        }
        await this.prisma.attendanceRecord.update({
          where: { id: item.entityId },
          data: { userId: item.metadata.employeeUserId },
        });
        repairedCount += 1;
        actions.push({ category: item.category, entityId: item.entityId, status: 'REPAIRED', detail: 'Linked AttendanceRecord.userId from Employee' });
      }
    }

    // 2. Reconcile unsynced approved leaves & workforce requests (unlocked periods only!)
    for (const item of scan.findings.filter(
      (f) => f.category === 'UNSYNCED_LEAVE' || f.category === 'UNSYNCED_WORKFORCE_REQUEST',
    )) {
      if (allowedCats && !allowedCats.has(item.category as any)) continue;
      if (item.isLocked) {
        skippedLockedCount += 1;
        actions.push({ category: item.category, entityId: item.entityId, status: 'SKIPPED_LOCKED', detail: item.summary });
        continue;
      }
      if (this.attendanceReconciliation && item.metadata.employeeId && item.metadata.dateKey) {
        await this.attendanceReconciliation.recalculateEmployeeDay(
          workspaceId,
          item.metadata.employeeId,
          item.metadata.dateKey,
          { actorId, createIfMissing: true },
        );
        repairedCount += 1;
        actions.push({ category: item.category, entityId: item.entityId, status: 'REPAIRED', detail: `Reconciled attendance for ${item.metadata.dateKey}` });
      }
    }

    // 3. Clean orphaned DEBIT_HOLD rows whose leaveRequest is already REJECTED or CANCELLED
    if (!allowedCats || allowedCats.has('ORPHAN_DEBIT_HOLD')) {
      for (const item of scan.findings.filter((f) => f.category === 'ORPHAN_DEBIT_HOLD')) {
        if (!['REJECTED', 'CANCELLED'].includes(String(item.metadata.leaveStatus || ''))) continue;
        await this.prisma.$transaction(async (tx) => {
          const bal = await tx.hrmsLeaveBalance.findUnique({
            where: {
              workspaceId_employeeId_leaveTypeId_year: {
                workspaceId,
                employeeId: item.metadata.employeeId,
                leaveTypeId: item.metadata.leaveTypeId,
                year: item.metadata.year,
              },
            },
          });
          if (bal) {
            const releaseDays = dec(Math.abs(Number(item.metadata.deltaDays || 0)));
            const updatedBal = await tx.hrmsLeaveBalance.update({
              where: { id: bal.id },
              data: { pending: Prisma.Decimal.max(dec(0), dec(bal.pending).minus(releaseDays)) },
            });
            const avail = roundDec(
              dec(updatedBal.allocated)
                .plus(dec(updatedBal.accrued))
                .plus(dec(updatedBal.carriedForward))
                .plus(dec(updatedBal.adjusted))
                .minus(dec(updatedBal.used).plus(dec(updatedBal.encashed)).plus(dec(updatedBal.expired))),
              4,
            );
            await tx.hrmsLeaveLedger.create({
              data: {
                workspaceId,
                employeeId: item.metadata.employeeId,
                leaveTypeId: item.metadata.leaveTypeId,
                referenceType: 'LEAVE_REQUEST',
                referenceId: item.metadata.leaveRequestId,
                year: item.metadata.year,
                entryType: 'RELEASE_HOLD',
                deltaDays: releaseDays,
                balanceAfter: avail,
                effectiveDate: new Date(),
                note: `Consistency repair released orphaned DEBIT_HOLD for ${item.metadata.leaveStatus} leave`,
                actorId,
              },
            });
          }
        });
        repairedCount += 1;
        actions.push({ category: item.category, entityId: item.entityId, status: 'REPAIRED', detail: 'Released orphaned leave hold' });
      }
    }

    await this.audit.log({
      workspaceId,
      actorId,
      category: 'SETTINGS',
      action: 'HRMS_CONSISTENCY_REPAIRED',
      resourceType: 'Workspace',
      resourceId: workspaceId,
      summary: `Executed HRMS-Attendance consistency repair (${repairedCount} repaired, ${skippedLockedCount} skipped due to locked period)`,
      metadata: { repairedCount, skippedLockedCount, categories: dto.categories || 'ALL' },
    });

    const postScan = await this.scanConsistency(workspaceId, dto.from, dto.to);
    return {
      dryRun: false,
      repairedCount,
      skippedLockedCount,
      actions,
      postScan,
    };
  }

  private async scanConsistency(workspaceId: string, from?: string, to?: string) {
    const endKey = (to || new Date().toISOString().slice(0, 10)).slice(0, 10);
    const startDefault = new Date(Date.now() - 45 * 86_400_000).toISOString().slice(0, 10);
    const startKey = (from || startDefault).slice(0, 10);
    const fromDate = new Date(`${startKey}T00:00:00.000Z`);
    const toDate = new Date(`${endKey}T23:59:59.999Z`);
    const todayKey = new Date().toISOString().slice(0, 10);

    const [lockedPeriods, balances, ledgers, approvedLeaves, approvedReqs, attendanceRecs] = await Promise.all([
      (this.prisma as any).hrmsAttendancePeriod.findMany({
        where: { workspaceId, status: 'LOCKED' },
        select: { periodKey: true },
      }),
      this.prisma.hrmsLeaveBalance.findMany({
        where: { workspaceId, year: new Date().getUTCFullYear() },
        include: {
          employee: { select: { id: true, employeeCode: true, fullName: true } },
          leaveType: { select: { id: true, code: true, name: true } },
        },
      }),
      this.prisma.hrmsLeaveLedger.findMany({
        where: { workspaceId, year: new Date().getUTCFullYear() },
        orderBy: { createdAt: 'asc' },
      }),
      this.prisma.leaveRequest.findMany({
        where: { workspaceId, status: 'APPROVED', startDate: { lte: toDate }, endDate: { gte: fromDate } },
        include: { employee: { select: { id: true, employeeCode: true, fullName: true } } },
      }),
      this.prisma.hrmsWorkforceRequest.findMany({
        where: {
          workspaceId,
          status: 'APPROVED',
          requestType: { in: ['ON_DUTY', 'WORK_FROM_HOME', 'ATTENDANCE_REGULARIZATION'] },
          targetDate: { gte: fromDate, lte: toDate },
        },
        include: { employee: { select: { id: true, employeeCode: true, fullName: true } } },
      }),
      this.prisma.attendanceRecord.findMany({
        where: { workspaceId, date: { gte: fromDate, lte: toDate } },
        include: { employee: { select: { id: true, userId: true, employeeCode: true, fullName: true } } },
      }),
    ]);

    const lockedSet = new Set<string>((lockedPeriods as Array<{ periodKey: string }>).map((p) => p.periodKey));
    const findings: Array<{
      category: string;
      severity: 'ERROR' | 'WARNING';
      entityId: string;
      isLocked: boolean;
      summary: string;
      metadata: Record<string, any>;
    }> = [];

    const holdLeaveReqIds = Array.from(
      new Set(
        ledgers
          .filter((l) => l.entryType === 'DEBIT_HOLD' && l.referenceType === 'LEAVE_REQUEST' && l.referenceId)
          .map((l) => l.referenceId!),
      ),
    );
    const holdLeaveStatusMap = new Map<string, string>();
    if (holdLeaveReqIds.length > 0) {
      const holdReqs = await this.prisma.leaveRequest.findMany({
        where: { workspaceId, id: { in: holdLeaveReqIds } },
        select: { id: true, status: true },
      });
      for (const hr of holdReqs) holdLeaveStatusMap.set(hr.id, hr.status);
    }

    // Check legacy ledger entries & orphan DEBIT_HOLDs
    const closedHoldReqIds = new Set(
      ledgers
        .filter((l) => ['DEBIT_FINAL', 'RELEASE_HOLD', 'REVERSAL'].includes(l.entryType) && l.referenceType === 'LEAVE_REQUEST' && l.referenceId)
        .map((l) => l.referenceId!),
    );
    for (const l of ledgers) {
      const reqId = l.referenceType === 'LEAVE_REQUEST' ? l.referenceId : null;
      if (['LEAVE_DEBIT', 'LEAVE_REVERSAL'].includes(l.entryType)) {
        findings.push({
          category: 'LEGACY_LEDGER_ENTRY',
          severity: 'WARNING',
          entityId: l.id,
          isLocked: false,
          summary: `Legacy leave ledger entryType "${l.entryType}" on leave ${reqId || l.id}`,
          metadata: { entryType: l.entryType, employeeId: l.employeeId, leaveRequestId: reqId },
        });
      }
      const reqStatus = reqId ? holdLeaveStatusMap.get(reqId) : null;
      if (
        l.entryType === 'DEBIT_HOLD' &&
        reqId &&
        reqStatus &&
        reqStatus !== 'PENDING' &&
        !closedHoldReqIds.has(reqId)
      ) {
        findings.push({
          category: 'ORPHAN_DEBIT_HOLD',
          severity: 'ERROR',
          entityId: l.id,
          isLocked: false,
          summary: `Orphan DEBIT_HOLD remains after leave ${reqId} reached ${reqStatus}`,
          metadata: {
            employeeId: l.employeeId,
            leaveTypeId: l.leaveTypeId,
            leaveRequestId: reqId,
            leaveStatus: reqStatus,
            year: l.year,
            deltaDays: l.deltaDays,
          },
        });
      }
    }

    // Check balance vs ledger sum
    const ledgerByEmpType = new Map<string, number>();
    for (const l of ledgers) {
      const k = `${l.employeeId}:${l.leaveTypeId}:${l.year}`;
      ledgerByEmpType.set(k, roundDec(dec(ledgerByEmpType.get(k) || 0).plus(dec(l.deltaDays || 0)), 4).toNumber());
    }
    for (const b of balances) {
      const net = roundDec(
        dec(b.allocated)
          .plus(dec(b.accrued))
          .plus(dec(b.carriedForward))
          .plus(dec(b.adjusted))
          .minus(dec(b.used).plus(dec(b.encashed)).plus(dec(b.expired)).plus(dec(b.pending))),
        4,
      ).toNumber();
      const ledgerNet = ledgerByEmpType.get(`${b.employeeId}:${b.leaveTypeId}:${b.year}`);
      if (ledgerNet !== undefined && Math.abs(net - ledgerNet) > 0.05) {
        findings.push({
          category: 'LEAVE_LEDGER_DRIFT',
          severity: 'WARNING',
          entityId: b.id,
          isLocked: false,
          summary: `${b.employee.employeeCode} ${b.leaveType.code} balance net (${net}) differs from ledger sum (${ledgerNet})`,
          metadata: { employeeId: b.employeeId, leaveTypeId: b.leaveTypeId, balanceNet: net, ledgerNet },
        });
      }
    }

    // Check attendance record linkage & unsynced leaves/workforce requests
    const attMap = new Map<string, (typeof attendanceRecs)[number]>();
    for (const r of attendanceRecs) {
      const dk = r.date.toISOString().slice(0, 10);
      attMap.set(`${r.employeeId}:${dk}`, r);
      if (r.employee?.userId && !r.userId) {
        const locked = Boolean(lockedSet.has(dk.slice(0, 7)) || r.payrollLockedAt || (r as any).periodLockedAt);
        findings.push({
          category: 'MISSING_ATTENDANCE_USER',
          severity: 'WARNING',
          entityId: r.id,
          isLocked: locked,
          summary: `Attendance record ${dk} for linked employee ${r.employee.employeeCode} has null userId`,
          metadata: { employeeId: r.employeeId, employeeUserId: r.employee.userId, dateKey: dk },
        });
      }
    }

    for (const lr of approvedLeaves) {
      if (!lr.employeeId) continue;
      const s = lr.startDate.toISOString().slice(0, 10);
      const e = lr.endDate.toISOString().slice(0, 10);
      for (const dk of eachDateKey(s < startKey ? startKey : s, e > endKey ? endKey : e, 45)) {
        if (dk > todayKey) continue;
        const rec = attMap.get(`${lr.employeeId}:${dk}`);
        const isLocked = Boolean(lockedSet.has(dk.slice(0, 7)) || rec?.payrollLockedAt || (rec as any)?.periodLockedAt);
        if (!rec || (rec.reconciledLeaveId !== lr.id && rec.status !== 'ON_LEAVE' && (rec.paidLeaveMinutes || 0) === 0 && (rec.unpaidLeaveMinutes || 0) === 0)) {
          findings.push({
            category: 'UNSYNCED_LEAVE',
            severity: 'WARNING',
            entityId: `${lr.id}:${dk}`,
            isLocked,
            summary: `Approved leave for ${lr.employee?.employeeCode || lr.employeeId} on ${dk} not reflected on AttendanceRecord`,
            metadata: { employeeId: lr.employeeId, leaveRequestId: lr.id, dateKey: dk },
          });
        }
      }
    }

    for (const req of approvedReqs) {
      if (!req.targetDate) continue;
      const dk = req.targetDate.toISOString().slice(0, 10);
      if (dk > todayKey) continue;
      const rec = attMap.get(`${req.employeeId}:${dk}`);
      const isLocked = Boolean(lockedSet.has(dk.slice(0, 7)) || rec?.payrollLockedAt || (rec as any)?.periodLockedAt);
      const synced =
        (req.requestType === 'ON_DUTY' && Boolean((rec as any)?.isOnDuty)) ||
        (req.requestType === 'WORK_FROM_HOME' && Boolean((rec as any)?.isWfh)) ||
        (req.requestType === 'ATTENDANCE_REGULARIZATION' && Boolean(rec?.source === 'REGULARIZATION' || rec?.discrepancyStatus === 'RESOLVED'));
      if (!synced) {
        findings.push({
          category: 'UNSYNCED_WORKFORCE_REQUEST',
          severity: 'WARNING',
          entityId: `${req.id}:${dk}`,
          isLocked,
          summary: `Approved ${req.requestType} for ${req.employee?.employeeCode || req.employeeId} on ${dk} not synced to AttendanceRecord`,
          metadata: { employeeId: req.employeeId, workforceRequestId: req.id, requestType: req.requestType, dateKey: dk },
        });
      }
    }

    return {
      range: { from: startKey, to: endKey },
      totalFindings: findings.length,
      countsByCategory: findings.reduce<Record<string, number>>((acc, f) => {
        acc[f.category] = (acc[f.category] || 0) + 1;
        return acc;
      }, {}),
      findings,
    };
  }

  // ============================================================================
  // 6. Advisory Attendance vs Task Time Utilization Analytics (§20)
  // ============================================================================

  async getAttendanceVsTaskUtilization(
    actorId: string,
    workspaceId: string,
    params: { from?: string; to?: string; departmentId?: string; branchId?: string },
  ) {
    const auth = await this.access.assertAnyAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_ANALYTICS_VIEW, PermissionKey.HRMS_VIEW, PermissionKey.HRMS_DIRECTORY_VIEW],
      { feature: 'hrms_analytics', allowSelfServiceWhenRestricted: true },
    );
    // Without the analytics permission this is a view of the person's own hours
    const visibleIds = await this.access.resolveVisibleEmployeeIds(
      actorId,
      workspaceId,
      auth.matchedPermission === PermissionKey.HRMS_ANALYTICS_VIEW ? auth.scope : PermissionScope.OWN,
    );

    const endKey = (params.to || new Date().toISOString().slice(0, 10)).slice(0, 10);
    const startDefault = new Date(Date.now() - 30 * 86_400_000).toISOString().slice(0, 10);
    const startKey = (params.from || startDefault).slice(0, 10);
    const fromDate = new Date(`${startKey}T00:00:00.000Z`);
    const toDate = new Date(`${endKey}T23:59:59.999Z`);

    if (!auth.state.features.tasksModuleSubscribed) {
      return {
        range: { from: startKey, to: endKey },
        tasksModuleSubscribed: false,
        payrollImpact: 'NONE' as const,
        message: 'Task & Time Tracking module is not subscribed for this workspace.',
        totals: { attendanceWorkHours: 0, attendanceExpectedHours: 0, loggedTaskHours: 0, utilizationPct: 0, varianceHours: 0 },
        byEmployee: [],
        byDepartment: [],
      };
    }

    const employees = await this.prisma.employee.findMany({
      where: {
        workspaceId,
        deletedAt: null,
        archivedAt: null,
        ...(visibleIds !== null ? { id: { in: visibleIds } } : {}),
        ...(params.departmentId ? { departmentId: params.departmentId } : {}),
        ...(params.branchId ? { branchId: params.branchId } : {}),
      },
      include: { department: { select: { id: true, name: true } } },
    });

    const empIds = employees.map((e) => e.id);
    const linkedUserIds = employees.map((e) => e.userId).filter((u): u is string => Boolean(u));

    const [attRecords, timeEntries] = await Promise.all([
      empIds.length > 0
        ? this.prisma.attendanceRecord.findMany({
            where: { workspaceId, employeeId: { in: empIds }, date: { gte: fromDate, lte: toDate } },
            select: { employeeId: true, workMinutes: true, approvedOvertimeMinutes: true, expectedMinutes: true },
          })
        : Promise.resolve([]),
      linkedUserIds.length > 0 && typeof (this.prisma as any).timeEntry?.findMany === 'function'
        ? this.prisma.timeEntry.findMany({
            where: { workspaceId, userId: { in: linkedUserIds }, startedAt: { gte: fromDate, lte: toDate } },
            select: {
              userId: true,
              durationSeconds: true,
              isBillable: true,
              task: {
                select: {
                  id: true,
                  title: true,
                  projectId: true,
                  project: { select: { id: true, name: true } },
                },
              },
            },
          })
        : Promise.resolve([]),
    ]);

    const utilized = computeAttendanceTaskUtilization({
      employees: employees.map((e) => ({
        id: e.id,
        userId: e.userId,
        employeeCode: e.employeeCode,
        fullName: e.fullName,
        departmentName: e.department?.name || null,
      })),
      attendanceRecords: attRecords.map((a) => ({
        employeeId: a.employeeId,
        workMinutes: Number(a.workMinutes || 0),
        approvedOvertimeMinutes: Number(a.approvedOvertimeMinutes || 0),
        expectedMinutes: Number(a.expectedMinutes || 0),
      })),
      timeEntries: (timeEntries as any[]).map((t) => ({
        userId: t.userId,
        durationSeconds: Number(t.durationSeconds || 0),
        isBillable: Boolean(t.isBillable),
        task: t.task || null,
      })),
    });

    return {
      range: { from: startKey, to: endKey },
      tasksModuleSubscribed: true,
      ...utilized,
    };
  }
}
