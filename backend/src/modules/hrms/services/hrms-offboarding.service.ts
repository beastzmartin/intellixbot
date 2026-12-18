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
import PDFDocument = require('pdfkit');
import { PrismaService } from '../../../core/database/prisma.service';
import { ApprovalEngineService } from '../../approvals/services/approval-engine.service';
import { decideLinkedApproval } from '../../approvals/services/linked-approval.helper';
import { PlatformStorageService } from '../../integrations/platform-storage.service';
import { NotificationEngineService } from '../../notifications/services/notification-engine.service';
import { PermissionKey, PermissionScope } from '../../rbac/constants/permissions.constant';
import {
  assertAuthoritativeLinkedApproval,
  deterministicHrEventId,
  submitLinkedApprovalInTx,
} from '../domain/hr-approval-consistency';
import {
  assertIndependentRecruitmentOrExitActor,
  assertOffboardingEligibleForRevocation,
  computeOffboardingReviewHash,
  OffboardingDecision,
  validateOffboardingDecisionTransition,
} from '../domain/hr-lifecycle-consistency';
import {
  ApproveOffboardingDto,
  InitiateOffboardingDto,
  InitiateOffboardingFnfDto,
  ReassignOffboardingTasksDto,
  SubmitExitInterviewDto,
  UpdateClearanceItemDto,
} from '../dto/hrms-lifecycle.dto';
import { HrmsAccessService } from './hrms-access.service';
import { HrmsAuditService } from './hrms-audit.service';
import { HrmsPayrollRunsService } from './hrms-payroll-runs.service';
import { releaseEmployeeExitLeavesInTx } from './hrms-leave-lifecycle.helper';

const DEFAULT_CLEARANCE_ITEMS = [
  { departmentType: 'MANAGER', title: 'Knowledge transfer & project handover sign-off' },
  { departmentType: 'IT_ASSETS', title: 'Email, SSO, VPN & workspace credentials revocation check' },
  { departmentType: 'FINANCE', title: 'Expense advances, corporate cards & loan balance verification' },
  { departmentType: 'HR', title: 'Exit interview completion & statutory/retention archive confirmation' },
];

@Injectable()
export class HrmsOffboardingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: HrmsAccessService,
    private readonly audit: HrmsAuditService,
    @Optional() private readonly payrollRuns?: HrmsPayrollRunsService,
    @Optional() private readonly storage?: PlatformStorageService,
    @Optional()
    @Inject(forwardRef(() => ApprovalEngineService))
    private readonly approvalEngine?: ApprovalEngineService,
    @Optional() private readonly notifications?: NotificationEngineService,
  ) {}

  private async runInTransaction<T>(fn: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
    if (typeof (this.prisma as any).$transaction === 'function') {
      return this.prisma.$transaction(fn);
    }
    return fn(this.prisma as unknown as Prisma.TransactionClient);
  }

  private async acquireOffboardingLock(tx: Prisma.TransactionClient, namespace: string, key: string): Promise<void> {
    if (typeof (tx as any).$executeRaw === 'function') {
      await (tx as any).$executeRaw(
        Prisma.sql`SELECT pg_advisory_xact_lock(hashtext(${namespace}), hashtext(${key}))`,
      );
    }
  }

  private async logAuditInTx(tx: Prisma.TransactionClient, input: any): Promise<void> {
    if (typeof (this.audit as any)?.logInTx === 'function') {
      await (this.audit as any).logInTx(tx, input);
    } else if (typeof (this.audit as any)?.log === 'function') {
      await (this.audit as any).log(input);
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
            payload: JSON.stringify({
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
            }),
            status: 'PENDING',
          },
        ],
        skipDuplicates: true,
      });
    }
  }

  private async assertEmployeeInScope(
    actorId: string,
    workspaceId: string,
    scope: PermissionScope | undefined,
    employeeId: string,
  ): Promise<void> {
    if (!scope || scope === PermissionScope.ALL) return;
    if (typeof (this.access as any)?.resolveVisibleEmployeeIds !== 'function') return;
    const visible = await this.access.resolveVisibleEmployeeIds(actorId, workspaceId, scope);
    if (visible !== null && !visible.includes(employeeId)) {
      throw new ForbiddenException({
        code: 'EMPLOYEE_SCOPE_FORBIDDEN',
        message: 'Employee is outside your authorized offboarding scope.',
      });
    }
  }

  async listCases(actorId: string, workspaceId: string, status?: string) {
    const { scope, state } = await this.access.assertAccess(actorId, workspaceId, PermissionKey.HRMS_OFFBOARDING_VIEW, {
      feature: 'hrms_offboarding',
      allowSelfServiceWhenRestricted: true,
    });
    const visibleIds = await this.access.resolveVisibleEmployeeIds(actorId, workspaceId, scope);
    if (visibleIds !== null && visibleIds.length === 0) {
      return { tasksModuleSubscribed: state.features.tasksModuleSubscribed, items: [] };
    }

    const items = await this.prisma.hrmsOffboardingCase.findMany({
      where: {
        workspaceId,
        ...(visibleIds !== null ? { employeeId: { in: visibleIds } } : {}),
        ...(status && status !== 'ALL' ? { status } : {}),
      },
      include: {
        employee: {
          select: {
            id: true,
            employeeCode: true,
            fullName: true,
            designation: true,
            status: true,
            userId: true,
            joiningDate: true,
            department: { select: { id: true, name: true } },
          },
        },
        clearanceItems: { orderBy: [{ departmentType: 'asc' }, { createdAt: 'asc' }] },
      },
      orderBy: { createdAt: 'desc' },
    });

    return {
      tasksModuleSubscribed: state.features.tasksModuleSubscribed,
      payrollModuleEnabled: state.features.payroll,
      items,
    };
  }

  async initiateCase(actorId: string, workspaceId: string, dto: InitiateOffboardingDto) {
    await this.access.assertAccess(actorId, workspaceId, PermissionKey.HRMS_OFFBOARDING_VIEW, {
      write: true,
      feature: 'hrms_offboarding',
      allowSelfServiceWhenRestricted: true,
    });
    const actorEmp = await this.access.resolveActorEmployee(actorId, workspaceId);
    const employeeId = dto.employeeId || actorEmp?.id;
    if (!employeeId) throw new BadRequestException({ code: 'EMPLOYEE_REQUIRED', message: 'employeeId is required.' });

    const isSelfService = Boolean(actorEmp?.id && employeeId === actorEmp.id);
    if (!isSelfService) {
      const manageAuth = await this.access.assertAccess(actorId, workspaceId, PermissionKey.HRMS_OFFBOARDING_MANAGE, {
        write: true,
        feature: 'hrms_offboarding',
      });
      await this.assertEmployeeInScope(actorId, workspaceId, manageAuth.scope, employeeId);
    }

    const resigDate = dto.resignationDate ? new Date(dto.resignationDate) : new Date();
    const noticeDays = dto.noticePeriodDays ?? 30;
    const requestedLwd = dto.requestedLastWorkingDate
      ? new Date(dto.requestedLastWorkingDate)
      : new Date(resigDate.getTime() + noticeDays * 86_400_000);
    const submit = dto.submitForApproval !== false;

    return this.runInTransaction(async (tx) => {
      await this.acquireOffboardingLock(tx, 'hrms_offboard_emp', `${workspaceId}:${employeeId}`);

      const [emp, activeCase, assignedAssets, settings, count] = await Promise.all([
        tx.employee.findFirst({ where: { id: employeeId, workspaceId, deletedAt: null } }),
        tx.hrmsOffboardingCase.findFirst({
          where: { workspaceId, employeeId, status: { notIn: ['COMPLETED', 'WITHDRAWN', 'REJECTED'] } },
        }),
        tx.hrmsAsset.findMany({ where: { workspaceId, currentEmployeeId: employeeId, status: 'ASSIGNED' } }),
        tx.hrmsWorkspaceSettings.findUnique({ where: { workspaceId } }),
        tx.hrmsOffboardingCase.count({ where: { workspaceId } }),
      ]);

      if (!emp) throw new NotFoundException({ code: 'EMPLOYEE_NOT_FOUND', message: 'Employee not found.' });
      if (activeCase) {
        throw new ConflictException({
          code: 'OFFBOARDING_ALREADY_ACTIVE',
          message: `An active offboarding case (${activeCase.caseNumber}) already exists for ${emp.fullName}.`,
        });
      }

      const retentionMonths = settings?.employeeRetentionMonths ?? 84;
      const retentionUntil = new Date(requestedLwd);
      retentionUntil.setUTCMonth(retentionUntil.getUTCMonth() + retentionMonths);

      const caseNumber = `EXT-${new Date().getUTCFullYear()}-${String(count + 1).padStart(4, '0')}`;

      const offCase = await tx.hrmsOffboardingCase.create({
        data: {
          workspaceId,
          caseNumber,
          employeeId: emp.id,
          separationType: (dto.separationType || 'RESIGNATION').toUpperCase(),
          initiatedById: actorId,
          resignationDate: resigDate,
          noticePeriodDays: noticeDays,
          requestedLastWorkingDate: requestedLwd,
          reasonCategory: dto.reasonCategory || null,
          reasonDetails: dto.reasonDetails?.trim() || null,
          status: submit ? 'PENDING_APPROVAL' : 'CLEARANCE_IN_PROGRESS',
          retentionUntilDate: retentionUntil,
        },
      });

      for (const item of DEFAULT_CLEARANCE_ITEMS) {
        await tx.hrmsOffboardingClearanceItem.create({
          data: {
            workspaceId,
            caseId: offCase.id,
            departmentType: item.departmentType,
            title: item.title,
            status: 'PENDING',
          },
        });
      }

      // Auto-create an asset recovery clearance item for every company asset currently held by the employee
      for (const asset of assignedAssets) {
        await tx.hrmsOffboardingClearanceItem.create({
          data: {
            workspaceId,
            caseId: offCase.id,
            departmentType: 'IT_ASSETS',
            title: `Recover company asset: ${asset.assetTag} — ${asset.name}${asset.serialNumber ? ` (SN: ${asset.serialNumber})` : ''}`,
            linkedAssetId: asset.id,
            status: 'PENDING',
          },
        });
      }

      if (submit && this.approvalEngine) {
        const linked = await submitLinkedApprovalInTx(
          this.approvalEngine as any,
          actorId,
          {
            workspaceId,
            checkpoint: 'STATUS',
            checkpointKey: `offboarding:${offCase.id}`,
            module: 'HRMS',
            entityType: 'HRMS_OFFBOARDING',
            entityId: offCase.id,
            departmentId: emp.departmentId || null,
            title: `Exit / Separation ${offCase.caseNumber}: ${emp.fullName} (LWD ${requestedLwd.toISOString().slice(0, 10)})`,
            remarks: dto.reasonDetails || null,
            idempotencyKey: `hrms_offboard:${offCase.id}`,
            pendingChange: { type: 'HRMS_WORKFORCE', entityType: 'HRMS_OFFBOARDING', entityId: offCase.id },
            skipReadiness: true,
          },
          tx,
        );
        if (linked.request?.id) {
          await tx.hrmsOffboardingCase.update({
            where: { id: offCase.id },
            data: { approvalRequestId: linked.request.id },
          });
        }
      }

      await this.logAuditInTx(tx, {
        workspaceId,
        actorId,
        employeeId: emp.id,
        category: 'OFFBOARDING',
        action: 'OFFBOARDING_INITIATED',
        resourceType: 'HrmsOffboardingCase',
        resourceId: offCase.id,
        summary: `Initiated offboarding ${caseNumber} (${dto.separationType || 'RESIGNATION'}) for ${emp.fullName} with ${assignedAssets.length} asset recovery check(s)`,
        metadata: {
          reviewHash: computeOffboardingReviewHash({
            workspaceId: offCase.workspaceId,
            caseId: offCase.id,
            employeeId: offCase.employeeId,
            separationType: offCase.separationType,
            requestedLastWorkingDate: offCase.requestedLastWorkingDate,
            noticePeriodDays: offCase.noticePeriodDays,
          }),
        },
      });

      return tx.hrmsOffboardingCase.findUnique({
        where: { id: offCase.id },
        include: { clearanceItems: true, employee: { select: { id: true, employeeCode: true, fullName: true } } },
      });
    });
  }

  async decideExit(actorId: string, workspaceId: string, caseId: string, dto: ApproveOffboardingDto) {
    const decision = dto.decision as OffboardingDecision;
    const preCase = await this.prisma.hrmsOffboardingCase.findFirst({
      where: { id: caseId, workspaceId },
      include: { employee: { select: { id: true, fullName: true, userId: true } } },
    });
    if (!preCase) throw new NotFoundException({ code: 'OFFBOARDING_NOT_FOUND', message: 'Offboarding case not found.' });

    const isInitiatorOrSelf = preCase.initiatedById === actorId || preCase.employee?.userId === actorId;
    if (decision === 'WITHDRAW' && isInitiatorOrSelf) {
      await this.access.assertAccess(actorId, workspaceId, PermissionKey.HRMS_OFFBOARDING_VIEW, {
        write: true,
        feature: 'hrms_offboarding',
        allowSelfServiceWhenRestricted: true,
      });
    } else {
      const auth = await this.access.assertAccess(actorId, workspaceId, PermissionKey.HRMS_OFFBOARDING_MANAGE, {
        write: true,
        feature: 'hrms_offboarding',
      });
      await this.assertEmployeeInScope(actorId, workspaceId, auth.scope, preCase.employeeId);
    }

    validateOffboardingDecisionTransition(preCase.status, decision);

    if (dto.expectedReviewHash) {
      const currentHash = computeOffboardingReviewHash({
        workspaceId: preCase.workspaceId,
        caseId: preCase.id,
        employeeId: preCase.employeeId,
        separationType: preCase.separationType,
        requestedLastWorkingDate: preCase.requestedLastWorkingDate,
        noticePeriodDays: preCase.noticePeriodDays,
      });
      if (dto.expectedReviewHash.trim() !== currentHash) {
        throw new ConflictException({
          code: 'REVIEWED_PAYLOAD_MISMATCH',
          message: 'Offboarding exit details changed after review. Reload and re-verify before deciding.',
        });
      }
    }

    if (decision === 'APPROVE' || decision === 'REJECT') {
      assertIndependentRecruitmentOrExitActor({
        actorId,
        initiatorIds: [preCase.initiatedById],
        subjectUserIds: [preCase.employee?.userId],
        code: 'MAKER_CHECKER_VIOLATION',
        message: 'Exit initiator or affected employee cannot independently approve or reject this offboarding case.',
      });
    }

    let linkedRequestId = preCase.approvalRequestId;
    if (
      preCase.approvalRequestId &&
      ['SUBMITTED', 'PENDING_APPROVAL'].includes(preCase.status) &&
      (decision === 'APPROVE' || decision === 'REJECT')
    ) {
      const linked = await decideLinkedApproval(
        { prisma: this.prisma, engine: this.approvalEngine },
        {
          actorId,
          workspaceId,
          approvalRequestId: preCase.approvalRequestId,
          expectedEntityType: 'HRMS_OFFBOARDING',
          expectedEntityId: preCase.id,
          decision: decision === 'APPROVE' ? 'APPROVE' : 'REJECT',
          comment: dto.comment || null,
          idempotencyKey: dto.idempotencyKey,
        },
      );
      linkedRequestId = linked.request?.id || preCase.approvalRequestId;
      if (linked.outcome === 'IN_REVIEW') {
        const current = await this.prisma.hrmsOffboardingCase.findUniqueOrThrow({ where: { id: preCase.id } });
        return { ...current, approvalOutcome: 'IN_REVIEW' };
      }
    } else if (
      decision === 'WITHDRAW' &&
      preCase.approvalRequestId &&
      ['SUBMITTED', 'PENDING_APPROVAL'].includes(preCase.status) &&
      this.approvalEngine
    ) {
      const req = await this.prisma.approvalRequest.findFirst({
        where: { id: preCase.approvalRequestId, workspaceId },
      });
      if (req && ['IN_PROGRESS', 'PENDING', 'QUEUED', 'CHANGES_REQUESTED'].includes(req.status)) {
        if (req.requestedById === actorId) {
          await this.approvalEngine.withdraw(actorId, req.id, dto.comment || 'Offboarding withdrawn by initiator');
        } else {
          await this.approvalEngine.cancel(actorId, req.id, dto.comment || 'Offboarding withdrawn by HR administrator');
        }
      }
    }

    return this.reconcileOffboardingDecisionInternal(preCase.id, decision, actorId, {
      workspaceId,
      approvalRequestId: linkedRequestId,
      comment: dto.comment || null,
      approvedLastWorkingDate: dto.approvedLastWorkingDate,
      noticeBuyoutDays: dto.noticeBuyoutDays,
      fromLinkedDecision: Boolean(
        preCase.approvalRequestId && ['SUBMITTED', 'PENDING_APPROVAL'].includes(preCase.status) && (decision === 'APPROVE' || decision === 'REJECT'),
      ),
      expectedReviewHash: dto.expectedReviewHash,
    });
  }

  async reconcileOffboardingApproval(
    caseId: string,
    outcome: 'APPROVED' | 'REJECTED' | 'CANCELLED',
    actorId?: string | null,
    context?: {
      workspaceId?: string;
      approvalRequestId?: string | null;
      comment?: string | null;
      fromApprovalCallback?: boolean;
    },
  ) {
    const decision: OffboardingDecision = outcome === 'APPROVED' ? 'APPROVE' : outcome === 'REJECTED' ? 'REJECT' : 'WITHDRAW';
    return this.reconcileOffboardingDecisionInternal(caseId, decision, actorId ?? null, {
      workspaceId: context?.workspaceId,
      approvalRequestId: context?.approvalRequestId,
      comment: context?.comment || null,
      fromApprovalCallback: context?.fromApprovalCallback ?? true,
      requiredLinkedOutcome: outcome,
    });
  }

  private async reconcileOffboardingDecisionInternal(
    caseId: string,
    decision: OffboardingDecision,
    actorId: string | null,
    context?: {
      workspaceId?: string;
      approvalRequestId?: string | null;
      comment?: string | null;
      approvedLastWorkingDate?: string;
      noticeBuyoutDays?: number;
      fromApprovalCallback?: boolean;
      fromLinkedDecision?: boolean;
      expectedReviewHash?: string;
      requiredLinkedOutcome?: 'APPROVED' | 'REJECTED' | 'CANCELLED';
    },
  ) {
    const { updated, employeeUserId, employeeFullName } = await this.runInTransaction(async (tx) => {
      await this.acquireOffboardingLock(tx, 'hrms_offboard_case', caseId);
      const offCase = await tx.hrmsOffboardingCase.findUnique({
        where: { id: caseId },
        include: { employee: { select: { id: true, fullName: true, userId: true } } },
      });
      if (!offCase) return { updated: null as any, employeeUserId: null, employeeFullName: '' };
      if (context?.workspaceId && offCase.workspaceId !== context.workspaceId) {
        throw new ForbiddenException({
          code: 'APPROVAL_LINKAGE_MISMATCH',
          message: 'Offboarding case does not belong to the requested workspace.',
        });
      }

      const targetStatus =
        decision === 'APPROVE' ? 'CLEARANCE_IN_PROGRESS' : decision === 'REJECT' ? 'REJECTED' : 'WITHDRAWN';

      if (
        context?.fromApprovalCallback &&
        offCase.status === targetStatus &&
        (!context.approvalRequestId || offCase.approvalRequestId === context.approvalRequestId)
      ) {
        return { updated: offCase, employeeUserId: null, employeeFullName: offCase.employee?.fullName || '' };
      }

      if (!context?.fromApprovalCallback && actorId && decision !== 'WITHDRAW') {
        if (typeof (this.access as any)?.lockAndReassertAccess === 'function') {
          const liveAuth = await (this.access as any).lockAndReassertAccess(
            tx,
            actorId,
            offCase.workspaceId,
            PermissionKey.HRMS_OFFBOARDING_MANAGE,
            { write: true, feature: 'hrms_offboarding' },
          );
          await this.assertEmployeeInScope(actorId, offCase.workspaceId, liveAuth.scope, offCase.employeeId);
        }
        assertIndependentRecruitmentOrExitActor({
          actorId,
          initiatorIds: [offCase.initiatedById],
          subjectUserIds: [offCase.employee?.userId],
          code: 'MAKER_CHECKER_VIOLATION',
          message: 'Exit initiator or affected employee cannot independently approve or reject this offboarding case.',
        });
      }

      const nextStatus = validateOffboardingDecisionTransition(offCase.status, decision);

      if (context?.expectedReviewHash) {
        const currentHash = computeOffboardingReviewHash({
          workspaceId: offCase.workspaceId,
          caseId: offCase.id,
          employeeId: offCase.employeeId,
          separationType: offCase.separationType,
          requestedLastWorkingDate: offCase.requestedLastWorkingDate,
          noticePeriodDays: offCase.noticePeriodDays,
        });
        if (context.expectedReviewHash.trim() !== currentHash) {
          throw new ConflictException({
            code: 'REVIEWED_PAYLOAD_MISMATCH',
            message: 'Offboarding exit details changed after review. Reload before committing.',
          });
        }
      }

      if (context?.fromApprovalCallback || context?.fromLinkedDecision) {
        const linkedReqId = context.approvalRequestId || offCase.approvalRequestId;
        const linkedReq = linkedReqId
          ? await tx.approvalRequest.findFirst({ where: { id: linkedReqId, workspaceId: offCase.workspaceId } })
          : null;
        const expectedOutcome =
          context.requiredLinkedOutcome || (decision === 'APPROVE' ? 'APPROVED' : decision === 'REJECT' ? 'REJECTED' : 'CANCELLED');
        assertAuthoritativeLinkedApproval(linkedReq, {
          workspaceId: offCase.workspaceId,
          entityType: 'HRMS_OFFBOARDING',
          entityId: offCase.id,
          expectedRequestId: offCase.approvalRequestId,
          requiredTerminalOutcome: expectedOutcome,
        });
      }

      const approvedLwd = context?.approvedLastWorkingDate
        ? new Date(context.approvedLastWorkingDate)
        : offCase.requestedLastWorkingDate;

      const claim = await tx.hrmsOffboardingCase.updateMany({
        where: { id: offCase.id, workspaceId: offCase.workspaceId, status: offCase.status },
        data: {
          status: nextStatus,
          approvedLastWorkingDate: decision === 'APPROVE' ? approvedLwd : offCase.approvedLastWorkingDate,
          noticeBuyoutDays: context?.noticeBuyoutDays ?? offCase.noticeBuyoutDays,
        },
      });
      if (claim.count === 0) {
        throw new ConflictException({
          code: 'OFFBOARDING_CONCURRENT_CONFLICT',
          message: 'Offboarding case was modified concurrently. Reload and try again.',
        });
      }
      const next = await tx.hrmsOffboardingCase.findUniqueOrThrow({ where: { id: offCase.id } });

      await this.logAuditInTx(tx, {
        workspaceId: offCase.workspaceId,
        actorId,
        employeeId: offCase.employeeId,
        category: 'OFFBOARDING',
        action: `OFFBOARDING_${decision}`,
        resourceType: 'HrmsOffboardingCase',
        resourceId: offCase.id,
        summary: `Offboarding ${offCase.caseNumber} marked ${nextStatus}`,
        metadata: context?.comment ? { comment: context.comment } : undefined,
      });

      await this.recordOutboxInTx(tx, {
        eventId: deterministicHrEventId(
          'OFFBOARDING_DECIDED',
          offCase.workspaceId,
          offCase.id,
          `${nextStatus}:${offCase.approvalRequestId || 'direct'}`,
        ),
        workspaceId: offCase.workspaceId,
        eventType: 'hrms.offboarding.decided',
        aggregateType: 'HrmsOffboardingCase',
        aggregateId: offCase.id,
        actorId,
        data: { status: nextStatus, caseNumber: offCase.caseNumber },
      });

      return {
        updated: next,
        employeeUserId: offCase.employee?.userId || null,
        employeeFullName: offCase.employee?.fullName || 'Employee',
      };
    });

    if (updated && this.notifications && employeeUserId) {
      await this.notifications
        .dispatch({
          eventKey: 'hrms.offboarding.updated',
          workspaceId: updated.workspaceId,
          actorId: actorId || undefined,
          resourceType: 'HrmsOffboardingCase',
          resourceId: updated.id,
          targetUserId: employeeUserId,
          variables: {
            employee_name: employeeFullName,
            case_number: updated.caseNumber,
            offboarding_status: updated.status,
          },
        })
        .catch(() => null);
    }

    return updated;
  }

  async updateClearanceItem(actorId: string, workspaceId: string, itemId: string, dto: UpdateClearanceItemDto) {
    await this.access.assertAccess(actorId, workspaceId, PermissionKey.HRMS_OFFBOARDING_MANAGE, {
      write: true,
      feature: 'hrms_offboarding',
    });
    const item = await this.prisma.hrmsOffboardingClearanceItem.findFirst({ where: { id: itemId, workspaceId } });
    if (!item) throw new NotFoundException({ code: 'CLEARANCE_ITEM_NOT_FOUND', message: 'Clearance item not found.' });

    const updated = await this.prisma.$transaction(async (tx) => {
      const row = await tx.hrmsOffboardingClearanceItem.update({
        where: { id: item.id },
        data: {
          status: dto.status,
          notes: dto.notes ?? item.notes,
          clearedById: dto.status === 'CLEARED' || dto.status === 'WAIVED' ? actorId : null,
          clearedAt: dto.status === 'CLEARED' || dto.status === 'WAIVED' ? new Date() : null,
        },
      });
      if (item.linkedAssetId && dto.status === 'CLEARED') {
        const cond = (dto.returnedCondition || 'GOOD').toUpperCase();
        await tx.hrmsAsset.updateMany({
          where: { id: item.linkedAssetId, workspaceId },
          data: { status: cond === 'DAMAGED' ? 'IN_MAINTENANCE' : 'AVAILABLE', currentEmployeeId: null, condition: cond },
        });
      }
      const siblings = await tx.hrmsOffboardingClearanceItem.findMany({ where: { caseId: item.caseId } });
      const allCleared = siblings.every((s) => s.status === 'CLEARED' || s.status === 'WAIVED');
      if (allCleared) {
        await tx.hrmsOffboardingCase.update({
          where: { id: item.caseId },
          data: { status: 'READY_FOR_FNF' },
        });
      }
      return row;
    });
    return updated;
  }

  async submitExitInterview(actorId: string, workspaceId: string, caseId: string, dto: SubmitExitInterviewDto) {
    const { isOwner } = await this.access.assertAccess(actorId, workspaceId, PermissionKey.HRMS_OFFBOARDING_VIEW, {
      write: true,
      feature: 'hrms_offboarding',
      allowSelfServiceWhenRestricted: true,
    });
    const offCase = await this.prisma.hrmsOffboardingCase.findFirst({
      where: { id: caseId, workspaceId },
      include: { employee: { select: { userId: true } } },
    });
    if (!offCase) throw new NotFoundException({ code: 'OFFBOARDING_NOT_FOUND', message: 'Offboarding case not found.' });
    const isSelf = Boolean(offCase.employee?.userId && offCase.employee.userId === actorId);
    const canManage = isOwner || (await this.access.hasPermission(actorId, workspaceId, PermissionKey.HRMS_OFFBOARDING_MANAGE));
    if (!isSelf && !canManage) {
      throw new ForbiddenException({
        code: 'EXIT_INTERVIEW_FORBIDDEN',
        message: 'You can only submit an exit interview for your own offboarding case.',
      });
    }
    return this.prisma.hrmsOffboardingCase.update({
      where: { id: offCase.id },
      data: {
        exitInterviewCompletedAt: new Date(),
        exitInterviewJson: {
          ...dto.responses,
          submittedById: actorId,
          submittedAt: new Date().toISOString(),
        } as Prisma.InputJsonValue,
      },
    });
  }

  /**
   * Transfers all open Tasks owned/assigned to the exiting employee to an active replacement workspace member.
   */
  async reassignOpenTasks(actorId: string, workspaceId: string, caseId: string, dto: ReassignOffboardingTasksDto) {
    const { state } = await this.access.assertAccess(actorId, workspaceId, PermissionKey.HRMS_OFFBOARDING_MANAGE, {
      write: true,
      feature: 'hrms_offboarding',
    });
    const [offCase, targetMembership] = await Promise.all([
      this.prisma.hrmsOffboardingCase.findFirst({ where: { id: caseId, workspaceId }, include: { employee: true } }),
      this.prisma.workspaceMembership.findUnique({ where: { workspaceId_userId: { workspaceId, userId: dto.targetUserId } } }),
    ]);
    if (!offCase) throw new NotFoundException({ code: 'OFFBOARDING_NOT_FOUND', message: 'Offboarding case not found.' });
    if (!targetMembership || targetMembership.status !== 'ACTIVE') {
      throw new BadRequestException({ code: 'INVALID_TARGET_USER', message: 'Target handover user must be an active member of this workspace.' });
    }
    if (!state.features.tasksModuleSubscribed || !offCase.employee.userId) {
      return { reassignedCount: 0, tasksModuleSubscribed: state.features.tasksModuleSubscribed };
    }

    const departingUserId = offCase.employee.userId;
    const openTasks = await this.prisma.task.findMany({
      where: {
        workspaceId,
        deletedAt: null,
        completedAt: null,
        OR: [
          { ownerId: departingUserId },
          { primaryAssigneeId: departingUserId },
          { assignments: { some: { userId: departingUserId } } },
        ],
      },
      select: { id: true, ownerId: true, primaryAssigneeId: true },
    });

    await this.prisma.$transaction(async (tx) => {
      for (const t of openTasks) {
        await tx.task.update({
          where: { id: t.id },
          data: {
            ...(t.ownerId === departingUserId ? { ownerId: dto.targetUserId } : {}),
            ...(t.primaryAssigneeId === departingUserId ? { primaryAssigneeId: dto.targetUserId } : {}),
          },
        });
        await tx.taskAssignment.deleteMany({ where: { taskId: t.id, userId: departingUserId } });
        await tx.taskAssignment
          .upsert({
            where: { taskId_userId: { taskId: t.id, userId: dto.targetUserId } },
            create: { workspaceId, taskId: t.id, userId: dto.targetUserId, assignedBy: actorId },
            update: {},
          })
          .catch(() => null);
      }
      await tx.hrmsOffboardingCase.update({
        where: { id: offCase.id },
        data: {
          tasksReassignedToUserId: dto.targetUserId,
          tasksReassignedCount: openTasks.length,
        },
      });
    });

    await this.audit.log({
      workspaceId,
      actorId,
      employeeId: offCase.employeeId,
      category: 'OFFBOARDING',
      action: 'TASKS_REASSIGNED',
      resourceType: 'HrmsOffboardingCase',
      resourceId: offCase.id,
      summary: `Reassigned ${openTasks.length} open task(s) from ${offCase.employee.fullName} to replacement owner`,
    });
    return { reassignedCount: openTasks.length, targetUserId: dto.targetUserId };
  }

  /**
   * Revokes workspace access, enforces the Last Owner Rule, marks Employee RESIGNED/TERMINATED,
   * and preserves historical records per configured employee retention months.
   */
  async revokeAccessAndCompleteExit(actorId: string, workspaceId: string, caseId: string) {
    const auth = await this.access.assertAccess(actorId, workspaceId, PermissionKey.HRMS_OFFBOARDING_MANAGE, {
      write: true,
      feature: 'hrms_offboarding',
    });
    const offCase = await this.prisma.hrmsOffboardingCase.findFirst({
      where: { id: caseId, workspaceId },
      include: { employee: true, clearanceItems: true },
    });
    if (!offCase) throw new NotFoundException({ code: 'OFFBOARDING_NOT_FOUND', message: 'Offboarding case not found.' });
    await this.assertEmployeeInScope(actorId, workspaceId, auth.scope, offCase.employeeId);
    assertOffboardingEligibleForRevocation(offCase.status);

    const pendingAssets = offCase.clearanceItems.filter(
      (i) => i.linkedAssetId && i.status !== 'CLEARED' && i.status !== 'WAIVED',
    );
    if (pendingAssets.length > 0) {
      throw new ConflictException({
        code: 'PENDING_ASSET_RECOVERY',
        message: `${pendingAssets.length} company asset(s) must be returned or waived before completing offboarding.`,
      });
    }

    // Last Owner Rule protection
    if (offCase.employee.userId) {
      const membership = await this.prisma.workspaceMembership.findUnique({
        where: { workspaceId_userId: { workspaceId, userId: offCase.employee.userId } },
        include: { role: { select: { key: true } } },
      });
      if (membership?.role?.key === 'OWNER') {
        const otherOwners = await this.prisma.workspaceMembership.count({
          where: {
            workspaceId,
            status: 'ACTIVE',
            userId: { not: offCase.employee.userId },
            role: { key: 'OWNER' },
          },
        });
        if (otherOwners === 0) {
          throw new ForbiddenException({
            code: 'SOLE_OWNER_TRANSFER_REQUIRED',
            message: 'Cannot revoke access for the sole workspace owner. Transfer workspace ownership first.',
          });
        }
      }
    }

    const nextEmpStatus = offCase.separationType === 'TERMINATION' || offCase.separationType === 'ABSCONDING' ? 'TERMINATED' : 'RESIGNED';
    const exitDate = offCase.approvedLastWorkingDate || offCase.requestedLastWorkingDate;

    return this.runInTransaction(async (tx) => {
      await this.acquireOffboardingLock(tx, 'hrms_offboard_case', offCase.id);

      const liveCase =
        typeof (tx as any).hrmsOffboardingCase?.findFirst === 'function'
          ? await tx.hrmsOffboardingCase.findFirst({
              where: { id: offCase.id, workspaceId },
              include: { employee: true, clearanceItems: true },
            })
          : offCase;
      if (!liveCase) throw new NotFoundException({ code: 'OFFBOARDING_NOT_FOUND', message: 'Offboarding case not found.' });
      assertOffboardingEligibleForRevocation(liveCase.status);

      let completedCase: any;
      if (typeof (tx as any).hrmsOffboardingCase?.updateMany === 'function') {
        const claim = await tx.hrmsOffboardingCase.updateMany({
          where: {
            id: offCase.id,
            workspaceId,
            ...(liveCase.status ? { status: { in: ['CLEARANCE_IN_PROGRESS', 'READY_FOR_FNF', 'NOTICE_PERIOD'] } } : {}),
          },
          data: {
            accessRevokedAt: new Date(),
            status: 'COMPLETED',
          },
        });
        if (claim.count === 0) {
          throw new ConflictException({
            code: 'OFFBOARDING_ALREADY_COMPLETED',
            message: 'Offboarding access revocation and completion have already been executed.',
          });
        }
        completedCase = await tx.hrmsOffboardingCase.findUniqueOrThrow({ where: { id: offCase.id } });
      } else {
        completedCase = await tx.hrmsOffboardingCase.update({
          where: { id: offCase.id },
          data: {
            accessRevokedAt: new Date(),
            status: 'COMPLETED',
          },
        });
      }

      if (offCase.employee.userId) {
        await tx.workspaceMembership.updateMany({
          where: { workspaceId, userId: offCase.employee.userId, status: { not: 'DEACTIVATED' } },
          data: { status: 'DEACTIVATED', deactivatedAt: new Date(), taskAssignmentEligible: false },
        });
      }
      await tx.employee.update({
        where: { id: offCase.employeeId },
        data: {
          status: nextEmpStatus,
          exitDate,
          exitReason: offCase.reasonDetails || offCase.reasonCategory || offCase.separationType,
        },
      });
      // Synchronize future schedules/requests after exitDate while preserving historical attendance/leave/payroll/loan records
      await tx.hrmsShiftRosterEntry.updateMany({
        where: { workspaceId, employeeId: offCase.employeeId, date: { gt: exitDate }, status: { in: ['SCHEDULED', 'REMOTE'] } },
        data: { status: 'OFF', notes: `Employee offboarded (${nextEmpStatus})`, updatedById: actorId },
      });
      await tx.hrmsShiftAssignment.updateMany({
        where: { workspaceId, employeeId: offCase.employeeId, isActive: true, OR: [{ effectiveTo: null }, { effectiveTo: { gt: exitDate } }] },
        data: { effectiveTo: exitDate, isActive: false },
      });
      await releaseEmployeeExitLeavesInTx(tx, {
        workspaceId,
        employeeId: offCase.employeeId,
        exitDate,
        actorId,
        reason: `Auto-cancelled on offboarding exit (${offCase.caseNumber})`,
      });
      await tx.hrmsWorkforceRequest.updateMany({
        where: { workspaceId, employeeId: offCase.employeeId, status: 'PENDING', targetDate: { gt: exitDate } },
        data: { status: 'CANCELLED', reviewedById: actorId, reviewedAt: new Date(), reviewComment: 'Auto-cancelled on offboarding exit' },
      });
      await tx.hrmsEmploymentHistory.create({
        data: {
          workspaceId,
          employeeId: offCase.employeeId,
          changeType: nextEmpStatus,
          effectiveDate: exitDate,
          reason: `Offboarding ${offCase.caseNumber} completed (records retained until ${offCase.retentionUntilDate?.toISOString().slice(0, 10) || 'policy'})`,
          actorId,
        },
      });

      await this.logAuditInTx(tx, {
        workspaceId,
        actorId,
        employeeId: offCase.employeeId,
        category: 'OFFBOARDING',
        action: 'OFFBOARDING_COMPLETED_ACCESS_REVOKED',
        resourceType: 'HrmsOffboardingCase',
        resourceId: offCase.id,
        summary: `Revoked workspace access and completed offboarding ${offCase.caseNumber} (${nextEmpStatus})`,
      });

      await this.recordOutboxInTx(tx, {
        eventId: deterministicHrEventId('OFFBOARDING_COMPLETED', workspaceId, offCase.id, 'COMPLETED'),
        workspaceId,
        eventType: 'hrms.offboarding.completed',
        aggregateType: 'HrmsOffboardingCase',
        aggregateId: offCase.id,
        actorId,
        data: { employeeId: offCase.employeeId, status: nextEmpStatus },
      });

      return completedCase;
    });
  }

  /**
   * Integrates with Payroll Part 03 to create a FULL_AND_FINAL payroll run for the exiting employee.
   */
  async initiateFullAndFinalPayroll(actorId: string, workspaceId: string, caseId: string, dto: InitiateOffboardingFnfDto) {
    const auth = await this.access.assertAccess(actorId, workspaceId, PermissionKey.HRMS_OFFBOARDING_MANAGE, {
      write: true,
      feature: 'hrms_offboarding',
    });
    if (!this.payrollRuns) {
      throw new BadRequestException({ code: 'PAYROLL_UNAVAILABLE', message: 'Payroll engine is not available.' });
    }
    const offCase = await this.prisma.hrmsOffboardingCase.findFirst({
      where: { id: caseId, workspaceId },
      include: { employee: { select: { id: true, fullName: true, employeeCode: true } } },
    });
    if (!offCase) throw new NotFoundException({ code: 'OFFBOARDING_NOT_FOUND', message: 'Offboarding case not found.' });
    await this.assertEmployeeInScope(actorId, workspaceId, auth.scope, offCase.employeeId);

    if (!['CLEARANCE_IN_PROGRESS', 'READY_FOR_FNF', 'NOTICE_PERIOD', 'COMPLETED'].includes(offCase.status)) {
      throw new ConflictException({
        code: 'OFFBOARDING_NOT_APPROVED_FOR_EXIT',
        message: `Full & Final payroll cannot be initiated while offboarding case is in status ${offCase.status}.`,
      });
    }
    if (offCase.fnfPayrollRunId) {
      return { alreadyLinked: true, payrollRunId: offCase.fnfPayrollRunId };
    }

    const run = await this.payrollRuns.createRun(actorId, workspaceId, {
      periodKey: dto.periodKey,
      runType: 'FULL_AND_FINAL',
      employeeIds: [offCase.employeeId],
      notes: dto.notes || `Full & Final settlement linked to offboarding ${offCase.caseNumber} (${offCase.employee.fullName})`,
    } as any);

    await this.prisma.hrmsOffboardingCase.updateMany({
      where: { id: offCase.id, workspaceId, fnfPayrollRunId: null },
      data: { fnfPayrollRunId: run.id },
    });

    await this.audit.log({
      workspaceId,
      actorId,
      employeeId: offCase.employeeId,
      category: 'OFFBOARDING',
      action: 'FNF_PAYROLL_INITIATED',
      resourceType: 'HrmsOffboardingCase',
      resourceId: offCase.id,
      summary: `Initiated Full & Final payroll run (${run.runNumber || run.id}) for ${offCase.employee.fullName}`,
    });
    return { alreadyLinked: false, payrollRun: run };
  }

  /**
   * Generates branded Relieving Letter & Experience Certificate PDFs and stores them in HRMS Employee Documents.
   */
  async generateExitLetters(actorId: string, workspaceId: string, caseId: string) {
    await this.access.assertAccess(actorId, workspaceId, PermissionKey.HRMS_OFFBOARDING_MANAGE, {
      write: true,
      feature: 'hrms_offboarding',
    });
    const [offCase, ws] = await Promise.all([
      this.prisma.hrmsOffboardingCase.findFirst({
        where: { id: caseId, workspaceId },
        include: {
          employee: { include: { department: { select: { name: true } } } },
        },
      }),
      this.prisma.workspace.findUnique({ where: { id: workspaceId }, select: { name: true } }),
    ]);
    if (!offCase) throw new NotFoundException({ code: 'OFFBOARDING_NOT_FOUND', message: 'Offboarding case not found.' });

    const emp = offCase.employee;
    const orgName = ws?.name || 'Organization';
    const joinStr = emp.joiningDate ? emp.joiningDate.toISOString().slice(0, 10) : 'N/A';
    const lwdStr = (offCase.approvedLastWorkingDate || offCase.requestedLastWorkingDate).toISOString().slice(0, 10);

    const createPdfDoc = async (kind: 'RELIEVING_LETTER' | 'EXPERIENCE_LETTER', title: string, body: string) => {
      const buffer = await new Promise<Buffer>((resolve, reject) => {
        const doc = new PDFDocument({ size: 'A4', margin: 50 });
        const chunks: Buffer[] = [];
        doc.on('data', (c) => chunks.push(c));
        doc.on('end', () => resolve(Buffer.concat(chunks)));
        doc.on('error', reject);
        doc.fontSize(16).fillColor('#111827').text(orgName);
        doc.fontSize(10).fillColor('#6b7280').text(`${title} • Ref: ${offCase.caseNumber}`);
        doc.moveDown(0.7);
        doc.moveTo(50, doc.y).lineTo(545, doc.y).strokeColor('#e5e7eb').stroke();
        doc.moveDown(1);
        doc.fontSize(11).fillColor('#1f2937').text(body, { lineGap: 5 });
        doc.moveDown(2);
        doc.fontSize(9).fillColor('#6b7280').text(`Issued on ${new Date().toISOString().slice(0, 10)} by ${orgName} HR`, { align: 'left' });
        doc.end();
      });

      let assetId: string | null = null;
      if (this.storage) {
        const stored = await this.storage.uploadFile({
          workspaceId,
          ownerUserId: actorId,
          entityType: 'HRMS_DOCUMENT',
          entityId: emp.id,
          originalFileName: `${kind}-${emp.employeeCode}.pdf`,
          mimeType: 'application/pdf',
          buffer,
          isPrivate: true,
        });
        assetId = stored.assetId;
      }

      const empDoc = await this.prisma.hrmsEmployeeDocument.create({
        data: {
          workspaceId,
          employeeId: emp.id,
          title: `${title} (${offCase.caseNumber})`,
          category: kind,
          documentNumber: `${offCase.caseNumber}-${kind === 'RELIEVING_LETTER' ? 'REL' : 'EXP'}`,
          visibility: 'EMPLOYEE_AND_HR',
          status: 'ACTIVE',
          currentAssetId: assetId,
          generatedContent: body,
          uploadedById: actorId,
        },
      });
      if (assetId) {
        await this.prisma.hrmsDocumentVersion.create({
          data: {
            workspaceId,
            documentId: empDoc.id,
            versionNumber: 1,
            assetId,
            fileName: `${kind}-${emp.employeeCode}.pdf`,
            sizeBytes: buffer.length,
            mimeType: 'application/pdf',
            uploadedById: actorId,
          },
        });
      }
      return empDoc;
    };

    const relievingDoc = await createPdfDoc(
      'RELIEVING_LETTER',
      'Relieving Letter',
      `To Whom It May Concern,\n\nThis is to certify that ${emp.fullName} (Employee Code: ${emp.employeeCode}), holding the position of ${emp.designation || 'Employee'} in the ${emp.department?.name || 'Organization'} department, has been relieved from duties at ${orgName} effective close of business on ${lwdStr}.\n\nAll handover and clearance formalities have been noted under case ${offCase.caseNumber}. We wish ${emp.fullName} continued success in future endeavors.`,
    );

    const experienceDoc = await createPdfDoc(
      'EXPERIENCE_LETTER',
      'Experience Certificate',
      `To Whom It May Concern,\n\nThis is to certify that ${emp.fullName} (Employee Code: ${emp.employeeCode}) was employed with ${orgName} from ${joinStr} to ${lwdStr}.\n\nAt the time of separation, ${emp.fullName} served as ${emp.designation || 'Employee'} in the ${emp.department?.name || 'Organization'} department. During this tenure, their conduct and professional contributions were found satisfactory.\n\nWe wish them all the best in their future career.`,
    );

    await this.prisma.hrmsOffboardingCase.update({
      where: { id: offCase.id },
      data: {
        relievingLetterDocId: relievingDoc.id,
        experienceLetterDocId: experienceDoc.id,
      },
    });

    await this.audit.log({
      workspaceId,
      actorId,
      employeeId: emp.id,
      category: 'OFFBOARDING',
      action: 'EXIT_LETTERS_GENERATED',
      resourceType: 'HrmsOffboardingCase',
      resourceId: offCase.id,
      summary: `Generated Relieving Letter and Experience Certificate for ${emp.fullName}`,
    });

    return { relievingLetterDocId: relievingDoc.id, experienceLetterDocId: experienceDoc.id };
  }
}
