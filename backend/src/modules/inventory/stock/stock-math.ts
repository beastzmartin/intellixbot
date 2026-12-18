import { createHash } from 'crypto';
import { Prisma } from '@prisma/client';
import { InventoryError } from './stock.errors';

/**
 * Pure, exact Decimal arithmetic for the Inventory Core Engine (Master Prompt 02).
 * No JavaScript floating point is used for any authoritative quantity or value.
 */
/**
 * High-precision Decimal constructor. decimal.js defaults to 20 significant digits, which
 * would silently round products such as 1e12 x a 10-decimal factor. 60 digits keeps every
 * intermediate exact for the Decimal(30,10) domain. Values are handed to Prisma as strings.
 */
export const D = Prisma.Decimal.clone({ precision: 60, rounding: Prisma.Decimal.ROUND_HALF_UP });
export type Dec = InstanceType<typeof D>;

/** Re-wraps any Prisma/number/string decimal in the high-precision constructor. */
export function hp(v: Prisma.Decimal.Value | { toString(): string } | null | undefined): Dec {
  if (v === null || v === undefined) return new D(0);
  return new D(typeof v === 'object' ? v.toString() : v);
}

/** Canonical quantity scale (matches Decimal(30,10) columns). */
export const QTY_SCALE = 10;
/** Extended value scale (matches Decimal(30,6) columns). */
export const VALUE_SCALE = 6;
/** Unit cost scale (matches Decimal(30,10) columns). */
export const UNIT_COST_SCALE = 10;
/** Largest quantity or unit cost accepted from a client (1 trillion). */
export const MAX_INPUT = new D('1000000000000');

const DECIMAL_TEXT = /^(?:0|[1-9]\d{0,12})(?:\.\d{1,10})?$/;

/**
 * Parses a client-supplied decimal. Accepts strings (preferred) or finite numbers whose
 * shortest representation is a plain decimal. Rejects NaN, Infinity, exponents, signs
 * and more than 10 decimal places.
 */
export function parseDecimalInput(
  raw: unknown,
  field: string,
  opts: { allowZero?: boolean } = {},
): Dec {
  let text: string;
  if (typeof raw === 'string') text = raw.trim();
  else if (typeof raw === 'number' && Number.isFinite(raw)) text = String(raw);
  else throw new InventoryError(400, 'INVALID_QUANTITY', `${field} must be a decimal number written as text.`, { field });
  if (!DECIMAL_TEXT.test(text)) {
    throw new InventoryError(400, 'INVALID_QUANTITY', `${field} must be a non-negative decimal with at most 10 decimal places.`, { field });
  }
  const value = new D(text);
  if (value.gt(MAX_INPUT)) {
    throw new InventoryError(400, 'INVALID_QUANTITY', `${field} is larger than the supported maximum.`, { field });
  }
  if (!opts.allowZero && value.isZero()) {
    throw new InventoryError(400, 'INVALID_QUANTITY', `${field} must be greater than zero.`, { field });
  }
  return value;
}

/**
 * Converts an entered quantity to the item's canonical base unit.
 * `factor` means: 1 entered unit = factor base units. Inverse conversions must be exact.
 */
export function toBaseQuantity(
  entered: Dec,
  conversion: { factor: Dec; direction: 'FORWARD' | 'INVERSE' },
  baseUnitPrecision: number,
): Dec {
  let base: Dec;
  if (conversion.direction === 'FORWARD') {
    base = entered.mul(conversion.factor);
  } else {
    base = entered.div(conversion.factor);
    if (!base.mul(conversion.factor).eq(entered)) {
      throw new InventoryError(400, 'INVALID_UNIT_CONVERSION', 'This unit does not convert exactly into the base unit.');
    }
  }
  if (base.decimalPlaces() > QTY_SCALE) {
    throw new InventoryError(400, 'INVALID_UNIT_CONVERSION', 'The converted quantity needs more than 10 decimal places.');
  }
  const precision = Math.max(0, Math.min(QTY_SCALE, baseUnitPrecision));
  if (base.decimalPlaces() > precision) {
    throw new InventoryError(
      400,
      'INVALID_QUANTITY',
      `The base unit allows ${precision} decimal place(s); ${base.toString()} is too precise.`,
      { baseQuantity: base.toString(), allowedDecimals: precision },
    );
  }
  return base;
}

/** Rounds a value to the stored extended-value scale using HALF_UP. */
export function roundValue(v: Dec): Dec {
  return v.toDecimalPlaces(VALUE_SCALE, D.ROUND_HALF_UP);
}

/**
 * Weighted-average outflow value for `qty` leaving a pool holding `poolQty` worth `poolValue`.
 * Taking the last unit takes the whole remaining value, so a depleted pool never keeps
 * residual value from rounding.
 */
export function weightedAverageOutflow(poolQty: Dec, poolValue: Dec, qty: Dec): Dec {
  if (qty.gt(poolQty)) {
    throw new InventoryError(409, 'INSUFFICIENT_AVAILABLE_STOCK', 'The valuation pool holds less stock than requested.');
  }
  if (qty.eq(poolQty)) return poolValue;
  if (poolQty.isZero()) return new D(0);
  return roundValue(poolValue.mul(qty).div(poolQty));
}

/** Unit cost implied by an extended value, stored at 10 decimal places for display/audit. */
export function unitCostOf(value: Dec, qty: Dec): Dec {
  if (qty.isZero()) return new D(0);
  return value.abs().div(qty.abs()).toDecimalPlaces(UNIT_COST_SCALE, D.ROUND_HALF_UP);
}

/** Stable SHA-256 of a JSON payload with sorted keys (idempotency fingerprint). */
export function payloadFingerprint(payload: unknown): string {
  const canonical = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(canonical);
    if (v && typeof v === 'object') {
      return Object.keys(v as Record<string, unknown>)
        .filter((k) => (v as Record<string, unknown>)[k] !== undefined)
        .sort()
        .reduce<Record<string, unknown>>((acc, k) => {
          acc[k] = canonical((v as Record<string, unknown>)[k]);
          return acc;
        }, {});
    }
    return v;
  };
  return createHash('sha256').update(JSON.stringify(canonical(payload))).digest('hex');
}

/** Decimal -> canonical string without exponent notation or trailing zeros. */
export function decStr(v: Prisma.Decimal.Value | { toString(): string } | null | undefined): string | null {
  if (v === null || v === undefined) return null;
  return hp(v).toFixed();
}
