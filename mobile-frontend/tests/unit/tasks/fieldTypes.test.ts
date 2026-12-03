/**
 * Unit tests for the 14 custom field type specs and value encoding/decoding.
 */

import {specForType, decodeDisplay, isKnownFieldType, FIELD_TYPES} from '../../../src/features/tasks/fields/fieldTypes';

test('FIELD_TYPES has exactly 14 entries', () => {
  expect(FIELD_TYPES).toHaveLength(14);
});

test('isKnownFieldType recognises all 14 types', () => {
  for (const ft of FIELD_TYPES) {
    expect(isKnownFieldType(ft)).toBe(true);
  }
});

test('isKnownFieldType rejects unknown types', () => {
  expect(isKnownFieldType('UNKNOWN')).toBe(false);
  expect(isKnownFieldType('')).toBe(false);
  expect(isKnownFieldType('select')).toBe(false);
});

test('specForType returns usePicker=false for text-based types', () => {
  for (const ft of ['TEXT', 'TEXTAREA', 'NUMBER', 'CURRENCY', 'PERCENTAGE', 'URL'] as const) {
    expect(specForType(ft).usePicker).toBe(false);
  }
});

test('specForType returns usePicker=true for picker types', () => {
  for (const ft of ['DATE', 'DATETIME', 'CHECKBOX', 'SELECT', 'MULTI_SELECT', 'MEMBER', 'MULTI_MEMBER', 'LABEL'] as const) {
    expect(specForType(ft).usePicker).toBe(true);
  }
});

test('specForType TEXTAREA has multiline=true', () => {
  expect(specForType('TEXTAREA').multiline).toBe(true);
});

test('specForType TEXT has multiline=false', () => {
  expect(specForType('TEXT').multiline).toBe(false);
});

test('specForType returns a sensible fallback for unknown type', () => {
  const spec = specForType('SOME_FUTURE_TYPE');
  expect(spec.inputMode).toBe('text');
  expect(spec.usePicker).toBe(false);
});

test('decodeDisplay: CHECKBOX true → Yes', () => {
  expect(decodeDisplay('CHECKBOX', 'true')).toBe('Yes');
});

test('decodeDisplay: CHECKBOX false → No', () => {
  expect(decodeDisplay('CHECKBOX', 'false')).toBe('No');
});

test('decodeDisplay: SELECT with options', () => {
  const options = [{key: 'high', label: 'High'}, {key: 'low', label: 'Low'}];
  expect(decodeDisplay('SELECT', 'high', options)).toBe('High');
  expect(decodeDisplay('SELECT', 'unknown', options)).toBe('unknown');
});

test('decodeDisplay: MULTI_SELECT with options', () => {
  const options = [{key: 'a', label: 'Alpha'}, {key: 'b', label: 'Beta'}];
  expect(decodeDisplay('MULTI_SELECT', '["a","b"]', options)).toBe('Alpha, Beta');
});

test('decodeDisplay: MULTI_SELECT with invalid JSON returns raw value', () => {
  expect(decodeDisplay('MULTI_SELECT', 'not-json')).toBe('not-json');
});

test('decodeDisplay: empty value returns empty string', () => {
  for (const ft of FIELD_TYPES) {
    expect(decodeDisplay(ft, '')).toBe('');
  }
});

test('decodeDisplay: NUMBER returns raw value', () => {
  expect(decodeDisplay('NUMBER', '42.5')).toBe('42.5');
});

test('decodeDisplay: URL returns raw value', () => {
  expect(decodeDisplay('URL', 'https://example.com')).toBe('https://example.com');
});

test('decodeDisplay: DATE returns raw value', () => {
  expect(decodeDisplay('DATE', '2026-12-25')).toBe('2026-12-25');
});
