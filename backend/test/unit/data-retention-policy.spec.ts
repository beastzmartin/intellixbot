import {
  attendanceDateCutoff,
  blockedPayrollMonths,
  computeCutoffs,
  cycleKeyFor,
  effectiveMonths,
  isRunWindowOpen,
  istMonthStart,
  PLATFORM_DEFAULTS,
  resolveMode,
} from '../../src/modules/data-retention/retention-policy';
import { csvField, csvLine } from '../../src/modules/data-retention/csv-file-writer';
import {
  addToAttendanceSummary,
  AttendanceSummaryRow,
} from '../../src/modules/data-retention/data-retention.service';

describe('retention policy', () => {
  it('uses IST months: 31 Dec 20:00 UTC is already January in India', () => {
    expect(cycleKeyFor(new Date('2026-12-31T20:00:00Z'))).toBe('2027-01');
    expect(cycleKeyFor(new Date('2026-12-31T18:00:00Z'))).toBe('2026-12');
  });

  it('opens the monthly run on the 1st at 03:00 IST', () => {
    expect(isRunWindowOpen(new Date('2026-12-31T21:00:00Z'))).toBe(false); // 1 Jan 02:30 IST
    expect(isRunWindowOpen(new Date('2026-12-31T21:30:00Z'))).toBe(true); // 1 Jan 03:00 IST
    expect(isRunWindowOpen(new Date('2027-01-15T00:00:00Z'))).toBe(true);
  });

  it('computes cutoffs 12 months back, at IST month starts', () => {
    const at = new Date('2026-12-10T12:00:00Z');
    expect(istMonthStart(at, 12).toISOString()).toBe('2025-11-30T18:30:00.000Z'); // 1 Dec 2025 00:00 IST
    expect(attendanceDateCutoff(at, 12).toISOString()).toBe('2025-12-01T00:00:00.000Z');
    expect(attendanceDateCutoff(new Date('2027-01-05T00:00:00Z'), 13).toISOString()).toBe(
      '2025-12-01T00:00:00.000Z',
    );
    const c = computeCutoffs(at, PLATFORM_DEFAULTS);
    expect(c.taskTrashBefore).toBe(c.activityBefore);
  });

  it('lets workspaces keep data longer, never shorter', () => {
    expect(effectiveMonths({ attendanceMonths: 6 }).attendanceMonths).toBe(12);
    expect(effectiveMonths({ attendanceMonths: 36 }).attendanceMonths).toBe(36);
    expect(effectiveMonths({ attendanceMonths: 999 }).attendanceMonths).toBe(120);
    expect(effectiveMonths({ taskTrashMonths: 12.5 }).taskTrashMonths).toBe(12);
    expect(effectiveMonths({}).completedTaskArchiveMonths).toBe(12);
  });

  it('defaults to report-only; the platform setting wins over the environment', () => {
    expect(resolveMode(undefined, undefined)).toBe('REPORT');
    expect(resolveMode(undefined, 'apply')).toBe('APPLY');
    expect(resolveMode('report', 'apply')).toBe('REPORT');
    expect(resolveMode('APPLY', undefined)).toBe('APPLY');
    expect(resolveMode('yes', undefined)).toBe('REPORT');
  });

  it('blocks months whose payroll is not settled', () => {
    const blocked = blockedPayrollMonths([
      { periodKey: '2025-01', status: 'FINALIZED' },
      { periodKey: '2025-02', status: 'DRAFT' },
      { periodKey: '2025-03', status: 'APPROVED' },
      { periodKey: '2025-04', status: 'CANCELLED' },
    ]);
    expect([...blocked].sort()).toEqual(['2025-02', '2025-03']);
  });
});

describe('CSV export', () => {
  it('quotes, escapes and neutralises formulas', () => {
    expect(csvField('plain')).toBe('plain');
    expect(csvField('a,b')).toBe('"a,b"');
    expect(csvField('say "hi"')).toBe('"say ""hi"""');
    expect(csvField('line1\nline2')).toBe('"line1\nline2"');
    expect(csvField('=1+1')).toBe("'=1+1");
    expect(csvField('-5')).toBe("'-5");
    expect(csvField(-5)).toBe('-5');
    expect(csvField(null)).toBe('');
    expect(csvField(new Date('2026-01-02T03:04:05Z'))).toBe('2026-01-02T03:04:05.000Z');
    expect(csvField({ a: 1 })).toBe('"{""a"":1}"');
    expect(csvField(BigInt(12))).toBe('12');
    expect(csvLine(['a', 1])).toBe('a,1\r\n');
  });
});

describe('monthly attendance totals', () => {
  it('adds rows per employee and month by status', () => {
    const acc = new Map<string, AttendanceSummaryRow>();
    const base = { employeeId: 'e1', userId: null, workMinutes: 480, payableUnits: 1 };
    addToAttendanceSummary(acc, {
      ...base,
      date: new Date('2025-01-02T00:00:00Z'),
      status: 'PRESENT',
    });
    addToAttendanceSummary(acc, {
      ...base,
      date: new Date('2025-01-03T00:00:00Z'),
      status: 'LATE',
      lateMinutes: 15,
    });
    addToAttendanceSummary(acc, {
      ...base,
      date: new Date('2025-01-04T00:00:00Z'),
      status: 'ON_LEAVE',
      workMinutes: 0,
      payableUnits: 1,
    });
    addToAttendanceSummary(acc, {
      ...base,
      date: new Date('2025-02-01T00:00:00Z'),
      status: 'ABSENT',
      workMinutes: 0,
      payableUnits: 0,
    });
    const jan = acc.get('e1|2025-01')!;
    expect(jan).toMatchObject({
      recordCount: 3,
      presentDays: 1,
      lateDays: 1,
      leaveDays: 1,
      workMinutes: 960,
      lateMinutes: 15,
      payableUnits: 3,
    });
    expect(acc.get('e1|2025-02')).toMatchObject({ recordCount: 1, absentDays: 1, payableUnits: 0 });
  });
});
