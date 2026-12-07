/**
 * Automation Studio editor cost on mobile. Every figure comes from `POST /workspaces/{ws}/automations/estimate`
 * (server pricing, wallet and spend controls); this file only words it. An estimate never authorises spending.
 */
import {z} from 'zod';

const StepEstimateSchema = z
  .object({
    kind: z.string(),
    amountMinor: z.number().optional(),
    currency: z.string().nullable().optional(),
    reason: z.string().optional(),
  })
  .passthrough();

export const EstimateSchema = z
  .object({
    estimatedAt: z.string(),
    billingVisible: z.boolean(),
    range: z
      .object({
        minMinor: z.number(),
        maxMinor: z.number(),
        currency: z.string().nullable(),
        exact: z.boolean(),
      })
      .passthrough()
      .nullable()
      .optional(),
    spend: z
      .object({
        paused: z.boolean(),
        monthlyBudgetMinor: z.number().nullable(),
      })
      .passthrough()
      .nullable(),
    steps: z.array(
      z
        .object({
          nodeId: z.string(),
          title: z.string(),
          classification: z.string(),
          estimate: StepEstimateSchema,
        })
        .passthrough(),
    ),
  })
  .passthrough();
export type Estimate = z.infer<typeof EstimateSchema>;

export function formatMinor(amountMinor: number, currency: string | null | undefined): string {
  const c = currency || 'INR';
  try {
    return new Intl.NumberFormat('en-IN', {style: 'currency', currency: c, minimumFractionDigits: 2}).format(amountMinor / 100);
  } catch {
    return `${(amountMinor / 100).toFixed(2)} ${c}`;
  }
}

/** One headline and any warnings for the editor. */
export function costSummary(e: Estimate): {headline: string; notes: string[]} {
  const notes: string[] = [];
  const paid = e.steps.filter(s => s.classification === 'PER_USE');
  const metered = e.steps.filter(s => s.classification === 'SERVICE_METERED');
  let headline: string;
  if (e.range) {
    headline = e.range.exact
      ? `${formatMinor(e.range.minMinor, e.range.currency)} per run`
      : `${formatMinor(e.range.minMinor, e.range.currency)} – ${formatMinor(e.range.maxMinor, e.range.currency)} per run`;
  } else if (paid.length) {
    headline = e.billingVisible ? 'Paid steps have no price yet' : 'Has paid steps (amounts need billing access)';
  } else {
    headline = 'No paid steps: each run counts toward monthly runs';
  }
  if (paid.some(s => s.estimate.kind === 'UNAVAILABLE')) {
    notes.push('A paid step is blocked until the Central Wallet contract is approved.');
  }
  if (metered.length) {
    notes.push(`${metered.length} step${metered.length === 1 ? ' is' : 's are'} billed by its own service (for example AI credits).`);
  }
  if (e.spend?.paused) {
    notes.push('Automation spending is paused: paid steps will wait.');
  }
  if (e.range && e.spend?.monthlyBudgetMinor != null && e.range.maxMinor > e.spend.monthlyBudgetMinor) {
    notes.push('One run can cost more than the monthly automation budget.');
  }
  notes.push('Estimate only: prices and limits are checked again when each step runs.');
  return {headline, notes};
}
