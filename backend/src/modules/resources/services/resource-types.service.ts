import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../../../core/database/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { AuthorizationService } from '../../rbac/services/authorization.service';
import { EntitlementsService } from '../../saas/core/entitlements.service';
import { PermissionKey } from '../../rbac/constants/permissions.constant';
import { hasOptions } from '../../custom-fields/custom-field-types';
import {
  RESOURCE_CUSTOM_FIELD_TYPES,
  isSafeResourceFieldEvolution,
  normalizeResourceFieldConfig,
  slugifyResourceKey,
} from '../resources.constants';
import { ResourceConfigService } from './resource-config.service';
import {
  CreateRecordTypeDto,
  CreateResourceFieldDto,
  ReorderResourceFieldsDto,
  UpdateRecordTypeDto,
  UpdateResourceFieldDto,
} from '../dto/resource-records.dto';

const parseJson = <T>(raw: string | null | undefined, fallback: T): T => {
  if (!raw) return fallback;
  try {
    return (JSON.parse(raw) as T) ?? fallback;
  } catch {
    return fallback;
  }
};

@Injectable()
export class ResourceTypesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authz: AuthorizationService,
    private readonly entitlements: EntitlementsService,
    private readonly audit: AuditService,
    private readonly config: ResourceConfigService,
  ) {}

  async listRecordTypes(actorId: string, workspaceId: string, includeArchived = false) {
    await this.authz.assertAnyPermission(
      actorId,
      [PermissionKey.RECORDS_TYPES_READ, PermissionKey.RECORDS_READ, PermissionKey.RECORDS_TYPES_MANAGE],
      { workspaceId },
    );

    const rows = await this.prisma.resourceRecordType.findMany({
      where: {
        workspaceId,
        ...(includeArchived ? {} : { status: 'ACTIVE' }),
      },
      include: {
        _count: {
          select: {
            records: true,
            fields: true,
          },
        },
      },
      orderBy: [{ isSystemTemplate: 'desc' }, { singularName: 'asc' }],
    });

    return rows.map((r) => ({
      ...r,
      recordCount: r._count.records,
      fieldCount: r._count.fields,
    }));
  }

  async getRecordType(actorId: string, workspaceId: string, id: string) {
    await this.authz.assertAnyPermission(
      actorId,
      [PermissionKey.RECORDS_TYPES_READ, PermissionKey.RECORDS_READ, PermissionKey.RECORDS_TYPES_MANAGE],
      { workspaceId },
    );

    const rt = await this.prisma.resourceRecordType.findFirst({
      where: { id, workspaceId },
      include: {
        fields: { orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }] },
        _count: { select: { records: true } },
      },
    });
    if (!rt) throw new NotFoundException({ code: 'RECORD_TYPE_NOT_FOUND', message: 'Record type not found.' });
    return rt;
  }

  async createRecordType(actorId: string, workspaceId: string, dto: CreateRecordTypeDto) {
    await this.authz.assertPermission(actorId, PermissionKey.RECORDS_TYPES_MANAGE, { workspaceId });
    await this.config.assertFeatureActive(workspaceId, 'records', 'records_types');
    await this.entitlements.assertCapacity(workspaceId, 'records_types_max');

    const singularName = dto.singularName.trim();
    const pluralName = dto.pluralName.trim();
    const key = dto.key ? dto.key.trim().toLowerCase() : slugifyResourceKey(pluralName || singularName, 'records');
    const codePrefix = (dto.codePrefix || key.slice(0, 4)).toUpperCase().replace(/[^A-Z0-9]/g, '') || 'REC';

    const existing = await this.prisma.resourceRecordType.findUnique({
      where: { workspaceId_key: { workspaceId, key } },
    });
    if (existing) {
      throw new ConflictException({
        code: 'DUPLICATE_RECORD_TYPE_KEY',
        message: `A record type with key "${key}" already exists in this workspace.`,
      });
    }

    const created = await this.prisma.resourceRecordType.create({
      data: {
        workspaceId,
        key,
        singularName,
        pluralName,
        description: dto.description?.trim() || null,
        icon: dto.icon || 'Database',
        color: dto.color || '#4f46e5',
        codePrefix,
        enableHierarchy: Boolean(dto.enableHierarchy),
        allowDuplicateNames: dto.allowDuplicateNames ?? true,
        showInNavigation: dto.showInNavigation ?? true,
        createdBy: actorId,
      },
    });

    await this.audit.logEvent({
      userId: actorId,
      workspaceId,
      action: 'resources.record_type.created',
      resourceType: 'resource_record_type',
      resourceId: created.id,
      newValues: { key: created.key, singularName: created.singularName, pluralName: created.pluralName },
    });

    return created;
  }

  async updateRecordType(actorId: string, workspaceId: string, id: string, dto: UpdateRecordTypeDto) {
    await this.authz.assertPermission(actorId, PermissionKey.RECORDS_TYPES_MANAGE, { workspaceId });
    await this.config.assertFeatureActive(workspaceId, 'records', 'records_types');

    const existing = await this.prisma.resourceRecordType.findFirst({ where: { id, workspaceId } });
    if (!existing) throw new NotFoundException({ code: 'RECORD_TYPE_NOT_FOUND', message: 'Record type not found.' });
    if (dto.expectedVersion !== undefined && existing.version !== dto.expectedVersion) {
      throw new ConflictException({ code: 'RECORD_TYPE_VERSION_CONFLICT', message: 'Record type changed concurrently.' });
    }

    const updated = await this.prisma.resourceRecordType.update({
      where: { id },
      data: {
        ...(dto.singularName !== undefined ? { singularName: dto.singularName.trim() } : {}),
        ...(dto.pluralName !== undefined ? { pluralName: dto.pluralName.trim() } : {}),
        ...(dto.description !== undefined ? { description: dto.description?.trim() || null } : {}),
        ...(dto.icon !== undefined ? { icon: dto.icon } : {}),
        ...(dto.color !== undefined ? { color: dto.color } : {}),
        ...(dto.codePrefix !== undefined
          ? { codePrefix: dto.codePrefix.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12) || existing.codePrefix }
          : {}),
        ...(dto.enableHierarchy !== undefined ? { enableHierarchy: dto.enableHierarchy } : {}),
        ...(dto.allowDuplicateNames !== undefined ? { allowDuplicateNames: dto.allowDuplicateNames } : {}),
        ...(dto.showInNavigation !== undefined ? { showInNavigation: dto.showInNavigation } : {}),
        updatedBy: actorId,
        version: { increment: 1 },
      },
    });

    await this.audit.logEvent({
      userId: actorId,
      workspaceId,
      action: 'resources.record_type.updated',
      resourceType: 'resource_record_type',
      resourceId: id,
      newValues: dto as any,
    });

    return updated;
  }

  async archiveRecordType(actorId: string, workspaceId: string, id: string) {
    await this.authz.assertPermission(actorId, PermissionKey.RECORDS_TYPES_MANAGE, { workspaceId });
    const existing = await this.prisma.resourceRecordType.findFirst({ where: { id, workspaceId } });
    if (!existing) throw new NotFoundException({ code: 'RECORD_TYPE_NOT_FOUND', message: 'Record type not found.' });

    const updated = await this.prisma.resourceRecordType.update({
      where: { id },
      data: { status: 'ARCHIVED', archivedAt: new Date(), updatedBy: actorId, version: { increment: 1 } },
    });

    await this.audit.logEvent({
      userId: actorId,
      workspaceId,
      action: 'resources.record_type.archived',
      resourceType: 'resource_record_type',
      resourceId: id,
    });
    return updated;
  }

  async restoreRecordType(actorId: string, workspaceId: string, id: string) {
    await this.authz.assertPermission(actorId, PermissionKey.RECORDS_TYPES_MANAGE, { workspaceId });
    await this.entitlements.assertCapacity(workspaceId, 'records_types_max');
    const existing = await this.prisma.resourceRecordType.findFirst({ where: { id, workspaceId } });
    if (!existing) throw new NotFoundException({ code: 'RECORD_TYPE_NOT_FOUND', message: 'Record type not found.' });

    return this.prisma.resourceRecordType.update({
      where: { id },
      data: { status: 'ACTIVE', archivedAt: null, updatedBy: actorId, version: { increment: 1 } },
    });
  }

  // ---------------------------------------------------------------------------
  // Typed Custom Field Definitions (shared across Record Types, Items, Variants)
  // ---------------------------------------------------------------------------

  async listFieldDefinitions(
    actorId: string,
    workspaceId: string,
    filters: { scopeKind?: string; recordTypeId?: string; includeArchived?: boolean } = {},
  ) {
    await this.authz.assertAnyPermission(
      actorId,
      [
        PermissionKey.RECORDS_READ,
        PermissionKey.RECORDS_TYPES_READ,
        PermissionKey.RECORDS_FIELDS_MANAGE,
        PermissionKey.INVENTORY_READ,
      ],
      { workspaceId },
    );

    const secCtx = await this.authz.getSecurityContext(actorId, workspaceId);
    const actorRoleKey = secCtx.role?.key || null;

    const defs = await this.prisma.resourceFieldDefinition.findMany({
      where: {
        workspaceId,
        ...(filters.scopeKind ? { scopeKind: filters.scopeKind } : {}),
        ...(filters.recordTypeId ? { recordTypeId: filters.recordTypeId } : {}),
        ...(filters.includeArchived ? {} : { status: 'ACTIVE' }),
      },
      include: { _count: { select: { values: true } } },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
    });

    const canManageFields =
      secCtx.isOwner || (secCtx.effectivePermissions || []).includes(PermissionKey.RECORDS_FIELDS_MANAGE);

    return defs
      .filter((d) => {
        if (secCtx.isOwner || canManageFields) return true;
        const viewRoles = parseJson<string[] | null>(d.viewRoleKeys, null);
        if (!viewRoles || viewRoles.length === 0) return true;
        return Boolean(actorRoleKey && viewRoles.includes(actorRoleKey));
      })
      .map((d) => ({
        ...d,
        config: parseJson<Record<string, unknown>>(d.configJson, {}),
        options: parseJson<Array<Record<string, unknown>>>(d.optionsJson, []),
        viewRoleKeysList: parseJson<string[] | null>(d.viewRoleKeys, null),
        editRoleKeysList: parseJson<string[] | null>(d.editRoleKeys, null),
        populatedCount: d._count.values,
      }));
  }

  async createFieldDefinition(actorId: string, workspaceId: string, dto: CreateResourceFieldDto) {
    await this.authz.assertPermission(actorId, PermissionKey.RECORDS_FIELDS_MANAGE, { workspaceId });
    await this.config.assertFeatureActive(
      workspaceId,
      dto.scopeKind === 'RECORD_TYPE' ? 'records' : 'inventory',
    );
    await this.entitlements.assertCapacity(workspaceId, 'records_custom_fields_max');

    if (!RESOURCE_CUSTOM_FIELD_TYPES.includes(dto.fieldType)) {
      throw new BadRequestException({
        code: 'INVALID_FIELD_TYPE',
        message: `Unsupported field type "${dto.fieldType}".`,
      });
    }

    if (dto.scopeKind === 'RECORD_TYPE') {
      if (!dto.recordTypeId) {
        throw new BadRequestException({ code: 'RECORD_TYPE_REQUIRED', message: 'recordTypeId is required for RECORD_TYPE fields.' });
      }
      const rt = await this.prisma.resourceRecordType.findFirst({
        where: { id: dto.recordTypeId, workspaceId },
      });
      if (!rt) throw new NotFoundException({ code: 'RECORD_TYPE_NOT_FOUND', message: 'Record type not found.' });
    } else if (dto.recordTypeId) {
      throw new BadRequestException({
        code: 'RECORD_TYPE_NOT_ALLOWED',
        message: 'recordTypeId is only valid when scopeKind is RECORD_TYPE.',
      });
    }

    const key = dto.key ? dto.key.trim().toLowerCase() : slugifyResourceKey(dto.label, 'field');
    const existing = await this.prisma.resourceFieldDefinition.findFirst({
      where: {
        workspaceId,
        scopeKind: dto.scopeKind,
        recordTypeId: dto.recordTypeId ?? null,
        key,
      },
    });
    if (existing) {
      throw new ConflictException({
        code: 'DUPLICATE_FIELD_KEY',
        message: `Field key "${key}" already exists in this scope.`,
      });
    }

    const normalizedConfig = normalizeResourceFieldConfig(dto.fieldType, dto.config);
    let optionsJson: string | null = null;
    if (hasOptions(dto.fieldType)) {
      const opts = (dto.options || []).map((o) => ({
        key: slugifyResourceKey(o.key || o.label),
        label: o.label.trim().slice(0, 120),
        color: o.color || '#64748b',
        isActive: o.isActive !== false,
      }));
      if (opts.length === 0) {
        throw new BadRequestException({
          code: 'FIELD_OPTIONS_REQUIRED',
          message: 'Select fields require at least one option.',
        });
      }
      optionsJson = JSON.stringify(opts);
    }

    const created = await this.prisma.resourceFieldDefinition.create({
      data: {
        workspaceId,
        scopeKind: dto.scopeKind,
        recordTypeId: dto.recordTypeId || null,
        key,
        label: dto.label.trim(),
        description: dto.description?.trim() || null,
        placeholder: dto.placeholder?.trim() || null,
        fieldType: dto.fieldType,
        configJson: JSON.stringify(normalizedConfig),
        optionsJson,
        defaultValue: dto.defaultValue ?? null,
        isRequired: Boolean(dto.isRequired),
        isUnique: Boolean(dto.isUnique),
        isFilterable: dto.isFilterable ?? true,
        isSearchable: dto.isSearchable ?? true,
        includeInExports: dto.includeInExports ?? true,
        viewRoleKeys: dto.viewRoleKeys ? JSON.stringify(dto.viewRoleKeys) : null,
        editRoleKeys: dto.editRoleKeys ? JSON.stringify(dto.editRoleKeys) : null,
        sortOrder: dto.sortOrder ?? 0,
        createdBy: actorId,
      },
    });

    await this.audit.logEvent({
      userId: actorId,
      workspaceId,
      action: 'resources.field_definition.created',
      resourceType: 'resource_field_definition',
      resourceId: created.id,
      newValues: { key: created.key, scopeKind: created.scopeKind, fieldType: created.fieldType },
    });

    return created;
  }

  async updateFieldDefinition(actorId: string, workspaceId: string, id: string, dto: UpdateResourceFieldDto) {
    await this.authz.assertPermission(actorId, PermissionKey.RECORDS_FIELDS_MANAGE, { workspaceId });

    const existing = await this.prisma.resourceFieldDefinition.findFirst({
      where: { id, workspaceId },
      include: { _count: { select: { values: true } } },
    });
    if (!existing) throw new NotFoundException({ code: 'FIELD_NOT_FOUND', message: 'Field definition not found.' });

    if (dto.expectedVersion !== undefined && existing.version !== dto.expectedVersion) {
      throw new ConflictException({ code: 'FIELD_VERSION_CONFLICT', message: 'Field changed concurrently.' });
    }

    const nextFieldType = dto.fieldType || existing.fieldType;
    if (dto.fieldType && dto.fieldType !== existing.fieldType) {
      if (!RESOURCE_CUSTOM_FIELD_TYPES.includes(dto.fieldType)) {
        throw new BadRequestException({ code: 'INVALID_FIELD_TYPE', message: `Unsupported field type "${dto.fieldType}".` });
      }
      if (existing._count.values > 0 && !isSafeResourceFieldEvolution(existing.fieldType, dto.fieldType)) {
        throw new ConflictException({
          code: 'UNSAFE_FIELD_TYPE_EVOLUTION',
          message: `Cannot change "${existing.label}" from ${existing.fieldType} to ${dto.fieldType} while ${existing._count.values} record value(s) exist.`,
          populatedCount: existing._count.values,
        });
      }
    }

    const nextConfig =
      dto.config !== undefined
        ? JSON.stringify(normalizeResourceFieldConfig(nextFieldType, dto.config))
        : existing.configJson;

    const nextOptions =
      dto.options !== undefined
        ? JSON.stringify(
            dto.options.map((o) => ({
              key: slugifyResourceKey(o.key || o.label),
              label: o.label.trim().slice(0, 120),
              color: o.color || '#64748b',
              isActive: o.isActive !== false,
            })),
          )
        : existing.optionsJson;

    const updated = await this.prisma.resourceFieldDefinition.update({
      where: { id },
      data: {
        ...(dto.label !== undefined ? { label: dto.label.trim() } : {}),
        ...(dto.description !== undefined ? { description: dto.description?.trim() || null } : {}),
        ...(dto.placeholder !== undefined ? { placeholder: dto.placeholder?.trim() || null } : {}),
        ...(dto.fieldType !== undefined ? { fieldType: dto.fieldType } : {}),
        configJson: nextConfig,
        optionsJson: nextOptions,
        ...(dto.defaultValue !== undefined ? { defaultValue: dto.defaultValue } : {}),
        ...(dto.isRequired !== undefined ? { isRequired: dto.isRequired } : {}),
        ...(dto.isUnique !== undefined ? { isUnique: dto.isUnique } : {}),
        ...(dto.isFilterable !== undefined ? { isFilterable: dto.isFilterable } : {}),
        ...(dto.isSearchable !== undefined ? { isSearchable: dto.isSearchable } : {}),
        ...(dto.includeInExports !== undefined ? { includeInExports: dto.includeInExports } : {}),
        ...(dto.viewRoleKeys !== undefined
          ? { viewRoleKeys: dto.viewRoleKeys ? JSON.stringify(dto.viewRoleKeys) : null }
          : {}),
        ...(dto.editRoleKeys !== undefined
          ? { editRoleKeys: dto.editRoleKeys ? JSON.stringify(dto.editRoleKeys) : null }
          : {}),
        ...(dto.sortOrder !== undefined ? { sortOrder: dto.sortOrder } : {}),
        updatedBy: actorId,
        version: { increment: 1 },
      },
    });

    await this.audit.logEvent({
      userId: actorId,
      workspaceId,
      action: 'resources.field_definition.updated',
      resourceType: 'resource_field_definition',
      resourceId: id,
      newValues: { label: updated.label, fieldType: updated.fieldType },
    });
    return updated;
  }

  async reorderFields(actorId: string, workspaceId: string, dto: ReorderResourceFieldsDto) {
    await this.authz.assertPermission(actorId, PermissionKey.RECORDS_FIELDS_MANAGE, { workspaceId });
    const owned = await this.prisma.resourceFieldDefinition.findMany({
      where: { workspaceId, id: { in: dto.fieldIds } },
      select: { id: true },
    });
    if (owned.length !== new Set(dto.fieldIds).size) {
      throw new NotFoundException({ code: 'FIELD_NOT_FOUND', message: 'One or more field IDs were not found in this workspace.' });
    }
    await this.prisma.$transaction(
      dto.fieldIds.map((id, idx) =>
        this.prisma.resourceFieldDefinition.update({
          where: { id },
          data: { sortOrder: idx + 1 },
        }),
      ),
    );
    return { reordered: dto.fieldIds.length };
  }

  async archiveFieldDefinition(actorId: string, workspaceId: string, id: string) {
    await this.authz.assertPermission(actorId, PermissionKey.RECORDS_FIELDS_MANAGE, { workspaceId });
    const existing = await this.prisma.resourceFieldDefinition.findFirst({ where: { id, workspaceId } });
    if (!existing) throw new NotFoundException({ code: 'FIELD_NOT_FOUND', message: 'Field definition not found.' });
    return this.prisma.resourceFieldDefinition.update({
      where: { id },
      data: { status: 'ARCHIVED', archivedAt: new Date(), updatedBy: actorId, version: { increment: 1 } },
    });
  }
}
