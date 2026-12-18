import { Injectable, Logger, OnModuleInit, Optional } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'crypto';
import { PrismaService } from '../../../core/database/prisma.service';
import { ApprovalEngineService } from '../../approvals/services/approval-engine.service';
import { decideLinkedApproval } from '../../approvals/services/linked-approval.helper';
import { OutboxService } from '../../events/services/outbox.service';
import { PermissionKey } from '../../rbac/constants/permissions.constant';
import { AuthorizationService } from '../../rbac/services/authorization.service';
import { ResourceConfigService } from '../../resources/services/resource-config.service';
import {
  ConsumeMaterialDto,
  CreateMaterialRequestDto,
  DecideMaterialRequestDto,
  MaterialLinesCommandDto,
  MaterialRequestQueryDto,
  ReturnMaterialDto,
  ReviseMaterialRequestDto,
  SimpleMaterialCommandDto,
} from '../dto/materials.dto';
import { InventoryReservationsService } from '../stock/inventory-reservations.service';
import { D, Dec, decStr, hp, parseDecimalInput } from '../stock/stock-math';
import { InventoryError } from '../stock/stock.errors';
import { LockedItem, MovementSpec, StockPostingEngine, Tx } from '../stock/stock-posting.engine';
import { CUSTODY_LOCATION_TYPE, STOCK_FEATURE, StockState, TASK_MATERIALS_FEATURE } from '../stock/stock.constants';
import { MaterialPolicy, materialCompletionBlocker, readMaterialPolicy } from './material-policy';
export { MaterialPolicy } from './material-policy';

export const MATERIAL_SOURCE = 'MATERIAL_REQUEST_LINE';
export const MATERIAL_ENTITY = 'MATERIAL_REQUEST';
const FEATURES = [STOCK_FEATURE, TASK_MATERIALS_FEATURE];

const MATERIAL_POLICY_VERSION = 1;

interface RequestRow {
  id: string;
  reference: string;
  requester_id: string;
  task_id: string | null;
  project_id: string | null;
  source_location_id: string;
  status: string;
  approval_state: string;
  approval_request_id: string | null;
  revision: number;
  accounting_model: 'CUSTODY' | 'DIRECT';
  version: number;
}
interface LineRow {
  id: string;
  line_no: number;
  item_id: string;
  variant_id: string | null;
  requested_quantity: Prisma.Decimal;
  approved_quantity: Prisma.Decimal | null;
  cancelled_quantity: Prisma.Decimal;
  issued_quantity: Prisma.Decimal;
  acknowledged_quantity: Prisma.Decimal;
  handover_rejected_quantity: Prisma.Decimal;
  consumed_quantity: Prisma.Decimal;
  wasted_quantity: Prisma.Decimal;
  returned_quantity: Prisma.Decimal;
}

/** Quantity identities of one line (all base units). See 04_MATERIAL_ACCOUNTING_POLICY.md. */
export function lineQuantities(l: LineRow) {
  const approved = l.approved_quantity === null ? new D(0) : hp(l.approved_quantity);
  const issued = hp(l.issued_quantity);
  const acknowledged = hp(l.acknowledged_quantity);
  const handoverRejected = hp(l.handover_rejected_quantity);
  const consumed = hp(l.consumed_quantity);
  const wasted = hp(l.wasted_quantity);
  const returned = hp(l.returned_quantity);
  const cancelled = hp(l.cancelled_quantity);
  const toIssue = approved.minus(issued).minus(cancelled);
  const pendingHandover = issued.minus(acknowledged).minus(handoverRejected);
  const inCustody = acknowledged.minus(consumed).minus(wasted).minus(returned);
  return { approved, issued, acknowledged, handoverRejected, consumed, wasted, returned, cancelled, toIssue, pendingHandover, inCustody, unreconciled: pendingHandover.plus(inCustody) };
}

/**
 * Material request management (Master Prompt 03, sections 12–18).
 * Every physical step is a canonical inventory transaction posted through StockPostingEngine in the
 * same database transaction that updates the request; approvals run through the existing approval
 * engine. Lock order: policy → authority → idempotency claim → request + lines → reservations →
 * custody lock → items → locations → balances → pools (identical to Prompt 02).
 */
@Injectable()
export class MaterialRequestsService implements OnModuleInit {
  private readonly logger = new Logger(MaterialRequestsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly authz: AuthorizationService,
    private readonly engine: StockPostingEngine,
    private readonly reservations: InventoryReservationsService,
    private readonly config: ResourceConfigService,
    @Optional() private readonly approvals?: ApprovalEngineService,
    @Optional() private readonly outbox?: OutboxService,
  ) {}

  /** Decisions taken in the general approval inbox reach the material request (at-least-once, idempotent). */
  onModuleInit() {
    if (!this.outbox || typeof this.outbox.subscribe !== 'function') return;
    const follow = (status: 'APPROVED' | 'REJECTED') => async (event: { data?: Record<string, unknown> }) => {
      const approvalRequestId = String(event.data?.approvalRequestId || '');
      if (!approvalRequestId) return;
      const req = await this.prisma.approvalRequest.findFirst({
        where: { id: approvalRequestId, entityType: MATERIAL_ENTITY, status },
        select: { entityId: true, workspaceId: true },
      });
      if (!req?.entityId) return;
      const run = status === 'APPROVED' ? this.applyApproval(req.workspaceId, req.entityId) : this.applyRejection(req.workspaceId, req.entityId);
      await run.catch((err) => this.logger.warn(`material request ${req.entityId} did not follow approval ${approvalRequestId}: ${err?.message}`));
    };
    this.outbox.subscribe('approval.approved', follow('APPROVED'));
    this.outbox.subscribe('approval.rejected', follow('REJECTED'));
  }

  // ---------------------------------------------------------------------------
  // Helpers
  // ---------------------------------------------------------------------------

  policy(db: Tx | PrismaService, workspaceId: string): Promise<MaterialPolicy> {
    return readMaterialPolicy(db, workspaceId);
  }

  private async lockRequest(tx: Tx, workspaceId: string, id: string): Promise<{ r: RequestRow; lines: LineRow[] }> {
    const [r] = await tx.$queryRaw<RequestRow[]>`
      SELECT "id", "reference", "requester_id", "task_id", "project_id", "source_location_id", "status", "approval_state",
             "approval_request_id", "revision", "accounting_model", "version"
      FROM "material_requests" WHERE "workspace_id" = ${workspaceId} AND "id" = ${id} FOR UPDATE`;
    if (!r) throw new InventoryError(404, 'TRANSACTION_NOT_FOUND', 'Material request not found.');
    const lines = await tx.$queryRaw<LineRow[]>`
      SELECT "id", "line_no", "item_id", "variant_id", "requested_quantity", "approved_quantity", "cancelled_quantity", "issued_quantity",
             "acknowledged_quantity", "handover_rejected_quantity", "consumed_quantity", "wasted_quantity", "returned_quantity"
      FROM "material_request_lines" WHERE "workspace_id" = ${workspaceId} AND "request_id" = ${id} AND "superseded_at" IS NULL ORDER BY "line_no" FOR UPDATE`;
    return { r, lines };
  }

  private async event(
    tx: Tx,
    e: { workspaceId: string; requestId: string; lineId?: string | null; kind: string; quantity?: Dec | null; transactionId?: string | null; reservationId?: string | null; taskId?: string | null; projectId?: string | null; custodianId?: string | null; actorId: string | null; notes?: string | null },
  ) {
    await tx.$executeRaw`
      INSERT INTO "material_events" ("id", "workspace_id", "request_id", "line_id", "kind", "quantity", "inventory_transaction_id", "reservation_id",
        "task_id", "project_id", "custodian_id", "actor_id", "notes")
      VALUES (${randomUUID()}, ${e.workspaceId}, ${e.requestId}, ${e.lineId ?? null}, ${e.kind}, ${e.quantity ? e.quantity.toFixed() : null}::numeric,
        ${e.transactionId ?? null}, ${e.reservationId ?? null}, ${e.taskId ?? null}, ${e.projectId ?? null}, ${e.custodianId ?? null}, ${e.actorId}, ${e.notes ?? null})`;
  }

  private async can(actorId: string, workspaceId: string, p: PermissionKey) {
    return this.authz.can(actorId, p, { workspaceId });
  }

  /** The requester must belong to the task (creator or assignee) unless they supervise materials. */
  private async assertTask(tx: Tx, workspaceId: string, taskId: string, actorId: string): Promise<{ projectId: string | null }> {
    const [t] = await tx.$queryRaw<Array<{ id: string; project_id: string | null; created_by: string; deleted_at: Date | null; is_archived: boolean }>>`
      SELECT "id", "project_id", "created_by", "deleted_at", "is_archived" FROM "tasks"
      WHERE "id" = ${taskId} AND "workspace_id" = ${workspaceId} FOR SHARE`;
    if (!t || t.deleted_at) throw new InventoryError(404, 'TRANSACTION_NOT_FOUND', 'Task not found in this workspace.');
    if (t.is_archived) throw new InventoryError(409, 'INVALID_ITEM', 'Archived tasks cannot receive new material requests.');
    if (t.created_by !== actorId) {
      const [a] = await tx.$queryRaw<Array<{ one: number }>>`
        SELECT 1 AS one FROM "task_assignments" WHERE "task_id" = ${taskId} AND "user_id" = ${actorId} LIMIT 1`;
      if (!a && !(await this.can(actorId, workspaceId, PermissionKey.INVENTORY_MATERIALS_RECONCILE))) {
        throw new InventoryError(403, 'LOCATION_ACCESS_DENIED', 'You can only request materials for tasks you created or are assigned to.');
      }
    }
    return { projectId: t.project_id };
  }

  /** Finds or creates the custody location of a member; serialized per member by an advisory lock. */
  private async custodyLocation(tx: Tx, workspaceId: string, userId: string): Promise<string> {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`custody:${workspaceId}:${userId}`}))`;
    const [existing] = await tx.$queryRaw<Array<{ location_id: string }>>`
      SELECT "location_id" FROM "inventory_custody_locations" WHERE "workspace_id" = ${workspaceId} AND "user_id" = ${userId}`;
    if (existing) return existing.location_id;
    const [m] = await tx.$queryRaw<Array<{ display_name: string | null }>>`
      SELECT u."display_name" FROM "workspace_memberships" wm JOIN "users" u ON u."id" = wm."user_id"
      WHERE wm."workspace_id" = ${workspaceId} AND wm."user_id" = ${userId} AND wm."status" = 'ACTIVE'`;
    if (!m) throw new InventoryError(403, 'LOCATION_ACCESS_DENIED', 'Materials can only be held by an active member of this workspace.');
    const id = randomUUID();
    const code = `CUS-${userId.replace(/-/g, '').slice(0, 12).toUpperCase()}`;
    await tx.$executeRaw`
      INSERT INTO "resource_locations" ("id", "workspace_id", "code", "name", "location_type", "path", "depth", "is_stock_holding",
        "allowed_role_keys", "notes", "status", "created_by", "updated_at")
      VALUES (${id}, ${workspaceId}, ${code}, ${`Custody: ${m.display_name || 'Member'}`}, ${CUSTODY_LOCATION_TYPE}, ${`/${code.toLowerCase()}`}, 0, true,
        '["OWNER","ADMIN"]', 'Employee custody location managed by material requests.', 'ACTIVE', ${userId}, (now() AT TIME ZONE 'UTC'))`;
    await tx.$executeRaw`
      INSERT INTO "inventory_custody_locations" ("id", "workspace_id", "user_id", "location_id") VALUES (${randomUUID()}, ${workspaceId}, ${userId}, ${id})`;
    return id;
  }

  private async lockLineReservation(tx: Tx, workspaceId: string, lineId: string) {
    const [r] = await tx.$queryRaw<Array<{ id: string; quantity: Prisma.Decimal; fulfilled_quantity: Prisma.Decimal; released_quantity: Prisma.Decimal; expired: boolean }>>`
      SELECT "id", "quantity", "fulfilled_quantity", "released_quantity", ("expires_at" IS NOT NULL AND "expires_at" <= (now() AT TIME ZONE 'UTC')) AS expired
      FROM "inventory_reservations" WHERE "workspace_id" = ${workspaceId} AND "source_type" = ${MATERIAL_SOURCE} AND "source_id" = ${lineId}
        AND "status" IN ('ACTIVE', 'PARTIALLY_FULFILLED') FOR UPDATE`;
    if (!r || r.expired) return null;
    return { id: r.id, outstanding: hp(r.quantity).minus(hp(r.fulfilled_quantity)).minus(hp(r.released_quantity)) };
  }

  private async prepareLines(tx: Tx, workspaceId: string, lines: CreateMaterialRequestDto['lines']) {
    const items = await this.engine.lockItems(tx, workspaceId, lines.map((l) => l.itemId), new Set());
    const out: Array<{ item: LockedItem; variantId: string | null; base: Dec; entered: { quantity: Dec; uomId: string; factor: Dec }; notes: string | null }> = [];
    const seen = new Set<string>();
    for (const [i, l] of lines.entries()) {
      const item = items.get(l.itemId)!;
      const variantId = await this.engine.assertVariant(tx, workspaceId, item, l.variantId);
      const k = `${item.id}|${variantId ?? ''}`;
      if (seen.has(k)) throw new InventoryError(400, 'INVALID_QUANTITY', 'Each item can appear once per material request.');
      seen.add(k);
      const entered = parseDecimalInput(l.quantity, `lines[${i}].quantity`);
      const norm = await this.engine.normalizeQuantity(tx, workspaceId, item, entered, l.uomId);
      out.push({ item, variantId, base: norm.base, entered: norm.entered, notes: l.notes?.trim() || null });
    }
    return out;
  }

  private async writeLines(tx: Tx, workspaceId: string, requestId: string, prepared: Awaited<ReturnType<MaterialRequestsService['prepareLines']>>, offset = 0) {
    for (const [j, p] of prepared.entries()) {
      const i = j + offset;
      await tx.$executeRaw`
        INSERT INTO "material_request_lines" ("id", "workspace_id", "request_id", "line_no", "item_id", "variant_id", "variant_key",
          "requested_quantity", "entered_quantity", "entered_uom_id", "conversion_factor", "notes")
        VALUES (${randomUUID()}, ${workspaceId}, ${requestId}, ${i + 1}, ${p.item.id}, ${p.variantId}, ${p.variantId ?? ''},
          ${p.base.toFixed()}::numeric, ${p.entered.quantity.toFixed()}::numeric, ${p.entered.uomId}, ${p.entered.factor.toDecimalPlaces(10, D.ROUND_HALF_UP).toFixed()}::numeric, ${p.notes})`;
    }
  }

  // ---------------------------------------------------------------------------
  // Create, revise, submit
  // ---------------------------------------------------------------------------

  async create(actorId: string, workspaceId: string, dto: CreateMaterialRequestDto) {
    const out = await this.engine.runCommand(
      { actorId, workspaceId, commandType: 'MR_CREATE', idempotencyKey: dto.idempotencyKey, payload: dto, permission: PermissionKey.INVENTORY_MATERIALS_REQUEST, features: FEATURES },
      async (tx, commandId) => {
        const policy = await this.policy(tx, workspaceId);
        const task = dto.taskId ? await this.assertTask(tx, workspaceId, dto.taskId, actorId) : null;
        // The requester names a source warehouse but does not need stock access to it.
        await this.engine.lockLocations(tx, actorId, workspaceId, [dto.sourceLocationId], { inbound: new Set(), skipAccess: true });
        const prepared = await this.prepareLines(tx, workspaceId, dto.lines);
        const id = randomUUID();
        const reference = await this.config.nextSequenceNumber(workspaceId, 'material_request', 'MR', 5, tx);
        await tx.$executeRaw`
          INSERT INTO "material_requests" ("id", "workspace_id", "reference", "requester_id", "task_id", "project_id", "source_location_id", "reason",
            "priority", "required_date", "accounting_model", "policy_version", "notes", "command_id")
          VALUES (${id}, ${workspaceId}, ${reference}, ${actorId}, ${dto.taskId ?? null}, ${task?.projectId ?? null}, ${dto.sourceLocationId},
            ${dto.reason ?? null}, ${dto.priority || 'MEDIUM'}, ${dto.requiredDate ?? null}::date, ${policy.accountingModel}, ${MATERIAL_POLICY_VERSION},
            ${dto.notes ?? null}, ${commandId})`;
        await this.writeLines(tx, workspaceId, id, prepared);
        await this.event(tx, { workspaceId, requestId: id, kind: 'CREATED', taskId: dto.taskId ?? null, projectId: task?.projectId ?? null, actorId });
        return { resultType: 'MATERIAL_REQUEST', resultId: id };
      },
    );
    return { ...(await this.get(actorId, workspaceId, out.resultId)), idempotentReplay: out.replay };
  }

  /**
   * Starts a new revision. Allowed until anything is issued. A pending approval is cancelled and
   * approved quantities and reservations are discarded: the new revision must be approved again,
   * so an old approval can never authorise changed quantities.
   */
  async revise(actorId: string, workspaceId: string, id: string, dto: ReviseMaterialRequestDto) {
    let cancelApproval: string | null = null;
    const out = await this.engine.runCommand(
      { actorId, workspaceId, commandType: 'MR_REVISE', idempotencyKey: dto.idempotencyKey, payload: { id, ...dto }, permission: PermissionKey.INVENTORY_MATERIALS_REQUEST, features: FEATURES },
      async (tx) => {
        const { r, lines } = await this.lockRequest(tx, workspaceId, id);
        if (r.requester_id !== actorId) throw new InventoryError(403, 'LOCATION_ACCESS_DENIED', 'Only the requester can revise this request.');
        if (r.revision !== dto.expectedRevision) throw new InventoryError(409, 'INVENTORY_CONCURRENCY_CONFLICT', 'The request changed since you opened it. Reload and try again.');
        if (['CANCELLED', 'CLOSED'].includes(r.status)) throw new InventoryError(409, 'INVALID_TRANSFER_STATE', `This request is ${r.status.toLowerCase()}.`);
        if (lines.some((l) => hp(l.issued_quantity).gt(0))) {
          throw new InventoryError(409, 'INVALID_TRANSFER_STATE', 'Materials were already issued on this request. Create a new request for further changes.');
        }
        for (const l of lines) await this.reservations.releaseSourcedTx(tx, workspaceId, MATERIAL_SOURCE, l.id, actorId, 'Request revised');
        if (r.status === 'PENDING_APPROVAL' && r.approval_request_id) cancelApproval = r.approval_request_id;
        if (dto.lines) {
          const prepared = await this.prepareLines(tx, workspaceId, dto.lines);
          // Nothing was issued, so the old lines are superseded (kept for history) and new lines added.
          await tx.$executeRaw`UPDATE "material_request_lines" SET "superseded_at" = (now() AT TIME ZONE 'UTC'), "approved_quantity" = NULL
            WHERE "workspace_id" = ${workspaceId} AND "request_id" = ${id} AND "superseded_at" IS NULL`;
          const [mx] = await tx.$queryRaw<Array<{ n: number }>>`SELECT COALESCE(MAX("line_no"), 0)::int AS n FROM "material_request_lines" WHERE "request_id" = ${id}`;
          await this.writeLines(tx, workspaceId, id, prepared, mx?.n ?? 0);
        } else {
          await tx.$executeRaw`UPDATE "material_request_lines" SET "approved_quantity" = NULL WHERE "request_id" = ${id} AND "superseded_at" IS NULL`;
        }
        await tx.$executeRaw`UPDATE "material_requests" SET "status" = 'DRAFT', "approval_state" = 'NOT_SUBMITTED', "approval_request_id" = NULL,
          "approved_revision" = NULL, "approved_at" = NULL, "revision" = "revision" + 1, "version" = "version" + 1, "updated_at" = (now() AT TIME ZONE 'UTC')
          WHERE "id" = ${id}`;
        await this.event(tx, { workspaceId, requestId: id, kind: 'REVISED', taskId: r.task_id, projectId: r.project_id, actorId, notes: dto.reason ?? null });
        return { resultType: 'MATERIAL_REQUEST', resultId: id };
      },
    );
    if (cancelApproval && this.approvals) {
      await this.approvals.cancel(actorId, cancelApproval, 'Material request revised').catch((e) => this.logger.warn(`approval ${cancelApproval} not cancelled: ${e?.message}`));
    }
    return { ...(await this.get(actorId, workspaceId, out.resultId)), idempotentReplay: out.replay };
  }

  async submit(actorId: string, workspaceId: string, id: string, dto: SimpleMaterialCommandDto) {
    let approvalToApply: { id: string; status: string } | null = null;
    const out = await this.engine.runCommand(
      { actorId, workspaceId, commandType: 'MR_SUBMIT', idempotencyKey: dto.idempotencyKey, payload: { id, ...dto }, permission: PermissionKey.INVENTORY_MATERIALS_REQUEST, features: FEATURES },
      async (tx, commandId) => {
        const { r, lines } = await this.lockRequest(tx, workspaceId, id);
        if (r.requester_id !== actorId) throw new InventoryError(403, 'LOCATION_ACCESS_DENIED', 'Only the requester can submit this request.');
        if (r.status !== 'DRAFT') throw new InventoryError(409, 'INVALID_TRANSFER_STATE', `This request is already ${r.status.toLowerCase().replace('_', ' ')}.`);
        const policy = await this.policy(tx, workspaceId);
        let approval: { id: string; status: string } | null = null;
        if (policy.approvalPolicy === 'ALWAYS') {
          if (!this.approvals) throw new InventoryError(409, 'FEATURE_NOT_AVAILABLE', 'Approvals are unavailable right now. Nothing was submitted.');
          const created = await this.approvals.submit(
            actorId,
            {
              workspaceId,
              checkpoint: 'STATUS',
              checkpointKey: `material_request:${id}`,
              module: 'INVENTORY',
              entityType: MATERIAL_ENTITY,
              entityId: id,
              projectId: r.project_id,
              title: `Material request ${r.reference}`,
              remarks: `${lines.length} item line(s); revision ${r.revision}`,
              // One approval per revision: a revised request can never reuse an older decision.
              idempotencyKey: `material_request:${id}:r${r.revision}`,
            },
            tx,
          );
          approval = created ? { id: created.id, status: created.status } : null;
        }
        await tx.$executeRaw`UPDATE "material_requests" SET "status" = 'PENDING_APPROVAL', "approval_state" = ${approval ? 'PENDING' : 'NOT_REQUIRED'},
          "approval_request_id" = ${approval?.id ?? null}, "submitted_at" = (now() AT TIME ZONE 'UTC'), "version" = "version" + 1, "updated_at" = (now() AT TIME ZONE 'UTC')
          WHERE "id" = ${id}`;
        await this.event(tx, { workspaceId, requestId: id, kind: 'SUBMITTED', taskId: r.task_id, projectId: r.project_id, actorId });
        if (!approval) {
          // No approval needed: the submitted revision takes effect in this transaction.
          await this.approveTx(tx, workspaceId, id, actorId, commandId, policy);
        }
        approvalToApply = approval;
        return { resultType: 'MATERIAL_REQUEST', resultId: id };
      },
    );
    const pending = approvalToApply as { id: string; status: string } | null;
    if (pending && this.approvals) {
      await this.approvals.applyQueued(pending.id).catch((e) => this.logger.warn(`approval ${pending.id} activation deferred: ${e?.message}`));
      const live = await this.prisma.approvalRequest.findUnique({ where: { id: pending.id }, select: { status: true } });
      if (live?.status === 'APPROVED') await this.applyApproval(workspaceId, id);
    }
    return { ...(await this.get(actorId, workspaceId, out.resultId)), idempotentReplay: out.replay };
  }

  /** Marks the current revision approved and reserves per policy. Caller holds the request lock. */
  private async approveTx(tx: Tx, workspaceId: string, id: string, actorId: string, commandId: string, policy: MaterialPolicy) {
    await tx.$executeRaw`UPDATE "material_request_lines" SET "approved_quantity" = COALESCE("approved_quantity", "requested_quantity") WHERE "request_id" = ${id} AND "superseded_at" IS NULL`;
    const [r] = await tx.$queryRaw<Array<{ approval_state: string; task_id: string | null; project_id: string | null; requester_id: string }>>`
      UPDATE "material_requests" SET "status" = 'APPROVED',
        "approval_state" = CASE WHEN "approval_state" = 'NOT_REQUIRED' THEN 'NOT_REQUIRED' ELSE 'APPROVED' END,
        "approved_revision" = "revision", "approved_at" = (now() AT TIME ZONE 'UTC'), "version" = "version" + 1, "updated_at" = (now() AT TIME ZONE 'UTC')
      WHERE "id" = ${id} RETURNING "approval_state", "task_id", "project_id", "requester_id"`;
    await this.event(tx, { workspaceId, requestId: id, kind: 'APPROVED', taskId: r.task_id, projectId: r.project_id, actorId });
    if (policy.reservationPolicy === 'AUTO_ON_APPROVAL') await this.reserveOutstandingTx(tx, workspaceId, id, actorId, commandId);
  }

  // ---------------------------------------------------------------------------
  // Approval decisions
  // ---------------------------------------------------------------------------

  /**
   * Decides through the existing approval engine (`decideLinkedApproval`): self-approval, approver
   * membership and multi-level rules all stay the engine's. Partial approval lowers line quantities
   * first; they only take effect if the engine reports the request APPROVED.
   */
  async decide(actorId: string, workspaceId: string, id: string, dto: DecideMaterialRequestDto) {
    await this.authz.assertPermission(actorId, PermissionKey.INVENTORY_MATERIALS_APPROVE, { workspaceId });
    const request = await this.prisma.materialRequest.findFirst({ where: { id, workspaceId }, include: { lines: { where: { supersededAt: null } } } });
    if (!request) throw new InventoryError(404, 'TRANSACTION_NOT_FOUND', 'Material request not found.');
    if (request.status !== 'PENDING_APPROVAL' || !request.approvalRequestId) {
      throw new InventoryError(409, 'INVALID_TRANSFER_STATE', 'This request is not waiting for approval.');
    }
    const previous = new Map(request.lines.map((l) => [l.id, l.approvedQuantity]));
    if (dto.decision === 'APPROVE' && dto.lines?.length) {
      await this.prisma.$transaction(async (tx) => {
        const { r, lines } = await this.lockRequest(tx, workspaceId, id);
        if (r.status !== 'PENDING_APPROVAL') throw new InventoryError(409, 'INVALID_TRANSFER_STATE', 'This request is not waiting for approval.');
        const byId = new Map(lines.map((l) => [l.id, l]));
        for (const [i, l] of dto.lines!.entries()) {
          const line = byId.get(l.lineId);
          if (!line) throw new InventoryError(404, 'TRANSACTION_NOT_FOUND', `lines[${i}] is not part of this request.`);
          const q = parseDecimalInput(l.approvedQuantity, `lines[${i}].approvedQuantity`, { allowZero: true });
          if (q.gt(hp(line.requested_quantity))) throw new InventoryError(400, 'INVALID_QUANTITY', `lines[${i}] cannot approve more than was requested.`);
          await tx.$executeRaw`UPDATE "material_request_lines" SET "approved_quantity" = ${q.toFixed()}::numeric WHERE "id" = ${line.id}`;
        }
      });
    }
    let outcome: string;
    try {
      const res = await decideLinkedApproval(
        { prisma: this.prisma, engine: this.approvals },
        { actorId, workspaceId, approvalRequestId: request.approvalRequestId, expectedEntityType: MATERIAL_ENTITY, expectedEntityId: id, decision: dto.decision, comment: dto.comment },
      );
      outcome = res.outcome;
    } catch (err) {
      // The engine refused (not an approver, self-approval, ...): undo the proposed quantities.
      if (dto.lines?.length) {
        await this.prisma.$transaction(async (tx) => {
          for (const [lineId, q] of previous) {
            await tx.$executeRaw`UPDATE "material_request_lines" SET "approved_quantity" = ${q === null ? null : q.toString()}::numeric
              WHERE "id" = ${lineId} AND "request_id" = ${id}`;
          }
        });
      }
      throw err;
    }
    if (outcome === 'APPROVED') await this.applyApproval(workspaceId, id);
    else if (outcome === 'REJECTED') await this.applyRejection(workspaceId, id);
    return { outcome, request: await this.get(actorId, workspaceId, id) };
  }

  /**
   * Applies an APPROVED engine decision exactly once (duplicate events replay the same command).
   * Executed as the requester, whose permission is re-checked now — approval authorises the
   * proposal, it does not bypass a later revocation.
   */
  async applyApproval(workspaceId: string, id: string) {
    const req = await this.prisma.materialRequest.findFirst({ where: { id, workspaceId }, select: { approvalRequestId: true, requesterId: true, status: true } });
    if (!req?.approvalRequestId || req.status !== 'PENDING_APPROVAL') return;
    const approvalId = req.approvalRequestId;
    await this.engine.runCommand(
      {
        actorId: req.requesterId,
        workspaceId,
        commandType: 'MR_APPLY_APPROVAL',
        idempotencyKey: `apply:${approvalId}`,
        payload: { approvalRequestId: approvalId },
        permission: PermissionKey.INVENTORY_MATERIALS_REQUEST,
        features: FEATURES,
      },
      async (tx, commandId) => {
        const { r } = await this.lockRequest(tx, workspaceId, id);
        const [a] = await tx.$queryRaw<Array<{ status: string; entity_type: string; entity_id: string | null; idempotency_key: string | null }>>`
          SELECT "status", "entity_type", "entity_id", "idempotency_key" FROM "approval_requests" WHERE "id" = ${approvalId} AND "workspace_id" = ${workspaceId}`;
        const boundRevision = a?.idempotency_key === `material_request:${id}:r${r.revision}`;
        if (r.status === 'PENDING_APPROVAL' && r.approval_request_id === approvalId && a?.status === 'APPROVED' && a.entity_type === MATERIAL_ENTITY && a.entity_id === id && boundRevision) {
          await this.approveTx(tx, workspaceId, id, req.requesterId, commandId, await this.policy(tx, workspaceId));
        }
        return { resultType: 'MATERIAL_REQUEST', resultId: id };
      },
    );
  }

  async applyRejection(workspaceId: string, id: string) {
    await this.prisma.$transaction(async (tx) => {
      const { r } = await this.lockRequest(tx, workspaceId, id);
      if (r.status !== 'PENDING_APPROVAL' || !r.approval_request_id) return;
      const [a] = await tx.$queryRaw<Array<{ status: string; resolved_by_id: string | null }>>`
        SELECT "status", "resolved_by_id" FROM "approval_requests" WHERE "id" = ${r.approval_request_id} AND "workspace_id" = ${workspaceId}`;
      if (a?.status !== 'REJECTED') return;
      await tx.$executeRaw`UPDATE "material_requests" SET "status" = 'REJECTED', "approval_state" = 'REJECTED', "version" = "version" + 1,
        "updated_at" = (now() AT TIME ZONE 'UTC') WHERE "id" = ${id}`;
      await this.event(tx, { workspaceId, requestId: id, kind: 'REJECTED', taskId: r.task_id, projectId: r.project_id, actorId: a.resolved_by_id });
    });
  }

  // ---------------------------------------------------------------------------
  // Reservation
  // ---------------------------------------------------------------------------

  /** Reserves what is free for every line still to be issued. Never fails for a shortage. */
  private async reserveOutstandingTx(tx: Tx, workspaceId: string, id: string, actorId: string, commandId: string) {
    const { r, lines } = await this.lockRequest(tx, workspaceId, id);
    const pending: Array<{ line: LineRow; need: Dec }> = [];
    for (const l of lines) {
      const q = lineQuantities(l);
      const existing = await this.lockLineReservation(tx, workspaceId, l.id);
      const need = q.toIssue.minus(existing?.outstanding ?? new D(0));
      if (existing && need.gt(0)) {
        // Top up by replacing the open reservation (one open reservation per line).
        await this.reservations.releaseSourcedTx(tx, workspaceId, MATERIAL_SOURCE, l.id, actorId, 'Replaced by a larger reservation');
        pending.push({ line: l, need: q.toIssue });
      } else if (!existing && need.gt(0)) pending.push({ line: l, need });
    }
    if (!pending.length) return;
    await this.engine.lockItems(tx, workspaceId, pending.map((p) => p.line.item_id), new Set());
    for (const p of pending) {
      const res = await this.reservations.createSourcedTx(tx, {
        workspaceId,
        actorId,
        commandId,
        itemId: p.line.item_id,
        variantId: p.line.variant_id,
        locationId: r.source_location_id,
        quantity: p.need,
        sourceType: MATERIAL_SOURCE,
        sourceId: p.line.id,
        purpose: `Material request ${r.reference}`,
        allowPartial: true,
      });
      await this.event(tx, {
        workspaceId,
        requestId: id,
        lineId: p.line.id,
        kind: res ? 'RESERVED' : 'AWAITING_STOCK',
        quantity: res?.quantity ?? p.need,
        reservationId: res?.id ?? null,
        taskId: r.task_id,
        projectId: r.project_id,
        actorId,
      });
    }
  }

  async reserve(actorId: string, workspaceId: string, id: string, dto: SimpleMaterialCommandDto) {
    const out = await this.engine.runCommand(
      { actorId, workspaceId, commandType: 'MR_RESERVE', idempotencyKey: dto.idempotencyKey, payload: { id, ...dto }, permission: PermissionKey.INVENTORY_MATERIALS_ISSUE, features: FEATURES },
      async (tx, commandId) => {
        const { r } = await this.lockRequest(tx, workspaceId, id);
        if (r.status !== 'APPROVED') throw new InventoryError(409, 'INVALID_TRANSFER_STATE', 'Only approved requests can be reserved.');
        await this.engine.lockLocations(tx, actorId, workspaceId, [r.source_location_id], { inbound: new Set() });
        await this.reserveOutstandingTx(tx, workspaceId, id, actorId, commandId);
        return { resultType: 'MATERIAL_REQUEST', resultId: id };
      },
    );
    return { ...(await this.get(actorId, workspaceId, out.resultId)), idempotentReplay: out.replay };
  }

  // ---------------------------------------------------------------------------
  // Issue and handover
  // ---------------------------------------------------------------------------

  /**
   * Storekeeper issue. CUSTODY model: warehouse AVAILABLE → requester's custody IN_TRANSIT until the
   * requester acknowledges (never available in both places). DIRECT model: the issue is the
   * consumption. Line reservations are consumed, never deducted twice.
   */
  async issue(actorId: string, workspaceId: string, id: string, dto: MaterialLinesCommandDto) {
    const out = await this.engine.runCommand(
      { actorId, workspaceId, commandType: 'MR_ISSUE', idempotencyKey: dto.idempotencyKey, payload: { id, ...dto }, permission: PermissionKey.INVENTORY_MATERIALS_ISSUE, features: FEATURES },
      async (tx, commandId) => {
        const { r, lines } = await this.lockRequest(tx, workspaceId, id);
        if (r.status !== 'APPROVED') throw new InventoryError(409, 'INVALID_TRANSFER_STATE', 'Only approved requests can be issued.');
        const plan = this.planLines(lines, dto.lines, (l) => lineQuantities(l).toIssue, 'left to issue under the approval');
        const reservationsByLine = new Map<string, { id: string; outstanding: Dec } | null>();
        for (const p of plan) reservationsByLine.set(p.line.id, await this.lockLineReservation(tx, workspaceId, p.line.id));
        const custody = r.accounting_model === 'CUSTODY' ? await this.custodyLocation(tx, workspaceId, r.requester_id) : null;
        const items = await this.engine.lockItems(tx, workspaceId, plan.map((p) => p.line.item_id), new Set());
        await this.engine.lockLocations(tx, actorId, workspaceId, [r.source_location_id], { inbound: new Set() });
        if (custody) await this.engine.lockLocations(tx, actorId, workspaceId, [custody], { inbound: new Set([custody]), skipAccess: true, allowCustody: true });
        const movements: MovementSpec[] = [];
        for (const p of plan) {
          const res = reservationsByLine.get(p.line.id);
          const consume = res ? (p.qty.gt(res.outstanding) ? res.outstanding : p.qty) : new D(0);
          const k = { itemId: p.line.item_id, variantId: p.line.variant_id, ownershipType: 'COMPANY' as const };
          movements.push({
            key: { ...k, locationId: r.source_location_id, stockState: 'AVAILABLE' },
            movementType: custody ? 'MATERIAL_ISSUE_OUT' : 'MATERIAL_CONSUMED',
            quantity: p.qty.neg(),
            cost: custody ? { kind: 'INTERNAL' } : { kind: 'OUT_AVERAGE' },
            ...(res && consume.gt(0) ? { reservationConsumption: { reservationId: res.id, quantity: consume } } : {}),
          });
          if (custody) movements.push({ key: { ...k, locationId: custody, stockState: 'IN_TRANSIT' }, movementType: 'MATERIAL_HANDOVER_PENDING', quantity: p.qty, cost: { kind: 'INTERNAL' } });
        }
        const posted = await this.engine.post(tx, actorId, workspaceId, commandId, {
          transactionType: custody ? 'MATERIAL_ISSUE' : 'MATERIAL_CONSUMPTION',
          movements,
          reasonCode: custody ? 'ISSUE_TO_CUSTODY' : 'DIRECT_CONSUMPTION',
          externalReference: r.reference,
          notes: dto.notes,
        }, items);
        for (const p of plan) {
          const res = reservationsByLine.get(p.line.id);
          if (res) {
            const consume = p.qty.gt(res.outstanding) ? res.outstanding : p.qty;
            const left = res.outstanding.minus(consume);
            await tx.$executeRaw`UPDATE "inventory_reservations" SET "fulfilled_quantity" = "fulfilled_quantity" + ${consume.toFixed()}::numeric,
              "status" = ${left.isZero() ? 'FULFILLED' : 'PARTIALLY_FULFILLED'},
              "closed_at" = CASE WHEN ${left.isZero()} THEN (now() AT TIME ZONE 'UTC') ELSE NULL END, "version" = "version" + 1, "updated_at" = (now() AT TIME ZONE 'UTC')
              WHERE "id" = ${res.id}`;
          }
          if (custody) {
            await tx.$executeRaw`UPDATE "material_request_lines" SET "issued_quantity" = "issued_quantity" + ${p.qty.toFixed()}::numeric WHERE "id" = ${p.line.id}`;
          } else {
            await tx.$executeRaw`UPDATE "material_request_lines" SET "issued_quantity" = "issued_quantity" + ${p.qty.toFixed()}::numeric,
              "acknowledged_quantity" = "acknowledged_quantity" + ${p.qty.toFixed()}::numeric, "consumed_quantity" = "consumed_quantity" + ${p.qty.toFixed()}::numeric
              WHERE "id" = ${p.line.id}`;
          }
          await this.event(tx, { workspaceId, requestId: id, lineId: p.line.id, kind: custody ? 'ISSUED' : 'CONSUMED', quantity: p.qty, transactionId: posted.transactionId, reservationId: res?.id ?? null, taskId: r.task_id, projectId: r.project_id, custodianId: r.requester_id, actorId });
        }
        await this.bump(tx, id);
        return { resultType: 'MATERIAL_REQUEST', resultId: id };
      },
    );
    return { ...(await this.get(actorId, workspaceId, out.resultId)), idempotentReplay: out.replay };
  }

  /** The custodian confirms physical receipt: custody IN_TRANSIT → custody AVAILABLE (no warehouse change). */
  async acknowledge(actorId: string, workspaceId: string, id: string, dto: MaterialLinesCommandDto) {
    return this.custodyLeg(actorId, workspaceId, id, dto, 'ACKNOWLEDGE');
  }

  /** The custodian refuses the handover (missing, damaged, wrong item): stock goes back to the source warehouse. */
  async rejectHandover(actorId: string, workspaceId: string, id: string, dto: MaterialLinesCommandDto) {
    if (!dto.notes?.trim()) throw new InventoryError(400, 'INVALID_QUANTITY', 'Explain why the handover is refused.');
    return this.custodyLeg(actorId, workspaceId, id, dto, 'REJECT');
  }

  private async custodyLeg(actorId: string, workspaceId: string, id: string, dto: MaterialLinesCommandDto, leg: 'ACKNOWLEDGE' | 'REJECT') {
    const out = await this.engine.runCommand(
      { actorId, workspaceId, commandType: `MR_HANDOVER_${leg}`, idempotencyKey: dto.idempotencyKey, payload: { id, ...dto }, permission: PermissionKey.INVENTORY_MATERIALS_USE, features: FEATURES },
      async (tx, commandId) => {
        const { r, lines } = await this.lockRequest(tx, workspaceId, id);
        if (r.requester_id !== actorId) throw new InventoryError(403, 'LOCATION_ACCESS_DENIED', 'Only the person receiving the materials can confirm the handover.');
        if (r.accounting_model !== 'CUSTODY') throw new InventoryError(409, 'INVALID_TRANSFER_STATE', 'This request does not use custody handover.');
        const plan = this.planLines(lines, dto.lines, (l) => lineQuantities(l).pendingHandover, 'awaiting handover');
        const custody = await this.custodyLocation(tx, workspaceId, r.requester_id);
        const items = await this.engine.lockItems(tx, workspaceId, plan.map((p) => p.line.item_id), new Set());
        await this.engine.lockLocations(tx, actorId, workspaceId, [custody], { inbound: new Set(), skipAccess: true, allowCustody: true });
        if (leg === 'REJECT') await this.engine.lockLocations(tx, actorId, workspaceId, [r.source_location_id], { inbound: new Set([r.source_location_id]), skipAccess: true });
        const movements: MovementSpec[] = [];
        for (const p of plan) {
          const k = { itemId: p.line.item_id, variantId: p.line.variant_id, ownershipType: 'COMPANY' as const };
          movements.push({ key: { ...k, locationId: custody, stockState: 'IN_TRANSIT' }, movementType: 'MATERIAL_HANDOVER_OUT', quantity: p.qty.neg(), cost: { kind: 'INTERNAL' } });
          movements.push(
            leg === 'ACKNOWLEDGE'
              ? { key: { ...k, locationId: custody, stockState: 'AVAILABLE' }, movementType: 'MATERIAL_CUSTODY_IN', quantity: p.qty, cost: { kind: 'INTERNAL' } }
              : { key: { ...k, locationId: r.source_location_id, stockState: 'AVAILABLE' }, movementType: 'MATERIAL_HANDOVER_REFUSED', quantity: p.qty, cost: { kind: 'INTERNAL' } },
          );
        }
        const posted = await this.engine.post(tx, actorId, workspaceId, commandId, {
          transactionType: leg === 'ACKNOWLEDGE' ? 'MATERIAL_HANDOVER' : 'MATERIAL_RETURN',
          movements,
          reasonCode: leg === 'ACKNOWLEDGE' ? 'HANDOVER_ACKNOWLEDGED' : 'HANDOVER_REFUSED',
          externalReference: r.reference,
          notes: dto.notes,
        }, items);
        for (const p of plan) {
          if (leg === 'ACKNOWLEDGE') {
            await tx.$executeRaw`UPDATE "material_request_lines" SET "acknowledged_quantity" = "acknowledged_quantity" + ${p.qty.toFixed()}::numeric WHERE "id" = ${p.line.id}`;
          } else {
            await tx.$executeRaw`UPDATE "material_request_lines" SET "handover_rejected_quantity" = "handover_rejected_quantity" + ${p.qty.toFixed()}::numeric WHERE "id" = ${p.line.id}`;
          }
          await this.event(tx, { workspaceId, requestId: id, lineId: p.line.id, kind: leg === 'ACKNOWLEDGE' ? 'ACKNOWLEDGED' : 'HANDOVER_REJECTED', quantity: p.qty, transactionId: posted.transactionId, taskId: r.task_id, projectId: r.project_id, custodianId: r.requester_id, actorId, notes: dto.notes ?? null });
        }
        await this.bump(tx, id);
        return { resultType: 'MATERIAL_REQUEST', resultId: id };
      },
    );
    return { ...(await this.get(actorId, workspaceId, out.resultId)), idempotentReplay: out.replay };
  }

  // ---------------------------------------------------------------------------
  // Consumption, wastage, returns
  // ---------------------------------------------------------------------------

  /** Records useful consumption or wastage out of custody at the weighted-average cost of the ledger. */
  async consume(actorId: string, workspaceId: string, id: string, dto: ConsumeMaterialDto) {
    const out = await this.engine.runCommand(
      { actorId, workspaceId, commandType: 'MR_CONSUME', idempotencyKey: dto.idempotencyKey, payload: { id, ...dto }, permission: PermissionKey.INVENTORY_MATERIALS_USE, features: FEATURES },
      async (tx, commandId) => {
        const { r, lines } = await this.lockRequest(tx, workspaceId, id);
        if (r.requester_id !== actorId && !(await this.can(actorId, workspaceId, PermissionKey.INVENTORY_MATERIALS_RECONCILE))) {
          throw new InventoryError(403, 'LOCATION_ACCESS_DENIED', 'Only the custodian or a supervisor can record usage.');
        }
        if (r.accounting_model !== 'CUSTODY') throw new InventoryError(409, 'INVALID_TRANSFER_STATE', 'Under direct consumption the issue already recorded the usage.');
        const line = lines.find((l) => l.id === dto.lineId);
        if (!line) throw new InventoryError(404, 'TRANSACTION_NOT_FOUND', 'Line not found on this request.');
        const qty = parseDecimalInput(dto.quantity, 'quantity');
        const inCustody = lineQuantities(line).inCustody;
        if (qty.gt(inCustody)) {
          throw new InventoryError(409, 'INSUFFICIENT_AVAILABLE_STOCK', `Only ${inCustody.toFixed()} of this material is in custody on this request. Request more instead.`, { inCustody: inCustody.toFixed(), requested: qty.toFixed() });
        }
        const custody = await this.custodyLocation(tx, workspaceId, r.requester_id);
        const items = await this.engine.lockItems(tx, workspaceId, [line.item_id], new Set());
        await this.engine.lockLocations(tx, actorId, workspaceId, [custody], { inbound: new Set(), skipAccess: true, allowCustody: true });
        const posted = await this.engine.post(tx, actorId, workspaceId, commandId, {
          transactionType: 'MATERIAL_CONSUMPTION',
          movements: [{
            key: { itemId: line.item_id, variantId: line.variant_id, ownershipType: 'COMPANY', locationId: custody, stockState: 'AVAILABLE' },
            movementType: dto.kind === 'USED' ? 'MATERIAL_CONSUMED' : 'MATERIAL_WASTED',
            quantity: qty.neg(),
            cost: { kind: 'OUT_AVERAGE' },
          }],
          reasonCode: dto.kind === 'USED' ? 'TASK_CONSUMPTION' : 'WASTAGE',
          externalReference: r.reference,
          notes: dto.notes,
        }, items);
        if (dto.kind === 'USED') {
          await tx.$executeRaw`UPDATE "material_request_lines" SET "consumed_quantity" = "consumed_quantity" + ${qty.toFixed()}::numeric WHERE "id" = ${line.id}`;
        } else {
          await tx.$executeRaw`UPDATE "material_request_lines" SET "wasted_quantity" = "wasted_quantity" + ${qty.toFixed()}::numeric WHERE "id" = ${line.id}`;
        }
        await this.event(tx, { workspaceId, requestId: id, lineId: line.id, kind: dto.kind === 'USED' ? 'CONSUMED' : 'WASTED', quantity: qty, transactionId: posted.transactionId, taskId: r.task_id, projectId: r.project_id, custodianId: r.requester_id, actorId, notes: dto.notes ?? null });
        await this.bump(tx, id);
        return { resultType: 'MATERIAL_REQUEST', resultId: id };
      },
    );
    return { ...(await this.get(actorId, workspaceId, out.resultId)), idempotentReplay: out.replay };
  }

  /** Storekeeper receives unused custody material back. Damaged returns land in a restricted state. */
  async acceptReturn(actorId: string, workspaceId: string, id: string, dto: ReturnMaterialDto) {
    const condition = (dto.condition || 'AVAILABLE') as StockState;
    const out = await this.engine.runCommand(
      { actorId, workspaceId, commandType: 'MR_RETURN', idempotencyKey: dto.idempotencyKey, payload: { id, ...dto }, permission: PermissionKey.INVENTORY_MATERIALS_RETURN_ACCEPT, features: FEATURES },
      async (tx, commandId) => {
        const { r, lines } = await this.lockRequest(tx, workspaceId, id);
        if (r.accounting_model !== 'CUSTODY') throw new InventoryError(409, 'INVALID_TRANSFER_STATE', 'Returns of directly consumed materials are not supported.');
        const plan = this.planLines(lines, dto.lines, (l) => lineQuantities(l).inCustody, 'in custody');
        const custody = await this.custodyLocation(tx, workspaceId, r.requester_id);
        const items = await this.engine.lockItems(tx, workspaceId, plan.map((p) => p.line.item_id), new Set());
        await this.engine.lockLocations(tx, actorId, workspaceId, [r.source_location_id], { inbound: new Set([r.source_location_id]) });
        await this.engine.lockLocations(tx, actorId, workspaceId, [custody], { inbound: new Set(), skipAccess: true, allowCustody: true });
        const movements: MovementSpec[] = [];
        for (const p of plan) {
          const k = { itemId: p.line.item_id, variantId: p.line.variant_id, ownershipType: 'COMPANY' as const };
          movements.push({ key: { ...k, locationId: custody, stockState: 'AVAILABLE' }, movementType: 'MATERIAL_RETURN_OUT', quantity: p.qty.neg(), cost: { kind: 'INTERNAL' } });
          movements.push({ key: { ...k, locationId: r.source_location_id, stockState: condition }, movementType: 'MATERIAL_RETURN_IN', quantity: p.qty, cost: { kind: 'INTERNAL' } });
        }
        const posted = await this.engine.post(tx, actorId, workspaceId, commandId, {
          transactionType: 'MATERIAL_RETURN',
          movements,
          reasonCode: `RETURN_${condition}`,
          externalReference: r.reference,
          notes: dto.notes,
        }, items);
        for (const p of plan) {
          await tx.$executeRaw`UPDATE "material_request_lines" SET "returned_quantity" = "returned_quantity" + ${p.qty.toFixed()}::numeric WHERE "id" = ${p.line.id}`;
          await this.event(tx, { workspaceId, requestId: id, lineId: p.line.id, kind: 'RETURNED', quantity: p.qty, transactionId: posted.transactionId, taskId: r.task_id, projectId: r.project_id, custodianId: r.requester_id, actorId, notes: dto.notes ?? null });
        }
        await this.bump(tx, id);
        return { resultType: 'MATERIAL_REQUEST', resultId: id };
      },
    );
    return { ...(await this.get(actorId, workspaceId, out.resultId)), idempotentReplay: out.replay };
  }

  // ---------------------------------------------------------------------------
  // Cancel and close
  // ---------------------------------------------------------------------------

  /**
   * Before any issue: cancels the request (pending approval withdrawn, reservations released).
   * After issue: cancels only the quantity never issued; issued material still has to be reconciled.
   */
  async cancel(actorId: string, workspaceId: string, id: string, dto: SimpleMaterialCommandDto) {
    let cancelApproval: string | null = null;
    const out = await this.engine.runCommand(
      { actorId, workspaceId, commandType: 'MR_CANCEL', idempotencyKey: dto.idempotencyKey, payload: { id, ...dto }, permission: PermissionKey.INVENTORY_MATERIALS_REQUEST, features: [STOCK_FEATURE] },
      async (tx) => {
        const { r, lines } = await this.lockRequest(tx, workspaceId, id);
        if (r.requester_id !== actorId && !(await this.can(actorId, workspaceId, PermissionKey.INVENTORY_MATERIALS_RECONCILE))) {
          throw new InventoryError(403, 'LOCATION_ACCESS_DENIED', 'Only the requester or a supervisor can cancel this request.');
        }
        if (['CANCELLED', 'CLOSED', 'REJECTED'].includes(r.status)) throw new InventoryError(409, 'INVALID_TRANSFER_STATE', `This request is already ${r.status.toLowerCase()}.`);
        for (const l of lines) await this.reservations.releaseSourcedTx(tx, workspaceId, MATERIAL_SOURCE, l.id, actorId, 'Request cancelled');
        const anyIssued = lines.some((l) => hp(l.issued_quantity).gt(0));
        await tx.$executeRaw`UPDATE "material_request_lines" SET "cancelled_quantity" = GREATEST(COALESCE("approved_quantity", 0) - "issued_quantity", 0)
          WHERE "request_id" = ${id} AND "approved_quantity" IS NOT NULL AND "superseded_at" IS NULL`;
        if (!anyIssued) {
          if (r.status === 'PENDING_APPROVAL' && r.approval_request_id) cancelApproval = r.approval_request_id;
          await tx.$executeRaw`UPDATE "material_requests" SET "status" = 'CANCELLED', "closed_at" = (now() AT TIME ZONE 'UTC'), "version" = "version" + 1,
            "updated_at" = (now() AT TIME ZONE 'UTC') WHERE "id" = ${id}`;
        } else {
          await this.bump(tx, id);
        }
        await this.event(tx, { workspaceId, requestId: id, kind: 'CANCELLED', taskId: r.task_id, projectId: r.project_id, actorId, notes: dto.notes ?? null });
        await this.closeIfDoneTx(tx, workspaceId, id, actorId);
        return { resultType: 'MATERIAL_REQUEST', resultId: id };
      },
    );
    if (cancelApproval && this.approvals) {
      await this.approvals.cancel(actorId, cancelApproval, 'Material request cancelled').catch((e) => this.logger.warn(`approval ${cancelApproval} not cancelled: ${e?.message}`));
    }
    return { ...(await this.get(actorId, workspaceId, out.resultId)), idempotentReplay: out.replay };
  }

  /** Closes an approved request once nothing is left to issue and nothing is unreconciled. */
  private async closeIfDoneTx(tx: Tx, workspaceId: string, id: string, actorId: string) {
    const { r, lines } = await this.lockRequest(tx, workspaceId, id);
    if (r.status !== 'APPROVED') return;
    const done = lines.every((l) => {
      const q = lineQuantities(l);
      return q.toIssue.lte(0) && q.unreconciled.isZero();
    });
    if (!done) return;
    await tx.$executeRaw`UPDATE "material_requests" SET "status" = 'CLOSED', "closed_at" = (now() AT TIME ZONE 'UTC'), "updated_at" = (now() AT TIME ZONE 'UTC')
      WHERE "id" = ${id}`;
    await this.event(tx, { workspaceId, requestId: id, kind: 'CLOSED', taskId: r.task_id, projectId: r.project_id, actorId });
  }

  private async bump(tx: Tx, id: string) {
    await tx.$executeRaw`UPDATE "material_requests" SET "version" = "version" + 1, "updated_at" = (now() AT TIME ZONE 'UTC') WHERE "id" = ${id}`;
  }

  private planLines(lines: LineRow[], input: Array<{ lineId: string; quantity: string }> | undefined, cap: (l: LineRow) => Dec, label: string) {
    const plan: Array<{ line: LineRow; qty: Dec }> = [];
    if (input && input.length) {
      const byId = new Map(lines.map((l) => [l.id, l]));
      const seen = new Set<string>();
      for (const [i, x] of input.entries()) {
        const line = byId.get(x.lineId);
        if (!line) throw new InventoryError(404, 'TRANSACTION_NOT_FOUND', `lines[${i}] is not part of this request.`);
        if (seen.has(x.lineId)) throw new InventoryError(400, 'INVALID_QUANTITY', 'Each line can appear once.');
        seen.add(x.lineId);
        const qty = parseDecimalInput(x.quantity, `lines[${i}].quantity`);
        const c = cap(line);
        if (qty.gt(c)) {
          throw new InventoryError(409, 'INSUFFICIENT_AVAILABLE_STOCK', `Line ${line.line_no} has only ${c.toFixed()} ${label}.`, { lineId: line.id, available: c.toFixed(), requested: qty.toFixed() });
        }
        plan.push({ line, qty });
      }
    } else {
      for (const l of lines) {
        const c = cap(l);
        if (c.gt(0)) plan.push({ line: l, qty: c });
      }
    }
    if (!plan.length) throw new InventoryError(409, 'INVALID_TRANSFER_STATE', `Nothing is ${label} on this request.`);
    return plan;
  }

  // ---------------------------------------------------------------------------
  // Reads
  // ---------------------------------------------------------------------------

  private async readScope(actorId: string, workspaceId: string) {
    await this.config.assertFeatureActive(workspaceId, 'inventory');
    await this.config.assertFeatureActive(workspaceId, 'inventory', TASK_MATERIALS_FEATURE);
    const [readAll, costs, mine] = await Promise.all([
      Promise.all([
        this.can(actorId, workspaceId, PermissionKey.INVENTORY_MATERIALS_RECONCILE),
        this.can(actorId, workspaceId, PermissionKey.INVENTORY_MATERIALS_ISSUE),
        this.can(actorId, workspaceId, PermissionKey.INVENTORY_MATERIALS_APPROVE),
        this.can(actorId, workspaceId, PermissionKey.INVENTORY_MATERIALS_RETURN_ACCEPT),
      ]).then((x) => x.some(Boolean)),
      this.can(actorId, workspaceId, PermissionKey.INVENTORY_COSTS_READ),
      this.can(actorId, workspaceId, PermissionKey.INVENTORY_MATERIALS_READ),
    ]);
    return { readAll, costs, mine };
  }

  async get(actorId: string, workspaceId: string, id: string) {
    const scope = await this.readScope(actorId, workspaceId);
    const r = await this.prisma.materialRequest.findFirst({ where: { id, workspaceId }, include: { lines: { where: { supersededAt: null }, orderBy: { lineNo: 'asc' } } } });
    if (!r || (!scope.readAll && r.requesterId !== actorId)) throw new InventoryError(404, 'TRANSACTION_NOT_FOUND', 'Material request not found.');
    const itemRows = await this.prisma.inventoryItem.findMany({
      where: { workspaceId, id: { in: r.lines.map((l) => l.itemId) } },
      select: { id: true, name: true, itemCode: true, baseUom: { select: { code: true } } },
    });
    const items = new Map(itemRows.map((i) => [i.id, i]));
    const reservations = await this.prisma.$queryRaw<Array<{ source_id: string; id: string; reference: string; status: string; outstanding: Prisma.Decimal }>>`
      SELECT "source_id", "id", "reference", "status", ("quantity" - "fulfilled_quantity" - "released_quantity") AS outstanding
      FROM "inventory_reservations" WHERE "workspace_id" = ${workspaceId} AND "source_type" = ${MATERIAL_SOURCE}
        AND "source_id" IN (${Prisma.join(r.lines.length ? r.lines.map((l) => l.id) : [''])}) AND "status" IN ('ACTIVE', 'PARTIALLY_FULFILLED')`;
    const resByLine = new Map(reservations.map((x) => [x.source_id, x]));
    const costs = scope.costs ? await this.costByLine(workspaceId, r.id) : null;
    const events = await this.prisma.materialEvent.findMany({ where: { workspaceId, requestId: r.id }, orderBy: { createdAt: 'asc' }, take: 200 });
    const lines = r.lines.map((l) => {
      const q = lineQuantities({
        id: l.id, line_no: l.lineNo, item_id: l.itemId, variant_id: l.variantId, requested_quantity: l.requestedQuantity, approved_quantity: l.approvedQuantity,
        cancelled_quantity: l.cancelledQuantity, issued_quantity: l.issuedQuantity, acknowledged_quantity: l.acknowledgedQuantity,
        handover_rejected_quantity: l.handoverRejectedQuantity, consumed_quantity: l.consumedQuantity, wasted_quantity: l.wastedQuantity, returned_quantity: l.returnedQuantity,
      });
      const res = resByLine.get(l.id);
      const item = items.get(l.itemId);
      return {
        id: l.id,
        lineNo: l.lineNo,
        item: { id: l.itemId, name: item?.name, itemCode: item?.itemCode, baseUom: item?.baseUom.code },
        variantId: l.variantId,
        requested: decStr(l.requestedQuantity),
        approved: l.approvedQuantity === null ? null : decStr(l.approvedQuantity),
        reserved: res ? decStr(res.outstanding) : '0',
        reservation: res ? { id: res.id, reference: res.reference, status: res.status } : null,
        issued: q.issued.toFixed(),
        pendingHandover: q.pendingHandover.toFixed(),
        acknowledged: q.acknowledged.toFixed(),
        handoverRejected: q.handoverRejected.toFixed(),
        consumed: q.consumed.toFixed(),
        wasted: q.wasted.toFixed(),
        returned: q.returned.toFixed(),
        inCustody: q.inCustody.toFixed(),
        cancelled: q.cancelled.toFixed(),
        outstandingToIssue: r.status === 'APPROVED' ? q.toIssue.toFixed() : '0',
        unreconciled: q.unreconciled.toFixed(),
        ...(costs ? { consumedCost: costs.get(`${l.id}|CONSUMED`)?.toFixed() ?? '0', wastedCost: costs.get(`${l.id}|WASTED`)?.toFixed() ?? '0' } : {}),
        notes: l.notes,
      };
    });
    return {
      id: r.id,
      reference: r.reference,
      status: r.status,
      approvalState: r.approvalState,
      approvalRequestId: r.approvalRequestId,
      revision: r.revision,
      approvedRevision: r.approvedRevision,
      accountingModel: r.accountingModel,
      requesterId: r.requesterId,
      taskId: r.taskId,
      projectId: r.projectId,
      sourceLocationId: r.sourceLocationId,
      reason: r.reason,
      priority: r.priority,
      requiredDate: r.requiredDate,
      notes: r.notes,
      version: r.version,
      createdAt: r.createdAt,
      submittedAt: r.submittedAt,
      approvedAt: r.approvedAt,
      closedAt: r.closedAt,
      reconciliation: this.reconciliationState(r.status, lines),
      lines,
      events: events.map((e) => ({ id: e.id, kind: e.kind, lineId: e.lineId, quantity: e.quantity === null ? null : decStr(e.quantity), inventoryTransactionId: e.inventoryTransactionId, actorId: e.actorId, notes: e.notes, createdAt: e.createdAt })),
    };
  }

  private reconciliationState(status: string, lines: Array<{ issued: string; pendingHandover: string; inCustody: string; unreconciled: string }>) {
    const issued = lines.some((l) => hp(l.issued).gt(0));
    if (!issued) return status === 'APPROVED' ? 'AWAITING_MATERIALS' : 'NOT_REQUIRED';
    if (lines.some((l) => hp(l.pendingHandover).gt(0))) return 'AWAITING_HANDOVER';
    if (lines.some((l) => hp(l.inCustody).gt(0))) return 'CONSUMPTION_PENDING';
    return 'RECONCILED';
  }

  /** Cost of consumption/wastage per line, read from the canonical ledger (never recomputed). */
  private async costByLine(workspaceId: string, requestId: string): Promise<Map<string, Dec>> {
    const rows = await this.prisma.$queryRaw<Array<{ line_id: string; kind: string; value: Prisma.Decimal | null }>>`
      SELECT e."line_id", e."kind", SUM(-m."extended_cost") AS value
      FROM "material_events" e
      JOIN "inventory_movements" m ON m."transaction_id" = e."inventory_transaction_id" AND m."quantity" < 0
        AND m."item_id" = (SELECT l."item_id" FROM "material_request_lines" l WHERE l."id" = e."line_id")
      WHERE e."workspace_id" = ${workspaceId} AND e."request_id" = ${requestId} AND e."kind" IN ('CONSUMED', 'WASTED')
      GROUP BY e."line_id", e."kind"`;
    return new Map(rows.map((x) => [`${x.line_id}|${x.kind}`, hp(x.value)]));
  }

  async list(actorId: string, workspaceId: string, q: MaterialRequestQueryDto) {
    const scope = await this.readScope(actorId, workspaceId);
    if (!scope.readAll && !scope.mine) throw new InventoryError(403, 'LOCATION_ACCESS_DENIED', 'You cannot view material requests.');
    const onlyMine = !scope.readAll || q.mine === 'true';
    const rows = await this.prisma.materialRequest.findMany({
      where: { workspaceId, ...(q.taskId ? { taskId: q.taskId } : {}), ...(q.status ? { status: q.status } : {}), ...(onlyMine ? { requesterId: actorId } : {}) },
      orderBy: { createdAt: 'desc' },
      take: 200,
      include: { lines: { where: { supersededAt: null } } },
    });
    return {
      items: rows.map((r) => {
        const qs = r.lines.map((l) => lineQuantities({
          id: l.id, line_no: l.lineNo, item_id: l.itemId, variant_id: l.variantId, requested_quantity: l.requestedQuantity, approved_quantity: l.approvedQuantity,
          cancelled_quantity: l.cancelledQuantity, issued_quantity: l.issuedQuantity, acknowledged_quantity: l.acknowledgedQuantity,
          handover_rejected_quantity: l.handoverRejectedQuantity, consumed_quantity: l.consumedQuantity, wasted_quantity: l.wastedQuantity, returned_quantity: l.returnedQuantity,
        }));
        return {
          id: r.id,
          reference: r.reference,
          status: r.status,
          approvalState: r.approvalState,
          requesterId: r.requesterId,
          taskId: r.taskId,
          projectId: r.projectId,
          priority: r.priority,
          requiredDate: r.requiredDate,
          sourceLocationId: r.sourceLocationId,
          lineCount: r.lines.length,
          linesAwaitingIssue: r.status === 'APPROVED' ? qs.filter((x) => x.toIssue.gt(0)).length : 0,
          linesUnreconciled: qs.filter((x) => x.unreconciled.gt(0)).length,
          createdAt: r.createdAt,
        };
      }),
    };
  }

  /** Task material summary and reconciliation (Master Prompt 03, sections 8.4 and 18). */
  async taskSummary(actorId: string, workspaceId: string, taskId: string) {
    const scope = await this.readScope(actorId, workspaceId);
    const task = await this.prisma.task.findFirst({ where: { id: taskId, workspaceId, deletedAt: null }, select: { id: true, createdBy: true } });
    if (!task) throw new InventoryError(404, 'TRANSACTION_NOT_FOUND', 'Task not found.');
    if (!scope.readAll) {
      const assigned = await this.prisma.taskAssignment.findFirst({ where: { taskId, userId: actorId }, select: { id: true } });
      if (task.createdBy !== actorId && !assigned) throw new InventoryError(404, 'TRANSACTION_NOT_FOUND', 'Task not found.');
    }
    const requests = await this.prisma.materialRequest.findMany({ where: { workspaceId, taskId }, select: { id: true } });
    const details = [];
    for (const r of requests) details.push(await this.get(actorId, workspaceId, r.id).catch(() => null));
    const visible = details.filter(Boolean) as Awaited<ReturnType<MaterialRequestsService['get']>>[];
    const policy = await this.policy(this.prisma, workspaceId);
    const unreconciled = visible.filter((d) => !['CANCELLED', 'REJECTED'].includes(d.status)).some((d) => d.lines.some((l) => hp(l.unreconciled).gt(0)));
    return {
      taskId,
      completionPolicy: policy.completionPolicy,
      reconciliation: visible.length === 0 ? 'NOT_REQUIRED' : unreconciled ? 'OUTSTANDING' : 'RECONCILED',
      quantitiesAre: 'Base units per request line. Requested/approved are planning; reserved is a commitment; issued, consumed, wasted and returned are cumulative movements; in custody and pending handover are current physical positions.',
      requests: visible,
    };
  }

  completionBlocker(db: Tx | PrismaService, workspaceId: string, taskId: string) {
    return materialCompletionBlocker(db, workspaceId, taskId);
  }

  /** Custody positions of one member across requests. */
  async myCustody(actorId: string, workspaceId: string) {
    await this.readScope(actorId, workspaceId);
    const rows = await this.prisma.$queryRaw<Array<Record<string, any>>>`
      SELECT r."id" AS request_id, r."reference", r."task_id", l."id" AS line_id, i."name" AS item_name, bu."code" AS base_uom,
        (l."issued_quantity" - l."acknowledged_quantity" - l."handover_rejected_quantity") AS pending_handover,
        (l."acknowledged_quantity" - l."consumed_quantity" - l."wasted_quantity" - l."returned_quantity") AS in_custody
      FROM "material_requests" r JOIN "material_request_lines" l ON l."request_id" = r."id"
      JOIN "inventory_items" i ON i."id" = l."item_id" JOIN "inventory_uoms" bu ON bu."id" = i."base_uom_id"
      WHERE r."workspace_id" = ${workspaceId} AND r."requester_id" = ${actorId}
        AND l."issued_quantity" - l."handover_rejected_quantity" - l."consumed_quantity" - l."wasted_quantity" - l."returned_quantity" > 0
      ORDER BY r."created_at" DESC LIMIT 200`;
    return {
      items: rows.map((x) => ({
        requestId: x.request_id,
        reference: x.reference,
        taskId: x.task_id,
        lineId: x.line_id,
        item: { name: x.item_name, baseUom: x.base_uom },
        pendingHandover: decStr(x.pending_handover),
        inCustody: decStr(x.in_custody),
      })),
    };
  }
}
