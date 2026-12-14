import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  Optional,
  forwardRef,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import * as crypto from 'crypto';

const Decimal = Prisma.Decimal;
import { PrismaService } from '../../../core/database/prisma.service';
import { SecretBoxService } from '../../auth/services/secret-box.service';
import { ApprovalEngineService } from '../../approvals/services/approval-engine.service';
import { OutboxService } from '../../events/services/outbox.service';
import { NotificationEngineService } from '../../notifications/services/notification-engine.service';
import { PermissionKey } from '../../rbac/constants/permissions.constant';
import { generateSanitizedCsv, generateSanitizedExcel } from '../../reports/services/report-export.helper';
import {
  D,
  EmployeeStatutoryConfig,
  calculatePayrollItem,
  computeRunVariance,
  computeSnapshotHash,
  maskCurrency,
  roundMoney,
  toMoneyString,
} from '../domain/payroll-calculator';
import {
  AddPayrollAdjustmentDto,
  BulkUpsertPayrollInputsDto,
  CreatePayrollRunDto,
  PayrollRunActionDto,
  ReconcileDisbursementsDto,
  ResolvePayrollExceptionDto,
  ReversePayrollRunDto,
} from '../dto/hrms-payroll.dto';
import { HrmsAccessService } from './hrms-access.service';
import { HrmsAuditService } from './hrms-audit.service';
import { HrmsCompensationService } from './hrms-compensation.service';
import { HrmsStatutoryService } from './hrms-statutory.service';
import { AttendanceReconciliationService } from '../../hr/services/attendance-reconciliation.service';
import { resolveAssignedShiftAssignment, resolveAttendancePolicy } from '../../hr/domain/attendance-calculator';
import {
  categorizeOvertimeMinutes,
  computeLateDeductionDays,
  computeShiftAndWorkAllowances,
  computeUnifiedPayableAndLop,
  resolveLeaveDurationUnits,
} from '../domain/hrms-attendance-integration.domain';
import { eachDateKey, formatDateKeyInTz, getIsoWeekdayForKey, resolveTimeZone } from '../domain/workforce-calculator';

@Injectable()
export class HrmsPayrollRunsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: HrmsAccessService,
    private readonly audit: HrmsAuditService,
    private readonly secretBox: SecretBoxService,
    private readonly statutory: HrmsStatutoryService,
    private readonly compensation: HrmsCompensationService,
    @Optional()
    @Inject(forwardRef(() => ApprovalEngineService))
    private readonly approvalEngine?: ApprovalEngineService,
    @Optional() private readonly notifications?: NotificationEngineService,
    @Optional() private readonly attendanceReconciliation?: AttendanceReconciliationService,
    @Optional() private readonly outbox?: OutboxService,
  ) {}

  private sealPayroll(workspaceId: string, kind: 'run_item' | 'payslip', id: string, value: unknown): string {
    return this.secretBox.seal(JSON.stringify(value), `hrms:${workspaceId}:payroll:${kind}:${id}`);
  }

  openPayrollJson<T>(workspaceId: string, kind: 'run_item' | 'payslip', id: string, sealed?: string | null): T | null {
    if (!sealed) return null;
    try {
      return JSON.parse(this.secretBox.open(sealed, `hrms:${workspaceId}:payroll:${kind}:${id}`)) as T;
    } catch {
      return null;
    }
  }

  private openBankDetails(workspaceId: string, employeeId: string, sealed?: string | null): Record<string, any> | null {
    if (!sealed) return null;
    try {
      return JSON.parse(this.secretBox.open(sealed, `hrms:${workspaceId}:${employeeId}:bank`)) as Record<string, any>;
    } catch {
      return null;
    }
  }

  private parsePeriodRange(periodKey: string, startOverride?: string, endOverride?: string) {
    const match = /^(\d{4})-(\d{2})$/.exec(periodKey.trim());
    if (!match) {
      throw new BadRequestException({ code: 'INVALID_PERIOD_KEY', message: 'periodKey must follow YYYY-MM format (e.g. 2026-12).' });
    }
    const year = Number(match[1]);
    const month = Number(match[2]);
    if (month < 1 || month > 12) {
      throw new BadRequestException({ code: 'INVALID_PERIOD_KEY', message: 'Month in periodKey must be between 01 and 12.' });
    }
    const periodStart = startOverride ? new Date(startOverride) : new Date(Date.UTC(year, month - 1, 1));
    const periodEnd = endOverride ? new Date(endOverride) : new Date(Date.UTC(year, month, 0, 23, 59, 59, 999));
    const calendarDays = Math.max(1, Math.round((periodEnd.getTime() - periodStart.getTime()) / 86_400_000) + 1);
    return { year, month, periodStart, periodEnd, calendarDays };
  }

  // ============================================================================
  // Payroll Dashboard
  // ============================================================================

  async getDashboard(actorId: string, workspaceId: string, reveal?: string) {
    const auth = await this.access.assertPayrollAccess(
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

    const showFigures = reveal === 'true';
    const [settings, rules, recentRuns, pendingExpenses, activeLoans, activeCompCount, totalActiveEmployees, pendingArrears] =
      await Promise.all([
        this.statutory.ensureSettings(workspaceId),
        this.prisma.hrmsStatutoryRuleSet.findMany({ where: { workspaceId, status: { in: ['DRAFT', 'VERIFIED'] } } }),
        this.prisma.hrmsPayrollRun.findMany({
          where: { workspaceId },
          orderBy: [{ periodKey: 'desc' }, { createdAt: 'desc' }],
          take: 6,
        }),
        this.prisma.hrmsExpenseClaim.count({ where: { workspaceId, status: { in: ['PENDING_APPROVAL', 'APPROVED'] }, payrollRunId: null } }),
        this.prisma.hrmsLoanAdvance.findMany({ where: { workspaceId, status: 'ACTIVE' }, select: { outstandingBalance: true } }),
        this.prisma.hrmsEmployeeCompensation.count({ where: { workspaceId, status: 'ACTIVE' } }),
        this.prisma.employee.count({ where: { workspaceId, deletedAt: null, archivedAt: null, status: { in: ['ACTIVE', 'PROBATION', 'CONTRACTUAL', 'INTERNSHIP'] } } }),
        this.prisma.hrmsPayrollArrear.aggregate({ where: { workspaceId, status: 'PENDING_PAYOUT' }, _sum: { netArrearAmount: true }, _count: true }),
      ]);

    const readiness = this.statutory.evaluateStatutoryReadiness(settings, rules, new Date());
    const latestRun = recentRuns[0] || null;
    const curr = settings.currency || 'INR';

    let departmentBreakdown: Array<{ departmentId: string | null; departmentName: string; employeeCount: number; totalGross: string; totalNet: string; totalCtc: string }> = [];
    if (latestRun) {
      const items = await this.prisma.hrmsPayrollRunItem.findMany({
        where: { payrollRunId: latestRun.id },
        include: { employee: { include: { department: { select: { id: true, name: true } } } } },
      });
      const deptMap = new Map<string, { id: string | null; name: string; count: number; gross: Prisma.Decimal; net: Prisma.Decimal; ctc: Prisma.Decimal }>();
      for (const it of items) {
        const dId = it.departmentId || it.employee.department?.id || null;
        const dName = it.employee.department?.name || 'Unassigned';
        const key = dId || '__none__';
        const entry = deptMap.get(key) || { id: dId, name: dName, count: 0, gross: D(0), net: D(0), ctc: D(0) };
        entry.count += 1;
        entry.gross = entry.gross.plus(D(it.grossPay));
        entry.net = entry.net.plus(D(it.netPay));
        entry.ctc = entry.ctc.plus(D(it.ctcForPeriod));
        deptMap.set(key, entry);
      }
      departmentBreakdown = Array.from(deptMap.values())
        .sort((a, b) => b.ctc.comparedTo(a.ctc))
        .map((d) => ({
          departmentId: d.id,
          departmentName: d.name,
          employeeCount: d.count,
          totalGross: showFigures ? toMoneyString(d.gross) : maskCurrency(curr),
          totalNet: showFigures ? toMoneyString(d.net) : maskCurrency(curr),
          totalCtc: showFigures ? toMoneyString(d.ctc) : maskCurrency(curr),
        }));
    }

    const totalLoanOutstanding = activeLoans.reduce((acc, l) => acc.plus(D(l.outstandingBalance)), D(0));

    return {
      masked: !showFigures,
      currency: curr,
      attendanceModuleSubscribed: auth.state.features.attendanceModuleSubscribed,
      statutoryReadiness: readiness,
      settings: {
        cycleFrequency: settings.cycleFrequency,
        attendanceCutoffDay: settings.attendanceCutoffDay,
        payDayOfMonth: settings.payDayOfMonth,
        jurisdiction: settings.jurisdiction,
        requireSeparateApprover: settings.requireSeparateApprover,
        requireStatutoryVerification: settings.requireStatutoryVerification,
      },
      kpis: {
        activeEmployees: totalActiveEmployees,
        configuredCompensations: activeCompCount,
        missingCompensationCount: Math.max(0, totalActiveEmployees - activeCompCount),
        pendingExpenseClaims: pendingExpenses,
        activeLoansCount: activeLoans.length,
        totalLoanOutstanding: showFigures ? toMoneyString(totalLoanOutstanding) : maskCurrency(curr),
        pendingArrearsCount: pendingArrears._count,
        pendingArrearsTotal: showFigures ? toMoneyString(pendingArrears._sum.netArrearAmount || 0) : maskCurrency(curr),
      },
      latestRun: latestRun
        ? {
            id: latestRun.id,
            runNumber: latestRun.runNumber,
            runType: latestRun.runType,
            periodKey: latestRun.periodKey,
            status: latestRun.status,
            employeeCount: latestRun.employeeCount,
            exceptionCount: latestRun.exceptionCount,
            totalGross: showFigures ? toMoneyString(latestRun.totalGross) : maskCurrency(curr),
            totalDeductions: showFigures ? toMoneyString(latestRun.totalDeductions) : maskCurrency(curr),
            totalStatutoryEmployee: showFigures ? toMoneyString(latestRun.totalStatutoryEmployee) : maskCurrency(curr),
            totalStatutoryEmployer: showFigures ? toMoneyString(latestRun.totalStatutoryEmployer) : maskCurrency(curr),
            totalReimbursements: showFigures ? toMoneyString(latestRun.totalReimbursements) : maskCurrency(curr),
            totalLoanRecovery: showFigures ? toMoneyString(latestRun.totalLoanRecovery) : maskCurrency(curr),
            totalArrears: showFigures ? toMoneyString(latestRun.totalArrears) : maskCurrency(curr),
            totalNetPay: showFigures ? toMoneyString(latestRun.totalNetPay) : maskCurrency(curr),
            totalCtcCost: showFigures ? toMoneyString(latestRun.totalCtcCost) : maskCurrency(curr),
            finalizedAt: latestRun.finalizedAt,
            snapshotHash: latestRun.snapshotHash,
          }
        : null,
      departmentBreakdown,
      recentRuns: recentRuns.map((r) => ({
        id: r.id,
        runNumber: r.runNumber,
        runType: r.runType,
        periodKey: r.periodKey,
        status: r.status,
        employeeCount: r.employeeCount,
        exceptionCount: r.exceptionCount,
        totalNetPay: showFigures ? toMoneyString(r.totalNetPay) : maskCurrency(curr),
        totalGross: showFigures ? toMoneyString(r.totalGross) : maskCurrency(curr),
        finalizedAt: r.finalizedAt,
      })),
    };
  }

  // ============================================================================
  // Authorized Payroll Inputs (Supports Workspaces Without Attendance Module)
  // ============================================================================

  async listPayrollInputs(actorId: string, workspaceId: string, periodKey: string) {
    const auth = await this.access.assertPayrollAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_PAYROLL_VIEW, PermissionKey.HRMS_PAYROLL_PREPARE],
      { feature: 'hrms_payroll' },
    );
    const visibleIds = await this.access.resolveVisibleEmployeeIds(actorId, workspaceId, auth.scope);
    const inputs = await this.prisma.hrmsPayrollInput.findMany({
      where: { workspaceId, periodKey, ...(visibleIds !== null ? { employeeId: { in: visibleIds } } : {}) },
      include: { employee: { select: { id: true, employeeCode: true, fullName: true, status: true } } },
      orderBy: { employee: { fullName: 'asc' } },
    });
    return {
      periodKey,
      attendanceModuleSubscribed: auth.state.features.attendanceModuleSubscribed,
      items: inputs.map((i) => ({
        ...i,
        payableDays: i.payableDays ? i.payableDays.toString() : null,
        lopDays: i.lopDays ? i.lopDays.toString() : null,
        paidHours: i.paidHours ? i.paidHours.toString() : null,
        overtimeHours: i.overtimeHours ? i.overtimeHours.toString() : null,
        incentiveAmount: toMoneyString(i.incentiveAmount),
        bonusAmount: toMoneyString(i.bonusAmount),
        adhocEarnings: toMoneyString(i.adhocEarnings),
        adhocDeductions: toMoneyString(i.adhocDeductions),
      })),
    };
  }

  async bulkUpsertPayrollInputs(actorId: string, workspaceId: string, dto: BulkUpsertPayrollInputsDto) {
    await this.access.assertPayrollAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_PAYROLL_PREPARE],
      { write: true, feature: 'hrms_payroll' },
    );
    this.parsePeriodRange(dto.periodKey);

    const saved = await this.prisma.$transaction(async (tx) => {
      const results = [];
      for (const item of dto.items) {
        const emp = await tx.employee.findFirst({ where: { id: item.employeeId, workspaceId, deletedAt: null }, select: { id: true } });
        if (!emp) continue;
        const row = await tx.hrmsPayrollInput.upsert({
          where: { workspaceId_employeeId_periodKey: { workspaceId, employeeId: item.employeeId, periodKey: dto.periodKey } },
          create: {
            workspaceId,
            employeeId: item.employeeId,
            periodKey: dto.periodKey,
            payableDays: item.payableDays !== null && item.payableDays !== undefined ? D(item.payableDays) : null,
            lopDays: item.lopDays !== null && item.lopDays !== undefined ? D(item.lopDays) : null,
            paidHours: item.paidHours !== null && item.paidHours !== undefined ? D(item.paidHours) : null,
            overtimeHours: item.overtimeHours !== null && item.overtimeHours !== undefined ? D(item.overtimeHours) : null,
            incentiveAmount: D(item.incentiveAmount ?? 0),
            bonusAmount: D(item.bonusAmount ?? 0),
            adhocEarnings: D(item.adhocEarnings ?? 0),
            adhocDeductions: D(item.adhocDeductions ?? 0),
            componentOverrides: (item.componentOverrides ?? undefined) as Prisma.InputJsonValue | undefined,
            source: dto.source || 'MANUAL',
            reason: item.reason?.trim() || null,
            enteredById: actorId,
          },
          update: {
            ...(item.payableDays !== undefined ? { payableDays: item.payableDays !== null ? D(item.payableDays) : null } : {}),
            ...(item.lopDays !== undefined ? { lopDays: item.lopDays !== null ? D(item.lopDays) : null } : {}),
            ...(item.paidHours !== undefined ? { paidHours: item.paidHours !== null ? D(item.paidHours) : null } : {}),
            ...(item.overtimeHours !== undefined ? { overtimeHours: item.overtimeHours !== null ? D(item.overtimeHours) : null } : {}),
            ...(item.incentiveAmount !== undefined ? { incentiveAmount: D(item.incentiveAmount) } : {}),
            ...(item.bonusAmount !== undefined ? { bonusAmount: D(item.bonusAmount) } : {}),
            ...(item.adhocEarnings !== undefined ? { adhocEarnings: D(item.adhocEarnings) } : {}),
            ...(item.adhocDeductions !== undefined ? { adhocDeductions: D(item.adhocDeductions) } : {}),
            ...(item.componentOverrides !== undefined
              ? { componentOverrides: item.componentOverrides as Prisma.InputJsonValue }
              : {}),
            source: dto.source || 'MANUAL',
            reason: item.reason?.trim() || undefined,
            enteredById: actorId,
          },
        });
        results.push(row);
      }
      return results;
    });

    await this.audit.log({
      workspaceId,
      actorId,
      category: 'PAYROLL',
      action: 'PAYROLL_INPUTS_UPSERTED',
      resourceType: 'HrmsPayrollInput',
      summary: `Saved ${saved.length} authorized payroll input rows for ${dto.periodKey}`,
    });

    return { savedCount: saved.length, periodKey: dto.periodKey };
  }

  // ============================================================================
  // Payroll Runs: Create, Calculate, Adjust, Exception Review, Approve, Lock, Finalize, Reverse
  // ============================================================================

  async listRuns(actorId: string, workspaceId: string, filters?: { periodKey?: string; status?: string; runType?: string }) {
    await this.access.assertPayrollAccess(
      actorId,
      workspaceId,
      [
        PermissionKey.HRMS_PAYROLL_VIEW,
        PermissionKey.HRMS_PAYROLL_PREPARE,
        PermissionKey.HRMS_PAYROLL_APPROVE,
        PermissionKey.HRMS_PAYROLL_DISBURSE,
      ],
      { feature: 'hrms_payroll' },
    );

    const rows = await this.prisma.hrmsPayrollRun.findMany({
      where: {
        workspaceId,
        ...(filters?.periodKey ? { periodKey: filters.periodKey } : {}),
        ...(filters?.status && filters.status !== 'ALL' ? { status: filters.status } : {}),
        ...(filters?.runType && filters.runType !== 'ALL' ? { runType: filters.runType } : {}),
      },
      orderBy: [{ periodKey: 'desc' }, { createdAt: 'desc' }],
      take: 100,
    });

    return rows.map((r) => this.serializeRunSummary(r));
  }

  private serializeRunSummary(r: any) {
    return {
      ...r,
      totalGross: toMoneyString(r.totalGross),
      totalEarnings: toMoneyString(r.totalEarnings),
      totalDeductions: toMoneyString(r.totalDeductions),
      totalStatutoryEmployee: toMoneyString(r.totalStatutoryEmployee),
      totalStatutoryEmployer: toMoneyString(r.totalStatutoryEmployer),
      totalReimbursements: toMoneyString(r.totalReimbursements),
      totalLoanRecovery: toMoneyString(r.totalLoanRecovery),
      totalArrears: toMoneyString(r.totalArrears),
      totalNetPay: toMoneyString(r.totalNetPay),
      totalCtcCost: toMoneyString(r.totalCtcCost),
    };
  }

  async getRunDetail(actorId: string, workspaceId: string, runId: string, reveal?: string) {
    await this.access.assertPayrollAccess(
      actorId,
      workspaceId,
      [
        PermissionKey.HRMS_PAYROLL_VIEW,
        PermissionKey.HRMS_PAYROLL_PREPARE,
        PermissionKey.HRMS_PAYROLL_APPROVE,
        PermissionKey.HRMS_PAYROLL_DISBURSE,
      ],
      { feature: 'hrms_payroll' },
    );

    const run = await this.prisma.hrmsPayrollRun.findFirst({
      where: { id: runId, workspaceId },
      include: {
        items: {
          include: {
            employee: {
              select: {
                id: true,
                employeeCode: true,
                fullName: true,
                status: true,
                exitDate: true,
                department: { select: { id: true, name: true } },
                branch: { select: { id: true, name: true } },
              },
            },
            adjustments: { orderBy: { createdAt: 'asc' } },
            payslip: { select: { id: true, payslipNumber: true, isPublished: true, snapshotHash: true } },
          },
          orderBy: { employee: { fullName: 'asc' } },
        },
        bankExportBatches: { orderBy: { createdAt: 'desc' } },
      },
    });
    if (!run) throw new NotFoundException({ code: 'PAYROLL_RUN_NOT_FOUND', message: 'Payroll run not found.' });

    const showBreakdown = reveal === 'true';

    return {
      ...this.serializeRunSummary(run),
      items: run.items.map((it) => ({
        ...it,
        calendarDays: it.calendarDays.toString(),
        workingDays: it.workingDays.toString(),
        payableDays: it.payableDays.toString(),
        lopDays: it.lopDays.toString(),
        paidLeaveDays: it.paidLeaveDays.toString(),
        paidHours: it.paidHours.toString(),
        overtimeHours: it.overtimeHours.toString(),
        basicPay: toMoneyString(it.basicPay),
        grossPay: toMoneyString(it.grossPay),
        totalEarnings: toMoneyString(it.totalEarnings),
        pfEmployee: toMoneyString(it.pfEmployee),
        pfEmployer: toMoneyString(it.pfEmployer),
        esiEmployee: toMoneyString(it.esiEmployee),
        esiEmployer: toMoneyString(it.esiEmployer),
        ptDeduction: toMoneyString(it.ptDeduction),
        tdsDeduction: toMoneyString(it.tdsDeduction),
        otherDeductions: toMoneyString(it.otherDeductions),
        loanRecovery: toMoneyString(it.loanRecovery),
        reimbursements: toMoneyString(it.reimbursements),
        arrearsAmount: toMoneyString(it.arrearsAmount),
        leaveEncashmentAmount: toMoneyString(it.leaveEncashmentAmount),
        totalDeductions: toMoneyString(it.totalDeductions),
        employerContributions: toMoneyString(it.employerContributions),
        netPay: toMoneyString(it.netPay),
        ctcForPeriod: toMoneyString(it.ctcForPeriod),
        breakdown: showBreakdown ? this.openPayrollJson(workspaceId, 'run_item', it.id, it.breakdownEncrypted) : null,
        breakdownEncrypted: undefined,
        adjustments: it.adjustments.map((a) => ({ ...a, amount: toMoneyString(a.amount) })),
      })),
      bankExportBatches: run.bankExportBatches.map((b) => ({
        ...b,
        totalAmount: toMoneyString(b.totalAmount),
      })),
    };
  }

  async createRun(actorId: string, workspaceId: string, dto: CreatePayrollRunDto) {
    await this.access.assertPayrollAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_PAYROLL_PREPARE],
      { write: true, feature: 'hrms_payroll' },
    );

    const runType = dto.runType || 'REGULAR';
    const { periodStart, periodEnd } = this.parsePeriodRange(dto.periodKey, dto.periodStart, dto.periodEnd);
    const settings = await this.statutory.ensureSettings(workspaceId);

    const run = await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`hrms_payroll_run:${workspaceId}:${dto.periodKey}:${dto.legalEntityId || 'ALL'}`}))`;

      if (dto.idempotencyKey) {
        const existingByKey = await tx.hrmsPayrollRun.findUnique({
          where: { workspaceId_idempotencyKey: { workspaceId, idempotencyKey: dto.idempotencyKey } },
        });
        if (existingByKey) return existingByKey;
      }

      if (runType === 'REGULAR') {
        const duplicate = await tx.hrmsPayrollRun.findFirst({
          where: {
            workspaceId,
            periodKey: dto.periodKey,
            runType: 'REGULAR',
            legalEntityId: dto.legalEntityId || null,
            branchId: dto.branchId || null,
            departmentId: dto.departmentId || null,
            status: { notIn: ['CANCELLED', 'REVERSED'] },
            reversedByRunId: null,
          },
        });
        if (duplicate) {
          throw new ConflictException({
            code: 'DUPLICATE_PAYROLL_RUN',
            message: `An active REGULAR payroll run (${duplicate.runNumber}, status ${duplicate.status}) already exists for ${dto.periodKey}.`,
            existingRunId: duplicate.id,
          });
        }
      }

      const seqCount = await tx.hrmsPayrollRun.count({ where: { workspaceId, periodKey: dto.periodKey } });
      const prefix = runType === 'REGULAR' ? 'PR' : runType === 'OFF_CYCLE' ? 'OC' : runType === 'FULL_AND_FINAL' ? 'FNF' : 'COR';
      const runNumber = `${prefix}-${dto.periodKey.replace('-', '')}-${String(seqCount + 1).padStart(2, '0')}`;

      return tx.hrmsPayrollRun.create({
        data: {
          workspaceId,
          runNumber,
          runType,
          periodKey: dto.periodKey,
          periodStart,
          periodEnd,
          cutoffDate: dto.cutoffDate ? new Date(dto.cutoffDate) : null,
          payDate: dto.payDate ? new Date(dto.payDate) : null,
          legalEntityId: dto.legalEntityId || null,
          branchId: dto.branchId || null,
          departmentId: dto.departmentId || null,
          currency: settings.currency || 'INR',
          status: 'DRAFT',
          correctsRunId: dto.correctsRunId || null,
          idempotencyKey: dto.idempotencyKey || null,
          preparedById: actorId,
          notes: dto.notes?.trim() || null,
        },
      });
    });

    await this.audit.log({
      workspaceId,
      actorId,
      category: 'PAYROLL',
      action: 'PAYROLL_RUN_CREATED',
      resourceType: 'HrmsPayrollRun',
      resourceId: run.id,
      summary: `Created ${run.runType} payroll run ${run.runNumber} for ${run.periodKey}`,
    });

    // Automatically run initial calculation so draft immediately populates items & exceptions
    return this.calculateRun(actorId, workspaceId, run.id, { employeeIds: dto.employeeIds });
  }

  /**
   * Idempotent decimal payroll calculation across all eligible employees for the run.
   * Refuses execution if run is LOCKED or FINALIZED (immutable).
   */
  async calculateRun(
    actorId: string,
    workspaceId: string,
    runId: string,
    options?: { employeeIds?: string[] },
  ) {
    const auth = await this.access.assertPayrollAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_PAYROLL_PREPARE],
      { write: true, feature: 'hrms_payroll' },
    );

    const run = await this.prisma.hrmsPayrollRun.findFirst({ where: { id: runId, workspaceId } });
    if (!run) throw new NotFoundException({ code: 'PAYROLL_RUN_NOT_FOUND', message: 'Payroll run not found.' });
    if (['LOCKED', 'FINALIZED', 'REVERSED', 'CANCELLED'].includes(run.status)) {
      throw new ConflictException({
        code: 'PAYROLL_RUN_IMMUTABLE',
        message: `Payroll run ${run.runNumber} is ${run.status} and cannot be recalculated.`,
      });
    }

    const { year, month, periodStart, periodEnd, calendarDays } = this.parsePeriodRange(
      run.periodKey,
      run.periodStart.toISOString(),
      run.periodEnd.toISOString(),
    );

    const statResolved = await this.statutory.resolveEffectiveStatutoryRules(workspaceId, periodEnd, false);
    const settings = statResolved.settings;
    const inheritedScopedIds = Array.isArray((run.statutorySnapshot as any)?.scopedEmployeeIds)
      ? ((run.statutorySnapshot as any).scopedEmployeeIds as string[])
      : undefined;
    const targetEmployeeIds =
      options?.employeeIds && options.employeeIds.length > 0
        ? options.employeeIds
        : inheritedScopedIds && inheritedScopedIds.length > 0
          ? inheritedScopedIds
          : undefined;

    const statusFilter =
      run.runType === 'FULL_AND_FINAL'
        ? ['RESIGNED', 'TERMINATED']
        : ['ACTIVE', 'PROBATION', 'CONTRACTUAL', 'INTERNSHIP', 'ON_LEAVE', 'SUSPENDED'];

    const [rawEmployees, fnfSettledItems] = await Promise.all([
      this.prisma.employee.findMany({
        where: {
          workspaceId,
          deletedAt: null,
          ...(run.legalEntityId ? { legalEntityId: run.legalEntityId } : {}),
          ...(run.branchId ? { branchId: run.branchId } : {}),
          ...(run.departmentId ? { departmentId: run.departmentId } : {}),
          ...(targetEmployeeIds && targetEmployeeIds.length > 0 ? { id: { in: targetEmployeeIds } } : {}),
          OR: [
            { ...(run.runType !== 'FULL_AND_FINAL' ? { archivedAt: null } : {}), status: { in: statusFilter } },
            ...(run.runType !== 'FULL_AND_FINAL'
              ? [
                  { exitDate: { gte: periodStart, lte: periodEnd } },
                  { attendanceRecords: { some: { workspaceId, date: { gte: periodStart, lte: periodEnd } } } },
                ]
              : []),
          ],
        },
        include: {
          branch: { select: { id: true, name: true, state: true } },
          compensations: {
            where: { status: 'ACTIVE', effectiveFrom: { lte: periodEnd } },
            orderBy: { version: 'desc' },
            take: 1,
          },
          leaveBalances: {
            where: { year },
            include: { leaveType: { select: { code: true, isPaid: true } } },
          },
        },
        orderBy: { fullName: 'asc' },
      }),
      run.runType === 'REGULAR'
        ? this.prisma.hrmsPayrollRunItem.findMany({
            where: {
              workspaceId,
              payrollRun: { workspaceId, periodKey: run.periodKey, runType: 'FULL_AND_FINAL', status: 'FINALIZED', reversedByRunId: null },
            },
            select: { employeeId: true },
          })
        : Promise.resolve([]),
    ]);

    const fnfSettledSet = new Set(fnfSettledItems.map((i) => i.employeeId));
    const employees = run.runType === 'REGULAR' ? rawEmployees.filter((e) => !fnfSettledSet.has(e.id)) : rawEmployees;

    const empIds = employees.map((e) => e.id);

    const [
      attendanceRecords,
      leaveRequests,
      overtimeRequests,
      onDutyRequests,
      holidays,
      shiftAssignments,
      defaultShift,
      workspaceMeta,
      payrollInputs,
      approvedExpenses,
      dueLoanRepayments,
      activeLoans,
      pendingArrears,
      approvedRetroAdjustments,
      workforcePolicies,
      wsSettingsRow,
      existingItems,
      existingAdjustments,
      prevFinalizedRun,
      lockedPeriod,
      publishedRosterRows,
      shiftVersionRows,
    ] = await Promise.all([
      this.prisma.attendanceRecord.findMany({
        where: { workspaceId, employeeId: { in: empIds }, date: { gte: periodStart, lte: periodEnd } },
        include: {
          shift: {
            select: {
              id: true,
              code: true,
              name: true,
              isOvernight: true,
              shiftAllowanceAmount: true,
              shiftAllowanceMode: true,
              nightAllowanceAmount: true,
              weekendAllowanceAmount: true,
              holidayAllowanceAmount: true,
              fieldAllowanceAmount: true,
              minWorkMinutes: true,
            },
          },
        },
      }),
      this.prisma.leaveRequest.findMany({
        where: {
          workspaceId,
          employeeId: { in: empIds },
          status: 'APPROVED',
          startDate: { lte: periodEnd },
          endDate: { gte: periodStart },
        },
        include: { leaveTypeConfig: { select: { isPaid: true } } },
      }),
      this.prisma.hrmsWorkforceRequest.findMany({
        where: {
          workspaceId,
          employeeId: { in: empIds },
          requestType: 'OVERTIME',
          status: 'APPROVED',
          grantCompOff: false,
          targetDate: { gte: periodStart, lte: periodEnd },
        },
      }),
      this.prisma.hrmsWorkforceRequest.findMany({
        where: {
          workspaceId,
          employeeId: { in: empIds },
          requestType: 'ON_DUTY',
          status: 'APPROVED',
          targetDate: { lte: periodEnd },
        },
      }),
      this.prisma.hrmsHoliday.findMany({
        where: { workspaceId, date: { gte: periodStart, lte: periodEnd }, isOptional: false },
        include: { calendar: true },
      }),
      this.prisma.hrmsShiftAssignment.findMany({
        where: {
          workspaceId,
          isActive: true,
          effectiveFrom: { lte: periodEnd },
          OR: [{ effectiveTo: null }, { effectiveTo: { gte: periodStart } }],
        },
        include: { shift: true },
      }),
      this.prisma.hrmsShiftDefinition.findFirst({
        where: { workspaceId, deletedAt: null, isActive: true },
        orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }],
      }),
      this.prisma.workspace.findUnique({
        where: { id: workspaceId },
        select: { timezone: true },
      }),
      this.prisma.hrmsPayrollInput.findMany({ where: { workspaceId, periodKey: run.periodKey, employeeId: { in: empIds } } }),
      this.prisma.hrmsExpenseClaim.findMany({
        where: { workspaceId, employeeId: { in: empIds }, status: 'APPROVED', payoutMode: 'PAYROLL', payrollRunId: null },
      }),
      this.prisma.hrmsLoanRepayment.findMany({
        where: { workspaceId, employeeId: { in: empIds }, periodKey: run.periodKey, status: 'SCHEDULED', loan: { status: 'ACTIVE' } },
      }),
      run.runType === 'FULL_AND_FINAL'
        ? this.prisma.hrmsLoanAdvance.findMany({ where: { workspaceId, employeeId: { in: empIds }, status: 'ACTIVE' } })
        : Promise.resolve([]),
      this.prisma.hrmsPayrollArrear.findMany({
        where: { workspaceId, employeeId: { in: empIds }, status: 'PENDING_PAYOUT' },
      }),
      this.prisma.hrmsPayrollRetroAdjustment.findMany({
        where: {
          workspaceId,
          employeeId: { in: empIds },
          status: 'APPROVED',
          appliedRunId: null,
          targetPeriodKey: { lte: run.periodKey },
        },
      }),
      this.prisma.hrmsWorkforcePolicy.findMany({
        where: { workspaceId, status: 'ACTIVE', category: { in: ['ATTENDANCE', 'OVERTIME'] } },
      }),
      this.prisma.workspaceSettings.findUnique({
        where: { workspaceId },
        select: { workStartTime: true, workEndTime: true, attendanceRules: true, weeklyHolidays: true },
      }),
      this.prisma.hrmsPayrollRunItem.findMany({ where: { payrollRunId: run.id } }),
      this.prisma.hrmsPayrollAdjustment.findMany({ where: { payrollRunId: run.id } }),
      this.prisma.hrmsPayrollRun.findFirst({
        where: {
          workspaceId,
          runType: 'REGULAR',
          status: 'FINALIZED',
          reversedByRunId: null,
          periodKey: { lt: run.periodKey },
        },
        orderBy: { periodKey: 'desc' },
        include: {
          items: { include: { employee: { select: { employeeCode: true, fullName: true } } } },
        },
      }),
      (this.prisma as any).hrmsAttendancePeriod.findFirst({
        where: { workspaceId, periodKey: run.periodKey, status: 'LOCKED' },
      }),
      this.prisma.hrmsShiftRosterEntry.findMany({
        where: {
          workspaceId,
          employeeId: { in: empIds },
          date: { gte: periodStart, lte: periodEnd },
          publishState: 'PUBLISHED',
        },
        include: { shift: true },
      }),
      typeof (this.prisma as any).hrmsShiftDefinitionVersion?.findMany === 'function'
        ? (this.prisma as any).hrmsShiftDefinitionVersion.findMany({
            where: { workspaceId },
            select: { shiftId: true, version: true, snapshot: true },
          })
        : Promise.resolve([]),
    ]);

    const wsTz = resolveTimeZone(workspaceMeta?.timezone);
    const todayKey = formatDateKeyInTz(new Date(), wsTz);
    let wsWeeklyOffNums = [6, 7];
    try {
      if (wsSettingsRow?.weeklyHolidays) {
        const parsed = JSON.parse(wsSettingsRow.weeklyHolidays);
        if (Array.isArray(parsed) && parsed.length > 0) {
          wsWeeklyOffNums = parsed.map(Number).filter((n) => Number.isInteger(n) && n >= 1 && n <= 7);
        }
      }
    } catch {
      // default weekly offs
    }

    const [benefitEnrollments, lockedSnapshots, allLeavePolicies, allShifts] = await Promise.all([
      this.prisma.hrmsEmployeeBenefitEnrollment.findMany({
        where: { workspaceId, employeeId: { in: empIds }, status: 'ENROLLED', effectiveFrom: { lte: periodEnd } },
      }),
      lockedPeriod
        ? (this.prisma as any).hrmsAttendancePeriodSnapshot.findMany({
            where: { periodId: lockedPeriod.id, version: lockedPeriod.version, employeeId: { in: empIds } },
          })
        : Promise.resolve([]),
      this.prisma.hrmsLeavePolicy.findMany({
        where: { workspaceId, deletedAt: null, isActive: true },
        orderBy: { priority: 'asc' },
      }),
      this.prisma.hrmsShiftDefinition.findMany({
        where: { workspaceId, deletedAt: null },
        select: {
          id: true,
          code: true,
          name: true,
          isOvernight: true,
          shiftAllowanceAmount: true,
          shiftAllowanceMode: true,
          nightAllowanceAmount: true,
          weekendAllowanceAmount: true,
          holidayAllowanceAmount: true,
          fieldAllowanceAmount: true,
        },
      }),
    ]);
    const snapshotByEmp = new Map<string, any>(lockedSnapshots.map((s: any) => [s.employeeId, s]));
    const publishedRosterMap = new Map<string, any>(
      (publishedRosterRows || []).map((r: any) => [`${r.employeeId}:${r.date.toISOString().slice(0, 10)}`, r]),
    );
    const shiftVersionMap = new Map<string, any>(
      (shiftVersionRows || []).map((sv: any) => [`${sv.shiftId}:${sv.version}`, sv.snapshot]),
    );

    // YTD taxable & TDS from earlier finalized runs in current fiscal year
    const fyStartMonth = settings.fiscalYearStartMonth || 4;
    const fyStartYear = month >= fyStartMonth ? year : year - 1;
    const fyStartPeriod = `${fyStartYear}-${String(fyStartMonth).padStart(2, '0')}`;
    const ytdPriorItems = await this.prisma.hrmsPayrollRunItem.findMany({
      where: {
        workspaceId,
        employeeId: { in: empIds },
        payrollRun: {
          status: 'FINALIZED',
          reversedByRunId: null,
          periodKey: { gte: fyStartPeriod, lt: run.periodKey },
        },
      },
      select: { employeeId: true, grossPay: true, tdsDeduction: true },
    });

    const ytdMap = new Map<string, { taxable: Prisma.Decimal; tds: Prisma.Decimal }>();
    for (const y of ytdPriorItems) {
      const cur = ytdMap.get(y.employeeId) || { taxable: D(0), tds: D(0) };
      cur.taxable = cur.taxable.plus(D(y.grossPay));
      cur.tds = cur.tds.plus(D(y.tdsDeduction));
      ytdMap.set(y.employeeId, cur);
    }

    const inputByEmp = new Map(payrollInputs.map((i) => [i.employeeId, i]));
    const existingItemByEmp = new Map(existingItems.map((i) => [i.employeeId, i]));

    const calculatedRun = await this.prisma.$transaction(async (tx) => {
      let totalGross = D(0);
      let totalEarnings = D(0);
      let totalDeductions = D(0);
      let totalStatutoryEmp = D(0);
      let totalStatutoryEr = D(0);
      let totalReimbursements = D(0);
      let totalLoanRecovery = D(0);
      let totalArrears = D(0);
      let totalNetPay = D(0);
      let totalCtcCost = D(0);
      let exceptionCount = 0;
      let unresolvedDiscrepancyCount = 0;

      const allExceptions: Array<{ employeeId: string; employeeCode: string; fullName: string; severity: string; code: string; message: string }> = [];
      const currentForVariance: Array<{ employeeId: string; employeeCode: string; fullName: string; grossPay: Prisma.Decimal; netPay: Prisma.Decimal; totalDeductions: Prisma.Decimal }> = [];

      for (const emp of employees) {
        const comp = emp.compensations[0] || null;
        const empInput = inputByEmp.get(emp.id) || null;
        const empAtt = attendanceRecords.filter((a) => a.employeeId === emp.id);
        const empLeaves = leaveRequests.filter((l) => l.employeeId === emp.id);
        const empOt = overtimeRequests.filter((o) => o.employeeId === emp.id);
        const empExp = approvedExpenses.filter((e) => e.employeeId === emp.id);
        const empRepayments = dueLoanRepayments.filter((r) => r.employeeId === emp.id);
        const empArrears = pendingArrears.filter((a) => a.employeeId === emp.id);
        const empRetro = approvedRetroAdjustments.filter((r) => r.employeeId === emp.id);
        const empBenefits = benefitEnrollments.filter((b) => b.employeeId === emp.id);
        const empAdj = existingAdjustments.filter((a) => a.employeeId === emp.id);

        const itemExceptions: Array<{ code: string; severity: 'ERROR' | 'WARNING'; message: string }> = [];

        if (!comp) {
          itemExceptions.push({
            code: 'MISSING_COMPENSATION',
            severity: 'ERROR',
            message: `No active compensation structure configured for ${emp.employeeCode} (${emp.fullName}).`,
          });
        }
        if (!emp.bankDetailsEncrypted) {
          itemExceptions.push({
            code: 'MISSING_BANK_DETAILS',
            severity: 'WARNING',
            message: 'Employee bank details are missing; bank transfer advice export will exclude this employee until added.',
          });
        }
        if (settings.statutoryEnabled && settings.requireStatutoryVerification && !statResolved.readiness.ready) {
          itemExceptions.push({
            code: 'STATUTORY_UNVERIFIED',
            severity: 'WARNING',
            message: 'Statutory rule sets are not yet verified for production processing.',
          });
        }

        // Attendance, Leave & Mid-month proration resolution (deduplicated single-source aggregation)
        const effPolicy = resolveAttendancePolicy({
          employee: emp,
          policies: workforcePolicies,
          workspaceSettings: wsSettingsRow,
          referenceDate: periodEnd,
        });

        let lopDays = D(0);
        let paidLeaveDays = D(0);
        let paidHours = D(0);
        let overtimeHours = D(0);
        let attendanceSource = auth.state.features.attendanceModuleSubscribed ? 'ATTENDANCE_MODULE' : 'AUTHORIZED_INPUT';

        // Mid-month joiner / leaver proration
        let activeDaysInPeriod = calendarDays;
        if (emp.joiningDate && emp.joiningDate > periodStart && emp.joiningDate <= periodEnd) {
          const missedBeforeJoin = Math.max(0, Math.floor((emp.joiningDate.getTime() - periodStart.getTime()) / 86_400_000));
          activeDaysInPeriod = Math.max(0, activeDaysInPeriod - missedBeforeJoin);
          itemExceptions.push({
            code: 'MID_MONTH_JOINER',
            severity: 'WARNING',
            message: `Joined mid-period on ${emp.joiningDate.toISOString().slice(0, 10)}; prorated to ${activeDaysInPeriod} days.`,
          });
        }
        if (emp.exitDate && emp.exitDate >= periodStart && emp.exitDate < periodEnd) {
          const missedAfterExit = Math.max(0, Math.floor((periodEnd.getTime() - emp.exitDate.getTime()) / 86_400_000));
          activeDaysInPeriod = Math.max(0, activeDaysInPeriod - missedAfterExit);
          itemExceptions.push({
            code: 'MID_MONTH_EXIT',
            severity: 'WARNING',
            message: `Exited mid-period on ${emp.exitDate.toISOString().slice(0, 10)}; prorated to ${activeDaysInPeriod} days.`,
          });
        }

        const periodStartKey = periodStart.toISOString().slice(0, 10);
        const periodEndKey = periodEnd.toISOString().slice(0, 10);
        const attByDateKey = new Map<string, (typeof empAtt)[number]>();
        for (const a of empAtt) {
          attByDateKey.set(a.date.toISOString().slice(0, 10), a);
        }

        let attWorkMins = 0;
        let attOtMins = 0;
        let weekdayOtMins = 0;
        let weekendOtMins = 0;
        let holidayOtMins = 0;
        let nightOtMins = 0;
        let openEmpDiscrepancies = 0;
        let scheduledWorkingDaysEmp = 0;
        let workedOnScheduledDaysEmp = 0;
        let paidOffsAndHolidaysEmp = 0;

        const shiftsMapForAllowances = new Map<string, any>();
        for (const sh of allShifts as any[]) {
          shiftsMapForAllowances.set(sh.id, {
            ...sh,
            shiftAllowanceAmount: Number(sh.shiftAllowanceAmount || 0),
            nightAllowanceAmount: Number(sh.nightAllowanceAmount || 0),
            weekendAllowanceAmount: Number(sh.weekendAllowanceAmount || 0),
            holidayAllowanceAmount: Number(sh.holidayAllowanceAmount || 0),
            fieldAllowanceAmount: Number(sh.fieldAllowanceAmount || 0),
          });
        }

        // Index approved OT requests by dateKey (preferring approvedMinutes over requestedMinutes)
        const approvedOtReqByDate = new Map<string, { minutes: number; category?: string | null }>();
        for (const ot of empOt) {
          if (!ot.targetDate) continue;
          const otKey = ot.targetDate.toISOString().slice(0, 10);
          const mins = Math.max(0, Number((ot as any).approvedMinutes ?? ot.requestedMinutes ?? 0));
          const prev = approvedOtReqByDate.get(otKey);
          approvedOtReqByDate.set(otKey, {
            minutes: (prev?.minutes || 0) + mins,
            category: (ot as any).overtimeCategory || prev?.category || null,
          });
        }
        const countedOtDates = new Set<string>();

        for (const a of empAtt) {
          const attDk = a.date.toISOString().slice(0, 10);
          attWorkMins += a.workMinutes || 0;
          if (effPolicy.overtimeEnabled) {
            const approvedRecOt = effPolicy.overtimeRequiresApproval
              ? Number((a as any).approvedOvertimeMinutes ?? 0)
              : Number((a as any).approvedOvertimeMinutes || (a as any).rawOvertimeMinutes || a.overtimeMinutes || 0);
            const reqInfo = approvedOtReqByDate.get(attDk);
            const approvedReqOt = reqInfo?.minutes || 0;
            const dayOt = Math.max(approvedRecOt, approvedReqOt);
            attOtMins += dayOt;

            const savedSum =
              Number((a as any).weekdayOvertimeMinutes || 0) +
              Number((a as any).weekendOvertimeMinutes || 0) +
              Number((a as any).holidayOvertimeMinutes || 0) +
              Number((a as any).nightOvertimeMinutes || 0);
            if (dayOt > 0 && savedSum > 0 && approvedRecOt >= approvedReqOt) {
              weekdayOtMins += Number((a as any).weekdayOvertimeMinutes || 0);
              weekendOtMins += Number((a as any).weekendOvertimeMinutes || 0);
              holidayOtMins += Number((a as any).holidayOvertimeMinutes || 0);
              nightOtMins += Number((a as any).nightOvertimeMinutes || 0);
            } else if (dayOt > 0) {
              const cat = categorizeOvertimeMinutes({
                overtimeMinutes: dayOt,
                workStart: a.checkInAt,
                workEnd: a.checkOutAt,
                isHoliday: Boolean(a.isHoliday),
                isWeeklyOff: Boolean(a.isWeeklyOff),
                nightWindowStart: effPolicy.nightWindowStart,
                nightWindowEnd: effPolicy.nightWindowEnd,
                timeZone: wsTz,
                multipliers: {
                  weekday: Number(comp?.overtimeHourlyMultiplier || 1.5),
                  weekend: Number((settings as any).weekendOvertimeMultiplier || 2.0),
                  holiday: Number((settings as any).holidayOvertimeMultiplier || 2.5),
                  night: Number((settings as any).nightOvertimeMultiplier || 1.75),
                },
              });
              weekdayOtMins += cat.weekdayMinutes;
              weekendOtMins += cat.weekendMinutes;
              holidayOtMins += cat.holidayMinutes;
              nightOtMins += cat.nightMinutes;
            }
            countedOtDates.add(attDk);
          }
          const baseDayMins = a.shift?.minWorkMinutes || Number(settings.standardDailyHours || 8) * 60 || 480;
          const pLeaveUnits = (a.paidLeaveMinutes || 0) > 0 ? Math.min(1, a.paidLeaveMinutes / baseDayMins) : 0;
          if (pLeaveUnits > 0) {
            paidLeaveDays = paidLeaveDays.plus(D(pLeaveUnits).toDecimalPlaces(2));
          }
          const unitsDec = a.payableUnits != null ? D(a.payableUnits) : D(a.status === 'ABSENT' ? 0 : a.status === 'HALF_DAY' ? 0.5 : 1);
          const units = unitsDec.toNumber();
          const isDayOff = Boolean(a.isHoliday || a.isWeeklyOff || a.status === 'HOLIDAY' || a.status === 'WEEKLY_OFF');
          if (isDayOff) {
            paidOffsAndHolidaysEmp += 1;
          } else {
            scheduledWorkingDaysEmp += 1;
            workedOnScheduledDaysEmp += Math.max(0, units - pLeaveUnits);
            if (unitsDec.lessThan(1)) {
              lopDays = lopDays.plus(D(1).minus(unitsDec).toDecimalPlaces(2));
            }
          }
          if (a.discrepancyStatus === 'OPEN') {
            openEmpDiscrepancies++;
          }
          if (a.shiftId && (a as any).shiftVersion != null) {
            const pinnedSnap = shiftVersionMap.get(`${a.shiftId}:${(a as any).shiftVersion}`);
            if (pinnedSnap) {
              shiftsMapForAllowances.set(a.shiftId, {
                id: a.shiftId,
                code: a.shift?.code || pinnedSnap.code || null,
                name: a.shift?.name || pinnedSnap.name || 'Shift',
                isOvernight: Boolean(pinnedSnap.isOvernight ?? a.shift?.isOvernight),
                shiftAllowanceAmount: Number(pinnedSnap.shiftAllowanceAmount ?? a.shift?.shiftAllowanceAmount ?? 0),
                shiftAllowanceMode: String(pinnedSnap.shiftAllowanceMode ?? a.shift?.shiftAllowanceMode ?? 'NONE'),
                nightAllowanceAmount: Number(pinnedSnap.nightAllowanceAmount ?? (a.shift as any)?.nightAllowanceAmount ?? 0),
                weekendAllowanceAmount: Number(pinnedSnap.weekendAllowanceAmount ?? (a.shift as any)?.weekendAllowanceAmount ?? 0),
                holidayAllowanceAmount: Number(pinnedSnap.holidayAllowanceAmount ?? (a.shift as any)?.holidayAllowanceAmount ?? 0),
                fieldAllowanceAmount: Number(pinnedSnap.fieldAllowanceAmount ?? (a.shift as any)?.fieldAllowanceAmount ?? 0),
              });
            }
          }
        }

        const liveAllowanceResult = computeShiftAndWorkAllowances({
          records: empAtt as any[],
          shiftsById: shiftsMapForAllowances,
          activeDaysInPeriod,
          totalCalendarDaysInPeriod: calendarDays,
        });
        let shiftAllowanceAmt = D(liveAllowanceResult.totalAllowances);
        let liveShiftAllowAmt = D(liveAllowanceResult.shiftAllowanceAmount);
        let liveNightAllowAmt = D(liveAllowanceResult.nightAllowanceAmount);
        let liveWeekendAllowAmt = D(liveAllowanceResult.weekendAllowanceAmount);
        let liveHolidayAllowAmt = D(liveAllowanceResult.holidayAllowanceAmount);
        let liveFieldAllowAmt = D(liveAllowanceResult.fieldAllowanceAmount);
        let liveAllowanceExplanations = liveAllowanceResult.explanations;

        // Only fold in approved LeaveRequest days that do NOT already have a reconciled AttendanceRecord row (deduplicated per dateKey)
        const fallbackLeaveWeightByDate = new Map<string, number>();
          const stdDailyHrs = Math.max(1, Number(settings.standardDailyHours || 8));
        for (const lr of empLeaves) {
          const isPaid = lr.leaveTypeConfig ? lr.leaveTypeConfig.isPaid : lr.leaveType !== 'UNPAID';
          const lStart = lr.startDate.toISOString().slice(0, 10);
          const lEnd = lr.endDate.toISOString().slice(0, 10);
          const boundedStart = lStart < periodStartKey ? periodStartKey : lStart;
          const boundedEnd = lEnd > periodEndKey ? periodEndKey : lEnd;
          const keys = eachDateKey(boundedStart, boundedEnd, 45);
          const weightPerDay = resolveLeaveDurationUnits({
            durationMode: lr.durationMode || 'FULL_DAY',
            totalHours: (lr as any).totalHours,
            startTime: lr.startTime,
            endTime: lr.endTime,
            standardDailyHours: stdDailyHrs,
          });

          for (const dk of keys) {
            if (!attByDateKey.has(dk)) {
              const already = fallbackLeaveWeightByDate.get(dk) || 0;
              const remainingRoom = Math.max(0, 1 - already);
              const appliedWeight = Math.min(remainingRoom, weightPerDay);
              if (appliedWeight <= 0) continue;
              fallbackLeaveWeightByDate.set(dk, already + appliedWeight);
              if (isPaid) paidLeaveDays = paidLeaveDays.plus(D(appliedWeight));
              else lopDays = lopDays.plus(D(appliedWeight));
            }
          }
        }

        // Count scheduled working days & unlogged days cleanly across the active window when no locked snapshot exists
        if (!snapshotByEmp.has(emp.id)) {
          const empOnDuty = onDutyRequests.filter((r) => r.employeeId === emp.id);
          const joinKey = emp.joiningDate ? emp.joiningDate.toISOString().slice(0, 10) : null;
          const exitKey = emp.exitDate ? emp.exitDate.toISOString().slice(0, 10) : null;
          let unloggedWorkingDays = 0;

          for (const dk of eachDateKey(periodStartKey, periodEndKey, 45)) {
            if ((joinKey && dk < joinKey) || (exitKey && dk > exitKey)) continue;
            if (attByDateKey.has(dk)) continue;

            const isHol = holidays.some(
              (h) =>
                h.date.toISOString().slice(0, 10) === dk &&
                (h.calendar?.scopeType === 'WORKSPACE' ||
                  (h.calendar?.scopeType === 'BRANCH' && emp.branchId && h.calendar.branchId === emp.branchId) ||
                  (h.calendar?.scopeType === 'DEPARTMENT' && emp.departmentId && h.calendar.departmentId === emp.departmentId)),
            );
            const publishedRoster = publishedRosterMap.get(`${emp.id}:${dk}`);
            if (publishedRoster?.status === 'OFF' || publishedRoster?.status === 'HOLIDAY') {
              paidOffsAndHolidaysEmp += 1;
              continue;
            }
            const matchedShiftAsg = publishedRoster?.shift ? null : resolveAssignedShiftAssignment(shiftAssignments, emp, new Date(`${dk}T00:00:00Z`));
            const empShift = publishedRoster?.shift || matchedShiftAsg?.shift || defaultShift;
            let empWeeklyOffs = wsWeeklyOffNums;
            if (Array.isArray(empShift?.weeklyOffDays) && (empShift.weeklyOffDays as unknown[]).length > 0) {
              empWeeklyOffs = (empShift.weeklyOffDays as number[]).filter((n) => n >= 1 && n <= 7);
            }
            const isWeeklyOff = !isHol && empWeeklyOffs.includes(getIsoWeekdayForKey(dk));
            if (isHol || isWeeklyOff) {
              paidOffsAndHolidaysEmp += 1;
              continue;
            }

            scheduledWorkingDaysEmp += 1;

            const isOnDuty = empOnDuty.some((r) => {
              if (!r.targetDate) return false;
              const s = r.targetDate.toISOString().slice(0, 10);
              const e = (r.endDate || r.targetDate).toISOString().slice(0, 10);
              return s <= dk && e >= dk;
            });
            if (isOnDuty) {
              workedOnScheduledDaysEmp += 1;
              continue;
            }

            if (!auth.state.features.attendanceModuleSubscribed) {
              // In HRMS-only mode without attendance tracking, future/present scheduled days count as worked unless leave/LOP input exists
              const coveredByLeave = fallbackLeaveWeightByDate.get(dk) || 0;
              workedOnScheduledDaysEmp += Math.max(0, 1 - coveredByLeave);
              continue;
            }

            if (dk > todayKey) {
              workedOnScheduledDaysEmp += Math.max(0, 1 - (fallbackLeaveWeightByDate.get(dk) || 0));
              continue;
            }

            const coveredByLeave = fallbackLeaveWeightByDate.get(dk) || 0;
            const unloggedPortion = Math.max(0, 1 - coveredByLeave);
            if (unloggedPortion > 0) {
              lopDays = lopDays.plus(D(unloggedPortion).toDecimalPlaces(2));
              unloggedWorkingDays += 1;
            }
          }

          if (unloggedWorkingDays > 0) {
            itemExceptions.push({
              code: 'UNLOGGED_SCHEDULED_WORKING_DAYS',
              severity: 'WARNING',
              message: `${unloggedWorkingDays} past scheduled working day(s) had no attendance punch or approved leave and were marked unpaid LOP.`,
            });
          }
        }

        // Policy-driven late arrival LOP deduction
        const lateDedRes = computeLateDeductionDays({
          records: empAtt,
          lateDeduction: effPolicy.lateDeduction,
        });
        if (lateDedRes.lateDeductionDays > 0) {
          itemExceptions.push({
            code: 'POLICY_LATE_DEDUCTION',
            severity: 'WARNING',
            message: `${lateDedRes.qualifyingLateCount} late arrival(s) triggered ${lateDedRes.lateDeductionDays} LOP day(s) under attendance policy.`,
          });
        }

        if (openEmpDiscrepancies > 0) {
          unresolvedDiscrepancyCount += openEmpDiscrepancies;
          itemExceptions.push({
            code: 'ATTENDANCE_DISCREPANCIES_OPEN',
            severity: 'WARNING',
            message: `${openEmpDiscrepancies} unresolved attendance discrepancy record(s) (missing punch, leave conflict, or geofence flag).`,
          });
        }

        // Include approved OT requests whose dates have no AttendanceRecord yet (never double-counting dates already covered above)
        if (effPolicy.overtimeEnabled) {
          for (const [otDk, reqInfo] of approvedOtReqByDate.entries()) {
            if (!countedOtDates.has(otDk)) {
              attOtMins += reqInfo.minutes;
              const cat = String(reqInfo.category || '').toUpperCase();
              if (cat === 'HOLIDAY') holidayOtMins += reqInfo.minutes;
              else if (cat === 'WEEKEND') weekendOtMins += reqInfo.minutes;
              else if (cat === 'NIGHT') nightOtMins += reqInfo.minutes;
              else weekdayOtMins += reqInfo.minutes;
            }
          }
        }
        paidHours = D(attWorkMins).dividedBy(60).toDecimalPlaces(2);
        overtimeHours = D(attOtMins).dividedBy(60).toDecimalPlaces(2);

        const unifiedLive = computeUnifiedPayableAndLop({
          lopDayBasis: String(settings.lopDayBasis || 'CALENDAR_DAYS'),
          calendarDaysInPeriod: calendarDays,
          activeDaysInPeriod,
          scheduledWorkingDays: scheduledWorkingDaysEmp || Number(settings.standardWorkingDays || 26),
          standardWorkingDays: Number(settings.standardWorkingDays || 26),
          rawCalendarPayableDays: Math.max(0, activeDaysInPeriod - lopDays.toNumber()),
          rawLopDays: lopDays.toNumber(),
          lateDeductionDays: lateDedRes.lateDeductionDays,
          workedOnScheduledDays: workedOnScheduledDaysEmp,
          paidLeaveDays: paidLeaveDays.toNumber(),
          paidOffsAndHolidays: paidOffsAndHolidaysEmp,
        });
        let payableDays = D(unifiedLive.payableDays);
        lopDays = D(unifiedLive.lopDays);

        // Retro adjustments carried forward from post-finalization corrections on earlier closed runs
        let retroEarningAmt = D(0);
        if (empRetro.length > 0 && comp) {
          const retroDiv =
            settings.lopDayBasis === 'FIXED_30_DAYS'
              ? D(30)
              : D(settings.lopDayBasis === 'WORKING_DAYS' ? settings.standardWorkingDays || 26 : calendarDays || 30);
          const perDayGross = D(comp.monthlyGross).dividedBy(retroDiv);
          for (const ra of empRetro) {
            if (Number(ra.deltaAmount || 0) !== 0) {
              retroEarningAmt = retroEarningAmt.plus(D(ra.deltaAmount));
            } else {
              const dayVal = perDayGross.times(D(ra.deltaPayableDays || 0));
              const otRate = comp.hourlyRate
                ? D(comp.hourlyRate).times(D(comp.overtimeHourlyMultiplier || 1.5))
                : perDayGross.dividedBy(D(settings.standardDailyHours || 8)).times(D(comp.overtimeHourlyMultiplier || 1.5));
              const otVal = otRate.times(D(ra.deltaOvertimeHours || 0));
              retroEarningAmt = retroEarningAmt.plus(dayVal).plus(otVal);
            }
          }
          retroEarningAmt = roundMoney(retroEarningAmt, (settings.roundingMode as any) || 'NEAREST_UNIT');
        }

        let weekdayOvertimeHours = D(weekdayOtMins).dividedBy(60).toDecimalPlaces(2);
        let weekendOvertimeHours = D(weekendOtMins).dividedBy(60).toDecimalPlaces(2);
        let holidayOvertimeHours = D(holidayOtMins).dividedBy(60).toDecimalPlaces(2);
        let nightOvertimeHours = D(nightOtMins).dividedBy(60).toDecimalPlaces(2);

        const snap: any = snapshotByEmp.get(emp.id);
        if (snap) {
          attendanceSource = 'ATTENDANCE_PERIOD_SNAPSHOT';
          payableDays = D(snap.payableDays);
          lopDays = D(snap.lopDays);
          paidLeaveDays = D(snap.paidLeaveDays);
          paidHours = D(snap.totalWorkMinutes || 0).dividedBy(60).toDecimalPlaces(2);
          overtimeHours = D(snap.approvedOvertimeMinutes || 0).dividedBy(60).toDecimalPlaces(2);
          weekdayOvertimeHours = D(snap.weekdayOvertimeMinutes || 0).dividedBy(60).toDecimalPlaces(2);
          weekendOvertimeHours = D(snap.weekendOvertimeMinutes || 0).dividedBy(60).toDecimalPlaces(2);
          holidayOvertimeHours = D(snap.holidayOvertimeMinutes || 0).dividedBy(60).toDecimalPlaces(2);
          nightOvertimeHours = D(snap.nightOvertimeMinutes || 0).dividedBy(60).toDecimalPlaces(2);
          liveShiftAllowAmt = D(snap.shiftAllowanceAmount || 0);
          liveNightAllowAmt = D(snap.nightAllowanceAmount || 0);
          liveWeekendAllowAmt = D(snap.weekendAllowanceAmount || 0);
          liveHolidayAllowAmt = D(snap.holidayAllowanceAmount || 0);
          liveFieldAllowAmt = D(snap.fieldAllowanceAmount || 0);
          shiftAllowanceAmt = liveShiftAllowAmt
            .plus(liveNightAllowAmt)
            .plus(liveWeekendAllowAmt)
            .plus(liveHolidayAllowAmt)
            .plus(liveFieldAllowAmt);
          if (Array.isArray(snap.allowanceBreakdownJson)) {
            liveAllowanceExplanations = snap.allowanceBreakdownJson;
          }
        }

        // Overlay authorized payroll inputs (required when Attendance module is unsubscribed or for manual overrides)
        const basisCap = D(unifiedLive.basisDays || activeDaysInPeriod);
        if (empInput) {
          attendanceSource = empAtt.length > 0 || snap ? 'HYBRID' : 'AUTHORIZED_INPUT';
          if (empInput.lopDays !== null && empInput.lopDays !== undefined) {
            lopDays = D(empInput.lopDays);
            payableDays = Decimal.max(basisCap.minus(lopDays), D(0));
          }
          if (empInput.payableDays !== null && empInput.payableDays !== undefined) {
            payableDays = D(empInput.payableDays);
            lopDays = Decimal.max(basisCap.minus(payableDays), D(0));
          }
          if (empInput.paidHours !== null && empInput.paidHours !== undefined) {
            paidHours = D(empInput.paidHours);
          }
          if (empInput.overtimeHours !== null && empInput.overtimeHours !== undefined) {
            overtimeHours = D(empInput.overtimeHours);
            weekdayOvertimeHours = D(0);
            weekendOvertimeHours = D(0);
            holidayOvertimeHours = D(0);
            nightOvertimeHours = D(0);
          }
        }

        // LOP_DAYS_OVERRIDE adjustments
        for (const adj of empAdj) {
          if (adj.adjustmentType === 'LOP_DAYS_OVERRIDE') {
            lopDays = Decimal.max(D(adj.amount), D(0));
            payableDays = Decimal.max(basisCap.minus(lopDays), D(0));
          }
        }

        if (payableDays.isZero() && comp?.wageType === 'MONTHLY') {
          itemExceptions.push({
            code: 'ZERO_PAYABLE_DAYS',
            severity: 'WARNING',
            message: 'Payable days resolved to 0 for this period.',
          });
        }

        const reimbursementsAmt = empExp.reduce((acc, e) => acc.plus(D(e.approvedAmount ?? e.amount)), D(0));
        const arrearsAmt = empArrears.reduce((acc, a) => acc.plus(D(a.netArrearAmount)), D(0));
        const loanRecoveryAmt =
          run.runType === 'FULL_AND_FINAL'
            ? activeLoans.filter((l) => l.employeeId === emp.id).reduce((acc, l) => acc.plus(D(l.outstandingBalance)), D(0))
            : empRepayments.reduce((acc, r) => acc.plus(D(r.scheduledAmount)), D(0));
        const benefitErCost = empBenefits.reduce((acc, b) => acc.plus(D(b.employerMonthlyAmount)), D(0));
        const benefitEmpDed = empBenefits.reduce((acc, b) => acc.plus(D(b.employeeMonthlyDeduction)), D(0));

        // Full-and-Final leave encashment strictly respects leave policy encashmentEnabled & maxEncashmentDays
        let leaveEncashmentAmt = D(0);
        if (run.runType === 'FULL_AND_FINAL' && comp) {
          const policyByType = new Map<string, any>();
          for (const p of (allLeavePolicies || []) as any[]) {
            if (!policyByType.has(p.leaveTypeId)) policyByType.set(p.leaveTypeId, p);
          }
          const encashableDays = emp.leaveBalances
            .filter((b) => {
              if (!b.leaveType?.isPaid) return false;
              const pol = policyByType.get(b.leaveTypeId);
              if (pol && pol.encashmentEnabled === false) return false;
              return true;
            })
            .reduce((acc, b) => {
              const pol = policyByType.get(b.leaveTypeId);
              const availDec = D(b.allocated)
                .plus(D(b.accrued))
                .plus(D(b.carriedForward))
                .plus(D(b.adjusted))
                .minus(D(b.used).plus(D(b.encashed)).plus(D(b.expired)));
              const available = Math.max(0, availDec.toNumber());
              const cap = pol && Number(pol.maxEncashmentDays || 0) > 0 ? Math.min(available, Number(pol.maxEncashmentDays)) : available;
              return acc + cap;
            }, 0);
          if (encashableDays > 0) {
            const perDayDiv =
              settings.lopDayBasis === 'FIXED_30_DAYS'
                ? D(30)
                : D(settings.lopDayBasis === 'WORKING_DAYS' ? settings.standardWorkingDays || 26 : calendarDays || 30);
            const perDay = D(comp.monthlyGross).dividedBy(perDayDiv);
            leaveEncashmentAmt = roundMoney(perDay.times(D(encashableDays)), (settings.roundingMode as any) || 'NEAREST_UNIT');
          }
        }

        const components = comp
          ? this.compensation.openCompensationComponents(workspaceId, emp.id, comp.componentsEncrypted)
          : [];
        const empStat = ((comp?.statutoryConfig as EmployeeStatutoryConfig | null) || {}) as EmployeeStatutoryConfig;
        const ytd = ytdMap.get(emp.id) || { taxable: D(0), tds: D(0) };

        const calc = comp
          ? calculatePayrollItem({
              wageType: (comp.wageType as any) || 'MONTHLY',
              annualCtc: comp.annualCtc,
              monthlyGrossTarget: comp.monthlyGross,
              hourlyRate: comp.hourlyRate,
              dailyRate: comp.dailyRate,
              overtimeHourlyMultiplier: comp.overtimeHourlyMultiplier,
              weekendOvertimeMultiplier: (settings as any).weekendOvertimeMultiplier ?? 2.0,
              holidayOvertimeMultiplier: (settings as any).holidayOvertimeMultiplier ?? 2.5,
              nightOvertimeMultiplier: (settings as any).nightOvertimeMultiplier ?? 1.75,
              weekdayOvertimeHours,
              weekendOvertimeHours,
              holidayOvertimeHours,
              nightOvertimeHours,
              shiftAllowanceAmount: liveShiftAllowAmt,
              nightAllowanceAmount: liveNightAllowAmt,
              weekendAllowanceAmount: liveWeekendAllowAmt,
              holidayAllowanceAmount: liveHolidayAllowAmt,
              fieldAllowanceAmount: liveFieldAllowAmt,
              allowanceExplanations: liveAllowanceExplanations,
              lopDayBasis: (settings.lopDayBasis as any) || 'CALENDAR_DAYS',
              roundingMode: (settings.roundingMode as any) || 'NEAREST_UNIT',
              calendarDays,
              workingDays: settings.standardWorkingDays,
              payableDays,
              lopDays,
              paidHours: paidHours.greaterThan(0)
                ? paidHours
                : comp.wageType === 'HOURLY'
                  ? D(0)
                  : payableDays.times(D(settings.standardDailyHours)),
              overtimeHours,
              standardDailyHours: settings.standardDailyHours,
              components,
              incentiveAmount: empInput?.incentiveAmount || 0,
              bonusAmount: empInput?.bonusAmount || 0,
              adhocEarnings: empInput?.adhocEarnings || 0,
              adhocDeductions: empInput?.adhocDeductions || 0,
              reimbursements: reimbursementsAmt,
              arrearsAmount: arrearsAmt,
              leaveEncashmentAmount: leaveEncashmentAmt,
              loanRecovery: loanRecoveryAmt,
              benefitEmployerCost: benefitErCost,
              benefitEmployeeDeduction: benefitEmpDed,
              adjustments: [
                ...empAdj.map((a) => ({
                  adjustmentType: a.adjustmentType,
                  label: a.label,
                  amount: a.amount,
                  isTaxable: a.isTaxable,
                })),
                ...(retroEarningAmt.greaterThan(0)
                  ? [{ adjustmentType: 'EARNING', label: 'Attendance Retro Adjustment', amount: retroEarningAmt, isTaxable: true }]
                  : retroEarningAmt.isNegative()
                    ? [{ adjustmentType: 'DEDUCTION', label: 'Attendance Retro Recovery', amount: retroEarningAmt.abs(), isTaxable: false }]
                    : []),
              ],
              statutoryEnabled: settings.statutoryEnabled,
              calendarMonth: month,
              branchState: emp.branch?.state || null,
              empStatutory: { ...empStat, taxRegime: (comp.taxRegime as any) || empStat.taxRegime || 'NEW' },
              pfRule: (statResolved.rules.pf?.config as any) || null,
              esiRule: (statResolved.rules.esi?.config as any) || null,
              ptRule: (statResolved.rules.pt?.config as any) || null,
              tdsRule: (statResolved.rules.tds?.config as any) || null,
              ytdTaxableBeforePeriod: ytd.taxable,
              ytdTdsBeforePeriod: ytd.tds,
            })
          : null;

        if (calc && calc.netPay.isNegative()) {
          itemExceptions.push({
            code: 'NEGATIVE_NET_PAY',
            severity: 'ERROR',
            message: `Net pay is negative (${toMoneyString(calc.netPay)}). Review deductions or loan recovery before finalizing.`,
          });
        }

        const itemId = existingItemByEmp.get(emp.id)?.id || crypto.randomUUID();
        const breakdownPayload = {
          earnings: calc?.earningsLines || [],
          deductions: calc?.deductionLines || [],
          employerContributions: calc?.employerLines || [],
          reimbursements: calc?.reimbursementLines || [],
          taxSummary: calc?.taxSummary || null,
          reconciliationDiff: calc ? toMoneyString(calc.reconciliationDiff) : '0.00',
          consumedExpenseClaimIds: empExp.map((e) => e.id),
          consumedLoanRepaymentIds: empRepayments.map((r) => r.id),
          consumedArrearIds: empArrears.map((a) => a.id),
          consumedRetroAdjustmentIds: empRetro.map((r) => r.id),
          shiftAllowanceAmount: shiftAllowanceAmt.toString(),
          allowanceExplanations: liveAllowanceExplanations,
          overtimeCategories: {
            weekdayHours: weekdayOvertimeHours.toString(),
            weekendHours: weekendOvertimeHours.toString(),
            holidayHours: holidayOvertimeHours.toString(),
            nightHours: nightOvertimeHours.toString(),
          },
          retroAdjustmentAmount: retroEarningAmt.toString(),
        };
        const sealedBreakdown = this.sealPayroll(workspaceId, 'run_item', itemId, breakdownPayload);

        const itemData = {
          departmentId: emp.departmentId,
          branchId: emp.branchId,
          designationId: emp.designationId,
          compensationId: comp?.id || null,
          wageType: comp?.wageType || 'MONTHLY',
          calendarDays: D(calendarDays),
          workingDays: D(settings.standardWorkingDays),
          payableDays,
          lopDays,
          paidLeaveDays,
          paidHours,
          overtimeHours,
          attendanceSource,
          basicPay: calc?.basicPay || D(0),
          grossPay: calc?.grossPay || D(0),
          totalEarnings: calc?.totalEarnings || D(0),
          pfEmployee: calc?.pfEmployee || D(0),
          pfEmployer: calc?.pfEmployer || D(0),
          esiEmployee: calc?.esiEmployee || D(0),
          esiEmployer: calc?.esiEmployer || D(0),
          ptDeduction: calc?.ptDeduction || D(0),
          tdsDeduction: calc?.tdsDeduction || D(0),
          otherDeductions: calc?.otherDeductions || D(0),
          loanRecovery: calc?.loanRecovery || D(0),
          reimbursements: calc?.reimbursements || D(0),
          arrearsAmount: calc?.arrearsAmount || D(0),
          leaveEncashmentAmount: calc?.leaveEncashmentAmount || D(0),
          totalDeductions: calc?.totalDeductions || D(0),
          employerContributions: calc?.employerContributions || D(0),
          netPay: calc?.netPay || D(0),
          ctcForPeriod: calc?.ctcForPeriod || D(0),
          breakdownEncrypted: sealedBreakdown,
          exceptions: itemExceptions as unknown as Prisma.InputJsonValue,
        };

        if (existingItemByEmp.has(emp.id)) {
          await tx.hrmsPayrollRunItem.update({ where: { id: itemId }, data: itemData });
        } else {
          await tx.hrmsPayrollRunItem.create({
            data: { id: itemId, workspaceId, payrollRunId: run.id, employeeId: emp.id, ...itemData },
          });
        }

        if (calc) {
          totalGross = totalGross.plus(calc.grossPay);
          totalEarnings = totalEarnings.plus(calc.totalEarnings);
          totalDeductions = totalDeductions.plus(calc.totalDeductions);
          totalStatutoryEmp = totalStatutoryEmp.plus(calc.pfEmployee).plus(calc.esiEmployee).plus(calc.ptDeduction).plus(calc.tdsDeduction);
          totalStatutoryEr = totalStatutoryEr.plus(calc.pfEmployer).plus(calc.esiEmployer);
          totalReimbursements = totalReimbursements.plus(calc.reimbursements);
          totalLoanRecovery = totalLoanRecovery.plus(calc.loanRecovery);
          totalArrears = totalArrears.plus(calc.arrearsAmount);
          totalNetPay = totalNetPay.plus(calc.netPay);
          totalCtcCost = totalCtcCost.plus(calc.ctcForPeriod);
          currentForVariance.push({
            employeeId: emp.id,
            employeeCode: emp.employeeCode,
            fullName: emp.fullName,
            grossPay: calc.grossPay,
            netPay: calc.netPay,
            totalDeductions: calc.totalDeductions,
          });
        }

        for (const ex of itemExceptions) {
          exceptionCount++;
          allExceptions.push({
            employeeId: emp.id,
            employeeCode: emp.employeeCode,
            fullName: emp.fullName,
            ...ex,
          });
        }
      }

      const varianceSummary = prevFinalizedRun
        ? computeRunVariance(
            currentForVariance,
            prevFinalizedRun.items.map((p) => ({
              employeeId: p.employeeId,
              employeeCode: p.employee.employeeCode,
              fullName: p.employee.fullName,
              grossPay: p.grossPay,
              netPay: p.netPay,
              totalDeductions: p.totalDeductions,
            })),
            Number(settings.varianceAlertThresholdPct || 15),
          )
        : null;

      return tx.hrmsPayrollRun.update({
        where: { id: run.id },
        data: {
          status: 'CALCULATED',
          employeeCount: employees.length,
          exceptionCount,
          unresolvedDiscrepancyCount,
          totalGross: roundMoney(totalGross, 'TWO_DECIMALS'),
          totalEarnings: roundMoney(totalEarnings, 'TWO_DECIMALS'),
          totalDeductions: roundMoney(totalDeductions, 'TWO_DECIMALS'),
          totalStatutoryEmployee: roundMoney(totalStatutoryEmp, 'TWO_DECIMALS'),
          totalStatutoryEmployer: roundMoney(totalStatutoryEr, 'TWO_DECIMALS'),
          totalReimbursements: roundMoney(totalReimbursements, 'TWO_DECIMALS'),
          totalLoanRecovery: roundMoney(totalLoanRecovery, 'TWO_DECIMALS'),
          totalArrears: roundMoney(totalArrears, 'TWO_DECIMALS'),
          totalNetPay: roundMoney(totalNetPay, 'TWO_DECIMALS'),
          totalCtcCost: roundMoney(totalCtcCost, 'TWO_DECIMALS'),
          statutorySnapshot: {
            ...(statResolved.snapshot as unknown as Record<string, unknown>),
            ...(targetEmployeeIds && targetEmployeeIds.length > 0 ? { scopedEmployeeIds: targetEmployeeIds } : {}),
          } as unknown as Prisma.InputJsonValue,
          exceptionsSummary: allExceptions as unknown as Prisma.InputJsonValue,
          varianceSummary: (varianceSummary ?? undefined) as unknown as Prisma.InputJsonValue | undefined,
          attendancePeriodId: lockedPeriod?.id || null,
          attendancePeriodVersion: lockedPeriod?.version ?? null,
          attendanceSnapshotHash: lockedPeriod?.snapshotHash || null,
          calculatedAt: new Date(),
        },
      });
    });

    await this.audit.log({
      workspaceId,
      actorId,
      category: 'PAYROLL',
      action: 'PAYROLL_RUN_CALCULATED',
      resourceType: 'HrmsPayrollRun',
      resourceId: run.id,
      summary: `Calculated payroll run ${calculatedRun.runNumber} (${calculatedRun.employeeCount} employees, ${calculatedRun.exceptionCount} exceptions)`,
    });

    return this.getRunDetail(actorId, workspaceId, run.id, 'true');
  }

  async addAdjustment(actorId: string, workspaceId: string, runId: string, dto: AddPayrollAdjustmentDto) {
    await this.access.assertPayrollAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_PAYROLL_PREPARE],
      { write: true, feature: 'hrms_payroll' },
    );
    const run = await this.prisma.hrmsPayrollRun.findFirst({ where: { id: runId, workspaceId } });
    if (!run) throw new NotFoundException({ code: 'PAYROLL_RUN_NOT_FOUND', message: 'Payroll run not found.' });
    if (['LOCKED', 'FINALIZED', 'REVERSED', 'CANCELLED'].includes(run.status)) {
      throw new ConflictException({ code: 'PAYROLL_RUN_IMMUTABLE', message: `Cannot add adjustments to a ${run.status} payroll run.` });
    }
    const item = await this.prisma.hrmsPayrollRunItem.findUnique({
      where: { payrollRunId_employeeId: { payrollRunId: run.id, employeeId: dto.employeeId } },
    });
    if (!item) throw new NotFoundException({ code: 'PAYROLL_ITEM_NOT_FOUND', message: 'Employee is not part of this payroll run.' });

    const adj = await this.prisma.hrmsPayrollAdjustment.create({
      data: {
        workspaceId,
        payrollRunId: run.id,
        runItemId: item.id,
        employeeId: dto.employeeId,
        adjustmentType: dto.adjustmentType,
        label: dto.label.trim(),
        amount: roundMoney(D(dto.amount), 'TWO_DECIMALS'),
        isTaxable: dto.isTaxable ?? true,
        reason: dto.reason.trim(),
        createdById: actorId,
      },
    });

    await this.audit.log({
      workspaceId,
      actorId,
      employeeId: dto.employeeId,
      category: 'PAYROLL',
      action: 'PAYROLL_ADJUSTMENT_ADDED',
      resourceType: 'HrmsPayrollAdjustment',
      resourceId: adj.id,
      summary: `Added ${adj.adjustmentType} adjustment (${toMoneyString(adj.amount)}) on run ${run.runNumber}: ${adj.reason}`,
    });

    return this.calculateRun(actorId, workspaceId, run.id);
  }

  async resolveItemException(actorId: string, workspaceId: string, runId: string, runItemId: string, dto: ResolvePayrollExceptionDto) {
    await this.access.assertPayrollAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_PAYROLL_PREPARE],
      { write: true, feature: 'hrms_payroll' },
    );
    const item = await this.prisma.hrmsPayrollRunItem.findFirst({
      where: { id: runItemId, payrollRunId: runId, workspaceId },
      include: { payrollRun: true },
    });
    if (!item) throw new NotFoundException({ code: 'PAYROLL_ITEM_NOT_FOUND', message: 'Payroll item not found.' });
    if (['LOCKED', 'FINALIZED'].includes(item.payrollRun.status)) {
      throw new ConflictException({ code: 'PAYROLL_RUN_IMMUTABLE', message: 'Finalized or locked payroll run cannot be modified.' });
    }
    const exList = (item.exceptions as Array<{ severity: string; code: string; message: string }> | null) || [];
    const hardErrors = exList.filter((e) => e.severity === 'ERROR');
    if (hardErrors.length > 0) {
      throw new BadRequestException({
        code: 'HARD_EXCEPTION_MUST_BE_FIXED',
        message: `Resolve hard payroll error(s) first: ${hardErrors.map((e) => e.code).join(', ')}`,
      });
    }

    return this.prisma.hrmsPayrollRunItem.update({
      where: { id: item.id },
      data: { exceptionResolved: true, exceptionResolutionNote: dto.note.trim() },
    });
  }

  async submitForApproval(actorId: string, workspaceId: string, runId: string, dto?: PayrollRunActionDto) {
    await this.access.assertPayrollAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_PAYROLL_PREPARE],
      { write: true, feature: 'hrms_payroll' },
    );
    const run = await this.prisma.hrmsPayrollRun.findFirst({
      where: { id: runId, workspaceId },
      include: { items: true },
    });
    if (!run) throw new NotFoundException({ code: 'PAYROLL_RUN_NOT_FOUND', message: 'Payroll run not found.' });
    if (!['DRAFT', 'CALCULATED'].includes(run.status)) {
      throw new ConflictException({ code: 'INVALID_RUN_TRANSITION', message: `Cannot submit payroll run in status ${run.status}.` });
    }
    if (run.items.length === 0) {
      throw new BadRequestException({ code: 'EMPTY_PAYROLL_RUN', message: 'Cannot submit an empty payroll run.' });
    }

    // Strict statutory verification gate before production approval/finalization
    await this.statutory.resolveEffectiveStatutoryRules(workspaceId, run.periodEnd, true);

    // Block submission if any hard ERROR exceptions remain
    const hardErrors = run.items.flatMap((it) =>
      (((it.exceptions as Array<{ severity: string; code: string }> | null) || []).filter((e) => e.severity === 'ERROR')),
    );
    if (hardErrors.length > 0) {
      throw new BadRequestException({
        code: 'UNRESOLVED_PAYROLL_ERRORS',
        message: `${hardErrors.length} blocking payroll error(s) must be fixed before submitting for approval.`,
        errors: hardErrors,
      });
    }

    let approvalRequestId: string | null = run.approvalRequestId;
    if (this.approvalEngine) {
      try {
        const req = await this.approvalEngine.submit(actorId, {
          workspaceId,
          checkpoint: 'STATUS',
          checkpointKey: `payroll_run:${run.id}`,
          module: 'HRMS',
          entityType: 'HRMS_PAYROLL_RUN',
          entityId: run.id,
          departmentId: run.departmentId || null,
          title: `Payroll Run ${run.runNumber} (${run.periodKey}) — ${run.employeeCount} employees`,
          remarks: dto?.comment || run.notes || null,
          idempotencyKey: `hrms_payroll_submit:${run.id}`,
          pendingChange: {
            type: 'HRMS_WORKFORCE',
            entityType: 'HRMS_PAYROLL_RUN',
            entityId: run.id,
          },
          skipReadiness: true,
        });
        approvalRequestId = req?.id || null;
      } catch {
        // Direct payroll approval route remains active
      }
    }

    const updated = await this.prisma.hrmsPayrollRun.update({
      where: { id: run.id },
      data: {
        status: 'PENDING_APPROVAL',
        submittedAt: new Date(),
        approvalRequestId,
      },
    });

    await this.audit.log({
      workspaceId,
      actorId,
      category: 'PAYROLL',
      action: 'PAYROLL_RUN_SUBMITTED',
      resourceType: 'HrmsPayrollRun',
      resourceId: run.id,
      summary: `Submitted payroll run ${run.runNumber} (${run.periodKey}) for approval`,
    });

    return this.serializeRunSummary(updated);
  }

  /**
   * Authorized approval step enforcing separate HRMS_PAYROLL_APPROVE permission and maker-checker SoD.
   */
  async approveRun(actorId: string, workspaceId: string, runId: string, dto?: PayrollRunActionDto) {
    const auth = await this.access.assertPayrollAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_PAYROLL_APPROVE],
      { write: true, feature: 'hrms_payroll' },
    );
    const [run, settings] = await Promise.all([
      this.prisma.hrmsPayrollRun.findFirst({ where: { id: runId, workspaceId } }),
      this.statutory.ensureSettings(workspaceId),
    ]);
    if (!run) throw new NotFoundException({ code: 'PAYROLL_RUN_NOT_FOUND', message: 'Payroll run not found.' });
    if (run.status === 'APPROVED') return this.serializeRunSummary(run);
    if (!['CALCULATED', 'PENDING_APPROVAL'].includes(run.status)) {
      throw new ConflictException({ code: 'INVALID_RUN_TRANSITION', message: `Cannot approve payroll run in status ${run.status}.` });
    }
    if (settings.requireSeparateApprover && run.preparedById === actorId && !auth.isOwner) {
      throw new ForbiddenException({
        code: 'PAYROLL_MAKER_CHECKER_VIOLATION',
        message: 'Separation of duties requires a different authorized approver than the payroll preparer.',
      });
    }

    await this.statutory.resolveEffectiveStatutoryRules(workspaceId, run.periodEnd, true);

    const updated = await this.prisma.hrmsPayrollRun.update({
      where: { id: run.id },
      data: {
        status: 'APPROVED',
        approvedById: actorId,
        approvedAt: new Date(),
        notes: dto?.comment ? `${run.notes ? `${run.notes}\n` : ''}Approval note: ${dto.comment}` : run.notes,
      },
    });

    await this.audit.log({
      workspaceId,
      actorId,
      category: 'PAYROLL',
      action: 'PAYROLL_RUN_APPROVED',
      resourceType: 'HrmsPayrollRun',
      resourceId: run.id,
      summary: `Approved payroll run ${run.runNumber} (${run.periodKey})`,
    });

    return this.serializeRunSummary(updated);
  }

  async reconcileApprovalOutcome(
    runId: string,
    outcome: 'APPROVED' | 'REJECTED' | 'CANCELLED',
    actorId: string | null,
    comment?: string | null,
  ) {
    const run = await this.prisma.hrmsPayrollRun.findUnique({ where: { id: runId } });
    if (!run || run.status !== 'PENDING_APPROVAL') return run;

    if (outcome === 'APPROVED') {
      const settings = await this.statutory.ensureSettings(run.workspaceId);
      if (settings.requireSeparateApprover && actorId && run.preparedById === actorId) {
        // Check if workspace owner
        const ws = await this.prisma.workspace.findUnique({ where: { id: run.workspaceId }, select: { ownerId: true } });
        if (ws?.ownerId !== actorId) {
          throw new ForbiddenException({
            code: 'PAYROLL_MAKER_CHECKER_VIOLATION',
            message: 'Payroll preparer cannot self-approve payroll run.',
          });
        }
      }
      return this.prisma.hrmsPayrollRun.update({
        where: { id: run.id },
        data: { status: 'APPROVED', approvedById: actorId, approvedAt: new Date() },
      });
    }

    return this.prisma.hrmsPayrollRun.update({
      where: { id: run.id },
      data: {
        status: outcome === 'CANCELLED' ? 'CANCELLED' : 'CALCULATED',
        notes: comment ? `${run.notes ? `${run.notes}\n` : ''}Review returned: ${comment}` : run.notes,
      },
    });
  }

  async lockRun(actorId: string, workspaceId: string, runId: string) {
    await this.access.assertPayrollAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_PAYROLL_APPROVE],
      { write: true, feature: 'hrms_payroll' },
    );
    const run = await this.prisma.hrmsPayrollRun.findFirst({ where: { id: runId, workspaceId } });
    if (!run) throw new NotFoundException({ code: 'PAYROLL_RUN_NOT_FOUND', message: 'Payroll run not found.' });
    if (run.status === 'LOCKED') return this.serializeRunSummary(run);
    if (run.status !== 'APPROVED') {
      throw new ConflictException({ code: 'RUN_NOT_APPROVED', message: 'Payroll run must be APPROVED before locking.' });
    }
    const updated = await this.prisma.hrmsPayrollRun.update({
      where: { id: run.id },
      data: { status: 'LOCKED', lockedById: actorId, lockedAt: new Date() },
    });
    await this.audit.log({
      workspaceId,
      actorId,
      category: 'PAYROLL',
      action: 'PAYROLL_RUN_LOCKED',
      resourceType: 'HrmsPayrollRun',
      resourceId: run.id,
      summary: `Locked payroll run ${run.runNumber} for finalization`,
    });
    return this.serializeRunSummary(updated);
  }

  /**
   * Idempotent finalization: locks all items as immutable, generates AES-256-GCM encrypted & SHA-256 signed payslip snapshots,
   * marks consumed loan repayments DEDUCTED, expense claims REIMBURSED, and arrears APPLIED atomically in one transaction.
   */
  async finalizeRun(actorId: string, workspaceId: string, runId: string) {
    await this.access.assertPayrollAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_PAYROLL_APPROVE],
      { write: true, feature: 'hrms_payroll' },
    );

    const finalized = await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`hrms_payroll_finalize:${runId}`}))`;

      const run = await tx.hrmsPayrollRun.findFirst({
        where: { id: runId, workspaceId },
        include: {
          items: {
            include: {
              employee: {
                include: {
                  department: { select: { name: true } },
                  branch: { select: { name: true, city: true, state: true } },
                  designationRef: { select: { name: true } },
                  legalEntity: { select: { name: true, registrationNumber: true, taxId: true, address: true } },
                },
              },
            },
          },
        },
      });
      if (!run) throw new NotFoundException({ code: 'PAYROLL_RUN_NOT_FOUND', message: 'Payroll run not found.' });
      if (run.status === 'FINALIZED') return run; // Idempotent replay
      if (!['APPROVED', 'LOCKED'].includes(run.status)) {
        throw new ConflictException({
          code: 'INVALID_RUN_TRANSITION',
          message: `Payroll run must be APPROVED or LOCKED before finalization (current: ${run.status}).`,
        });
      }

      // Enforce verified statutory rules & attendance cut-off reconciliation before finalization
      await this.statutory.resolveEffectiveStatutoryRules(workspaceId, run.periodEnd, true);

      const authState = await this.access.getSubscriptionState(workspaceId);
      const attendancePeriod = await (tx as any).hrmsAttendancePeriod.findUnique({
        where: { workspaceId_periodKey: { workspaceId, periodKey: run.periodKey } },
        select: { id: true, status: true, version: true },
      });
      if (attendancePeriod && attendancePeriod.status !== 'LOCKED') {
        throw new ConflictException({
          code: 'ATTENDANCE_PERIOD_NOT_LOCKED',
          message: `Monthly attendance closing for ${run.periodKey} is ${attendancePeriod.status}. Approve and lock the monthly attendance period before finalizing payroll.`,
        });
      }
      if (authState.features.attendanceModuleSubscribed && !run.attendanceReconciledAt) {
        const openDiscrepancyCount = await tx.attendanceRecord.count({
          where: {
            workspaceId,
            date: { gte: run.periodStart, lte: run.periodEnd },
            discrepancyStatus: 'OPEN',
          },
        });
        if (openDiscrepancyCount > 0) {
          throw new ConflictException({
            code: 'ATTENDANCE_CUTOFF_RECONCILIATION_REQUIRED',
            message: `${openDiscrepancyCount} unresolved attendance discrepancy record(s) exist for ${run.periodKey}. Complete Attendance Cut-off Reconciliation before finalizing payroll.`,
            openDiscrepancyCount,
          });
        }
      }

      const [settings, workspace, wsSettings] = await Promise.all([
        this.statutory.ensureSettings(workspaceId),
        tx.workspace.findUnique({ where: { id: workspaceId }, select: { name: true, logoUrl: true } }),
        tx.workspaceSettings.findUnique({ where: { workspaceId }, select: { customBranding: true } }),
      ]);

      let customBranding: Record<string, any> = {};
      try {
        if (wsSettings?.customBranding) customBranding = JSON.parse(wsSettings.customBranding);
      } catch {
        customBranding = {};
      }

      const itemHashes: Array<{ itemId: string; employeeId: string; netPay: string; hash: string }> = [];

      for (const item of run.items) {
        const breakdown = this.openPayrollJson<any>(workspaceId, 'run_item', item.id, item.breakdownEncrypted) || {};
        const bank = this.openBankDetails(workspaceId, item.employeeId, item.employee.bankDetailsEncrypted);
        const maskedAccount = bank?.accountNumber
          ? `••••${String(bank.accountNumber).slice(-4)}`
          : null;

        const payslipId = crypto.randomUUID();
        const payslipNumber = `PS-${run.periodKey.replace('-', '')}-${item.employee.employeeCode}`;

        const snapshotPayload = {
          payslipNumber,
          runNumber: run.runNumber,
          runType: run.runType,
          periodKey: run.periodKey,
          periodStart: run.periodStart.toISOString(),
          periodEnd: run.periodEnd.toISOString(),
          payDate: run.payDate?.toISOString() || new Date().toISOString(),
          currency: run.currency,
          branding: {
            workspaceName: workspace?.name || 'Workspace',
            logoUrl: workspace?.logoUrl || customBranding.logoUrl || null,
            accentColor: customBranding.accentColor || '#18181b',
            footerText: customBranding.footerText || 'System-generated confidential payslip.',
            legalEntityName: item.employee.legalEntity?.name || workspace?.name || 'Workspace',
            legalEntityAddress: item.employee.legalEntity?.address || null,
            legalEntityTaxId: item.employee.legalEntity?.taxId || null,
          },
          employee: {
            id: item.employee.id,
            employeeCode: item.employee.employeeCode,
            fullName: item.employee.fullName,
            designation: item.employee.designationRef?.name || item.employee.designation || null,
            department: item.employee.department?.name || null,
            branch: item.employee.branch?.name || null,
            joiningDate: item.employee.joiningDate?.toISOString() || null,
            bankName: bank?.bankName || null,
            maskedAccountNumber: maskedAccount,
          },
          attendance: {
            calendarDays: item.calendarDays.toString(),
            payableDays: item.payableDays.toString(),
            lopDays: item.lopDays.toString(),
            paidLeaveDays: item.paidLeaveDays.toString(),
            overtimeHours: item.overtimeHours.toString(),
          },
          totals: {
            basicPay: toMoneyString(item.basicPay),
            grossPay: toMoneyString(item.grossPay),
            totalEarnings: toMoneyString(item.totalEarnings),
            pfEmployee: toMoneyString(item.pfEmployee),
            pfEmployer: toMoneyString(item.pfEmployer),
            esiEmployee: toMoneyString(item.esiEmployee),
            esiEmployer: toMoneyString(item.esiEmployer),
            ptDeduction: toMoneyString(item.ptDeduction),
            tdsDeduction: toMoneyString(item.tdsDeduction),
            otherDeductions: toMoneyString(item.otherDeductions),
            loanRecovery: toMoneyString(item.loanRecovery),
            reimbursements: toMoneyString(item.reimbursements),
            arrearsAmount: toMoneyString(item.arrearsAmount),
            leaveEncashmentAmount: toMoneyString(item.leaveEncashmentAmount),
            totalDeductions: toMoneyString(item.totalDeductions),
            employerContributions: toMoneyString(item.employerContributions),
            netPay: toMoneyString(item.netPay),
            ctcForPeriod: toMoneyString(item.ctcForPeriod),
          },
          earnings: breakdown.earnings || [],
          deductions: breakdown.deductions || [],
          employerContributions: breakdown.employerContributions || [],
          reimbursements: breakdown.reimbursements || [],
          taxSummary: breakdown.taxSummary || null,
        };

        const pHash = computeSnapshotHash(snapshotPayload);
        const sealedSnap = this.sealPayroll(workspaceId, 'payslip', payslipId, snapshotPayload);

        await tx.hrmsPayrollRunItem.update({
          where: { id: item.id },
          data: { isImmutable: true },
        });

        await tx.hrmsPayslip.upsert({
          where: { runItemId: item.id },
          create: {
            id: payslipId,
            workspaceId,
            payrollRunId: run.id,
            runItemId: item.id,
            employeeId: item.employeeId,
            payslipNumber,
            periodKey: run.periodKey,
            periodStart: run.periodStart,
            periodEnd: run.periodEnd,
            payDate: run.payDate,
            currency: run.currency,
            grossPay: item.grossPay,
            totalDeductions: item.totalDeductions,
            netPay: item.netPay,
            snapshotEncrypted: sealedSnap,
            snapshotHash: pHash,
            isPublished: settings.autoPublishPayslipsOnFinalize,
            publishedAt: settings.autoPublishPayslipsOnFinalize ? new Date() : null,
            publishedById: settings.autoPublishPayslipsOnFinalize ? actorId : null,
          },
          update: {},
        });

        // Mark consumed expense claims as REIMBURSED
        const expIds: string[] = Array.isArray(breakdown.consumedExpenseClaimIds) ? breakdown.consumedExpenseClaimIds : [];
        if (expIds.length > 0) {
          await tx.hrmsExpenseClaim.updateMany({
            where: { id: { in: expIds }, workspaceId, status: 'APPROVED', payrollRunId: null },
            data: { status: 'REIMBURSED', payrollRunId: run.id, reimbursedAt: new Date() },
          });
        }

        // Mark consumed arrears as APPLIED
        const arrIds: string[] = Array.isArray(breakdown.consumedArrearIds) ? breakdown.consumedArrearIds : [];
        if (arrIds.length > 0) {
          await tx.hrmsPayrollArrear.updateMany({
            where: { id: { in: arrIds }, workspaceId, status: 'PENDING_PAYOUT' },
            data: { status: 'APPLIED', appliedPayrollRunId: run.id },
          });
        }

        // Mark consumed retro payroll adjustments as APPLIED
        const retroIds: string[] = Array.isArray(breakdown.consumedRetroAdjustmentIds)
          ? breakdown.consumedRetroAdjustmentIds
          : [];
        if (retroIds.length > 0) {
          await tx.hrmsPayrollRetroAdjustment.updateMany({
            where: { id: { in: retroIds }, workspaceId, status: 'APPROVED', appliedRunId: null },
            data: { status: 'APPLIED', appliedRunId: run.id },
          });
        }

        // Settle consumed loan repayments & decrement outstanding loan balance
        const repIds: string[] = Array.isArray(breakdown.consumedLoanRepaymentIds) ? breakdown.consumedLoanRepaymentIds : [];
        if (repIds.length > 0) {
          const reps = await tx.hrmsLoanRepayment.findMany({
            where: { id: { in: repIds }, workspaceId, status: 'SCHEDULED' },
          });
          for (const rep of reps) {
            await tx.hrmsLoanRepayment.update({
              where: { id: rep.id },
              data: {
                status: 'DEDUCTED',
                deductedAmount: rep.scheduledAmount,
                payrollRunId: run.id,
                deductedAt: new Date(),
              },
            });
            const loan = await tx.hrmsLoanAdvance.findUnique({ where: { id: rep.loanId } });
            if (loan) {
              const newRecovered = D(loan.recoveredAmount).plus(D(rep.scheduledAmount)).toDecimalPlaces(2);
              const newOutstanding = Decimal.max(D(loan.outstandingBalance).minus(D(rep.scheduledAmount)), D(0)).toDecimalPlaces(2);
              await tx.hrmsLoanAdvance.update({
                where: { id: loan.id },
                data: {
                  recoveredAmount: newRecovered,
                  outstandingBalance: newOutstanding,
                  status: newOutstanding.isZero() ? 'CLOSED' : loan.status,
                },
              });
            }
          }
        }

        itemHashes.push({ itemId: item.id, employeeId: item.employeeId, netPay: toMoneyString(item.netPay), hash: pHash });
      }

      // Lock attendance records covered by this finalized payroll run so post-finalization edits emit retro adjustments instead of silently rewriting history
      const finalizedEmpIds = run.items.map((i) => i.employeeId);
      if (finalizedEmpIds.length > 0) {
        await tx.attendanceRecord.updateMany({
          where: {
            workspaceId,
            employeeId: { in: finalizedEmpIds },
            date: { gte: run.periodStart, lte: run.periodEnd },
            payrollLockedAt: null,
          },
          data: {
            payrollRunId: run.id,
            payrollLockedAt: new Date(),
          },
        });
      }

      const runHash = computeSnapshotHash({ runId: run.id, runNumber: run.runNumber, periodKey: run.periodKey, itemHashes });

      return tx.hrmsPayrollRun.update({
        where: { id: run.id },
        data: {
          status: 'FINALIZED',
          lockedById: run.lockedById || actorId,
          lockedAt: run.lockedAt || new Date(),
          finalizedById: actorId,
          finalizedAt: new Date(),
          snapshotHash: runHash,
        },
      });
    });

    await this.audit.log({
      workspaceId,
      actorId,
      category: 'PAYROLL',
      action: 'PAYROLL_RUN_FINALIZED',
      resourceType: 'HrmsPayrollRun',
      resourceId: finalized.id,
      summary: `Finalized immutable payroll run ${finalized.runNumber} (${finalized.employeeCount} employees, hash=${finalized.snapshotHash?.slice(0, 12)})`,
    });

    await this.outbox
      ?.recordEvent({
        eventType: 'hrms.payroll.finalized',
        workspaceId,
        actorId,
        resourceType: 'hrms_payroll_run',
        resourceId: finalized.id,
        data: {
          runId: finalized.id,
          runNumber: finalized.runNumber,
          periodKey: finalized.periodKey,
          runType: finalized.runType,
          employeeCount: finalized.employeeCount,
          totalNetPay: toMoneyString(finalized.totalNetPay),
          snapshotHash: finalized.snapshotHash,
        },
      })
      ?.catch(() => null);

    return this.serializeRunSummary(finalized);
  }

  /**
   * Returns attendance cut-off readiness, unresolved discrepancies, pending leaves/regularizations,
   * and approved/pending retro adjustments for a payroll run.
   */
  async getAttendanceCutoffStatus(actorId: string, workspaceId: string, runId: string) {
    const auth = await this.access.assertPayrollAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_PAYROLL_VIEW, PermissionKey.HRMS_PAYROLL_PREPARE],
      { feature: 'hrms_payroll' },
    );
    const run = await this.prisma.hrmsPayrollRun.findFirst({ where: { id: runId, workspaceId } });
    if (!run) throw new NotFoundException({ code: 'PAYROLL_RUN_NOT_FOUND', message: 'Payroll run not found.' });

    const [openDiscrepancies, pendingLeaves, pendingRequests, retroAdjustments, attendancePeriod] = await Promise.all([
      this.prisma.attendanceRecord.findMany({
        where: { workspaceId, date: { gte: run.periodStart, lte: run.periodEnd }, discrepancyStatus: 'OPEN' },
        include: { employee: { select: { id: true, employeeCode: true, fullName: true } } },
        orderBy: { date: 'asc' },
      }),
      this.prisma.leaveRequest.findMany({
        where: { workspaceId, status: 'PENDING', startDate: { lte: run.periodEnd }, endDate: { gte: run.periodStart } },
        include: { employee: { select: { id: true, employeeCode: true, fullName: true } } },
      }),
      this.prisma.hrmsWorkforceRequest.findMany({
        where: {
          workspaceId,
          status: { in: ['PENDING', 'IN_REVIEW'] },
          requestType: { in: ['ATTENDANCE_REGULARIZATION', 'OVERTIME', 'WORK_FROM_HOME', 'ON_DUTY'] },
          targetDate: { gte: run.periodStart, lte: run.periodEnd },
        },
        include: { employee: { select: { id: true, employeeCode: true, fullName: true } } },
      }),
      this.prisma.hrmsPayrollRetroAdjustment.findMany({
        where: { workspaceId, status: { in: ['PENDING_REVIEW', 'APPROVED'] }, targetPeriodKey: { lte: run.periodKey } },
        include: { employee: { select: { id: true, employeeCode: true, fullName: true } } },
        orderBy: { createdAt: 'desc' },
      }),
      (this.prisma as any).hrmsAttendancePeriod.findUnique({
        where: { workspaceId_periodKey: { workspaceId, periodKey: run.periodKey } },
        select: { id: true, periodKey: true, status: true, version: true, snapshotHash: true, lockedAt: true },
      }),
    ]);

    return {
      runId: run.id,
      periodKey: run.periodKey,
      attendanceModuleSubscribed: auth.state.features.attendanceModuleSubscribed,
      attendanceCutoffAt: run.attendanceCutoffAt,
      attendanceReconciledAt: run.attendanceReconciledAt,
      attendanceReconciledById: run.attendanceReconciledById,
      attendancePeriod: attendancePeriod || null,
      openDiscrepancies,
      pendingLeaves,
      pendingWorkforceRequests: pendingRequests,
      retroAdjustments,
      readyForFinalization:
        (!attendancePeriod || attendancePeriod.status === 'LOCKED') &&
        (!auth.state.features.attendanceModuleSubscribed ||
          Boolean(run.attendanceReconciledAt) ||
          openDiscrepancies.length === 0),
    };
  }

  /**
   * Executes attendance reconciliation up to the payroll cut-off, optionally waiving remaining open
   * discrepancies with an audit note, and stamps attendanceReconciledAt so payroll can finalize cleanly.
   */
  async reconcileAttendanceForRun(
    actorId: string,
    workspaceId: string,
    runId: string,
    options?: { waiveOpenDiscrepancies?: boolean; note?: string },
  ) {
    await this.access.assertPayrollAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_PAYROLL_PREPARE, PermissionKey.HRMS_PAYROLL_APPROVE],
      { write: true, feature: 'hrms_payroll' },
    );
    const run = await this.prisma.hrmsPayrollRun.findFirst({ where: { id: runId, workspaceId } });
    if (!run) throw new NotFoundException({ code: 'PAYROLL_RUN_NOT_FOUND', message: 'Payroll run not found.' });
    if (run.status === 'FINALIZED' || run.status === 'REVERSED') {
      throw new ConflictException({ code: 'RUN_FINALIZED', message: 'Cannot re-reconcile a finalized payroll run.' });
    }

    const fromKey = run.periodStart.toISOString().slice(0, 10);
    const toKey = run.periodEnd.toISOString().slice(0, 10);
    if (this.attendanceReconciliation) {
      await this.attendanceReconciliation.reconcileWorkspaceRange(workspaceId, fromKey, toKey, {
        actorId,
        createHolidayAndLeaveRows: false,
      });
    }

    if (options?.waiveOpenDiscrepancies) {
      await this.prisma.attendanceRecord.updateMany({
        where: { workspaceId, date: { gte: run.periodStart, lte: run.periodEnd }, discrepancyStatus: 'OPEN' },
        data: {
          discrepancyStatus: 'WAIVED',
          discrepancyResolutionNote: options.note || `Waived during payroll cut-off reconciliation (${run.runNumber})`,
          resolvedById: actorId,
          resolvedAt: new Date(),
        },
      });
    }

    const remainingOpen = await this.prisma.attendanceRecord.count({
      where: { workspaceId, date: { gte: run.periodStart, lte: run.periodEnd }, discrepancyStatus: 'OPEN' },
    });

    if (remainingOpen > 0 && !options?.waiveOpenDiscrepancies) {
      throw new ConflictException({
        code: 'OPEN_DISCREPANCIES_REMAIN',
        message: `${remainingOpen} attendance discrepancy record(s) remain OPEN. Resolve them or confirm waiveOpenDiscrepancies with a reason.`,
        remainingOpen,
      });
    }

    const now = new Date();
    const updated = await this.prisma.hrmsPayrollRun.update({
      where: { id: run.id },
      data: {
        attendanceCutoffAt: now,
        attendanceReconciledAt: now,
        attendanceReconciledById: actorId,
        unresolvedDiscrepancyCount: remainingOpen,
      },
    });

    await this.audit.log({
      workspaceId,
      actorId,
      category: 'PAYROLL',
      action: 'PAYROLL_ATTENDANCE_CUTOFF_RECONCILED',
      resourceType: 'HrmsPayrollRun',
      resourceId: run.id,
      summary: `Reconciled attendance cut-off for ${run.runNumber} (waived=${Boolean(options?.waiveOpenDiscrepancies)})`,
    });

    return this.getAttendanceCutoffStatus(actorId, workspaceId, updated.id);
  }

  async listRetroAdjustments(actorId: string, workspaceId: string, status?: string) {
    await this.access.assertPayrollAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_PAYROLL_VIEW, PermissionKey.HRMS_PAYROLL_PREPARE],
      { feature: 'hrms_payroll' },
    );
    return this.prisma.hrmsPayrollRetroAdjustment.findMany({
      where: {
        workspaceId,
        ...(status && status !== 'ALL' ? { status: status.toUpperCase() } : {}),
      },
      include: {
        employee: { select: { id: true, employeeCode: true, fullName: true, department: { select: { name: true } } } },
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  async decideRetroAdjustment(
    actorId: string,
    workspaceId: string,
    adjustmentId: string,
    decision: 'APPROVE' | 'REJECT',
    note?: string,
  ) {
    await this.access.assertPayrollAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_PAYROLL_APPROVE, PermissionKey.HRMS_PAYROLL_PREPARE],
      { write: true, feature: 'hrms_payroll' },
    );
    const adj = await this.prisma.hrmsPayrollRetroAdjustment.findFirst({ where: { id: adjustmentId, workspaceId } });
    if (!adj) throw new NotFoundException({ code: 'RETRO_ADJUSTMENT_NOT_FOUND', message: 'Retro adjustment not found.' });
    if (adj.status !== 'PENDING_REVIEW') return adj;
    const updated = await this.prisma.hrmsPayrollRetroAdjustment.update({
      where: { id: adj.id },
      data: {
        status: decision === 'APPROVE' ? 'APPROVED' : 'REJECTED',
        approvedById: actorId,
        approvedAt: new Date(),
        reason: note ? `${adj.reason} | Review: ${note}` : adj.reason,
      },
    });
    await this.audit.log({
      workspaceId,
      actorId,
      category: 'PAYROLL',
      action: decision === 'APPROVE' ? 'RETRO_ADJUSTMENT_APPROVED' : 'RETRO_ADJUSTMENT_REJECTED',
      resourceType: 'HrmsPayrollRetroAdjustment',
      resourceId: adj.id,
      summary: `${decision === 'APPROVE' ? 'Approved' : 'Rejected'} retro adjustment (${adj.deltaPayableDays} days, ${adj.deltaOvertimeHours} OT hrs) for ${adj.targetPeriodKey}`,
    });
    await this.outbox
      ?.recordEvent({
        eventType: 'hrms.payroll.retro_decided',
        workspaceId,
        actorId,
        resourceType: 'hrms_payroll_retro_adjustment',
        resourceId: adj.id,
        data: { decision, status: updated.status, employeeId: adj.employeeId, targetPeriodKey: adj.targetPeriodKey },
      })
      ?.catch(() => null);
    return updated;
  }

  async previewRetroAdjustmentValuation(actorId: string, workspaceId: string, adjustmentId: string) {
    await this.access.assertPayrollAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_PAYROLL_VIEW, PermissionKey.HRMS_PAYROLL_PREPARE, PermissionKey.HRMS_PAYROLL_APPROVE],
      { feature: 'hrms_payroll' },
    );
    const [adj, settings] = await Promise.all([
      this.prisma.hrmsPayrollRetroAdjustment.findFirst({
        where: { id: adjustmentId, workspaceId },
        include: { employee: { select: { id: true, employeeCode: true, fullName: true } } },
      }),
      this.statutory.ensureSettings(workspaceId),
    ]);
    if (!adj) throw new NotFoundException({ code: 'RETRO_ADJUSTMENT_NOT_FOUND', message: 'Retro adjustment not found.' });
    const comp = await this.prisma.hrmsEmployeeCompensation.findFirst({
      where: { workspaceId, employeeId: adj.employeeId, status: 'ACTIVE' },
      orderBy: { effectiveFrom: 'desc' },
    });
    if (!comp) {
      return {
        adjustmentId: adj.id,
        employee: adj.employee,
        hasCompensation: false,
        estimatedAmount: '0.00',
        lopDayBasis: settings.lopDayBasis,
      };
    }
    const { calendarDays } = this.parsePeriodRange(adj.targetPeriodKey || adj.sourcePeriodKey || '2026-01');
    const divDays =
      settings.lopDayBasis === 'FIXED_30_DAYS'
        ? 30
        : settings.lopDayBasis === 'WORKING_DAYS'
          ? settings.standardWorkingDays || 26
          : calendarDays;
    const perDay = D(comp.monthlyGross).dividedBy(D(divDays));
    const otRate = comp.hourlyRate
      ? D(comp.hourlyRate).times(D(comp.overtimeHourlyMultiplier || 1.5))
      : perDay.dividedBy(D(settings.standardDailyHours || 8)).times(D(comp.overtimeHourlyMultiplier || 1.5));
    const dayVal = perDay.times(D(adj.deltaPayableDays || 0));
    const otVal = otRate.times(D(adj.deltaOvertimeHours || 0));
    const explicit = Number(adj.deltaAmount || 0) !== 0 ? D(adj.deltaAmount) : dayVal.plus(otVal);
    return {
      adjustmentId: adj.id,
      employee: adj.employee,
      hasCompensation: true,
      lopDayBasis: settings.lopDayBasis,
      basisDays: divDays,
      perDayRate: toMoneyString(roundMoney(perDay, 'TWO_DECIMALS')),
      otHourlyRate: toMoneyString(roundMoney(otRate, 'TWO_DECIMALS')),
      dayDeltaAmount: toMoneyString(roundMoney(dayVal, 'TWO_DECIMALS')),
      overtimeDeltaAmount: toMoneyString(roundMoney(otVal, 'TWO_DECIMALS')),
      estimatedTotalAmount: toMoneyString(roundMoney(explicit, (settings.roundingMode as any) || 'NEAREST_UNIT')),
    };
  }

  async reverseRetroAdjustment(actorId: string, workspaceId: string, adjustmentId: string, reason: string) {
    await this.access.assertPayrollAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_PAYROLL_APPROVE, PermissionKey.HRMS_PAYROLL_PREPARE],
      { write: true, feature: 'hrms_payroll' },
    );
    const cleanReason = (reason || '').trim();
    if (cleanReason.length < 3) {
      throw new BadRequestException({ code: 'REVERSAL_REASON_REQUIRED', message: 'Reversal reason is required.' });
    }
    const adj = await this.prisma.hrmsPayrollRetroAdjustment.findFirst({
      where: { id: adjustmentId, workspaceId },
    });
    if (!adj) throw new NotFoundException({ code: 'RETRO_ADJUSTMENT_NOT_FOUND', message: 'Retro adjustment not found.' });
    if (adj.status === 'REVERSED' || (adj as any).reversedAt) {
      throw new ConflictException({ code: 'RETRO_ALREADY_REVERSED', message: 'Retro adjustment is already reversed.' });
    }

    const now = new Date();
    const res = await this.prisma.$transaction(async (tx) => {
      const updated = await (tx.hrmsPayrollRetroAdjustment as any).update({
        where: { id: adj.id },
        data: {
          status: 'REVERSED',
          reversedAt: now,
          reversedById: actorId,
          reversalReason: cleanReason,
        },
      });
      let counterEntry: any = null;
      if (adj.status === 'APPLIED') {
        counterEntry = await (tx.hrmsPayrollRetroAdjustment as any).create({
          data: {
            workspaceId,
            employeeId: adj.employeeId,
            sourceAttendanceRecordId: adj.sourceAttendanceRecordId,
            sourcePeriodKey: adj.targetPeriodKey,
            targetPeriodKey: this.nextPeriodKey(adj.targetPeriodKey),
            deltaPayableDays: -Number(adj.deltaPayableDays || 0),
            deltaOvertimeHours: -Number(adj.deltaOvertimeHours || 0),
            deltaAmount: -Number(adj.deltaAmount || 0),
            deltaCategory: 'REVERSAL',
            reversalOfId: adj.id,
            idempotencyKey: `retro_rev:${adj.id}`,
            status: 'APPROVED',
            reason: `Reversal of applied retro ${adj.id}: ${cleanReason}`,
            createdById: actorId,
            approvedById: actorId,
            approvedAt: now,
          },
        });
      }
      return { reversed: updated, counterEntry };
    });

    await this.audit.log({
      workspaceId,
      actorId,
      category: 'PAYROLL',
      action: 'RETRO_ADJUSTMENT_REVERSED',
      resourceType: 'HrmsPayrollRetroAdjustment',
      resourceId: adj.id,
      summary: `Reversed retro adjustment ${adj.id} (${adj.status}): ${cleanReason}`,
    });

    return res;
  }

  private nextPeriodKey(periodKey: string): string {
    const m = /^(\d{4})-(\d{2})$/.exec((periodKey || '').trim());
    if (!m) {
      const d = new Date();
      return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
    }
    let y = Number(m[1]);
    let mo = Number(m[2]) + 1;
    if (mo > 12) {
      mo = 1;
      y += 1;
    }
    return `${y}-${String(mo).padStart(2, '0')}`;
  }

  /**
   * Reverses a FINALIZED payroll run by creating a negating REVERSAL run without altering the original immutable snapshot.
   * Restores deducted loan balances, re-opens linked expense claims, and re-opens arrears.
   */
  async reverseRun(actorId: string, workspaceId: string, runId: string, dto: ReversePayrollRunDto) {
    await this.access.assertPayrollAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_PAYROLL_APPROVE],
      { write: true, feature: 'hrms_payroll' },
    );

    const reversal = await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`hrms_payroll_reverse:${runId}`}))`;

      const original = await tx.hrmsPayrollRun.findFirst({
        where: { id: runId, workspaceId },
        include: { items: true },
      });
      if (!original) throw new NotFoundException({ code: 'PAYROLL_RUN_NOT_FOUND', message: 'Payroll run not found.' });
      if (original.status !== 'FINALIZED') {
        throw new ConflictException({ code: 'ONLY_FINALIZED_CAN_REVERSE', message: 'Only FINALIZED payroll runs can be reversed.' });
      }
      if (original.reversedByRunId) {
        throw new ConflictException({ code: 'ALREADY_REVERSED', message: 'This payroll run has already been reversed.' });
      }

      const revNumber = `REV-${original.runNumber}`;
      const revRun = await tx.hrmsPayrollRun.create({
        data: {
          workspaceId,
          runNumber: revNumber,
          runType: 'REVERSAL',
          periodKey: original.periodKey,
          periodStart: original.periodStart,
          periodEnd: original.periodEnd,
          legalEntityId: original.legalEntityId,
          branchId: original.branchId,
          departmentId: original.departmentId,
          currency: original.currency,
          status: 'FINALIZED',
          employeeCount: original.employeeCount,
          totalGross: D(original.totalGross).negated(),
          totalEarnings: D(original.totalEarnings).negated(),
          totalDeductions: D(original.totalDeductions).negated(),
          totalStatutoryEmployee: D(original.totalStatutoryEmployee).negated(),
          totalStatutoryEmployer: D(original.totalStatutoryEmployer).negated(),
          totalReimbursements: D(original.totalReimbursements).negated(),
          totalLoanRecovery: D(original.totalLoanRecovery).negated(),
          totalArrears: D(original.totalArrears).negated(),
          totalNetPay: D(original.totalNetPay).negated(),
          totalCtcCost: D(original.totalCtcCost).negated(),
          reversesRunId: original.id,
          preparedById: actorId,
          approvedById: actorId,
          approvedAt: new Date(),
          finalizedById: actorId,
          finalizedAt: new Date(),
          snapshotHash: computeSnapshotHash({ reversesRunId: original.id, originalHash: original.snapshotHash, reason: dto.reason }),
          notes: `Reversal of ${original.runNumber}: ${dto.reason.trim()}`,
        },
      });

      for (const item of original.items) {
        const revItemId = crypto.randomUUID();
        await tx.hrmsPayrollRunItem.create({
          data: {
            id: revItemId,
            workspaceId,
            payrollRunId: revRun.id,
            employeeId: item.employeeId,
            departmentId: item.departmentId,
            branchId: item.branchId,
            designationId: item.designationId,
            compensationId: item.compensationId,
            wageType: item.wageType,
            calendarDays: item.calendarDays,
            workingDays: item.workingDays,
            payableDays: item.payableDays,
            lopDays: item.lopDays,
            attendanceSource: 'REVERSAL',
            basicPay: D(item.basicPay).negated(),
            grossPay: D(item.grossPay).negated(),
            totalEarnings: D(item.totalEarnings).negated(),
            pfEmployee: D(item.pfEmployee).negated(),
            pfEmployer: D(item.pfEmployer).negated(),
            esiEmployee: D(item.esiEmployee).negated(),
            esiEmployer: D(item.esiEmployer).negated(),
            ptDeduction: D(item.ptDeduction).negated(),
            tdsDeduction: D(item.tdsDeduction).negated(),
            otherDeductions: D(item.otherDeductions).negated(),
            loanRecovery: D(item.loanRecovery).negated(),
            reimbursements: D(item.reimbursements).negated(),
            arrearsAmount: D(item.arrearsAmount).negated(),
            leaveEncashmentAmount: D(item.leaveEncashmentAmount).negated(),
            totalDeductions: D(item.totalDeductions).negated(),
            employerContributions: D(item.employerContributions).negated(),
            netPay: D(item.netPay).negated(),
            ctcForPeriod: D(item.ctcForPeriod).negated(),
            breakdownEncrypted: this.sealPayroll(workspaceId, 'run_item', revItemId, { reversedItemId: item.id, reason: dto.reason }),
            isImmutable: true,
          },
        });
      }

      // Restore linked expense claims, arrears, and loan repayments
      await tx.hrmsExpenseClaim.updateMany({
        where: { workspaceId, payrollRunId: original.id, status: 'REIMBURSED' },
        data: { status: 'APPROVED', payrollRunId: null, reimbursedAt: null },
      });

      await tx.hrmsPayrollArrear.updateMany({
        where: { workspaceId, appliedPayrollRunId: original.id, status: 'APPLIED' },
        data: { status: 'PENDING_PAYOUT', appliedPayrollRunId: null },
      });

      await tx.hrmsPayrollRetroAdjustment.updateMany({
        where: { workspaceId, appliedRunId: original.id, status: 'APPLIED' },
        data: { status: 'APPROVED', appliedRunId: null },
      });

      await tx.attendanceRecord.updateMany({
        where: { workspaceId, payrollRunId: original.id },
        data: { payrollRunId: null, payrollLockedAt: null },
      });

      const deductedReps = await tx.hrmsLoanRepayment.findMany({
        where: { workspaceId, payrollRunId: original.id, status: 'DEDUCTED' },
      });
      for (const rep of deductedReps) {
        await tx.hrmsLoanRepayment.update({
          where: { id: rep.id },
          data: { status: 'SCHEDULED', deductedAmount: D(0), payrollRunId: null, deductedAt: null },
        });
        const loan = await tx.hrmsLoanAdvance.findUnique({ where: { id: rep.loanId } });
        if (loan) {
          await tx.hrmsLoanAdvance.update({
            where: { id: loan.id },
            data: {
              recoveredAmount: Decimal.max(D(loan.recoveredAmount).minus(D(rep.deductedAmount)), D(0)),
              outstandingBalance: D(loan.outstandingBalance).plus(D(rep.deductedAmount)),
              status: 'ACTIVE',
            },
          });
        }
      }

      // Link original run to reversal without modifying original's items/payslips/totals
      await tx.hrmsPayrollRun.update({
        where: { id: original.id },
        data: { status: 'REVERSED', reversedByRunId: revRun.id },
      });

      return revRun;
    });

    await this.audit.log({
      workspaceId,
      actorId,
      category: 'PAYROLL',
      action: 'PAYROLL_RUN_REVERSED',
      resourceType: 'HrmsPayrollRun',
      resourceId: reversal.id,
      summary: `Created reversal run ${reversal.runNumber} for original run ${runId}: ${dto.reason}`,
    });

    return this.serializeRunSummary(reversal);
  }

  async publishRunPayslips(actorId: string, workspaceId: string, runId: string) {
    await this.access.assertPayrollAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_PAYROLL_PREPARE, PermissionKey.HRMS_PAYROLL_APPROVE],
      { write: true, feature: 'hrms_payroll' },
    );
    const run = await this.prisma.hrmsPayrollRun.findFirst({ where: { id: runId, workspaceId } });
    if (!run) throw new NotFoundException({ code: 'PAYROLL_RUN_NOT_FOUND', message: 'Payroll run not found.' });
    if (run.status !== 'FINALIZED') {
      throw new ConflictException({ code: 'RUN_NOT_FINALIZED', message: 'Payslips can only be published for FINALIZED runs.' });
    }

    const updated = await this.prisma.hrmsPayslip.updateMany({
      where: { workspaceId, payrollRunId: run.id, isPublished: false },
      data: { isPublished: true, publishedAt: new Date(), publishedById: actorId },
    });

    const payslips = await this.prisma.hrmsPayslip.findMany({
      where: { workspaceId, payrollRunId: run.id },
      include: { employee: { select: { userId: true, fullName: true } } },
    });
    if (this.notifications) {
      for (const p of payslips) {
        if (!p.employee.userId) continue;
        await this.notifications
          .dispatch({
            eventKey: 'hrms.payslip.published',
            workspaceId,
            actorId,
            targetUserId: p.employee.userId,
            variables: {
              user_name: p.employee.fullName,
              period_key: p.periodKey,
              payslip_number: p.payslipNumber,
            },
          } as any)
          .catch(() => undefined);
      }
    }

    await this.audit.log({
      workspaceId,
      actorId,
      category: 'PAYROLL',
      action: 'PAYSLIPS_PUBLISHED',
      resourceType: 'HrmsPayrollRun',
      resourceId: run.id,
      summary: `Published ${updated.count} payslips for payroll run ${run.runNumber}`,
    });

    return { publishedCount: updated.count, runId: run.id };
  }

  // ============================================================================
  // Payslips Listing & Access History (Strict Self-Service vs Payroll Admin Isolation)
  // ============================================================================

  async listPayslips(
    actorId: string,
    workspaceId: string,
    filters?: { employeeId?: string; periodKey?: string; mineOnly?: string },
  ) {
    const auth = await this.access.assertPayrollAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_PAYROLL_VIEW, PermissionKey.HRMS_PAYSLIPS_SELF_VIEW],
      { feature: 'hrms_payslips', allowSelfServiceWhenRestricted: true },
    );

    const selfOnly = filters?.mineOnly === 'true' || auth.matchedPermission === PermissionKey.HRMS_PAYSLIPS_SELF_VIEW;
    const me = selfOnly ? await this.access.resolveActorEmployee(actorId, workspaceId) : null;
    if (selfOnly && !me) return { selfOnly: true, items: [] };
    const visibleIds = selfOnly ? null : await this.access.resolveVisibleEmployeeIds(actorId, workspaceId, auth.scope);

    const rows = await this.prisma.hrmsPayslip.findMany({
      where: {
        workspaceId,
        ...(selfOnly && me ? { employeeId: me.id, isPublished: true } : {}),
        ...(!selfOnly && visibleIds !== null ? { employeeId: { in: visibleIds } } : {}),
        ...(!selfOnly && filters?.employeeId
          ? { employeeId: visibleIds !== null && !visibleIds.includes(filters.employeeId) ? '__none__' : filters.employeeId }
          : {}),
        ...(filters?.periodKey ? { periodKey: filters.periodKey } : {}),
      },
      include: {
        employee: { select: { id: true, employeeCode: true, fullName: true, department: { select: { name: true } } } },
        payrollRun: { select: { runNumber: true, runType: true, status: true } },
        _count: { select: { accessLogs: true } },
      },
      orderBy: [{ periodKey: 'desc' }, { createdAt: 'desc' }],
      take: 200,
    });

    return {
      selfOnly,
      items: rows.map((p) => ({
        id: p.id,
        payslipNumber: p.payslipNumber,
        payrollRunId: p.payrollRunId,
        runNumber: p.payrollRun.runNumber,
        runType: p.payrollRun.runType,
        periodKey: p.periodKey,
        periodStart: p.periodStart,
        periodEnd: p.periodEnd,
        payDate: p.payDate,
        currency: p.currency,
        grossPay: toMoneyString(p.grossPay),
        totalDeductions: toMoneyString(p.totalDeductions),
        netPay: toMoneyString(p.netPay),
        snapshotHash: p.snapshotHash,
        isPublished: p.isPublished,
        publishedAt: p.publishedAt,
        employee: p.employee,
        accessCount: p._count.accessLogs,
      })),
    };
  }

  async getPayslipDetail(
    actorId: string,
    workspaceId: string,
    payslipId: string,
    reqMeta?: { ipAddress?: string | null; userAgent?: string | null },
  ) {
    const auth = await this.access.assertPayrollAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_PAYROLL_VIEW, PermissionKey.HRMS_PAYSLIPS_SELF_VIEW],
      { feature: 'hrms_payslips', allowSelfServiceWhenRestricted: true },
    );

    const payslip = await this.prisma.hrmsPayslip.findFirst({
      where: { id: payslipId, workspaceId },
      include: { employee: { select: { id: true, userId: true, employeeCode: true, fullName: true } } },
    });
    if (!payslip) throw new NotFoundException({ code: 'PAYSLIP_NOT_FOUND', message: 'Payslip not found.' });

    const isSelf = Boolean(payslip.employee.userId && payslip.employee.userId === actorId);
    const hasPayrollView = auth.matchedPermission === PermissionKey.HRMS_PAYROLL_VIEW;
    if (!hasPayrollView && (!isSelf || !payslip.isPublished)) {
      throw new ForbiddenException({
        code: 'PAYSLIP_ACCESS_DENIED',
        message: 'You are only authorized to view your own published payslips.',
      });
    }
    await this.access.assertEmployeeInScope(actorId, workspaceId, auth.scope, payslip.employee, 'PAYSLIP_ACCESS_DENIED');

    const snapshot = this.openPayrollJson<any>(workspaceId, 'payslip', payslip.id, payslip.snapshotEncrypted);
    const verifiedHash = snapshot ? computeSnapshotHash(snapshot) === payslip.snapshotHash : false;

    await this.prisma.hrmsPayslipAccessLog.create({
      data: {
        workspaceId,
        payslipId: payslip.id,
        employeeId: payslip.employeeId,
        actorId,
        action: 'VIEW_PAYSLIP',
        ipAddress: reqMeta?.ipAddress || null,
        userAgent: reqMeta?.userAgent || null,
      },
    });

    const accessHistory = await this.prisma.hrmsPayslipAccessLog.findMany({
      where: { workspaceId, payslipId: payslip.id },
      orderBy: { createdAt: 'desc' },
      take: 25,
    });

    return {
      id: payslip.id,
      payslipNumber: payslip.payslipNumber,
      periodKey: payslip.periodKey,
      isPublished: payslip.isPublished,
      publishedAt: payslip.publishedAt,
      snapshotHash: payslip.snapshotHash,
      integrityVerified: verifiedHash,
      snapshot,
      accessHistory,
    };
  }

  // ============================================================================
  // Reports, Bank Transfer Advice CSV & Manual UTR Reconciliation
  // ============================================================================

  async getRunReport(
    actorId: string,
    workspaceId: string,
    runId: string,
    reportType: 'register' | 'department-costs' | 'deductions' | 'reimbursements' | 'variance',
    format: 'json' | 'csv' | 'xlsx' = 'json',
  ) {
    await this.access.assertPayrollAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_PAYROLL_VIEW, PermissionKey.HRMS_PAYROLL_APPROVE, PermissionKey.HRMS_PAYROLL_DISBURSE],
      { feature: 'hrms_payroll' },
    );

    const run = await this.prisma.hrmsPayrollRun.findFirst({
      where: { id: runId, workspaceId },
      include: {
        workspace: { select: { name: true } },
        items: {
          include: {
            employee: {
              select: {
                id: true,
                employeeCode: true,
                fullName: true,
                department: { select: { id: true, name: true } },
                branch: { select: { id: true, name: true } },
              },
            },
          },
          orderBy: { employee: { employeeCode: 'asc' } },
        },
      },
    });
    if (!run) throw new NotFoundException({ code: 'PAYROLL_RUN_NOT_FOUND', message: 'Payroll run not found.' });

    let headers: Array<{ key: string; label: string }> = [];
    let rows: Record<string, any>[] = [];

    if (reportType === 'register') {
      headers = [
        { key: 'employeeCode', label: 'Employee Code' },
        { key: 'fullName', label: 'Employee Name' },
        { key: 'department', label: 'Department' },
        { key: 'payableDays', label: 'Payable Days' },
        { key: 'lopDays', label: 'LOP Days' },
        { key: 'basicPay', label: 'Basic' },
        { key: 'grossPay', label: 'Gross Pay' },
        { key: 'arrears', label: 'Arrears' },
        { key: 'pfEmployee', label: 'PF (Emp)' },
        { key: 'esiEmployee', label: 'ESI (Emp)' },
        { key: 'pt', label: 'Prof. Tax' },
        { key: 'tds', label: 'TDS' },
        { key: 'loanRecovery', label: 'Loan Recovery' },
        { key: 'reimbursements', label: 'Reimbursements' },
        { key: 'totalDeductions', label: 'Total Deductions' },
        { key: 'netPay', label: 'Net Pay' },
        { key: 'employerCtc', label: 'Employer Cost (CTC)' },
      ];
      rows = run.items.map((it) => ({
        employeeCode: it.employee.employeeCode,
        fullName: it.employee.fullName,
        department: it.employee.department?.name || 'Unassigned',
        payableDays: it.payableDays.toString(),
        lopDays: it.lopDays.toString(),
        basicPay: toMoneyString(it.basicPay),
        grossPay: toMoneyString(it.grossPay),
        arrears: toMoneyString(it.arrearsAmount),
        pfEmployee: toMoneyString(it.pfEmployee),
        esiEmployee: toMoneyString(it.esiEmployee),
        pt: toMoneyString(it.ptDeduction),
        tds: toMoneyString(it.tdsDeduction),
        loanRecovery: toMoneyString(it.loanRecovery),
        reimbursements: toMoneyString(it.reimbursements),
        totalDeductions: toMoneyString(it.totalDeductions),
        netPay: toMoneyString(it.netPay),
        employerCtc: toMoneyString(it.ctcForPeriod),
      }));
    } else if (reportType === 'department-costs') {
      headers = [
        { key: 'department', label: 'Department' },
        { key: 'headcount', label: 'Headcount' },
        { key: 'totalGross', label: 'Gross Salary' },
        { key: 'employerContributions', label: 'Employer Contributions' },
        { key: 'reimbursements', label: 'Reimbursements' },
        { key: 'totalNet', label: 'Net Pay' },
        { key: 'totalCtc', label: 'Total Salary Cost' },
      ];
      const map = new Map<string, { dept: string; count: number; gross: Prisma.Decimal; er: Prisma.Decimal; reimb: Prisma.Decimal; net: Prisma.Decimal; ctc: Prisma.Decimal }>();
      for (const it of run.items) {
        const dept = it.employee.department?.name || 'Unassigned';
        const cur = map.get(dept) || { dept, count: 0, gross: D(0), er: D(0), reimb: D(0), net: D(0), ctc: D(0) };
        cur.count++;
        cur.gross = cur.gross.plus(D(it.grossPay));
        cur.er = cur.er.plus(D(it.employerContributions));
        cur.reimb = cur.reimb.plus(D(it.reimbursements));
        cur.net = cur.net.plus(D(it.netPay));
        cur.ctc = cur.ctc.plus(D(it.ctcForPeriod));
        map.set(dept, cur);
      }
      rows = Array.from(map.values()).map((d) => ({
        department: d.dept,
        headcount: d.count,
        totalGross: toMoneyString(d.gross),
        employerContributions: toMoneyString(d.er),
        reimbursements: toMoneyString(d.reimb),
        totalNet: toMoneyString(d.net),
        totalCtc: toMoneyString(d.ctc),
      }));
    } else if (reportType === 'deductions') {
      headers = [
        { key: 'employeeCode', label: 'Employee Code' },
        { key: 'fullName', label: 'Employee' },
        { key: 'pfEmployee', label: 'PF (Emp)' },
        { key: 'pfEmployer', label: 'PF (Employer)' },
        { key: 'esiEmployee', label: 'ESI (Emp)' },
        { key: 'esiEmployer', label: 'ESI (Employer)' },
        { key: 'pt', label: 'Professional Tax' },
        { key: 'tds', label: 'Income Tax (TDS)' },
        { key: 'loanRecovery', label: 'Loan Recovery' },
        { key: 'otherDeductions', label: 'Other Deductions' },
      ];
      rows = run.items.map((it) => ({
        employeeCode: it.employee.employeeCode,
        fullName: it.employee.fullName,
        pfEmployee: toMoneyString(it.pfEmployee),
        pfEmployer: toMoneyString(it.pfEmployer),
        esiEmployee: toMoneyString(it.esiEmployee),
        esiEmployer: toMoneyString(it.esiEmployer),
        pt: toMoneyString(it.ptDeduction),
        tds: toMoneyString(it.tdsDeduction),
        loanRecovery: toMoneyString(it.loanRecovery),
        otherDeductions: toMoneyString(it.otherDeductions),
      }));
    } else if (reportType === 'reimbursements') {
      headers = [
        { key: 'employeeCode', label: 'Employee Code' },
        { key: 'fullName', label: 'Employee' },
        { key: 'reimbursements', label: 'Reimbursements' },
        { key: 'arrears', label: 'Arrears' },
        { key: 'leaveEncashment', label: 'Leave Encashment' },
      ];
      rows = run.items
        .filter((it) => D(it.reimbursements).greaterThan(0) || D(it.arrearsAmount).greaterThan(0) || D(it.leaveEncashmentAmount).greaterThan(0))
        .map((it) => ({
          employeeCode: it.employee.employeeCode,
          fullName: it.employee.fullName,
          reimbursements: toMoneyString(it.reimbursements),
          arrears: toMoneyString(it.arrearsAmount),
          leaveEncashment: toMoneyString(it.leaveEncashmentAmount),
        }));
    } else {
      return {
        reportType: 'variance',
        runNumber: run.runNumber,
        periodKey: run.periodKey,
        variance: run.varianceSummary || null,
      };
    }

    if (format === 'csv') {
      const buf = generateSanitizedCsv(headers, rows, {
        reportName: `Payroll ${reportType} — ${run.runNumber}`,
        reportType: reportType.toUpperCase(),
        workspaceName: run.workspace.name,
        dateRangeLabel: run.periodKey,
        appliedFiltersSummary: `Run ${run.runNumber} (${run.status})`,
        generatedAt: new Date().toISOString(),
        generatedBy: actorId,
        totalRows: rows.length,
      });
      return { filename: `${run.runNumber}-${reportType}.csv`, contentType: 'text/csv; charset=utf-8', buffer: buf };
    }

    if (format === 'xlsx') {
      const buf = await generateSanitizedExcel(reportType, headers, rows, {
        reportName: `Payroll ${reportType} — ${run.runNumber}`,
        reportType: reportType.toUpperCase(),
        workspaceName: run.workspace.name,
        dateRangeLabel: run.periodKey,
        appliedFiltersSummary: `Run ${run.runNumber} (${run.status})`,
        generatedAt: new Date().toISOString(),
        generatedBy: actorId,
        totalRows: rows.length,
      });
      return {
        filename: `${run.runNumber}-${reportType}.xlsx`,
        contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        buffer: buf,
      };
    }

    return { reportType, runNumber: run.runNumber, periodKey: run.periodKey, headers, rows };
  }

  /**
   * Generates a formula-safe Bank Transfer Advice CSV file for a FINALIZED run.
   * Does NOT initiate live bank transfers — strictly exports payment advice for authorized manual bank upload & UTR reconciliation.
   */
  async exportBankTransferAdvice(actorId: string, workspaceId: string, runId: string) {
    await this.access.assertPayrollAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_PAYROLL_DISBURSE],
      { write: true, feature: 'hrms_payroll' },
    );

    const [run, settings] = await Promise.all([
      this.prisma.hrmsPayrollRun.findFirst({
        where: { id: runId, workspaceId },
        include: {
          workspace: { select: { name: true } },
          items: {
            include: {
              employee: { select: { id: true, employeeCode: true, fullName: true, bankDetailsEncrypted: true } },
            },
          },
        },
      }),
      this.statutory.ensureSettings(workspaceId),
    ]);
    if (!run) throw new NotFoundException({ code: 'PAYROLL_RUN_NOT_FOUND', message: 'Payroll run not found.' });
    if (run.status !== 'FINALIZED') {
      throw new ConflictException({ code: 'RUN_NOT_FINALIZED', message: 'Bank transfer advice can only be exported for FINALIZED payroll runs.' });
    }

    const headers = [
      { key: 'employeeCode', label: 'Employee Code' },
      { key: 'beneficiaryName', label: 'Beneficiary Name' },
      { key: 'bankName', label: 'Bank Name' },
      { key: 'accountNumber', label: 'Account Number' },
      { key: 'ifscOrRouting', label: 'IFSC / Routing Code' },
      { key: 'currency', label: 'Currency' },
      { key: 'netPay', label: 'Net Transfer Amount' },
      { key: 'narration', label: 'Payment Narration' },
    ];

    const rows: Record<string, any>[] = [];
    let totalAmount = D(0);
    const exportedItemIds: string[] = [];

    for (const item of run.items) {
      if (D(item.netPay).lessThanOrEqualTo(0)) continue;
      const bank = this.openBankDetails(workspaceId, item.employeeId, item.employee.bankDetailsEncrypted);
      if (!bank?.accountNumber) continue;
      rows.push({
        employeeCode: item.employee.employeeCode,
        beneficiaryName: bank.accountHolderName || item.employee.fullName,
        bankName: bank.bankName || '',
        accountNumber: bank.accountNumber,
        ifscOrRouting: bank.ifscCode || bank.routingNumber || bank.swiftCode || '',
        currency: run.currency,
        netPay: toMoneyString(item.netPay),
        narration: `Salary ${run.periodKey} ${run.runNumber}`,
      });
      totalAmount = totalAmount.plus(D(item.netPay));
      exportedItemIds.push(item.id);
    }

    const buffer = generateSanitizedCsv(headers, rows, {
      reportName: `Bank Transfer Advice (Manual Upload Only) — ${run.runNumber}`,
      reportType: 'BANK_ADVICE',
      workspaceName: run.workspace.name,
      dateRangeLabel: run.periodKey,
      appliedFiltersSummary: `Format: ${settings.bankExportFormat} | Eligible rows: ${rows.length}`,
      generatedAt: new Date().toISOString(),
      generatedBy: actorId,
      totalRows: rows.length,
    });

    const checksum = crypto.createHash('sha256').update(buffer).digest('hex');
    const batchNumber = `BNK-${run.runNumber}-${String(Date.now()).slice(-4)}`;

    await this.prisma.$transaction(async (tx) => {
      await tx.hrmsBankExportBatch.create({
        data: {
          workspaceId,
          payrollRunId: run.id,
          batchNumber,
          format: settings.bankExportFormat || 'CSV_GENERIC',
          recordCount: rows.length,
          totalAmount: roundMoney(totalAmount, 'TWO_DECIMALS'),
          fileChecksum: checksum,
          exportedById: actorId,
          notes: 'Bank transfer advice CSV generated for manual bank portal upload. No live payment initiated.',
        },
      });
      if (exportedItemIds.length > 0) {
        await tx.hrmsPayrollRunItem.updateMany({
          where: { id: { in: exportedItemIds }, disbursementStatus: 'PENDING' },
          data: { disbursementStatus: 'EXPORTED' },
        });
      }
    });

    await this.audit.log({
      workspaceId,
      actorId,
      category: 'BANK',
      action: 'BANK_TRANSFER_ADVICE_EXPORTED',
      resourceType: 'HrmsBankExportBatch',
      resourceId: run.id,
      summary: `Exported bank transfer advice ${batchNumber} (${rows.length} employees, total ${toMoneyString(totalAmount)})`,
      metadata: { checksum, batchNumber },
    });

    return {
      filename: `${batchNumber}.csv`,
      contentType: 'text/csv; charset=utf-8',
      buffer,
      batchNumber,
      recordCount: rows.length,
      totalAmount: toMoneyString(totalAmount),
    };
  }

  /**
   * Records manual bank UTR / payment reconciliation against finalized run items without altering finalized calculation amounts.
   */
  async reconcileDisbursements(actorId: string, workspaceId: string, runId: string, dto: ReconcileDisbursementsDto) {
    await this.access.assertPayrollAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_PAYROLL_DISBURSE],
      { write: true, feature: 'hrms_payroll' },
    );

    const run = await this.prisma.hrmsPayrollRun.findFirst({ where: { id: runId, workspaceId } });
    if (!run) throw new NotFoundException({ code: 'PAYROLL_RUN_NOT_FOUND', message: 'Payroll run not found.' });
    if (run.status !== 'FINALIZED') {
      throw new ConflictException({ code: 'RUN_NOT_FINALIZED', message: 'Payment reconciliation is only allowed for FINALIZED runs.' });
    }

    let updatedCount = 0;
    await this.prisma.$transaction(async (tx) => {
      for (const line of dto.items) {
        const res = await tx.hrmsPayrollRunItem.updateMany({
          where: { id: line.runItemId, payrollRunId: run.id, workspaceId },
          data: {
            disbursementStatus: line.disbursementStatus,
            paymentReference: line.paymentReference?.trim() || null,
            paidAt: line.disbursementStatus === 'PAID_RECONCILED' ? (line.paidAt ? new Date(line.paidAt) : new Date()) : null,
            reconciledById: actorId,
          },
        });
        updatedCount += res.count;
      }

      const reconciledTotal = await tx.hrmsPayrollRunItem.count({
        where: { payrollRunId: run.id, disbursementStatus: 'PAID_RECONCILED' },
      });
      await tx.hrmsBankExportBatch.updateMany({
        where: { payrollRunId: run.id },
        data: {
          reconciledCount: reconciledTotal,
          status: reconciledTotal >= run.employeeCount ? 'RECONCILED' : reconciledTotal > 0 ? 'PARTIALLY_RECONCILED' : 'GENERATED',
        },
      });
    });

    await this.audit.log({
      workspaceId,
      actorId,
      category: 'BANK',
      action: 'PAYROLL_DISBURSEMENTS_RECONCILED',
      resourceType: 'HrmsPayrollRun',
      resourceId: run.id,
      summary: `Reconciled manual payment status for ${updatedCount} items on payroll run ${run.runNumber}`,
    });

    return { updatedCount, runId: run.id };
  }
}
