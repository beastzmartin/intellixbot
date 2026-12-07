import type { Calendar } from '../../approvals/engine/business-time';
import { getZonedParts, normalizeTimeZone } from '../../../common/utils/timezone-date.util';
import { JsonObject, JsonValue } from '../foundation/workflow-definition';

/**
 * Declarative condition language for `core.condition.expression@1`. No code, no eval: a tree of groups and leaves.
 *
 *   Expr  = { op: 'AND' | 'OR', items: Expr[] } | { op: 'NOT', item: Expr } | Leaf
 *   Leaf  = { path, operator, value?, value2? }
 *
 * Paths: `task.<field>`, `task.customFields.<fieldId>`, `event.type`, `event.data.<key>`, `trigger.<var>`,
 * `nodes.<nodeId>.<output>`, `now`.
 *
 * Values may be literals or a relative time `{ relative: 'now', offsetSeconds?: n }` (e.g. "due date before now" for
 * overdue work), resolved against the runtime clock when the condition runs.
 *
 * Missing values: a missing value equals only `null`; ordering, IN, CONTAINS and calendar operators are false on a
 * missing value; NOT_EQUALS, NOT_IN and NOT_CONTAINS are true; IS_EMPTY is true. NOT inverts the result.
 *
 * Time: dates compare as instants. Calendar operators read the wall clock in the calendar's time zone, so they follow
 * daylight saving (a 09:00–18:00 day stays 09:00–18:00 local on both sides of a change).
 */
export const EXPRESSION_OPERATORS = [
  'EQUALS',
  'NOT_EQUALS',
  'GT',
  'GTE',
  'LT',
  'LTE',
  'BETWEEN',
  'IN',
  'NOT_IN',
  'CONTAINS',
  'NOT_CONTAINS',
  'STARTS_WITH',
  'IS_EMPTY',
  'IS_NOT_EMPTY',
  'CHANGED',
  'CHANGED_FROM',
  'CHANGED_TO',
  'IS_WITHIN_BUSINESS_HOURS',
  'IS_WORKING_DAY',
  'IS_HOLIDAY',
] as const;
export type ExpressionOperator = (typeof EXPRESSION_OPERATORS)[number];
export const MAX_EXPRESSION_DEPTH = 6;
export const MAX_EXPRESSION_LEAVES = 50;

export interface EvaluationScope {
  /** Value at a path, or undefined when missing. */
  get(path: string): JsonValue | undefined;
  /** Value before the triggering change, when the event carried it. */
  previous(path: string): JsonValue | undefined;
  now: Date;
  calendar: Calendar | null;
}

const isObj = (v: unknown): v is JsonObject =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const missing = (v: unknown) => v === undefined || v === null;

export function validateExpression(
  expr: JsonValue | undefined,
  path = 'expression',
  depth = 0,
): Array<{ path: string; message: string; code: string }> {
  const out: Array<{ path: string; message: string; code: string }> = [];
  let leaves = 0;
  const walk = (e: JsonValue | undefined, p: string, d: number) => {
    if (d > MAX_EXPRESSION_DEPTH) {
      out.push({
        path: p,
        code: 'EXPRESSION_TOO_DEEP',
        message: `Nest conditions at most ${MAX_EXPRESSION_DEPTH} deep.`,
      });
      return;
    }
    if (!isObj(e)) {
      out.push({ path: p, code: 'EXPRESSION_INVALID', message: 'Each condition is an object.' });
      return;
    }
    if (e.op === 'AND' || e.op === 'OR') {
      if (!Array.isArray(e.items) || e.items.length === 0)
        out.push({ path: p, code: 'EXPRESSION_INVALID', message: 'A group needs conditions.' });
      else e.items.forEach((x, i) => walk(x, `${p}.items[${i}]`, d + 1));
      return;
    }
    if (e.op === 'NOT') {
      walk(e.item, `${p}.item`, d + 1);
      return;
    }
    leaves++;
    if (
      typeof e.path !== 'string' ||
      !/^(now|task\.[A-Za-z0-9_.-]+|attendance\.[A-Za-z0-9_.]+|event\.(type|data\.[A-Za-z0-9_]+)|trigger\.[A-Za-z0-9_.]+|nodes\.[A-Za-z][A-Za-z0-9_-]*\.[A-Za-z0-9_.]+)$/.test(
        e.path,
      )
    ) {
      out.push({
        path: `${p}.path`,
        code: 'EXPRESSION_PATH_INVALID',
        message: `Unknown value "${String(e.path)}".`,
      });
    }
    if (!EXPRESSION_OPERATORS.includes(e.operator as ExpressionOperator)) {
      out.push({
        path: `${p}.operator`,
        code: 'EXPRESSION_OPERATOR_INVALID',
        message: `Unknown operator "${String(e.operator)}".`,
      });
    }
    if ((e.operator === 'IN' || e.operator === 'NOT_IN') && !Array.isArray(e.value)) {
      out.push({
        path: `${p}.value`,
        code: 'EXPRESSION_VALUE_INVALID',
        message: 'IN compares against a list.',
      });
    }
    if (e.operator === 'BETWEEN' && (missing(e.value) || missing(e.value2))) {
      out.push({
        path: p,
        code: 'EXPRESSION_VALUE_INVALID',
        message: 'BETWEEN needs value and value2.',
      });
    }
    for (const k of ['value', 'value2'] as const) {
      const rv = e[k];
      const bad =
        isObj(rv) &&
        (rv.relative !== 'now' ||
          Object.keys(rv).some((x) => !['relative', 'offsetSeconds'].includes(x)) ||
          (rv.offsetSeconds !== undefined &&
            (typeof rv.offsetSeconds !== 'number' || Math.abs(rv.offsetSeconds) > 365 * 86400)));
      if (bad) {
        out.push({
          path: `${p}.${k}`,
          code: 'EXPRESSION_VALUE_INVALID',
          message: 'A relative time is { relative: "now", offsetSeconds }.',
        });
      }
    }
    const extra = Object.keys(e).filter(
      (k) => !['path', 'operator', 'value', 'value2'].includes(k),
    );
    if (extra.length)
      out.push({
        path: p,
        code: 'EXPRESSION_INVALID',
        message: `Unknown keys: ${extra.join(', ')}.`,
      });
  };
  walk(expr, path, depth);
  if (leaves > MAX_EXPRESSION_LEAVES)
    out.push({
      path,
      code: 'EXPRESSION_TOO_LARGE',
      message: `At most ${MAX_EXPRESSION_LEAVES} conditions.`,
    });
  return out;
}

export function evaluateExpression(expr: JsonValue | undefined, scope: EvaluationScope): boolean {
  if (!isObj(expr)) return false;
  if (expr.op === 'AND')
    return Array.isArray(expr.items) && expr.items.every((x) => evaluateExpression(x, scope));
  if (expr.op === 'OR')
    return Array.isArray(expr.items) && expr.items.some((x) => evaluateExpression(x, scope));
  if (expr.op === 'NOT') return !evaluateExpression(expr.item, scope);
  return evaluateLeaf(expr, scope);
}

function asInstant(v: JsonValue | undefined): number | null {
  if (typeof v === 'number' && Number.isFinite(v)) return null;
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}/.test(v)) return null;
  const t = Date.parse(v);
  return Number.isNaN(t) ? null : t;
}

function compare(a: JsonValue | undefined, b: JsonValue | undefined): number | null {
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  const ta = asInstant(a);
  const tb = asInstant(b);
  if (ta !== null && tb !== null) return ta - tb;
  if (
    typeof a === 'string' &&
    typeof b === 'string' &&
    /^-?\d+(\.\d+)?$/.test(a) &&
    /^-?\d+(\.\d+)?$/.test(b)
  )
    return Number(a) - Number(b);
  return null;
}

const equal = (a: JsonValue | undefined, b: JsonValue | undefined) => {
  if (missing(a) || missing(b)) return missing(a) && missing(b);
  const c = compare(a, b);
  if (c !== null) return c === 0;
  return JSON.stringify(a) === JSON.stringify(b);
};

function calendarParts(at: Date, cal: Calendar) {
  const p = getZonedParts(at, normalizeTimeZone(cal.timezone));
  const iso = `${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`;
  const weekday = new Date(Date.UTC(p.year, p.month - 1, p.day)).getUTCDay() || 7;
  return { iso, weekday, minutes: p.hour * 60 + p.minute };
}
const clockMinutes = (t: string, fallback: number) => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(t || '');
  return m ? Number(m[1]) * 60 + Number(m[2]) : fallback;
};

/** `{ relative: 'now', offsetSeconds }` becomes an ISO instant; anything else is a literal. */
function resolveValue(v: JsonValue | undefined, scope: EvaluationScope): JsonValue | undefined {
  if (isObj(v) && v.relative === 'now') {
    const offset = typeof v.offsetSeconds === 'number' ? v.offsetSeconds : 0;
    return new Date(scope.now.getTime() + offset * 1000).toISOString();
  }
  return v;
}

function evaluateLeaf(raw: JsonObject, scope: EvaluationScope): boolean {
  const leaf: JsonObject = { ...raw };
  if (raw.value !== undefined) leaf.value = resolveValue(raw.value, scope) ?? null;
  if (raw.value2 !== undefined) leaf.value2 = resolveValue(raw.value2, scope) ?? null;
  const path = String(leaf.path);
  const actual = path === 'now' ? scope.now.toISOString() : scope.get(path);
  const v = leaf.value;
  switch (leaf.operator as ExpressionOperator) {
    case 'EQUALS':
      return equal(actual, v);
    case 'NOT_EQUALS':
      return !equal(actual, v);
    case 'GT':
    case 'GTE':
    case 'LT':
    case 'LTE': {
      if (missing(actual)) return false;
      const c = compare(actual, v);
      if (c === null) return false;
      return leaf.operator === 'GT'
        ? c > 0
        : leaf.operator === 'GTE'
          ? c >= 0
          : leaf.operator === 'LT'
            ? c < 0
            : c <= 0;
    }
    case 'BETWEEN': {
      if (missing(actual)) return false;
      const lo = compare(actual, v);
      const hi = compare(actual, leaf.value2);
      return lo !== null && hi !== null && lo >= 0 && hi <= 0;
    }
    case 'IN':
      return !missing(actual) && Array.isArray(v) && v.some((x) => equal(actual, x));
    case 'NOT_IN':
      return missing(actual) || !Array.isArray(v) || !v.some((x) => equal(actual, x));
    case 'CONTAINS':
      if (Array.isArray(actual)) return actual.some((x) => equal(x, v));
      return (
        typeof actual === 'string' &&
        typeof v === 'string' &&
        actual.toLowerCase().includes(v.toLowerCase())
      );
    case 'NOT_CONTAINS':
      if (Array.isArray(actual)) return !actual.some((x) => equal(x, v));
      return !(
        typeof actual === 'string' &&
        typeof v === 'string' &&
        actual.toLowerCase().includes(v.toLowerCase())
      );
    case 'STARTS_WITH':
      return (
        typeof actual === 'string' &&
        typeof v === 'string' &&
        actual.toLowerCase().startsWith(v.toLowerCase())
      );
    case 'IS_EMPTY':
      return missing(actual) || actual === '' || (Array.isArray(actual) && actual.length === 0);
    case 'IS_NOT_EMPTY':
      return !(missing(actual) || actual === '' || (Array.isArray(actual) && actual.length === 0));
    case 'CHANGED': {
      const before = scope.previous(path);
      return before !== undefined && !equal(before, actual);
    }
    case 'CHANGED_FROM': {
      const before = scope.previous(path);
      return before !== undefined && equal(before, v) && !equal(actual, v);
    }
    case 'CHANGED_TO': {
      const before = scope.previous(path);
      return before !== undefined && equal(actual, v) && !equal(before, v);
    }
    case 'IS_WITHIN_BUSINESS_HOURS':
    case 'IS_WORKING_DAY':
    case 'IS_HOLIDAY': {
      const t = path === 'now' ? scope.now.getTime() : asInstant(actual);
      if (t === null || !scope.calendar) return false;
      const cal = scope.calendar;
      const { iso, weekday, minutes } = calendarParts(new Date(t), cal);
      const holiday = cal.holidays.includes(iso);
      if (leaf.operator === 'IS_HOLIDAY') return holiday;
      const working = cal.workingDays.includes(weekday) && !holiday;
      if (leaf.operator === 'IS_WORKING_DAY') return working;
      return (
        working && minutes >= clockMinutes(cal.start, 540) && minutes < clockMinutes(cal.end, 1080)
      );
    }
    default:
      return false;
  }
}

/** The classic `tasks.condition.task_fields` group, with the legacy engine's exact semantics. */
export function evaluateTaskFieldGroup(config: JsonObject, task: Record<string, unknown>): boolean {
  const list = Array.isArray(config.conditions) ? config.conditions : [];
  if (list.length === 0) return true;
  const results = list.map((c) => {
    if (!isObj(c)) return false;
    const field = String(c.field);
    const actual =
      field === 'status'
        ? ((task.status as { name?: string } | null)?.name ?? task.statusId)
        : field === 'statusCategory'
          ? (task.status as { category?: string } | null)?.category
          : field === 'dueDate'
            ? task.dueDate
              ? new Date(task.dueDate as string).toISOString()
              : null
            : task[field];
    const expected = c.value;
    switch (c.operator) {
      case 'EQUALS':
        return actual === expected;
      case 'NOT_EQUALS':
        return actual !== expected;
      case 'CONTAINS':
        return (
          typeof actual === 'string' &&
          typeof expected === 'string' &&
          actual.toLowerCase().includes(expected.toLowerCase())
        );
      case 'DOES_NOT_CONTAIN':
        return (
          typeof actual === 'string' &&
          typeof expected === 'string' &&
          !actual.toLowerCase().includes(expected.toLowerCase())
        );
      case 'IN':
        return Array.isArray(expected) && expected.includes(actual as JsonValue);
      case 'NOT_IN':
        return Array.isArray(expected) ? !expected.includes(actual as JsonValue) : true;
      case 'IS_EMPTY':
        return actual === null || actual === undefined || actual === '';
      case 'IS_NOT_EMPTY':
        return actual !== null && actual !== undefined && actual !== '';
      default:
        return false;
    }
  });
  return config.logicalOperator === 'OR' ? results.some(Boolean) : results.every(Boolean);
}
