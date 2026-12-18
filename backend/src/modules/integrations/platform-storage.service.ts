import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import * as crypto from 'crypto';
import * as path from 'path';
import { PrismaService } from '../../core/database/prisma.service';
import { DevFallbackStore } from '../../core/database/dev-fallback.store';
import { CloudflareR2Driver } from './cloudflare-r2.driver';
import { LocalStorageDriver } from './local-storage.driver';
import { PlatformIntegrationsService } from './platform-integrations.service';
import { StorageDriver } from './storage-driver.interface';
import { EntitlementsService } from '../saas/core/entitlements.service';
import {
  BLOCKED_DANGEROUS_EXTENSIONS,
  DEFAULT_MAX_UPLOAD_BYTES,
  clampPresignedTtlSeconds,
  decodeUploadBufferStrict,
  inspectAndValidateUpload,
  isBlockedFilename,
  isDangerousMimeType,
  normalizeAndValidateStorageKey,
  sanitizeOriginalFilename,
} from './file-security.util';

export type StoredEntityType =
  | 'TASK_ATTACHMENT'
  | 'PROJECT_ATTACHMENT'
  | 'TASK_PROOF'
  | 'IDEA_ATTACHMENT'
  | 'REPORT_FILE'
  | 'COMMENT_ATTACHMENT'
  | 'EMPLOYEE_DOCUMENT'
  | 'HRMS_DOCUMENT'
  | 'HRMS_PAYSLIP'
  | 'HRMS_PAYROLL_RECEIPT'
  | 'HRMS_CANDIDATE_RESUME'
  | 'HRMS_GRIEVANCE_ATTACHMENT'
  | 'HRMS_TAX_DECLARATION_PROOF'
  | 'HRMS_PROFILE_CORRECTION_PROOF'
  | 'ATTENDANCE_SELFIE'
  | 'USER_AVATAR'
  | 'WORKSPACE_LOGO'
  | 'PAYMENT_PROOF'
  | 'PAYMENT_QR'
  | 'DATA_EXPORT'
  | 'RESOURCE_IMPORT_FILE'
  | 'RESOURCE_ATTACHMENT'
  | 'GENERAL';

export interface UploadStoredFileInput {
  workspaceId?: string | null;
  ownerUserId: string;
  entityType: StoredEntityType;
  entityId?: string | null;
  originalFileName: string;
  mimeType: string;
  buffer?: Buffer | null;
  contentBase64?: string | null;
  visibility?: string;
  isPrivate?: boolean;
  customKey?: string;
  expiresAt?: Date | null;
  skipQuotaCheck?: boolean;
}

export interface UploadedStoredFileResult {
  assetId: string;
  providerKey: string;
  bucketName: string | null;
  storageKey: string;
  originalFileName: string;
  mimeType: string;
  sizeBytes: number;
  checksumSha256: string;
  expiresAt?: string | null;
}

const BLOCKED_EXTENSIONS = BLOCKED_DANGEROUS_EXTENSIONS;

@Injectable()
export class PlatformStorageService {
  private readonly localDriver = new LocalStorageDriver();

  constructor(
    private readonly integrations: PlatformIntegrationsService,
    private readonly prisma: PrismaService,
    @Optional() private readonly devStore?: DevFallbackStore,
    @Optional() private readonly entitlements?: EntitlementsService,
  ) {}

  private isDbOffline(err: any): boolean {
    if (!this.devStore?.isDevModeActive()) return false;
    const msg = String(err?.message || '').toLowerCase();
    return err?.code === 'P1001' || msg.includes('database server') || msg.includes("can't reach database");
  }

  private normalizeProviderKey(raw?: string | null): string {
    const key = String(raw || 'LOCAL_STORAGE').trim().toUpperCase();
    if (key === 'LOCAL' || key === 'LOCAL_STORAGE') return 'LOCAL_STORAGE';
    if (key === 'CLOUDFLARE_R2' || key === 'R2') return 'CLOUDFLARE_R2';
    return key;
  }

  private async getDriverByProviderKey(rawKey?: string | null): Promise<{
    driver: StorageDriver;
    config: Record<string, any>;
  }> {
    const key = this.normalizeProviderKey(rawKey);
    if (key === 'LOCAL_STORAGE') {
      return { driver: this.localDriver, config: {} };
    }
    if (key === 'CLOUDFLARE_R2') {
      const provider = await this.integrations.getInternalProvider('CLOUDFLARE_R2');
      if (!provider || !provider.isConfigured) {
        throw new BadRequestException({
          code: 'STORAGE_PROVIDER_UNAVAILABLE',
          message: 'Cloudflare R2 credentials are not configured.',
        });
      }
      const r2Config = this.integrations.buildR2ConfigObject(provider.config, provider.credentials);
      return { driver: new CloudflareR2Driver(r2Config), config: provider.config };
    }
    throw new BadRequestException({
      code: 'UNSUPPORTED_STORAGE_PROVIDER',
      message: `Storage provider "${key}" is not supported.`,
    });
  }

  decodeBuffer(buffer?: Buffer | null, contentBase64?: string | null): Buffer | null {
    if (buffer && buffer.byteLength > 0) return buffer;
    if (contentBase64) {
      const { buffer: decoded } = decodeUploadBufferStrict(undefined, contentBase64);
      return decoded.byteLength > 0 ? decoded : null;
    }
    return null;
  }

  validateFilePolicy(
    originalFileName: string,
    mimeType: string,
    sizeBytes: number,
    config: Record<string, any>,
  ): string {
    const cleanName = sanitizeOriginalFilename(originalFileName || 'file.bin', 'file.bin');
    const ext = path.extname(cleanName).toLowerCase();
    if (BLOCKED_EXTENSIONS.has(ext) || isBlockedFilename(cleanName)) {
      throw new BadRequestException({
        code: 'DISALLOWED_FILE_TYPE',
        message: `File extension "${ext || cleanName}" is blocked for security reasons.`,
      });
    }
    if (isDangerousMimeType(mimeType)) {
      throw new BadRequestException({
        code: 'DISALLOWED_FILE_TYPE',
        message: `MIME type "${mimeType}" is blocked for security reasons.`,
      });
    }

    const maxMb = Number(config.maxUploadSizeMb || 25);
    const maxBytes = maxMb * 1024 * 1024;
    if (sizeBytes > maxBytes) {
      throw new BadRequestException({
        code: 'ATTACHMENT_TOO_LARGE',
        message: `File exceeds the configured ${maxMb} MB maximum upload size limit.`,
      });
    }

    const allowed = Array.isArray(config.allowedFileTypes)
      ? config.allowedFileTypes.map((x: unknown) => String(x).trim().toLowerCase()).filter(Boolean)
      : [];
    if (allowed.length > 0) {
      const normMime = (mimeType || '').toLowerCase().trim();
      const matched = allowed.some((rule: string) => {
        if (rule.startsWith('.')) return ext === rule;
        if (rule.endsWith('/*')) return normMime.startsWith(rule.slice(0, -1));
        return normMime === rule || ext === `.${rule}`;
      });
      if (!matched) {
        throw new BadRequestException({
          code: 'UNSUPPORTED_FILE_TYPE',
          message: `File type "${normMime || ext}" is not allowed by storage policy.`,
        });
      }
    }

    return cleanName;
  }

  buildScopedStorageKey(params: {
    prefix?: string;
    workspaceId?: string | null;
    ownerUserId: string;
    entityType: StoredEntityType;
    entityId?: string | null;
    cleanFileName: string;
  }): string {
    const unique = `${Date.now()}-${crypto.randomBytes(5).toString('hex')}-${params.cleanFileName}`;
    const entitySlug = params.entityType.toLowerCase().replace(/_/g, '-');
    const entityPart = (params.entityId || 'common').replace(/[^a-zA-Z0-9._-]/g, '_');
    const parts: string[] = [];
    if (params.prefix) parts.push(params.prefix.replace(/^\/+|\/+$/g, ''));
    if (params.workspaceId) {
      parts.push('ws', params.workspaceId.replace(/[^a-zA-Z0-9._-]/g, '_'), entitySlug, entityPart, unique);
    } else {
      parts.push('users', params.ownerUserId.replace(/[^a-zA-Z0-9._-]/g, '_'), entitySlug, unique);
    }
    return parts.join('/');
  }

  async uploadFile(input: UploadStoredFileInput): Promise<UploadedStoredFileResult> {
    const active = await this.integrations.getDefaultStorageProvider();
    const maxMb = Number(active.config?.maxUploadSizeMb || 25);
    const maxBytes = Math.min(
      Number.isFinite(maxMb) && maxMb > 0 ? maxMb * 1024 * 1024 : DEFAULT_MAX_UPLOAD_BYTES,
      DEFAULT_MAX_UPLOAD_BYTES,
    );

    const inspected = inspectAndValidateUpload({
      originalFileName: input.originalFileName,
      mimeType: input.mimeType,
      buffer: input.buffer ?? undefined,
      contentBase64: input.contentBase64 ?? undefined,
      maxBytes,
    });
    const rawBuffer = inspected.buffer;
    const cleanName = this.validateFilePolicy(
      inspected.cleanFileName,
      inspected.verifiedMimeType,
      rawBuffer.byteLength,
      active.config,
    );
    const verifiedMime = inspected.verifiedMimeType;

    const storageKey = input.customKey
      ? normalizeAndValidateStorageKey(input.customKey)
      : this.buildScopedStorageKey({
          prefix: active.key === 'CLOUDFLARE_R2' ? active.config.pathPrefix : '',
          workspaceId: input.workspaceId,
          ownerUserId: input.ownerUserId,
          entityType: input.entityType,
          entityId: input.entityId,
          cleanFileName: cleanName,
        });

    const { driver } = await this.getDriverByProviderKey(active.key);

    const executeUpload = async (): Promise<UploadedStoredFileResult> => {
      const uploaded = await driver.putObject({
        key: storageKey,
        buffer: rawBuffer,
        contentType: verifiedMime,
      });

      const assetRecord = await this.recordAssetMetadata({
        workspaceId: input.workspaceId || null,
        ownerUserId: input.ownerUserId,
        entityType: input.entityType,
        entityId: input.entityId || null,
        providerKey: uploaded.providerKey,
        bucketName: uploaded.bucketName,
        storageKey: uploaded.storageKey,
        originalFileName: cleanName,
        mimeType: verifiedMime,
        sizeBytes: uploaded.sizeBytes,
        checksum: uploaded.checksumSha256,
        isPrivate: input.isPrivate ?? true,
        visibility: input.visibility || 'INTERNAL_ONLY',
        expiresAt: input.expiresAt ?? null,
      }).catch(async (err: unknown) => {
        // No metadata row means no reachable asset: withdraw the object so it is not left orphaned.
        await driver.deleteObject(uploaded.storageKey, uploaded.bucketName).catch(() => undefined);
        throw err;
      });

      return {
        assetId: assetRecord.id,
        providerKey: uploaded.providerKey,
        bucketName: uploaded.bucketName,
        storageKey: uploaded.storageKey,
        originalFileName: cleanName,
        mimeType: verifiedMime,
        sizeBytes: uploaded.sizeBytes,
        checksumSha256: uploaded.checksumSha256,
        expiresAt: assetRecord.expiresAt ? new Date(assetRecord.expiresAt).toISOString() : null,
      };
    };

    if (
      !input.skipQuotaCheck &&
      input.workspaceId &&
      this.entitlements &&
      typeof this.entitlements.withStorageReservation === 'function'
    ) {
      return this.entitlements.withStorageReservation(
        input.workspaceId,
        rawBuffer.byteLength,
        executeUpload,
      );
    }

    if (
      !input.skipQuotaCheck &&
      input.workspaceId &&
      this.entitlements &&
      typeof this.entitlements.assertStorage === 'function'
    ) {
      await this.entitlements.assertStorage(input.workspaceId, rawBuffer.byteLength);
    }

    return executeUpload();
  }

  /**
   * Stores a file the server generated. Upload type rules are for files people bring in, so they do not apply here.
   * The result is returned only after the stored object was found again with the same size.
   */
  async storeGeneratedFile(input: {
    workspaceId: string;
    ownerUserId: string;
    entityType: 'REPORT_FILE' | 'DATA_EXPORT';
    entityId: string;
    filePath: string;
    displayName: string;
    mimeType: string;
    extension: string;
  }): Promise<UploadedStoredFileResult> {
    const active = await this.integrations.getDefaultStorageProvider();
    const storageKey = this.buildScopedStorageKey({
      prefix: active.key === 'CLOUDFLARE_R2' ? active.config.pathPrefix : '',
      workspaceId: input.workspaceId,
      ownerUserId: input.ownerUserId,
      entityType: input.entityType,
      entityId: input.entityId,
      cleanFileName:
        input.entityType === 'DATA_EXPORT'
          ? path.basename(input.displayName).replace(/[^a-zA-Z0-9._-]/g, '_')
          : `report.${input.extension.replace(/[^a-z0-9]/gi, '')}`,
    });
    const { driver } = await this.getDriverByProviderKey(active.key);
    const stored = await driver.putFile({ key: storageKey, filePath: input.filePath, contentType: input.mimeType });
    try {
      const head = await driver.headObject(stored.storageKey, stored.bucketName);
      if (!head.exists || (head.sizeBytes !== undefined && head.sizeBytes !== stored.sizeBytes)) {
        throw new Error('The stored report file could not be verified.');
      }
      const asset = await this.recordAssetMetadata({
        workspaceId: input.workspaceId,
        ownerUserId: input.ownerUserId,
        entityType: input.entityType,
        entityId: input.entityId,
        providerKey: stored.providerKey,
        bucketName: stored.bucketName,
        storageKey: stored.storageKey,
        originalFileName: input.displayName,
        mimeType: input.mimeType,
        sizeBytes: stored.sizeBytes,
        checksum: stored.checksumSha256,
        isPrivate: true,
      });
      return {
        assetId: asset.id,
        providerKey: stored.providerKey,
        bucketName: stored.bucketName,
        storageKey: stored.storageKey,
        originalFileName: input.displayName,
        mimeType: input.mimeType,
        sizeBytes: stored.sizeBytes,
        checksumSha256: stored.checksumSha256,
      };
    } catch (err) {
      await driver.deleteObject(stored.storageKey, stored.bucketName).catch(() => undefined);
      throw err;
    }
  }

  /**
   * Copies an existing stored file into a data export package (default provider, scoped key). Upload type rules
   * do not apply: the bytes were accepted when first uploaded. Returns null when the source no longer exists.
   */
  async copyIntoExport(input: {
    workspaceId: string;
    ownerUserId: string;
    exportId: string;
    source: { providerKey?: string | null; storageKey: string; bucketName?: string | null };
    fileName: string;
    mimeType: string;
  }): Promise<UploadedStoredFileResult | null> {
    const { driver: sourceDriver } = await this.getDriverByProviderKey(input.source.providerKey);
    const head = await sourceDriver.headObject(input.source.storageKey, input.source.bucketName);
    if (!head.exists) return null;
    const buffer = await sourceDriver.getObject(input.source.storageKey, input.source.bucketName);
    const active = await this.integrations.getDefaultStorageProvider();
    const cleanName = path.basename(input.fileName || 'file.bin').replace(/[^a-zA-Z0-9._-]/g, '_');
    const storageKey = this.buildScopedStorageKey({
      prefix: active.key === 'CLOUDFLARE_R2' ? active.config.pathPrefix : '',
      workspaceId: input.workspaceId,
      ownerUserId: input.ownerUserId,
      entityType: 'DATA_EXPORT',
      entityId: input.exportId,
      cleanFileName: `files-${cleanName}`,
    });
    const { driver } = await this.getDriverByProviderKey(active.key);
    const stored = await driver.putObject({ key: storageKey, buffer, contentType: input.mimeType || 'application/octet-stream' });
    const asset = await this.recordAssetMetadata({
      workspaceId: input.workspaceId,
      ownerUserId: input.ownerUserId,
      entityType: 'DATA_EXPORT',
      entityId: input.exportId,
      providerKey: stored.providerKey,
      bucketName: stored.bucketName,
      storageKey: stored.storageKey,
      originalFileName: `files/${cleanName}`,
      mimeType: input.mimeType || 'application/octet-stream',
      sizeBytes: stored.sizeBytes,
      checksum: stored.checksumSha256,
      isPrivate: true,
    });
    return {
      assetId: asset.id,
      providerKey: stored.providerKey,
      bucketName: stored.bucketName,
      storageKey: stored.storageKey,
      originalFileName: `files/${cleanName}`,
      mimeType: input.mimeType,
      sizeBytes: stored.sizeBytes,
      checksumSha256: stored.checksumSha256,
    };
  }

  /** SHA-256 and size of a stored object, read back from the provider (export verification). */
  async hashStoredObject(params: {
    providerKey?: string | null;
    storageKey: string;
    bucketName?: string | null;
  }): Promise<{ sha256: string; sizeBytes: number } | null> {
    const opened = await this.openObject(params);
    if (!opened) return null;
    const hash = crypto.createHash('sha256');
    let sizeBytes = 0;
    for await (const chunk of opened.stream as AsyncIterable<Buffer>) {
      hash.update(chunk);
      sizeBytes += chunk.length;
    }
    return { sha256: hash.digest('hex'), sizeBytes };
  }

  async openObject(params: {
    providerKey?: string | null;
    storageKey: string;
    bucketName?: string | null;
  }): Promise<{ stream: NodeJS.ReadableStream; sizeBytes?: number } | null> {
    const { driver } = await this.getDriverByProviderKey(params.providerKey);
    const head = await driver.headObject(params.storageKey, params.bucketName);
    if (!head.exists) return null;
    return { stream: await driver.getStream(params.storageKey, params.bucketName), sizeBytes: head.sizeBytes };
  }

  /** Unlike deleteObject, reports whether the bytes are really gone. */
  async removeGeneratedFile(params: {
    providerKey: string;
    storageKey: string;
    bucketName?: string | null;
    assetId: string;
  }): Promise<void> {
    const { driver } = await this.getDriverByProviderKey(params.providerKey);
    await driver.deleteObject(params.storageKey, params.bucketName);
    await this.prisma.storedFileAsset.updateMany({
      where: { id: params.assetId },
      data: { deletedAt: new Date() },
    });
  }

  async recordAssetMetadata(data: {
    workspaceId?: string | null;
    ownerUserId: string;
    entityType: StoredEntityType;
    entityId?: string | null;
    providerKey: string;
    bucketName?: string | null;
    storageKey: string;
    originalFileName: string;
    mimeType: string;
    sizeBytes: number;
    checksum?: string | null;
    isPrivate?: boolean;
    visibility?: string;
    expiresAt?: Date | null;
  }) {
    const providerKey = this.normalizeProviderKey(data.providerKey);
    try {
      return await this.prisma.storedFileAsset.create({
        data: {
          workspaceId: data.workspaceId || null,
          ownerUserId: data.ownerUserId,
          entityType: data.entityType,
          entityId: data.entityId || null,
          providerKey,
          bucketName: data.bucketName || null,
          storageKey: data.storageKey,
          originalFileName: data.originalFileName,
          mimeType: data.mimeType,
          sizeBytes: data.sizeBytes,
          checksum: data.checksum || null,
          isPrivate: data.isPrivate ?? true,
          visibility: data.visibility || 'INTERNAL_ONLY',
          expiresAt: data.expiresAt ?? null,
        },
      });
    } catch (err) {
      if (this.isDbOffline(err) && this.devStore) {
        const asset = {
          id: this.devStore.nextId('asset'),
          workspaceId: data.workspaceId || null,
          ownerUserId: data.ownerUserId,
          entityType: data.entityType,
          entityId: data.entityId || null,
          providerKey,
          bucketName: data.bucketName || null,
          storageKey: data.storageKey,
          originalFileName: data.originalFileName,
          mimeType: data.mimeType,
          sizeBytes: data.sizeBytes,
          checksum: data.checksum || null,
          isPrivate: data.isPrivate ?? true,
          visibility: data.visibility || 'INTERNAL_ONLY',
          expiresAt: data.expiresAt ?? null,
          createdAt: new Date(),
          deletedAt: null,
        };
        this.devStore.storedFileAssets.set(asset.id, asset);
        return asset;
      }
      throw err;
    }
  }

  async downloadObject(params: {
    providerKey?: string | null;
    storageKey: string;
    bucketName?: string | null;
  }): Promise<Buffer> {
    const { driver } = await this.getDriverByProviderKey(params.providerKey);
    return driver.getObject(params.storageKey, params.bucketName);
  }

  async getSignedUrl(params: {
    providerKey?: string | null;
    storageKey: string;
    bucketName?: string | null;
    expiresSeconds?: number;
    responseContentDisposition?: string;
    responseContentType?: string;
  }): Promise<string | null> {
    const { driver } = await this.getDriverByProviderKey(params.providerKey);
    return driver.getPresignedUrl(params.storageKey, {
      expiresSeconds: clampPresignedTtlSeconds(params.expiresSeconds),
      bucketName: params.bucketName,
      responseContentDisposition: params.responseContentDisposition,
      responseContentType: params.responseContentType,
    });
  }

  async deleteObject(params: {
    providerKey?: string | null;
    storageKey: string;
    bucketName?: string | null;
    assetId?: string | null;
  }): Promise<void> {
    // Metadata first: the asset stops being served before its object is removed. If the metadata
    // update fails for a reason other than DB offline, the object is kept so the record never points
    // at a missing file. An object left behind after a later storage error is no longer reachable.
    if (params.assetId) {
      try {
        await this.prisma.storedFileAsset.update({
          where: { id: params.assetId },
          data: { deletedAt: new Date() },
        });
      } catch (err) {
        if (this.isDbOffline(err) && this.devStore) {
          const item = this.devStore.storedFileAssets.get(params.assetId);
          if (item) item.deletedAt = new Date();
        } else if ((err as { code?: string })?.code !== 'P2025') {
          throw err; // P2025 (already gone) is not a failure: the object is still removed below
        }
      }
    }
    const { driver } = await this.getDriverByProviderKey(params.providerKey);
    await driver.deleteObject(params.storageKey, params.bucketName).catch(() => null);
  }

  async getAssetById(assetId: string) {
    if (this.devStore?.isDevModeActive()) {
      const hit = this.devStore.storedFileAssets.get(assetId);
      if (hit && !hit.deletedAt) return hit;
    }
    const row = await this.prisma.storedFileAsset
      .findUnique({ where: { id: assetId } })
      .catch(() => null);
    if (!row || row.deletedAt) {
      throw new NotFoundException({ code: 'FILE_NOT_FOUND', message: 'Stored file asset not found.' });
    }
    return row;
  }

  assertWorkspaceIsolation(assetWorkspaceId: string | null | undefined, expectedWorkspaceId: string | null | undefined) {
    if (assetWorkspaceId && expectedWorkspaceId && assetWorkspaceId !== expectedWorkspaceId) {
      throw new ForbiddenException({
        code: 'WORKSPACE_FILE_ISOLATION_VIOLATION',
        message: 'Cross-workspace file access is prohibited.',
      });
    }
  }
}
