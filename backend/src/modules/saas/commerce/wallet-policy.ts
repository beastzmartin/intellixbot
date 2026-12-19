import { BUCKET_POLICY, SPEND_PRIORITY, SpendCategory, WalletBucket } from './commerce.constants';
import { assertMinor } from './money';

export interface SpendPlan {
  ok: boolean;
  /** Bucket -> minor units taken, in priority order. */
  allocations: Array<{ bucket: WalletBucket; amountMinor: number }>;
  /** Spendable for this category (eligible balances minus what holds reserve). */
  availableMinor: number;
}

export function eligibleBuckets(category: SpendCategory): WalletBucket[] {
  return SPEND_PRIORITY.filter((b) => BUCKET_POLICY[b].eligible.includes(category));
}

/** An active hold: usage holds (category null) settle PROMO-first; order holds only from their category's buckets. */
export interface HeldAmount {
  amountMinor: number;
  category: SpendCategory | null;
}

/**
 * What is left in each bucket after active holds. Order holds (DEC-497) are taken from the buckets their
 * category may use first, so a cash-only order reservation is never counted as covered by promotional credit;
 * usage holds are then taken PROMO -> PREPAID -> CASH, as they settle.
 */
export function freeBalances(
  balances: Partial<Record<WalletBucket, number>>,
  holds: HeldAmount[] | number,
): Record<WalletBucket, number> {
  const free: Record<WalletBucket, number> = { PROMO: 0, PREPAID: 0, CASH: 0 };
  for (const b of SPEND_PRIORITY) free[b] = assertMinor(balances[b] ?? 0, `${b} balance`);
  const list: HeldAmount[] =
    typeof holds === 'number' ? [{ amountMinor: holds, category: null }] : holds;
  const ordered = [...list.filter((h) => h.category), ...list.filter((h) => !h.category)];
  for (const h of ordered) {
    let reserve = assertMinor(h.amountMinor, 'held');
    const buckets = h.category ? eligibleBuckets(h.category) : SPEND_PRIORITY;
    for (const b of buckets) {
      const covered = Math.min(free[b], reserve);
      free[b] -= covered;
      reserve -= covered;
    }
  }
  return free;
}

/**
 * Plans a spend: PROMO -> PREPAID -> CASH, only over buckets eligible for the category, never below zero, and
 * never into money that active holds reserve. `held` is a list of active holds (see freeBalances) or a
 * plain amount treated as a usage hold.
 */
export function planSpend(
  balances: Partial<Record<WalletBucket, number>>,
  amountMinor: number,
  category: SpendCategory,
  held: number | HeldAmount[] = 0,
): SpendPlan {
  assertMinor(amountMinor);
  const free = freeBalances(balances, held);
  const eligible = eligibleBuckets(category);
  const availableMinor = eligible.reduce((n, b) => n + free[b], 0);
  if (amountMinor === 0) return { ok: true, allocations: [], availableMinor };
  if (availableMinor < amountMinor) return { ok: false, allocations: [], availableMinor };
  const allocations: SpendPlan['allocations'] = [];
  let left = amountMinor;
  for (const b of eligible) {
    const take = Math.min(left, free[b]);
    if (take <= 0) continue;
    allocations.push({ bucket: b, amountMinor: take });
    left -= take;
  }
  return { ok: left === 0, allocations, availableMinor };
}
