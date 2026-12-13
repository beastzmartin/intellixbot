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
import { ApprovalEngineService } from '../../approvals/services/approval-engine.service';
import { NotificationEngineService } from '../../notifications/services/notification-engine.service';
import { PermissionKey } from '../../rbac/constants/permissions.constant';
import { TenantSecurityService } from '../../rbac/services/tenant-security.service';
import {
  StartOnboardingPlanDto,
  SubmitPreJoiningFormDto,
  SubmitProbationReviewDto,
  UpdateOnboardingTaskDto,
  UpsertOnboardingTemplateDto,
} from '../dto/hrms-lifecycle.dto';
import { HrmsAccessService } from './hrms-access.service';
import { HrmsAuditService } from './hrms-audit.service';
import { HrmsEmployeesService } from './hrms-employees.service';

const TEMPLATE_SCOPE_PRIORITY: Record<string, number> = {
  DESIGNATION: 5,
  DEPARTMENT: 4,
  BRANCH: 3,
  EMPLOYMENT_TYPE: 2,
  WORKSPACE: 1,
};

const DEFAULT_ONBOARDING_ITEMS = [
  { title: 'Collect pre-joining identity & tax documents', phase: 'PRE_JOINING', assigneeRole: 'EMPLOYEE', dueDaysOffset: -3, createWorkspaceTask: false },
  { title: 'Provision laptop, ID card & email/SSO accounts', phase: 'PRE_JOINING', assigneeRole: 'IT', dueDaysOffset: -1, createWorkspaceTask: true },
  { title: 'Day-1 HR induction & workforce policy acknowledgments', phase: 'DAY_ONE', assigneeRole: 'HR', dueDaysOffset: 1, createWorkspaceTask: true },
  { title: 'Manager welcome, role expectations & 30-60-90 goals', phase: 'FIRST_WEEK', assigneeRole: 'MANAGER', dueDaysOffset: 5, createWorkspaceTask: true },
  { title: 'Complete mandatory compliance & security training', phase: 'FIRST_MONTH', assigneeRole: 'EMPLOYEE', dueDaysOffset: 14, createWorkspaceTask: false },
];

@Injectable()
export class HrmsOnboardingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: HrmsAccessService,
    private readonly audit: HrmsAuditService,
    private readonly employees: HrmsEmployeesService,
    @Optional()
    @Inject(forwardRef(() => ApprovalEngineService))
    private readonly approvalEngine?: ApprovalEngineService,
    @Optional() private readonly notifications?: NotificationEngineService,
    @Optional() private readonly tenantSecurity?: TenantSecurityService,
  ) {}

  async listTemplates(actorId: string, workspaceId: string) {
    await this.access.assertAccess(actorId, workspaceId, PermissionKey.HRMS_ONBOARDING_VIEW, {
      feature: 'hrms_onboarding',
    });
    return this.prisma.hrmsOnboardingTemplate.findMany({
      where: { workspaceId },
      orderBy: [{ isActive: 'desc' }, { updatedAt: 'desc' }],
    });
  }

  async upsertTemplate(actorId: string, workspaceId: string, dto: UpsertOnboardingTemplateDto) {
    await this.access.assertAccess(actorId, workspaceId, PermissionKey.HRMS_ONBOARDING_MANAGE, {
      write: true,
      feature: 'hrms_onboarding',
    });
    const code = dto.code.trim().toUpperCase();
    const data = {
      name: dto.name.trim(),
      scopeType: (dto.scopeType || 'WORKSPACE').toUpperCase(),
      departmentId: dto.departmentId || null,
      designationId: dto.designationId || null,
      branchId: dto.branchId || null,
      employmentType: dto.employmentType || null,
      itemsJson: dto.itemsJson as Prisma.InputJsonValue,
      isActive: dto.isActive ?? true,
    };

    if (this.tenantSecurity) {
      await this.tenantSecurity.assertEntitiesBelongToWorkspace(workspaceId, [
        { model: 'department', ids: [dto.departmentId], field: 'departmentId' },
        { model: 'hrmsDesignation', ids: [dto.designationId], field: 'designationId' },
        { model: 'hrmsBranch', ids: [dto.branchId], field: 'branchId' },
      ]);
    }
    const row = dto.id
      ? this.tenantSecurity
        ? await this.tenantSecurity.atomicUpdateInWorkspace<any>('hrmsOnboardingTemplate', dto.id, workspaceId, data, {
            resourceLabel: 'Onboarding template',
            code: 'ONBOARDING_TEMPLATE_NOT_FOUND',
          })
        : await (async () => {
            const existingTpl = await this.prisma.hrmsOnboardingTemplate.findFirst({ where: { id: dto.id, workspaceId } });
            if (!existingTpl) throw new NotFoundException({ code: 'ONBOARDING_TEMPLATE_NOT_FOUND', message: 'Onboarding template not found.' });
            return this.prisma.hrmsOnboardingTemplate.update({ where: { id: existingTpl.id }, data });
          })()
      : await this.prisma.hrmsOnboardingTemplate.upsert({
          where: { workspaceId_code: { workspaceId, code } },
          create: { workspaceId, code, ...data },
          update: data,
        });

    await this.audit.log({
      workspaceId,
      actorId,
      category: 'ONBOARDING',
      action: 'ONBOARDING_TEMPLATE_SAVED',
      resourceType: 'HrmsOnboardingTemplate',
      resourceId: row.id,
      summary: `Saved onboarding template ${row.code} (${row.name})`,
    });
    return row;
  }

  async listPlans(actorId: string, workspaceId: string, status?: string) {
    const { scope, state } = await this.access.assertAccess(actorId, workspaceId, PermissionKey.HRMS_ONBOARDING_VIEW, {
      feature: 'hrms_onboarding',
      allowSelfServiceWhenRestricted: true,
    });
    const visibleIds = await this.access.resolveVisibleEmployeeIds(actorId, workspaceId, scope);
    if (visibleIds !== null && visibleIds.length === 0) {
      return { tasksModuleSubscribed: state.features.tasksModuleSubscribed, items: [] };
    }

    const items = await this.prisma.hrmsOnboardingPlan.findMany({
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
            joiningDate: true,
            probationEndDate: true,
            userId: true,
            department: { select: { id: true, name: true } },
          },
        },
        template: { select: { id: true, code: true, name: true } },
        tasks: { orderBy: [{ sortOrder: 'asc' }, { dueDate: 'asc' }] },
      },
      orderBy: { createdAt: 'desc' },
    });

    return {
      tasksModuleSubscribed: state.features.tasksModuleSubscribed,
      items,
    };
  }

  async startOnboardingPlan(
    actorId: string,
    workspaceId: string,
    dto: StartOnboardingPlanDto,
    ctx?: { skipAccessCheck?: boolean },
  ) {
    const state = ctx?.skipAccessCheck
      ? await this.access.getSubscriptionState(workspaceId)
      : (
          await this.access.assertAccess(actorId, workspaceId, PermissionKey.HRMS_ONBOARDING_MANAGE, {
            write: true,
            feature: 'hrms_onboarding',
          })
        ).state;

    const emp = await this.prisma.employee.findFirst({
      where: { id: dto.employeeId, workspaceId, deletedAt: null },
      include: { primaryManagerEmployee: { select: { userId: true } } },
    });
    if (!emp) throw new NotFoundException({ code: 'EMPLOYEE_NOT_FOUND', message: 'Employee not found.' });

    let template: any = null;
    if (dto.templateId) {
      template = await this.prisma.hrmsOnboardingTemplate.findFirst({ where: { id: dto.templateId, workspaceId } });
      if (!template) {
        throw new BadRequestException({
          code: 'INVALID_WORKSPACE_REFERENCE',
          message: 'Invalid templateId for this workspace.',
        });
      }
    }

    if (!template) {
      const candidates = await this.prisma.hrmsOnboardingTemplate.findMany({
        where: { workspaceId, isActive: true },
      });
      const matched = candidates
        .filter((t) => {
          if (t.scopeType === 'DESIGNATION') return Boolean(emp.designationId && t.designationId === emp.designationId);
          if (t.scopeType === 'DEPARTMENT') return Boolean(emp.departmentId && t.departmentId === emp.departmentId);
          if (t.scopeType === 'BRANCH') return Boolean(emp.branchId && t.branchId === emp.branchId);
          if (t.scopeType === 'EMPLOYMENT_TYPE') return Boolean(emp.employmentType && t.employmentType === emp.employmentType);
          return t.scopeType === 'WORKSPACE';
        })
        .sort((a, b) => (TEMPLATE_SCOPE_PRIORITY[b.scopeType] || 0) - (TEMPLATE_SCOPE_PRIORITY[a.scopeType] || 0));
      template = matched[0] || null;
    }

    const startDate = dto.startDate ? new Date(dto.startDate) : emp.joiningDate || new Date();
    const settings = await this.prisma.hrmsWorkspaceSettings.findUnique({ where: { workspaceId } });
    const defaultProbationDays = settings?.defaultProbationDays ?? 90;
    const probationEndDate = dto.probationEndDate
      ? new Date(dto.probationEndDate)
      : emp.probationEndDate || new Date(startDate.getTime() + defaultProbationDays * 86_400_000);

    const templateItems = Array.isArray(template?.itemsJson) && (template.itemsJson as any[]).length > 0
      ? (template.itemsJson as Array<any>)
      : DEFAULT_ONBOARDING_ITEMS;

    const linkedPolicyIds = Array.from(
      new Set(templateItems.map((it) => it?.linkedPolicyId).filter((v): v is string => Boolean(v))),
    );
    const linkedProgramIds = Array.from(
      new Set(templateItems.map((it) => it?.linkedTrainingProgramId).filter((v): v is string => Boolean(v))),
    );
    if (this.tenantSecurity && (linkedPolicyIds.length > 0 || linkedProgramIds.length > 0)) {
      await this.tenantSecurity.assertEntitiesBelongToWorkspace(workspaceId, [
        { model: 'hrmsWorkforcePolicy', ids: linkedPolicyIds, field: 'linkedPolicyId' },
        { model: 'hrmsTrainingProgram', ids: linkedProgramIds, field: 'linkedTrainingProgramId' },
      ]);
    }

    const { plan, createdEntries } = await this.prisma.$transaction(async (tx) => {
      const createdPlan = await tx.hrmsOnboardingPlan.create({
        data: {
          workspaceId,
          employeeId: emp.id,
          templateId: template?.id || null,
          status: 'IN_PROGRESS',
          startDate,
          targetCompletionDate: dto.targetCompletionDate
            ? new Date(dto.targetCompletionDate)
            : new Date(startDate.getTime() + 30 * 86_400_000),
          probationStatus: emp.status === 'PROBATION' ? 'IN_PROBATION' : 'CONFIRMED',
          probationEndDate,
          progressPct: 0,
        },
      });

      const entries: Array<{ obTask: any; item: any; role: string; assignedToUserId: string | null; dueDate: Date }> = [];
      for (let i = 0; i < templateItems.length; i++) {
        const item = templateItems[i];
        const dueDate = new Date(startDate.getTime() + Number(item.dueDaysOffset ?? (i + 1) * 2) * 86_400_000);
        const role = String(item.assigneeRole || 'HR').toUpperCase();
        let assignedToUserId: string | null = null;
        if (role === 'EMPLOYEE') assignedToUserId = emp.userId || null;
        else if (role === 'MANAGER') assignedToUserId = emp.primaryManagerEmployee?.userId || emp.reportingManagerId || null;
        else assignedToUserId = actorId;

        const obTask = await tx.hrmsOnboardingTask.create({
          data: {
            workspaceId,
            planId: createdPlan.id,
            employeeId: emp.id,
            title: String(item.title),
            description: item.description ? String(item.description) : null,
            phase: String(item.phase || 'DAY_ONE').toUpperCase(),
            assigneeRole: role,
            assignedToUserId,
            dueDate,
            status: 'PENDING',
            linkedPolicyId: item.linkedPolicyId || null,
            linkedTrainingProgramId: item.linkedTrainingProgramId || null,
            sortOrder: i,
          },
        });
        entries.push({ obTask, item, role, assignedToUserId, dueDate });
      }
      return { plan: createdPlan, createdEntries: entries };
    });

    // Optional Tasks module integration when subscribed (falls back cleanly when unsubscribed)
    const canCreateWorkspaceTasks = Boolean(state.features.tasksModuleSubscribed && dto.syncWorkspaceTasks !== false);
    let defaultTaskStatusId: string | null = null;
    let nextTaskNumber = 0;
    if (canCreateWorkspaceTasks) {
      const [statusRow, maxNum] = await Promise.all([
        this.prisma.taskStatus.findFirst({
          where: { workspaceId, category: { in: ['TODO', 'IN_PROGRESS'] } },
          orderBy: { sortOrder: 'asc' },
          select: { id: true },
        }),
        this.prisma.task.aggregate({ where: { workspaceId }, _max: { taskNumber: true } }),
      ]);
      defaultTaskStatusId = statusRow?.id || null;
      nextTaskNumber = (maxNum._max.taskNumber || 0) + 1;
    }

    const createdTasks: any[] = [];
    for (const entry of createdEntries) {
      const { obTask, item, role, assignedToUserId, dueDate } = entry;
      if (canCreateWorkspaceTasks && item.createWorkspaceTask && defaultTaskStatusId) {
        try {
          const tNum = nextTaskNumber++;
          const task = await this.prisma.task.create({
            data: {
              workspaceId,
              taskNumber: tNum,
              taskKey: `ONB-${tNum}`,
              title: `[Onboarding: ${emp.fullName}] ${obTask.title}`,
              description: obTask.description || `Auto-generated HRMS onboarding responsibility (${role}) for ${emp.fullName} (${emp.employeeCode}).`,
              statusId: defaultTaskStatusId,
              priority: 'MEDIUM',
              taskType: 'TASK',
              createdBy: actorId,
              ownerId: assignedToUserId || actorId,
              primaryAssigneeId: assignedToUserId || actorId,
              dueDate,
              departmentId: emp.departmentId || null,
              sourceModule: 'HRMS_ONBOARDING',
              sourceRecordId: obTask.id,
            },
          });
          if (assignedToUserId) {
            await this.prisma.taskAssignment
              .create({ data: { workspaceId, taskId: task.id, userId: assignedToUserId, assignedBy: actorId } })
              .catch(() => null);
          }
          await this.prisma.hrmsOnboardingTask.updateMany({
            where: { id: obTask.id, workspaceId },
            data: { linkedTaskId: task.id },
          });
          obTask.linkedTaskId = task.id;
        } catch {
          // Maintain independent HR checklist cleanly if Tasks creation encounters constraints
        }
      }

      if (this.notifications && assignedToUserId) {
        await this.notifications
          .dispatch({
            eventKey: 'hrms.onboarding.assigned',
            workspaceId,
            actorId,
            resourceType: 'HrmsOnboardingTask',
            resourceId: obTask.id,
            targetUserId: assignedToUserId,
            variables: {
              employee_name: emp.fullName,
              task_title: obTask.title,
              due_date: dueDate.toISOString().slice(0, 10),
            },
          })
          .catch(() => null);
      }

      createdTasks.push(obTask);
    }

    await this.audit.log({
      workspaceId,
      actorId,
      employeeId: emp.id,
      category: 'ONBOARDING',
      action: 'ONBOARDING_PLAN_STARTED',
      resourceType: 'HrmsOnboardingPlan',
      resourceId: plan.id,
      summary: `Started onboarding plan for ${emp.fullName} with ${createdTasks.length} checklist items`,
    });

    return { ...plan, tasks: createdTasks, tasksModuleSynced: canCreateWorkspaceTasks };
  }

  async updateOnboardingTask(actorId: string, workspaceId: string, taskId: string, dto: UpdateOnboardingTaskDto) {
    const auth = await this.access.assertAccess(actorId, workspaceId, PermissionKey.HRMS_ONBOARDING_VIEW, {
      write: true,
      feature: 'hrms_onboarding',
      allowSelfServiceWhenRestricted: true,
    });
    const canManage = auth.isOwner || (await this.access.hasPermission(actorId, workspaceId, PermissionKey.HRMS_ONBOARDING_MANAGE));
    const actorEmp = await this.access.resolveActorEmployee(actorId, workspaceId);
    const task = await this.prisma.hrmsOnboardingTask.findFirst({ where: { id: taskId, workspaceId } });
    if (!task) throw new NotFoundException({ code: 'ONBOARDING_TASK_NOT_FOUND', message: 'Onboarding task not found.' });
    if (!canManage && task.employeeId !== actorEmp?.id && task.assignedToUserId !== actorId) {
      throw new ForbiddenException({
        code: 'ONBOARDING_TASK_ACCESS_DENIED',
        message: 'You cannot update another employee’s onboarding task.',
      });
    }
    if (this.tenantSecurity && dto.linkedDocumentId) {
      await this.tenantSecurity.assertEntitiesBelongToWorkspace(workspaceId, [
        { model: 'hrmsEmployeeDocument', ids: [dto.linkedDocumentId], field: 'linkedDocumentId' },
      ]);
    }

    const updated = this.tenantSecurity
      ? await this.tenantSecurity.atomicUpdateInWorkspace<any>(
          'hrmsOnboardingTask',
          task.id,
          workspaceId,
          {
            status: dto.status,
            notes: dto.notes ?? task.notes,
            linkedDocumentId: dto.linkedDocumentId ?? task.linkedDocumentId,
            completedAt: dto.status === 'COMPLETED' ? new Date() : null,
            completedById: dto.status === 'COMPLETED' ? actorId : null,
          },
          { resourceLabel: 'Onboarding task', code: 'ONBOARDING_TASK_NOT_FOUND' },
        )
      : await this.prisma.hrmsOnboardingTask.update({
          where: { id: task.id },
          data: {
            status: dto.status,
            notes: dto.notes ?? task.notes,
            linkedDocumentId: dto.linkedDocumentId ?? task.linkedDocumentId,
            completedAt: dto.status === 'COMPLETED' ? new Date() : null,
            completedById: dto.status === 'COMPLETED' ? actorId : null,
          },
        });

    const siblings = await this.prisma.hrmsOnboardingTask.findMany({ where: { workspaceId, planId: task.planId } });
    const done = siblings.filter((s) => s.status === 'COMPLETED' || s.status === 'SKIPPED').length;
    const progressPct = siblings.length > 0 ? Math.round((done / siblings.length) * 100) : 100;
    await this.prisma.hrmsOnboardingPlan.updateMany({
      where: { id: task.planId, workspaceId },
      data: {
        progressPct,
        status: progressPct === 100 ? 'COMPLETED' : 'IN_PROGRESS',
        completedAt: progressPct === 100 ? new Date() : null,
      },
    });

    await this.audit.log({
      workspaceId,
      actorId,
      employeeId: task.employeeId,
      category: 'ONBOARDING',
      action: 'ONBOARDING_TASK_UPDATED',
      resourceType: 'HrmsOnboardingTask',
      resourceId: task.id,
      summary: `Updated onboarding task "${task.title}" to ${dto.status} (${progressPct}% complete)`,
    });
    return { task: updated, progressPct };
  }

  async submitPreJoiningForm(actorId: string, workspaceId: string, planId: string, dto: SubmitPreJoiningFormDto) {
    const auth = await this.access.assertAccess(actorId, workspaceId, PermissionKey.HRMS_ONBOARDING_VIEW, {
      write: true,
      feature: 'hrms_onboarding',
      allowSelfServiceWhenRestricted: true,
    });
    const canManage = auth.isOwner || (await this.access.hasPermission(actorId, workspaceId, PermissionKey.HRMS_ONBOARDING_MANAGE));
    const actorEmp = await this.access.resolveActorEmployee(actorId, workspaceId);
    const plan = await this.prisma.hrmsOnboardingPlan.findFirst({ where: { id: planId, workspaceId } });
    if (!plan) throw new NotFoundException({ code: 'ONBOARDING_PLAN_NOT_FOUND', message: 'Onboarding plan not found.' });
    if (!canManage && plan.employeeId !== actorEmp?.id) {
      throw new ForbiddenException({
        code: 'PRE_JOINING_ACCESS_DENIED',
        message: 'You cannot submit pre-joining details for another employee.',
      });
    }
    const formPayload = {
      ...((plan.preJoiningFormJson as Record<string, unknown>) || {}),
      ...dto.formData,
      submittedById: actorId,
      submittedAt: new Date().toISOString(),
    } as Prisma.InputJsonValue;
    if (this.tenantSecurity) {
      return this.tenantSecurity.atomicUpdateInWorkspace<any>(
        'hrmsOnboardingPlan',
        plan.id,
        workspaceId,
        { preJoiningFormJson: formPayload },
        { resourceLabel: 'Onboarding plan', code: 'ONBOARDING_PLAN_NOT_FOUND' },
      );
    }
    const updatedPreJoining = await this.prisma.hrmsOnboardingPlan.updateMany({
      where: { id: plan.id, workspaceId },
      data: { preJoiningFormJson: formPayload },
    });
    if (updatedPreJoining.count === 0) {
      throw new NotFoundException({ code: 'ONBOARDING_PLAN_NOT_FOUND', message: 'Onboarding plan not found.' });
    }
    return this.prisma.hrmsOnboardingPlan.findFirstOrThrow({ where: { id: plan.id, workspaceId } });
  }

  async submitProbationReview(actorId: string, workspaceId: string, planId: string, dto: SubmitProbationReviewDto) {
    const auth = await this.access.assertAnyAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_ONBOARDING_MANAGE, PermissionKey.HRMS_ONBOARDING_VIEW],
      { write: true, feature: 'hrms_onboarding' },
    );
    const plan = await this.prisma.hrmsOnboardingPlan.findFirst({
      where: { id: planId, workspaceId },
      include: { employee: true },
    });
    if (!plan) throw new NotFoundException({ code: 'ONBOARDING_PLAN_NOT_FOUND', message: 'Onboarding plan not found.' });
    const canManage =
      auth.isOwner || (await this.access.hasPermission(actorId, workspaceId, PermissionKey.HRMS_ONBOARDING_MANAGE));
    // Maker-checker invariant: even HR managers cannot review/confirm their own probation
    if (plan.employee?.userId === actorId && !auth.isOwner) {
      throw new ForbiddenException({
        code: 'SELF_PROBATION_REVIEW_FORBIDDEN',
        message: 'You cannot submit or approve a probation decision for yourself.',
      });
    }
    if (!canManage) {
      const visible = await this.access.resolveVisibleEmployeeIds(actorId, workspaceId, auth.scope);
      if (visible !== null && !visible.includes(plan.employeeId)) {
        throw new NotFoundException({ code: 'ONBOARDING_PLAN_NOT_FOUND', message: 'Onboarding plan not found in your team scope.' });
      }
    }
    if (dto.decision === 'EXTEND' && !dto.extendedUntilDate) {
      throw new BadRequestException({ code: 'EXTENSION_DATE_REQUIRED', message: 'extendedUntilDate is required when extending probation.' });
    }

    const reviewPayload = {
      decision: dto.decision,
      extendedUntilDate: dto.extendedUntilDate || null,
      evaluationNotes: dto.evaluationNotes.trim(),
      reviewedById: actorId,
      reviewedAt: new Date().toISOString(),
    };

    const routeForApproval = !canManage || Boolean(dto.submitForApproval);
    if (routeForApproval && this.approvalEngine) {
      await this.prisma.hrmsOnboardingPlan.updateMany({
        where: { id: plan.id, workspaceId },
        data: {
          probationStatus: 'PENDING_REVIEW',
          probationReviewJson: reviewPayload as Prisma.InputJsonValue,
        },
      });
      let updated = await this.prisma.hrmsOnboardingPlan.findFirstOrThrow({ where: { id: plan.id, workspaceId } });
      try {
        const req = await this.approvalEngine.submit(actorId, {
          workspaceId,
          checkpoint: 'STATUS',
          checkpointKey: `probation:${plan.id}`,
          module: 'HRMS',
          entityType: 'HRMS_PROBATION_REVIEW',
          entityId: plan.id,
          departmentId: plan.employee.departmentId || null,
          title: `Probation ${dto.decision} for ${plan.employee.fullName} (${plan.employee.employeeCode})`,
          remarks: dto.evaluationNotes,
          idempotencyKey: `hrms_prob:${plan.id}:${Date.now()}`,
          pendingChange: { type: 'HRMS_WORKFORCE', entityType: 'HRMS_PROBATION_REVIEW', entityId: plan.id },
          skipReadiness: true,
        });
        if (req?.id) {
          await this.prisma.hrmsOnboardingPlan.updateMany({
            where: { id: plan.id, workspaceId },
            data: { approvalRequestId: req.id },
          });
          updated = await this.prisma.hrmsOnboardingPlan.findFirstOrThrow({ where: { id: plan.id, workspaceId } });
        }
      } catch {
        // Direct apply remains available
      }
      return updated;
    }

    return this.applyProbationDecision(plan.id, reviewPayload, actorId);
  }

  async reconcileProbationApproval(planId: string, outcome: 'APPROVED' | 'REJECTED' | 'CANCELLED', actorId: string | null) {
    const plan = await this.prisma.hrmsOnboardingPlan.findUnique({ where: { id: planId } });
    if (!plan) return;
    if (outcome !== 'APPROVED') {
      await this.prisma.hrmsOnboardingPlan.update({
        where: { id: planId },
        data: { probationStatus: 'IN_PROBATION' },
      });
      return;
    }
    const reviewPayload = (plan.probationReviewJson as Record<string, any>) || { decision: 'CONFIRM' };
    await this.applyProbationDecision(planId, reviewPayload, actorId || reviewPayload.reviewedById || 'SYSTEM');
  }

  private async applyProbationDecision(planId: string, reviewPayload: Record<string, any>, actorId: string) {
    const plan = await this.prisma.hrmsOnboardingPlan.findUnique({ where: { id: planId }, include: { employee: true } });
    if (!plan) return null;
    const decision = String(reviewPayload.decision || 'CONFIRM');
    const nextProbStatus = decision === 'CONFIRM' ? 'CONFIRMED' : decision === 'EXTEND' ? 'EXTENDED' : 'TERMINATED';

    const updated = await this.prisma.$transaction(async (tx) => {
      const planRes = await tx.hrmsOnboardingPlan.updateMany({
        where: { id: plan.id, workspaceId: plan.workspaceId },
        data: {
          probationStatus: nextProbStatus,
          probationEndDate: decision === 'EXTEND' && reviewPayload.extendedUntilDate ? new Date(reviewPayload.extendedUntilDate) : plan.probationEndDate,
          probationReviewJson: reviewPayload as Prisma.InputJsonValue,
        },
      });
      if (planRes.count === 0) {
        throw new NotFoundException({ code: 'ONBOARDING_PLAN_NOT_FOUND', message: 'Onboarding plan not found.' });
      }

      if (decision === 'CONFIRM') {
        await tx.employee.updateMany({
          where: { id: plan.employeeId, workspaceId: plan.workspaceId, deletedAt: null },
          data: { status: 'ACTIVE', confirmationDate: new Date() },
        });
        await tx.hrmsEmploymentHistory.create({
          data: {
            workspaceId: plan.workspaceId,
            employeeId: plan.employeeId,
            changeType: 'PROBATION_CONFIRMED',
            effectiveDate: new Date(),
            reason: reviewPayload.evaluationNotes || 'Probation confirmed',
            actorId: actorId || undefined,
          },
        });
      } else if (decision === 'EXTEND' && reviewPayload.extendedUntilDate) {
        await tx.employee.updateMany({
          where: { id: plan.employeeId, workspaceId: plan.workspaceId, deletedAt: null },
          data: { probationEndDate: new Date(reviewPayload.extendedUntilDate) },
        });
        await tx.hrmsEmploymentHistory.create({
          data: {
            workspaceId: plan.workspaceId,
            employeeId: plan.employeeId,
            changeType: 'PROBATION_EXTENDED',
            effectiveDate: new Date(),
            reason: reviewPayload.evaluationNotes || 'Probation extended',
            actorId: actorId || undefined,
          },
        });
      }
      return tx.hrmsOnboardingPlan.findFirstOrThrow({ where: { id: plan.id, workspaceId: plan.workspaceId } });
    });

    await this.audit.log({
      workspaceId: plan.workspaceId,
      actorId,
      employeeId: plan.employeeId,
      category: 'ONBOARDING',
      action: `PROBATION_${nextProbStatus}`,
      resourceType: 'HrmsOnboardingPlan',
      resourceId: plan.id,
      summary: `Probation ${nextProbStatus} for ${plan.employee.fullName}`,
    });
    return updated;
  }
}
