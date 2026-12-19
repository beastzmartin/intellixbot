import { Injectable, Logger, Optional } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'crypto';
import { PrismaService } from '../../../core/database/prisma.service';
import { OutboxService } from '../../events/services/outbox.service';
import { PermissionKey } from '../../rbac/constants/permissions.constant';
import { AuthorizationService } from '../../rbac/services/authorization.service';
import { ResourceConfigService } from '../../resources/services/resource-config.service';
import { D, Dec, decStr, hp, payloadFingerprint, toBaseQuantity, unitCostOf, weightedAverageOutflow } from './stock-math';
import { InventoryError } from './stock.errors';
import {
  BalanceKey,
  INBOUND_ALLOWED_CLASSIFICATIONS,
  OwnershipType,
  POSTING_POLICY_VERSION,
  REFERENCE_PREFIX,
  StockState,
  TransactionType,
  CUSTODY_LOCATION_TYPE,
  balanceKeyString,
  parseAllowedRoles,
  todayUtcDate,
} from './stock.constants';

export type Tx = Prisma.TransactionClient;

export interface CommandContext {
  actorId: string;
  workspaceId: string;
  commandType: string;
  idempotencyKey: string;
  /** Consequential request payload; fingerprinted to detect key reuse with different content. */
  payload: unknown;
  permission: PermissionKey;
  /** Inventory sub-features that must be ACTIVE (inventory module itself is always checked). */
  features: string[];
  correlationId?: string;
}

export interface CommandOutcome {
  resultType: 'TRANSACTION' | 'RESERVATION' | 'TRANSFER' | 'MATERIAL_REQUEST' | 'SERVICE_RECIPE' | 'TASK_REQUIREMENTS';
  resultId: string;
  replay: boolean;
}

export interface LockedItem {
  id: string;
  itemCode: string;
  name: string;
  status: string;
  classification: string;
  trackingMode: string;
  hasVariants: boolean;
  baseUomId: string;
  baseUomPrecision: number;
  currency: string;
}

export interface LockedBalance {
  id: string | null;
  key: BalanceKey;
  quantity: Dec;
  reserved: Dec;
}

export interface LockedPool {
  id: string;
  quantity: Dec;
  value: Dec;
  currency: string;
}

export type MovementCost =
  /** Value enters the pool (receipt, opening, return at historical cost, found stock). */
  | { kind: 'IN'; value: Dec }
  /** Value leaves the pool at the current weighted average (issue, loss, write-off). */
  | { kind: 'OUT_AVERAGE' }
  /** Exactly this value leaves the pool (compensating reversal of an inflow). */
  | { kind: 'OUT_EXACT'; value: Dec }
  /** Internal move inside one pool (transfer leg, condition change): value snapshot only. */
  | { kind: 'INTERNAL'; value?: Dec };

export interface MovementSpec {
  key: BalanceKey;
  movementType: string;
  /** Signed canonical base-unit quantity. */
  quantity: Dec;
  cost: MovementCost;
  entered?: { quantity: Dec; uomId: string; factor: Dec };
  sourceMovementId?: string | null;
  /** Reserved quantity of this reservation consumed by this (outbound AVAILABLE) movement. */
  reservationConsumption?: { reservationId: string; quantity: Dec };
}

export interface PostingRequest {
  transactionType: TransactionType;
  movements: MovementSpec[];
  reasonCode?: string | null;
  reason?: string | null;
  notes?: string | null;
  externalReference?: string | null;
  effectiveDate?: string | null;
  sourceTransactionId?: string | null;
  reversalOfTransactionId?: string | null;
  transferId?: string | null;
  reservationId?: string | null;
  /** Opening stock may be dated in the past; every other posting is dated today. */
  allowBackdate?: boolean;
}

export interface PostingResult {
  transactionId: string;
  reference: string;
  postingSeq: bigint;
  movementIds: string[];
}

const RETRYABLE_PG = ['40001', '40P01'];
const MAX_ATTEMPTS = 4;

/**
 * Inventory Posting Engine — the only code path allowed to change stock (Master Prompt 02, 5.2).
 *
 * Lock order (identical for every command, which is what prevents deadlocks):
 *   1. shared policy lock  pg_advisory_xact_lock_shared('resmod:<ws>')  — module/feature
 *      deactivation takes the same key exclusively, so the two can never interleave
 *   2. actor authority     workspace + membership + role rows FOR SHARE, then permission re-check
 *   3. idempotency claim   INSERT ... ON CONFLICT DO NOTHING on (ws, command, key)
 *   4. documents           reservation / transfer / source transaction FOR UPDATE (command body)
 *   5. items, locations    FOR SHARE, sorted by id (blocks base-unit/tracking edits mid-posting)
 *   6. balances            created if missing, then FOR UPDATE, sorted by balance identity
 *   7. valuation pools     created if missing, then FOR UPDATE, sorted by pool identity
 *   8. inserts             transaction header, movements, outbox event
 * All of it runs in one READ COMMITTED transaction; deadlocks and serialization failures are
 * retried a bounded number of times with jittered backoff.
 */
@Injectable()
export class StockPostingEngine {
  private readonly logger = new Logger(StockPostingEngine.name);
  /** Test-only fault injection (honoured only when NODE_ENV === 'test'). */
  testFailpoint: null | 'after-movements' | 'after-balances' = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly authz: AuthorizationService,
    private readonly config: ResourceConfigService,
    @Optional() private readonly outbox?: OutboxService,
  ) {}

  // ---------------------------------------------------------------------------
  // Command runner: policy, authority, idempotency, retries
  // ---------------------------------------------------------------------------

  async runCommand(
    ctx: CommandContext,
    body: (tx: Tx, commandId: string) => Promise<{ resultType: CommandOutcome['resultType']; resultId: string }>,
  ): Promise<CommandOutcome> {
    const key = String(ctx.idempotencyKey || '').trim();
    if (!/^[A-Za-z0-9._:-]{8,120}$/.test(key)) {
      throw new InventoryError(400, 'IDEMPOTENCY_KEY_REQUIRED', 'Send an idempotencyKey of 8-120 letters, digits or . _ : - characters.');
    }
    // Fail fast outside the transaction (fresh checks; re-verified inside under locks).
    await this.authz.assertPermission(ctx.actorId, ctx.permission, { workspaceId: ctx.workspaceId });
    await this.assertFeatures(ctx.workspaceId, ctx.features);

    const hash = payloadFingerprint({ commandType: ctx.commandType, payload: ctx.payload });
    let attempt = 0;
    for (;;) {
      attempt++;
      try {
        return await this.prisma.$transaction(
          async (tx) => {
            await this.acquirePolicyLock(tx, ctx.workspaceId);
            await this.assertFeaturesTx(tx, ctx.workspaceId, ctx.features);
            await this.authz.lockActorAuthority(tx, ctx.actorId, { workspaceId: ctx.workspaceId });
            await this.authz.assertPermission(ctx.actorId, ctx.permission, { workspaceId: ctx.workspaceId });

            const claimed = await tx.$queryRaw<Array<{ id: string }>>`
              INSERT INTO "inventory_commands" ("id", "workspace_id", "command_type", "idempotency_key", "payload_hash", "actor_id")
              VALUES (${randomUUID()}, ${ctx.workspaceId}, ${ctx.commandType}, ${key}, ${hash}, ${ctx.actorId})
              ON CONFLICT ("workspace_id", "command_type", "idempotency_key") DO NOTHING
              RETURNING "id"`;
            if (claimed.length === 0) {
              const [prior] = await tx.$queryRaw<
                Array<{ payload_hash: string; result_type: string | null; result_id: string | null }>
              >`SELECT "payload_hash", "result_type", "result_id" FROM "inventory_commands"
                WHERE "workspace_id" = ${ctx.workspaceId} AND "command_type" = ${ctx.commandType} AND "idempotency_key" = ${key}`;
              if (!prior || prior.payload_hash !== hash) {
                throw new InventoryError(409, 'DUPLICATE_IDEMPOTENCY_KEY', 'This idempotency key was already used for a different request.');
              }
              if (!prior.result_type || !prior.result_id) {
                throw new InventoryError(409, 'COMMAND_IN_PROGRESS', 'The original request is still being processed. Retry shortly.');
              }
              return { resultType: prior.result_type as CommandOutcome['resultType'], resultId: prior.result_id, replay: true };
            }
            const commandId = claimed[0].id;
            const out = await body(tx, commandId);
            await tx.$executeRaw`UPDATE "inventory_commands" SET "result_type" = ${out.resultType}, "result_id" = ${out.resultId}
              WHERE "id" = ${commandId}`;
            return { ...out, replay: false };
          },
          { timeout: 30000, maxWait: 15000 },
        );
      } catch (err) {
        if (attempt < MAX_ATTEMPTS && this.isRetryable(err)) {
          const wait = 15 * 2 ** attempt + Math.floor(Math.random() * 25);
          this.logger.warn(`inventory command ${ctx.commandType} retry ${attempt} after conflict (${wait}ms)`);
          await new Promise((r) => setTimeout(r, wait));
          continue;
        }
        throw this.mapDbError(err);
      }
    }
  }

  private isRetryable(err: unknown): boolean {
    const e = err as { code?: string; meta?: { code?: string }; message?: string };
    if (e?.code === 'P2034') return true;
    const pg = e?.meta?.code || '';
    if (RETRYABLE_PG.includes(pg)) return true;
    const msg = String(e?.message || '');
    return /deadlock detected|could not serialize access|40P01|40001/.test(msg);
  }

  private mapDbError(err: unknown): unknown {
    if (err instanceof InventoryError) return err;
    const e = err as { code?: string; meta?: { code?: string }; message?: string; getStatus?: () => number };
    if (typeof e?.getStatus === 'function') return err;
    const msg = String(e?.message || '');
    if (/inventory_movements_single_opening_key/.test(msg)) {
      return new InventoryError(409, 'OPENING_BALANCE_EXISTS', 'An opening balance was already posted for this item at this location.');
    }
    if (/inventory_transactions_reversal_of_transaction_id_key/.test(msg)) {
      return new InventoryError(409, 'ALREADY_REVERSED', 'This transaction has already been reversed.');
    }
    if (/inventory_balances_(qty|reserved)|inventory_valuation_pools_qty|inventory_reservations_qty|inventory_transfer_lines_qty/.test(msg)) {
      return new InventoryError(409, 'INVENTORY_CONCURRENCY_CONFLICT', 'Stock changed while this request was processed. Refresh and try again.');
    }
    if (this.isRetryable(err)) {
      return new InventoryError(409, 'INVENTORY_CONCURRENCY_CONFLICT', 'Too many concurrent changes to this stock. Try again.');
    }
    this.logger.error(`inventory posting failed: ${msg.slice(0, 300)}`);
    return err;
  }

  // ---------------------------------------------------------------------------
  // Policy: module + feature state, enforced before and inside the transaction
  // ---------------------------------------------------------------------------

  private async assertFeatures(workspaceId: string, features: string[]): Promise<void> {
    await this.config.assertFeatureActive(workspaceId, 'inventory');
    for (const f of features) await this.config.assertFeatureActive(workspaceId, 'inventory', f);
  }

  async acquirePolicyLock(tx: Tx, workspaceId: string): Promise<void> {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock_shared(hashtext(${`resmod:${workspaceId}`}))`;
  }

  /** Re-reads module/feature state under the shared policy lock (no cache). */
  async assertFeaturesTx(tx: Tx, workspaceId: string, features: string[]): Promise<void> {
    const [row] = await tx.$queryRaw<Array<{ status: string; enabled_features: string }>>`
      SELECT "status", "enabled_features" FROM "workspace_resource_modules"
      WHERE "workspace_id" = ${workspaceId} AND "module_key" = 'inventory'`;
    if (!row || row.status !== 'ACTIVE') {
      throw new InventoryError(403, 'INVENTORY_DISABLED', 'Inventory is not enabled in this workspace.');
    }
    let enabled: string[] = [];
    try {
      enabled = JSON.parse(row.enabled_features || '[]');
    } catch {
      enabled = [];
    }
    for (const f of features) {
      if (!enabled.includes(f)) {
        throw new InventoryError(403, 'FEATURE_NOT_AVAILABLE', `The "${f}" inventory feature is turned off for this workspace.`, { featureKey: f });
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Master data resolution and locks
  // ---------------------------------------------------------------------------

  /** Locks items FOR SHARE in id order and validates they can hold stock. */
  async lockItems(tx: Tx, workspaceId: string, itemIds: string[], inbound: Set<string>): Promise<Map<string, LockedItem>> {
    const out = new Map<string, LockedItem>();
    for (const id of Array.from(new Set(itemIds)).sort()) {
      const [row] = await tx.$queryRaw<
        Array<{
          id: string; item_code: string; name: string; status: string; classification: string; tracking_mode: string;
          has_variants: boolean; base_uom_id: string; currency: string; decimal_precision: number;
        }>
      >`SELECT i."id", i."item_code", i."name", i."status", i."classification", i."tracking_mode", i."has_variants",
               i."base_uom_id", i."currency", u."decimal_precision"
        FROM "inventory_items" i JOIN "inventory_uoms" u ON u."id" = i."base_uom_id"
        WHERE i."workspace_id" = ${workspaceId} AND i."id" = ${id}
        FOR SHARE OF i`;
      if (!row) throw new InventoryError(404, 'INVALID_ITEM', 'Item not found in this workspace.', { itemId: id });
      if (!INBOUND_ALLOWED_CLASSIFICATIONS.includes(row.classification)) {
        throw new InventoryError(400, 'INVALID_ITEM', `"${row.name}" is a ${row.classification.toLowerCase().replace('_', '-')} item and does not hold stock.`, { itemId: id });
      }
      if (row.tracking_mode !== 'NONE') {
        throw new InventoryError(
          409,
          'TRACKING_NOT_AVAILABLE',
          `"${row.name}" is ${row.tracking_mode.toLowerCase()}-tracked. Batch and serial stock posting is not available yet, so this item cannot be posted.`,
          { itemId: id, trackingMode: row.tracking_mode },
        );
      }
      if (row.status === 'ARCHIVED' || (inbound.has(id) && row.status !== 'ACTIVE')) {
        throw new InventoryError(409, 'INVALID_ITEM', `"${row.name}" is ${row.status.toLowerCase()} and cannot take new stock.`, { itemId: id });
      }
      out.set(id, {
        id: row.id,
        itemCode: row.item_code,
        name: row.name,
        status: row.status,
        classification: row.classification,
        trackingMode: row.tracking_mode,
        hasVariants: row.has_variants,
        baseUomId: row.base_uom_id,
        baseUomPrecision: Number(row.decimal_precision ?? 0),
        currency: row.currency,
      });
    }
    return out;
  }

  async assertVariant(tx: Tx, workspaceId: string, item: LockedItem, variantId: string | null | undefined): Promise<string | null> {
    if (!item.hasVariants) {
      if (variantId) throw new InventoryError(400, 'INVALID_ITEM', `"${item.name}" has no variants.`);
      return null;
    }
    if (!variantId) throw new InventoryError(400, 'INVALID_ITEM', `Choose a variant of "${item.name}".`, { itemId: item.id });
    const [v] = await tx.$queryRaw<Array<{ id: string; status: string }>>`
      SELECT "id", "status" FROM "inventory_variants"
      WHERE "workspace_id" = ${workspaceId} AND "id" = ${variantId} AND "item_id" = ${item.id} FOR SHARE`;
    if (!v || v.status === 'ARCHIVED') throw new InventoryError(404, 'INVALID_ITEM', 'Variant not found for this item.');
    return v.id;
  }

  /**
   * Locks locations FOR SHARE (id order) and enforces stock-holding eligibility plus the
   * Prompt 01 role-based location access list.
   */
  async lockLocations(
    tx: Tx,
    actorId: string,
    workspaceId: string,
    locationIds: string[],
    opts: { inbound: Set<string>; skipAccess?: boolean; allowCustody?: boolean },
  ): Promise<Map<string, { id: string; code: string; name: string }>> {
    const sec = await this.authz.getSecurityContext(actorId, workspaceId);
    const out = new Map<string, { id: string; code: string; name: string }>();
    for (const id of Array.from(new Set(locationIds)).sort()) {
      const [loc] = await tx.$queryRaw<
        Array<{ id: string; code: string; name: string; status: string; is_stock_holding: boolean; allowed_role_keys: string | null; location_type: string }>
      >`SELECT "id", "code", "name", "status", "is_stock_holding", "allowed_role_keys", "location_type" FROM "resource_locations"
        WHERE "workspace_id" = ${workspaceId} AND "id" = ${id} FOR SHARE`;
      if (!loc) throw new InventoryError(404, 'INVALID_STOCK_LOCATION', 'Location not found in this workspace.', { locationId: id });
      // Employee custody stock moves only through the material workflow (Master Prompt 03).
      if (loc.location_type === CUSTODY_LOCATION_TYPE && !opts.allowCustody) {
        throw new InventoryError(409, 'INVALID_STOCK_LOCATION', `${loc.name} is an employee custody location. Use the material request workflow.`, { locationId: id });
      }
      if (!opts.skipAccess && !this.canAccess(sec.isOwner, sec.role?.key || null, loc.allowed_role_keys)) {
        throw new InventoryError(403, 'LOCATION_ACCESS_DENIED', `You do not have access to ${loc.name}.`, { locationId: id });
      }
      if (!loc.is_stock_holding) {
        throw new InventoryError(400, 'INVALID_STOCK_LOCATION', `${loc.name} is a grouping location and cannot hold stock. Choose one of its stock-holding locations.`, { locationId: id });
      }
      if (loc.status === 'ARCHIVED' || (opts.inbound.has(id) && loc.status !== 'ACTIVE')) {
        throw new InventoryError(409, 'INVALID_STOCK_LOCATION', `${loc.name} is ${loc.status.toLowerCase()} and cannot take new stock.`, { locationId: id });
      }
      out.set(id, { id: loc.id, code: loc.code, name: loc.name });
    }
    return out;
  }

  canAccess(isOwner: boolean, roleKey: string | null, allowedRoleKeysJson: string | null | undefined): boolean {
    if (isOwner) return true;
    const allowed = parseAllowedRoles(allowedRoleKeysJson);
    if (!allowed || allowed.length === 0) return true;
    return Boolean(roleKey && allowed.includes(roleKey));
  }

  /** Location ids (in this workspace) the actor may see; null means "all". */
  async accessibleLocationIds(actorId: string, workspaceId: string): Promise<string[] | null> {
    const sec = await this.authz.getSecurityContext(actorId, workspaceId);
    if (sec.isOwner) return null;
    const rows = await this.prisma.resourceLocation.findMany({
      where: { workspaceId },
      select: { id: true, allowedRoleKeys: true },
    });
    const restricted = rows.some((r) => (parseAllowedRoles(r.allowedRoleKeys) || []).length > 0);
    if (!restricted) return null;
    return rows.filter((r) => this.canAccess(false, sec.role?.key || null, r.allowedRoleKeys)).map((r) => r.id);
  }

  /** Item-location configuration may switch an item off at a location. */
  async assertItemAllowedAt(tx: Tx, workspaceId: string, itemId: string, variantId: string | null, locationId: string): Promise<void> {
    const rows = await tx.$queryRaw<Array<{ is_enabled: boolean; variant_id: string | null }>>`
      SELECT "is_enabled", "variant_id" FROM "inventory_item_locations"
      WHERE "workspace_id" = ${workspaceId} AND "item_id" = ${itemId} AND "location_id" = ${locationId}`;
    const relevant = rows.filter((r) => r.variant_id === null || r.variant_id === variantId);
    if (relevant.some((r) => !r.is_enabled)) {
      throw new InventoryError(409, 'INVALID_STOCK_LOCATION', 'This item is switched off at the selected location.', { itemId, locationId });
    }
  }

  /**
   * Resolves the exact factor converting `uomId` into the item's base unit. Item-specific
   * packaging wins over workspace conversions; ambiguous definitions are rejected.
   */
  async resolveConversion(
    tx: Tx,
    workspaceId: string,
    item: LockedItem,
    uomId: string | null | undefined,
  ): Promise<{ uomId: string; factor: Dec; direction: 'FORWARD' | 'INVERSE' }> {
    if (!uomId || uomId === item.baseUomId) return { uomId: item.baseUomId, factor: new D(1), direction: 'FORWARD' };
    const rows = await tx.$queryRaw<Array<{ item_id: string | null; from_uom_id: string; to_uom_id: string; factor: Prisma.Decimal }>>`
      SELECT "item_id", "from_uom_id", "to_uom_id", "factor" FROM "inventory_uom_conversions"
      WHERE "workspace_id" = ${workspaceId} AND "is_active" = true
        AND ("item_id" = ${item.id} OR "item_id" IS NULL)
        AND (("from_uom_id" = ${uomId} AND "to_uom_id" = ${item.baseUomId}) OR ("from_uom_id" = ${item.baseUomId} AND "to_uom_id" = ${uomId}))`;
    const pick = (list: typeof rows) => {
      const fwd = list.filter((r) => r.from_uom_id === uomId);
      const inv = list.filter((r) => r.from_uom_id === item.baseUomId);
      const distinct = new Set([...fwd.map((r) => `F${hp(r.factor).toFixed()}`), ...inv.map((r) => `I${hp(r.factor).toFixed()}`)]);
      if (distinct.size > 1) {
        throw new InventoryError(409, 'INVALID_UNIT_CONVERSION', 'This unit has conflicting conversions for the item. Fix the unit settings first.');
      }
      if (fwd.length) return { uomId, factor: hp(fwd[0].factor), direction: 'FORWARD' as const };
      if (inv.length) return { uomId, factor: hp(inv[0].factor), direction: 'INVERSE' as const };
      return null;
    };
    const specific = pick(rows.filter((r) => r.item_id === item.id));
    const resolved = specific || pick(rows.filter((r) => r.item_id === null));
    if (!resolved) {
      throw new InventoryError(400, 'INVALID_UNIT_CONVERSION', `There is no direct conversion from the chosen unit to the base unit of "${item.name}".`);
    }
    if (resolved.factor.lte(0)) throw new InventoryError(400, 'INVALID_UNIT_CONVERSION', 'Unit conversion factor must be positive.');
    return resolved;
  }

  async normalizeQuantity(
    tx: Tx,
    workspaceId: string,
    item: LockedItem,
    entered: Dec,
    uomId: string | null | undefined,
  ): Promise<{ base: Dec; entered: { quantity: Dec; uomId: string; factor: Dec } }> {
    const conv = await this.resolveConversion(tx, workspaceId, item, uomId);
    const base = toBaseQuantity(entered, conv, item.baseUomPrecision);
    if (base.isZero()) throw new InventoryError(400, 'INVALID_QUANTITY', 'Quantity converts to zero base units.');
    const effectiveFactor = conv.direction === 'FORWARD' ? conv.factor : base.div(entered);
    return { base, entered: { quantity: entered, uomId: conv.uomId, factor: effectiveFactor } };
  }

  // ---------------------------------------------------------------------------
  // Balance and pool projections
  // ---------------------------------------------------------------------------

  /** Locks the given balance identities in deterministic order, creating rows that will receive stock. */
  async lockBalances(tx: Tx, workspaceId: string, keys: BalanceKey[], createKeys: Set<string>): Promise<Map<string, LockedBalance>> {
    const unique = new Map<string, BalanceKey>();
    for (const k of keys) unique.set(balanceKeyString(k), k);
    const out = new Map<string, LockedBalance>();
    for (const ks of Array.from(unique.keys()).sort()) {
      const k = unique.get(ks)!;
      if (createKeys.has(ks)) {
        await tx.$executeRaw`
          INSERT INTO "inventory_balances" ("id", "workspace_id", "item_id", "variant_id", "variant_key", "location_id", "ownership_type", "stock_state")
          VALUES (${randomUUID()}, ${workspaceId}, ${k.itemId}, ${k.variantId}, ${k.variantId ?? ''}, ${k.locationId}, ${k.ownershipType}, ${k.stockState})
          ON CONFLICT ("workspace_id", "item_id", "variant_key", "location_id", "ownership_type", "stock_state") DO NOTHING`;
      }
      const [row] = await tx.$queryRaw<Array<{ id: string; quantity: Prisma.Decimal; reserved_quantity: Prisma.Decimal }>>`
        SELECT "id", "quantity", "reserved_quantity" FROM "inventory_balances"
        WHERE "workspace_id" = ${workspaceId} AND "item_id" = ${k.itemId} AND "variant_key" = ${k.variantId ?? ''}
          AND "location_id" = ${k.locationId} AND "ownership_type" = ${k.ownershipType} AND "stock_state" = ${k.stockState}
        FOR UPDATE`;
      out.set(ks, {
        id: row?.id ?? null,
        key: k,
        quantity: row ? hp(row.quantity) : new D(0),
        reserved: row ? hp(row.reserved_quantity) : new D(0),
      });
    }
    return out;
  }

  async lockPools(
    tx: Tx,
    workspaceId: string,
    pools: Array<{ itemId: string; variantId: string | null; ownershipType: OwnershipType; currency: string }>,
  ): Promise<Map<string, LockedPool>> {
    const unique = new Map<string, (typeof pools)[number]>();
    for (const p of pools) unique.set(`${p.itemId}|${p.variantId ?? ''}|${p.ownershipType}`, p);
    const out = new Map<string, LockedPool>();
    for (const ks of Array.from(unique.keys()).sort()) {
      const p = unique.get(ks)!;
      await tx.$executeRaw`
        INSERT INTO "inventory_valuation_pools" ("id", "workspace_id", "item_id", "variant_id", "variant_key", "ownership_type", "currency")
        VALUES (${randomUUID()}, ${workspaceId}, ${p.itemId}, ${p.variantId}, ${p.variantId ?? ''}, ${p.ownershipType}, ${p.currency})
        ON CONFLICT ("workspace_id", "item_id", "variant_key", "ownership_type") DO NOTHING`;
      const [row] = await tx.$queryRaw<Array<{ id: string; quantity: Prisma.Decimal; value: Prisma.Decimal; currency: string }>>`
        SELECT "id", "quantity", "value", "currency" FROM "inventory_valuation_pools"
        WHERE "workspace_id" = ${workspaceId} AND "item_id" = ${p.itemId} AND "variant_key" = ${p.variantId ?? ''}
          AND "ownership_type" = ${p.ownershipType}
        FOR UPDATE`;
      out.set(ks, { id: row.id, quantity: hp(row.quantity), value: hp(row.value), currency: row.currency });
    }
    return out;
  }

  /**
   * Releases reservations on this balance whose expiry time has passed, so a delayed expiry
   * worker can never keep stock blocked. Reservations locked by other transactions are skipped
   * (never waited on), which keeps the lock order acyclic.
   */
  async expireDueReservationsOnBalance(tx: Tx, workspaceId: string, k: BalanceKey, excludeReservationId?: string | null): Promise<Dec> {
    if (k.stockState !== 'AVAILABLE') return new D(0);
    const due = await tx.$queryRaw<Array<{ id: string; quantity: Prisma.Decimal; fulfilled_quantity: Prisma.Decimal; released_quantity: Prisma.Decimal }>>`
      SELECT "id", "quantity", "fulfilled_quantity", "released_quantity" FROM "inventory_reservations"
      WHERE "workspace_id" = ${workspaceId} AND "item_id" = ${k.itemId} AND "variant_key" = ${k.variantId ?? ''}
        AND "location_id" = ${k.locationId} AND "ownership_type" = ${k.ownershipType}
        AND "status" IN ('ACTIVE', 'PARTIALLY_FULFILLED') AND "expires_at" IS NOT NULL AND "expires_at" <= (now() AT TIME ZONE 'UTC')
        AND "id" <> ${excludeReservationId ?? ''}
      ORDER BY "id"
      FOR UPDATE SKIP LOCKED`;
    let released = new D(0);
    for (const r of due) {
      const outstanding = hp(r.quantity).minus(hp(r.fulfilled_quantity)).minus(hp(r.released_quantity));
      if (outstanding.lte(0)) continue;
      await tx.$executeRaw`UPDATE "inventory_reservations"
        SET "released_quantity" = "released_quantity" + ${outstanding.toFixed()}::numeric, "status" = 'EXPIRED',
            "closed_at" = (now() AT TIME ZONE 'UTC'), "close_reason" = 'Expired', "version" = "version" + 1, "updated_at" = (now() AT TIME ZONE 'UTC')
        WHERE "id" = ${r.id}`;
      released = released.plus(outstanding);
    }
    if (released.gt(0)) {
      await tx.$executeRaw`UPDATE "inventory_balances"
        SET "reserved_quantity" = "reserved_quantity" - ${released.toFixed()}::numeric, "version" = "version" + 1, "updated_at" = (now() AT TIME ZONE 'UTC')
        WHERE "workspace_id" = ${workspaceId} AND "item_id" = ${k.itemId} AND "variant_key" = ${k.variantId ?? ''}
          AND "location_id" = ${k.locationId} AND "ownership_type" = ${k.ownershipType} AND "stock_state" = 'AVAILABLE'`;
    }
    return released;
  }

  /** Changes reserved quantity on a locked AVAILABLE balance without any physical movement. */
  async adjustReserved(tx: Tx, balance: LockedBalance, delta: Dec): Promise<void> {
    if (!balance.id) throw new InventoryError(409, 'INSUFFICIENT_AVAILABLE_STOCK', 'There is no available stock to reserve.');
    const nextReserved = balance.reserved.plus(delta);
    if (nextReserved.lt(0)) throw new InventoryError(409, 'RESERVATION_CONFLICT', 'Reservation totals are inconsistent.');
    if (nextReserved.gt(balance.quantity)) {
      throw new InventoryError(409, 'INSUFFICIENT_AVAILABLE_STOCK', 'Not enough available stock to reserve.', {
        physical: balance.quantity.toFixed(),
        reserved: balance.reserved.toFixed(),
        available: balance.quantity.minus(balance.reserved).toFixed(),
      });
    }
    await tx.$executeRaw`UPDATE "inventory_balances"
      SET "reserved_quantity" = ${nextReserved.toFixed()}::numeric, "version" = "version" + 1, "updated_at" = (now() AT TIME ZONE 'UTC')
      WHERE "id" = ${balance.id}`;
    balance.reserved = nextReserved;
  }

  // ---------------------------------------------------------------------------
  // Posting
  // ---------------------------------------------------------------------------

  /**
   * Posts one transaction: validates availability, values every movement, inserts the immutable
   * header + movements and updates balance and valuation projections — all inside `tx`.
   */
  async post(
    tx: Tx,
    actorId: string,
    workspaceId: string,
    commandId: string,
    req: PostingRequest,
    items: Map<string, LockedItem>,
    correlationId?: string,
  ): Promise<PostingResult> {
    if (req.movements.length === 0) throw new InventoryError(400, 'INVALID_QUANTITY', 'Nothing to post.');
    const effectiveDate = this.resolveEffectiveDate(req.effectiveDate, req.allowBackdate);

    const keys = req.movements.map((m) => m.key);
    const createKeys = new Set(req.movements.filter((m) => m.quantity.gt(0)).map((m) => balanceKeyString(m.key)));
    const balances = await this.lockBalances(tx, workspaceId, keys, createKeys);

    // Expired-but-unprocessed reservations must not block outbound stock.
    const consumedReservation = req.movements.find((m) => m.reservationConsumption)?.reservationConsumption?.reservationId ?? null;
    for (const m of req.movements) {
      if (m.quantity.lt(0) && m.key.stockState === 'AVAILABLE') {
        const b = balances.get(balanceKeyString(m.key))!;
        const freed = await this.expireDueReservationsOnBalance(tx, workspaceId, m.key, consumedReservation);
        b.reserved = b.reserved.minus(freed);
      }
    }

    const poolReqs = req.movements.map((m) => ({
      itemId: m.key.itemId,
      variantId: m.key.variantId,
      ownershipType: m.key.ownershipType,
      currency: items.get(m.key.itemId)!.currency,
    }));
    const pools = await this.lockPools(tx, workspaceId, poolReqs);

    // Sequential in-memory application (lines may hit the same balance or pool).
    const valued: Array<{ spec: MovementSpec; value: Dec; currency: string }> = [];
    for (const m of req.movements) {
      const b = balances.get(balanceKeyString(m.key))!;
      const pool = pools.get(`${m.key.itemId}|${m.key.variantId ?? ''}|${m.key.ownershipType}`)!;
      const consumed = m.reservationConsumption?.quantity ?? new D(0);
      if (m.quantity.lt(0)) {
        const out = m.quantity.abs();
        const freeAvailable = b.quantity.minus(b.reserved);
        if (consumed.gt(out)) throw new InventoryError(409, 'RESERVATION_CONFLICT', 'Reserved quantity exceeds the movement.');
        if (out.gt(b.quantity) || out.minus(consumed).gt(freeAvailable)) {
          const item = items.get(m.key.itemId)!;
          throw new InventoryError(409, 'INSUFFICIENT_AVAILABLE_STOCK', `Not enough ${m.key.stockState === 'AVAILABLE' ? 'available' : m.key.stockState.toLowerCase().replace('_', ' ')} stock of "${item.name}".`, {
            itemId: m.key.itemId,
            locationId: m.key.locationId,
            stockState: m.key.stockState,
            requested: out.toFixed(),
            physical: b.quantity.toFixed(),
            reservedForOthers: b.reserved.minus(consumed).toFixed(),
            available: freeAvailable.plus(consumed).toFixed(),
          });
        }
        b.quantity = b.quantity.minus(out);
        b.reserved = b.reserved.minus(consumed);
      } else {
        if (consumed.gt(0)) throw new InventoryError(400, 'RESERVATION_CONFLICT', 'Only outbound movements consume reservations.');
        b.quantity = b.quantity.plus(m.quantity);
      }

      let value: Dec;
      const qty = m.quantity.abs();
      switch (m.cost.kind) {
        case 'IN':
          if (m.quantity.lte(0)) throw new InventoryError(500 as number, 'VALUATION_POLICY_CONFLICT', 'Inflow cost on an outbound movement.');
          value = m.cost.value;
          pool.quantity = pool.quantity.plus(qty);
          pool.value = pool.value.plus(value);
          break;
        case 'OUT_AVERAGE':
          value = weightedAverageOutflow(pool.quantity, pool.value, qty);
          pool.quantity = pool.quantity.minus(qty);
          pool.value = pool.value.minus(value);
          break;
        case 'OUT_EXACT':
          value = m.cost.value;
          pool.quantity = pool.quantity.minus(qty);
          pool.value = pool.value.minus(value);
          if (pool.quantity.lt(0) || pool.value.lt(0) || (pool.quantity.isZero() && !pool.value.isZero())) {
            throw new InventoryError(409, 'VALUATION_POLICY_CONFLICT', 'Reversing this inflow would leave the item valuation inconsistent because stock received at this cost has already been used. Post an adjustment instead.');
          }
          break;
        case 'INTERNAL':
        default:
          value = m.cost.value ?? (pool.quantity.gt(0) ? weightedAverageOutflow(pool.quantity, pool.value, qty.gt(pool.quantity) ? pool.quantity : qty) : new D(0));
          break;
      }
      if (pool.quantity.lt(0)) throw new InventoryError(409, 'INSUFFICIENT_AVAILABLE_STOCK', 'Valuation pool would become negative.');
      valued.push({ spec: m, value, currency: pool.currency });
    }

    if (this.testFailpoint === 'after-balances' && process.env.NODE_ENV === 'test') {
      throw new Error('TEST_FAILPOINT after-balances');
    }

    // Header (reference uses the global posting sequence; gaps are acceptable, duplicates impossible).
    const [{ seq }] = await tx.$queryRaw<Array<{ seq: bigint }>>`
      SELECT nextval(pg_get_serial_sequence('inventory_transactions', 'posting_seq')) AS seq`;
    const reference = `${REFERENCE_PREFIX[req.transactionType]}-${String(seq).padStart(6, '0')}`;
    const transactionId = randomUUID();
    const corr = correlationId || randomUUID();
    await tx.$executeRaw`
      INSERT INTO "inventory_transactions" ("id", "workspace_id", "posting_seq", "reference", "transaction_type", "reason_code", "reason",
        "notes", "external_reference", "effective_date", "actor_id", "command_id", "source_transaction_id", "reversal_of_transaction_id",
        "transfer_id", "reservation_id", "correlation_id", "policy_version")
      VALUES (${transactionId}, ${workspaceId}, ${seq}, ${reference}, ${req.transactionType}, ${req.reasonCode ?? null}, ${req.reason ?? null},
        ${req.notes ?? null}, ${req.externalReference ?? null}, ${effectiveDate}::date, ${actorId}, ${commandId}, ${req.sourceTransactionId ?? null},
        ${req.reversalOfTransactionId ?? null}, ${req.transferId ?? null}, ${req.reservationId ?? null}, ${corr}, ${POSTING_POLICY_VERSION})`;

    const movementIds: string[] = [];
    let lineNo = 0;
    for (const v of valued) {
      lineNo++;
      const m = v.spec;
      const id = randomUUID();
      movementIds.push(id);
      const signedValue = m.quantity.lt(0) ? v.value.neg() : v.value;
      await tx.$executeRaw`
        INSERT INTO "inventory_movements" ("id", "workspace_id", "transaction_id", "posting_seq", "line_no", "movement_type", "item_id",
          "variant_id", "variant_key", "location_id", "stock_state", "ownership_type", "quantity", "entered_quantity", "entered_uom_id",
          "conversion_factor", "unit_cost", "extended_cost", "currency", "source_movement_id", "reservation_id")
        VALUES (${id}, ${workspaceId}, ${transactionId}, ${seq}, ${lineNo}, ${m.movementType}, ${m.key.itemId}, ${m.key.variantId},
          ${m.key.variantId ?? ''}, ${m.key.locationId}, ${m.key.stockState}, ${m.key.ownershipType}, ${m.quantity.toFixed()}::numeric,
          ${m.entered ? m.entered.quantity.toFixed() : null}::numeric, ${m.entered?.uomId ?? null},
          ${m.entered ? m.entered.factor.toDecimalPlaces(10, D.ROUND_HALF_UP).toFixed() : null}::numeric,
          ${unitCostOf(v.value, m.quantity).toFixed()}::numeric, ${signedValue.toFixed()}::numeric, ${v.currency},
          ${m.sourceMovementId ?? null}, ${m.reservationConsumption?.reservationId ?? null})`;
    }

    if (this.testFailpoint === 'after-movements' && process.env.NODE_ENV === 'test') {
      throw new Error('TEST_FAILPOINT after-movements');
    }

    // Projections: write the final in-memory state of every touched balance and pool.
    const lastMovement = movementIds[movementIds.length - 1];
    for (const b of balances.values()) {
      if (!b.id) continue;
      await tx.$executeRaw`UPDATE "inventory_balances"
        SET "quantity" = ${b.quantity.toFixed()}::numeric, "reserved_quantity" = ${b.reserved.toFixed()}::numeric,
            "version" = "version" + 1, "last_movement_id" = ${lastMovement}, "updated_at" = (now() AT TIME ZONE 'UTC')
        WHERE "id" = ${b.id}`;
    }
    for (const p of pools.values()) {
      await tx.$executeRaw`UPDATE "inventory_valuation_pools"
        SET "quantity" = ${p.quantity.toFixed()}::numeric, "value" = ${p.value.toFixed()}::numeric,
            "version" = "version" + 1, "last_transaction_id" = ${transactionId}, "updated_at" = (now() AT TIME ZONE 'UTC')
        WHERE "id" = ${p.id}`;
    }

    await this.recordEvent(tx, {
      eventType: 'inventory.transaction.posted',
      workspaceId,
      actorId,
      resourceType: 'inventory_transaction',
      resourceId: transactionId,
      correlationId: corr,
      data: {
        reference,
        transactionType: req.transactionType,
        postingSeq: String(seq),
        movementCount: movementIds.length,
        itemIds: Array.from(new Set(req.movements.map((m) => m.key.itemId))),
        locationIds: Array.from(new Set(req.movements.map((m) => m.key.locationId))),
        transferId: req.transferId ?? null,
        reservationId: req.reservationId ?? null,
        reversalOfTransactionId: req.reversalOfTransactionId ?? null,
      },
    });

    return { transactionId, reference, postingSeq: seq, movementIds };
  }

  async recordEvent(
    tx: Tx,
    e: { eventType: string; workspaceId: string; actorId: string | null; resourceType: string; resourceId: string; correlationId?: string; data: Record<string, unknown> },
  ): Promise<void> {
    if (!this.outbox) return;
    // Cost data is never placed in events (consumers may lack cost permission).
    await this.outbox.recordEvent({ ...e, eventVersion: 1 } as Parameters<OutboxService['recordEvent']>[0], tx);
  }

  private resolveEffectiveDate(raw: string | null | undefined, allowBackdate?: boolean): string {
    const today = todayUtcDate();
    if (!raw) return today;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(raw) || Number.isNaN(Date.parse(`${raw}T00:00:00Z`))) {
      throw new InventoryError(400, 'BACKDATING_NOT_ALLOWED', 'effectiveDate must be a YYYY-MM-DD date.');
    }
    // One day of tolerance either side covers every workspace time zone.
    const dayMs = 86400000;
    const diff = (Date.parse(`${raw}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / dayMs;
    if (diff > 1) throw new InventoryError(400, 'BACKDATING_NOT_ALLOWED', 'Stock cannot be posted with a future date.');
    if (diff < -1 && !allowBackdate) {
      throw new InventoryError(400, 'BACKDATING_NOT_ALLOWED', 'Backdated stock postings are not allowed. Only opening stock can carry an earlier date.');
    }
    return raw;
  }

  /** Whether any movement exists for the item (used to lock base unit and tracking mode). */
  async hasPostedTransactions(workspaceId: string, itemId: string, client: Tx | PrismaService = this.prisma): Promise<boolean> {
    const rows = await client.$queryRaw<Array<{ one: number }>>`
      SELECT 1 AS one FROM "inventory_movements" WHERE "workspace_id" = ${workspaceId} AND "item_id" = ${itemId} LIMIT 1`;
    return rows.length > 0;
  }

  /** Narrow helper for services that only need the decimal string of a stored value. */
  static s(v: Prisma.Decimal.Value | { toString(): string } | null | undefined): string | null {
    return decStr(v);
  }
}
