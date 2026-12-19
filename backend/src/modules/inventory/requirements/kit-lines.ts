import { D, Dec, decStr, hp, parseDecimalInput } from '../stock/stock-math';
import { InventoryError } from '../stock/stock.errors';
import { LockedItem, StockPostingEngine, Tx } from '../stock/stock-posting.engine';
import { RecipeLineInputDto } from '../dto/requirements.dto';

export interface PreparedKitLine {
  item: LockedItem;
  variantId: string | null;
  base: Dec;
  entered: { quantity: Dec; uomId: string; factor: Dec };
  lineKind: 'MATERIAL' | 'TOOL';
  isOptional: boolean;
  notes: string | null;
}

/**
 * Validates planning lines with the same item, variant and unit rules as stock postings
 * (stock-holding, not batch/serial tracked, exact Decimal conversion to the base unit).
 * Each item/variant may appear once.
 */
export async function prepareKitLines(engine: StockPostingEngine, tx: Tx, workspaceId: string, lines: RecipeLineInputDto[]): Promise<PreparedKitLine[]> {
  if (lines.length === 0) return [];
  const items = await engine.lockItems(tx, workspaceId, lines.map((l) => l.itemId), new Set());
  const seen = new Set<string>();
  const out: PreparedKitLine[] = [];
  for (const [i, l] of lines.entries()) {
    const item = items.get(l.itemId)!;
    const variantId = await engine.assertVariant(tx, workspaceId, item, l.variantId);
    const key = `${item.id}|${variantId ?? ''}`;
    if (seen.has(key)) throw new InventoryError(400, 'INVALID_QUANTITY', `"${item.name}" appears more than once. Combine it into one line.`);
    seen.add(key);
    const entered = parseDecimalInput(l.quantity, `lines[${i}].quantity`);
    const norm = await engine.normalizeQuantity(tx, workspaceId, item, entered, l.uomId);
    out.push({ item, variantId, base: norm.base, entered: norm.entered, lineKind: l.lineKind === 'TOOL' ? 'TOOL' : 'MATERIAL', isOptional: Boolean(l.isOptional), notes: l.notes?.trim() || null });
  }
  return out;
}

export function factorText(f: Dec): string {
  return f.toDecimalPlaces(10, D.ROUND_HALF_UP).toFixed();
}

/** Current weighted-average unit cost per item (valuation pools); used only as an estimate and only for cost readers. */
export async function averageUnitCosts(db: Tx | { $queryRaw: Tx['$queryRaw'] }, workspaceId: string, itemIds: string[]): Promise<Map<string, { unitCost: string; currency: string }>> {
  const out = new Map<string, { unitCost: string; currency: string }>();
  if (itemIds.length === 0) return out;
  const rows = await (db as Tx).$queryRaw<Array<{ item_id: string; variant_key: string; quantity: any; value: any; currency: string }>>`
    SELECT "item_id", "variant_key", "quantity", "value", "currency" FROM "inventory_valuation_pools"
    WHERE "workspace_id" = ${workspaceId} AND "item_id" = ANY(${itemIds}::text[]) AND "ownership_type" = 'COMPANY'`;
  for (const r of rows) {
    const q = hp(r.quantity);
    if (q.lte(0)) continue;
    out.set(`${r.item_id}|${r.variant_key}`, { unitCost: decStr(hp(r.value).div(q).toDecimalPlaces(10, D.ROUND_HALF_UP))!, currency: r.currency });
  }
  return out;
}
