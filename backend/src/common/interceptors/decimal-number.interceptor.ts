import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { Observable } from 'rxjs';
import { map } from 'rxjs/operators';

/**
 * PHX-028 field allowlist: converts Prisma.Decimal values returned by database queries into JSON numbers
 * so HTTP/OpenAPI & mobile Zod z.number() contracts stay stable while persistence & calculations
 * execute in fixed-precision NUMERIC(p, s) / Prisma.Decimal.
 */
const PHX028_DECIMAL_KEYS = new Set<string>([
  'payableUnits',
  'totalHours',
  'totalDays',
  'workingDaysCount',
  'sandwichDaysCount',
  'holidayDaysCount',
  'weeklyOffDaysCount',
  'documentRequiredAfterDays',
  'maxNegativeBalance',
  'annualQuotaDays',
  'maxCarryForwardDays',
  'maxEncashmentDays',
  'maxConsecutiveDays',
  'allocated',
  'accrued',
  'carriedForward',
  'adjusted',
  'encashed',
  'used',
  'pending',
  'expired',
  'deltaDays',
  'balanceAfter',
  'remainingDays',
  'compOffDays',
  'deltaPayableDays',
  'deltaLopDays',
  'deltaOvertimeHours',
  'totalShiftAllowance',
  'totalOvertimePayHours',
  'scheduledDays',
  'presentDays',
  'halfDays',
  'wfhDays',
  'onDutyDays',
  'paidLeaveDays',
  'unpaidLeaveDays',
  'holidayDays',
  'weeklyOffDays',
  'compOffDaysEarned',
  'absentDays',
  'lopDays',
  'payableDays',
  'approvedAdjustmentDays',
  'lateDeductionDays',
  'shiftAllowanceAmount',
  'nightAllowanceAmount',
  'weekendAllowanceAmount',
  'holidayAllowanceAmount',
  'fieldAllowanceAmount',
]);

function isDecimalLike(val: unknown): val is Prisma.Decimal {
  return Boolean(val && typeof val === 'object' && (val instanceof Prisma.Decimal || Prisma.Decimal.isDecimal(val)));
}

export function normalizePhx028DecimalResponse<T>(val: T, seen = new WeakSet<object>()): T {
  if (val === null || val === undefined || typeof val !== 'object') return val;
  if (val instanceof Date || Buffer.isBuffer(val)) return val;
  if (Array.isArray(val)) {
    return val.map((item) => normalizePhx028DecimalResponse(item, seen)) as unknown as T;
  }
  if (seen.has(val as object)) return val;
  seen.add(val as object);

  const src = val as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(src)) {
    const v = src[key];
    if (PHX028_DECIMAL_KEYS.has(key) && isDecimalLike(v)) {
      out[key] = v.toNumber();
    } else if (v !== null && typeof v === 'object' && !(v instanceof Date) && !Buffer.isBuffer(v) && !isDecimalLike(v)) {
      out[key] = normalizePhx028DecimalResponse(v, seen);
    } else {
      out[key] = v;
    }
  }
  return out as T;
}

@Injectable()
export class DecimalNumberInterceptor implements NestInterceptor {
  intercept(_context: ExecutionContext, next: CallHandler): Observable<unknown> {
    return next.handle().pipe(map((data) => normalizePhx028DecimalResponse(data)));
  }
}
