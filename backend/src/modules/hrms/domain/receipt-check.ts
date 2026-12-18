import { D } from './payroll-calculator';

/** Amounts are read as decimal strings; anything else (or nothing) is treated as unreadable, never guessed. */
export const MONEY_PATTERN = '^-?[0-9]{1,9}(\\.[0-9]{1,4})?$';
const MONEY = new RegExp(MONEY_PATTERN);

export interface ExtractedReceipt {
  merchant: string | null;
  transactionDate: string | null;
  currency: string | null;
  lineItems: Array<{ description: string; amount: string | null }>;
  subtotal: string | null;
  tax: string | null;
  discount: string | null;
  total: string | null;
  unreadableFields: string[];
}

export interface ReceiptCheck {
  /** True only when every available figure adds up; false when any check fails; null when nothing could be checked. */
  consistent: boolean | null;
  issues: string[];
  /** Figures that were present but are not valid amounts (ignored, never repaired). */
  invalidAmounts: string[];
  lineItemsSum: string | null;
}

const money = (v: string | null | undefined) =>
  typeof v === 'string' && MONEY.test(v.trim()) ? D(v.trim()) : null;

/**
 * Deterministic decimal checks of what a model read from a receipt. The model's numbers are never corrected:
 * inconsistencies are flagged for the person to fix. Tolerance is one minor unit (0.01) per comparison.
 */
export function checkReceipt(r: ExtractedReceipt): ReceiptCheck {
  const issues: string[] = [];
  const invalidAmounts: string[] = [];
  const read = (name: string, v: string | null) => {
    if (v === null || v === undefined || v === '') return null;
    const d = money(v);
    if (!d) invalidAmounts.push(name);
    return d;
  };
  const subtotal = read('subtotal', r.subtotal);
  const tax = read('tax', r.tax);
  const discount = read('discount', r.discount);
  const total = read('total', r.total);
  const items = r.lineItems.map((li, i) => read(`lineItems[${i}].amount`, li.amount));
  const tolerance = D('0.01');
  let checks = 0;

  let lineItemsSum: string | null = null;
  if (items.length && items.every((x) => x !== null)) {
    const sum = items.reduce((acc, x) => acc!.plus(x!), D(0))!;
    lineItemsSum = sum.toFixed(2);
    const against = subtotal ?? (tax === null && discount === null ? total : null);
    if (against) {
      checks++;
      if (sum.minus(against).abs().greaterThan(tolerance))
        issues.push(
          `Line items add up to ${sum.toFixed(2)}, but the ${subtotal ? 'subtotal' : 'total'} reads ${against.toFixed(2)}.`,
        );
    }
  } else if (items.some((x) => x === null) && items.length) {
    issues.push('Some line item amounts could not be read.');
  }
  if (subtotal && total) {
    checks++;
    const expected = subtotal.plus(tax ?? D(0)).minus(discount ?? D(0));
    if (expected.minus(total).abs().greaterThan(tolerance))
      issues.push(
        `Subtotal ${subtotal.toFixed(2)}${tax ? ` + tax ${tax.toFixed(2)}` : ''}${discount ? ` − discount ${discount.toFixed(2)}` : ''} = ${expected.toFixed(2)}, but the total reads ${total.toFixed(2)}.`,
      );
  }
  if (total && total.lessThanOrEqualTo(0)) issues.push('The total is not a positive amount.');
  if (!total) issues.push('The total could not be read; enter it from the receipt.');
  for (const n of invalidAmounts) issues.push(`The ${n} is not a valid amount.`);
  return {
    consistent: issues.length ? false : checks ? true : null,
    issues,
    invalidAmounts,
    lineItemsSum,
  };
}
