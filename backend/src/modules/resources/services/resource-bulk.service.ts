import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import * as crypto from 'crypto';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../core/database/prisma.service';
import { dec } from '../../../common/utils/decimal.util';
import { AuditService } from '../../audit/audit.service';
import { AuthorizationService } from '../../rbac/services/authorization.service';
import { EntitlementsService } from '../../saas/core/entitlements.service';
import { PlatformStorageService } from '../../integrations/platform-storage.service';
import { PermissionKey } from '../../rbac/constants/permissions.constant';
import { ReportColumnHeader } from '../../reports/services/report-export.helper';
import { ResourceConfigService } from './resource-config.service';
import { ResourceRecordsService } from './resource-records.service';
import {
  generateResourceExportBuffer,
  parseBoundedSpreadsheet,
} from '../spreadsheet-security.util';
import { slugifyResourceKey } from '../resources.constants';

const parseJson = <T>(raw: string | null | undefined, fallback: T): T => {
  if (!raw) return fallback;
  try {
    return (JSON.parse(raw) as T) ?? fallback;
  } catch {
    return fallback;
  }
};

export type BulkImportJobType =
  | 'RECORDS_IMPORT'
  | 'INVENTORY_ITEMS_IMPORT'
  | 'CATEGORIES_IMPORT'
  | 'LOCATIONS_IMPORT';

const CHUNK_SIZE = 50;
const WORKER_LEASE_MS = 45_000;

@Injectable()
export class ResourceBulkService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ResourceBulkService.name);
  private pollTimer: NodeJS.Timeout | null = null;
  private isTicking = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly authz: AuthorizationService,
    private readonly entitlements: EntitlementsService,
    private readonly audit: AuditService,
    private readonly storage: PlatformStorageService,
    private readonly config: ResourceConfigService,
    private readonly records: ResourceRecordsService,
  ) {}

  onModuleInit() {
    if (process.env.NODE_ENV === 'test') return;
    this.pollTimer = setInterval(() => {
      if (this.isTicking) return;
      this.processNextQueuedJob().catch((err) => {
        this.logger.warn(`ResourceBulk worker tick error: ${(err as Error).message}`);
      });
    }, 2500);
    this.pollTimer.unref?.();
  }

  onModuleDestroy() {
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
  }

  private moduleAndPermForJob(jobType: string): { moduleKey: 'records' | 'inventory'; permission: PermissionKey } {
    if (jobType === 'RECORDS_IMPORT') {
      return { moduleKey: 'records', permission: PermissionKey.RECORDS_IMPORT };
    }
    return { moduleKey: 'inventory', permission: PermissionKey.INVENTORY_IMPORT };
  }

  // ---------------------------------------------------------------------------
  // Guided Templates
  // ---------------------------------------------------------------------------

  async generateTemplate(
    actorId: string,
    workspaceId: string,
    jobType: BulkImportJobType,
    format: 'csv' | 'xlsx',
    targetKey?: string,
  ) {
    const { moduleKey, permission } = this.moduleAndPermForJob(jobType);
    await this.authz.assertPermission(actorId, permission, { workspaceId });
    await this.config.assertFeatureActive(workspaceId, moduleKey, 'resource_bulk_import');

    const ws = await this.prisma.workspace.findUnique({ where: { id: workspaceId }, select: { name: true } });
    let headers: ReportColumnHeader[] = [];
    let exampleRow: Record<string, unknown> = {};

    if (jobType === 'RECORDS_IMPORT') {
      headers = [
        { key: 'title', label: 'title', type: 'string' },
        { key: 'summary', label: 'summary', type: 'string' },
        { key: 'status', label: 'status', type: 'string' },
        { key: 'primaryEmail', label: 'primaryEmail', type: 'string' },
        { key: 'primaryPhone', label: 'primaryPhone', type: 'string' },
        { key: 'externalCode', label: 'externalCode', type: 'string' },
        { key: 'tags', label: 'tags', type: 'string' },
      ];
      exampleRow = {
        title: 'Acme Industrial Supply',
        summary: 'Primary hardware distributor',
        status: 'ACTIVE',
        primaryEmail: 'orders@acme.example',
        primaryPhone: '+15550102030',
        externalCode: 'EXT-001',
        tags: 'preferred;hardware',
      };
      if (targetKey) {
        const defs = await this.prisma.resourceFieldDefinition.findMany({
          where: { workspaceId, scopeKind: 'RECORD_TYPE', recordTypeId: targetKey, status: 'ACTIVE' },
          orderBy: [{ sortOrder: 'asc' }],
        });
        for (const d of defs) {
          headers.push({ key: `cf_${d.key}`, label: d.key, type: 'string' });
          exampleRow[`cf_${d.key}`] = '';
        }
      }
    } else if (jobType === 'INVENTORY_ITEMS_IMPORT') {
      headers = [
        { key: 'itemCode', label: 'itemCode', type: 'string' },
        { key: 'name', label: 'name', type: 'string' },
        { key: 'classification', label: 'classification', type: 'string' },
        { key: 'trackingMode', label: 'trackingMode', type: 'string' },
        { key: 'baseUomCode', label: 'baseUomCode', type: 'string' },
        { key: 'categorySlug', label: 'categorySlug', type: 'string' },
        { key: 'sku', label: 'sku', type: 'string' },
        { key: 'barcode', label: 'barcode', type: 'string' },
        { key: 'defaultUnitCost', label: 'defaultUnitCost', type: 'number' },
        { key: 'defaultSellingPrice', label: 'defaultSellingPrice', type: 'number' },
        { key: 'description', label: 'description', type: 'string' },
      ];
      exampleRow = {
        itemCode: 'ITM-1001',
        name: 'Steel Bolt M10',
        classification: 'STOCKABLE',
        trackingMode: 'NONE',
        baseUomCode: 'PCS',
        categorySlug: '',
        sku: 'BOLT-M10-SS',
        barcode: '8901234567890',
        defaultUnitCost: '0.45',
        defaultSellingPrice: '0.90',
        description: 'Stainless steel M10 hex bolt',
      };
    } else if (jobType === 'CATEGORIES_IMPORT') {
      headers = [
        { key: 'name', label: 'name', type: 'string' },
        { key: 'code', label: 'code', type: 'string' },
        { key: 'parentSlug', label: 'parentSlug', type: 'string' },
        { key: 'defaultClassification', label: 'defaultClassification', type: 'string' },
      ];
      exampleRow = { name: 'Fasteners', code: 'FST', parentSlug: '', defaultClassification: 'STOCKABLE' };
    } else {
      headers = [
        { key: 'code', label: 'code', type: 'string' },
        { key: 'name', label: 'name', type: 'string' },
        { key: 'locationType', label: 'locationType', type: 'string' },
        { key: 'parentCode', label: 'parentCode', type: 'string' },
        { key: 'isStockHolding', label: 'isStockHolding', type: 'boolean' },
      ];
      exampleRow = { code: 'WH-01', name: 'North Warehouse', locationType: 'WAREHOUSE', parentCode: '', isStockHolding: 'true' };
    }

    return generateResourceExportBuffer({
      format,
      sheetName: `${jobType}_TEMPLATE`,
      headers,
      rows: [exampleRow],
      workspaceName: ws?.name || 'Workspace',
      reportName: `${jobType} Import Template`,
      generatedBy: actorId,
    });
  }

  // ---------------------------------------------------------------------------
  // Multi-Step Import Pipeline
  // ---------------------------------------------------------------------------

  async uploadImportFile(
    actorId: string,
    workspaceId: string,
    params: {
      jobType: BulkImportJobType;
      targetKey?: string;
      fileName: string;
      mimeType: string;
      buffer: Buffer;
      idempotencyKey?: string;
    },
  ) {
    const { moduleKey, permission } = this.moduleAndPermForJob(params.jobType);
    await this.authz.assertPermission(actorId, permission, { workspaceId });
    await this.config.assertFeatureActive(workspaceId, moduleKey, 'resource_bulk_import');

    if (params.idempotencyKey) {
      const existing = await this.prisma.resourceBulkJob.findUnique({
        where: { workspaceId_idempotencyKey: { workspaceId, idempotencyKey: params.idempotencyKey } },
      });
      if (existing) {
        const sum = parseJson<{ detectedHeaders?: string[] }>(existing.validationSummaryJson, {});
        return { job: existing, detectedHeaders: sum.detectedHeaders || [], previewRows: [] };
      }
    }

    const rowLimitInfo = await this.entitlements.remaining(workspaceId, 'resource_import_rows_max');
    const maxRows = rowLimitInfo.limit ?? 50_000;
    const parsed = await parseBoundedSpreadsheet(params.buffer, params.fileName, params.mimeType, maxRows);

    if (params.jobType === 'RECORDS_IMPORT') {
      if (!params.targetKey) {
        throw new BadRequestException({ code: 'RECORD_TYPE_REQUIRED', message: 'targetKey (recordTypeId) is required for RECORDS_IMPORT.' });
      }
      const rt = await this.prisma.resourceRecordType.findFirst({
        where: { id: params.targetKey, workspaceId, status: 'ACTIVE' },
      });
      if (!rt) throw new NotFoundException({ code: 'RECORD_TYPE_NOT_FOUND', message: 'Target record type not found.' });
    }

    const checksum = crypto.createHash('sha256').update(params.buffer).digest('hex');
    const uploaded = await this.storage.uploadFile({
      workspaceId,
      ownerUserId: actorId,
      entityType: 'RESOURCE_IMPORT_FILE',
      entityId: params.targetKey || params.jobType,
      originalFileName: params.fileName,
      mimeType: params.mimeType,
      buffer: params.buffer,
      isPrivate: true,
    });

    // Build smart initial column mapping
    const defaultMapping: Record<string, string> = {};
    for (const h of parsed.headers) {
      defaultMapping[h] = h;
    }

    const job = await this.prisma.resourceBulkJob.create({
      data: {
        workspaceId,
        actorId,
        jobType: params.jobType,
        targetKey: params.targetKey || null,
        idempotencyKey: params.idempotencyKey || null,
        fileAssetId: uploaded.assetId,
        fileName: params.fileName,
        mimeType: params.mimeType,
        fileSizeBytes: params.buffer.length,
        fileSha256: checksum,
        status: 'DRAFT',
        mappingJson: JSON.stringify(defaultMapping),
        validationSummaryJson: JSON.stringify({ detectedHeaders: parsed.headers, suggestedMapping: defaultMapping }),
        totalRows: parsed.rows.length,
      },
    });

    return {
      job,
      detectedHeaders: parsed.headers,
      suggestedMapping: defaultMapping,
      previewRows: parsed.rows.slice(0, 10),
    };
  }

  private async loadParsedRowsForJob(job: any) {
    if (!job.fileAssetId) throw new NotFoundException({ code: 'IMPORT_FILE_MISSING', message: 'Import file reference missing.' });
    const asset = await this.storage.getAssetById(job.fileAssetId);
    this.storage.assertWorkspaceIsolation(asset.workspaceId, job.workspaceId);
    const buf = await this.storage.downloadObject({
      providerKey: asset.providerKey,
      storageKey: asset.storageKey,
      bucketName: asset.bucketName,
    });
    const rowLimitInfo = await this.entitlements.remaining(job.workspaceId, 'resource_import_rows_max');
    return parseBoundedSpreadsheet(buf, job.fileName, job.mimeType, rowLimitInfo.limit ?? 50_000);
  }

  private mapRow(row: Record<string, string>, mapping: Record<string, string>): Record<string, string> {
    const out: Record<string, string> = {};
    for (const [srcCol, targetKey] of Object.entries(mapping)) {
      if (!targetKey || targetKey === '__IGNORE__') continue;
      if (row[srcCol] !== undefined) out[targetKey] = row[srcCol];
    }
    return out;
  }

  async validateJob(
    actorId: string,
    workspaceId: string,
    jobId: string,
    mapping: Record<string, string>,
    duplicatePolicy: 'FAIL' | 'SKIP' | 'UPDATE' = 'FAIL',
    rollbackOnFailure = false,
  ) {
    const job = await this.prisma.resourceBulkJob.findFirst({ where: { id: jobId, workspaceId } });
    if (!job) throw new NotFoundException({ code: 'BULK_JOB_NOT_FOUND', message: 'Import job not found.' });
    const { moduleKey, permission } = this.moduleAndPermForJob(job.jobType);
    await this.authz.assertPermission(actorId, permission, { workspaceId });
    await this.config.assertFeatureActive(workspaceId, moduleKey, 'resource_bulk_import');

    const { rows } = await this.loadParsedRowsForJob(job);
    const uoms = await this.prisma.unitOfMeasure.findMany({ where: { workspaceId, status: 'ACTIVE' } });
    const uomByCode = new Map(uoms.map((u) => [u.code.toUpperCase(), u]));
    const errors: Array<{ rowNumber: number; columnKey?: string; errorCode: string; message: string; rawRowJson: string }> = [];

    for (let i = 0; i < rows.length; i += 1) {
      const rowNum = i + 2; // 1-indexed including header row
      const m = this.mapRow(rows[i], mapping);
      if (job.jobType === 'RECORDS_IMPORT') {
        if (!m.title || !m.title.trim()) {
          errors.push({
            rowNumber: rowNum,
            columnKey: 'title',
            errorCode: 'REQUIRED_TITLE',
            message: 'Record title is required.',
            rawRowJson: JSON.stringify(rows[i]),
          });
        }
      } else if (job.jobType === 'INVENTORY_ITEMS_IMPORT') {
        if (!m.name || !m.name.trim()) {
          errors.push({
            rowNumber: rowNum,
            columnKey: 'name',
            errorCode: 'REQUIRED_NAME',
            message: 'Item name is required.',
            rawRowJson: JSON.stringify(rows[i]),
          });
        }
        const uomCode = String(m.baseUomCode || 'PCS').trim().toUpperCase();
        if (!uomByCode.has(uomCode)) {
          errors.push({
            rowNumber: rowNum,
            columnKey: 'baseUomCode',
            errorCode: 'UNKNOWN_UOM_CODE',
            message: `Unknown base unit of measure "${uomCode}".`,
            rawRowJson: JSON.stringify(rows[i]),
          });
        }
      } else if (job.jobType === 'LOCATIONS_IMPORT') {
        if (!m.name || !m.name.trim()) {
          errors.push({
            rowNumber: rowNum,
            columnKey: 'name',
            errorCode: 'REQUIRED_NAME',
            message: 'Location name is required.',
            rawRowJson: JSON.stringify(rows[i]),
          });
        }
      }
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.resourceBulkRowError.deleteMany({ where: { jobId } });
      if (errors.length > 0) {
        await tx.resourceBulkRowError.createMany({
          data: errors.slice(0, 500).map((e) => ({ workspaceId, jobId, ...e })),
        });
      }
      await tx.resourceBulkJob.update({
        where: { id: jobId },
        data: {
          status: 'VALIDATED',
          duplicatePolicy,
          rollbackOnFailure,
          mappingJson: JSON.stringify(mapping),
          totalRows: rows.length,
          validationSummaryJson: JSON.stringify({
            totalRows: rows.length,
            validRows: Math.max(0, rows.length - errors.length),
            errorCount: errors.length,
            errorsPreview: errors.slice(0, 20),
          }),
        },
      });
    });

    return this.getJob(actorId, workspaceId, jobId);
  }

  async executeJob(actorId: string, workspaceId: string, jobId: string, executeImmediately = true) {
    const job = await this.prisma.resourceBulkJob.findFirst({ where: { id: jobId, workspaceId } });
    if (!job) throw new NotFoundException({ code: 'BULK_JOB_NOT_FOUND', message: 'Import job not found.' });
    const { moduleKey, permission } = this.moduleAndPermForJob(job.jobType);
    await this.authz.assertPermission(actorId, permission, { workspaceId });
    await this.config.assertFeatureActive(workspaceId, moduleKey, 'resource_bulk_import');

    if (job.status === 'COMPLETED' || job.status === 'RUNNING') {
      return this.getJob(actorId, workspaceId, jobId);
    }
    if (job.status !== 'VALIDATED' && job.status !== 'DRAFT') {
      throw new ConflictException({ code: 'JOB_INVALID_STATE', message: `Cannot execute job in "${job.status}" status.` });
    }

    await this.prisma.resourceBulkJob.update({
      where: { id: jobId },
      data: { status: 'QUEUED', actorId },
    });

    if (executeImmediately && job.totalRows <= 500) {
      await this.runClaimedJob(jobId);
    }

    return this.getJob(actorId, workspaceId, jobId);
  }

  async processNextQueuedJob(): Promise<boolean> {
    const claimed = await this.prisma.$queryRaw<Array<{ id: string }>>`
      UPDATE "resource_bulk_jobs"
      SET "status" = 'RUNNING',
          "locked_until" = NOW() + INTERVAL '45 seconds',
          "attempts" = "attempts" + 1,
          "started_at" = COALESCE("started_at", NOW()),
          "updated_at" = NOW()
      WHERE "id" = (
        SELECT "id" FROM "resource_bulk_jobs"
        WHERE ("status" = 'QUEUED') OR ("status" = 'RUNNING' AND "locked_until" < NOW() AND "attempts" < 3)
        ORDER BY "created_at" ASC
        LIMIT 1
        FOR UPDATE SKIP LOCKED
      )
      RETURNING "id"
    `;
    if (!claimed.length) return false;
    await this.runClaimedJob(claimed[0].id);
    return true;
  }

  private async runClaimedJob(jobId: string): Promise<void> {
    const job = await this.prisma.resourceBulkJob.findUnique({ where: { id: jobId } });
    if (!job) return;

    await this.prisma.resourceBulkJob.update({
      where: { id: jobId },
      data: { status: 'RUNNING', startedAt: job.startedAt || new Date(), lockedUntil: new Date(Date.now() + WORKER_LEASE_MS) },
    });

    const createdEntityIds: string[] = parseJson<string[]>(job.createdEntityIdsJson, []);
    let createdCount = job.createdRows || 0;
    let updatedCount = job.updatedRows || 0;
    let skippedCount = job.skippedRows || 0;
    let failedCount = job.failedRows || 0;
    let processedCount = job.processedRows || 0;

    try {
      const { rows } = await this.loadParsedRowsForJob(job);
      const mapping = parseJson<Record<string, string>>(job.mappingJson, {});
      const { moduleKey, permission } = this.moduleAndPermForJob(job.jobType);

      const uoms = await this.prisma.unitOfMeasure.findMany({ where: { workspaceId: job.workspaceId, status: 'ACTIVE' } });
      const uomByCode = new Map(uoms.map((u) => [u.code.toUpperCase(), u]));
      const categories = await this.prisma.inventoryCategory.findMany({ where: { workspaceId: job.workspaceId, status: 'ACTIVE' } });
      const catBySlug = new Map(categories.map((c) => [c.slug.toLowerCase(), c]));
      const recordType =
        job.jobType === 'RECORDS_IMPORT' && job.targetKey
          ? await this.prisma.resourceRecordType.findFirst({ where: { id: job.targetKey, workspaceId: job.workspaceId } })
          : null;
      const defs =
        recordType
          ? await this.prisma.resourceFieldDefinition.findMany({
              where: { workspaceId: job.workspaceId, scopeKind: 'RECORD_TYPE', recordTypeId: recordType.id, status: 'ACTIVE' },
            })
          : [];
      const valCtx = await this.records.buildValueContext(job.workspaceId);

      for (let start = processedCount; start < rows.length; start += CHUNK_SIZE) {
        // CRITICAL: Re-check live membership, permission & active module state before EVERY chunk!
        const allowed = await this.authz.can(job.actorId, permission, { workspaceId: job.workspaceId });
        if (!allowed) {
          throw new ForbiddenException({ code: 'ACTOR_REVOKED_MID_JOB', message: 'Actor authorization revoked mid-import.' });
        }
        await this.config.assertFeatureActive(job.workspaceId, moduleKey, 'resource_bulk_import');

        const slice = rows.slice(start, start + CHUNK_SIZE);
        for (let idx = 0; idx < slice.length; idx += 1) {
          const rowNum = start + idx + 2;
          const m = this.mapRow(slice[idx], mapping);
          try {
            if (job.jobType === 'RECORDS_IMPORT' && recordType) {
              const title = String(m.title || '').trim();
              if (!title) throw new BadRequestException({ code: 'REQUIRED_TITLE', message: 'Title required.' });
              const normTitle = title.toLowerCase().replace(/\s+/g, ' ');
              const extCode = m.externalCode ? m.externalCode.trim() : null;
              const existing = extCode
                ? await this.prisma.resourceRecord.findFirst({
                    where: { workspaceId: job.workspaceId, recordTypeId: recordType.id, externalCode: extCode },
                  })
                : await this.prisma.resourceRecord.findFirst({
                    where: { workspaceId: job.workspaceId, recordTypeId: recordType.id, normalizedTitle: normTitle, status: { not: 'ARCHIVED' } },
                  });

              if (existing) {
                if (job.duplicatePolicy === 'FAIL') {
                  throw new ConflictException({ code: 'DUPLICATE_RECORD', message: `Duplicate record "${title}" encountered.` });
                }
                if (job.duplicatePolicy === 'SKIP') {
                  skippedCount += 1;
                } else {
                  await this.prisma.resourceRecord.update({
                    where: { id: existing.id },
                    data: {
                      title,
                      normalizedTitle: normTitle,
                      summary: m.summary ?? existing.summary,
                      updatedBy: job.actorId,
                      version: { increment: 1 },
                    },
                  });
                  updatedCount += 1;
                }
              } else {
                await this.entitlements.assertCapacity(job.workspaceId, 'records_max');
                const created = await this.prisma.$transaction(async (tx) => {
                  const num = await this.config.nextSequenceNumber(
                    job.workspaceId,
                    `RECORD_TYPE:${recordType.id}`,
                    recordType.codePrefix,
                    4,
                    tx,
                  );
                  const rec = await tx.resourceRecord.create({
                    data: {
                      workspaceId: job.workspaceId,
                      recordTypeId: recordType.id,
                      recordNumber: num,
                      title,
                      normalizedTitle: normTitle,
                      summary: m.summary || null,
                      status: ['DRAFT', 'ACTIVE', 'INACTIVE'].includes(String(m.status || '').toUpperCase())
                        ? String(m.status).toUpperCase()
                        : 'ACTIVE',
                      primaryEmail: m.primaryEmail ? m.primaryEmail.trim().toLowerCase() : null,
                      primaryPhone: m.primaryPhone || null,
                      externalCode: extCode,
                      ownerUserId: job.actorId,
                      createdBy: job.actorId,
                    },
                  });
                  const customPayload: Record<string, string> = {};
                  for (const d of defs) {
                    if (m[d.key] !== undefined) customPayload[d.key] = m[d.key];
                  }
                  if (Object.keys(customPayload).length > 0 || defs.some((d) => d.isRequired)) {
                    await this.records.upsertFieldValuesTx(
                      tx,
                      job.workspaceId,
                      { recordId: rec.id },
                      defs,
                      customPayload,
                      job.actorId,
                      true,
                      null,
                      valCtx,
                      true,
                    );
                  }
                  return rec;
                });
                createdEntityIds.push(created.id);
                createdCount += 1;
              }
            } else if (job.jobType === 'INVENTORY_ITEMS_IMPORT') {
              const name = String(m.name || '').trim();
              if (!name) throw new BadRequestException({ code: 'REQUIRED_NAME', message: 'Item name required.' });
              const uom = uomByCode.get(String(m.baseUomCode || 'PCS').trim().toUpperCase());
              if (!uom) throw new BadRequestException({ code: 'UNKNOWN_UOM_CODE', message: `Unknown UOM "${m.baseUomCode}".` });
              const code = m.itemCode ? m.itemCode.trim().toUpperCase() : null;
              const existing = code
                ? await this.prisma.inventoryItem.findUnique({ where: { workspaceId_itemCode: { workspaceId: job.workspaceId, itemCode: code } } })
                : null;
              if (existing) {
                if (job.duplicatePolicy === 'FAIL') {
                  throw new ConflictException({ code: 'DUPLICATE_ITEM_CODE', message: `Item "${code}" already exists.` });
                }
                if (job.duplicatePolicy === 'SKIP') {
                  skippedCount += 1;
                } else {
                  await this.prisma.inventoryItem.update({
                    where: { id: existing.id },
                    data: { name, normalizedName: name.toLowerCase(), description: m.description ?? existing.description, updatedBy: job.actorId, version: { increment: 1 } },
                  });
                  updatedCount += 1;
                }
              } else {
                await this.entitlements.assertCapacity(job.workspaceId, 'inventory_items_max');
                const cat = m.categorySlug ? catBySlug.get(m.categorySlug.trim().toLowerCase()) : null;
                const created = await this.prisma.$transaction(async (tx) => {
                  const finalCode = code || (await this.config.nextSequenceNumber(job.workspaceId, 'INVENTORY_ITEM', 'ITM', 4, tx));
                  const item = await tx.inventoryItem.create({
                    data: {
                      workspaceId: job.workspaceId,
                      itemCode: finalCode,
                      name,
                      normalizedName: name.toLowerCase(),
                      description: m.description || null,
                      classification: ['STOCKABLE', 'NON_STOCKABLE', 'SERVICE', 'CONSUMABLE', 'ASSET_TYPE'].includes(String(m.classification || '').toUpperCase())
                        ? String(m.classification).toUpperCase()
                        : 'STOCKABLE',
                      trackingMode: ['NONE', 'BATCH', 'SERIAL'].includes(String(m.trackingMode || '').toUpperCase())
                        ? String(m.trackingMode).toUpperCase()
                        : 'NONE',
                      baseUomId: uom.id,
                      categoryId: cat?.id || null,
                      defaultUnitCost: m.defaultUnitCost ? dec(m.defaultUnitCost) : null,
                      defaultSellingPrice: m.defaultSellingPrice ? dec(m.defaultSellingPrice) : null,
                      createdBy: job.actorId,
                    },
                  });
                  if (m.sku) {
                    await tx.itemIdentifier.create({
                      data: {
                        workspaceId: job.workspaceId,
                        itemId: item.id,
                        identifierType: 'SKU',
                        rawValue: m.sku.trim(),
                        normalizedValue: m.sku.trim().toUpperCase(),
                        isPrimary: true,
                        createdBy: job.actorId,
                      },
                    });
                  }
                  return item;
                });
                createdEntityIds.push(created.id);
                createdCount += 1;
              }
            } else if (job.jobType === 'LOCATIONS_IMPORT') {
              const name = String(m.name || '').trim();
              if (!name) throw new BadRequestException({ code: 'REQUIRED_NAME', message: 'Location name required.' });
              const locCode = m.code ? m.code.trim().toUpperCase() : slugifyResourceKey(name, 'LOC').toUpperCase();
              const existing = await this.prisma.resourceLocation.findUnique({ where: { workspaceId_code: { workspaceId: job.workspaceId, code: locCode } } });
              if (existing) {
                if (job.duplicatePolicy === 'SKIP') skippedCount += 1;
                else if (job.duplicatePolicy === 'FAIL') throw new ConflictException({ code: 'DUPLICATE_LOCATION_CODE', message: `Location ${locCode} exists.` });
                else {
                  await this.prisma.resourceLocation.update({ where: { id: existing.id }, data: { name, updatedBy: job.actorId, version: { increment: 1 } } });
                  updatedCount += 1;
                }
              } else {
                await this.entitlements.assertCapacity(job.workspaceId, 'inventory_locations_max');
                const created = await this.prisma.resourceLocation.create({
                  data: {
                    workspaceId: job.workspaceId,
                    code: locCode,
                    name,
                    locationType: ['BRANCH', 'WAREHOUSE', 'ZONE', 'AISLE', 'RACK', 'BIN', 'SITE', 'ROOM', 'COUNTER', 'OTHER'].includes(String(m.locationType || '').toUpperCase())
                      ? String(m.locationType).toUpperCase()
                      : 'WAREHOUSE',
                    isStockHolding: String(m.isStockHolding || 'true').toLowerCase() !== 'false',
                    path: `/${slugifyResourceKey(name, 'loc')}`,
                    depth: 0,
                    createdBy: job.actorId,
                  },
                });
                createdEntityIds.push(created.id);
                createdCount += 1;
              }
            }
          } catch (rowErr: any) {
            failedCount += 1;
            const code = rowErr?.response?.code || rowErr?.code || 'ROW_IMPORT_ERROR';
            const message = rowErr?.response?.message || rowErr?.message || 'Row failed validation.';
            await this.prisma.resourceBulkRowError.create({
              data: {
                workspaceId: job.workspaceId,
                jobId: job.id,
                rowNumber: rowNum,
                errorCode: String(code).slice(0, 60),
                message: String(message).slice(0, 400),
                rawRowJson: JSON.stringify(slice[idx]),
              },
            });
            if (job.rollbackOnFailure) {
              throw new Error(`ROW_FAILURE_TRIGGERED_ROLLBACK:${message}`);
            }
          } finally {
            processedCount += 1;
          }
        }

        await this.prisma.resourceBulkJob.update({
          where: { id: job.id },
          data: {
            processedRows: processedCount,
            createdRows: createdCount,
            updatedRows: updatedCount,
            skippedRows: skippedCount,
            failedRows: failedCount,
            createdEntityIdsJson: JSON.stringify(createdEntityIds),
            lockedUntil: new Date(Date.now() + WORKER_LEASE_MS),
          },
        });
      }

      const finalStatus = failedCount > 0 ? 'COMPLETED_WITH_ERRORS' : 'COMPLETED';
      await this.prisma.resourceBulkJob.update({
        where: { id: job.id },
        data: { status: finalStatus, lockedUntil: null, completedAt: new Date() },
      });
      await this.audit.logEvent({
        userId: job.actorId,
        workspaceId: job.workspaceId,
        action: 'resources.bulk_import.completed',
        resourceType: 'resource_bulk_job',
        resourceId: job.id,
        newValues: { status: finalStatus, createdCount, updatedCount, skippedCount, failedCount },
      });
    } catch (err: any) {
      if (job.rollbackOnFailure && createdEntityIds.length > 0) {
        await this.rollbackCreatedEntities(job.workspaceId, job.jobType, createdEntityIds).catch(() => null);
      }
      const nextStatus =
        err instanceof ForbiddenException || err?.response?.code === 'MODULE_DISABLED'
          ? 'CANCELLED'
          : job.rollbackOnFailure && createdEntityIds.length > 0
            ? 'ROLLED_BACK'
            : 'FAILED';
      await this.prisma.resourceBulkJob.update({
        where: { id: job.id },
        data: {
          status: nextStatus,
          errorMessage: String(err?.message || 'Import aborted').slice(0, 500),
          lockedUntil: null,
          completedAt: new Date(),
          ...(nextStatus === 'ROLLED_BACK' ? { rolledBackAt: new Date(), rolledBackBy: job.actorId } : {}),
        },
      });
    }
  }

  private async rollbackCreatedEntities(workspaceId: string, jobType: string, ids: string[]) {
    if (ids.length === 0) return;
    if (jobType === 'RECORDS_IMPORT') {
      await this.prisma.resourceRecord.deleteMany({ where: { workspaceId, id: { in: ids } } });
    } else if (jobType === 'INVENTORY_ITEMS_IMPORT') {
      // Items that already have stock history are kept: the ledger can never lose its references.
      const used = await this.prisma.$queryRaw<Array<{ id: string }>>`
        SELECT DISTINCT "item_id" AS id FROM "inventory_balances" WHERE "workspace_id" = ${workspaceId} AND "item_id" IN (${Prisma.join(ids)})
        UNION SELECT DISTINCT "item_id" FROM "inventory_transfer_lines" WHERE "workspace_id" = ${workspaceId} AND "item_id" IN (${Prisma.join(ids)})`;
      const keep = new Set(used.map((u) => u.id));
      await this.prisma.inventoryItem.deleteMany({ where: { workspaceId, id: { in: ids.filter((i) => !keep.has(i)) } } });
    } else if (jobType === 'LOCATIONS_IMPORT') {
      const used = await this.prisma.$queryRaw<Array<{ id: string }>>`
        SELECT DISTINCT "location_id" AS id FROM "inventory_balances" WHERE "workspace_id" = ${workspaceId} AND "location_id" IN (${Prisma.join(ids)})
        UNION SELECT "source_location_id" FROM "inventory_transfers" WHERE "workspace_id" = ${workspaceId} AND "source_location_id" IN (${Prisma.join(ids)})
        UNION SELECT "destination_location_id" FROM "inventory_transfers" WHERE "workspace_id" = ${workspaceId} AND "destination_location_id" IN (${Prisma.join(ids)})`;
      const keep = new Set(used.map((u) => u.id));
      await this.prisma.resourceLocation.deleteMany({ where: { workspaceId, id: { in: ids.filter((i) => !keep.has(i)) } } });
    }
  }

  async rollbackJob(actorId: string, workspaceId: string, jobId: string) {
    const job = await this.prisma.resourceBulkJob.findFirst({ where: { id: jobId, workspaceId } });
    if (!job) throw new NotFoundException({ code: 'BULK_JOB_NOT_FOUND', message: 'Import job not found.' });
    const { permission } = this.moduleAndPermForJob(job.jobType);
    await this.authz.assertPermission(actorId, permission, { workspaceId });
    if (job.status === 'ROLLED_BACK') return this.getJob(actorId, workspaceId, jobId);

    const ids = parseJson<string[]>(job.createdEntityIdsJson, []);
    await this.rollbackCreatedEntities(workspaceId, job.jobType, ids);
    await this.prisma.resourceBulkJob.update({
      where: { id: jobId },
      data: { status: 'ROLLED_BACK', rolledBackAt: new Date(), rolledBackBy: actorId },
    });
    await this.audit.logEvent({
      userId: actorId,
      workspaceId,
      action: 'resources.bulk_import.rolled_back',
      resourceType: 'resource_bulk_job',
      resourceId: jobId,
      newValues: { rolledBackEntityCount: ids.length },
    });
    return this.getJob(actorId, workspaceId, jobId);
  }

  async getJob(actorId: string, workspaceId: string, jobId: string) {
    await this.authz.assertAnyPermission(
      actorId,
      [PermissionKey.RECORDS_IMPORT, PermissionKey.INVENTORY_IMPORT, PermissionKey.RECORDS_READ, PermissionKey.INVENTORY_READ],
      { workspaceId },
    );
    const job = await this.prisma.resourceBulkJob.findFirst({
      where: { id: jobId, workspaceId },
      include: { rowErrors: { orderBy: [{ rowNumber: 'asc' }], take: 200 } },
    });
    if (!job) throw new NotFoundException({ code: 'BULK_JOB_NOT_FOUND', message: 'Import job not found.' });
    return {
      ...job,
      mapping: parseJson(job.mappingJson, {}),
      validationSummary: parseJson(job.validationSummaryJson, null),
    };
  }

  async listJobs(actorId: string, workspaceId: string) {
    await this.authz.assertAnyPermission(
      actorId,
      [PermissionKey.RECORDS_IMPORT, PermissionKey.INVENTORY_IMPORT, PermissionKey.RECORDS_READ, PermissionKey.INVENTORY_READ],
      { workspaceId },
    );
    return this.prisma.resourceBulkJob.findMany({
      where: { workspaceId },
      orderBy: [{ createdAt: 'desc' }],
      take: 50,
    });
  }

  // ---------------------------------------------------------------------------
  // Scoped, Formula-Neutralized CSV/XLSX Exports
  // ---------------------------------------------------------------------------

  async exportRecords(
    actorId: string,
    workspaceId: string,
    recordTypeId: string,
    format: 'csv' | 'xlsx' = 'csv',
  ) {
    await this.authz.assertPermission(actorId, PermissionKey.RECORDS_EXPORT, { workspaceId });
    await this.config.assertFeatureActive(workspaceId, 'records', 'resource_bulk_export');

    const [ws, rt, secCtx] = await Promise.all([
      this.prisma.workspace.findUnique({ where: { id: workspaceId }, select: { name: true } }),
      this.prisma.resourceRecordType.findFirst({ where: { id: recordTypeId, workspaceId } }),
      this.authz.getSecurityContext(actorId, workspaceId),
    ]);
    if (!rt) throw new NotFoundException({ code: 'RECORD_TYPE_NOT_FOUND', message: 'Record type not found.' });

    const roleKey = secCtx.role?.key || null;
    const defs = await this.prisma.resourceFieldDefinition.findMany({
      where: { workspaceId, scopeKind: 'RECORD_TYPE', recordTypeId, status: 'ACTIVE', includeInExports: true },
      orderBy: [{ sortOrder: 'asc' }],
    });
    const visibleDefs = defs.filter((d) => {
      if (secCtx.isOwner) return true;
      const roles = parseJson<string[] | null>(d.viewRoleKeys, null);
      return !roles || roles.length === 0 || (roleKey && roles.includes(roleKey));
    });

    const scope = await this.authz.getEffectiveScope(actorId, PermissionKey.RECORDS_READ, { workspaceId });
    const recordsList = await this.prisma.resourceRecord.findMany({
      where: {
        workspaceId,
        recordTypeId,
        status: { notIn: ['ARCHIVED', 'MERGED'] },
        ...(secCtx.isOwner
          ? {}
          : scope === 'ALL'
            ? {}
            : { OR: [{ ownerUserId: actorId }, { createdBy: actorId }] }),
      },
      include: { fieldValues: { include: { fieldDefinition: true } } },
      orderBy: [{ recordNumber: 'asc' }],
      take: 5000,
    });
    const headers: ReportColumnHeader[] = [
      { key: 'recordNumber', label: 'Record #', type: 'string' },
      { key: 'title', label: 'Title', type: 'string' },
      { key: 'status', label: 'Status', type: 'string' },
      { key: 'primaryEmail', label: 'Email', type: 'string' },
      { key: 'primaryPhone', label: 'Phone', type: 'string' },
      { key: 'externalCode', label: 'External Code', type: 'string' },
      ...visibleDefs.map((d) => ({ key: `cf_${d.id}`, label: d.label, type: 'string' as const })),
    ];
    const rows = recordsList.map((item) => {
      const safeVals = this.records.sanitizeFieldValuesForActor(item.fieldValues, secCtx.isOwner, roleKey);
      const valByDef = new Map<string, string>(safeVals.map((fv: any) => [fv.fieldDefinitionId, fv.valueText]));
      const out: Record<string, unknown> = {
        recordNumber: item.recordNumber,
        title: item.title,
        status: item.status,
        primaryEmail: item.primaryEmail || '',
        primaryPhone: item.primaryPhone || '',
        externalCode: item.externalCode || '',
      };
      for (const d of visibleDefs) {
        out[`cf_${d.id}`] = valByDef.get(d.id) || '';
      }
      return out;
    });

    await this.audit.logEvent({
      userId: actorId,
      workspaceId,
      action: 'resources.records.exported',
      resourceType: 'resource_record_type',
      resourceId: recordTypeId,
      newValues: { format, count: rows.length },
    });

    return generateResourceExportBuffer({
      format,
      sheetName: rt.pluralName,
      headers,
      rows,
      workspaceName: ws?.name || 'Workspace',
      reportName: `${rt.pluralName} Directory Export`,
      generatedBy: actorId,
    });
  }

  async exportInventoryItems(actorId: string, workspaceId: string, format: 'csv' | 'xlsx' = 'csv') {
    await this.authz.assertPermission(actorId, PermissionKey.INVENTORY_EXPORT, { workspaceId });
    await this.config.assertFeatureActive(workspaceId, 'inventory', 'resource_bulk_export');

    const [ws, items] = await Promise.all([
      this.prisma.workspace.findUnique({ where: { id: workspaceId }, select: { name: true } }),
      this.prisma.inventoryItem.findMany({
        where: { workspaceId, status: { not: 'ARCHIVED' } },
        include: {
          category: { select: { name: true } },
          baseUom: { select: { code: true } },
          identifiers: { where: { status: 'ACTIVE' } },
        },
        orderBy: [{ itemCode: 'asc' }],
        take: 5000,
      }),
    ]);

    const headers: ReportColumnHeader[] = [
      { key: 'itemCode', label: 'Item Code', type: 'string' },
      { key: 'name', label: 'Name', type: 'string' },
      { key: 'classification', label: 'Classification', type: 'string' },
      { key: 'trackingMode', label: 'Tracking Mode', type: 'string' },
      { key: 'category', label: 'Category', type: 'string' },
      { key: 'baseUom', label: 'Base UOM', type: 'string' },
      { key: 'primarySku', label: 'Primary SKU', type: 'string' },
      { key: 'defaultUnitCost', label: 'Default Unit Cost', type: 'string' },
      { key: 'defaultSellingPrice', label: 'Default Selling Price', type: 'string' },
      { key: 'status', label: 'Status', type: 'string' },
    ];

    const rows = items.map((item) => {
      const sku = item.identifiers.find((i) => i.identifierType === 'SKU' && i.isPrimary) || item.identifiers[0];
      return {
        itemCode: item.itemCode,
        name: item.name,
        classification: item.classification,
        trackingMode: item.trackingMode,
        category: item.category?.name || '',
        baseUom: item.baseUom.code,
        primarySku: sku?.rawValue || '',
        defaultUnitCost: item.defaultUnitCost?.toString() || '',
        defaultSellingPrice: item.defaultSellingPrice?.toString() || '',
        status: item.status,
      };
    });

    await this.audit.logEvent({
      userId: actorId,
      workspaceId,
      action: 'inventory.items.exported',
      resourceType: 'inventory_item',
      resourceId: workspaceId,
      newValues: { format, count: rows.length },
    });

    return generateResourceExportBuffer({
      format,
      sheetName: 'InventoryCatalog',
      headers,
      rows,
      workspaceName: ws?.name || 'Workspace',
      reportName: 'Inventory Master Catalog Export',
      generatedBy: actorId,
    });
  }
}
