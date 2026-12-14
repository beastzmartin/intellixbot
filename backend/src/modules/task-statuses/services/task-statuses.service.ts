import { isLocalRuntime } from '../../../config/runtime-mode';
import { Injectable, NotFoundException, BadRequestException, Optional, HttpException, Inject, forwardRef } from '@nestjs/common';
import { ApprovalGateService } from '../../approvals/services/approval-gate.service';
import { PrismaService } from '../../../core/database/prisma.service';
import { DevFallbackStore } from '../../../core/database/dev-fallback.store';
import { AuthorizationService } from '../../rbac/services/authorization.service';
import { AuditService } from '../../audit/audit.service';
import { CreateTaskStatusDto, UpdateTaskStatusDto } from '../dto/task-status.dto';
import { PermissionKey } from '../../rbac/constants/permissions.constant';
import { DEFAULT_STATUSES } from '../constants/default-statuses.constant';

export { DEFAULT_STATUSES };

@Injectable()
export class TaskStatusesService {
  @Optional() @Inject(forwardRef(() => ApprovalGateService)) private readonly approvalGate?: ApprovalGateService;

  constructor(
    private readonly prisma: PrismaService,
    private readonly authz: AuthorizationService,
    private readonly audit: AuditService,
    @Optional() private readonly devStore?: DevFallbackStore,
  ) {}

  /**
   * Ensures default workspace task statuses exist.
   */
  async ensureDefaultStatuses(workspaceId: string) {
    try {
      const count = await this.prisma.taskStatus.count({
        where: { workspaceId, projectId: null },
      });

      if (count === 0) {
        await this.prisma.taskStatus.createMany({
          data: DEFAULT_STATUSES.map((status) => ({
            workspaceId,
            projectId: null,
            name: status.name,
            category: status.category,
            color: status.color,
            sortOrder: status.sortOrder,
            isDefault: status.isDefault,
            isSystem: status.isSystem,
          })),
        });
      }
    } catch (err: any) {
      if (
        !(err instanceof HttpException) &&
        (this.devStore?.isDatabaseConnectionError(err) || isLocalRuntime())
      ) {
        this.devStore?.ensureStatuses(workspaceId);
        return;
      }
      throw err;
    }
  }

  /**
   * Lists task statuses for a workspace and optionally project.
   */
  async listStatuses(userId: string, workspaceId: string, projectId?: string) {
    await this.authz.assertPermission(userId, PermissionKey.WORKSPACE_READ, {
      workspaceId,
    });

    try {
      await this.ensureDefaultStatuses(workspaceId);

      return await this.prisma.taskStatus.findMany({
        where: {
          workspaceId,
          ...(projectId ? { OR: [{ projectId: null }, { projectId }] } : { projectId: null }),
        },
        orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
      });
    } catch (err: any) {
      if (
        !(err instanceof HttpException) &&
        (this.devStore?.isDatabaseConnectionError(err) || isLocalRuntime())
      ) {
        this.devStore?.warnFallback('listStatuses');
        return this.devStore?.ensureStatuses(workspaceId) || DEFAULT_STATUSES.map((s, idx) => ({ id: `dev_status_${idx}`, ...s, workspaceId }));
      }
      throw err;
    }
  }

  /**
   * Creates a custom task status.
   */
  async createStatus(userId: string, workspaceId: string, dto: CreateTaskStatusDto) {
    await this.authz.assertPermission(userId, PermissionKey.WORKSPACE_UPDATE, {
      workspaceId,
    });

    const existing = await this.prisma.taskStatus.findFirst({
      where: {
        workspaceId,
        projectId: dto.projectId || null,
        name: { equals: dto.name, mode: 'insensitive' },
      },
    });

    if (existing) {
      throw new BadRequestException({
        code: 'STATUS_NAME_EXISTS',
        message: `Status with name "${dto.name}" already exists in this scope.`,
      });
    }

    if (dto.isDefault) {
      await this.prisma.taskStatus.updateMany({
        where: { workspaceId, projectId: dto.projectId || null, isDefault: true },
        data: { isDefault: false },
      });
    }

    const status = await this.prisma.taskStatus.create({
      data: {
        workspaceId,
        projectId: dto.projectId || null,
        name: dto.name,
        category: dto.category,
        color: dto.color || '#6b7280',
        icon: dto.icon,
        sortOrder: dto.sortOrder || 100,
        isDefault: dto.isDefault || false,
        isSystem: false,
      },
    });

    await this.audit.logEvent({
      userId,
      workspaceId,
      action: 'task_status.created',
      resourceType: 'task_status',
      resourceId: status.id,
      metadata: { name: status.name, category: status.category },
    });

    return status;
  }

  /**
   * Updates a task status.
   */
  async updateStatus(userId: string, statusId: string, dto: UpdateTaskStatusDto) {
    const status = await this.prisma.taskStatus.findUnique({
      where: { id: statusId },
    });

    if (!status) {
      throw new NotFoundException({ code: 'STATUS_NOT_FOUND', message: 'Task status not found.' });
    }

    await this.authz.assertPermission(userId, PermissionKey.WORKSPACE_UPDATE, {
      workspaceId: status.workspaceId,
    });

    if (dto.category === 'DONE' && status.category !== 'DONE') await this.assertNothingAwaitsApproval(statusId);

    if (dto.isDefault) {
      await this.prisma.taskStatus.updateMany({
        where: { workspaceId: status.workspaceId, projectId: status.projectId, isDefault: true },
        data: { isDefault: false },
      });
    }

    const updated = await this.prisma.taskStatus.update({
      where: { id: statusId },
      data: {
        name: dto.name,
        category: dto.category,
        color: dto.color,
        icon: dto.icon,
        sortOrder: dto.sortOrder,
        isDefault: dto.isDefault,
      },
    });

    await this.audit.logEvent({
      userId,
      workspaceId: status.workspaceId,
      action: 'task_status.updated',
      resourceType: 'task_status',
      resourceId: statusId,
      metadata: { ...dto },
    });

    return updated;
  }

  /** A status cannot complete tasks behind the back of their approvers. */
  private async assertNothingAwaitsApproval(statusId: string) {
    if (!this.approvalGate) return;
    const tasks = await this.prisma.task.findMany({ where: { statusId, deletedAt: null }, select: { id: true } });
    for (const t of tasks)
      if (!(await this.approvalGate.completion(t.id)).satisfied)
        throw new BadRequestException({ code: 'INTERNAL_APPROVAL_REQUIRED', message: 'Tasks in this status need approval before they can be completed.' });
  }

  /**
   * Deletes a task status.
   */
  async deleteStatus(userId: string, statusId: string, replacementStatusId?: string) {
    const status = await this.prisma.taskStatus.findUnique({
      where: { id: statusId },
    });

    if (!status) {
      throw new NotFoundException({ code: 'STATUS_NOT_FOUND', message: 'Task status not found.' });
    }

    if (status.isSystem) {
      throw new BadRequestException({
        code: 'CANNOT_DELETE_SYSTEM_STATUS',
        message: 'System default statuses cannot be deleted.',
      });
    }

    await this.authz.assertPermission(userId, PermissionKey.WORKSPACE_UPDATE, {
      workspaceId: status.workspaceId,
    });

    const tasksCount = await this.prisma.task.count({
      where: { statusId },
    });

    if (tasksCount > 0) {
      if (!replacementStatusId) {
        throw new BadRequestException({
          code: 'STATUS_IN_USE',
          message: `Status is in use by ${tasksCount} task(s). Provide replacementStatusId to reassign them.`,
        });
      }

      const replacement = await this.prisma.taskStatus.findUnique({
        where: { id: replacementStatusId },
      });
      if (!replacement || replacement.workspaceId !== status.workspaceId) {
        throw new BadRequestException({
          code: 'INVALID_REPLACEMENT_STATUS',
          message: 'Replacement status not found in this workspace.',
        });
      }

      if (replacement.category === 'DONE' && status.category !== 'DONE') await this.assertNothingAwaitsApproval(statusId);

      await this.prisma.task.updateMany({
        where: { statusId },
        data: { statusId: replacementStatusId },
      });
    }

    await this.prisma.taskStatus.delete({
      where: { id: statusId },
    });

    await this.audit.logEvent({
      userId,
      workspaceId: status.workspaceId,
      action: 'task_status.deleted',
      resourceType: 'task_status',
      resourceId: statusId,
      metadata: { replacementStatusId },
    });

    return { success: true, message: 'Task status deleted successfully.' };
  }
}
