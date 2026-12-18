import {
  BadRequestException,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  HttpCode,
  HttpException,
  HttpStatus,
  Optional,
  Param,
  Post,
  Query,
  Res,
  UploadedFile,
  UseGuards,
  UseInterceptors,
  Body,
} from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Response } from 'express';
import { PrismaService } from '../../core/database/prisma.service';
import { DevFallbackStore } from '../../core/database/dev-fallback.store';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { AuthorizationService } from '../rbac/services/authorization.service';
import { PermissionKey, PermissionScope } from '../rbac/constants/permissions.constant';
import { ProjectAccessService } from '../projects/services/project-access.service';
import {
  applySafeDownloadHeaders,
  clampPresignedTtlSeconds,
  isSafePreviewMimeForPresignedUrl,
} from './file-security.util';
import { assertTaskReadable } from '../tasks/services/task-read-policy.helper';
import {
  assertUserInVisibleScope,
  resolveVisibleEmployeeIds,
  resolveVisibleEmployeeUserIds,
} from '../hr/services/employee-scope.helper';
import { PlatformStorageService } from './platform-storage.service';

const TASK_SELECT_FOR_ASSET = {
  id: true,
  workspaceId: true,
  projectId: true,
  parentTaskId: true,
  createdBy: true,
  ownerId: true,
  departmentId: true,
  deletedAt: true,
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
};

@ApiTags('Centralized Storage & Files')
@Controller()
@UseGuards(JwtAuthGuard)
@ApiBearerAuth('JWT-Auth')
export class FilesController {
  constructor(
    private readonly storage: PlatformStorageService,
    private readonly authz: AuthorizationService,
    @Optional() private readonly prisma?: PrismaService,
    @Optional() private readonly devStore?: DevFallbackStore,
    @Optional() private readonly moduleRef?: ModuleRef,
  ) {}

  private getProjectAccess(): ProjectAccessService | undefined {
    try {
      return this.moduleRef?.get(ProjectAccessService, { strict: false });
    } catch {
      return undefined;
    }
  }

  /** Idea, report, and payment files follow domain-specific rules that only their own endpoints check. */
  private assertNotIdeaFile(entityType?: string) {
    if (String(entityType || '').toUpperCase() === 'REPORT_FILE') {
      throw new ForbiddenException({ code: 'USE_REPORTS', message: 'Open this file from Reports.' });
    }
    if (['PAYMENT_PROOF', 'PAYMENT_QR'].includes(String(entityType || '').toUpperCase())) {
      throw new ForbiddenException({ code: 'USE_BILLING', message: 'Open this file from Billing.' });
    }
    if (String(entityType || '').toUpperCase() === 'IDEA_ATTACHMENT') {
      throw new ForbiddenException({ code: 'USE_IDEA_ATTACHMENTS', message: 'Open this file from its idea.' });
    }
    if (String(entityType || '').toUpperCase() === 'HRMS_DOCUMENT') {
      throw new ForbiddenException({ code: 'USE_HRMS_DOCUMENTS', message: 'Open this file from HRMS Documents.' });
    }
    if (['HRMS_PAYSLIP', 'HRMS_PAYROLL_RECEIPT'].includes(String(entityType || '').toUpperCase())) {
      throw new ForbiddenException({ code: 'USE_HRMS_PAYROLL', message: 'Open this file from HRMS Payroll.' });
    }
    if (String(entityType || '').toUpperCase() === 'HRMS_CANDIDATE_RESUME') {
      throw new ForbiddenException({ code: 'USE_HRMS_RECRUITMENT', message: 'Open this resume from HRMS Recruitment.' });
    }
    if (String(entityType || '').toUpperCase() === 'HRMS_GRIEVANCE_ATTACHMENT') {
      throw new ForbiddenException({ code: 'USE_HRMS_HELPDESK', message: 'Open this attachment from HRMS Confidential Grievances.' });
    }
    if (['HRMS_TAX_DECLARATION_PROOF', 'HRMS_PROFILE_CORRECTION_PROOF'].includes(String(entityType || '').toUpperCase())) {
      throw new ForbiddenException({ code: 'USE_HRMS_SELF_SERVICE', message: 'Open this attachment from HRMS Self-Service.' });
    }
    if (String(entityType || '').toUpperCase() === 'ATTENDANCE_SELFIE') {
      throw new ForbiddenException({
        code: 'USE_ATTENDANCE_SELFIE',
        message: 'Upload or access attendance selfies exclusively via the Attendance verification endpoint.',
      });
    }
    if (String(entityType || '').toUpperCase() === 'RESOURCE_IMPORT_FILE') {
      throw new ForbiddenException({
        code: 'USE_RESOURCE_IMPORTS',
        message: 'Resource import files can only be uploaded and inspected via the Resources Bulk Import endpoints.',
      });
    }
  }

  private denyAsset(): never {
    throw new ForbiddenException({
      code: 'FILE_ACCESS_DENIED',
      message: 'You do not have permission to access this private file.',
    });
  }

  private async authorizeTaskAsset(userId: string, asset: any, explicitTaskId?: string | null) {
    const projectAccess = this.getProjectAccess();
    let task: any = null;

    if (this.devStore?.isDevModeActive() && explicitTaskId) {
      const devTask = this.devStore.tasks.get(explicitTaskId);
      if (devTask && !devTask.deletedAt && devTask.workspaceId === asset.workspaceId) {
        task = { ...devTask, watchers: this.devStore.taskWatchers.get(devTask.id) || [] };
      }
    }

    if (!task && this.prisma) {
      // Check TaskAttachment first (handles storageKey links as well as entityId = taskId/attachmentId)
      const att = await this.prisma.taskAttachment
        .findFirst({
          where: {
            workspaceId: asset.workspaceId,
            deletedAt: null,
            OR: [
              ...(asset.storageKey ? [{ storageKey: asset.storageKey }] : []),
              ...(explicitTaskId ? [{ id: explicitTaskId }, { taskId: explicitTaskId }] : []),
            ],
          },
          include: { task: { select: TASK_SELECT_FOR_ASSET } },
        })
        .catch(() => null);
      if (att?.task) {
        task = att.task;
      } else if (explicitTaskId) {
        task = await this.prisma.task
          .findFirst({
            where: { id: explicitTaskId, workspaceId: asset.workspaceId, deletedAt: null },
            select: TASK_SELECT_FOR_ASSET,
          })
          .catch(() => null);
      }
    }

    if (!task || task.deletedAt) this.denyAsset();

    await assertTaskReadable(
      { prisma: this.prisma, authz: this.authz, projectAccess, devStore: this.devStore },
      userId,
      task,
    );
  }

  private async authorizeProjectAsset(userId: string, asset: any, projectId: string) {
    const projectAccess = this.getProjectAccess();
    if (!projectId) this.denyAsset();

    if (projectAccess && this.prisma) {
      // People who work in the project use its internal rules
      const internal = await projectAccess.assertProjectAction(userId, projectId, 'view').then(
        () => true,
        (err: unknown) => {
          if (err instanceof HttpException) return false;
          throw err;
        },
      );
      if (internal) return;
      // Everyone else needs an active client link, and only reaches files shared with that client
      const links = await this.prisma.projectClient.findMany({
        where: {
          workspaceId: asset.workspaceId,
          projectId,
          userId,
          status: 'ACTIVE',
          client: { status: 'ACTIVE', deletedAt: null },
          project: { deletedAt: null, status: { not: 'ARCHIVED' }, clientPortalEnabled: true },
        },
        select: { clientId: true },
      });
      const file = links.length
        ? await this.prisma.projectAttachment.findFirst({
            where: { projectId, storageKey: asset.storageKey, deletedAt: null },
          })
        : null;
      if (file?.downloadEnabled) {
        if (file.visibility === 'CLIENT_VISIBLE') return;
        if (
          file.visibility === 'SELECTED_CLIENTS' &&
          links.some((l) => String(file.visibleClientIds || '').includes(`"${l.clientId}"`))
        ) {
          return;
        }
      }
    }

    // Fail closed if project access resolver is unavailable
    this.denyAsset();
  }

  private async authorizeEmployeeDocumentAsset(userId: string, asset: any, employeeId: string) {
    if (!employeeId) this.denyAsset();
    let emp: any = null;
    if (this.devStore?.isDevModeActive()) {
      const devEmp = this.devStore.employees.get(employeeId);
      if (devEmp && !devEmp.deletedAt && devEmp.workspaceId === asset.workspaceId) emp = devEmp;
    }
    if (!emp && this.prisma) {
      emp = await this.prisma.employee
        .findFirst({ where: { id: employeeId, workspaceId: asset.workspaceId, deletedAt: null } })
        .catch(() => null);
    }
    if (!emp) this.denyAsset();

    if (emp.userId === userId) {
      await this.authz.assertPermission(userId, PermissionKey.WORKSPACE_READ, { workspaceId: asset.workspaceId });
      return;
    }
    await this.authz.assertPermission(userId, PermissionKey.EMPLOYEES_VIEW, { workspaceId: asset.workspaceId });
    const scope =
      typeof (this.authz as any).getEffectiveScope === 'function'
        ? await this.authz.getEffectiveScope(userId, PermissionKey.EMPLOYEES_VIEW, { workspaceId: asset.workspaceId })
        : PermissionScope.NO_ACCESS;
    const visibleEmpIds = await resolveVisibleEmployeeIds(
      this.prisma,
      userId,
      asset.workspaceId,
      scope,
      this.devStore,
    );
    if (visibleEmpIds !== null && !visibleEmpIds.includes(emp.id)) {
      this.denyAsset();
    }
  }

  private async assertCanReadAsset(userId: string, asset: any, queryWorkspaceId?: string) {
    if (asset?.expiresAt && new Date(asset.expiresAt).getTime() <= Date.now()) {
      throw new ForbiddenException({
        code: 'FILE_ASSET_EXPIRED',
        message: 'This file upload reference has expired.',
      });
    }
    const kind = String(asset.entityType || '').toUpperCase();
    this.assertNotIdeaFile(kind);
    if (queryWorkspaceId && asset.workspaceId) {
      this.storage.assertWorkspaceIsolation(asset.workspaceId, queryWorkspaceId);
    }

    // Non-workspace personal assets (e.g. USER_AVATAR)
    if (!asset.workspaceId) {
      if (kind !== 'USER_AVATAR' && asset.ownerUserId !== userId) {
        this.denyAsset();
      }
      return;
    }

    switch (kind) {
      case 'USER_AVATAR':
      case 'WORKSPACE_LOGO': {
        await this.authz.assertPermission(userId, PermissionKey.WORKSPACE_READ, {
          workspaceId: asset.workspaceId,
        });
        return;
      }

      case 'TASK_ATTACHMENT': {
        await this.authorizeTaskAsset(userId, asset, asset.entityId || null);
        return;
      }

      case 'TASK_PROOF': {
        let taskId: string | null = asset.entityId || null;
        if (this.prisma && taskId) {
          const directTask = await this.prisma.task
            .findFirst({ where: { id: taskId, workspaceId: asset.workspaceId, deletedAt: null }, select: { id: true } })
            .catch(() => null);
          if (!directTask) {
            const proof = await (this.prisma as any).taskCompletionProof
              ?.findFirst?.({
                where: { id: taskId, workspaceId: asset.workspaceId },
                select: { taskId: true },
              })
              ?.catch?.(() => null);
            taskId = proof?.taskId || null;
          }
        }
        await this.authorizeTaskAsset(userId, asset, taskId);
        return;
      }

      case 'COMMENT_ATTACHMENT': {
        let taskId: string | null = null;
        if (this.prisma && asset.entityId) {
          const comment = await this.prisma.taskComment
            .findFirst({ where: { id: asset.entityId, workspaceId: asset.workspaceId, deletedAt: null }, select: { taskId: true } })
            .catch(() => null);
          taskId = comment?.taskId || asset.entityId;
        }
        await this.authorizeTaskAsset(userId, asset, taskId);
        return;
      }

      case 'PROJECT_ATTACHMENT': {
        let projectId = asset.entityId || null;
        if (!projectId && this.prisma && asset.storageKey) {
          const file = await this.prisma.projectAttachment
            .findFirst({ where: { workspaceId: asset.workspaceId, storageKey: asset.storageKey, deletedAt: null }, select: { projectId: true } })
            .catch(() => null);
          projectId = file?.projectId || null;
        }
        await this.authorizeProjectAsset(userId, asset, projectId);
        return;
      }

      case 'EMPLOYEE_DOCUMENT': {
        await this.authorizeEmployeeDocumentAsset(userId, asset, asset.entityId || '');
        return;
      }

      case 'RESOURCE_ATTACHMENT': {
        await this.authz.assertPermission(userId, PermissionKey.RECORDS_READ, {
          workspaceId: asset.workspaceId,
        });
        return;
      }

      case 'ATTENDANCE_CORRECTION_PROOF':
      case 'GENERAL': {
        await this.authz.assertPermission(userId, PermissionKey.WORKSPACE_READ, {
          workspaceId: asset.workspaceId,
        });
        // If this asset was later linked to a task or project, enforce that domain's access policy
        if (this.prisma && asset.storageKey) {
          const [linkedTaskAtt, linkedProjAtt] = await Promise.all([
            this.prisma.taskAttachment
              .findFirst({ where: { workspaceId: asset.workspaceId, storageKey: asset.storageKey, deletedAt: null }, select: { taskId: true } })
              .catch(() => null),
            this.prisma.projectAttachment
              .findFirst({ where: { workspaceId: asset.workspaceId, storageKey: asset.storageKey, deletedAt: null }, select: { projectId: true } })
              .catch(() => null),
          ]);
          if (linkedTaskAtt) {
            await this.authorizeTaskAsset(userId, asset, linkedTaskAtt.taskId);
            return;
          }
          if (linkedProjAtt) {
            await this.authorizeProjectAsset(userId, asset, linkedProjAtt.projectId);
            return;
          }
        }
        // Unlinked workspace upload drafts belong solely to their uploader until attached to a resource
        if (asset.ownerUserId !== userId) {
          this.denyAsset();
        }
        return;
      }

      default:
        // Unknown or unsupported protected entity types always fail closed
        this.denyAsset();
    }
  }

  /** PHX-005: personnel files change only through the employee's own routes, which check who the employee is. */
  private assertNotEmployeeDocument(entityType?: string) {
    if (String(entityType || '').toUpperCase() !== 'EMPLOYEE_DOCUMENT') return;
    throw new ForbiddenException({
      code: 'USE_EMPLOYEE_DOCUMENTS',
      message: 'Employee documents are added and removed from the employee record.',
    });
  }

  private async assertCanDeleteAsset(userId: string, asset: any, queryWorkspaceId?: string) {
    this.assertNotIdeaFile(asset.entityType);
    this.assertNotEmployeeDocument(asset.entityType);
    if (queryWorkspaceId && asset.workspaceId) {
      this.storage.assertWorkspaceIsolation(asset.workspaceId, queryWorkspaceId);
    }
    // Revalidate current read/project/task authorization before allowing deletion
    await this.assertCanReadAsset(userId, asset, queryWorkspaceId);
    if (asset.ownerUserId === userId) {
      if (!asset.workspaceId) return;
      await this.authz.assertPermission(userId, PermissionKey.WORKSPACE_READ, {
        workspaceId: asset.workspaceId,
      });
      return;
    }
    if (!asset.workspaceId) {
      throw new ForbiddenException({ code: 'FILE_DELETE_DENIED', message: 'You cannot delete another user file.' });
    }
    await this.authz.assertPermission(userId, PermissionKey.WORKSPACE_UPDATE, {
      workspaceId: asset.workspaceId,
    });
  }

  @Post('workspaces/:workspaceId/files/upload')
  @HttpCode(HttpStatus.CREATED)
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 50 * 1024 * 1024 } }))
  @ApiOperation({ summary: 'Upload private file to active platform storage provider (workspace-isolated)' })
  async uploadWorkspaceFile(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @UploadedFile() file: any,
    @Body('entityType') entityType?: string,
    @Body('entityId') entityId?: string,
  ) {
    if (!file || !file.buffer) {
      throw new BadRequestException({ code: 'FILE_REQUIRED', message: 'Attach a file under form field "file".' });
    }
    this.assertNotIdeaFile(entityType);
    this.assertNotEmployeeDocument(entityType);
    const normalizedType = String(entityType || 'GENERAL').trim().toUpperCase() || 'GENERAL';
    if (!['GENERAL', 'ATTENDANCE_CORRECTION_PROOF'].includes(normalizedType)) {
      throw new ForbiddenException({
        code: 'DISALLOWED_ENTITY_TYPE',
        message: 'Upload files to protected domain resources through their dedicated module endpoints.',
      });
    }
    await this.authz.assertPermission(userId, PermissionKey.WORKSPACE_READ, { workspaceId });
    const uploaded = await this.storage.uploadFile({
      workspaceId,
      ownerUserId: userId,
      entityType: normalizedType as any,
      entityId: null,
      originalFileName: file.originalname || 'file.bin',
      mimeType: file.mimetype || 'application/octet-stream',
      buffer: file.buffer,
      isPrivate: true,
    });
    return {
      ...uploaded,
      id: uploaded.assetId,
      downloadUrl: `/api/v1/files/assets/${uploaded.assetId}/download`,
    };
  }

  @Get('files/assets/:assetId')
  @ApiOperation({ summary: 'Get stored file asset metadata' })
  async getAssetMetadata(
    @CurrentUser('id') userId: string,
    @Param('assetId') assetId: string,
    @Query('workspaceId') workspaceId?: string,
  ) {
    const asset = await this.storage.getAssetById(assetId);
    await this.assertCanReadAsset(userId, asset, workspaceId);
    return {
      ...asset,
      downloadUrl: `/api/v1/files/assets/${asset.id}/download`,
    };
  }

  @Get('files/assets/:assetId/presigned-url')
  @ApiOperation({ summary: 'Generate short-lived private presigned download URL for a stored file asset' })
  async getPresignedDownloadUrl(
    @CurrentUser('id') userId: string,
    @Param('assetId') assetId: string,
    @Query('workspaceId') workspaceId?: string,
    @Query('expiresSeconds') expiresSeconds?: string,
  ) {
    const asset = await this.storage.getAssetById(assetId);
    await this.assertCanReadAsset(userId, asset, workspaceId);
    const clampedExpiry = clampPresignedTtlSeconds(expiresSeconds ? Number(expiresSeconds) : 300);
    const safeForPresigned = isSafePreviewMimeForPresignedUrl(asset.mimeType, asset.originalFileName);
    const url = safeForPresigned
      ? await this.storage.getSignedUrl({
          providerKey: asset.providerKey,
          storageKey: asset.storageKey,
          bucketName: asset.bucketName,
          expiresSeconds: clampedExpiry,
        })
      : null;
    return {
      assetId: asset.id,
      providerKey: asset.providerKey,
      presignedUrl: url,
      fallbackDownloadUrl: `/api/v1/files/assets/${asset.id}/download`,
    };
  }

  @Get('files/assets/:assetId/download')
  @ApiOperation({ summary: 'Authorized binary download/preview for stored file asset' })
  async downloadAsset(
    @CurrentUser('id') userId: string,
    @Param('assetId') assetId: string,
    @Query('workspaceId') workspaceId: string | undefined,
    @Query('inline') inline: string | undefined,
    @Res() res: Response,
  ) {
    const asset = await this.storage.getAssetById(assetId);
    await this.assertCanReadAsset(userId, asset, workspaceId);
    const buffer = await this.storage.downloadObject({
      providerKey: asset.providerKey,
      storageKey: asset.storageKey,
      bucketName: asset.bucketName,
    });
    applySafeDownloadHeaders(res, {
      mimeType: asset.mimeType,
      fileName: asset.originalFileName,
      buffer,
      inlineRequested: inline === '1' || inline === 'true',
    });
    return res.send(buffer);
  }

  @Delete('files/assets/:assetId')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Delete stored file asset' })
  async deleteAsset(
    @CurrentUser('id') userId: string,
    @Param('assetId') assetId: string,
    @Query('workspaceId') workspaceId?: string,
  ) {
    const asset = await this.storage.getAssetById(assetId);
    await this.assertCanDeleteAsset(userId, asset, workspaceId);
    await this.storage.deleteObject({
      providerKey: asset.providerKey,
      storageKey: asset.storageKey,
      bucketName: asset.bucketName,
      assetId: asset.id,
    });
    return { success: true };
  }
}
