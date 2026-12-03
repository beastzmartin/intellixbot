import {allocateTicks, describeSeries, formatNumber, lineSegments, ratio, safeValue} from '../../../src/components/charts/chartMath';
import {
  addDays,
  endOfMonth,
  formatClock,
  formatMinutes,
  isValidDayKey,
  serverDayKey,
  startOfMonth,
  toDayKey,
} from '../../../src/components/dates';

describe('chart math', () => {
  it('treats invalid and negative values as zero', () => {
    expect(safeValue(NaN)).toBe(0);
    expect(safeValue(-3)).toBe(0);
    expect(safeValue(null)).toBe(0);
    expect(safeValue(4)).toBe(4);
  });

  it('clamps ratios and never divides by zero', () => {
    expect(ratio(5, 0)).toBe(0);
    expect(ratio(5, 10)).toBe(0.5);
    expect(ratio(15, 10)).toBe(1);
  });

  it('allocates donut ticks that add up exactly and keep small segments visible', () => {
    const t = allocateTicks([90, 9, 1], 60);
    expect(t.reduce((a, b) => a + b, 0)).toBe(60);
    expect(t[2]).toBeGreaterThanOrEqual(1);
    expect(allocateTicks([0, 0], 60)).toEqual([0, 0]);
    expect(allocateTicks([1, 1, 1], 60)).toEqual([20, 20, 20]);
    const many = allocateTicks(Array.from({length: 70}, () => 1), 60);
    expect(many.reduce((a, b) => a + b, 0)).toBe(60);
  });

  it('builds line segments between consecutive points', () => {
    const {points, segments} = lineSegments([0, 10, 5], 200, 100);
    expect(points).toHaveLength(3);
    expect(points[1]).toEqual({x: 100, y: 0});
    expect(segments).toHaveLength(2);
    expect(segments[0]?.length).toBeCloseTo(Math.sqrt(100 * 100 + 100 * 100));
    expect(lineSegments([3], 100, 50).segments).toHaveLength(0);
  });

  it('writes a screen-reader summary', () => {
    expect(describeSeries('Tasks by priority', [{label: 'High', value: 3}, {label: 'Low', value: 1.25}])).toBe(
      'Tasks by priority: High 3, Low 1.3.',
    );
    expect(describeSeries('Empty', [])).toBe('Empty: no data.');
    expect(formatNumber(Infinity)).toBe('—');
  });
});

describe('date-only helpers', () => {
  it('validates real calendar days only', () => {
    expect(isValidDayKey('2026-12-03')).toBe(true);
    expect(isValidDayKey('2026-02-30')).toBe(false);
    expect(isValidDayKey('2026-1-3')).toBe(false);
  });

  it('reads server midnight-UTC dates as their calendar day in any time zone', () => {
    expect(serverDayKey('2026-12-03T00:00:00.000Z')).toBe('2026-12-03');
    expect(serverDayKey('2026-12-03')).toBe('2026-12-03');
    expect(serverDayKey('not a date')).toBeNull();
    expect(serverDayKey(null)).toBeNull();
  });

  it('builds local day keys and month bounds without UTC shifts', () => {
    const d = new Date(2026, 11, 31, 23, 30);
    expect(toDayKey(d)).toBe('2026-12-31');
    expect(toDayKey(addDays(d, 1))).toBe('2027-01-01');
    expect(toDayKey(startOfMonth(d))).toBe('2026-12-01');
    expect(toDayKey(endOfMonth(new Date(2028, 1, 10)))).toBe('2028-02-29');
  });

  it('formats server minutes and the local clock', () => {
    expect(formatMinutes(452)).toBe('7h 32m');
    expect(formatMinutes(45)).toBe('45m');
    expect(formatMinutes(null)).toBe('—');
    expect(formatClock(4 * 3600 + 32 * 60 + 18)).toBe('04:32:18');
    expect(formatClock(-5)).toBe('00:00:00');
  });
});
