/** Pure helpers for custom fields. The server repeats every check; these only give faster answers. */

export interface FieldConfig {
  min?: number;
  max?: number;
  precision?: number;
  currency?: string;
  symbol?: string;
  minLength?: number;
  maxLength?: number;
  format?: string;
  mask?: string;
  minDate?: string;
  maxDate?: string;
  requiredRule?: 'ANSWER' | 'CHECKED';
}

export interface FieldOption {
  key: string;
  label: string;
  color?: string;
  isActive?: boolean;
}

export interface FieldLike {
  id?: string;
  name: string;
  fieldType: string;
  isRequired?: boolean;
  config?: FieldConfig;
  options?: FieldOption[];
}

/** The types of the builder, in the order they are offered. */
export const FIELD_TYPES = [
  { id: 'TEXT', label: 'Text', hint: 'One line' },
  { id: 'LONG_TEXT', label: 'Long text', hint: 'Several lines' },
  { id: 'NUMBER', label: 'Number', hint: 'Amounts and counts' },
  { id: 'SINGLE_SELECT', label: 'Dropdown', hint: 'Pick one' },
  { id: 'MULTI_SELECT', label: 'Multi-select', hint: 'Pick several' },
  { id: 'DATE', label: 'Date', hint: 'A day' },
  { id: 'DATETIME', label: 'Date and time', hint: 'A moment' },
  { id: 'CHECKBOX', label: 'Checkbox', hint: 'Yes or no' },
  { id: 'URL', label: 'URL', hint: 'A link' },
  { id: 'EMAIL', label: 'Email', hint: 'An address' },
  { id: 'PHONE', label: 'Phone number', hint: 'A number to call' },
  { id: 'CURRENCY', label: 'Currency', hint: 'Money' },
  { id: 'PERCENTAGE', label: 'Percentage', hint: '0 to 100' },
  { id: 'USER', label: 'Workspace member', hint: 'A person' },
] as const;

/** Types made before the builder; still shown and filled in. */
const OLDER: Record<string, string> = {
  DECIMAL: 'Decimal',
  BOOLEAN_YES_NO: 'Yes or no',
  DEPARTMENT: 'Department',
  PROJECT: 'Project',
  CLIENT: 'Client',
  FILE: 'File',
  RATING: 'Rating',
  DURATION: 'Duration (minutes)',
  FORMULA: 'Formula',
};

export const fieldTypeLabel = (type: string) =>
  FIELD_TYPES.find((t) => t.id === type)?.label || OLDER[type] || type;

export const isNumeric = (t: string) => ['NUMBER', 'DECIMAL', 'CURRENCY', 'PERCENTAGE', 'RATING', 'DURATION'].includes(t);
export const isCheckbox = (t: string) => t === 'CHECKBOX' || t === 'BOOLEAN_YES_NO';
export const isSelect = (t: string) => t === 'SINGLE_SELECT' || t === 'MULTI_SELECT';
export const SAFE_TYPE_CHANGES: Record<string, string[]> = {
  TEXT: ['LONG_TEXT'],
  EMAIL: ['TEXT', 'LONG_TEXT'],
  PHONE: ['TEXT', 'LONG_TEXT'],
  URL: ['LONG_TEXT'],
  CURRENCY: ['NUMBER'],
  PERCENTAGE: ['NUMBER'],
};

export const OPTION_COLORS = ['#2563eb', '#16a34a', '#d97706', '#dc2626', '#7c3aed', '#0891b2', '#db2777', '#64748b'];

export const CURRENCIES = ['INR', 'USD', 'EUR', 'GBP', 'AED', 'SAR', 'AUD', 'CAD', 'SGD', 'JPY', 'CNY', 'CHF', 'ZAR', 'BRL'];

export function parseKeys(raw: string | null | undefined): string[] {
  const text = (raw || '').trim();
  if (!text) return [];
  if (text.startsWith('[')) {
    try {
      const list = JSON.parse(text);
      if (Array.isArray(list)) return list.map(String);
    } catch {
      return [];
    }
  }
  return text.split(',').map((s) => s.trim()).filter(Boolean);
}

/** Zero and "false" are answers. */
export function isEmptyValue(type: string, value: string | null | undefined): boolean {
  if (value === null || value === undefined) return true;
  return type === 'MULTI_SELECT' ? parseKeys(value).length === 0 : value.trim() === '';
}

export function satisfiesRequired(field: FieldLike, value: string | null | undefined): boolean {
  if (field.fieldType === 'FORMULA') return true;
  if (isEmptyValue(field.fieldType, value)) return false;
  return !(isCheckbox(field.fieldType) && field.config?.requiredRule === 'CHECKED' && value !== 'true');
}

const realDate = (text: string) => {
  const m = text.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return false;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3];
};

const MASK: Record<string, RegExp> = { A: /[A-Za-z]/, '9': /\d/, '*': /[A-Za-z0-9]/ };

/** A problem to show beside the input, or null. `stored` is the saved answer: what is unchanged is not judged. */
export function validateField(field: FieldLike, value: string | undefined, stored?: string): string | null {
  const text = (value ?? '').trim();
  const c = field.config || {};
  if (stored !== undefined && text === stored.trim() && !isEmptyValue(field.fieldType, text)) return null;
  if (isEmptyValue(field.fieldType, text)) {
    if (!field.isRequired || field.fieldType === 'FORMULA') return null;
    return isCheckbox(field.fieldType) && c.requiredRule === 'CHECKED' ? 'Tick this box to continue.' : 'This field is required.';
  }
  if (isNumeric(field.fieldType)) {
    if (!/^[+-]?\d{1,18}(\.\d{1,10})?$/.test(text)) return 'Enter a number.';
    const n = Number(text);
    const precision = c.precision ?? (field.fieldType === 'CURRENCY' ? 2 : ['DURATION', 'RATING'].includes(field.fieldType) ? 0 : 10);
    if ((text.split('.')[1] || '').replace(/0+$/, '').length > precision)
      return precision === 0 ? 'Enter a whole number.' : `At most ${precision} decimal places.`;
    const min = c.min ?? (['PERCENTAGE', 'RATING', 'DURATION'].includes(field.fieldType) ? 0 : undefined);
    const max = c.max ?? (field.fieldType === 'PERCENTAGE' ? 100 : field.fieldType === 'RATING' ? 10 : undefined);
    if (min !== undefined && n < min) return `Must be ${min} or more.`;
    if (max !== undefined && n > max) return `Must be ${max} or less.`;
    return null;
  }
  if (isCheckbox(field.fieldType))
    return field.isRequired && c.requiredRule === 'CHECKED' && text !== 'true' ? 'Tick this box to continue.' : null;
  if (isSelect(field.fieldType)) {
    const keys = field.fieldType === 'MULTI_SELECT' ? parseKeys(text) : [text];
    const kept = new Set(field.fieldType === 'MULTI_SELECT' ? parseKeys(stored) : [stored || '']);
    const gone = keys.find((k) => !field.options?.some((o) => o.key === k && (o.isActive !== false || kept.has(k))));
    return gone ? 'One of these options is no longer available.' : null;
  }
  if (field.fieldType === 'DATE' || field.fieldType === 'DATETIME') {
    const day = text.slice(0, 10);
    if (!realDate(day)) return 'Enter a valid date.';
    if (c.minDate && day < c.minDate) return `Must be on or after ${c.minDate}.`;
    if (c.maxDate && day > c.maxDate) return `Must be on or before ${c.maxDate}.`;
    return null;
  }
  if (field.fieldType === 'EMAIL')
    return /^[^\s@<>"]+@[^\s@<>".]+(\.[^\s@<>".]+)+$/.test(text) ? null : 'Enter a valid email address.';
  if (field.fieldType === 'PHONE') {
    const digits = text.replace(/\D/g, '').length;
    return /^\+?[\d\s().-]+$/.test(text) && digits >= 6 && digits <= 15 ? null : 'Enter a valid phone number.';
  }
  if (field.fieldType === 'URL') return safeUrl(text) ? null : 'Enter a link that starts with http:// or https://.';
  if (field.fieldType === 'TEXT' || field.fieldType === 'LONG_TEXT') {
    if (c.minLength && text.length < c.minLength) return `At least ${c.minLength} characters.`;
    const max = c.maxLength ?? (field.fieldType === 'LONG_TEXT' ? 10000 : 500);
    if (text.length > max) return `At most ${max} characters.`;
    const formats: Record<string, [RegExp, string]> = {
      LETTERS: [new RegExp("^[\\p{L}\\s'-]+$", 'u'), 'Letters only.'],
      DIGITS: [/^\d+$/, 'Digits only.'],
      ALPHANUMERIC: [new RegExp('^[\\p{L}\\p{N}\\s]+$', 'u'), 'Letters and numbers only.'],
      UPPERCASE_CODE: [/^[A-Z0-9_-]+$/, 'Capital letters, numbers, - and _ only.'],
    };
    const f = c.format ? formats[c.format] : undefined;
    if (f && !f[0].test(text)) return f[1];
    if (c.format === 'MASK' && c.mask) {
      const ok = c.mask.length === text.length && Array.from(c.mask).every((m, i) => (MASK[m] ? MASK[m].test(text[i]) : m === text[i]));
      if (!ok) return `Must look like ${c.mask} (A letter, 9 digit, * either).`;
    }
  }
  return null;
}

/** Only web links become clickable. */
export function safeUrl(value: string): string | null {
  try {
    const u = new URL(value);
    return /^https?:$/.test(u.protocol) && u.hostname && !/\s/.test(value) ? u.href : null;
  } catch {
    return null;
  }
}

export function formatNumber(field: FieldLike, value: string): string {
  const n = Number(value);
  if (!Number.isFinite(n)) return value;
  const c = field.config || {};
  if (field.fieldType === 'CURRENCY' && c.currency) {
    try {
      return new Intl.NumberFormat(undefined, {
        style: 'currency',
        currency: c.currency,
        minimumFractionDigits: c.precision ?? 2,
        maximumFractionDigits: c.precision ?? 2,
      }).format(n);
    } catch {
      return `${c.currency} ${value}`;
    }
  }
  const plain = new Intl.NumberFormat(undefined, { maximumFractionDigits: 10 }).format(n);
  if (field.fieldType === 'CURRENCY') return `${c.symbol || ''}${plain}`;
  return field.fieldType === 'PERCENTAGE' ? `${plain}%` : plain;
}

export function formatFieldDate(type: string, value: string, timezone: string): string {
  if (type === 'DATE') {
    const d = new Date(`${value.slice(0, 10)}T00:00:00Z`);
    return Number.isNaN(d.getTime()) ? value : d.toLocaleDateString(undefined, { dateStyle: 'medium', timeZone: 'UTC' });
  }
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  try {
    return d.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short', timeZone: timezone });
  } catch {
    return d.toLocaleString();
  }
}

/** An exact moment as the value of a date and time input in the workspace's zone. */
export function toLocalInput(value: string, timezone: string): string {
  if (!value || !/(Z|[+-]\d{2}:?\d{2})$/i.test(value)) return value ? value.slice(0, 16) : '';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', {
      timeZone: timezone || 'UTC',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(d)
      .map((x) => [x.type, x.value]),
  );
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
}

/**
 * Answers of the new-task form after its fields changed: what the person typed stays, new fields start with their
 * default. `touched` are fields the person edited, so a cleared default is not filled in again.
 */
export function withDefaults(
  fields: Array<{ id: string; initialValue?: string }>,
  values: Record<string, string>,
  touched: Set<string>,
): Record<string, string> {
  const next = { ...values };
  for (const f of fields) {
    if (!touched.has(f.id) && isEmptyValue('TEXT', next[f.id]) && f.initialValue) next[f.id] = f.initialValue;
  }
  return next;
}

/** Answers to send for the fields shown. A cleared default is sent as empty so the server does not add it back. */
export function answersFor(
  fields: Array<{ id: string; initialValue?: string; canEdit?: boolean }>,
  values: Record<string, string>,
): Array<{ customFieldId: string; value: string }> {
  return fields
    .filter((f) => f.canEdit !== false)
    .map((f) => ({ customFieldId: f.id, value: values[f.id] ?? '', hadDefault: Boolean(f.initialValue) }))
    .filter((v) => v.value !== '' || v.hadDefault)
    .map(({ customFieldId, value }) => ({ customFieldId, value }));
}

/** `19:00` as people say it: 7 PM, 4:30 PM. */
export function timeLabel(hhmm: string | null | undefined): string {
  const m = (hhmm || '').match(/^(\d{2}):(\d{2})$/);
  if (!m) return '';
  const h = Number(m[1]);
  return `${h % 12 || 12}${m[2] === '00' ? '' : `:${m[2]}`} ${h < 12 ? 'AM' : 'PM'}`;
}

export const DUE_TIME_CHOICES = ['09:00', '12:00', '15:00', '17:00', '19:00'];

export function dueSourceLabel(source: string): string {
  return (
    {
      PERSONAL: 'from your personal setting',
      WORKSPACE: 'from the workspace setting',
      PROJECT: 'from the project setting',
      DEPARTMENT: 'from the department setting',
      TEMPLATE: 'from the template',
    }[source] || 'the standard time'
  );
}

/** Which columns a custom field filter may use, by type. */
export function filterOperators(type: string): Array<{ id: string; label: string; needsValue: boolean }> {
  const presence = [
    { id: 'NOT_EMPTY', label: 'Is filled in', needsValue: false },
    { id: 'EMPTY', label: 'Is empty', needsValue: false },
  ];
  if (isCheckbox(type)) return [{ id: 'EQUALS', label: 'Is', needsValue: true }, ...presence];
  if (isSelect(type) || type === 'USER') return [{ id: 'ANY_OF', label: 'Is any of', needsValue: true }, { id: 'NOT_EQUALS', label: 'Is not', needsValue: true }, ...presence];
  if (isNumeric(type))
    return [
      { id: 'EQUALS', label: 'Equals', needsValue: true },
      { id: 'GTE', label: 'At least', needsValue: true },
      { id: 'LTE', label: 'At most', needsValue: true },
      ...presence,
    ];
  if (type === 'DATE' || type === 'DATETIME')
    return [
      { id: 'EQUALS', label: 'On', needsValue: true },
      { id: 'BEFORE', label: 'Before', needsValue: true },
      { id: 'AFTER', label: 'After', needsValue: true },
      ...presence,
    ];
  return [{ id: 'CONTAINS', label: 'Contains', needsValue: true }, { id: 'EQUALS', label: 'Is exactly', needsValue: true }, ...presence];
}
