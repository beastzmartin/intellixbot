import {
  BadRequestException,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
  Res,
  UploadedFile,
  UseGuards,
  UseInterceptors,
  Body,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Response } from 'express';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { AuthorizationService } from '../rbac/services/authorization.service';
import { PermissionKey } from '../rbac/constants/permissions.constant';
import { PlatformStorageService } from './platform-storage.service';

@ApiTags('Centralized Storage & Files')
@Controller()
@UseGuards(JwtAuthGuard)
@ApiBearerAuth('JWT-Auth')
export class FilesController {
  constructor(
    private readonly storage: PlatformStorageService,
    private readonly authz: AuthorizationService,
  ) {}

  /** Idea and report files follow rules that only their own endpoints check. */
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
  }

  private async assertCanReadAsset(userId: string, asset: any, queryWorkspaceId?: string) {
    this.assertNotIdeaFile(asset.entityType);
    if (queryWorkspaceId && asset.workspaceId) {
      this.storage.assertWorkspaceIsolation(asset.workspaceId, queryWorkspaceId);
    }
    if (asset.workspaceId) {
      await this.authz.assertPermission(userId, PermissionKey.WORKSPACE_READ, {
        workspaceId: asset.workspaceId,
      });
      return;
    }
    // Non-workspace personal assets (e.g. user avatar): allow authenticated owner or active authenticated user for USER_AVATAR only
    if (asset.entityType !== 'USER_AVATAR' && asset.ownerUserId !== userId) {
      throw new ForbiddenException({
        code: 'FILE_ACCESS_DENIED',
        message: 'You do not have permission to access this private file.',
      });
    }
  }

  private async assertCanDeleteAsset(userId: string, asset: any, queryWorkspaceId?: string) {
    this.assertNotIdeaFile(asset.entityType);
    if (queryWorkspaceId && asset.workspaceId) {
      this.storage.assertWorkspaceIsolation(asset.workspaceId, queryWorkspaceId);
    }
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
    await this.authz.assertPermission(userId, PermissionKey.WORKSPACE_READ, { workspaceId });
    const uploaded = await this.storage.uploadFile({
      workspaceId,
      ownerUserId: userId,
      entityType: (entityType as any) || 'GENERAL',
      entityId: entityId || null,
      originalFileName: file.originalname || 'file.bin',
      mimeType: file.mimetype || 'application/octet-stream',
      buffer: file.buffer,
      isPrivate: true,
    });
    return {
      ...uploaded,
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
    const url = await this.storage.getSignedUrl({
      providerKey: asset.providerKey,
      storageKey: asset.storageKey,
      bucketName: asset.bucketName,
      expiresSeconds: expiresSeconds ? Number(expiresSeconds) : undefined,
    });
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
    res.setHeader('Content-Type', asset.mimeType || 'application/octet-stream');
    res.setHeader('Content-Length', String(buffer.byteLength));
    res.setHeader(
      'Content-Disposition',
      `${inline === '1' || inline === 'true' ? 'inline' : 'attachment'}; filename="${encodeURIComponent(asset.originalFileName || 'file')}"`,
    );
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
