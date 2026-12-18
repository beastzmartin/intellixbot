import { Prisma } from '@prisma/client';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../../../core/database/prisma.service';
import { dec, decToNum } from '../../../common/utils/decimal.util';
import { AuditService } from '../../audit/audit.service';
import { AuthorizationService } from '../../rbac/services/authorization.service';
import { TenantSecurityService } from '../../rbac/services/tenant-security.service';
import { EntitlementsService } from '../../saas/core/entitlements.service';
import { PermissionKey } from '../../rbac/constants/permissions.constant';
import { ResourceConfigService } from '../../resources/services/resource-config.service';
import { slugifyResourceKey } from '../../resources/resources.constants';
import {
  CreateResourceLocationDto,
  UpdateResourceLocationDto,
  UpsertItemLocationConfigDto,
} from '../dto/inventory.dto';

const MAX_LOCATION_DEPTH = 10;

const parseJson = <T>(raw: string | null | undefined, fallback: T): T => {
  if (!raw) return fallback;
  try {
    return (JSON.parse(raw) as T) ?? fallback;
  } catch {
    return fallback;
  }
};

@Injectable()
export class ResourceLocationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authz: AuthorizationService,
    private readonly tenantSecurity: TenantSecurityService,
    private readonly entitlements: EntitlementsService,
    private readonly audit: AuditService,
    private readonly config: ResourceConfigService,
  ) {}

  private canAccessLocation(isOwner: boolean, roleKey: string | null, allowedRoleKeysJson: string | null | undefined): boolean {
    if (isOwner) return true;
    const allowed = parseJson<string[] | null>(allowedRoleKeysJson, null);
    if (!allowed || allowed.length === 0) return true;
    return Boolean(roleKey && allowed.includes(roleKey));
  }

  async listLocationsTree(actorId: string, workspaceId: string, includeArchived = false) {
    await this.authz.assertPermission(actorId, PermissionKey.INVENTORY_LOCATIONS_READ, { workspaceId });
    await this.config.assertFeatureActive(workspaceId, 'inventory', 'inventory_locations');

    const secCtx = await this.authz.getSecurityContext(actorId, workspaceId);
    const roleKey = secCtx.role?.key || null;

    const rows = await this.prisma.resourceLocation.findMany({
      where: {
        workspaceId,
        ...(includeArchived ? {} : { status: { not: 'ARCHIVED' } }),
      },
      include: {
        department: { select: { id: true, name: true } },
        _count: { select: { itemConfigs: true, children: true } },
      },
      orderBy: [{ depth: 'asc' }, { isDefault: 'desc' }, { name: 'asc' }],
    });

    return rows
      .filter((l) => this.canAccessLocation(secCtx.isOwner, roleKey, l.allowedRoleKeys))
      .map((l) => ({
        ...l,
        allowedRoleKeysList: parseJson<string[] | null>(l.allowedRoleKeys, null),
        itemCount: l._count.itemConfigs,
        childCount: l._count.children,
      }));
  }

  async getLocation(actorId: string, workspaceId: string, id: string) {
    await this.authz.assertPermission(actorId, PermissionKey.INVENTORY_LOCATIONS_READ, { workspaceId });
    await this.config.assertFeatureActive(workspaceId, 'inventory', 'inventory_locations');

    const secCtx = await this.authz.getSecurityContext(actorId, workspaceId);
    const loc = await this.prisma.resourceLocation.findFirst({
      where: { id, workspaceId },
      include: {
        parent: { select: { id: true, code: true, name: true, locationType: true } },
        children: { where: { status: { not: 'ARCHIVED' } }, orderBy: [{ name: 'asc' }] },
        department: { select: { id: true, name: true } },
        itemConfigs: {
          include: {
            item: { select: { id: true, itemCode: true, name: true, classification: true } },
            variant: { select: { id: true, variantCode: true, name: true } },
          },
        },
      },
    });
    if (!loc) throw new NotFoundException({ code: 'LOCATION_NOT_FOUND', message: 'Location not found in workspace.' });
    if (!this.canAccessLocation(secCtx.isOwner, secCtx.role?.key || null, loc.allowedRoleKeys)) {
      throw new ForbiddenException({
        code: 'LOCATION_ACCESS_DENIED',
        message: 'Your role is not permitted to access this location.',
      });
    }
    return loc;
  }

  async createLocation(actorId: string, workspaceId: string, dto: CreateResourceLocationDto) {
    await this.authz.assertPermission(actorId, PermissionKey.INVENTORY_LOCATIONS_MANAGE, { workspaceId });
    await this.config.assertFeatureActive(workspaceId, 'inventory', 'inventory_locations');
    await this.entitlements.assertCapacity(workspaceId, 'inventory_locations_max');

    if (dto.departmentId) {
      await this.tenantSecurity.assertEntitiesBelongToWorkspace(workspaceId, [
        { model: 'department', ids: [dto.departmentId], field: 'departmentId', requireNotDeleted: true },
      ]);
    }
    if (dto.managerUserId) {
      await this.tenantSecurity.assertUsersActiveInWorkspace(workspaceId, [dto.managerUserId]);
    }
    if (dto.hrmsBranchId) {
      const br = await this.prisma.hrmsBranch.findFirst({ where: { id: dto.hrmsBranchId, workspaceId, deletedAt: null } });
      if (!br) throw new NotFoundException({ code: 'HRMS_BRANCH_NOT_FOUND', message: 'HRMS branch not found in workspace.' });
    }
    if (dto.workspaceLocationId) {
      const wl = await this.prisma.workspaceLocation.findFirst({ where: { id: dto.workspaceLocationId, workspaceId, archivedAt: null } });
      if (!wl) throw new NotFoundException({ code: 'WORKSPACE_LOCATION_NOT_FOUND', message: 'Saved place not found in workspace.' });
    }

    const name = dto.name.trim();
    const slugSegment = slugifyResourceKey(name, 'loc').replace(/_/g, '-');

    const created = await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`resloc:${workspaceId}`}))`;

      let parentPath = '';
      let depth = 0;
      if (dto.parentId) {
        const parent = await tx.resourceLocation.findFirst({
          where: { id: dto.parentId, workspaceId, status: { not: 'ARCHIVED' } },
        });
        if (!parent) throw new NotFoundException({ code: 'PARENT_LOCATION_NOT_FOUND', message: 'Parent location not found.' });
        depth = parent.depth + 1;
        if (depth > MAX_LOCATION_DEPTH) {
          throw new BadRequestException({ code: 'LOCATION_MAX_DEPTH', message: `Location hierarchy cannot exceed depth ${MAX_LOCATION_DEPTH}.` });
        }
        parentPath = parent.path;
      }

      const code = dto.code
        ? dto.code.trim().toUpperCase()
        : await this.config.nextSequenceNumber(workspaceId, 'RESOURCE_LOCATION', 'LOC', 3, tx);

      if (dto.isDefault) {
        await tx.resourceLocation.updateMany({
          where: { workspaceId, isDefault: true },
          data: { isDefault: false },
        });
      }

      return tx.resourceLocation
        .create({
          data: {
            workspaceId,
            parentId: dto.parentId || null,
            code,
            name,
            locationType: dto.locationType,
            path: parentPath ? `${parentPath}/${slugSegment}` : `/${slugSegment}`,
            depth,
            isStockHolding: dto.isStockHolding ?? !['ZONE', 'AISLE'].includes(dto.locationType),
            isDefault: Boolean(dto.isDefault),
            addressLine: dto.addressLine?.trim() || null,
            city: dto.city?.trim() || null,
            state: dto.state?.trim() || null,
            country: dto.country?.trim() || null,
            postalCode: dto.postalCode?.trim() || null,
            hrmsBranchId: dto.hrmsBranchId || null,
            workspaceLocationId: dto.workspaceLocationId || null,
            departmentId: dto.departmentId || null,
            managerUserId: dto.managerUserId || null,
            allowedRoleKeys: dto.allowedRoleKeys ? JSON.stringify(dto.allowedRoleKeys) : null,
            notes: dto.notes?.trim() || null,
            createdBy: actorId,
          },
        })
        .catch((err: any) => {
          if (err?.code === 'P2002') {
            throw new ConflictException({ code: 'DUPLICATE_LOCATION_CODE', message: `Location code "${code}" already exists in workspace.` });
          }
          throw err;
        });
    });

    await this.audit.logEvent({
      userId: actorId,
      workspaceId,
      action: 'inventory.location.created',
      resourceType: 'resource_location',
      resourceId: created.id,
      newValues: { code: created.code, name: created.name, locationType: created.locationType },
    });

    return created;
  }

  async updateLocation(actorId: string, workspaceId: string, id: string, dto: UpdateResourceLocationDto) {
    await this.authz.assertPermission(actorId, PermissionKey.INVENTORY_LOCATIONS_MANAGE, { workspaceId });
    await this.config.assertFeatureActive(workspaceId, 'inventory', 'inventory_locations');

    const updated = await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`resloc:${workspaceId}`}))`;

      const existing = await tx.resourceLocation.findFirst({ where: { id, workspaceId } });
      if (!existing) throw new NotFoundException({ code: 'LOCATION_NOT_FOUND', message: 'Location not found.' });
      if (dto.expectedVersion !== undefined && existing.version !== dto.expectedVersion) {
        throw new ConflictException({ code: 'LOCATION_VERSION_CONFLICT', message: 'Location changed concurrently.' });
      }
      if (dto.isStockHolding === false && existing.isStockHolding) {
        await tx.$queryRaw`SELECT "id" FROM "resource_locations" WHERE "id" = ${id} FOR UPDATE`;
        await this.assertNoStockAtLocationTx(tx, workspaceId, id, 'changed into a grouping location');
      }

      const nextParentId = dto.parentId !== undefined ? dto.parentId : existing.parentId;
      if (nextParentId === id) {
        throw new ConflictException({ code: 'LOCATION_CYCLE_DETECTED', message: 'Location cannot be its own parent.' });
      }

      let parentPath = '';
      let nextDepth = 0;
      if (nextParentId) {
        let cur: string | null = nextParentId;
        let steps = 0;
        const chain: Array<{ slug: string }> = [];
        while (cur && steps <= MAX_LOCATION_DEPTH + 2) {
          if (cur === id) {
            throw new ConflictException({ code: 'LOCATION_CYCLE_DETECTED', message: 'Moving location under its descendant creates a cycle.' });
          }
          const node: { id: string; name: string; parentId: string | null } | null = await tx.resourceLocation.findFirst({
            where: { id: cur, workspaceId },
            select: { id: true, name: true, parentId: true },
          });
          if (!node) throw new NotFoundException({ code: 'PARENT_LOCATION_NOT_FOUND', message: 'Parent location not found.' });
          chain.unshift({ slug: slugifyResourceKey(node.name, 'loc').replace(/_/g, '-') });
          cur = node.parentId;
          steps += 1;
        }
        nextDepth = chain.length;
        if (nextDepth > MAX_LOCATION_DEPTH) {
          throw new BadRequestException({ code: 'LOCATION_MAX_DEPTH', message: `Location hierarchy depth exceeds ${MAX_LOCATION_DEPTH}.` });
        }
        parentPath = '/' + chain.map((c) => c.slug).join('/');
      }

      const nextName = dto.name !== undefined ? dto.name.trim() : existing.name;
      const slugSeg = slugifyResourceKey(nextName, 'loc').replace(/_/g, '-');
      const nextPath = parentPath ? `${parentPath}/${slugSeg}` : `/${slugSeg}`;

      if (dto.isDefault) {
        await tx.resourceLocation.updateMany({
          where: { workspaceId, isDefault: true, id: { not: id } },
          data: { isDefault: false },
        });
      }

      const res = await tx.resourceLocation.update({
        where: { id },
        data: {
          parentId: nextParentId,
          name: nextName,
          path: nextPath,
          depth: nextDepth,
          ...(dto.locationType !== undefined ? { locationType: dto.locationType } : {}),
          ...(dto.isStockHolding !== undefined ? { isStockHolding: dto.isStockHolding } : {}),
          ...(dto.isDefault !== undefined ? { isDefault: dto.isDefault } : {}),
          ...(dto.status !== undefined ? { status: dto.status } : {}),
          ...(dto.addressLine !== undefined ? { addressLine: dto.addressLine?.trim() || null } : {}),
          ...(dto.city !== undefined ? { city: dto.city?.trim() || null } : {}),
          ...(dto.state !== undefined ? { state: dto.state?.trim() || null } : {}),
          ...(dto.country !== undefined ? { country: dto.country?.trim() || null } : {}),
          ...(dto.postalCode !== undefined ? { postalCode: dto.postalCode?.trim() || null } : {}),
          ...(dto.allowedRoleKeys !== undefined
            ? { allowedRoleKeys: dto.allowedRoleKeys ? JSON.stringify(dto.allowedRoleKeys) : null }
            : {}),
          ...(dto.notes !== undefined ? { notes: dto.notes?.trim() || null } : {}),
          updatedBy: actorId,
          version: { increment: 1 },
        },
      });

      if (existing.path !== nextPath || existing.depth !== nextDepth) {
        const children = await tx.resourceLocation.findMany({
          where: { workspaceId, path: { startsWith: `${existing.path}/` } },
        });
        for (const ch of children) {
          const suffix = ch.path.slice(existing.path.length);
          const relDepth = suffix.split('/').filter(Boolean).length;
          await tx.resourceLocation.update({
            where: { id: ch.id },
            data: { path: `${nextPath}${suffix}`, depth: nextDepth + relDepth },
          });
        }
      }

      return res;
    });

    await this.audit.logEvent({
      userId: actorId,
      workspaceId,
      action: 'inventory.location.updated',
      resourceType: 'resource_location',
      resourceId: id,
    });
    return updated;
  }

  async archiveLocation(actorId: string, workspaceId: string, id: string) {
    await this.authz.assertPermission(actorId, PermissionKey.INVENTORY_LOCATIONS_MANAGE, { workspaceId });
    const [loc, activeChildren, activeConfigs] = await Promise.all([
      this.prisma.resourceLocation.findFirst({ where: { id, workspaceId } }),
      this.prisma.resourceLocation.count({ where: { workspaceId, parentId: id, status: { not: 'ARCHIVED' } } }),
      this.prisma.itemLocationConfig.count({ where: { workspaceId, locationId: id, isEnabled: true } }),
    ]);
    if (!loc) throw new NotFoundException({ code: 'LOCATION_NOT_FOUND', message: 'Location not found.' });
    if (activeChildren > 0) {
      throw new ConflictException({ code: 'LOCATION_HAS_CHILDREN', message: 'Archive or move child locations first.' });
    }
    if (activeConfigs > 0) {
      throw new ConflictException({ code: 'LOCATION_HAS_ITEM_CONFIGS', message: 'Disable or reassign item location configurations before archiving.' });
    }
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "resource_locations" WHERE "id" = ${id} AND "workspace_id" = ${workspaceId} FOR UPDATE`;
      await this.assertNoStockAtLocationTx(tx, workspaceId, id, 'archived');
      return tx.resourceLocation.update({
        where: { id },
        data: { status: 'ARCHIVED', isDefault: false, archivedAt: new Date(), updatedBy: actorId, version: { increment: 1 } },
      });
    });
  }

  /** Master Prompt 02: a location holding stock, transit or reservations cannot stop holding stock. */
  private async assertNoStockAtLocationTx(tx: Prisma.TransactionClient, workspaceId: string, locationId: string, verb: string) {
    const [r] = await tx.$queryRaw<Array<{ qty: string; open: number }>>`
      SELECT (SELECT COALESCE(SUM("quantity"), 0)::text FROM "inventory_balances" WHERE "workspace_id" = ${workspaceId} AND "location_id" = ${locationId}) AS qty,
             (SELECT COUNT(*)::int FROM "inventory_transfers" WHERE "workspace_id" = ${workspaceId}
                AND ("source_location_id" = ${locationId} OR "destination_location_id" = ${locationId})
                AND "status" NOT IN ('RECEIVED', 'CANCELLED', 'CLOSED')) AS open`;
    if (Number(r?.qty ?? 0) !== 0 || (r?.open ?? 0) > 0) {
      throw new ConflictException({
        code: 'LOCATION_HAS_STOCK',
        message: `This location still holds stock or has open transfers, so it cannot be ${verb}. Move or adjust the stock first.`,
      });
    }
  }

  // ---------------------------------------------------------------------------
  // Per-Item / Per-Variant Location Planning Configs
  // ---------------------------------------------------------------------------

  async upsertItemLocationConfig(actorId: string, workspaceId: string, itemId: string, dto: UpsertItemLocationConfigDto) {
    await this.authz.assertPermission(actorId, PermissionKey.INVENTORY_LOCATIONS_MANAGE, { workspaceId });
    await this.config.assertFeatureActive(workspaceId, 'inventory', 'inventory_locations');

    const [item, location] = await Promise.all([
      this.prisma.inventoryItem.findFirst({ where: { id: itemId, workspaceId, status: { not: 'ARCHIVED' } } }),
      this.prisma.resourceLocation.findFirst({ where: { id: dto.locationId, workspaceId, status: 'ACTIVE' } }),
    ]);
    if (!item) throw new NotFoundException({ code: 'ITEM_NOT_FOUND', message: 'Inventory item not found.' });
    if (!location) throw new NotFoundException({ code: 'LOCATION_NOT_FOUND', message: 'Active location not found.' });
    if (!location.isStockHolding) {
      throw new BadRequestException({
        code: 'LOCATION_NOT_STOCK_HOLDING',
        message: `Location "${location.name}" is marked as structural-only and cannot hold stockable items.`,
      });
    }
    if (dto.variantId) {
      const v = await this.prisma.inventoryVariant.findFirst({ where: { id: dto.variantId, itemId, workspaceId } });
      if (!v) throw new NotFoundException({ code: 'VARIANT_NOT_FOUND', message: 'Variant not found.' });
    }

    const parseDec = (val?: string) => {
      if (val === undefined || val === null || val === '') return null;
      const d = dec(val);
      if (!d.isFinite() || d.lt(0)) {
        throw new BadRequestException({ code: 'NEGATIVE_THRESHOLD', message: 'Thresholds must be non-negative decimals.' });
      }
      return d;
    };
    const minT = parseDec(dto.minThreshold);
    const maxT = parseDec(dto.maxThreshold);
    const reorderT = parseDec(dto.reorderPoint);
    if (minT && maxT && minT.gt(maxT)) {
      throw new BadRequestException({ code: 'INVALID_THRESHOLD_RANGE', message: 'Minimum threshold cannot exceed maximum threshold.' });
    }

    const existing = await this.prisma.itemLocationConfig.findFirst({
      where: {
        workspaceId,
        itemId,
        variantId: dto.variantId ?? null,
        locationId: dto.locationId,
      },
    });

    const saved = existing
      ? await this.prisma.itemLocationConfig.update({
          where: { id: existing.id },
          data: {
            isEnabled: dto.isEnabled ?? true,
            isDefault: Boolean(dto.isDefault),
            preferredBinCode: dto.preferredBinCode?.trim() || null,
            minThreshold: minT,
            maxThreshold: maxT,
            reorderPoint: reorderT,
            notes: dto.notes?.trim() || null,
            updatedBy: actorId,
          },
        })
      : await this.prisma.itemLocationConfig.create({
          data: {
            workspaceId,
            itemId,
            variantId: dto.variantId || null,
            locationId: dto.locationId,
            isEnabled: dto.isEnabled ?? true,
            isDefault: Boolean(dto.isDefault),
            preferredBinCode: dto.preferredBinCode?.trim() || null,
            minThreshold: minT,
            maxThreshold: maxT,
            reorderPoint: reorderT,
            notes: dto.notes?.trim() || null,
            createdBy: actorId,
          },
        });

    return {
      ...saved,
      minThreshold: saved.minThreshold !== null ? decToNum(saved.minThreshold, 4) : null,
      maxThreshold: saved.maxThreshold !== null ? decToNum(saved.maxThreshold, 4) : null,
      reorderPoint: saved.reorderPoint !== null ? decToNum(saved.reorderPoint, 4) : null,
    };
  }
}
