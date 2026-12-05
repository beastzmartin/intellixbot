/**
 * Unit tests for idempotency key generation.
 * The key must be a valid UUID v4 and stable across retries (same ref per action).
 */

function newIdempotencyKey(): string {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
    const r = (Math.random() * 16) | 0;
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  });
}

const UUID_V4_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

test('newIdempotencyKey produces valid UUID v4 format', () => {
  for (let i = 0; i < 100; i++) {
    const key = newIdempotencyKey();
    expect(key).toMatch(UUID_V4_RE);
  }
});

test('newIdempotencyKey produces unique values', () => {
  const keys = new Set(Array.from({length: 500}, () => newIdempotencyKey()));
  expect(keys.size).toBe(500);
});

test('idempotency key version nibble is always 4', () => {
  for (let i = 0; i < 50; i++) {
    const key = newIdempotencyKey();
    expect(key[14]).toBe('4');
  }
});

test('idempotency key variant nibble is in [8,9,a,b]', () => {
  const valid = new Set(['8', '9', 'a', 'b']);
  for (let i = 0; i < 50; i++) {
    const key = newIdempotencyKey();
    const variantNibble = key[19] ?? '';
    expect(variantNibble).not.toBe('');
    expect(valid.has(variantNibble.toLowerCase())).toBe(true);
  }
});
