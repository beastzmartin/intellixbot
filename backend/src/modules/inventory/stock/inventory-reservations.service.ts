import { Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../core/database/prisma.service';
import { PermissionKey } from '../../rbac/constants/permissions.constant';
import { ResourceConfigService } from '../../resources/services/resource-config.service';
import { CreateReservationDto, ReleaseReservationDto } from '../dto/stock.dto';
import { D, Dec, hp, parseDecimalInput } from './stock-math';
import { InventoryError } from './stock.errors';
import { InventoryStockReadService } from './inventory-stock-read.service';
import { StockPostingEngine, Tx } from './stock-posting.engine';
import { RESERVATIONS_FEATURE, STOCK_FEATURE, balanceKeyString } from './stock.constants';

const EXPIRY_POLL_MS = 60_000;
const EXPIRY_BATCH = 100;

/**
 * Stock reservation service (Master Prompt 02, 5.4 / section 16).
 * A reservation allocates part of an AVAILABLE balance; it never moves physical stock.
 * States: ACTIVE -> PARTIALLY_FULFILLED -> FULFILLED, or -> RELEASED / EXPIRED (outstanding freed).
 */
@Injectable()
export class InventoryReservationsService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(InventoryReservationsService.name);
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly engine: StockPostingEngine,
    private readonly read: InventoryStockReadService,
    private readonly config: ResourceConfigService,
  ) {}

  onApplicationBootstrap(): void {
    if (process.env.NODE_ENV === 'test' || process.env.INVENTORY_RESERVATION_EXPIRY_WORKER === 'off') return;
    this.timer = setInterval(() => void this.sweepAll(), EXPIRY_POLL_MS);
    this.timer.unref?.();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  async create(actorId: string, workspaceId: string, dto: CreateReservationDto) {
    const out = await this.engine.runCommand(
      {
        actorId,
        workspaceId,
        commandType: 'RESERVE',
        idempotencyKey: dto.idempotencyKey,
        payload: dto,
        permission: PermissionKey.INVENTORY_RESERVATIONS_MANAGE,
        features: [STOCK_FEATURE, RESERVATIONS_FEATURE],
      },
      async (tx, commandId) => {
        let expiresAt: Date | null = null;
        if (dto.expiresAt) {
          expiresAt = new Date(dto.expiresAt);
          if (Number.isNaN(expiresAt.getTime()) || expiresAt.getTime() <= Date.now()) {
            throw new InventoryError(400, 'RESERVATION_EXPIRED', 'Reservation expiry must be in the future.');
          }
        }
        const items = await this.engine.lockItems(tx, workspaceId, [dto.itemId], new Set());
        const item = items.get(dto.itemId)!;
        await this.engine.lockLocations(tx, actorId, workspaceId, [dto.locationId], { inbound: new Set() });
        const variantId = await this.engine.assertVariant(tx, workspaceId, item, dto.variantId);
        const entered = parseDecimalInput(dto.quantity, 'quantity');
        const { base } = await this.engine.normalizeQuantity(tx, workspaceId, item, entered, dto.uomId);
        const key = { itemId: item.id, variantId, locationId: dto.locationId, ownershipType: 'COMPANY' as const, stockState: 'AVAILABLE' as const };
        const balances = await this.engine.lockBalances(tx, workspaceId, [key], new Set());
        const balance = balances.get(balanceKeyString(key))!;
        balance.reserved = balance.reserved.minus(await this.engine.expireDueReservationsOnBalance(tx, workspaceId, key));
        await this.engine.adjustReserved(tx, balance, base);

        const reference = await this.config.nextSequenceNumber(workspaceId, 'inventory_reservation', 'RSV', 5, tx);
        const id = (await tx.$queryRaw<Array<{ id: string }>>`
          INSERT INTO "inventory_reservations" ("id", "workspace_id", "reference", "item_id", "variant_id", "variant_key", "location_id",
            "ownership_type", "quantity", "purpose", "external_reference", "expires_at", "command_id", "created_by")
          VALUES (gen_random_uuid()::text, ${workspaceId}, ${reference}, ${item.id}, ${variantId}, ${variantId ?? ''}, ${dto.locationId},
            'COMPANY', ${base.toFixed()}::numeric, ${dto.purpose ?? null}, ${dto.externalReference ?? null}, (${expiresAt ? expiresAt.toISOString() : null}::timestamptz AT TIME ZONE 'UTC'), ${commandId}, ${actorId})
          RETURNING "id"`)[0].id;
        await this.engine.recordEvent(tx, {
          eventType: 'inventory.reservation.created',
          workspaceId,
          actorId,
          resourceType: 'inventory_reservation',
          resourceId: id,
          data: { reference, itemId: item.id, locationId: dto.locationId, quantity: base.toFixed(), expiresAt: expiresAt?.toISOString() ?? null },
        });
        return { resultType: 'RESERVATION', resultId: id };
      },
    );
    return { ...(await this.read.getReservation(actorId, workspaceId, out.resultId)), idempotentReplay: out.replay };
  }

  /**
   * Creates a reservation for a business source line inside the caller's posting transaction
   * (Master Prompt 03). The caller already holds the document lock; this takes the balance lock.
   * With `allowPartial` it reserves what is free (possibly nothing) instead of failing.
   * At most one open reservation per (source_type, source_id) is enforced by a unique index.
   */
  async createSourcedTx(
    tx: Tx,
    p: {
      workspaceId: string;
      actorId: string;
      commandId: string;
      itemId: string;
      variantId: string | null;
      locationId: string;
      quantity: Dec;
      sourceType: string;
      sourceId: string;
      purpose?: string | null;
      allowPartial?: boolean;
    },
  ): Promise<{ id: string; quantity: Dec } | null> {
    const key = { itemId: p.itemId, variantId: p.variantId, locationId: p.locationId, ownershipType: 'COMPANY' as const, stockState: 'AVAILABLE' as const };
    const balances = await this.engine.lockBalances(tx, p.workspaceId, [key], new Set());
    const balance = balances.get(balanceKeyString(key))!;
    balance.reserved = balance.reserved.minus(await this.engine.expireDueReservationsOnBalance(tx, p.workspaceId, key));
    const free = balance.quantity.minus(balance.reserved);
    const qty = p.allowPartial ? (free.lt(p.quantity) ? free : p.quantity) : p.quantity;
    if (qty.lte(0)) return null;
    await this.engine.adjustReserved(tx, balance, qty);
    // Each reservation needs its own command row (reservations.command_id is unique).
    const [{ id: sub }] = await tx.$queryRaw<Array<{ id: string }>>`
      INSERT INTO "inventory_commands" ("id", "workspace_id", "command_type", "idempotency_key", "payload_hash", "actor_id", "result_type")
      VALUES (gen_random_uuid()::text, ${p.workspaceId}, 'RESERVE_SOURCE', ${`${p.commandId}:${p.sourceId}`}, 'sub-command', ${p.actorId}, 'RESERVATION')
      RETURNING "id"`;
    const reference = await this.config.nextSequenceNumber(p.workspaceId, 'inventory_reservation', 'RSV', 5, tx);
    const [{ id }] = await tx.$queryRaw<Array<{ id: string }>>`
      INSERT INTO "inventory_reservations" ("id", "workspace_id", "reference", "item_id", "variant_id", "variant_key", "location_id",
        "ownership_type", "quantity", "purpose", "source_type", "source_id", "command_id", "created_by")
      VALUES (gen_random_uuid()::text, ${p.workspaceId}, ${reference}, ${p.itemId}, ${p.variantId}, ${p.variantId ?? ''}, ${p.locationId},
        'COMPANY', ${qty.toFixed()}::numeric, ${p.purpose ?? null}, ${p.sourceType}, ${p.sourceId}, ${sub}, ${p.actorId})
      RETURNING "id"`;
    await tx.$executeRaw`UPDATE "inventory_commands" SET "result_id" = ${id} WHERE "id" = ${sub}`;
    await this.engine.recordEvent(tx, {
      eventType: 'inventory.reservation.created',
      workspaceId: p.workspaceId,
      actorId: p.actorId,
      resourceType: 'inventory_reservation',
      resourceId: id,
      data: { reference, itemId: p.itemId, locationId: p.locationId, quantity: qty.toFixed(), sourceType: p.sourceType, sourceId: p.sourceId },
    });
    return { id, quantity: qty };
  }

  /** Releases the open reservation of a source line (if any) inside the caller's transaction. */
  async releaseSourcedTx(tx: Tx, workspaceId: string, sourceType: string, sourceId: string, actorId: string | null, reason: string): Promise<Dec> {
    const [r] = await tx.$queryRaw<Array<{
      id: string; reference: string; item_id: string; variant_id: string | null; location_id: string; status: string;
      quantity: Prisma.Decimal; fulfilled_quantity: Prisma.Decimal; released_quantity: Prisma.Decimal;
    }>>`SELECT "id", "reference", "item_id", "variant_id", "location_id", "status", "quantity", "fulfilled_quantity", "released_quantity"
        FROM "inventory_reservations" WHERE "workspace_id" = ${workspaceId} AND "source_type" = ${sourceType} AND "source_id" = ${sourceId}
          AND "status" IN ('ACTIVE', 'PARTIALLY_FULFILLED') FOR UPDATE`;
    if (!r) return new D(0);
    const outstanding = hp(r.quantity).minus(hp(r.fulfilled_quantity)).minus(hp(r.released_quantity));
    if (outstanding.lte(0)) return new D(0);
    await this.freeOutstanding(tx, workspaceId, r, outstanding, 'RELEASED', actorId, reason);
    return outstanding;
  }

  /** Releases all (default) or part of the outstanding quantity. */
  async release(actorId: string, workspaceId: string, reservationId: string, dto: ReleaseReservationDto) {
    const out = await this.engine.runCommand(
      {
        actorId,
        workspaceId,
        commandType: 'RESERVATION_RELEASE',
        idempotencyKey: dto.idempotencyKey,
        payload: { reservationId, ...dto },
        permission: PermissionKey.INVENTORY_RESERVATIONS_MANAGE,
        // Releasing must stay possible so that the reservations feature can be turned off safely.
        features: [STOCK_FEATURE],
      },
      async (tx) => {
        const r = await this.lockReservation(tx, workspaceId, reservationId);
        await this.engine.lockLocations(tx, actorId, workspaceId, [r.location_id], { inbound: new Set() });
        if (!['ACTIVE', 'PARTIALLY_FULFILLED'].includes(r.status)) {
          throw new InventoryError(409, 'RESERVATION_CONFLICT', `This reservation is already ${r.status.toLowerCase().replace('_', ' ')}.`);
        }
        const outstanding = hp(r.quantity).minus(hp(r.fulfilled_quantity)).minus(hp(r.released_quantity));
        const qty = dto.quantity !== undefined ? parseDecimalInput(dto.quantity, 'quantity') : outstanding;
        if (qty.gt(outstanding)) {
          throw new InventoryError(409, 'RESERVATION_CONFLICT', `Only ${outstanding.toFixed()} is still reserved.`);
        }
        await this.freeOutstanding(tx, workspaceId, r, qty, qty.eq(outstanding) ? 'RELEASED' : r.status, actorId, dto.reason || 'Released');
        await this.engine.recordEvent(tx, {
          eventType: 'inventory.reservation.released',
          workspaceId,
          actorId,
          resourceType: 'inventory_reservation',
          resourceId: r.id,
          data: { reference: r.reference, releasedQuantity: qty.toFixed() },
        });
        return { resultType: 'RESERVATION', resultId: r.id };
      },
    );
    return { ...(await this.read.getReservation(actorId, workspaceId, out.resultId)), idempotentReplay: out.replay };
  }

  private async lockReservation(tx: Tx, workspaceId: string, id: string) {
    const [r] = await tx.$queryRaw<Array<{
      id: string; reference: string; item_id: string; variant_id: string | null; location_id: string; status: string;
      quantity: Prisma.Decimal; fulfilled_quantity: Prisma.Decimal; released_quantity: Prisma.Decimal;
    }>>`SELECT "id", "reference", "item_id", "variant_id", "location_id", "status", "quantity", "fulfilled_quantity", "released_quantity"
        FROM "inventory_reservations" WHERE "workspace_id" = ${workspaceId} AND "id" = ${id} FOR UPDATE`;
    if (!r) throw new InventoryError(404, 'RESERVATION_NOT_FOUND', 'Reservation not found.');
    return r;
  }

  /** Reservation row must already be locked by the caller (document-before-balance order). */
  private async freeOutstanding(
    tx: Tx,
    workspaceId: string,
    r: { id: string; item_id: string; variant_id: string | null; location_id: string },
    qty: Dec,
    nextStatus: string,
    actorId: string | null,
    reason: string,
  ): Promise<void> {
    const key = { itemId: r.item_id, variantId: r.variant_id, locationId: r.location_id, ownershipType: 'COMPANY' as const, stockState: 'AVAILABLE' as const };
    const balances = await this.engine.lockBalances(tx, workspaceId, [key], new Set());
    const b = balances.get(balanceKeyString(key))!;
    await this.engine.adjustReserved(tx, b, qty.neg());
    const closing = ['FULFILLED', 'RELEASED', 'EXPIRED', 'CANCELLED'].includes(nextStatus);
    await tx.$executeRaw`UPDATE "inventory_reservations"
      SET "released_quantity" = "released_quantity" + ${qty.toFixed()}::numeric, "status" = ${nextStatus},
          "closed_at" = CASE WHEN ${closing} THEN (now() AT TIME ZONE 'UTC') ELSE NULL END, "closed_by" = ${closing ? actorId : null},
          "close_reason" = ${closing ? reason : null}, "version" = "version" + 1, "updated_at" = (now() AT TIME ZONE 'UTC')
      WHERE "id" = ${r.id}`;
  }

  /**
   * Idempotent, bounded expiry for one workspace. Each reservation is expired in its own short
   * transaction (document lock, then balance lock) and re-validated under the lock, so a
   * concurrent fulfilment or release always wins cleanly.
   */
  async expireDue(workspaceId: string, limit = EXPIRY_BATCH): Promise<{ expired: number }> {
    const due = await this.prisma.$queryRaw<Array<{ id: string }>>`
      SELECT "id" FROM "inventory_reservations"
      WHERE "workspace_id" = ${workspaceId} AND "status" IN ('ACTIVE', 'PARTIALLY_FULFILLED')
        AND "expires_at" IS NOT NULL AND "expires_at" <= (now() AT TIME ZONE 'UTC')
      ORDER BY "expires_at" LIMIT ${limit}`;
    let expired = 0;
    for (const { id } of due) {
      try {
        const done = await this.prisma.$transaction(async (tx) => {
          await this.engine.acquirePolicyLock(tx, workspaceId);
          const [r] = await tx.$queryRaw<Array<{
            id: string; reference: string; item_id: string; variant_id: string | null; location_id: string; status: string;
            quantity: Prisma.Decimal; fulfilled_quantity: Prisma.Decimal; released_quantity: Prisma.Decimal; due: boolean;
          }>>`SELECT "id", "reference", "item_id", "variant_id", "location_id", "status", "quantity", "fulfilled_quantity", "released_quantity",
                     ("expires_at" IS NOT NULL AND "expires_at" <= (now() AT TIME ZONE 'UTC')) AS due
              FROM "inventory_reservations" WHERE "workspace_id" = ${workspaceId} AND "id" = ${id} FOR UPDATE SKIP LOCKED`;
          if (!r || !r.due || !['ACTIVE', 'PARTIALLY_FULFILLED'].includes(r.status)) return false;
          const outstanding = hp(r.quantity).minus(hp(r.fulfilled_quantity)).minus(hp(r.released_quantity));
          if (outstanding.lte(0)) return false;
          await this.freeOutstanding(tx, workspaceId, r, outstanding, 'EXPIRED', null, 'Expired');
          await this.engine.recordEvent(tx, {
            eventType: 'inventory.reservation.expired',
            workspaceId,
            actorId: null,
            resourceType: 'inventory_reservation',
            resourceId: r.id,
            data: { reference: r.reference, releasedQuantity: outstanding.toFixed() },
          });
          return true;
        });
        if (done) expired++;
      } catch (err) {
        this.logger.warn(`reservation ${id} expiry skipped: ${String((err as Error)?.message).slice(0, 160)}`);
      }
    }
    return { expired };
  }

  /** Background sweep across workspaces that have the reservations feature switched on. */
  async sweepAll(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      const rows = await this.prisma.$queryRaw<Array<{ workspace_id: string }>>`
        SELECT DISTINCT r."workspace_id" FROM "inventory_reservations" r
        JOIN "workspace_resource_modules" m ON m."workspace_id" = r."workspace_id" AND m."module_key" = 'inventory' AND m."status" = 'ACTIVE'
        WHERE r."status" IN ('ACTIVE', 'PARTIALLY_FULFILLED') AND r."expires_at" IS NOT NULL AND r."expires_at" <= (now() AT TIME ZONE 'UTC')
        LIMIT 200`;
      for (const { workspace_id } of rows) await this.expireDue(workspace_id);
    } catch (err) {
      this.logger.warn(`reservation expiry sweep failed: ${String((err as Error)?.message).slice(0, 160)}`);
    } finally {
      this.running = false;
    }
  }

  static readonly ZERO = new D(0);
}
