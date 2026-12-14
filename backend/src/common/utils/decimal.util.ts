import { Prisma } from '@prisma/client';

export type DecimalInput = Prisma.Decimal.Value | number | string | null | undefined;

const Decimal = Prisma.Decimal;

/**
 * Converts any numeric/string/Decimal nullable input to a fixed-point Prisma.Decimal (defaulting to 0).
 */
export function dec(value: DecimalInput): Prisma.Decimal {
  if (value === null || value === undefined || value === '') return new Decimal(0);
  if (value instanceof Decimal) return value;
  const parsed = typeof value === 'number' && !Number.isFinite(value) ? 0 : value;
  return new Decimal(parsed);
}

/**
 * Rounds a Decimal/number/string value using HALF_UP semantics (matches PostgreSQL NUMERIC ROUND).
 */
export function roundDec(value: DecimalInput, scale = 2): Prisma.Decimal {
  return dec(value).toDecimalPlaces(scale, Decimal.ROUND_HALF_UP);
}

/**
 * Returns a primitive JS number after exact fixed-point rounding via Prisma.Decimal.
 * Use at JSON/DTO serialization boundaries where OpenAPI & mobile Zod expect numbers.
 */
export function decToNum(value: DecimalInput, scale = 4): number {
  return roundDec(value, scale).toNumber();
}

/**
 * Sums Decimal inputs without IEEE-754 binary float accumulation drift.
 */
export function sumDec(values: Iterable<DecimalInput>, scale?: number): Prisma.Decimal {
  let acc = new Decimal(0);
  for (const v of values) {
    acc = acc.plus(dec(v));
  }
  return scale === undefined ? acc : acc.toDecimalPlaces(scale, Decimal.ROUND_HALF_UP);
}

/**
 * Converts specified Decimal properties on an object (if present) to rounded JS numbers.
 */
export function serializeDecimalProps<T extends Record<string, any> | null | undefined>(
  row: T,
  fields: readonly string[],
  scale = 4,
): T {
  if (!row || typeof row !== 'object') return row;
  const copy: Record<string, any> = { ...row };
  for (const key of fields) {
    if (copy[key] !== undefined && copy[key] !== null) {
      copy[key] = decToNum(copy[key], scale);
    }
  }
  return copy as T;
}
