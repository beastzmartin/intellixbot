import { describe, it } from 'node:test';
import assert from 'node:assert';

function capAndDedupeIntervals(intervals: number[], maxAllowed: number): number[] {
  if (maxAllowed <= 0) return [];
  const unique = Array.from(new Set(intervals.filter((n) => Number.isFinite(n) && n >= 0)));
  unique.sort((a, b) => a - b); // Keep closest to due date
  return unique.slice(0, maxAllowed);
}

function validateWorkloadCriteria(ranges: {
  freeMax: number;
  balancedMin: number;
  balancedMax: number;
  busyMin: number;
  busyMax: number;
  overloadedMin: number;
}): { valid: boolean; tierFor: (val: number) => 'FREE' | 'BALANCED' | 'BUSY' | 'OVERLOADED' } {
  const valid =
    ranges.freeMax >= 0 &&
    ranges.balancedMin >= 1 &&
    ranges.balancedMin > ranges.freeMax &&
    ranges.balancedMax >= ranges.balancedMin &&
    ranges.busyMin > ranges.balancedMax &&
    ranges.busyMax >= ranges.busyMin &&
    ranges.overloadedMin > ranges.busyMax;

  const tierFor = (val: number) => {
    if (val <= ranges.freeMax) return 'FREE';
    if (val >= ranges.overloadedMin) return 'OVERLOADED';
    if (val >= ranges.busyMin) return 'BUSY';
    if (val >= ranges.balancedMin) return 'BALANCED';
    return 'FREE';
  };

  return { valid, tierFor };
}

function getEffectiveDueTime(opts: {
  workspaceDefault: string;
  projectOverride?: string;
  personalOverride?: string;
  allowPersonalOverride: boolean;
  explicitTaskTime?: string;
}): { effectiveTime: string; origin: string } {
  if (opts.explicitTaskTime) {
    return { effectiveTime: opts.explicitTaskTime, origin: 'TASK' };
  }
  if (opts.personalOverride && opts.allowPersonalOverride) {
    return { effectiveTime: opts.personalOverride, origin: 'PERSONAL' };
  }
  if (opts.projectOverride) {
    return { effectiveTime: opts.projectOverride, origin: 'PROJECT' };
  }
  return {
    effectiveTime: opts.workspaceDefault,
    origin: opts.personalOverride && !opts.allowPersonalOverride ? 'RESTRICTED_BY_ADMIN' : 'WORKSPACE',
  };
}

describe('Part 23 Task Settings Frontend Governance Unit Tests', () => {
  it('caps reminder intervals to maxRemindersPerTask keeping closest to due deadline without duplicates', () => {
    assert.deepStrictEqual(capAndDedupeIntervals([4320, 1440, 1440, 60], 2), [60, 1440]);
    assert.deepStrictEqual(capAndDedupeIntervals([60, 1440], 0), []);
  });

  it('validates contiguous strictly increasing workload tier bounds', () => {
    const ok = validateWorkloadCriteria({
      freeMax: 0,
      balancedMin: 1,
      balancedMax: 5,
      busyMin: 6,
      busyMax: 9,
      overloadedMin: 10,
    });
    assert.strictEqual(ok.valid, true);
    assert.strictEqual(ok.tierFor(0), 'FREE');
    assert.strictEqual(ok.tierFor(3), 'BALANCED');
    assert.strictEqual(ok.tierFor(7), 'BUSY');
    assert.strictEqual(ok.tierFor(10), 'OVERLOADED');

    const overlapping = validateWorkloadCriteria({
      freeMax: 1,
      balancedMin: 1,
      balancedMax: 5,
      busyMin: 4,
      busyMax: 9,
      overloadedMin: 10,
    });
    assert.strictEqual(overlapping.valid, false);
  });

  it('resolves default due time hierarchy honoring explicit time and admin lock on personal overrides', () => {
    assert.deepStrictEqual(
      getEffectiveDueTime({
        workspaceDefault: '19:00',
        personalOverride: '17:00',
        allowPersonalOverride: true,
      }),
      { effectiveTime: '17:00', origin: 'PERSONAL' },
    );

    assert.deepStrictEqual(
      getEffectiveDueTime({
        workspaceDefault: '19:00',
        personalOverride: '17:00',
        allowPersonalOverride: false,
      }),
      { effectiveTime: '19:00', origin: 'RESTRICTED_BY_ADMIN' },
    );

    assert.deepStrictEqual(
      getEffectiveDueTime({
        workspaceDefault: '19:00',
        personalOverride: '17:00',
        allowPersonalOverride: true,
        explicitTaskTime: '14:30',
      }),
      { effectiveTime: '14:30', origin: 'TASK' },
    );
  });
});
