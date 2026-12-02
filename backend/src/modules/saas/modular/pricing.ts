/**
 * Modular pricing engine. Pure functions only: no database, no clock unless passed in.
 * All amounts are integer minor units (paise, cents). Rounding is always explicit.
 */

export type ModularCycle = 'MONTHLY' | 'YEARLY';
export const MODULAR_CYCLES: ModularCycle[] = ['MONTHLY', 'YEARLY'];
export const MODULAR_CYCLE_MONTHS: Record<ModularCycle, number> = { MONTHLY: 1, YEARLY: 12 };

/** The price terms of one module, as agreed (snapshot) or as currently published. */
export interface ModuleTerms {
  code: string;
  name: string;
  currency: string;
  baseMonthlyMinor: number;
  baseYearlyMinor: number;
  seatMonthlyMinor: number;
  seatYearlyMinor: number;
  discountBps: number;
  minSeats: number;
  includedSeats: number;
  maxSeats: number | null;
  entitlementKeys: string[];
}

export interface PriceLine {
  description: string;
  quantity: number;
  unitMinor: number;
  amountMinor: number;
  moduleCode?: string;
  kind: 'BASE' | 'SEATS' | 'MODULE_DISCOUNT' | 'BUNDLE_DISCOUNT' | 'PRORATION' | 'CREDIT';
}

export interface TaxRule {
  mode: 'NONE' | 'GST' | 'FLAT';
  rateBps: number;
  sellerStateCode: string;
  buyerStateCode: string;
  /** Buyers outside the seller's country pay no GST (export of services). */
  buyerCountry?: string;
  sellerCountry?: string;
}

export interface TaxLine {
  name: string;
  rateBps: number;
  amountMinor: number;
}

export interface Totals {
  subtotalMinor: number;
  discountMinor: number;
  taxMinor: number;
  totalMinor: number;
  taxDetails: TaxLine[];
}

export class PricingError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

const bps = (amount: number, rate: number): number => Math.round((amount * rate) / 10_000);

export function basePrice(t: ModuleTerms, cycle: ModularCycle): number {
  return cycle === 'YEARLY' ? t.baseYearlyMinor : t.baseMonthlyMinor;
}

export function seatPrice(t: ModuleTerms, cycle: ModularCycle): number {
  return cycle === 'YEARLY' ? t.seatYearlyMinor : t.seatMonthlyMinor;
}

/** Seats that are charged: everything above the included seats, never below the minimum. */
export function billableSeats(t: ModuleTerms, seats: number): number {
  return Math.max(0, Math.max(seats, t.minSeats) - t.includedSeats);
}

export function assertSeats(t: ModuleTerms, seats: number): void {
  if (!Number.isInteger(seats) || seats < 0) {
    throw new PricingError('INVALID_SEATS', `Enter a whole number of seats for ${t.name}.`);
  }
  if (seats < t.minSeats) {
    throw new PricingError('TOO_FEW_SEATS', `${t.name} needs at least ${t.minSeats} seat${t.minSeats === 1 ? '' : 's'}.`);
  }
  if (t.maxSeats !== null && seats > t.maxSeats) {
    throw new PricingError('TOO_MANY_SEATS', `${t.name} allows up to ${t.maxSeats} seats.`);
  }
}

/** One full billing cycle of one module: base fee, charged seats, standing module discount. */
export function moduleCycleLines(t: ModuleTerms, cycle: ModularCycle, seats: number): PriceLine[] {
  const lines: PriceLine[] = [];
  const base = basePrice(t, cycle);
  const per = seatPrice(t, cycle);
  const charged = billableSeats(t, seats);
  if (base > 0) {
    lines.push({ kind: 'BASE', moduleCode: t.code, description: `${t.name} subscription`, quantity: 1, unitMinor: base, amountMinor: base });
  }
  if (charged > 0 && per > 0) {
    const free = t.includedSeats > 0 ? ` (${t.includedSeats} included)` : '';
    lines.push({ kind: 'SEATS', moduleCode: t.code, description: `${t.name} seats${free}`, quantity: charged, unitMinor: per, amountMinor: per * charged });
  }
  const gross = lines.reduce((n, l) => n + l.amountMinor, 0);
  const off = t.discountBps > 0 ? bps(gross, t.discountBps) : 0;
  if (off > 0) {
    lines.push({ kind: 'MODULE_DISCOUNT', moduleCode: t.code, description: `${t.name} discount (${t.discountBps / 100}%)`, quantity: 1, unitMinor: -off, amountMinor: -off });
  }
  return lines;
}

export const sum = (lines: Array<{ amountMinor: number }>): number => lines.reduce((n, l) => n + l.amountMinor, 0);

/** Monthly-equivalent recurring value of one module (for MRR). Yearly prices are spread over 12 months. */
export function monthlyValue(t: ModuleTerms, cycle: ModularCycle, seats: number): number {
  return Math.round(sum(moduleCycleLines(t, cycle, seats)) / MODULAR_CYCLE_MONTHS[cycle]);
}

export interface BundleRule {
  code: string;
  name: string;
  moduleCodes: string[];
  discountBps: number;
}

/**
 * The single best bundle whose modules are all being bought. Bundles never stack.
 * Returns the discount line computed on those modules' net amounts.
 */
export function bestBundle(
  bundles: BundleRule[],
  netByModule: Record<string, number>,
): { bundle: BundleRule; line: PriceLine } | null {
  let best: { bundle: BundleRule; line: PriceLine } | null = null;
  for (const b of bundles) {
    if (b.moduleCodes.length < 2 || b.discountBps <= 0) continue;
    if (!b.moduleCodes.every((c) => c in netByModule)) continue;
    const base = b.moduleCodes.reduce((n, c) => n + Math.max(0, netByModule[c]), 0);
    const off = bps(base, b.discountBps);
    if (off > 0 && (!best || off > -best.line.amountMinor)) {
      best = { bundle: b, line: { kind: 'BUNDLE_DISCOUNT', description: `${b.name} bundle (${b.discountBps / 100}% off)`, quantity: 1, unitMinor: -off, amountMinor: -off } };
    }
  }
  return best;
}

/** Share of a period still to run, 0..1, from `now`. */
export function remainingShare(start: Date, end: Date, now: Date): number {
  const s = start.getTime();
  const e = end.getTime();
  const n = now.getTime();
  if (e <= s || e <= n) return 0;
  if (n <= s) return 1;
  return (e - n) / (e - s);
}

/**
 * Share of one billing cycle still to run until `end`. Measured against a single cycle, so a period that
 * was renewed early (and so runs longer than one cycle) is charged for all of its remaining time.
 */
export function cycleShare(end: Date, cycle: ModularCycle, now: Date): number {
  const start = addCycle(end, cycle, -1);
  const len = end.getTime() - start.getTime();
  return len > 0 ? Math.max(0, (end.getTime() - now.getTime()) / len) : 0;
}

/** Scales full-cycle lines to the unused time. Rounds up so prorations never undercharge by a fraction. */
export function prorate(lines: PriceLine[], share: number, label: string): PriceLine[] {
  if (share === 1) return lines;
  return lines
    .map((l) => {
      const amount = l.amountMinor >= 0 ? Math.ceil(l.amountMinor * share) : -Math.floor(-l.amountMinor * share);
      return { ...l, description: `${l.description} — ${label}`, unitMinor: l.quantity ? Math.round(amount / l.quantity) : amount, amountMinor: amount };
    })
    .filter((l) => l.amountMinor !== 0);
}

export function computeTax(netMinor: number, rule: TaxRule): TaxLine[] {
  if (rule.mode === 'NONE' || rule.rateBps <= 0 || netMinor <= 0) return [];
  if (rule.mode === 'GST' && rule.buyerCountry && rule.sellerCountry && rule.buyerCountry.toUpperCase() !== rule.sellerCountry.toUpperCase()) {
    return [];
  }
  const tax = bps(netMinor, rule.rateBps);
  if (tax <= 0) return [];
  if (rule.mode === 'GST') {
    if (rule.buyerStateCode && rule.buyerStateCode === rule.sellerStateCode) {
      const half = Math.floor(tax / 2);
      return [
        { name: 'CGST', rateBps: rule.rateBps / 2, amountMinor: half },
        { name: 'SGST', rateBps: rule.rateBps / 2, amountMinor: tax - half },
      ];
    }
    return [{ name: 'IGST', rateBps: rule.rateBps, amountMinor: tax }];
  }
  return [{ name: 'Tax', rateBps: rule.rateBps, amountMinor: tax }];
}

/**
 * Totals for priced lines. Negative lines (module/bundle discounts, credits) reduce the subtotal;
 * `couponMinor` is a separate discount capped at what is left. Tax applies after all discounts.
 */
export function totals(lines: PriceLine[], couponMinor: number, tax: TaxRule): Totals {
  const gross = sum(lines.filter((l) => l.amountMinor > 0));
  const lineDiscounts = -sum(lines.filter((l) => l.amountMinor < 0));
  const afterLines = Math.max(0, gross - lineDiscounts);
  const coupon = Math.max(0, Math.min(couponMinor, afterLines));
  const net = afterLines - coupon;
  const taxDetails = computeTax(net, tax);
  const taxMinor = sum(taxDetails);
  return {
    subtotalMinor: gross,
    discountMinor: Math.min(gross, lineDiscounts + coupon),
    taxMinor,
    totalMinor: net + taxMinor,
    taxDetails,
  };
}

export function addCycle(from: Date, cycle: ModularCycle, times = 1): Date {
  const months = MODULAR_CYCLE_MONTHS[cycle] * times;
  const d = new Date(from);
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + months);
  d.setUTCDate(Math.min(day, new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate()));
  return d;
}

/** Normalises a UTR / transaction reference for duplicate detection. */
export function referenceKey(reference: string): string {
  return reference.toUpperCase().replace(/[^A-Z0-9]/g, '');
}
