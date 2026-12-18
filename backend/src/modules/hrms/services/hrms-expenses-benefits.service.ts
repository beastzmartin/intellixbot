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
import * as crypto from 'crypto';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../core/database/prisma.service';
import { PlatformStorageService } from '../../integrations/platform-storage.service';
import { ApprovalEngineService } from '../../approvals/services/approval-engine.service';
import { decideLinkedApproval } from '../../approvals/services/linked-approval.helper';
import { NotificationEngineService } from '../../notifications/services/notification-engine.service';
import { PermissionKey, PermissionScope } from '../../rbac/constants/permissions.constant';
import { TenantSecurityService } from '../../rbac/services/tenant-security.service';
import {
  assertAuthoritativeLinkedApproval,
  assertExpenseReviewPayloadMatches,
  computeExpenseReviewPayloadHash,
  computeLoanReviewPayloadHash,
  deterministicHrEventId,
  deterministicSubmissionCode,
  submitLinkedApprovalInTx,
} from '../domain/hr-approval-consistency';
import { D, buildLoanSchedule, roundMoney, toMoneyString } from '../domain/payroll-calculator';
import { assertPayrollMakerCheckerIndependence } from '../domain/payroll-maker-checker';
import {
  CreateExpenseClaimDto,
  CreateLoanAdvanceDto,
  DecideBenefitEnrollmentDto,
  DecideExpenseOrLoanDto,
  EnrollEmployeeBenefitDto,
  UpdatePendingExpenseClaimDto,
  UpsertBenefitPlanDto,
  UpsertExpenseCategoryDto,
} from '../dto/hrms-payroll.dto';
import { HrmsAccessService } from './hrms-access.service';
import { HrmsAuditService, LogHrmsAuditInput } from './hrms-audit.service';

const DEFAULT_EXPENSE_CATEGORIES = [
  { code: 'TRAVEL', name: 'Business Travel', categoryType: 'TRAVEL', perClaimLimit: 25000, monthlyLimit: 75000, requiresReceipt: true, receiptRequiredAbove: 500, isTaxExempt: true },
  { code: 'MEALS', name: 'Meals & Client Hospitality', categoryType: 'MEALS', perClaimLimit: 5000, monthlyLimit: 15000, requiresReceipt: true, receiptRequiredAbove: 200, isTaxExempt: true },
  { code: 'ACCOMMODATION', name: 'Hotel & Lodging', categoryType: 'ACCOMMODATION', perClaimLimit: 30000, monthlyLimit: 90000, requiresReceipt: true, receiptRequiredAbove: 0, isTaxExempt: true },
  { code: 'INTERNET', name: 'Internet & Communication', categoryType: 'COMMUNICATION', perClaimLimit: 3000, monthlyLimit: 3000, requiresReceipt: true, receiptRequiredAbove: 0, isTaxExempt: true },
  { code: 'MEDICAL', name: 'Medical Reimbursement', categoryType: 'MEDICAL', perClaimLimit: 15000, monthlyLimit: 30000, requiresReceipt: true, receiptRequiredAbove: 0, isTaxExempt: true },
] as const;

export interface ReconcileLinkedContext {
  workspaceId?: string;
  approvalRequestId?: string | null;
  fromApprovalCallback?: boolean;
  fromLinkedDecision?: boolean;
  expectedAmount?: number | string | null;
  expectedReviewHash?: string | null;
}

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

  private async runInTransaction<T>(fn: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
    if (typeof (this.prisma as any).$transaction === 'function') {
      return this.prisma.$transaction(fn);
    }
    return fn(this.prisma as unknown as Prisma.TransactionClient);
  }

  private async acquireHrLock(tx: Prisma.TransactionClient, namespace: string, workspaceId: string, key: string): Promise<void> {
    if (typeof (tx as any).$executeRaw === 'function') {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`${namespace}:${workspaceId}`}), hashtext(${key}))`;
    }
  }

  private async logAuditInTx(tx: Prisma.TransactionClient, input: LogHrmsAuditInput): Promise<void> {
    if (typeof (this.audit as any).logInTx === 'function' && (tx as any).hrmsAuditLog) {
      await this.audit.logInTx(tx, input);
    } else if (typeof (this.audit as any).log === 'function') {
      await this.audit.log(input);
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

  private async resolveInitiatorsFromAuditOrApproval(
    tx: Prisma.TransactionClient,
    params: {
      workspaceId: string;
      resourceType: string;
      resourceId: string;
      action: string;
      approvalRequestId?: string | null;
      fallbackUserId?: string | null;
    },
  ): Promise<string[]> {
    const ids: string[] = [];
    if (params.fallbackUserId) ids.push(params.fallbackUserId);
    if (params.approvalRequestId && (tx as any).approvalRequest?.findFirst) {
      const req = await (tx as any).approvalRequest.findFirst({
        where: { id: params.approvalRequestId, workspaceId: params.workspaceId },
        select: { requestedById: true },
      });
      if (req?.requestedById) ids.push(req.requestedById);
    }
    if ((tx as any).hrmsAuditLog?.findFirst) {
      const submitAudit = await (tx as any).hrmsAuditLog.findFirst({
        where: {
          workspaceId: params.workspaceId,
          resourceType: params.resourceType,
          resourceId: params.resourceId,
          action: params.action,
        },
        orderBy: { createdAt: 'desc' },
        select: { actorId: true },
      });
      if (submitAudit?.actorId) ids.push(submitAudit.actorId);
    }
    return ids;
  }

  private serializeExpenseClaim(r: any) {
    return {
      ...r,
      amount: toMoneyString(r.amount),
      approvedAmount: r.approvedAmount ? toMoneyString(r.approvedAmount) : null,
      reviewPayloadHash: computeExpenseReviewPayloadHash({
        workspaceId: r.workspaceId,
        claimId: r.id,
        employeeId: r.employeeId,
        categoryId: r.categoryId,
        amount: r.amount,
        currency: r.currency || 'INR',
        payoutMode: r.payoutMode || 'PAYROLL',
      }),
      reimbursementStatus: r.status === 'REIMBURSED' ? 'REIMBURSED' : r.status === 'APPROVED' ? 'REIMBURSEMENT_PENDING' : r.status,
      ...(r.category
        ? {
            category: {
              ...r.category,
              perClaimLimit: r.category.perClaimLimit ? toMoneyString(r.category.perClaimLimit) : null,
            },
          }
        : {}),
    };
  }

  private serializeLoan(l: any) {
    return {
      ...l,
      principalAmount: toMoneyString(l.principalAmount),
      interestRateAnnualPct: l.interestRateAnnualPct.toString(),
      totalPayableAmount: toMoneyString(l.totalPayableAmount),
      installmentAmount: toMoneyString(l.installmentAmount),
      recoveredAmount: toMoneyString(l.recoveredAmount),
      outstandingBalance: toMoneyString(l.outstandingBalance),
      disbursementStatus: l.disbursedAt
        ? 'DISBURSED'
        : l.status === 'ACTIVE' || l.status === 'APPROVED'
          ? 'APPROVED_PENDING_DISBURSEMENT'
          : l.status,
      reviewPayloadHash: computeLoanReviewPayloadHash({
        workspaceId: l.workspaceId,
        loanId: l.id,
        employeeId: l.employeeId,
        loanType: l.loanType,
        principalAmount: l.principalAmount,
        interestRateAnnualPct: l.interestRateAnnualPct,
        interestMethod: l.interestMethod,
        installmentCount: l.installmentCount,
        repaymentStartPeriod: l.repaymentStartPeriod,
      }),
      ...(Array.isArray(l.repayments)
        ? {
            repayments: l.repayments.map((r: any) => ({
              ...r,
              scheduledAmount: toMoneyString(r.scheduledAmount),
              principalComponent: toMoneyString(r.principalComponent),
              interestComponent: toMoneyString(r.interestComponent),
              deductedAmount: toMoneyString(r.deductedAmount),
              balanceAfter: toMoneyString(r.balanceAfter),
            })),
          }
        : {}),
    };
  }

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
        employee: { select: { id: true, userId: true, employeeCode: true, fullName: true, departmentId: true } },
        category: { select: { id: true, code: true, name: true, categoryType: true, perClaimLimit: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: 200,
    });

    return rows.map((r) => this.serializeExpenseClaim(r));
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
          dto.employeeId
            ? [PermissionKey.HRMS_PAYROLL_PREPARE, PermissionKey.HRMS_EXPENSES_APPLY]
            : [PermissionKey.HRMS_EXPENSES_APPLY, PermissionKey.HRMS_PAYROLL_PREPARE],
          { write: true, feature: 'hrms_expenses' },
        );

    const me = await this.access.resolveActorEmployee(actorId, workspaceId);
    const targetEmpId = internalOpts?.workplaceSelfService ? me?.id : (dto.employeeId || me?.id);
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
      if (D(category.receiptRequiredAbove).greaterThan(0)) {
        throw new BadRequestException({
          code: 'RECEIPT_REQUIRED',
          message: `A supporting receipt is required for ${category.name} claims above ${toMoneyString(category.receiptRequiredAbove)}.`,
        });
      }
    }

    const idemKey = dto.idempotencyKey?.trim() || null;
    const claimNumber = idemKey
      ? deterministicSubmissionCode('EXP', workspaceId, employee.id, idemKey)
      : `EXP-${new Date().getUTCFullYear()}-${String(Date.now()).slice(-6)}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
    const payoutMode = dto.payoutMode || 'PAYROLL';

    // Check lost-response idempotency replay before uploading files
    if (idemKey) {
      const preExisting = await this.prisma.hrmsExpenseClaim.findUnique({
        where: { workspaceId_claimNumber: { workspaceId, claimNumber } },
        include: { category: { select: { code: true, name: true } } },
      });
      if (preExisting) {
        if (
          preExisting.employeeId !== employee.id ||
          preExisting.categoryId !== category.id ||
          !roundMoney(D(preExisting.amount), 'TWO_DECIMALS').equals(amount) ||
          preExisting.payoutMode !== payoutMode ||
          preExisting.title !== dto.title.trim()
        ) {
          throw new ConflictException({
            code: 'IDEMPOTENCY_KEY_CONFLICT',
            message: 'Idempotency key was already used for a different expense claim payload.',
          });
        }
        return this.serializeExpenseClaim(preExisting);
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

    const created = await this.runInTransaction(async (tx) => {
      if (idemKey) {
        await this.acquireHrLock(tx, 'hrms_expense_sub', workspaceId, claimNumber);
        const existing = await tx.hrmsExpenseClaim.findUnique({
          where: { workspaceId_claimNumber: { workspaceId, claimNumber } },
          include: { category: { select: { code: true, name: true } } },
        });
        if (existing) {
          if (
            existing.employeeId !== employee.id ||
            existing.categoryId !== category.id ||
            !roundMoney(D(existing.amount), 'TWO_DECIMALS').equals(amount) ||
            existing.payoutMode !== payoutMode ||
            existing.title !== dto.title.trim()
          ) {
            throw new ConflictException({
              code: 'IDEMPOTENCY_KEY_CONFLICT',
              message: 'Idempotency key was already used for a different expense claim payload.',
            });
          }
          return existing;
        }
      }

      const claim = await tx.hrmsExpenseClaim.create({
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
          payoutMode,
          receiptStorageKey,
          receiptFileName,
          receiptMimeType,
          status: 'PENDING_APPROVAL',
        },
        include: { category: { select: { code: true, name: true } } },
      });

      const reviewPayloadHash = computeExpenseReviewPayloadHash({
        workspaceId,
        claimId: claim.id,
        employeeId: employee.id,
        categoryId: category.id,
        amount,
        currency: claim.currency,
        payoutMode,
      });

      const submitRes = await submitLinkedApprovalInTx(
        this.approvalEngine as any,
        actorId,
        {
          workspaceId,
          checkpoint: 'STATUS',
          checkpointKey: `expense:${claim.id}`,
          module: 'HRMS',
          entityType: 'HRMS_EXPENSE_CLAIM',
          entityId: claim.id,
          departmentId: employee.departmentId || null,
          title: `Expense Claim ${claim.claimNumber}: ${claim.title} (${toMoneyString(amount)})`,
          remarks: dto.description || null,
          idempotencyKey: idemKey ? `hrms_expense:${workspaceId}:${idemKey}` : `hrms_expense:${claim.id}:c1`,
          pendingChange: {
            type: 'HRMS_WORKFORCE',
            entityType: 'HRMS_EXPENSE_CLAIM',
            entityId: claim.id,
            reviewedAmount: toMoneyString(amount),
            reviewPayloadHash,
            submittedByUserId: actorId,
          },
          skipReadiness: true,
        },
        tx,
      );

      let finalClaim: any = claim;
      if (submitRes.mode === 'WORKFLOW_LINKED' && submitRes.request) {
        if (submitRes.request.workspaceId && submitRes.request.workspaceId !== workspaceId) {
          throw new ForbiddenException({
            code: 'APPROVAL_LINKAGE_MISMATCH',
            message: 'Linked approval request workspace mismatch.',
          });
        }
        finalClaim = await tx.hrmsExpenseClaim.update({
          where: { id: claim.id },
          data: { approvalRequestId: submitRes.request.id },
          include: { category: { select: { code: true, name: true } } },
        });
      }

      await this.logAuditInTx(tx, {
        workspaceId,
        actorId,
        employeeId: employee.id,
        category: 'EXPENSE',
        action: 'EXPENSE_CLAIM_SUBMITTED',
        resourceType: 'HrmsExpenseClaim',
        resourceId: claim.id,
        summary: `Submitted expense claim ${claim.claimNumber} for ${toMoneyString(amount)} (${category.name})`,
        metadata: {
          reviewPayloadHash,
          linkedWorkflowMode: submitRes.mode,
          approvalRequestId: finalClaim.approvalRequestId || null,
          idempotencyKey: idemKey,
        },
      });

      return finalClaim;
    });

    if (created.approvalRequestId && typeof this.approvalEngine?.applyQueued === 'function') {
      await this.approvalEngine.applyQueued(created.approvalRequestId).catch(() => undefined);
    }

    return this.serializeExpenseClaim(created);
  }

  async updatePendingExpenseClaim(
    actorId: string,
    workspaceId: string,
    claimId: string,
    dto: UpdatePendingExpenseClaimDto,
  ) {
    const auth = await this.access.assertPayrollAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_EXPENSES_APPLY, PermissionKey.HRMS_PAYROLL_PREPARE],
      { write: true, feature: 'hrms_expenses' },
    );

    const updated = await this.runInTransaction(async (tx) => {
      await this.acquireHrLock(tx, 'hrms_expense', workspaceId, claimId);
      const claim = await tx.hrmsExpenseClaim.findFirst({
        where: { id: claimId, workspaceId },
        include: {
          employee: { select: { id: true, userId: true, departmentId: true } },
          category: { select: { code: true, name: true, perClaimLimit: true } },
        },
      });
      if (!claim) throw new NotFoundException({ code: 'EXPENSE_CLAIM_NOT_FOUND', message: 'Expense claim not found.' });

      const visible = await this.access.resolveVisibleEmployeeIds(actorId, workspaceId, auth.scope);
      if (claim.employee.userId !== actorId && visible !== null && !visible.includes(claim.employeeId)) {
        throw new ForbiddenException({ code: 'EXPENSE_SCOPE_DENIED', message: 'This expense claim is outside your scope.' });
      }
      if (claim.status !== 'PENDING_APPROVAL') {
        throw new ConflictException({
          code: 'EXPENSE_ALREADY_DECIDED',
          message: `Cannot edit expense claim in status ${claim.status}.`,
        });
      }

      const nextAmount = dto.amount !== undefined ? roundMoney(D(dto.amount), 'TWO_DECIMALS') : claim.amount;
      if (claim.category?.perClaimLimit && nextAmount.greaterThan(D(claim.category.perClaimLimit))) {
        throw new BadRequestException({
          code: 'EXPENSE_CLAIM_LIMIT_EXCEEDED',
          message: `Claim amount ${toMoneyString(nextAmount)} exceeds category limit.`,
        });
      }
      const nextTitle = dto.title !== undefined ? dto.title.trim() : claim.title;
      const nextDesc = dto.description !== undefined ? dto.description.trim() || null : claim.description;
      const nextPayout = dto.payoutMode || claim.payoutMode;

      const claimRes = await tx.hrmsExpenseClaim.updateMany({
        where: { id: claim.id, workspaceId, status: 'PENDING_APPROVAL' },
        data: {
          title: nextTitle,
          description: nextDesc,
          amount: nextAmount,
          payoutMode: nextPayout,
        },
      });
      if (claimRes.count !== 1) {
        throw new ConflictException({ code: 'EXPENSE_ALREADY_DECIDED', message: 'Expense claim was decided concurrently.' });
      }

      const nextHash = computeExpenseReviewPayloadHash({
        workspaceId,
        claimId: claim.id,
        employeeId: claim.employeeId,
        categoryId: claim.categoryId,
        amount: nextAmount,
        currency: claim.currency,
        payoutMode: nextPayout,
      });

      if (claim.approvalRequestId) {
        await tx.approvalRequest.updateMany({
          where: { id: claim.approvalRequestId, workspaceId, status: { in: ['PENDING', 'IN_REVIEW'] } },
          data: {
            title: `Expense Claim ${claim.claimNumber}: ${nextTitle} (${toMoneyString(nextAmount)})`,
            pendingChange: {
              type: 'HRMS_WORKFORCE',
              entityType: 'HRMS_EXPENSE_CLAIM',
              entityId: claim.id,
              reviewedAmount: toMoneyString(nextAmount),
              reviewPayloadHash: nextHash,
              submittedByUserId: actorId,
            } as Prisma.InputJsonValue,
          },
        });
      }

      await this.logAuditInTx(tx, {
        workspaceId,
        actorId,
        employeeId: claim.employeeId,
        category: 'EXPENSE',
        action: 'EXPENSE_CLAIM_UPDATED',
        resourceType: 'HrmsExpenseClaim',
        resourceId: claim.id,
        summary: `Updated pending expense claim ${claim.claimNumber} to ${toMoneyString(nextAmount)}`,
        metadata: { reviewPayloadHash: nextHash },
      });

      return tx.hrmsExpenseClaim.findUniqueOrThrow({
        where: { id: claim.id },
        include: { category: { select: { code: true, name: true } } },
      });
    });

    return this.serializeExpenseClaim(updated);
  }

  async withdrawExpenseClaim(actorId: string, workspaceId: string, claimId: string, reason?: string) {
    await this.access.assertPayrollAccess(
      actorId,
      workspaceId,
      [
        PermissionKey.HRMS_EXPENSES_APPLY,
        PermissionKey.HRMS_PAYROLL_PREPARE,
        PermissionKey.HRMS_EXPENSES_APPROVE,
        PermissionKey.HRMS_PAYROLL_APPROVE,
      ],
      { write: true, feature: 'hrms_expenses' },
    );

    let withdrawnReqId: string | null = null;
    const cancelled = await this.runInTransaction(async (tx) => {
      await this.acquireHrLock(tx, 'hrms_expense', workspaceId, claimId);
      const claim = await tx.hrmsExpenseClaim.findFirst({
        where: { id: claimId, workspaceId },
        include: { employee: { select: { id: true, userId: true } } },
      });
      if (!claim) throw new NotFoundException({ code: 'EXPENSE_CLAIM_NOT_FOUND', message: 'Expense claim not found.' });

      const initiators = await this.resolveInitiatorsFromAuditOrApproval(tx, {
        workspaceId,
        resourceType: 'HrmsExpenseClaim',
        resourceId: claim.id,
        action: 'EXPENSE_CLAIM_SUBMITTED',
        approvalRequestId: claim.approvalRequestId,
        fallbackUserId: claim.employee.userId,
      });
      const canWithdraw =
        claim.employee.userId === actorId ||
        initiators.includes(actorId) ||
        (await this.access.hasPermission(actorId, workspaceId, PermissionKey.HRMS_EXPENSES_APPROVE));
      if (!canWithdraw) {
        throw new ForbiddenException({ code: 'WITHDRAWAL_FORBIDDEN', message: 'You cannot withdraw this expense claim.' });
      }
      if (claim.status !== 'PENDING_APPROVAL') {
        throw new ConflictException({
          code: 'EXPENSE_ALREADY_DECIDED',
          message: `Cannot withdraw expense claim in status ${claim.status}.`,
        });
      }

      const claimed = await tx.hrmsExpenseClaim.updateMany({
        where: { id: claim.id, workspaceId, status: 'PENDING_APPROVAL' },
        data: {
          status: 'CANCELLED',
          reviewedById: actorId,
          reviewedAt: new Date(),
          reviewComment: reason?.trim() || 'Withdrawn before decision',
        },
      });
      if (claimed.count !== 1) {
        throw new ConflictException({ code: 'EXPENSE_ALREADY_DECIDED', message: 'Expense claim was decided concurrently.' });
      }

      if (claim.approvalRequestId) {
        const req = await tx.approvalRequest.findFirst({
          where: { id: claim.approvalRequestId, workspaceId },
        });
        if (req && !['PENDING', 'IN_REVIEW', 'CHANGES_REQUESTED', 'WITHDRAWN', 'CANCELLED'].includes(req.status)) {
          throw new ConflictException({
            code: 'APPROVAL_ALREADY_RESOLVED',
            message: 'Linked approval request was already decided concurrently.',
          });
        }
        withdrawnReqId = claim.approvalRequestId;
      }

      await this.logAuditInTx(tx, {
        workspaceId,
        actorId,
        employeeId: claim.employeeId,
        category: 'EXPENSE',
        action: 'EXPENSE_CLAIM_CANCELLED',
        resourceType: 'HrmsExpenseClaim',
        resourceId: claim.id,
        summary: `Withdrew expense claim ${claim.claimNumber}`,
        metadata: { reason: reason?.trim() || null },
      });

      return tx.hrmsExpenseClaim.findUniqueOrThrow({ where: { id: claim.id } });
    });

    if (withdrawnReqId && this.approvalEngine) {
      await this.approvalEngine.withdraw(actorId, withdrawnReqId, reason?.trim() || 'Expense claim withdrawn').catch(() => undefined);
    }

    return this.serializeExpenseClaim(cancelled);
  }

  async resubmitExpenseClaim(
    actorId: string,
    workspaceId: string,
    claimId: string,
    dto?: { title?: string; description?: string; amount?: number; idempotencyKey?: string },
  ) {
    const auth = await this.access.assertPayrollAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_EXPENSES_APPLY, PermissionKey.HRMS_PAYROLL_PREPARE],
      { write: true, feature: 'hrms_expenses' },
    );

    const updated = await this.runInTransaction(async (tx) => {
      await this.acquireHrLock(tx, 'hrms_expense', workspaceId, claimId);
      const claim = await tx.hrmsExpenseClaim.findFirst({
        where: { id: claimId, workspaceId },
        include: {
          employee: { select: { id: true, userId: true, departmentId: true } },
          category: { select: { code: true, name: true, perClaimLimit: true } },
        },
      });
      if (!claim) throw new NotFoundException({ code: 'EXPENSE_CLAIM_NOT_FOUND', message: 'Expense claim not found.' });
      if (claim.employee.userId !== actorId && !auth.isOwner) {
        const visible = await this.access.resolveVisibleEmployeeIds(actorId, workspaceId, auth.scope);
        if (visible !== null && !visible.includes(claim.employeeId)) {
          throw new ForbiddenException({ code: 'EXPENSE_SCOPE_DENIED', message: 'Expense claim outside your scope.' });
        }
      }
      if (!['CANCELLED', 'REJECTED'].includes(claim.status)) {
        throw new ConflictException({
          code: 'EXPENSE_NOT_RESUBMITTABLE',
          message: `Only withdrawn/cancelled or rejected claims can be resubmitted (current status: ${claim.status}).`,
        });
      }

      const nextAmount = dto?.amount !== undefined ? roundMoney(D(dto.amount), 'TWO_DECIMALS') : claim.amount;
      const nextTitle = dto?.title?.trim() || claim.title;
      const nextDesc = dto?.description !== undefined ? dto.description.trim() || null : claim.description;
      const cycleToken = dto?.idempotencyKey?.trim() || crypto.randomBytes(6).toString('hex');
      const reviewPayloadHash = computeExpenseReviewPayloadHash({
        workspaceId,
        claimId: claim.id,
        employeeId: claim.employeeId,
        categoryId: claim.categoryId,
        amount: nextAmount,
        currency: claim.currency,
        payoutMode: claim.payoutMode,
      });

      const submitRes = await submitLinkedApprovalInTx(
        this.approvalEngine as any,
        actorId,
        {
          workspaceId,
          checkpoint: 'STATUS',
          checkpointKey: `expense:${claim.id}:resubmit:${cycleToken}`,
          module: 'HRMS',
          entityType: 'HRMS_EXPENSE_CLAIM',
          entityId: claim.id,
          departmentId: claim.employee.departmentId || null,
          title: `Expense Claim ${claim.claimNumber}: ${nextTitle} (${toMoneyString(nextAmount)})`,
          remarks: nextDesc,
          idempotencyKey: `hrms_expense:${claim.id}:resubmit:${cycleToken}`,
          pendingChange: {
            type: 'HRMS_WORKFORCE',
            entityType: 'HRMS_EXPENSE_CLAIM',
            entityId: claim.id,
            reviewedAmount: toMoneyString(nextAmount),
            reviewPayloadHash,
            submittedByUserId: actorId,
          },
          skipReadiness: true,
        },
        tx,
      );

      await tx.hrmsExpenseClaim.update({
        where: { id: claim.id },
        data: {
          title: nextTitle,
          description: nextDesc,
          amount: nextAmount,
          approvedAmount: null,
          reviewedById: null,
          reviewedAt: null,
          reviewComment: null,
          status: 'PENDING_APPROVAL',
          approvalRequestId: submitRes.mode === 'WORKFLOW_LINKED' && submitRes.request ? submitRes.request.id : null,
        },
      });

      await this.logAuditInTx(tx, {
        workspaceId,
        actorId,
        employeeId: claim.employeeId,
        category: 'EXPENSE',
        action: 'EXPENSE_CLAIM_SUBMITTED',
        resourceType: 'HrmsExpenseClaim',
        resourceId: claim.id,
        summary: `Resubmitted expense claim ${claim.claimNumber} for ${toMoneyString(nextAmount)}`,
        metadata: {
          reviewPayloadHash,
          linkedWorkflowMode: submitRes.mode,
          approvalRequestId: submitRes.request?.id || null,
          resubmitted: true,
        },
      });

      return tx.hrmsExpenseClaim.findUniqueOrThrow({
        where: { id: claim.id },
        include: { category: { select: { code: true, name: true } } },
      });
    });

    return this.serializeExpenseClaim(updated);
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

    const initiators = await this.resolveInitiatorsFromAuditOrApproval(this.prisma as any, {
      workspaceId,
      resourceType: 'HrmsExpenseClaim',
      resourceId: claim.id,
      action: 'EXPENSE_CLAIM_SUBMITTED',
      approvalRequestId: claim.approvalRequestId,
      fallbackUserId: claim.userId,
    });
    assertPayrollMakerCheckerIndependence({
      actorId,
      initiatorIds: initiators,
      affectedEmployeeUserIds: [claim.employee?.userId],
      operation: 'decideExpenseClaim',
    });

    const visibleIds = await this.access.resolveVisibleEmployeeIds(actorId, workspaceId, auth.scope);
    if (visibleIds !== null && !visibleIds.includes(claim.employeeId)) {
      throw new ForbiddenException({ code: 'OUT_OF_SCOPE', message: 'This expense claim is outside your approval scope.' });
    }

    assertExpenseReviewPayloadMatches(claim, {
      expectedAmount: dto.expectedAmount,
      expectedReviewHash: dto.expectedReviewHash,
    });

    if (claim.status !== 'PENDING_APPROVAL') {
      if (claim.status === dto.decision || (dto.decision === 'APPROVED' && claim.status === 'REIMBURSED')) {
        return this.serializeExpenseClaim(claim);
      }
      throw new ConflictException({
        code: 'EXPENSE_ALREADY_DECIDED',
        message: `Expense claim is already ${claim.status}.`,
      });
    }

    const approvedAmt =
      dto.decision === 'APPROVED'
        ? roundMoney(D(dto.approvedAmount ?? claim.amount), 'TWO_DECIMALS')
        : null;
    if (approvedAmt && approvedAmt.greaterThan(D(claim.amount))) {
      throw new BadRequestException({ code: 'INVALID_APPROVED_AMOUNT', message: 'Approved amount cannot exceed claimed amount.' });
    }

    let linkedRequestId = claim.approvalRequestId;
    if (claim.approvalRequestId) {
      const linked = await decideLinkedApproval(
        { prisma: this.prisma, engine: this.approvalEngine },
        {
          actorId,
          workspaceId,
          approvalRequestId: claim.approvalRequestId,
          expectedEntityType: 'HRMS_EXPENSE_CLAIM',
          expectedEntityId: claim.id,
          decision: dto.decision === 'APPROVED' ? 'APPROVE' : 'REJECT',
          comment: dto.comment || null,
          idempotencyKey: dto.idempotencyKey,
        },
      );
      linkedRequestId = linked.request?.id || claim.approvalRequestId;
      if (linked.outcome === 'IN_REVIEW') {
        const current = await this.prisma.hrmsExpenseClaim.findUniqueOrThrow({ where: { id: claim.id } });
        return { ...this.serializeExpenseClaim(current), approvalOutcome: 'IN_REVIEW' };
      }
    }

    return this.reconcileExpenseApproval(claim.id, dto.decision, actorId, dto.comment || null, approvedAmt, {
      workspaceId,
      approvalRequestId: linkedRequestId,
      fromLinkedDecision: Boolean(claim.approvalRequestId),
      expectedAmount: dto.expectedAmount,
      expectedReviewHash: dto.expectedReviewHash,
    });
  }

  async reconcileExpenseApproval(
    claimId: string,
    outcome: 'APPROVED' | 'REJECTED' | 'CANCELLED',
    actorId: string | null,
    comment?: string | null,
    approvedAmountOverride?: Prisma.Decimal | null,
    context?: ReconcileLinkedContext,
  ) {
    const notifyRef: {
      value: {
        workspaceId: string;
        userId: string;
        claimNumber: string;
        claimId: string;
        actorId: string | null;
        outcome: string;
        comment?: string | null;
      } | null;
    } = { value: null };

    const result = await this.runInTransaction(async (tx) => {
      const pre = await tx.hrmsExpenseClaim.findUnique({ where: { id: claimId } });
      if (!pre) return null;
      if (context?.workspaceId && pre.workspaceId !== context.workspaceId) {
        throw new ForbiddenException({
          code: 'APPROVAL_LINKAGE_MISMATCH',
          message: 'Expense claim does not belong to the requested workspace.',
        });
      }

      await this.acquireHrLock(tx, 'hrms_expense', pre.workspaceId, pre.id);

      const claim = await tx.hrmsExpenseClaim.findUnique({
        where: { id: claimId },
        include: { employee: { select: { id: true, userId: true } } },
      });
      if (!claim) return null;

      if (!context?.fromApprovalCallback && actorId && outcome !== 'CANCELLED') {
        const liveAuth = await this.lockAndReassertPayrollPermissionInTx(
          tx,
          actorId,
          claim.workspaceId,
          [PermissionKey.HRMS_EXPENSES_APPROVE, PermissionKey.HRMS_PAYROLL_APPROVE],
          { write: true, feature: 'hrms_expenses' },
        );
        const visibleIds = await this.access.resolveVisibleEmployeeIds(actorId, claim.workspaceId, liveAuth.scope);
        if (visibleIds !== null && !visibleIds.includes(claim.employeeId)) {
          throw new ForbiddenException({ code: 'OUT_OF_SCOPE', message: 'This expense claim is outside your approval scope.' });
        }
        const initiators = await this.resolveInitiatorsFromAuditOrApproval(tx, {
          workspaceId: claim.workspaceId,
          resourceType: 'HrmsExpenseClaim',
          resourceId: claim.id,
          action: 'EXPENSE_CLAIM_SUBMITTED',
          approvalRequestId: claim.approvalRequestId,
          fallbackUserId: claim.userId,
        });
        assertPayrollMakerCheckerIndependence({
          actorId,
          initiatorIds: initiators,
          affectedEmployeeUserIds: [claim.employee?.userId],
          operation: 'reconcileExpenseApproval',
        });
      }

      let linkedReq: any = null;
      if (context?.fromApprovalCallback || claim.approvalRequestId) {
        const targetReqId = context?.approvalRequestId || claim.approvalRequestId;
        linkedReq = targetReqId
          ? await tx.approvalRequest.findFirst({ where: { id: targetReqId, workspaceId: claim.workspaceId } })
          : null;
        assertAuthoritativeLinkedApproval(linkedReq, {
          workspaceId: claim.workspaceId,
          entityType: 'HRMS_EXPENSE_CLAIM',
          entityId: claim.id,
          expectedRequestId: claim.approvalRequestId,
          requiredTerminalOutcome: outcome,
        });
      }

      assertExpenseReviewPayloadMatches(claim, {
        expectedAmount: context?.expectedAmount,
        expectedReviewHash: context?.expectedReviewHash,
      });

      const pendingHash = (linkedReq?.pendingChange as Record<string, any> | null)?.reviewPayloadHash;
      if (outcome === 'APPROVED' && typeof pendingHash === 'string' && pendingHash) {
        assertExpenseReviewPayloadMatches(claim, { expectedReviewHash: pendingHash });
      }

      if (claim.status === outcome || (outcome === 'APPROVED' && claim.status === 'REIMBURSED')) {
        return claim;
      }
      if (claim.status !== 'PENDING_APPROVAL') {
        throw new ConflictException({
          code: 'EXPENSE_ALREADY_DECIDED',
          message: `Expense claim is already in terminal state ${claim.status}.`,
        });
      }

      const approvedAmount =
        outcome === 'APPROVED'
          ? roundMoney(D(approvedAmountOverride ?? claim.amount), 'TWO_DECIMALS')
          : null;
      if (approvedAmount && approvedAmount.greaterThan(D(claim.amount))) {
        throw new BadRequestException({ code: 'INVALID_APPROVED_AMOUNT', message: 'Approved amount cannot exceed claimed amount.' });
      }

      const updatedClaim = await tx.hrmsExpenseClaim.updateMany({
        where: { id: claim.id, workspaceId: claim.workspaceId, status: 'PENDING_APPROVAL' },
        data: {
          status: outcome,
          approvedAmount,
          reviewedById: actorId,
          reviewedAt: new Date(),
          reviewComment: comment || null,
        },
      });
      if (updatedClaim.count !== 1) {
        throw new ConflictException({
          code: 'EXPENSE_ALREADY_DECIDED',
          message: 'Expense claim was decided concurrently.',
        });
      }

      const updated = await tx.hrmsExpenseClaim.findUniqueOrThrow({ where: { id: claim.id } });
      await this.logAuditInTx(tx, {
        workspaceId: claim.workspaceId,
        actorId,
        employeeId: claim.employeeId,
        category: 'EXPENSE',
        action: `EXPENSE_CLAIM_${outcome}`,
        resourceType: 'HrmsExpenseClaim',
        resourceId: claim.id,
        summary: `Expense claim ${claim.claimNumber} ${outcome.toLowerCase()}`,
        metadata: {
          approvalRequestId: claim.approvalRequestId,
          approvedAmount: approvedAmount ? toMoneyString(approvedAmount) : null,
          outcome,
        },
      });

      const cycleKey = `${claim.approvalRequestId || 'direct'}:${outcome}`;
      await this.recordOutboxInTx(tx, {
        eventId: deterministicHrEventId('hrms.expense.decided', claim.workspaceId, claim.id, cycleKey),
        workspaceId: claim.workspaceId,
        eventType: 'hrms.expense.decided',
        aggregateType: 'hrms_expense_claim',
        aggregateId: claim.id,
        actorId,
        data: {
          claimId: claim.id,
          claimNumber: claim.claimNumber,
          outcome,
          approvedAmount: approvedAmount ? toMoneyString(approvedAmount) : null,
          approvalRequestId: claim.approvalRequestId,
        },
      });

      if (claim.userId) {
        notifyRef.value = {
          workspaceId: claim.workspaceId,
          userId: claim.userId,
          claimNumber: claim.claimNumber,
          claimId: claim.id,
          actorId,
          outcome,
          comment,
        };
      }

      return updated;
    });

    if (notifyRef.value && this.notifications) {
      const np = notifyRef.value;
      await this.notifications
        .dispatch({
          eventKey: 'hrms.expense.decided',
          workspaceId: np.workspaceId,
          actorId: np.actorId || np.userId,
          targetUserId: np.userId,
          variables: {
            claim_number: np.claimNumber,
            decision_status: np.outcome,
            decision_reason: np.comment || '',
          },
        } as any)
        .catch(() => undefined);
    }

    return result ? this.serializeExpenseClaim(result) : null;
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

    const selfOnly = auth.matchedPermission === PermissionKey.HRMS_EXPENSES_APPLY || auth.scope === PermissionScope.OWN;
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
        employee: { select: { id: true, userId: true, employeeCode: true, fullName: true } },
        repayments: { orderBy: { installmentNumber: 'asc' } },
      },
      orderBy: { createdAt: 'desc' },
    });

    return rows.map((l) => this.serializeLoan(l));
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

    const idemKey = dto.idempotencyKey?.trim() || null;
    const prefix = dto.loanType === 'SALARY_ADVANCE' ? 'ADV' : 'LN';
    const loanNumber = idemKey
      ? deterministicSubmissionCode(prefix, workspaceId, employee.id, idemKey)
      : `${prefix}-${new Date().getUTCFullYear()}-${String(Date.now()).slice(-6)}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
    const principalAmount = roundMoney(D(dto.principalAmount), 'TWO_DECIMALS');

    const created = await this.runInTransaction(async (tx) => {
      if (idemKey) {
        await this.acquireHrLock(tx, 'hrms_loan_sub', workspaceId, loanNumber);
        const existing = await tx.hrmsLoanAdvance.findUnique({
          where: { workspaceId_loanNumber: { workspaceId, loanNumber } },
        });
        if (existing) {
          if (
            existing.employeeId !== employee.id ||
            !roundMoney(D(existing.principalAmount), 'TWO_DECIMALS').equals(principalAmount) ||
            existing.installmentCount !== dto.installmentCount ||
            existing.repaymentStartPeriod !== dto.repaymentStartPeriod
          ) {
            throw new ConflictException({
              code: 'IDEMPOTENCY_KEY_CONFLICT',
              message: 'Idempotency key was already used for a different loan/advance payload.',
            });
          }
          return existing;
        }
      }

      const loan = await tx.hrmsLoanAdvance.create({
        data: {
          workspaceId,
          loanNumber,
          employeeId: employee.id,
          userId: employee.userId,
          loanType: dto.loanType,
          title: dto.title.trim(),
          reason: dto.reason?.trim() || null,
          principalAmount,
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

      const reviewPayloadHash = computeLoanReviewPayloadHash({
        workspaceId,
        loanId: loan.id,
        employeeId: employee.id,
        loanType: loan.loanType,
        principalAmount: loan.principalAmount,
        interestRateAnnualPct: loan.interestRateAnnualPct,
        interestMethod: loan.interestMethod,
        installmentCount: loan.installmentCount,
        repaymentStartPeriod: loan.repaymentStartPeriod,
      });

      const submitRes = await submitLinkedApprovalInTx(
        this.approvalEngine as any,
        actorId,
        {
          workspaceId,
          checkpoint: 'STATUS',
          checkpointKey: `loan:${loan.id}`,
          module: 'HRMS',
          entityType: 'HRMS_LOAN_ADVANCE',
          entityId: loan.id,
          departmentId: employee.departmentId || null,
          title: `${dto.loanType === 'SALARY_ADVANCE' ? 'Salary Advance' : 'Employee Loan'} ${loan.loanNumber}: ${toMoneyString(loan.principalAmount)}`,
          remarks: dto.reason || null,
          idempotencyKey: idemKey ? `hrms_loan:${workspaceId}:${idemKey}` : `hrms_loan:${loan.id}:c1`,
          pendingChange: {
            type: 'HRMS_WORKFORCE',
            entityType: 'HRMS_LOAN_ADVANCE',
            entityId: loan.id,
            reviewedPrincipal: toMoneyString(loan.principalAmount),
            reviewPayloadHash,
            submittedByUserId: actorId,
          },
          skipReadiness: true,
        },
        tx,
      );

      let finalLoan: any = loan;
      if (submitRes.mode === 'WORKFLOW_LINKED' && submitRes.request) {
        if (submitRes.request.workspaceId && submitRes.request.workspaceId !== workspaceId) {
          throw new ForbiddenException({
            code: 'APPROVAL_LINKAGE_MISMATCH',
            message: 'Linked approval request workspace mismatch.',
          });
        }
        finalLoan = await tx.hrmsLoanAdvance.update({
          where: { id: loan.id },
          data: { approvalRequestId: submitRes.request.id },
        });
      }

      await this.logAuditInTx(tx, {
        workspaceId,
        actorId,
        employeeId: employee.id,
        category: 'PAYROLL',
        action: 'LOAN_ADVANCE_REQUESTED',
        resourceType: 'HrmsLoanAdvance',
        resourceId: loan.id,
        summary: `Requested ${loan.loanType} ${loan.loanNumber} (${toMoneyString(loan.principalAmount)} over ${loan.installmentCount} installments)`,
        metadata: {
          reviewPayloadHash,
          linkedWorkflowMode: submitRes.mode,
          approvalRequestId: finalLoan.approvalRequestId || null,
          idempotencyKey: idemKey,
        },
      });

      return finalLoan;
    });

    return {
      ...this.serializeLoan(created),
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

  async withdrawLoanOrAdvance(actorId: string, workspaceId: string, loanId: string, reason?: string) {
    await this.access.assertPayrollAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_EXPENSES_APPLY, PermissionKey.HRMS_LOANS_MANAGE, PermissionKey.HRMS_PAYROLL_APPROVE],
      { write: true, feature: 'hrms_expenses' },
    );

    let withdrawnReqId: string | null = null;
    const cancelled = await this.runInTransaction(async (tx) => {
      await this.acquireHrLock(tx, 'hrms_loan', workspaceId, loanId);
      const loan = await tx.hrmsLoanAdvance.findFirst({
        where: { id: loanId, workspaceId },
        include: { employee: { select: { id: true, userId: true } } },
      });
      if (!loan) throw new NotFoundException({ code: 'LOAN_NOT_FOUND', message: 'Loan/advance record not found.' });

      const initiators = await this.resolveInitiatorsFromAuditOrApproval(tx, {
        workspaceId,
        resourceType: 'HrmsLoanAdvance',
        resourceId: loan.id,
        action: 'LOAN_ADVANCE_REQUESTED',
        approvalRequestId: loan.approvalRequestId,
        fallbackUserId: loan.employee.userId,
      });
      const canWithdraw =
        loan.employee.userId === actorId ||
        initiators.includes(actorId) ||
        (await this.access.hasPermission(actorId, workspaceId, PermissionKey.HRMS_LOANS_MANAGE));
      if (!canWithdraw) {
        throw new ForbiddenException({ code: 'WITHDRAWAL_FORBIDDEN', message: 'You cannot withdraw this loan request.' });
      }
      if (loan.status !== 'PENDING_APPROVAL') {
        throw new ConflictException({ code: 'LOAN_ALREADY_DECIDED', message: `Loan is already ${loan.status}.` });
      }

      const claim = await tx.hrmsLoanAdvance.updateMany({
        where: { id: loan.id, workspaceId, status: 'PENDING_APPROVAL' },
        data: { status: 'CANCELLED' },
      });
      if (claim.count !== 1) {
        throw new ConflictException({ code: 'LOAN_ALREADY_DECIDED', message: 'Loan request was decided concurrently.' });
      }

      if (loan.approvalRequestId) {
        const req = await tx.approvalRequest.findFirst({ where: { id: loan.approvalRequestId, workspaceId } });
        if (req && !['PENDING', 'IN_REVIEW', 'CHANGES_REQUESTED', 'WITHDRAWN', 'CANCELLED'].includes(req.status)) {
          throw new ConflictException({
            code: 'APPROVAL_ALREADY_RESOLVED',
            message: 'Linked approval request was already decided concurrently.',
          });
        }
        withdrawnReqId = loan.approvalRequestId;
      }

      await this.logAuditInTx(tx, {
        workspaceId,
        actorId,
        employeeId: loan.employeeId,
        category: 'PAYROLL',
        action: 'LOAN_ADVANCE_CANCELLED',
        resourceType: 'HrmsLoanAdvance',
        resourceId: loan.id,
        summary: `Withdrew loan/advance request ${loan.loanNumber}`,
        metadata: { reason: reason?.trim() || null },
      });

      return tx.hrmsLoanAdvance.findUniqueOrThrow({ where: { id: loan.id } });
    });

    if (withdrawnReqId && this.approvalEngine) {
      await this.approvalEngine.withdraw(actorId, withdrawnReqId, reason?.trim() || 'Loan request withdrawn').catch(() => undefined);
    }

    return this.serializeLoan(cancelled);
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
      include: { employee: { select: { id: true, userId: true } } },
    });
    if (!loan) throw new NotFoundException({ code: 'LOAN_NOT_FOUND', message: 'Loan/advance record not found.' });

    const initiators = await this.resolveInitiatorsFromAuditOrApproval(this.prisma as any, {
      workspaceId,
      resourceType: 'HrmsLoanAdvance',
      resourceId: loan.id,
      action: 'LOAN_ADVANCE_REQUESTED',
      approvalRequestId: loan.approvalRequestId,
      fallbackUserId: loan.userId,
    });
    assertPayrollMakerCheckerIndependence({
      actorId,
      initiatorIds: initiators,
      affectedEmployeeUserIds: [loan.employee?.userId],
      operation: 'decideLoanOrAdvance',
    });

    const visibleIds = await this.access.resolveVisibleEmployeeIds(actorId, workspaceId, auth.scope);
    if (visibleIds !== null && !visibleIds.includes(loan.employeeId)) {
      throw new ForbiddenException({ code: 'OUT_OF_SCOPE', message: 'This loan or advance request is outside your scope.' });
    }

    if (dto.expectedReviewHash) {
      const currentHash = computeLoanReviewPayloadHash({
        workspaceId: loan.workspaceId,
        loanId: loan.id,
        employeeId: loan.employeeId,
        loanType: loan.loanType,
        principalAmount: loan.principalAmount,
        interestRateAnnualPct: loan.interestRateAnnualPct,
        interestMethod: loan.interestMethod,
        installmentCount: loan.installmentCount,
        repaymentStartPeriod: loan.repaymentStartPeriod,
      });
      if (dto.expectedReviewHash.trim() !== currentHash) {
        throw new ConflictException({
          code: 'REVIEWED_PAYLOAD_MISMATCH',
          message: 'Loan payload changed after review. Reload before deciding.',
        });
      }
    }

    if (loan.status !== 'PENDING_APPROVAL') {
      const matchesSameOutcome =
        (dto.decision === 'APPROVED' && loan.status === 'ACTIVE') ||
        (dto.decision === 'REJECTED' && loan.status === 'REJECTED');
      if (matchesSameOutcome) {
        return this.serializeLoan(loan);
      }
      throw new ConflictException({ code: 'LOAN_ALREADY_DECIDED', message: `Loan is already ${loan.status}.` });
    }

    let linkedRequestId = loan.approvalRequestId;
    if (loan.approvalRequestId) {
      const linked = await decideLinkedApproval(
        { prisma: this.prisma, engine: this.approvalEngine },
        {
          actorId,
          workspaceId,
          approvalRequestId: loan.approvalRequestId,
          expectedEntityType: 'HRMS_LOAN_ADVANCE',
          expectedEntityId: loan.id,
          decision: dto.decision === 'APPROVED' ? 'APPROVE' : 'REJECT',
          comment: dto.comment || null,
          idempotencyKey: dto.idempotencyKey,
        },
      );
      linkedRequestId = linked.request?.id || loan.approvalRequestId;
      if (linked.outcome === 'IN_REVIEW') {
        const current = await this.prisma.hrmsLoanAdvance.findUniqueOrThrow({ where: { id: loan.id } });
        return { ...this.serializeLoan(current), approvalOutcome: 'IN_REVIEW' };
      }
    }

    return this.reconcileLoanApproval(loan.id, dto.decision, actorId, dto.comment || null, {
      workspaceId,
      approvalRequestId: linkedRequestId,
      fromLinkedDecision: Boolean(loan.approvalRequestId),
      expectedReviewHash: dto.expectedReviewHash,
    });
  }

  async reconcileLoanApproval(
    loanId: string,
    outcome: 'APPROVED' | 'REJECTED' | 'CANCELLED',
    actorId: string | null,
    comment?: string | null,
    context?: ReconcileLinkedContext,
  ) {
    const notifyRef: {
      value: {
        workspaceId: string;
        userId: string;
        loanNumber: string;
        actorId: string | null;
        outcome: string;
        comment?: string | null;
      } | null;
    } = { value: null };

    const updated = await this.runInTransaction(async (tx) => {
      const pre = await tx.hrmsLoanAdvance.findUnique({ where: { id: loanId } });
      if (!pre) return null;
      if (context?.workspaceId && pre.workspaceId !== context.workspaceId) {
        throw new ForbiddenException({
          code: 'APPROVAL_LINKAGE_MISMATCH',
          message: 'Loan/advance record does not belong to the requested workspace.',
        });
      }

      await this.acquireHrLock(tx, 'hrms_loan', pre.workspaceId, pre.id);

      const loan = await tx.hrmsLoanAdvance.findUnique({
        where: { id: loanId },
        include: { employee: { select: { id: true, userId: true } }, repayments: { orderBy: { installmentNumber: 'asc' } } },
      });
      if (!loan) return null;

      if (!context?.fromApprovalCallback && actorId && outcome !== 'CANCELLED') {
        const liveAuth = await this.lockAndReassertPayrollPermissionInTx(
          tx,
          actorId,
          loan.workspaceId,
          [PermissionKey.HRMS_LOANS_MANAGE, PermissionKey.HRMS_PAYROLL_APPROVE],
          { write: true, feature: 'hrms_expenses' },
        );
        const visibleIds = await this.access.resolveVisibleEmployeeIds(actorId, loan.workspaceId, liveAuth.scope);
        if (visibleIds !== null && !visibleIds.includes(loan.employeeId)) {
          throw new ForbiddenException({ code: 'OUT_OF_SCOPE', message: 'This loan or advance request is outside your scope.' });
        }
        const initiators = await this.resolveInitiatorsFromAuditOrApproval(tx, {
          workspaceId: loan.workspaceId,
          resourceType: 'HrmsLoanAdvance',
          resourceId: loan.id,
          action: 'LOAN_ADVANCE_REQUESTED',
          approvalRequestId: loan.approvalRequestId,
          fallbackUserId: loan.userId,
        });
        assertPayrollMakerCheckerIndependence({
          actorId,
          initiatorIds: initiators,
          affectedEmployeeUserIds: [loan.employee?.userId],
          operation: 'reconcileLoanApproval',
        });
      }

      if (context?.fromApprovalCallback || loan.approvalRequestId) {
        const targetReqId = context?.approvalRequestId || loan.approvalRequestId;
        const req = targetReqId
          ? await tx.approvalRequest.findFirst({ where: { id: targetReqId, workspaceId: loan.workspaceId } })
          : null;
        assertAuthoritativeLinkedApproval(req, {
          workspaceId: loan.workspaceId,
          entityType: 'HRMS_LOAN_ADVANCE',
          entityId: loan.id,
          expectedRequestId: loan.approvalRequestId,
          requiredTerminalOutcome: outcome,
        });
      }

      const alreadySame =
        (outcome === 'APPROVED' && (loan.status === 'ACTIVE' || loan.status === 'APPROVED' || loan.status === 'CLOSED')) ||
        (outcome !== 'APPROVED' && loan.status === outcome);
      if (alreadySame) {
        return loan;
      }
      if (loan.status !== 'PENDING_APPROVAL') {
        throw new ConflictException({
          code: 'LOAN_ALREADY_DECIDED',
          message: `Loan is already in terminal state ${loan.status}.`,
        });
      }

      if (outcome === 'APPROVED') {
        const claimed = await tx.hrmsLoanAdvance.updateMany({
          where: { id: loan.id, workspaceId: loan.workspaceId, status: 'PENDING_APPROVAL' },
          data: {
            status: 'ACTIVE',
            approvedById: actorId,
            approvedAt: new Date(),
            disbursedAt: null, // Bank disbursement is separate from approval (PHX-026 §26)
          },
        });
        if (claimed.count !== 1) {
          throw new ConflictException({ code: 'LOAN_ALREADY_DECIDED', message: 'Loan was decided concurrently.' });
        }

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
      } else {
        const claimed = await tx.hrmsLoanAdvance.updateMany({
          where: { id: loan.id, workspaceId: loan.workspaceId, status: 'PENDING_APPROVAL' },
          data: { status: outcome },
        });
        if (claimed.count !== 1) {
          throw new ConflictException({ code: 'LOAN_ALREADY_DECIDED', message: 'Loan was decided concurrently.' });
        }
      }

      const finalLoan = await tx.hrmsLoanAdvance.findUniqueOrThrow({
        where: { id: loan.id },
        include: { repayments: { orderBy: { installmentNumber: 'asc' } } },
      });

      await this.logAuditInTx(tx, {
        workspaceId: loan.workspaceId,
        actorId,
        employeeId: loan.employeeId,
        category: 'PAYROLL',
        action: `LOAN_ADVANCE_${outcome}`,
        resourceType: 'HrmsLoanAdvance',
        resourceId: loan.id,
        summary: `Loan/Advance ${loan.loanNumber} ${outcome.toLowerCase()}`,
        metadata: {
          approvalRequestId: loan.approvalRequestId,
          principalAmount: toMoneyString(loan.principalAmount),
          outcome,
        },
      });

      const cycleKey = `${loan.approvalRequestId || 'direct'}:${outcome}`;
      await this.recordOutboxInTx(tx, {
        eventId: deterministicHrEventId('hrms.loan.decided', loan.workspaceId, loan.id, cycleKey),
        workspaceId: loan.workspaceId,
        eventType: 'hrms.loan.decided',
        aggregateType: 'hrms_loan_advance',
        aggregateId: loan.id,
        actorId,
        data: {
          loanId: loan.id,
          loanNumber: loan.loanNumber,
          outcome,
          principalAmount: toMoneyString(loan.principalAmount),
          approvalRequestId: loan.approvalRequestId,
        },
      });

      if (loan.userId) {
        notifyRef.value = {
          workspaceId: loan.workspaceId,
          userId: loan.userId,
          loanNumber: loan.loanNumber,
          actorId,
          outcome,
          comment,
        };
      }

      return finalLoan;
    });

    if (notifyRef.value && this.notifications) {
      const np = notifyRef.value;
      await this.notifications
        .dispatch({
          eventKey: 'hrms.loan.decided',
          workspaceId: np.workspaceId,
          actorId: np.actorId || np.userId,
          targetUserId: np.userId,
          variables: {
            loan_number: np.loanNumber,
            decision_status: np.outcome,
            decision_reason: np.comment || '',
          },
        } as any)
        .catch(() => undefined);
    }

    return updated ? this.serializeLoan(updated) : null;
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
    const selfOnly = auth.matchedPermission === PermissionKey.HRMS_EXPENSES_APPLY || auth.scope === PermissionScope.OWN;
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
              employee: { select: { id: true, userId: true, employeeCode: true, fullName: true } },
              benefitPlan: { select: { id: true, code: true, name: true, benefitType: true, providerName: true } },
            },
            orderBy: { effectiveFrom: 'desc' },
          }),
    ]);

    const enrollmentIds = enrollments.map((e) => e.id);
    const linkedReqs =
      enrollmentIds.length > 0 && (this.prisma as any).approvalRequest?.findMany
        ? await (this.prisma as any).approvalRequest.findMany({
            where: {
              workspaceId,
              entityType: 'HRMS_BENEFIT_ENROLLMENT',
              entityId: { in: enrollmentIds },
            },
            orderBy: { requestedAt: 'desc' },
            select: { id: true, entityId: true, status: true, requestedById: true },
          })
        : [];
    const reqByEntityId = new Map<string, any>();
    for (const req of linkedReqs) {
      if (req.entityId && !reqByEntityId.has(req.entityId)) {
        reqByEntityId.set(req.entityId, req);
      }
    }

    return {
      plans: plans.map((p) => ({
        ...p,
        employerMonthlyCost: toMoneyString(p.employerMonthlyCost),
        employeeMonthlyDeduction: toMoneyString(p.employeeMonthlyDeduction),
        coverageAmount: p.coverageAmount ? toMoneyString(p.coverageAmount) : null,
      })),
      enrollments: enrollments.map((e) => {
        const linked = reqByEntityId.get(e.id) || null;
        return {
          ...e,
          employerMonthlyAmount: toMoneyString(e.employerMonthlyAmount),
          employeeMonthlyDeduction: toMoneyString(e.employeeMonthlyDeduction),
          approvalRequestId: linked?.id || null,
          approvalStatus: linked?.status || null,
          requestedById: linked?.requestedById || e.enrolledById || null,
        };
      }),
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

    const targetStatus = dto.status || 'ENROLLED';
    const employerMonthlyAmount = roundMoney(D(dto.employerMonthlyAmount ?? plan.employerMonthlyCost), 'TWO_DECIMALS');
    const employeeMonthlyDeduction = roundMoney(D(dto.employeeMonthlyDeduction ?? plan.employeeMonthlyDeduction), 'TWO_DECIMALS');
    const idemKey = dto.idempotencyKey?.trim() || null;
    const reqIdempotencyKey = idemKey ? `hrms_benefit:${workspaceId}:${plan.id}:${employee.id}:${idemKey}` : null;

    const result = await this.runInTransaction(async (tx) => {
      await this.acquireHrLock(tx, 'hrms_benefit', workspaceId, `${plan.id}:${employee.id}`);

      const existing = await tx.hrmsEmployeeBenefitEnrollment.findUnique({
        where: { benefitPlanId_employeeId: { benefitPlanId: plan.id, employeeId: employee.id } },
      });

      if (reqIdempotencyKey && (tx as any).approvalRequest?.findUnique) {
        const sameReq = await (tx as any).approvalRequest.findUnique({
          where: { workspaceId_idempotencyKey: { workspaceId, idempotencyKey: reqIdempotencyKey } },
        });
        if (sameReq && existing && sameReq.entityId === existing.id) {
          if (
            !roundMoney(D(existing.employerMonthlyAmount), 'TWO_DECIMALS').equals(employerMonthlyAmount) ||
            !roundMoney(D(existing.employeeMonthlyDeduction), 'TWO_DECIMALS').equals(employeeMonthlyDeduction)
          ) {
            throw new ConflictException({
              code: 'IDEMPOTENCY_KEY_CONFLICT',
              message: 'Idempotency key was already used for a different benefit enrollment amount.',
            });
          }
          return {
            ...existing,
            employerMonthlyAmount: toMoneyString(existing.employerMonthlyAmount),
            employeeMonthlyDeduction: toMoneyString(existing.employeeMonthlyDeduction),
            approvalRequestId: sameReq.id,
            approvalStatus: sameReq.status,
          };
        }
      }

      if (existing?.status === 'PENDING_APPROVAL') {
        throw new ConflictException({
          code: 'BENEFIT_APPROVAL_PENDING',
          message: 'A benefit enrollment request for this plan and employee is already pending approval.',
        });
      }

      const pendingRow = await tx.hrmsEmployeeBenefitEnrollment.upsert({
        where: { benefitPlanId_employeeId: { benefitPlanId: plan.id, employeeId: employee.id } },
        create: {
          workspaceId,
          employeeId: employee.id,
          benefitPlanId: plan.id,
          status: 'PENDING_APPROVAL',
          effectiveFrom: new Date(dto.effectiveFrom),
          effectiveTo: dto.effectiveTo ? new Date(dto.effectiveTo) : null,
          employerMonthlyAmount,
          employeeMonthlyDeduction,
          policyMemberNumber: dto.policyMemberNumber?.trim() || null,
          dependents: (dto.dependents ?? undefined) as Prisma.InputJsonValue | undefined,
          enrolledById: actorId,
        },
        update: {
          status: 'PENDING_APPROVAL',
          effectiveFrom: new Date(dto.effectiveFrom),
          effectiveTo: dto.effectiveTo ? new Date(dto.effectiveTo) : null,
          employerMonthlyAmount,
          employeeMonthlyDeduction,
          policyMemberNumber: dto.policyMemberNumber?.trim() || null,
          dependents: (dto.dependents ?? undefined) as Prisma.InputJsonValue | undefined,
          enrolledById: actorId,
        },
      });

      const cycleKey = reqIdempotencyKey || `hrms_benefit:${pendingRow.id}:${crypto.randomBytes(6).toString('hex')}`;
      const submitRes = await submitLinkedApprovalInTx(
        this.approvalEngine as any,
        actorId,
        {
          workspaceId,
          checkpoint: 'STATUS',
          checkpointKey: `benefit:${pendingRow.id}`,
          module: 'HRMS',
          entityType: 'HRMS_BENEFIT_ENROLLMENT',
          entityId: pendingRow.id,
          departmentId: employee.departmentId || null,
          title: `Benefit Enrollment (${plan.code}) for ${employee.fullName} (${toMoneyString(employerMonthlyAmount)})`,
          idempotencyKey: cycleKey,
          pendingChange: {
            type: 'HRMS_WORKFORCE',
            entityType: 'HRMS_BENEFIT_ENROLLMENT',
            entityId: pendingRow.id,
            targetStatus,
            employerMonthlyAmount: toMoneyString(employerMonthlyAmount),
            employeeMonthlyDeduction: toMoneyString(employeeMonthlyDeduction),
            submittedByUserId: actorId,
          },
          skipReadiness: true,
        },
        tx,
      );

      if (submitRes.mode === 'WORKFLOW_LINKED' && submitRes.request) {
        if (submitRes.request.workspaceId && submitRes.request.workspaceId !== workspaceId) {
          throw new ForbiddenException({
            code: 'APPROVAL_LINKAGE_MISMATCH',
            message: 'Linked approval request workspace mismatch.',
          });
        }
        await this.logAuditInTx(tx, {
          workspaceId,
          actorId,
          employeeId: employee.id,
          category: 'COMPENSATION',
          action: 'BENEFIT_ENROLLMENT_REQUESTED',
          resourceType: 'HrmsEmployeeBenefitEnrollment',
          resourceId: pendingRow.id,
          summary: `Submitted benefit enrollment request ${plan.code} for ${employee.employeeCode}`,
          metadata: {
            targetStatus,
            approvalRequestId: submitRes.request.id,
            employerMonthlyAmount: toMoneyString(employerMonthlyAmount),
            employeeMonthlyDeduction: toMoneyString(employeeMonthlyDeduction),
          },
        });
        return {
          ...pendingRow,
          employerMonthlyAmount: toMoneyString(pendingRow.employerMonthlyAmount),
          employeeMonthlyDeduction: toMoneyString(pendingRow.employeeMonthlyDeduction),
          approvalRequestId: submitRes.request.id,
          approvalStatus: submitRes.request.status,
        };
      }

      // NO_WORKFLOW: direct enrollment preserves legacy non-workflow behavior
      const enrolledRow = await tx.hrmsEmployeeBenefitEnrollment.update({
        where: { id: pendingRow.id },
        data: { status: targetStatus },
      });
      await this.logAuditInTx(tx, {
        workspaceId,
        actorId,
        employeeId: employee.id,
        category: 'COMPENSATION',
        action: 'BENEFIT_ENROLLMENT_SAVED',
        resourceType: 'HrmsEmployeeBenefitEnrollment',
        resourceId: enrolledRow.id,
        summary: `Updated benefit enrollment ${plan.code} (${enrolledRow.status}) for ${employee.employeeCode}`,
      });
      return {
        ...enrolledRow,
        employerMonthlyAmount: toMoneyString(enrolledRow.employerMonthlyAmount),
        employeeMonthlyDeduction: toMoneyString(enrolledRow.employeeMonthlyDeduction),
        approvalRequestId: null,
        approvalStatus: 'NO_WORKFLOW',
      };
    });

    return result;
  }

  async decideBenefitEnrollment(
    actorId: string,
    workspaceId: string,
    enrollmentId: string,
    dto: DecideBenefitEnrollmentDto,
  ) {
    const auth = await this.access.assertPayrollAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_LOANS_MANAGE, PermissionKey.HRMS_COMPENSATION_MANAGE, PermissionKey.HRMS_PAYROLL_APPROVE],
      { write: true, feature: 'hrms_expenses' },
    );

    const enrollment = await this.prisma.hrmsEmployeeBenefitEnrollment.findFirst({
      where: { id: enrollmentId, workspaceId },
      include: { employee: { select: { id: true, userId: true } } },
    });
    if (!enrollment) throw new NotFoundException({ code: 'BENEFIT_ENROLLMENT_NOT_FOUND', message: 'Benefit enrollment not found.' });

    const linkedReq = (this.prisma as any).approvalRequest?.findFirst
      ? await (this.prisma as any).approvalRequest.findFirst({
          where: { workspaceId, entityType: 'HRMS_BENEFIT_ENROLLMENT', entityId: enrollment.id },
          orderBy: { requestedAt: 'desc' },
        })
      : null;

    const initiators = await this.resolveInitiatorsFromAuditOrApproval(this.prisma as any, {
      workspaceId,
      resourceType: 'HrmsEmployeeBenefitEnrollment',
      resourceId: enrollment.id,
      action: 'BENEFIT_ENROLLMENT_REQUESTED',
      approvalRequestId: linkedReq?.id || null,
      fallbackUserId: enrollment.enrolledById,
    });
    assertPayrollMakerCheckerIndependence({
      actorId,
      initiatorIds: initiators,
      affectedEmployeeUserIds: [enrollment.employee?.userId],
      operation: 'decideBenefitEnrollment',
    });

    const visibleIds = await this.access.resolveVisibleEmployeeIds(actorId, workspaceId, auth.scope);
    if (visibleIds !== null && !visibleIds.includes(enrollment.employeeId)) {
      throw new ForbiddenException({ code: 'BENEFIT_SCOPE_DENIED', message: 'Benefit enrollment outside your scope.' });
    }

    if (linkedReq) {
      const linked = await decideLinkedApproval(
        { prisma: this.prisma, engine: this.approvalEngine },
        {
          actorId,
          workspaceId,
          approvalRequestId: linkedReq.id,
          expectedEntityType: 'HRMS_BENEFIT_ENROLLMENT',
          expectedEntityId: enrollment.id,
          decision: dto.decision === 'APPROVED' ? 'APPROVE' : 'REJECT',
          comment: dto.comment || null,
          idempotencyKey: dto.idempotencyKey,
        },
      );
      if (linked.outcome === 'IN_REVIEW') {
        return { ...enrollment, approvalRequestId: linkedReq.id, approvalOutcome: 'IN_REVIEW' };
      }
    }

    return this.reconcileBenefitApproval(enrollment.id, dto.decision, actorId, dto.comment || null, {
      workspaceId,
      approvalRequestId: linkedReq?.id || null,
      fromLinkedDecision: Boolean(linkedReq),
    });
  }

  async reconcileBenefitApproval(
    enrollmentId: string,
    outcome: 'APPROVED' | 'REJECTED' | 'CANCELLED',
    actorId: string | null,
    comment?: string | null,
    context?: ReconcileLinkedContext,
  ) {
    return this.runInTransaction(async (tx) => {
      const pre = await tx.hrmsEmployeeBenefitEnrollment.findUnique({ where: { id: enrollmentId } });
      if (!pre) return null;
      if (context?.workspaceId && pre.workspaceId !== context.workspaceId) {
        throw new ForbiddenException({
          code: 'APPROVAL_LINKAGE_MISMATCH',
          message: 'Benefit enrollment does not belong to the requested workspace.',
        });
      }

      await this.acquireHrLock(tx, 'hrms_benefit', pre.workspaceId, `${pre.benefitPlanId}:${pre.employeeId}`);

      const row = await tx.hrmsEmployeeBenefitEnrollment.findUnique({
        where: { id: enrollmentId },
        include: {
          employee: { select: { id: true, userId: true, employeeCode: true } },
          benefitPlan: { select: { code: true } },
        },
      });
      if (!row) return null;

      if (!context?.fromApprovalCallback && actorId && outcome !== 'CANCELLED') {
        const liveAuth = await this.lockAndReassertPayrollPermissionInTx(
          tx,
          actorId,
          row.workspaceId,
          [PermissionKey.HRMS_LOANS_MANAGE, PermissionKey.HRMS_COMPENSATION_MANAGE, PermissionKey.HRMS_PAYROLL_APPROVE],
          { write: true, feature: 'hrms_expenses' },
        );
        const visibleIds = await this.access.resolveVisibleEmployeeIds(actorId, row.workspaceId, liveAuth.scope);
        if (visibleIds !== null && !visibleIds.includes(row.employeeId)) {
          throw new ForbiddenException({ code: 'BENEFIT_SCOPE_DENIED', message: 'Benefit enrollment outside your scope.' });
        }
        const initiators = await this.resolveInitiatorsFromAuditOrApproval(tx, {
          workspaceId: row.workspaceId,
          resourceType: 'HrmsEmployeeBenefitEnrollment',
          resourceId: row.id,
          action: 'BENEFIT_ENROLLMENT_REQUESTED',
          approvalRequestId: context?.approvalRequestId || null,
          fallbackUserId: row.enrolledById,
        });
        assertPayrollMakerCheckerIndependence({
          actorId,
          initiatorIds: initiators,
          affectedEmployeeUserIds: [row.employee?.userId],
          operation: 'reconcileBenefitApproval',
        });
      }

      const activeReq = (tx as any).approvalRequest?.findFirst
        ? await (tx as any).approvalRequest.findFirst({
            where: { workspaceId: row.workspaceId, entityType: 'HRMS_BENEFIT_ENROLLMENT', entityId: row.id },
            orderBy: { requestedAt: 'desc' },
          })
        : null;
      if (context?.fromApprovalCallback || activeReq) {
        const checkReq = context?.approvalRequestId
          ? await (tx as any).approvalRequest.findFirst({ where: { id: context.approvalRequestId, workspaceId: row.workspaceId } })
          : activeReq;
        assertAuthoritativeLinkedApproval(checkReq, {
          workspaceId: row.workspaceId,
          entityType: 'HRMS_BENEFIT_ENROLLMENT',
          entityId: row.id,
          expectedRequestId: activeReq?.id || null,
          requiredTerminalOutcome: outcome,
        });
      }

      const targetStatus =
        outcome === 'APPROVED'
          ? String((activeReq?.pendingChange as Record<string, any> | null)?.targetStatus || 'ENROLLED')
          : outcome === 'REJECTED'
            ? 'REJECTED'
            : 'ENDED';

      if (row.status === targetStatus) {
        return {
          ...row,
          employerMonthlyAmount: toMoneyString(row.employerMonthlyAmount),
          employeeMonthlyDeduction: toMoneyString(row.employeeMonthlyDeduction),
        };
      }
      if (row.status !== 'PENDING_APPROVAL') {
        throw new ConflictException({
          code: 'BENEFIT_ALREADY_DECIDED',
          message: `Benefit enrollment is already in terminal state ${row.status}.`,
        });
      }

      const claim = await tx.hrmsEmployeeBenefitEnrollment.updateMany({
        where: { id: row.id, workspaceId: row.workspaceId, status: 'PENDING_APPROVAL' },
        data: { status: targetStatus },
      });
      if (claim.count !== 1) {
        throw new ConflictException({ code: 'BENEFIT_ALREADY_DECIDED', message: 'Benefit enrollment was decided concurrently.' });
      }

      const finalRow = await tx.hrmsEmployeeBenefitEnrollment.findUniqueOrThrow({ where: { id: row.id } });
      await this.logAuditInTx(tx, {
        workspaceId: row.workspaceId,
        actorId,
        employeeId: row.employeeId,
        category: 'COMPENSATION',
        action: `BENEFIT_ENROLLMENT_${outcome}`,
        resourceType: 'HrmsEmployeeBenefitEnrollment',
        resourceId: row.id,
        summary: `Benefit enrollment ${row.benefitPlan?.code || row.benefitPlanId} ${outcome.toLowerCase()} -> ${targetStatus} for ${row.employee?.employeeCode || row.employeeId}`,
        metadata: { comment: comment || null, targetStatus, approvalRequestId: activeReq?.id || null },
      });

      await this.recordOutboxInTx(tx, {
        eventId: deterministicHrEventId('hrms.benefit.decided', row.workspaceId, row.id, `${activeReq?.id || 'direct'}:${outcome}`),
        workspaceId: row.workspaceId,
        eventType: 'hrms.benefit.decided',
        aggregateType: 'hrms_employee_benefit_enrollment',
        aggregateId: row.id,
        actorId,
        data: {
          enrollmentId: row.id,
          outcome,
          status: targetStatus,
          approvalRequestId: activeReq?.id || null,
        },
      });

      return {
        ...finalRow,
        employerMonthlyAmount: toMoneyString(finalRow.employerMonthlyAmount),
        employeeMonthlyDeduction: toMoneyString(finalRow.employeeMonthlyDeduction),
      };
    });
  }
}
