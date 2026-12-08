import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

function daysInMonthUtc(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function buildCalendarQueryString(query: Record<string, any>): string {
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

function parseCorrectionPrefill(search: string) {
  const params = new URLSearchParams(search);
  const dateParam = params.get('date');
  const employeeParam = params.get('employeeId');
  const categoryParam = params.get('category');
  const workModeParam = params.get('workMode');
  return {
    targetDate: dateParam && /^\d{4}-\d{2}-\d{2}$/.test(dateParam) ? dateParam : null,
    employeeId: employeeParam || null,
    correctionCategory: categoryParam || 'MISSED_PUNCH',
    workMode: workModeParam && ['ON_SITE', 'REMOTE', 'FIELD'].includes(workModeParam) ? workModeParam : 'ON_SITE',
    shouldOpen: params.get('open') === '1',
  };
}

function formatMinutesShort(minutes: number | null | undefined): string {
  const m = Number(minutes || 0);
  if (!Number.isFinite(m) || m <= 0) return '0m';
  const h = Math.floor(m / 60);
  const rem = Math.round(m % 60);
  if (h === 0) return `${rem}m`;
  return rem === 0 ? `${h}h` : `${h}h ${rem}m`;
}

describe('Attendance 3.0 Part 06 Calendar, Timeline & Matrix Web Helpers', () => {
  it('handles leap-year February 29 and month lengths accurately in UTC', () => {
    assert.equal(isLeapYear(2024), true);
    assert.equal(daysInMonthUtc(2024, 2), 29);
    assert.equal(isLeapYear(2026), false);
    assert.equal(daysInMonthUtc(2026, 2), 28);
    assert.equal(isLeapYear(1900), false);
    assert.equal(isLeapYear(2000), true);
  });

  it('builds calendar and matrix filter query strings without empty defaults', () => {
    const qs = buildCalendarQueryString({
      view: 'MONTHLY',
      displayMode: 'SHIFT',
      year: 2026,
      month: 5,
      matrixGroupBy: 'DEPARTMENT',
      hasExceptions: true,
      status: 'ALL',
      departmentId: '',
    });
    assert.equal(
      qs,
      '?view=MONTHLY&displayMode=SHIFT&year=2026&month=5&matrixGroupBy=DEPARTMENT&hasExceptions=true',
    );
  });

  it('parses deep-linked drawer regularization query parameters safely', () => {
    const parsed = parseCorrectionPrefill(
      '?open=1&date=2026-05-12&employeeId=emp-1&category=MISSING_CHECK_OUT&workMode=REMOTE',
    );
    assert.deepEqual(parsed, {
      targetDate: '2026-05-12',
      employeeId: 'emp-1',
      correctionCategory: 'MISSING_CHECK_OUT',
      workMode: 'REMOTE',
      shouldOpen: true,
    });
  });

  it('formats durations deterministically in hours and minutes', () => {
    assert.equal(formatMinutesShort(0), '0m');
    assert.equal(formatMinutesShort(45), '45m');
    assert.equal(formatMinutesShort(480), '8h');
    assert.equal(formatMinutesShort(515), '8h 35m');
  });
});
