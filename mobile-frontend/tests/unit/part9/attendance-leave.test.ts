const mockScopedRead = jest.fn();
const mockScopedWrite = jest.fn();
jest.mock('../../../src/api/scoped', () => ({
  scopedRead: (...a: unknown[]) => mockScopedRead(...a),
  scopedWrite: (...a: unknown[]) => mockScopedWrite(...a),
  invalidateScoped: jest.fn(),
}));

import {isValidDayKey} from '../../../src/components/dates';
import {
  AttendanceCalendarDayDetailSchema,
  AttendanceCalendarEmployeeSchema,
  AttendanceCalendarMatrixSchema,
  AttendanceCommandCenterOverviewSchema,
  AttendanceEmployeeDetailSchema,
  AttendanceExceptionInboxSchema,
  AttendanceListSchema,
  AttendanceLiveBoardResponseSchema,
  AttendanceOrgBreakdownSchema,
  TrustedDeviceListSchema,
  VerificationReviewListSchema,
  VerificationTimelineSchema,
  attendanceStatusLabel,
  attendanceStatusSemantic,
  buildCalendarMonthGrid,
  checkIn,
  countByStatus,
  decideTrustedDevice,
  decideVerificationReview,
  deriveTodayState,
  fetchAttendance,
  fetchAttendanceCalendarDayDetail,
  fetchAttendanceCalendarEmployee,
  fetchAttendanceCalendarMatrix,
  fetchAttendanceCommandCenterEmployeeDetail,
  fetchAttendanceCommandCenterExceptions,
  fetchAttendanceCommandCenterLiveBoard,
  fetchAttendanceCommandCenterOrgBreakdown,
  fetchAttendanceCommandCenterOverview,
  fetchAttendanceCorrections,
  fetchMissingPunchQueueMobile,
  fetchSupervisorCrewRoster,
  fetchUnifiedAttendanceApprovals,
  isAlreadyRecorded,
  markSupervisorCrew,
  registerMyTrustedDevice,
  resolveMissingPunchMobile,
  submitAttendanceCorrection,
  submitAttendanceDispute,
  syncOfflineAttendance,
  type AttendanceRecord,
} from '../../../src/features/attendance/api';
import {
  FieldAvailabilityBoardSchema,
  FieldClientVisitSchema,
  FieldLocationAuthorizationSchema,
  FieldOverviewSchema,
  decideFieldAuthorizationMobile,
  fetchFieldAuthorizationsMobile,
  fetchFieldBoardMobile,
  fetchFieldOverviewMobile,
  fetchFieldVisitsMobile,
  requestFieldAuthorizationMobile,
  submitWorkModeCorrectionMobile,
  switchWorkModeMobile,
  transitionFieldVisitMobile,
} from '../../../src/features/attendance/api';
import {replayAttendancePunch} from '../../../src/features/attendance/attendanceOfflineService';
import {
  LeaveRequestSchema,
  applyForLeave,
  decideLeave,
  isAlreadyDecided,
  validateApplication,
} from '../../../src/features/leave/api';
import type {ConfirmedScope} from '../../../src/features/workspaces/types';
import {captureAttendanceSelfie, scanOfficeQrCode} from '../../../src/infrastructure/camera/attendanceCaptureAdapter';
import {outboxQueue} from '../../../src/infrastructure/offline/outboxQueue';

const scope: ConfirmedScope = {
  epoch: 1,
  accountId: 'user-1',
  workspaceId: 'ws-1',
  workspaceName: 'WS',
  workspaceType: 'ORGANIZATION',
  isPersonal: false,
  isOwner: false,
  organizationId: 'org-1',
  organizationName: 'Org',
  memberType: 'EMPLOYEE',
  roleName: 'Member',
  grants: new Set(),
  confirmedAt: 0,
};

function rec(p: Partial<AttendanceRecord> & {date: string}): AttendanceRecord {
  return {id: `r-${p.date}`, userId: 'user-1', status: 'PRESENT', checkInAt: null, checkOutAt: null, workMinutes: 0, ...p};
}

beforeEach(() => {
  mockScopedRead.mockReset().mockResolvedValue({ok: true, status: 200, data: []});
  mockScopedWrite.mockReset().mockResolvedValue({result: {ok: true, status: 200, data: {}}, stillCurrent: true});
});

describe('attendance', () => {
  it('parses the server list shape (with employee and user relations)', () => {
    const parsed = AttendanceListSchema.parse([
      {
        id: 'a1',
        workspaceId: 'ws-1',
        employeeId: 'e1',
        userId: 'user-1',
        date: '2026-12-03T00:00:00.000Z',
        status: 'LATE',
        checkInAt: '2026-12-03T03:50:00.000Z',
        checkOutAt: null,
        workMinutes: 0,
        notes: null,
        approvedById: null,
        approvedAt: null,
        createdAt: '2026-12-03T03:50:00.000Z',
        employee: {id: 'e1', employeeCode: 'EMP-1', fullName: 'Ana', designation: null, department: {id: 'd1', name: 'Ops', code: 'OPS'}},
        user: {id: 'user-1', displayName: 'Ana', avatarUrl: null},
      },
    ]);
    expect(parsed[0]?.employee?.department?.name).toBe('Ops');
  });

  it('derives today: not checked in, checked in, checked out, admin-entered', () => {
    expect(deriveTodayState([], '2026-12-03', '2026-12-02', '2026-12-04').kind).toBe('not-checked-in');
    const open = rec({date: '2026-12-03T00:00:00.000Z', checkInAt: '2026-12-03T03:30:00Z'});
    expect(deriveTodayState([open], '2026-12-03', '2026-12-02', '2026-12-04').kind).toBe('checked-in');
    const done = rec({date: '2026-12-03T00:00:00.000Z', checkInAt: 'x', checkOutAt: 'y', workMinutes: 480});
    expect(deriveTodayState([done], '2026-12-03', '2026-12-02', '2026-12-04').kind).toBe('checked-out');
    const leave = rec({date: '2026-12-03T00:00:00.000Z', status: 'ON_LEAVE'});
    expect(deriveTodayState([leave], '2026-12-03', '2026-12-02', '2026-12-04').kind).toBe('recorded');
  });

  it('trusts the server live state for an open check-in too old to act on (UIX-026)', () => {
    const stale = rec({
      date: '2026-12-02T00:00:00.000Z',
      checkInAt: '2026-12-02T03:30:00Z',
      liveState: 'MISSING_PUNCH',
    });
    expect(deriveTodayState([stale], '2026-12-03', '2026-12-02', '2026-12-04').kind).toBe('not-checked-in');
    const working = rec({date: '2026-12-02T00:00:00.000Z', checkInAt: '2026-12-02T20:30:00Z', liveState: 'WORKING'});
    expect(deriveTodayState([working], '2026-12-03', '2026-12-02', '2026-12-04').kind).toBe('checked-in');
  });

  it('treats an open record on the workspace day around midnight as current', () => {
    // Workspace still on yesterday's day (behind the device): the open record is current.
    const y = rec({date: '2026-12-02T00:00:00.000Z', checkInAt: '2026-12-02T15:00:00Z'});
    expect(deriveTodayState([y], '2026-12-03', '2026-12-02', '2026-12-04').kind).toBe('checked-in');
    // Workspace ahead of the device: a closed record dated tomorrow is today's.
    const t = rec({date: '2026-12-04T00:00:00.000Z', checkInAt: 'a', checkOutAt: 'b'});
    expect(deriveTodayState([t], '2026-12-03', '2026-12-02', '2026-12-04').kind).toBe('checked-out');
    // A closed record from yesterday does not count as today.
    const old = rec({date: '2026-12-02T00:00:00.000Z', checkInAt: 'a', checkOutAt: 'b'});
    expect(deriveTodayState([old], '2026-12-03', '2026-12-02', '2026-12-04').kind).toBe('not-checked-in');
  });

  it('keeps checked-in state across multi-session check-ins and active breaks even if stale checkOutAt exists', () => {
    const multiOpen = rec({
      date: '2026-12-03T00:00:00.000Z',
      checkInAt: '2026-12-03T04:00:00.000Z',
      checkOutAt: '2026-12-03T08:00:00.000Z',
      liveState: 'ON_BREAK',
      sessions: [
        {id: 's1', sessionType: 'WORK', startedAt: '2026-12-03T04:00:00.000Z', endedAt: '2026-12-03T08:00:00.000Z'},
        {id: 's2', sessionType: 'WORK', startedAt: '2026-12-03T09:00:00.000Z', endedAt: null},
        {id: 's3', sessionType: 'BREAK', startedAt: '2026-12-03T10:00:00.000Z', endedAt: null},
      ],
    });
    expect(deriveTodayState([multiOpen], '2026-12-03', '2026-12-02', '2026-12-04').kind).toBe('checked-in');

    const closedAll = rec({
      date: '2026-12-03T00:00:00.000Z',
      checkInAt: '2026-12-03T04:00:00.000Z',
      checkOutAt: '2026-12-03T11:30:00.000Z',
      liveState: 'CHECKED_OUT',
      sessions: [
        {id: 's1', sessionType: 'WORK', startedAt: '2026-12-03T04:00:00.000Z', endedAt: '2026-12-03T08:00:00.000Z'},
        {id: 's2', sessionType: 'WORK', startedAt: '2026-12-03T09:00:00.000Z', endedAt: '2026-12-03T11:30:00.000Z'},
      ],
    });
    expect(deriveTodayState([closedAll], '2026-12-03', '2026-12-02', '2026-12-04').kind).toBe('checked-out');
  });

  it('counts records by server status', () => {
    expect(countByStatus([{status: 'PRESENT'}, {status: 'LATE'}, {status: 'PRESENT'}])).toEqual({PRESENT: 2, LATE: 1});
  });

  it('recognises the server’s duplicate check-in/out refusals', () => {
    expect(isAlreadyRecorded('You have already checked in today.')).toBe(true);
    expect(isAlreadyRecorded('You have already checked out today.')).toBe(true);
    expect(isAlreadyRecorded('You must check in before checking out.')).toBe(false);
    expect(isAlreadyRecorded(undefined)).toBe(false);
  });

  it('sends scope only in the path and an empty body; never an unkeyed retry', async () => {
    await checkIn(scope);
    expect(mockScopedWrite).toHaveBeenCalledTimes(1);
    const [, p, , opts] = mockScopedWrite.mock.calls[0] as [unknown, string, unknown, {method: string; body: unknown; idempotencyKey?: string}];
    expect(p).toBe('/workspaces/ws-1/attendance/check-in');
    expect(opts).toEqual({method: 'POST', body: {}});
  });

  it('queries attendance with from/to/userId', async () => {
    await fetchAttendance(scope, {from: '2026-12-01', to: '2026-12-31', userId: 'user-1'});
    const [, p, , opts] = mockScopedRead.mock.calls[0] as [unknown, string, unknown, {query: Record<string, unknown>}];
    expect(p).toBe('/workspaces/ws-1/attendance');
    expect(opts.query).toMatchObject({from: '2026-12-01', to: '2026-12-31', userId: 'user-1'});
  });
});

describe('leave', () => {
  it('validates the form before sending', () => {
    expect(validateApplication({leaveType: null, startDate: '', endDate: ''}, isValidDayKey)).toEqual({
      leaveType: 'Choose a leave type.',
      startDate: 'Enter a start date (YYYY-MM-DD).',
      endDate: 'Enter an end date (YYYY-MM-DD).',
    });
    expect(validateApplication({leaveType: 'SICK', startDate: '2026-12-10', endDate: '2026-12-09'}, isValidDayKey)).toEqual({
      endDate: 'The end date cannot be before the start date.',
    });
    expect(validateApplication({leaveType: 'CASUAL', startDate: '2026-12-10', endDate: '2026-12-10'}, isValidDayKey)).toEqual({});
    expect(validateApplication({leaveType: 'BEREAVEMENT', startDate: '2026-12-10', endDate: '2026-12-10'}, isValidDayKey)).toHaveProperty('leaveType');
  });

  it('sends only DTO fields; totalDays is left to the server', async () => {
    mockScopedWrite.mockResolvedValue({result: {ok: true, status: 201, data: {}}, stillCurrent: true});
    await applyForLeave(scope, {leaveType: 'CASUAL', startDate: '2026-12-07', endDate: '2026-12-08', reason: '  family  '});
    const [, p, , opts] = mockScopedWrite.mock.calls[0] as [unknown, string, unknown, {body: Record<string, unknown>}];
    expect(p).toBe('/workspaces/ws-1/leave-requests');
    expect(opts.body).toEqual({leaveType: 'CASUAL', startDate: '2026-12-07', endDate: '2026-12-08', reason: 'family'});
    expect(opts.body).not.toHaveProperty('totalDays');
  });

  it('routes decisions to the HR approve / reject endpoints', async () => {
    await decideLeave(scope, 'lv-1', 'APPROVE', 'ok');
    await decideLeave(scope, 'lv-1', 'REJECT');
    expect(mockScopedWrite.mock.calls[0]?.[1]).toBe('/workspaces/ws-1/leave-requests/lv-1/approve');
    expect((mockScopedWrite.mock.calls[0]?.[3] as {body: unknown}).body).toEqual({comment: 'ok'});
    expect(mockScopedWrite.mock.calls[1]?.[1]).toBe('/workspaces/ws-1/leave-requests/lv-1/reject');
    expect((mockScopedWrite.mock.calls[1]?.[3] as {body: unknown}).body).toEqual({});
  });

  it('recognises a request someone else already decided', () => {
    expect(isAlreadyDecided("Leave request is already 'APPROVED'.")).toBe(true);
    expect(isAlreadyDecided('You do not have authority to approve this leave request.')).toBe(false);
  });

  it('parses a leave request with server-computed totalDays', () => {
    const r = LeaveRequestSchema.parse({
      id: 'lv-1',
      workspaceId: 'ws-1',
      employeeId: 'e1',
      userId: 'user-1',
      leaveType: 'CASUAL',
      startDate: '2026-12-07T00:00:00.000Z',
      endDate: '2026-12-08T00:00:00.000Z',
      totalDays: 2,
      reason: null,
      status: 'PENDING',
      createdAt: '2026-12-03T10:00:00.000Z',
      employee: {id: 'e1', employeeCode: 'EMP-1', fullName: 'Ana'},
    });
    expect(r.totalDays).toBe(2);
  });
});

describe('Attendance 2.0 offline punch queue & replay', () => {
  beforeEach(async () => {
    mockScopedRead.mockReset();
    mockScopedWrite.mockReset();
    await outboxQueue.__resetForTests();
  });

  it('parses Attendance 2.0 fields (expected, paid/unpaid break, undertime, qrVerified, offlineSynced)', () => {
    const parsed = AttendanceListSchema.parse([
      {
        id: 'att-v2',
        userId: 'user-1',
        date: '2026-12-06T00:00:00.000Z',
        status: 'PRESENT',
        workMode: 'ON_SITE',
        checkInAt: '2026-12-06T04:00:00.000Z',
        checkOutAt: '2026-12-06T12:30:00.000Z',
        workMinutes: 465,
        expectedMinutes: 480,
        breakMinutes: 60,
        paidBreakMinutes: 15,
        unpaidBreakMinutes: 45,
        undertimeMinutes: 15,
        qrVerified: true,
        offlineSynced: true,
      },
    ]);
    expect(parsed[0]?.paidBreakMinutes).toBe(15);
    expect(parsed[0]?.unpaidBreakMinutes).toBe(45);
    expect(parsed[0]?.expectedMinutes).toBe(480);
    expect(parsed[0]?.undertimeMinutes).toBe(15);
    expect(parsed[0]?.qrVerified).toBe(true);
    expect(parsed[0]?.offlineSynced).toBe(true);
  });

  it('queues offline attendance punches and replays conflicts cleanly via replayAttendancePunch', async () => {
    const entry = await outboxQueue.enqueueAttendancePunch(scope, {
      eventType: 'CHECK_IN',
      occurredAt: '2026-12-06T03:30:00.000Z',
      clientEventId: 'client-1',
      workMode: 'FIELD',
    });
    expect(entry.kind).toBe('attendance.punch');

    mockScopedWrite.mockResolvedValueOnce({
      result: {
        ok: true,
        status: 200,
        data: {
          total: 1,
          syncedCount: 0,
          conflictCount: 1,
          outcomes: [
            {
              idempotencyKey: entry.idempotencyKey,
              eventType: 'CHECK_IN',
              outcome: 'CONFLICT',
              code: 'ALREADY_CHECKED_IN',
              message: 'Already checked in on server',
            },
          ],
        },
      },
      stillCurrent: true,
    });

    const outcome = await replayAttendancePunch(scope, entry);
    expect(outcome.outcome).toBe('conflict');
    expect(outcome.code).toBe('ALREADY_CHECKED_IN');

    mockScopedWrite.mockResolvedValueOnce({
      result: {
        ok: true,
        status: 200,
        data: {
          total: 1,
          syncedCount: 1,
          conflictCount: 0,
          outcomes: [{idempotencyKey: entry.idempotencyKey, eventType: 'CHECK_IN', outcome: 'SYNCED'}],
        },
      },
      stillCurrent: true,
    });

    const okOutcome = await replayAttendancePunch(scope, entry);
    expect(okOutcome.outcome).toBe('succeeded');
    expect(syncOfflineAttendance).toBeDefined();
  });

  it('Part 04: preserves idempotencyKey, mocked/challenge/device metadata across offline enqueue and replay', async () => {
    const queued = await outboxQueue.enqueueAttendancePunch(
      scope,
      {
        eventType: 'CHECK_IN',
        occurredAt: '2026-12-07T08:30:00.000Z',
        clientEventId: 'mob-cli-99',
        workMode: 'FIELD',
        latitude: 12.9716,
        longitude: 77.5946,
        accuracyMeters: 14,
        isMocked: true,
        clientRecordedAt: '2026-12-07T08:29:55.000Z',
        captureChallengeId: 'ch-123',
        accessibilityFallback: true,
        accessibilityReason: 'No front camera sensor',
        deviceId: 'install-dev-1',
        platform: 'ANDROID',
      },
      {idempotencyKey: 'idem-fixed-123'},
    );
    expect(queued.idempotencyKey).toBe('idem-fixed-123');

    mockScopedWrite.mockResolvedValueOnce({
      result: {
        ok: true,
        status: 200,
        data: {total: 1, syncedCount: 1, conflictCount: 0, outcomes: [{idempotencyKey: 'idem-fixed-123', eventType: 'CHECK_IN', outcome: 'SYNCED'}]},
      },
      stillCurrent: true,
    });
    const synced = await replayAttendancePunch(scope, queued);
    expect(synced.outcome).toBe('succeeded');
    const [, path, , reqOpts] = mockScopedWrite.mock.calls[0] as [unknown, string, unknown, {body: {events: Array<Record<string, unknown>>}}];
    expect(path).toBe('/workspaces/ws-1/attendance/offline-sync');
    expect(reqOpts.body.events[0]).toMatchObject({
      idempotencyKey: 'idem-fixed-123',
      isMocked: true,
      captureChallengeId: 'ch-123',
      accessibilityFallback: true,
      deviceId: 'install-dev-1',
      platform: 'ANDROID',
    });
  });

  it('Part 04: parses trusted devices, verification reviews, timeline, and fails closed when native camera/QR unavailable', async () => {
    const devices = TrustedDeviceListSchema.parse([
      {id: 'td-1', deviceLabel: 'Pixel 9', platform: 'ANDROID', status: 'TRUSTED', firstSeenAt: '2026-12-07T08:00:00Z'},
    ]);
    expect(devices[0]?.status).toBe('TRUSTED');

    const reviews = VerificationReviewListSchema.parse([
      {
        id: 'vr-1',
        attendanceRecordId: 'att-1',
        employeeId: 'emp-1',
        queueCategory: 'SUSPICIOUS',
        status: 'PENDING',
        riskLevel: 'HIGH',
        riskScore: 75,
        riskSignals: ['MOCK_LOCATION_FLAG'],
        createdAt: '2026-12-07T08:00:00Z',
      },
    ]);
    expect(reviews[0]?.riskLevel).toBe('HIGH');

    const timeline = VerificationTimelineSchema.parse({
      attendanceRecordId: 'att-1',
      date: '2026-12-07',
      verificationStatus: 'REVIEW_REQUIRED',
      riskLevel: 'HIGH',
      riskScore: 75,
      timeline: [],
      locationStamps: [],
      reviews,
    });
    expect(timeline.verificationStatus).toBe('REVIEW_REQUIRED');

    await registerMyTrustedDevice(scope, {installationId: 'dev-1', deviceLabel: 'Pixel 9', platform: 'ANDROID'});
    await decideTrustedDevice(scope, 'td-1', 'APPROVE', 'Verified device');
    await decideVerificationReview(scope, 'vr-1', 'APPROVE', 'Verified manager override');

    const cam = await captureAttendanceSelfie();
    expect(cam.kind).toBe('unavailable');
    const qr = await scanOfficeQrCode();
    expect(qr.kind).toBe('unavailable');
  });

  it('validates Command Center Part 05 schemas and endpoint paths', async () => {
    const ov = AttendanceCommandCenterOverviewSchema.parse({
      capabilities: {
        experienceMode: 'HR_ADMIN',
        canViewTeamOrOrgMetrics: true,
        canViewLiveBoard: true,
        canViewExceptionInbox: true,
        canViewOrgBreakdown: true,
        canApproveAttendance: true,
        canResolveDiscrepancy: true,
        canDecideVerification: true,
        canDecideCorrection: true,
        isSelfServiceOnly: false,
      },
      summary: {
        totalActiveEmployees: 12,
        scheduledWorkforce: 10,
        presentEmployees: 8,
        presentOnTime: 7,
        currentlyWorking: 6,
        employeesOnBreak: 1,
        checkedOutEmployees: 1,
        notYetCheckedIn: 1,
        awaitingShiftStart: 1,
        lateArrivals: 1,
        earlyDepartures: 0,
        absentEmployees: 0,
        halfDayAttendance: 0,
        approvedLeave: 1,
        remoteAndWfhEmployees: 2,
        fieldEmployees: 0,
        onDutyEmployees: 0,
        missingPunches: 0,
        pendingVerification: 1,
        attendanceExceptions: 1,
        totalExpectedWorkingHours: 80,
        totalActualWorkingHours: 36,
        approvedOvertimeHours: 1.5,
        attendanceRate: 88.9,
        scheduleAdherence: 77.8,
        dateKey: '2026-12-07',
        timezone: 'UTC',
        serverTimestamp: '2026-12-07T12:00:00.000Z',
      },
      selfService: {
        hasEmployeeProfile: true,
        liveState: 'WORKING',
        schedule: {
          shift: {
            name: 'Day Shift',
            startTime: '09:00',
            endTime: '18:00',
            graceMinutes: 15,
            expectedMinutes: 480,
            isOvernight: false,
          },
          scheduledToWork: true,
          isHoliday: false,
          isWeeklyOff: false,
        },
        weekSummary: {presentDays: 4, workMinutes: 1920, workHours: 32, approvedOvertimeMinutes: 60, lateDays: 0},
        upcomingHolidays: [{id: 'h-1', name: 'Founders Day', dateKey: '2026-12-20', isOptional: false}],
        pendingMyRequestsCount: 0,
        trustedDevicesCount: 1,
        serverTimestamp: '2026-12-07T12:00:00.000Z',
        timezone: 'UTC',
      },
      serverTimestamp: '2026-12-07T12:00:00.000Z',
    });
    expect(ov.summary.currentlyWorking).toBe(6);

    const board = AttendanceLiveBoardResponseSchema.parse({
      dateKey: '2026-12-07',
      timezone: 'UTC',
      serverTimestamp: '2026-12-07T12:00:00.000Z',
      summary: {totalRows: 1, workingCount: 1},
      items: [
        {
          employeeId: 'emp-1',
          userId: null,
          employeeCode: 'E001',
          fullName: 'Accountless Worker',
          departmentName: 'Field Ops',
          branchName: 'HQ',
          managerName: 'Boss',
          dailyStatus: 'PRESENT',
          liveState: 'WORKING',
          workMode: 'FIELD',
          firstCheckInAt: '2026-12-07T09:00:00.000Z',
          latestCheckOutAt: null,
          activeSessionStartedAt: '2026-12-07T09:00:00.000Z',
          liveWorkMinutes: 180,
          breakDurationMinutes: 0,
          lateMinutes: 0,
          approvedOvertimeMinutes: 0,
          openExceptionCount: 0,
          verificationStatus: 'VERIFIED',
          assignedShift: {name: 'Day', startTime: '09:00', endTime: '18:00'},
        },
      ],
      pagination: {page: 1, pageSize: 20, total: 1, totalPages: 1, hasMore: false},
    });
    expect(board.items[0]?.userId).toBeNull();

    const org = AttendanceOrgBreakdownSchema.parse({
      groupBy: 'DEPARTMENT',
      dateKey: '2026-12-07',
      items: [
        {
          id: 'd-1',
          name: 'Engineering',
          totalEmployees: 10,
          scheduledCount: 10,
          presentCount: 9,
          currentlyWorkingCount: 8,
          onBreakCount: 1,
          absentCount: 0,
          approvedLeaveCount: 1,
          lateArrivalsCount: 1,
          attendanceRate: 100,
          understaffedShiftsCount: 0,
        },
      ],
    });
    expect(org.items[0]?.attendanceRate).toBe(100);

    const ex = AttendanceExceptionInboxSchema.parse({
      items: [
        {
          exceptionKey: 'ex-1',
          category: 'LATE_EXCEPTION',
          severity: 'MEDIUM',
          reason: 'Late arrival',
          employeeId: 'emp-1',
          employeeName: 'Alice',
          departmentName: 'Eng',
          dateKey: '2026-12-07',
          ageHours: 2,
          recordId: 'r-1',
          reviewId: null,
          requestId: null,
        },
      ],
      total: 1,
    });
    expect(ex.total).toBe(1);

    const detail = AttendanceEmployeeDetailSchema.parse({
      dateKey: '2026-12-07',
      timezone: 'UTC',
      canViewRawCoordinates: false,
      employee: {id: 'emp-1', fullName: 'Alice', employeeCode: 'E001', departmentName: 'Eng', branchName: 'HQ', designation: 'SWE'},
      schedule: {shift: {name: 'Day', startTime: '09:00', endTime: '18:00'}},
      record: null,
      recentHistory: [],
    });
    expect(detail.canViewRawCoordinates).toBe(false);

    mockScopedRead.mockResolvedValue({ok: true, data: ov});
    await fetchAttendanceCommandCenterOverview(scope, {period: 'TODAY'});
    await fetchAttendanceCommandCenterLiveBoard(scope, {liveStatus: 'WORKING', pageSize: 10});
    await fetchAttendanceCommandCenterOrgBreakdown(scope, {groupBy: 'BRANCH'});
    await fetchAttendanceCommandCenterExceptions(scope, {severity: 'HIGH'});
    await fetchAttendanceCommandCenterEmployeeDetail(scope, 'emp-1', '2026-12-07');
    expect(mockScopedRead.mock.calls.some(c => c[1].includes('/attendance/command-center/overview?period=TODAY'))).toBe(true);
    expect(mockScopedRead.mock.calls.some(c => c[1].includes('/attendance/command-center/live-board?liveStatus=WORKING'))).toBe(true);
    expect(mockScopedRead.mock.calls.some(c => c[1].includes('/attendance/command-center/employees/emp-1?date=2026-12-07'))).toBe(true);
  });

  it('validates Part 06 attendance calendar, day timeline, team matrix & correction submission contracts', async () => {
    const sampleCell = {
      dateKey: '2024-02-29',
      dayOfMonth: 29,
      isoWeekday: 4,
      employeeId: 'emp-1',
      recordId: null,
      dataOrigin: 'ON_LEAVE',
      isFuture: false,
      isToday: false,
      isPast: true,
      primaryStatus: 'ON_LEAVE',
      persistedStatus: null,
      liveState: null,
      workMode: null,
      scheduledToWork: false,
      isHoliday: false,
      holidayName: null,
      isWeeklyOff: false,
      leave: {
        hasLeave: true,
        hasApprovedLeave: true,
        hasPendingLeave: false,
        status: 'APPROVED',
        durationMode: 'FULL_DAY',
        leaveType: 'ANNUAL',
        isPaid: true,
        halfDaySlot: null,
        startTime: null,
        endTime: null,
        totalDays: 1,
        totalHours: null,
      },
      shift: {
        id: null,
        name: 'Standard',
        shiftType: 'FIXED',
        startTime: '09:00',
        endTime: '18:00',
        isOvernight: false,
        version: 1,
        hasSplitSegments: false,
      },
      policy: {policyId: null, policyName: null, versionNumber: null},
      hours: {
        expectedMinutes: 0,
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
      payroll: {periodKey: '2024-02', periodStatus: 'OPEN', isLocked: false, payableUnits: 1, hasRetroAdjustment: false},
      indicators: {hasLeave: true, isFuture: false},
    };

    const grid = buildCalendarMonthGrid([sampleCell]);
    expect(grid.length).toBe(7);
    expect(grid[3]?.dateKey).toBe('2024-02-29');

    expect(attendanceStatusLabel('MISSING_PUNCH')).toBe('Missing punch');
    expect(attendanceStatusSemantic('MISSING_PUNCH')).toBe('warning');
    expect(attendanceStatusSemantic('UPCOMING_SHIFT')).toBe('neutral');

    const cal = AttendanceCalendarEmployeeSchema.parse({
      view: 'MONTHLY',
      displayMode: 'ATTENDANCE',
      range: {fromKey: '2024-02-01', toKey: '2024-02-29', anchorDateKey: '2024-02-01', todayKey: '2026-12-07', year: 2024, month: 2, daysCount: 29},
      timezone: 'UTC',
      capabilities: {
        experienceMode: 'EMPLOYEE',
        canViewTeamOrOrgMetrics: false,
        canViewLiveBoard: false,
        canViewActivityFeed: false,
        canViewExceptionInbox: false,
        canViewOrgBreakdown: false,
        canViewAnalyticsCharts: false,
        canViewRecordsTable: false,
        canApproveAttendance: false,
        canResolveDiscrepancy: false,
        canDecideVerification: false,
        canDecideCorrection: false,
        canManualEntry: false,
        canBulkCorrect: false,
        canExportAttendance: false,
        canManageSettings: false,
        canManagePolicies: false,
        canCustomizeDashboard: false,
        isSelfServiceOnly: true,
      },
      hrmsAvailable: true,
      employee: {id: 'emp-1', employeeCode: 'E001', fullName: 'Alice', departmentName: 'Eng', branchName: 'HQ', workMode: 'ON_SITE'},
      cells: [sampleCell],
      matchingDateKeys: ['2024-02-29'],
      summary: {
        fromKey: '2024-02-01',
        toKey: '2024-02-29',
        calendarDays: 29,
        scheduledWorkingDays: 20,
        presentDays: 19,
        halfDays: 0,
        absentDays: 0,
        paidLeaveDays: 1,
        unpaidLeaveDays: 0,
        holidayDays: 0,
        weeklyOffDays: 8,
        notScheduledDays: 0,
        upcomingDays: 0,
        remoteAndFieldDays: 0,
        onDutyDays: 0,
        lateOccurrences: 0,
        earlyDepartureOccurrences: 0,
        missingPunchCount: 0,
        openExceptionsCount: 0,
        pendingCorrectionCount: 0,
        pendingVerificationCount: 0,
        totalExpectedMinutes: 9600,
        totalActualMinutes: 9120,
        totalGrossMinutes: 9600,
        totalPaidBreakMinutes: 0,
        totalUnpaidBreakMinutes: 0,
        totalRawOvertimeMinutes: 0,
        totalApprovedOvertimeMinutes: 0,
        totalUndertimeMinutes: 0,
        payableUnits: 20,
        attendanceRate: 100,
        onTimeRate: 100,
      },
      serverTimestamp: '2026-12-07T10:00:00.000Z',
    });
    expect(cal.cells[0]?.dateKey).toBe('2024-02-29');

    const matrix = AttendanceCalendarMatrixSchema.parse({
      view: 'MONTHLY',
      displayMode: 'ATTENDANCE',
      matrixGroupBy: 'DEPARTMENT',
      density: 'STANDARD',
      range: {fromKey: '2024-02-01', toKey: '2024-02-29', dateKeys: ['2024-02-29'], todayKey: '2026-12-07', year: 2024, month: 2},
      capabilities: cal.capabilities,
      pagination: {page: 1, pageSize: 20, total: 1, totalPages: 1},
      rows: [{employee: cal.employee, groupLabel: 'Eng', cells: [sampleCell], summary: cal.summary}],
      workforceSummary: {
        totalEmployeesInPage: 1,
        totalPresentDays: 19,
        totalAbsentDays: 0,
        totalLeaveDays: 1,
        totalLateOccurrences: 0,
        totalOpenExceptions: 0,
        totalPayableUnits: 20,
      },
    });
    expect(matrix.rows).toHaveLength(1);

    const dayDetail = AttendanceCalendarDayDetailSchema.parse({
      dateKey: '2024-02-29',
      timezone: 'UTC',
      canViewRawCoordinates: false,
      employee: {id: 'emp-1', fullName: 'Alice', employeeCode: 'E001', departmentName: 'Eng', branchName: 'HQ', designation: 'SWE'},
      schedule: {shift: {name: 'Standard', startTime: '09:00', endTime: '18:00'}},
      record: null,
      recentHistory: [],
      calendarCell: sampleCell,
      timeline: [],
      crossesMidnight: false,
      payrollPeriod: null,
      correctionPolicy: {
        regularizationSubmissionWindowDays: 14,
        maxRegularizationRequestsPerMonth: 5,
        usedThisMonth: 0,
        regularizationRequireEvidence: false,
        hasPendingCorrection: false,
      },
      contextualActions: {
        canApproveRecord: false,
        canResolveDiscrepancy: false,
        canReviewVerification: false,
        canRequestCorrection: true,
        isPeriodLocked: false,
      },
    });
    expect(dayDetail.contextualActions.canRequestCorrection).toBe(true);

    await fetchAttendanceCalendarEmployee(scope, {view: 'MONTHLY', year: 2024, month: 2});
    await fetchAttendanceCalendarMatrix(scope, {year: 2024, month: 2, page: 1, pageSize: 20});
    await fetchAttendanceCalendarDayDetail(scope, {employeeId: 'emp-1', date: '2024-02-29'});
    await fetchAttendanceCorrections(scope, {status: 'PENDING'});
    await submitAttendanceCorrection(scope, {
      targetDate: '2026-12-06',
      correctionCategory: 'MISSED_PUNCH',
      reason: 'Forgot swipe out',
    });

    expect(mockScopedRead.mock.calls.some(c => c[1].includes('/attendance/calendar/employee'))).toBe(true);
    expect(mockScopedRead.mock.calls.some(c => c[1].includes('/attendance/calendar/matrix'))).toBe(true);
    expect(mockScopedRead.mock.calls.some(c => c[1].includes('/attendance/calendar/day-detail'))).toBe(true);
    expect(mockScopedRead.mock.calls.some(c => c[1].includes('/attendance/corrections'))).toBe(true);
    expect(mockScopedWrite.mock.calls.some(c => c[1].includes('/attendance/corrections'))).toBe(true);
  });

  it('calls Part 07 unified approvals, disputes, supervisor crew & missing punch endpoints under /attendance/', async () => {
    const opsScope = {accountId: 'u1', workspaceId: 'ws1'} as unknown as Parameters<typeof fetchUnifiedAttendanceApprovals>[0];
    mockScopedRead.mockClear();
    mockScopedWrite.mockClear();

    mockScopedRead.mockResolvedValue({ok: true, data: {tab: 'ALL', count: 1, items: []}});
    await fetchUnifiedAttendanceApprovals(opsScope, {tab: 'AWAITING_MY_APPROVAL'});

    mockScopedRead.mockResolvedValue({
      ok: true,
      data: {
        dateKey: '2026-12-07',
        crew: [{id: 'e1', employeeCode: 'C-1', fullName: 'Crew Worker', isAccountless: true}],
      },
    });
    const crew = await fetchSupervisorCrewRoster(opsScope, {date: '2026-12-07'});
    expect(crew?.ok && crew.data.crew[0]?.isAccountless).toBe(true);

    mockScopedRead.mockResolvedValue({ok: true, data: {from: '2026-12-01', to: '2026-12-07', items: []}});
    await fetchMissingPunchQueueMobile(opsScope);

    mockScopedWrite.mockResolvedValue({ok: true, data: {processed: 1}});
    await markSupervisorCrew(opsScope, {employeeIds: ['e1'], date: '2026-12-07', action: 'CHECK_IN', reason: 'Morning shift'});
    await submitAttendanceDispute(opsScope, {date: '2026-12-07', disputeCategory: 'WRONG_TIMESTAMP', reason: 'Clock lag'});
    await resolveMissingPunchMobile(opsScope, 'rec1', {action: 'REQUEST_CLARIFICATION', note: 'Verify exit time'});

    expect(mockScopedRead.mock.calls.some(c => c[1].includes('/attendance/approvals/unified'))).toBe(true);
    expect(mockScopedRead.mock.calls.some(c => c[1].includes('/attendance/supervisor/roster'))).toBe(true);
    expect(mockScopedRead.mock.calls.some(c => c[1].includes('/attendance/missing-punches/queue'))).toBe(true);
    expect(mockScopedWrite.mock.calls.some(c => c[1].includes('/attendance/supervisor/mark'))).toBe(true);
    expect(mockScopedWrite.mock.calls.some(c => c[1].includes('/attendance/disputes'))).toBe(true);
    expect(mockScopedWrite.mock.calls.some(c => c[1].includes('/attendance/missing-punches/rec1/resolve'))).toBe(true);
  });

  it('Part 09: parses field workforce schemas, calls /attendance/field/* APIs, and replays offline field & visit events', async () => {
    const fieldScope = {accountId: 'u1', workspaceId: 'ws-field'} as unknown as Parameters<typeof fetchFieldOverviewMobile>[0];
    mockScopedRead.mockClear();
    mockScopedWrite.mockClear();

    const overviewParsed = FieldOverviewSchema.parse({
      dateRange: {fromKey: '2026-12-07', toKey: '2026-12-07', focusKey: '2026-12-07', timezone: 'UTC'},
      locationIntelligence: {moduleActive: false, canViewLive: false, canViewHistory: false, reason: 'MODULE_INACTIVE'},
      totals: {
        scopedEmployees: 3,
        activeLocationsCount: 2,
        pendingTempAuthorizations: 1,
        openGapReports: 0,
        officeMinutes: 120,
        fieldWorkMinutes: 180,
        travelMinutes: 45,
        waitingMinutes: 15,
        unclassifiedFieldMinutes: 0,
        visitStats: {totalPlanned: 2, completed: 1, checkedIn: 1, inTransit: 0, missed: 0},
      },
    });
    expect(overviewParsed.totals.fieldWorkMinutes).toBe(180);

    const boardParsed = FieldAvailabilityBoardSchema.parse({
      dateKey: '2026-12-07',
      timezone: 'UTC',
      locationIntelligence: {moduleActive: false, canViewLive: false},
      rows: [
        {
          employeeId: 'emp-f1',
          userId: 'u-f1',
          employeeCode: 'F-01',
          fullName: 'Field Tech',
          workMode: 'FIELD',
          availabilityState: 'LOCATION_UNAVAILABLE',
          activeSessionType: 'CORE_WORK',
          activeLocationName: 'Client Site A',
          fieldWorkMinutes: 180,
          travelMinutes: 45,
          officeMinutes: 0,
          waitingMinutes: 0,
          activeVisit: {id: 'v-1', title: 'Site Inspection', status: 'CHECKED_IN', clientName: 'Acme', projectName: 'Rollout', taskTitle: 'Install Gateway'},
          locationVisibility: 'HIDDEN_OFF_DUTY',
          liveLocation: null,
        },
      ],
    });
    expect(boardParsed.rows[0]?.availabilityState).toBe('LOCATION_UNAVAILABLE');

    const visitParsed = FieldClientVisitSchema.parse({
      id: 'v-1',
      title: 'Site Inspection',
      purpose: 'Inspect cabinet',
      status: 'PLANNED',
      plannedArrivalAt: '2026-12-07T10:00:00.000Z',
      expectedDurationMinutes: 60,
      location: {id: 'loc-1', name: 'Acme HQ', kind: 'CLIENT_SITE'},
      client: {id: 'cli-1', name: 'Acme'},
      project: {id: 'prj-1', name: 'Rollout'},
      task: {id: 'tsk-1', title: 'Install Gateway', taskKey: 'PRO-1'},
    });
    expect(visitParsed.task?.taskKey).toBe('PRO-1');

    const authParsed = FieldLocationAuthorizationSchema.parse({
      id: 'auth-1',
      label: 'Temp Gate 2',
      authorizationType: 'TEMPORARY_CLIENT_GEOFENCE',
      latitude: 25.2,
      longitude: 55.27,
      radiusMeters: 150,
      validFrom: '2026-12-07T08:00:00.000Z',
      validTo: '2026-12-07T16:00:00.000Z',
      status: 'PENDING_APPROVAL',
      reason: 'Pop-up installation booth',
      employee: {id: 'emp-f1', fullName: 'Field Tech', employeeCode: 'F-01'},
    });
    expect(authParsed.status).toBe('PENDING_APPROVAL');

    mockScopedRead.mockResolvedValue({ok: true, data: overviewParsed});
    await fetchFieldOverviewMobile(fieldScope, {date: '2026-12-07'});
    mockScopedRead.mockResolvedValue({ok: true, data: boardParsed});
    await fetchFieldBoardMobile(fieldScope, {date: '2026-12-07'});
    mockScopedRead.mockResolvedValue({ok: true, data: [visitParsed]});
    await fetchFieldVisitsMobile(fieldScope, {date: '2026-12-07'});
    mockScopedRead.mockResolvedValue({ok: true, data: [authParsed]});
    await fetchFieldAuthorizationsMobile(fieldScope, {status: 'PENDING_APPROVAL'});

    mockScopedWrite.mockResolvedValue({result: {ok: true, status: 200, data: {ok: true}}, stillCurrent: true});
    await switchWorkModeMobile(fieldScope, {targetMode: 'TRAVEL', fieldVisitId: 'v-1'});
    await transitionFieldVisitMobile(fieldScope, 'v-1', 'CHECK_IN', {latitude: 25.2, longitude: 55.27});
    await requestFieldAuthorizationMobile(fieldScope, {
      label: 'Temp Gate 2',
      latitude: 25.2,
      longitude: 55.27,
      radiusMeters: 150,
      validFrom: '2026-12-07T08:00:00.000Z',
      validTo: '2026-12-07T16:00:00.000Z',
    });
    await decideFieldAuthorizationMobile(fieldScope, 'auth-1', 'APPROVE', 'Verified schedule');
    await submitWorkModeCorrectionMobile(fieldScope, {date: '2026-12-07', requestedWorkMode: 'FIELD', reason: 'Dispatched mid-morning'});

    expect(mockScopedRead.mock.calls.some(c => c[1].includes('/attendance/field/overview'))).toBe(true);
    expect(mockScopedRead.mock.calls.some(c => c[1].includes('/attendance/field/board'))).toBe(true);
    expect(mockScopedRead.mock.calls.some(c => c[1].includes('/attendance/field/visits'))).toBe(true);
    expect(mockScopedRead.mock.calls.some(c => c[1].includes('/attendance/field/authorizations'))).toBe(true);
    expect(mockScopedWrite.mock.calls.some(c => c[1].includes('/attendance/field/work-mode/switch'))).toBe(true);
    expect(mockScopedWrite.mock.calls.some(c => c[1].includes('/attendance/field/visits/v-1/check-in'))).toBe(true);
    expect(mockScopedWrite.mock.calls.some(c => c[1].includes('/attendance/field/authorizations/auth-1/decide'))).toBe(true);
    expect(mockScopedWrite.mock.calls.some(c => c[1].includes('/attendance/field/work-mode/requests'))).toBe(true);

    // Offline outbox replay for WORK_MODE_SWITCH and FIELD_VISIT_COMPLETE
    const switchQueued = await outboxQueue.enqueueAttendancePunch(
      fieldScope,
      {
        eventType: 'WORK_MODE_SWITCH',
        occurredAt: '2026-12-07T09:15:00.000Z',
        clientEventId: 'mob-field-switch-1',
        workMode: 'FIELD',
        sessionType: 'TRAVEL',
        isPayableTravel: true,
        fieldVisitId: 'v-1',
      },
      {idempotencyKey: 'idem-field-switch-1'},
    );
    mockScopedWrite.mockClear();
    mockScopedWrite.mockResolvedValueOnce({
      result: {
        ok: true,
        status: 200,
        data: {total: 1, syncedCount: 1, conflictCount: 0, outcomes: [{idempotencyKey: 'idem-field-switch-1', eventType: 'WORK_MODE_SWITCH', outcome: 'SYNCED'}]},
      },
      stillCurrent: true,
    });
    const switchRes = await replayAttendancePunch(fieldScope, switchQueued);
    expect(switchRes.outcome).toBe('succeeded');
    const [, switchPath, , switchReq] = mockScopedWrite.mock.calls[0] as [
      unknown,
      string,
      unknown,
      {body: {events: Array<Record<string, unknown>>}},
    ];
    expect(switchPath).toBe('/workspaces/ws-field/attendance/offline-sync');
    expect(switchReq.body.events[0]).toMatchObject({
      eventType: 'WORK_MODE_SWITCH',
      sessionType: 'TRAVEL',
      isPayableTravel: true,
      fieldVisitId: 'v-1',
    });

    const completeQueued = await outboxQueue.enqueueAttendancePunch(
      fieldScope,
      {
        eventType: 'FIELD_VISIT_COMPLETE',
        occurredAt: '2026-12-07T11:30:00.000Z',
        clientEventId: 'mob-field-complete-1',
        workMode: 'FIELD',
        fieldVisitId: 'v-1',
        visitOutcome: 'Gateway installed offline',
      },
      {idempotencyKey: 'idem-field-complete-1'},
    );
    mockScopedWrite.mockClear();
    mockScopedWrite.mockResolvedValueOnce({
      result: {
        ok: true,
        status: 200,
        data: {total: 1, syncedCount: 1, conflictCount: 0, outcomes: [{idempotencyKey: 'idem-field-complete-1', eventType: 'FIELD_VISIT_COMPLETE', outcome: 'SYNCED'}]},
      },
      stillCurrent: true,
    });
    const completeRes = await replayAttendancePunch(fieldScope, completeQueued);
    expect(completeRes.outcome).toBe('succeeded');
    const [, , , completeReq] = mockScopedWrite.mock.calls[0] as [
      unknown,
      string,
      unknown,
      {body: {events: Array<Record<string, unknown>>}},
    ];
    expect(completeReq.body.events[0]).toMatchObject({
      eventType: 'FIELD_VISIT_COMPLETE',
      fieldVisitId: 'v-1',
      visitOutcome: 'Gateway installed offline',
    });
  });
});
