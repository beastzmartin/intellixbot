import { Injectable, Optional } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'crypto';
import { PrismaService } from '../../../core/database/prisma.service';
import { OutboxService } from '../../events/services/outbox.service';
import { ProjectAccessService } from '../../projects/services/project-access.service';
import { PermissionKey } from '../../rbac/constants/permissions.constant';
import { AuthorizationService } from '../../rbac/services/authorization.service';
import { ResourceConfigService } from '../../resources/services/resource-config.service';
import { assertTaskPlannable, assertTaskVisible, loadTaskForPolicy } from '../../resources/task-links/task-access.util';
import { resolveTaskActionCapabilities } from '../../tasks/services/task-action-capabilities.helper';
import { TaskReadPolicyDeps } from '../../tasks/services/task-read-policy.helper';
import { ApplyRecipeDto, RequestFromRequirementsDto, RequirementLineInputDto, ReviseRequirementsDto } from '../dto/requirements.dto';
import { MaterialRequestsService } from '../materials/material-requests.service';
import { D, Dec, decStr, hp, parseDecimalInput } from '../stock/stock-math';
import { InventoryError } from '../stock/stock.errors';
import { StockPostingEngine, Tx } from '../stock/stock-posting.engine';
import { CUSTODY_LOCATION_TYPE, STOCK_FEATURE, TASK_MATERIALS_FEATURE, TASK_REQUIREMENTS_FEATURE } from '../stock/stock.constants';
import { averageUnitCosts, factorText, prepareKitLines } from './kit-lines';

const FEATURES = [TASK_REQUIREMENTS_FEATURE];
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

interface CurrentLine {
  id: string;
  line_no: number;
  line_kind: 'MATERIAL' | 'TOOL';
  item_id: string;
  variant_id: string | null;
  variant_key: string;
  quantity: Prisma.Decimal;
  entered_quantity: Prisma.Decimal;
  entered_uom_id: string;
  conversion_factor: Prisma.Decimal;
  preferred_location_id: string | null;
  required_date: Date | null;
  is_optional: boolean;
  estimated_unit_cost: Prisma.Decimal | null;
  substitute_item_id: string | null;
  recipe_id: string | null;
  recipe_version: number | null;
  notes: string | null;
}

/** A requirement line ready to insert (base quantity already normalized). */
interface NewLine {
  lineKind: 'MATERIAL' | 'TOOL';
  itemId: string;
  variantId: string | null;
  base: Dec;
  enteredQuantity: Dec;
  enteredUomId: string;
  factor: Dec;
  preferredLocationId: string | null;
  requiredDate: string | null;
  isOptional: boolean;
  estimatedUnitCost: Dec | null;
  substituteItemId: string | null;
  recipeId: string | null;
  recipeVersion: number | null;
  notes: string | null;
}

const key = (itemId: string, variantKey: string | null | undefined) => `${itemId}|${variantKey ?? ''}`;
const zero = () => new D(0);
const pos = (d: Dec) => (d.gt(0) ? d : zero());

/**
 * Task material requirements (Master Prompt 03, sections 8 and 9.3).
 *
 * A requirement is a planning document. Saving one never reserves, issues, consumes or moves stock.
 * Each change creates a new revision (old lines are kept, marked superseded). A revision may not
 * remove or reduce an item below what has already been issued for the task (net of returns).
 * Progress quantities come from the task's material requests; they are different measures and are
 * never added together (see 04_MATERIAL_ACCOUNTING_POLICY.md, "Task material summary").
 */
@Injectable()
export class TaskRequirementsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authz: AuthorizationService,
    private readonly engine: StockPostingEngine,
    private readonly config: ResourceConfigService,
    private readonly projectAccess: ProjectAccessService,
    private readonly materials: MaterialRequestsService,
    @Optional() private readonly outbox?: OutboxService,
  ) {}

  private get deps(): TaskReadPolicyDeps {
    return { prisma: this.prisma, authz: this.authz as any, projectAccess: this.projectAccess as any };
  }

  private async gate(workspaceId: string) {
    await this.config.assertFeatureActive(workspaceId, 'inventory');
    await this.config.assertFeatureActive(workspaceId, 'inventory', TASK_REQUIREMENTS_FEATURE);
  }

  private async featureOn(workspaceId: string, feature: string): Promise<boolean> {
    return this.config.assertFeatureActive(workspaceId, 'inventory', feature).then(() => true).catch(() => false);
  }

  // ---------------------------------------------------------------------------
  // Reads
  // ---------------------------------------------------------------------------

  /** Cumulative quantities from the task's material requests, per item (base units). */
  private async progress(workspaceId: string, taskId: string) {
    const rows = await this.prisma.$queryRaw<Array<Record<string, any>>>`
      SELECT l."item_id", l."variant_key",
        SUM(CASE WHEN r."status" NOT IN ('CANCELLED', 'REJECTED') THEN l."requested_quantity" ELSE 0 END) AS requested,
        SUM(CASE WHEN r."status" = 'PENDING_APPROVAL' THEN l."requested_quantity" ELSE 0 END) AS pending_approval,
        SUM(CASE WHEN r."status" IN ('APPROVED', 'CLOSED') THEN COALESCE(l."approved_quantity", 0) ELSE 0 END) AS approved,
        SUM(l."issued_quantity" - l."handover_rejected_quantity") AS issued,
        SUM(l."consumed_quantity") AS consumed,
        SUM(l."wasted_quantity") AS wasted,
        SUM(l."returned_quantity") AS returned
      FROM "material_requests" r JOIN "material_request_lines" l ON l."request_id" = r."id"
      WHERE r."workspace_id" = ${workspaceId} AND r."task_id" = ${taskId} AND l."superseded_at" IS NULL
      GROUP BY l."item_id", l."variant_key"`;
    const reserved = await this.prisma.$queryRaw<Array<Record<string, any>>>`
      SELECT l."item_id", l."variant_key", SUM(res."quantity" - res."fulfilled_quantity" - res."released_quantity") AS reserved
      FROM "inventory_reservations" res
      JOIN "material_request_lines" l ON l."id" = res."source_id" AND res."source_type" = 'MATERIAL_REQUEST_LINE'
      JOIN "material_requests" r ON r."id" = l."request_id"
      WHERE res."workspace_id" = ${workspaceId} AND r."task_id" = ${taskId} AND res."status" IN ('ACTIVE', 'PARTIALLY_FULFILLED')
      GROUP BY l."item_id", l."variant_key"`;
    const out = new Map<string, Record<string, Dec>>();
    for (const r of rows) {
      out.set(key(r.item_id, r.variant_key), {
        requested: hp(r.requested),
        pendingApproval: hp(r.pending_approval),
        approved: hp(r.approved),
        issued: hp(r.issued),
        consumed: hp(r.consumed),
        wasted: hp(r.wasted),
        returned: hp(r.returned),
        reserved: zero(),
      });
    }
    for (const r of reserved) {
      const k = key(r.item_id, r.variant_key);
      const p = out.get(k);
      if (p) p.reserved = hp(r.reserved);
    }
    return out;
  }

  /** Free AVAILABLE stock (on hand minus reserved) per item/location the reader may see. */
  private async availability(actorId: string, workspaceId: string, itemIds: string[]) {
    const locations = await this.engine.accessibleLocationIds(actorId, workspaceId);
    const rows = await this.prisma.$queryRaw<Array<{ item_id: string; variant_key: string; location_id: string; free: Prisma.Decimal }>>`
      SELECT b."item_id", b."variant_key", b."location_id", SUM(b."quantity" - b."reserved_quantity") AS free
      FROM "inventory_balances" b JOIN "resource_locations" loc ON loc."id" = b."location_id"
      WHERE b."workspace_id" = ${workspaceId} AND b."item_id" = ANY(${itemIds}::text[]) AND b."stock_state" = 'AVAILABLE'
        AND loc."location_type" <> ${CUSTODY_LOCATION_TYPE}
      GROUP BY b."item_id", b."variant_key", b."location_id"`;
    const visible = locations === null ? rows : rows.filter((r) => locations.includes(r.location_id));
    return {
      at(itemId: string, variantKey: string, locationId: string | null): Dec {
        let total = zero();
        for (const r of visible) {
          if (r.item_id !== itemId || r.variant_key !== variantKey) continue;
          if (locationId && r.location_id !== locationId) continue;
          total = total.plus(hp(r.free));
        }
        return total;
      },
    };
  }

  private async lockCurrent(tx: Tx, workspaceId: string, taskId: string) {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`task-requirements:${taskId}`}))`;
    const [rev] = await tx.$queryRaw<Array<{ n: number }>>`
      SELECT COALESCE(MAX("revision"), 0)::int AS n FROM "task_material_requirement_revisions" WHERE "workspace_id" = ${workspaceId} AND "task_id" = ${taskId}`;
    const lines = await tx.$queryRaw<CurrentLine[]>`
      SELECT "id", "line_no", "line_kind", "item_id", "variant_id", "variant_key", "quantity", "entered_quantity", "entered_uom_id", "conversion_factor",
        "preferred_location_id", "required_date", "is_optional", "estimated_unit_cost", "substitute_item_id", "recipe_id", "recipe_version", "notes"
      FROM "task_material_requirements" WHERE "workspace_id" = ${workspaceId} AND "task_id" = ${taskId} AND "superseded_at" IS NULL
      ORDER BY "line_no" FOR UPDATE`;
    return { revision: rev?.n ?? 0, lines };
  }

  async get(actorId: string, workspaceId: string, taskId: string) {
    await this.gate(workspaceId);
    await this.authz.assertPermission(actorId, PermissionKey.INVENTORY_REQUIREMENTS_READ, { workspaceId });
    const task = await loadTaskForPolicy(this.deps, workspaceId, taskId);
    await assertTaskVisible(this.deps, actorId, task);

    const [costs, stockRead, canManagePerm, caps, materialsOn, stockOn] = await Promise.all([
      this.authz.can(actorId, PermissionKey.INVENTORY_COSTS_READ, { workspaceId }),
      this.authz.can(actorId, PermissionKey.INVENTORY_STOCK_READ, { workspaceId }),
      this.authz.can(actorId, PermissionKey.INVENTORY_REQUIREMENTS_MANAGE, { workspaceId }),
      resolveTaskActionCapabilities(this.deps, actorId, task),
      this.featureOn(workspaceId, TASK_MATERIALS_FEATURE),
      this.featureOn(workspaceId, STOCK_FEATURE),
    ]);

    const lines = await this.prisma.taskMaterialRequirement.findMany({ where: { workspaceId, taskId, supersededAt: null }, orderBy: { lineNo: 'asc' } });
    const revisions = await this.prisma.taskMaterialRequirementRevision.findMany({ where: { workspaceId, taskId }, orderBy: { revision: 'desc' }, take: 20 });
    const itemIds = Array.from(new Set(lines.flatMap((l) => [l.itemId, ...(l.substituteItemId ? [l.substituteItemId] : [])])));
    const [items, uoms, locs, progress, avail, avgCost] = await Promise.all([
      this.prisma.inventoryItem.findMany({ where: { workspaceId, id: { in: itemIds } }, select: { id: true, name: true, itemCode: true, status: true, currency: true, baseUom: { select: { code: true } } } }),
      this.prisma.unitOfMeasure.findMany({ where: { id: { in: lines.map((l) => l.enteredUomId) } }, select: { id: true, code: true } }),
      this.prisma.resourceLocation.findMany({ where: { workspaceId, id: { in: lines.map((l) => l.preferredLocationId).filter(Boolean) as string[] } }, select: { id: true, name: true, code: true } }),
      materialsOn ? this.progress(workspaceId, taskId) : Promise.resolve(new Map<string, Record<string, Dec>>()),
      stockOn && stockRead && lines.length ? this.availability(actorId, workspaceId, Array.from(new Set(lines.map((l) => l.itemId)))) : Promise.resolve(null),
      costs ? averageUnitCosts(this.prisma as unknown as Tx, workspaceId, lines.map((l) => l.itemId)) : Promise.resolve(new Map()),
    ]);
    const itemById = new Map(items.map((i) => [i.id, i]));
    const uomById = new Map(uoms.map((u) => [u.id, u.code]));
    const locById = new Map(locs.map((l) => [l.id, l]));

    let estimate = zero();
    let estimateComplete = true;
    const shortLines: string[] = [];
    const view = lines.map((l) => {
      const p = progress.get(key(l.itemId, l.variantKey));
      const planned = hp(l.quantity);
      const q = (n: string) => p?.[n] ?? zero();
      const issued = q('issued');
      const netIssued = issued.minus(q('returned'));
      const outstandingToRequest = pos(planned.minus(q('requested')));
      const outstandingToIssue = pos(planned.minus(netIssued));
      const available = avail ? avail.at(l.itemId, l.variantKey, l.preferredLocationId) : null;
      // Shortage = what still has to be issued, minus what is already reserved for it, minus free stock.
      const shortage = available === null ? null : pos(outstandingToIssue.minus(q('reserved')).minus(available));
      if (l.lineKind === 'MATERIAL' && !l.isOptional && shortage && shortage.gt(0)) shortLines.push(l.id);
      const it = itemById.get(l.itemId);
      let estimatedUnitCost: string | null = null;
      if (costs && l.lineKind === 'MATERIAL') {
        const c = l.estimatedUnitCost !== null ? decStr(l.estimatedUnitCost) : avgCost.get(key(l.itemId, l.variantKey))?.unitCost ?? null;
        estimatedUnitCost = c;
        if (!l.isOptional) {
          if (c !== null) estimate = estimate.plus(planned.times(c));
          else estimateComplete = false;
        }
      }
      return {
        id: l.id,
        lineNo: l.lineNo,
        lineKind: l.lineKind,
        item: it ? { id: it.id, name: it.name, itemCode: it.itemCode, status: it.status, baseUom: it.baseUom?.code ?? null } : { id: l.itemId, name: null, itemCode: null, status: null, baseUom: null },
        variantId: l.variantId,
        enteredQuantity: decStr(l.enteredQuantity),
        enteredUom: uomById.get(l.enteredUomId) ?? null,
        enteredUomId: l.enteredUomId,
        preferredLocation: l.preferredLocationId ? locById.get(l.preferredLocationId) ?? { id: l.preferredLocationId } : null,
        requiredDate: l.requiredDate,
        isOptional: l.isOptional,
        substitute: l.substituteItemId ? { id: l.substituteItemId, name: itemById.get(l.substituteItemId)?.name ?? null } : null,
        recipe: l.recipeId ? { id: l.recipeId, version: l.recipeVersion } : null,
        notes: l.notes,
        quantities: {
          planned: decStr(planned),
          requested: decStr(q('requested')),
          pendingApproval: decStr(q('pendingApproval')),
          approved: decStr(q('approved')),
          reserved: decStr(q('reserved')),
          issued: decStr(issued),
          consumed: decStr(q('consumed')),
          wasted: decStr(q('wasted')),
          returned: decStr(q('returned')),
          outstandingToRequest: decStr(outstandingToRequest),
          outstandingToIssue: decStr(outstandingToIssue),
        },
        availability: available === null ? null : { freeStock: decStr(available), scope: l.preferredLocationId ? 'PREFERRED_LOCATION' : 'ALL_VISIBLE_LOCATIONS', shortage: decStr(shortage) },
        ...(costs ? { estimatedUnitCost } : {}),
      };
    });

    const required = view.filter((v) => v.lineKind === 'MATERIAL' && !v.isOptional);
    const all = (f: (v: (typeof view)[number]) => boolean) => required.length > 0 && required.every(f);
    let readiness: string;
    if (required.length === 0) readiness = 'NOT_REQUIRED';
    else if (all((v) => hp(v.quantities.outstandingToIssue).isZero())) readiness = 'MATERIALS_ISSUED';
    else if (all((v) => hp(v.quantities.outstandingToIssue).lte(hp(v.quantities.reserved)))) readiness = 'RESERVED';
    else if (required.some((v) => hp(v.quantities.pendingApproval).gt(0))) readiness = 'AWAITING_APPROVAL';
    else if (shortLines.length > 0) readiness = 'SHORTAGE';
    else if (required.some((v) => hp(v.quantities.outstandingToRequest).gt(0))) readiness = 'NOT_REQUESTED';
    else readiness = 'AWAITING_STOCK_OR_ISSUE';

    return {
      taskId,
      revision: revisions[0]?.revision ?? 0,
      readiness,
      shortageLineIds: shortLines,
      availabilityShown: avail !== null,
      quantitiesAre:
        'Base units. Planned is the current requirement. Requested, pending approval and approved are planning/approval measures; reserved is a stock commitment; issued (net of rejected handovers), consumed, wasted and returned are cumulative movements. They are separate measures and must not be added together.',
      lines: view,
      revisions: revisions.map((r) => ({ revision: r.revision, reason: r.reason, source: r.source, recipeId: r.recipeId, recipeVersion: r.recipeVersion, actorId: r.actorId, createdAt: r.createdAt })),
      capabilities: {
        canManage: canManagePerm && !task.isArchived && (caps.canUpdate || task.createdBy === actorId || task.ownerId === actorId || (task.assignments || []).some((a: any) => a.userId === actorId)),
        canRequest: materialsOn && (await this.authz.can(actorId, PermissionKey.INVENTORY_MATERIALS_REQUEST, { workspaceId })),
      },
      ...(costs
        ? { estimatedMaterialCost: { amount: decStr(estimate.toDecimalPlaces(6, D.ROUND_HALF_UP)), complete: estimateComplete, basis: 'LINE_ESTIMATE_OR_CURRENT_AVERAGE_COST', currency: items[0]?.currency ?? null } }
        : {}),
    };
  }

  async getRevision(actorId: string, workspaceId: string, taskId: string, revision: number) {
    await this.gate(workspaceId);
    await this.authz.assertPermission(actorId, PermissionKey.INVENTORY_REQUIREMENTS_READ, { workspaceId });
    const task = await loadTaskForPolicy(this.deps, workspaceId, taskId);
    await assertTaskVisible(this.deps, actorId, task);
    const header = await this.prisma.taskMaterialRequirementRevision.findFirst({ where: { workspaceId, taskId, revision } });
    if (!header) throw new InventoryError(404, 'TRANSACTION_NOT_FOUND', 'Revision not found.');
    const lines = await this.prisma.taskMaterialRequirement.findMany({ where: { workspaceId, taskId, revision }, orderBy: { lineNo: 'asc' } });
    return {
      revision: header.revision,
      reason: header.reason,
      source: header.source,
      createdAt: header.createdAt,
      lines: lines.map((l) => ({ lineNo: l.lineNo, lineKind: l.lineKind, itemId: l.itemId, variantId: l.variantId, quantity: decStr(l.quantity), isOptional: l.isOptional, recipeId: l.recipeId, recipeVersion: l.recipeVersion })),
    };
  }

  // ---------------------------------------------------------------------------
  // Commands
  // ---------------------------------------------------------------------------

  private async prepareRequirementLines(tx: Tx, workspaceId: string, lines: RequirementLineInputDto[], canSetCosts: boolean): Promise<NewLine[]> {
    const prepared = await prepareKitLines(this.engine, tx, workspaceId, lines);
    const locIds = Array.from(new Set(lines.map((l) => l.preferredLocationId).filter(Boolean) as string[]));
    if (locIds.length) {
      const found = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT "id" FROM "resource_locations" WHERE "workspace_id" = ${workspaceId} AND "id" = ANY(${locIds}::text[])
          AND "status" = 'ACTIVE' AND "is_stock_holding" AND "location_type" <> ${CUSTODY_LOCATION_TYPE}`;
      if (found.length !== locIds.length) throw new InventoryError(400, 'INVALID_STOCK_LOCATION', 'Preferred locations must be active stock-holding locations of this workspace.');
    }
    const subs = Array.from(new Set(lines.map((l) => l.substituteItemId).filter(Boolean) as string[]));
    if (subs.length) {
      const found = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT "id" FROM "inventory_items" WHERE "workspace_id" = ${workspaceId} AND "id" = ANY(${subs}::text[]) AND "status" <> 'ARCHIVED'`;
      if (found.length !== subs.length) throw new InventoryError(400, 'INVALID_ITEM', 'Substitute items must exist in this workspace.');
    }
    return prepared.map((p, i) => {
      const src = lines[i];
      if (src.substituteItemId && src.substituteItemId === p.item.id) throw new InventoryError(400, 'INVALID_ITEM', 'An item cannot be its own substitute.');
      if (src.requiredDate && !DATE_ONLY.test(src.requiredDate)) throw new InventoryError(400, 'INVALID_QUANTITY', 'requiredDate must be YYYY-MM-DD.');
      let cost: Dec | null = null;
      if (src.estimatedUnitCost !== undefined && src.estimatedUnitCost !== null && src.estimatedUnitCost !== '') {
        if (!canSetCosts) throw new InventoryError(403, 'LOCATION_ACCESS_DENIED', 'You cannot set costs.');
        cost = parseDecimalInput(src.estimatedUnitCost, `lines[${i}].estimatedUnitCost`, { allowZero: true });
      }
      return {
        lineKind: p.lineKind,
        itemId: p.item.id,
        variantId: p.variantId,
        base: p.base,
        enteredQuantity: p.entered.quantity,
        enteredUomId: p.entered.uomId,
        factor: p.entered.factor,
        preferredLocationId: src.preferredLocationId ?? null,
        requiredDate: src.requiredDate ?? null,
        isOptional: p.isOptional,
        estimatedUnitCost: cost,
        substituteItemId: src.substituteItemId ?? null,
        recipeId: null,
        recipeVersion: null,
        notes: p.notes,
      };
    });
  }

  /** Issued (net of returns and rejected handovers) per item for the task: the floor any revision must respect. */
  private async fulfilledFloor(tx: Tx, workspaceId: string, taskId: string) {
    const rows = await tx.$queryRaw<Array<{ item_id: string; variant_key: string; net: Prisma.Decimal }>>`
      SELECT l."item_id", l."variant_key", SUM(l."issued_quantity" - l."handover_rejected_quantity" - l."returned_quantity") AS net
      FROM "material_requests" r JOIN "material_request_lines" l ON l."request_id" = r."id"
      WHERE r."workspace_id" = ${workspaceId} AND r."task_id" = ${taskId} AND l."superseded_at" IS NULL
      GROUP BY l."item_id", l."variant_key"`;
    return new Map(rows.map((r) => [key(r.item_id, r.variant_key), hp(r.net)]));
  }

  private async writeRevision(
    tx: Tx,
    ctx: { workspaceId: string; taskId: string; actorId: string; current: { revision: number; lines: CurrentLine[] } },
    lines: NewLine[],
    meta: { reason?: string | null; source: 'MANUAL' | 'RECIPE'; recipeId?: string | null; recipeVersion?: number | null },
  ) {
    const floor = await this.fulfilledFloor(tx, ctx.workspaceId, ctx.taskId);
    for (const [k, net] of floor.entries()) {
      if (net.lte(0)) continue;
      const planned = lines.filter((l) => key(l.itemId, l.variantId ?? '') === k).reduce((a, l) => a.plus(l.base), zero());
      if (planned.lt(net)) {
        throw new InventoryError(409, 'REQUIREMENT_BELOW_FULFILLED', 'A requirement cannot be removed or reduced below the quantity already issued for this task.', {
          itemId: k.split('|')[0],
          alreadyIssued: decStr(net),
          proposed: decStr(planned),
        });
      }
    }
    const next = ctx.current.revision + 1;
    await tx.$executeRaw`UPDATE "task_material_requirements" SET "superseded_at" = (now() AT TIME ZONE 'UTC')
      WHERE "workspace_id" = ${ctx.workspaceId} AND "task_id" = ${ctx.taskId} AND "superseded_at" IS NULL`;
    await tx.$executeRaw`
      INSERT INTO "task_material_requirement_revisions" ("id", "workspace_id", "task_id", "revision", "reason", "source", "recipe_id", "recipe_version", "actor_id")
      VALUES (${randomUUID()}, ${ctx.workspaceId}, ${ctx.taskId}, ${next}, ${meta.reason?.trim() || null}, ${meta.source}, ${meta.recipeId ?? null}, ${meta.recipeVersion ?? null}, ${ctx.actorId})`;
    for (const [i, l] of lines.entries()) {
      await tx.$executeRaw`
        INSERT INTO "task_material_requirements" ("id", "workspace_id", "task_id", "revision", "line_no", "line_kind", "item_id", "variant_id", "variant_key",
          "quantity", "entered_quantity", "entered_uom_id", "conversion_factor", "preferred_location_id", "required_date", "is_optional",
          "estimated_unit_cost", "substitute_item_id", "recipe_id", "recipe_version", "notes")
        VALUES (${randomUUID()}, ${ctx.workspaceId}, ${ctx.taskId}, ${next}, ${i + 1}, ${l.lineKind}, ${l.itemId}, ${l.variantId}, ${l.variantId ?? ''},
          ${l.base.toFixed()}::numeric, ${l.enteredQuantity.toFixed()}::numeric, ${l.enteredUomId}, ${factorText(l.factor)}::numeric,
          ${l.preferredLocationId}, ${l.requiredDate}::date, ${l.isOptional}, ${l.estimatedUnitCost ? l.estimatedUnitCost.toFixed() : null}::numeric,
          ${l.substituteItemId}, ${l.recipeId}, ${l.recipeVersion}, ${l.notes})`;
    }
    await this.outbox?.recordEvent(
      {
        eventType: 'task.material_requirements.revised',
        workspaceId: ctx.workspaceId,
        actorId: ctx.actorId,
        resourceType: 'TASK',
        resourceId: ctx.taskId,
        data: { taskId: ctx.taskId, revision: next, lineCount: lines.length, source: meta.source, recipeId: meta.recipeId ?? null, recipeVersion: meta.recipeVersion ?? null },
      },
      tx,
    );
    return next;
  }

  private assertRevision(current: number, expected: number) {
    if (current !== expected) {
      throw new InventoryError(409, 'INVENTORY_CONCURRENCY_CONFLICT', 'The task requirements changed since you opened them. Reload and try again.', { currentRevision: current });
    }
  }

  async revise(actorId: string, workspaceId: string, taskId: string, dto: ReviseRequirementsDto) {
    const task = await loadTaskForPolicy(this.deps, workspaceId, taskId);
    await this.gate(workspaceId);
    await assertTaskPlannable(this.deps, actorId, task);
    const canSetCosts = await this.authz.can(actorId, PermissionKey.INVENTORY_COSTS_READ, { workspaceId });
    await this.engine.runCommand(
      { actorId, workspaceId, commandType: 'TASK_REQ_REVISE', idempotencyKey: dto.idempotencyKey, payload: { taskId, ...dto }, permission: PermissionKey.INVENTORY_REQUIREMENTS_MANAGE, features: FEATURES },
      async (tx) => {
        const current = await this.lockCurrent(tx, workspaceId, taskId);
        this.assertRevision(current.revision, dto.expectedRevision);
        const lines = await this.prepareRequirementLines(tx, workspaceId, dto.lines, canSetCosts);
        // A line that keeps its item keeps the kit provenance it came from.
        const prior = new Map(current.lines.map((l) => [key(l.item_id, l.variant_key), l]));
        for (const l of lines) {
          const p = prior.get(key(l.itemId, l.variantId ?? ''));
          if (p?.recipe_id) {
            l.recipeId = p.recipe_id;
            l.recipeVersion = p.recipe_version;
          }
        }
        await this.writeRevision(tx, { workspaceId, taskId, actorId, current }, lines, { reason: dto.reason, source: 'MANUAL' });
        return { resultType: 'TASK_REQUIREMENTS', resultId: taskId };
      },
    );
    return this.get(actorId, workspaceId, taskId);
  }

  /**
   * Copies a kit version into the task as a new revision. Items already planned get the kit quantity
   * added to their line; new items get kit provenance. Nothing is reserved or issued.
   */
  async applyRecipe(actorId: string, workspaceId: string, taskId: string, dto: ApplyRecipeDto) {
    const task = await loadTaskForPolicy(this.deps, workspaceId, taskId);
    await this.gate(workspaceId);
    await assertTaskPlannable(this.deps, actorId, task);
    const multiplier = dto.multiplier !== undefined ? parseDecimalInput(dto.multiplier, 'multiplier') : new D(1);
    await this.engine.runCommand(
      { actorId, workspaceId, commandType: 'TASK_REQ_APPLY_KIT', idempotencyKey: dto.idempotencyKey, payload: { taskId, ...dto }, permission: PermissionKey.INVENTORY_REQUIREMENTS_MANAGE, features: FEATURES },
      async (tx) => {
        const [recipe] = await tx.$queryRaw<Array<{ id: string; name: string; status: string; current_version: number }>>`
          SELECT "id", "name", "status", "current_version" FROM "service_recipes" WHERE "workspace_id" = ${workspaceId} AND "id" = ${dto.recipeId} FOR SHARE`;
        if (!recipe) throw new InventoryError(404, 'INVALID_ITEM', 'Service kit not found.');
        if (recipe.status !== 'ACTIVE') throw new InventoryError(409, 'RECIPE_NOT_ACTIVE', 'This service kit is archived.');
        const version = dto.version ?? recipe.current_version;
        const kitLines = await tx.$queryRaw<Array<{ line_kind: 'MATERIAL' | 'TOOL'; item_id: string; variant_id: string | null; entered_quantity: Prisma.Decimal; entered_uom_id: string; is_optional: boolean; notes: string | null }>>`
          SELECT l."line_kind", l."item_id", l."variant_id", l."entered_quantity", l."entered_uom_id", l."is_optional", l."notes"
          FROM "service_recipe_lines" l JOIN "service_recipe_versions" v ON v."id" = l."recipe_version_id"
          WHERE v."workspace_id" = ${workspaceId} AND v."recipe_id" = ${dto.recipeId} AND v."version" = ${version}
          ORDER BY l."line_no"`;
        if (kitLines.length === 0) throw new InventoryError(404, 'INVALID_ITEM', 'Service kit version not found.');
        const current = await this.lockCurrent(tx, workspaceId, taskId);
        this.assertRevision(current.revision, dto.expectedRevision);
        const chosen = kitLines.filter((l) => dto.includeOptional || !l.is_optional);
        // Re-validate every kit item now (it may have been archived or changed since the kit was saved).
        const prepared = await prepareKitLines(
          this.engine,
          tx,
          workspaceId,
          chosen.map((l) => ({ itemId: l.item_id, variantId: l.variant_id ?? undefined, quantity: hp(l.entered_quantity).times(multiplier).toFixed(), uomId: l.entered_uom_id, lineKind: l.line_kind, isOptional: l.is_optional, notes: l.notes ?? undefined })),
        );
        const merged: NewLine[] = current.lines.map((c) => ({
          lineKind: c.line_kind,
          itemId: c.item_id,
          variantId: c.variant_id,
          base: hp(c.quantity),
          enteredQuantity: hp(c.entered_quantity),
          enteredUomId: c.entered_uom_id,
          factor: hp(c.conversion_factor),
          preferredLocationId: c.preferred_location_id,
          requiredDate: c.required_date ? c.required_date.toISOString().slice(0, 10) : null,
          isOptional: c.is_optional,
          estimatedUnitCost: c.estimated_unit_cost === null ? null : hp(c.estimated_unit_cost),
          substituteItemId: c.substitute_item_id,
          recipeId: c.recipe_id,
          recipeVersion: c.recipe_version,
          notes: c.notes,
        }));
        const byKey = new Map(merged.map((m) => [key(m.itemId, m.variantId ?? ''), m]));
        for (const p of prepared) {
          const k = key(p.item.id, p.variantId ?? '');
          const existing = byKey.get(k);
          if (existing) {
            // Same item: add base quantities; the entered unit becomes the base unit to stay exact.
            existing.base = existing.base.plus(p.base);
            existing.enteredQuantity = existing.base;
            existing.enteredUomId = p.item.baseUomId;
            existing.factor = new D(1);
            existing.isOptional = existing.isOptional && p.isOptional;
            continue;
          }
          const line: NewLine = {
            lineKind: p.lineKind,
            itemId: p.item.id,
            variantId: p.variantId,
            base: p.base,
            enteredQuantity: p.entered.quantity,
            enteredUomId: p.entered.uomId,
            factor: p.entered.factor,
            preferredLocationId: null,
            requiredDate: null,
            isOptional: p.isOptional,
            estimatedUnitCost: null,
            substituteItemId: null,
            recipeId: recipe.id,
            recipeVersion: version,
            notes: p.notes,
          };
          merged.push(line);
          byKey.set(k, line);
        }
        await this.writeRevision(tx, { workspaceId, taskId, actorId, current }, merged, {
          reason: `Applied service kit ${recipe.name} v${version}${multiplier.eq(1) ? '' : ` × ${multiplier.toFixed()}`}`,
          source: 'RECIPE',
          recipeId: recipe.id,
          recipeVersion: version,
        });
        return { resultType: 'TASK_REQUIREMENTS', resultId: taskId };
      },
    );
    return this.get(actorId, workspaceId, taskId);
  }

  /**
   * Drafts a material request for what is still unrequested on required material lines (or the chosen
   * lines). The request then follows the normal submit/approval/issue workflow; nothing is reserved here.
   */
  async requestOutstanding(actorId: string, workspaceId: string, taskId: string, dto: RequestFromRequirementsDto) {
    const summary = await this.get(actorId, workspaceId, taskId);
    const chosen = summary.lines.filter((l) => {
      if (l.lineKind !== 'MATERIAL') return false;
      if (dto.lineIds?.length) return dto.lineIds.includes(l.id);
      return dto.includeOptional || !l.isOptional;
    });
    const lines = chosen
      .filter((l) => hp(l.quantities.outstandingToRequest).gt(0))
      .map((l) => ({ itemId: l.item.id, variantId: l.variantId ?? undefined, quantity: l.quantities.outstandingToRequest!, notes: `From task requirement revision ${summary.revision}` }));
    if (lines.length === 0) throw new InventoryError(409, 'INVALID_QUANTITY', 'Everything planned on this task has already been requested.');
    return this.materials.create(actorId, workspaceId, {
      idempotencyKey: dto.idempotencyKey,
      sourceLocationId: dto.sourceLocationId,
      taskId,
      reason: dto.reason || 'Planned task materials',
      lines,
    });
  }
}
