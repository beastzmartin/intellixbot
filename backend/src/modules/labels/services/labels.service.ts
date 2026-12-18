import {
  Injectable,
  NotFoundException,
  BadRequestException,
  Optional,
  Inject,
  forwardRef,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../core/database/prisma.service';
import { DevFallbackStore } from '../../../core/database/dev-fallback.store';
import { OutboxService } from '../../events/services/outbox.service';
import { ProjectAccessService } from '../../projects/services/project-access.service';
import { AuthorizationService } from '../../rbac/services/authorization.service';
import { AuditService } from '../../audit/audit.service';
import { CreateLabelDto, UpdateLabelDto, AttachLabelsDto } from '../dto/label.dto';
import { PermissionKey } from '../../rbac/constants/permissions.constant';
import { assertTaskReadable } from '../../tasks/services/task-read-policy.helper';
import { assertTaskReferencesInWorkspace } from '../../tasks/services/task-reference-policy.helper';

/** What the read policy needs to judge the task. */
const TASK_LABEL_SELECT = {
  id: true,
  workspaceId: true,
  projectId: true,
  parentTaskId: true,
  createdBy: true,
  ownerId: true,
  departmentId: true,
  deletedAt: true,
} as const;

@Injectable()
export class LabelsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authz: AuthorizationService,
    private readonly audit: AuditService,
    @Optional() private readonly devStore?: DevFallbackStore,
    @Optional() private readonly outboxService?: OutboxService,
    @Optional()
    @Inject(forwardRef(() => ProjectAccessService))
    private readonly projectAccess?: ProjectAccessService,
  ) {}

  /**
   * Creates a workspace label (with case-insensitive duplicate prevention).
   */
  private assertReadable(userId: string, task: { id: string; workspaceId: string }) {
    return assertTaskReadable(
      { prisma: this.prisma, authz: this.authz, projectAccess: this.projectAccess, devStore: this.devStore },
      userId,
      task,
    );
  }

  async createLabel(
    userId: string,
    workspaceId: string,
    dto: CreateLabelDto,
    opts?: { db?: Prisma.TransactionClient; skipAudit?: boolean; returnExisting?: boolean },
  ) {
    try {
      await this.authz.assertPermission(userId, PermissionKey.LABEL_CREATE, { workspaceId });
    } catch {
      await this.authz.assertPermission(userId, PermissionKey.WORKSPACE_UPDATE, { workspaceId });
    }

    const normalizedName = dto.name.trim();
    if (!normalizedName) {
      throw new BadRequestException({
        code: 'LABEL_NAME_REQUIRED',
        message: 'Tag name cannot be empty.',
      });
    }

    const db: any = opts?.db || this.prisma;
    try {
      const existing = await db.label.findFirst({
        where: {
          workspaceId,
          name: { equals: normalizedName, mode: 'insensitive' },
        },
      });

      if (existing) {
        if (opts?.returnExisting) return existing;
        throw new BadRequestException({
          code: 'LABEL_EXISTS',
          message: `Label with name "${normalizedName}" already exists in this workspace.`,
        });
      }

      const label = await db.label.create({
        data: {
          workspaceId,
          name: normalizedName,
          color: dto.color || '#4f46e5',
          description: dto.description,
        },
      });

      if (!opts?.skipAudit) {
        await this.audit.logEvent({
          userId,
          workspaceId,
          action: 'label.created',
          resourceType: 'label',
          resourceId: label.id,
          metadata: { name: label.name },
        });
      }

      return label;
    } catch (err: any) {
      if (this.devStore?.isDatabaseConnectionError(err)) {
        const list = this.devStore.labels.get(workspaceId) || [];
        const dup = list.find((l) => l.name.toLowerCase() === normalizedName.toLowerCase());
        if (dup) return dup;
        const created = {
          id: this.devStore.nextId('label'),
          workspaceId,
          name: normalizedName,
          color: dto.color || '#4f46e5',
          description: dto.description || null,
          createdAt: new Date(),
          updatedAt: new Date(),
        };
        list.push(created);
        this.devStore.labels.set(workspaceId, list);
        return created;
      }
      throw err;
    }
  }

  /**
   * Lists labels in a workspace.
   */
  async listLabels(userId: string, workspaceId: string) {
    await this.authz.assertPermission(userId, PermissionKey.WORKSPACE_READ, { workspaceId });

    try {
      return await this.prisma.label.findMany({
        where: { workspaceId },
        orderBy: { name: 'asc' },
      });
    } catch (err: any) {
      if (this.devStore?.isDatabaseConnectionError(err)) {
        return this.devStore.labels.get(workspaceId) || [];
      }
      throw err;
    }
  }

  /**
   * Updates a label.
   */
  async updateLabel(userId: string, labelId: string, dto: UpdateLabelDto) {
    const label = await this.prisma.label.findUnique({
      where: { id: labelId },
    });

    if (!label) {
      throw new NotFoundException({ code: 'LABEL_NOT_FOUND', message: 'Label not found.' });
    }

    await this.authz.assertPermission(userId, PermissionKey.WORKSPACE_UPDATE, {
      workspaceId: label.workspaceId,
    });

    return this.prisma.label.update({
      where: { id: labelId },
      data: {
        name: dto.name,
        color: dto.color,
        description: dto.description,
      },
    });
  }

  /**
   * Deletes a label.
   */
  async deleteLabel(userId: string, labelId: string) {
    const label = await this.prisma.label.findUnique({
      where: { id: labelId },
    });

    if (!label) {
      throw new NotFoundException({ code: 'LABEL_NOT_FOUND', message: 'Label not found.' });
    }

    await this.authz.assertPermission(userId, PermissionKey.WORKSPACE_UPDATE, {
      workspaceId: label.workspaceId,
    });

    await this.prisma.label.delete({ where: { id: labelId } });

    return { success: true, message: 'Label deleted.' };
  }

  /**
   * Attaches labels to a task (supports devStore + Prisma).
   */
  async attachLabels(userId: string, taskId: string, dto: AttachLabelsDto) {
    const devTask = this.devStore?.tasks.get(taskId);
    if (devTask && this.devStore?.isDevModeActive()) {
      await this.authz.assertPermission(userId, PermissionKey.TASK_UPDATE, {
        workspaceId: devTask.workspaceId,
      });
      if (devTask.projectId && this.projectAccess) {
        await this.projectAccess.assertProjectAction(userId, devTask.projectId, 'create_edit_tasks');
      }
      const wsLabels = this.devStore.labels.get(devTask.workspaceId) || [];
      const existingIds = new Set((devTask.labels || []).map((l: any) => l.labelId || l.label?.id));
      for (const lid of dto.labelIds) {
        if (!existingIds.has(lid)) {
          const found = wsLabels.find((l: any) => l.id === lid);
          if (found) {
            devTask.labels = [...(devTask.labels || []), { id: this.devStore.nextId('tlbl'), taskId, labelId: lid, label: found }];
          }
        }
      }
      devTask.version = (devTask.version || 1) + 1;
      devTask.updatedAt = new Date();
      await this.outboxService
        ?.recordEvent({
          eventType: 'task.updated',
          workspaceId: devTask.workspaceId,
          resourceType: 'task',
          resourceId: taskId,
          resourceVersion: devTask.version,
          data: { taskId, labelsUpdated: true },
        })
        .catch(() => null);
      return devTask.labels || [];
    }

    const task = await this.prisma.task.findUnique({
      where: { id: taskId },
      select: TASK_LABEL_SELECT,
    });

    if (!task || task.deletedAt) {
      throw new NotFoundException({ code: 'TASK_NOT_FOUND', message: 'Task not found.' });
    }

    await this.authz.assertPermission(userId, PermissionKey.TASK_UPDATE, {
      workspaceId: task.workspaceId,
    });
    if (task.projectId && this.projectAccess) {
      await this.projectAccess.assertProjectAction(userId, task.projectId, 'create_edit_tasks');
    }
    await this.assertReadable(userId, task);

    const labelIds = Array.from(new Set(dto.labelIds));
    await assertTaskReferencesInWorkspace(this.prisma, { workspaceId: task.workspaceId, labelIds });
    for (const labelId of labelIds) {
      await this.prisma.taskLabel.upsert({
        where: { taskId_labelId: { taskId, labelId } },
        update: {},
        create: { taskId, labelId },
      });
    }

    await this.prisma.task.update({ where: { id: taskId }, data: { version: { increment: 1 } } }).catch(() => null);
    await this.outboxService
      ?.recordEvent({
        eventType: 'task.updated',
        workspaceId: task.workspaceId,
        resourceType: 'task',
        resourceId: taskId,
        resourceVersion: 1,
        data: { taskId, labelsUpdated: true },
      })
      .catch(() => null);

    return this.prisma.taskLabel.findMany({
      where: { taskId },
      include: { label: true },
    });
  }

  /**
   * Replaces the full label set on a task cleanly.
   */
  async setTaskLabels(
    userId: string,
    taskId: string,
    labelIds: string[],
    opts?: { db?: Prisma.TransactionClient; skipVersionBump?: boolean; skipOutbox?: boolean },
  ) {
    const uniqueIds = Array.from(new Set(labelIds || []));
    const devTask = !opts?.db ? this.devStore?.tasks.get(taskId) : undefined;
    if (devTask && this.devStore?.isDevModeActive()) {
      await this.authz.assertPermission(userId, PermissionKey.TASK_UPDATE, {
        workspaceId: devTask.workspaceId,
      });
      if (devTask.projectId && this.projectAccess) {
        await this.projectAccess.assertProjectAction(userId, devTask.projectId, 'create_edit_tasks');
      }
      const wsLabels = this.devStore.labels.get(devTask.workspaceId) || [];
      const prevNames = (devTask.labels || []).map((l: any) => l.label?.name).filter(Boolean).join(', ');
      devTask.labels = uniqueIds
        .map((lid) => wsLabels.find((l: any) => l.id === lid))
        .filter(Boolean)
        .map((found) => ({ id: this.devStore!.nextId('tlbl'), taskId, labelId: found.id, label: found }));
      devTask.version = (devTask.version || 1) + 1;
      devTask.updatedAt = new Date();
      const newNames = devTask.labels.map((l: any) => l.label?.name).filter(Boolean).join(', ');
      if (prevNames !== newNames) {
        const list = this.devStore.taskActivities.get(taskId) || [];
        list.unshift({
          id: this.devStore.nextId('tact'),
          workspaceId: devTask.workspaceId,
          taskId,
          actorId: userId,
          activityType: 'task.labels.updated',
          changedField: 'labels',
          previousValue: prevNames || null,
          newValue: newNames || null,
          createdAt: new Date(),
        });
        this.devStore.taskActivities.set(taskId, list);
      }
      await this.outboxService
        ?.recordEvent({
          eventType: 'task.updated',
          workspaceId: devTask.workspaceId,
          resourceType: 'task',
          resourceId: taskId,
          resourceVersion: devTask.version,
          data: { taskId, labelsUpdated: true },
        })
        .catch(() => null);
      return devTask.labels;
    }

    const db: any = opts?.db || this.prisma;
    const task = await db.task.findUnique({
      where: { id: taskId },
      select: TASK_LABEL_SELECT,
    });
    if (!task || task.deletedAt) {
      throw new NotFoundException({ code: 'TASK_NOT_FOUND', message: 'Task not found.' });
    }
    await this.authz.assertPermission(userId, PermissionKey.TASK_UPDATE, {
      workspaceId: task.workspaceId,
    });
    if (task.projectId && this.projectAccess) {
      await this.projectAccess.assertProjectAction(userId, task.projectId, 'create_edit_tasks');
    }
    await this.assertReadable(userId, task);

    // PHX-006: one label that is not this workspace's refuses the whole list; the old list stays
    await assertTaskReferencesInWorkspace(db, { workspaceId: task.workspaceId, labelIds: uniqueIds });
    const validLabels =
      uniqueIds.length > 0
        ? await db.label.findMany({
            where: { workspaceId: task.workspaceId, id: { in: uniqueIds } },
            select: { id: true, name: true },
          })
        : [];
    const validIds = validLabels.map((l: any) => l.id);

    const writeLabels = async (tx: any) => {
      await tx.taskLabel.deleteMany({ where: { taskId } });
      if (validIds.length > 0) {
        await tx.taskLabel.createMany({
          data: validIds.map((labelId: string) => ({ taskId, labelId })),
          skipDuplicates: true,
        });
      }
      if (!opts?.skipVersionBump) {
        await tx.task.update({ where: { id: taskId }, data: { version: { increment: 1 } } });
      }
      await tx.taskActivity.create({
        data: {
          workspaceId: task.workspaceId,
          taskId,
          actorId: userId,
          activityType: 'task.labels.updated',
          changedField: 'labels',
          newValue: validLabels.map((l: any) => l.name).join(', ') || null,
        },
      });
    };

    if (opts?.db) {
      await writeLabels(opts.db);
    } else {
      await this.prisma.$transaction(async (tx) => writeLabels(tx));
    }

    if (!opts?.skipOutbox) {
      await this.outboxService
        ?.recordEvent(
          {
            eventType: 'task.updated',
            workspaceId: task.workspaceId,
            resourceType: 'task',
            resourceId: taskId,
            resourceVersion: 1,
            data: { taskId, labelsUpdated: true },
          },
          opts?.db,
        )
        .catch(() => null);
    }

    return db.taskLabel.findMany({
      where: { taskId },
      include: { label: true },
    });
  }

  /**
   * Detaches a label from a task.
   */
  async detachLabel(userId: string, taskId: string, labelId: string) {
    const devTask = this.devStore?.tasks.get(taskId);
    if (devTask && this.devStore?.isDevModeActive()) {
      await this.authz.assertPermission(userId, PermissionKey.TASK_UPDATE, {
        workspaceId: devTask.workspaceId,
      });
      if (devTask.projectId && this.projectAccess) {
        await this.projectAccess.assertProjectAction(userId, devTask.projectId, 'create_edit_tasks');
      }
      devTask.labels = (devTask.labels || []).filter((l: any) => l.labelId !== labelId && l.label?.id !== labelId);
      devTask.version = (devTask.version || 1) + 1;
      devTask.updatedAt = new Date();
      return { success: true, message: 'Label detached.' };
    }

    const task = await this.prisma.task.findUnique({
      where: { id: taskId },
      select: TASK_LABEL_SELECT,
    });

    if (!task || task.deletedAt) {
      throw new NotFoundException({ code: 'TASK_NOT_FOUND', message: 'Task not found.' });
    }

    await this.authz.assertPermission(userId, PermissionKey.TASK_UPDATE, {
      workspaceId: task.workspaceId,
    });
    if (task.projectId && this.projectAccess) {
      await this.projectAccess.assertProjectAction(userId, task.projectId, 'create_edit_tasks');
    }
    await this.assertReadable(userId, task);

    await this.prisma.taskLabel.deleteMany({
      where: { taskId, labelId },
    });
    await this.prisma.task.update({ where: { id: taskId }, data: { version: { increment: 1 } } }).catch(() => null);

    return { success: true, message: 'Label detached.' };
  }
}
