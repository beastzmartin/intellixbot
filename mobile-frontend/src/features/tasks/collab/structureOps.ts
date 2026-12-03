/**
 * Ordering helpers for reorder without drag (repo unit 10).
 *
 * POST /tasks/{id}/reorder takes a float `sortOrder` (tasks.service.ts
 * reorderTask, "float indexing"). Moving an item up or down places it halfway
 * between its new neighbours, so only the moved task changes. The server's
 * answer and a re-read settle the final order.
 */

export interface Ordered {
  id: string;
  sortOrder?: number | null | undefined;
}

const STEP = 1024;

/** Effective order values: rows without a sortOrder keep their list position. */
function orders(items: ReadonlyArray<Ordered>): number[] {
  return items.map((it, i) => (typeof it.sortOrder === 'number' && Number.isFinite(it.sortOrder) ? it.sortOrder : (i + 1) * STEP));
}

export function sortOrderBetween(before: number | null, after: number | null): number {
  if (before == null && after == null) {
    return STEP;
  }
  if (before == null) {
    return (after as number) - STEP;
  }
  if (after == null) {
    return before + STEP;
  }
  return (before + after) / 2;
}

/**
 * The sortOrder that moves `id` one place up or down, or null when it is
 * already at that end of the list.
 */
export function sortOrderForMove(items: ReadonlyArray<Ordered>, id: string, direction: 'up' | 'down'): number | null {
  const idx = items.findIndex(i => i.id === id);
  if (idx < 0) {
    return null;
  }
  const o = orders(items);
  if (direction === 'up') {
    if (idx === 0) {
      return null;
    }
    return sortOrderBetween(idx - 2 >= 0 ? (o[idx - 2] as number) : null, o[idx - 1] as number);
  }
  if (idx === items.length - 1) {
    return null;
  }
  return sortOrderBetween(o[idx + 1] as number, idx + 2 < items.length ? (o[idx + 2] as number) : null);
}
