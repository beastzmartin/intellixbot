import { Injectable, Optional } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { PrismaService } from '../../../core/database/prisma.service';
import { OutboxService } from '../../events/services/outbox.service';
import { PermissionKey } from '../../rbac/constants/permissions.constant';
import { AuthorizationService } from '../../rbac/services/authorization.service';
import { ResourceConfigService } from '../../resources/services/resource-config.service';
import { CreateRecipeDto, PublishRecipeVersionDto, RecipeQueryDto, RecipeStatusDto } from '../dto/requirements.dto';
import { D, decStr, hp } from '../stock/stock-math';
import { InventoryError } from '../stock/stock.errors';
import { StockPostingEngine, Tx } from '../stock/stock-posting.engine';
import { TASK_REQUIREMENTS_FEATURE } from '../stock/stock.constants';
import { averageUnitCosts, factorText, PreparedKitLine, prepareKitLines } from './kit-lines';

const FEATURES = [TASK_REQUIREMENTS_FEATURE];

/**
 * Service material kits (Master Prompt 03, section 9). A kit lists the materials and tools a type of
 * work is expected to need. It never creates stock or a finished product. Content is versioned:
 * every change publishes a new immutable version (DB trigger), so tasks that copied an older
 * version keep exactly what they copied.
 */
@Injectable()
export class ServiceRecipesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authz: AuthorizationService,
    private readonly engine: StockPostingEngine,
    private readonly config: ResourceConfigService,
    @Optional() private readonly outbox?: OutboxService,
  ) {}

  private async readGate(actorId: string, workspaceId: string) {
    await this.config.assertFeatureActive(workspaceId, 'inventory');
    await this.config.assertFeatureActive(workspaceId, 'inventory', TASK_REQUIREMENTS_FEATURE);
    await this.authz.assertAnyPermission(actorId, [PermissionKey.INVENTORY_REQUIREMENTS_READ, PermissionKey.INVENTORY_RECIPES_MANAGE], { workspaceId });
    return { costs: await this.authz.can(actorId, PermissionKey.INVENTORY_COSTS_READ, { workspaceId }) };
  }

  private async writeVersion(tx: Tx, workspaceId: string, recipeId: string, version: number, actorId: string, lines: PreparedKitLine[], meta: { expectedDurationMinutes?: number; changeNote?: string }) {
    const versionId = randomUUID();
    await tx.$executeRaw`
      INSERT INTO "service_recipe_versions" ("id", "workspace_id", "recipe_id", "version", "expected_duration_minutes", "change_note", "created_by")
      VALUES (${versionId}, ${workspaceId}, ${recipeId}, ${version}, ${meta.expectedDurationMinutes ?? null}, ${meta.changeNote?.trim() || null}, ${actorId})`;
    for (const [i, l] of lines.entries()) {
      await tx.$executeRaw`
        INSERT INTO "service_recipe_lines" ("id", "workspace_id", "recipe_version_id", "line_no", "line_kind", "item_id", "variant_id", "variant_key",
          "quantity", "entered_quantity", "entered_uom_id", "conversion_factor", "is_optional", "notes")
        VALUES (${randomUUID()}, ${workspaceId}, ${versionId}, ${i + 1}, ${l.lineKind}, ${l.item.id}, ${l.variantId}, ${l.variantId ?? ''},
          ${l.base.toFixed()}::numeric, ${l.entered.quantity.toFixed()}::numeric, ${l.entered.uomId}, ${factorText(l.entered.factor)}::numeric, ${l.isOptional}, ${l.notes})`;
    }
  }

  async list(actorId: string, workspaceId: string, q: RecipeQueryDto) {
    await this.readGate(actorId, workspaceId);
    const status = q.status === 'ALL' ? undefined : q.status || 'ACTIVE';
    const rows = await this.prisma.serviceRecipe.findMany({
      where: {
        workspaceId,
        ...(status ? { status } : {}),
        ...(q.q ? { OR: [{ name: { contains: q.q, mode: 'insensitive' } }, { code: { contains: q.q, mode: 'insensitive' } }] } : {}),
      },
      orderBy: { name: 'asc' },
      take: 200,
      include: { versions: { orderBy: { version: 'desc' }, take: 1, include: { _count: { select: { lines: true } } } } },
    });
    return {
      recipes: rows.map((r) => ({
        id: r.id,
        code: r.code,
        name: r.name,
        description: r.description,
        appliesTo: r.appliesTo,
        status: r.status,
        currentVersion: r.currentVersion,
        lineCount: r.versions[0]?._count.lines ?? 0,
        expectedDurationMinutes: r.versions[0]?.expectedDurationMinutes ?? null,
        updatedAt: r.updatedAt,
      })),
    };
  }

  async get(actorId: string, workspaceId: string, id: string, version?: number) {
    const { costs } = await this.readGate(actorId, workspaceId);
    const r = await this.prisma.serviceRecipe.findFirst({ where: { id, workspaceId }, include: { versions: { orderBy: { version: 'desc' }, select: { version: true, changeNote: true, createdAt: true, createdBy: true } } } });
    if (!r) throw new InventoryError(404, 'INVALID_ITEM', 'Service kit not found.');
    const v = await this.prisma.serviceRecipeVersion.findFirst({
      where: { workspaceId, recipeId: id, version: version ?? r.currentVersion },
      include: { lines: { orderBy: { lineNo: 'asc' } } },
    });
    if (!v) throw new InventoryError(404, 'INVALID_ITEM', 'Service kit version not found.');
    const items = await this.prisma.inventoryItem.findMany({
      where: { workspaceId, id: { in: v.lines.map((l) => l.itemId) } },
      select: { id: true, name: true, itemCode: true, status: true, currency: true, baseUom: { select: { id: true, code: true } } },
    });
    const uoms = await this.prisma.unitOfMeasure.findMany({ where: { id: { in: v.lines.map((l) => l.enteredUomId) } }, select: { id: true, code: true } });
    const itemById = new Map(items.map((i) => [i.id, i]));
    const uomById = new Map(uoms.map((u) => [u.id, u.code]));
    const avg = costs ? await averageUnitCosts(this.prisma as unknown as Tx, workspaceId, v.lines.map((l) => l.itemId)) : new Map();
    let estimate = new D(0);
    let estimateComplete = true;
    const lines = v.lines.map((l) => {
      const it = itemById.get(l.itemId);
      const c = avg.get(`${l.itemId}|${l.variantKey}`);
      if (costs && l.lineKind === 'MATERIAL' && !l.isOptional) {
        if (c) estimate = estimate.plus(hp(l.quantity).times(c.unitCost));
        else estimateComplete = false;
      }
      return {
        id: l.id,
        lineNo: l.lineNo,
        lineKind: l.lineKind,
        item: it ? { id: it.id, name: it.name, itemCode: it.itemCode, status: it.status, baseUom: it.baseUom?.code ?? null } : { id: l.itemId, name: null, itemCode: null, status: null, baseUom: null },
        variantId: l.variantId,
        quantity: decStr(l.quantity),
        enteredQuantity: decStr(l.enteredQuantity),
        enteredUom: uomById.get(l.enteredUomId) ?? null,
        enteredUomId: l.enteredUomId,
        isOptional: l.isOptional,
        notes: l.notes,
        ...(costs ? { currentAverageUnitCost: c?.unitCost ?? null } : {}),
      };
    });
    return {
      id: r.id,
      code: r.code,
      name: r.name,
      description: r.description,
      appliesTo: r.appliesTo,
      status: r.status,
      currentVersion: r.currentVersion,
      version: v.version,
      expectedDurationMinutes: v.expectedDurationMinutes,
      changeNote: v.changeNote,
      versions: r.versions,
      lines,
      ...(costs ? { estimatedMaterialCost: { amount: decStr(estimate.toDecimalPlaces(6, D.ROUND_HALF_UP)), complete: estimateComplete, basis: 'CURRENT_AVERAGE_COST', currency: items[0]?.currency ?? null } } : {}),
    };
  }

  async create(actorId: string, workspaceId: string, dto: CreateRecipeDto) {
    const out = await this.engine.runCommand(
      { actorId, workspaceId, commandType: 'KIT_CREATE', idempotencyKey: dto.idempotencyKey, payload: dto, permission: PermissionKey.INVENTORY_RECIPES_MANAGE, features: FEATURES },
      async (tx) => {
        const name = dto.name.trim();
        if (!name) throw new InventoryError(400, 'INVALID_ITEM', 'Give the kit a name.');
        const lines = await prepareKitLines(this.engine, tx, workspaceId, dto.lines);
        const id = randomUUID();
        const code = await this.config.nextSequenceNumber(workspaceId, 'service_recipe', 'KIT', 4, tx);
        await tx.$executeRaw`
          INSERT INTO "service_recipes" ("id", "workspace_id", "code", "name", "description", "applies_to", "status", "current_version", "created_by")
          VALUES (${id}, ${workspaceId}, ${code}, ${name}, ${dto.description?.trim() || null}, ${dto.appliesTo?.trim() || null}, 'ACTIVE', 1, ${actorId})`;
        await this.writeVersion(tx, workspaceId, id, 1, actorId, lines, { expectedDurationMinutes: dto.expectedDurationMinutes, changeNote: 'First version' });
        return { resultType: 'SERVICE_RECIPE', resultId: id };
      },
    );
    return { ...(await this.get(actorId, workspaceId, out.resultId)), idempotentReplay: out.replay };
  }

  /** Publishes a new version. Tasks that already copied an older version are not changed. */
  async publishVersion(actorId: string, workspaceId: string, id: string, dto: PublishRecipeVersionDto) {
    const out = await this.engine.runCommand(
      { actorId, workspaceId, commandType: 'KIT_VERSION', idempotencyKey: dto.idempotencyKey, payload: { id, ...dto }, permission: PermissionKey.INVENTORY_RECIPES_MANAGE, features: FEATURES },
      async (tx) => {
        const [r] = await tx.$queryRaw<Array<{ current_version: number; status: string; name: string; description: string | null; applies_to: string | null }>>`
          SELECT "current_version", "status", "name", "description", "applies_to" FROM "service_recipes"
          WHERE "workspace_id" = ${workspaceId} AND "id" = ${id} FOR UPDATE`;
        if (!r) throw new InventoryError(404, 'INVALID_ITEM', 'Service kit not found.');
        if (r.status !== 'ACTIVE') throw new InventoryError(409, 'RECIPE_NOT_ACTIVE', 'Restore the kit before publishing a new version.');
        if (r.current_version !== dto.expectedVersion) {
          throw new InventoryError(409, 'INVENTORY_CONCURRENCY_CONFLICT', `The kit is now at version ${r.current_version}. Reload and apply your changes again.`, { currentVersion: r.current_version });
        }
        const lines = await prepareKitLines(this.engine, tx, workspaceId, dto.lines);
        const next = r.current_version + 1;
        await this.writeVersion(tx, workspaceId, id, next, actorId, lines, { expectedDurationMinutes: dto.expectedDurationMinutes, changeNote: dto.changeNote });
        const name = dto.name?.trim() || r.name;
        const description = dto.description !== undefined ? dto.description.trim() || null : r.description;
        const appliesTo = dto.appliesTo !== undefined ? dto.appliesTo.trim() || null : r.applies_to;
        await tx.$executeRaw`
          UPDATE "service_recipes" SET "current_version" = ${next}, "name" = ${name}, "description" = ${description}, "applies_to" = ${appliesTo},
            "updated_at" = (now() AT TIME ZONE 'UTC')
          WHERE "id" = ${id}`;
        await this.outbox?.recordEvent({ eventType: 'inventory.service_kit.published', workspaceId, actorId, resourceType: 'SERVICE_RECIPE', resourceId: id, data: { recipeId: id, version: next } }, tx);
        return { resultType: 'SERVICE_RECIPE', resultId: id };
      },
    );
    return { ...(await this.get(actorId, workspaceId, out.resultId)), idempotentReplay: out.replay };
  }

  async setStatus(actorId: string, workspaceId: string, id: string, dto: RecipeStatusDto) {
    const out = await this.engine.runCommand(
      { actorId, workspaceId, commandType: 'KIT_STATUS', idempotencyKey: dto.idempotencyKey, payload: { id, ...dto }, permission: PermissionKey.INVENTORY_RECIPES_MANAGE, features: FEATURES },
      async (tx) => {
        const n =
          dto.status === 'ARCHIVED'
            ? await tx.$executeRaw`UPDATE "service_recipes" SET "status" = 'ARCHIVED', "archived_at" = (now() AT TIME ZONE 'UTC'), "updated_at" = (now() AT TIME ZONE 'UTC')
                WHERE "workspace_id" = ${workspaceId} AND "id" = ${id}`
            : await tx.$executeRaw`UPDATE "service_recipes" SET "status" = 'ACTIVE', "archived_at" = NULL, "updated_at" = (now() AT TIME ZONE 'UTC')
                WHERE "workspace_id" = ${workspaceId} AND "id" = ${id}`;
        if (n === 0) throw new InventoryError(404, 'INVALID_ITEM', 'Service kit not found.');
        return { resultType: 'SERVICE_RECIPE', resultId: id };
      },
    );
    return this.get(actorId, workspaceId, out.resultId);
  }
}
