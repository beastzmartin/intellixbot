import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

function formatElapsed(ms: number): string {
  const safe = Math.max(0, Math.floor(ms / 1000));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function buildCommandCenterQueryString(query?: Record<string, any>): string {
  if (!query) return '';
  const params = new URLSearchParams();
  Object.entries(query).forEach(([key, val]) => {
    if (val === undefined || val === null || val === '' || val === 'ALL') return;
    if (typeof val === 'boolean') {
      if (val) params.set(key, 'true');
      return;
    }
    params.set(key, String(val));
  });
  const s = params.toString();
  return s ? `?${s}` : '';
}

function getAriaSort(activeSort: string, sortOrder: 'asc' | 'desc', column: string): 'ascending' | 'descending' | 'none' {
  if (activeSort !== column) return 'none';
  return sortOrder === 'asc' ? 'ascending' : 'descending';
}

describe('Attendance 3.0 Part 05 Command Center Web UI Helpers', () => {
  it('formats server-synchronized elapsed durations deterministically without negative drift', () => {
    assert.equal(formatElapsed(-5000), '00:00:00');
    assert.equal(formatElapsed(3_665_000), '01:01:05');
  });

  it('serializes Command Center filters excluding ALL and empty defaults cleanly', () => {
    const qs = buildCommandCenterQueryString({
      period: 'LAST_7_DAYS',
      departmentId: 'dept-1',
      status: 'ALL',
      workMode: '',
      fresh: true,
      page: 2,
    });
    assert.equal(qs, '?period=LAST_7_DAYS&departmentId=dept-1&fresh=true&page=2');
  });

  it('computes WCAG-compliant aria-sort states for sortable ledger columns', () => {
    assert.equal(getAriaSort('date', 'desc', 'date'), 'descending');
    assert.equal(getAriaSort('date', 'asc', 'date'), 'ascending');
    assert.equal(getAriaSort('date', 'desc', 'lateMinutes'), 'none');
  });
});
