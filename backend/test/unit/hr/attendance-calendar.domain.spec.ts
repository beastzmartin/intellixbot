import {
  buildDailyTimelineSegments,
  buildEmployeeCalendarCsv,
  buildMatrixCalendarCsv,
  buildYearlyHeatmap,
  CalendarScheduleOverlay,
  deriveCalendarDayCell,
  enumerateDateKeys,
  summarizeEmployeeCalendarPeriod,
} from '../../../src/modules/hr/domain/attendance-calendar.domain';
import { NormalizedEmployeeContext } from '../../../src/modules/hr/domain/attendance-command-center.domain';

const baseEmp: NormalizedEmployeeContext = {
  id: 'emp-1',
  userId: 'user-1',
  employeeCode: 'E-101',
  fullName: 'Alice Worker',
  employmentType: 'FULL_TIME',
  workMode: 'ON_SITE',
  status: 'ACTIVE',
  joiningDate: new Date('2024-01-01T00:00:00.000Z'),
  exitDate: null,
  departmentId: 'dept-1',
  departmentName: 'Engineering',
  branchId: 'branch-1',
  branchName: 'HQ',
  teamId: null,
  teamName: null,
};

function makeSched(
  dateKey: string,
  overrides: Partial<CalendarScheduleOverlay> = {},
): CalendarScheduleOverlay {
  return {
    shift: {
      id: 'shift-day',
      name: 'Standard Shift',
      shiftType: 'FIXED',
      startTime: '09:00',
      endTime: '18:00',
      isOvernight: false,
      graceMinutes: 15,
      expectedMinutes: 480,
      weeklyOffDays: [6, 7],
      paidBreakMinutes: 0,
      breakMinutes: 60,
    },
    shiftVersion: 1,
    scheduledToWork: true,
    isHoliday: false,
    isWeeklyOff: false,
    shiftStartUtc: new Date(`${dateKey}T09:00:00.000Z`),
    shiftEndUtc: new Date(`${dateKey}T18:00:00.000Z`),
    ...overrides,
  };
}

describe('Attendance Calendar Domain Engine (Part 06)', () => {
  it('never classifies future dates or awaiting check-in today as ABSENT and separates data origins', () => {
    const todayKey = '2026-06-10';
    const pastNoPunch = deriveCalendarDayCell({
      employee: baseEmp,
      dateKey: '2026-06-09',
      todayKey,
      timezone: 'UTC',
      record: null,
      schedule: makeSched('2026-06-09'),
    });
    expect(pastNoPunch.primaryStatus).toBe('ABSENT');
    expect(pastNoPunch.dataOrigin).toBe('DERIVED_ABSENT');

    const todayNoPunch = deriveCalendarDayCell({
      employee: baseEmp,
      dateKey: '2026-06-10',
      todayKey,
      timezone: 'UTC',
      record: null,
      schedule: makeSched('2026-06-10'),
    });
    expect(todayNoPunch.primaryStatus).toBe('NOT_CHECKED_IN');
    expect(todayNoPunch.dataOrigin).toBe('UPCOMING_SHIFT');

    const futureDate = deriveCalendarDayCell({
      employee: baseEmp,
      dateKey: '2026-06-15',
      todayKey,
      timezone: 'UTC',
      record: null,
      schedule: makeSched('2026-06-15'),
    });
    expect(futureDate.primaryStatus).toBe('UPCOMING_SHIFT');
    expect(futureDate.dataOrigin).toBe('UPCOMING_SHIFT');
  });

  it('computes mutually exclusive summary buckets while tracking overlapping indicators accurately', () => {
    const todayKey = '2026-06-10';
    const cells = [
      // WFH + LATE -> counts once in presentDays, once in lateOccurrences, once in remoteAndFieldDays
      deriveCalendarDayCell({
        employee: baseEmp,
        dateKey: '2026-06-08',
        todayKey,
        timezone: 'UTC',
        record: {
          id: 'rec-1',
          status: 'PRESENT',
          workMode: 'WFH',
          isLate: true,
          lateMinutes: 25,
          workMinutes: 460,
          expectedMinutes: 480,
          rawOvertimeMinutes: 0,
          approvedOvertimeMinutes: 0,
          payableUnits: 1,
          sessions: [{ id: 's-1', method: 'WEB' }],
        },
        schedule: makeSched('2026-06-08'),
      }),
      // Paid leave day -> counts in paidLeaveDays, excludes from absentDays
      deriveCalendarDayCell({
        employee: baseEmp,
        dateKey: '2026-06-09',
        todayKey,
        timezone: 'UTC',
        record: null,
        leaves: [{ id: 'l-1', status: 'APPROVED', durationMode: 'FULL_DAY', leaveType: 'ANNUAL' }],
        schedule: makeSched('2026-06-09'),
      }),
      // Future day -> upcoming
      deriveCalendarDayCell({
        employee: baseEmp,
        dateKey: '2026-06-11',
        todayKey,
        timezone: 'UTC',
        record: null,
        schedule: makeSched('2026-06-11'),
      }),
    ];

    const summary = summarizeEmployeeCalendarPeriod(cells, '2026-06-08', '2026-06-11');
    expect(summary.presentDays).toBe(1);
    expect(summary.lateOccurrences).toBe(1);
    expect(summary.remoteAndFieldDays).toBe(1);
    expect(summary.paidLeaveDays).toBe(1);
    expect(summary.absentDays).toBe(0);
    expect(summary.upcomingDays).toBe(1);
    expect(summary.payableUnits).toBe(2);
    expect(summary.attendanceRate).toBe(100);
  });

  it('builds 366-day leap-year yearly heatmaps cleanly and treats approved leave non-punitively', () => {
    const keys2024 = enumerateDateKeys('2024-01-01', '2024-12-31', 368);
    expect(keys2024).toHaveLength(366);
    const cells = keys2024.map((dk) =>
      deriveCalendarDayCell({
        employee: baseEmp,
        dateKey: dk,
        todayKey: '2025-01-01',
        timezone: 'UTC',
        record: null,
        leaves: dk === '2024-02-29' ? [{ id: 'lv-leap', status: 'APPROVED', durationMode: 'FULL_DAY', leaveType: 'SICK' }] : [],
        schedule: makeSched(dk, {
          isWeeklyOff: dk.endsWith('-06') || dk.endsWith('-07'),
          scheduledToWork: !(dk.endsWith('-06') || dk.endsWith('-07')),
        }),
      }),
    );

    const heatmap = buildYearlyHeatmap(cells, 2024, 'LEAVE');
    expect(heatmap.isLeapYear).toBe(true);
    expect(heatmap.totalDaysInYear).toBe(366);
    const leapCell = heatmap.days.find((d) => d.dateKey === '2024-02-29');
    expect(leapCell?.primaryStatus).toBe('ON_LEAVE');
    expect(leapCell?.isApprovedLeave).toBe(true);
    expect(leapCell?.tone).toBe('info');
    expect(heatmap.months[1].leaveDays).toBe(1);
  });

  it('builds chronological split-shift and overnight timelines with raw vs adjusted timestamps and redacts coordinates', () => {
    const schedule = makeSched('2026-06-08', {
      shift: {
        id: 'shift-split',
        name: 'Split + Overnight',
        shiftType: 'SPLIT',
        startTime: '09:00',
        endTime: '01:00',
        isOvernight: true,
        graceMinutes: 10,
        expectedMinutes: 480,
        weeklyOffDays: [7],
        paidBreakMinutes: 15,
        breakMinutes: 60,
        splitSegments: [
          { index: 0, id: 's1', label: 'Morning', startTime: '09:00', endTime: '13:00', isPaid: true, isOptional: false },
          { index: 1, id: 's2', label: 'Night', startTime: '21:00', endTime: '01:00', isPaid: true, isOptional: false },
        ],
      },
    });

    const timelineRes = buildDailyTimelineSegments({
      operationalDateKey: '2026-06-08',
      timezone: 'UTC',
      schedule,
      rawShiftConfig: {
        splitSegments: [
          { id: 's1', label: 'Morning', startTime: '09:00', endTime: '13:00', isPaid: true },
          { id: 's2', label: 'Night', startTime: '21:00', endTime: '01:00', isPaid: true, crossesMidnight: true },
        ],
      },
      record: {
        id: 'rec-tl',
        rawCheckInAt: new Date('2026-06-08T09:07:00.000Z'),
        checkInAt: new Date('2026-06-08T09:00:00.000Z'),
        rawCheckOutAt: new Date('2026-06-09T01:15:00.000Z'),
        checkOutAt: new Date('2026-06-09T01:15:00.000Z'),
        workMinutes: 495,
        approvedOvertimeMinutes: 15,
        discrepancyCode: null,
        sessions: [
          { id: 'ws1', sessionType: 'WORK', startedAt: new Date('2026-06-08T09:00:00.000Z'), endedAt: new Date('2026-06-08T13:00:00.000Z'), durationMinutes: 240, method: 'WEB', workMode: 'ON_SITE' },
          { id: 'br1', sessionType: 'BREAK', isPaidBreak: true, breakCategory: 'TEA', startedAt: new Date('2026-06-08T11:00:00.000Z'), endedAt: new Date('2026-06-08T11:15:00.000Z'), durationMinutes: 15, method: 'WEB', workMode: 'ON_SITE' },
        ],
      },
      punchEvents: [
        {
          id: 'p1',
          eventType: 'CHECK_IN',
          method: 'GPS',
          workMode: 'ON_SITE',
          occurredAt: new Date('2026-06-08T09:07:00.000Z'),
          isOffline: false,
          locationData: { placeName: 'HQ Office', coordinatesMasked: true },
        },
      ],
      leaves: [{ id: 'lh-1', status: 'APPROVED', durationMode: 'HOURLY', leaveType: 'CASUAL', startTime: '14:00', endTime: '15:00', totalHours: 1 }],
      canViewRawCoordinates: false,
    });

    expect(timelineRes.crossesMidnight).toBe(true);
    expect(timelineRes.timeline.some((e) => e.kind === 'SHIFT_SEGMENT')).toBe(true);
    expect(timelineRes.timeline.some((e) => e.kind === 'SHIFT_GAP')).toBe(true);
    expect(timelineRes.timeline.some((e) => e.kind === 'PAID_BREAK')).toBe(true);
    expect(timelineRes.timeline.some((e) => e.kind === 'MANUAL_ADJUSTMENT')).toBe(true);
    expect(timelineRes.timeline.some((e) => e.kind === 'OVERTIME')).toBe(true);
    expect(timelineRes.timeline.some((e) => e.kind === 'PARTIAL_LEAVE')).toBe(true);
  });

  it('guards matrix and employee calendar CSV exports against spreadsheet formula injection', () => {
    const formulaEmp: NormalizedEmployeeContext = { ...baseEmp, fullName: '=SUM(1,1)' };
    const cell = deriveCalendarDayCell({
      employee: formulaEmp,
      dateKey: '2026-06-08',
      todayKey: '2026-06-10',
      timezone: 'UTC',
      record: null,
      schedule: makeSched('2026-06-08'),
    });
    const summary = summarizeEmployeeCalendarPeriod([cell], '2026-06-08', '2026-06-08');
    const empCsv = buildEmployeeCalendarCsv({ employee: formulaEmp, cells: [cell], summary, fromKey: '2026-06-08', toKey: '2026-06-08' });
    const matCsv = buildMatrixCalendarCsv({ dateKeys: ['2026-06-08'], rows: [{ employee: formulaEmp, cells: [cell], summary }], fromKey: '2026-06-08', toKey: '2026-06-08', appliedFilterSummary: 'All' });
    expect(empCsv).toContain("'=SUM(1,1)");
    expect(matCsv).toContain("'=SUM(1,1)");
  });
});
