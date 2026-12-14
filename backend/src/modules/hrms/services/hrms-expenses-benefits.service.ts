import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  Optional,
  forwardRef,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../core/database/prisma.service';
import { PlatformStorageService } from '../../integrations/platform-storage.service';
import { ApprovalEngineService } from '../../approvals/services/approval-engine.service';
import { NotificationEngineService } from '../../notifications/services/notification-engine.service';
import { PermissionKey, PermissionScope } from '../../rbac/constants/permissions.constant';
import { TenantSecurityService } from '../../rbac/services/tenant-security.service';
import { D, buildLoanSchedule, roundMoney, toMoneyString } from '../domain/payroll-calculator';
import {
  CreateExpenseClaimDto,
  CreateLoanAdvanceDto,
  DecideExpenseOrLoanDto,
  EnrollEmployeeBenefitDto,
  UpsertBenefitPlanDto,
  UpsertExpenseCategoryDto,
} from '../dto/hrms-payroll.dto';
import { HrmsAccessService } from './hrms-access.service';
import { HrmsAuditService } from './hrms-audit.service';

const DEFAULT_EXPENSE_CATEGORIES = [
  { code: 'TRAVEL', name: 'Business Travel', categoryType: 'TRAVEL', perClaimLimit: 25000, monthlyLimit: 75000, requiresReceipt: true, receiptRequiredAbove: 500, isTaxExempt: true },
  { code: 'MEALS', name: 'Meals & Client Hospitality', categoryType: 'MEALS', perClaimLimit: 5000, monthlyLimit: 15000, requiresReceipt: true, receiptRequiredAbove: 200, isTaxExempt: true },
  { code: 'ACCOMMODATION', name: 'Hotel & Lodging', categoryType: 'ACCOMMODATION', perClaimLimit: 30000, monthlyLimit: 90000, requiresReceipt: true, receiptRequiredAbove: 0, isTaxExempt: true },
  { code: 'INTERNET', name: 'Internet & Communication', categoryType: 'COMMUNICATION', perClaimLimit: 3000, monthlyLimit: 3000, requiresReceipt: true, receiptRequiredAbove: 0, isTaxExempt: true },
  { code: 'MEDICAL', name: 'Medical Reimbursement', categoryType: 'MEDICAL', perClaimLimit: 15000, monthlyLimit: 30000, requiresReceipt: true, receiptRequiredAbove: 0, isTaxExempt: true },
] as const;

@Injectable()
export class HrmsExpensesBenefitsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: HrmsAccessService,
    private readonly audit: HrmsAuditService,
    @Optional() private readonly storage?: PlatformStorageService,
    @Optional()
    @Inject(forwardRef(() => ApprovalEngineService))
    private readonly approvalEngine?: ApprovalEngineService,
    @Optional() private readonly notifications?: NotificationEngineService,
    @Optional() private readonly tenantSecurity?: TenantSecurityService,
  ) {}

  async ensureDefaultExpenseCategories(workspaceId: string) {
    const count = await this.prisma.hrmsExpenseCategory.count({ where: { workspaceId, deletedAt: null } });
    if (count > 0) return;
    for (const cat of DEFAULT_EXPENSE_CATEGORIES) {
      await this.prisma.hrmsExpenseCategory
        .create({
          data: {
            workspaceId,
            code: cat.code,
            name: cat.name,
            categoryType: cat.categoryType,
            perClaimLimit: D(cat.perClaimLimit),
            monthlyLimit: D(cat.monthlyLimit),
            requiresReceipt: cat.requiresReceipt,
            receiptRequiredAbove: D(cat.receiptRequiredAbove),
            isTaxExempt: cat.isTaxExempt,
          },
        })
        .catch(() => undefined);
    }
  }

  // ============================================================================
  // Expense Categories
  // ============================================================================

  async listExpenseCategories(actorId: string, workspaceId: string) {
    await this.access.assertPayrollAccess(
      actorId,
      workspaceId,
      [
        PermissionKey.HRMS_EXPENSES_APPLY,
        PermissionKey.HRMS_EXPENSES_APPROVE,
        PermissionKey.HRMS_PAYROLL_VIEW,
        PermissionKey.HRMS_PAYROLL_SETTINGS_MANAGE,
      ],
      { feature: 'hrms_expenses', allowSelfServiceWhenRestricted: true },
    );
    await this.ensureDefaultExpenseCategories(workspaceId);
    const items = await this.prisma.hrmsExpenseCategory.findMany({
      where: { workspaceId, deletedAt: null },
      orderBy: { name: 'asc' },
    });
    return items.map((c) => ({
      ...c,
      perClaimLimit: c.perClaimLimit ? toMoneyString(c.perClaimLimit) : null,
      monthlyLimit: c.monthlyLimit ? toMoneyString(c.monthlyLimit) : null,
      receiptRequiredAbove: toMoneyString(c.receiptRequiredAbove),
    }));
  }

  async upsertExpenseCategory(actorId: string, workspaceId: string, dto: UpsertExpenseCategoryDto) {
    await this.access.assertPayrollAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_PAYROLL_SETTINGS_MANAGE, PermissionKey.HRMS_LOANS_MANAGE],
      { write: true, feature: 'hrms_expenses' },
    );
    const code = dto.code.trim().toUpperCase().replace(/[^A-Z0-9_]/g, '_');
    const data = {
      code,
      name: dto.name.trim(),
      categoryType: dto.categoryType || 'OTHER',
      perClaimLimit: dto.perClaimLimit !== null && dto.perClaimLimit !== undefined ? D(dto.perClaimLimit) : null,
      monthlyLimit: dto.monthlyLimit !== null && dto.monthlyLimit !== undefined ? D(dto.monthlyLimit) : null,
      requiresReceipt: dto.requiresReceipt ?? true,
      receiptRequiredAbove: D(dto.receiptRequiredAbove ?? 0),
      isTaxExempt: dto.isTaxExempt ?? true,
      approvalChainConfig: (dto.approvalChainConfig ?? undefined) as Prisma.InputJsonValue | undefined,
      isActive: dto.isActive ?? true,
    };

    const row = dto.id
      ? this.tenantSecurity
        ? await this.tenantSecurity.atomicUpdateInWorkspace<any>('hrmsExpenseCategory', dto.id, workspaceId, data, {
            resourceLabel: 'Expense category',
            code: 'EXPENSE_CATEGORY_NOT_FOUND',
          })
        : await (async () => {
            const existingCat = await this.prisma.hrmsExpenseCategory.findFirst({ where: { id: dto.id, workspaceId } });
            if (!existingCat) throw new NotFoundException({ code: 'EXPENSE_CATEGORY_NOT_FOUND', message: 'Expense category not found.' });
            return this.prisma.hrmsExpenseCategory.update({ where: { id: existingCat.id }, data });
          })()
      : await this.prisma.hrmsExpenseCategory.upsert({
          where: { workspaceId_code: { workspaceId, code } },
          create: { workspaceId, ...data },
          update: data,
        });

    await this.audit.log({
      workspaceId,
      actorId,
      category: 'EXPENSE',
      action: 'EXPENSE_CATEGORY_SAVED',
      resourceType: 'HrmsExpenseCategory',
      resourceId: row.id,
      summary: `Saved expense category ${row.code} (${row.name})`,
    });
    return row;
  }

  // ============================================================================
  // Expense Claims (Strictly Non-Salary — Safe for Manager Approval Chains)
  // ============================================================================

  async listExpenseClaims(
    actorId: string,
    workspaceId: string,
    filters?: { status?: string; employeeId?: string; mineOnly?: string },
  ) {
    const auth = await this.access.assertPayrollAccess(
      actorId,
      workspaceId,
      [
        PermissionKey.HRMS_EXPENSES_APPROVE,
        PermissionKey.HRMS_PAYROLL_VIEW,
        PermissionKey.HRMS_PAYROLL_PREPARE,
        PermissionKey.HRMS_EXPENSES_APPLY,
      ],
      { feature: 'hrms_expenses', allowSelfServiceWhenRestricted: true },
    );

    const selfOnly =
      filters?.mineOnly === 'true' ||
      auth.matchedPermission === PermissionKey.HRMS_EXPENSES_APPLY ||
      auth.scope === PermissionScope.OWN;

    let visibleIds: string[] | null = null;
    if (selfOnly) {
      const me = await this.access.resolveActorEmployee(actorId, workspaceId);
      visibleIds = me ? [me.id] : [];
    } else {
      visibleIds = await this.access.resolveVisibleEmployeeIds(actorId, workspaceId, auth.scope);
    }

    if (visibleIds !== null && visibleIds.length === 0) return [];

    const rows = await this.prisma.hrmsExpenseClaim.findMany({
      where: {
        workspaceId,
        ...(visibleIds !== null ? { employeeId: { in: visibleIds } } : {}),
        ...(filters?.employeeId
          ? {
              employeeId:
                visibleIds !== null && !visibleIds.includes(filters.employeeId) ? '__none__' : filters.employeeId,
            }
          : {}),
        ...(filters?.status && filters.status !== 'ALL' ? { status: filters.status } : {}),
      },
      include: {
        employee: { select: { id: true, employeeCode: true, fullName: true, departmentId: true } },
        category: { select: { id: true, code: true, name: true, categoryType: true, perClaimLimit: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: 200,
    });

    return rows.map((r) => ({
      ...r,
      amount: toMoneyString(r.amount),
      approvedAmount: r.approvedAmount ? toMoneyString(r.approvedAmount) : null,
      category: {
        ...r.category,
        perClaimLimit: r.category.perClaimLimit ? toMoneyString(r.category.perClaimLimit) : null,
      },
    }));
  }

  async createExpenseClaim(
    actorId: string,
    workspaceId: string,
    dto: CreateExpenseClaimDto,
    receiptFile?: { originalname: string; mimetype: string; buffer: Buffer; size: number },
    internalOpts?: { workplaceSelfService?: boolean },
  ) {
    const auth = internalOpts?.workplaceSelfService
      ? await this.access
          .assertWorkplaceSelfServiceAccess(actorId, workspaceId, 'expenses', {
            write: true,
            requiredAnyPermissions: [PermissionKey.HRMS_EXPENSES_APPLY],
          })
          .then((res) => ({
            matchedPermission: PermissionKey.HRMS_EXPENSES_APPLY,
            isOwner: res.isOwner,
            scope: PermissionScope.OWN,
          }))
      : await this.access.assertPayrollAccess(
          actorId,
          workspaceId,
          [PermissionKey.HRMS_EXPENSES_APPLY, PermissionKey.HRMS_PAYROLL_PREPARE],
          { write: true, feature: 'hrms_expenses' },
        );

    const me = await this.access.resolveActorEmployee(actorId, workspaceId);
    let targetEmpId = internalOpts?.workplaceSelfService ? me?.id : (dto.employeeId || me?.id);
    if (!targetEmpId) {
      throw new BadRequestException({ code: 'EMPLOYEE_PROFILE_REQUIRED', message: 'No employee profile linked to your account.' });
    }
    if ((!me || targetEmpId !== me.id) && auth.matchedPermission === PermissionKey.HRMS_EXPENSES_APPLY && !auth.isOwner) {
      throw new ForbiddenException({ code: 'EXPENSE_SELF_ONLY', message: 'You can only submit expense claims for yourself.' });
    }
    if (!auth.isOwner && (!me || targetEmpId !== me.id)) {
      const visible = await this.access.resolveVisibleEmployeeIds(actorId, workspaceId, auth.scope);
      if (visible !== null && !visible.includes(targetEmpId)) {
        throw new ForbiddenException({ code: 'EXPENSE_SCOPE_DENIED', message: 'You cannot submit expense claims outside your authorized scope.' });
      }
    }

    const [employee, category] = await Promise.all([
      this.prisma.employee.findFirst({ where: { id: targetEmpId, workspaceId, deletedAt: null } }),
      this.prisma.hrmsExpenseCategory.findFirst({ where: { id: dto.categoryId, workspaceId, deletedAt: null, isActive: true } }),
    ]);
    if (!employee) throw new NotFoundException({ code: 'EMPLOYEE_NOT_FOUND', message: 'Employee not found.' });
    if (!category) throw new NotFoundException({ code: 'EXPENSE_CATEGORY_NOT_FOUND', message: 'Expense category not found.' });

    const amount = roundMoney(D(dto.amount), 'TWO_DECIMALS');
    if (category.perClaimLimit && amount.greaterThan(D(category.perClaimLimit))) {
      throw new BadRequestException({
        code: 'EXPENSE_CLAIM_LIMIT_EXCEEDED',
        message: `Claim amount ${toMoneyString(amount)} exceeds category per-claim limit of ${toMoneyString(category.perClaimLimit)}.`,
      });
    }

    const expenseDate = new Date(dto.expenseDate);
    if (category.monthlyLimit) {
      const monthStart = new Date(Date.UTC(expenseDate.getUTCFullYear(), expenseDate.getUTCMonth(), 1));
      const monthEnd = new Date(Date.UTC(expenseDate.getUTCFullYear(), expenseDate.getUTCMonth() + 1, 0, 23, 59, 59));
      const monthClaims = await this.prisma.hrmsExpenseClaim.findMany({
        where: {
          workspaceId,
          employeeId: employee.id,
          categoryId: category.id,
          status: { in: ['PENDING_APPROVAL', 'APPROVED', 'REIMBURSED'] },
          expenseDate: { gte: monthStart, lte: monthEnd },
        },
        select: { amount: true },
      });
      const used = monthClaims.reduce((acc, c) => acc.plus(D(c.amount)), D(0));
      if (used.plus(amount).greaterThan(D(category.monthlyLimit))) {
        throw new BadRequestException({
          code: 'EXPENSE_MONTHLY_LIMIT_EXCEEDED',
          message: `Monthly limit of ${toMoneyString(category.monthlyLimit)} exceeded for ${category.name} (already claimed ${toMoneyString(used)}).`,
        });
      }
    }

    if (category.requiresReceipt && amount.greaterThan(D(category.receiptRequiredAbove)) && !receiptFile) {
      // Allow creation without file only if receiptRequiredAbove isn't exceeded; if exceeded and file omitted, warn clearly or enforce when configured
      if (D(category.receiptRequiredAbove).greaterThan(0)) {
        throw new BadRequestException({
          code: 'RECEIPT_REQUIRED',
          message: `A supporting receipt is required for ${category.name} claims above ${toMoneyString(category.receiptRequiredAbove)}.`,
        });
      }
    }

    let receiptStorageKey: string | null = null;
    let receiptFileName: string | null = null;
    let receiptMimeType: string | null = null;

    if (receiptFile && this.storage) {
      const uploaded = await this.storage.uploadFile({
        workspaceId,
        ownerUserId: actorId,
        entityType: 'HRMS_PAYROLL_RECEIPT',
        entityId: employee.id,
        originalFileName: receiptFile.originalname || 'receipt.pdf',
        mimeType: receiptFile.mimetype || 'application/octet-stream',
        buffer: receiptFile.buffer,
        isPrivate: true,
      });
      receiptStorageKey = uploaded.storageKey;
      receiptFileName = receiptFile.originalname;
      receiptMimeType = receiptFile.mimetype;
    }

    const claimNumber = `EXP-${new Date().getUTCFullYear()}-${String(Date.now()).slice(-6)}`;
    const claim = await this.prisma.hrmsExpenseClaim.create({
      data: {
        workspaceId,
        claimNumber,
        employeeId: employee.id,
        userId: employee.userId,
        categoryId: category.id,
        title: dto.title.trim(),
        description: dto.description?.trim() || null,
        expenseDate,
        amount,
        payoutMode: dto.payoutMode || 'PAYROLL',
        receiptStorageKey,
        receiptFileName,
        receiptMimeType,
        status: 'PENDING_APPROVAL',
      },
      include: { category: { select: { code: true, name: true } } },
    });

    if (this.approvalEngine) {
      try {
        const approvalReq = await this.approvalEngine.submit(actorId, {
          workspaceId,
          checkpoint: 'STATUS',
          checkpointKey: `expense:${claim.id}`,
          module: 'HRMS',
          entityType: 'HRMS_EXPENSE_CLAIM',
          entityId: claim.id,
          departmentId: employee.departmentId || null,
          title: `Expense Claim ${claim.claimNumber}: ${claim.title} (${toMoneyString(amount)})`,
          remarks: dto.description || null,
          idempotencyKey: `hrms_expense:${claim.id}`,
          pendingChange: {
            type: 'HRMS_WORKFORCE',
            entityType: 'HRMS_EXPENSE_CLAIM',
            entityId: claim.id,
          },
          skipReadiness: true,
        });
        if (approvalReq?.id) {
          await this.prisma.hrmsExpenseClaim.update({
            where: { id: claim.id },
            data: { approvalRequestId: approvalReq.id },
          });
        }
      } catch {
        // Direct approval fallback
      }
    }

    await this.audit.log({
      workspaceId,
      actorId,
      employeeId: employee.id,
      category: 'EXPENSE',
      action: 'EXPENSE_CLAIM_SUBMITTED',
      resourceType: 'HrmsExpenseClaim',
      resourceId: claim.id,
      summary: `Submitted expense claim ${claim.claimNumber} for ${toMoneyString(amount)} (${category.name})`,
    });

    return { ...claim, amount: toMoneyString(claim.amount) };
  }

  async decideExpenseClaim(actorId: string, workspaceId: string, claimId: string, dto: DecideExpenseOrLoanDto) {
    const auth = await this.access.assertPayrollAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_EXPENSES_APPROVE, PermissionKey.HRMS_PAYROLL_APPROVE],
      { write: true, feature: 'hrms_expenses' },
    );

    const claim = await this.prisma.hrmsExpenseClaim.findFirst({
      where: { id: claimId, workspaceId },
      include: { employee: { select: { id: true, userId: true, fullName: true } } },
    });
    if (!claim) throw new NotFoundException({ code: 'EXPENSE_CLAIM_NOT_FOUND', message: 'Expense claim not found.' });
    if (claim.status !== 'PENDING_APPROVAL') {
      throw new BadRequestException({ code: 'EXPENSE_ALREADY_DECIDED', message: `Expense claim is already ${claim.status}.` });
    }
    if (claim.employee.userId === actorId && !auth.isOwner) {
      throw new ForbiddenException({ code: 'SELF_APPROVAL_BLOCKED', message: 'You cannot approve your own expense claim.' });
    }

    const visibleIds = await this.access.resolveVisibleEmployeeIds(actorId, workspaceId, auth.scope);
    if (visibleIds !== null && !visibleIds.includes(claim.employeeId)) {
      throw new ForbiddenException({ code: 'OUT_OF_SCOPE', message: 'This expense claim is outside your approval scope.' });
    }

    const approvedAmt =
      dto.decision === 'APPROVED'
        ? roundMoney(D(dto.approvedAmount ?? claim.amount), 'TWO_DECIMALS')
        : null;
    if (approvedAmt && approvedAmt.greaterThan(D(claim.amount))) {
      throw new BadRequestException({ code: 'INVALID_APPROVED_AMOUNT', message: 'Approved amount cannot exceed claimed amount.' });
    }

    return this.reconcileExpenseApproval(claim.id, dto.decision, actorId, dto.comment || null, approvedAmt);
  }

  async reconcileExpenseApproval(
    claimId: string,
    outcome: 'APPROVED' | 'REJECTED' | 'CANCELLED',
    actorId: string | null,
    comment?: string | null,
    approvedAmountOverride?: Prisma.Decimal | null,
  ) {
    const claim = await this.prisma.hrmsExpenseClaim.findUnique({ where: { id: claimId } });
    if (!claim || claim.status === outcome || claim.status === 'REIMBURSED') return claim;

    const updated = await this.prisma.hrmsExpenseClaim.update({
      where: { id: claim.id },
      data: {
        status: outcome,
        approvedAmount: outcome === 'APPROVED' ? (approvedAmountOverride ?? claim.amount) : null,
        reviewedById: actorId,
        reviewedAt: new Date(),
        reviewComment: comment || null,
      },
    });

    await this.audit.log({
      workspaceId: claim.workspaceId,
      actorId,
      employeeId: claim.employeeId,
      category: 'EXPENSE',
      action: `EXPENSE_CLAIM_${outcome}`,
      resourceType: 'HrmsExpenseClaim',
      resourceId: claim.id,
      summary: `Expense claim ${claim.claimNumber} ${outcome.toLowerCase()}`,
    });

    if (claim.userId && this.notifications) {
      await this.notifications
        .dispatch({
          eventKey: 'hrms.expense.decided',
          workspaceId: claim.workspaceId,
          actorId: actorId || claim.userId,
          targetUserId: claim.userId,
          variables: {
            claim_number: claim.claimNumber,
            decision_status: outcome,
            decision_reason: comment || '',
          },
        } as any)
        .catch(() => undefined);
    }

    return {
      ...updated,
      amount: toMoneyString(updated.amount),
      approvedAmount: updated.approvedAmount ? toMoneyString(updated.approvedAmount) : null,
    };
  }

  // ============================================================================
  // Salary Advances & Employee Loans
  // ============================================================================

  async listLoans(actorId: string, workspaceId: string, filters?: { employeeId?: string; status?: string }) {
    const auth = await this.access.assertPayrollAccess(
      actorId,
      workspaceId,
      [
        PermissionKey.HRMS_LOANS_MANAGE,
        PermissionKey.HRMS_PAYROLL_VIEW,
        PermissionKey.HRMS_PAYROLL_PREPARE,
        PermissionKey.HRMS_EXPENSES_APPLY,
      ],
      { feature: 'hrms_expenses', allowSelfServiceWhenRestricted: true },
    );

    const selfOnly = auth.matchedPermission === PermissionKey.HRMS_EXPENSES_APPLY;
    const me = selfOnly ? await this.access.resolveActorEmployee(actorId, workspaceId) : null;
    if (selfOnly && !me) return [];

    const visibleIds = selfOnly
      ? [me!.id]
      : await this.access.resolveVisibleEmployeeIds(actorId, workspaceId, auth.scope);
    if (visibleIds !== null && visibleIds.length === 0) return [];
    if (filters?.employeeId && visibleIds !== null && !visibleIds.includes(filters.employeeId)) {
      return [];
    }

    const rows = await this.prisma.hrmsLoanAdvance.findMany({
      where: {
        workspaceId,
        ...(filters?.employeeId
          ? { employeeId: filters.employeeId }
          : visibleIds !== null
            ? { employeeId: { in: visibleIds } }
            : {}),
        ...(filters?.status && filters.status !== 'ALL' ? { status: filters.status } : {}),
      },
      include: {
        employee: { select: { id: true, employeeCode: true, fullName: true } },
        repayments: { orderBy: { installmentNumber: 'asc' } },
      },
      orderBy: { createdAt: 'desc' },
    });

    return rows.map((l) => ({
      ...l,
      principalAmount: toMoneyString(l.principalAmount),
      interestRateAnnualPct: l.interestRateAnnualPct.toString(),
      totalPayableAmount: toMoneyString(l.totalPayableAmount),
      installmentAmount: toMoneyString(l.installmentAmount),
      recoveredAmount: toMoneyString(l.recoveredAmount),
      outstandingBalance: toMoneyString(l.outstandingBalance),
      repayments: l.repayments.map((r) => ({
        ...r,
        scheduledAmount: toMoneyString(r.scheduledAmount),
        principalComponent: toMoneyString(r.principalComponent),
        interestComponent: toMoneyString(r.interestComponent),
        deductedAmount: toMoneyString(r.deductedAmount),
        balanceAfter: toMoneyString(r.balanceAfter),
      })),
    }));
  }

  async createLoanOrAdvance(actorId: string, workspaceId: string, dto: CreateLoanAdvanceDto) {
    const auth = await this.access.assertPayrollAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_LOANS_MANAGE, PermissionKey.HRMS_EXPENSES_APPLY],
      { write: true, feature: 'hrms_expenses' },
    );

    const me = await this.access.resolveActorEmployee(actorId, workspaceId);
    const targetEmpId = dto.employeeId || me?.id;
    if (!targetEmpId) {
      throw new BadRequestException({ code: 'EMPLOYEE_PROFILE_REQUIRED', message: 'Employee profile is required.' });
    }
    if ((!me || targetEmpId !== me.id) && auth.matchedPermission === PermissionKey.HRMS_EXPENSES_APPLY && !auth.isOwner) {
      throw new ForbiddenException({ code: 'LOAN_SELF_ONLY', message: 'You can only request a salary advance or loan for yourself.' });
    }
    if (!auth.isOwner && (!me || targetEmpId !== me.id)) {
      const visible = await this.access.resolveVisibleEmployeeIds(actorId, workspaceId, auth.scope);
      if (visible !== null && !visible.includes(targetEmpId)) {
        throw new ForbiddenException({ code: 'LOAN_SCOPE_DENIED', message: 'You cannot request a salary advance or loan outside your authorized scope.' });
      }
    }

    const employee = await this.prisma.employee.findFirst({ where: { id: targetEmpId, workspaceId, deletedAt: null } });
    if (!employee) throw new NotFoundException({ code: 'EMPLOYEE_NOT_FOUND', message: 'Employee not found.' });

    const schedule = buildLoanSchedule({
      principalAmount: dto.principalAmount,
      interestRateAnnualPct: dto.loanType === 'SALARY_ADVANCE' ? 0 : (dto.interestRateAnnualPct ?? 0),
      interestMethod: (dto.loanType === 'SALARY_ADVANCE' ? 'ZERO' : (dto.interestMethod || 'ZERO')) as any,
      installmentCount: dto.installmentCount,
      startPeriodKey: dto.repaymentStartPeriod,
    });

    const loanNumber = `${dto.loanType === 'SALARY_ADVANCE' ? 'ADV' : 'LN'}-${new Date().getUTCFullYear()}-${String(Date.now()).slice(-6)}`;
    const loan = await this.prisma.hrmsLoanAdvance.create({
      data: {
        workspaceId,
        loanNumber,
        employeeId: employee.id,
        userId: employee.userId,
        loanType: dto.loanType,
        title: dto.title.trim(),
        reason: dto.reason?.trim() || null,
        principalAmount: roundMoney(D(dto.principalAmount), 'TWO_DECIMALS'),
        interestRateAnnualPct: D(dto.loanType === 'SALARY_ADVANCE' ? 0 : (dto.interestRateAnnualPct ?? 0)),
        interestMethod: dto.loanType === 'SALARY_ADVANCE' ? 'ZERO' : (dto.interestMethod || 'ZERO'),
        totalPayableAmount: schedule.totalPayableAmount,
        installmentCount: dto.installmentCount,
        installmentAmount: schedule.installmentAmount,
        repaymentStartPeriod: dto.repaymentStartPeriod,
        recoveredAmount: D(0),
        outstandingBalance: schedule.totalPayableAmount,
        status: 'PENDING_APPROVAL',
      },
    });

    if (this.approvalEngine) {
      try {
        const req = await this.approvalEngine.submit(actorId, {
          workspaceId,
          checkpoint: 'STATUS',
          checkpointKey: `loan:${loan.id}`,
          module: 'HRMS',
          entityType: 'HRMS_LOAN_ADVANCE',
          entityId: loan.id,
          departmentId: employee.departmentId || null,
          title: `${dto.loanType === 'SALARY_ADVANCE' ? 'Salary Advance' : 'Employee Loan'} ${loan.loanNumber}: ${toMoneyString(loan.principalAmount)}`,
          remarks: dto.reason || null,
          idempotencyKey: `hrms_loan:${loan.id}`,
          pendingChange: {
            type: 'HRMS_WORKFORCE',
            entityType: 'HRMS_LOAN_ADVANCE',
            entityId: loan.id,
          },
          skipReadiness: true,
        });
        if (req?.id) {
          await this.prisma.hrmsLoanAdvance.update({ where: { id: loan.id }, data: { approvalRequestId: req.id } });
        }
      } catch {
        // Direct approval fallback
      }
    }

    await this.audit.log({
      workspaceId,
      actorId,
      employeeId: employee.id,
      category: 'PAYROLL',
      action: 'LOAN_ADVANCE_REQUESTED',
      resourceType: 'HrmsLoanAdvance',
      resourceId: loan.id,
      summary: `Requested ${loan.loanType} ${loan.loanNumber} (${toMoneyString(loan.principalAmount)} over ${loan.installmentCount} installments)`,
    });

    return {
      ...loan,
      principalAmount: toMoneyString(loan.principalAmount),
      totalPayableAmount: toMoneyString(loan.totalPayableAmount),
      installmentAmount: toMoneyString(loan.installmentAmount),
      outstandingBalance: toMoneyString(loan.outstandingBalance),
      schedulePreview: schedule.rows.map((r) => ({
        installmentNumber: r.installmentNumber,
        periodKey: r.periodKey,
        scheduledAmount: toMoneyString(r.scheduledAmount),
        principalComponent: toMoneyString(r.principalComponent),
        interestComponent: toMoneyString(r.interestComponent),
        balanceAfter: toMoneyString(r.balanceAfter),
      })),
    };
  }

  async decideLoanOrAdvance(actorId: string, workspaceId: string, loanId: string, dto: DecideExpenseOrLoanDto) {
    const auth = await this.access.assertPayrollAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_LOANS_MANAGE, PermissionKey.HRMS_PAYROLL_APPROVE],
      { write: true, feature: 'hrms_expenses' },
    );
    const loan = await this.prisma.hrmsLoanAdvance.findFirst({
      where: { id: loanId, workspaceId },
      include: { employee: { select: { userId: true } } },
    });
    if (!loan) throw new NotFoundException({ code: 'LOAN_NOT_FOUND', message: 'Loan/advance record not found.' });
    if (loan.employee?.userId === actorId && !auth.isOwner) {
      throw new ForbiddenException({
        code: 'SELF_APPROVAL_BLOCKED',
        message: 'You cannot approve or reject your own loan or advance request.',
      });
    }
    const visibleIds = await this.access.resolveVisibleEmployeeIds(actorId, workspaceId, auth.scope);
    if (visibleIds !== null && !visibleIds.includes(loan.employeeId)) {
      throw new ForbiddenException({ code: 'OUT_OF_SCOPE', message: 'This loan or advance request is outside your scope.' });
    }
    if (loan.status !== 'PENDING_APPROVAL') {
      throw new BadRequestException({ code: 'LOAN_ALREADY_DECIDED', message: `Loan is already ${loan.status}.` });
    }
    return this.reconcileLoanApproval(loan.id, dto.decision, actorId, dto.comment || null);
  }

  async reconcileLoanApproval(
    loanId: string,
    outcome: 'APPROVED' | 'REJECTED' | 'CANCELLED',
    actorId: string | null,
    comment?: string | null,
  ) {
    const loan = await this.prisma.hrmsLoanAdvance.findUnique({ where: { id: loanId } });
    if (!loan || loan.status !== 'PENDING_APPROVAL') return loan;

    const updated = await this.prisma.$transaction(async (tx) => {
      if (outcome === 'APPROVED') {
        const schedule = buildLoanSchedule({
          principalAmount: loan.principalAmount,
          interestRateAnnualPct: loan.interestRateAnnualPct,
          interestMethod: loan.interestMethod as any,
          installmentCount: loan.installmentCount,
          startPeriodKey: loan.repaymentStartPeriod,
        });
        for (const r of schedule.rows) {
          await tx.hrmsLoanRepayment.upsert({
            where: { loanId_installmentNumber: { loanId: loan.id, installmentNumber: r.installmentNumber } },
            create: {
              workspaceId: loan.workspaceId,
              loanId: loan.id,
              employeeId: loan.employeeId,
              installmentNumber: r.installmentNumber,
              periodKey: r.periodKey,
              scheduledAmount: r.scheduledAmount,
              principalComponent: r.principalComponent,
              interestComponent: r.interestComponent,
              balanceAfter: r.balanceAfter,
              status: 'SCHEDULED',
            },
            update: {},
          });
        }
        return tx.hrmsLoanAdvance.update({
          where: { id: loan.id },
          data: {
            status: 'ACTIVE',
            approvedById: actorId,
            approvedAt: new Date(),
            disbursedAt: new Date(),
          },
        });
      }

      return tx.hrmsLoanAdvance.update({
        where: { id: loan.id },
        data: { status: outcome },
      });
    });

    await this.audit.log({
      workspaceId: loan.workspaceId,
      actorId,
      employeeId: loan.employeeId,
      category: 'PAYROLL',
      action: `LOAN_ADVANCE_${outcome}`,
      resourceType: 'HrmsLoanAdvance',
      resourceId: loan.id,
      summary: `Loan/Advance ${loan.loanNumber} ${outcome.toLowerCase()}`,
    });

    if (loan.userId && this.notifications) {
      await this.notifications
        .dispatch({
          eventKey: 'hrms.loan.decided',
          workspaceId: loan.workspaceId,
          actorId: actorId || loan.userId,
          targetUserId: loan.userId,
          variables: {
            loan_number: loan.loanNumber,
            decision_status: outcome,
            decision_reason: comment || '',
          },
        } as any)
        .catch(() => undefined);
    }

    return updated;
  }

  // ============================================================================
  // Benefits, Insurance & Employee Eligibility
  // ============================================================================

  async listBenefits(actorId: string, workspaceId: string) {
    const auth = await this.access.assertPayrollAccess(
      actorId,
      workspaceId,
      [
        PermissionKey.HRMS_LOANS_MANAGE,
        PermissionKey.HRMS_PAYROLL_VIEW,
        PermissionKey.HRMS_EXPENSES_APPLY,
      ],
      { feature: 'hrms_expenses', allowSelfServiceWhenRestricted: true },
    );
    const selfOnly = auth.matchedPermission === PermissionKey.HRMS_EXPENSES_APPLY;
    const me = selfOnly ? await this.access.resolveActorEmployee(actorId, workspaceId) : null;
    const visibleIds = selfOnly
      ? [me?.id || '__none__']
      : await this.access.resolveVisibleEmployeeIds(actorId, workspaceId, auth.scope);

    const [plans, enrollments] = await Promise.all([
      this.prisma.hrmsBenefitPlan.findMany({
        where: { workspaceId, deletedAt: null },
        orderBy: { name: 'asc' },
      }),
      visibleIds !== null && visibleIds.length === 0
        ? Promise.resolve([])
        : this.prisma.hrmsEmployeeBenefitEnrollment.findMany({
            where: {
              workspaceId,
              ...(visibleIds !== null ? { employeeId: { in: visibleIds } } : {}),
            },
        include: {
          employee: { select: { id: true, employeeCode: true, fullName: true } },
          benefitPlan: { select: { id: true, code: true, name: true, benefitType: true, providerName: true } },
        },
        orderBy: { effectiveFrom: 'desc' },
      }),
    ]);

    return {
      plans: plans.map((p) => ({
        ...p,
        employerMonthlyCost: toMoneyString(p.employerMonthlyCost),
        employeeMonthlyDeduction: toMoneyString(p.employeeMonthlyDeduction),
        coverageAmount: p.coverageAmount ? toMoneyString(p.coverageAmount) : null,
      })),
      enrollments: enrollments.map((e) => ({
        ...e,
        employerMonthlyAmount: toMoneyString(e.employerMonthlyAmount),
        employeeMonthlyDeduction: toMoneyString(e.employeeMonthlyDeduction),
      })),
    };
  }

  async upsertBenefitPlan(actorId: string, workspaceId: string, dto: UpsertBenefitPlanDto) {
    await this.access.assertPayrollAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_LOANS_MANAGE, PermissionKey.HRMS_PAYROLL_SETTINGS_MANAGE],
      { write: true, feature: 'hrms_expenses' },
    );
    const code = dto.code.trim().toUpperCase().replace(/[^A-Z0-9_]/g, '_');
    const data = {
      code,
      name: dto.name.trim(),
      benefitType: dto.benefitType || 'HEALTH_INSURANCE',
      providerName: dto.providerName?.trim() || null,
      description: dto.description?.trim() || null,
      employerMonthlyCost: D(dto.employerMonthlyCost ?? 0),
      employeeMonthlyDeduction: D(dto.employeeMonthlyDeduction ?? 0),
      coverageAmount: dto.coverageAmount !== null && dto.coverageAmount !== undefined ? D(dto.coverageAmount) : null,
      isTaxableBenefit: dto.isTaxableBenefit ?? false,
      eligibilityRules: (dto.eligibilityRules ?? undefined) as Prisma.InputJsonValue | undefined,
      isActive: dto.isActive ?? true,
    };

    const row = dto.id
      ? this.tenantSecurity
        ? await this.tenantSecurity.atomicUpdateInWorkspace<any>('hrmsBenefitPlan', dto.id, workspaceId, data, {
            resourceLabel: 'Benefit plan',
            code: 'BENEFIT_PLAN_NOT_FOUND',
          })
        : await (async () => {
            const existingPlan = await this.prisma.hrmsBenefitPlan.findFirst({ where: { id: dto.id, workspaceId } });
            if (!existingPlan) throw new NotFoundException({ code: 'BENEFIT_PLAN_NOT_FOUND', message: 'Benefit plan not found.' });
            return this.prisma.hrmsBenefitPlan.update({ where: { id: existingPlan.id }, data });
          })()
      : await this.prisma.hrmsBenefitPlan.upsert({
          where: { workspaceId_code: { workspaceId, code } },
          create: { workspaceId, ...data },
          update: data,
        });

    return row;
  }

  async enrollEmployeeBenefit(actorId: string, workspaceId: string, dto: EnrollEmployeeBenefitDto) {
    const auth = await this.access.assertPayrollAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_LOANS_MANAGE, PermissionKey.HRMS_COMPENSATION_MANAGE],
      { write: true, feature: 'hrms_expenses' },
    );

    const [employee, plan] = await Promise.all([
      this.prisma.employee.findFirst({ where: { id: dto.employeeId, workspaceId, deletedAt: null } }),
      this.prisma.hrmsBenefitPlan.findFirst({ where: { id: dto.benefitPlanId, workspaceId, deletedAt: null, isActive: true } }),
    ]);
    if (!employee) throw new NotFoundException({ code: 'EMPLOYEE_NOT_FOUND', message: 'Employee not found.' });
    if (!plan) throw new NotFoundException({ code: 'BENEFIT_PLAN_NOT_FOUND', message: 'Benefit plan not found.' });
    if (!auth.isOwner && auth.scope !== PermissionScope.ALL) {
      const visible = await this.access.resolveVisibleEmployeeIds(actorId, workspaceId, auth.scope);
      if (visible !== null && !visible.includes(employee.id)) {
        throw new ForbiddenException({
          code: 'BENEFIT_SCOPE_DENIED',
          message: 'You cannot enroll employees outside your authorized scope.',
        });
      }
    }

    // Validate eligibility rules if configured
    const rules = (plan.eligibilityRules as Record<string, any> | null) || null;
    if (rules) {
      if (Array.isArray(rules.employmentTypes) && rules.employmentTypes.length > 0) {
        if (!rules.employmentTypes.includes(employee.employmentType)) {
          throw new BadRequestException({
            code: 'BENEFIT_INELIGIBLE',
            message: `Employment type ${employee.employmentType} is not eligible for ${plan.name}.`,
          });
        }
      }
      if (typeof rules.minTenureMonths === 'number' && rules.minTenureMonths > 0 && employee.joiningDate) {
        const tenureMonths = Math.floor((Date.now() - employee.joiningDate.getTime()) / (30.4375 * 86_400_000));
        if (tenureMonths < rules.minTenureMonths) {
          throw new BadRequestException({
            code: 'BENEFIT_TENURE_INELIGIBLE',
            message: `Employee requires at least ${rules.minTenureMonths} months tenure for ${plan.name}.`,
          });
        }
      }
    }

    const row = await this.prisma.hrmsEmployeeBenefitEnrollment.upsert({
      where: { benefitPlanId_employeeId: { benefitPlanId: plan.id, employeeId: employee.id } },
      create: {
        workspaceId,
        employeeId: employee.id,
        benefitPlanId: plan.id,
        status: dto.status || 'ENROLLED',
        effectiveFrom: new Date(dto.effectiveFrom),
        effectiveTo: dto.effectiveTo ? new Date(dto.effectiveTo) : null,
        employerMonthlyAmount: D(dto.employerMonthlyAmount ?? plan.employerMonthlyCost),
        employeeMonthlyDeduction: D(dto.employeeMonthlyDeduction ?? plan.employeeMonthlyDeduction),
        policyMemberNumber: dto.policyMemberNumber?.trim() || null,
        dependents: (dto.dependents ?? undefined) as Prisma.InputJsonValue | undefined,
        enrolledById: actorId,
      },
      update: {
        status: dto.status || 'ENROLLED',
        effectiveFrom: new Date(dto.effectiveFrom),
        effectiveTo: dto.effectiveTo ? new Date(dto.effectiveTo) : null,
        employerMonthlyAmount: D(dto.employerMonthlyAmount ?? plan.employerMonthlyCost),
        employeeMonthlyDeduction: D(dto.employeeMonthlyDeduction ?? plan.employeeMonthlyDeduction),
        policyMemberNumber: dto.policyMemberNumber?.trim() || null,
        dependents: (dto.dependents ?? undefined) as Prisma.InputJsonValue | undefined,
      },
    });

    await this.audit.log({
      workspaceId,
      actorId,
      employeeId: employee.id,
      category: 'COMPENSATION',
      action: 'BENEFIT_ENROLLMENT_SAVED',
      resourceType: 'HrmsEmployeeBenefitEnrollment',
      resourceId: row.id,
      summary: `Updated benefit enrollment ${plan.code} (${row.status}) for ${employee.employeeCode}`,
    });

    return row;
  }
}
