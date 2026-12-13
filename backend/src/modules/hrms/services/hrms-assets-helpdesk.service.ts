import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../core/database/prisma.service';
import { SecretBoxService } from '../../auth/services/secret-box.service';
import { PlatformStorageService } from '../../integrations/platform-storage.service';
import { NotificationEngineService } from '../../notifications/services/notification-engine.service';
import { PermissionKey, PermissionScope } from '../../rbac/constants/permissions.constant';
import { TenantSecurityService } from '../../rbac/services/tenant-security.service';
import {
  AssignOrTransferAssetDto,
  CreateGrievanceDto,
  CreateHelpdeskTicketDto,
  ReplyHelpdeskTicketDto,
  ReturnAssetDto,
  UpdateGrievanceDto,
  UpsertAssetDto,
} from '../dto/hrms-lifecycle.dto';
import { HrmsAccessService } from './hrms-access.service';
import { HrmsAuditService } from './hrms-audit.service';
import { UploadedFileLike } from './hrms-recruitment.service';

@Injectable()
export class HrmsAssetsHelpdeskService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: HrmsAccessService,
    private readonly audit: HrmsAuditService,
    private readonly secretBox: SecretBoxService,
    @Optional() private readonly storage?: PlatformStorageService,
    @Optional() private readonly notifications?: NotificationEngineService,
    @Optional() private readonly tenantSecurity?: TenantSecurityService,
  ) {}

  private sealGrievance(workspaceId: string, id: string, field: string, plain: string): string {
    return this.secretBox.seal(plain, `hrms:${workspaceId}:grievance:${id}:${field}`);
  }

  private openGrievance(workspaceId: string, id: string, field: string, cipher?: string | null): string | null {
    if (!cipher) return null;
    try {
      return this.secretBox.open(cipher, `hrms:${workspaceId}:grievance:${id}:${field}`);
    } catch {
      return null;
    }
  }

  // ============================================================================
  // Company Assets Inventory, Assignment, Transfer & Return
  // ============================================================================

  async listAssets(actorId: string, workspaceId: string, filters?: { status?: string; category?: string; mineOnly?: string }) {
    const { scope } = await this.access.assertAccess(actorId, workspaceId, PermissionKey.HRMS_ASSETS_VIEW, {
      feature: 'hrms_assets',
      allowSelfServiceWhenRestricted: true,
    });
    const actorEmp = await this.access.resolveActorEmployee(actorId, workspaceId);
    const visibleIds = await this.access.resolveVisibleEmployeeIds(actorId, workspaceId, scope);

    const mineOnly = filters?.mineOnly === 'true' || scope === 'OWN';
    return this.prisma.hrmsAsset.findMany({
      where: {
        workspaceId,
        ...(filters?.status && filters.status !== 'ALL' ? { status: filters.status } : {}),
        ...(filters?.category && filters.category !== 'ALL' ? { category: filters.category } : {}),
        ...(mineOnly
          ? { currentEmployeeId: actorEmp?.id || '__none__' }
          : visibleIds !== null
            ? { currentEmployeeId: { in: visibleIds } }
            : {}),
      },
      include: {
        currentEmployee: { select: { id: true, employeeCode: true, fullName: true, designation: true } },
        assignments: {
          orderBy: { assignedAt: 'desc' },
          take: 5,
          include: { employee: { select: { id: true, employeeCode: true, fullName: true } } },
        },
      },
      orderBy: [{ status: 'asc' }, { assetTag: 'asc' }],
    });
  }

  async upsertAsset(actorId: string, workspaceId: string, dto: UpsertAssetDto) {
    await this.access.assertAccess(actorId, workspaceId, PermissionKey.HRMS_ASSETS_MANAGE, {
      write: true,
      feature: 'hrms_assets',
    });
    const assetTag = dto.assetTag.trim().toUpperCase();
    const data = {
      name: dto.name.trim(),
      category: (dto.category || 'LAPTOP').toUpperCase(),
      brand: dto.brand?.trim() || null,
      model: dto.model?.trim() || null,
      serialNumber: dto.serialNumber?.trim() || null,
      purchaseDate: dto.purchaseDate ? new Date(dto.purchaseDate) : null,
      warrantyExpiry: dto.warrantyExpiry ? new Date(dto.warrantyExpiry) : null,
      valueAmount: dto.valueAmount !== undefined ? new Prisma.Decimal(dto.valueAmount) : null,
      currency: (dto.currency || 'INR').toUpperCase(),
      condition: (dto.condition || 'GOOD').toUpperCase(),
      branchId: dto.branchId || null,
      notes: dto.notes?.trim() || null,
    };

    if (this.tenantSecurity) {
      await this.tenantSecurity.assertEntitiesBelongToWorkspace(workspaceId, [
        { model: 'hrmsBranch', ids: [dto.branchId], field: 'branchId' },
      ]);
    } else if (dto.branchId && typeof (this.prisma as any).hrmsBranch?.findFirst === 'function') {
      const branch = await (this.prisma as any).hrmsBranch.findFirst({ where: { id: dto.branchId, workspaceId }, select: { id: true } });
      if (!branch) throw new BadRequestException({ code: 'INVALID_WORKSPACE_REFERENCE', message: 'Invalid branchId for this workspace.' });
    }

    const row = dto.id
      ? this.tenantSecurity
        ? await this.tenantSecurity.atomicUpdateInWorkspace<any>('hrmsAsset', dto.id, workspaceId, data, {
            resourceLabel: 'Asset',
            code: 'ASSET_NOT_FOUND',
          })
        : await (async () => {
            const existing = await this.prisma.hrmsAsset.findFirst({ where: { id: dto.id, workspaceId } });
            if (!existing) throw new NotFoundException({ code: 'ASSET_NOT_FOUND', message: 'Asset not found in this workspace.' });
            return this.prisma.hrmsAsset.update({ where: { id: existing.id }, data });
          })()
      : await this.prisma.hrmsAsset.upsert({
          where: { workspaceId_assetTag: { workspaceId, assetTag } },
          create: { workspaceId, assetTag, status: 'AVAILABLE', ...data },
          update: data,
        });

    await this.audit.log({
      workspaceId,
      actorId,
      category: 'ASSET',
      action: 'ASSET_SAVED',
      resourceType: 'HrmsAsset',
      resourceId: row.id,
      summary: `Saved asset ${row.assetTag} (${row.name})`,
    });
    return row;
  }

  async assignOrTransferAsset(actorId: string, workspaceId: string, assetId: string, dto: AssignOrTransferAssetDto) {
    const auth = await this.access.assertAccess(actorId, workspaceId, PermissionKey.HRMS_ASSETS_MANAGE, {
      write: true,
      feature: 'hrms_assets',
    });
    const [asset, targetEmp] = await Promise.all([
      this.prisma.hrmsAsset.findFirst({ where: { id: assetId, workspaceId } }),
      this.prisma.employee.findFirst({ where: { id: dto.employeeId, workspaceId, deletedAt: null } }),
    ]);
    if (!asset) throw new NotFoundException({ code: 'ASSET_NOT_FOUND', message: 'Asset not found.' });
    if (!targetEmp) throw new NotFoundException({ code: 'EMPLOYEE_NOT_FOUND', message: 'Target employee not found.' });
    if (!auth.isOwner && auth.scope !== PermissionScope.ALL) {
      const visible = await this.access.resolveVisibleEmployeeIds(actorId, workspaceId, auth.scope);
      if (visible !== null && !visible.includes(targetEmp.id)) {
        throw new ForbiddenException({
          code: 'ASSET_SCOPE_DENIED',
          message: 'You cannot assign assets to employees outside your authorized scope.',
        });
      }
    }
    if (asset.status === 'RETIRED' || asset.status === 'LOST') {
      throw new ConflictException({ code: 'ASSET_UNAVAILABLE', message: `Cannot assign asset in status ${asset.status}.` });
    }

    const isTransfer = Boolean(asset.currentEmployeeId && asset.currentEmployeeId !== targetEmp.id);
    const cond = (dto.condition || asset.condition || 'GOOD').toUpperCase();

    const result = await this.prisma.$transaction(async (tx) => {
      if (isTransfer && asset.currentEmployeeId) {
        await tx.hrmsAssetAssignment.updateMany({
          where: { workspaceId, assetId: asset.id, employeeId: asset.currentEmployeeId, returnedAt: null },
          data: { returnedAt: new Date(), returnedCondition: cond, receivedById: actorId },
        });
      }
      const assignment = await tx.hrmsAssetAssignment.create({
        data: {
          workspaceId,
          assetId: asset.id,
          employeeId: targetEmp.id,
          actionType: isTransfer ? 'TRANSFERRED' : 'ASSIGNED',
          expectedReturnDate: dto.expectedReturnDate ? new Date(dto.expectedReturnDate) : null,
          assignedCondition: cond,
          damageNotes: dto.notes?.trim() || null,
          assignedById: actorId,
        },
      });
      const assetUpdate = await tx.hrmsAsset.updateMany({
        where: { id: asset.id, workspaceId },
        data: {
          status: 'ASSIGNED',
          currentEmployeeId: targetEmp.id,
          condition: cond,
        },
      });
      if (assetUpdate.count === 0) throw new NotFoundException({ code: 'ASSET_NOT_FOUND', message: 'Asset not found.' });
      const updatedAsset = await tx.hrmsAsset.findFirstOrThrow({ where: { id: asset.id, workspaceId } });
      return { asset: updatedAsset, assignment };
    });

    await this.audit.log({
      workspaceId,
      actorId,
      employeeId: targetEmp.id,
      category: 'ASSET',
      action: isTransfer ? 'ASSET_TRANSFERRED' : 'ASSET_ASSIGNED',
      resourceType: 'HrmsAsset',
      resourceId: asset.id,
      summary: `${isTransfer ? 'Transferred' : 'Assigned'} asset ${asset.assetTag} to ${targetEmp.fullName}`,
    });
    return result;
  }

  async returnAsset(actorId: string, workspaceId: string, assetId: string, dto: ReturnAssetDto) {
    await this.access.assertAccess(actorId, workspaceId, PermissionKey.HRMS_ASSETS_MANAGE, {
      write: true,
      feature: 'hrms_assets',
    });
    const asset = await this.prisma.hrmsAsset.findFirst({ where: { id: assetId, workspaceId } });
    if (!asset) throw new NotFoundException({ code: 'ASSET_NOT_FOUND', message: 'Asset not found.' });
    const prevEmpId = asset.currentEmployeeId;
    const cond = dto.returnedCondition.toUpperCase();

    const updated = await this.prisma.$transaction(async (tx) => {
      if (prevEmpId) {
        await tx.hrmsAssetAssignment.updateMany({
          where: { workspaceId, assetId: asset.id, employeeId: prevEmpId, returnedAt: null },
          data: {
            returnedAt: new Date(),
            returnedCondition: cond,
            damageNotes: dto.damageNotes?.trim() || null,
            receivedById: actorId,
          },
        });
        await tx.hrmsAssetAssignment.create({
          data: {
            workspaceId,
            assetId: asset.id,
            employeeId: prevEmpId,
            actionType: 'RETURNED',
            returnedAt: new Date(),
            assignedCondition: asset.condition,
            returnedCondition: cond,
            damageNotes: dto.damageNotes?.trim() || null,
            assignedById: actorId,
            receivedById: actorId,
          },
        });
      }
      // Sync any pending offboarding clearance item linked to this asset
      await tx.hrmsOffboardingClearanceItem.updateMany({
        where: { workspaceId, linkedAssetId: asset.id, status: 'PENDING' },
        data: {
          status: cond === 'DAMAGED' ? 'ISSUE_FLAGGED' : 'CLEARED',
          clearedById: actorId,
          clearedAt: new Date(),
          notes: dto.damageNotes || `Asset returned in ${cond} condition`,
        },
      });
      const assetUpdate = await tx.hrmsAsset.updateMany({
        where: { id: asset.id, workspaceId },
        data: {
          status: cond === 'DAMAGED' ? 'IN_MAINTENANCE' : 'AVAILABLE',
          currentEmployeeId: null,
          condition: cond,
        },
      });
      if (assetUpdate.count === 0) throw new NotFoundException({ code: 'ASSET_NOT_FOUND', message: 'Asset not found.' });
      return tx.hrmsAsset.findFirstOrThrow({ where: { id: asset.id, workspaceId } });
    });

    await this.audit.log({
      workspaceId,
      actorId,
      employeeId: prevEmpId,
      category: 'ASSET',
      action: 'ASSET_RETURNED',
      resourceType: 'HrmsAsset',
      resourceId: asset.id,
      summary: `Asset ${asset.assetTag} returned in ${cond} condition`,
    });
    return updated;
  }

  async acknowledgeAssetAssignment(actorId: string, workspaceId: string, assignmentId: string) {
    await this.access.assertAccess(actorId, workspaceId, PermissionKey.HRMS_ASSETS_VIEW, {
      write: true,
      feature: 'hrms_assets',
      allowSelfServiceWhenRestricted: true,
    });
    const actorEmp = await this.access.resolveActorEmployee(actorId, workspaceId);
    const row = await this.prisma.hrmsAssetAssignment.findFirst({ where: { id: assignmentId, workspaceId } });
    if (!row) throw new NotFoundException({ code: 'ASSIGNMENT_NOT_FOUND', message: 'Asset assignment not found.' });
    if (!actorEmp || row.employeeId !== actorEmp.id) {
      throw new ForbiddenException({ code: 'ASSET_ACK_FORBIDDEN', message: 'You can only acknowledge your own asset assignment.' });
    }
    if (this.tenantSecurity) {
      return this.tenantSecurity.atomicUpdateInWorkspace<any>(
        'hrmsAssetAssignment',
        row.id,
        workspaceId,
        { acknowledgedAt: new Date() },
        { resourceLabel: 'Asset assignment', code: 'ASSIGNMENT_NOT_FOUND' },
      );
    }
    const updated = await this.prisma.hrmsAssetAssignment.updateMany({
      where: { id: row.id, workspaceId },
      data: { acknowledgedAt: new Date() },
    });
    if (updated.count === 0) throw new NotFoundException({ code: 'ASSIGNMENT_NOT_FOUND', message: 'Asset assignment not found.' });
    return this.prisma.hrmsAssetAssignment.findFirstOrThrow({ where: { id: row.id, workspaceId } });
  }

  // ============================================================================
  // Employee Service Requests & HR Helpdesk Tickets
  // ============================================================================

  async listTickets(actorId: string, workspaceId: string, filters?: { status?: string; mineOnly?: string }) {
    const auth = await this.access.assertAnyAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_HELPDESK_SUBMIT, PermissionKey.HRMS_HELPDESK_MANAGE],
      { feature: 'hrms_helpdesk', allowSelfServiceWhenRestricted: true },
    );
    const canManage = auth.isOwner || (await this.access.hasPermission(actorId, workspaceId, PermissionKey.HRMS_HELPDESK_MANAGE));
    const actorEmp = await this.access.resolveActorEmployee(actorId, workspaceId);
    const mineOnly = !canManage || filters?.mineOnly === 'true';

    const rows = await this.prisma.hrmsHelpdeskTicket.findMany({
      where: {
        workspaceId,
        ...(filters?.status && filters.status !== 'ALL' ? { status: filters.status } : {}),
        ...(mineOnly ? { employeeId: actorEmp?.id || '__none__' } : {}),
      },
      include: { employee: { select: { id: true, employeeCode: true, fullName: true, designation: true } } },
      orderBy: [{ status: 'asc' }, { updatedAt: 'desc' }],
    });

    return rows.map((t) => {
      const msgs = Array.isArray(t.messagesJson) ? (t.messagesJson as any[]) : [];
      return {
        ...t,
        messagesJson: canManage ? msgs : msgs.filter((m) => !m.isInternalNote),
      };
    });
  }

  async createTicket(actorId: string, workspaceId: string, dto: CreateHelpdeskTicketDto) {
    const auth = await this.access.assertAnyAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_HELPDESK_SUBMIT, PermissionKey.HRMS_HELPDESK_MANAGE],
      { write: true, feature: 'hrms_helpdesk', allowSelfServiceWhenRestricted: true },
    );
    const canManage = auth.isOwner || (await this.access.hasPermission(actorId, workspaceId, PermissionKey.HRMS_HELPDESK_MANAGE));
    const actorEmp = await this.access.resolveActorEmployee(actorId, workspaceId);
    if (!canManage && dto.employeeId && dto.employeeId !== actorEmp?.id) {
      throw new ForbiddenException({
        code: 'TICKET_IMPERSONATION_DENIED',
        message: 'You cannot file an HR helpdesk ticket on behalf of another employee.',
      });
    }
    const employeeId = canManage ? (dto.employeeId || actorEmp?.id) : actorEmp?.id;
    if (!employeeId) throw new BadRequestException({ code: 'EMPLOYEE_REQUIRED', message: 'Linked employee record required to submit a ticket.' });
    if (this.tenantSecurity) {
      await this.tenantSecurity.assertEntitiesBelongToWorkspace(workspaceId, [
        { model: 'employee', ids: [employeeId], field: 'employeeId', requireNotDeleted: true },
      ]);
    }

    const count = await this.prisma.hrmsHelpdeskTicket.count({ where: { workspaceId } });
    const ticketNumber = `HRD-${new Date().getUTCFullYear()}-${String(count + 1).padStart(4, '0')}`;
    const priority = (dto.priority || 'MEDIUM').toUpperCase();
    const slaHours = priority === 'URGENT' ? 8 : priority === 'HIGH' ? 24 : priority === 'MEDIUM' ? 48 : 96;

    const ticket = await this.prisma.hrmsHelpdeskTicket.create({
      data: {
        workspaceId,
        ticketNumber,
        employeeId,
        category: (dto.category || 'HR_QUERY').toUpperCase(),
        subject: dto.subject.trim(),
        description: dto.description.trim(),
        priority,
        isConfidential: Boolean(dto.isConfidential),
        status: 'OPEN',
        slaDueAt: new Date(Date.now() + slaHours * 3_600_000),
        messagesJson: [],
      },
      include: { employee: { select: { id: true, employeeCode: true, fullName: true } } },
    });

    await this.audit.log({
      workspaceId,
      actorId,
      employeeId,
      category: 'HELPDESK',
      action: 'TICKET_CREATED',
      resourceType: 'HrmsHelpdeskTicket',
      resourceId: ticket.id,
      summary: `Created HR helpdesk ticket ${ticket.ticketNumber}${ticket.isConfidential ? ' [CONFIDENTIAL]' : ''}`,
    });
    return ticket;
  }

  async replyToTicket(actorId: string, workspaceId: string, ticketId: string, dto: ReplyHelpdeskTicketDto) {
    const auth = await this.access.assertAnyAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_HELPDESK_SUBMIT, PermissionKey.HRMS_HELPDESK_MANAGE],
      { write: true, feature: 'hrms_helpdesk', allowSelfServiceWhenRestricted: true },
    );
    const canManage = auth.isOwner || (await this.access.hasPermission(actorId, workspaceId, PermissionKey.HRMS_HELPDESK_MANAGE));
    const actorEmp = await this.access.resolveActorEmployee(actorId, workspaceId);

    const ticket = await this.prisma.hrmsHelpdeskTicket.findFirst({
      where: { id: ticketId, workspaceId },
      include: { employee: { select: { id: true, userId: true, fullName: true } } },
    });
    if (!ticket) throw new NotFoundException({ code: 'TICKET_NOT_FOUND', message: 'Helpdesk ticket not found.' });
    if (!canManage && ticket.employeeId !== actorEmp?.id) {
      throw new ForbiddenException({ code: 'TICKET_ACCESS_DENIED', message: 'You cannot access another employee’s HR ticket.' });
    }

    const msgs = Array.isArray(ticket.messagesJson) ? [...(ticket.messagesJson as any[])] : [];
    msgs.push({
      id: `msg-${Date.now()}`,
      authorUserId: actorId,
      authorName: actorEmp?.fullName || 'HR Support',
      message: dto.message.trim(),
      isInternalNote: canManage ? Boolean(dto.isInternalNote) : false,
      createdAt: new Date().toISOString(),
    });

    if (canManage && dto.assignedToUserId) {
      if (this.tenantSecurity) {
        await this.tenantSecurity.assertUsersActiveInWorkspace(workspaceId, [dto.assignedToUserId], 'assignedToUserId');
      }
    }

    const nextStatus = canManage && dto.status ? dto.status.toUpperCase() : ticket.status;
    const updatePayload = {
      messagesJson: msgs as Prisma.InputJsonValue,
      status: nextStatus,
      ...(canManage && dto.assignedToUserId !== undefined ? { assignedToUserId: dto.assignedToUserId || null } : {}),
      ...(canManage && dto.resolutionNotes !== undefined ? { resolutionNotes: dto.resolutionNotes.trim() } : {}),
      ...(nextStatus === 'RESOLVED' || nextStatus === 'CLOSED' ? { resolvedAt: new Date() } : {}),
    };
    const updated = this.tenantSecurity
      ? await this.tenantSecurity.atomicUpdateInWorkspace<any>('hrmsHelpdeskTicket', ticket.id, workspaceId, updatePayload, {
          resourceLabel: 'Helpdesk ticket',
          code: 'TICKET_NOT_FOUND',
        })
      : await this.prisma.hrmsHelpdeskTicket.update({
          where: { id: ticket.id },
          data: updatePayload,
        });

    if (canManage && !dto.isInternalNote && this.notifications && ticket.employee.userId && ticket.employee.userId !== actorId) {
      await this.notifications
        .dispatch({
          eventKey: 'hrms.helpdesk.updated',
          workspaceId,
          actorId,
          resourceType: 'HrmsHelpdeskTicket',
          resourceId: ticket.id,
          targetUserId: ticket.employee.userId,
          variables: {
            ticket_number: ticket.ticketNumber,
            ticket_status: nextStatus,
            subject: ticket.subject,
          },
        })
        .catch(() => null);
    }

    return updated;
  }

  // ============================================================================
  // Confidential Grievance Management (Encrypted + Conflict-of-Interest Guard)
  // ============================================================================

  async createGrievance(
    actorId: string,
    workspaceId: string,
    dto: CreateGrievanceDto,
    attachment?: UploadedFileLike,
  ) {
    await this.access.assertAnyAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_GRIEVANCES_SUBMIT, PermissionKey.HRMS_GRIEVANCES_MANAGE],
      { write: true, feature: 'hrms_helpdesk', allowSelfServiceWhenRestricted: true },
    );
    const actorEmp = await this.access.resolveActorEmployee(actorId, workspaceId);
    if (dto.againstEmployeeId) {
      if (this.tenantSecurity) {
        await this.tenantSecurity.assertEntitiesBelongToWorkspace(workspaceId, [
          { model: 'employee', ids: [dto.againstEmployeeId], field: 'againstEmployeeId', requireNotDeleted: true },
        ]);
      } else if (typeof (this.prisma as any).employee?.findFirst === 'function') {
        const targetEmp = await (this.prisma as any).employee.findFirst({ where: { id: dto.againstEmployeeId, workspaceId, deletedAt: null }, select: { id: true } });
        if (!targetEmp) throw new BadRequestException({ code: 'INVALID_WORKSPACE_REFERENCE', message: 'Invalid againstEmployeeId for this workspace.' });
      }
    }
    const count = await this.prisma.hrmsGrievance.count({ where: { workspaceId } });
    const caseNumber = `GRV-${new Date().getUTCFullYear()}-${String(count + 1).padStart(4, '0')}`;

    const placeholder = await this.prisma.hrmsGrievance.create({
      data: {
        workspaceId,
        caseNumber,
        complainantEmployeeId: dto.isAnonymous ? null : actorEmp?.id || null,
        againstEmployeeId: dto.againstEmployeeId || null,
        isAnonymous: Boolean(dto.isAnonymous),
        category: dto.category.toUpperCase(),
        severity: (dto.severity || 'MEDIUM').toUpperCase(),
        descriptionEncrypted: 'PENDING_SEAL',
        status: 'SUBMITTED',
        escalationLevel: 1,
        attachmentAssetIds: [],
      },
    });

    const attachmentIds: string[] = [];
    if (attachment && this.storage) {
      const stored = await this.storage.uploadFile({
        workspaceId,
        ownerUserId: actorId,
        entityType: 'HRMS_GRIEVANCE_ATTACHMENT',
        entityId: placeholder.id,
        originalFileName: attachment.originalname,
        mimeType: attachment.mimetype,
        buffer: attachment.buffer,
        isPrivate: true,
      });
      attachmentIds.push(stored.assetId);
    }

    const sealed = await this.prisma.hrmsGrievance.update({
      where: { id: placeholder.id },
      data: {
        descriptionEncrypted: this.sealGrievance(workspaceId, placeholder.id, 'description', dto.description.trim()),
        attachmentAssetIds: attachmentIds as Prisma.InputJsonValue,
      },
    });

    await this.audit.log({
      workspaceId,
      actorId: dto.isAnonymous ? null : actorId,
      category: 'GRIEVANCE',
      action: 'GRIEVANCE_SUBMITTED',
      resourceType: 'HrmsGrievance',
      resourceId: sealed.id,
      summary: `Confidential grievance ${sealed.caseNumber} filed (${sealed.category}, severity ${sealed.severity})`,
    });

    return {
      id: sealed.id,
      caseNumber: sealed.caseNumber,
      category: sealed.category,
      severity: sealed.severity,
      status: sealed.status,
      isAnonymous: sealed.isAnonymous,
      escalationLevel: sealed.escalationLevel,
      createdAt: sealed.createdAt,
    };
  }

  async listGrievances(actorId: string, workspaceId: string) {
    const auth = await this.access.assertAnyAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_GRIEVANCES_SUBMIT, PermissionKey.HRMS_GRIEVANCES_MANAGE],
      { feature: 'hrms_helpdesk', allowSelfServiceWhenRestricted: true },
    );
    const canManage = auth.isOwner || (await this.access.hasPermission(actorId, workspaceId, PermissionKey.HRMS_GRIEVANCES_MANAGE));
    const actorEmp = await this.access.resolveActorEmployee(actorId, workspaceId);

    const rows = await this.prisma.hrmsGrievance.findMany({
      where: {
        workspaceId,
        ...(canManage
          ? {
              // Conflict-of-interest safeguard: even HR Admin cannot view a grievance filed against themselves (Owner can)
              ...(!auth.isOwner && actorEmp?.id ? { OR: [{ againstEmployeeId: null }, { againstEmployeeId: { not: actorEmp.id } }] } : {}),
            }
          : { complainantEmployeeId: actorEmp?.id || '__none__' }),
      },
      include: {
        complainantEmployee: { select: { id: true, employeeCode: true, fullName: true } },
        againstEmployee: { select: { id: true, employeeCode: true, fullName: true } },
      },
      orderBy: [{ escalationLevel: 'desc' }, { createdAt: 'desc' }],
    });

    await this.audit.log({
      workspaceId,
      actorId,
      category: 'GRIEVANCE',
      action: 'GRIEVANCES_VIEWED',
      resourceType: 'HrmsGrievance',
      summary: `Viewed ${rows.length} grievance record(s) (scope: ${canManage ? 'INVESTIGATOR' : 'OWN'})`,
    });

    return {
      canManage,
      items: rows.map((g) => ({
        id: g.id,
        caseNumber: g.caseNumber,
        isAnonymous: g.isAnonymous,
        complainantEmployee: g.isAnonymous ? null : g.complainantEmployee,
        againstEmployee: g.againstEmployee,
        category: g.category,
        severity: g.severity,
        status: g.status,
        escalationLevel: g.escalationLevel,
        assignedInvestigatorUserId: g.assignedInvestigatorUserId,
        escalatedToUserId: g.escalatedToUserId,
        description: this.openGrievance(workspaceId, g.id, 'description', g.descriptionEncrypted),
        investigationNotes: canManage ? this.openGrievance(workspaceId, g.id, 'investigation', g.investigationNotesEncrypted) : null,
        resolutionSummary: this.openGrievance(workspaceId, g.id, 'resolution', g.resolutionSummaryEncrypted),
        attachmentAssetIds: g.attachmentAssetIds || [],
        resolvedAt: g.resolvedAt,
        createdAt: g.createdAt,
        updatedAt: g.updatedAt,
      })),
    };
  }

  async updateOrEscalateGrievance(actorId: string, workspaceId: string, grievanceId: string, dto: UpdateGrievanceDto) {
    const auth = await this.access.assertAccess(actorId, workspaceId, PermissionKey.HRMS_GRIEVANCES_MANAGE, {
      write: true,
      feature: 'hrms_helpdesk',
    });
    const actorEmp = await this.access.resolveActorEmployee(actorId, workspaceId);
    const existing = await this.prisma.hrmsGrievance.findFirst({ where: { id: grievanceId, workspaceId } });
    if (!existing) throw new NotFoundException({ code: 'GRIEVANCE_NOT_FOUND', message: 'Grievance case not found.' });

    if (!auth.isOwner && actorEmp?.id && existing.againstEmployeeId === actorEmp.id) {
      throw new ForbiddenException({
        code: 'GRIEVANCE_CONFLICT_OF_INTEREST',
        message: 'You cannot investigate or modify a confidential grievance filed against yourself.',
      });
    }

    if (dto.assignedInvestigatorUserId || dto.escalatedToUserId) {
      if (this.tenantSecurity) {
        await this.tenantSecurity.assertUsersActiveInWorkspace(
          workspaceId,
          [dto.assignedInvestigatorUserId, dto.escalatedToUserId],
          'grievanceAssigneeUserId',
        );
      }
    }

    const nextEscalation = dto.escalate ? existing.escalationLevel + 1 : existing.escalationLevel;
    const nextStatus = dto.escalate ? 'ESCALATED' : dto.status ? dto.status.toUpperCase() : existing.status;

    const grievancePatch = {
      status: nextStatus,
      escalationLevel: nextEscalation,
      ...(dto.assignedInvestigatorUserId !== undefined ? { assignedInvestigatorUserId: dto.assignedInvestigatorUserId || null } : {}),
      ...(dto.escalatedToUserId !== undefined ? { escalatedToUserId: dto.escalatedToUserId || null } : {}),
      ...(dto.investigationNotes !== undefined
        ? { investigationNotesEncrypted: this.sealGrievance(workspaceId, existing.id, 'investigation', dto.investigationNotes.trim()) }
        : {}),
      ...(dto.resolutionSummary !== undefined
        ? { resolutionSummaryEncrypted: this.sealGrievance(workspaceId, existing.id, 'resolution', dto.resolutionSummary.trim()) }
        : {}),
      ...(['RESOLVED', 'CLOSED'].includes(nextStatus) ? { resolvedAt: new Date() } : {}),
    };
    const updated = this.tenantSecurity
      ? await this.tenantSecurity.atomicUpdateInWorkspace<any>('hrmsGrievance', existing.id, workspaceId, grievancePatch, {
          resourceLabel: 'Grievance',
          code: 'GRIEVANCE_NOT_FOUND',
        })
      : await this.prisma.hrmsGrievance.update({
          where: { id: existing.id },
          data: grievancePatch,
        });

    await this.audit.log({
      workspaceId,
      actorId,
      category: 'GRIEVANCE',
      action: dto.escalate ? 'GRIEVANCE_ESCALATED' : 'GRIEVANCE_UPDATED',
      resourceType: 'HrmsGrievance',
      resourceId: existing.id,
      summary: `${dto.escalate ? `Escalated to level ${nextEscalation}` : `Updated status to ${nextStatus}`} for grievance ${existing.caseNumber}`,
    });

    return {
      id: updated.id,
      caseNumber: updated.caseNumber,
      status: updated.status,
      escalationLevel: updated.escalationLevel,
      resolvedAt: updated.resolvedAt,
    };
  }
}
