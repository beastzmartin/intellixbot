import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../core/database/prisma.service';
import { PermissionKey } from '../../rbac/constants/permissions.constant';
import { AuthorizationService } from '../../rbac/services/authorization.service';
import { ResourceConfigService } from '../../resources/services/resource-config.service';
import { MovementQueryDto, StockQueryDto } from '../dto/stock.dto';
import { D, Dec, decStr, hp, roundValue } from './stock-math';
import { InventoryError } from './stock.errors';
import { StockPostingEngine } from './stock-posting.engine';
import { STOCK_FEATURE, WASTAGE_REASONS } from './stock.constants';

type Num = Prisma.Decimal | null;

/**
 * Operational read service (Master Prompt 02, 5.9). Read-only, authorization-aware queries kept
 * apart from the posting engine. Every query is workspace-scoped, location-filtered and strips
 * cost data unless the caller holds inventory.costs.read.
 */
@Injectable()
export class InventoryStockReadService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authz: AuthorizationService,
    private readonly config: ResourceConfigService,
    private readonly engine: StockPostingEngine,
  ) {}

  private async gate(actorId: string, workspaceId: string, permission: PermissionKey, features: string[] = [STOCK_FEATURE]) {
    await this.authz.assertPermission(actorId, permission, { workspaceId });
    await this.config.assertFeatureActive(workspaceId, 'inventory');
    for (const f of features) await this.config.assertFeatureActive(workspaceId, 'inventory', f);
    const [canSeeCosts, locations] = await Promise.all([
      this.authz.can(actorId, PermissionKey.INVENTORY_COSTS_READ, { workspaceId }),
      this.engine.accessibleLocationIds(actorId, workspaceId),
    ]);
    return { canSeeCosts, locations };
  }

  private locFilter(col: Prisma.Sql, locations: string[] | null): Prisma.Sql {
    if (locations === null) return Prisma.empty;
    if (locations.length === 0) return Prisma.sql` AND false`;
    return Prisma.sql` AND ${col} IN (${Prisma.join(locations)})`;
  }

  // ---------------------------------------------------------------------------
  // Transactions
  // ---------------------------------------------------------------------------

  /** Result returned to the poster of a command (no ledger permission needed for own result). */
  async transactionResult(actorId: string, workspaceId: string, out: { resultId: string; replay: boolean }) {
    const canSeeCosts = await this.authz.can(actorId, PermissionKey.INVENTORY_COSTS_READ, { workspaceId });
    const t = await this.loadTransaction(workspaceId, out.resultId, null, canSeeCosts);
    if (!t) throw new InventoryError(404, 'TRANSACTION_NOT_FOUND', 'Transaction not found.');
    return { ...t, idempotentReplay: out.replay };
  }

  async getTransaction(actorId: string, workspaceId: string, id: string) {
    const { canSeeCosts, locations } = await this.gate(actorId, workspaceId, PermissionKey.INVENTORY_LEDGER_READ);
    const t = await this.loadTransaction(workspaceId, id, locations, canSeeCosts);
    if (!t || t.movements.length === 0) throw new InventoryError(404, 'TRANSACTION_NOT_FOUND', 'Transaction not found.');
    return t;
  }

  private async loadTransaction(workspaceId: string, id: string, locations: string[] | null, canSeeCosts: boolean) {
    const [h] = await this.prisma.$queryRaw<Array<Record<string, any>>>`
      SELECT t.*, u."display_name" AS actor_name, r."reference" AS reversed_by_reference, r."id" AS reversed_by_id,
             s."reference" AS source_reference
      FROM "inventory_transactions" t
      LEFT JOIN "users" u ON u."id" = t."actor_id"
      LEFT JOIN "inventory_transactions" r ON r."reversal_of_transaction_id" = t."id"
      LEFT JOIN "inventory_transactions" s ON s."id" = t."source_transaction_id"
      WHERE t."workspace_id" = ${workspaceId} AND t."id" = ${id}`;
    if (!h) return null;
    const rows = await this.prisma.$queryRaw<Array<Record<string, any>>>`
      SELECT m.*, i."name" AS item_name, i."item_code", v."name" AS variant_name, l."name" AS location_name, l."code" AS location_code,
             bu."code" AS base_uom_code, eu."code" AS entered_uom_code
      FROM "inventory_movements" m
      JOIN "inventory_items" i ON i."id" = m."item_id"
      JOIN "inventory_uoms" bu ON bu."id" = i."base_uom_id"
      LEFT JOIN "inventory_variants" v ON v."id" = m."variant_id"
      JOIN "resource_locations" l ON l."id" = m."location_id"
      LEFT JOIN "inventory_uoms" eu ON eu."id" = m."entered_uom_id"
      WHERE m."workspace_id" = ${workspaceId} AND m."transaction_id" = ${id} ${this.locFilter(Prisma.sql`m."location_id"`, locations)}
      ORDER BY m."line_no"`;
    return {
      id: h.id,
      reference: h.reference,
      transactionType: h.transaction_type,
      status: 'POSTED',
      postingSeq: String(h.posting_seq),
      effectiveDate: h.effective_date instanceof Date ? h.effective_date.toISOString().slice(0, 10) : h.effective_date,
      postedAt: h.posted_at,
      actor: { id: h.actor_id, name: h.actor_name },
      reasonCode: h.reason_code,
      reason: h.reason,
      notes: h.notes,
      externalReference: h.external_reference,
      sourceTransaction: h.source_transaction_id ? { id: h.source_transaction_id, reference: h.source_reference } : null,
      reversalOf: h.reversal_of_transaction_id ?? null,
      reversedBy: h.reversed_by_id ? { id: h.reversed_by_id, reference: h.reversed_by_reference } : null,
      transferId: h.transfer_id,
      reservationId: h.reservation_id,
      correlationId: h.correlation_id,
      policyVersion: h.policy_version,
      movements: rows.map((m) => ({
        id: m.id,
        lineNo: m.line_no,
        movementType: m.movement_type,
        item: { id: m.item_id, name: m.item_name, itemCode: m.item_code, baseUom: m.base_uom_code },
        variant: m.variant_id ? { id: m.variant_id, name: m.variant_name } : null,
        location: { id: m.location_id, name: m.location_name, code: m.location_code },
        stockState: m.stock_state,
        ownershipType: m.ownership_type,
        quantity: decStr(m.quantity),
        enteredQuantity: decStr(m.entered_quantity),
        enteredUom: m.entered_uom_code,
        conversionFactor: decStr(m.conversion_factor),
        sourceMovementId: m.source_movement_id,
        reservationId: m.reservation_id,
        ...(canSeeCosts ? { unitCost: decStr(m.unit_cost), extendedCost: decStr(m.extended_cost), currency: m.currency } : {}),
      })),
      ...(canSeeCosts
        ? { totalValue: rows.reduce((s, m) => s.plus(hp(m.extended_cost).abs()), new D(0)).toFixed() }
        : {}),
    };
  }

  async listMovements(actorId: string, workspaceId: string, q: MovementQueryDto) {
    const { canSeeCosts, locations } = await this.gate(actorId, workspaceId, PermissionKey.INVENTORY_LEDGER_READ);
    const limit = Math.min(Math.max(q.limit ?? 50, 1), 200);
    const where: Prisma.Sql[] = [Prisma.sql`m."workspace_id" = ${workspaceId}`];
    if (q.itemId) where.push(Prisma.sql`m."item_id" = ${q.itemId}`);
    if (q.locationId) where.push(Prisma.sql`m."location_id" = ${q.locationId}`);
    if (q.transactionType) where.push(Prisma.sql`t."transaction_type" = ${q.transactionType}`);
    if (q.from) where.push(Prisma.sql`t."posted_at" >= ${q.from}::date`);
    if (q.to) where.push(Prisma.sql`t."posted_at" < (${q.to}::date + 1)`);
    if (q.cursor) where.push(Prisma.sql`m."posting_seq" < ${BigInt(q.cursor)}`);
    const rows = await this.prisma.$queryRaw<Array<Record<string, any>>>`
      SELECT m."id", m."transaction_id", m."posting_seq", m."line_no", m."movement_type", m."item_id", m."variant_id", m."location_id",
             m."stock_state", m."quantity", m."entered_quantity", m."unit_cost", m."extended_cost", m."currency",
             t."reference", t."transaction_type", t."posted_at", t."actor_id", t."reason_code", t."reversal_of_transaction_id",
             i."name" AS item_name, i."item_code", bu."code" AS base_uom_code, eu."code" AS entered_uom_code,
             l."name" AS location_name, u."display_name" AS actor_name
      FROM "inventory_movements" m
      JOIN "inventory_transactions" t ON t."id" = m."transaction_id"
      JOIN "inventory_items" i ON i."id" = m."item_id"
      JOIN "inventory_uoms" bu ON bu."id" = i."base_uom_id"
      LEFT JOIN "inventory_uoms" eu ON eu."id" = m."entered_uom_id"
      JOIN "resource_locations" l ON l."id" = m."location_id"
      LEFT JOIN "users" u ON u."id" = t."actor_id"
      WHERE ${Prisma.join(where, ' AND ')} ${this.locFilter(Prisma.sql`m."location_id"`, locations)}
      ORDER BY m."posting_seq" DESC, m."line_no" ASC
      LIMIT ${limit + 1}`;
    // Keep whole transactions on a page: trim the trailing partial posting sequence.
    let page = rows.slice(0, limit);
    if (rows.length > limit) {
      const lastSeq = String(rows[limit].posting_seq);
      const trimmed = page.filter((r) => String(r.posting_seq) !== lastSeq);
      if (trimmed.length > 0) page = trimmed;
    }
    const nextCursor = rows.length > limit && page.length ? String(page[page.length - 1].posting_seq) : null;
    return {
      items: page.map((m) => ({
        id: m.id,
        transactionId: m.transaction_id,
        reference: m.reference,
        transactionType: m.transaction_type,
        movementType: m.movement_type,
        postedAt: m.posted_at,
        postingSeq: String(m.posting_seq),
        item: { id: m.item_id, name: m.item_name, itemCode: m.item_code, baseUom: m.base_uom_code },
        variantId: m.variant_id,
        location: { id: m.location_id, name: m.location_name },
        stockState: m.stock_state,
        quantity: decStr(m.quantity),
        enteredQuantity: decStr(m.entered_quantity),
        enteredUom: m.entered_uom_code,
        actor: { id: m.actor_id, name: m.actor_name },
        reasonCode: m.reason_code,
        isReversal: Boolean(m.reversal_of_transaction_id),
        ...(canSeeCosts ? { unitCost: decStr(m.unit_cost), extendedCost: decStr(m.extended_cost), currency: m.currency } : {}),
      })),
      nextCursor,
    };
  }

  // ---------------------------------------------------------------------------
  // Stock directory and item breakdown
  // ---------------------------------------------------------------------------

  async listStock(actorId: string, workspaceId: string, q: StockQueryDto) {
    const { canSeeCosts, locations } = await this.gate(actorId, workspaceId, PermissionKey.INVENTORY_STOCK_READ);
    const pageSize = Math.min(Math.max(q.pageSize ?? 25, 1), 100);
    const page = Math.max(q.page ?? 1, 1);
    const filters: Prisma.Sql[] = [];
    if (q.itemId) filters.push(Prisma.sql` AND b."item_id" = ${q.itemId}`);
    if (q.locationId) filters.push(Prisma.sql` AND b."location_id" = ${q.locationId}`);
    if (q.search?.trim()) {
      const term = `%${q.search.trim().toLowerCase().replace(/[%_\\]/g, (c) => `\\${c}`)}%`;
      filters.push(Prisma.sql` AND (i."normalized_name" LIKE ${term} OR lower(i."item_code") LIKE ${term})`);
    }
    const statusFilter =
      q.status === 'OUT'
        ? Prisma.sql`WHERE s.available <= 0`
        : q.status === 'LOW'
          ? Prisma.sql`WHERE s.reorder_point IS NOT NULL AND s.available <= s.reorder_point AND s.available > 0`
          : q.status === 'IN_STOCK'
            ? Prisma.sql`WHERE s.available > 0`
            : Prisma.empty;
    const base = Prisma.sql`
      WITH s AS (
        SELECT b."item_id", b."variant_id", b."location_id",
          SUM(CASE WHEN b."stock_state" = 'AVAILABLE' THEN b."quantity" ELSE 0 END) AS usable,
          SUM(CASE WHEN b."stock_state" = 'AVAILABLE' THEN b."reserved_quantity" ELSE 0 END) AS reserved,
          SUM(CASE WHEN b."stock_state" = 'AVAILABLE' THEN b."quantity" - b."reserved_quantity" ELSE 0 END) AS available,
          SUM(CASE WHEN b."stock_state" = 'PENDING_INSPECTION' THEN b."quantity" ELSE 0 END) AS pending_inspection,
          SUM(CASE WHEN b."stock_state" = 'QUARANTINED' THEN b."quantity" ELSE 0 END) AS quarantined,
          SUM(CASE WHEN b."stock_state" = 'DAMAGED' THEN b."quantity" ELSE 0 END) AS damaged,
          SUM(CASE WHEN b."stock_state" = 'IN_TRANSIT' THEN b."quantity" ELSE 0 END) AS incoming_in_transit,
          SUM(CASE WHEN b."stock_state" <> 'IN_TRANSIT' THEN b."quantity" ELSE 0 END) AS physical,
          MAX(b."updated_at") AS last_movement_at,
          MAX(COALESCE(c."reorder_point", i."reorder_point")) AS reorder_point
        FROM "inventory_balances" b
        JOIN "inventory_items" i ON i."id" = b."item_id"
        LEFT JOIN "inventory_item_locations" c ON c."workspace_id" = b."workspace_id" AND c."item_id" = b."item_id"
          AND c."location_id" = b."location_id" AND (c."variant_id" IS NULL OR c."variant_id" = b."variant_id")
        WHERE b."workspace_id" = ${workspaceId} ${this.locFilter(Prisma.sql`b."location_id"`, locations)} ${Prisma.join(filters.length ? filters : [Prisma.empty], '')}
        GROUP BY b."item_id", b."variant_id", b."location_id"
      )`;
    const [rows, totals] = await Promise.all([
      this.prisma.$queryRaw<Array<Record<string, any>>>`${base}
        SELECT s.*, i."name" AS item_name, i."item_code", i."category_id", bu."code" AS base_uom_code, v."name" AS variant_name,
               l."name" AS location_name, l."code" AS location_code, p."quantity" AS pool_qty, p."value" AS pool_value, p."currency"
        FROM s
        JOIN "inventory_items" i ON i."id" = s."item_id"
        JOIN "inventory_uoms" bu ON bu."id" = i."base_uom_id"
        LEFT JOIN "inventory_variants" v ON v."id" = s."variant_id"
        JOIN "resource_locations" l ON l."id" = s."location_id"
        LEFT JOIN "inventory_valuation_pools" p ON p."workspace_id" = ${workspaceId} AND p."item_id" = s."item_id"
          AND p."variant_key" = COALESCE(s."variant_id", '') AND p."ownership_type" = 'COMPANY'
        ${statusFilter}
        ORDER BY i."name" ASC, l."name" ASC, s."item_id", s."location_id"
        LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`,
      this.prisma.$queryRaw<Array<{ n: bigint }>>`${base} SELECT COUNT(*)::bigint AS n FROM s ${statusFilter}`,
    ]);
    return {
      page,
      pageSize,
      total: Number(totals[0]?.n ?? 0),
      quantitiesAre: 'Per location, in each item’s base unit. Physical = usable + pending inspection + quarantined + damaged.',
      items: rows.map((r) => this.stockRow(r, canSeeCosts)),
    };
  }

  private stockRow(r: Record<string, any>, canSeeCosts: boolean) {
    const available = hp(r.available);
    const reorder = r.reorder_point === null || r.reorder_point === undefined ? null : hp(r.reorder_point);
    const status = available.lte(0) ? 'OUT_OF_STOCK' : reorder && available.lte(reorder) ? 'LOW_STOCK' : 'IN_STOCK';
    const avg = r.pool_qty && hp(r.pool_qty).gt(0) ? hp(r.pool_value).div(hp(r.pool_qty)) : null;
    return {
      item: { id: r.item_id, name: r.item_name, itemCode: r.item_code, baseUom: r.base_uom_code, categoryId: r.category_id },
      variant: r.variant_id ? { id: r.variant_id, name: r.variant_name } : null,
      location: { id: r.location_id, name: r.location_name, code: r.location_code },
      physical: decStr(r.physical),
      usable: decStr(r.usable),
      reserved: decStr(r.reserved),
      available: available.toFixed(),
      pendingInspection: decStr(r.pending_inspection),
      quarantined: decStr(r.quarantined),
      damaged: decStr(r.damaged),
      incomingInTransit: decStr(r.incoming_in_transit),
      reorderPoint: reorder ? reorder.toFixed() : null,
      status,
      lastMovementAt: r.last_movement_at,
      ...(canSeeCosts
        ? {
            averageUnitCost: avg ? avg.toDecimalPlaces(4, D.ROUND_HALF_UP).toFixed() : null,
            estimatedValue: avg ? roundValue(avg.mul(hp(r.physical).plus(hp(r.incoming_in_transit)))).toFixed() : null,
            currency: r.currency ?? null,
          }
        : {}),
    };
  }

  /** Item drawer: per-location breakdown, open reservations and recent movements. */
  async itemStock(actorId: string, workspaceId: string, itemId: string) {
    const item = await this.prisma.inventoryItem.findFirst({
      where: { id: itemId, workspaceId },
      select: { id: true, name: true, itemCode: true, trackingMode: true, classification: true, baseUom: { select: { code: true, name: true } } },
    });
    if (!item) throw new InventoryError(404, 'INVALID_ITEM', 'Item not found.');
    const [stock, movements, reservations] = await Promise.all([
      this.listStock(actorId, workspaceId, { itemId, pageSize: 100 }),
      this.authz.can(actorId, PermissionKey.INVENTORY_LEDGER_READ, { workspaceId }).then((ok) =>
        ok ? this.listMovements(actorId, workspaceId, { itemId, limit: 20 }).then((m) => m.items) : [],
      ),
      this.listReservations(actorId, workspaceId, { itemId, status: 'OPEN' }).then((r) => r.items).catch(() => []),
    ]);
    const sum = (k: 'physical' | 'available' | 'reserved' | 'incomingInTransit') =>
      stock.items.reduce((s, r) => s.plus(hp(r[k])), new D(0)).toFixed();
    return {
      item,
      totals: { physical: sum('physical'), available: sum('available'), reserved: sum('reserved'), inTransit: sum('incomingInTransit') },
      locations: stock.items,
      reservations,
      recentMovements: movements,
    };
  }

  // ---------------------------------------------------------------------------
  // Reservations and transfers
  // ---------------------------------------------------------------------------

  async listReservations(actorId: string, workspaceId: string, q: { itemId?: string; locationId?: string; status?: string }) {
    const { locations } = await this.gate(actorId, workspaceId, PermissionKey.INVENTORY_STOCK_READ, [STOCK_FEATURE]);
    const where: Prisma.Sql[] = [Prisma.sql`r."workspace_id" = ${workspaceId}`];
    if (q.itemId) where.push(Prisma.sql`r."item_id" = ${q.itemId}`);
    if (q.locationId) where.push(Prisma.sql`r."location_id" = ${q.locationId}`);
    if (q.status === 'OPEN') where.push(Prisma.sql`r."status" IN ('ACTIVE', 'PARTIALLY_FULFILLED')`);
    else if (q.status) where.push(Prisma.sql`r."status" = ${q.status}`);
    const rows = await this.prisma.$queryRaw<Array<Record<string, any>>>`
      SELECT r.*, i."name" AS item_name, i."item_code", bu."code" AS base_uom_code, l."name" AS location_name
      FROM "inventory_reservations" r
      JOIN "inventory_items" i ON i."id" = r."item_id"
      JOIN "inventory_uoms" bu ON bu."id" = i."base_uom_id"
      JOIN "resource_locations" l ON l."id" = r."location_id"
      WHERE ${Prisma.join(where, ' AND ')} ${this.locFilter(Prisma.sql`r."location_id"`, locations)}
      ORDER BY r."created_at" DESC LIMIT 200`;
    return { items: rows.map((r) => this.reservationRow(r)) };
  }

  async getReservation(actorId: string, workspaceId: string, id: string) {
    const { locations } = await this.gate(actorId, workspaceId, PermissionKey.INVENTORY_STOCK_READ, [STOCK_FEATURE]).catch(async (e) => {
      // A poster without stock.read still receives the result of their own command.
      if (await this.authz.can(actorId, PermissionKey.INVENTORY_RESERVATIONS_MANAGE, { workspaceId })) {
        return { locations: await this.engine.accessibleLocationIds(actorId, workspaceId) };
      }
      throw e;
    });
    const [r] = await this.prisma.$queryRaw<Array<Record<string, any>>>`
      SELECT r.*, i."name" AS item_name, i."item_code", bu."code" AS base_uom_code, l."name" AS location_name
      FROM "inventory_reservations" r
      JOIN "inventory_items" i ON i."id" = r."item_id"
      JOIN "inventory_uoms" bu ON bu."id" = i."base_uom_id"
      JOIN "resource_locations" l ON l."id" = r."location_id"
      WHERE r."workspace_id" = ${workspaceId} AND r."id" = ${id} ${this.locFilter(Prisma.sql`r."location_id"`, locations)}`;
    if (!r) throw new InventoryError(404, 'RESERVATION_NOT_FOUND', 'Reservation not found.');
    return this.reservationRow(r);
  }

  private reservationRow(r: Record<string, any>) {
    const q = hp(r.quantity);
    const outstanding = q.minus(hp(r.fulfilled_quantity)).minus(hp(r.released_quantity));
    const open = ['ACTIVE', 'PARTIALLY_FULFILLED'].includes(r.status);
    const expiredPending = open && r.expires_at && new Date(r.expires_at).getTime() <= Date.now();
    return {
      id: r.id,
      reference: r.reference,
      status: r.status,
      item: { id: r.item_id, name: r.item_name, itemCode: r.item_code, baseUom: r.base_uom_code },
      variantId: r.variant_id,
      location: { id: r.location_id, name: r.location_name },
      quantity: q.toFixed(),
      fulfilledQuantity: decStr(r.fulfilled_quantity),
      releasedQuantity: decStr(r.released_quantity),
      outstandingQuantity: open ? outstanding.toFixed() : '0',
      /** Past expiry but not yet swept: no longer blocks stock for new postings. */
      expiredPendingRelease: Boolean(expiredPending),
      expiresAt: r.expires_at,
      purpose: r.purpose,
      externalReference: r.external_reference,
      createdBy: r.created_by,
      createdAt: r.created_at,
      closedAt: r.closed_at,
      closeReason: r.close_reason,
      version: r.version,
    };
  }

  async listTransfers(actorId: string, workspaceId: string, q: { status?: string; locationId?: string }) {
    const { locations } = await this.gate(actorId, workspaceId, PermissionKey.INVENTORY_STOCK_READ, [STOCK_FEATURE]);
    const where: Prisma.Sql[] = [Prisma.sql`t."workspace_id" = ${workspaceId}`];
    if (q.status === 'OPEN') where.push(Prisma.sql`t."status" NOT IN ('RECEIVED', 'CANCELLED', 'CLOSED')`);
    else if (q.status) where.push(Prisma.sql`t."status" = ${q.status}`);
    if (q.locationId) where.push(Prisma.sql`(t."source_location_id" = ${q.locationId} OR t."destination_location_id" = ${q.locationId})`);
    const access =
      locations === null
        ? Prisma.empty
        : locations.length === 0
          ? Prisma.sql` AND false`
          : Prisma.sql` AND (t."source_location_id" IN (${Prisma.join(locations)}) OR t."destination_location_id" IN (${Prisma.join(locations)}))`;
    const rows = await this.prisma.$queryRaw<Array<Record<string, any>>>`
      SELECT t.*, sl."name" AS source_name, dl."name" AS destination_name,
        COUNT(tl."id")::int AS line_count,
        COALESCE(SUM(tl."requested_quantity"), 0) AS requested, COALESCE(SUM(tl."dispatched_quantity"), 0) AS dispatched,
        COALESCE(SUM(tl."received_quantity"), 0) AS received, COALESCE(SUM(tl."returned_quantity"), 0) AS returned
      FROM "inventory_transfers" t
      JOIN "resource_locations" sl ON sl."id" = t."source_location_id"
      JOIN "resource_locations" dl ON dl."id" = t."destination_location_id"
      LEFT JOIN "inventory_transfer_lines" tl ON tl."transfer_id" = t."id"
      WHERE ${Prisma.join(where, ' AND ')} ${access}
      GROUP BY t."id", sl."name", dl."name"
      ORDER BY t."created_at" DESC LIMIT 200`;
    return {
      items: rows.map((t) => ({
        id: t.id,
        reference: t.reference,
        status: t.status,
        source: { id: t.source_location_id, name: t.source_name },
        destination: { id: t.destination_location_id, name: t.destination_name },
        lineCount: t.line_count,
        requested: decStr(t.requested),
        dispatched: decStr(t.dispatched),
        received: decStr(t.received),
        returned: decStr(t.returned),
        inTransit: hp(t.dispatched).minus(hp(t.received)).minus(hp(t.returned)).toFixed(),
        requestedDate: t.requested_date,
        expectedArrivalDate: t.expected_arrival_date,
        createdAt: t.created_at,
        version: t.version,
      })),
    };
  }

  async getTransfer(actorId: string, workspaceId: string, id: string) {
    const locations = await this.engine.accessibleLocationIds(actorId, workspaceId);
    const canRead =
      (await this.authz.can(actorId, PermissionKey.INVENTORY_STOCK_READ, { workspaceId })) ||
      (await this.authz.can(actorId, PermissionKey.INVENTORY_TRANSFERS_RECEIVE, { workspaceId })) ||
      (await this.authz.can(actorId, PermissionKey.INVENTORY_TRANSFERS_DISPATCH, { workspaceId })) ||
      (await this.authz.can(actorId, PermissionKey.INVENTORY_TRANSFERS_CREATE, { workspaceId }));
    if (!canRead) throw new InventoryError(403, 'LOCATION_ACCESS_DENIED', 'You cannot view transfers.');
    await this.config.assertFeatureActive(workspaceId, 'inventory');
    const [t] = await this.prisma.$queryRaw<Array<Record<string, any>>>`
      SELECT t.*, sl."name" AS source_name, sl."code" AS source_code, dl."name" AS destination_name, dl."code" AS destination_code
      FROM "inventory_transfers" t
      JOIN "resource_locations" sl ON sl."id" = t."source_location_id"
      JOIN "resource_locations" dl ON dl."id" = t."destination_location_id"
      WHERE t."workspace_id" = ${workspaceId} AND t."id" = ${id}`;
    if (!t || (locations !== null && !locations.includes(t.source_location_id) && !locations.includes(t.destination_location_id))) {
      throw new InventoryError(404, 'TRANSFER_NOT_FOUND', 'Transfer not found.');
    }
    const lines = await this.prisma.$queryRaw<Array<Record<string, any>>>`
      SELECT tl.*, i."name" AS item_name, i."item_code", bu."code" AS base_uom_code, v."name" AS variant_name
      FROM "inventory_transfer_lines" tl
      JOIN "inventory_items" i ON i."id" = tl."item_id"
      JOIN "inventory_uoms" bu ON bu."id" = i."base_uom_id"
      LEFT JOIN "inventory_variants" v ON v."id" = tl."variant_id"
      WHERE tl."workspace_id" = ${workspaceId} AND tl."transfer_id" = ${id} ORDER BY tl."line_no"`;
    const txns = await this.prisma.$queryRaw<Array<Record<string, any>>>`
      SELECT "id", "reference", "transaction_type", "posted_at", "actor_id" FROM "inventory_transactions"
      WHERE "workspace_id" = ${workspaceId} AND "transfer_id" = ${id} ORDER BY "posting_seq"`;
    return {
      id: t.id,
      reference: t.reference,
      status: t.status,
      version: t.version,
      source: { id: t.source_location_id, name: t.source_name, code: t.source_code },
      destination: { id: t.destination_location_id, name: t.destination_name, code: t.destination_code },
      requestedDate: t.requested_date,
      expectedArrivalDate: t.expected_arrival_date,
      notes: t.notes,
      createdBy: t.created_by,
      createdAt: t.created_at,
      lines: lines.map((l) => {
        const dispatched = hp(l.dispatched_quantity);
        return {
          id: l.id,
          lineNo: l.line_no,
          item: { id: l.item_id, name: l.item_name, itemCode: l.item_code, baseUom: l.base_uom_code },
          variant: l.variant_id ? { id: l.variant_id, name: l.variant_name } : null,
          requested: decStr(l.requested_quantity),
          dispatched: dispatched.toFixed(),
          received: decStr(l.received_quantity),
          returned: decStr(l.returned_quantity),
          inTransit: dispatched.minus(hp(l.received_quantity)).minus(hp(l.returned_quantity)).toFixed(),
          undispatched: hp(l.requested_quantity).minus(dispatched).toFixed(),
        };
      }),
      timeline: txns.map((x) => ({ id: x.id, reference: x.reference, transactionType: x.transaction_type, postedAt: x.posted_at, actorId: x.actor_id })),
    };
  }

  // ---------------------------------------------------------------------------
  // Command center, valuation and history
  // ---------------------------------------------------------------------------

  async overview(actorId: string, workspaceId: string, locationId?: string) {
    const { canSeeCosts, locations } = await this.gate(actorId, workspaceId, PermissionKey.INVENTORY_STOCK_READ);
    let scope = locations;
    if (locationId) {
      if (locations !== null && !locations.includes(locationId)) throw new InventoryError(403, 'LOCATION_ACCESS_DENIED', 'You do not have access to this location.');
      scope = [locationId];
    }
    const lf = this.locFilter(Prisma.sql`b."location_id"`, scope);
    const [stock] = await this.prisma.$queryRaw<Array<Record<string, any>>>`
      WITH s AS (
        SELECT b."item_id", b."variant_id", b."location_id",
          SUM(CASE WHEN b."stock_state" = 'AVAILABLE' THEN b."quantity" - b."reserved_quantity" ELSE 0 END) AS available,
          SUM(CASE WHEN b."stock_state" <> 'IN_TRANSIT' THEN b."quantity" ELSE 0 END) AS physical,
          SUM(CASE WHEN b."stock_state" IN ('QUARANTINED', 'DAMAGED', 'PENDING_INSPECTION') THEN b."quantity" ELSE 0 END) AS restricted,
          SUM(b."reserved_quantity") AS reserved,
          MAX(COALESCE(c."reorder_point", i."reorder_point")) AS reorder_point
        FROM "inventory_balances" b
        JOIN "inventory_items" i ON i."id" = b."item_id"
        LEFT JOIN "inventory_item_locations" c ON c."workspace_id" = b."workspace_id" AND c."item_id" = b."item_id"
          AND c."location_id" = b."location_id" AND (c."variant_id" IS NULL OR c."variant_id" = b."variant_id")
        WHERE b."workspace_id" = ${workspaceId} ${lf}
        GROUP BY b."item_id", b."variant_id", b."location_id"
      )
      SELECT
        COUNT(DISTINCT s."item_id") FILTER (WHERE s.physical > 0)::int AS items_in_stock,
        COUNT(*) FILTER (WHERE s.available <= 0)::int AS out_of_stock_positions,
        COUNT(*) FILTER (WHERE s.reorder_point IS NOT NULL AND s.available > 0 AND s.available <= s.reorder_point)::int AS low_stock_positions,
        COUNT(*) FILTER (WHERE s.restricted > 0)::int AS restricted_positions,
        COUNT(*) FILTER (WHERE s.reserved > 0)::int AS reserved_positions
      FROM s`;
    const transferAccess =
      scope === null ? Prisma.empty : scope.length === 0 ? Prisma.sql` AND false`
        : Prisma.sql` AND (t."source_location_id" IN (${Prisma.join(scope)}) OR t."destination_location_id" IN (${Prisma.join(scope)}))`;
    const [tr] = await this.prisma.$queryRaw<Array<{ awaiting: number }>>`
      SELECT COUNT(DISTINCT t."id")::int AS awaiting FROM "inventory_transfers" t
      JOIN "inventory_transfer_lines" tl ON tl."transfer_id" = t."id"
      WHERE t."workspace_id" = ${workspaceId} AND tl."dispatched_quantity" - tl."received_quantity" - tl."returned_quantity" > 0 ${transferAccess}`;
    const [rs] = await this.prisma.$queryRaw<Array<{ open: number; stale: number }>>`
      SELECT COUNT(*)::int AS open, COUNT(*) FILTER (WHERE r."expires_at" IS NOT NULL AND r."expires_at" <= (now() AT TIME ZONE 'UTC'))::int AS stale
      FROM "inventory_reservations" r WHERE r."workspace_id" = ${workspaceId} AND r."status" IN ('ACTIVE', 'PARTIALLY_FULFILLED')
      ${this.locFilter(Prisma.sql`r."location_id"`, scope)}`;
    const activity = await this.prisma.$queryRaw<Array<{ day: Date; transaction_type: string; n: number }>>`
      SELECT date_trunc('day', t."posted_at") AS day, t."transaction_type", COUNT(DISTINCT t."id")::int AS n
      FROM "inventory_transactions" t JOIN "inventory_movements" m ON m."transaction_id" = t."id"
      WHERE t."workspace_id" = ${workspaceId} AND t."posted_at" >= (now() AT TIME ZONE 'UTC') - interval '14 days'
      ${this.locFilter(Prisma.sql`m."location_id"`, scope)}
      GROUP BY 1, 2 ORDER BY 1`;
    let valuation: Record<string, string> | undefined;
    if (canSeeCosts) {
      const v = await this.valuationTotals(workspaceId, scope);
      valuation = v;
    }
    return {
      scope: scope === null ? 'ALL_LOCATIONS' : scope.length === 1 && locationId ? 'LOCATION' : 'AUTHORIZED_LOCATIONS',
      itemsInStock: stock?.items_in_stock ?? 0,
      outOfStockPositions: stock?.out_of_stock_positions ?? 0,
      lowStockPositions: stock?.low_stock_positions ?? 0,
      restrictedPositions: stock?.restricted_positions ?? 0,
      reservedPositions: stock?.reserved_positions ?? 0,
      transfersInTransit: tr?.awaiting ?? 0,
      openReservations: rs?.open ?? 0,
      staleReservations: rs?.stale ?? 0,
      /** Transaction counts per day (never sums incompatible units). */
      activity: activity.map((a) => ({ day: a.day.toISOString().slice(0, 10), transactionType: a.transaction_type, count: a.n })),
      ...(valuation ? { ownedValueByCurrency: valuation } : {}),
    };
  }

  /** Owned inventory value per currency. Location-scoped totals are proportional at average cost. */
  private async valuationTotals(workspaceId: string, scope: string[] | null): Promise<Record<string, string>> {
    if (scope === null) {
      const rows = await this.prisma.$queryRaw<Array<{ currency: string; v: Num }>>`
        SELECT "currency", SUM("value") AS v FROM "inventory_valuation_pools"
        WHERE "workspace_id" = ${workspaceId} AND "ownership_type" = 'COMPANY' GROUP BY "currency"`;
      return Object.fromEntries(rows.map((r) => [r.currency, hp(r.v).toFixed()]));
    }
    const rows = await this.prisma.$queryRaw<Array<{ currency: string; qty: Num; pool_qty: Num; pool_value: Num }>>`
      SELECT p."currency", SUM(b."quantity") AS qty, p."quantity" AS pool_qty, p."value" AS pool_value
      FROM "inventory_balances" b JOIN "inventory_valuation_pools" p ON p."workspace_id" = b."workspace_id"
        AND p."item_id" = b."item_id" AND p."variant_key" = b."variant_key" AND p."ownership_type" = b."ownership_type"
      WHERE b."workspace_id" = ${workspaceId} ${this.locFilter(Prisma.sql`b."location_id"`, scope)}
      GROUP BY p."id", p."currency", p."quantity", p."value"`;
    const out: Record<string, Dec> = {};
    for (const r of rows) {
      if (hp(r.pool_qty).isZero()) continue;
      out[r.currency] = (out[r.currency] || new D(0)).plus(roundValue(hp(r.pool_value).mul(hp(r.qty)).div(hp(r.pool_qty))));
    }
    return Object.fromEntries(Object.entries(out).map(([c, v]) => [c, v.toFixed()]));
  }

  async valuation(actorId: string, workspaceId: string) {
    const { locations } = await this.gate(actorId, workspaceId, PermissionKey.INVENTORY_COSTS_READ);
    const rows = await this.prisma.$queryRaw<Array<Record<string, any>>>`
      SELECT p.*, i."name" AS item_name, i."item_code", bu."code" AS base_uom_code
      FROM "inventory_valuation_pools" p
      JOIN "inventory_items" i ON i."id" = p."item_id"
      JOIN "inventory_uoms" bu ON bu."id" = i."base_uom_id"
      WHERE p."workspace_id" = ${workspaceId} AND p."quantity" > 0
      ORDER BY i."name" LIMIT 1000`;
    if (locations !== null) {
      return {
        method: 'WEIGHTED_AVERAGE',
        scope: 'AUTHORIZED_LOCATIONS',
        totalsByCurrency: await this.valuationTotals(workspaceId, locations),
        items: [],
        note: 'Per-item workspace valuation is limited to users with access to every location.',
      };
    }
    return {
      method: 'WEIGHTED_AVERAGE',
      scope: 'WORKSPACE',
      poolScope: 'Item (and variant) across the whole workspace, company-owned stock only',
      totalsByCurrency: await this.valuationTotals(workspaceId, null),
      items: rows.map((p) => ({
        item: { id: p.item_id, name: p.item_name, itemCode: p.item_code, baseUom: p.base_uom_code },
        variantId: p.variant_id,
        quantity: decStr(p.quantity),
        value: decStr(p.value),
        averageUnitCost: hp(p.value).div(hp(p.quantity)).toDecimalPlaces(6, D.ROUND_HALF_UP).toFixed(),
        currency: p.currency,
      })),
    };
  }

  /** Damage / wastage / loss value from posted adjustments (historical cost). */
  async wastage(actorId: string, workspaceId: string, from?: string, to?: string) {
    const { canSeeCosts, locations } = await this.gate(actorId, workspaceId, PermissionKey.INVENTORY_LEDGER_READ);
    const rows = await this.prisma.$queryRaw<Array<Record<string, any>>>`
      SELECT t."reason_code", m."item_id", i."name" AS item_name, bu."code" AS base_uom_code, m."currency",
             SUM(-m."quantity") AS qty, SUM(-m."extended_cost") AS value, COUNT(DISTINCT t."id")::int AS n
      FROM "inventory_movements" m JOIN "inventory_transactions" t ON t."id" = m."transaction_id"
      JOIN "inventory_items" i ON i."id" = m."item_id" JOIN "inventory_uoms" bu ON bu."id" = i."base_uom_id"
      WHERE m."workspace_id" = ${workspaceId} AND t."transaction_type" = 'ADJUSTMENT' AND m."quantity" < 0
        AND t."reason_code" IN (${Prisma.join([...WASTAGE_REASONS, 'LOSS', 'THEFT_REVIEW'])})
        ${from ? Prisma.sql`AND t."posted_at" >= ${from}::date` : Prisma.empty}
        ${to ? Prisma.sql`AND t."posted_at" < (${to}::date + 1)` : Prisma.empty}
        ${this.locFilter(Prisma.sql`m."location_id"`, locations)}
      GROUP BY t."reason_code", m."item_id", i."name", bu."code", m."currency" ORDER BY i."name"`;
    return {
      items: rows.map((r) => ({
        reasonCode: r.reason_code,
        item: { id: r.item_id, name: r.item_name, baseUom: r.base_uom_code },
        quantity: decStr(r.qty),
        transactions: r.n,
        ...(canSeeCosts ? { value: decStr(r.value), currency: r.currency } : {}),
      })),
    };
  }

  /**
   * Historical balances reconstructed from the immutable ledger: every movement whose
   * transaction was POSTED on or before the end of `asOf` (UTC). This is "known at cutoff",
   * not a re-dated view; backdating is not permitted outside opening stock.
   */
  async historical(actorId: string, workspaceId: string, asOf: string, itemId?: string, locationId?: string) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(asOf || '')) throw new InventoryError(400, 'INVALID_QUANTITY', 'asOf must be YYYY-MM-DD.');
    const { locations } = await this.gate(actorId, workspaceId, PermissionKey.INVENTORY_LEDGER_READ);
    const rows = await this.prisma.$queryRaw<Array<Record<string, any>>>`
      SELECT m."item_id", m."variant_id", m."location_id", m."stock_state", SUM(m."quantity") AS qty,
             i."name" AS item_name, bu."code" AS base_uom_code, l."name" AS location_name
      FROM "inventory_movements" m
      JOIN "inventory_transactions" t ON t."id" = m."transaction_id"
      JOIN "inventory_items" i ON i."id" = m."item_id"
      JOIN "inventory_uoms" bu ON bu."id" = i."base_uom_id"
      JOIN "resource_locations" l ON l."id" = m."location_id"
      WHERE m."workspace_id" = ${workspaceId} AND t."posted_at" < (${asOf}::date + 1)
        ${itemId ? Prisma.sql`AND m."item_id" = ${itemId}` : Prisma.empty}
        ${locationId ? Prisma.sql`AND m."location_id" = ${locationId}` : Prisma.empty}
        ${this.locFilter(Prisma.sql`m."location_id"`, locations)}
      GROUP BY m."item_id", m."variant_id", m."location_id", m."stock_state", i."name", bu."code", l."name"
      HAVING SUM(m."quantity") <> 0
      ORDER BY i."name", l."name" LIMIT 1000`;
    return {
      asOf,
      basis: 'POSTED_BY_CUTOFF',
      items: rows.map((r) => ({
        item: { id: r.item_id, name: r.item_name, baseUom: r.base_uom_code },
        variantId: r.variant_id,
        location: { id: r.location_id, name: r.location_name },
        stockState: r.stock_state,
        quantity: decStr(r.qty),
      })),
    };
  }

  // ---------------------------------------------------------------------------
  // Reconciliation (read-only: never repairs anything)
  // ---------------------------------------------------------------------------

  async reconcile(actorId: string, workspaceId: string) {
    await this.authz.assertPermission(actorId, PermissionKey.INVENTORY_RECONCILE, { workspaceId });
    await this.config.assertFeatureActive(workspaceId, 'inventory');
    return this.runReconciliation(workspaceId);
  }

  async runReconciliation(workspaceId: string) {
    const findings: Array<{ type: string; severity: 'CRITICAL' | 'WARNING'; expected: string; observed: string; detail: Record<string, unknown>; recommendation: string }> = [];
    const ledgerVsBalance = await this.prisma.$queryRaw<Array<Record<string, any>>>`
      WITH l AS (
        SELECT "item_id", "variant_key", "location_id", "ownership_type", "stock_state", SUM("quantity") AS q
        FROM "inventory_movements" WHERE "workspace_id" = ${workspaceId}
        GROUP BY 1, 2, 3, 4, 5
      ), b AS (
        SELECT "item_id", "variant_key", "location_id", "ownership_type", "stock_state", "quantity" AS q
        FROM "inventory_balances" WHERE "workspace_id" = ${workspaceId}
      )
      SELECT COALESCE(l."item_id", b."item_id") AS item_id, COALESCE(l."location_id", b."location_id") AS location_id,
             COALESCE(l."stock_state", b."stock_state") AS stock_state, COALESCE(l.q, 0) AS ledger_q, COALESCE(b.q, 0) AS balance_q
      FROM l FULL OUTER JOIN b USING ("item_id", "variant_key", "location_id", "ownership_type", "stock_state")
      WHERE COALESCE(l.q, 0) <> COALESCE(b.q, 0)`;
    for (const r of ledgerVsBalance) {
      findings.push({
        type: 'LEDGER_BALANCE_MISMATCH',
        severity: 'CRITICAL',
        expected: decStr(r.ledger_q)!,
        observed: decStr(r.balance_q)!,
        detail: { itemId: r.item_id, locationId: r.location_id, stockState: r.stock_state },
        recommendation: 'Do not edit balances. Investigate recent postings; rebuild the projection from the ledger under a maintenance window.',
      });
    }
    const reservedMismatch = await this.prisma.$queryRaw<Array<Record<string, any>>>`
      WITH r AS (
        SELECT "item_id", "variant_key", "location_id", SUM("quantity" - "fulfilled_quantity" - "released_quantity") AS q
        FROM "inventory_reservations" WHERE "workspace_id" = ${workspaceId} AND "status" IN ('ACTIVE', 'PARTIALLY_FULFILLED')
        GROUP BY 1, 2, 3
      ), b AS (
        SELECT "item_id", "variant_key", "location_id", "reserved_quantity" AS q FROM "inventory_balances"
        WHERE "workspace_id" = ${workspaceId} AND "stock_state" = 'AVAILABLE' AND "ownership_type" = 'COMPANY'
      )
      SELECT COALESCE(r."item_id", b."item_id") AS item_id, COALESCE(r."location_id", b."location_id") AS location_id,
             COALESCE(r.q, 0) AS reservations_q, COALESCE(b.q, 0) AS balance_q
      FROM r FULL OUTER JOIN b USING ("item_id", "variant_key", "location_id")
      WHERE COALESCE(r.q, 0) <> COALESCE(b.q, 0)`;
    for (const r of reservedMismatch) {
      findings.push({
        type: 'RESERVATION_TOTAL_MISMATCH',
        severity: 'CRITICAL',
        expected: decStr(r.reservations_q)!,
        observed: decStr(r.balance_q)!,
        detail: { itemId: r.item_id, locationId: r.location_id },
        recommendation: 'Compare open reservations with the balance reserved quantity; release stale reservations through the API.',
      });
    }
    const poolMismatch = await this.prisma.$queryRaw<Array<Record<string, any>>>`
      WITH b AS (
        SELECT "item_id", "variant_key", "ownership_type", SUM("quantity") AS q FROM "inventory_balances"
        WHERE "workspace_id" = ${workspaceId} GROUP BY 1, 2, 3
      ), mv AS (
        -- Internal legs (transfers, condition changes) are recorded as equal +/- pairs and net to zero.
        SELECT "item_id", "variant_key", "ownership_type", SUM("extended_cost") AS v
        FROM "inventory_movements" WHERE "workspace_id" = ${workspaceId}
        GROUP BY 1, 2, 3
      )
      SELECT p."item_id", p."quantity" AS pool_q, COALESCE(b.q, 0) AS balance_q, p."value" AS pool_v, COALESCE(mv.v, 0) AS ledger_v
      FROM "inventory_valuation_pools" p
      LEFT JOIN b ON b."item_id" = p."item_id" AND b."variant_key" = p."variant_key" AND b."ownership_type" = p."ownership_type"
      LEFT JOIN mv ON mv."item_id" = p."item_id" AND mv."variant_key" = p."variant_key" AND mv."ownership_type" = p."ownership_type"
      WHERE p."workspace_id" = ${workspaceId} AND (p."quantity" <> COALESCE(b.q, 0) OR p."value" <> COALESCE(mv.v, 0))`;
    for (const r of poolMismatch) {
      if (!hp(r.pool_q).eq(hp(r.balance_q))) {
        findings.push({
          type: 'VALUATION_QUANTITY_MISMATCH',
          severity: 'CRITICAL',
          expected: decStr(r.balance_q)!,
          observed: decStr(r.pool_q)!,
          detail: { itemId: r.item_id },
          recommendation: 'Valuation pool quantity must equal total physical + in-transit stock. Investigate the last postings for this item.',
        });
      }
      if (!hp(r.pool_v).eq(hp(r.ledger_v))) {
        findings.push({
          type: 'VALUATION_VALUE_MISMATCH',
          severity: 'CRITICAL',
          expected: decStr(r.ledger_v)!,
          observed: decStr(r.pool_v)!,
          detail: { itemId: r.item_id },
          recommendation: 'Pool value must equal the sum of valued ledger movements. Investigate cost postings for this item.',
        });
      }
    }
    const transit = await this.prisma.$queryRaw<Array<Record<string, any>>>`
      WITH t AS (
        SELECT tr."destination_location_id" AS location_id, tl."item_id", tl."variant_key",
               SUM(tl."dispatched_quantity" - tl."received_quantity" - tl."returned_quantity") AS q
        FROM "inventory_transfer_lines" tl JOIN "inventory_transfers" tr ON tr."id" = tl."transfer_id"
        WHERE tl."workspace_id" = ${workspaceId} GROUP BY 1, 2, 3
        UNION ALL
        -- Master Prompt 03: materials issued to an employee and not yet acknowledged are in transit at their custody location.
        SELECT c."location_id", l."item_id", l."variant_key",
               SUM(l."issued_quantity" - l."acknowledged_quantity" - l."handover_rejected_quantity") AS q
        FROM "material_request_lines" l JOIN "material_requests" r ON r."id" = l."request_id"
        JOIN "inventory_custody_locations" c ON c."workspace_id" = r."workspace_id" AND c."user_id" = r."requester_id"
        WHERE l."workspace_id" = ${workspaceId} AND r."accounting_model" = 'CUSTODY' GROUP BY 1, 2, 3
      ), t2 AS (
        SELECT "location_id", "item_id", "variant_key", SUM(q) AS q FROM t GROUP BY 1, 2, 3
      ), b AS (
        SELECT "location_id", "item_id", "variant_key", "quantity" AS q FROM "inventory_balances"
        WHERE "workspace_id" = ${workspaceId} AND "stock_state" = 'IN_TRANSIT'
      )
      SELECT COALESCE(t2."item_id", b."item_id") AS item_id, COALESCE(t2."location_id", b."location_id") AS location_id,
             COALESCE(t2.q, 0) AS transfer_q, COALESCE(b.q, 0) AS balance_q
      FROM t2 FULL OUTER JOIN b USING ("location_id", "item_id", "variant_key")
      WHERE COALESCE(t2.q, 0) <> COALESCE(b.q, 0)`;
    for (const r of transit) {
      findings.push({
        type: 'TRANSIT_MISMATCH',
        severity: 'CRITICAL',
        expected: decStr(r.transfer_q)!,
        observed: decStr(r.balance_q)!,
        detail: { itemId: r.item_id, destinationLocationId: r.location_id },
        recommendation: 'In-transit stock must equal open transfer quantities plus materials awaiting employee handover.',
      });
    }
    // Master Prompt 03: usable custody stock equals what material requests say each employee holds.
    const custody = await this.prisma.$queryRaw<Array<Record<string, any>>>`
      WITH m AS (
        SELECT c."location_id", l."item_id", l."variant_key",
               SUM(l."acknowledged_quantity" - l."consumed_quantity" - l."wasted_quantity" - l."returned_quantity") AS q
        FROM "material_request_lines" l JOIN "material_requests" r ON r."id" = l."request_id"
        JOIN "inventory_custody_locations" c ON c."workspace_id" = r."workspace_id" AND c."user_id" = r."requester_id"
        WHERE l."workspace_id" = ${workspaceId} AND r."accounting_model" = 'CUSTODY' GROUP BY 1, 2, 3
      ), b AS (
        SELECT b."location_id", b."item_id", b."variant_key", SUM(b."quantity") AS q FROM "inventory_balances" b
        JOIN "inventory_custody_locations" c ON c."location_id" = b."location_id"
        WHERE b."workspace_id" = ${workspaceId} AND b."stock_state" <> 'IN_TRANSIT' GROUP BY 1, 2, 3
      )
      SELECT COALESCE(m."item_id", b."item_id") AS item_id, COALESCE(m."location_id", b."location_id") AS location_id,
             COALESCE(m.q, 0) AS document_q, COALESCE(b.q, 0) AS balance_q
      FROM m FULL OUTER JOIN b USING ("location_id", "item_id", "variant_key")
      WHERE COALESCE(m.q, 0) <> COALESCE(b.q, 0)`;
    for (const r of custody) {
      findings.push({
        type: 'MATERIAL_CUSTODY_MISMATCH',
        severity: 'CRITICAL',
        expected: decStr(r.document_q)!,
        observed: decStr(r.balance_q)!,
        detail: { itemId: r.item_id, custodyLocationId: r.location_id },
        recommendation: 'Employee custody stock must equal acknowledged minus consumed, wasted and returned on material requests.',
      });
    }
    const stale = await this.prisma.$queryRaw<Array<{ n: number }>>`
      SELECT COUNT(*)::int AS n FROM "inventory_reservations" WHERE "workspace_id" = ${workspaceId}
        AND "status" IN ('ACTIVE', 'PARTIALLY_FULFILLED') AND "expires_at" < (now() AT TIME ZONE 'UTC') - interval '1 hour'`;
    if ((stale[0]?.n ?? 0) > 0) {
      findings.push({
        type: 'STALE_RESERVATIONS',
        severity: 'WARNING',
        expected: '0',
        observed: String(stale[0].n),
        detail: {},
        recommendation: 'Reservations expired over an hour ago are still open; check the reservation expiry worker.',
      });
    }
    return {
      workspaceId,
      runReference: `REC-${Date.now()}`,
      verifiedAt: new Date().toISOString(),
      checks: ['LEDGER_VS_BALANCE', 'RESERVATIONS_VS_BALANCE', 'VALUATION_QUANTITY', 'VALUATION_VALUE', 'TRANSIT', 'MATERIAL_CUSTODY', 'STALE_RESERVATIONS'],
      healthy: findings.filter((f) => f.severity === 'CRITICAL').length === 0,
      findings,
    };
  }
}
