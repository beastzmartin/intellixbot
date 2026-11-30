import type { Cycle, PublicPlan } from '@/lib/api/saas.api';
import { money } from '@/lib/admin/format';

export const CYCLES: Array<[Cycle, string]> = [['MONTHLY', 'Monthly'], ['QUARTERLY', 'Quarterly'], ['YEARLY', 'Yearly']];

export function priceLine(prices: Record<Cycle, number | null> | undefined, p: PublicPlan): string {
  if (!prices) return '—';
  const first = CYCLES.find(([c]) => prices[c] !== null && prices[c] !== undefined);
  if (!first) return '—';
  const v = prices[first[0]] as number;
  if (v === 0) return 'Free';
  return `${money(v, p.currency)}${p.pricingModel === 'PER_SEAT' ? ' / member' : ''} / ${{ MONTHLY: 'month', QUARTERLY: 'quarter', YEARLY: 'year' }[first[0]]}`;
}
