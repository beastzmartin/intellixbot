import { locationLabelPayload, parseScan, SCAN_MAX_LENGTH } from '../../src/modules/inventory/scan/scan-code';

/** Master Prompt 05 — every scanned value is untrusted input. */
describe('parseScan (Master Prompt 05 scanner)', () => {
  const WS = '11111111-1111-4111-8111-111111111111';
  const ITEM = '22222222-2222-4222-8222-222222222222';
  const VAR = '33333333-3333-4333-8333-333333333333';

  it('rejects empty, oversize and control-character input', () => {
    expect(parseScan('')).toEqual({ kind: 'INVALID', reason: 'EMPTY' });
    expect(parseScan('   \r\n')).toEqual({ kind: 'INVALID', reason: 'EMPTY' });
    expect(parseScan(undefined)).toEqual({ kind: 'INVALID', reason: 'EMPTY' });
    expect(parseScan(12345 as any)).toEqual({ kind: 'INVALID', reason: 'EMPTY' });
    expect(parseScan('A'.repeat(SCAN_MAX_LENGTH + 1))).toEqual({ kind: 'INVALID', reason: 'TOO_LONG' });
    expect(parseScan('AB\u0000CD')).toEqual({ kind: 'INVALID', reason: 'CONTROL_CHARACTERS' });
    expect(parseScan('AB\u0007CD')).toEqual({ kind: 'INVALID', reason: 'CONTROL_CHARACTERS' });
  });

  it('accepts keyboard-wedge suffixes and strips the GS1 group separator', () => {
    expect(parseScan('8901234567890\r\n')).toEqual({ kind: 'CODE', raw: '8901234567890', upper: '8901234567890' });
    expect(parseScan('ABC\u001D123')).toMatchObject({ kind: 'CODE', raw: 'ABC123' });
  });

  it('never treats links as lookups', () => {
    expect(parseScan('https://evil.example/x?y=1')).toEqual({ kind: 'EXTERNAL_URL', host: 'evil.example' });
    expect(parseScan('javascript:alert(1)')).toMatchObject({ kind: 'EXTERNAL_URL' });
    expect(parseScan('WIFI:S:net;T:WPA;P:secret;;')).toMatchObject({ kind: 'EXTERNAL_URL' });
    expect(parseScan('upi://pay?pa=x@y')).toMatchObject({ kind: 'EXTERNAL_URL' });
    // A plain code with a colon stays a code
    expect(parseScan('BIN:A-12')).toMatchObject({ kind: 'CODE', upper: 'BIN:A-12' });
  });

  it('recognises server document references', () => {
    expect(parseScan('mr-00012')).toEqual({ kind: 'DOCUMENT_REFERENCE', prefix: 'MR', reference: 'MR-00012' });
    expect(parseScan('TRF-00003')).toMatchObject({ kind: 'DOCUMENT_REFERENCE', prefix: 'TRF' });
    expect(parseScan('ISS-000041')).toMatchObject({ kind: 'DOCUMENT_REFERENCE', prefix: 'ISS' });
    expect(parseScan('ITM-0001')).toMatchObject({ kind: 'CODE' });
  });

  it('parses only well-formed v1 labels', () => {
    expect(parseScan(JSON.stringify({ v: 1, t: 'INV_ITEM', ws: WS, itemId: ITEM, variantId: null, code: 'ITM-0001' }))).toEqual({
      kind: 'LABEL', labelType: 'INV_ITEM', workspaceId: WS, id: ITEM, variantId: null, code: 'ITM-0001',
    });
    expect(parseScan(JSON.stringify({ v: 1, t: 'INV_VAR', ws: WS, itemId: ITEM, variantId: VAR, code: 'V1' }))).toMatchObject({ labelType: 'INV_VAR', variantId: VAR });
    expect(parseScan(JSON.stringify(locationLabelPayload(WS, ITEM, 'LOC-001')))).toMatchObject({ labelType: 'LOC', id: ITEM });
    for (const bad of [
      '{not json',
      '{}',
      JSON.stringify({ v: 2, t: 'INV_ITEM', itemId: ITEM }),
      JSON.stringify({ v: 1, t: 'CMD', itemId: ITEM }),
      JSON.stringify({ v: 1, t: 'INV_ITEM', itemId: "1' OR 1=1" }),
      JSON.stringify({ v: 1, t: 'INV_VAR', itemId: ITEM, variantId: 'x' }),
    ]) {
      expect(parseScan(bad)).toEqual({ kind: 'INVALID', reason: 'MALFORMED_LABEL' });
    }
    // Text that is not a label object is just a code (looked up, finds nothing)
    expect(parseScan('[]')).toMatchObject({ kind: 'CODE' });
    // A non-uuid workspace in a label is dropped rather than trusted
    expect(parseScan(JSON.stringify({ v: 1, t: 'INV_ITEM', ws: 'other', itemId: ITEM }))).toMatchObject({ workspaceId: null });
  });
});
