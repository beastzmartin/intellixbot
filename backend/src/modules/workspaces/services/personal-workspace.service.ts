import { Injectable, Logger, Optional } from '@nestjs/common';
import { PrismaService } from '../../../core/database/prisma.service';
import { AuthorizationService } from '../../rbac/services/authorization.service';
import {
  SystemRoleKey,
  PERSONAL_DEFAULT_MODULES,
} from '../../rbac/constants/permissions.constant';
import { Workspace } from '@prisma/client';

@Injectable()
export class PersonalWorkspaceService {
  private readonly logger = new Logger(PersonalWorkspaceService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly authz: AuthorizationService,
  ) {}

  /**
   * Idempotently retrieves or provisions the user's single private personal workspace.
   * Never copies tasks from business workspaces and keeps organizational modules disabled by default.
   */
  async getOrCreatePersonalWorkspace(userId: string): Promise<Workspace> {
    const existing = await this.prisma.workspace.findFirst({
      where: {
        ownerId: userId,
        type: 'PERSONAL',
        status: 'ACTIVE',
      },
    });

    if (existing) {
      return existing;
    }

    const ownerRoleId = await this.authz.getSystemRoleId(SystemRoleKey.OWNER, 'WORKSPACE');
    const slug = `personal-${userId.substring(0, 8)}`;
    const defaultModulesJson = JSON.stringify(PERSONAL_DEFAULT_MODULES);

    // Two first requests can arrive together; the unique key lets only one of them create
    const creationKey = `personal:${userId}`;
    const create = (key: string | null) => this.prisma.$transaction(async (tx) => {
      const created = await tx.workspace.create({
        data: {
          name: 'My Personal Workspace',
          slug,
          description: 'Your private personal productivity workspace',
          type: 'PERSONAL',
          visibility: 'PRIVATE',
          icon: '👤',
          color: '#4f46e5',
          brandName: 'My Personal Workspace',
          brandColor: '#4f46e5',
          enabledModules: defaultModulesJson,
          status: 'ACTIVE',
          ownerId: userId,
          createdBy: userId,
          creationKey: key,
        } as any,
      });

      await tx.workspaceMembership.create({
        data: {
          workspaceId: created.id,
          userId,
          roleId: ownerRoleId,
          status: 'ACTIVE',
          memberType: 'OWNER',
        } as any,
      });

      if ((tx as any).workspaceSettings?.create) {
        await (tx as any).workspaceSettings.create({
          data: {
            workspaceId: created.id,
            enabledModules: defaultModulesJson,
            attendanceAlerts: false,
            invitationNotifications: false,
          },
        });
      }

      return created;
    });

    let workspace: Workspace;
    try {
      workspace = await create(creationKey);
    } catch (err) {
      if ((err as { code?: string })?.code !== 'P2002') throw err;
      const winner = await this.prisma.workspace.findFirst({
        where: { ownerId: userId, type: 'PERSONAL', status: 'ACTIVE' },
      });
      if (winner) return winner;
      // The key belongs to an archived or deleted personal workspace
      await this.prisma.workspace.updateMany({ where: { creationKey }, data: { creationKey: null } });
      workspace = await create(creationKey);
    }

    this.logger.log(`Provisioned default personal workspace ${workspace.id} for user ${userId}`);
    return workspace;
  }
}
