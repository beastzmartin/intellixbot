import { EntitlementsService } from '../../saas/core/entitlements.service';
import { ForbiddenException, Inject, Injectable, Logger, Optional, forwardRef } from '@nestjs/common';
import { PrismaService } from '../../../core/database/prisma.service';
import { DevFallbackStore } from '../../../core/database/dev-fallback.store';
import { ProjectAccessService } from '../../projects/services/project-access.service';
import { AuthorizationService } from '../../rbac/services/authorization.service';
import { PermissionKey, PermissionScope } from '../../rbac/constants/permissions.constant';
import {
  assertTaskReadable,
  resolveActorDepartmentIds,
  resolveEffectivePermissionScope,
} from '../../tasks/services/task-read-policy.helper';

export interface AuthorizedSubscription {
  authorized: true;
  workspaceId: string | null;
  scope: string;
  resourceId: string;
  roomName: string;
}

export function toWorkspaceQualifiedRoom(
  workspaceId: string,
  scope: 'project' | 'task' | 'department',
  resourceId: string,
): string {
  return `ws:${workspaceId}:${scope}:${resourceId}`;
}

export function parseSocketChannel(channel: string): {
  scope: string;
  id: string;
  workspaceIdHint: string | null;
} | null {
  const parts = String(channel || '').split(':');
  if (parts.length === 2 && parts[0] && parts[1]) {
    return { scope: parts[0], id: parts[1], workspaceIdHint: null };
  }
  if (parts.length === 4 && parts[0] === 'ws' && parts[1] && parts[2] && parts[3]) {
    return { workspaceIdHint: parts[1], scope: parts[2], id: parts[3] };
  }
  return null;
}

@Injectable()
export class SubscriptionService {
  private readonly logger = new Logger(SubscriptionService.name);

  @Optional() @Inject(EntitlementsService) private readonly entitlements?: EntitlementsService;

  constructor(
    private readonly prisma: PrismaService,
    @Optional()
    @Inject(forwardRef(() => ProjectAccessService))
    private readonly projectAccess?: ProjectAccessService,
    @Optional() private readonly devStore?: DevFallbackStore,
    @Optional() private readonly authz?: AuthorizationService,
  ) {}

  /**
   * Authorize a subscription request and resolve its workspace-qualified server room.
   */
  async authorizeSubscriptionDetailed(
    userId: string,
    channel: string,
  ): Promise<AuthorizedSubscription> {
    const parsed = parseSocketChannel(channel);
    if (!parsed) {
      throw new ForbiddenException({
        code: 'SUBSCRIPTION_NOT_AUTHORIZED',
        message: 'Invalid channel format. Expected scope:id or ws:workspaceId:scope:id',
      });
    }

    const { scope, id, workspaceIdHint } = parsed;

    switch (scope) {
      case 'user':
        if (workspaceIdHint || id !== userId) {
          throw new ForbiddenException({
            code: 'SUBSCRIPTION_NOT_AUTHORIZED',
            message: 'Cannot subscribe to another user private channel',
          });
        }
        return { authorized: true, workspaceId: null, scope, resourceId: id, roomName: `user:${userId}` };

      case 'workspace':
        if (workspaceIdHint && workspaceIdHint !== id) {
          throw new ForbiddenException({
            code: 'SUBSCRIPTION_NOT_AUTHORIZED',
            message: 'Workspace channel mismatch',
          });
        }
        await this.verifyWorkspaceMembership(userId, id);
        return { authorized: true, workspaceId: id, scope, resourceId: id, roomName: `workspace:${id}` };

      case 'project': {
        const wsId = await this.verifyProjectAccess(userId, id, workspaceIdHint);
        return {
          authorized: true,
          workspaceId: wsId,
          scope,
          resourceId: id,
          roomName: toWorkspaceQualifiedRoom(wsId, 'project', id),
        };
      }

      case 'task': {
        const wsId = await this.verifyTaskAccess(userId, id, workspaceIdHint);
        return {
          authorized: true,
          workspaceId: wsId,
          scope,
          resourceId: id,
          roomName: toWorkspaceQualifiedRoom(wsId, 'task', id),
        };
      }

      case 'department': {
        const wsId = await this.verifyDepartmentAccess(userId, id, workspaceIdHint);
        return {
          authorized: true,
          workspaceId: wsId,
          scope,
          resourceId: id,
          roomName: toWorkspaceQualifiedRoom(wsId, 'department', id),
        };
      }

      default:
        throw new ForbiddenException({
          code: 'SUBSCRIPTION_NOT_AUTHORIZED',
          message: `Unknown channel scope: ${scope}`,
        });
    }
  }

  /**
   * Authorize a subscription request for a specific channel.
   * Returns true if authorized, throws ForbiddenException otherwise.
   */
  async authorizeSubscription(userId: string, channel: string): Promise<boolean> {
    await this.authorizeSubscriptionDetailed(userId, channel);
    return true;
  }

  private async verifyWorkspaceMembership(userId: string, workspaceId: string): Promise<boolean> {
    try {
      const [ws, membership] = await Promise.all([
        this.prisma.workspace.findUnique({
          where: { id: workspaceId },
          select: { id: true, ownerId: true, organizationId: true, type: true, status: true, deletedAt: true },
        }),
        this.prisma.workspaceMembership.findUnique({
          where: { workspaceId_userId: { workspaceId, userId } },
        }),
      ]);

      if (!ws || ws.deletedAt || ws.status === 'DELETED') {
        throw new ForbiddenException({
          code: 'SUBSCRIPTION_NOT_AUTHORIZED',
          message: 'Workspace not found or inactive',
        });
      }

      if (ws.status === 'SUSPENDED') {
        throw new ForbiddenException({
          code: 'WORKSPACE_SUSPENDED',
          message: 'Workspace is suspended',
        });
      }

      if (ws.organizationId && typeof (this.prisma.organization as any)?.findUnique === 'function') {
        const org = await this.prisma.organization
          .findUnique({
            where: { id: ws.organizationId },
            include: { members: { where: { userId }, select: { status: true } } },
          })
          .catch(() => null);
        if (org && (org.deletedAt || ['SUSPENDED', 'DELETED'].includes(org.status))) {
          throw new ForbiddenException({
            code: 'ORGANIZATION_SUSPENDED',
            message: 'Organization is suspended',
          });
        }
        if (org && org.ownerId !== userId && ws.ownerId !== userId && org.members?.[0] && org.members[0].status !== 'ACTIVE') {
          throw new ForbiddenException({
            code: 'SUBSCRIPTION_NOT_AUTHORIZED',
            message: 'Organization membership is inactive',
          });
        }
      }

      if ((ws.type || '').toUpperCase() === 'PERSONAL' && ws.ownerId !== userId) {
        throw new ForbiddenException({
          code: 'SUBSCRIPTION_NOT_AUTHORIZED',
          message: 'Personal workspace subscriptions are restricted to owner',
        });
      }

      if (ws.ownerId === userId) return true;

      if (!membership || membership.status !== 'ACTIVE') {
        throw new ForbiddenException({
          code: 'SUBSCRIPTION_NOT_AUTHORIZED',
          message: 'Active workspace membership required to subscribe',
        });
      }

      if (membership.expiresAt && new Date(membership.expiresAt).getTime() <= Date.now()) {
        throw new ForbiddenException({
          code: 'SUBSCRIPTION_NOT_AUTHORIZED',
          message: 'Temporary workspace membership has expired',
        });
      }
      return true;
    } catch (err: any) {
      if (err instanceof ForbiddenException) throw err;
      if (this.devStore?.isDatabaseConnectionError(err)) {
        const devWs = this.devStore.workspaces.get(workspaceId);
        if (!devWs || devWs.deletedAt) {
          throw new ForbiddenException({
            code: 'SUBSCRIPTION_NOT_AUTHORIZED',
            message: 'Workspace not found',
          });
        }
        if ((devWs.type || '').toUpperCase() === 'PERSONAL' && devWs.ownerId !== userId) {
          throw new ForbiddenException({
            code: 'SUBSCRIPTION_NOT_AUTHORIZED',
            message: 'Personal workspace subscriptions are restricted to owner',
          });
        }
        if (devWs.ownerId === userId) return true;
        const devMem = this.devStore
          .getWorkspaceMembers(workspaceId)
          .find((m: any) => m.userId === userId);
        if (
          devMem &&
          devMem.status === 'ACTIVE' &&
          (!devMem.expiresAt || new Date(devMem.expiresAt).getTime() > Date.now())
        ) {
          return true;
        }
        throw new ForbiddenException({
          code: 'SUBSCRIPTION_NOT_AUTHORIZED',
          message: 'Active workspace membership required to subscribe',
        });
      }
      throw err;
    }
  }

  private async verifyProjectAccess(
    userId: string,
    projectId: string,
    workspaceIdHint?: string | null,
  ): Promise<string> {
    try {
      const project = await this.prisma.project.findUnique({
        where: { id: projectId },
        select: { workspaceId: true, deletedAt: true },
      });

      if (!project || project.deletedAt || (workspaceIdHint && project.workspaceId !== workspaceIdHint)) {
        throw new ForbiddenException({
          code: 'SUBSCRIPTION_NOT_AUTHORIZED',
          message: 'Project not found',
        });
      }

      await this.verifyWorkspaceMembership(userId, project.workspaceId);

      if (this.projectAccess) {
        await this.projectAccess.assertProjectAction(userId, projectId, 'view');
      }

      return project.workspaceId;
    } catch (err: any) {
      if (err instanceof ForbiddenException) throw err;
      throw new ForbiddenException({
        code: 'SUBSCRIPTION_NOT_AUTHORIZED',
        message: 'Project access denied',
      });
    }
  }

  private async verifyTaskAccess(
    userId: string,
    taskId: string,
    workspaceIdHint?: string | null,
  ): Promise<string> {
    try {
      const task = await this.prisma.task.findUnique({
        where: { id: taskId },
        include: {
          assignments: { select: { userId: true } },
          watchers: { select: { userId: true } },
          departments: { select: { departmentId: true } },
          parentTask: {
            select: {
              id: true,
              projectId: true,
              createdBy: true,
              ownerId: true,
              departmentId: true,
              assignments: { select: { userId: true } },
              watchers: { select: { userId: true } },
              departments: { select: { departmentId: true } },
            },
          },
        },
      });

      if (!task || task.deletedAt || (workspaceIdHint && task.workspaceId !== workspaceIdHint)) {
        throw new ForbiddenException({
          code: 'SUBSCRIPTION_NOT_AUTHORIZED',
          message: 'Task not found or inaccessible',
        });
      }

      await this.verifyWorkspaceMembership(userId, task.workspaceId);

      if (this.authz) {
        try {
          await assertTaskReadable(
            {
              prisma: this.prisma,
              authz: this.authz,
              projectAccess: this.projectAccess,
              devStore: this.devStore,
            },
            userId,
            task,
          );
        } catch {
          throw new ForbiddenException({
            code: 'SUBSCRIPTION_NOT_AUTHORIZED',
            message: 'Task access denied',
          });
        }
      } else if (task.projectId && this.projectAccess) {
        await this.projectAccess.assertProjectAction(userId, task.projectId, 'view');
      }

      return task.workspaceId;
    } catch (err: any) {
      if (err instanceof ForbiddenException) throw err;
      throw new ForbiddenException({
        code: 'SUBSCRIPTION_NOT_AUTHORIZED',
        message: 'Task access denied',
      });
    }
  }

  private async verifyDepartmentAccess(
    userId: string,
    departmentId: string,
    workspaceIdHint?: string | null,
  ): Promise<string> {
    try {
      const dept = await this.prisma.department.findUnique({
        where: { id: departmentId },
        select: { id: true, workspaceId: true, deletedAt: true, status: true },
      });

      if (!dept || dept.deletedAt || (workspaceIdHint && dept.workspaceId !== workspaceIdHint)) {
        throw new ForbiddenException({
          code: 'SUBSCRIPTION_NOT_AUTHORIZED',
          message: 'Department not found',
        });
      }

      await this.verifyWorkspaceMembership(userId, dept.workspaceId);

      if (this.authz) {
        const canDept = await this.authz
          .can(userId, PermissionKey.DEPARTMENT_VIEW, { workspaceId: dept.workspaceId })
          .catch(() => false);
        if (!canDept) {
          throw new ForbiddenException({
            code: 'SUBSCRIPTION_NOT_AUTHORIZED',
            message: 'Department permission required',
          });
        }
        const scope = await resolveEffectivePermissionScope(
          this.authz,
          userId,
          PermissionKey.DEPARTMENT_VIEW,
          dept.workspaceId,
        );
        if (scope === PermissionScope.NO_ACCESS) {
          throw new ForbiddenException({
            code: 'SUBSCRIPTION_NOT_AUTHORIZED',
            message: 'Department access denied',
          });
        }
        if (scope !== PermissionScope.ALL) {
          const myDepts = await resolveActorDepartmentIds(
            { prisma: this.prisma, devStore: this.devStore },
            userId,
            dept.workspaceId,
          );
          if (!myDepts.includes(dept.id)) {
            throw new ForbiddenException({
              code: 'SUBSCRIPTION_NOT_AUTHORIZED',
              message: 'You are not assigned to this department',
            });
          }
        }
      }

      return dept.workspaceId;
    } catch (err: any) {
      if (err instanceof ForbiddenException) throw err;
      if (this.devStore?.isDatabaseConnectionError(err)) {
        const dept = this.devStore.departments.get(departmentId);
        if (!dept || dept.deletedAt || (workspaceIdHint && dept.workspaceId !== workspaceIdHint)) {
          throw new ForbiddenException({
            code: 'SUBSCRIPTION_NOT_AUTHORIZED',
            message: 'Department not found',
          });
        }
        await this.verifyWorkspaceMembership(userId, dept.workspaceId);
        return dept.workspaceId;
      }
      throw new ForbiddenException({
        code: 'SUBSCRIPTION_NOT_AUTHORIZED',
        message: 'Department access denied',
      });
    }
  }
}
