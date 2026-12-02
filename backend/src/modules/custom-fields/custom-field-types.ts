import { isValidTimeZone, zonedWallClockToUtc } from '../../common/utils/timezone-date.util';

/**
 * One definition of every field type: how a value is checked, stored, shown, sorted and filtered.
 * A new type is added here and gets its own input in the web app; the database does not change.
 */

export type FieldKind =
  | 'text'
  | 'number'
  | 'boolean'
  | 'option'
  | 'options'
  | 'date'
  | 'datetime'
  | 'member'
  | 'reference'
  | 'computed';

export const FIELD_KINDS: Record<string, FieldKind> = {
  TEXT: 'text',
  LONG_TEXT: 'text',
  NUMBER: 'number',
  DECIMAL: 'number',
  CURRENCY: 'number',
  PERCENTAGE: 'number',
  RATING: 'number',
  DURATION: 'number',
  CHECKBOX: 'boolean',
  BOOLEAN_YES_NO: 'boolean',
  SINGLE_SELECT: 'option',
  MULTI_SELECT: 'options',
  DATE: 'date',
  DATETIME: 'datetime',
  EMAIL: 'text',
  PHONE: 'text',
  URL: 'text',
  USER: 'member',
  DEPARTMENT: 'reference',
  PROJECT: 'reference',
  CLIENT: 'reference',
  FILE: 'text',
  FORMULA: 'computed',
};

export const kindOf = (fieldType: string): FieldKind => FIELD_KINDS[fieldType] || 'text';
export const hasOptions = (fieldType: string) => ['option', 'options'].includes(kindOf(fieldType));

export const TEXT_FORMATS = ['NONE', 'LETTERS', 'DIGITS', 'ALPHANUMERIC', 'UPPERCASE_CODE', 'MASK'] as const;
export const CHECKBOX_RULES = ['ANSWER', 'CHECKED'] as const;

export interface FieldConfig {
  min?: number;
  max?: number;
  precision?: number;
  currency?: string;
  symbol?: string;
  minLength?: number;
  maxLength?: number;
  format?: (typeof TEXT_FORMATS)[number];
  mask?: string;
  minDate?: string;
  maxDate?: string;
  requiredRule?: (typeof CHECKBOX_RULES)[number];
}

export interface FieldOption {
  key: string;
  label: string;
  color?: string;
  isActive?: boolean;
}

export interface FieldShape {
  id?: string;
  name: string;
  fieldType: string;
  isRequired?: boolean;
  config: FieldConfig;
  options: FieldOption[];
}

/** What validation needs to know about the workspace. */
export interface ValueContext {
  timezone: string;
  memberIds?: Set<string>;
  referenceIds?: Set<string>;
  /** Values already stored on the task: a since archived choice or a former member may stay, but not be added. */
  keep?: string[];
}

export class FieldValueError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export interface TypedValue {
  value: string;
  numberValue: string | null;
  dateValue: Date | null;
  booleanValue: boolean | null;
  optionKeys: string[];
  memberId: string | null;
}

const typed = (value: string, extra: Partial<TypedValue> = {}): TypedValue => ({
  value,
  numberValue: null,
  dateValue: null,
  booleanValue: null,
  optionKeys: [],
  memberId: null,
  ...extra,
});

const TRUE = new Set(['true', 'yes', '1']);
const FALSE = new Set(['false', 'no', '0']);

/** Dropdown keys from `["a","b"]`, or the older `a,b`. */
export function parseKeys(raw: string | null | undefined): string[] {
  const text = (raw || '').trim();
  if (!text) return [];
  if (text.startsWith('[')) {
    try {
      const list = JSON.parse(text);
      if (Array.isArray(list)) return [...new Set(list.map((x) => String(x).trim()).filter(Boolean))];
    } catch {
      // Not JSON: read as the older format
    }
  }
  return [...new Set(text.split(',').map((s) => s.trim()).filter(Boolean))];
}

/** Zero and "false" are answers; empty text and an empty list are not. */
export function isEmptyValue(fieldType: string, raw: string | null | undefined): boolean {
  if (raw === null || raw === undefined) return true;
  const text = String(raw).trim();
  if (kindOf(fieldType) === 'options') return parseKeys(text).length === 0;
  return text === '';
}

/** Whether a required field is answered. A checkbox that must be ticked is only answered by a tick. */
export function satisfiesRequired(field: FieldShape, raw: string | null | undefined): boolean {
  if (kindOf(field.fieldType) === 'computed') return true;
  if (isEmptyValue(field.fieldType, raw)) return false;
  if (kindOf(field.fieldType) === 'boolean' && field.config.requiredRule === 'CHECKED') {
    return TRUE.has(String(raw).trim().toLowerCase());
  }
  return true;
}

function realDate(text: string): boolean {
  const m = text.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return false;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return +m[1] >= 1900 && +m[1] <= 2200 && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3];
}

/** `2026-12-15T16:30` is wall-clock time in the workspace; with Z or an offset it is an exact moment. */
export function parseMoment(text: string, timezone: string): Date | null {
  const local = text.match(/^(\d{4}-\d{2}-\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?$/);
  if (local) {
    if (!realDate(local[1]) || +local[2] > 23 || +local[3] > 59 || +(local[4] || 0) > 59) return null;
    const [y, m, d] = local[1].split('-').map(Number);
    return zonedWallClockToUtc(y, m, d, +local[2], +local[3], +(local[4] || 0), isValidTimeZone(timezone) ? timezone : 'UTC');
  }
  if (!/^\d{4}-\d{2}-\d{2}T[\d:.]+(Z|[+-]\d{2}:?\d{2})$/i.test(text)) return null;
  const at = new Date(text);
  return Number.isNaN(at.getTime()) || !realDate(text.slice(0, 10)) ? null : at;
}

const MASK: Record<string, RegExp> = { A: /[A-Za-z]/, '9': /\d/, '*': /[A-Za-z0-9]/ };

function matchesMask(mask: string, text: string): boolean {
  return (
    mask.length === text.length &&
    [...mask].every((m, i) => (MASK[m] ? MASK[m].test(text[i]) : m === text[i]))
  );
}

function checkText(field: FieldShape, text: string) {
  const c = field.config;
  const max = c.maxLength ?? (field.fieldType === 'LONG_TEXT' ? 10000 : 500);
  if (c.minLength && text.length < c.minLength)
    throw new FieldValueError('TEXT_TOO_SHORT', `"${field.name}" needs at least ${c.minLength} characters.`);
  if (text.length > max)
    throw new FieldValueError('TEXT_TOO_LONG', `"${field.name}" can have at most ${max} characters.`);
  const formats: Record<string, [RegExp, string]> = {
    LETTERS: [/^[\p{L}\s'-]+$/u, 'letters only'],
    DIGITS: [/^\d+$/, 'digits only'],
    ALPHANUMERIC: [/^[\p{L}\p{N}\s]+$/u, 'letters and numbers only'],
    UPPERCASE_CODE: [/^[A-Z0-9_-]+$/, 'capital letters, numbers, - and _ only'],
  };
  const f = c.format ? formats[c.format] : undefined;
  if (f && !f[0].test(text)) throw new FieldValueError('TEXT_FORMAT', `"${field.name}" must use ${f[1]}.`);
  if (c.format === 'MASK' && c.mask && !matchesMask(c.mask, text))
    throw new FieldValueError('TEXT_FORMAT', `"${field.name}" must look like ${c.mask} (A letter, 9 digit, * either).`);
}

function checkNumber(field: FieldShape, text: string): TypedValue {
  const plain = text.replace(/^\+/, '');
  if (!/^-?\d{1,18}(\.\d{1,10})?$/.test(plain))
    throw new FieldValueError('INVALID_NUMBER_VALUE', `"${field.name}" must be a number.`);
  const n = Number(plain);
  const c = field.config;
  const precision =
    c.precision ?? (field.fieldType === 'CURRENCY' ? 2 : ['DURATION', 'RATING'].includes(field.fieldType) ? 0 : 10);
  const decimals = (plain.split('.')[1] || '').replace(/0+$/, '').length;
  if (decimals > precision)
    throw new FieldValueError(
      'NUMBER_PRECISION',
      precision === 0
        ? `"${field.name}" must be a whole number.`
        : `"${field.name}" can have at most ${precision} decimal places.`,
    );
  const floor = c.min ?? (['PERCENTAGE', 'RATING', 'DURATION'].includes(field.fieldType) ? 0 : undefined);
  const ceiling = c.max ?? (field.fieldType === 'PERCENTAGE' ? 100 : field.fieldType === 'RATING' ? 10 : undefined);
  if (floor !== undefined && n < floor)
    throw new FieldValueError(
      field.fieldType === 'PERCENTAGE' ? 'INVALID_PERCENTAGE_VALUE' : 'NUMBER_TOO_SMALL',
      `"${field.name}" must be ${floor} or more.`,
    );
  if (ceiling !== undefined && n > ceiling)
    throw new FieldValueError(
      field.fieldType === 'PERCENTAGE' ? 'INVALID_PERCENTAGE_VALUE' : 'NUMBER_TOO_LARGE',
      `"${field.name}" must be ${ceiling} or less.`,
    );
  const [whole, frac = ''] = plain.split('.');
  const clean = `${whole.replace(/^(-?)0+(?=\d)/, '$1')}${frac.replace(/0+$/, '') ? `.${frac.replace(/0+$/, '')}` : ''}`;
  const value = Number(clean) === 0 ? '0' : clean;
  return typed(value, { numberValue: value });
}

function checkDateLimits(field: FieldShape, day: string) {
  const { minDate, maxDate } = field.config;
  if (minDate && day < minDate) throw new FieldValueError('DATE_TOO_EARLY', `"${field.name}" must be on or after ${minDate}.`);
  if (maxDate && day > maxDate) throw new FieldValueError('DATE_TOO_LATE', `"${field.name}" must be on or before ${maxDate}.`);
}

export function dayIn(at: Date, timezone: string): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: isValidTimeZone(timezone) ? timezone : 'UTC',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(at);
}

/** Checks one answer and returns the form it is stored in. `null` means the answer was cleared. */
export function normalizeValue(field: FieldShape, raw: string | null | undefined, ctx: ValueContext): TypedValue | null {
  if (kindOf(field.fieldType) === 'computed')
    throw new FieldValueError('FIELD_READ_ONLY', `"${field.name}" is calculated and cannot be edited.`);
  if (isEmptyValue(field.fieldType, raw)) return null;
  const text = String(raw).trim();
  const keep = new Set(ctx.keep || []);

  switch (kindOf(field.fieldType)) {
    case 'number':
      return checkNumber(field, text);
    case 'boolean': {
      const low = text.toLowerCase();
      if (!TRUE.has(low) && !FALSE.has(low))
        throw new FieldValueError('INVALID_BOOLEAN_VALUE', `"${field.name}" must be yes or no.`);
      return typed(TRUE.has(low) ? 'true' : 'false', { booleanValue: TRUE.has(low) });
    }
    case 'option':
    case 'options': {
      const many = kindOf(field.fieldType) === 'options';
      const keys = many ? parseKeys(text) : [text];
      for (const key of keys) {
        const option = field.options.find((o) => o.key === key);
        if (!option)
          throw new FieldValueError(
            many ? 'INVALID_MULTI_SELECT_OPTION' : 'INVALID_SELECT_OPTION',
            `"${field.name}" has no such option.`,
          );
        if (option.isActive === false && !keep.has(key))
          throw new FieldValueError('ARCHIVED_OPTION', `"${option.label}" is no longer available for "${field.name}".`);
      }
      const order = new Map(field.options.map((o, i) => [o.key, i]));
      keys.sort((a, b) => (order.get(a) ?? 0) - (order.get(b) ?? 0));
      return typed(many ? JSON.stringify(keys) : keys[0], { optionKeys: keys });
    }
    case 'date': {
      const day = realDate(text) ? text : /^\d{4}-\d{2}-\d{2}T00:00:00(\.000)?Z$/.test(text) ? text.slice(0, 10) : '';
      if (!realDate(day)) throw new FieldValueError('INVALID_DATE_VALUE', `"${field.name}" must be a valid date.`);
      checkDateLimits(field, day);
      return typed(day, { dateValue: new Date(`${day}T00:00:00.000Z`) });
    }
    case 'datetime': {
      const at = parseMoment(text, ctx.timezone);
      if (!at) throw new FieldValueError('INVALID_DATE_VALUE', `"${field.name}" must be a valid date and time.`);
      checkDateLimits(field, dayIn(at, ctx.timezone));
      return typed(at.toISOString(), { dateValue: at });
    }
    case 'member':
      if (!keep.has(text) && !ctx.memberIds?.has(text))
        throw new FieldValueError('INVALID_MEMBER', `"${field.name}" must be an active member of this workspace.`);
      return typed(text, { memberId: text });
    case 'reference':
      if (!keep.has(text) && !ctx.referenceIds?.has(text))
        throw new FieldValueError('INVALID_REFERENCE', `"${field.name}" must name a record of this workspace.`);
      return typed(text);
    default:
      break;
  }

  if (field.fieldType === 'EMAIL') {
    if (text.length > 254 || !/^[^\s@<>"]+@[^\s@<>".]+(\.[^\s@<>".]+)+$/.test(text))
      throw new FieldValueError('INVALID_EMAIL_VALUE', `"${field.name}" must be a valid email address.`);
    return typed(text);
  }
  if (field.fieldType === 'PHONE') {
    const digits = text.replace(/\D/g, '').length;
    if (!/^\+?[\d\s().-]+$/.test(text) || digits < 6 || digits > 15)
      throw new FieldValueError('INVALID_PHONE_VALUE', `"${field.name}" must be a valid phone number.`);
    return typed(text);
  }
  if (field.fieldType === 'URL') {
    let ok = false;
    try {
      const u = new URL(text);
      ok = /^https?:$/.test(u.protocol) && Boolean(u.hostname) && !/\s/.test(text) && text.length <= 2048;
    } catch {
      ok = false;
    }
    if (!ok)
      throw new FieldValueError('INVALID_URL_VALUE', `"${field.name}" must be a link that starts with http:// or https://.`);
    return typed(text);
  }
  checkText(field, text);
  return typed(text);
}

/** Keeps only the settings a type understands and refuses contradictions. */
export function normalizeConfig(fieldType: string, raw: Record<string, unknown> | null | undefined): FieldConfig {
  const c = (raw || {}) as Record<string, unknown>;
  const out: FieldConfig = {};
  const bad = (message: string): never => {
    throw new FieldValueError('INVALID_FIELD_CONFIGURATION', message);
  };
  const num = (key: 'min' | 'max') => {
    if (c[key] === undefined || c[key] === null || c[key] === '') return;
    const n = Number(c[key]);
    if (!Number.isFinite(n) || Math.abs(n) > 1e15) bad(`${key === 'min' ? 'Minimum' : 'Maximum'} must be a number.`);
    out[key] = n;
  };
  const int = (key: 'precision' | 'minLength' | 'maxLength', lo: number, hi: number, label: string) => {
    if (c[key] === undefined || c[key] === null || c[key] === '') return;
    const n = Number(c[key]);
    if (!Number.isInteger(n) || n < lo || n > hi) bad(`${label} must be a whole number from ${lo} to ${hi}.`);
    out[key] = n;
  };
  const kind = kindOf(fieldType);

  if (kind === 'number') {
    num('min');
    num('max');
    if (out.min !== undefined && out.max !== undefined && out.min > out.max) bad('Minimum cannot be larger than maximum.');
    int('precision', 0, 10, 'Decimal places');
    if (fieldType === 'CURRENCY') {
      const code = String(c.currency || '').toUpperCase();
      if (code) {
        if (!/^[A-Z]{3}$/.test(code)) bad('Currency must be a three-letter code, such as INR.');
        out.currency = code;
      } else if (c.symbol) out.symbol = String(c.symbol).slice(0, 4);
    }
  }
  if (fieldType === 'TEXT' || fieldType === 'LONG_TEXT') {
    const hi = fieldType === 'TEXT' ? 500 : 10000;
    int('minLength', 0, hi, 'Minimum length');
    int('maxLength', 1, hi, 'Maximum length');
    if (out.minLength !== undefined && out.maxLength !== undefined && out.minLength > out.maxLength)
      bad('Minimum length cannot be larger than maximum length.');
    if (c.format && c.format !== 'NONE') {
      if (!(TEXT_FORMATS as readonly string[]).includes(String(c.format))) bad('Unknown text format.');
      out.format = c.format as FieldConfig['format'];
      if (out.format === 'MASK') {
        const mask = String(c.mask || '').trim();
        if (!mask || mask.length > 40) bad('Enter a pattern of at most 40 characters.');
        out.mask = mask;
      }
    }
  }
  if (kind === 'date' || kind === 'datetime') {
    for (const key of ['minDate', 'maxDate'] as const) {
      if (!c[key]) continue;
      if (!realDate(String(c[key]))) bad('Date limits must be valid dates.');
      out[key] = String(c[key]);
    }
    if (out.minDate && out.maxDate && out.minDate > out.maxDate) bad('Earliest date cannot be after the latest date.');
  }
  if (kind === 'boolean') {
    const rule = String(c.requiredRule || 'ANSWER');
    if (!(CHECKBOX_RULES as readonly string[]).includes(rule)) bad('Unknown checkbox rule.');
    out.requiredRule = rule as FieldConfig['requiredRule'];
  }
  return out;
}

/** Type changes that keep every stored value valid. Anything else is refused once values exist. */
const SAFE_CHANGES: Record<string, string[]> = {
  TEXT: ['LONG_TEXT'],
  EMAIL: ['TEXT', 'LONG_TEXT'],
  PHONE: ['TEXT', 'LONG_TEXT'],
  URL: ['LONG_TEXT'],
  NUMBER: ['DECIMAL'],
  DECIMAL: ['NUMBER'],
  CURRENCY: ['NUMBER', 'DECIMAL'],
  PERCENTAGE: ['NUMBER', 'DECIMAL'],
  RATING: ['NUMBER', 'DECIMAL'],
  DURATION: ['NUMBER', 'DECIMAL'],
  CHECKBOX: ['BOOLEAN_YES_NO'],
  BOOLEAN_YES_NO: ['CHECKBOX'],
};
export const isSafeTypeChange = (from: string, to: string) => from === to || (SAFE_CHANGES[from] || []).includes(to);

export interface DisplayLookups {
  members?: Map<string, string>;
  references?: Map<string, string>;
  timezone?: string;
}

/** Plain text for history, reports and messages. */
export function displayValue(field: FieldShape, value: string | null | undefined, look: DisplayLookups = {}): string {
  if (isEmptyValue(field.fieldType, value)) return '';
  const text = String(value);
  const label = (key: string) => field.options.find((o) => o.key === key)?.label || key;
  switch (kindOf(field.fieldType)) {
    case 'boolean':
      return TRUE.has(text.toLowerCase()) ? 'Yes' : 'No';
    case 'option':
      return label(text);
    case 'options':
      return parseKeys(text).map(label).join(', ');
    case 'member':
      return look.members?.get(text) || 'Former member';
    case 'reference':
      return look.references?.get(text) || text;
    case 'datetime': {
      const at = new Date(text);
      if (Number.isNaN(at.getTime())) return text;
      const tz = look.timezone && isValidTimeZone(look.timezone) ? look.timezone : 'UTC';
      const time = new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hour12: false }).format(at);
      return `${dayIn(at, tz)} ${time}`;
    }
    case 'number': {
      if (field.fieldType === 'PERCENTAGE') return `${text}%`;
      if (field.fieldType === 'CURRENCY') {
        const mark = field.config.currency || field.config.symbol;
        return mark ? `${mark} ${text}` : text;
      }
      return text;
    }
    default:
      return text;
  }
}

/** Orders two stored values; empty ones go last whichever way the list is sorted. */
export function compareValues(field: FieldShape, a: string | undefined, b: string | undefined, dir: 1 | -1, look: DisplayLookups = {}): number {
  const ea = isEmptyValue(field.fieldType, a);
  const eb = isEmptyValue(field.fieldType, b);
  if (ea || eb) return ea === eb ? 0 : ea ? 1 : -1;
  const kind = kindOf(field.fieldType);
  if (kind === 'number') return (Number(a) - Number(b)) * dir;
  if (kind === 'option' || kind === 'options') {
    const rank = (v: string) => field.options.findIndex((o) => o.key === (kind === 'options' ? parseKeys(v)[0] : v));
    const d = rank(a!) - rank(b!);
    if (d !== 0) return d * dir;
  }
  return displayValue(field, a, look).localeCompare(displayValue(field, b, look), undefined, { numeric: true }) * dir;
}

export const FILTER_OPERATORS = [
  'EQUALS', 'NOT_EQUALS', 'CONTAINS', 'ANY_OF', 'GT', 'GTE', 'LT', 'LTE', 'BEFORE', 'AFTER', 'EMPTY', 'NOT_EMPTY',
] as const;

export function matchesFilter(
  field: FieldShape,
  stored: string | undefined,
  operator: string | undefined,
  wanted: string | undefined,
  look: DisplayLookups = {},
): boolean {
  const empty = isEmptyValue(field.fieldType, stored);
  const op = operator || 'EQUALS';
  if (op === 'EMPTY') return empty;
  if (op === 'NOT_EMPTY' || wanted === undefined || wanted === '') return !empty;
  const kind = kindOf(field.fieldType);
  if (kind === 'boolean') {
    const yes = !empty && TRUE.has(String(stored).toLowerCase());
    const same = yes === TRUE.has(wanted.toLowerCase());
    return op === 'NOT_EQUALS' ? !same : same;
  }
  if (empty) return op === 'NOT_EQUALS';
  const has = String(stored);
  if (kind === 'option' || kind === 'options') {
    const mine = kind === 'options' ? parseKeys(has) : [has];
    if (op === 'CONTAINS') {
      // A choice can be named by its key or by part of its label
      return mine.includes(wanted) || displayValue(field, has).toLowerCase().includes(wanted.toLowerCase());
    }
    const any = parseKeys(wanted).some((k) => mine.includes(k));
    return op === 'NOT_EQUALS' ? !any : any;
  }
  if (kind === 'number') {
    const [x, y] = [Number(has), Number(wanted)];
    if (!Number.isFinite(y)) return false;
    if (op === 'GT') return x > y;
    if (op === 'GTE') return x >= y;
    if (op === 'LT') return x < y;
    if (op === 'LTE') return x <= y;
    if (op === 'NOT_EQUALS') return x !== y;
    if (op === 'CONTAINS') return has.includes(wanted);
    return x === y;
  }
  if (kind === 'date' || kind === 'datetime') {
    const day = kind === 'date' ? has.slice(0, 10) : dayIn(new Date(has), look.timezone || 'UTC');
    const w = wanted.slice(0, 10);
    if (op === 'BEFORE' || op === 'LT') return day < w;
    if (op === 'AFTER' || op === 'GT') return day > w;
    if (op === 'LTE') return day <= w;
    if (op === 'GTE') return day >= w;
    if (op === 'NOT_EQUALS') return day !== w;
    return day === w;
  }
  if (kind === 'member' || kind === 'reference') {
    const any = parseKeys(wanted).includes(has);
    return op === 'NOT_EQUALS' ? !any : any;
  }
  const [h, w] = [has.toLowerCase(), wanted.toLowerCase()];
  if (op === 'CONTAINS') return h.includes(w);
  if (op === 'NOT_EQUALS') return h !== w;
  return h === w;
}
