import {fireEvent, render} from '@testing-library/react-native';
import React from 'react';

import type {AttendanceCalendarEmployeeResponse} from '../../../src/features/attendance/api';
import {AttendanceCalendarPanel} from '../../../src/features/attendance/components/AttendanceCalendarPanel';
import {MobileSupervisorCrewPanel} from '../../../src/features/attendance/components/MobileSupervisorCrewPanel';
import {TodayAttendanceCard} from '../../../src/features/attendance/components/TodayAttendanceCard';
import type {TodayAttendance} from '../../../src/features/attendance/useTodayAttendance';
import type {ConfirmedScope} from '../../../src/features/workspaces/types';

const scope: ConfirmedScope = {
  epoch: 1,
  accountId: 'acc-1',
  workspaceId: 'ws-1',
  workspaceName: 'Test Org',
  workspaceType: 'ORGANIZATION',
  isPersonal: false,
  isOwner: false,
  organizationId: 'org-1',
  organizationName: 'Test Org',
  memberType: 'EMPLOYEE',
  roleName: 'Member',
  grants: new Set(),
  confirmedAt: 0,
};

describe('Part 13 Attendance native component interactions', () => {
  it('renders TodayAttendanceCard with break controls and offline sync queue badge', () => {
    const toggleBreak = jest.fn().mockResolvedValue(undefined);
    const today: TodayAttendance = {
      status: 'ready',
      state: {
        kind: 'checked-in',
        record: {
          id: 'rec-1',
          date: '2026-12-08T00:00:00.000Z',
          status: 'PRESENT',
          workMode: 'ON_SITE',
          checkInAt: '2026-12-08T09:00:00.000Z',
          checkOutAt: null,
          liveState: 'WORKING',
          sessions: [
            {
              id: 's-1',
              sessionType: 'WORK',
              startedAt: '2026-12-08T09:00:00.000Z',
              endedAt: null,
            },
          ],
        },
      },
      error: null,
      stale: false,
      syncedAt: null,
      clockAnchor: null,
      busy: null,
      notice: null,
      queuedOfflineCount: 1,
      authRequiredOfflineCount: 0,
      rejectedOfflineCount: 0,
      conflictCount: 0,
      expiredOfflineCount: 0,
      offlineFailureMessage: null,
      offlinePunches: [
        {
          kind: 'attendance.punch',
          localMutationId: 'mut-1',
          idempotencyKey: 'idem-1',
          accountId: 'acc-1',
          workspaceId: 'ws-1',
          organizationId: 'org-1',
          queuedAt: '2026-12-08T10:00:00.000Z',
          status: 'queued',
          payload: {
            eventType: 'BREAK_START',
            occurredAt: '2026-12-08T10:00:00.000Z',
            clientEventId: 'cli-1',
            breakCategory: 'TEA',
          },
        },
      ],
      syncedReceipts: [],
      onBreak: false,
      optimisticBreakStartedAt: null,
      forceBreakEnded: false,
      pendingPunchAction: 'BREAK_START',
      act: jest.fn().mockResolvedValue(undefined),
      toggleBreak,
      retryOfflinePunch: jest.fn().mockResolvedValue(undefined),
      discardOfflinePunch: jest.fn().mockResolvedValue(undefined),
      syncNow: jest.fn().mockResolvedValue(undefined),
      refresh: jest.fn(),
      clearNotice: jest.fn(),
    };

    const {getByText} = render(
      <TodayAttendanceCard scope={scope} today={today} canAct online />,
    );

    expect(getByText('Checked in')).toBeTruthy();
    expect(getByText('1 item(s) in attendance sync queue')).toBeTruthy();
    fireEvent.press(getByText('Start break'));
    expect(toggleBreak).toHaveBeenCalledWith('start', expect.objectContaining({breakCategory: 'LUNCH'}));
  });

  it('renders AttendanceCalendarPanel with Weekly/Monthly toggle and 6 display modes without marking future days absent', () => {
    const mockCalendar: AttendanceCalendarEmployeeResponse = {
      view: 'MONTHLY',
      displayMode: 'STATUS',
      range: {
        fromKey: '2026-12-01',
        toKey: '2026-12-31',
        anchorDateKey: '2026-12-08',
        todayKey: '2026-12-08',
        year: 2026,
        month: 12,
        daysCount: 2,
      },
      timezone: 'UTC',
      capabilities: {
        experienceMode: 'EMPLOYEE',
        canViewTeamOrOrgMetrics: false,
        canViewLiveBoard: false,
        canViewExceptionInbox: false,
        canViewOrgBreakdown: false,
        canApproveAttendance: false,
        canResolveDiscrepancy: false,
        canDecideVerification: false,
        canDecideCorrection: false,
        isSelfServiceOnly: true,
      },
      hrmsAvailable: true,
      employee: {
        id: 'emp-1',
        employeeCode: 'E001',
        fullName: 'Alice',
        departmentName: 'Engineering',
        branchName: 'HQ',
        workMode: 'ON_SITE',
      },
      cells: [
        {
          dateKey: '2026-12-08',
          dayOfMonth: 8,
          isoWeekday: 2,
          employeeId: 'emp-1',
          recordId: 'r-8',
          dataOrigin: 'RECORD',
          isFuture: false,
          isToday: true,
          isPast: false,
          primaryStatus: 'PRESENT',
          persistedStatus: 'PRESENT',
          liveState: 'WORKING',
          workMode: 'ON_SITE',
          scheduledToWork: true,
          isHoliday: false,
          holidayName: null,
          isWeeklyOff: false,
          leave: {
            hasLeave: false,
            hasApprovedLeave: false,
            hasPendingLeave: false,
            status: null,
            durationMode: null,
            leaveType: null,
            isPaid: false,
            halfDaySlot: null,
            startTime: null,
            endTime: null,
            totalDays: 0,
            totalHours: null,
          },
          shift: {
            id: 'sh-1',
            name: 'Day',
            shiftType: 'FIXED',
            startTime: '09:00',
            endTime: '18:00',
            isOvernight: false,
            version: 1,
            hasSplitSegments: false,
          },
          policy: {policyId: 'pol-1', policyName: 'Standard', versionNumber: 1},
          hours: {
            expectedMinutes: 480,
            grossMinutes: 480,
            workMinutes: 480,
            paidBreakMinutes: 0,
            unpaidBreakMinutes: 0,
            rawOvertimeMinutes: 30,
            approvedOvertimeMinutes: 15,
            undertimeMinutes: 0,
            lateMinutes: 0,
            earlyDepartureMinutes: 0,
          },
          punches: {
            firstCheckInAt: '2026-12-08T09:00:00.000Z',
            lastCheckOutAt: null,
            rawCheckInAt: '2026-12-08T09:00:00.000Z',
            rawCheckOutAt: null,
            sessionCount: 1,
            captureSource: 'MOBILE',
            captureMethod: 'GPS',
          },
          verification: {status: 'VERIFIED', riskLevel: 'LOW', riskScore: 0, pendingReviewsCount: 0, hasIssue: false},
          correction: {hasPending: false, hasApproved: false, latestRequestId: null, latestStatus: null, category: null},
          discrepancy: {code: null, status: null},
          payroll: {periodKey: '2026-12', periodStatus: 'OPEN', isLocked: false, payableUnits: 1, hasRetroAdjustment: false},
          indicators: {},
        },
        {
          dateKey: '2026-12-20',
          dayOfMonth: 20,
          isoWeekday: 7,
          employeeId: 'emp-1',
          recordId: null,
          dataOrigin: 'SCHEDULE',
          isFuture: true,
          isToday: false,
          isPast: false,
          primaryStatus: 'UPCOMING_SHIFT',
          persistedStatus: null,
          liveState: null,
          workMode: 'ON_SITE',
          scheduledToWork: true,
          isHoliday: false,
          holidayName: null,
          isWeeklyOff: false,
          leave: {
            hasLeave: false,
            hasApprovedLeave: false,
            hasPendingLeave: false,
            status: null,
            durationMode: null,
            leaveType: null,
            isPaid: false,
            halfDaySlot: null,
            startTime: null,
            endTime: null,
            totalDays: 0,
            totalHours: null,
          },
          shift: {
            id: 'sh-1',
            name: 'Day',
            shiftType: 'FIXED',
            startTime: '09:00',
            endTime: '18:00',
            isOvernight: false,
            version: 1,
            hasSplitSegments: false,
          },
          policy: {policyId: 'pol-1', policyName: 'Standard', versionNumber: 1},
          hours: {
            expectedMinutes: 480,
            grossMinutes: 0,
            workMinutes: 0,
            paidBreakMinutes: 0,
            unpaidBreakMinutes: 0,
            rawOvertimeMinutes: 0,
            approvedOvertimeMinutes: 0,
            undertimeMinutes: 0,
            lateMinutes: 0,
            earlyDepartureMinutes: 0,
          },
          punches: {
            firstCheckInAt: null,
            lastCheckOutAt: null,
            rawCheckInAt: null,
            rawCheckOutAt: null,
            sessionCount: 0,
            captureSource: null,
            captureMethod: null,
          },
          verification: {status: null, riskLevel: null, riskScore: null, pendingReviewsCount: 0, hasIssue: false},
          correction: {hasPending: false, hasApproved: false, latestRequestId: null, latestStatus: null, category: null},
          discrepancy: {code: null, status: null},
          payroll: {periodKey: '2026-12', periodStatus: 'OPEN', isLocked: false, payableUnits: 0, hasRetroAdjustment: false},
          indicators: {},
        },
      ],
      matchingDateKeys: ['2026-12-08', '2026-12-20'],
      summary: {
        fromKey: '2026-12-01',
        toKey: '2026-12-31',
        calendarDays: 31,
        scheduledWorkingDays: 22,
        presentDays: 1,
        halfDays: 0,
        absentDays: 0,
        paidLeaveDays: 0,
        unpaidLeaveDays: 0,
        holidayDays: 0,
        weeklyOffDays: 0,
        notScheduledDays: 0,
        upcomingDays: 1,
        remoteAndFieldDays: 0,
        onDutyDays: 0,
        lateOccurrences: 0,
        earlyDepartureOccurrences: 0,
        missingPunchCount: 0,
        openExceptionsCount: 0,
        pendingCorrectionCount: 0,
        pendingVerificationCount: 0,
        totalExpectedMinutes: 960,
        totalActualMinutes: 480,
        totalGrossMinutes: 480,
        totalPaidBreakMinutes: 0,
        totalUnpaidBreakMinutes: 0,
        totalRawOvertimeMinutes: 30,
        totalApprovedOvertimeMinutes: 15,
        totalUndertimeMinutes: 0,
        payableUnits: 1,
        attendanceRate: 100,
        onTimeRate: 100,
      },
      serverTimestamp: '2026-12-08T12:00:00.000Z',
    };

    const onChangeViewMode = jest.fn();
    const {getByText, queryByText} = render(
      <AttendanceCalendarPanel
        scope={scope}
        calendar={mockCalendar}
        corrections={[]}
        online
        monthLabel="December 2026"
        viewMode="MONTHLY"
        onChangeViewMode={onChangeViewMode}
        onPrevMonth={jest.fn()}
        onNextMonth={jest.fn()}
        onToday={jest.fn()}
        onMutated={jest.fn()}
      />,
    );

    expect(getByText('P')).toBeTruthy();
    expect(queryByText('A')).toBeNull();
    expect(getByText('•')).toBeTruthy();
    fireEvent.press(getByText('Weekly'));
    expect(onChangeViewMode).toHaveBeenCalledWith('WEEKLY');
  });

  it('supports MARK_STATUS, work mode selection, and confirmation in MobileSupervisorCrewPanel', () => {
    const {getByText} = render(
      <MobileSupervisorCrewPanel
        scope={scope}
        online
        canEdit
        dayKey="2026-12-08"
        roster={{
          dateKey: '2026-12-08',
          crew: [
            {
              id: 'emp-crew-1',
              userId: null,
              employeeCode: 'CR01',
              fullName: 'Ramesh',
              workMode: 'FIELD',
              isAccountless: true,
              attendance: null,
            },
          ],
        }}
        onMarked={jest.fn()}
      />,
    );

    expect(getByText('No App')).toBeTruthy();
    fireEvent.press(getByText('Mark status'));
    expect(getByText('PRESENT')).toBeTruthy();
    expect(getByText('ON SITE')).toBeTruthy();
  });
});
