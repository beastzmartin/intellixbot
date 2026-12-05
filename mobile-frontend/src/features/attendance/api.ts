/**
 * Attendance bindings (hr.controller.ts, attendance.service.ts).
 *
 * Supported by the backend and used here: check in, check out, list records
 * (from/to/userId/departmentId/status). The server decides the attendance day
 * (workspace time zone), LATE status, timestamps and worked minutes, and
 * refuses a second check-in or check-out with 400.
 *
 * NOT supported by the backend (so not offered): breaks, GPS / selfie evidence,
 * correction requests. See KNOWN_ISSUES MOB9-001.
 */

import {z} from 'zod';

import type {ApiResult} from '../../api/client';
import {scopedRead, scopedWrite, type ScopedWriteResult} from '../../api/scoped';
import {serverDayKey} from '../../components/dates';
import {apiPaths} from '../../config/api';
import type {ConfirmedScope} from '../workspaces/types';

const nstr = z.string().nullable().optional();

export const ATTENDANCE_STATUSES = ['PRESENT', 'LATE', 'REMOTE', 'HALF_DAY', 'ABSENT', 'ON_LEAVE', 'HOLIDAY', 'WEEKLY_OFF'] as const;

export const AttendanceSessionSchema = z.object({
  id: z.string(),
  sessionType: z.string(),
  startedAt: z.string(),
  endedAt: nstr,
  durationMinutes: z.number().optional(),
});

export const AttendanceRecordSchema = z.object({
  id: z.string(),
  userId: nstr,
  date: z.string(),
  status: z.string(),
  workMode: nstr,
  checkInAt: nstr,
  checkOutAt: nstr,
  workMinutes: z.number().nullable().optional(),
  breakMinutes: z.number().nullable().optional(),
  lateMinutes: z.number().nullable().optional(),
  overtimeMinutes: z.number().nullable().optional(),
  payableUnits: z.number().nullable().optional(),
  discrepancyCode: nstr,
  discrepancyStatus: nstr,
  notes: nstr,
  approvedAt: nstr,
  shift: z.object({id: z.string(), name: z.string(), code: nstr, startTime: z.string(), endTime: z.string()}).nullable().optional(),
  sessions: z.array(AttendanceSessionSchema).optional(),
  employee: z
    .object({
      id: z.string(),
      fullName: nstr,
      designation: nstr,
      department: z.object({id: z.string(), name: z.string()}).nullable().optional(),
    })
    .nullable()
    .optional(),
  user: z.object({id: z.string(), displayName: nstr, avatarUrl: nstr}).nullable().optional(),
});
export type AttendanceRecord = z.infer<typeof AttendanceRecordSchema>;

export const AttendanceListSchema = z.array(AttendanceRecordSchema);

export interface AttendanceQuery {
  readonly from?: string | undefined;
  readonly to?: string | undefined;
  readonly userId?: string | undefined;
  readonly departmentId?: string | undefined;
  readonly status?: string | undefined;
}

export function fetchAttendance(
  scope: ConfirmedScope,
  q: AttendanceQuery,
  signal?: AbortSignal,
): Promise<ApiResult<AttendanceRecord[]> | null> {
  return scopedRead(scope, apiPaths.workspaceAttendance(scope.workspaceId), AttendanceListSchema, {
    signal,
    query: {from: q.from, to: q.to, userId: q.userId, departmentId: q.departmentId, status: q.status},
  });
}

/** Check-in/out answers include `employee` but not `user`; the same schema covers both. */
export function checkIn(scope: ConfirmedScope): Promise<ScopedWriteResult<AttendanceRecord>> {
  return scopedWrite(scope, apiPaths.workspaceAttendanceCheckIn(scope.workspaceId), AttendanceRecordSchema, {
    method: 'POST',
    body: {},
  });
}

export function checkOut(scope: ConfirmedScope): Promise<ScopedWriteResult<AttendanceRecord>> {
  return scopedWrite(scope, apiPaths.workspaceAttendanceCheckOut(scope.workspaceId), AttendanceRecordSchema, {
    method: 'POST',
    body: {},
  });
}

export function startAttendanceBreak(scope: ConfirmedScope): Promise<ScopedWriteResult<unknown>> {
  return scopedWrite(scope, apiPaths.workspaceAttendanceBreakStart(scope.workspaceId), z.any(), {
    method: 'POST',
    body: {},
  });
}

export function endAttendanceBreak(scope: ConfirmedScope): Promise<ScopedWriteResult<unknown>> {
  return scopedWrite(scope, apiPaths.workspaceAttendanceBreakEnd(scope.workspaceId), z.any(), {
    method: 'POST',
    body: {},
  });
}

// ------------------------------------------------------------------ pure helpers

export type TodayState =
  | {kind: 'not-checked-in'}
  | {kind: 'checked-in'; record: AttendanceRecord}
  | {kind: 'checked-out'; record: AttendanceRecord}
  | {kind: 'recorded'; record: AttendanceRecord};

/**
 * Today's state from the person's own records around today. The server keys a
 * record by the WORKSPACE's calendar day, which can differ from the device's
 * near midnight, so: an open record (checked in, not out) in the three-day
 * window is the current one; otherwise the newest record dated today or
 * tomorrow (a workspace ahead of the device) is.
 */
export function deriveTodayState(
  records: ReadonlyArray<AttendanceRecord>,
  todayKey: string,
  yesterdayKey: string,
  tomorrowKey: string = todayKey,
): TodayState {
  const sorted = [...records].sort((a, b) => (serverDayKey(b.date) ?? '').localeCompare(serverDayKey(a.date) ?? ''));
  const window = new Set([yesterdayKey, todayKey, tomorrowKey]);
  const open = sorted.find(r => {
    const k = serverDayKey(r.date);
    return r.checkInAt != null && r.checkOutAt == null && k != null && window.has(k);
  });
  if (open != null) {
    return {kind: 'checked-in', record: open};
  }
  const today = sorted.find(r => {
    const k = serverDayKey(r.date);
    return k === todayKey || k === tomorrowKey;
  });
  if (today == null) {
    return {kind: 'not-checked-in'};
  }
  if (today.checkInAt != null && today.checkOutAt != null) {
    return {kind: 'checked-out', record: today};
  }
  if (today.checkInAt == null) {
    // e.g. ON_LEAVE / HOLIDAY / ABSENT entered by an administrator
    return {kind: 'recorded', record: today};
  }
  return {kind: 'checked-in', record: today};
}

/** Counts by server status for a set of records (one row per person per day). */
export function countByStatus(records: ReadonlyArray<Pick<AttendanceRecord, 'status'>>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const r of records) {
    out[r.status] = (out[r.status] ?? 0) + 1;
  }
  return out;
}

const STATUS_LABELS: Record<string, string> = {
  PRESENT: 'Present',
  LATE: 'Late',
  REMOTE: 'Remote',
  HALF_DAY: 'Half day',
  ABSENT: 'Absent',
  ON_LEAVE: 'On leave',
  HOLIDAY: 'Holiday',
  WEEKLY_OFF: 'Weekly off',
};

export function attendanceStatusLabel(status: string): string {
  return STATUS_LABELS[status] ?? status;
}

export function attendanceStatusSemantic(status: string): 'success' | 'warning' | 'danger' | 'info' | 'neutral' {
  switch (status) {
    case 'PRESENT':
    case 'REMOTE':
      return 'success';
    case 'LATE':
    case 'HALF_DAY':
      return 'warning';
    case 'ABSENT':
      return 'danger';
    case 'ON_LEAVE':
    case 'HOLIDAY':
    case 'WEEKLY_OFF':
      return 'info';
    default:
      return 'neutral';
  }
}

/** Server 400s that mean "already done" — reconcile instead of showing a failure. */
export function isAlreadyRecorded(detail: string | undefined): boolean {
  return detail != null && /already (checked in|checked out)/i.test(detail);
}
