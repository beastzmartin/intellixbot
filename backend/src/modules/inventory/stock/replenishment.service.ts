import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../core/database/prisma.service';
import { PermissionKey } from '../../rbac/constants/permissions.constant';
import { AuthorizationService } from '../../rbac/services/authorization.service';
import { ResourceConfigService } from '../../resources/services/resource-config.service';
import { D, Dec, hp } from './stock-math';
import { StockPostingEngine } from './stock-posting.engine';
import { CUSTODY_LOCATION_TYPE, STOCK_FEATURE } from './stock.constants';

type Num = Prisma.Decimal | null;

/**
 * Deterministic replenishment (Master Prompt 04, sections 11 and 14–15). No AI, no forecasts, no writes.
 *
 * Per item and stock-holding location (employee custody locations excluded), in base units:
 *   free        = usable AVAILABLE − reserved           (reservations are subtracted exactly once)
 *   openDemand  = Σ approved material-request lines from this location: approved − issued − cancelled − still reserved
 *                 (the reserved part is already inside `reserved`, so it is not counted again)
 *   incoming    = IN_TRANSIT at this location (dispatched transfers only; draft documents never count)
 *   projected   = free − openDemand + incoming
 *   target      = reorder point (item-location setting, else item setting, else 0)
 *   shortage    = max(0, target − projected)
 * Transfer suggestion: surplus elsewhere = free − openDemand − target (> 0 only), largest first, from
 * locations the caller may see. Purchase quantity = shortage − transfer, rounded up to whole purchase
 * units when the item has a default purchase unit with a direct conversion.
 */
@Injectable()
export class ReplenishmentService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authz: AuthorizationService,
    private readonly config: ResourceConfigService,
    private readonly engine: StockPostingEngine,
  ) {}

  async plan(actorId: string, workspaceId: string, q: { locationId?: string; itemId?: string; onlyShortages?: boolean }) {
    await this.authz.assertPermission(actorId, PermissionKey.INVENTORY_STOCK_READ, { workspaceId });
    await this.config.assertFeatureActive(workspaceId, 'inventory');
    await this.config.assertFeatureActive(workspaceId, 'inventory', STOCK_FEATURE);
    const accessible = await this.engine.accessibleLocationIds(actorId, workspaceId);
    const canSeeCosts = await this.authz.can(actorId, PermissionKey.INVENTORY_COSTS_READ, { workspaceId });

    const rows = await this.prisma.$queryRaw<Array<{
      item_id: string; variant_key: string; location_id: string; usable: Num; reserved: Num; incoming: Num; demand: Num;
      reorder_point: Num; item_name: string; base_uom: string; location_name: string; purchase_uom_id: string | null; base_uom_id: string;
      pool_qty: Num; pool_value: Num; currency: string | null;
    }>>`
      WITH b AS (
        SELECT b."item_id", b."variant_key", b."location_id",
          SUM(CASE WHEN b."stock_state" = 'AVAILABLE' THEN b."quantity" ELSE 0 END) AS usable,
          SUM(CASE WHEN b."stock_state" = 'AVAILABLE' THEN b."reserved_quantity" ELSE 0 END) AS reserved,
          SUM(CASE WHEN b."stock_state" = 'IN_TRANSIT' THEN b."quantity" ELSE 0 END) AS incoming
        FROM "inventory_balances" b WHERE b."workspace_id" = ${workspaceId} GROUP BY 1, 2, 3
      ), d AS (
        SELECT l."item_id", l."variant_key", r."source_location_id" AS location_id,
          SUM(GREATEST(COALESCE(l."approved_quantity", 0) - l."issued_quantity" - l."cancelled_quantity"
              - COALESCE((SELECT SUM(x."quantity" - x."fulfilled_quantity" - x."released_quantity") FROM "inventory_reservations" x
                          WHERE x."source_type" = 'MATERIAL_REQUEST_LINE' AND x."source_id" = l."id" AND x."status" IN ('ACTIVE', 'PARTIALLY_FULFILLED')), 0), 0)) AS demand
        FROM "material_request_lines" l JOIN "material_requests" r ON r."id" = l."request_id"
        WHERE r."workspace_id" = ${workspaceId} AND r."status" = 'APPROVED' AND l."superseded_at" IS NULL
        GROUP BY 1, 2, 3
      ), keys AS (
        SELECT "item_id", "variant_key", "location_id" FROM b UNION SELECT "item_id", "variant_key", "location_id" FROM d
      )
      SELECT k."item_id", k."variant_key", k."location_id", b.usable, b.reserved, b.incoming, d.demand,
        COALESCE(c."reorder_point", i."reorder_point") AS reorder_point,
        i."name" AS item_name, bu."code" AS base_uom, i."base_uom_id", i."default_purchase_uom_id" AS purchase_uom_id, l."name" AS location_name,
        p."quantity" AS pool_qty, p."value" AS pool_value, p."currency"
      FROM keys k
      JOIN "inventory_items" i ON i."id" = k."item_id" AND i."status" <> 'ARCHIVED'
      JOIN "inventory_uoms" bu ON bu."id" = i."base_uom_id"
      JOIN "resource_locations" l ON l."id" = k."location_id" AND l."location_type" <> ${CUSTODY_LOCATION_TYPE} AND l."status" = 'ACTIVE'
      LEFT JOIN b ON b."item_id" = k."item_id" AND b."variant_key" = k."variant_key" AND b."location_id" = k."location_id"
      LEFT JOIN d ON d."item_id" = k."item_id" AND d."variant_key" = k."variant_key" AND d."location_id" = k."location_id"
      LEFT JOIN "inventory_item_locations" c ON c."workspace_id" = ${workspaceId} AND c."item_id" = k."item_id" AND c."location_id" = k."location_id"
        AND (c."variant_id" IS NULL OR c."variant_id" = NULLIF(k."variant_key", ''))
      LEFT JOIN "inventory_valuation_pools" p ON p."workspace_id" = ${workspaceId} AND p."item_id" = k."item_id" AND p."variant_key" = k."variant_key" AND p."ownership_type" = 'COMPANY'
      ${q.itemId ? Prisma.sql`WHERE k."item_id" = ${q.itemId}` : Prisma.empty}
      ORDER BY i."name", l."name"
      LIMIT 2000`;

    const visible = (loc: string) => accessible === null || accessible.includes(loc);
    const lines = rows.map((r) => {
      const free = hp(r.usable).minus(hp(r.reserved));
      const demand = hp(r.demand);
      const incoming = hp(r.incoming);
      const target = r.reorder_point === null ? new D(0) : hp(r.reorder_point);
      const projected = free.minus(demand).plus(incoming);
      const shortage = D.max(new D(0), target.minus(projected));
      const surplus = D.max(new D(0), free.minus(demand).minus(target));
      return { r, free, demand, incoming, target, projected, shortage, surplus };
    });

    const conversions = await this.purchaseConversions(workspaceId, rows);
    const out = [];
    for (const x of lines) {
      if (!visible(x.r.location_id)) continue;
      if (q.locationId && x.r.location_id !== q.locationId) continue;
      if (q.onlyShortages && x.shortage.isZero()) continue;
      // Transfers: other visible locations with genuine surplus, largest first (never more than needed).
      let remaining = x.shortage;
      const transfers: Array<{ fromLocationId: string; fromLocationName: string; quantity: string }> = [];
      if (remaining.gt(0)) {
        const donors = lines
          .filter((o) => o.r.item_id === x.r.item_id && o.r.variant_key === x.r.variant_key && o.r.location_id !== x.r.location_id && o.surplus.gt(0) && visible(o.r.location_id))
          .sort((a, b) => b.surplus.comparedTo(a.surplus) || a.r.location_id.localeCompare(b.r.location_id));
        for (const dn of donors) {
          if (remaining.lte(0)) break;
          const take = D.min(remaining, dn.surplus);
          transfers.push({ fromLocationId: dn.r.location_id, fromLocationName: dn.r.location_name, quantity: take.toFixed() });
          remaining = remaining.minus(take);
        }
      }
      const conv = conversions.get(x.r.item_id);
      let purchase: { baseQuantity: string; purchaseUnits: string | null; purchaseUnit: string | null; excessOverNeed: string } | null = null;
      if (remaining.gt(0)) {
        if (conv) {
          const units = remaining.div(conv.factor).ceil();
          const base = units.mul(conv.factor);
          purchase = { baseQuantity: base.toFixed(), purchaseUnits: units.toFixed(), purchaseUnit: conv.code, excessOverNeed: base.minus(remaining).toFixed() };
        } else {
          purchase = { baseQuantity: remaining.toFixed(), purchaseUnits: null, purchaseUnit: null, excessOverNeed: '0' };
        }
      }
      const avg = x.r.pool_qty && hp(x.r.pool_qty).gt(0) ? hp(x.r.pool_value).div(hp(x.r.pool_qty)) : null;
      out.push({
        item: { id: x.r.item_id, name: x.r.item_name, baseUom: x.r.base_uom },
        variantId: x.r.variant_key || null,
        location: { id: x.r.location_id, name: x.r.location_name },
        usable: hp(x.r.usable).toFixed(),
        reserved: hp(x.r.reserved).toFixed(),
        free: x.free.toFixed(),
        openDemand: x.demand.toFixed(),
        incomingInTransit: x.incoming.toFixed(),
        projected: x.projected.toFixed(),
        target: x.target.toFixed(),
        targetSource: x.r.reorder_point === null ? 'NONE' : 'REORDER_POINT',
        shortage: x.shortage.toFixed(),
        suggestedTransfers: transfers,
        suggestedPurchase: purchase,
        ...(canSeeCosts && purchase && avg
          ? { estimatedPurchaseValueAtAverageCost: avg.mul(purchase.baseQuantity).toDecimalPlaces(2, D.ROUND_HALF_UP).toFixed(), currency: x.r.currency }
          : {}),
        explanation:
          `free ${x.free.toFixed()} (= usable ${hp(x.r.usable).toFixed()} − reserved ${hp(x.r.reserved).toFixed()}) − open demand ${x.demand.toFixed()} + incoming ${x.incoming.toFixed()} = projected ${x.projected.toFixed()}; ` +
          `target ${x.target.toFixed()} → shortage ${x.shortage.toFixed()}` +
          (transfers.length ? `; transfer ${transfers.map((t) => `${t.quantity} from ${t.fromLocationName}`).join(', ')}` : '') +
          (purchase ? `; buy ${purchase.purchaseUnits ? `${purchase.purchaseUnits} ${purchase.purchaseUnit} (= ${purchase.baseQuantity})` : purchase.baseQuantity}` : ''),
      });
    }
    return {
      generatedAt: new Date().toISOString(),
      method: 'DETERMINISTIC_REORDER_POINT_V1',
      basis: 'Current balances, reservations, approved material requests and dispatched transfers. No forecast. Suggestions only: nothing is reserved, transferred or purchased.',
      excluded: ['Employee custody locations', 'Draft or pending documents', 'Quarantined, damaged and pending-inspection stock (not usable)'],
      lines: out,
    };
  }

  /** Direct conversion from the item's default purchase unit to its base unit (item-specific first). */
  private async purchaseConversions(workspaceId: string, rows: Array<{ item_id: string; purchase_uom_id: string | null; base_uom_id: string }>) {
    const out = new Map<string, { factor: Dec; code: string }>();
    for (const r of rows) {
      if (!r.purchase_uom_id || r.purchase_uom_id === r.base_uom_id || out.has(r.item_id)) continue;
      const [c] = await this.prisma.$queryRaw<Array<{ factor: Prisma.Decimal; code: string }>>`
        SELECT c."factor", u."code" FROM "inventory_uom_conversions" c JOIN "inventory_uoms" u ON u."id" = c."from_uom_id"
        WHERE c."workspace_id" = ${workspaceId} AND c."is_active" = true AND c."from_uom_id" = ${r.purchase_uom_id} AND c."to_uom_id" = ${r.base_uom_id}
          AND (c."item_id" = ${r.item_id} OR c."item_id" IS NULL)
        ORDER BY (c."item_id" IS NULL) ASC LIMIT 1`;
      if (c && hp(c.factor).gt(0)) out.set(r.item_id, { factor: hp(c.factor), code: c.code });
    }
    return out;
  }
}
