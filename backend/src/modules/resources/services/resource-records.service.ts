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
import { AuditService } from '../../audit/audit.service';
import { OutboxService } from '../../events/services/outbox.service';
import { AuthorizationService } from '../../rbac/services/authorization.service';
import { TenantSecurityService } from '../../rbac/services/tenant-security.service';
import { EntitlementsService } from '../../saas/core/entitlements.service';
import { PermissionKey, PermissionScope } from '../../rbac/constants/permissions.constant';
import { ValueContext, isEmptyValue } from '../../custom-fields/custom-field-types';
import { validateResourceFieldValue } from '../resources.constants';
import { ResourceConfigService } from './resource-config.service';
import {
  CreateRecordRelationshipDto,
  CreateResourceRecordDto,
  CreateResourceSavedViewDto,
  MergeResourceRecordsDto,
  UpdateResourceRecordDto,
} from '../dto/resource-records.dto';

type Tx = Prisma.TransactionClient;

const parseJson = <T>(raw: string | null | undefined, fallback: T): T => {
  if (!raw) return fallback;
  try {
    return (JSON.parse(raw) as T) ?? fallback;
  } catch {
    return fallback;
  }
};

const normalizeText = (s?: string | null): string =>
  String(s || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');

const normalizePhone = (s?: string | null): string | null => {
  const digits = String(s || '').replace(/\D/g, '');
  return digits.length >= 6 ? digits : null;
};

@Injectable()
export class ResourceRecordsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authz: AuthorizationService,
    private readonly tenantSecurity: TenantSecurityService,
    private readonly entitlements: EntitlementsService,
    private readonly audit: AuditService,
    private readonly config: ResourceConfigService,
    @Optional() private readonly outbox?: OutboxService,
  ) {}

  private buildScopeWhere(
    actorId: string,
    scope: PermissionScope,
    departmentIds: string[],
    managedDepartmentIds: string[],
  ): Prisma.ResourceRecordWhereInput {
    if (scope === PermissionScope.ALL) return {};
    if (scope === PermissionScope.NO_ACCESS) return { id: '__never__' };
    if (scope === PermissionScope.DEPARTMENT) {
      const deptSet = Array.from(new Set([...(departmentIds || []), ...(managedDepartmentIds || [])]));
      return {
        OR: [
          { ownerUserId: actorId },
          { createdBy: actorId },
          ...(deptSet.length > 0 ? [{ departmentId: { in: deptSet } }] : []),
        ],
      };
    }
    // OWN / TEAM / ASSIGNED default safely to owned/created records or same department
    return {
      OR: [{ ownerUserId: actorId }, { createdBy: actorId }],
    };
  }

  private async assertRecordScopeAccess(
    actorId: string,
    workspaceId: string,
    record: { id: string; ownerUserId: string | null; createdBy: string | null; departmentId: string | null; locationId: string | null },
    permission: PermissionKey,
  ) {
    const secCtx = await this.authz.getSecurityContext(actorId, workspaceId);
    if (secCtx.isOwner) return secCtx;
    const scope = await this.authz.getEffectiveScope(actorId, permission, { workspaceId });
    if (scope === PermissionScope.ALL) return secCtx;
    if (scope === PermissionScope.NO_ACCESS) {
      throw new ForbiddenException({ code: 'RECORD_ACCESS_DENIED', message: 'You do not have access to this record.' });
    }
    if (record.ownerUserId === actorId || record.createdBy === actorId) return secCtx;
    if (scope === PermissionScope.DEPARTMENT) {
      const allowedDepts = new Set([...(secCtx.departmentIds || []), ...(secCtx.managedDepartmentIds || [])]);
      if (record.departmentId && allowedDepts.has(record.departmentId)) return secCtx;
    }
    throw new ForbiddenException({ code: 'RECORD_OUT_OF_SCOPE', message: 'Record is outside your authorized scope.' });
  }

  private mayViewField(isOwner: boolean, roleKey: string | null, viewRoleKeysJson?: string | null): boolean {
    if (isOwner) return true;
    const list = parseJson<string[] | null>(viewRoleKeysJson, null);
    if (!list || list.length === 0) return true;
    return Boolean(roleKey && list.includes(roleKey));
  }

  private mayEditField(isOwner: boolean, roleKey: string | null, viewRoleKeysJson?: string | null, editRoleKeysJson?: string | null): boolean {
    if (isOwner) return true;
    if (!this.mayViewField(isOwner, roleKey, viewRoleKeysJson)) return false;
    const editList = parseJson<string[] | null>(editRoleKeysJson, null);
    if (!editList || editList.length === 0) return true;
    return Boolean(roleKey && editList.includes(roleKey));
  }

  public sanitizeFieldValuesForActor(
    values: Array<any>,
    isOwner: boolean,
    roleKey: string | null,
  ) {
    return values
      .filter((v) => this.mayViewField(isOwner, roleKey, v.fieldDefinition?.viewRoleKeys))
      .map((v) => {
        const numberStr = v.numberValue !== null && v.numberValue !== undefined ? v.numberValue.toString() : null;
        const dateStr =
          v.dateValue instanceof Date
            ? v.dateValue.toISOString()
            : v.dateValue
              ? String(v.dateValue)
              : null;
        const boolStr =
          v.booleanValue !== null && v.booleanValue !== undefined ? String(v.booleanValue) : null;
        const rawValue =
          v.valueText ?? numberStr ?? boolStr ?? dateStr ?? v.optionKeys ?? v.referenceId ?? null;
        const typedValue =
          v.booleanValue ??
          (numberStr !== null ? numberStr : null) ??
          dateStr ??
          (v.optionKeys ? (() => { try { return JSON.parse(v.optionKeys); } catch { return v.optionKeys; } })() : null) ??
          v.referenceId ??
          v.valueText ??
          null;
        const editable = this.mayEditField(
          isOwner,
          roleKey,
          v.fieldDefinition?.viewRoleKeys,
          v.fieldDefinition?.editRoleKeys,
        );
        return {
          id: v.id,
          fieldDefinitionId: v.fieldDefinitionId,
          key: v.fieldDefinition?.key,
          fieldKey: v.fieldDefinition?.key,
          label: v.fieldDefinition?.label,
          fieldType: v.fieldDefinition?.fieldType,
          valueText: v.valueText,
          numberValue: numberStr,
          dateValue: v.dateValue,
          booleanValue: v.booleanValue,
          optionKeys: v.optionKeys,
          referenceId: v.referenceId,
          rawValue,
          typedValue,
          editable,
          canEdit: editable,
        };
      });
  }

  public async buildValueContext(workspaceId: string, tx?: Tx): Promise<ValueContext> {
    const db = tx || this.prisma;
    const [ws, members, depts, projs, clients] = await Promise.all([
      db.workspace.findUnique({ where: { id: workspaceId }, select: { timezone: true } }),
      db.workspaceMembership.findMany({ where: { workspaceId, status: 'ACTIVE' }, select: { userId: true } }),
      db.department.findMany({ where: { workspaceId, deletedAt: null }, select: { id: true } }),
      db.project.findMany({ where: { workspaceId, deletedAt: null }, select: { id: true } }),
      db.client.findMany({ where: { workspaceId, deletedAt: null }, select: { id: true } }),
    ]);
    const refIds = new Set<string>([
      ...depts.map((d) => d.id),
      ...projs.map((p) => p.id),
      ...clients.map((c) => c.id),
    ]);
    return {
      timezone: ws?.timezone || 'UTC',
      memberIds: new Set(members.map((m) => m.userId)),
      referenceIds: refIds,
    };
  }

  async listRecords(
    actorId: string,
    workspaceId: string,
    query: {
      recordTypeId?: string;
      status?: string;
      search?: string;
      departmentId?: string;
      ownerUserId?: string;
      page?: number;
      limit?: number;
    } = {},
  ) {
    await this.authz.assertPermission(actorId, PermissionKey.RECORDS_READ, { workspaceId });
    await this.config.assertFeatureActive(workspaceId, 'records');

    const secCtx = await this.authz.getSecurityContext(actorId, workspaceId);
    const scope = await this.authz.getEffectiveScope(actorId, PermissionKey.RECORDS_READ, { workspaceId });
    const page = Math.max(1, Number(query.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(query.limit) || 25));

    const where: Prisma.ResourceRecordWhereInput = {
      workspaceId,
      ...(query.recordTypeId ? { recordTypeId: query.recordTypeId } : {}),
      ...(query.status ? { status: query.status } : { status: { notIn: ['ARCHIVED', 'MERGED'] } }),
      ...(query.departmentId ? { departmentId: query.departmentId } : {}),
      ...(query.ownerUserId ? { ownerUserId: query.ownerUserId } : {}),
      ...(secCtx.isOwner
        ? {}
        : this.buildScopeWhere(actorId, scope, secCtx.departmentIds || [], secCtx.managedDepartmentIds || [])),
      ...(query.search
        ? {
            OR: [
              { title: { contains: query.search, mode: 'insensitive' } },
              { recordNumber: { contains: query.search, mode: 'insensitive' } },
              { externalCode: { contains: query.search, mode: 'insensitive' } },
              { primaryEmail: { contains: query.search, mode: 'insensitive' } },
            ],
          }
        : {}),
    };

    const [total, rows] = await Promise.all([
      this.prisma.resourceRecord.count({ where }),
      this.prisma.resourceRecord.findMany({
        where,
        include: {
          recordType: { select: { id: true, key: true, singularName: true, pluralName: true, color: true, icon: true } },
          fieldValues: { include: { fieldDefinition: true } },
          location: { select: { id: true, code: true, name: true } },
          department: { select: { id: true, name: true } },
        },
        orderBy: [{ updatedAt: 'desc' }],
        skip: (page - 1) * limit,
        take: limit,
      }),
    ]);

    const roleKey = secCtx.role?.key || null;
    return {
      items: rows.map((r) => ({
        ...r,
        fieldValues: this.sanitizeFieldValuesForActor(r.fieldValues, secCtx.isOwner, roleKey),
      })),
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
    };
  }

  async getRecord(actorId: string, workspaceId: string, id: string) {
    await this.authz.assertPermission(actorId, PermissionKey.RECORDS_READ, { workspaceId });
    await this.config.assertFeatureActive(workspaceId, 'records');

    const record = await this.prisma.resourceRecord.findFirst({
      where: { id, workspaceId },
      include: {
        recordType: true,
        fieldValues: { include: { fieldDefinition: true } },
        parentRecord: { select: { id: true, recordNumber: true, title: true } },
        childRecords: { where: { status: { not: 'ARCHIVED' } }, select: { id: true, recordNumber: true, title: true, status: true } },
        outgoingRelations: {
          include: { targetRecord: { select: { id: true, recordNumber: true, title: true, recordTypeId: true, status: true } } },
        },
        incomingRelations: {
          include: { sourceRecord: { select: { id: true, recordNumber: true, title: true, recordTypeId: true, status: true } } },
        },
        location: { select: { id: true, code: true, name: true, locationType: true } },
        department: { select: { id: true, name: true } },
      },
    });
    if (!record) throw new NotFoundException({ code: 'RECORD_NOT_FOUND', message: 'Record not found.' });

    const secCtx = await this.assertRecordScopeAccess(actorId, workspaceId, record, PermissionKey.RECORDS_READ);
    return {
      ...record,
      fieldValues: this.sanitizeFieldValuesForActor(record.fieldValues, secCtx.isOwner, secCtx.role?.key || null),
    };
  }

  async createRecord(actorId: string, workspaceId: string, dto: CreateResourceRecordDto) {
    await this.authz.assertPermission(actorId, PermissionKey.RECORDS_CREATE, { workspaceId });
    await this.config.assertFeatureActive(workspaceId, 'records');
    await this.entitlements.assertCapacity(workspaceId, 'records_max');

    const secCtx = await this.authz.getSecurityContext(actorId, workspaceId);
    const roleKey = secCtx.role?.key || null;

    const recordType = await this.prisma.resourceRecordType.findFirst({
      where: { id: dto.recordTypeId, workspaceId, status: 'ACTIVE' },
    });
    if (!recordType) {
      throw new NotFoundException({ code: 'RECORD_TYPE_NOT_FOUND', message: 'Active record type not found in workspace.' });
    }

    // Tenant containment verification for all referenced workspace entities
    if (dto.ownerUserId) {
      await this.tenantSecurity.assertUsersActiveInWorkspace(workspaceId, [dto.ownerUserId]);
    }
    if (dto.departmentId) {
      await this.tenantSecurity.assertEntitiesBelongToWorkspace(workspaceId, [
        { model: 'department', ids: [dto.departmentId], field: 'departmentId', requireNotDeleted: true },
      ]);
    }
    if (dto.locationId) {
      const loc = await this.prisma.resourceLocation.findFirst({
        where: { id: dto.locationId, workspaceId, status: { not: 'ARCHIVED' } },
      });
      if (!loc) throw new NotFoundException({ code: 'LOCATION_NOT_FOUND', message: 'Location not found in workspace.' });
    }
    if (dto.parentRecordId) {
      if (!recordType.enableHierarchy) {
        throw new BadRequestException({ code: 'HIERARCHY_DISABLED', message: `Hierarchy is disabled for ${recordType.pluralName}.` });
      }
      const parent = await this.prisma.resourceRecord.findFirst({
        where: { id: dto.parentRecordId, workspaceId, recordTypeId: recordType.id, status: { not: 'ARCHIVED' } },
      });
      if (!parent) throw new NotFoundException({ code: 'PARENT_RECORD_NOT_FOUND', message: 'Parent record not found in same record type.' });
    }

    const title = dto.title.trim();
    const normTitle = normalizeText(title);
    if (!recordType.allowDuplicateNames) {
      const dupName = await this.prisma.resourceRecord.findFirst({
        where: { workspaceId, recordTypeId: recordType.id, normalizedTitle: normTitle, status: { notIn: ['ARCHIVED', 'MERGED'] } },
      });
      if (dupName) {
        throw new ConflictException({
          code: 'DUPLICATE_RECORD_NAME',
          message: `A ${recordType.singularName} named "${title}" already exists.`,
        });
      }
    }

    const defs = await this.prisma.resourceFieldDefinition.findMany({
      where: { workspaceId, scopeKind: 'RECORD_TYPE', recordTypeId: recordType.id, status: 'ACTIVE' },
      orderBy: [{ sortOrder: 'asc' }],
    });
    const valCtx = await this.buildValueContext(workspaceId);
    const inputMap = dto.fieldValues || {};

    const createdId = await this.prisma.$transaction(async (tx) => {
      const recordNumber = await this.config.nextSequenceNumber(
        workspaceId,
        `RECORD_TYPE:${recordType.id}`,
        recordType.codePrefix,
        4,
        tx,
      );

      const rec = await tx.resourceRecord.create({
        data: {
          workspaceId,
          recordTypeId: recordType.id,
          recordNumber,
          title,
          normalizedTitle: normTitle,
          summary: dto.summary?.trim() || null,
          status: dto.status || 'ACTIVE',
          ownerUserId: dto.ownerUserId || actorId,
          departmentId: dto.departmentId || null,
          locationId: dto.locationId || null,
          parentRecordId: dto.parentRecordId || null,
          tags: Array.isArray(dto.tags) ? Array.from(new Set(dto.tags.map((t) => String(t).trim()).filter(Boolean))) : [],
          primaryEmail: dto.primaryEmail ? dto.primaryEmail.trim().toLowerCase() : null,
          primaryPhone: normalizePhone(dto.primaryPhone),
          externalCode: dto.externalCode ? dto.externalCode.trim() : null,
          createdBy: actorId,
        },
      });

      await this.upsertFieldValuesTx(
        tx,
        workspaceId,
        { recordId: rec.id },
        defs,
        inputMap,
        actorId,
        secCtx.isOwner,
        roleKey,
        valCtx,
        true,
      );

      return rec.id;
    });

    await this.audit.logEvent({
      userId: actorId,
      workspaceId,
      action: 'resources.record.created',
      resourceType: 'resource_record',
      resourceId: createdId,
      newValues: { recordTypeId: recordType.id, title },
    });
    if (this.outbox) {
      await this.outbox.recordEvent({
        eventType: 'resources.record.created',
        workspaceId,
        actorId,
        resourceType: 'resource_record',
        resourceId: createdId,
        data: { recordTypeId: recordType.id },
      });
    }

    return this.getRecord(actorId, workspaceId, createdId);
  }

  async updateRecord(actorId: string, workspaceId: string, id: string, dto: UpdateResourceRecordDto) {
    await this.authz.assertPermission(actorId, PermissionKey.RECORDS_UPDATE, { workspaceId });
    await this.config.assertFeatureActive(workspaceId, 'records');

    const existing = await this.prisma.resourceRecord.findFirst({
      where: { id, workspaceId },
      include: { recordType: true },
    });
    if (!existing) throw new NotFoundException({ code: 'RECORD_NOT_FOUND', message: 'Record not found.' });
    if (existing.status === 'MERGED') {
      throw new ConflictException({ code: 'RECORD_ALREADY_MERGED', message: 'Merged records are read-only.' });
    }
    if (dto.expectedVersion !== undefined && existing.version !== dto.expectedVersion) {
      throw new ConflictException({ code: 'RECORD_VERSION_CONFLICT', message: 'Record was modified concurrently.' });
    }

    const secCtx = await this.assertRecordScopeAccess(actorId, workspaceId, existing, PermissionKey.RECORDS_UPDATE);

    if (dto.ownerUserId) {
      await this.tenantSecurity.assertUsersActiveInWorkspace(workspaceId, [dto.ownerUserId]);
    }
    if (dto.departmentId) {
      await this.tenantSecurity.assertEntitiesBelongToWorkspace(workspaceId, [
        { model: 'department', ids: [dto.departmentId], field: 'departmentId', requireNotDeleted: true },
      ]);
    }
    if (dto.locationId) {
      const loc = await this.prisma.resourceLocation.findFirst({
        where: { id: dto.locationId, workspaceId, status: { not: 'ARCHIVED' } },
      });
      if (!loc) throw new NotFoundException({ code: 'LOCATION_NOT_FOUND', message: 'Location not found in workspace.' });
    }
    if (dto.parentRecordId !== undefined && dto.parentRecordId !== null) {
      if (dto.parentRecordId === id) {
        throw new BadRequestException({ code: 'SELF_PARENT_CYCLE', message: 'A record cannot be its own parent.' });
      }
      await this.assertNoRecordHierarchyCycle(workspaceId, id, dto.parentRecordId);
    }

    const defs = await this.prisma.resourceFieldDefinition.findMany({
      where: { workspaceId, scopeKind: 'RECORD_TYPE', recordTypeId: existing.recordTypeId, status: 'ACTIVE' },
    });
    const valCtx = await this.buildValueContext(workspaceId);

    await this.prisma.$transaction(async (tx) => {
      const nextTitle = dto.title !== undefined ? dto.title.trim() : existing.title;
      await tx.resourceRecord.update({
        where: { id },
        data: {
          title: nextTitle,
          normalizedTitle: normalizeText(nextTitle),
          ...(dto.summary !== undefined ? { summary: dto.summary?.trim() || null } : {}),
          ...(dto.status !== undefined ? { status: dto.status } : {}),
          ...(dto.ownerUserId !== undefined ? { ownerUserId: dto.ownerUserId } : {}),
          ...(dto.departmentId !== undefined ? { departmentId: dto.departmentId } : {}),
          ...(dto.locationId !== undefined ? { locationId: dto.locationId } : {}),
          ...(dto.parentRecordId !== undefined ? { parentRecordId: dto.parentRecordId } : {}),
          ...(dto.tags !== undefined
            ? { tags: Array.from(new Set(dto.tags.map((t) => String(t).trim()).filter(Boolean))) }
            : {}),
          ...(dto.primaryEmail !== undefined
            ? { primaryEmail: dto.primaryEmail ? dto.primaryEmail.trim().toLowerCase() : null }
            : {}),
          ...(dto.primaryPhone !== undefined ? { primaryPhone: normalizePhone(dto.primaryPhone) } : {}),
          ...(dto.externalCode !== undefined ? { externalCode: dto.externalCode ? dto.externalCode.trim() : null } : {}),
          updatedBy: actorId,
          version: { increment: 1 },
        },
      });

      if (dto.fieldValues) {
        await this.upsertFieldValuesTx(
          tx,
          workspaceId,
          { recordId: id },
          defs,
          dto.fieldValues,
          actorId,
          secCtx.isOwner,
          secCtx.role?.key || null,
          valCtx,
          false,
        );
      }
    });

    await this.audit.logEvent({
      userId: actorId,
      workspaceId,
      action: 'resources.record.updated',
      resourceType: 'resource_record',
      resourceId: id,
    });
    return this.getRecord(actorId, workspaceId, id);
  }

  async archiveRecord(actorId: string, workspaceId: string, id: string) {
    await this.authz.assertPermission(actorId, PermissionKey.RECORDS_DELETE, { workspaceId });
    await this.config.assertFeatureActive(workspaceId, 'records');

    const existing = await this.prisma.resourceRecord.findFirst({ where: { id, workspaceId } });
    if (!existing) throw new NotFoundException({ code: 'RECORD_NOT_FOUND', message: 'Record not found.' });
    await this.assertRecordScopeAccess(actorId, workspaceId, existing, PermissionKey.RECORDS_DELETE);

    return this.prisma.resourceRecord.update({
      where: { id },
      data: { status: 'ARCHIVED', archivedAt: new Date(), updatedBy: actorId, version: { increment: 1 } },
    });
  }

  // ---------------------------------------------------------------------------
  // Typed Record Relationships (1:1, 1:N, M:N & Cycle-Safe Hierarchies)
  // ---------------------------------------------------------------------------

  async addRelationship(actorId: string, workspaceId: string, sourceRecordId: string, dto: CreateRecordRelationshipDto) {
    await this.authz.assertPermission(actorId, PermissionKey.RECORDS_RELATIONSHIPS_MANAGE, { workspaceId });
    await this.config.assertFeatureActive(workspaceId, 'records', 'records_relationships');

    if (sourceRecordId === dto.targetRecordId) {
      throw new BadRequestException({ code: 'SELF_RELATION_INVALID', message: 'A record cannot link to itself.' });
    }

    const [src, dst] = await Promise.all([
      this.prisma.resourceRecord.findFirst({ where: { id: sourceRecordId, workspaceId, status: { not: 'ARCHIVED' } } }),
      this.prisma.resourceRecord.findFirst({ where: { id: dto.targetRecordId, workspaceId, status: { not: 'ARCHIVED' } } }),
    ]);
    if (!src || !dst) {
      throw new NotFoundException({ code: 'RECORD_NOT_FOUND', message: 'Source and target records must both exist in this workspace.' });
    }

    const relType = dto.relationshipType.trim().toUpperCase().replace(/[^A-Z0-9_]/g, '_');
    const mode = dto.cardinalityMode || 'MANY_TO_MANY';
    const isHier = Boolean(dto.isHierarchical) || relType === 'PARENT_CHILD';

    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`recrel:${workspaceId}:${relType}`}))`;

      if (mode === 'ONE_TO_ONE') {
        const existingConflict = await tx.resourceRecordRelationship.findFirst({
          where: {
            workspaceId,
            relationshipType: relType,
            OR: [{ sourceRecordId }, { targetRecordId: dto.targetRecordId }],
          },
        });
        if (existingConflict) {
          throw new ConflictException({
            code: 'RELATION_CARDINALITY_CONFLICT',
            message: `1:1 relationship "${relType}" already has a bound link for one of these records.`,
          });
        }
      } else if (mode === 'ONE_TO_MANY') {
        const existingTarget = await tx.resourceRecordRelationship.findFirst({
          where: { workspaceId, relationshipType: relType, targetRecordId: dto.targetRecordId },
        });
        if (existingTarget) {
          throw new ConflictException({
            code: 'RELATION_CARDINALITY_CONFLICT',
            message: `1:N relationship "${relType}" already assigns this target record.`,
          });
        }
      }

      if (isHier) {
        // Check if target can reach source -> would create cycle!
        const allEdges = await tx.resourceRecordRelationship.findMany({
          where: { workspaceId, relationshipType: relType, isHierarchical: true },
          select: { sourceRecordId: true, targetRecordId: true },
        });
        const adj = new Map<string, string[]>();
        for (const e of allEdges) {
          adj.set(e.sourceRecordId, [...(adj.get(e.sourceRecordId) || []), e.targetRecordId]);
        }
        const visited = new Set<string>();
        const stack = [dto.targetRecordId];
        while (stack.length > 0) {
          const cur = stack.pop()!;
          if (cur === sourceRecordId) {
            throw new ConflictException({
              code: 'HIERARCHY_CYCLE_DETECTED',
              message: `Creating hierarchical "${relType}" link would create a cycle.`,
            });
          }
          if (visited.has(cur)) continue;
          visited.add(cur);
          for (const nxt of adj.get(cur) || []) stack.push(nxt);
        }
      }

      return tx.resourceRecordRelationship.upsert({
        where: {
          workspaceId_relationshipType_sourceRecordId_targetRecordId: {
            workspaceId,
            relationshipType: relType,
            sourceRecordId,
            targetRecordId: dto.targetRecordId,
          },
        },
        create: {
          workspaceId,
          relationshipType: relType,
          cardinalityMode: mode,
          isHierarchical: isHier,
          sourceRecordId,
          targetRecordId: dto.targetRecordId,
          notes: dto.notes?.trim() || null,
          createdBy: actorId,
        },
        update: { notes: dto.notes?.trim() || null },
      });
    });
  }

  async removeRelationship(actorId: string, workspaceId: string, relationshipId: string) {
    await this.authz.assertPermission(actorId, PermissionKey.RECORDS_RELATIONSHIPS_MANAGE, { workspaceId });
    const deleted = await this.prisma.resourceRecordRelationship.deleteMany({
      where: { id: relationshipId, workspaceId },
    });
    if (deleted.count === 0) {
      throw new NotFoundException({ code: 'RELATIONSHIP_NOT_FOUND', message: 'Relationship not found in workspace.' });
    }
    return { deleted: true };
  }

  // ---------------------------------------------------------------------------
  // Saved Views
  // ---------------------------------------------------------------------------

  async listSavedViews(actorId: string, workspaceId: string, scopeKind?: string, recordTypeId?: string) {
    await this.authz.assertAnyPermission(actorId, [PermissionKey.RECORDS_READ, PermissionKey.INVENTORY_READ], { workspaceId });
    const secCtx = await this.authz.getSecurityContext(actorId, workspaceId);
    const roleKey = secCtx.role?.key || null;

    const views = await this.prisma.resourceSavedView.findMany({
      where: {
        workspaceId,
        ...(scopeKind ? { scopeKind } : {}),
        ...(recordTypeId ? { recordTypeId } : {}),
      },
      orderBy: [{ isDefault: 'desc' }, { name: 'asc' }],
    });

    return views
      .filter((v) => {
        if (v.ownerUserId === actorId) return true;
        if (v.visibility === 'WORKSPACE') return true;
        if (v.visibility === 'ROLE_SCOPED' && roleKey) {
          const roles = parseJson<string[]>(v.allowedRoleKeys, []);
          return roles.includes(roleKey);
        }
        return false;
      })
      .map((v) => ({
        ...v,
        filters: parseJson(v.filtersJson, {}),
        sorting: parseJson(v.sortingJson, []),
        columns: parseJson<string[]>(v.columnsJson, []),
      }));
  }

  async createSavedView(actorId: string, workspaceId: string, dto: CreateResourceSavedViewDto) {
    await this.authz.assertAnyPermission(actorId, [PermissionKey.RECORDS_READ, PermissionKey.INVENTORY_READ], { workspaceId });
    if (dto.visibility && dto.visibility !== 'PRIVATE') {
      await this.authz.assertAnyPermission(
        actorId,
        [PermissionKey.RECORDS_TYPES_MANAGE, PermissionKey.RESOURCES_SETTINGS_MANAGE],
        { workspaceId },
      );
    }
    if (dto.recordTypeId) {
      const rt = await this.prisma.resourceRecordType.findFirst({ where: { id: dto.recordTypeId, workspaceId } });
      if (!rt) throw new NotFoundException({ code: 'RECORD_TYPE_NOT_FOUND', message: 'Record type not found.' });
    }
    return this.prisma.resourceSavedView.create({
      data: {
        workspaceId,
        scopeKind: dto.scopeKind,
        recordTypeId: dto.recordTypeId || null,
        name: dto.name.trim(),
        ownerUserId: actorId,
        visibility: dto.visibility || 'PRIVATE',
        allowedRoleKeys: dto.allowedRoleKeys ? JSON.stringify(dto.allowedRoleKeys) : null,
        filtersJson: JSON.stringify(dto.filters || {}),
        sortingJson: JSON.stringify(dto.sorting || []),
        columnsJson: JSON.stringify(dto.columns || []),
        isDefault: Boolean(dto.isDefault),
      },
    });
  }

  async deleteSavedView(actorId: string, workspaceId: string, viewId: string) {
    const view = await this.prisma.resourceSavedView.findFirst({ where: { id: viewId, workspaceId } });
    if (!view) throw new NotFoundException({ code: 'SAVED_VIEW_NOT_FOUND', message: 'Saved view not found.' });
    if (view.ownerUserId !== actorId) {
      await this.authz.assertPermission(actorId, PermissionKey.RESOURCES_SETTINGS_MANAGE, { workspaceId });
    }
    await this.prisma.resourceSavedView.delete({ where: { id: viewId } });
    return { deleted: true };
  }

  // ---------------------------------------------------------------------------
  // Duplicate Detection & Auditable Merge
  // ---------------------------------------------------------------------------

  async detectDuplicates(actorId: string, workspaceId: string, recordTypeId: string) {
    await this.authz.assertAnyPermission(actorId, [PermissionKey.RECORDS_READ, PermissionKey.RECORDS_MERGE], { workspaceId });
    await this.config.assertFeatureActive(workspaceId, 'records', 'records_deduplication');

    const records = await this.prisma.resourceRecord.findMany({
      where: { workspaceId, recordTypeId, status: { notIn: ['ARCHIVED', 'MERGED'] } },
      select: {
        id: true,
        recordNumber: true,
        title: true,
        normalizedTitle: true,
        primaryEmail: true,
        primaryPhone: true,
        externalCode: true,
        createdAt: true,
      },
      orderBy: [{ createdAt: 'asc' }],
      take: 1000,
    });

    const groups: Array<{
      matchReason: string;
      matchKey: string;
      candidates: typeof records;
    }> = [];
    const seenPairs = new Set<string>();

    const groupBy = (keyName: string, selector: (r: (typeof records)[number]) => string | null | undefined) => {
      const buckets = new Map<string, typeof records>();
      for (const r of records) {
        const val = selector(r);
        if (!val) continue;
        const list = buckets.get(val) || [];
        list.push(r);
        buckets.set(val, list);
      }
      for (const [k, list] of buckets) {
        if (list.length < 2) continue;
        const sig = `${list.map((x) => x.id).sort().join('|')}`;
        if (seenPairs.has(sig)) continue;
        seenPairs.add(sig);
        groups.push({ matchReason: keyName, matchKey: k, candidates: list });
      }
    };

    groupBy('EMAIL', (r) => r.primaryEmail);
    groupBy('PHONE', (r) => r.primaryPhone);
    groupBy('EXTERNAL_CODE', (r) => (r.externalCode ? r.externalCode.toLowerCase() : null));
    groupBy('TITLE', (r) => r.normalizedTitle);

    return { recordTypeId, duplicateGroupCount: groups.length, groups };
  }

  async mergeRecords(actorId: string, workspaceId: string, dto: MergeResourceRecordsDto) {
    await this.authz.assertPermission(actorId, PermissionKey.RECORDS_MERGE, { workspaceId });
    await this.config.assertFeatureActive(workspaceId, 'records', 'records_deduplication');

    if (dto.primaryRecordId === dto.duplicateRecordId) {
      throw new BadRequestException({ code: 'SAME_RECORD_MERGE', message: 'Cannot merge a record with itself.' });
    }

    const result = await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`recmerge:${workspaceId}`}))`;

      const [primary, duplicate] = await Promise.all([
        tx.resourceRecord.findFirst({ where: { id: dto.primaryRecordId, workspaceId } }),
        tx.resourceRecord.findFirst({ where: { id: dto.duplicateRecordId, workspaceId } }),
      ]);
      if (!primary || !duplicate) {
        throw new NotFoundException({ code: 'RECORD_NOT_FOUND', message: 'Both records must exist in this workspace.' });
      }
      if (primary.recordTypeId !== duplicate.recordTypeId) {
        throw new BadRequestException({ code: 'RECORD_TYPE_MISMATCH', message: 'Cannot merge records of different types.' });
      }
      if (primary.status === 'MERGED' || duplicate.status === 'MERGED') {
        throw new ConflictException({ code: 'RECORD_ALREADY_MERGED', message: 'One of the records has already been merged.' });
      }
      if (primary.status === 'ARCHIVED' || duplicate.status === 'ARCHIVED') {
        throw new ConflictException({ code: 'RECORD_ARCHIVED', message: 'Cannot merge archived records.' });
      }

      const res = dto.resolutions || {};
      const nextTitle =
        res.title === 'DUPLICATE'
          ? duplicate.title
          : res.title && res.title !== 'PRIMARY'
            ? String(res.title).trim()
            : primary.title;
      const nextEmail = res.primaryEmail === 'DUPLICATE' ? duplicate.primaryEmail : (primary.primaryEmail || duplicate.primaryEmail);
      const nextPhone = res.primaryPhone === 'DUPLICATE' ? duplicate.primaryPhone : (primary.primaryPhone || duplicate.primaryPhone);
      const nextExt = res.externalCode === 'DUPLICATE' ? duplicate.externalCode : (primary.externalCode || duplicate.externalCode);
      const mergedTags = Array.from(new Set([...(primary.tags || []), ...(duplicate.tags || [])]));

      // Transfer field values cleanly
      const [pVals, dVals] = await Promise.all([
        tx.resourceRecordFieldValue.findMany({ where: { recordId: primary.id } }),
        tx.resourceRecordFieldValue.findMany({ where: { recordId: duplicate.id } }),
      ]);
      const pMap = new Map(pVals.map((v) => [v.fieldDefinitionId, v]));
      for (const dv of dVals) {
        const pv = pMap.get(dv.fieldDefinitionId);
        const choice = res.fieldChoices?.[dv.fieldDefinitionId];
        if (!pv) {
          await tx.resourceRecordFieldValue.create({
            data: {
              workspaceId,
              recordId: primary.id,
              fieldDefinitionId: dv.fieldDefinitionId,
              valueText: dv.valueText,
              normalizedText: dv.normalizedText,
              numberValue: dv.numberValue,
              dateValue: dv.dateValue,
              booleanValue: dv.booleanValue,
              optionKeys: dv.optionKeys,
              referenceId: dv.referenceId,
              updatedBy: actorId,
            },
          });
        } else if (choice === 'DUPLICATE') {
          await tx.resourceRecordFieldValue.update({
            where: { id: pv.id },
            data: {
              valueText: dv.valueText,
              normalizedText: dv.normalizedText,
              numberValue: dv.numberValue,
              dateValue: dv.dateValue,
              booleanValue: dv.booleanValue,
              optionKeys: dv.optionKeys,
              referenceId: dv.referenceId,
              updatedBy: actorId,
            },
          });
        }
      }

      // Re-point children and relationships (ignoring self-links or already-existing duplicates)
      await tx.resourceRecord.updateMany({
        where: { workspaceId, parentRecordId: duplicate.id, id: { not: primary.id } },
        data: { parentRecordId: primary.id },
      });

      const dupOut = await tx.resourceRecordRelationship.findMany({ where: { workspaceId, sourceRecordId: duplicate.id } });
      for (const r of dupOut) {
        if (r.targetRecordId !== primary.id) {
          await tx.resourceRecordRelationship
            .create({
              data: {
                workspaceId,
                relationshipType: r.relationshipType,
                cardinalityMode: r.cardinalityMode,
                isHierarchical: r.isHierarchical,
                sourceRecordId: primary.id,
                targetRecordId: r.targetRecordId,
                notes: r.notes,
                createdBy: actorId,
              },
            })
            .catch(() => null);
        }
      }

      await tx.resourceRecord.update({
        where: { id: primary.id },
        data: {
          title: nextTitle,
          normalizedTitle: normalizeText(nextTitle),
          primaryEmail: nextEmail,
          primaryPhone: nextPhone,
          externalCode: nextExt,
          tags: mergedTags,
          updatedBy: actorId,
          version: { increment: 1 },
        },
      });

      await tx.resourceRecord.update({
        where: { id: duplicate.id },
        data: {
          status: 'MERGED',
          mergedIntoRecordId: primary.id,
          mergedAt: new Date(),
          mergedBy: actorId,
          updatedBy: actorId,
          version: { increment: 1 },
        },
      });

      const mergeAudit = await tx.resourceMergeAudit.create({
        data: {
          workspaceId,
          recordTypeId: primary.recordTypeId,
          primaryRecordId: primary.id,
          duplicateRecordId: duplicate.id,
          resolutionJson: JSON.stringify({
            resolutions: res,
            duplicateRecordNumber: duplicate.recordNumber,
            primaryRecordNumber: primary.recordNumber,
          }),
          actorId,
        },
      });

      return mergeAudit;
    });

    await this.audit.logEvent({
      userId: actorId,
      workspaceId,
      action: 'resources.record.merged',
      resourceType: 'resource_record',
      resourceId: dto.primaryRecordId,
      newValues: { duplicateRecordId: dto.duplicateRecordId, mergeAuditId: result.id },
    });

    return {
      mergeAuditId: result.id,
      primaryRecord: await this.getRecord(actorId, workspaceId, dto.primaryRecordId),
    };
  }

  // ---------------------------------------------------------------------------
  // Shared Custom Field Value Persistence Helper
  // ---------------------------------------------------------------------------

  async upsertFieldValuesTx(
    tx: Tx,
    workspaceId: string,
    owner: { recordId?: string; inventoryItemId?: string; inventoryVariantId?: string },
    defs: Array<any>,
    inputMap: Record<string, any>,
    actorId: string,
    isOwner: boolean,
    roleKey: string | null,
    valCtx: ValueContext,
    checkRequiredAll: boolean,
  ): Promise<void> {
    const byKey = new Map(defs.map((d) => [d.key, d]));
    const byId = new Map(defs.map((d) => [d.id, d]));

    const resolvedInputs = new Map<string, any>();
    for (const [k, raw] of Object.entries(inputMap)) {
      const def = byKey.get(k) || byId.get(k);
      if (!def) continue;
      if (!this.mayEditField(isOwner, roleKey, def.viewRoleKeys, def.editRoleKeys)) {
        throw new ForbiddenException({
          code: 'FIELD_EDIT_DENIED',
          message: `Your role does not permit editing field "${def.label}".`,
        });
      }
      resolvedInputs.set(def.id, raw);
    }

    for (const def of defs) {
      const hasInput = resolvedInputs.has(def.id);
      if (!hasInput && checkRequiredAll && def.isRequired && (def.defaultValue === null || def.defaultValue === undefined)) {
        throw new BadRequestException({
          code: 'REQUIRED_FIELD_MISSING',
          message: `Field "${def.label}" is required.`,
        });
      }
      if (!hasInput && !checkRequiredAll) continue;

      const rawVal = hasInput ? resolvedInputs.get(def.id) : def.defaultValue;
      const strRaw =
        rawVal === null || rawVal === undefined
          ? null
          : Array.isArray(rawVal)
            ? JSON.stringify(rawVal)
            : String(rawVal);

      if (def.isRequired && isEmptyValue(def.fieldType, strRaw)) {
        throw new BadRequestException({
          code: 'REQUIRED_FIELD_MISSING',
          message: `Field "${def.label}" is required.`,
        });
      }

      const typedVal = validateResourceFieldValue(def, strRaw, valCtx);
      const ownerWhere = owner.recordId
        ? { recordId: owner.recordId }
        : owner.inventoryItemId
          ? { inventoryItemId: owner.inventoryItemId }
          : { inventoryVariantId: owner.inventoryVariantId };

      if (!typedVal) {
        await tx.resourceRecordFieldValue.deleteMany({
          where: { workspaceId, fieldDefinitionId: def.id, ...ownerWhere },
        });
        continue;
      }

      const normVal = normalizeText(typedVal.value);
      if (def.isUnique) {
        const dup = await tx.resourceRecordFieldValue.findFirst({
          where: {
            workspaceId,
            fieldDefinitionId: def.id,
            normalizedText: normVal,
            ...(owner.recordId ? { recordId: { not: owner.recordId } } : {}),
            ...(owner.inventoryItemId ? { inventoryItemId: { not: owner.inventoryItemId } } : {}),
            ...(owner.inventoryVariantId ? { inventoryVariantId: { not: owner.inventoryVariantId } } : {}),
          },
        });
        if (dup) {
          throw new ConflictException({
            code: 'DUPLICATE_UNIQUE_FIELD_VALUE',
            message: `Value "${typedVal.value}" for "${def.label}" must be unique within this workspace.`,
          });
        }
      }

      const existingVal = await tx.resourceRecordFieldValue.findFirst({
        where: { workspaceId, fieldDefinitionId: def.id, ...ownerWhere },
      });

      const payload = {
        valueText: typedVal.value,
        normalizedText: normVal,
        numberValue: typedVal.numberValue ? new Prisma.Decimal(typedVal.numberValue) : null,
        dateValue: typedVal.dateValue,
        booleanValue: typedVal.booleanValue,
        optionKeys: typedVal.optionKeys || [],
        referenceId: typedVal.memberId || (def.fieldType === 'DEPARTMENT' || def.fieldType === 'PROJECT' || def.fieldType === 'CLIENT' ? typedVal.value : null),
        updatedBy: actorId,
      };

      if (existingVal) {
        await tx.resourceRecordFieldValue.update({ where: { id: existingVal.id }, data: payload });
      } else {
        await tx.resourceRecordFieldValue.create({
          data: {
            workspaceId,
            fieldDefinitionId: def.id,
            ...owner,
            ...payload,
          },
        });
      }
    }
  }

  private async assertNoRecordHierarchyCycle(workspaceId: string, recordId: string, parentRecordId: string) {
    let cursor: string | null = parentRecordId;
    const seen = new Set<string>([recordId]);
    let depth = 0;
    while (cursor && depth < 50) {
      if (seen.has(cursor)) {
        throw new ConflictException({
          code: 'RECORD_HIERARCHY_CYCLE',
          message: 'Moving record under this parent would create a hierarchy cycle.',
        });
      }
      seen.add(cursor);
      const row: { parentRecordId: string | null } | null = await this.prisma.resourceRecord.findFirst({
        where: { id: cursor, workspaceId },
        select: { parentRecordId: true },
      });
      if (!row) {
        throw new NotFoundException({ code: 'PARENT_RECORD_NOT_FOUND', message: 'Parent record not found in workspace.' });
      }
      cursor = row.parentRecordId;
      depth += 1;
    }
  }
}
