import { describe, it } from 'node:test';
import assert from 'node:assert';
import { formatTimeAgo } from '../../src/lib/utils.ts';

describe('Formatting Utilities', () => {
  it('formats recent dates as "just now"', () => {
    const now = new Date();
    assert.strictEqual(formatTimeAgo(now), 'just now');
  });

  it('formats past minutes correctly', () => {
    const fiveMinutesAgo = new Date(Date.now() - 5 * 60 * 1000);
    assert.strictEqual(formatTimeAgo(fiveMinutesAgo), '5m ago');
  });

  it('formats past hours correctly', () => {
    const twoHoursAgo = new Date(Date.now() - 2 * 60 * 60 * 1000);
    assert.strictEqual(formatTimeAgo(twoHoursAgo), '2h ago');
  });

  it('formats past days correctly', () => {
    const threeDaysAgo = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000);
    assert.strictEqual(formatTimeAgo(threeDaysAgo), '3d ago');
  });
});
