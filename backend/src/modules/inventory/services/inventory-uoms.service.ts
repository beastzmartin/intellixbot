import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../core/database/prisma.service';
import { dec, roundDec } from '../../../common/utils/decimal.util';
import { AuditService } from '../../audit/audit.service';
import { AuthorizationService } from '../../rbac/services/authorization.service';
import { PermissionKey } from '../../rbac/constants/permissions.constant';
import { ResourceConfigService } from '../../resources/services/resource-config.service';
import { ConvertUomQueryDto, CreateUomDto, UpsertUomConversionDto } from '../dto/inventory.dto';

const Dec = Prisma.Decimal;

@Injectable()
export class InventoryUomsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authz: AuthorizationService,
    private readonly audit: AuditService,
    private readonly config: ResourceConfigService,
  ) {}

  async listUoms(actorId: string, workspaceId: string) {
    await this.authz.assertPermission(actorId, PermissionKey.INVENTORY_READ, { workspaceId });
    await this.config.assertFeatureActive(workspaceId, 'inventory');

    const [uoms, conversions] = await Promise.all([
      this.prisma.unitOfMeasure.findMany({
        where: { workspaceId, status: 'ACTIVE' },
        orderBy: [{ dimension: 'asc' }, { isBaseUnit: 'desc' }, { code: 'asc' }],
      }),
      this.prisma.unitConversion.findMany({
        where: { workspaceId, isActive: true },
        include: {
          fromUom: { select: { id: true, code: true, name: true, symbol: true, dimension: true } },
          toUom: { select: { id: true, code: true, name: true, symbol: true, dimension: true } },
          item: { select: { id: true, itemCode: true, name: true } },
        },
        orderBy: [{ itemId: 'asc' }, { createdAt: 'asc' }],
      }),
    ]);

    return {
      uoms,
      conversions: conversions.map((c) => ({
        ...c,
        factor: c.factor.toString(),
        factorNumeric: roundDec(c.factor, 10).toNumber(),
      })),
    };
  }

  async createUom(actorId: string, workspaceId: string, dto: CreateUomDto) {
    await this.authz.assertPermission(actorId, PermissionKey.INVENTORY_UOMS_MANAGE, { workspaceId });
    await this.config.assertFeatureActive(workspaceId, 'inventory', 'inventory_uoms');

    const code = dto.code.trim().toUpperCase();
    const existing = await this.prisma.unitOfMeasure.findUnique({
      where: { workspaceId_code: { workspaceId, code } },
    });
    if (existing) {
      throw new ConflictException({
        code: 'DUPLICATE_UOM_CODE',
        message: `Unit of measure code "${code}" already exists in workspace.`,
      });
    }

    const created = await this.prisma.unitOfMeasure.create({
      data: {
        workspaceId,
        code,
        name: dto.name.trim(),
        symbol: dto.symbol.trim(),
        dimension: dto.dimension,
        isBaseUnit: Boolean(dto.isBaseUnit),
        decimalPrecision: dto.decimalPrecision ?? 2,
        createdBy: actorId,
      },
    });

    await this.audit.logEvent({
      userId: actorId,
      workspaceId,
      action: 'inventory.uom.created',
      resourceType: 'inventory_uom',
      resourceId: created.id,
      newValues: { code: created.code, dimension: created.dimension },
    });

    return created;
  }

  async upsertConversion(actorId: string, workspaceId: string, dto: UpsertUomConversionDto) {
    await this.authz.assertPermission(actorId, PermissionKey.INVENTORY_UOMS_MANAGE, { workspaceId });
    await this.config.assertFeatureActive(workspaceId, 'inventory', 'inventory_uoms');

    if (dto.fromUomId === dto.toUomId) {
      throw new BadRequestException({ code: 'SAME_UOM_CONVERSION', message: 'Cannot convert a unit of measure to itself.' });
    }

    let factorDec: Prisma.Decimal;
    try {
      factorDec = dec(dto.factor);
    } catch {
      throw new BadRequestException({ code: 'INVALID_CONVERSION_FACTOR', message: 'Conversion factor must be a valid decimal number.' });
    }
    if (!factorDec.isFinite() || factorDec.lte(0)) {
      throw new BadRequestException({ code: 'INVALID_CONVERSION_FACTOR', message: 'Conversion factor must be strictly greater than zero.' });
    }

    const [fromUom, toUom] = await Promise.all([
      this.prisma.unitOfMeasure.findFirst({ where: { id: dto.fromUomId, workspaceId, status: 'ACTIVE' } }),
      this.prisma.unitOfMeasure.findFirst({ where: { id: dto.toUomId, workspaceId, status: 'ACTIVE' } }),
    ]);
    if (!fromUom || !toUom) {
      throw new NotFoundException({ code: 'UOM_NOT_FOUND', message: 'Both source and target UOMs must exist in workspace.' });
    }

    if (dto.itemId) {
      const item = await this.prisma.inventoryItem.findFirst({
        where: { id: dto.itemId, workspaceId, status: { not: 'ARCHIVED' } },
      });
      if (!item) throw new NotFoundException({ code: 'ITEM_NOT_FOUND', message: 'Inventory item not found in workspace.' });
    } else if (fromUom.dimension !== toUom.dimension) {
      // Prevent arbitrary cross-dimension workspace conversions (e.g., KG -> L) unless explicit item packaging
      throw new BadRequestException({
        code: 'CROSS_DIMENSION_CONVERSION_FORBIDDEN',
        message: `Global conversions cannot bridge distinct dimensions (${fromUom.dimension} -> ${toUom.dimension}). Specify an itemId for item packaging rules.`,
      });
    }

    const existing = await this.prisma.unitConversion.findFirst({
      where: {
        workspaceId,
        itemId: dto.itemId ?? null,
        fromUomId: dto.fromUomId,
        toUomId: dto.toUomId,
      },
    });

    const saved = existing
      ? await this.prisma.unitConversion.update({
          where: { id: existing.id },
          data: { factor: factorDec, isActive: true },
        })
      : await this.prisma.unitConversion.create({
          data: {
            workspaceId,
            itemId: dto.itemId || null,
            fromUomId: dto.fromUomId,
            toUomId: dto.toUomId,
            factor: factorDec,
            createdBy: actorId,
          },
        });

    await this.audit.logEvent({
      userId: actorId,
      workspaceId,
      action: 'inventory.uom_conversion.saved',
      resourceType: 'inventory_uom_conversion',
      resourceId: saved.id,
      newValues: { fromUomId: dto.fromUomId, toUomId: dto.toUomId, itemId: dto.itemId || null, factor: factorDec.toString() },
    });

    return {
      ...saved,
      factor: saved.factor.toString(),
    };
  }

  /**
   * Pure Decimal exact quantity conversion engine (multi-hop BFS + inverse edges + item-specific overrides).
   * Preserves exact arbitrary decimal arithmetic without IEEE-754 float accumulation drift.
   */
  async convertQuantity(workspaceId: string, query: ConvertUomQueryDto) {
    let qty: Prisma.Decimal;
    try {
      qty = dec(query.quantity);
    } catch {
      throw new BadRequestException({ code: 'INVALID_QUANTITY', message: 'Quantity must be a valid decimal.' });
    }
    if (!qty.isFinite()) {
      throw new BadRequestException({ code: 'INVALID_QUANTITY', message: 'Quantity must be finite.' });
    }

    if (query.fromUomId === query.toUomId) {
      return {
        fromUomId: query.fromUomId,
        toUomId: query.toUomId,
        inputQuantity: qty.toString(),
        factor: '1',
        convertedQuantity: qty.toString(),
      };
    }

    const [fromUom, toUom, conversions] = await Promise.all([
      this.prisma.unitOfMeasure.findFirst({ where: { id: query.fromUomId, workspaceId } }),
      this.prisma.unitOfMeasure.findFirst({ where: { id: query.toUomId, workspaceId } }),
      this.prisma.unitConversion.findMany({
        where: {
          workspaceId,
          isActive: true,
          ...(query.itemId ? { OR: [{ itemId: query.itemId }, { itemId: null }] } : { itemId: null }),
        },
        orderBy: [{ itemId: 'desc' }], // Prefer item-specific rules first
      }),
    ]);
    if (!fromUom || !toUom) {
      throw new NotFoundException({ code: 'UOM_NOT_FOUND', message: 'Source or target UOM not found.' });
    }

    // Sort in JS as well because SQL DESC places NULLs first by default in PostgreSQL
    const sortedConversions = [...conversions].sort((a, b) => (b.itemId ? 1 : 0) - (a.itemId ? 1 : 0));

    // Build weighted adjacency list using Prisma.Decimal exact ratios
    const adj = new Map<string, Array<{ to: string; multiplier: Prisma.Decimal }>>();
    const addEdge = (a: string, b: string, m: Prisma.Decimal) => {
      const list = adj.get(a) || [];
      list.push({ to: b, multiplier: m });
      adj.set(a, list);
    };
    const seenPairs = new Set<string>();
    for (const c of sortedConversions) {
      const pairKey = `${c.fromUomId}->${c.toUomId}`;
      if (seenPairs.has(pairKey)) continue; // item-specific took precedence
      seenPairs.add(pairKey);
      const f = new Dec(c.factor);
      addEdge(c.fromUomId, c.toUomId, f);
      addEdge(c.toUomId, c.fromUomId, new Dec(1).div(f));
    }

    // BFS shortest conversion path
    const visited = new Set<string>([query.fromUomId]);
    const queue: Array<{ uomId: string; factor: Prisma.Decimal }> = [
      { uomId: query.fromUomId, factor: new Dec(1) },
    ];
    while (queue.length > 0) {
      const cur = queue.shift()!;
      for (const edge of adj.get(cur.uomId) || []) {
        if (visited.has(edge.to)) continue;
        const nextFactor = cur.factor.mul(edge.multiplier);
        if (edge.to === query.toUomId) {
          const converted = qty.mul(nextFactor);
          const precision = Math.min(10, Math.max(0, toUom.decimalPrecision ?? 4));
          const factorStr = nextFactor.toDecimalPlaces(10, Dec.ROUND_HALF_UP).toString();
          return {
            fromUomId: fromUom.id,
            toUomId: toUom.id,
            fromUomCode: fromUom.code,
            toUomCode: toUom.code,
            quantity: qty.toString(),
            inputQuantity: qty.toString(),
            factor: factorStr,
            factorUsed: factorStr,
            convertedQuantity: converted.toDecimalPlaces(precision, Dec.ROUND_HALF_UP).toString(),
            exactConvertedQuantity: converted.toDecimalPlaces(10, Dec.ROUND_HALF_UP).toString(),
          };
        }
        visited.add(edge.to);
        queue.push({ uomId: edge.to, factor: nextFactor });
      }
    }

    throw new BadRequestException({
      code: 'UOM_CONVERSION_PATH_NOT_FOUND',
      message: `No valid conversion path found from "${fromUom.code}" to "${toUom.code}".`,
    });
  }

  /** Documented extension contract for Master Prompt 02 stock ledger immutability check. */
  async hasPostedTransactionsHook(workspaceId: string, itemId: string): Promise<{ hasTransactions: boolean }> {
    const rows = await this.prisma.$queryRaw<Array<{ one: number }>>`
      SELECT 1 AS one FROM "inventory_movements" WHERE "workspace_id" = ${workspaceId} AND "item_id" = ${itemId} LIMIT 1`;
    return { hasTransactions: rows.length > 0 };
  }

  async archiveUom(actorId: string, workspaceId: string, id: string) {
    await this.authz.assertPermission(actorId, PermissionKey.INVENTORY_UOMS_MANAGE, { workspaceId });
    const [uom, itemCount, convCount] = await Promise.all([
      this.prisma.unitOfMeasure.findFirst({ where: { id, workspaceId } }),
      this.prisma.inventoryItem.count({
        where: {
          workspaceId,
          status: { not: 'ARCHIVED' },
          OR: [{ baseUomId: id }, { defaultPurchaseUomId: id }, { defaultIssueUomId: id }],
        },
      }),
      this.prisma.unitConversion.count({
        where: { workspaceId, isActive: true, OR: [{ fromUomId: id }, { toUomId: id }] },
      }),
    ]);
    if (!uom) throw new NotFoundException({ code: 'UOM_NOT_FOUND', message: 'UOM not found.' });
    if (itemCount > 0 || convCount > 0) {
      throw new ConflictException({
        code: 'UOM_IN_USE',
        message: 'Cannot archive unit of measure referenced by active items or conversions.',
      });
    }
    return this.prisma.unitOfMeasure.update({
      where: { id },
      data: { status: 'ARCHIVED', version: { increment: 1 } },
    });
  }
}
