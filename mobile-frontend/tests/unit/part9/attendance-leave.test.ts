const mockScopedRead = jest.fn();
const mockScopedWrite = jest.fn();
jest.mock('../../../src/api/scoped', () => ({
  scopedRead: (...a: unknown[]) => mockScopedRead(...a),
  scopedWrite: (...a: unknown[]) => mockScopedWrite(...a),
  invalidateScoped: jest.fn(),
}));

import {isValidDayKey} from '../../../src/components/dates';
import {
  AttendanceListSchema,
  checkIn,
  countByStatus,
  deriveTodayState,
  fetchAttendance,
  isAlreadyRecorded,
  syncOfflineAttendance,
  type AttendanceRecord,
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
});
