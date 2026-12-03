/**
 * 14 custom field types — native control mapping.
 *
 * fieldType → {inputMode, nativeControl, encodeValue, decodeDisplay}
 *
 * All 14 types documented in docs/architecture/CUSTOM_FIELDS_AND_DUE_TIME.md.
 * The fieldType string is kept as-is from the server; unknown future types
 * still parse (FieldDefinitionSchema uses z.string() for fieldType).
 *
 * Value encoding: every write sends a canonical `value` string; the server
 * stores typed mirrors (number_value, date_value, boolean_value, option_keys,
 * member_id) from the canonical form. We never invent or assume the enum strings
 * — they come from FieldDefinitionSchema.options[].key or FieldMemberSchema.id.
 *
 * Matrix (14 rows):
 *  1  TEXT          Plain text input           value = raw text
 *  2  TEXTAREA      Multiline text             value = raw text
 *  3  NUMBER        Numeric keyboard           value = decimal string
 *  4  CURRENCY      Numeric + currency symbol  value = decimal string
 *  5  PERCENTAGE    Numeric 0–100              value = decimal string
 *  6  DATE          Date picker (calendar)     value = YYYY-MM-DD
 *  7  DATETIME      Date + time picker         value = ISO 8601 UTC
 *  8  CHECKBOX      Toggle switch              value = "true" | "false"
 *  9  SELECT        Single option picker       value = option key
 * 10  MULTI_SELECT  Multi option picker        value = JSON array of keys
 * 11  MEMBER        Single member picker       value = userId
 * 12  MULTI_MEMBER  Multi member picker        value = JSON array of userIds
 * 13  LABEL         Label attach/detach        value = JSON array of labelIds
 * 14  URL           URL input                  value = https://...
 */

export const FIELD_TYPES = [
  'TEXT',
  'TEXTAREA',
  'NUMBER',
  'CURRENCY',
  'PERCENTAGE',
  'DATE',
  'DATETIME',
  'CHECKBOX',
  'SELECT',
  'MULTI_SELECT',
  'MEMBER',
  'MULTI_MEMBER',
  'LABEL',
  'URL',
] as const;

export type FieldTypeKey = (typeof FIELD_TYPES)[number];

export function isKnownFieldType(t: string): t is FieldTypeKey {
  return FIELD_TYPES.includes(t as FieldTypeKey);
}

export type InputMode = 'text' | 'numeric' | 'decimal' | 'url' | 'none';

export interface FieldTypeSpec {
  readonly inputMode: InputMode;
  /** true when the control is a custom picker (not a plain TextInput) */
  readonly usePicker: boolean;
  readonly multiline: boolean;
  readonly placeholder: string;
}

const SPECS: Record<FieldTypeKey, FieldTypeSpec> = {
  TEXT:         {inputMode: 'text',    usePicker: false, multiline: false, placeholder: 'Enter text'},
  TEXTAREA:     {inputMode: 'text',    usePicker: false, multiline: true,  placeholder: 'Enter text'},
  NUMBER:       {inputMode: 'decimal', usePicker: false, multiline: false, placeholder: '0'},
  CURRENCY:     {inputMode: 'decimal', usePicker: false, multiline: false, placeholder: '0.00'},
  PERCENTAGE:   {inputMode: 'decimal', usePicker: false, multiline: false, placeholder: '0–100'},
  DATE:         {inputMode: 'none',    usePicker: true,  multiline: false, placeholder: 'Pick a date'},
  DATETIME:     {inputMode: 'none',    usePicker: true,  multiline: false, placeholder: 'Pick date & time'},
  CHECKBOX:     {inputMode: 'none',    usePicker: true,  multiline: false, placeholder: ''},
  SELECT:       {inputMode: 'none',    usePicker: true,  multiline: false, placeholder: 'Pick one'},
  MULTI_SELECT: {inputMode: 'none',    usePicker: true,  multiline: false, placeholder: 'Pick options'},
  MEMBER:       {inputMode: 'none',    usePicker: true,  multiline: false, placeholder: 'Pick a member'},
  MULTI_MEMBER: {inputMode: 'none',    usePicker: true,  multiline: false, placeholder: 'Pick members'},
  LABEL:        {inputMode: 'none',    usePicker: true,  multiline: false, placeholder: 'Pick labels'},
  URL:          {inputMode: 'url',     usePicker: false, multiline: false, placeholder: 'https://'},
};

export function specForType(fieldType: string): FieldTypeSpec {
  return SPECS[fieldType as FieldTypeKey] ?? {inputMode: 'text', usePicker: false, multiline: false, placeholder: 'Enter value'};
}

/** Canonical value → display string (best-effort, no server round-trip). */
export function decodeDisplay(fieldType: string, value: string, options?: Array<{key: string; label: string}>): string {
  if (value === '') {
    return '';
  }
  switch (fieldType as FieldTypeKey) {
    case 'CHECKBOX':
      return value === 'true' ? 'Yes' : 'No';
    case 'SELECT': {
      const opt = options?.find(o => o.key === value);
      return opt?.label ?? value;
    }
    case 'MULTI_SELECT': {
      try {
        const keys: string[] = JSON.parse(value);
        return keys.map(k => options?.find(o => o.key === k)?.label ?? k).join(', ');
      } catch {
        return value;
      }
    }
    case 'MEMBER':
    case 'MULTI_MEMBER':
    case 'LABEL':
      return value;
    default:
      return value;
  }
}
