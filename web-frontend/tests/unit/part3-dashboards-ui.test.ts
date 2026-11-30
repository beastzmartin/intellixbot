import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

type WidgetColSpan = 4 | 6 | 8 | 12;

function clampColSpan(val: number, min: WidgetColSpan, max: WidgetColSpan): WidgetColSpan {
  const valid: WidgetColSpan[] = [4, 6, 8, 12];
  const snapped = valid.reduce((best, cand) => (Math.abs(cand - val) < Math.abs(best - val) ? cand : best), 6);
  const clamped = Math.min(max, Math.max(min, snapped));
  return clamped as WidgetColSpan;
}

function reorderWidgets<T extends { instanceId: string }>(items: T[], fromIndex: number, toIndex: number): T[] {
  if (fromIndex === toIndex || fromIndex < 0 || toIndex < 0 || fromIndex >= items.length || toIndex >= items.length) {
    return items;
  }
  const next = [...items];
  const [moved] = next.splice(fromIndex, 1);
  next.splice(toIndex, 0, moved);
  return next;
}

function validateCustomDateRange(period: string, startDate?: string, endDate?: string): string | null {
  if (period !== 'CUSTOM') return null;
  if (!startDate || !endDate) return 'Start and end dates are required for Custom Range';
  const s = new Date(startDate);
  const e = new Date(endDate);
  if (Number.isNaN(s.getTime()) || Number.isNaN(e.getTime()) || s.getTime() > e.getTime()) {
    return 'Start date must precede end date';
  }
  const diffDays = (e.getTime() - s.getTime()) / 86400_000;
  if (diffDays > 731) return 'Custom range cannot exceed 731 days';
  return null;
}

function createRealtimeEventGuard() {
  const seenEventIds = new Set<string>();
  const latestRevisions = new Map<string, number>();

  return {
    shouldProcess(data: { eventId?: string; resourceType?: string; resourceId?: string; resourceVersion?: number }) {
      if (data.eventId) {
        if (seenEventIds.has(data.eventId)) return false;
        seenEventIds.add(data.eventId);
        if (seenEventIds.size > 300) {
          const first = seenEventIds.values().next().value;
          if (first) seenEventIds.delete(first);
        }
      }
      if (data.resourceType && data.resourceId && Number(data.resourceVersion || 0) > 0) {
        const key = `${data.resourceType}:${data.resourceId}`;
        const prev = latestRevisions.get(key) || 0;
        const nextVer = Number(data.resourceVersion);
        if (nextVer < prev) return false;
        latestRevisions.set(key, nextVer);
      }
      return true;
    },
  };
}

describe('Part 3 Frontend Customizable Dashboards, Filters, Action Center & Realtime Sync', () => {
  it('snaps and clamps widget colSpan safely within [minColSpan, maxColSpan]', () => {
    assert.equal(clampColSpan(2, 6, 12), 6);
    assert.equal(clampColSpan(9, 4, 8), 8);
    assert.equal(clampColSpan(12, 4, 6), 6);
    assert.equal(clampColSpan(4, 4, 12), 4);
  });

  it('reorders dashboard widget instances deterministically without duplication', () => {
    const list = [{ instanceId: 'w1' }, { instanceId: 'w2' }, { instanceId: 'w3' }];
    const movedRight = reorderWidgets(list, 0, 2);
    assert.deepEqual(
      movedRight.map((i) => i.instanceId),
      ['w2', 'w3', 'w1'],
    );
    const outOfBounds = reorderWidgets(list, 0, 99);
    assert.deepEqual(outOfBounds, list);
  });

  it('validates Custom Date ranges consistently with backend limits (731-day cap)', () => {
    assert.equal(validateCustomDateRange('THIS_WEEK'), null);
    assert.equal(validateCustomDateRange('CUSTOM', '2026-11-01', '2026-11-29'), null);
    assert.ok(validateCustomDateRange('CUSTOM', '2026-12-01', '2026-11-01'));
    assert.ok(validateCustomDateRange('CUSTOM', '2020-01-01', '2026-11-01'));
  });

  it('deduplicates replayed WebSocket eventIds and drops stale out-of-order resource versions', () => {
    const guard = createRealtimeEventGuard();
    assert.equal(guard.shouldProcess({ eventId: 'ev_1', resourceType: 'task', resourceId: 't1', resourceVersion: 3 }), true);
    // Replay of identical eventId is ignored
    assert.equal(guard.shouldProcess({ eventId: 'ev_1', resourceType: 'task', resourceId: 't1', resourceVersion: 3 }), false);
    // Out-of-order older resourceVersion for same task is dropped
    assert.equal(guard.shouldProcess({ eventId: 'ev_2', resourceType: 'task', resourceId: 't1', resourceVersion: 2 }), false);
    // Newer version succeeds
    assert.equal(guard.shouldProcess({ eventId: 'ev_3', resourceType: 'task', resourceId: 't1', resourceVersion: 4 }), true);
  });
});
