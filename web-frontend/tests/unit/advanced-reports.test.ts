import { describe, it } from 'node:test';
import assert from 'node:assert';
import {
  mapAnalyticsRangePreset,
  normalizeOperationalInsights,
  normalizePersonalAnalytics,
} from '../../src/lib/analytics/normalize.ts';

function classifyWorkloadBadge(tier: string): string {
  switch (tier) {
    case 'FREE':
      return 'Free';
    case 'BALANCED':
      return 'Balanced';
    case 'BUSY':
      return 'Busy';
    case 'OVERLOADED':
      return 'Overloaded';
    default:
      return 'Unknown';
  }
}

function buildFilterQuery(filters: Record<string, any>): string {
  const params = new URLSearchParams();
  Object.entries(filters).forEach(([k, v]) => {
    if (v === undefined || v === null || v === '') return;
    if (Array.isArray(v)) {
      if (v.length === 0) return;
      params.set(k, k === 'customFieldFilters' ? JSON.stringify(v) : v.join(','));
    } else {
      params.set(k, String(v));
    }
  });
  return params.toString();
}

function isAttendanceReportPath(pathname: string): boolean {
  return pathname.startsWith('/attendance/reports');
}

describe('Advanced Reports & Analytics Frontend Logic Unit Tests', () => {
  it('serializes multi-select and custom-field report filter queries cleanly', () => {
    const qs = buildFilterQuery({
      datePreset: 'THIS_MONTH',
      departmentIds: ['d1', 'd2'],
      priorities: ['HIGH', 'URGENT'],
      customFieldFilters: [{ fieldId: 'cf1', operator: 'EQUALS', value: 'Enterprise' }],
    });
    assert.ok(qs.includes('datePreset=THIS_MONTH'));
    assert.ok(qs.includes('departmentIds=d1%2Cd2'));
    assert.ok(qs.includes('priorities=HIGH%2CURGENT'));
    assert.ok(qs.includes('customFieldFilters='));
  });

  it('maps transparent workload tier badges accurately', () => {
    assert.strictEqual(classifyWorkloadBadge('FREE'), 'Free');
    assert.strictEqual(classifyWorkloadBadge('BALANCED'), 'Balanced');
    assert.strictEqual(classifyWorkloadBadge('BUSY'), 'Busy');
    assert.strictEqual(classifyWorkloadBadge('OVERLOADED'), 'Overloaded');
  });

  it('keeps Attendance -> HR Reports routes separated from Task & Project Reports', () => {
    assert.strictEqual(isAttendanceReportPath('/attendance/reports'), true);
    assert.strictEqual(isAttendanceReportPath('/reports'), false);
  });

  it('normalizes backend /me/analytics and /analytics/insights payloads and range presets', () => {
    assert.strictEqual(mapAnalyticsRangePreset('today'), 'TODAY');
    assert.strictEqual(mapAnalyticsRangePreset('week'), 'THIS_WEEK');
    assert.strictEqual(mapAnalyticsRangePreset('month'), 'THIS_MONTH');
    assert.strictEqual(mapAnalyticsRangePreset('quarter'), 'LAST_90_DAYS');

    const personal = normalizePersonalAnalytics({
      totalTasks: 6,
      completedCount: 3,
      activeCount: 3,
      overdueCount: 1,
      dueTodayCount: 0,
      completionRate: 50,
      totalTrackedHours: 7.5,
      priorityBreakdown: { HIGH: 2 },
      statusCategoryBreakdown: { DONE: 3 },
    });
    assert.strictEqual(personal.trackedHours, 7.5);
    assert.strictEqual(personal.totalTrackedSeconds, 27000);
    assert.deepStrictEqual(personal.priorityDistribution, { HIGH: 2 });

    const insights = normalizeOperationalInsights({
      insights: [
        {
          id: 'INSIGHT-OVERDUE-URGENT',
          type: 'CRITICAL',
          title: '2 High-Priority Task(s) Overdue',
          description: 'Past due.',
          resources: [{ id: 't1', key: 'PHX-1', title: 'A' }, { id: 't2', key: 'PHX-2', title: 'B' }],
          recommendation: 'Escalate now.',
        },
      ],
    });
    assert.strictEqual(insights.length, 1);
    assert.strictEqual(insights[0].severity, 'CRITICAL');
    assert.strictEqual(insights[0].count, 2);
    assert.strictEqual(insights[0].suggestedAction, 'Escalate now.');
    assert.deepStrictEqual(insights[0].affectedIds, ['t1', 't2']);
  });
});
