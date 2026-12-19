'use client';

import React, { useEffect, useState } from 'react';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { resourcesApi, type InventoryItem } from '@/lib/api/resources.api';
import type { RequirementLineInput } from '@/lib/api/task-resources.api';

/**
 * Editable list of planned materials/tools (service kits and task requirements). Quantities are in
 * each item's base unit unless the line keeps the unit it was saved with. Only text is edited here;
 * the server validates items, units and quantities.
 */
export interface PlanLine {
  itemId: string;
  name: string;
  code?: string | null;
  baseUom?: string | null;
  quantity: string;
  /** Unit the quantity is written in (kept from the saved line); empty = base unit. */
  uomId?: string;
  uomLabel?: string | null;
  lineKind: 'MATERIAL' | 'TOOL';
  isOptional: boolean;
  notes?: string;
}

export const DECIMAL_TEXT = /^(?:0|[1-9]\d{0,12})(?:\.\d{1,10})?$/;
export const validQty = (q: string) => DECIMAL_TEXT.test(q) && !/^0+(\.0+)?$/.test(q);

export function toInput(l: PlanLine): RequirementLineInput {
  return {
    itemId: l.itemId,
    quantity: l.quantity,
    uomId: l.uomId || undefined,
    lineKind: l.lineKind,
    isOptional: l.isOptional || undefined,
    notes: l.notes?.trim() || undefined,
  };
}

export function PlanLinesEditor({ workspaceId, lines, onChange, idPrefix }: { workspaceId: string; lines: PlanLine[]; onChange: (lines: PlanLine[]) => void; idPrefix: string }) {
  const [search, setSearch] = useState('');
  const [found, setFound] = useState<InventoryItem[]>([]);

  useEffect(() => {
    const term = search.trim();
    if (term.length < 2) {
      setFound([]);
      return;
    }
    let alive = true;
    const t = setTimeout(() => {
      resourcesApi
        .listItems(workspaceId, { search: term, status: 'ACTIVE', limit: 8 })
        .then((r) => alive && setFound(r.items.filter((i: any) => ['STOCKABLE', 'CONSUMABLE', 'ASSET_TYPE'].includes(i.classification))))
        .catch(() => alive && setFound([]));
    }, 250);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [workspaceId, search]);

  const update = (idx: number, patch: Partial<PlanLine>) => onChange(lines.map((l, j) => (j === idx ? { ...l, ...patch } : l)));

  return (
    <div className="space-y-3">
      <div>
        <label htmlFor={`${idPrefix}-item-search`} className="mb-1 block text-xs font-medium text-muted-foreground">Add an item</label>
        <Input id={`${idPrefix}-item-search`} value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Type an item name or code" autoComplete="off" />
        {found.length > 0 && (
          <ul className="mt-1 max-h-48 overflow-auto rounded-lg border border-border" role="listbox" aria-label="Matching items">
            {found.map((i: any) => (
              <li key={i.id}>
                <button
                  type="button"
                  className="w-full px-3 py-2 text-left text-sm hover:bg-muted"
                  onClick={() => {
                    if (!lines.some((l) => l.itemId === i.id)) {
                      onChange([...lines, { itemId: i.id, name: i.name, code: i.itemCode, baseUom: i.baseUom?.code ?? null, quantity: '1', lineKind: i.classification === 'ASSET_TYPE' ? 'TOOL' : 'MATERIAL', isOptional: false }]);
                    }
                    setSearch('');
                    setFound([]);
                  }}
                >
                  {i.name} <span className="text-xs text-muted-foreground">{i.itemCode}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
      {lines.length === 0 ? (
        <p className="text-sm text-muted-foreground">No items yet.</p>
      ) : (
        <ul className="divide-y divide-border rounded-lg border border-border">
          {lines.map((l, idx) => (
            <li key={l.itemId} className="flex flex-wrap items-center gap-2 px-3 py-2">
              <span className="min-w-0 flex-1 truncate text-sm">
                {l.name}
                {l.code && <span className="ml-1 text-xs text-muted-foreground">{l.code}</span>}
              </span>
              <Input
                aria-label={`Quantity of ${l.name}`}
                inputMode="decimal"
                value={l.quantity}
                onChange={(e) => update(idx, { quantity: e.target.value.trim() })}
                aria-invalid={!validQty(l.quantity)}
                className="w-24 text-right tabular-nums"
              />
              <span className="w-12 text-xs text-muted-foreground">{l.uomLabel || l.baseUom || ''}</span>
              <select
                aria-label={`Kind of ${l.name}`}
                value={l.lineKind}
                onChange={(e) => update(idx, { lineKind: e.target.value as PlanLine['lineKind'] })}
                className="h-9 rounded-lg border border-border bg-background px-2 text-xs"
              >
                <option value="MATERIAL">Material</option>
                <option value="TOOL">Tool (returned)</option>
              </select>
              <label className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                <input type="checkbox" checked={l.isOptional} onChange={(e) => update(idx, { isOptional: e.target.checked })} className="h-4 w-4" /> Optional
              </label>
              <Button variant="ghost" size="sm" onClick={() => onChange(lines.filter((_, j) => j !== idx))}>Remove</Button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
