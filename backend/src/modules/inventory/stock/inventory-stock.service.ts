import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PermissionKey } from '../../rbac/constants/permissions.constant';
import {
  OpeningStockDto,
  ReverseTransactionDto,
  StockAdjustmentDto,
  StockConditionChangeDto,
  StockIssueDto,
  StockReceiptDto,
  StockReturnDto,
} from '../dto/stock.dto';
import { D, Dec, hp, parseDecimalInput, roundValue } from './stock-math';
import { InventoryError } from './stock.errors';
import { InventoryStockReadService } from './inventory-stock-read.service';
import { LockedItem, MovementSpec, StockPostingEngine, Tx } from './stock-posting.engine';
import { BalanceKey, RESERVATIONS_FEATURE, RESTRICTED_STATES, STOCK_FEATURE, StockState, TRANSFERS_FEATURE } from './stock.constants';

type CostedLine = { itemId: string; variantId?: string; quantity: string; uomId?: string; unitCost?: string; zeroCostConfirmed?: boolean };

/**
 * Inventory transaction service (Master Prompt 02, 5.1): turns validated commands into posting
 * requests. It never writes balances itself — every stock change goes through StockPostingEngine.
 */
@Injectable()
export class InventoryStockService {
  constructor(
    private readonly engine: StockPostingEngine,
    private readonly read: InventoryStockReadService,
  ) {}

  // ---------------------------------------------------------------------------
  // Shared line preparation
  // ---------------------------------------------------------------------------

  private async prepareLines(
    tx: Tx,
    actorId: string,
    workspaceId: string,
    locationIds: string[],
    lines: Array<{ itemId: string; variantId?: string; quantity: string; uomId?: string }>,
    inbound: boolean,
  ) {
    const items = await this.engine.lockItems(tx, workspaceId, lines.map((l) => l.itemId), new Set(inbound ? lines.map((l) => l.itemId) : []));
    await this.engine.lockLocations(tx, actorId, workspaceId, locationIds, { inbound: new Set(inbound ? locationIds : []) });
    const prepared: Array<{ item: LockedItem; variantId: string | null; base: Dec; entered: { quantity: Dec; uomId: string; factor: Dec }; raw: (typeof lines)[number] }> = [];
    for (const [i, l] of lines.entries()) {
      const item = items.get(l.itemId)!;
      const variantId = await this.engine.assertVariant(tx, workspaceId, item, l.variantId);
      const entered = parseDecimalInput(l.quantity, `lines[${i}].quantity`);
      const norm = await this.engine.normalizeQuantity(tx, workspaceId, item, entered, l.uomId);
      for (const loc of locationIds) await this.engine.assertItemAllowedAt(tx, workspaceId, item.id, variantId, loc);
      prepared.push({ item, variantId, base: norm.base, entered: norm.entered, raw: l });
    }
    return { items, prepared };
  }

  /** Inbound value = entered quantity x entered-unit cost; zero cost needs explicit confirmation. */
  private inboundValue(line: CostedLine, entered: Dec, index: number, opts: { required: boolean }): Dec | null {
    if (line.unitCost === undefined || line.unitCost === null || line.unitCost === '') {
      if (opts.required) {
        throw new InventoryError(400, 'VALUATION_POLICY_CONFLICT', `lines[${index}].unitCost is required. Unknown cost is never recorded as zero.`);
      }
      return null;
    }
    const unitCost = parseDecimalInput(line.unitCost, `lines[${index}].unitCost`, { allowZero: true });
    if (unitCost.isZero() && !line.zeroCostConfirmed) {
      throw new InventoryError(400, 'ZERO_COST_NOT_CONFIRMED', `lines[${index}] has a zero unit cost. Confirm it is genuinely free stock (zeroCostConfirmed).`);
    }
    return roundValue(entered.mul(unitCost));
  }

  private key(itemId: string, variantId: string | null, locationId: string, stockState: StockState): BalanceKey {
    return { itemId, variantId, locationId, ownershipType: 'COMPANY', stockState };
  }

  // ---------------------------------------------------------------------------
  // Opening stock
  // ---------------------------------------------------------------------------

  async postOpening(actorId: string, workspaceId: string, dto: OpeningStockDto) {
    const out = await this.engine.runCommand(
      {
        actorId,
        workspaceId,
        commandType: 'OPENING',
        idempotencyKey: dto.idempotencyKey,
        payload: dto,
        permission: PermissionKey.INVENTORY_OPENING_POST,
        features: [STOCK_FEATURE],
      },
      async (tx, commandId) => {
        const { items, prepared } = await this.prepareLines(tx, actorId, workspaceId, [dto.locationId], dto.lines, true);
        const seen = new Set<string>();
        const movements: MovementSpec[] = prepared.map((p, i) => {
          const k = `${p.item.id}|${p.variantId ?? ''}`;
          if (seen.has(k)) throw new InventoryError(400, 'OPENING_BALANCE_EXISTS', 'Each item can appear once in an opening stock document.');
          seen.add(k);
          const value = this.inboundValue(dto.lines[i], p.entered.quantity, i, { required: true })!;
          return {
            key: this.key(p.item.id, p.variantId, dto.locationId, 'AVAILABLE'),
            movementType: 'OPENING',
            quantity: p.base,
            cost: { kind: 'IN', value },
            entered: p.entered,
          };
        });
        for (const m of movements) {
          const exists = await tx.$queryRaw<Array<{ one: number }>>`
            SELECT 1 AS one FROM "inventory_movements" WHERE "workspace_id" = ${workspaceId} AND "item_id" = ${m.key.itemId}
              AND "variant_key" = ${m.key.variantId ?? ''} AND "location_id" = ${m.key.locationId} AND "ownership_type" = 'COMPANY'
              AND "movement_type" = 'OPENING' LIMIT 1`;
          if (exists.length) {
            throw new InventoryError(409, 'OPENING_BALANCE_EXISTS', `Opening stock for "${items.get(m.key.itemId)!.name}" was already posted here. Use a receipt or adjustment for later changes.`);
          }
        }
        const r = await this.engine.post(tx, actorId, workspaceId, commandId, {
          transactionType: 'OPENING',
          movements,
          notes: dto.notes,
          effectiveDate: dto.effectiveDate,
          allowBackdate: true,
        }, items);
        return { resultType: 'TRANSACTION', resultId: r.transactionId };
      },
    );
    return this.read.transactionResult(actorId, workspaceId, out);
  }

  // ---------------------------------------------------------------------------
  // Receiving
  // ---------------------------------------------------------------------------

  async postReceipt(actorId: string, workspaceId: string, dto: StockReceiptDto) {
    const target = (dto.targetState || 'AVAILABLE') as StockState;
    const out = await this.engine.runCommand(
      {
        actorId,
        workspaceId,
        commandType: 'RECEIPT',
        idempotencyKey: dto.idempotencyKey,
        payload: dto,
        permission: PermissionKey.INVENTORY_RECEIVE,
        features: [STOCK_FEATURE],
      },
      async (tx, commandId) => {
        const { items, prepared } = await this.prepareLines(tx, actorId, workspaceId, [dto.locationId], dto.lines, true);
        const movements: MovementSpec[] = prepared.map((p, i) => ({
          key: this.key(p.item.id, p.variantId, dto.locationId, target),
          movementType: 'RECEIPT',
          quantity: p.base,
          cost: { kind: 'IN', value: this.inboundValue(dto.lines[i], p.entered.quantity, i, { required: true })! },
          entered: p.entered,
        }));
        const r = await this.engine.post(tx, actorId, workspaceId, commandId, {
          transactionType: 'RECEIPT',
          movements,
          reasonCode: dto.reasonCode,
          externalReference: dto.externalReference,
          notes: dto.notes,
        }, items);
        return { resultType: 'TRANSACTION', resultId: r.transactionId };
      },
    );
    return this.read.transactionResult(actorId, workspaceId, out);
  }

  // ---------------------------------------------------------------------------
  // Issue (atomic multi-line; optionally fulfils one reservation)
  // ---------------------------------------------------------------------------

  async postIssue(actorId: string, workspaceId: string, dto: StockIssueDto) {
    const features = dto.reservationId ? [STOCK_FEATURE, RESERVATIONS_FEATURE] : [STOCK_FEATURE];
    const out = await this.engine.runCommand(
      {
        actorId,
        workspaceId,
        commandType: 'ISSUE',
        idempotencyKey: dto.idempotencyKey,
        payload: dto,
        permission: PermissionKey.INVENTORY_ISSUE,
        features,
      },
      async (tx, commandId) => {
        let reservation: { id: string; item_id: string; variant_key: string; location_id: string; outstanding: Dec; expired: boolean } | null = null;
        if (dto.reservationId) {
          const [r] = await tx.$queryRaw<Array<{
            id: string; item_id: string; variant_key: string; location_id: string; status: string;
            quantity: Prisma.Decimal; fulfilled_quantity: Prisma.Decimal; released_quantity: Prisma.Decimal; expired: boolean;
          }>>`SELECT "id", "item_id", "variant_key", "location_id", "status", "quantity", "fulfilled_quantity", "released_quantity",
                     ("expires_at" IS NOT NULL AND "expires_at" <= (now() AT TIME ZONE 'UTC')) AS expired
              FROM "inventory_reservations" WHERE "workspace_id" = ${workspaceId} AND "id" = ${dto.reservationId} FOR UPDATE`;
          if (!r) throw new InventoryError(404, 'RESERVATION_NOT_FOUND', 'Reservation not found.');
          if (!['ACTIVE', 'PARTIALLY_FULFILLED'].includes(r.status)) {
            throw new InventoryError(409, r.status === 'EXPIRED' ? 'RESERVATION_EXPIRED' : 'RESERVATION_CONFLICT', `This reservation is ${r.status.toLowerCase().replace('_', ' ')}.`);
          }
          if (r.expired) throw new InventoryError(409, 'RESERVATION_EXPIRED', 'This reservation has expired and no longer holds stock.');
          reservation = {
            id: r.id,
            item_id: r.item_id,
            variant_key: r.variant_key,
            location_id: r.location_id,
            outstanding: hp(r.quantity).minus(hp(r.fulfilled_quantity)).minus(hp(r.released_quantity)),
            expired: r.expired,
          };
          if (dto.lines.length !== 1) throw new InventoryError(400, 'RESERVATION_CONFLICT', 'A reservation is fulfilled by a single-line issue.');
          if (r.location_id !== dto.locationId || r.item_id !== dto.lines[0].itemId || r.variant_key !== (dto.lines[0].variantId ?? '')) {
            throw new InventoryError(409, 'RESERVATION_CONFLICT', 'The issue does not match the reserved item and location.');
          }
        }
        const { items, prepared } = await this.prepareLines(tx, actorId, workspaceId, [dto.locationId], dto.lines, false);
        const movements: MovementSpec[] = prepared.map((p) => {
          const spec: MovementSpec = {
            key: this.key(p.item.id, p.variantId, dto.locationId, 'AVAILABLE'),
            movementType: 'ISSUE',
            quantity: p.base.neg(),
            cost: { kind: 'OUT_AVERAGE' },
            entered: p.entered,
          };
          if (reservation) {
            const consume = p.base.gt(reservation.outstanding) ? reservation.outstanding : p.base;
            spec.reservationConsumption = { reservationId: reservation.id, quantity: consume };
          }
          return spec;
        });
        const r = await this.engine.post(tx, actorId, workspaceId, commandId, {
          transactionType: 'ISSUE',
          movements,
          reasonCode: dto.reasonCode,
          externalReference: dto.recipientReference,
          notes: dto.notes,
          reservationId: reservation?.id ?? null,
        }, items);
        if (reservation) {
          const consumed = movements[0].reservationConsumption!.quantity;
          const remaining = reservation.outstanding.minus(consumed);
          await tx.$executeRaw`UPDATE "inventory_reservations"
            SET "fulfilled_quantity" = "fulfilled_quantity" + ${consumed.toFixed()}::numeric,
                "status" = ${remaining.isZero() ? 'FULFILLED' : 'PARTIALLY_FULFILLED'},
                "closed_at" = CASE WHEN ${remaining.isZero()} THEN (now() AT TIME ZONE 'UTC') ELSE NULL END, "closed_by" = ${remaining.isZero() ? actorId : null},
                "version" = "version" + 1, "updated_at" = (now() AT TIME ZONE 'UTC')
            WHERE "id" = ${reservation.id}`;
        }
        return { resultType: 'TRANSACTION', resultId: r.transactionId };
      },
    );
    return this.read.transactionResult(actorId, workspaceId, out);
  }

  // ---------------------------------------------------------------------------
  // Adjustments, wastage and disposal
  // ---------------------------------------------------------------------------

  async postAdjustment(actorId: string, workspaceId: string, dto: StockAdjustmentDto) {
    const state = (dto.stockState || 'AVAILABLE') as StockState;
    const out = await this.engine.runCommand(
      {
        actorId,
        workspaceId,
        commandType: 'ADJUSTMENT',
        idempotencyKey: dto.idempotencyKey,
        payload: dto,
        permission: PermissionKey.INVENTORY_ADJUST,
        features: [STOCK_FEATURE],
      },
      async (tx, commandId) => {
        const inbound = dto.direction === 'INCREASE';
        const { items, prepared } = await this.prepareLines(tx, actorId, workspaceId, [dto.locationId], dto.lines, inbound);
        const movements: MovementSpec[] = [];
        for (const [i, p] of prepared.entries()) {
          if (inbound) {
            let value = this.inboundValue(dto.lines[i], p.entered.quantity, i, { required: false });
            if (value === null) {
              // Found stock without a stated cost is valued at the current weighted average.
              const [pool] = await tx.$queryRaw<Array<{ quantity: Prisma.Decimal; value: Prisma.Decimal }>>`
                SELECT "quantity", "value" FROM "inventory_valuation_pools" WHERE "workspace_id" = ${workspaceId}
                  AND "item_id" = ${p.item.id} AND "variant_key" = ${p.variantId ?? ''} AND "ownership_type" = 'COMPANY'`;
              if (!pool || hp(pool.quantity).isZero()) {
                throw new InventoryError(400, 'VALUATION_POLICY_CONFLICT', `"${p.item.name}" has no current average cost. Enter a unit cost for this increase.`);
              }
              value = roundValue(hp(pool.value).mul(p.base).div(hp(pool.quantity)));
            }
            movements.push({ key: this.key(p.item.id, p.variantId, dto.locationId, state), movementType: 'ADJUSTMENT_IN', quantity: p.base, cost: { kind: 'IN', value }, entered: p.entered });
          } else {
            movements.push({ key: this.key(p.item.id, p.variantId, dto.locationId, state), movementType: 'ADJUSTMENT_OUT', quantity: p.base.neg(), cost: { kind: 'OUT_AVERAGE' }, entered: p.entered });
          }
        }
        const r = await this.engine.post(tx, actorId, workspaceId, commandId, {
          transactionType: 'ADJUSTMENT',
          movements,
          reasonCode: dto.reasonCode,
          reason: dto.notes,
        }, items);
        return { resultType: 'TRANSACTION', resultId: r.transactionId };
      },
    );
    return this.read.transactionResult(actorId, workspaceId, out);
  }

  /**
   * Moves stock between condition states at one location (quarantine, mark damaged, accept
   * inspected stock, release). Physical quantity and carrying value are unchanged.
   */
  async postConditionChange(actorId: string, workspaceId: string, dto: StockConditionChangeDto) {
    const from = dto.fromState as StockState;
    const to = dto.toState as StockState;
    if (from === to) throw new InventoryError(400, 'INVALID_STOCK_STATE', 'Choose two different stock states.');
    // Making restricted stock usable again is a separately granted permission.
    const releasing = RESTRICTED_STATES.includes(from) && to === 'AVAILABLE';
    const out = await this.engine.runCommand(
      {
        actorId,
        workspaceId,
        commandType: 'CONDITION_CHANGE',
        idempotencyKey: dto.idempotencyKey,
        payload: dto,
        permission: releasing ? PermissionKey.INVENTORY_RESTRICTED_RELEASE : PermissionKey.INVENTORY_ADJUST,
        features: [STOCK_FEATURE],
      },
      async (tx, commandId) => {
        const { items, prepared } = await this.prepareLines(tx, actorId, workspaceId, [dto.locationId], dto.lines, false);
        const movements: MovementSpec[] = [];
        for (const p of prepared) {
          movements.push({ key: this.key(p.item.id, p.variantId, dto.locationId, from), movementType: 'CONDITION_OUT', quantity: p.base.neg(), cost: { kind: 'INTERNAL' }, entered: p.entered });
          movements.push({ key: this.key(p.item.id, p.variantId, dto.locationId, to), movementType: 'CONDITION_IN', quantity: p.base, cost: { kind: 'INTERNAL' }, entered: p.entered });
        }
        const r = await this.engine.post(tx, actorId, workspaceId, commandId, {
          transactionType: 'CONDITION_CHANGE',
          movements,
          reasonCode: `${from}_TO_${to}`,
          reason: dto.reason,
        }, items);
        return { resultType: 'TRANSACTION', resultId: r.transactionId };
      },
    );
    return this.read.transactionResult(actorId, workspaceId, out);
  }

  // ---------------------------------------------------------------------------
  // Returns against an issue (historical cost)
  // ---------------------------------------------------------------------------

  async postReturn(actorId: string, workspaceId: string, dto: StockReturnDto) {
    const target = (dto.targetState || 'AVAILABLE') as StockState;
    const out = await this.engine.runCommand(
      {
        actorId,
        workspaceId,
        commandType: 'RETURN',
        idempotencyKey: dto.idempotencyKey,
        payload: dto,
        permission: PermissionKey.INVENTORY_RETURNS_POST,
        features: [STOCK_FEATURE],
      },
      async (tx, commandId) => {
        // Lock the source transaction: concurrent returns against it are serialized here.
        const [src] = await tx.$queryRaw<Array<{ id: string; transaction_type: string }>>`
          SELECT "id", "transaction_type" FROM "inventory_transactions"
          WHERE "workspace_id" = ${workspaceId} AND "id" = ${dto.sourceTransactionId} FOR UPDATE`;
        if (!src) throw new InventoryError(404, 'TRANSACTION_NOT_FOUND', 'Original transaction not found.');
        if (src.transaction_type !== 'ISSUE') {
          throw new InventoryError(409, 'TRANSACTION_NOT_REVERSIBLE', 'Returns can only be posted against a stock issue. Use a reversal for other transactions.');
        }
        const reversed = await tx.$queryRaw<Array<{ id: string }>>`
          SELECT "id" FROM "inventory_transactions" WHERE "workspace_id" = ${workspaceId} AND "reversal_of_transaction_id" = ${src.id}`;
        if (reversed.length) throw new InventoryError(409, 'ALREADY_REVERSED', 'This issue was reversed; nothing is left to return.');

        const movements: MovementSpec[] = [];
        const itemIds: string[] = [];
        const locationIds: string[] = [];
        const seen = new Set<string>();
        const planned: Array<{ sm: { id: string; item_id: string; variant_id: string | null; location_id: string; quantity: Prisma.Decimal; extended_cost: Prisma.Decimal }; qty: Dec; value: Dec }> = [];
        for (const [i, line] of dto.lines.entries()) {
          if (seen.has(line.sourceMovementId)) throw new InventoryError(400, 'RETURN_EXCEEDS_SOURCE', 'Each original line can appear once per return.');
          seen.add(line.sourceMovementId);
          const [sm] = await tx.$queryRaw<Array<{ id: string; item_id: string; variant_id: string | null; location_id: string; quantity: Prisma.Decimal; extended_cost: Prisma.Decimal }>>`
            SELECT "id", "item_id", "variant_id", "location_id", "quantity", "extended_cost" FROM "inventory_movements"
            WHERE "workspace_id" = ${workspaceId} AND "id" = ${line.sourceMovementId} AND "transaction_id" = ${src.id}`;
          if (!sm) throw new InventoryError(404, 'TRANSACTION_NOT_FOUND', `lines[${i}] does not belong to the original transaction.`);
          const qty = parseDecimalInput(line.quantity, `lines[${i}].quantity`);
          const issued = hp(sm.quantity).abs();
          const [prior] = await tx.$queryRaw<Array<{ q: Prisma.Decimal | null; v: Prisma.Decimal | null }>>`
            SELECT COALESCE(SUM("quantity"), 0) AS q, COALESCE(SUM("extended_cost"), 0) AS v FROM "inventory_movements"
            WHERE "workspace_id" = ${workspaceId} AND "source_movement_id" = ${sm.id} AND "movement_type" = 'RETURN'
              AND "transaction_id" NOT IN (SELECT "reversal_of_transaction_id" FROM "inventory_transactions"
                WHERE "workspace_id" = ${workspaceId} AND "reversal_of_transaction_id" IS NOT NULL)`;
          const returnedQty = hp(prior?.q);
          const remaining = issued.minus(returnedQty);
          if (qty.gt(remaining)) {
            throw new InventoryError(409, 'RETURN_EXCEEDS_SOURCE', `Only ${remaining.toFixed()} can still be returned on this line.`, {
              sourceMovementId: sm.id,
              issued: issued.toFixed(),
              alreadyReturned: returnedQty.toFixed(),
              returnable: remaining.toFixed(),
            });
          }
          const issuedValue = hp(sm.extended_cost).abs();
          // The final return takes exactly the remaining issued value, so returns never drift.
          const value = qty.eq(remaining) ? issuedValue.minus(hp(prior?.v)) : roundValue(issuedValue.mul(qty).div(issued));
          planned.push({ sm, qty, value });
          itemIds.push(sm.item_id);
          locationIds.push(sm.location_id);
        }
        const items = await this.engine.lockItems(tx, workspaceId, itemIds, new Set());
        await this.engine.lockLocations(tx, actorId, workspaceId, locationIds, { inbound: new Set() });
        for (const p of planned) {
          movements.push({
            key: this.key(p.sm.item_id, p.sm.variant_id, p.sm.location_id, target),
            movementType: 'RETURN',
            quantity: p.qty,
            cost: { kind: 'IN', value: p.value },
            sourceMovementId: p.sm.id,
          });
        }
        const r = await this.engine.post(tx, actorId, workspaceId, commandId, {
          transactionType: 'RETURN',
          movements,
          reason: dto.reason,
          sourceTransactionId: src.id,
        }, items);
        return { resultType: 'TRANSACTION', resultId: r.transactionId };
      },
    );
    return this.read.transactionResult(actorId, workspaceId, out);
  }

  // ---------------------------------------------------------------------------
  // Full compensating reversal
  // ---------------------------------------------------------------------------

  async reverseTransaction(actorId: string, workspaceId: string, transactionId: string, dto: ReverseTransactionDto) {
    const out = await this.engine.runCommand(
      {
        actorId,
        workspaceId,
        commandType: 'REVERSAL',
        idempotencyKey: dto.idempotencyKey,
        payload: { transactionId, ...dto },
        permission: PermissionKey.INVENTORY_REVERSE,
        features: [STOCK_FEATURE],
      },
      async (tx, commandId) => {
        const [src] = await tx.$queryRaw<Array<{ id: string; transaction_type: string; reference: string }>>`
          SELECT "id", "transaction_type", "reference" FROM "inventory_transactions"
          WHERE "workspace_id" = ${workspaceId} AND "id" = ${transactionId} FOR UPDATE`;
        if (!src) throw new InventoryError(404, 'TRANSACTION_NOT_FOUND', 'Transaction not found.');
        const reversible = ['OPENING', 'RECEIPT', 'ISSUE', 'ADJUSTMENT', 'CONDITION_CHANGE', 'RETURN'];
        if (!reversible.includes(src.transaction_type)) {
          throw new InventoryError(409, 'TRANSACTION_NOT_REVERSIBLE', `${src.transaction_type.toLowerCase().replace('_', ' ')} transactions are corrected through their own workflow, not a reversal.`);
        }
        const existing = await tx.$queryRaw<Array<{ id: string }>>`
          SELECT "id" FROM "inventory_transactions" WHERE "workspace_id" = ${workspaceId} AND "reversal_of_transaction_id" = ${src.id}`;
        if (existing.length) throw new InventoryError(409, 'ALREADY_REVERSED', 'This transaction has already been reversed.');
        if (src.transaction_type === 'ISSUE') {
          const [ret] = await tx.$queryRaw<Array<{ n: bigint }>>`SELECT COUNT(*)::bigint AS n FROM "inventory_transactions"
            WHERE "workspace_id" = ${workspaceId} AND "source_transaction_id" = ${src.id} AND "transaction_type" = 'RETURN'`;
          if (Number(ret?.n ?? 0) > 0) {
            throw new InventoryError(409, 'TRANSACTION_NOT_REVERSIBLE', 'Part of this issue was already returned. Return the rest instead of reversing.');
          }
        }
        const rows = await tx.$queryRaw<Array<{
          id: string; item_id: string; variant_id: string | null; location_id: string; stock_state: StockState;
          quantity: Prisma.Decimal; extended_cost: Prisma.Decimal; entered_quantity: Prisma.Decimal | null; entered_uom_id: string | null; conversion_factor: Prisma.Decimal | null;
        }>>`SELECT "id", "item_id", "variant_id", "location_id", "stock_state", "quantity", "extended_cost", "entered_quantity", "entered_uom_id", "conversion_factor"
            FROM "inventory_movements" WHERE "workspace_id" = ${workspaceId} AND "transaction_id" = ${src.id} ORDER BY "line_no"`;
        const items = await this.engine.lockItems(tx, workspaceId, rows.map((r) => r.item_id), new Set());
        await this.engine.lockLocations(tx, actorId, workspaceId, rows.map((r) => r.location_id), { inbound: new Set() });
        const internal = src.transaction_type === 'CONDITION_CHANGE';
        const movements: MovementSpec[] = rows.map((r) => {
          const qty = hp(r.quantity);
          const value = hp(r.extended_cost).abs();
          return {
            key: this.key(r.item_id, r.variant_id, r.location_id, r.stock_state),
            movementType: 'REVERSAL',
            quantity: qty.neg(),
            cost: internal ? { kind: 'INTERNAL', value } : qty.gt(0) ? { kind: 'OUT_EXACT', value } : { kind: 'IN', value },
            sourceMovementId: r.id,
            entered: r.entered_quantity && r.entered_uom_id && r.conversion_factor
              ? { quantity: hp(r.entered_quantity).neg(), uomId: r.entered_uom_id, factor: hp(r.conversion_factor) }
              : undefined,
          };
        });
        const r = await this.engine.post(tx, actorId, workspaceId, commandId, {
          transactionType: 'REVERSAL',
          movements,
          reasonCode: `REVERSAL_OF_${src.transaction_type}`,
          reason: dto.reason,
          sourceTransactionId: src.id,
          reversalOfTransactionId: src.id,
        }, items);
        return { resultType: 'TRANSACTION', resultId: r.transactionId };
      },
    );
    return this.read.transactionResult(actorId, workspaceId, out);
  }

  /** Exposed for unit tests and docs: features a command depends on. */
  static readonly FEATURES = { STOCK_FEATURE, RESERVATIONS_FEATURE, TRANSFERS_FEATURE };
  static readonly ZERO = new D(0);
}
