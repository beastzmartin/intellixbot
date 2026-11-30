import {
  Injectable,
  NotFoundException,
  BadRequestException,
} from '@nestjs/common';
import { PrismaService } from '../../../core/database/prisma.service';
import { AuthorizationService } from '../../rbac/services/authorization.service';
import { AuditService } from '../../audit/audit.service';
import { CreateFolderDto, UpdateFolderDto, MoveFolderDto } from '../dto/folder.dto';
import { PermissionKey } from '../../rbac/constants/permissions.constant';

@Injectable()
export class FoldersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authz: AuthorizationService,
    private readonly audit: AuditService,
  ) {}

  /**
   * Helper to verify cycle and calculate nesting depth (Max 5 levels).
   */
  private async calculateDepthAndVerifyNoCycle(
    folderId: string | null,
    targetParentId: string | null,
  ): Promise<number> {
    if (!targetParentId) {
      return 1;
    }

    if (folderId && folderId === targetParentId) {
      throw new BadRequestException({
        code: 'FOLDER_CYCLE_DETECTED',
        message: 'A folder cannot be its own parent.',
      });
    }

    let depth = 1;
    let currId: string | null = targetParentId;

    while (currId) {
      depth++;
      if (depth > 5) {
        throw new BadRequestException({
          code: 'FOLDER_MAX_DEPTH_EXCEEDED',
          message: 'Folder hierarchy nesting cannot exceed 5 levels.',
        });
      }

      if (folderId && currId === folderId) {
        throw new BadRequestException({
          code: 'FOLDER_CYCLE_DETECTED',
          message: 'Circular folder nesting detected.',
        });
      }

      const parent: { parentFolderId: string | null } | null = await this.prisma.folder.findUnique({
        where: { id: currId },
        select: { parentFolderId: true },
      });

      currId = parent ? parent.parentFolderId : null;
    }

    return depth;
  }

  /**
   * Creates a folder within a project.
   */
  async createFolder(userId: string, projectId: string, dto: CreateFolderDto) {
    const project = await this.prisma.project.findUnique({
      where: { id: projectId },
      select: { id: true, workspaceId: true, deletedAt: true },
    });

    if (!project || project.deletedAt) {
      throw new NotFoundException({
        code: 'PROJECT_NOT_FOUND',
        message: 'Project not found.',
      });
    }

    await this.authz.assertPermission(userId, PermissionKey.FOLDER_CREATE, {
      workspaceId: project.workspaceId,
    });

    if (dto.parentFolderId) {
      const parent = await this.prisma.folder.findUnique({
        where: { id: dto.parentFolderId },
        select: { id: true, projectId: true, deletedAt: true },
      });

      if (!parent || parent.deletedAt || parent.projectId !== projectId) {
        throw new BadRequestException({
          code: 'INVALID_PARENT_FOLDER',
          message: 'Parent folder not found or does not belong to this project.',
        });
      }

      await this.calculateDepthAndVerifyNoCycle(null, dto.parentFolderId);
    }

    const folder = await this.prisma.folder.create({
      data: {
        workspaceId: project.workspaceId,
        projectId,
        parentFolderId: dto.parentFolderId || null,
        name: dto.name,
        description: dto.description,
        icon: dto.icon || '📁',
        color: dto.color || '#6366f1',
        createdBy: userId,
        status: 'ACTIVE',
      },
    });

    await this.audit.logEvent({
      userId,
      workspaceId: project.workspaceId,
      action: 'folder.created',
      resourceType: 'folder',
      resourceId: folder.id,
      metadata: { name: folder.name, projectId },
    });

    return folder;
  }

  /**
   * Lists folders in a project.
   */
  async listFolders(userId: string, projectId: string) {
    const project = await this.prisma.project.findUnique({
      where: { id: projectId },
      select: { id: true, workspaceId: true, deletedAt: true },
    });

    if (!project || project.deletedAt) {
      throw new NotFoundException({ code: 'PROJECT_NOT_FOUND', message: 'Project not found.' });
    }

    await this.authz.assertPermission(userId, PermissionKey.FOLDER_READ, {
      workspaceId: project.workspaceId,
    });

    return this.prisma.folder.findMany({
      where: {
        projectId,
        deletedAt: null,
      },
      include: {
        _count: {
          select: { subFolders: true, taskLists: true },
        },
      },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
    });
  }

  /**
   * Retrieves single folder with subfolders and task lists.
   */
  async getFolder(userId: string, folderId: string) {
    const folder = await this.prisma.folder.findUnique({
      where: { id: folderId },
      include: {
        project: { select: { id: true, name: true, workspaceId: true } },
        subFolders: { where: { deletedAt: null } },
        taskLists: { where: { deletedAt: null } },
      },
    });

    if (!folder || folder.deletedAt) {
      throw new NotFoundException({ code: 'FOLDER_NOT_FOUND', message: 'Folder not found.' });
    }

    await this.authz.assertPermission(userId, PermissionKey.FOLDER_READ, {
      workspaceId: folder.workspaceId,
    });

    return folder;
  }

  /**
   * Updates folder details.
   */
  async updateFolder(userId: string, folderId: string, dto: UpdateFolderDto) {
    const folder = await this.prisma.folder.findUnique({
      where: { id: folderId },
      select: { id: true, workspaceId: true, deletedAt: true },
    });

    if (!folder || folder.deletedAt) {
      throw new NotFoundException({ code: 'FOLDER_NOT_FOUND', message: 'Folder not found.' });
    }

    await this.authz.assertPermission(userId, PermissionKey.FOLDER_UPDATE, {
      workspaceId: folder.workspaceId,
    });

    const updated = await this.prisma.folder.update({
      where: { id: folderId },
      data: {
        name: dto.name,
        description: dto.description,
        icon: dto.icon,
        color: dto.color,
        status: dto.status,
        archivedAt: dto.status === 'ARCHIVED' ? new Date() : dto.status === 'ACTIVE' ? null : undefined,
      },
    });

    await this.audit.logEvent({
      userId,
      workspaceId: folder.workspaceId,
      action: 'folder.updated',
      resourceType: 'folder',
      resourceId: folderId,
      metadata: { ...dto },
    });

    return updated;
  }

  /**
   * Moves a folder to another parent or project with cycle detection.
   */
  async moveFolder(userId: string, folderId: string, dto: MoveFolderDto) {
    const folder = await this.prisma.folder.findUnique({
      where: { id: folderId },
      include: { project: true },
    });

    if (!folder || folder.deletedAt) {
      throw new NotFoundException({ code: 'FOLDER_NOT_FOUND', message: 'Folder not found.' });
    }

    await this.authz.assertPermission(userId, PermissionKey.FOLDER_UPDATE, {
      workspaceId: folder.workspaceId,
    });

    const targetProjectId = dto.targetProjectId || folder.projectId;

    if (dto.targetProjectId && dto.targetProjectId !== folder.projectId) {
      const targetProj = await this.prisma.project.findUnique({
        where: { id: dto.targetProjectId },
      });
      if (!targetProj || targetProj.deletedAt || targetProj.workspaceId !== folder.workspaceId) {
        throw new BadRequestException({
          code: 'INVALID_TARGET_PROJECT',
          message: 'Target project not found or in a different workspace.',
        });
      }
    }

    if (dto.targetParentFolderId) {
      const targetParent = await this.prisma.folder.findUnique({
        where: { id: dto.targetParentFolderId },
      });
      if (!targetParent || targetParent.deletedAt || targetParent.projectId !== targetProjectId) {
        throw new BadRequestException({
          code: 'INVALID_TARGET_PARENT',
          message: 'Target parent folder not found or belongs to a different project.',
        });
      }

      await this.calculateDepthAndVerifyNoCycle(folderId, dto.targetParentFolderId);
    }

    const moved = await this.prisma.folder.update({
      where: { id: folderId },
      data: {
        projectId: targetProjectId,
        parentFolderId: dto.targetParentFolderId !== undefined ? dto.targetParentFolderId : folder.parentFolderId,
      },
    });

    // If project changed, cascade project change to subfolders and task lists
    if (targetProjectId !== folder.projectId) {
      await this.prisma.folder.updateMany({
        where: { parentFolderId: folderId },
        data: { projectId: targetProjectId },
      });
      await this.prisma.taskList.updateMany({
        where: { folderId },
        data: { projectId: targetProjectId },
      });
    }

    await this.audit.logEvent({
      userId,
      workspaceId: folder.workspaceId,
      action: 'folder.moved',
      resourceType: 'folder',
      resourceId: folderId,
      metadata: { targetProjectId, targetParentFolderId: dto.targetParentFolderId },
    });

    return moved;
  }

  /**
   * Soft-deletes a folder and cascades soft deletion.
   */
  async deleteFolder(userId: string, folderId: string) {
    const folder = await this.prisma.folder.findUnique({
      where: { id: folderId },
      select: { id: true, workspaceId: true, deletedAt: true },
    });

    if (!folder || folder.deletedAt) {
      throw new NotFoundException({ code: 'FOLDER_NOT_FOUND', message: 'Folder not found.' });
    }

    await this.authz.assertPermission(userId, PermissionKey.FOLDER_DELETE, {
      workspaceId: folder.workspaceId,
    });

    const now = new Date();

    await this.prisma.$transaction([
      this.prisma.folder.update({
        where: { id: folderId },
        data: { deletedAt: now },
      }),
      this.prisma.folder.updateMany({
        where: { parentFolderId: folderId },
        data: { deletedAt: now },
      }),
      this.prisma.taskList.updateMany({
        where: { folderId },
        data: { deletedAt: now },
      }),
    ]);

    await this.audit.logEvent({
      userId,
      workspaceId: folder.workspaceId,
      action: 'folder.deleted',
      resourceType: 'folder',
      resourceId: folderId,
    });

    return { success: true, message: 'Folder and contents moved to trash.' };
  }
}
