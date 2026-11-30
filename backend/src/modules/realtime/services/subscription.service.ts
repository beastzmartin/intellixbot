import { EntitlementsService } from '../../saas/core/entitlements.service';
import { ForbiddenException, Inject, Injectable, Logger, Optional, forwardRef } from '@nestjs/common';
import { PrismaService } from '../../../core/database/prisma.service';
import { DevFallbackStore } from '../../../core/database/dev-fallback.store';
import { ProjectAccessService } from '../../projects/services/project-access.service';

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
  ) {}

  /**
   * Authorize a subscription request for a specific channel.
   * Returns true if authorized, throws ForbiddenException otherwise.
   */
  async authorizeSubscription(userId: string, channel: string): Promise<boolean> {
    const [scope, id] = channel.split(':');

    if (!scope || !id) {
      throw new ForbiddenException({
        code: 'SUBSCRIPTION_NOT_AUTHORIZED',
        message: 'Invalid channel format. Expected scope:id',
      });
    }

    switch (scope) {
      case 'user':
        // Users can strictly only subscribe to their own user channel
        if (id !== userId) {
          throw new ForbiddenException({
            code: 'SUBSCRIPTION_NOT_AUTHORIZED',
            message: 'Cannot subscribe to another user private channel',
          });
        }
        return true;

      case 'workspace':
        return this.verifyWorkspaceMembership(userId, id);

      case 'project':
        return this.verifyProjectAccess(userId, id);

      case 'task':
        return this.verifyTaskAccess(userId, id);

      case 'department':
        return this.verifyDepartmentAccess(userId, id);

      default:
        throw new ForbiddenException({
          code: 'SUBSCRIPTION_NOT_AUTHORIZED',
          message: `Unknown channel scope: ${scope}`,
        });
    }
  }

  private async verifyWorkspaceMembership(userId: string, workspaceId: string): Promise<boolean> {
    try {
      const [ws, membership] = await Promise.all([
        this.prisma.workspace.findUnique({
          where: { id: workspaceId },
          select: { id: true, ownerId: true, type: true, status: true, deletedAt: true },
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

  private async verifyProjectAccess(userId: string, projectId: string): Promise<boolean> {
    try {
      if (this.projectAccess) {
        await this.projectAccess.assertProjectAction(userId, projectId, 'view');
        return true;
      }

      const project = await this.prisma.project.findUnique({
        where: { id: projectId },
        select: { workspaceId: true },
      });

      if (!project) {
        throw new ForbiddenException({
          code: 'SUBSCRIPTION_NOT_AUTHORIZED',
          message: 'Project not found',
        });
      }

      return this.verifyWorkspaceMembership(userId, project.workspaceId);
    } catch (err: any) {
      if (err instanceof ForbiddenException) throw err;
      throw new ForbiddenException({
        code: 'SUBSCRIPTION_NOT_AUTHORIZED',
        message: 'Project access denied',
      });
    }
  }

  private async verifyTaskAccess(userId: string, taskId: string): Promise<boolean> {
    try {
      const task = await this.prisma.task.findUnique({
        where: { id: taskId },
        select: { workspaceId: true, projectId: true, deletedAt: true },
      });

      if (!task || task.deletedAt) {
        throw new ForbiddenException({
          code: 'SUBSCRIPTION_NOT_AUTHORIZED',
          message: 'Task not found or inaccessible',
        });
      }

      if (task.projectId && this.projectAccess) {
        await this.projectAccess.assertProjectAction(userId, task.projectId, 'view');
        return true;
      }

      return this.verifyWorkspaceMembership(userId, task.workspaceId);
    } catch (err: any) {
      if (err instanceof ForbiddenException) throw err;
      throw new ForbiddenException({
        code: 'SUBSCRIPTION_NOT_AUTHORIZED',
        message: 'Task access denied',
      });
    }
  }

  private async verifyDepartmentAccess(userId: string, departmentId: string): Promise<boolean> {
    try {
      const dept = await this.prisma.department.findUnique({
        where: { id: departmentId },
        select: { workspaceId: true, deletedAt: true },
      });

      if (!dept || dept.deletedAt) {
        throw new ForbiddenException({
          code: 'SUBSCRIPTION_NOT_AUTHORIZED',
          message: 'Department not found',
        });
      }

      return this.verifyWorkspaceMembership(userId, dept.workspaceId);
    } catch (err: any) {
      if (err instanceof ForbiddenException) throw err;
      if (this.devStore?.isDatabaseConnectionError(err)) {
        const dept = this.devStore.departments.get(departmentId);
        if (!dept || dept.deletedAt) {
          throw new ForbiddenException({
            code: 'SUBSCRIPTION_NOT_AUTHORIZED',
            message: 'Department not found',
          });
        }
        return this.verifyWorkspaceMembership(userId, dept.workspaceId);
      }
      throw new ForbiddenException({
        code: 'SUBSCRIPTION_NOT_AUTHORIZED',
        message: 'Department access denied',
      });
    }
  }
}
