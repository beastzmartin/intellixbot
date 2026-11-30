import { describe, it } from 'node:test';
import assert from 'node:assert';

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
});
