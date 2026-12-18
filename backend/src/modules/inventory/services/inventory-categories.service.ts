import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../../../core/database/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { AuthorizationService } from '../../rbac/services/authorization.service';
import { PermissionKey } from '../../rbac/constants/permissions.constant';
import { ResourceConfigService } from '../../resources/services/resource-config.service';
import { slugifyResourceKey } from '../../resources/resources.constants';
import { CreateInventoryCategoryDto, UpdateInventoryCategoryDto } from '../dto/inventory.dto';

const MAX_CATEGORY_DEPTH = 10;

@Injectable()
export class InventoryCategoriesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authz: AuthorizationService,
    private readonly audit: AuditService,
    private readonly config: ResourceConfigService,
  ) {}

  async listTree(actorId: string, workspaceId: string, includeArchived = false) {
    await this.authz.assertPermission(actorId, PermissionKey.INVENTORY_READ, { workspaceId });
    await this.config.assertFeatureActive(workspaceId, 'inventory', 'inventory_categories');

    const rows = await this.prisma.inventoryCategory.findMany({
      where: {
        workspaceId,
        ...(includeArchived ? {} : { status: 'ACTIVE' }),
      },
      include: {
        defaultUom: { select: { id: true, code: true, symbol: true, name: true } },
        _count: { select: { items: true, children: true } },
      },
      orderBy: [{ depth: 'asc' }, { sortOrder: 'asc' }, { name: 'asc' }],
    });

    return rows.map((r) => ({
      ...r,
      itemCount: r._count.items,
      childCount: r._count.children,
    }));
  }

  async createCategory(actorId: string, workspaceId: string, dto: CreateInventoryCategoryDto) {
    await this.authz.assertPermission(actorId, PermissionKey.INVENTORY_CATEGORIES_MANAGE, { workspaceId });
    await this.config.assertFeatureActive(workspaceId, 'inventory', 'inventory_categories');

    const name = dto.name.trim();
    const slug = slugifyResourceKey(name, 'category').replace(/_/g, '-');

    if (dto.defaultUomId) {
      const uom = await this.prisma.unitOfMeasure.findFirst({ where: { id: dto.defaultUomId, workspaceId } });
      if (!uom) throw new NotFoundException({ code: 'UOM_NOT_FOUND', message: 'Default UOM not found in workspace.' });
    }

    const created = await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`invcat:${workspaceId}`}))`;

      let parentPath = '';
      let depth = 0;
      if (dto.parentId) {
        const parent = await tx.inventoryCategory.findFirst({
          where: { id: dto.parentId, workspaceId, status: 'ACTIVE' },
        });
        if (!parent) {
          throw new NotFoundException({ code: 'PARENT_CATEGORY_NOT_FOUND', message: 'Parent category not found in workspace.' });
        }
        depth = parent.depth + 1;
        if (depth > MAX_CATEGORY_DEPTH) {
          throw new BadRequestException({ code: 'CATEGORY_MAX_DEPTH', message: `Category nesting cannot exceed depth ${MAX_CATEGORY_DEPTH}.` });
        }
        parentPath = parent.path;
      }

      const dup = await tx.inventoryCategory.findFirst({
        where: { workspaceId, parentId: dto.parentId ?? null, slug, status: 'ACTIVE' },
      });
      if (dup) {
        throw new ConflictException({
          code: 'DUPLICATE_CATEGORY',
          message: `Category "${name}" already exists under this parent.`,
        });
      }

      return tx.inventoryCategory.create({
        data: {
          workspaceId,
          parentId: dto.parentId || null,
          name,
          slug,
          code: dto.code?.trim().toUpperCase() || null,
          description: dto.description?.trim() || null,
          path: parentPath ? `${parentPath}/${slug}` : `/${slug}`,
          depth,
          defaultClassification: dto.defaultClassification || null,
          defaultTrackingMode: dto.defaultTrackingMode || null,
          defaultUomId: dto.defaultUomId || null,
          sortOrder: dto.sortOrder ?? 0,
          createdBy: actorId,
        },
      });
    });

    await this.audit.logEvent({
      userId: actorId,
      workspaceId,
      action: 'inventory.category.created',
      resourceType: 'inventory_category',
      resourceId: created.id,
      newValues: { name: created.name, path: created.path },
    });
    return created;
  }

  async updateCategory(actorId: string, workspaceId: string, id: string, dto: UpdateInventoryCategoryDto) {
    await this.authz.assertPermission(actorId, PermissionKey.INVENTORY_CATEGORIES_MANAGE, { workspaceId });
    await this.config.assertFeatureActive(workspaceId, 'inventory', 'inventory_categories');

    if (dto.defaultUomId) {
      const uom = await this.prisma.unitOfMeasure.findFirst({ where: { id: dto.defaultUomId, workspaceId } });
      if (!uom) throw new NotFoundException({ code: 'UOM_NOT_FOUND', message: 'Default UOM not found.' });
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`invcat:${workspaceId}`}))`;
      const existing = await tx.inventoryCategory.findFirst({ where: { id, workspaceId } });
      if (!existing) throw new NotFoundException({ code: 'CATEGORY_NOT_FOUND', message: 'Category not found.' });
      if (dto.expectedVersion !== undefined && existing.version !== dto.expectedVersion) {
        throw new ConflictException({ code: 'CATEGORY_VERSION_CONFLICT', message: 'Category changed concurrently.' });
      }

      const nextName = dto.name !== undefined ? dto.name.trim() : existing.name;
      const nextSlug = dto.name !== undefined ? slugifyResourceKey(nextName, 'category').replace(/_/g, '-') : existing.slug;
      const nextParentId = dto.parentId !== undefined ? dto.parentId : existing.parentId;

      if (nextParentId === id) {
        throw new ConflictException({ code: 'CATEGORY_CYCLE_DETECTED', message: 'Category cannot be its own parent.' });
      }

      let parentPath = '';
      let nextDepth = 0;
      if (nextParentId) {
        // Walk ancestors to prevent cycles cleanly inside transaction
        let cur: string | null = nextParentId;
        let steps = 0;
        const ancestors: Array<{ id: string; slug: string; parentId: string | null }> = [];
        while (cur && steps <= MAX_CATEGORY_DEPTH + 2) {
          if (cur === id) {
            throw new ConflictException({ code: 'CATEGORY_CYCLE_DETECTED', message: 'Reparenting would create a category cycle.' });
          }
          const node: { id: string; slug: string; parentId: string | null } | null = await tx.inventoryCategory.findFirst({
            where: { id: cur, workspaceId },
            select: { id: true, slug: true, parentId: true },
          });
          if (!node) throw new NotFoundException({ code: 'PARENT_CATEGORY_NOT_FOUND', message: 'Parent category not found in workspace.' });
          ancestors.unshift(node);
          cur = node.parentId;
          steps += 1;
        }
        nextDepth = ancestors.length;
        if (nextDepth > MAX_CATEGORY_DEPTH) {
          throw new BadRequestException({ code: 'CATEGORY_MAX_DEPTH', message: `Category depth exceeds max ${MAX_CATEGORY_DEPTH}.` });
        }
        parentPath = '/' + ancestors.map((a) => a.slug).join('/');
      }

      const nextPath = parentPath ? `${parentPath}/${nextSlug}` : `/${nextSlug}`;
      const res = await tx.inventoryCategory.update({
        where: { id },
        data: {
          parentId: nextParentId,
          name: nextName,
          slug: nextSlug,
          path: nextPath,
          depth: nextDepth,
          ...(dto.code !== undefined ? { code: dto.code?.trim().toUpperCase() || null } : {}),
          ...(dto.description !== undefined ? { description: dto.description?.trim() || null } : {}),
          ...(dto.defaultClassification !== undefined ? { defaultClassification: dto.defaultClassification } : {}),
          ...(dto.defaultTrackingMode !== undefined ? { defaultTrackingMode: dto.defaultTrackingMode } : {}),
          ...(dto.defaultUomId !== undefined ? { defaultUomId: dto.defaultUomId } : {}),
          ...(dto.sortOrder !== undefined ? { sortOrder: dto.sortOrder } : {}),
          updatedBy: actorId,
          version: { increment: 1 },
        },
      });

      // Update descendant materialized paths if parent or slug changed
      if (existing.path !== nextPath || existing.depth !== nextDepth) {
        const descendants = await tx.inventoryCategory.findMany({
          where: { workspaceId, path: { startsWith: `${existing.path}/` } },
        });
        for (const d of descendants) {
          const suffix = d.path.slice(existing.path.length);
          const relDepth = suffix.split('/').filter(Boolean).length;
          await tx.inventoryCategory.update({
            where: { id: d.id },
            data: { path: `${nextPath}${suffix}`, depth: nextDepth + relDepth },
          });
        }
      }

      return res;
    });

    await this.audit.logEvent({
      userId: actorId,
      workspaceId,
      action: 'inventory.category.updated',
      resourceType: 'inventory_category',
      resourceId: id,
    });
    return updated;
  }

  async archiveCategory(actorId: string, workspaceId: string, id: string, reassignToCategoryId?: string) {
    await this.authz.assertPermission(actorId, PermissionKey.INVENTORY_CATEGORIES_MANAGE, { workspaceId });
    await this.config.assertFeatureActive(workspaceId, 'inventory', 'inventory_categories');

    return this.prisma.$transaction(async (tx) => {
      const cat = await tx.inventoryCategory.findFirst({
        where: { id, workspaceId },
        include: {
          _count: {
            select: {
              children: { where: { status: 'ACTIVE' } },
              items: { where: { status: { not: 'ARCHIVED' } } },
            },
          },
        },
      });
      if (!cat) throw new NotFoundException({ code: 'CATEGORY_NOT_FOUND', message: 'Category not found.' });
      if (cat._count.children > 0) {
        throw new ConflictException({
          code: 'CATEGORY_HAS_CHILDREN',
          message: 'Move or archive child categories before archiving this category.',
        });
      }
      if (cat._count.items > 0) {
        if (!reassignToCategoryId) {
          throw new ConflictException({
            code: 'CATEGORY_IN_USE',
            message: `Cannot archive category while ${cat._count.items} item(s) belong to it. Supply reassignToCategoryId.`,
          });
        }
        if (reassignToCategoryId === id) {
          throw new BadRequestException({ code: 'INVALID_REASSIGNMENT', message: 'Cannot reassign items to the same category being archived.' });
        }
        const target = await tx.inventoryCategory.findFirst({
          where: { id: reassignToCategoryId, workspaceId, status: 'ACTIVE' },
        });
        if (!target) {
          throw new NotFoundException({ code: 'REASSIGN_CATEGORY_NOT_FOUND', message: 'Reassignment target category not found.' });
        }
        await tx.inventoryItem.updateMany({
          where: { workspaceId, categoryId: id },
          data: { categoryId: target.id },
        });
      }

      return tx.inventoryCategory.update({
        where: { id },
        data: { status: 'ARCHIVED', archivedAt: new Date(), updatedBy: actorId, version: { increment: 1 } },
      });
    });
  }
}
