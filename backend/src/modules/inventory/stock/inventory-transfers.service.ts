import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PermissionKey } from '../../rbac/constants/permissions.constant';
import { ResourceConfigService } from '../../resources/services/resource-config.service';
import { CancelTransferDto, CreateTransferDto, TransferMovementDto } from '../dto/stock.dto';
import { D, Dec, hp, parseDecimalInput } from './stock-math';
import { InventoryError } from './stock.errors';
import { InventoryStockReadService } from './inventory-stock-read.service';
import { MovementSpec, StockPostingEngine, Tx } from './stock-posting.engine';
import { STOCK_FEATURE, StockState, TRANSFERS_FEATURE } from './stock.constants';

interface TransferRow {
  id: string;
  reference: string;
  status: string;
  source_location_id: string;
  destination_location_id: string;
  version: number;
}
interface LineRow {
  id: string;
  line_no: number;
  item_id: string;
  variant_id: string | null;
  requested_quantity: Prisma.Decimal;
  dispatched_quantity: Prisma.Decimal;
  received_quantity: Prisma.Decimal;
  returned_quantity: Prisma.Decimal;
}

/**
 * Multi-location transfers (Master Prompt 02, section 17).
 * Dispatch:  source AVAILABLE  -q   -> destination IN_TRANSIT +q
 * Receipt:   destination IN_TRANSIT -q -> destination <state> +q
 * Return:    destination IN_TRANSIT -q -> source AVAILABLE +q
 * Each leg conserves quantity and carrying value; workspace totals never change.
 */
@Injectable()
export class InventoryTransfersService {
  constructor(
    private readonly engine: StockPostingEngine,
    private readonly read: InventoryStockReadService,
    private readonly config: ResourceConfigService,
  ) {}

  async create(actorId: string, workspaceId: string, dto: CreateTransferDto) {
    if (dto.sourceLocationId === dto.destinationLocationId) {
      throw new InventoryError(400, 'INVALID_STOCK_LOCATION', 'Source and destination must be different locations.');
    }
    const out = await this.engine.runCommand(
      {
        actorId,
        workspaceId,
        commandType: 'TRANSFER_CREATE',
        idempotencyKey: dto.idempotencyKey,
        payload: dto,
        permission: PermissionKey.INVENTORY_TRANSFERS_CREATE,
        features: [STOCK_FEATURE, TRANSFERS_FEATURE],
      },
      async (tx, commandId) => {
        const items = await this.engine.lockItems(tx, workspaceId, dto.lines.map((l) => l.itemId), new Set(dto.lines.map((l) => l.itemId)));
        await this.engine.lockLocations(tx, actorId, workspaceId, [dto.sourceLocationId], { inbound: new Set() });
        await this.engine.lockLocations(tx, actorId, workspaceId, [dto.destinationLocationId], { inbound: new Set([dto.destinationLocationId]), skipAccess: true });
        const reference = await this.config.nextSequenceNumber(workspaceId, 'inventory_transfer', 'TRF', 5, tx);
        const [{ id }] = await tx.$queryRaw<Array<{ id: string }>>`
          INSERT INTO "inventory_transfers" ("id", "workspace_id", "reference", "source_location_id", "destination_location_id",
            "requested_date", "expected_arrival_date", "notes", "command_id", "created_by")
          VALUES (gen_random_uuid()::text, ${workspaceId}, ${reference}, ${dto.sourceLocationId}, ${dto.destinationLocationId},
            ${dto.requestedDate ?? null}::date, ${dto.expectedArrivalDate ?? null}::date, ${dto.notes ?? null}, ${commandId}, ${actorId})
          RETURNING "id"`;
        const seen = new Set<string>();
        for (const [i, l] of dto.lines.entries()) {
          const item = items.get(l.itemId)!;
          const variantId = await this.engine.assertVariant(tx, workspaceId, item, l.variantId);
          const k = `${item.id}|${variantId ?? ''}`;
          if (seen.has(k)) throw new InventoryError(400, 'INVALID_QUANTITY', 'Each item can appear once per transfer.');
          seen.add(k);
          const entered = parseDecimalInput(l.quantity, `lines[${i}].quantity`);
          const { base } = await this.engine.normalizeQuantity(tx, workspaceId, item, entered, l.uomId);
          await this.engine.assertItemAllowedAt(tx, workspaceId, item.id, variantId, dto.destinationLocationId);
          await tx.$executeRaw`
            INSERT INTO "inventory_transfer_lines" ("id", "workspace_id", "transfer_id", "line_no", "item_id", "variant_id", "variant_key", "requested_quantity")
            VALUES (gen_random_uuid()::text, ${workspaceId}, ${id}, ${i + 1}, ${item.id}, ${variantId}, ${variantId ?? ''}, ${base.toFixed()}::numeric)`;
        }
        return { resultType: 'TRANSFER', resultId: id };
      },
    );
    return { ...(await this.read.getTransfer(actorId, workspaceId, out.resultId)), idempotentReplay: out.replay };
  }

  async dispatch(actorId: string, workspaceId: string, transferId: string, dto: TransferMovementDto) {
    return this.moveLeg(actorId, workspaceId, transferId, dto, 'DISPATCH');
  }

  async receive(actorId: string, workspaceId: string, transferId: string, dto: TransferMovementDto) {
    return this.moveLeg(actorId, workspaceId, transferId, dto, 'RECEIVE');
  }

  async returnToSource(actorId: string, workspaceId: string, transferId: string, dto: TransferMovementDto) {
    return this.moveLeg(actorId, workspaceId, transferId, dto, 'RETURN');
  }

  private async moveLeg(actorId: string, workspaceId: string, transferId: string, dto: TransferMovementDto, leg: 'DISPATCH' | 'RECEIVE' | 'RETURN') {
    const permission =
      leg === 'RECEIVE' ? PermissionKey.INVENTORY_TRANSFERS_RECEIVE : PermissionKey.INVENTORY_TRANSFERS_DISPATCH;
    const out = await this.engine.runCommand(
      {
        actorId,
        workspaceId,
        commandType: `TRANSFER_${leg}`,
        idempotencyKey: dto.idempotencyKey,
        payload: { transferId, ...dto },
        permission,
        features: [STOCK_FEATURE, TRANSFERS_FEATURE],
      },
      async (tx, commandId) => {
        const { t, lines } = await this.lockTransfer(tx, workspaceId, transferId);
        if (t.status === 'CANCELLED' || t.status === 'CLOSED') {
          throw new InventoryError(409, 'INVALID_TRANSFER_STATE', `This transfer is ${t.status.toLowerCase()}.`);
        }
        // Dispatch and return act for the source; receipt acts for the destination only.
        const actingLocation = leg === 'RECEIVE' ? t.destination_location_id : t.source_location_id;
        const otherLocation = leg === 'RECEIVE' ? t.source_location_id : t.destination_location_id;
        await this.engine.lockLocations(tx, actorId, workspaceId, [actingLocation], { inbound: new Set(leg === 'DISPATCH' ? [] : [actingLocation]) });
        await this.engine.lockLocations(tx, actorId, workspaceId, [otherLocation], { inbound: new Set(), skipAccess: true });

        const capacity = (l: LineRow): Dec => {
          const requested = hp(l.requested_quantity);
          const dispatched = hp(l.dispatched_quantity);
          const inTransit = dispatched.minus(hp(l.received_quantity)).minus(hp(l.returned_quantity));
          return leg === 'DISPATCH' ? requested.minus(dispatched) : inTransit;
        };
        const byId = new Map(lines.map((l) => [l.id, l]));
        const plan: Array<{ line: LineRow; qty: Dec }> = [];
        if (dto.lines && dto.lines.length > 0) {
          const seen = new Set<string>();
          for (const [i, l] of dto.lines.entries()) {
            const line = byId.get(l.lineId);
            if (!line) throw new InventoryError(404, 'TRANSFER_NOT_FOUND', `lines[${i}] is not part of this transfer.`);
            if (seen.has(l.lineId)) throw new InventoryError(400, 'INVALID_QUANTITY', 'Each transfer line can appear once.');
            seen.add(l.lineId);
            const qty = parseDecimalInput(l.quantity, `lines[${i}].quantity`);
            const cap = capacity(line);
            if (qty.gt(cap)) {
              throw new InventoryError(409, leg === 'RECEIVE' && cap.isZero() ? 'TRANSFER_ALREADY_RECEIVED' : 'INVALID_TRANSFER_STATE',
                `Line ${line.line_no} has only ${cap.toFixed()} ${leg === 'DISPATCH' ? 'left to dispatch' : 'in transit'}.`, { lineId: line.id, available: cap.toFixed() });
            }
            plan.push({ line, qty });
          }
        } else {
          for (const line of lines) {
            const cap = capacity(line);
            if (cap.gt(0)) plan.push({ line, qty: cap });
          }
        }
        if (plan.length === 0) {
          throw new InventoryError(409, leg === 'RECEIVE' ? 'TRANSFER_ALREADY_RECEIVED' : 'INVALID_TRANSFER_STATE',
            leg === 'DISPATCH' ? 'Everything on this transfer has already been dispatched.' : 'Nothing is in transit on this transfer.');
        }

        const items = await this.engine.lockItems(tx, workspaceId, plan.map((p) => p.line.item_id), new Set());
        const target = (dto.targetState || 'AVAILABLE') as StockState;
        const movements: MovementSpec[] = [];
        for (const { line, qty } of plan) {
          const base = { itemId: line.item_id, variantId: line.variant_id, ownershipType: 'COMPANY' as const };
          if (leg === 'DISPATCH') {
            movements.push({ key: { ...base, locationId: t.source_location_id, stockState: 'AVAILABLE' }, movementType: 'TRANSFER_OUT', quantity: qty.neg(), cost: { kind: 'INTERNAL' } });
            movements.push({ key: { ...base, locationId: t.destination_location_id, stockState: 'IN_TRANSIT' }, movementType: 'TRANSIT_IN', quantity: qty, cost: { kind: 'INTERNAL' } });
          } else if (leg === 'RECEIVE') {
            movements.push({ key: { ...base, locationId: t.destination_location_id, stockState: 'IN_TRANSIT' }, movementType: 'TRANSIT_OUT', quantity: qty.neg(), cost: { kind: 'INTERNAL' } });
            movements.push({ key: { ...base, locationId: t.destination_location_id, stockState: target }, movementType: 'TRANSFER_IN', quantity: qty, cost: { kind: 'INTERNAL' } });
          } else {
            movements.push({ key: { ...base, locationId: t.destination_location_id, stockState: 'IN_TRANSIT' }, movementType: 'TRANSIT_OUT', quantity: qty.neg(), cost: { kind: 'INTERNAL' } });
            movements.push({ key: { ...base, locationId: t.source_location_id, stockState: 'AVAILABLE' }, movementType: 'TRANSFER_RETURN_IN', quantity: qty, cost: { kind: 'INTERNAL' } });
          }
        }
        const r = await this.engine.post(tx, actorId, workspaceId, commandId, {
          transactionType: leg === 'DISPATCH' ? 'TRANSFER_DISPATCH' : leg === 'RECEIVE' ? 'TRANSFER_RECEIPT' : 'TRANSFER_RETURN',
          movements,
          notes: dto.notes,
          transferId: t.id,
        }, items);

        for (const { line, qty } of plan) {
          if (leg === 'DISPATCH') {
            await tx.$executeRaw`UPDATE "inventory_transfer_lines" SET "dispatched_quantity" = "dispatched_quantity" + ${qty.toFixed()}::numeric WHERE "id" = ${line.id}`;
          } else if (leg === 'RECEIVE') {
            await tx.$executeRaw`UPDATE "inventory_transfer_lines" SET "received_quantity" = "received_quantity" + ${qty.toFixed()}::numeric WHERE "id" = ${line.id}`;
          } else {
            await tx.$executeRaw`UPDATE "inventory_transfer_lines" SET "returned_quantity" = "returned_quantity" + ${qty.toFixed()}::numeric WHERE "id" = ${line.id}`;
          }
        }
        const fresh = await this.loadLines(tx, workspaceId, t.id);
        await tx.$executeRaw`UPDATE "inventory_transfers" SET "status" = ${InventoryTransfersService.deriveStatus(fresh)},
          "version" = "version" + 1, "updated_at" = (now() AT TIME ZONE 'UTC') WHERE "id" = ${t.id}`;
        await this.engine.recordEvent(tx, {
          eventType: leg === 'DISPATCH' ? 'inventory.transfer.dispatched' : leg === 'RECEIVE' ? 'inventory.transfer.received' : 'inventory.transfer.returned',
          workspaceId,
          actorId,
          resourceType: 'inventory_transfer',
          resourceId: t.id,
          data: { reference: t.reference, transactionId: r.transactionId, lines: plan.map((p) => ({ lineId: p.line.id, quantity: p.qty.toFixed() })) },
        });
        return { resultType: 'TRANSACTION', resultId: r.transactionId };
      },
    );
    const txn = await this.read.transactionResult(actorId, workspaceId, out);
    return { transaction: txn, transfer: await this.read.getTransfer(actorId, workspaceId, transferId) };
  }

  /** Cancels an undispatched transfer, or closes one whose remaining stock never left the source. */
  async cancel(actorId: string, workspaceId: string, transferId: string, dto: CancelTransferDto) {
    await this.engine.runCommand(
      {
        actorId,
        workspaceId,
        commandType: 'TRANSFER_CANCEL',
        idempotencyKey: `cancel:${transferId}:${dto.expectedVersion}`,
        payload: { transferId, expectedVersion: dto.expectedVersion },
        permission: PermissionKey.INVENTORY_TRANSFERS_CREATE,
        features: [STOCK_FEATURE, TRANSFERS_FEATURE],
      },
      async (tx) => {
        const { t, lines } = await this.lockTransfer(tx, workspaceId, transferId);
        await this.engine.lockLocations(tx, actorId, workspaceId, [t.source_location_id], { inbound: new Set() });
        if (t.version !== dto.expectedVersion) {
          throw new InventoryError(409, 'INVENTORY_CONCURRENCY_CONFLICT', 'The transfer changed since you opened it. Reload and try again.');
        }
        if (['CANCELLED', 'CLOSED', 'RECEIVED'].includes(t.status)) {
          throw new InventoryError(409, 'INVALID_TRANSFER_STATE', `This transfer is already ${t.status.toLowerCase()}.`);
        }
        const inTransit = lines.reduce((s, l) => s.plus(hp(l.dispatched_quantity)).minus(hp(l.received_quantity)).minus(hp(l.returned_quantity)), new D(0));
        if (inTransit.gt(0)) {
          throw new InventoryError(409, 'INVALID_TRANSFER_STATE', 'Stock is still in transit. Receive it or return it to the source before closing.');
        }
        const anyDispatched = lines.some((l) => hp(l.dispatched_quantity).gt(0));
        await tx.$executeRaw`UPDATE "inventory_transfers" SET "status" = ${anyDispatched ? 'CLOSED' : 'CANCELLED'},
          "cancelled_at" = (now() AT TIME ZONE 'UTC'), "cancelled_by" = ${actorId}, "notes" = COALESCE("notes" || E'\\n', '') || ${`Closed: ${dto.reason || 'no reason given'}`},
          "version" = "version" + 1, "updated_at" = (now() AT TIME ZONE 'UTC') WHERE "id" = ${t.id}`;
        return { resultType: 'TRANSFER', resultId: t.id };
      },
    );
    return this.read.getTransfer(actorId, workspaceId, transferId);
  }

  private async lockTransfer(tx: Tx, workspaceId: string, transferId: string): Promise<{ t: TransferRow; lines: LineRow[] }> {
    const [t] = await tx.$queryRaw<TransferRow[]>`
      SELECT "id", "reference", "status", "source_location_id", "destination_location_id", "version"
      FROM "inventory_transfers" WHERE "workspace_id" = ${workspaceId} AND "id" = ${transferId} FOR UPDATE`;
    if (!t) throw new InventoryError(404, 'TRANSFER_NOT_FOUND', 'Transfer not found.');
    return { t, lines: await this.loadLines(tx, workspaceId, t.id) };
  }

  private loadLines(tx: Tx, workspaceId: string, transferId: string): Promise<LineRow[]> {
    return tx.$queryRaw<LineRow[]>`
      SELECT "id", "line_no", "item_id", "variant_id", "requested_quantity", "dispatched_quantity", "received_quantity", "returned_quantity"
      FROM "inventory_transfer_lines" WHERE "workspace_id" = ${workspaceId} AND "transfer_id" = ${transferId} ORDER BY "line_no"`;
  }

  static deriveStatus(lines: Array<Pick<LineRow, 'requested_quantity' | 'dispatched_quantity' | 'received_quantity' | 'returned_quantity'>>): string {
    let requested = new D(0);
    let dispatched = new D(0);
    let received = new D(0);
    let returned = new D(0);
    for (const l of lines) {
      requested = requested.plus(hp(l.requested_quantity));
      dispatched = dispatched.plus(hp(l.dispatched_quantity));
      received = received.plus(hp(l.received_quantity));
      returned = returned.plus(hp(l.returned_quantity));
    }
    const inTransit = dispatched.minus(received).minus(returned);
    const allDispatched = dispatched.eq(requested);
    if (dispatched.isZero()) return 'READY';
    if (inTransit.gt(0)) return received.gt(0) ? 'PARTIALLY_RECEIVED' : allDispatched ? 'DISPATCHED' : 'PARTIALLY_DISPATCHED';
    if (allDispatched) return returned.gt(0) ? 'CLOSED' : 'RECEIVED';
    return received.gt(0) ? 'PARTIALLY_RECEIVED' : 'PARTIALLY_DISPATCHED';
  }
}
