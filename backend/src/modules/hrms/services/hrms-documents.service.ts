import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import * as crypto from 'crypto';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../core/database/prisma.service';
import { PlatformStorageService } from '../../integrations/platform-storage.service';
import { OutboxService } from '../../events/services/outbox.service';
import { PermissionKey, PermissionScope } from '../../rbac/constants/permissions.constant';
import {
  computeDocumentExpiryStatus,
  renderDocumentTemplate,
} from '../constants/hrms.constants';
import {
  AcknowledgeDocumentDto,
  CreateEmployeeDocumentDto,
  GenerateDocumentFromTemplateDto,
  UpsertDocumentTemplateDto,
} from '../dto/hrms.dto';
import { HrmsAccessService } from './hrms-access.service';
import { HrmsAuditService } from './hrms-audit.service';

@Injectable()
export class HrmsDocumentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: HrmsAccessService,
    private readonly audit: HrmsAuditService,
    @Optional() private readonly storage?: PlatformStorageService,
    @Optional() private readonly outbox?: OutboxService,
  ) {}

  private async isManagerOf(actorId: string, workspaceId: string, employee: { primaryManagerEmployeeId: string | null; secondaryManagerEmployeeId: string | null; reportingManagerId: string | null }): Promise<boolean> {
    if (employee.reportingManagerId === actorId) return true;
    const actorEmp = await this.prisma.employee.findFirst({
      where: { workspaceId, userId: actorId, deletedAt: null },
      select: { id: true },
    });
    if (!actorEmp) return false;
    return employee.primaryManagerEmployeeId === actorEmp.id || employee.secondaryManagerEmployeeId === actorEmp.id;
  }

  /** Lists workspace or employee documents with strict document-level & confidentiality enforcement. */
  async listDocuments(
    actorId: string,
    workspaceId: string,
    filters?: {
      employeeId?: string;
      category?: string;
      status?: string;
      pendingAcknowledgment?: string;
      expiringWithinDays?: number;
      search?: string;
    },
  ) {
    const { scope, roleKey, isOwner } = await this.access.assertAccess(
      actorId,
      workspaceId,
      PermissionKey.HRMS_DOCUMENTS_VIEW,
      { feature: 'hrms_documents', allowSelfServiceWhenRestricted: true },
    );

    const visibleIds = await this.access.resolveVisibleEmployeeIds(actorId, workspaceId, scope);
    if (visibleIds !== null && visibleIds.length === 0) return [];

    const where: Prisma.HrmsEmployeeDocumentWhereInput = {
      workspaceId,
      deletedAt: null,
      ...(filters?.employeeId ? { employeeId: filters.employeeId } : {}),
      ...(visibleIds !== null ? { employeeId: filters?.employeeId ? (visibleIds.includes(filters.employeeId) ? filters.employeeId : '__none__') : { in: visibleIds } } : {}),
      ...(filters?.category && filters.category !== 'ALL' ? { category: filters.category } : {}),
      ...(filters?.pendingAcknowledgment === 'true'
        ? { requiresAcknowledgment: true, acknowledgedAt: null }
        : {}),
    };

    if (filters?.search?.trim()) {
      const q = filters.search.trim();
      where.OR = [
        { title: { contains: q, mode: 'insensitive' } },
        { documentNumber: { contains: q, mode: 'insensitive' } },
        { employee: { fullName: { contains: q, mode: 'insensitive' } } },
        { employee: { employeeCode: { contains: q, mode: 'insensitive' } } },
      ];
    }

    const rows = await this.prisma.hrmsEmployeeDocument.findMany({
      where,
      include: {
        employee: {
          select: {
            id: true,
            employeeCode: true,
            fullName: true,
            userId: true,
            designation: true,
            primaryManagerEmployeeId: true,
            secondaryManagerEmployeeId: true,
            reportingManagerId: true,
            department: { select: { id: true, name: true } },
          },
        },
        template: { select: { id: true, name: true, category: true } },
        versions: { orderBy: { versionNumber: 'desc' } },
      },
      orderBy: [{ expiryDate: 'asc' }, { updatedAt: 'desc' }],
    });

    const now = new Date();
    const out: any[] = [];
    for (const doc of rows) {
      const isMgr = await this.isManagerOf(actorId, workspaceId, doc.employee);
      const allowed = await this.access.canAccessDocument({
        actorId,
        workspaceId,
        roleKey,
        isOwner,
        document: doc,
        employeeUserId: doc.employee.userId,
        isDirectOrSecondaryManager: isMgr,
      });
      if (!allowed) continue;

      const computedStatus = computeDocumentExpiryStatus(doc.expiryDate, doc.reminderDaysBefore, doc.status, now);
      if (filters?.status && filters.status !== 'ALL' && computedStatus !== filters.status) continue;
      if (filters?.expiringWithinDays && filters.expiringWithinDays > 0) {
        if (!doc.expiryDate) continue;
        const days = Math.ceil((doc.expiryDate.getTime() - now.getTime()) / 86_400_000);
        if (days > filters.expiringWithinDays) continue;
      }

      out.push({
        ...doc,
        computedStatus,
        daysUntilExpiry: doc.expiryDate ? Math.ceil((doc.expiryDate.getTime() - now.getTime()) / 86_400_000) : null,
        downloadUrl: doc.currentAssetId
          ? `/api/v1/workspaces/${workspaceId}/hrms/documents/${doc.id}/download`
          : null,
      });
    }

    return out;
  }

  /** Uploads a categorized employee document (v1) to private storage with expiry & acknowledgment metadata. */
  /**
   * PHX-005: document writes use the same visible-employee decision as reads (resolved from the
   * manage permission's scope). Evaluated before any storage or metadata mutation.
   */
  private async logAuditInTx(tx: Prisma.TransactionClient, input: Parameters<HrmsAuditService['log']>[0]) {
    if (typeof (this.audit as any)?.logInTx === 'function') {
      return (this.audit as any).logInTx(tx, input);
    }
    return this.audit.log(input);
  }

  private async assertConfidentialWriteAllowed(
    actorId: string,
    workspaceId: string,
    isOwner: boolean,
    doc: { isConfidential?: boolean | null; visibility?: string | null },
  ): Promise<void> {
    if (isOwner) return;
    if (doc.isConfidential || doc.visibility === 'CONFIDENTIAL_HR_ONLY') {
      const canConf =
        typeof (this.access as any)?.hasPermission === 'function'
          ? await this.access.hasPermission(actorId, workspaceId, PermissionKey.HRMS_DOCUMENTS_CONFIDENTIAL)
          : false;
      if (!canConf) {
        throw new ForbiddenException({
          code: 'CONFIDENTIAL_DOCUMENT_FORBIDDEN',
          message: 'Confidential HR document permission (hrms.documents.confidential) is required to modify confidential documents.',
        });
      }
    }
  }

  private async acquireDocLock(tx: Prisma.TransactionClient, namespace: string, workspaceId: string, keyId: string): Promise<void> {
    if (typeof tx?.$executeRaw === 'function') {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`${namespace}:${workspaceId}`}), hashtext(${keyId}))`;
    }
  }

  private async assertEmployeeInWriteScope(
    actorId: string,
    workspaceId: string,
    scope: PermissionScope,
    employeeId: string,
  ): Promise<void> {
    const visibleIds = await this.access.resolveVisibleEmployeeIds(actorId, workspaceId, scope);
    if (visibleIds !== null && !visibleIds.includes(employeeId)) {
      throw new ForbiddenException({
        code: 'EMPLOYEE_SCOPE_FORBIDDEN',
        message: 'You cannot manage documents for employees outside your authorized scope.',
      });
    }
  }

  async uploadDocument(
    actorId: string,
    workspaceId: string,
    employeeId: string,
    dto: CreateEmployeeDocumentDto,
    file?: { originalname: string; mimetype: string; size: number; buffer: Buffer },
  ) {
    const { scope, isOwner } = await this.access.assertAccess(actorId, workspaceId, PermissionKey.HRMS_DOCUMENTS_MANAGE, {
      write: true,
      feature: 'hrms_documents',
    });

    const emp = await this.prisma.employee.findFirst({
      where: { id: employeeId, workspaceId, deletedAt: null },
    });
    if (!emp) throw new NotFoundException({ code: 'EMPLOYEE_NOT_FOUND', message: 'Employee not found.' });
    // PHX-005: the target employee must be inside the actor's visible scope before any storage write.
    await this.assertEmployeeInWriteScope(actorId, workspaceId, scope, emp.id);
    const targetVisibility = dto.visibility || (dto.isConfidential ? 'CONFIDENTIAL_HR_ONLY' : 'EMPLOYEE_AND_HR');
    const targetIsConfidential = Boolean(dto.isConfidential || dto.visibility === 'CONFIDENTIAL_HR_ONLY');
    await this.assertConfidentialWriteAllowed(actorId, workspaceId, isOwner, {
      isConfidential: targetIsConfidential,
      visibility: targetVisibility,
    });
    if (dto.templateId && !(await this.prisma.hrmsDocumentTemplate.count({ where: { id: dto.templateId, workspaceId } }))) {
      throw new NotFoundException({ code: 'TEMPLATE_NOT_FOUND', message: 'Document template not found.' });
    }

    const idemKey = dto.idempotencyKey?.trim() || null;
    const checksumSha256 = file?.buffer ? crypto.createHash('sha256').update(file.buffer).digest('hex') : null;

    // Idempotent retry lookup for operations sharing an explicit idempotencyKey
    if (idemKey && typeof (this.prisma as any)?.hrmsAuditLog?.findMany === 'function') {
      const priorLogs = await this.prisma.hrmsAuditLog.findMany({
        where: { workspaceId, employeeId: emp.id, action: 'DOCUMENT_UPLOADED', resourceType: 'hrms_document' },
        orderBy: { createdAt: 'desc' },
        take: 25,
      });
      for (const l of priorLogs) {
        const meta = (l.metadata as Record<string, any> | null) || {};
        if (meta.idempotencyKey === idemKey && l.resourceId) {
          const existingDoc = await this.prisma.hrmsEmployeeDocument.findFirst({
            where: { id: l.resourceId, workspaceId, employeeId: emp.id, deletedAt: null },
            include: { versions: { orderBy: { versionNumber: 'desc' } } },
          });
          if (existingDoc) {
            if (
              existingDoc.title !== dto.title.trim() ||
              existingDoc.category !== dto.category ||
              (checksumSha256 && meta.checksumSha256 && meta.checksumSha256 !== checksumSha256)
            ) {
              throw new ConflictException({
                code: 'IDEMPOTENCY_KEY_CONFLICT',
                message: 'Idempotency key was already used for a different document payload.',
              });
            }
            return {
              ...existingDoc,
              downloadUrl: existingDoc.currentAssetId
                ? `/api/v1/workspaces/${workspaceId}/hrms/documents/${existingDoc.id}/download`
                : null,
            };
          }
        }
      }
    }

    let assetId: string | null = null;
    let fileName = `${dto.title.replace(/[^a-zA-Z0-9._-]+/g, '_')}.txt`;
    let mimeType = 'text/plain';
    let sizeBytes = 0;
    let uploadedAsset: { assetId: string; providerKey?: string | null; storageKey: string; bucketName?: string | null } | null = null;

    if (file?.buffer) {
      if (!this.storage) {
        throw new BadRequestException({ code: 'STORAGE_UNAVAILABLE', message: 'File storage service is unavailable.' });
      }
      const uploaded = await this.storage.uploadFile({
        workspaceId,
        ownerUserId: actorId,
        entityType: 'HRMS_DOCUMENT',
        entityId: employeeId,
        originalFileName: file.originalname || 'document.pdf',
        mimeType: file.mimetype || 'application/octet-stream',
        buffer: file.buffer,
        isPrivate: true,
      });
      assetId = uploaded.assetId;
      uploadedAsset = uploaded;
      fileName = file.originalname || 'document.pdf';
      mimeType = file.mimetype || 'application/octet-stream';
      sizeBytes = file.size || file.buffer.byteLength;
    }

    const expiryDate = dto.expiryDate ? new Date(dto.expiryDate) : null;
    const reminderDays = dto.reminderDaysBefore ?? 30;
    const initialStatus = computeDocumentExpiryStatus(expiryDate, reminderDays, 'ACTIVE');

    const created = await this.prisma.$transaction(async (tx) => {
      if (idemKey) {
        await this.acquireDocLock(tx, 'hrms_doc_up', workspaceId, `${emp.id}:${idemKey}`);
      }
      const doc = await tx.hrmsEmployeeDocument.create({
        data: {
          workspaceId,
          employeeId: emp.id,
          templateId: dto.templateId || null,
          title: dto.title.trim(),
          category: dto.category,
          description: dto.description?.trim() || null,
          documentNumber: dto.documentNumber?.trim() || null,
          issueDate: dto.issueDate ? new Date(dto.issueDate) : new Date(),
          expiryDate,
          reminderDaysBefore: reminderDays,
          currentVersion: 1,
          currentAssetId: assetId,
          visibility: targetVisibility,
          isConfidential: targetIsConfidential,
          requiresAcknowledgment: Boolean(dto.requiresAcknowledgment),
          status: initialStatus,
          tags: dto.tags ? [...new Set(dto.tags.map((t) => t.trim()).filter(Boolean))] : [],
          uploadedById: actorId,
        },
      });

      await tx.hrmsDocumentVersion.create({
        data: {
          workspaceId,
          documentId: doc.id,
          versionNumber: 1,
          assetId,
          fileName,
          mimeType,
          sizeBytes,
          changeNote: dto.changeNote || 'Initial upload',
          uploadedById: actorId,
        },
      });

      await this.logAuditInTx(tx, {
        workspaceId,
        actorId,
        employeeId: emp.id,
        documentId: doc.id,
        category: 'DOCUMENT',
        action: 'DOCUMENT_UPLOADED',
        resourceType: 'hrms_document',
        resourceId: doc.id,
        summary: `Uploaded ${doc.category} document "${doc.title}" (v1) for ${emp.fullName} (${emp.employeeCode})`,
        metadata: {
          category: doc.category,
          isConfidential: doc.isConfidential,
          fileName,
          sizeBytes,
          ...(idemKey ? { idempotencyKey: idemKey, checksumSha256 } : {}),
        },
      });

      return tx.hrmsEmployeeDocument.findUniqueOrThrow({
        where: { id: doc.id },
        include: { versions: { orderBy: { versionNumber: 'desc' } } },
      });
    }).catch(async (err: unknown) => {
      // Metadata was not written: withdraw the stored object so no accessible orphan remains.
      if (uploadedAsset && this.storage) {
        await this.storage
          .deleteObject({
            providerKey: uploadedAsset.providerKey,
            storageKey: uploadedAsset.storageKey,
            bucketName: uploadedAsset.bucketName,
            assetId: uploadedAsset.assetId,
          })
          .catch(() => undefined);
      }
      throw err;
    });

    return {
      ...created,
      downloadUrl: created.currentAssetId
        ? `/api/v1/workspaces/${workspaceId}/hrms/documents/${created.id}/download`
        : null,
    };
  }

  /** Uploads a new version of an existing document, incrementing versionNumber and resetting acknowledgment if required. */
  async uploadNewVersion(
    actorId: string,
    workspaceId: string,
    documentId: string,
    file: { originalname: string; mimetype: string; size: number; buffer: Buffer },
    changeNote?: string,
    expiryDate?: string,
  ) {
    const { scope, isOwner } = await this.access.assertAccess(actorId, workspaceId, PermissionKey.HRMS_DOCUMENTS_MANAGE, {
      write: true,
      feature: 'hrms_documents',
    });

    const doc = await this.prisma.hrmsEmployeeDocument.findFirst({
      where: { id: documentId, workspaceId, deletedAt: null },
      include: { employee: { select: { id: true, fullName: true, employeeCode: true } } },
    });
    if (!doc) throw new NotFoundException({ code: 'DOCUMENT_NOT_FOUND', message: 'Employee document not found.' });
    await this.assertEmployeeInWriteScope(actorId, workspaceId, scope, doc.employeeId);
    await this.assertConfidentialWriteAllowed(actorId, workspaceId, isOwner, doc);
    if (!this.storage) {
      throw new BadRequestException({ code: 'STORAGE_UNAVAILABLE', message: 'File storage service is unavailable.' });
    }

    const uploaded = await this.storage.uploadFile({
      workspaceId,
      ownerUserId: actorId,
      entityType: 'HRMS_DOCUMENT',
      entityId: doc.employeeId,
      originalFileName: file.originalname || 'document.pdf',
      mimeType: file.mimetype || 'application/octet-stream',
      buffer: file.buffer,
      isPrivate: true,
    });

    // The stored file is withdrawn again when its version cannot be recorded; the current version stays as it was
    const withdraw = async (err: unknown): Promise<never> => {
      await this.storage!.deleteObject({
        providerKey: uploaded.providerKey,
        storageKey: uploaded.storageKey,
        bucketName: uploaded.bucketName,
        assetId: uploaded.assetId,
      }).catch(() => undefined);
      throw err;
    };

    const updated = await this.prisma.$transaction(async (tx) => {
      await this.acquireDocLock(tx, 'hrms_doc', workspaceId, doc.id);
      const freshDoc = await tx.hrmsEmployeeDocument.findFirst({
        where: { id: doc.id, workspaceId, deletedAt: null },
      });
      if (!freshDoc) {
        throw new NotFoundException({ code: 'DOCUMENT_NOT_FOUND', message: 'Employee document was concurrently deleted.' });
      }
      const nextVersion = freshDoc.currentVersion + 1;
      const nextExpiry = expiryDate ? new Date(expiryDate) : freshDoc.expiryDate;
      const nextStatus = computeDocumentExpiryStatus(nextExpiry, freshDoc.reminderDaysBefore, 'ACTIVE');

      await tx.hrmsDocumentVersion.create({
        data: {
          workspaceId,
          documentId: doc.id,
          versionNumber: nextVersion,
          assetId: uploaded.assetId,
          fileName: file.originalname || 'document.pdf',
          mimeType: file.mimetype || 'application/octet-stream',
          sizeBytes: file.size || file.buffer.byteLength,
          changeNote: changeNote?.trim() || `Uploaded version ${nextVersion}`,
          uploadedById: actorId,
        },
      });
      const nextDoc = await tx.hrmsEmployeeDocument.update({
        where: { id: doc.id },
        data: {
          currentVersion: nextVersion,
          currentAssetId: uploaded.assetId,
          expiryDate: nextExpiry,
          status: nextStatus,
          ...(freshDoc.requiresAcknowledgment ? { acknowledgedAt: null, acknowledgedByUserId: null, acknowledgmentNote: null } : {}),
        },
        include: { versions: { orderBy: { versionNumber: 'desc' } } },
      });

      await this.logAuditInTx(tx, {
        workspaceId,
        actorId,
        employeeId: doc.employeeId,
        documentId: doc.id,
        category: 'DOCUMENT',
        action: 'DOCUMENT_VERSIONED',
        resourceType: 'hrms_document',
        resourceId: doc.id,
        summary: `Uploaded v${nextVersion} of "${freshDoc.title}" for ${doc.employee.fullName} (${doc.employee.employeeCode})`,
        metadata: { versionNumber: nextVersion, changeNote },
      });

      return nextDoc;
    }).catch(withdraw);

    return {
      ...updated,
      downloadUrl: `/api/v1/workspaces/${workspaceId}/hrms/documents/${updated.id}/download`,
    };
  }

  /** Authorized download of latest or specific document version, with strict permission check & audit log. */
  async downloadDocument(
    actorId: string,
    workspaceId: string,
    documentId: string,
    versionNumber?: number,
    ctx?: { ipAddress?: string; userAgent?: string },
  ) {
    const { scope, roleKey, isOwner } = await this.access.assertAccess(
      actorId,
      workspaceId,
      PermissionKey.HRMS_DOCUMENTS_VIEW,
      { feature: 'hrms_documents', allowSelfServiceWhenRestricted: true },
    );

    const doc = await this.prisma.hrmsEmployeeDocument.findFirst({
      where: { id: documentId, workspaceId, deletedAt: null },
      include: {
        employee: {
          select: {
            id: true,
            userId: true,
            fullName: true,
            employeeCode: true,
            primaryManagerEmployeeId: true,
            secondaryManagerEmployeeId: true,
            reportingManagerId: true,
          },
        },
        versions: { orderBy: { versionNumber: 'desc' } },
      },
    });
    if (!doc) throw new NotFoundException({ code: 'DOCUMENT_NOT_FOUND', message: 'Employee document not found.' });

    const visibleIds = await this.access.resolveVisibleEmployeeIds(actorId, workspaceId, scope);
    if (visibleIds !== null && !visibleIds.includes(doc.employeeId)) {
      throw new ForbiddenException({ code: 'DOCUMENT_SCOPE_FORBIDDEN', message: 'Outside your HR scope.' });
    }

    const isMgr = await this.isManagerOf(actorId, workspaceId, doc.employee);
    const allowed = await this.access.canAccessDocument({
      actorId,
      workspaceId,
      roleKey,
      isOwner,
      document: doc,
      employeeUserId: doc.employee.userId,
      isDirectOrSecondaryManager: isMgr,
    });
    if (!allowed) {
      throw new ForbiddenException({
        code: 'DOCUMENT_ACCESS_DENIED',
        message: 'You do not have permission to access this employee document.',
      });
    }

    const targetVersion = versionNumber
      ? doc.versions.find((v) => v.versionNumber === versionNumber)
      : doc.versions[0];

    let buffer: Buffer;
    let fileName = targetVersion?.fileName || `${doc.title}.txt`;
    let mimeType = targetVersion?.mimeType || 'application/octet-stream';

    if (targetVersion?.assetId && this.storage) {
      const asset = await this.storage.getAssetById(targetVersion.assetId);
      this.storage.assertWorkspaceIsolation(asset.workspaceId, workspaceId);
      buffer = await this.storage.downloadObject({
        providerKey: asset.providerKey,
        storageKey: asset.storageKey,
        bucketName: asset.bucketName,
      });
      fileName = asset.originalFileName || fileName;
      mimeType = asset.mimeType || mimeType;
    } else if (doc.generatedContent) {
      buffer = Buffer.from(doc.generatedContent, 'utf8');
      fileName = `${doc.title.replace(/[^a-zA-Z0-9._-]+/g, '_')}.txt`;
      mimeType = 'text/plain; charset=utf-8';
    } else {
      throw new NotFoundException({ code: 'DOCUMENT_FILE_MISSING', message: 'No downloadable file attached to this document.' });
    }

    await this.audit.log({
      workspaceId,
      actorId,
      employeeId: doc.employeeId,
      documentId: doc.id,
      category: 'DOCUMENT',
      action: 'DOCUMENT_DOWNLOADED',
      resourceType: 'hrms_document',
      resourceId: doc.id,
      summary: `Downloaded "${doc.title}" (v${targetVersion?.versionNumber || doc.currentVersion}) for ${doc.employee.fullName}`,
      metadata: { versionNumber: targetVersion?.versionNumber || doc.currentVersion, isConfidential: doc.isConfidential },
      ipAddress: ctx?.ipAddress,
      userAgent: ctx?.userAgent,
    });

    return { buffer, fileName, mimeType };
  }

  /** Employee (or authorized HR acting on behalf) acknowledges a document requiring acknowledgment. */
  async acknowledgeDocument(
    actorId: string,
    workspaceId: string,
    documentId: string,
    dto: AcknowledgeDocumentDto = {},
  ) {
    const { isOwner } = await this.access.assertAccess(actorId, workspaceId, PermissionKey.HRMS_DOCUMENTS_VIEW, {
      write: true,
      feature: 'hrms_documents',
      allowSelfServiceWhenRestricted: true,
    });

    const doc = await this.prisma.hrmsEmployeeDocument.findFirst({
      where: { id: documentId, workspaceId, deletedAt: null },
      include: { employee: { select: { id: true, userId: true, fullName: true, employeeCode: true } } },
    });
    if (!doc) throw new NotFoundException({ code: 'DOCUMENT_NOT_FOUND', message: 'Document not found.' });

    const isSelf = Boolean(doc.employee.userId && doc.employee.userId === actorId);
    if (!isSelf) {
      const { scope, isOwner: mgrOwner } = await this.access.assertAccess(actorId, workspaceId, PermissionKey.HRMS_DOCUMENTS_MANAGE, {
        write: true,
        feature: 'hrms_documents',
      });
      await this.assertEmployeeInWriteScope(actorId, workspaceId, scope, doc.employeeId);
      await this.assertConfidentialWriteAllowed(actorId, workspaceId, mgrOwner, doc);
    } else if (!isOwner && (doc.isConfidential || doc.visibility === 'CONFIDENTIAL_HR_ONLY' || doc.visibility === 'ALL_HR')) {
      throw new ForbiddenException({
        code: 'CONFIDENTIAL_DOCUMENT_FORBIDDEN',
        message: 'You do not have permission to access this employee document.',
      });
    }

    const updated = await this.prisma.hrmsEmployeeDocument.update({
      where: { id: doc.id },
      data: {
        acknowledgedAt: new Date(),
        acknowledgedByUserId: actorId,
        acknowledgmentNote: dto.note?.trim() || null,
      },
    });

    await this.audit.log({
      workspaceId,
      actorId,
      employeeId: doc.employeeId,
      documentId: doc.id,
      category: 'DOCUMENT',
      action: 'DOCUMENT_ACKNOWLEDGED',
      resourceType: 'hrms_document',
      resourceId: doc.id,
      summary: `Acknowledged document "${doc.title}" for ${doc.employee.fullName} (${doc.employee.employeeCode})`,
      metadata: { note: dto.note || null, isSelf },
    });

    return updated;
  }

  async deleteDocument(actorId: string, workspaceId: string, documentId: string) {
    const { scope, isOwner } = await this.access.assertAccess(actorId, workspaceId, PermissionKey.HRMS_DOCUMENTS_MANAGE, {
      write: true,
      feature: 'hrms_documents',
    });
    const doc = await this.prisma.hrmsEmployeeDocument.findFirst({
      where: { id: documentId, workspaceId, deletedAt: null },
      include: { employee: { select: { fullName: true, employeeCode: true } } },
    });
    if (!doc) throw new NotFoundException({ code: 'DOCUMENT_NOT_FOUND', message: 'Document not found.' });
    await this.assertEmployeeInWriteScope(actorId, workspaceId, scope, doc.employeeId);
    await this.assertConfidentialWriteAllowed(actorId, workspaceId, isOwner, doc);

    await this.prisma.$transaction(async (tx) => {
      await this.acquireDocLock(tx, 'hrms_doc', workspaceId, doc.id);
      const claimed = await tx.hrmsEmployeeDocument.updateMany({
        where: { id: doc.id, workspaceId, deletedAt: null },
        data: { deletedAt: new Date(), status: 'ARCHIVED' },
      });
      if (claimed.count !== 1) {
        throw new NotFoundException({ code: 'DOCUMENT_NOT_FOUND', message: 'Document not found.' });
      }
      await this.logAuditInTx(tx, {
        workspaceId,
        actorId,
        employeeId: doc.employeeId,
        documentId: doc.id,
        category: 'DOCUMENT',
        action: 'DOCUMENT_DELETED',
        resourceType: 'hrms_document',
        resourceId: doc.id,
        summary: `Archived/deleted document "${doc.title}" for ${doc.employee.fullName} (${doc.employee.employeeCode})`,
      });
    });

    return { success: true };
  }

  /** Sends expiry reminders for documents expiring within their reminder window and records lastReminderSentAt. */
  async sendExpiryReminders(actorId: string, workspaceId: string) {
    const { scope } = await this.access.assertAccess(actorId, workspaceId, PermissionKey.HRMS_DOCUMENTS_MANAGE, {
      write: true,
      feature: 'hrms_documents',
    });
    const visibleIds = await this.access.resolveVisibleEmployeeIds(actorId, workspaceId, scope);

    const now = new Date();
    const docs = await this.prisma.hrmsEmployeeDocument.findMany({
      where: {
        workspaceId,
        deletedAt: null,
        status: { notIn: ['ARCHIVED', 'SUPERSEDED'] },
        expiryDate: { not: null },
        ...(visibleIds !== null ? { employeeId: { in: visibleIds } } : {}),
      },
      include: {
        employee: { select: { id: true, userId: true, fullName: true, employeeCode: true } },
      },
    });

    const alerted: string[] = [];
    for (const doc of docs) {
      if (!doc.expiryDate) continue;
      const daysLeft = Math.ceil((doc.expiryDate.getTime() - now.getTime()) / 86_400_000);
      if (daysLeft > doc.reminderDaysBefore) continue;
      const newStatus = daysLeft < 0 ? 'EXPIRED' : 'EXPIRING_SOON';
      await this.prisma.hrmsEmployeeDocument.update({
        where: { id: doc.id },
        data: { status: newStatus, lastReminderSentAt: now },
      });
      alerted.push(doc.id);
      if (doc.employee.userId) {
        await this.outbox
          ?.recordEvent({
            eventType: 'hrms.document.expiring',
            workspaceId,
            actorId,
            resourceType: 'hrms_document',
            resourceId: doc.id,
            resourceVersion: doc.currentVersion,
            data: {
              targetUserId: doc.employee.userId,
              documentTitle: doc.title,
              category: doc.category,
              daysLeft,
              expiryDate: doc.expiryDate.toISOString(),
            },
          })
          ?.catch(() => null);
      }
    }

    return { remindersProcessed: alerted.length, documentIds: alerted };
  }

  // --- Document Templates ---

  async listTemplates(actorId: string, workspaceId: string) {
    await this.access.assertAccess(actorId, workspaceId, PermissionKey.HRMS_DOCUMENTS_VIEW, {
      feature: 'hrms_documents',
      allowSelfServiceWhenRestricted: true,
    });
    return this.prisma.hrmsDocumentTemplate.findMany({
      where: { workspaceId, deletedAt: null },
      orderBy: [{ category: 'asc' }, { name: 'asc' }],
    });
  }

  async saveTemplate(actorId: string, workspaceId: string, dto: UpsertDocumentTemplateDto, id?: string) {
    await this.access.assertAccess(actorId, workspaceId, PermissionKey.HRMS_DOCUMENTS_MANAGE, {
      write: true,
      feature: 'hrms_documents',
    });
    if (id) {
      const existing = await this.prisma.hrmsDocumentTemplate.findFirst({ where: { id, workspaceId, deletedAt: null } });
      if (!existing) throw new NotFoundException({ code: 'TEMPLATE_NOT_FOUND', message: 'Document template not found.' });
      return this.prisma.hrmsDocumentTemplate.update({
        where: { id },
        data: {
          name: dto.name.trim(),
          code: dto.code?.trim() || existing.code,
          category: dto.category,
          description: dto.description?.trim() || null,
          bodyTemplate: dto.bodyTemplate,
          requiresAcknowledgment: dto.requiresAcknowledgment ?? existing.requiresAcknowledgment,
          defaultExpiryDays: dto.defaultExpiryDays !== undefined ? dto.defaultExpiryDays : existing.defaultExpiryDays,
          isConfidential: dto.isConfidential ?? existing.isConfidential,
          status: dto.status || existing.status,
          version: { increment: 1 },
        },
      });
    }
    return this.prisma.hrmsDocumentTemplate.create({
      data: {
        workspaceId,
        name: dto.name.trim(),
        code: dto.code?.trim() || null,
        category: dto.category,
        description: dto.description?.trim() || null,
        bodyTemplate: dto.bodyTemplate,
        requiresAcknowledgment: Boolean(dto.requiresAcknowledgment),
        defaultExpiryDays: dto.defaultExpiryDays ?? null,
        isConfidential: Boolean(dto.isConfidential),
        status: dto.status || 'ACTIVE',
        createdById: actorId,
      },
    });
  }

  async deleteTemplate(actorId: string, workspaceId: string, id: string) {
    await this.access.assertAccess(actorId, workspaceId, PermissionKey.HRMS_DOCUMENTS_MANAGE, {
      write: true,
      feature: 'hrms_documents',
    });
    const existing = await this.prisma.hrmsDocumentTemplate.findFirst({ where: { id, workspaceId, deletedAt: null } });
    if (!existing) throw new NotFoundException({ code: 'TEMPLATE_NOT_FOUND', message: 'Document template not found.' });
    await this.prisma.hrmsDocumentTemplate.update({ where: { id }, data: { deletedAt: new Date(), status: 'ARCHIVED' } });
    return { success: true };
  }

  /** Generates a real persisted employee document from a template, interpolating employee & workspace fields. */
  async generateFromTemplate(
    actorId: string,
    workspaceId: string,
    employeeId: string,
    dto: GenerateDocumentFromTemplateDto,
  ) {
    const { scope, isOwner } = await this.access.assertAccess(actorId, workspaceId, PermissionKey.HRMS_DOCUMENTS_MANAGE, {
      write: true,
      feature: 'hrms_documents',
    });

    const [template, emp, workspace] = await Promise.all([
      this.prisma.hrmsDocumentTemplate.findFirst({ where: { id: dto.templateId, workspaceId, deletedAt: null } }),
      this.prisma.employee.findFirst({
        where: { id: employeeId, workspaceId, deletedAt: null },
        include: {
          department: { select: { name: true } },
          branch: { select: { name: true, city: true } },
          legalEntity: { select: { name: true } },
          jobGrade: { select: { name: true, code: true } },
          primaryManagerEmployee: { select: { fullName: true } },
        },
      }),
      this.prisma.workspace.findUnique({ where: { id: workspaceId }, select: { name: true } }),
    ]);

    if (!template) throw new NotFoundException({ code: 'TEMPLATE_NOT_FOUND', message: 'Template not found.' });
    if (!emp) throw new NotFoundException({ code: 'EMPLOYEE_NOT_FOUND', message: 'Employee not found.' });
    await this.assertEmployeeInWriteScope(actorId, workspaceId, scope, emp.id);
    await this.assertConfidentialWriteAllowed(actorId, workspaceId, isOwner, {
      isConfidential: template.isConfidential,
      visibility: template.isConfidential ? 'CONFIDENTIAL_HR_ONLY' : 'EMPLOYEE_AND_HR',
    });

    const issueDate = dto.issueDate ? new Date(dto.issueDate) : new Date();
    const expiryDate = dto.expiryDate
      ? new Date(dto.expiryDate)
      : template.defaultExpiryDays
        ? new Date(issueDate.getTime() + template.defaultExpiryDays * 86_400_000)
        : null;

    const rendered = renderDocumentTemplate(template.bodyTemplate, {
      'workspace.name': workspace?.name || '',
      'employee.fullName': emp.fullName,
      'employee.employeeCode': emp.employeeCode,
      'employee.email': emp.workEmail || emp.email || '',
      'employee.designation': emp.designation || '',
      'employee.department': emp.department?.name || '',
      'employee.branch': emp.branch?.name || '',
      'employee.legalEntity': emp.legalEntity?.name || workspace?.name || '',
      'employee.jobGrade': emp.jobGrade?.name || '',
      'employee.manager': emp.primaryManagerEmployee?.fullName || '',
      'employee.joiningDate': emp.joiningDate ? emp.joiningDate.toISOString().slice(0, 10) : '',
      'employee.employmentType': emp.employmentType,
      'document.issueDate': issueDate.toISOString().slice(0, 10),
      ...(dto.extraVariables || {}),
    });

    const title = dto.title?.trim() || `${template.name} — ${emp.fullName}`;
    const doc = await this.prisma.$transaction(async (tx) => {
      const created = await tx.hrmsEmployeeDocument.create({
        data: {
          workspaceId,
          employeeId: emp.id,
          templateId: template.id,
          title,
          category: template.category,
          issueDate,
          expiryDate,
          generatedContent: rendered,
          visibility: template.isConfidential ? 'CONFIDENTIAL_HR_ONLY' : 'EMPLOYEE_AND_HR',
          isConfidential: template.isConfidential,
          requiresAcknowledgment: template.requiresAcknowledgment,
          status: computeDocumentExpiryStatus(expiryDate, 30, 'ACTIVE'),
          uploadedById: actorId,
        },
      });
      await tx.hrmsDocumentVersion.create({
        data: {
          workspaceId,
          documentId: created.id,
          versionNumber: 1,
          fileName: `${title.replace(/[^a-zA-Z0-9._-]+/g, '_')}.txt`,
          mimeType: 'text/plain',
          sizeBytes: Buffer.byteLength(rendered, 'utf8'),
          changeNote: `Generated from template "${template.name}" v${template.version}`,
          uploadedById: actorId,
        },
      });
      await this.logAuditInTx(tx, {
        workspaceId,
        actorId,
        employeeId: emp.id,
        documentId: created.id,
        category: 'DOCUMENT',
        action: 'DOCUMENT_UPLOADED',
        resourceType: 'hrms_document',
        resourceId: created.id,
        summary: `Generated "${created.title}" from template "${template.name}" for ${emp.fullName} (${emp.employeeCode})`,
      });
      return tx.hrmsEmployeeDocument.findUniqueOrThrow({
        where: { id: created.id },
        include: { versions: true },
      });
    });

    return {
      ...doc,
      downloadUrl: `/api/v1/workspaces/${workspaceId}/hrms/documents/${doc.id}/download`,
    };
  }
}
