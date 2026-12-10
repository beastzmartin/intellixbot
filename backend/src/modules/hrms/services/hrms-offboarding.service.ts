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
import { PlatformStorageService } from '../../integrations/platform-storage.service';
import { NotificationEngineService } from '../../notifications/services/notification-engine.service';
import { PermissionKey } from '../../rbac/constants/permissions.constant';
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

    const [emp, activeCase, assignedAssets, settings, count] = await Promise.all([
      this.prisma.employee.findFirst({ where: { id: employeeId, workspaceId, deletedAt: null } }),
      this.prisma.hrmsOffboardingCase.findFirst({
        where: { workspaceId, employeeId, status: { notIn: ['COMPLETED', 'WITHDRAWN', 'REJECTED'] } },
      }),
      this.prisma.hrmsAsset.findMany({ where: { workspaceId, currentEmployeeId: employeeId, status: 'ASSIGNED' } }),
      this.prisma.hrmsWorkspaceSettings.findUnique({ where: { workspaceId } }),
      this.prisma.hrmsOffboardingCase.count({ where: { workspaceId } }),
    ]);

    if (!emp) throw new NotFoundException({ code: 'EMPLOYEE_NOT_FOUND', message: 'Employee not found.' });
    if (activeCase) {
      throw new ConflictException({
        code: 'OFFBOARDING_ALREADY_ACTIVE',
        message: `An active offboarding case (${activeCase.caseNumber}) already exists for ${emp.fullName}.`,
      });
    }

    const resigDate = dto.resignationDate ? new Date(dto.resignationDate) : new Date();
    const noticeDays = dto.noticePeriodDays ?? 30;
    const requestedLwd = dto.requestedLastWorkingDate
      ? new Date(dto.requestedLastWorkingDate)
      : new Date(resigDate.getTime() + noticeDays * 86_400_000);
    const retentionMonths = settings?.employeeRetentionMonths ?? 84;
    const retentionUntil = new Date(requestedLwd);
    retentionUntil.setUTCMonth(retentionUntil.getUTCMonth() + retentionMonths);

    const caseNumber = `EXT-${new Date().getUTCFullYear()}-${String(count + 1).padStart(4, '0')}`;
    const submit = dto.submitForApproval !== false;

    const created = await this.prisma.$transaction(async (tx) => {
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

      return tx.hrmsOffboardingCase.findUnique({
        where: { id: offCase.id },
        include: { clearanceItems: true, employee: { select: { id: true, employeeCode: true, fullName: true } } },
      });
    });

    if (submit && created && this.approvalEngine) {
      try {
        const req = await this.approvalEngine.submit(actorId, {
          workspaceId,
          checkpoint: 'STATUS',
          checkpointKey: `offboarding:${created.id}`,
          module: 'HRMS',
          entityType: 'HRMS_OFFBOARDING',
          entityId: created.id,
          departmentId: emp.departmentId || null,
          title: `Exit / Separation ${created.caseNumber}: ${emp.fullName} (LWD ${requestedLwd.toISOString().slice(0, 10)})`,
          remarks: dto.reasonDetails || null,
          idempotencyKey: `hrms_offboard:${created.id}`,
          pendingChange: { type: 'HRMS_WORKFORCE', entityType: 'HRMS_OFFBOARDING', entityId: created.id },
          skipReadiness: true,
        });
        if (req?.id) {
          await this.prisma.hrmsOffboardingCase.update({
            where: { id: created.id },
            data: { approvalRequestId: req.id },
          });
        }
      } catch {
        // Direct approval remains available
      }
    }

    await this.audit.log({
      workspaceId,
      actorId,
      employeeId: emp.id,
      category: 'OFFBOARDING',
      action: 'OFFBOARDING_INITIATED',
      resourceType: 'HrmsOffboardingCase',
      resourceId: created?.id,
      summary: `Initiated offboarding ${caseNumber} (${dto.separationType || 'RESIGNATION'}) for ${emp.fullName} with ${assignedAssets.length} asset recovery check(s)`,
    });
    return created;
  }

  async decideExit(actorId: string, workspaceId: string, caseId: string, dto: ApproveOffboardingDto) {
    await this.access.assertAccess(actorId, workspaceId, PermissionKey.HRMS_OFFBOARDING_MANAGE, {
      write: true,
      feature: 'hrms_offboarding',
    });
    const offCase = await this.prisma.hrmsOffboardingCase.findFirst({
      where: { id: caseId, workspaceId },
      include: { employee: { select: { id: true, fullName: true, userId: true } } },
    });
    if (!offCase) throw new NotFoundException({ code: 'OFFBOARDING_NOT_FOUND', message: 'Offboarding case not found.' });

    const nextStatus =
      dto.decision === 'APPROVE'
        ? 'CLEARANCE_IN_PROGRESS'
        : dto.decision === 'REJECT'
          ? 'REJECTED'
          : 'WITHDRAWN';
    const approvedLwd = dto.approvedLastWorkingDate
      ? new Date(dto.approvedLastWorkingDate)
      : offCase.requestedLastWorkingDate;

    const updated = await this.prisma.hrmsOffboardingCase.update({
      where: { id: offCase.id },
      data: {
        status: nextStatus,
        approvedLastWorkingDate: dto.decision === 'APPROVE' ? approvedLwd : offCase.approvedLastWorkingDate,
        noticeBuyoutDays: dto.noticeBuyoutDays ?? offCase.noticeBuyoutDays,
      },
    });

    if (this.notifications && offCase.employee.userId) {
      await this.notifications
        .dispatch({
          eventKey: 'hrms.offboarding.updated',
          workspaceId,
          actorId,
          resourceType: 'HrmsOffboardingCase',
          resourceId: offCase.id,
          targetUserId: offCase.employee.userId,
          variables: {
            employee_name: offCase.employee.fullName,
            case_number: offCase.caseNumber,
            offboarding_status: nextStatus,
          },
        })
        .catch(() => null);
    }

    await this.audit.log({
      workspaceId,
      actorId,
      employeeId: offCase.employeeId,
      category: 'OFFBOARDING',
      action: `OFFBOARDING_${dto.decision}`,
      resourceType: 'HrmsOffboardingCase',
      resourceId: offCase.id,
      summary: `Offboarding ${offCase.caseNumber} marked ${nextStatus}`,
    });
    return updated;
  }

  async reconcileOffboardingApproval(caseId: string, outcome: 'APPROVED' | 'REJECTED' | 'CANCELLED') {
    const offCase = await this.prisma.hrmsOffboardingCase.findUnique({ where: { id: caseId } });
    if (!offCase) return;
    await this.prisma.hrmsOffboardingCase.update({
      where: { id: caseId },
      data: {
        status: outcome === 'APPROVED' ? 'CLEARANCE_IN_PROGRESS' : outcome === 'REJECTED' ? 'REJECTED' : 'WITHDRAWN',
        approvedLastWorkingDate: outcome === 'APPROVED' ? offCase.requestedLastWorkingDate : offCase.approvedLastWorkingDate,
      },
    });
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
    await this.access.assertAccess(actorId, workspaceId, PermissionKey.HRMS_OFFBOARDING_MANAGE, {
      write: true,
      feature: 'hrms_offboarding',
    });
    const offCase = await this.prisma.hrmsOffboardingCase.findFirst({
      where: { id: caseId, workspaceId },
      include: { employee: true, clearanceItems: true },
    });
    if (!offCase) throw new NotFoundException({ code: 'OFFBOARDING_NOT_FOUND', message: 'Offboarding case not found.' });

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

    const updated = await this.prisma.$transaction(async (tx) => {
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
      // Synchronize future schedules/requests after exitDate while preserving historical attendance/leave records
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
      return tx.hrmsOffboardingCase.update({
        where: { id: offCase.id },
        data: {
          accessRevokedAt: new Date(),
          status: 'COMPLETED',
        },
      });
    });

    await this.audit.log({
      workspaceId,
      actorId,
      employeeId: offCase.employeeId,
      category: 'OFFBOARDING',
      action: 'OFFBOARDING_COMPLETED_ACCESS_REVOKED',
      resourceType: 'HrmsOffboardingCase',
      resourceId: offCase.id,
      summary: `Revoked workspace access and completed offboarding ${offCase.caseNumber} (${nextEmpStatus})`,
    });
    return updated;
  }

  /**
   * Integrates with Payroll Part 03 to create a FULL_AND_FINAL payroll run for the exiting employee.
   */
  async initiateFullAndFinalPayroll(actorId: string, workspaceId: string, caseId: string, dto: InitiateOffboardingFnfDto) {
    await this.access.assertAccess(actorId, workspaceId, PermissionKey.HRMS_OFFBOARDING_MANAGE, {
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
    if (offCase.fnfPayrollRunId) {
      return { alreadyLinked: true, payrollRunId: offCase.fnfPayrollRunId };
    }

    const run = await this.payrollRuns.createRun(actorId, workspaceId, {
      periodKey: dto.periodKey,
      runType: 'FULL_AND_FINAL',
      employeeIds: [offCase.employeeId],
      notes: dto.notes || `Full & Final settlement linked to offboarding ${offCase.caseNumber} (${offCase.employee.fullName})`,
    } as any);

    await this.prisma.hrmsOffboardingCase.update({
      where: { id: offCase.id },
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
