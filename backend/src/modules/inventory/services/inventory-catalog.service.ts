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
import { dec, decToNum } from '../../../common/utils/decimal.util';
import { AuditService } from '../../audit/audit.service';
import { OutboxService } from '../../events/services/outbox.service';
import { AuthorizationService } from '../../rbac/services/authorization.service';
import { EntitlementsService } from '../../saas/core/entitlements.service';
import { PermissionKey } from '../../rbac/constants/permissions.constant';
import { ResourceConfigService } from '../../resources/services/resource-config.service';
import { ResourceRecordsService } from '../../resources/services/resource-records.service';
import {
  CreateInventoryItemDto,
  GenerateVariantsDto,
  UpdateInventoryItemDto,
  UpsertItemIdentifierDto,
} from '../dto/inventory.dto';

const MAX_VARIANT_MATRIX_GENERATION = 100;

const parseOptDec = (raw: string | null | undefined, label: string): Prisma.Decimal | null => {
  if (raw === null || raw === undefined || raw === '') return null;
  let d: Prisma.Decimal;
  try {
    d = dec(raw);
  } catch {
    throw new BadRequestException({ code: 'INVALID_DECIMAL', message: `${label} must be a valid decimal number.` });
  }
  if (!d.isFinite() || d.lt(0)) {
    throw new BadRequestException({ code: 'NEGATIVE_VALUE_FORBIDDEN', message: `${label} must be zero or positive.` });
  }
  return d;
};

const normalizeIdentifier = (type: string, raw: string): { rawValue: string; normalizedValue: string } => {
  const trimmed = String(raw || '').trim();
  if (!trimmed || trimmed.length > 256) {
    throw new BadRequestException({ code: 'INVALID_IDENTIFIER', message: 'Identifier must be between 1 and 256 characters.' });
  }
  if (/[\x00-\x1F\x7F]/.test(trimmed)) {
    throw new BadRequestException({ code: 'INVALID_IDENTIFIER', message: 'Identifier contains invalid control characters.' });
  }
  if (type === 'BARCODE') {
    if (!/^[A-Za-z0-9._:/-]+$/.test(trimmed)) {
      throw new BadRequestException({ code: 'INVALID_BARCODE', message: 'Barcode contains unsupported characters.' });
    }
  }
  const normalizedValue = type === 'QR' ? trimmed : trimmed.toUpperCase().replace(/\s+/g, '');
  return { rawValue: trimmed, normalizedValue };
};

@Injectable()
export class InventoryCatalogService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authz: AuthorizationService,
    private readonly entitlements: EntitlementsService,
    private readonly audit: AuditService,
    private readonly config: ResourceConfigService,
    private readonly records: ResourceRecordsService,
    @Optional() private readonly outbox?: OutboxService,
  ) {}

  private serializeItem(item: any, isOwner: boolean, roleKey: string | null) {
    return {
      ...item,
      defaultUnitCost: item.defaultUnitCost !== null && item.defaultUnitCost !== undefined ? decToNum(item.defaultUnitCost, 4) : null,
      defaultUnitCostExact: item.defaultUnitCost?.toString() ?? null,
      defaultSellingPrice: item.defaultSellingPrice !== null && item.defaultSellingPrice !== undefined ? decToNum(item.defaultSellingPrice, 4) : null,
      defaultSellingPriceExact: item.defaultSellingPrice?.toString() ?? null,
      minStockThreshold: item.minStockThreshold !== null && item.minStockThreshold !== undefined ? decToNum(item.minStockThreshold, 4) : null,
      minStockThresholdExact: item.minStockThreshold?.toString() ?? null,
      reorderPoint: item.reorderPoint !== null && item.reorderPoint !== undefined ? decToNum(item.reorderPoint, 4) : null,
      reorderPointExact: item.reorderPoint?.toString() ?? null,
      variantAxes: item.variantAxesJson ? JSON.parse(item.variantAxesJson) : [],
      fieldValues: item.fieldValues
        ? this.records.sanitizeFieldValuesForActor(item.fieldValues, isOwner, roleKey)
        : [],
      variants: (item.variants || []).map((v: any) => ({
        ...v,
        attributes: v.attributesJson ? JSON.parse(v.attributesJson) : {},
        defaultUnitCost: v.defaultUnitCost !== null && v.defaultUnitCost !== undefined ? decToNum(v.defaultUnitCost, 4) : null,
        defaultUnitCostExact: v.defaultUnitCost?.toString() ?? null,
        defaultSellingPrice: v.defaultSellingPrice !== null && v.defaultSellingPrice !== undefined ? decToNum(v.defaultSellingPrice, 4) : null,
        defaultSellingPriceExact: v.defaultSellingPrice?.toString() ?? null,
      })),
    };
  }

  async listItems(
    actorId: string,
    workspaceId: string,
    query: { search?: string; categoryId?: string; classification?: string; status?: string; page?: number; limit?: number } = {},
  ) {
    await this.authz.assertPermission(actorId, PermissionKey.INVENTORY_READ, { workspaceId });
    await this.config.assertFeatureActive(workspaceId, 'inventory');

    const secCtx = await this.authz.getSecurityContext(actorId, workspaceId);
    const page = Math.max(1, Number(query.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(query.limit) || 25));

    const where: Prisma.InventoryItemWhereInput = {
      workspaceId,
      ...(query.status ? { status: query.status } : { status: { not: 'ARCHIVED' } }),
      ...(query.categoryId ? { categoryId: query.categoryId } : {}),
      ...(query.classification ? { classification: query.classification } : {}),
      ...(query.search
        ? {
            OR: [
              { name: { contains: query.search, mode: 'insensitive' } },
              { itemCode: { contains: query.search, mode: 'insensitive' } },
              { brand: { contains: query.search, mode: 'insensitive' } },
              {
                identifiers: {
                  some: {
                    status: 'ACTIVE',
                    normalizedValue: { contains: query.search.trim().toUpperCase() },
                  },
                },
              },
            ],
          }
        : {}),
    };

    const [total, items] = await Promise.all([
      this.prisma.inventoryItem.count({ where }),
      this.prisma.inventoryItem.findMany({
        where,
        include: {
          category: { select: { id: true, name: true, slug: true } },
          baseUom: { select: { id: true, code: true, symbol: true, name: true, decimalPrecision: true } },
          identifiers: { where: { status: 'ACTIVE' }, orderBy: [{ isPrimary: 'desc' }, { identifierType: 'asc' }] },
          variants: { where: { status: { not: 'ARCHIVED' } }, take: 20 },
          fieldValues: { include: { fieldDefinition: true } },
        },
        orderBy: [{ updatedAt: 'desc' }],
        skip: (page - 1) * limit,
        take: limit,
      }),
    ]);

    const roleKey = secCtx.role?.key || null;
    return {
      items: items.map((i) => this.serializeItem(i, secCtx.isOwner, roleKey)),
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
    };
  }

  async getItem(actorId: string, workspaceId: string, id: string) {
    await this.authz.assertPermission(actorId, PermissionKey.INVENTORY_READ, { workspaceId });
    await this.config.assertFeatureActive(workspaceId, 'inventory');

    const secCtx = await this.authz.getSecurityContext(actorId, workspaceId);
    const item = await this.prisma.inventoryItem.findFirst({
      where: { id, workspaceId },
      include: {
        category: true,
        baseUom: true,
        defaultPurchaseUom: true,
        defaultIssueUom: true,
        identifiers: { orderBy: [{ isPrimary: 'desc' }, { identifierType: 'asc' }] },
        variants: {
          include: { identifiers: true, uom: true },
          orderBy: [{ variantCode: 'asc' }],
        },
        locationConfigs: {
          include: { location: { select: { id: true, code: true, name: true, locationType: true } } },
        },
        fieldValues: { include: { fieldDefinition: true } },
      },
    });
    if (!item) throw new NotFoundException({ code: 'ITEM_NOT_FOUND', message: 'Inventory item not found.' });
    return this.serializeItem(item, secCtx.isOwner, secCtx.role?.key || null);
  }

  async createItem(actorId: string, workspaceId: string, dto: CreateInventoryItemDto) {
    await this.authz.assertPermission(actorId, PermissionKey.INVENTORY_ITEMS_CREATE, { workspaceId });
    await this.config.assertFeatureActive(workspaceId, 'inventory', 'inventory_catalog');
    await this.entitlements.assertCapacity(workspaceId, 'inventory_items_max');

    const secCtx = await this.authz.getSecurityContext(actorId, workspaceId);
    const ws = await this.prisma.workspace.findUnique({ where: { id: workspaceId }, select: { currency: true } });

    const [baseUom, cat] = await Promise.all([
      this.prisma.unitOfMeasure.findFirst({ where: { id: dto.baseUomId, workspaceId, status: 'ACTIVE' } }),
      dto.categoryId
        ? this.prisma.inventoryCategory.findFirst({ where: { id: dto.categoryId, workspaceId, status: 'ACTIVE' } })
        : Promise.resolve(null),
    ]);
    if (!baseUom) throw new NotFoundException({ code: 'UOM_NOT_FOUND', message: 'Base UOM not found in workspace.' });
    if (dto.categoryId && !cat) throw new NotFoundException({ code: 'CATEGORY_NOT_FOUND', message: 'Category not found in workspace.' });

    for (const optUomId of [dto.defaultPurchaseUomId, dto.defaultIssueUomId]) {
      if (!optUomId) continue;
      const u = await this.prisma.unitOfMeasure.findFirst({ where: { id: optUomId, workspaceId, status: 'ACTIVE' } });
      if (!u) throw new NotFoundException({ code: 'UOM_NOT_FOUND', message: 'Referenced unit of measure not found.' });
    }

    const defs = await this.prisma.resourceFieldDefinition.findMany({
      where: { workspaceId, scopeKind: 'INVENTORY_ITEM', status: 'ACTIVE' },
    });
    const valCtx = await this.records.buildValueContext(workspaceId);
    const name = dto.name.trim();

    const createdId = await this.prisma.$transaction(async (tx) => {
      const itemCode = dto.itemCode
        ? dto.itemCode.trim().toUpperCase()
        : await this.config.nextSequenceNumber(workspaceId, 'INVENTORY_ITEM', 'ITM', 4, tx);

      const created = await tx.inventoryItem
        .create({
          data: {
            workspaceId,
            itemCode,
            name,
            normalizedName: name.toLowerCase().replace(/\s+/g, ' '),
            description: dto.description?.trim() || null,
            classification: dto.classification || cat?.defaultClassification || 'STOCKABLE',
            trackingMode: dto.trackingMode || cat?.defaultTrackingMode || 'NONE',
            categoryId: dto.categoryId || null,
            baseUomId: baseUom.id,
            defaultPurchaseUomId: dto.defaultPurchaseUomId || null,
            defaultIssueUomId: dto.defaultIssueUomId || null,
            hasVariants: Boolean(dto.hasVariants),
            variantAxesJson: dto.variantAxes ? JSON.stringify(dto.variantAxes) : null,
            brand: dto.brand?.trim() || null,
            manufacturer: dto.manufacturer?.trim() || null,
            defaultUnitCost: parseOptDec(dto.defaultUnitCost, 'Default unit cost'),
            defaultSellingPrice: parseOptDec(dto.defaultSellingPrice, 'Default selling price'),
            currency: (dto.currency || ws?.currency || 'USD').toUpperCase(),
            taxCode: dto.taxCode?.trim() || null,
            isTaxable: Boolean(dto.isTaxable),
            minStockThreshold: parseOptDec(dto.minStockThreshold, 'Minimum threshold'),
            reorderPoint: parseOptDec(dto.reorderPoint, 'Reorder point'),
            tags: dto.tags ? Array.from(new Set(dto.tags.map((t) => String(t).trim()).filter(Boolean))) : [],
            status: dto.status || 'ACTIVE',
            createdBy: actorId,
          },
        })
        .catch((err: any) => {
          if (err?.code === 'P2002') {
            throw new ConflictException({
              code: 'DUPLICATE_ITEM_CODE',
              message: `Item code "${itemCode}" already exists in this workspace.`,
            });
          }
          throw err;
        });

      const initialIdents: Array<{ type: 'SKU' | 'BARCODE'; val: string }> = [];
      if (dto.sku) initialIdents.push({ type: 'SKU', val: dto.sku });
      if (dto.barcode) initialIdents.push({ type: 'BARCODE', val: dto.barcode });
      for (const idf of initialIdents) {
        const norm = normalizeIdentifier(idf.type, idf.val);
        await tx.itemIdentifier
          .create({
            data: {
              workspaceId,
              itemId: created.id,
              identifierType: idf.type,
              rawValue: norm.rawValue,
              normalizedValue: norm.normalizedValue,
              isPrimary: true,
              createdBy: actorId,
            },
          })
          .catch((err: any) => {
            if (err?.code === 'P2002') {
              throw new ConflictException({
                code: 'DUPLICATE_IDENTIFIER',
                message: `${idf.type} "${norm.rawValue}" is already assigned to another item in this workspace.`,
              });
            }
            throw err;
          });
      }

      if (dto.fieldValues || defs.some((d) => d.isRequired)) {
        await this.records.upsertFieldValuesTx(
          tx,
          workspaceId,
          { inventoryItemId: created.id },
          defs,
          dto.fieldValues || {},
          actorId,
          secCtx.isOwner,
          secCtx.role?.key || null,
          valCtx,
          true,
        );
      }

      return created.id;
    });

    await this.audit.logEvent({
      userId: actorId,
      workspaceId,
      action: 'inventory.item.created',
      resourceType: 'inventory_item',
      resourceId: createdId,
      newValues: { name },
    });
    if (this.outbox) {
      await this.outbox.recordEvent({
        eventType: 'inventory.item.created',
        workspaceId,
        actorId,
        resourceType: 'inventory_item',
        resourceId: createdId,
        data: { name },
      });
    }

    return this.getItem(actorId, workspaceId, createdId);
  }

  async updateItem(actorId: string, workspaceId: string, id: string, dto: UpdateInventoryItemDto) {
    await this.authz.assertPermission(actorId, PermissionKey.INVENTORY_ITEMS_UPDATE, { workspaceId });
    await this.config.assertFeatureActive(workspaceId, 'inventory', 'inventory_catalog');

    const secCtx = await this.authz.getSecurityContext(actorId, workspaceId);
    const existing = await this.prisma.inventoryItem.findFirst({ where: { id, workspaceId } });
    if (!existing) throw new NotFoundException({ code: 'ITEM_NOT_FOUND', message: 'Inventory item not found.' });
    if (dto.expectedVersion !== undefined && existing.version !== dto.expectedVersion) {
      throw new ConflictException({ code: 'ITEM_VERSION_CONFLICT', message: 'Item was modified concurrently.' });
    }

    if (dto.categoryId) {
      const cat = await this.prisma.inventoryCategory.findFirst({ where: { id: dto.categoryId, workspaceId } });
      if (!cat) throw new NotFoundException({ code: 'CATEGORY_NOT_FOUND', message: 'Category not found in workspace.' });
    }
    for (const uomId of [dto.baseUomId, dto.defaultPurchaseUomId, dto.defaultIssueUomId]) {
      if (!uomId) continue;
      const u = await this.prisma.unitOfMeasure.findFirst({ where: { id: uomId, workspaceId, status: 'ACTIVE' } });
      if (!u) throw new NotFoundException({ code: 'UOM_NOT_FOUND', message: 'UOM not found in workspace.' });
    }

    const defs = await this.prisma.resourceFieldDefinition.findMany({
      where: { workspaceId, scopeKind: 'INVENTORY_ITEM', status: 'ACTIVE' },
    });
    const valCtx = await this.records.buildValueContext(workspaceId);

    await this.prisma.$transaction(async (tx) => {
      // Master Prompt 02: stock postings hold this row FOR SHARE, so the ledger check and the
      // change below cannot interleave with a posting.
      await tx.$queryRaw`SELECT "id" FROM "inventory_items" WHERE "id" = ${id} AND "workspace_id" = ${workspaceId} FOR UPDATE`;
      const lockedChanges = [
        dto.baseUomId !== undefined && dto.baseUomId !== existing.baseUomId ? 'base unit' : null,
        dto.trackingMode !== undefined && dto.trackingMode !== existing.trackingMode ? 'tracking mode' : null,
        dto.currency !== undefined && dto.currency.toUpperCase() !== existing.currency ? 'valuation currency' : null,
        dto.classification !== undefined && dto.classification !== existing.classification &&
        !['STOCKABLE', 'CONSUMABLE', 'ASSET_TYPE'].includes(dto.classification) ? 'classification' : null,
      ].filter(Boolean);
      if (lockedChanges.length > 0) {
        const posted = await tx.$queryRaw<Array<{ one: number }>>`
          SELECT 1 AS one FROM "inventory_movements" WHERE "workspace_id" = ${workspaceId} AND "item_id" = ${id} LIMIT 1`;
        if (posted.length > 0) {
          throw new ConflictException({
            code: 'BASE_UNIT_LOCKED',
            message: `This item already has stock history, so its ${lockedChanges.join(', ')} cannot change. Create a new item instead.`,
            lockedFields: lockedChanges,
          });
        }
      }
      const nextName = dto.name !== undefined ? dto.name.trim() : existing.name;
      await tx.inventoryItem.update({
        where: { id },
        data: {
          name: nextName,
          normalizedName: nextName.toLowerCase().replace(/\s+/g, ' '),
          ...(dto.description !== undefined ? { description: dto.description?.trim() || null } : {}),
          ...(dto.classification !== undefined ? { classification: dto.classification } : {}),
          ...(dto.trackingMode !== undefined ? { trackingMode: dto.trackingMode } : {}),
          ...(dto.categoryId !== undefined ? { categoryId: dto.categoryId } : {}),
          ...(dto.baseUomId !== undefined ? { baseUomId: dto.baseUomId } : {}),
          ...(dto.defaultPurchaseUomId !== undefined ? { defaultPurchaseUomId: dto.defaultPurchaseUomId } : {}),
          ...(dto.defaultIssueUomId !== undefined ? { defaultIssueUomId: dto.defaultIssueUomId } : {}),
          ...(dto.brand !== undefined ? { brand: dto.brand?.trim() || null } : {}),
          ...(dto.manufacturer !== undefined ? { manufacturer: dto.manufacturer?.trim() || null } : {}),
          ...(dto.defaultUnitCost !== undefined ? { defaultUnitCost: parseOptDec(dto.defaultUnitCost, 'Default unit cost') } : {}),
          ...(dto.defaultSellingPrice !== undefined ? { defaultSellingPrice: parseOptDec(dto.defaultSellingPrice, 'Default selling price') } : {}),
          ...(dto.currency !== undefined ? { currency: dto.currency.toUpperCase() } : {}),
          ...(dto.taxCode !== undefined ? { taxCode: dto.taxCode?.trim() || null } : {}),
          ...(dto.isTaxable !== undefined ? { isTaxable: dto.isTaxable } : {}),
          ...(dto.minStockThreshold !== undefined ? { minStockThreshold: parseOptDec(dto.minStockThreshold, 'Min threshold') } : {}),
          ...(dto.reorderPoint !== undefined ? { reorderPoint: parseOptDec(dto.reorderPoint, 'Reorder point') } : {}),
          ...(dto.tags !== undefined ? { tags: Array.from(new Set(dto.tags.map((t) => t.trim()).filter(Boolean))) } : {}),
          ...(dto.status !== undefined ? { status: dto.status } : {}),
          updatedBy: actorId,
          version: { increment: 1 },
        },
      });

      if (dto.fieldValues) {
        await this.records.upsertFieldValuesTx(
          tx,
          workspaceId,
          { inventoryItemId: id },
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
      action: 'inventory.item.updated',
      resourceType: 'inventory_item',
      resourceId: id,
    });
    return this.getItem(actorId, workspaceId, id);
  }

  async archiveItem(actorId: string, workspaceId: string, id: string) {
    await this.authz.assertPermission(actorId, PermissionKey.INVENTORY_ITEMS_ARCHIVE, { workspaceId });
    const existing = await this.prisma.inventoryItem.findFirst({ where: { id, workspaceId } });
    if (!existing) throw new NotFoundException({ code: 'ITEM_NOT_FOUND', message: 'Inventory item not found.' });
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "inventory_items" WHERE "id" = ${id} AND "workspace_id" = ${workspaceId} FOR UPDATE`;
      const [stock] = await tx.$queryRaw<Array<{ qty: string | null; reservations: number }>>`
        SELECT (SELECT COALESCE(SUM("quantity"), 0)::text FROM "inventory_balances" WHERE "workspace_id" = ${workspaceId} AND "item_id" = ${id}) AS qty,
               (SELECT COUNT(*)::int FROM "inventory_reservations" WHERE "workspace_id" = ${workspaceId} AND "item_id" = ${id}
                  AND "status" IN ('ACTIVE', 'PARTIALLY_FULFILLED')) AS reservations`;
      if (Number(stock?.qty ?? 0) !== 0 || (stock?.reservations ?? 0) > 0) {
        throw new ConflictException({
          code: 'ITEM_HAS_STOCK',
          message: 'This item still has stock or open reservations. Issue, adjust or release them before archiving.',
        });
      }
      return tx.inventoryItem.update({
        where: { id },
        data: { status: 'ARCHIVED', archivedAt: new Date(), updatedBy: actorId, version: { increment: 1 } },
      });
    });
  }

  // ---------------------------------------------------------------------------
  // Product Variants Generator & Lifecycle
  // ---------------------------------------------------------------------------

  async generateVariants(actorId: string, workspaceId: string, itemId: string, dto: GenerateVariantsDto) {
    await this.authz.assertPermission(actorId, PermissionKey.INVENTORY_VARIANTS_MANAGE, { workspaceId });
    await this.config.assertFeatureActive(workspaceId, 'inventory', 'inventory_variants');

    const item = await this.prisma.inventoryItem.findFirst({
      where: { id: itemId, workspaceId, status: { not: 'ARCHIVED' } },
      include: { variants: true },
    });
    if (!item) throw new NotFoundException({ code: 'ITEM_NOT_FOUND', message: 'Inventory item not found.' });

    const cleanAxes = (dto.axes || [])
      .map((a) => ({
        name: a.name.trim().slice(0, 40),
        values: Array.from(new Set(a.values.map((v) => String(v).trim()).filter(Boolean))),
      }))
      .filter((a) => a.name && a.values.length > 0);
    if (cleanAxes.length === 0) {
      throw new BadRequestException({ code: 'VARIANT_AXES_EMPTY', message: 'At least one axis with values is required.' });
    }

    // Cartesian product bounded strictly to prevent DoS / accidental explosion
    let combinations: Array<Record<string, string>> = [{}];
    for (const axis of cleanAxes) {
      const next: Array<Record<string, string>> = [];
      for (const base of combinations) {
        for (const val of axis.values) {
          next.push({ ...base, [axis.name]: val });
          if (next.length > MAX_VARIANT_MATRIX_GENERATION) {
            throw new BadRequestException({
              code: 'VARIANT_MATRIX_TOO_LARGE',
              message: `Variant matrix exceeds maximum ${MAX_VARIANT_MATRIX_GENERATION} combinations per batch.`,
            });
          }
        }
      }
      combinations = next;
    }

    const existingSigs = new Set(item.variants.map((v) => v.attributeSignature));
    const candidates = combinations.map((attrs) => {
      const sig = Object.keys(attrs)
        .sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase()))
        .map((k) => `${k.toLowerCase()}=${attrs[k].toLowerCase()}`)
        .join('|');
      const labelSuffix = Object.values(attrs).join(' / ');
      return {
        attributes: attrs,
        attributeSignature: sig,
        name: `${item.name} - ${labelSuffix}`,
        alreadyExists: existingSigs.has(sig),
      };
    });

    if (dto.dryRun) {
      return {
        dryRun: true,
        itemId,
        totalCombinations: candidates.length,
        newCount: candidates.filter((c) => !c.alreadyExists).length,
        candidates,
      };
    }

    const toCreate = candidates.filter((c) => !c.alreadyExists);
    if (toCreate.length > 0) {
      const rem = await this.entitlements.remaining(workspaceId, 'inventory_variants_max');
      if (rem.limit !== null && rem.used + toCreate.length > rem.limit) {
        throw new ForbiddenException({
          code: 'ENTITLEMENT_LIMIT_REACHED',
          message: `Creating ${toCreate.length} variant(s) would exceed plan limit ${rem.limit}.`,
          upgradeRequired: true,
        });
      }
    }

    const created = await this.prisma.$transaction(async (tx) => {
      await tx.inventoryItem.update({
        where: { id: itemId },
        data: { hasVariants: true, variantAxesJson: JSON.stringify(cleanAxes), updatedBy: actorId, version: { increment: 1 } },
      });

      const inserted = [];
      for (const c of toCreate) {
        const variantCode = await this.config.nextSequenceNumber(
          workspaceId,
          `INV_VAR:${item.id}`,
          `${item.itemCode}-V`,
          3,
          tx,
        );
        const v = await tx.inventoryVariant.create({
          data: {
            workspaceId,
            itemId,
            variantCode,
            name: c.name,
            attributeSignature: c.attributeSignature,
            attributesJson: JSON.stringify(c.attributes),
            uomId: item.baseUomId,
            defaultUnitCost: item.defaultUnitCost,
            defaultSellingPrice: item.defaultSellingPrice,
            createdBy: actorId,
          },
        });
        if (dto.autoGenerateSkus !== false) {
          await tx.itemIdentifier.create({
            data: {
              workspaceId,
              itemId,
              variantId: v.id,
              identifierType: 'SKU',
              rawValue: variantCode,
              normalizedValue: variantCode.toUpperCase(),
              isPrimary: true,
              createdBy: actorId,
            },
          });
        }
        inserted.push(v);
      }
      return inserted;
    });

    await this.audit.logEvent({
      userId: actorId,
      workspaceId,
      action: 'inventory.variants.generated',
      resourceType: 'inventory_item',
      resourceId: itemId,
      newValues: { createdCount: created.length },
    });

    return { createdCount: created.length, variants: created };
  }

  // ---------------------------------------------------------------------------
  // Identifiers (SKU, Barcode, QR Payloads & Scan Lookup)
  // ---------------------------------------------------------------------------

  async upsertIdentifier(actorId: string, workspaceId: string, itemId: string, dto: UpsertItemIdentifierDto) {
    await this.authz.assertPermission(actorId, PermissionKey.INVENTORY_ITEMS_UPDATE, { workspaceId });
    await this.config.assertFeatureActive(workspaceId, 'inventory', 'inventory_identifiers');

    const item = await this.prisma.inventoryItem.findFirst({ where: { id: itemId, workspaceId } });
    if (!item) throw new NotFoundException({ code: 'ITEM_NOT_FOUND', message: 'Inventory item not found.' });
    if (dto.variantId) {
      const variant = await this.prisma.inventoryVariant.findFirst({ where: { id: dto.variantId, itemId, workspaceId } });
      if (!variant) throw new NotFoundException({ code: 'VARIANT_NOT_FOUND', message: 'Variant not found for this item.' });
    }

    const norm = normalizeIdentifier(dto.identifierType, dto.value);

    return this.prisma.$transaction(async (tx) => {
      if (dto.isPrimary) {
        await tx.itemIdentifier.updateMany({
          where: { workspaceId, itemId, variantId: dto.variantId ?? null, identifierType: dto.identifierType },
          data: { isPrimary: false },
        });
      }
      return tx.itemIdentifier
        .create({
          data: {
            workspaceId,
            itemId,
            variantId: dto.variantId || null,
            identifierType: dto.identifierType,
            barcodeFormat: dto.barcodeFormat || (dto.identifierType === 'QR' ? 'QR' : 'CUSTOM'),
            rawValue: norm.rawValue,
            normalizedValue: norm.normalizedValue,
            isPrimary: Boolean(dto.isPrimary),
            createdBy: actorId,
          },
        })
        .catch((err: any) => {
          if (err?.code === 'P2002') {
            throw new ConflictException({
              code: 'DUPLICATE_IDENTIFIER',
              message: `${dto.identifierType} "${norm.rawValue}" is already assigned within this workspace.`,
            });
          }
          throw err;
        });
    });
  }

  /**
   * Generates a compact, non-sensitive structured QR payload for printable/label workflows
   * without storing PII, internal secrets, or financial rates inside QR text.
   */
  async buildQrPayload(actorId: string, workspaceId: string, itemId: string, variantId?: string) {
    await this.authz.assertPermission(actorId, PermissionKey.INVENTORY_READ, { workspaceId });
    await this.config.assertFeatureActive(workspaceId, 'inventory', 'inventory_identifiers');

    const item = await this.prisma.inventoryItem.findFirst({ where: { id: itemId, workspaceId } });
    if (!item) throw new NotFoundException({ code: 'ITEM_NOT_FOUND', message: 'Inventory item not found.' });
    let variant: any = null;
    if (variantId) {
      variant = await this.prisma.inventoryVariant.findFirst({ where: { id: variantId, itemId, workspaceId } });
      if (!variant) throw new NotFoundException({ code: 'VARIANT_NOT_FOUND', message: 'Variant not found.' });
    }
    return {
      v: 1,
      t: variant ? 'INV_VAR' : 'INV_ITEM',
      ws: workspaceId,
      itemId: item.id,
      variantId: variant?.id || null,
      code: variant?.variantCode || item.itemCode,
    };
  }

  async lookupByIdentifier(actorId: string, workspaceId: string, codeRaw: string) {
    await this.authz.assertPermission(actorId, PermissionKey.INVENTORY_READ, { workspaceId });
    await this.config.assertFeatureActive(workspaceId, 'inventory', 'inventory_identifiers');

    const trimmed = String(codeRaw || '').trim();
    if (!trimmed) throw new BadRequestException({ code: 'EMPTY_LOOKUP_CODE', message: 'Scan code is required.' });
    const normUpper = trimmed.toUpperCase().replace(/\s+/g, '');

    const matches = await this.prisma.itemIdentifier.findMany({
      where: {
        workspaceId,
        status: 'ACTIVE',
        OR: [{ normalizedValue: normUpper }, { normalizedValue: trimmed }],
      },
      include: {
        item: { select: { id: true, itemCode: true, name: true, status: true, classification: true, baseUomId: true } },
        variant: { select: { id: true, variantCode: true, name: true, status: true } },
      },
      take: 5,
    });

    if (matches.length === 0) {
      throw new NotFoundException({ code: 'IDENTIFIER_NOT_FOUND', message: 'No active item matched that SKU, barcode, or code.' });
    }
    // Master Prompt 05: never pick one of several matches silently (a SKU on one item can equal a barcode on another).
    const distinct = new Set(matches.map((m) => `${m.itemId}:${m.variantId ?? ''}`));
    if (distinct.size > 1) {
      throw new ConflictException({
        code: 'AMBIGUOUS_IDENTIFIER',
        message: 'This code matches more than one item. Use the scanner to choose the right one.',
      });
    }
    return matches[0];
  }

  async deactivateIdentifier(actorId: string, workspaceId: string, identifierId: string) {
    await this.authz.assertPermission(actorId, PermissionKey.INVENTORY_ITEMS_UPDATE, { workspaceId });
    const existing = await this.prisma.itemIdentifier.findFirst({ where: { id: identifierId, workspaceId } });
    if (!existing) throw new NotFoundException({ code: 'IDENTIFIER_NOT_FOUND', message: 'Identifier not found.' });
    return this.prisma.itemIdentifier.update({
      where: { id: identifierId },
      data: { status: 'INACTIVE', isPrimary: false },
    });
  }

  /** Documented extension snapshot for Master Prompt 02 stock ledger integrations. */
  async getItemMasterSnapshot(workspaceId: string, itemId: string, variantId?: string) {
    const item = await this.prisma.inventoryItem.findFirst({
      where: { id: itemId, workspaceId, status: 'ACTIVE' },
      select: { id: true, workspaceId: true, itemCode: true, name: true, classification: true, trackingMode: true, baseUomId: true, hasVariants: true },
    });
    if (!item) return null;
    if (variantId) {
      const variant = await this.prisma.inventoryVariant.findFirst({
        where: { id: variantId, itemId, workspaceId, status: 'ACTIVE' },
        select: { id: true, variantCode: true, name: true, uomId: true },
      });
      return variant ? { item, variant } : null;
    }
    return { item, variant: null };
  }
}
