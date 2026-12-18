import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../core/database/prisma.service';
import { PermissionKey } from '../../rbac/constants/permissions.constant';
import { AuthorizationService } from '../../rbac/services/authorization.service';
import { ResourceConfigService } from '../../resources/services/resource-config.service';
import { InventoryStockReadService } from '../stock/inventory-stock-read.service';
import { StockPostingEngine } from '../stock/stock-posting.engine';
import { STOCK_FEATURE, TASK_MATERIALS_FEATURE, TRANSFERS_FEATURE } from '../stock/stock.constants';
import { ParsedScan, parseScan } from './scan-code';

export const SCAN_CONTEXTS = ['IDENTIFY', 'RECEIVE', 'ISSUE', 'COUNT', 'MATERIAL_REQUEST', 'LOCATION_SELECT'] as const;
export type ScanContext = (typeof SCAN_CONTEXTS)[number];

export type ScanStatus = 'RESOLVED' | 'AMBIGUOUS' | 'UNKNOWN' | 'INVALID' | 'EXTERNAL_URL';

export interface ScanCandidate {
  kind: 'ITEM' | 'VARIANT' | 'LOCATION' | 'MATERIAL_REQUEST' | 'TRANSFER' | 'STOCK_TRANSACTION' | 'RESERVATION';
  id: string;
  itemId?: string;
  variantId?: string | null;
  name: string;
  code: string;
  status: string;
  matchedBy: string;
  restrictions: string[];
  /** Present only for item matches, with stock permission, outside blind-count context. Decimal strings. */
  availability?: { available: string; physical: string; uom: string; locations: Array<{ locationId: string; name: string; available: string }> } | null;
  actions: string[];
}

/**
 * Master Prompt 05 — universal scanner, steps 3–5 (authorised resolution → context actions).
 *
 * Resolution never leaves the active workspace, never chooses between several matches, never
 * creates anything, and never posts stock. A label printed in another workspace resolves to
 * UNKNOWN exactly like a code that does not exist, so nothing is disclosed about other tenants.
 */
@Injectable()
export class ScanResolverService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authz: AuthorizationService,
    private readonly config: ResourceConfigService,
    private readonly engine: StockPostingEngine,
    private readonly stockRead: InventoryStockReadService,
  ) {}

  async resolve(actorId: string, workspaceId: string, codeRaw: unknown, contextRaw?: string) {
    await this.authz.assertPermission(actorId, PermissionKey.INVENTORY_READ, { workspaceId });
    await this.config.assertFeatureActive(workspaceId, 'inventory');
    const context: ScanContext = (SCAN_CONTEXTS as readonly string[]).includes(String(contextRaw)) ? (contextRaw as ScanContext) : 'IDENTIFY';
    const parsed = parseScan(codeRaw);

    if (parsed.kind === 'INVALID') return this.result('INVALID', context, [], { reason: parsed.reason });
    if (parsed.kind === 'EXTERNAL_URL') {
      // Not opened, not fetched, not looked up. The client may show the host so the person can decide.
      return this.result('EXTERNAL_URL', context, [], { host: parsed.host });
    }

    const perms = await this.permissions(actorId, workspaceId);
    const locations = await this.engine.accessibleLocationIds(actorId, workspaceId);
    let candidates: ScanCandidate[] = [];
    if (parsed.kind === 'LABEL') candidates = await this.fromLabel(workspaceId, parsed, locations);
    else if (parsed.kind === 'DOCUMENT_REFERENCE') candidates = await this.fromDocument(actorId, workspaceId, parsed.reference, perms, locations);
    else candidates = await this.fromCode(workspaceId, parsed.raw, parsed.upper, locations);

    for (const c of candidates) c.actions = this.actionsFor(c, context, perms);
    // Availability is attached only when exactly one item matched (and never in counting context).
    if (candidates.length === 1 && (candidates[0].kind === 'ITEM' || candidates[0].kind === 'VARIANT')) {
      candidates[0].availability = context === 'COUNT' || !perms.stock ? null : await this.availability(actorId, workspaceId, candidates[0]);
    }
    const status: ScanStatus = candidates.length === 0 ? 'UNKNOWN' : candidates.length === 1 ? 'RESOLVED' : 'AMBIGUOUS';
    return this.result(status, context, candidates);
  }

  private result(status: ScanStatus, context: ScanContext, candidates: ScanCandidate[], extra: Record<string, unknown> = {}) {
    return { status, context, candidates, ...extra, resolvedAt: new Date().toISOString() };
  }

  private async featureOn(workspaceId: string, feature?: string) {
    try {
      await this.config.assertFeatureActive(workspaceId, 'inventory', feature);
      return true;
    } catch {
      return false;
    }
  }

  private async permissions(actorId: string, workspaceId: string) {
    const can = (p: PermissionKey) => this.authz.can(actorId, p, { workspaceId });
    const [stockOn, transfersOn, materialsOn] = await Promise.all([
      this.featureOn(workspaceId, STOCK_FEATURE),
      this.featureOn(workspaceId, TRANSFERS_FEATURE),
      this.featureOn(workspaceId, TASK_MATERIALS_FEATURE),
    ]);
    const [stock, ledger, receive, issue, request, materialsIssue, materialsApprove, materialsReconcile, materialsReturns, locRead, transfersRecv] = await Promise.all([
      can(PermissionKey.INVENTORY_STOCK_READ),
      can(PermissionKey.INVENTORY_LEDGER_READ),
      can(PermissionKey.INVENTORY_RECEIVE),
      can(PermissionKey.INVENTORY_ISSUE),
      can(PermissionKey.INVENTORY_MATERIALS_REQUEST),
      can(PermissionKey.INVENTORY_MATERIALS_ISSUE),
      can(PermissionKey.INVENTORY_MATERIALS_APPROVE),
      can(PermissionKey.INVENTORY_MATERIALS_RECONCILE),
      can(PermissionKey.INVENTORY_MATERIALS_RETURN_ACCEPT),
      can(PermissionKey.INVENTORY_LOCATIONS_READ),
      can(PermissionKey.INVENTORY_TRANSFERS_RECEIVE),
    ]);
    return {
      stock: stockOn && stock,
      ledger: stockOn && ledger,
      receive: stockOn && receive,
      issue: stockOn && issue,
      request: materialsOn && request,
      materialsOn,
      // Same rule as MaterialRequestsService.readScope: these roles see every request; others only their own.
      materialsReadAll: materialsOn && (materialsIssue || materialsApprove || materialsReconcile || materialsReturns),
      locRead,
      transfers: transfersOn && stock,
      transfersReceive: transfersOn && transfersRecv,
    };
  }

  private actionsFor(c: ScanCandidate, context: ScanContext, p: Awaited<ReturnType<ScanResolverService['permissions']>>): string[] {
    const archived = c.restrictions.includes('ARCHIVED');
    const a: string[] = [];
    switch (c.kind) {
      case 'ITEM':
      case 'VARIANT':
        a.push('OPEN_ITEM');
        if (archived) break;
        if (p.stock) a.push('VIEW_STOCK');
        if (context === 'COUNT') break; // count observations are handled by the count workflow, not here
        if (p.receive && (context === 'IDENTIFY' || context === 'RECEIVE')) a.push('ADD_TO_RECEIPT');
        if (p.issue && (context === 'IDENTIFY' || context === 'ISSUE')) a.push('ADD_TO_ISSUE');
        if (p.request && (context === 'IDENTIFY' || context === 'MATERIAL_REQUEST')) a.push('REQUEST_MATERIAL');
        a.push('PRINT_LABEL');
        break;
      case 'LOCATION':
        if (p.locRead) a.push('OPEN_LOCATION');
        if (!archived && p.stock) a.push('VIEW_LOCATION_STOCK');
        if (!archived && context !== 'IDENTIFY') a.push('SELECT_LOCATION');
        if (p.locRead) a.push('PRINT_LABEL');
        break;
      case 'MATERIAL_REQUEST':
        a.push('OPEN_MATERIAL_REQUEST');
        break;
      case 'TRANSFER':
        a.push('OPEN_TRANSFER');
        if (p.transfersReceive && ['IN_TRANSIT', 'PARTIALLY_RECEIVED'].includes(c.status)) a.push('RECEIVE_TRANSFER');
        break;
      case 'STOCK_TRANSACTION':
        a.push('OPEN_TRANSACTION');
        break;
      case 'RESERVATION':
        a.push('OPEN_RESERVATION');
        break;
    }
    return a;
  }

  private async fromLabel(workspaceId: string, s: Extract<ParsedScan, { kind: 'LABEL' }>, locations: string[] | null): Promise<ScanCandidate[]> {
    // A label from another workspace is treated as unknown: no lookup by its id at all.
    if (s.workspaceId && s.workspaceId !== workspaceId) return [];
    if (s.labelType === 'LOC') {
      const loc = await this.prisma.resourceLocation.findFirst({ where: { id: s.id, workspaceId }, select: { id: true, code: true, name: true, status: true, locationType: true } });
      if (!loc || (locations !== null && !locations.includes(loc.id))) return [];
      return [this.locationCandidate(loc, 'LABEL')];
    }
    const item = await this.prisma.inventoryItem.findFirst({ where: { id: s.id, workspaceId }, select: { id: true, itemCode: true, name: true, status: true } });
    if (!item) return [];
    if (s.labelType === 'INV_VAR' && s.variantId) {
      const v = await this.prisma.inventoryVariant.findFirst({ where: { id: s.variantId, itemId: item.id, workspaceId }, select: { id: true, variantCode: true, name: true, status: true } });
      if (!v) return [];
      return [this.variantCandidate(item, v, 'LABEL')];
    }
    return [this.itemCandidate(item, 'LABEL')];
  }

  private async fromCode(workspaceId: string, raw: string, upper: string, locations: string[] | null): Promise<ScanCandidate[]> {
    const out: ScanCandidate[] = [];
    const seen = new Set<string>();
    const ids = await this.prisma.itemIdentifier.findMany({
      where: { workspaceId, status: 'ACTIVE', OR: [{ normalizedValue: upper }, { normalizedValue: raw }] },
      select: {
        identifierType: true,
        item: { select: { id: true, itemCode: true, name: true, status: true } },
        variant: { select: { id: true, variantCode: true, name: true, status: true } },
      },
      take: 10,
    });
    for (const m of ids) {
      if (!m.item) continue;
      const c = m.variant ? this.variantCandidate(m.item, m.variant, m.identifierType) : this.itemCandidate(m.item, m.identifierType);
      const k = `${c.kind}:${c.id}`;
      if (!seen.has(k)) {
        seen.add(k);
        out.push(c);
      }
    }
    const items = await this.prisma.inventoryItem.findMany({ where: { workspaceId, itemCode: { equals: raw, mode: 'insensitive' } }, select: { id: true, itemCode: true, name: true, status: true }, take: 5 });
    for (const i of items) {
      if (!seen.has(`ITEM:${i.id}`)) {
        seen.add(`ITEM:${i.id}`);
        out.push(this.itemCandidate(i, 'ITEM_CODE'));
      }
    }
    const variants = await this.prisma.inventoryVariant.findMany({
      where: { workspaceId, variantCode: { equals: raw, mode: 'insensitive' } },
      select: { id: true, variantCode: true, name: true, status: true, item: { select: { id: true, itemCode: true, name: true, status: true } } },
      take: 5,
    });
    for (const v of variants) {
      if (!seen.has(`VARIANT:${v.id}`)) {
        seen.add(`VARIANT:${v.id}`);
        out.push(this.variantCandidate(v.item, v, 'VARIANT_CODE'));
      }
    }
    const locs = await this.prisma.resourceLocation.findMany({
      where: { workspaceId, code: { equals: raw, mode: 'insensitive' }, locationType: { not: 'CUSTODY' } },
      select: { id: true, code: true, name: true, status: true, locationType: true },
      take: 5,
    });
    for (const l of locs) if (locations === null || locations.includes(l.id)) out.push(this.locationCandidate(l, 'LOCATION_CODE'));
    return out;
  }

  private async fromDocument(
    actorId: string,
    workspaceId: string,
    reference: string,
    p: Awaited<ReturnType<ScanResolverService['permissions']>>,
    locations: string[] | null,
  ): Promise<ScanCandidate[]> {
    const prefix = reference.split('-')[0];
    const locOk = (id: string | null) => !id || locations === null || locations.includes(id);
    if (prefix === 'MR') {
      const [r] = await this.prisma.$queryRaw<Array<{ id: string; reference: string; status: string; requester_id: string; source_location_id: string }>>`
        SELECT "id", "reference", "status", "requester_id", "source_location_id" FROM "material_requests"
        WHERE "workspace_id" = ${workspaceId} AND "reference" = ${reference} LIMIT 1`;
      if (!r) return [];
      const visible = p.materialsOn && (r.requester_id === actorId || (p.materialsReadAll && locOk(r.source_location_id)));
      if (!visible) return [];
      return [{ kind: 'MATERIAL_REQUEST', id: r.id, name: `Material request ${r.reference}`, code: r.reference, status: r.status, matchedBy: 'REFERENCE', restrictions: [], actions: [] }];
    }
    if (prefix === 'TRF') {
      if (!p.transfers) return [];
      const [t] = await this.prisma.$queryRaw<Array<{ id: string; reference: string; status: string; source_location_id: string; destination_location_id: string }>>`
        SELECT "id", "reference", "status", "source_location_id", "destination_location_id" FROM "inventory_transfers"
        WHERE "workspace_id" = ${workspaceId} AND "reference" = ${reference} LIMIT 1`;
      if (!t || !(locOk(t.source_location_id) || locOk(t.destination_location_id))) return [];
      return [{ kind: 'TRANSFER', id: t.id, name: `Transfer ${t.reference}`, code: t.reference, status: t.status, matchedBy: 'REFERENCE', restrictions: [], actions: [] }];
    }
    if (prefix === 'RSV') {
      if (!p.stock) return [];
      const [r] = await this.prisma.$queryRaw<Array<{ id: string; reference: string; status: string; location_id: string }>>`
        SELECT "id", "reference", "status", "location_id" FROM "inventory_reservations"
        WHERE "workspace_id" = ${workspaceId} AND "reference" = ${reference} LIMIT 1`;
      if (!r || !locOk(r.location_id)) return [];
      return [{ kind: 'RESERVATION', id: r.id, name: `Reservation ${r.reference}`, code: r.reference, status: r.status, matchedBy: 'REFERENCE', restrictions: [], actions: [] }];
    }
    if (!p.ledger) return [];
    const locSql = locations === null ? Prisma.empty : locations.length === 0 ? Prisma.sql` AND false` : Prisma.sql` AND m."location_id" IN (${Prisma.join(locations)})`;
    const [t] = await this.prisma.$queryRaw<Array<{ id: string; reference: string; transaction_type: string }>>`
      SELECT t."id", t."reference", t."transaction_type" FROM "inventory_transactions" t
      WHERE t."workspace_id" = ${workspaceId} AND t."reference" = ${reference}
        AND EXISTS (SELECT 1 FROM "inventory_movements" m WHERE m."transaction_id" = t."id" ${locSql})
      LIMIT 1`;
    if (!t) return [];
    return [{ kind: 'STOCK_TRANSACTION', id: t.id, name: `${t.transaction_type.replace(/_/g, ' ').toLowerCase()} ${t.reference}`, code: t.reference, status: 'POSTED', matchedBy: 'REFERENCE', restrictions: [], actions: [] }];
  }

  private itemCandidate(i: { id: string; itemCode: string; name: string; status: string }, matchedBy: string): ScanCandidate {
    return { kind: 'ITEM', id: i.id, itemId: i.id, variantId: null, name: i.name, code: i.itemCode, status: i.status, matchedBy, restrictions: i.status === 'ACTIVE' ? [] : ['ARCHIVED'], actions: [] };
  }

  private variantCandidate(
    i: { id: string; itemCode: string; name: string; status: string },
    v: { id: string; variantCode: string; name: string; status: string },
    matchedBy: string,
  ): ScanCandidate {
    const archived = i.status !== 'ACTIVE' || v.status !== 'ACTIVE';
    return { kind: 'VARIANT', id: v.id, itemId: i.id, variantId: v.id, name: `${i.name} — ${v.name}`, code: v.variantCode, status: archived ? 'ARCHIVED' : 'ACTIVE', matchedBy, restrictions: archived ? ['ARCHIVED'] : [], actions: [] };
  }

  private locationCandidate(l: { id: string; code: string; name: string; status: string; locationType: string }, matchedBy: string): ScanCandidate {
    return { kind: 'LOCATION', id: l.id, name: l.name, code: l.code, status: l.status, matchedBy, restrictions: l.status === 'ACTIVE' ? [] : ['ARCHIVED'], actions: [] };
  }

  /** Current server-side availability at locations the person may see. Never cached as truth by clients. */
  private async availability(actorId: string, workspaceId: string, c: ScanCandidate) {
    try {
      const s = await this.stockRead.itemStock(actorId, workspaceId, c.itemId!);
      const rows = (s.locations as Array<any>).filter((r) => (c.kind === 'VARIANT' ? r.variant?.id === c.variantId : true));
      const sumBy = (k: string) => rows.reduce((acc, r) => acc.plus(new Prisma.Decimal(r[k] ?? 0)), new Prisma.Decimal(0)).toFixed();
      return {
        available: c.kind === 'VARIANT' ? sumBy('available') : s.totals.available,
        physical: c.kind === 'VARIANT' ? sumBy('physical') : s.totals.physical,
        uom: s.item.baseUom?.code ?? '',
        locations: rows.slice(0, 20).map((r) => ({ locationId: r.location.id, name: r.location.name, available: String(r.available) })),
      };
    } catch {
      return null;
    }
  }
}
