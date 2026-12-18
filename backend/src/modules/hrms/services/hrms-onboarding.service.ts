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
import { PrismaService } from '../../../core/database/prisma.service';
import { ApprovalEngineService } from '../../approvals/services/approval-engine.service';
import { NotificationEngineService } from '../../notifications/services/notification-engine.service';
import { PermissionKey, PermissionScope } from '../../rbac/constants/permissions.constant';
import { TenantSecurityService } from '../../rbac/services/tenant-security.service';
import {
  assertAuthoritativeLinkedApproval,
  deterministicHrEventId,
  submitLinkedApprovalInTx,
} from '../domain/hr-approval-consistency';
import { assertIndependentRecruitmentOrExitActor } from '../domain/hr-lifecycle-consistency';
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

  private async runInTransaction<T>(fn: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
    if (typeof (this.prisma as any).$transaction === 'function') {
      return this.prisma.$transaction(fn);
    }
    return fn(this.prisma as unknown as Prisma.TransactionClient);
  }

  private async acquireOnboardingLock(tx: Prisma.TransactionClient, namespace: string, key: string): Promise<void> {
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

    const { plan, emp, createdEntries, alreadyExisted } = await this.runInTransaction((tx) =>
      this.startOnboardingPlanCoreInTx(tx, actorId, workspaceId, dto, ctx),
    );
    if (alreadyExisted) {
      return plan;
    }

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

    return { ...plan, tasks: createdTasks, tasksModuleSynced: canCreateWorkspaceTasks };
  }

  /**
   * Transaction-bound variant used by candidate conversion so employee creation and onboarding plan
   * creation commit atomically without orphaned records on failure.
   */
  async startOnboardingPlanInTx(
    tx: Prisma.TransactionClient,
    actorId: string,
    workspaceId: string,
    dto: StartOnboardingPlanDto,
    ctx?: { skipAccessCheck?: boolean },
  ) {
    const { plan, createdEntries } = await this.startOnboardingPlanCoreInTx(tx, actorId, workspaceId, dto, ctx);
    return { ...plan, tasks: createdEntries.map((e) => e.obTask), tasksModuleSynced: false };
  }

  private async startOnboardingPlanCoreInTx(
    tx: Prisma.TransactionClient,
    actorId: string,
    workspaceId: string,
    dto: StartOnboardingPlanDto,
    ctx?: { skipAccessCheck?: boolean },
  ) {
    await this.acquireOnboardingLock(tx, 'hrms_onboard', `${workspaceId}:${dto.employeeId}`);

    const empLookup: any = typeof (tx as any).employee?.findFirst === 'function' ? tx : this.prisma;
    const emp = await empLookup.employee.findFirst({
      where: { id: dto.employeeId, workspaceId, deletedAt: null },
      include: { primaryManagerEmployee: { select: { userId: true } } },
    });
    if (!emp) throw new NotFoundException({ code: 'EMPLOYEE_NOT_FOUND', message: 'Employee not found.' });

    if (typeof (tx as any).hrmsOnboardingPlan?.findFirst === 'function') {
      const existingPlan = await tx.hrmsOnboardingPlan.findFirst({
        where: { workspaceId, employeeId: emp.id, status: { in: ['IN_PROGRESS', 'COMPLETED'] } },
        include: { tasks: { orderBy: { sortOrder: 'asc' } } },
      });
      if (existingPlan) {
        if (ctx?.skipAccessCheck) {
          return { plan: existingPlan, emp, createdEntries: [], alreadyExisted: true };
        }
        throw new ConflictException({
          code: 'ONBOARDING_PLAN_ALREADY_EXISTS',
          message: `An onboarding plan already exists for ${emp.fullName}.`,
          planId: existingPlan.id,
        });
      }
    }

    const tmplDb: any = typeof (tx as any).hrmsOnboardingTemplate?.findFirst === 'function' ? tx : this.prisma;
    let template: any = null;
    if (dto.templateId) {
      template = await tmplDb.hrmsOnboardingTemplate.findFirst({ where: { id: dto.templateId, workspaceId } });
      if (!template) {
        throw new BadRequestException({
          code: 'INVALID_WORKSPACE_REFERENCE',
          message: 'Invalid templateId for this workspace.',
        });
      }
    }

    if (!template) {
      const candidates = await tmplDb.hrmsOnboardingTemplate.findMany({
        where: { workspaceId, isActive: true },
      });
      const matched = candidates
        .filter((t: any) => {
          if (t.scopeType === 'DESIGNATION') return Boolean(emp.designationId && t.designationId === emp.designationId);
          if (t.scopeType === 'DEPARTMENT') return Boolean(emp.departmentId && t.departmentId === emp.departmentId);
          if (t.scopeType === 'BRANCH') return Boolean(emp.branchId && t.branchId === emp.branchId);
          if (t.scopeType === 'EMPLOYMENT_TYPE') return Boolean(emp.employmentType && t.employmentType === emp.employmentType);
          return t.scopeType === 'WORKSPACE';
        })
        .sort((a: any, b: any) => (TEMPLATE_SCOPE_PRIORITY[b.scopeType] || 0) - (TEMPLATE_SCOPE_PRIORITY[a.scopeType] || 0));
      template = matched[0] || null;
    }

    const startDate = dto.startDate ? new Date(dto.startDate) : emp.joiningDate || new Date();
    const settingsDb: any = typeof (tx as any).hrmsWorkspaceSettings?.findUnique === 'function' ? tx : this.prisma;
    const settings = await settingsDb.hrmsWorkspaceSettings.findUnique({ where: { workspaceId } });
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

    await this.logAuditInTx(tx, {
      workspaceId,
      actorId,
      employeeId: emp.id,
      category: 'ONBOARDING',
      action: 'ONBOARDING_PLAN_STARTED',
      resourceType: 'HrmsOnboardingPlan',
      resourceId: createdPlan.id,
      summary: `Started onboarding plan for ${emp.fullName} with ${entries.length} checklist items`,
    });

    return { plan: createdPlan, emp, createdEntries: entries, alreadyExisted: false };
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
    // Maker-checker invariant: nobody (including workspace owner or HR admin) can review/confirm their own probation
    if (plan.employee?.userId === actorId) {
      throw new ForbiddenException({
        code: 'SELF_PROBATION_REVIEW_FORBIDDEN',
        message: 'You cannot submit or approve a probation decision for yourself.',
      });
    }
    if (!canManage || (auth.scope && auth.scope !== PermissionScope.ALL)) {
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
      return this.runInTransaction(async (tx) => {
        await this.acquireOnboardingLock(tx, 'hrms_probation', plan.id);
        const livePlan = await tx.hrmsOnboardingPlan.findFirst({
          where: { id: plan.id, workspaceId },
          include: { employee: true },
        });
        if (!livePlan) throw new NotFoundException({ code: 'ONBOARDING_PLAN_NOT_FOUND', message: 'Onboarding plan not found.' });
        if (livePlan.probationStatus === 'PENDING_REVIEW') {
          throw new ConflictException({
            code: 'PROBATION_REVIEW_ALREADY_PENDING',
            message: 'A probation review is already pending approval for this plan.',
          });
        }

        const linked = await submitLinkedApprovalInTx(
          this.approvalEngine as any,
          actorId,
          {
            workspaceId,
            checkpoint: 'STATUS',
            checkpointKey: `probation:${plan.id}`,
            module: 'HRMS',
            entityType: 'HRMS_PROBATION_REVIEW',
            entityId: plan.id,
            departmentId: livePlan.employee.departmentId || null,
            title: `Probation ${dto.decision} for ${livePlan.employee.fullName} (${livePlan.employee.employeeCode})`,
            remarks: dto.evaluationNotes,
            idempotencyKey: `hrms_prob:${plan.id}:${livePlan.probationStatus}`,
            pendingChange: { type: 'HRMS_WORKFORCE', entityType: 'HRMS_PROBATION_REVIEW', entityId: plan.id },
            skipReadiness: true,
          },
          tx,
        );

        await tx.hrmsOnboardingPlan.updateMany({
          where: { id: plan.id, workspaceId },
          data: {
            probationStatus: linked.mode === 'WORKFLOW_LINKED' ? 'PENDING_REVIEW' : livePlan.probationStatus,
            probationReviewJson: reviewPayload as Prisma.InputJsonValue,
            ...(linked.request?.id ? { approvalRequestId: linked.request.id } : {}),
          },
        });

        if (linked.mode === 'NO_WORKFLOW') {
          if (!canManage) {
            throw new ForbiddenException({
              code: 'PROBATION_APPROVAL_REQUIRED',
              message: 'No approval workflow is configured for manager probation self-service; an authorized HR manager must review.',
            });
          }
          return this.applyProbationDecisionInTx(tx, plan.id, reviewPayload, actorId);
        }

        await this.logAuditInTx(tx, {
          workspaceId,
          actorId,
          employeeId: plan.employeeId,
          category: 'ONBOARDING',
          action: 'PROBATION_REVIEW_SUBMITTED',
          resourceType: 'HrmsOnboardingPlan',
          resourceId: plan.id,
          summary: `Submitted probation ${dto.decision} for ${livePlan.employee.fullName}`,
          metadata: { approvalRequestId: linked.request?.id || null },
        });
        return tx.hrmsOnboardingPlan.findFirstOrThrow({ where: { id: plan.id, workspaceId } });
      });
    }

    return this.applyProbationDecision(plan.id, reviewPayload, actorId);
  }

  async reconcileProbationApproval(
    planId: string,
    outcome: 'APPROVED' | 'REJECTED' | 'CANCELLED',
    actorId: string | null,
    context?: { workspaceId?: string; approvalRequestId?: string | null; comment?: string | null; fromApprovalCallback?: boolean },
  ) {
    return this.runInTransaction(async (tx) => {
      await this.acquireOnboardingLock(tx, 'hrms_probation', planId);
      const plan = await tx.hrmsOnboardingPlan.findUnique({ where: { id: planId }, include: { employee: true } });
      if (!plan) return null;
      if (context?.workspaceId && plan.workspaceId !== context.workspaceId) {
        throw new ForbiddenException({
          code: 'APPROVAL_LINKAGE_MISMATCH',
          message: 'Onboarding plan does not belong to the requested workspace.',
        });
      }

      const linkedReqId = context?.approvalRequestId || plan.approvalRequestId;
      if (context?.fromApprovalCallback || linkedReqId) {
        const linkedReq = linkedReqId
          ? await tx.approvalRequest.findFirst({ where: { id: linkedReqId, workspaceId: plan.workspaceId } })
          : null;
        assertAuthoritativeLinkedApproval(linkedReq, {
          workspaceId: plan.workspaceId,
          entityType: 'HRMS_PROBATION_REVIEW',
          entityId: plan.id,
          expectedRequestId: plan.approvalRequestId,
          requiredTerminalOutcome: outcome,
        });
      }

      const reviewPayload = (plan.probationReviewJson as Record<string, any>) || { decision: 'CONFIRM' };
      if (actorId && outcome === 'APPROVED') {
        assertIndependentRecruitmentOrExitActor({
          actorId,
          initiatorIds: [reviewPayload.reviewedById],
          subjectUserIds: [plan.employee?.userId],
          code: 'SELF_PROBATION_REVIEW_FORBIDDEN',
          message: 'Probation initiator or affected employee cannot approve their own probation review.',
        });
      }

      if (outcome !== 'APPROVED') {
        if (plan.probationStatus === 'IN_PROBATION') return plan;
        await tx.hrmsOnboardingPlan.updateMany({
          where: { id: planId, workspaceId: plan.workspaceId },
          data: { probationStatus: 'IN_PROBATION' },
        });
        await this.logAuditInTx(tx, {
          workspaceId: plan.workspaceId,
          actorId,
          employeeId: plan.employeeId,
          category: 'ONBOARDING',
          action: `PROBATION_REVIEW_${outcome}`,
          resourceType: 'HrmsOnboardingPlan',
          resourceId: plan.id,
          summary: `Probation review ${outcome.toLowerCase()} for ${plan.employee.fullName}`,
        });
        return tx.hrmsOnboardingPlan.findUnique({ where: { id: planId } });
      }

      return this.applyProbationDecisionInTx(tx, planId, reviewPayload, actorId || reviewPayload.reviewedById || 'SYSTEM');
    });
  }

  private async applyProbationDecision(planId: string, reviewPayload: Record<string, any>, actorId: string) {
    return this.runInTransaction(async (tx) => {
      await this.acquireOnboardingLock(tx, 'hrms_probation', planId);
      return this.applyProbationDecisionInTx(tx, planId, reviewPayload, actorId);
    });
  }

  private async applyProbationDecisionInTx(
    tx: Prisma.TransactionClient,
    planId: string,
    reviewPayload: Record<string, any>,
    actorId: string,
  ) {
    const plan = await tx.hrmsOnboardingPlan.findUnique({ where: { id: planId }, include: { employee: true } });
    if (!plan) return null;
    const decision = String(reviewPayload.decision || 'CONFIRM');
    const nextProbStatus = decision === 'CONFIRM' ? 'CONFIRMED' : decision === 'EXTEND' ? 'EXTENDED' : 'TERMINATED';

    if (plan.probationStatus === nextProbStatus) {
      return plan;
    }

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

    const updated = await tx.hrmsOnboardingPlan.findFirstOrThrow({ where: { id: plan.id, workspaceId: plan.workspaceId } });

    await this.logAuditInTx(tx, {
      workspaceId: plan.workspaceId,
      actorId,
      employeeId: plan.employeeId,
      category: 'ONBOARDING',
      action: `PROBATION_${nextProbStatus}`,
      resourceType: 'HrmsOnboardingPlan',
      resourceId: plan.id,
      summary: `Probation ${nextProbStatus} for ${plan.employee.fullName}`,
    });

    await this.recordOutboxInTx(tx, {
      eventId: deterministicHrEventId('PROBATION_DECIDED', plan.workspaceId, plan.id, nextProbStatus),
      workspaceId: plan.workspaceId,
      eventType: 'hrms.onboarding.probation.decided',
      aggregateType: 'HrmsOnboardingPlan',
      aggregateId: plan.id,
      actorId,
      data: { probationStatus: nextProbStatus, employeeId: plan.employeeId },
    });

    return updated;
  }
}
