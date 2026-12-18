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
  MAX_PAYSLIP_NUMBER_ATTEMPTS,
  buildCandidatePayslipNumber,
  classifyPayslipUniqueConstraintError,
} from '../domain/payroll-payslip-identity';
import {
  assertPayrollMakerCheckerIndependence,
  assertRetroReviewPayloadMatches,
  computeRetroReviewPayloadHash,
  deterministicPayrollEventId,
} from '../domain/payroll-maker-checker';
import {
  AddPayrollAdjustmentDto,
  BulkUpsertPayrollInputsDto,
  CreatePayrollRunDto,
  CreateRetroAdjustmentDto,
  DecidePayrollReversalDto,
  DecideRetroAdjustmentDto,
  PayrollRunActionDto,
  ReconcileDisbursementsDto,
  ResolvePayrollExceptionDto,
  ReversePayrollRunDto,
  UpdatePendingRetroAdjustmentDto,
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
    const startDayMs = Date.UTC(periodStart.getUTCFullYear(), periodStart.getUTCMonth(), periodStart.getUTCDate());
    const endDayMs = Date.UTC(periodEnd.getUTCFullYear(), periodEnd.getUTCMonth(), periodEnd.getUTCDate());
    const calendarDays = Math.max(1, Math.floor((endDayMs - startDayMs) / 86_400_000) + 1);
    return { year, month, periodStart, periodEnd, calendarDays };
  }

  private async runInTransaction<T>(fn: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
    if (typeof (this.prisma as any).$transaction === 'function') {
      return this.prisma.$transaction(fn);
    }
    return fn(this.prisma as unknown as Prisma.TransactionClient);
  }

  private async acquireRunLock(tx: Prisma.TransactionClient, workspaceId: string, runId: string): Promise<void> {
    if (typeof (tx as any).$executeRaw === 'function') {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`hrms_payroll_run:${workspaceId}`}), hashtext(${runId}))`;
    }
  }

  private async acquirePeriodRunCreationLock(tx: Prisma.TransactionClient, workspaceId: string, periodKey: string): Promise<void> {
    if (typeof (tx as any).$executeRaw === 'function') {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`hrms_payroll_period:${workspaceId}`}), hashtext(${periodKey}))`;
    }
  }

  private async acquireLoanLock(tx: Prisma.TransactionClient, workspaceId: string, loanId: string): Promise<void> {
    if (typeof (tx as any).$executeRaw === 'function') {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`hrms_loan:${workspaceId}`}), hashtext(${loanId}))`;
    }
  }

  private async acquireRetroLock(tx: Prisma.TransactionClient, workspaceId: string, adjustmentId: string): Promise<void> {
    if (typeof (tx as any).$executeRaw === 'function') {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`hrms_payroll_retro:${workspaceId}`}), hashtext(${adjustmentId}))`;
    }
  }

  private async acquireSortedRunLocks(tx: Prisma.TransactionClient, workspaceId: string, runIds: string[]): Promise<void> {
    const uniqueSorted = Array.from(new Set(runIds.filter(Boolean))).sort();
    for (const id of uniqueSorted) {
      await this.acquireRunLock(tx, workspaceId, id);
    }
  }

  private async acquireSortedRetroLocks(
    tx: Prisma.TransactionClient,
    workspaceId: string,
    adjustmentIds: string[],
  ): Promise<void> {
    const uniqueSorted = Array.from(new Set(adjustmentIds.filter(Boolean))).sort();
    for (const id of uniqueSorted) {
      await this.acquireRetroLock(tx, workspaceId, id);
    }
  }

  private async recordOutboxInTx(
    tx: Prisma.TransactionClient,
    params: {
      eventId: string;
      workspaceId: string;
      eventType: string;
      aggregateType: string;
      aggregateId: string;
      actorId?: string | null;
      data: Record<string, unknown>;
    },
  ): Promise<void> {
    if (typeof (tx as any).outboxEvent?.createMany === 'function') {
      const fullEvent = {
        eventId: params.eventId,
        eventType: params.eventType,
        eventVersion: 1,
        occurredAt: new Date().toISOString(),
        organizationId: null,
        workspaceId: params.workspaceId,
        actorId: params.actorId || null,
        resourceType: params.aggregateType,
        resourceId: params.aggregateId,
        resourceVersion: 1,
        correlationId: params.eventId,
        data: params.data,
      };
      await (tx as any).outboxEvent.createMany({
        data: [
          {
            id: params.eventId,
            workspaceId: params.workspaceId,
            eventType: params.eventType,
            eventVersion: 1,
            aggregateType: params.aggregateType.toUpperCase(),
            aggregateId: params.aggregateId,
            aggregateVersion: 1,
            payload: JSON.stringify(fullEvent),
            status: 'PENDING',
          },
        ],
        skipDuplicates: true,
      });
    }
  }

  private async lockAndReassertPayrollPermissionInTx(
    tx: Prisma.TransactionClient,
    actorId: string,
    workspaceId: string,
    permissions: PermissionKey[],
    options: { write?: boolean; feature?: 'hrms_payroll' | 'hrms_expenses' | 'hrms_payslips' },
  ) {
    if (typeof (this.access as any).lockAndReassertPayrollAccess === 'function') {
      return (this.access as any).lockAndReassertPayrollAccess(tx, actorId, workspaceId, permissions, options);
    }
    return this.access.assertPayrollAccess(actorId, workspaceId, permissions, options);
  }

  private deterministicFinalizedEventId(workspaceId: string, runId: string): string {
    return deterministicPayrollEventId('hrms.payroll.finalized', workspaceId, runId);
  }

  private async resolveScopedEmployeeSet(actorId: string, workspaceId: string, scope: any): Promise<Set<string> | null> {
    if (typeof this.access.resolveVisibleEmployeeIds !== 'function') return null;
    const visibleIds = await this.access.resolveVisibleEmployeeIds(actorId, workspaceId, scope);
    return visibleIds !== null ? new Set(visibleIds) : null;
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
    const [settings, rules, recentRuns, pendingExpenses, activeLoansAgg, activeCompCount, totalActiveEmployees, pendingArrears] =
      await Promise.all([
        this.statutory.ensureSettings(workspaceId),
        this.prisma.hrmsStatutoryRuleSet.findMany({ where: { workspaceId, status: { in: ['DRAFT', 'VERIFIED'] } } }),
        this.prisma.hrmsPayrollRun.findMany({
          where: { workspaceId },
          orderBy: [{ periodKey: 'desc' }, { createdAt: 'desc' }],
          take: 6,
        }),
        this.prisma.hrmsExpenseClaim.count({ where: { workspaceId, status: { in: ['PENDING_APPROVAL', 'APPROVED'] }, payrollRunId: null } }),
        this.prisma.hrmsLoanAdvance.aggregate({
          where: { workspaceId, status: 'ACTIVE' },
          _sum: { outstandingBalance: true },
          _count: true,
        }),
        this.prisma.hrmsEmployeeCompensation.count({ where: { workspaceId, status: 'ACTIVE' } }),
        this.prisma.employee.count({ where: { workspaceId, deletedAt: null, archivedAt: null, status: { in: ['ACTIVE', 'PROBATION', 'CONTRACTUAL', 'INTERNSHIP'] } } }),
        this.prisma.hrmsPayrollArrear.aggregate({ where: { workspaceId, status: 'PENDING_PAYOUT' }, _sum: { netArrearAmount: true }, _count: true }),
      ]);

    const readiness = this.statutory.evaluateStatutoryReadiness(settings, rules, new Date());
    const latestRun =
      recentRuns.find((r) => !(r.runType === 'REVERSAL' && r.status !== 'FINALIZED')) || recentRuns[0] || null;
    const curr = settings.currency || 'INR';

    let departmentBreakdown: Array<{ departmentId: string | null; departmentName: string; employeeCount: number; totalGross: string; totalNet: string; totalCtc: string }> = [];
    if (latestRun) {
      const items = await this.prisma.hrmsPayrollRunItem.findMany({
        where: { payrollRunId: latestRun.id },
        select: {
          departmentId: true,
          grossPay: true,
          netPay: true,
          ctcForPeriod: true,
          employee: { select: { department: { select: { id: true, name: true } } } },
        },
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

    const totalLoanOutstanding = D(activeLoansAgg._sum?.outstandingBalance || 0);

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
        activeLoansCount: activeLoansAgg._count || 0,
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
    const auth = await this.access.assertPayrollAccess(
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
            payslip: { select: { id: true, payslipNumber: true, isPublished: true, publishedAt: true, snapshotHash: true } },
          },
          orderBy: { employee: { fullName: 'asc' } },
        },
        bankExportBatches: { orderBy: { createdAt: 'desc' } },
      },
    });
    if (!run) throw new NotFoundException({ code: 'PAYROLL_RUN_NOT_FOUND', message: 'Payroll run not found.' });

    const visibleSet = await this.resolveScopedEmployeeSet(actorId, workspaceId, auth.scope);
    const scopedItems = visibleSet ? run.items.filter((it) => visibleSet.has(it.employeeId)) : run.items;
    const showBreakdown = reveal === 'true';

    return {
      ...this.serializeRunSummary(run),
      items: scopedItems.map((it) => ({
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

    const { run, reused } = await this.runInTransaction(async (tx) => {
      await this.acquirePeriodRunCreationLock(tx, workspaceId, dto.periodKey);

      if (dto.idempotencyKey) {
        const existingByKey = await tx.hrmsPayrollRun.findUnique({
          where: { workspaceId_idempotencyKey: { workspaceId, idempotencyKey: dto.idempotencyKey } },
        });
        if (existingByKey) return { run: existingByKey, reused: true };
      }

      if (dto.correctsRunId) {
        const correctedRun = await tx.hrmsPayrollRun.findFirst({
          where: { id: dto.correctsRunId, workspaceId },
          select: { id: true, status: true, reversedByRunId: true, runType: true },
        });
        if (!correctedRun) {
          throw new NotFoundException({
            code: 'CORRECTED_RUN_NOT_FOUND',
            message: 'Referenced payroll run to correct was not found in this workspace.',
          });
        }
        if (runType === 'REGULAR' && (correctedRun.status !== 'REVERSED' || !correctedRun.reversedByRunId)) {
          throw new ConflictException({
            code: 'ORIGINAL_RUN_NOT_REVERSED',
            message:
              'A replacement regular payroll run can only be created after the original run reversal has been independently approved and completed.',
          });
        }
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

      const existingPeriodRuns = await tx.hrmsPayrollRun.findMany({
        where: { workspaceId, periodKey: dto.periodKey },
        select: { runNumber: true },
      });
      let maxSeq = existingPeriodRuns.length;
      for (const existing of existingPeriodRuns) {
        const m = /-(\d+)$/.exec(existing.runNumber);
        if (m) {
          const parsed = Number(m[1]);
          if (Number.isFinite(parsed) && parsed > maxSeq) maxSeq = parsed;
        }
      }
      const prefix = runType === 'REGULAR' ? 'PR' : runType === 'OFF_CYCLE' ? 'OC' : runType === 'FULL_AND_FINAL' ? 'FNF' : 'COR';
      const periodCompact = dto.periodKey.replace('-', '');
      let seq = maxSeq + 1;
      let runNumber = `${prefix}-${periodCompact}-${String(seq).padStart(2, '0')}`;
      for (let attempt = 0; attempt < 32; attempt++) {
        const clash = await tx.hrmsPayrollRun.findUnique({
          where: { workspaceId_runNumber: { workspaceId, runNumber } },
          select: { id: true },
        });
        if (!clash) break;
        seq += 1;
        runNumber = `${prefix}-${periodCompact}-${String(seq).padStart(2, '0')}`;
      }

      const created = await tx.hrmsPayrollRun.create({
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
      return { run: created, reused: false };
    });

    if (!reused) {
      await this.audit.log({
        workspaceId,
        actorId,
        category: 'PAYROLL',
        action: 'PAYROLL_RUN_CREATED',
        resourceType: 'HrmsPayrollRun',
        resourceId: run.id,
        summary: `Created ${run.runType} payroll run ${run.runNumber} for ${run.periodKey}`,
      });
    }

    if (reused && ['APPROVED', 'LOCKED', 'FINALIZED', 'REVERSED', 'CANCELLED'].includes(run.status)) {
      return this.getRunDetail(actorId, workspaceId, run.id, 'true');
    }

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
    if (['APPROVED', 'LOCKED', 'FINALIZED', 'REVERSED', 'CANCELLED'].includes(run.status)) {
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
          runType: { not: 'REVERSAL' },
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

    const calculatedRun = await this.runInTransaction(async (tx) => {
      await this.acquireRunLock(tx, workspaceId, run.id);
      if (typeof tx.hrmsPayrollRun?.findUnique === 'function') {
        const lockedRunState = await tx.hrmsPayrollRun.findUnique({
          where: { id: run.id },
          select: { id: true, workspaceId: true, runNumber: true, status: true },
        });
        if (!lockedRunState || lockedRunState.workspaceId !== workspaceId) {
          throw new NotFoundException({ code: 'PAYROLL_RUN_NOT_FOUND', message: 'Payroll run not found.' });
        }
        if (['APPROVED', 'LOCKED', 'FINALIZED', 'REVERSED', 'CANCELLED'].includes(lockedRunState.status)) {
          throw new ConflictException({
            code: 'PAYROLL_RUN_IMMUTABLE',
            message: `Payroll run ${lockedRunState.runNumber} is ${lockedRunState.status} and cannot be recalculated.`,
          });
        }
      }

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
        let workedOnScheduledDaysEmp = D(0);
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
          const baseDayMins = a.shift?.minWorkMinutes || D(settings.standardDailyHours || 8).times(60).toNumber() || 480;
          const pLeaveUnitsDec =
            (a.paidLeaveMinutes || 0) > 0
              ? Decimal.min(D(1), D(a.paidLeaveMinutes).dividedBy(baseDayMins))
              : D(0);
          if (pLeaveUnitsDec.greaterThan(0)) {
            paidLeaveDays = paidLeaveDays.plus(pLeaveUnitsDec);
          }
          const unitsDec = a.payableUnits != null ? D(a.payableUnits) : D(a.status === 'ABSENT' ? 0 : a.status === 'HALF_DAY' ? 0.5 : 1);
          const isDayOff = Boolean(a.isHoliday || a.isWeeklyOff || a.status === 'HOLIDAY' || a.status === 'WEEKLY_OFF');
          if (isDayOff) {
            paidOffsAndHolidaysEmp += 1;
          } else {
            scheduledWorkingDaysEmp += 1;
            workedOnScheduledDaysEmp = workedOnScheduledDaysEmp.plus(Decimal.max(D(0), unitsDec.minus(pLeaveUnitsDec)));
            if (unitsDec.lessThan(1)) {
              lopDays = lopDays.plus(D(1).minus(unitsDec));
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
        const fallbackLeaveWeightByDate = new Map<string, Prisma.Decimal>();
        const stdDailyHrs = Math.max(1, D(settings.standardDailyHours || 8).toNumber());
        for (const lr of empLeaves) {
          const isPaid = lr.leaveTypeConfig ? lr.leaveTypeConfig.isPaid : lr.leaveType !== 'UNPAID';
          const lStart = lr.startDate.toISOString().slice(0, 10);
          const lEnd = lr.endDate.toISOString().slice(0, 10);
          const boundedStart = lStart < periodStartKey ? periodStartKey : lStart;
          const boundedEnd = lEnd > periodEndKey ? periodEndKey : lEnd;
          const keys = eachDateKey(boundedStart, boundedEnd, 45);
          const weightPerDay = D(
            resolveLeaveDurationUnits({
              durationMode: lr.durationMode || 'FULL_DAY',
              totalHours: (lr as any).totalHours,
              startTime: lr.startTime,
              endTime: lr.endTime,
              standardDailyHours: stdDailyHrs,
            }),
          );

          for (const dk of keys) {
            if (!attByDateKey.has(dk)) {
              const already = fallbackLeaveWeightByDate.get(dk) || D(0);
              const remainingRoom = Decimal.max(D(0), D(1).minus(already));
              const appliedWeight = Decimal.min(remainingRoom, weightPerDay);
              if (appliedWeight.lessThanOrEqualTo(0)) continue;
              fallbackLeaveWeightByDate.set(dk, already.plus(appliedWeight));
              if (isPaid) paidLeaveDays = paidLeaveDays.plus(appliedWeight);
              else lopDays = lopDays.plus(appliedWeight);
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
              workedOnScheduledDaysEmp = workedOnScheduledDaysEmp.plus(1);
              continue;
            }

            if (!auth.state.features.attendanceModuleSubscribed) {
              // In HRMS-only mode without attendance tracking, future/present scheduled days count as worked unless leave/LOP input exists
              const coveredByLeave = fallbackLeaveWeightByDate.get(dk) || D(0);
              workedOnScheduledDaysEmp = workedOnScheduledDaysEmp.plus(Decimal.max(D(0), D(1).minus(coveredByLeave)));
              continue;
            }

            if (dk > todayKey) {
              workedOnScheduledDaysEmp = workedOnScheduledDaysEmp.plus(
                Decimal.max(D(0), D(1).minus(fallbackLeaveWeightByDate.get(dk) || D(0))),
              );
              continue;
            }

            const coveredByLeave = fallbackLeaveWeightByDate.get(dk) || D(0);
            const unloggedPortion = Decimal.max(D(0), D(1).minus(coveredByLeave));
            if (unloggedPortion.greaterThan(0)) {
              lopDays = lopDays.plus(unloggedPortion);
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
          rawCalendarPayableDays: Decimal.max(D(0), D(activeDaysInPeriod).minus(lopDays)).toNumber(),
          rawLopDays: lopDays.toNumber(),
          lateDeductionDays: lateDedRes.lateDeductionDays,
          workedOnScheduledDays: workedOnScheduledDaysEmp.toNumber(),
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
              const available = Decimal.max(D(0), availDec);
              const cap = pol && D(pol.maxEncashmentDays || 0).greaterThan(0) ? Decimal.min(available, D(pol.maxEncashmentDays)) : available;
              return acc.plus(cap);
            }, D(0));
          if (encashableDays.greaterThan(0)) {
            const perDayDiv =
              settings.lopDayBasis === 'FIXED_30_DAYS'
                ? D(30)
                : D(settings.lopDayBasis === 'WORKING_DAYS' ? settings.standardWorkingDays || 26 : calendarDays || 30);
            const perDay = D(comp.monthlyGross).dividedBy(perDayDiv);
            leaveEncashmentAmt = roundMoney(perDay.times(encashableDays), (settings.roundingMode as any) || 'NEAREST_UNIT');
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
    const { run, adj } = await this.runInTransaction(async (tx) => {
      await this.acquireRunLock(tx, workspaceId, runId);
      const lockedRun = await tx.hrmsPayrollRun.findFirst({ where: { id: runId, workspaceId } });
      if (!lockedRun) throw new NotFoundException({ code: 'PAYROLL_RUN_NOT_FOUND', message: 'Payroll run not found.' });
      if (['APPROVED', 'LOCKED', 'FINALIZED', 'REVERSED', 'CANCELLED'].includes(lockedRun.status)) {
        throw new ConflictException({
          code: 'PAYROLL_RUN_IMMUTABLE',
          message: `Cannot add adjustments to a ${lockedRun.status} payroll run.`,
        });
      }
      const item = await tx.hrmsPayrollRunItem.findUnique({
        where: { payrollRunId_employeeId: { payrollRunId: lockedRun.id, employeeId: dto.employeeId } },
      });
      if (!item) throw new NotFoundException({ code: 'PAYROLL_ITEM_NOT_FOUND', message: 'Employee is not part of this payroll run.' });

      const createdAdj = await tx.hrmsPayrollAdjustment.create({
        data: {
          workspaceId,
          payrollRunId: lockedRun.id,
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
      return { run: lockedRun, adj: createdAdj };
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
    return this.runInTransaction(async (tx) => {
      await this.acquireRunLock(tx, workspaceId, runId);
      const item = await tx.hrmsPayrollRunItem.findFirst({
        where: { id: runItemId, payrollRunId: runId, workspaceId },
        include: { payrollRun: true },
      });
      if (!item) throw new NotFoundException({ code: 'PAYROLL_ITEM_NOT_FOUND', message: 'Payroll item not found.' });
      if (['APPROVED', 'LOCKED', 'FINALIZED', 'REVERSED', 'CANCELLED'].includes(item.payrollRun.status)) {
        throw new ConflictException({
          code: 'PAYROLL_RUN_IMMUTABLE',
          message: `Cannot resolve exceptions on a ${item.payrollRun.status} payroll run.`,
        });
      }
      const exList = (item.exceptions as Array<{ severity: string; code: string; message: string }> | null) || [];
      const hardErrors = exList.filter((e) => e.severity === 'ERROR');
      if (hardErrors.length > 0) {
        throw new BadRequestException({
          code: 'HARD_EXCEPTION_MUST_BE_FIXED',
          message: `Resolve hard payroll error(s) first: ${hardErrors.map((e) => e.code).join(', ')}`,
        });
      }

      return tx.hrmsPayrollRunItem.update({
        where: { id: item.id },
        data: { exceptionResolved: true, exceptionResolutionNote: dto.note.trim() },
      });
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

    const updated = await this.runInTransaction(async (tx) => {
      await this.acquireRunLock(tx, workspaceId, run.id);
      const current = await tx.hrmsPayrollRun.findFirst({ where: { id: run.id, workspaceId } });
      if (!current) throw new NotFoundException({ code: 'PAYROLL_RUN_NOT_FOUND', message: 'Payroll run not found.' });
      if (!['DRAFT', 'CALCULATED'].includes(current.status)) {
        throw new ConflictException({
          code: 'INVALID_RUN_TRANSITION',
          message: `Cannot submit payroll run in status ${current.status}.`,
        });
      }
      return tx.hrmsPayrollRun.update({
        where: { id: run.id },
        data: {
          status: 'PENDING_APPROVAL',
          submittedAt: new Date(),
          approvalRequestId,
        },
      });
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
   * For REVERSAL runs, routes strictly through decideRunReversal so independent approval and atomic
   * compensating posting cannot be bypassed.
   */
  async approveRun(actorId: string, workspaceId: string, runId: string, dto?: PayrollRunActionDto) {
    await this.access.assertPayrollAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_PAYROLL_APPROVE],
      { write: true, feature: 'hrms_payroll' },
    );
    const settings = await this.statutory.ensureSettings(workspaceId);
    const preRun = await this.prisma.hrmsPayrollRun.findFirst({ where: { id: runId, workspaceId } });
    if (!preRun) throw new NotFoundException({ code: 'PAYROLL_RUN_NOT_FOUND', message: 'Payroll run not found.' });
    if (preRun.runType === 'REVERSAL') {
      return this.decideRunReversal(actorId, workspaceId, runId, {
        decision: 'APPROVE',
        note: dto?.comment,
        idempotencyKey: dto?.idempotencyKey,
      });
    }
    if (preRun.status === 'APPROVED') return this.serializeRunSummary(preRun);
    if (!['CALCULATED', 'PENDING_APPROVAL'].includes(preRun.status)) {
      throw new ConflictException({ code: 'INVALID_RUN_TRANSITION', message: `Cannot approve payroll run in status ${preRun.status}.` });
    }
    if (settings.requireSeparateApprover) {
      assertPayrollMakerCheckerIndependence({
        actorId,
        initiatorIds: [preRun.preparedById],
        operation: 'approveRun',
      });
    }

    await this.statutory.resolveEffectiveStatutoryRules(workspaceId, preRun.periodEnd, true);

    const { updated, alreadyApproved, auditedInTx } = await this.runInTransaction(async (tx) => {
      await this.acquireRunLock(tx, workspaceId, runId);
      await this.lockAndReassertPayrollPermissionInTx(tx, actorId, workspaceId, [PermissionKey.HRMS_PAYROLL_APPROVE], {
        write: true,
        feature: 'hrms_payroll',
      });
      const run = await tx.hrmsPayrollRun.findFirst({ where: { id: runId, workspaceId } });
      if (!run) throw new NotFoundException({ code: 'PAYROLL_RUN_NOT_FOUND', message: 'Payroll run not found.' });
      if (run.status === 'APPROVED') return { updated: run, alreadyApproved: true, auditedInTx: true };
      if (!['CALCULATED', 'PENDING_APPROVAL'].includes(run.status)) {
        throw new ConflictException({
          code: 'INVALID_RUN_TRANSITION',
          message: `Cannot approve payroll run in status ${run.status}.`,
        });
      }
      if (settings.requireSeparateApprover) {
        assertPayrollMakerCheckerIndependence({
          actorId,
          initiatorIds: [run.preparedById],
          operation: 'approveRun',
        });
      }
      const next = await tx.hrmsPayrollRun.update({
        where: { id: run.id },
        data: {
          status: 'APPROVED',
          approvedById: actorId,
          approvedAt: new Date(),
          notes: dto?.comment ? `${run.notes ? `${run.notes}\n` : ''}Approval note: ${dto.comment}` : run.notes,
        },
      });
      let wroteAudit = false;
      if (typeof (this.audit as any).logInTx === 'function') {
        await this.audit.logInTx(tx, {
          workspaceId,
          actorId,
          category: 'PAYROLL',
          action: 'PAYROLL_RUN_APPROVED',
          resourceType: 'HrmsPayrollRun',
          resourceId: next.id,
          summary: `Approved payroll run ${next.runNumber} (${next.periodKey})`,
        });
        wroteAudit = true;
      }
      return { updated: next, alreadyApproved: false, auditedInTx: wroteAudit };
    });

    if (!alreadyApproved && !auditedInTx) {
      await this.audit.log({
        workspaceId,
        actorId,
        category: 'PAYROLL',
        action: 'PAYROLL_RUN_APPROVED',
        resourceType: 'HrmsPayrollRun',
        resourceId: updated.id,
        summary: `Approved payroll run ${updated.runNumber} (${updated.periodKey})`,
      });
    }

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

    if (run.runType === 'REVERSAL') {
      if (!actorId) {
        throw new ForbiddenException({
          code: 'PAYROLL_ACTOR_REQUIRED',
          message: 'Independent authenticated reviewer is required to decide a payroll reversal.',
        });
      }
      return this.decideRunReversal(actorId, run.workspaceId, run.id, {
        decision: outcome === 'APPROVED' ? 'APPROVE' : 'REJECT',
        note: comment || undefined,
      });
    }

    if (outcome === 'APPROVED') {
      const settings = await this.statutory.ensureSettings(run.workspaceId);
      if (settings.requireSeparateApprover) {
        if (!actorId) {
          throw new ForbiddenException({
            code: 'PAYROLL_ACTOR_REQUIRED',
            message: 'Independent authenticated reviewer is required to approve a payroll run.',
          });
        }
        assertPayrollMakerCheckerIndependence({
          actorId,
          initiatorIds: [run.preparedById],
          operation: 'reconcileApprovalOutcome',
        });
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
    const { updated, alreadyLocked } = await this.runInTransaction(async (tx) => {
      await this.acquireRunLock(tx, workspaceId, runId);
      const run = await tx.hrmsPayrollRun.findFirst({ where: { id: runId, workspaceId } });
      if (!run) throw new NotFoundException({ code: 'PAYROLL_RUN_NOT_FOUND', message: 'Payroll run not found.' });
      if (run.status === 'LOCKED') return { updated: run, alreadyLocked: true };
      if (run.status !== 'APPROVED') {
        throw new ConflictException({ code: 'RUN_NOT_APPROVED', message: 'Payroll run must be APPROVED before locking.' });
      }
      const locked = await tx.hrmsPayrollRun.update({
        where: { id: run.id },
        data: { status: 'LOCKED', lockedById: actorId, lockedAt: new Date() },
      });
      return { updated: locked, alreadyLocked: false };
    });
    if (!alreadyLocked) {
      await this.audit.log({
        workspaceId,
        actorId,
        category: 'PAYROLL',
        action: 'PAYROLL_RUN_LOCKED',
        resourceType: 'HrmsPayrollRun',
        resourceId: updated.id,
        summary: `Locked payroll run ${updated.runNumber} for finalization`,
      });
    }
    return this.serializeRunSummary(updated);
  }

  /**
   * Resolves an existing payslip for the exact `(workspaceId, payrollRunId, employeeId)` issuance or
   * allocates a deterministic, collision-free visible `payslipNumber` without ever reusing an
   * unrelated run's payslip. Uses PostgreSQL SAVEPOINTs so P2002 races remain recoverable inside tx.
   */
  private async allocateAndCreatePayslipInTx(
    tx: Prisma.TransactionClient,
    params: {
      workspaceId: string;
      actorId: string;
      run: {
        id: string;
        runNumber: string;
        runType: string;
        periodKey: string;
        periodStart: Date;
        periodEnd: Date;
        payDate: Date | null;
        currency: string;
      };
      item: any;
      breakdown: Record<string, any>;
      maskedAccount: string | null;
      bankName: string | null;
      workspace: { name: string | null; logoUrl: string | null } | null;
      customBranding: Record<string, any>;
      autoPublish: boolean;
      finalizedAt: Date;
      savepointIndex: number;
    },
  ): Promise<{ id: string; payslipNumber: string; snapshotHash: string; created: boolean }> {
    const { workspaceId, actorId, run, item, breakdown, maskedAccount, bankName, workspace, customBranding, autoPublish, finalizedAt, savepointIndex } =
      params;

    const assertIssuanceMatches = (row: { payrollRunId: string; employeeId: string; runItemId: string }) => {
      if (row.payrollRunId !== run.id || row.employeeId !== item.employeeId || row.runItemId !== item.id) {
        throw new ConflictException({
          code: 'PAYSLIP_ISSUANCE_INCONSISTENCY',
          message: 'Existing payslip issuance conflicts with payroll run item identity. Manual reconciliation is required.',
        });
      }
    };

    const existing = await tx.hrmsPayslip.findFirst({
      where: {
        workspaceId,
        OR: [
          { runItemId: item.id },
          { payrollRunId: run.id, employeeId: item.employeeId },
        ],
      },
      select: { id: true, payslipNumber: true, snapshotHash: true, payrollRunId: true, employeeId: true, runItemId: true },
    });
    if (existing) {
      assertIssuanceMatches(existing);
      return { id: existing.id, payslipNumber: existing.payslipNumber, snapshotHash: existing.snapshotHash, created: false };
    }

    const canSavepoint = typeof (tx as any).$executeRawUnsafe === 'function';

    for (let attempt = 0; attempt < MAX_PAYSLIP_NUMBER_ATTEMPTS; attempt++) {
      const candidateNumber = buildCandidatePayslipNumber({
        runNumber: run.runNumber,
        employeeCode: item.employee.employeeCode,
        runId: run.id,
        attempt,
      });

      const occupied = await tx.hrmsPayslip.findUnique({
        where: { workspaceId_payslipNumber: { workspaceId, payslipNumber: candidateNumber } },
        select: { id: true, payslipNumber: true, snapshotHash: true, payrollRunId: true, employeeId: true, runItemId: true },
      });
      if (occupied) {
        if (occupied.payrollRunId === run.id && occupied.employeeId === item.employeeId && occupied.runItemId === item.id) {
          return { id: occupied.id, payslipNumber: occupied.payslipNumber, snapshotHash: occupied.snapshotHash, created: false };
        }
        // Visible payslipNumber belongs to a different legitimate issuance: NEVER reuse it.
        continue;
      }

      const payslipId = crypto.randomUUID();
      const snapshotPayload = {
        payslipNumber: candidateNumber,
        payrollRunId: run.id,
        runNumber: run.runNumber,
        runType: run.runType,
        periodKey: run.periodKey,
        periodStart: run.periodStart.toISOString(),
        periodEnd: run.periodEnd.toISOString(),
        payDate: run.payDate?.toISOString() || finalizedAt.toISOString(),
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
          bankName,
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

      const spName = `sp_payslip_${savepointIndex}_${attempt}`;
      if (canSavepoint) {
        await (tx as any).$executeRawUnsafe(`SAVEPOINT ${spName}`);
      }
      try {
        const created = await tx.hrmsPayslip.create({
          data: {
            id: payslipId,
            workspaceId,
            payrollRunId: run.id,
            runItemId: item.id,
            employeeId: item.employeeId,
            payslipNumber: candidateNumber,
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
            isPublished: autoPublish,
            publishedAt: autoPublish ? finalizedAt : null,
            publishedById: autoPublish ? actorId : null,
          },
          select: { id: true, payslipNumber: true, snapshotHash: true },
        });
        if (canSavepoint) {
          await (tx as any).$executeRawUnsafe(`RELEASE SAVEPOINT ${spName}`);
        }
        return { id: created.id, payslipNumber: created.payslipNumber, snapshotHash: created.snapshotHash, created: true };
      } catch (err) {
        if (canSavepoint) {
          await (tx as any).$executeRawUnsafe(`ROLLBACK TO SAVEPOINT ${spName}`);
        }
        const kind = classifyPayslipUniqueConstraintError(err);
        if (kind === 'SAME_ISSUANCE') {
          const recovered = await tx.hrmsPayslip.findFirst({
            where: {
              workspaceId,
              OR: [
                { runItemId: item.id },
                { payrollRunId: run.id, employeeId: item.employeeId },
              ],
            },
            select: { id: true, payslipNumber: true, snapshotHash: true, payrollRunId: true, employeeId: true, runItemId: true },
          });
          if (recovered) {
            assertIssuanceMatches(recovered);
            return { id: recovered.id, payslipNumber: recovered.payslipNumber, snapshotHash: recovered.snapshotHash, created: false };
          }
          throw new ConflictException({
            code: 'PAYSLIP_ISSUANCE_CONFLICT',
            message: 'Payslip issuance conflicted with an existing record for this payroll run.',
          });
        }
        if (kind === 'VISIBLE_NUMBER_COLLISION') {
          // Concurrent run claimed this visible number; retry with next deterministic candidate.
          continue;
        }
        throw err;
      }
    }

    throw new ConflictException({
      code: 'PAYSLIP_NUMBER_ALLOCATION_EXHAUSTED',
      message: 'Unable to allocate a unique payslip number for this employee in this payroll run.',
    });
  }

  /**
   * Idempotent finalization: locks all items as immutable, generates AES-256-GCM encrypted & SHA-256 signed payslip snapshots,
   * marks consumed loan repayments DEDUCTED, expense claims REIMBURSED, and arrears/retro adjustments APPLIED atomically in one transaction.
   */
  async finalizeRun(actorId: string, workspaceId: string, runId: string) {
    await this.access.assertPayrollAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_PAYROLL_APPROVE],
      { write: true, feature: 'hrms_payroll' },
    );

    const outcome = await this.runInTransaction(async (tx) => {
      await this.acquireRunLock(tx, workspaceId, runId);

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
            orderBy: { employeeId: 'asc' },
          },
        },
      });
      if (!run) throw new NotFoundException({ code: 'PAYROLL_RUN_NOT_FOUND', message: 'Payroll run not found.' });
      if (run.runType === 'REVERSAL') {
        throw new ConflictException({
          code: 'REVERSAL_RUN_CANNOT_FINALIZE',
          message: 'Reversal runs cannot be finalized directly.',
        });
      }
      if (run.status === 'FINALIZED') {
        return { run, alreadyFinalized: true, auditedInTx: true }; // Strict idempotent replay: zero duplicate writes/events
      }
      if (!['APPROVED', 'LOCKED'].includes(run.status)) {
        throw new ConflictException({
          code: 'INVALID_RUN_TRANSITION',
          message: `Payroll run must be APPROVED or LOCKED before finalization (current: ${run.status}).`,
        });
      }
      if (run.items.length === 0) {
        throw new BadRequestException({
          code: 'EMPTY_PAYROLL_RUN',
          message: 'Cannot finalize an empty payroll run.',
        });
      }

      const hardErrors = run.items.flatMap((it) =>
        (((it.exceptions as Array<{ severity: string; code: string }> | null) || []).filter((e) => e.severity === 'ERROR')),
      );
      if (hardErrors.length > 0) {
        throw new BadRequestException({
          code: 'UNRESOLVED_PAYROLL_ERRORS',
          message: `${hardErrors.length} blocking payroll error(s) must be fixed before finalizing.`,
          errors: hardErrors,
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

      const finalizedAt = new Date();
      const itemHashes: Array<{ itemId: string; employeeId: string; netPay: string; hash: string }> = [];

      for (let idx = 0; idx < run.items.length; idx++) {
        const item = run.items[idx];
        const breakdown = this.openPayrollJson<any>(workspaceId, 'run_item', item.id, item.breakdownEncrypted) || {};
        const bank = this.openBankDetails(workspaceId, item.employeeId, item.employee.bankDetailsEncrypted);
        const maskedAccount = bank?.accountNumber
          ? `••••${String(bank.accountNumber).slice(-4)}`
          : null;

        await tx.hrmsPayrollRunItem.update({
          where: { id: item.id },
          data: { isImmutable: true },
        });

        const issued = await this.allocateAndCreatePayslipInTx(tx, {
          workspaceId,
          actorId,
          run,
          item,
          breakdown,
          maskedAccount,
          bankName: bank?.bankName || null,
          workspace,
          customBranding,
          autoPublish: settings.autoPublishPayslipsOnFinalize,
          finalizedAt,
          savepointIndex: idx,
        });

        // Atomically mark consumed expense claims as REIMBURSED and verify ownership by this run
        const expIds: string[] = Array.from(
          new Set<string>(Array.isArray(breakdown.consumedExpenseClaimIds) ? breakdown.consumedExpenseClaimIds : []),
        );
        if (expIds.length > 0) {
          await tx.hrmsExpenseClaim.updateMany({
            where: { id: { in: expIds }, workspaceId, status: 'APPROVED', payrollRunId: null },
            data: { status: 'REIMBURSED', payrollRunId: run.id, reimbursedAt: finalizedAt },
          });
          if (typeof tx.hrmsExpenseClaim?.count === 'function') {
            const ownedCount = await tx.hrmsExpenseClaim.count({
              where: { id: { in: expIds }, workspaceId, status: 'REIMBURSED', payrollRunId: run.id },
            });
            if (ownedCount !== expIds.length) {
              throw new ConflictException({
                code: 'PAYROLL_FINANCIAL_ITEMS_ALREADY_CONSUMED',
                message:
                  'One or more expense claims in this payroll run were already settled by another run. Recalculate this run before finalizing.',
              });
            }
          }
        }

        // Atomically mark consumed arrears as APPLIED and verify ownership by this run
        const arrIds: string[] = Array.from(
          new Set<string>(Array.isArray(breakdown.consumedArrearIds) ? breakdown.consumedArrearIds : []),
        );
        if (arrIds.length > 0) {
          await tx.hrmsPayrollArrear.updateMany({
            where: { id: { in: arrIds }, workspaceId, status: 'PENDING_PAYOUT', appliedPayrollRunId: null },
            data: { status: 'APPLIED', appliedPayrollRunId: run.id },
          });
          if (typeof tx.hrmsPayrollArrear?.count === 'function') {
            const ownedCount = await tx.hrmsPayrollArrear.count({
              where: { id: { in: arrIds }, workspaceId, status: 'APPLIED', appliedPayrollRunId: run.id },
            });
            if (ownedCount !== arrIds.length) {
              throw new ConflictException({
                code: 'PAYROLL_FINANCIAL_ITEMS_ALREADY_CONSUMED',
                message:
                  'One or more salary arrears in this payroll run were already applied by another run. Recalculate this run before finalizing.',
              });
            }
          }
        }

        // Atomically mark consumed retro payroll adjustments as APPLIED and verify ownership by this run
        const retroIds: string[] = Array.from(
          new Set<string>(Array.isArray(breakdown.consumedRetroAdjustmentIds) ? breakdown.consumedRetroAdjustmentIds : []),
        );
        if (retroIds.length > 0) {
          await tx.hrmsPayrollRetroAdjustment.updateMany({
            where: { id: { in: retroIds }, workspaceId, status: 'APPROVED', appliedRunId: null },
            data: { status: 'APPLIED', appliedRunId: run.id },
          });
          if (typeof tx.hrmsPayrollRetroAdjustment?.count === 'function') {
            const ownedCount = await tx.hrmsPayrollRetroAdjustment.count({
              where: { id: { in: retroIds }, workspaceId, status: 'APPLIED', appliedRunId: run.id },
            });
            if (ownedCount !== retroIds.length) {
              throw new ConflictException({
                code: 'PAYROLL_FINANCIAL_ITEMS_ALREADY_CONSUMED',
                message:
                  'One or more retro adjustments in this payroll run were already applied by another run. Recalculate this run before finalizing.',
              });
            }
          }
        }

        // Atomically claim consumed loan repayments & decrement locked loan balances without double-deduction
        const repIds: string[] = Array.from(
          new Set<string>(Array.isArray(breakdown.consumedLoanRepaymentIds) ? breakdown.consumedLoanRepaymentIds : []),
        ).sort();
        if (repIds.length > 0) {
          const reps = await tx.hrmsLoanRepayment.findMany({
            where: { id: { in: repIds }, workspaceId },
            orderBy: { id: 'asc' },
          });
          const repById = new Map(reps.map((r) => [r.id, r]));
          for (const repId of repIds) {
            const rep = repById.get(repId);
            if (!rep) {
              throw new ConflictException({
                code: 'PAYROLL_FINANCIAL_ITEMS_ALREADY_CONSUMED',
                message: 'A scheduled loan repayment referenced by this run no longer exists. Recalculate before finalizing.',
              });
            }
            // Already claimed by this exact run (idempotent recovery)
            if (rep.status === 'DEDUCTED' && rep.payrollRunId === run.id) {
              continue;
            }
            const claimed = await tx.hrmsLoanRepayment.updateMany({
              where: { id: rep.id, workspaceId, status: 'SCHEDULED', payrollRunId: null },
              data: {
                status: 'DEDUCTED',
                deductedAmount: rep.scheduledAmount,
                payrollRunId: run.id,
                deductedAt: finalizedAt,
              },
            });
            if (claimed.count !== 1) {
              throw new ConflictException({
                code: 'PAYROLL_FINANCIAL_ITEMS_ALREADY_CONSUMED',
                message:
                  'One or more loan repayments in this payroll run were already settled by another run. Recalculate this run before finalizing.',
              });
            }
            await this.acquireLoanLock(tx, workspaceId, rep.loanId);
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

        itemHashes.push({ itemId: item.id, employeeId: item.employeeId, netPay: toMoneyString(item.netPay), hash: issued.snapshotHash });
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
            payrollLockedAt: finalizedAt,
          },
        });
      }

      const runHash = computeSnapshotHash({ runId: run.id, runNumber: run.runNumber, periodKey: run.periodKey, itemHashes });

      const updatedRun = await tx.hrmsPayrollRun.update({
        where: { id: run.id },
        data: {
          status: 'FINALIZED',
          lockedById: run.lockedById || actorId,
          lockedAt: run.lockedAt || finalizedAt,
          finalizedById: actorId,
          finalizedAt,
          snapshotHash: runHash,
        },
      });

      const auditInput = {
        workspaceId,
        actorId,
        category: 'PAYROLL' as const,
        action: 'PAYROLL_RUN_FINALIZED',
        resourceType: 'HrmsPayrollRun',
        resourceId: updatedRun.id,
        summary: `Finalized immutable payroll run ${updatedRun.runNumber} (${updatedRun.employeeCount} employees, hash=${updatedRun.snapshotHash?.slice(0, 12)})`,
      };

      let auditedInTx = false;
      if (typeof (this.audit as any)?.logInTx === 'function' && typeof (tx as any).hrmsAuditLog?.create === 'function') {
        await this.audit.logInTx(tx, auditInput);
        auditedInTx = true;
      }

      if (this.outbox && typeof (tx as any).outboxEvent?.create === 'function') {
        await this.outbox.recordEvent(
          {
            eventId: this.deterministicFinalizedEventId(workspaceId, updatedRun.id),
            eventType: 'hrms.payroll.finalized',
            workspaceId,
            actorId,
            resourceType: 'hrms_payroll_run',
            resourceId: updatedRun.id,
            data: {
              runId: updatedRun.id,
              runNumber: updatedRun.runNumber,
              periodKey: updatedRun.periodKey,
              runType: updatedRun.runType,
              employeeCount: updatedRun.employeeCount,
              totalNetPay: toMoneyString(updatedRun.totalNetPay),
              snapshotHash: updatedRun.snapshotHash,
            },
          },
          tx,
        );
      }

      return { run: updatedRun, alreadyFinalized: false, auditedInTx };
    });

    if (!outcome.alreadyFinalized) {
      const auditInput = {
        workspaceId,
        actorId,
        category: 'PAYROLL' as const,
        action: 'PAYROLL_RUN_FINALIZED',
        resourceType: 'HrmsPayrollRun',
        resourceId: outcome.run.id,
        summary: `Finalized immutable payroll run ${outcome.run.runNumber} (${outcome.run.employeeCount} employees, hash=${outcome.run.snapshotHash?.slice(0, 12)})`,
      };
      if (outcome.auditedInTx && typeof (this.audit as any)?.logSecondary === 'function') {
        await this.audit.logSecondary(auditInput);
      } else if (!outcome.auditedInTx) {
        await this.audit.log(auditInput);
      }
    }

    return this.serializeRunSummary(outcome.run);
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
    const auth = await this.access.assertPayrollAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_PAYROLL_VIEW, PermissionKey.HRMS_PAYROLL_PREPARE, PermissionKey.HRMS_PAYROLL_APPROVE],
      { feature: 'hrms_payroll' },
    );
    const visibleSet = await this.resolveScopedEmployeeSet(actorId, workspaceId, auth.scope);
    if (visibleSet && visibleSet.size === 0) return [];
    const rows = await this.prisma.hrmsPayrollRetroAdjustment.findMany({
      where: {
        workspaceId,
        ...(visibleSet ? { employeeId: { in: Array.from(visibleSet) } } : {}),
        ...(status && status !== 'ALL' ? { status: status.toUpperCase() } : {}),
      },
      include: {
        employee: {
          select: { id: true, userId: true, employeeCode: true, fullName: true, department: { select: { name: true } } },
        },
      },
      orderBy: { createdAt: 'desc' },
    });
    return rows.map((row) => ({
      ...row,
      reviewPayloadHash: computeRetroReviewPayloadHash(row),
    }));
  }

  /**
   * Submits a new retro payroll adjustment strictly in PENDING_REVIEW state without posting
   * any financial effect until an independent authorized checker approves it (PHX-025).
   */
  async createRetroAdjustment(actorId: string, workspaceId: string, dto: CreateRetroAdjustmentDto) {
    const auth = await this.access.assertPayrollAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_PAYROLL_PREPARE],
      { write: true, feature: 'hrms_payroll' },
    );

    const cleanReason = (dto.reason || '').trim();
    if (cleanReason.length < 3) {
      throw new BadRequestException({ code: 'RETRO_REASON_REQUIRED', message: 'A clear reason (at least 3 characters) is required.' });
    }
    this.parsePeriodRange(dto.sourcePeriodKey);
    this.parsePeriodRange(dto.targetPeriodKey);

    const deltaPayableDays = D(dto.deltaPayableDays ?? 0).toDecimalPlaces(4);
    const deltaLopDays = D(dto.deltaLopDays ?? 0).toDecimalPlaces(4);
    const deltaOvertimeHours = D(dto.deltaOvertimeHours ?? 0).toDecimalPlaces(2);
    const deltaAmount = D(dto.deltaAmount ?? 0).toDecimalPlaces(2);

    if (
      deltaPayableDays.isZero() &&
      deltaLopDays.isZero() &&
      deltaOvertimeHours.isZero() &&
      deltaAmount.isZero()
    ) {
      throw new BadRequestException({
        code: 'RETRO_ZERO_DELTA',
        message: 'A retro adjustment must specify a non-zero monetary, payable-day, LOP, or overtime delta.',
      });
    }

    const employee = await this.prisma.employee.findFirst({
      where: { id: dto.employeeId, workspaceId, deletedAt: null },
      select: { id: true, userId: true, employeeCode: true, fullName: true },
    });
    if (!employee) {
      throw new NotFoundException({ code: 'EMPLOYEE_NOT_FOUND', message: 'Employee not found in this workspace.' });
    }
    const visibleSet = await this.resolveScopedEmployeeSet(actorId, workspaceId, auth.scope);
    if (visibleSet && !visibleSet.has(employee.id)) {
      throw new ForbiddenException({
        code: 'EMPLOYEE_SCOPE_FORBIDDEN',
        message: 'This employee is outside your authorized payroll scope.',
      });
    }

    if (dto.sourceRunId) {
      const sourceRun = await this.prisma.hrmsPayrollRun.findFirst({
        where: { id: dto.sourceRunId, workspaceId },
        select: { id: true, status: true, runType: true },
      });
      if (!sourceRun) {
        throw new NotFoundException({ code: 'SOURCE_PAYROLL_RUN_NOT_FOUND', message: 'Source payroll run not found.' });
      }
      if (sourceRun.runType === 'REVERSAL') {
        throw new ConflictException({
          code: 'INVALID_SOURCE_PAYROLL_RUN',
          message: 'Cannot create a retro adjustment referencing a reversal run.',
        });
      }
      if (!['FINALIZED', 'REVERSED'].includes(sourceRun.status)) {
        throw new ConflictException({
          code: 'SOURCE_RUN_NOT_FINALIZED',
          message: 'Retro adjustments can only reference a finalized payroll run.',
        });
      }
    }

    const created = await this.runInTransaction(async (tx) => {
      if (dto.idempotencyKey) {
        const existing = await tx.hrmsPayrollRetroAdjustment.findUnique({
          where: { workspaceId_idempotencyKey: { workspaceId, idempotencyKey: dto.idempotencyKey } },
        });
        if (existing) {
          const samePayload =
            existing.employeeId === employee.id &&
            existing.targetPeriodKey === dto.targetPeriodKey &&
            (existing.sourcePeriodKey || null) === dto.sourcePeriodKey &&
            D(existing.deltaAmount).toDecimalPlaces(2).equals(deltaAmount) &&
            D(existing.deltaPayableDays).toDecimalPlaces(4).equals(deltaPayableDays) &&
            D(existing.deltaOvertimeHours).toDecimalPlaces(2).equals(deltaOvertimeHours);
          if (!samePayload) {
            throw new ConflictException({
              code: 'IDEMPOTENCY_KEY_CONFLICT',
              message: 'This idempotencyKey was already used for a different retro adjustment payload.',
            });
          }
          return existing;
        }
      }

      const row = await tx.hrmsPayrollRetroAdjustment.create({
        data: {
          workspaceId,
          employeeId: employee.id,
          sourceRunId: dto.sourceRunId || null,
          sourcePeriodKey: dto.sourcePeriodKey,
          targetPeriodKey: dto.targetPeriodKey,
          idempotencyKey: dto.idempotencyKey || null,
          deltaCategory: dto.deltaCategory || 'MANUAL_CORRECTION',
          deltaPayableDays,
          deltaLopDays,
          deltaOvertimeHours,
          deltaAmount,
          reason: cleanReason,
          status: 'PENDING_REVIEW',
          createdById: actorId,
          approvedById: null,
          approvedAt: null,
        },
        include: {
          employee: { select: { id: true, userId: true, employeeCode: true, fullName: true } },
        },
      });

      await this.audit.logInTx(tx, {
        workspaceId,
        actorId,
        category: 'PAYROLL',
        action: 'RETRO_ADJUSTMENT_SUBMITTED',
        resourceType: 'HrmsPayrollRetroAdjustment',
        resourceId: row.id,
        summary: `Submitted pending retro adjustment (${toMoneyString(deltaAmount)} amt, ${deltaPayableDays.toString()}d, ${deltaOvertimeHours.toString()}h OT) for ${employee.employeeCode} -> ${dto.targetPeriodKey}`,
      });
      await this.recordOutboxInTx(tx, {
        eventId: deterministicPayrollEventId('hrms.payroll.retro_submitted', workspaceId, row.id),
        workspaceId,
        eventType: 'hrms.payroll.retro_submitted',
        aggregateType: 'hrms_payroll_retro_adjustment',
        aggregateId: row.id,
        actorId,
        data: {
          status: row.status,
          employeeId: row.employeeId,
          targetPeriodKey: row.targetPeriodKey,
          deltaAmount: toMoneyString(row.deltaAmount),
        },
      });

      return row;
    });

    return {
      ...created,
      reviewPayloadHash: computeRetroReviewPayloadHash(created),
    };
  }

  /**
   * Edits a pending retro adjustment strictly before any terminal decision.
   * Refuses modifications once approved, rejected, applied, cancelled, or reversed (RETRO-08 / CT-06).
   */
  async updatePendingRetroAdjustment(
    actorId: string,
    workspaceId: string,
    adjustmentId: string,
    dto: UpdatePendingRetroAdjustmentDto,
  ) {
    const auth = await this.access.assertPayrollAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_PAYROLL_PREPARE],
      { write: true, feature: 'hrms_payroll' },
    );

    const updated = await this.runInTransaction(async (tx) => {
      await this.acquireRetroLock(tx, workspaceId, adjustmentId);
      const current = await tx.hrmsPayrollRetroAdjustment.findFirst({
        where: { id: adjustmentId, workspaceId },
      });
      if (!current) {
        throw new NotFoundException({ code: 'RETRO_ADJUSTMENT_NOT_FOUND', message: 'Retro adjustment not found.' });
      }
      if (current.status !== 'PENDING_REVIEW') {
        throw new ConflictException({
          code: 'RETRO_ADJUSTMENT_IMMUTABLE',
          message: `Cannot modify retro adjustment in status ${current.status}.`,
        });
      }
      if (current.reversalOfId) {
        throw new ConflictException({
          code: 'RETRO_REVERSAL_IMMUTABLE',
          message: 'Reversal request amounts are derived from the source adjustment and cannot be edited.',
        });
      }
      const visibleSet = await this.resolveScopedEmployeeSet(actorId, workspaceId, auth.scope);
      if (visibleSet && !visibleSet.has(current.employeeId)) {
        throw new ForbiddenException({
          code: 'EMPLOYEE_SCOPE_FORBIDDEN',
          message: 'This employee is outside your authorized payroll scope.',
        });
      }

      const nextPayable =
        dto.deltaPayableDays !== undefined ? D(dto.deltaPayableDays).toDecimalPlaces(4) : D(current.deltaPayableDays);
      const nextLop = dto.deltaLopDays !== undefined ? D(dto.deltaLopDays).toDecimalPlaces(4) : D(current.deltaLopDays);
      const nextOt =
        dto.deltaOvertimeHours !== undefined ? D(dto.deltaOvertimeHours).toDecimalPlaces(2) : D(current.deltaOvertimeHours);
      const nextAmt = dto.deltaAmount !== undefined ? D(dto.deltaAmount).toDecimalPlaces(2) : D(current.deltaAmount);
      const nextReason = dto.reason !== undefined ? dto.reason.trim() : current.reason;
      if (nextReason.length < 3) {
        throw new BadRequestException({ code: 'RETRO_REASON_REQUIRED', message: 'Reason must be at least 3 characters.' });
      }
      if (nextPayable.isZero() && nextLop.isZero() && nextOt.isZero() && nextAmt.isZero()) {
        throw new BadRequestException({ code: 'RETRO_ZERO_DELTA', message: 'Retro adjustment delta cannot be all zero.' });
      }

      const saved = await tx.hrmsPayrollRetroAdjustment.update({
        where: { id: current.id },
        data: {
          deltaPayableDays: nextPayable,
          deltaLopDays: nextLop,
          deltaOvertimeHours: nextOt,
          deltaAmount: nextAmt,
          reason: nextReason,
          createdById: actorId,
        },
      });

      await this.audit.logInTx(tx, {
        workspaceId,
        actorId,
        category: 'PAYROLL',
        action: 'RETRO_ADJUSTMENT_UPDATED',
        resourceType: 'HrmsPayrollRetroAdjustment',
        resourceId: saved.id,
        summary: `Updated pending retro adjustment ${saved.id} (amount=${toMoneyString(nextAmt)}, days=${nextPayable.toString()})`,
      });
      return saved;
    });

    return {
      ...updated,
      reviewPayloadHash: computeRetroReviewPayloadHash(updated),
    };
  }

  /**
   * Cancels/withdraws a pending retro adjustment or pending retro reversal request before decision (CT-07).
   */
  async cancelPendingRetroAdjustment(actorId: string, workspaceId: string, adjustmentId: string, reason?: string) {
    const auth = await this.access.assertPayrollAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_PAYROLL_PREPARE, PermissionKey.HRMS_PAYROLL_APPROVE],
      { write: true, feature: 'hrms_payroll' },
    );

    return this.runInTransaction(async (tx) => {
      await this.acquireRetroLock(tx, workspaceId, adjustmentId);
      const current = await tx.hrmsPayrollRetroAdjustment.findFirst({
        where: { id: adjustmentId, workspaceId },
      });
      if (!current) {
        throw new NotFoundException({ code: 'RETRO_ADJUSTMENT_NOT_FOUND', message: 'Retro adjustment not found.' });
      }
      const visibleSet = await this.resolveScopedEmployeeSet(actorId, workspaceId, auth.scope);
      if (visibleSet && !visibleSet.has(current.employeeId)) {
        throw new ForbiddenException({
          code: 'EMPLOYEE_SCOPE_FORBIDDEN',
          message: 'This employee is outside your authorized payroll scope.',
        });
      }
      if (current.status === 'CANCELLED') return current;
      if (current.status !== 'PENDING_REVIEW') {
        throw new ConflictException({
          code: 'RETRO_ALREADY_DECIDED',
          message: `Cannot cancel retro adjustment because it is already ${current.status}.`,
        });
      }
      const claim = await tx.hrmsPayrollRetroAdjustment.updateMany({
        where: { id: current.id, workspaceId, status: 'PENDING_REVIEW' },
        data: {
          status: 'CANCELLED',
          reason: reason?.trim() ? `${current.reason} | Cancelled: ${reason.trim()}` : current.reason,
        },
      });
      if (claim.count !== 1) {
        throw new ConflictException({
          code: 'RETRO_ALREADY_DECIDED',
          message: 'Retro adjustment state changed concurrently.',
        });
      }
      const cancelled = await tx.hrmsPayrollRetroAdjustment.findUniqueOrThrow({ where: { id: current.id } });
      await this.audit.logInTx(tx, {
        workspaceId,
        actorId,
        category: 'PAYROLL',
        action: 'RETRO_ADJUSTMENT_CANCELLED',
        resourceType: 'HrmsPayrollRetroAdjustment',
        resourceId: cancelled.id,
        summary: `Cancelled pending retro adjustment ${cancelled.id}${reason?.trim() ? `: ${reason.trim()}` : ''}`,
      });
      return cancelled;
    });
  }

  /**
   * Independently approves or rejects a pending retro payroll adjustment OR pending retro reversal request.
   * Enforces dedicated HRMS_PAYROLL_APPROVE permission, person-level maker-checker SoD (no role-switch or
   * implicit owner bypass), affected-employee conflict-of-interest prohibition, employee scope, live
   * authority locking, reviewed-payload binding, and atomic transactional state + audit + outbox writes (PHX-025).
   */
  async decideRetroAdjustment(
    actorId: string,
    workspaceId: string,
    adjustmentId: string,
    decision: 'APPROVE' | 'REJECT',
    note?: string,
    options?: Pick<
      DecideRetroAdjustmentDto,
      'expectedDeltaAmount' | 'expectedDeltaPayableDays' | 'expectedReviewHash' | 'idempotencyKey'
    >,
  ) {
    if (decision !== 'APPROVE' && decision !== 'REJECT') {
      throw new BadRequestException({
        code: 'INVALID_DECISION',
        message: 'Decision must be either APPROVE or REJECT.',
      });
    }

    await this.access.assertPayrollAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_PAYROLL_APPROVE],
      { write: true, feature: 'hrms_payroll' },
    );

    const preAdj = await this.prisma.hrmsPayrollRetroAdjustment.findFirst({
      where: { id: adjustmentId, workspaceId },
      select: { id: true, reversalOfId: true },
    });
    if (!preAdj) {
      throw new NotFoundException({ code: 'RETRO_ADJUSTMENT_NOT_FOUND', message: 'Retro adjustment not found.' });
    }

    const result = await this.runInTransaction(async (tx) => {
      await this.acquireSortedRetroLocks(
        tx,
        workspaceId,
        preAdj.reversalOfId ? [preAdj.id, preAdj.reversalOfId] : [preAdj.id],
      );

      // Re-verify live membership, active status, and HRMS_PAYROLL_APPROVE permission under DB locks (CT-09)
      const liveAuth = await this.lockAndReassertPayrollPermissionInTx(
        tx,
        actorId,
        workspaceId,
        [PermissionKey.HRMS_PAYROLL_APPROVE],
        { write: true, feature: 'hrms_payroll' },
      );

      const adj = await tx.hrmsPayrollRetroAdjustment.findFirst({
        where: { id: adjustmentId, workspaceId },
        include: {
          employee: { select: { id: true, userId: true, employeeCode: true, fullName: true } },
        },
      });
      if (!adj) {
        throw new NotFoundException({ code: 'RETRO_ADJUSTMENT_NOT_FOUND', message: 'Retro adjustment not found.' });
      }

      // Enforce reviewer employee scope strictly (SEC-03)
      const visibleSet = await this.resolveScopedEmployeeSet(actorId, workspaceId, liveAuth.scope);
      if (visibleSet && !visibleSet.has(adj.employeeId)) {
        throw new ForbiddenException({
          code: 'EMPLOYEE_SCOPE_FORBIDDEN',
          message: 'This employee is outside your authorized payroll approval scope.',
        });
      }

      // Enforce person-level separation of duties & affected-employee conflict of interest (PHX-025)
      assertPayrollMakerCheckerIndependence({
        actorId,
        initiatorIds: [adj.createdById],
        affectedEmployeeUserIds: [adj.employee?.userId],
        operation: adj.reversalOfId ? 'decideRetroReversal' : 'decideRetroAdjustment',
      });

      // Terminal state protection & safe idempotent replay (RETRO-04, RETRO-05, CT-01, CT-02, CT-08)
      const isAlreadyApproved = adj.status === 'APPROVED' || (Boolean(adj.reversalOfId) && adj.status === 'APPLIED');
      if (isAlreadyApproved) {
        if (decision === 'APPROVE') {
          return adj;
        }
        throw new ConflictException({
          code: 'RETRO_ALREADY_DECIDED',
          message: 'This retro adjustment has already been approved and cannot be rejected.',
        });
      }
      if (adj.status === 'REJECTED') {
        if (decision === 'REJECT') {
          return adj;
        }
        throw new ConflictException({
          code: 'RETRO_ALREADY_DECIDED',
          message: 'This retro adjustment has already been rejected and cannot be approved. Submit a new request instead.',
        });
      }
      if (adj.status !== 'PENDING_REVIEW') {
        throw new ConflictException({
          code: 'RETRO_INVALID_STATE',
          message: `Cannot decide retro adjustment in status ${adj.status}.`,
        });
      }

      // Bind checker decision to reviewed financial payload (RETRO-08, CT-06)
      assertRetroReviewPayloadMatches(adj, options);

      const now = new Date();
      const nextReason = note?.trim() ? `${adj.reason} | Review: ${note.trim()}` : adj.reason;

      // Branch 1: Pending retro reversal request (linked to an APPROVED or APPLIED original adjustment)
      if (adj.reversalOfId) {
        if (decision === 'REJECT') {
          const claim = await tx.hrmsPayrollRetroAdjustment.updateMany({
            where: { id: adj.id, workspaceId, status: 'PENDING_REVIEW' },
            data: {
              status: 'REJECTED',
              approvedById: actorId,
              approvedAt: now,
              reason: nextReason,
            },
          });
          if (claim.count !== 1) {
            throw new ConflictException({ code: 'RETRO_ALREADY_DECIDED', message: 'Retro reversal was decided concurrently.' });
          }
          const rejectedRev = await tx.hrmsPayrollRetroAdjustment.findUniqueOrThrow({ where: { id: adj.id } });
          await this.audit.logInTx(tx, {
            workspaceId,
            actorId,
            category: 'PAYROLL',
            action: 'RETRO_ADJUSTMENT_REVERSAL_REJECTED',
            resourceType: 'HrmsPayrollRetroAdjustment',
            resourceId: adj.id,
            summary: `Rejected retro reversal request ${adj.id} targeting ${adj.reversalOfId}${note?.trim() ? `: ${note.trim()}` : ''}`,
          });
          await this.recordOutboxInTx(tx, {
            eventId: deterministicPayrollEventId('hrms.payroll.retro_decided', workspaceId, adj.id),
            workspaceId,
            eventType: 'hrms.payroll.retro_decided',
            aggregateType: 'hrms_payroll_retro_adjustment',
            aggregateId: adj.id,
            actorId,
            data: {
              decision: 'REJECT',
              status: rejectedRev.status,
              reversalOfId: adj.reversalOfId,
              employeeId: adj.employeeId,
              targetPeriodKey: adj.targetPeriodKey,
            },
          });
          return rejectedRev;
        }

        // Approve retro reversal atomically: prevent duplicate source reversal (REV-08 / CT-04)
        const origAdj = await tx.hrmsPayrollRetroAdjustment.findFirst({
          where: { id: adj.reversalOfId, workspaceId },
        });
        if (!origAdj) {
          throw new NotFoundException({
            code: 'SOURCE_RETRO_ADJUSTMENT_NOT_FOUND',
            message: 'Original retro adjustment targeted by this reversal was not found.',
          });
        }
        if (!['APPROVED', 'APPLIED'].includes(origAdj.status) || origAdj.reversedAt) {
          throw new ConflictException({
            code: 'RETRO_ALREADY_REVERSED',
            message: 'Original retro adjustment has already been reversed or is no longer eligible for reversal.',
          });
        }

        const origClaim = await tx.hrmsPayrollRetroAdjustment.updateMany({
          where: {
            id: origAdj.id,
            workspaceId,
            status: origAdj.status,
            reversedAt: null,
          },
          data: {
            status: 'REVERSED',
            reversedAt: now,
            reversedById: actorId,
            reversalReason: adj.reason,
          },
        });
        if (origClaim.count !== 1) {
          throw new ConflictException({
            code: 'RETRO_ALREADY_REVERSED',
            message: 'Original retro adjustment was reversed concurrently by another approved request.',
          });
        }

        // If original was APPLIED in a finalized run, the negative counter-entry becomes APPROVED
        // for compensating recovery in the target period. If original was only APPROVED (never applied),
        // marking original REVERSED cancels it directly and marks the reversal request APPLIED (settled)
        // so future payroll calculation does not double-subtract an amount that was never paid.
        const counterTargetStatus = origAdj.status === 'APPLIED' ? 'APPROVED' : 'APPLIED';
        const revClaim = await tx.hrmsPayrollRetroAdjustment.updateMany({
          where: { id: adj.id, workspaceId, status: 'PENDING_REVIEW' },
          data: {
            status: counterTargetStatus,
            approvedById: actorId,
            approvedAt: now,
            reason: nextReason,
          },
        });
        if (revClaim.count !== 1) {
          throw new ConflictException({
            code: 'RETRO_ALREADY_DECIDED',
            message: 'Retro reversal request was decided concurrently.',
          });
        }

        const approvedRev = await tx.hrmsPayrollRetroAdjustment.findUniqueOrThrow({ where: { id: adj.id } });
        await this.audit.logInTx(tx, {
          workspaceId,
          actorId,
          category: 'PAYROLL',
          action: 'RETRO_ADJUSTMENT_REVERSAL_APPROVED',
          resourceType: 'HrmsPayrollRetroAdjustment',
          resourceId: adj.id,
          summary: `Approved retro reversal ${adj.id} for original ${origAdj.id} (source was ${origAdj.status}; counter status=${counterTargetStatus})`,
        });
        await this.recordOutboxInTx(tx, {
          eventId: deterministicPayrollEventId('hrms.payroll.retro_decided', workspaceId, adj.id),
          workspaceId,
          eventType: 'hrms.payroll.retro_decided',
          aggregateType: 'hrms_payroll_retro_adjustment',
          aggregateId: adj.id,
          actorId,
          data: {
            decision: 'APPROVE',
            status: approvedRev.status,
            reversalOfId: origAdj.id,
            originalPreviousStatus: origAdj.status,
            employeeId: adj.employeeId,
            targetPeriodKey: adj.targetPeriodKey,
            deltaAmount: toMoneyString(adj.deltaAmount),
          },
        });
        return approvedRev;
      }

      // Branch 2: Standard pending retro adjustment decision
      const targetStatus = decision === 'APPROVE' ? 'APPROVED' : 'REJECTED';
      const claim = await tx.hrmsPayrollRetroAdjustment.updateMany({
        where: { id: adj.id, workspaceId, status: 'PENDING_REVIEW' },
        data: {
          status: targetStatus,
          approvedById: actorId,
          approvedAt: now,
          reason: nextReason,
        },
      });
      if (claim.count !== 1) {
        throw new ConflictException({
          code: 'RETRO_ALREADY_DECIDED',
          message: 'Retro adjustment was decided concurrently.',
        });
      }

      const updated = await tx.hrmsPayrollRetroAdjustment.findUniqueOrThrow({ where: { id: adj.id } });
      await this.audit.logInTx(tx, {
        workspaceId,
        actorId,
        category: 'PAYROLL',
        action: decision === 'APPROVE' ? 'RETRO_ADJUSTMENT_APPROVED' : 'RETRO_ADJUSTMENT_REJECTED',
        resourceType: 'HrmsPayrollRetroAdjustment',
        resourceId: adj.id,
        summary: `${decision === 'APPROVE' ? 'Approved' : 'Rejected'} retro adjustment (${toMoneyString(adj.deltaAmount)} amt, ${adj.deltaPayableDays} days, ${adj.deltaOvertimeHours} OT hrs) for ${adj.targetPeriodKey}`,
      });
      await this.recordOutboxInTx(tx, {
        eventId: deterministicPayrollEventId('hrms.payroll.retro_decided', workspaceId, adj.id),
        workspaceId,
        eventType: 'hrms.payroll.retro_decided',
        aggregateType: 'hrms_payroll_retro_adjustment',
        aggregateId: adj.id,
        actorId,
        data: {
          decision,
          status: updated.status,
          employeeId: adj.employeeId,
          targetPeriodKey: adj.targetPeriodKey,
          deltaAmount: toMoneyString(adj.deltaAmount),
        },
      });
      return updated;
    });

    return {
      ...result,
      reviewPayloadHash: computeRetroReviewPayloadHash(result),
    };
  }

  async previewRetroAdjustmentValuation(actorId: string, workspaceId: string, adjustmentId: string) {
    const auth = await this.access.assertPayrollAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_PAYROLL_VIEW, PermissionKey.HRMS_PAYROLL_PREPARE, PermissionKey.HRMS_PAYROLL_APPROVE],
      { feature: 'hrms_payroll' },
    );
    const [adj, settings] = await Promise.all([
      this.prisma.hrmsPayrollRetroAdjustment.findFirst({
        where: { id: adjustmentId, workspaceId },
        include: { employee: { select: { id: true, userId: true, employeeCode: true, fullName: true } } },
      }),
      this.statutory.ensureSettings(workspaceId),
    ]);
    if (!adj) throw new NotFoundException({ code: 'RETRO_ADJUSTMENT_NOT_FOUND', message: 'Retro adjustment not found.' });
    const visibleSet = await this.resolveScopedEmployeeSet(actorId, workspaceId, auth.scope);
    if (visibleSet && !visibleSet.has(adj.employeeId)) {
      throw new ForbiddenException({
        code: 'EMPLOYEE_SCOPE_FORBIDDEN',
        message: 'This retro adjustment is outside your authorized payroll scope.',
      });
    }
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
    const explicit = !D(adj.deltaAmount || 0).isZero() ? D(adj.deltaAmount) : dayVal.plus(otVal);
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
      reviewPayloadHash: computeRetroReviewPayloadHash(adj),
    };
  }

  /**
   * Initiates a PENDING_REVIEW reversal request for an APPROVED or APPLIED retro adjustment.
   * Does NOT mutate the original adjustment or auto-approve the compensating counter-entry;
   * an independent checker with HRMS_PAYROLL_APPROVE must approve via decideRetroAdjustment (PHX-025).
   */
  async reverseRetroAdjustment(
    actorId: string,
    workspaceId: string,
    adjustmentId: string,
    reason: string,
    idempotencyKey?: string,
  ) {
    const auth = await this.access.assertPayrollAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_PAYROLL_APPROVE, PermissionKey.HRMS_PAYROLL_PREPARE],
      { write: true, feature: 'hrms_payroll' },
    );
    const cleanReason = (reason || '').trim();
    if (cleanReason.length < 3) {
      throw new BadRequestException({ code: 'REVERSAL_REASON_REQUIRED', message: 'Reversal reason is required.' });
    }

    const res = await this.runInTransaction(async (tx) => {
      await this.acquireRetroLock(tx, workspaceId, adjustmentId);

      const adj = await tx.hrmsPayrollRetroAdjustment.findFirst({
        where: { id: adjustmentId, workspaceId },
      });
      if (!adj) {
        throw new NotFoundException({ code: 'RETRO_ADJUSTMENT_NOT_FOUND', message: 'Retro adjustment not found.' });
      }
      const visibleSet = await this.resolveScopedEmployeeSet(actorId, workspaceId, auth.scope);
      if (visibleSet && !visibleSet.has(adj.employeeId)) {
        throw new ForbiddenException({
          code: 'EMPLOYEE_SCOPE_FORBIDDEN',
          message: 'This employee is outside your authorized payroll scope.',
        });
      }
      if (adj.reversalOfId || adj.deltaCategory === 'REVERSAL') {
        throw new ConflictException({
          code: 'RETRO_REVERSAL_CANNOT_REVERSE',
          message: 'A retro reversal entry cannot itself be reversed.',
        });
      }
      if (adj.status === 'REVERSED' || adj.reversedAt) {
        throw new ConflictException({ code: 'RETRO_ALREADY_REVERSED', message: 'Retro adjustment is already reversed.' });
      }
      if (!['APPROVED', 'APPLIED'].includes(adj.status)) {
        throw new ConflictException({
          code: 'ONLY_POSTED_OR_APPROVED_RETRO_CAN_REVERSE',
          message: `Only APPROVED or APPLIED retro adjustments can be reversed (current status: ${adj.status}).`,
        });
      }

      if (idempotencyKey) {
        const existingByKey = await tx.hrmsPayrollRetroAdjustment.findUnique({
          where: { workspaceId_idempotencyKey: { workspaceId, idempotencyKey } },
        });
        if (existingByKey) {
          if (existingByKey.reversalOfId !== adj.id) {
            throw new ConflictException({
              code: 'IDEMPOTENCY_KEY_CONFLICT',
              message: 'This idempotencyKey was already used for a different retro reversal.',
            });
          }
          return {
            status: existingByKey.status,
            originalAdjustment: adj,
            reversalRequest: existingByKey,
            reversed: null,
            counterEntry: existingByKey,
          };
        }
      }

      const activeReversal = await tx.hrmsPayrollRetroAdjustment.findFirst({
        where: {
          workspaceId,
          reversalOfId: adj.id,
          status: { in: ['PENDING_REVIEW', 'APPROVED', 'APPLIED'] },
        },
      });
      if (activeReversal) {
        if (activeReversal.status === 'PENDING_REVIEW') {
          throw new ConflictException({
            code: 'RETRO_REVERSAL_ALREADY_PENDING',
            message: 'A reversal request for this retro adjustment is already pending independent approval.',
            reversalRequestId: activeReversal.id,
          });
        }
        throw new ConflictException({
          code: 'RETRO_ALREADY_REVERSED',
          message: 'This retro adjustment already has an approved reversal.',
        });
      }

      const pendingRev = await tx.hrmsPayrollRetroAdjustment.create({
        data: {
          workspaceId,
          employeeId: adj.employeeId,
          sourceAttendanceRecordId: adj.sourceAttendanceRecordId,
          sourceRunId: adj.appliedRunId || adj.sourceRunId,
          sourcePeriodKey: adj.targetPeriodKey,
          targetPeriodKey: adj.status === 'APPLIED' ? this.nextPeriodKey(adj.targetPeriodKey) : adj.targetPeriodKey,
          deltaPayableDays: D(adj.deltaPayableDays || 0).negated(),
          deltaLopDays: D(adj.deltaLopDays || 0).negated(),
          deltaOvertimeHours: D(adj.deltaOvertimeHours || 0).negated(),
          deltaAmount: D(adj.deltaAmount || 0).negated(),
          deltaCategory: 'REVERSAL',
          reversalOfId: adj.id,
          idempotencyKey: idempotencyKey || `retro_rev:${adj.id}:${crypto.randomUUID()}`,
          status: 'PENDING_REVIEW',
          reason: `Reversal of ${adj.status.toLowerCase()} retro ${adj.id}: ${cleanReason}`,
          createdById: actorId,
          approvedById: null,
          approvedAt: null,
        },
      });

      await this.audit.logInTx(tx, {
        workspaceId,
        actorId,
        category: 'PAYROLL',
        action: 'RETRO_REVERSAL_REQUESTED',
        resourceType: 'HrmsPayrollRetroAdjustment',
        resourceId: pendingRev.id,
        summary: `Requested independent approval to reverse retro adjustment ${adj.id} (${adj.status}): ${cleanReason}`,
      });
      await this.recordOutboxInTx(tx, {
        eventId: deterministicPayrollEventId('hrms.payroll.retro_reversal_requested', workspaceId, pendingRev.id),
        workspaceId,
        eventType: 'hrms.payroll.retro_reversal_requested',
        aggregateType: 'hrms_payroll_retro_adjustment',
        aggregateId: pendingRev.id,
        actorId,
        data: {
          status: 'PENDING_REVIEW',
          reversalOfId: adj.id,
          employeeId: adj.employeeId,
          targetPeriodKey: pendingRev.targetPeriodKey,
          deltaAmount: toMoneyString(pendingRev.deltaAmount),
        },
      });

      return {
        status: 'PENDING_REVIEW',
        originalAdjustment: adj,
        reversalRequest: {
          ...pendingRev,
          reviewPayloadHash: computeRetroReviewPayloadHash(pendingRev),
        },
        reversed: null,
        counterEntry: {
          ...pendingRev,
          reviewPayloadHash: computeRetroReviewPayloadHash(pendingRev),
        },
      };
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
   * Initiates a PENDING_APPROVAL full payroll-run reversal request for a FINALIZED run.
   * Does NOT alter the original run status, payslips, loans, expenses, arrears, retro adjustments,
   * or attendance locks until an independent authorized checker approves via decideRunReversal (PHX-025).
   */
  async reverseRun(actorId: string, workspaceId: string, runId: string, dto: ReversePayrollRunDto) {
    const auth = await this.access.assertPayrollAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_PAYROLL_PREPARE, PermissionKey.HRMS_PAYROLL_APPROVE],
      { write: true, feature: 'hrms_payroll' },
    );
    const cleanReason = (dto.reason || '').trim();
    if (cleanReason.length < 5) {
      throw new BadRequestException({
        code: 'REVERSAL_REASON_REQUIRED',
        message: 'Reversal reason (at least 5 characters) is required.',
      });
    }

    const pendingReversal = await this.runInTransaction(async (tx) => {
      await this.acquireRunLock(tx, workspaceId, runId);

      const original = await tx.hrmsPayrollRun.findFirst({
        where: { id: runId, workspaceId },
        include: { items: { select: { employeeId: true } } },
      });
      if (!original) throw new NotFoundException({ code: 'PAYROLL_RUN_NOT_FOUND', message: 'Payroll run not found.' });
      if (original.runType === 'REVERSAL') {
        throw new ConflictException({ code: 'REVERSAL_RUN_CANNOT_REVERSE', message: 'A reversal run cannot be reversed.' });
      }
      if (original.status !== 'FINALIZED') {
        throw new ConflictException({ code: 'ONLY_FINALIZED_CAN_REVERSE', message: 'Only FINALIZED payroll runs can be reversed.' });
      }
      if (original.reversedByRunId) {
        throw new ConflictException({ code: 'ALREADY_REVERSED', message: 'This payroll run has already been reversed.' });
      }

      const visibleSet = await this.resolveScopedEmployeeSet(actorId, workspaceId, auth.scope);
      if (visibleSet && original.items.some((it) => !visibleSet.has(it.employeeId))) {
        throw new ForbiddenException({
          code: 'EMPLOYEE_SCOPE_FORBIDDEN',
          message: 'One or more employees in this payroll run are outside your authorized payroll scope.',
        });
      }

      if (dto.idempotencyKey) {
        const existingByKey = await tx.hrmsPayrollRun.findUnique({
          where: { workspaceId_idempotencyKey: { workspaceId, idempotencyKey: dto.idempotencyKey } },
        });
        if (existingByKey) {
          if (existingByKey.reversesRunId !== original.id || existingByKey.runType !== 'REVERSAL') {
            throw new ConflictException({
              code: 'IDEMPOTENCY_KEY_CONFLICT',
              message: 'This idempotencyKey was already used for a different payroll run.',
            });
          }
          return existingByKey;
        }
      }

      const activeReversal = await tx.hrmsPayrollRun.findFirst({
        where: {
          workspaceId,
          reversesRunId: original.id,
          runType: 'REVERSAL',
          status: { in: ['PENDING_APPROVAL', 'APPROVED', 'FINALIZED'] },
        },
      });
      if (activeReversal) {
        if (activeReversal.status === 'FINALIZED') {
          throw new ConflictException({ code: 'ALREADY_REVERSED', message: 'This payroll run has already been reversed.' });
        }
        throw new ConflictException({
          code: 'REVERSAL_ALREADY_PENDING',
          message: `A reversal request (${activeReversal.runNumber}) for this payroll run is already pending independent approval.`,
          reversalRunId: activeReversal.id,
        });
      }

      // Allocate a collision-free runNumber even if an earlier reversal request was rejected/cancelled
      const baseRevNumber = `REV-${original.runNumber}`;
      const existingRevs = await tx.hrmsPayrollRun.findMany({
        where: { workspaceId, runNumber: { startsWith: baseRevNumber } },
        select: { runNumber: true },
      });
      const usedNumbers = new Set(existingRevs.map((r) => r.runNumber));
      let revNumber = baseRevNumber;
      let suffix = 2;
      while (usedNumbers.has(revNumber)) {
        revNumber = `${baseRevNumber}-${suffix}`;
        suffix += 1;
      }

      const now = new Date();
      const snapshotHash = computeSnapshotHash({
        reversesRunId: original.id,
        originalHash: original.snapshotHash,
        totalNetPay: toMoneyString(original.totalNetPay),
        reason: cleanReason,
      });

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
          status: 'PENDING_APPROVAL',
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
          idempotencyKey: dto.idempotencyKey || null,
          preparedById: actorId,
          submittedAt: now,
          approvedById: null,
          approvedAt: null,
          finalizedById: null,
          finalizedAt: null,
          snapshotHash,
          notes: `Reversal request for ${original.runNumber}: ${cleanReason}`,
        },
      });

      await this.audit.logInTx(tx, {
        workspaceId,
        actorId,
        category: 'PAYROLL',
        action: 'PAYROLL_RUN_REVERSAL_REQUESTED',
        resourceType: 'HrmsPayrollRun',
        resourceId: revRun.id,
        summary: `Requested independent approval for reversal ${revRun.runNumber} of original run ${original.runNumber}: ${cleanReason}`,
      });
      await this.recordOutboxInTx(tx, {
        eventId: deterministicPayrollEventId('hrms.payroll.reversal_requested', workspaceId, revRun.id),
        workspaceId,
        eventType: 'hrms.payroll.reversal_requested',
        aggregateType: 'hrms_payroll_run',
        aggregateId: revRun.id,
        actorId,
        data: {
          reversalRunId: revRun.id,
          reversesRunId: original.id,
          runNumber: revRun.runNumber,
          status: 'PENDING_APPROVAL',
          totalNetPay: toMoneyString(revRun.totalNetPay),
        },
      });

      return revRun;
    });

    return this.serializeRunSummary(pendingReversal);
  }

  /**
   * Cancels a PENDING_APPROVAL payroll-run reversal request prior to decision (CT-07).
   */
  async cancelPendingRunReversal(actorId: string, workspaceId: string, reversalRunId: string, reason?: string) {
    const auth = await this.access.assertPayrollAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_PAYROLL_PREPARE, PermissionKey.HRMS_PAYROLL_APPROVE],
      { write: true, feature: 'hrms_payroll' },
    );

    const pre = await this.prisma.hrmsPayrollRun.findFirst({
      where: { id: reversalRunId, workspaceId },
      select: { id: true, runType: true, reversesRunId: true },
    });
    if (!pre || pre.runType !== 'REVERSAL') {
      throw new NotFoundException({ code: 'REVERSAL_RUN_NOT_FOUND', message: 'Payroll reversal request not found.' });
    }

    const cancelled = await this.runInTransaction(async (tx) => {
      await this.acquireSortedRunLocks(tx, workspaceId, [pre.id, ...(pre.reversesRunId ? [pre.reversesRunId] : [])]);
      const revRun = await tx.hrmsPayrollRun.findFirst({ where: { id: reversalRunId, workspaceId } });
      if (!revRun || revRun.runType !== 'REVERSAL') {
        throw new NotFoundException({ code: 'REVERSAL_RUN_NOT_FOUND', message: 'Payroll reversal request not found.' });
      }
      if (revRun.reversesRunId) {
        const visibleSet = await this.resolveScopedEmployeeSet(actorId, workspaceId, auth.scope);
        if (visibleSet) {
          const origItems = await tx.hrmsPayrollRunItem.findMany({
            where: { payrollRunId: revRun.reversesRunId, workspaceId },
            select: { employeeId: true },
          });
          if (origItems.some((it) => !visibleSet.has(it.employeeId))) {
            throw new ForbiddenException({
              code: 'EMPLOYEE_SCOPE_FORBIDDEN',
              message: 'One or more employees in this payroll run are outside your authorized scope.',
            });
          }
        }
      }
      if (revRun.status === 'CANCELLED') return revRun;
      if (revRun.status !== 'PENDING_APPROVAL') {
        throw new ConflictException({
          code: 'PAYROLL_REVERSAL_ALREADY_DECIDED',
          message: `Cannot cancel reversal request in status ${revRun.status}.`,
        });
      }
      const next = await tx.hrmsPayrollRun.update({
        where: { id: revRun.id },
        data: {
          status: 'CANCELLED',
          notes: reason?.trim() ? `${revRun.notes ? `${revRun.notes}\n` : ''}Cancelled: ${reason.trim()}` : revRun.notes,
        },
      });
      await this.audit.logInTx(tx, {
        workspaceId,
        actorId,
        category: 'PAYROLL',
        action: 'PAYROLL_RUN_REVERSAL_CANCELLED',
        resourceType: 'HrmsPayrollRun',
        resourceId: next.id,
        summary: `Cancelled pending reversal request ${next.runNumber}${reason?.trim() ? `: ${reason.trim()}` : ''}`,
      });
      return next;
    });

    return this.serializeRunSummary(cancelled);
  }

  /**
   * Independently approves or rejects a PENDING_APPROVAL payroll-run reversal request.
   * On APPROVE, atomically creates compensating negative run items, restores deducted loans,
   * expenses, arrears, retro adjustments, and attendance locks, links original.reversedByRunId,
   * finalizes the reversal run, and records in-TX audit + outbox — without mutating original
   * finalized snapshots, payslips, or disbursement/payment statuses (PHX-025).
   */
  async decideRunReversal(
    actorId: string,
    workspaceId: string,
    reversalRunId: string,
    dto: DecidePayrollReversalDto,
  ) {
    if (dto.decision !== 'APPROVE' && dto.decision !== 'REJECT') {
      throw new BadRequestException({
        code: 'INVALID_DECISION',
        message: 'Decision must be either APPROVE or REJECT.',
      });
    }

    await this.access.assertPayrollAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_PAYROLL_APPROVE],
      { write: true, feature: 'hrms_payroll' },
    );

    const pre = await this.prisma.hrmsPayrollRun.findFirst({
      where: { id: reversalRunId, workspaceId },
      select: { id: true, runType: true, reversesRunId: true },
    });
    if (!pre || pre.runType !== 'REVERSAL' || !pre.reversesRunId) {
      throw new NotFoundException({ code: 'REVERSAL_RUN_NOT_FOUND', message: 'Payroll reversal request not found.' });
    }

    const decided = await this.runInTransaction(async (tx) => {
      // Lock BOTH original and reversal runs in deterministic sorted order to prevent deadlocks
      await this.acquireSortedRunLocks(tx, workspaceId, [pre.reversesRunId!, pre.id]);

      // Re-verify live membership & HRMS_PAYROLL_APPROVE permission under DB locks (CT-09)
      const liveAuth = await this.lockAndReassertPayrollPermissionInTx(
        tx,
        actorId,
        workspaceId,
        [PermissionKey.HRMS_PAYROLL_APPROVE],
        { write: true, feature: 'hrms_payroll' },
      );

      const revRun = await tx.hrmsPayrollRun.findFirst({
        where: { id: reversalRunId, workspaceId },
      });
      if (!revRun || revRun.runType !== 'REVERSAL' || !revRun.reversesRunId) {
        throw new NotFoundException({ code: 'REVERSAL_RUN_NOT_FOUND', message: 'Payroll reversal request not found.' });
      }

      const original = await tx.hrmsPayrollRun.findFirst({
        where: { id: revRun.reversesRunId, workspaceId },
        include: {
          items: {
            include: {
              employee: { select: { id: true, userId: true } },
            },
          },
        },
      });
      if (!original) {
        throw new NotFoundException({ code: 'PAYROLL_RUN_NOT_FOUND', message: 'Original payroll run not found.' });
      }

      // Scope check across every affected employee (SEC-03)
      const visibleSet = await this.resolveScopedEmployeeSet(actorId, workspaceId, liveAuth.scope);
      if (visibleSet && original.items.some((it) => !visibleSet.has(it.employeeId))) {
        throw new ForbiddenException({
          code: 'EMPLOYEE_SCOPE_FORBIDDEN',
          message: 'One or more employees in this payroll run are outside your authorized payroll approval scope.',
        });
      }

      // Person-level maker-checker SoD & affected-employee conflict-of-interest (PHX-025)
      assertPayrollMakerCheckerIndependence({
        actorId,
        initiatorIds: [revRun.preparedById],
        affectedEmployeeUserIds: original.items.map((it) => it.employee?.userId),
        operation: 'decideRunReversal',
      });

      // Terminal decision & idempotency checks (REV-07, CT-01, CT-02, CT-08)
      if (revRun.status === 'FINALIZED') {
        if (dto.decision === 'APPROVE') {
          return revRun;
        }
        throw new ConflictException({
          code: 'PAYROLL_REVERSAL_ALREADY_DECIDED',
          message: 'This payroll reversal has already been approved and posted.',
        });
      }
      if (revRun.status === 'CANCELLED') {
        if (dto.decision === 'REJECT') {
          return revRun;
        }
        throw new ConflictException({
          code: 'PAYROLL_REVERSAL_ALREADY_DECIDED',
          message: 'This payroll reversal request was already rejected or cancelled. Submit a new request instead.',
        });
      }
      if (revRun.status !== 'PENDING_APPROVAL') {
        throw new ConflictException({
          code: 'INVALID_REVERSAL_STATE',
          message: `Cannot decide reversal request in status ${revRun.status}.`,
        });
      }

      if (dto.expectedSnapshotHash && revRun.snapshotHash && dto.expectedSnapshotHash.trim() !== revRun.snapshotHash) {
        throw new ConflictException({
          code: 'REVIEWED_PAYLOAD_MISMATCH',
          message: 'Reversal request payload hash does not match the reviewed snapshot.',
        });
      }

      const now = new Date();
      const noteText = dto.note?.trim() || null;

      if (dto.decision === 'REJECT') {
        const claim = await tx.hrmsPayrollRun.updateMany({
          where: { id: revRun.id, workspaceId, status: 'PENDING_APPROVAL' },
          data: {
            status: 'CANCELLED',
            approvedById: actorId,
            approvedAt: now,
            notes: noteText ? `${revRun.notes ? `${revRun.notes}\n` : ''}Rejected: ${noteText}` : revRun.notes,
          },
        });
        if (claim.count !== 1) {
          throw new ConflictException({
            code: 'PAYROLL_REVERSAL_ALREADY_DECIDED',
            message: 'Reversal request was decided concurrently.',
          });
        }
        const rejectedRun = await tx.hrmsPayrollRun.findUniqueOrThrow({ where: { id: revRun.id } });
        await this.audit.logInTx(tx, {
          workspaceId,
          actorId,
          category: 'PAYROLL',
          action: 'PAYROLL_RUN_REVERSAL_REJECTED',
          resourceType: 'HrmsPayrollRun',
          resourceId: revRun.id,
          summary: `Rejected reversal request ${revRun.runNumber} for original run ${original.runNumber}${noteText ? `: ${noteText}` : ''}`,
        });
        await this.recordOutboxInTx(tx, {
          eventId: deterministicPayrollEventId('hrms.payroll.reversal_rejected', workspaceId, revRun.id),
          workspaceId,
          eventType: 'hrms.payroll.reversal_rejected',
          aggregateType: 'hrms_payroll_run',
          aggregateId: revRun.id,
          actorId,
          data: {
            reversalRunId: revRun.id,
            reversesRunId: original.id,
            status: 'CANCELLED',
          },
        });
        return rejectedRun;
      }

      // APPROVE: atomically claim original run so two separate reversal requests can NEVER both succeed (REV-08 / CT-05)
      if (original.status !== 'FINALIZED' || original.reversedByRunId) {
        throw new ConflictException({
          code: 'ALREADY_REVERSED',
          message: 'This payroll run has already been reversed or is no longer eligible for reversal.',
        });
      }

      const originalClaim = await tx.hrmsPayrollRun.updateMany({
        where: {
          id: original.id,
          workspaceId,
          status: 'FINALIZED',
          reversedByRunId: null,
        },
        data: {
          status: 'REVERSED',
          reversedByRunId: revRun.id,
        },
      });
      if (originalClaim.count !== 1) {
        throw new ConflictException({
          code: 'ALREADY_REVERSED',
          message: 'Original payroll run was reversed concurrently by another approved reversal.',
        });
      }

      // Create compensating negative run items (preserving original run items & published payslips untouched)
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
            breakdownEncrypted: this.sealPayroll(workspaceId, 'run_item', revItemId, {
              reversedItemId: item.id,
              reason: revRun.notes,
              approvedById: actorId,
            }),
            isImmutable: true,
          },
        });
      }

      // Restore linked expense claims, arrears, retro adjustments, attendance locks, and loan repayments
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
        orderBy: { id: 'asc' },
      });
      for (const rep of deductedReps) {
        const repClaim = await tx.hrmsLoanRepayment.updateMany({
          where: { id: rep.id, workspaceId, payrollRunId: original.id, status: 'DEDUCTED' },
          data: { status: 'SCHEDULED', deductedAmount: D(0), payrollRunId: null, deductedAt: null },
        });
        if (repClaim.count === 1) {
          await this.acquireLoanLock(tx, workspaceId, rep.loanId);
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
      }

      const revClaim = await tx.hrmsPayrollRun.updateMany({
        where: { id: revRun.id, workspaceId, status: 'PENDING_APPROVAL' },
        data: {
          status: 'FINALIZED',
          approvedById: actorId,
          approvedAt: now,
          finalizedById: actorId,
          finalizedAt: now,
          notes: noteText ? `${revRun.notes ? `${revRun.notes}\n` : ''}Approved: ${noteText}` : revRun.notes,
        },
      });
      if (revClaim.count !== 1) {
        throw new ConflictException({
          code: 'PAYROLL_REVERSAL_ALREADY_DECIDED',
          message: 'Reversal request was decided concurrently.',
        });
      }

      const finalizedRev = await tx.hrmsPayrollRun.findUniqueOrThrow({ where: { id: revRun.id } });

      await this.audit.logInTx(tx, {
        workspaceId,
        actorId,
        category: 'PAYROLL',
        action: 'PAYROLL_RUN_REVERSED',
        resourceType: 'HrmsPayrollRun',
        resourceId: finalizedRev.id,
        summary: `Independently approved and posted reversal run ${finalizedRev.runNumber} for original run ${original.runNumber} (initiated by ${revRun.preparedById})`,
      });
      await this.recordOutboxInTx(tx, {
        eventId: deterministicPayrollEventId('hrms.payroll.reversed', workspaceId, finalizedRev.id),
        workspaceId,
        eventType: 'hrms.payroll.reversed',
        aggregateType: 'hrms_payroll_run',
        aggregateId: finalizedRev.id,
        actorId,
        data: {
          reversalRunId: finalizedRev.id,
          reversesRunId: original.id,
          runNumber: finalizedRev.runNumber,
          initiatedById: revRun.preparedById,
          approvedById: actorId,
          totalNetPay: toMoneyString(finalizedRev.totalNetPay),
        },
      });

      return finalizedRev;
    });

    return this.serializeRunSummary(decided);
  }

  async publishRunPayslips(actorId: string, workspaceId: string, runId: string) {
    await this.access.assertPayrollAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_PAYROLL_PREPARE, PermissionKey.HRMS_PAYROLL_APPROVE],
      { write: true, feature: 'hrms_payroll' },
    );

    const { run, newlyPublished, auditedInTx } = await this.runInTransaction(async (tx) => {
      await this.acquireRunLock(tx, workspaceId, runId);

      const lockedRun = await tx.hrmsPayrollRun.findFirst({ where: { id: runId, workspaceId } });
      if (!lockedRun) throw new NotFoundException({ code: 'PAYROLL_RUN_NOT_FOUND', message: 'Payroll run not found.' });
      if (lockedRun.runType === 'REVERSAL') {
        throw new ConflictException({
          code: 'REVERSAL_RUN_CANNOT_PUBLISH',
          message: 'Reversal runs do not issue publishable employee payslips.',
        });
      }
      if (lockedRun.status !== 'FINALIZED') {
        throw new ConflictException({ code: 'RUN_NOT_FINALIZED', message: 'Payslips can only be published for FINALIZED runs.' });
      }

      const unpublished = await tx.hrmsPayslip.findMany({
        where: { workspaceId, payrollRunId: lockedRun.id, isPublished: false },
        include: { employee: { select: { userId: true, fullName: true } } },
        orderBy: { employeeId: 'asc' },
      });

      if (unpublished.length === 0) {
        return { run: lockedRun, newlyPublished: [], auditedInTx: true };
      }

      const publishedAt = new Date();
      await tx.hrmsPayslip.updateMany({
        where: { workspaceId, id: { in: unpublished.map((p) => p.id) }, isPublished: false },
        data: { isPublished: true, publishedAt, publishedById: actorId },
      });

      let wroteAudit = false;
      if (typeof (this.audit as any)?.logInTx === 'function' && typeof (tx as any).hrmsAuditLog?.create === 'function') {
        await this.audit.logInTx(tx, {
          workspaceId,
          actorId,
          category: 'PAYROLL',
          action: 'PAYSLIPS_PUBLISHED',
          resourceType: 'HrmsPayrollRun',
          resourceId: lockedRun.id,
          summary: `Published ${unpublished.length} payslips for payroll run ${lockedRun.runNumber}`,
        });
        wroteAudit = true;
      }

      return { run: lockedRun, newlyPublished: unpublished, auditedInTx: wroteAudit };
    });

    if (newlyPublished.length > 0) {
      if (this.notifications) {
        for (const p of newlyPublished) {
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

      const auditInput = {
        workspaceId,
        actorId,
        category: 'PAYROLL' as const,
        action: 'PAYSLIPS_PUBLISHED',
        resourceType: 'HrmsPayrollRun',
        resourceId: run.id,
        summary: `Published ${newlyPublished.length} payslips for payroll run ${run.runNumber}`,
      };
      if (auditedInTx && typeof (this.audit as any)?.logSecondary === 'function') {
        await this.audit.logSecondary(auditInput);
      } else if (!auditedInTx) {
        await this.audit.log(auditInput);
      }
    }

    return { publishedCount: newlyPublished.length, runId: run.id };
  }

  // ============================================================================
  // Payslips Listing & Access History (Strict Self-Service vs Payroll Admin Isolation)
  // ============================================================================

  async listPayslips(
    actorId: string,
    workspaceId: string,
    filters?: { employeeId?: string; periodKey?: string; payrollRunId?: string; mineOnly?: string },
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
        ...(filters?.payrollRunId ? { payrollRunId: filters.payrollRunId } : {}),
      },
      include: {
        employee: { select: { id: true, employeeCode: true, fullName: true, department: { select: { name: true } } } },
        payrollRun: { select: { runNumber: true, runType: true, status: true } },
        _count: { select: { accessLogs: true } },
      },
      orderBy: [{ periodKey: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }],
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
        runStatus: p.payrollRun.status,
        isReversed: p.payrollRun.status === 'REVERSED',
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
      include: {
        employee: { select: { id: true, userId: true, employeeCode: true, fullName: true } },
        payrollRun: { select: { id: true, runNumber: true, runType: true, status: true } },
      },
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
      payrollRunId: payslip.payrollRunId,
      runNumber: payslip.payrollRun?.runNumber || snapshot?.runNumber || null,
      runType: payslip.payrollRun?.runType || snapshot?.runType || null,
      runStatus: payslip.payrollRun?.status || null,
      isReversed: payslip.payrollRun?.status === 'REVERSED',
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
    const auth = await this.access.assertPayrollAccess(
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

    const visibleSet = await this.resolveScopedEmployeeSet(actorId, workspaceId, auth.scope);
    const scopedItems = visibleSet ? run.items.filter((it) => visibleSet.has(it.employeeId)) : run.items;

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
      rows = scopedItems.map((it) => ({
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
      for (const it of scopedItems) {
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
      rows = scopedItems.map((it) => ({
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
      rows = scopedItems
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
    const auth = await this.access.assertPayrollAccess(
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
    if (run.runType === 'REVERSAL') {
      throw new ConflictException({
        code: 'REVERSAL_RUN_CANNOT_EXPORT_BANK',
        message: 'Bank transfer advice cannot be exported for a REVERSAL payroll run.',
      });
    }
    if (run.status !== 'FINALIZED') {
      throw new ConflictException({ code: 'RUN_NOT_FINALIZED', message: 'Bank transfer advice can only be exported for FINALIZED payroll runs.' });
    }

    const visibleSet = await this.resolveScopedEmployeeSet(actorId, workspaceId, auth.scope);
    const scopedItems = visibleSet ? run.items.filter((it) => visibleSet.has(it.employeeId)) : run.items;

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

    for (const item of scopedItems) {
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
