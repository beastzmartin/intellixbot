import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
  Optional,
  forwardRef,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../core/database/prisma.service';
import { DevFallbackStore } from '../../../core/database/dev-fallback.store';
import { OutboxService } from '../../events/services/outbox.service';
import { ProjectAccessService } from '../../projects/services/project-access.service';
import { AuthorizationService } from '../../rbac/services/authorization.service';
import { AuditService } from '../../audit/audit.service';
import {
  CreateDependencyDto,
  CreateRelationshipDto,
  UpdateDependencyDto,
} from '../dto/task-relation.dto';
import { PermissionKey } from '../../rbac/constants/permissions.constant';
import {
  assertTaskReadable,
  resolveInheritedHiddenTaskIds,
} from '../../tasks/services/task-read-policy.helper';
import { assertTaskReferencesInWorkspace } from '../../tasks/services/task-reference-policy.helper';

/** What the read policy needs to judge a task without another query for its own columns. */
const TASK_LINK_SELECT = {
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
export class TaskRelationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authz: AuthorizationService,
    private readonly audit: AuditService,
    @Optional() private readonly devStore?: DevFallbackStore,
    @Optional() private readonly outboxService?: OutboxService,
    @Optional()
    @Inject(forwardRef(() => ProjectAccessService))
    private readonly projectAccess?: ProjectAccessService,
  ) { }

  /** PHX-002: links and watchers belong to the task, so they are as private as the task and everything above it. */
  private assertReadable(userId: string, task: { id: string; workspaceId: string; projectId?: string | null }) {
    return assertTaskReadable(
      { prisma: this.prisma, authz: this.authz, projectAccess: this.projectAccess, devStore: this.devStore },
      userId,
      task,
    );
  }

  /** Which linked tasks may be named to the reader. */
  private async linkFilter(userId: string, workspaceId: string) {
    if (!this.projectAccess) return () => true;
    const ids = await this.projectAccess.getAccessibleProjectIds(userId, workspaceId, { includeArchived: true });
    const open = new Set(ids);
    const hidden = new Set(
      await resolveInheritedHiddenTaskIds({ prisma: this.prisma, devStore: this.devStore }, workspaceId, ids),
    );
    return (t?: { id: string; projectId?: string | null } | null) =>
      !t || ((!t.projectId || open.has(t.projectId)) && !hidden.has(t.id));
  }

  private async checkDependencyCycle(
    predecessorId: string,
    successorId: string,
    workspaceId?: string,
  ): Promise<void> {
    if (predecessorId === successorId) {
      throw new BadRequestException({
        code: 'DEPENDENCY_CYCLE_DETECTED',
        message: 'A task cannot depend on itself.',
      });
    }

    const visited = new Set<string>();
    const queue: string[] = [successorId];

    if (this.devStore?.isDevModeActive()) {
      const allDeps = workspaceId
        ? this.devStore.taskDependencies.get(workspaceId) || []
        : Array.from(this.devStore.taskDependencies.values()).flat();
      while (queue.length > 0) {
        const current = queue.shift()!;
        if (current === predecessorId) {
          throw new BadRequestException({
            code: 'DEPENDENCY_CYCLE_DETECTED',
            message: 'Adding this dependency would create a circular dependency loop.',
          });
        }
        if (!visited.has(current)) {
          visited.add(current);
          for (const d of allDeps) {
            if (d.predecessorTaskId === current && !visited.has(d.successorTaskId)) {
              queue.push(d.successorTaskId);
            }
          }
        }
      }
      return;
    }

    while (queue.length > 0) {
      const current = queue.shift()!;
      if (current === predecessorId) {
        throw new BadRequestException({
          code: 'DEPENDENCY_CYCLE_DETECTED',
          message: 'Adding this dependency would create a circular dependency loop.',
        });
      }

      if (!visited.has(current)) {
        visited.add(current);
        const deps = await this.prisma.taskDependency.findMany({
          where: { predecessorTaskId: current },
          select: { successorTaskId: true },
        });

        for (const dep of deps) {
          if (!visited.has(dep.successorTaskId)) {
            queue.push(dep.successorTaskId);
          }
        }
      }
    }
  }

  private async bumpAndNotify(workspaceId: string, taskId: string, action: string) {
    const devTask = this.devStore?.tasks.get(taskId);
    if (devTask) {
      devTask.version = (devTask.version || 1) + 1;
      devTask.updatedAt = new Date();
    } else if (typeof (this.prisma.task as any)?.update === 'function') {
      await this.prisma.task.update({ where: { id: taskId }, data: { version: { increment: 1 } } }).catch(() => null);
    }
    await this.outboxService
      ?.recordEvent({
        eventType: 'task.updated',
        workspaceId,
        resourceType: 'task',
        resourceId: taskId,
        resourceVersion: devTask?.version || 1,
        data: { taskId, action },
      })
      .catch(() => null);
  }

  private syncDevTaskDependencyArrays(workspaceId: string, taskId: string) {
    if (!this.devStore) return;
    const task = this.devStore.tasks.get(taskId);
    if (!task) return;
    const all = this.devStore.taskDependencies.get(workspaceId) || [];
    task.predecessors = all
      .filter((d) => d.successorTaskId === taskId)
      .map((d) => {
        const pred = this.devStore!.tasks.get(d.predecessorTaskId);
        return {
          ...d,
          predecessor: pred ? { id: pred.id, taskKey: pred.taskKey, title: pred.title, status: pred.status } : null,
        };
      });
    task.successors = all
      .filter((d) => d.predecessorTaskId === taskId)
      .map((d) => {
        const succ = this.devStore!.tasks.get(d.successorTaskId);
        return {
          ...d,
          successor: succ ? { id: succ.id, taskKey: succ.taskKey, title: succ.title, status: succ.status } : null,
        };
      });
  }

  /**
   * Adds a task dependency (predecessor -> successor).
   */
  async addDependency(userId: string, predecessorTaskId: string, dto: CreateDependencyDto) {
    const devPred = this.devStore?.tasks.get(predecessorTaskId);
    if (devPred && this.devStore?.isDevModeActive()) {
      await this.authz.assertPermission(userId, PermissionKey.DEPENDENCY_MANAGE, {
        workspaceId: devPred.workspaceId,
      });
      if (devPred.projectId && this.projectAccess) {
        await this.projectAccess.assertProjectAction(userId, devPred.projectId, 'create_edit_tasks');
      }
      const devSucc = this.devStore.tasks.get(dto.successorTaskId);
      if (!devSucc || devSucc.deletedAt || devSucc.workspaceId !== devPred.workspaceId) {
        throw new BadRequestException({
          code: 'INVALID_SUCCESSOR_TASK',
          message: 'Successor task not found or belongs to a different workspace.',
        });
      }
      if (devSucc.projectId && this.projectAccess) {
        await this.projectAccess.assertProjectAction(userId, devSucc.projectId, 'view');
      }
      await this.checkDependencyCycle(predecessorTaskId, dto.successorTaskId, devPred.workspaceId);
      const list = this.devStore.taskDependencies.get(devPred.workspaceId) || [];
      if (list.some((d) => d.predecessorTaskId === predecessorTaskId && d.successorTaskId === dto.successorTaskId)) {
        throw new BadRequestException({ code: 'DEPENDENCY_ALREADY_EXISTS', message: 'This dependency link already exists.' });
      }
      const dep = {
        id: this.devStore.nextId('tdep'),
        workspaceId: devPred.workspaceId,
        predecessorTaskId,
        successorTaskId: dto.successorTaskId,
        dependencyType: dto.dependencyType || 'FINISH_TO_START',
        lagMinutes: dto.lagMinutes || 0,
        createdBy: userId,
        createdAt: new Date(),
        predecessor: { id: devPred.id, taskKey: devPred.taskKey, title: devPred.title, status: devPred.status },
        successor: { id: devSucc.id, taskKey: devSucc.taskKey, title: devSucc.title, status: devSucc.status },
      };
      this.devStore.taskDependencies.set(devPred.workspaceId, [...list, dep]);
      this.syncDevTaskDependencyArrays(devPred.workspaceId, predecessorTaskId);
      this.syncDevTaskDependencyArrays(devPred.workspaceId, dto.successorTaskId);
      await this.bumpAndNotify(devPred.workspaceId, predecessorTaskId, 'dependency.added');
      await this.bumpAndNotify(devPred.workspaceId, dto.successorTaskId, 'dependency.added');
      return dep;
    }

    const predecessor = await this.prisma.task.findUnique({
      where: { id: predecessorTaskId },
      select: TASK_LINK_SELECT,
    });

    if (!predecessor || predecessor.deletedAt) {
      throw new NotFoundException({ code: 'PREDECESSOR_NOT_FOUND', message: 'Predecessor task not found.' });
    }

    await this.authz.assertPermission(userId, PermissionKey.DEPENDENCY_MANAGE, {
      workspaceId: predecessor.workspaceId,
    });
    if (predecessor.projectId && this.projectAccess) {
      await this.projectAccess.assertProjectAction(userId, predecessor.projectId, 'create_edit_tasks');
    }
    await this.assertReadable(userId, predecessor);

    const successor = await this.prisma.task.findUnique({
      where: { id: dto.successorTaskId },
      select: TASK_LINK_SELECT,
    });

    if (!successor || successor.deletedAt || successor.workspaceId !== predecessor.workspaceId) {
      throw new BadRequestException({
        code: 'INVALID_SUCCESSOR_TASK',
        message: 'Successor task not found or belongs to a different workspace.',
      });
    }
    await this.assertReadable(userId, successor);

    await this.checkDependencyCycle(predecessorTaskId, dto.successorTaskId);

    const existing = await this.prisma.taskDependency.findUnique({
      where: {
        predecessorTaskId_successorTaskId: {
          predecessorTaskId,
          successorTaskId: dto.successorTaskId,
        },
      },
    });

    if (existing) {
      throw new BadRequestException({
        code: 'DEPENDENCY_ALREADY_EXISTS',
        message: 'This dependency link already exists.',
      });
    }

    const dependency = await this.prisma.taskDependency.create({
      data: {
        workspaceId: predecessor.workspaceId,
        predecessorTaskId,
        successorTaskId: dto.successorTaskId,
        dependencyType: dto.dependencyType || 'FINISH_TO_START',
        lagMinutes: dto.lagMinutes || 0,
        createdBy: userId,
      },
      include: {
        predecessor: { select: { id: true, taskKey: true, title: true } },
        successor: { select: { id: true, taskKey: true, title: true } },
      },
    });

    await this.bumpAndNotify(predecessor.workspaceId, predecessorTaskId, 'dependency.added');
    await this.bumpAndNotify(predecessor.workspaceId, dto.successorTaskId, 'dependency.added');

    await this.audit.logEvent({
      userId,
      workspaceId: predecessor.workspaceId,
      action: 'dependency.created',
      resourceType: 'dependency',
      resourceId: dependency.id,
      metadata: { predecessorTaskId, successorTaskId: dto.successorTaskId },
    });

    return dependency;
  }

  /**
   * Updates dependency constraint type or lag minutes.
   */
  async updateDependency(userId: string, dependencyId: string, dto: UpdateDependencyDto) {
    if (this.devStore?.isDevModeActive()) {
      for (const [wsId, deps] of this.devStore.taskDependencies.entries()) {
        const dep = deps.find((d) => d.id === dependencyId);
        if (dep) {
          await this.authz.assertPermission(userId, PermissionKey.DEPENDENCY_MANAGE, { workspaceId: wsId });
          if (dto.dependencyType) dep.dependencyType = dto.dependencyType;
          if (dto.lagMinutes !== undefined) dep.lagMinutes = dto.lagMinutes;
          this.syncDevTaskDependencyArrays(wsId, dep.predecessorTaskId);
          this.syncDevTaskDependencyArrays(wsId, dep.successorTaskId);
          return dep;
        }
      }
    }

    const dep = await this.prisma.taskDependency.findUnique({
      where: { id: dependencyId },
      include: {
        predecessor: { select: TASK_LINK_SELECT },
        successor: { select: TASK_LINK_SELECT },
      },
    });
    if (!dep) {
      throw new NotFoundException({ code: 'DEPENDENCY_NOT_FOUND', message: 'Dependency not found.' });
    }
    await this.authz.assertPermission(userId, PermissionKey.DEPENDENCY_MANAGE, { workspaceId: dep.workspaceId });
    if (dep.predecessor?.projectId && this.projectAccess) {
      await this.projectAccess.assertProjectAction(userId, dep.predecessor.projectId, 'create_edit_tasks');
    }
    await this.assertReadable(userId, dep.predecessor);
    await this.assertReadable(userId, dep.successor);
    return this.prisma.taskDependency.update({
      where: { id: dependencyId },
      data: {
        ...(dto.dependencyType !== undefined ? { dependencyType: dto.dependencyType } : {}),
        ...(dto.lagMinutes !== undefined ? { lagMinutes: dto.lagMinutes } : {}),
      },
      include: {
        predecessor: { select: { id: true, taskKey: true, title: true } },
        successor: { select: { id: true, taskKey: true, title: true } },
      },
    });
  }

  /**
   * Removes a task dependency.
   */
  async removeDependency(userId: string, dependencyId: string) {
    if (this.devStore?.isDevModeActive()) {
      for (const [wsId, deps] of this.devStore.taskDependencies.entries()) {
        const dep = deps.find((d) => d.id === dependencyId);
        if (dep) {
          await this.authz.assertPermission(userId, PermissionKey.DEPENDENCY_MANAGE, { workspaceId: wsId });
          this.devStore.taskDependencies.set(
            wsId,
            deps.filter((d) => d.id !== dependencyId),
          );
          this.syncDevTaskDependencyArrays(wsId, dep.predecessorTaskId);
          this.syncDevTaskDependencyArrays(wsId, dep.successorTaskId);
          await this.bumpAndNotify(wsId, dep.predecessorTaskId, 'dependency.removed');
          await this.bumpAndNotify(wsId, dep.successorTaskId, 'dependency.removed');
          return { success: true, message: 'Dependency removed.' };
        }
      }
    }

    const dep = await this.prisma.taskDependency.findUnique({
      where: { id: dependencyId },
      include: {
        predecessor: { select: TASK_LINK_SELECT },
        successor: { select: TASK_LINK_SELECT },
      },
    });

    if (!dep) {
      throw new NotFoundException({ code: 'DEPENDENCY_NOT_FOUND', message: 'Dependency not found.' });
    }

    await this.authz.assertPermission(userId, PermissionKey.DEPENDENCY_MANAGE, {
      workspaceId: dep.workspaceId,
    });
    if (dep.predecessor?.projectId && this.projectAccess) {
      await this.projectAccess.assertProjectAction(userId, dep.predecessor.projectId, 'create_edit_tasks');
    }
    await this.assertReadable(userId, dep.predecessor);
    await this.assertReadable(userId, dep.successor);

    await this.prisma.taskDependency.delete({ where: { id: dependencyId } });
    await this.bumpAndNotify(dep.workspaceId, dep.predecessorTaskId, 'dependency.removed');
    await this.bumpAndNotify(dep.workspaceId, dep.successorTaskId, 'dependency.removed');

    return { success: true, message: 'Dependency removed.' };
  }

  /**
   * Lists dependencies of a task.
   */
  async listDependencies(userId: string, taskId: string) {
    const devTask = this.devStore?.tasks.get(taskId);
    if (devTask && this.devStore?.isDevModeActive()) {
      await this.authz.assertPermission(userId, PermissionKey.TASK_READ, {
        workspaceId: devTask.workspaceId,
      });
      if (devTask.projectId && this.projectAccess) {
        await this.projectAccess.assertProjectAction(userId, devTask.projectId, 'view');
      }
      this.syncDevTaskDependencyArrays(devTask.workspaceId, taskId);
      const accessible = this.projectAccess
        ? new Set(await this.projectAccess.getAccessibleProjectIds(userId, devTask.workspaceId, { includeArchived: true }))
        : null;
      return {
        predecessors: (devTask.predecessors || []).filter(
          (d: any) => !accessible || !d.predecessor?.projectId || accessible.has(d.predecessor.projectId),
        ),
        successors: (devTask.successors || []).filter(
          (d: any) => !accessible || !d.successor?.projectId || accessible.has(d.successor.projectId),
        ),
      };
    }

    try {
      const task = await this.prisma.task.findUnique({
        where: { id: taskId },
        select: TASK_LINK_SELECT,
      });

      if (!task || task.deletedAt) {
        throw new NotFoundException({ code: 'TASK_NOT_FOUND', message: 'Task not found.' });
      }

      await this.assertReadable(userId, task);

      const [predecessors, successors, mayName] = await Promise.all([
        this.prisma.taskDependency.findMany({
          where: { successorTaskId: taskId },
          include: {
            predecessor: {
              select: {
                id: true,
                taskKey: true,
                title: true,
                projectId: true,
                dueDate: true,
                completedAt: true,
                status: true,
                project: { select: { id: true, name: true } },
                assignments: { include: { user: { select: { id: true, displayName: true, avatarUrl: true } } } },
              },
            },
          },
        }),
        this.prisma.taskDependency.findMany({
          where: { predecessorTaskId: taskId },
          include: {
            successor: {
              select: {
                id: true,
                taskKey: true,
                title: true,
                projectId: true,
                dueDate: true,
                completedAt: true,
                status: true,
                project: { select: { id: true, name: true } },
                assignments: { include: { user: { select: { id: true, displayName: true, avatarUrl: true } } } },
              },
            },
          },
        }),
        this.linkFilter(userId, task.workspaceId),
      ]);

      return {
        predecessors: predecessors.filter((p) => mayName(p.predecessor)),
        successors: successors.filter((s) => mayName(s.successor)),
      };
    } catch (err: any) {
      if (err instanceof NotFoundException) throw err;
      if (this.devStore?.isDevModeActive()) return { predecessors: [], successors: [] };
      throw err;
    }
  }

  /**
   * Lists non-blocking relationships of a task.
   */
  async listRelationships(userId: string, taskId: string) {
    const devTask = this.devStore?.tasks.get(taskId);
    if (devTask && this.devStore?.isDevModeActive()) {
      await this.authz.assertPermission(userId, PermissionKey.TASK_READ, {
        workspaceId: devTask.workspaceId,
      });
      return this.devStore.taskRelationships.get(taskId) || [];
    }

    const task = await this.prisma.task.findUnique({
      where: { id: taskId },
      select: TASK_LINK_SELECT,
    });
    if (!task || task.deletedAt) {
      throw new NotFoundException({ code: 'TASK_NOT_FOUND', message: 'Task not found.' });
    }
    await this.assertReadable(userId, task);
    const [rels, mayName] = await Promise.all([
      this.prisma.taskRelationship.findMany({
        where: { OR: [{ sourceTaskId: taskId }, { targetTaskId: taskId }] },
        include: {
          sourceTask: {
            select: {
              id: true,
              taskKey: true,
              title: true,
              projectId: true,
              dueDate: true,
              completedAt: true,
              status: true,
              project: { select: { id: true, name: true } },
            },
          },
          targetTask: {
            select: {
              id: true,
              taskKey: true,
              title: true,
              projectId: true,
              dueDate: true,
              completedAt: true,
              status: true,
              project: { select: { id: true, name: true } },
            },
          },
        },
      }),
      this.linkFilter(userId, task.workspaceId),
    ]);
    return rels.filter((r) => mayName(r.sourceTask) && mayName(r.targetTask));
  }

  /**
   * Adds relationship between tasks.
   */
  async addRelationship(userId: string, sourceTaskId: string, dto: CreateRelationshipDto) {
    const devSrc = this.devStore?.tasks.get(sourceTaskId);
    if (devSrc && this.devStore?.isDevModeActive()) {
      await this.authz.assertPermission(userId, PermissionKey.TASK_UPDATE, { workspaceId: devSrc.workspaceId });
      if (devSrc.projectId && this.projectAccess) {
        await this.projectAccess.assertProjectAction(userId, devSrc.projectId, 'create_edit_tasks');
      }
      if (sourceTaskId === dto.targetTaskId) {
        throw new BadRequestException({ code: 'INVALID_RELATION', message: 'Cannot relate task to itself.' });
      }
      const devTarget = this.devStore.tasks.get(dto.targetTaskId);
      if (!devTarget || devTarget.deletedAt || devTarget.workspaceId !== devSrc.workspaceId) {
        throw new BadRequestException({ code: 'INVALID_TARGET_TASK', message: 'Target task not found or in different workspace.' });
      }
      if (devTarget.projectId && this.projectAccess) {
        await this.projectAccess.assertProjectAction(userId, devTarget.projectId, 'view');
      }
      const rel = {
        id: this.devStore.nextId('trel'),
        workspaceId: devSrc.workspaceId,
        sourceTaskId,
        targetTaskId: dto.targetTaskId,
        relationshipType: dto.relationshipType || 'RELATED_TO',
        createdBy: userId,
        createdAt: new Date(),
        sourceTask: { id: devSrc.id, taskKey: devSrc.taskKey, title: devSrc.title },
        targetTask: { id: devTarget.id, taskKey: devTarget.taskKey, title: devTarget.title },
      };
      this.devStore.taskRelationships.set(sourceTaskId, [...(this.devStore.taskRelationships.get(sourceTaskId) || []), rel]);
      return rel;
    }

    const source = await this.prisma.task.findUnique({
      where: { id: sourceTaskId },
      select: TASK_LINK_SELECT,
    });

    if (!source || source.deletedAt) {
      throw new NotFoundException({ code: 'TASK_NOT_FOUND', message: 'Source task not found.' });
    }

    if (sourceTaskId === dto.targetTaskId) {
      throw new BadRequestException({ code: 'INVALID_RELATION', message: 'Cannot relate task to itself.' });
    }

    await this.authz.assertPermission(userId, PermissionKey.TASK_UPDATE, {
      workspaceId: source.workspaceId,
    });
    if (source.projectId && this.projectAccess) {
      await this.projectAccess.assertProjectAction(userId, source.projectId, 'create_edit_tasks');
    }
    await this.assertReadable(userId, source);

    const target = await this.prisma.task.findUnique({
      where: { id: dto.targetTaskId },
      select: TASK_LINK_SELECT,
    });

    if (!target || target.deletedAt || target.workspaceId !== source.workspaceId) {
      throw new BadRequestException({
        code: 'INVALID_TARGET_TASK',
        message: 'Target task not found or in different workspace.',
      });
    }
    await this.assertReadable(userId, target);

    return this.prisma.taskRelationship.create({
      data: {
        workspaceId: source.workspaceId,
        sourceTaskId,
        targetTaskId: dto.targetTaskId,
        relationshipType: dto.relationshipType || 'RELATED_TO',
        createdBy: userId,
      },
      include: {
        sourceTask: { select: { id: true, taskKey: true, title: true } },
        targetTask: { select: { id: true, taskKey: true, title: true } },
      },
    });
  }

  /**
   * Removes relationship.
   */
  async removeRelationship(userId: string, relationshipId: string) {
    if (this.devStore?.isDevModeActive()) {
      for (const [tid, list] of this.devStore.taskRelationships.entries()) {
        const hit = list.find((r) => r.id === relationshipId);
        if (hit) {
          await this.authz.assertPermission(userId, PermissionKey.TASK_UPDATE, { workspaceId: hit.workspaceId });
          this.devStore.taskRelationships.set(
            tid,
            list.filter((r) => r.id !== relationshipId),
          );
          return { success: true, message: 'Relationship removed.' };
        }
      }
    }

    const rel = await this.prisma.taskRelationship.findUnique({
      where: { id: relationshipId },
      include: { sourceTask: { select: TASK_LINK_SELECT }, targetTask: { select: TASK_LINK_SELECT } },
    });

    if (!rel) {
      throw new NotFoundException({ code: 'RELATIONSHIP_NOT_FOUND', message: 'Relationship not found.' });
    }

    await this.authz.assertPermission(userId, PermissionKey.TASK_UPDATE, {
      workspaceId: rel.workspaceId,
    });
    if (rel.sourceTask.projectId && this.projectAccess) {
      await this.projectAccess.assertProjectAction(userId, rel.sourceTask.projectId, 'create_edit_tasks');
    }
    await this.assertReadable(userId, rel.sourceTask);
    await this.assertReadable(userId, rel.targetTask);

    await this.prisma.taskRelationship.delete({ where: { id: relationshipId } });
    return { success: true, message: 'Relationship removed.' };
  }

  /**
   * Lists task watchers.
   */
  async listWatchers(userId: string, taskId: string) {
    const devTask = this.devStore?.tasks.get(taskId);
    if (devTask && this.devStore?.isDevModeActive()) {
      await this.authz.assertPermission(userId, PermissionKey.TASK_READ, { workspaceId: devTask.workspaceId });
      return devTask.watchers || [];
    }
    const task = await this.prisma.task.findUnique({
      where: { id: taskId },
      select: TASK_LINK_SELECT,
    });
    if (!task || task.deletedAt) {
      throw new NotFoundException({ code: 'TASK_NOT_FOUND', message: 'Task not found.' });
    }
    await this.assertReadable(userId, task);
    return this.prisma.taskWatcher.findMany({
      where: { taskId },
      include: { user: { select: { id: true, displayName: true, phoneNumber: true, avatarUrl: true } } },
    });
  }

  /**
   * Replaces full watchers list on a task.
   */
  async setWatchers(
    userId: string,
    taskId: string,
    watcherIds: string[],
    opts?: { db?: Prisma.TransactionClient; skipVersionBump?: boolean; skipOutbox?: boolean },
  ) {
    const uniqueIds = Array.from(new Set(watcherIds || []));
    const devTask = !opts?.db ? this.devStore?.tasks.get(taskId) : undefined;
    if (devTask && this.devStore?.isDevModeActive()) {
      await this.authz.assertPermission(userId, PermissionKey.TASK_UPDATE, { workspaceId: devTask.workspaceId });
      const wsMembers = this.devStore.getWorkspaceMembers(devTask.workspaceId);
      devTask.watchers = uniqueIds.map((uid) => ({
        id: this.devStore!.nextId('tw'),
        workspaceId: devTask.workspaceId,
        taskId,
        userId: uid,
        user: wsMembers.find((m) => m.userId === uid)?.user || { id: uid, displayName: 'Member' },
      }));
      await this.bumpAndNotify(devTask.workspaceId, taskId, 'watchers.updated');
      return devTask.watchers;
    }

    const db: any = opts?.db || this.prisma;
    const task = await db.task.findUnique({
      where: { id: taskId },
      select: TASK_LINK_SELECT,
    });
    if (!task || task.deletedAt) {
      throw new NotFoundException({ code: 'TASK_NOT_FOUND', message: 'Task not found.' });
    }
    await this.authz.assertPermission(userId, PermissionKey.TASK_UPDATE, { workspaceId: task.workspaceId });
    if (task.projectId && this.projectAccess) {
      await this.projectAccess.assertProjectAction(userId, task.projectId, 'create_edit_tasks');
    }
    await this.assertReadable(userId, task);
    // PHX-006: the whole list is checked before the old one is replaced
    await assertTaskReferencesInWorkspace(db, { workspaceId: task.workspaceId, watcherIds: uniqueIds });

    const writeWatchers = async (tx: any) => {
      await tx.taskWatcher.deleteMany({ where: { taskId } });
      if (uniqueIds.length > 0) {
        await tx.taskWatcher.createMany({
          data: uniqueIds.map((uid) => ({ workspaceId: task.workspaceId, taskId, userId: uid })),
          skipDuplicates: true,
        });
      }
    };

    if (opts?.db) {
      await writeWatchers(opts.db);
    } else {
      await this.prisma.$transaction(async (tx) => writeWatchers(tx));
    }

    if (!opts?.skipVersionBump && !opts?.skipOutbox) {
      await this.bumpAndNotify(task.workspaceId, taskId, 'watchers.updated');
    }
    return db.taskWatcher.findMany({
      where: { taskId },
      include: { user: { select: { id: true, displayName: true, phoneNumber: true, avatarUrl: true } } },
    });
  }

  /**
   * Adds a watcher to a task.
   */
  async addWatcher(userId: string, taskId: string, targetUserId?: string) {
    const devTask = this.devStore?.tasks.get(taskId);
    if (devTask && this.devStore?.isDevModeActive()) {
      await this.authz.assertPermission(userId, PermissionKey.TASK_READ, { workspaceId: devTask.workspaceId });
      const watcherId = targetUserId || userId;
      if (watcherId !== userId) {
        await this.authz.assertPermission(userId, PermissionKey.TASK_UPDATE, { workspaceId: devTask.workspaceId });
      }
      const existing = (devTask.watchers || []).find((w: any) => w.userId === watcherId);
      if (existing) return existing;
      const wsMembers = this.devStore.getWorkspaceMembers(devTask.workspaceId);
      const watcher = {
        id: this.devStore.nextId('tw'),
        workspaceId: devTask.workspaceId,
        taskId,
        userId: watcherId,
        user: wsMembers.find((m) => m.userId === watcherId)?.user || { id: watcherId, displayName: 'Member' },
      };
      devTask.watchers = [...(devTask.watchers || []), watcher];
      await this.bumpAndNotify(devTask.workspaceId, taskId, 'watcher.added');
      return watcher;
    }

    const task = await this.prisma.task.findUnique({
      where: { id: taskId },
      select: TASK_LINK_SELECT,
    });

    if (!task || task.deletedAt) {
      throw new NotFoundException({ code: 'TASK_NOT_FOUND', message: 'Task not found.' });
    }

    const watcherId = targetUserId || userId;
    await this.authz.assertPermission(
      userId,
      watcherId !== userId ? PermissionKey.TASK_UPDATE : PermissionKey.TASK_READ,
      { workspaceId: task.workspaceId },
    );
    await this.assertReadable(userId, task);
    if (watcherId !== userId) {
      await assertTaskReferencesInWorkspace(this.prisma, { workspaceId: task.workspaceId, watcherIds: [watcherId] });
    }

    const watcher = await this.prisma.taskWatcher.upsert({
      where: { taskId_userId: { taskId, userId: watcherId } },
      update: {},
      create: {
        workspaceId: task.workspaceId,
        taskId,
        userId: watcherId,
      },
      include: { user: { select: { id: true, displayName: true, phoneNumber: true } } },
    });
    await this.bumpAndNotify(task.workspaceId, taskId, 'watcher.added');
    return watcher;
  }

  /**
   * Removes a watcher from a task.
   */
  async removeWatcher(userId: string, taskId: string, targetUserId?: string) {
    const devTask = this.devStore?.tasks.get(taskId);
    if (devTask && this.devStore?.isDevModeActive()) {
      const watcherId = targetUserId || userId;
      await this.authz.assertPermission(
        userId,
        watcherId !== userId ? PermissionKey.TASK_UPDATE : PermissionKey.TASK_READ,
        { workspaceId: devTask.workspaceId },
      );
      devTask.watchers = (devTask.watchers || []).filter((w: any) => w.userId !== watcherId);
      await this.bumpAndNotify(devTask.workspaceId, taskId, 'watcher.removed');
      return { success: true, message: 'Watcher removed.' };
    }

    const task = await this.prisma.task.findUnique({
      where: { id: taskId },
      select: TASK_LINK_SELECT,
    });

    if (!task || task.deletedAt) {
      throw new NotFoundException({ code: 'TASK_NOT_FOUND', message: 'Task not found.' });
    }

    const watcherId = targetUserId || userId;
    await this.authz.assertPermission(
      userId,
      watcherId !== userId ? PermissionKey.TASK_UPDATE : PermissionKey.TASK_READ,
      { workspaceId: task.workspaceId },
    );
    // Anybody may stop following a task, also one they can no longer open
    if (watcherId !== userId) await this.assertReadable(userId, task);

    await this.prisma.taskWatcher.deleteMany({
      where: { taskId, userId: watcherId },
    });
    await this.bumpAndNotify(task.workspaceId, taskId, 'watcher.removed');
    return { success: true, message: 'Watcher removed.' };
  }
}
