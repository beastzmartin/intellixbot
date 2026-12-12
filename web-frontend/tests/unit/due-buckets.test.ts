import { describe, it } from 'node:test';
import assert from 'node:assert';
import { dueBucketOf, groupByDue, todayIn } from '../../src/lib/tasks/due-buckets.ts';

const now = new Date('2026-12-11T09:00:00Z'); // 14:30 in Asia/Kolkata
const tz = 'Asia/Kolkata';
const t = (dueDate: string | null, category = 'ACTIVE') => ({ dueDate, status: { category } });

describe('dueBucketOf', () => {
  it('sorts work by when it is due, in the workspace timezone', () => {
    assert.strictEqual(dueBucketOf(t('2026-12-10T12:00:00Z'), tz, now), 'overdue');
    assert.strictEqual(dueBucketOf(t('2026-12-11T08:00:00Z'), tz, now), 'overdue', 'earlier today counts as overdue (same rule as the due label)');
    assert.strictEqual(dueBucketOf(t('2026-12-11T15:00:00Z'), tz, now), 'today');
    assert.strictEqual(dueBucketOf(t('2026-12-12T04:00:00Z'), tz, now), 'week');
    assert.strictEqual(dueBucketOf(t('2026-12-18T04:00:00Z'), tz, now), 'week');
    assert.strictEqual(dueBucketOf(t('2026-12-25T04:00:00Z'), tz, now), 'later');
    assert.strictEqual(dueBucketOf(t(null), tz, now), 'none');
  });

  it('puts finished work in Done whatever its date', () => {
    assert.strictEqual(dueBucketOf(t('2026-12-01T00:00:00Z', 'DONE'), tz, now), 'done');
    assert.strictEqual(dueBucketOf(t(null, 'CANCELLED'), tz, now), 'done');
  });

  it('uses the task timezone when it has one', () => {
    // 20:00 UTC on the 11th is already the 12th in Tokyo
    assert.strictEqual(dueBucketOf({ ...t('2026-12-11T20:00:00Z'), dueTimezone: 'Asia/Tokyo' }, 'UTC', now), 'week');
    assert.strictEqual(dueBucketOf(t('2026-12-11T20:00:00Z'), 'UTC', now), 'today');
  });
});

describe('groupByDue', () => {
  it('returns groups in display order, skips empty ones, keeps server order inside', () => {
    const rows = [
      { id: 'a', ...t('2026-12-25T04:00:00Z') },
      { id: 'b', ...t(null) },
      { id: 'c', ...t('2026-12-10T04:00:00Z') },
      { id: 'd', ...t('2026-12-24T04:00:00Z') },
    ];
    const groups = groupByDue(rows, tz, now);
    assert.deepStrictEqual(groups.map((g) => g.key), ['overdue', 'later', 'none']);
    assert.deepStrictEqual(groups[1].items.map((r) => r.id), ['a', 'd']);
    assert.strictEqual(groups[0].label, 'Overdue');
  });
});

describe('todayIn', () => {
  it('gives the local calendar date', () => {
    assert.strictEqual(todayIn('Asia/Kolkata', new Date('2026-12-11T20:00:00Z')), '2026-12-12');
    assert.strictEqual(todayIn('America/New_York', new Date('2026-12-11T03:00:00Z')), '2026-12-10');
    assert.strictEqual(todayIn('Not/AZone', new Date('2026-12-11T03:00:00Z')), '2026-12-11');
  });
});
