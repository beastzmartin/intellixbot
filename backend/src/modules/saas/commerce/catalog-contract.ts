/**
 * One catalog contract for everything sold (DEC-494): base plans, modules, bundles, seats, capacity, AI packs and
 * wallet top-ups. An offer is purchasable by a customer only when it is PUBLISHED and its price was deliberately
 * set. A Super Admin may GRANT a draft offer (never sell it); historical purchases keep their own snapshot.
 */

export type OfferKind =
  'BASE_PLAN' | 'MODULE' | 'BUNDLE' | 'SEATS' | 'CAPACITY' | 'AI_PACK' | 'WALLET_TOP_UP';
export type OfferStatus = 'DRAFT' | 'PUBLISHED' | 'ARCHIVED';

export interface OfferView {
  kind: OfferKind;
  code: string;
  status: string;
  visibility?: string;
  /** Null = no price set. 0 = free only when priceConfigured is true. */
  priceMinor: number | null;
  priceConfigured: boolean;
}

export type PurchasabilityReason = 'NOT_PUBLISHED' | 'HIDDEN' | 'PRICE_MISSING' | null;

export function purchasability(o: OfferView): PurchasabilityReason {
  if (o.status !== 'PUBLISHED') return 'NOT_PUBLISHED';
  if (o.visibility && o.visibility !== 'PUBLIC') return 'HIDDEN';
  if (o.priceMinor === null || o.priceMinor === undefined || !o.priceConfigured)
    return 'PRICE_MISSING';
  return null;
}

export function isPurchasable(o: OfferView): boolean {
  return purchasability(o) === null;
}

/** A platform grant may use any non-archived offer, draft included, without publishing it. */
export function isGrantable(o: Pick<OfferView, 'status'>): boolean {
  return o.status === 'PUBLISHED' || o.status === 'DRAFT';
}

/** Module view: modules have a base and a seat price per cycle; a configured module may be free on purpose. */
export function moduleOffer(m: {
  code: string;
  status: string;
  baseMonthlyMinor: number;
  seatMonthlyMinor: number;
  priceConfigured: boolean;
}): OfferView {
  return {
    kind: 'MODULE',
    code: m.code,
    status: m.status,
    priceMinor: m.priceConfigured ? m.baseMonthlyMinor + m.seatMonthlyMinor : null,
    priceConfigured: m.priceConfigured,
  };
}

/** Plan view: a null price on every cycle means the plan is not sold. */
export function planOffer(p: {
  code: string;
  status: string;
  visibility: string;
  monthlyMinor: number | null;
  quarterlyMinor: number | null;
  annualMinor: number | null;
}): OfferView {
  const prices = [p.monthlyMinor, p.quarterlyMinor, p.annualMinor].filter(
    (x): x is number => x !== null,
  );
  return {
    kind: 'BASE_PLAN',
    code: p.code,
    status: p.status,
    visibility: p.visibility,
    priceMinor: prices.length ? Math.min(...prices) : null,
    priceConfigured: prices.length > 0,
  };
}
