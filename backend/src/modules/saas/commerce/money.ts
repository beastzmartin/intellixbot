/**
 * Exact money arithmetic (DEC-495). Integers only: wallet money in minor units (paise/cents), AI cost in USD nanos
 * (1e-9 USD), exchange rates as decimal strings. No JavaScript floating point anywhere in a money path.
 */

export const NANOS_PER_USD = 1_000_000_000n;
/** USD nanos per US cent. */
export const NANOS_PER_CENT = 10_000_000n;

export class MoneyError extends Error {}

/** A wallet amount: a safe, non-negative integer of minor units. */
export function assertMinor(n: unknown, label = 'amount'): number {
  if (typeof n !== 'number' || !Number.isSafeInteger(n) || n < 0) {
    throw new MoneyError(`${label} must be a whole, non-negative number of minor units`);
  }
  return n;
}

/** Ceiling division for bigint (b > 0). Works for negative a too. */
export function ceilDiv(a: bigint, b: bigint): bigint {
  if (b <= 0n) throw new MoneyError('divisor must be positive');
  const q = a / b;
  return a % b === 0n || a < 0n ? q : q + 1n;
}

/** Parses a plain decimal string ("83.123456", "-0.5", "12") exactly into digits and scale. */
export function parseDecimal(raw: string): { units: bigint; scale: number } {
  const s = String(raw).trim();
  const m = /^(-?)(\d+)(?:\.(\d+))?$/.exec(s);
  if (!m) throw new MoneyError(`not a decimal number: ${raw}`);
  const frac = m[3] || '';
  const units = BigInt(`${m[2]}${frac}`) * (m[1] === '-' ? -1n : 1n);
  return { units, scale: frac.length };
}

/** USD nanos to US cents, rounded up once (the platform never rounds in the customer's disfavour twice). */
export function usdNanosToCentsCeil(nanos: bigint): bigint {
  return ceilDiv(nanos, NANOS_PER_CENT);
}

/**
 * Settles an exact sum of `nanos × rate` (a decimal string, e.g. from PostgreSQL NUMERIC) into minor units of
 * the quote currency, rounding up once at the end. `nanos × rate` is "quote-currency nanos": divide by 1e9 for
 * whole units, multiply by 100 for minor units.
 */
export function rateScaledNanosToMinorCeil(scaledNanos: string): bigint {
  const { units, scale } = parseDecimal(scaledNanos);
  // value = units / 10^scale quote-nanos; minor = value * 100 / 1e9 = units * 100 / (10^scale * 1e9)
  return ceilDiv(units * 100n, 10n ** BigInt(scale) * NANOS_PER_USD);
}

/** nanos × rate for one amount, exact, as a decimal string with the rate's scale. */
export function multiplyNanosByRate(nanos: bigint, rate: string): string {
  const { units, scale } = parseDecimal(rate);
  const product = nanos * units;
  if (scale === 0) return product.toString();
  const neg = product < 0n;
  const digits = (neg ? -product : product).toString().padStart(scale + 1, '0');
  return `${neg ? '-' : ''}${digits.slice(0, -scale)}.${digits.slice(-scale)}`;
}

/** Sum of minor amounts with an overflow guard (wallet columns are 32-bit integers). */
export function sumMinor(values: number[]): number {
  let total = 0n;
  for (const v of values) total += BigInt(assertMinor(v));
  if (total > 2_147_483_647n) throw new MoneyError('total exceeds the wallet column range');
  return Number(total);
}
