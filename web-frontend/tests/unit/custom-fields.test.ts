import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  answersFor, filterOperators, isEmptyValue, parseKeys, safeUrl, satisfiesRequired, timeLabel, toLocalInput, validateField, withDefaults,
} from '../../src/lib/tasks/custom-fields.ts';

const f = (fieldType: string, extra: any = {}) => ({ name: 'F', fieldType, ...extra });

describe('custom field values', () => {
  it('treats zero and "false" as answers, and empty lists as empty', () => {
    assert.equal(isEmptyValue('NUMBER', '0'), false);
    assert.equal(isEmptyValue('CHECKBOX', 'false'), false);
    assert.equal(isEmptyValue('MULTI_SELECT', '[]'), true);
    assert.equal(isEmptyValue('TEXT', '  '), true);
    assert.deepEqual(parseKeys('["a","b"]'), ['a', 'b']);
  });
  it('tells an answered checkbox from a ticked one', () => {
    assert.equal(satisfiesRequired(f('CHECKBOX', { config: { requiredRule: 'ANSWER' } }), 'false'), true);
    assert.equal(satisfiesRequired(f('CHECKBOX', { config: { requiredRule: 'CHECKED' } }), 'false'), false);
    assert.match(validateField(f('CHECKBOX', { isRequired: true, config: { requiredRule: 'CHECKED' } }), 'false') || '', /Tick/);
  });
  it('checks values by type', () => {
    const bad: Array<[any, string]> = [
      [f('NUMBER', { config: { min: 1 } }), '0'],
      [f('NUMBER', { config: { precision: 0 } }), '1.5'],
      [f('NUMBER'), '1e3'],
      [f('PERCENTAGE'), '101'],
      [f('DATE'), '2026-02-30'],
      [f('DATE', { config: { maxDate: '2026-01-01' } }), '2026-01-02'],
      [f('EMAIL'), 'a@b'],
      [f('PHONE'), 'call'],
      [f('URL'), 'javascript:alert(1)'],
      [f('SINGLE_SELECT', { options: [{ key: 'a', label: 'A', isActive: false }] }), 'a'],
      [f('TEXT', { config: { format: 'MASK', mask: 'AA-9' } }), 'A1-9'],
      [f('TEXT', { isRequired: true }), ' '],
    ];
    for (const [field, v] of bad) assert.ok(validateField(field, v), `${field.fieldType} ${v}`);
    for (const [field, v] of [[f('NUMBER', { isRequired: true }), '0'], [f('TEXT'), ''], [f('URL'), 'https://a.co'], [f('DATE'), '2028-02-29']] as Array<[any, string]>)
      assert.equal(validateField(field, v), null);
    // An archived choice already on the task may stay
    assert.equal(validateField(f('SINGLE_SELECT', { options: [{ key: 'a', label: 'A', isActive: false }] }), 'a', 'a'), null);
  });
  it('only makes web links clickable', () => {
    assert.equal(safeUrl('javascript:alert(1)'), null);
    assert.equal(safeUrl('https://example.com'), 'https://example.com/');
  });
});

describe('the new task form', () => {
  const fields = [{ id: 'a', initialValue: 'x' }, { id: 'b' }];
  it('fills defaults without replacing what was typed or cleared', () => {
    assert.deepEqual(withDefaults(fields, {}, new Set()), { a: 'x' });
    assert.deepEqual(withDefaults(fields, { a: 'mine' }, new Set(['a'])), { a: 'mine' });
    assert.deepEqual(withDefaults(fields, { a: '' }, new Set(['a'])), { a: '' });
  });
  it('sends shown fields only, and says when a default was cleared', () => {
    assert.deepEqual(answersFor([...fields, { id: 'c', canEdit: false }], { a: '', b: '0', c: 'z', gone: 'q' }), [
      { customFieldId: 'a', value: '' },
      { customFieldId: 'b', value: '0' },
    ]);
  });
  it('shows moments in the workspace zone and times as people say them', () => {
    assert.equal(toLocalInput('2026-12-15T13:30:00.000Z', 'Asia/Kolkata'), '2026-12-15T19:00');
    assert.equal(timeLabel('19:00'), '7 PM');
    assert.equal(timeLabel('00:05'), '12:05 AM');
    assert.equal(timeLabel('12:00'), '12 PM');
    assert.ok(filterOperators('NUMBER').some((o) => o.id === 'GTE'));
  });
});
