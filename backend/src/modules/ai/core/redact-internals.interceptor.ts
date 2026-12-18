import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { map, Observable } from 'rxjs';

/**
 * Fields workspace users must never see: provider costs and prices, estimates, markups, fees, margins and
 * cost-based budgets (all internal to the platform), and anything key-like. What a workspace is charged
 * (`charged*`, credits, balances) stays.
 */
const INTERNAL =
  /^(cost[A-Za-z]*|uncertainCost[A-Za-z]*|finalizedCost[A-Za-z]*|estimated[A-Za-z]*Usd|estimatedNanos|[a-z]*Price|price[A-Za-z]*|pricing|markupBps|fixedFeeUsd|rateBps|platformCostUsd|grossMargin[A-Za-z]*|profit[A-Za-z]*|[a-zA-Z]*[pP]erMillionUsd|perRequestUsd|[a-zA-Z]*[pP]erMinuteUsd|[a-zA-Z]*[pP]erSecondUsd|[a-zA-Z]*[pP]erHourUsd|[a-zA-Z]*[pP]erMillionCharactersUsd|monthlyBudgetUsd|spentThisMonthUsd|budget|apiKey|keyHint|groqKeyHint|openrouterKeyHint|hint|unrated[A-Za-z]*)$/;

/**
 * Removes internal fields. With `onlyUnder`, fields are removed only inside objects held under those keys
 * (feature answers keep user data such as custom fields named "price" untouched).
 */
export function redactInternals<T>(
  value: T,
  onlyUnder: Set<string> | null = null,
  active = onlyUnder === null,
  depth = 0,
): T {
  if (depth > 12 || value === null || typeof value !== 'object') return value;
  if (value instanceof Date || Buffer.isBuffer(value)) return value;
  if (Array.isArray(value))
    return value.map((v) => redactInternals(v, onlyUnder, active, depth + 1)) as unknown as T;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (active && INTERNAL.test(k)) continue;
    out[k] = redactInternals(v, onlyUnder, active || Boolean(onlyUnder?.has(k)), depth + 1);
  }
  return out as T;
}

/** Workspace AI engine and AI usage controllers: every response is cleaned. */
@Injectable()
export class RedactAiInternalsInterceptor implements NestInterceptor {
  intercept(_ctx: ExecutionContext, next: CallHandler): Observable<unknown> {
    return next.handle().pipe(map((body) => redactInternals(body)));
  }
}

const META_KEYS = new Set(['meta', 'aiMeta', 'usage']);

/** Tasks, Ideas and Reports AI controllers: only the AI call details (`meta`) are cleaned. */
@Injectable()
export class RedactAiMetaInterceptor implements NestInterceptor {
  intercept(_ctx: ExecutionContext, next: CallHandler): Observable<unknown> {
    return next.handle().pipe(map((body) => redactInternals(body, META_KEYS)));
  }
}
