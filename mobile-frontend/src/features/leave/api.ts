/**
 * Leave bindings (hr.controller.ts, leave.service.ts).
 *
 * Supported: list (status/userId/departmentId), apply (leaveType, startDate,
 * endDate, reason), cancel a PENDING request (own, or leave.manage), approve /
 * reject with an optional comment (leave.approve / leave.reject, scope-checked).
 * The server computes `totalDays`, rejects overlapping PENDING/APPROVED requests
 * and refuses a second decision ("Leave request is already 'APPROVED'.").
 *
 * NOT supported by the backend (so not offered): leave balances, half days,
 * attachments, "request changes". Leave decisions use these HR endpoints, not
 * the Approval Engine. See KNOWN_ISSUES MOB9-001.
 */

import {z} from 'zod';

import type {ApiResult} from '../../api/client';
import {scopedRead, scopedWrite, type ScopedWriteResult} from '../../api/scoped';
import {apiPaths} from '../../config/api';
import type {ConfirmedScope} from '../workspaces/types';

const nstr = z.string().nullable().optional();

/** CreateLeaveRequestDto @IsEnum list (backend hr.dto.ts). */
export const LEAVE_TYPES = ['ANNUAL', 'SICK', 'CASUAL', 'UNPAID', 'MATERNITY', 'PATERNITY', 'OTHER'] as const;
export type LeaveType = (typeof LEAVE_TYPES)[number];

const LEAVE_TYPE_LABELS: Record<string, string> = {
  ANNUAL: 'Annual leave',
  SICK: 'Sick leave',
  CASUAL: 'Casual leave',
  UNPAID: 'Unpaid leave',
  MATERNITY: 'Maternity leave',
  PATERNITY: 'Paternity leave',
  OTHER: 'Other leave',
};

export function leaveTypeLabel(type: string): string {
  return LEAVE_TYPE_LABELS[type] ?? type;
}

export const LeaveRequestSchema = z.object({
  id: z.string(),
  userId: nstr,
  leaveType: z.string(),
  durationMode: nstr,
  startDate: z.string(),
  endDate: z.string(),
  totalDays: z.number(),
  reason: nstr,
  status: z.string(),
  reviewComment: nstr,
  reviewedAt: nstr,
  createdAt: z.string(),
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
export type LeaveRequest = z.infer<typeof LeaveRequestSchema>;

/** Approve / reject / cancel answer the bare updated row (no relations). */
export const LeaveAckSchema = z.object({id: z.string(), status: z.string()}).passthrough();

export function fetchLeaveRequests(
  scope: ConfirmedScope,
  q: {status?: string | undefined; userId?: string | undefined; departmentId?: string | undefined},
  signal?: AbortSignal,
): Promise<ApiResult<LeaveRequest[]> | null> {
  return scopedRead(scope, apiPaths.workspaceLeaveRequests(scope.workspaceId), z.array(LeaveRequestSchema), {
    signal,
    query: {status: q.status, userId: q.userId, departmentId: q.departmentId},
  });
}

export interface LeaveApplication {
  readonly leaveType: LeaveType;
  readonly startDate: string;
  readonly endDate: string;
  readonly reason?: string | undefined;
}

export function applyForLeave(scope: ConfirmedScope, body: LeaveApplication): Promise<ScopedWriteResult<LeaveRequest>> {
  return scopedWrite(scope, apiPaths.workspaceLeaveRequests(scope.workspaceId), LeaveRequestSchema, {
    method: 'POST',
    body: {
      leaveType: body.leaveType,
      startDate: body.startDate,
      endDate: body.endDate,
      ...(body.reason != null && body.reason.trim() !== '' ? {reason: body.reason.trim()} : {}),
    },
  });
}

export type LeaveAck = z.infer<typeof LeaveAckSchema>;

export function cancelLeave(scope: ConfirmedScope, leaveId: string): Promise<ScopedWriteResult<LeaveAck>> {
  return scopedWrite(scope, apiPaths.workspaceLeaveCancel(scope.workspaceId, leaveId), LeaveAckSchema, {
    method: 'POST',
    body: {},
  });
}

export function decideLeave(
  scope: ConfirmedScope,
  leaveId: string,
  decision: 'APPROVE' | 'REJECT',
  comment?: string,
): Promise<ScopedWriteResult<LeaveAck>> {
  const path =
    decision === 'APPROVE'
      ? apiPaths.workspaceLeaveApprove(scope.workspaceId, leaveId)
      : apiPaths.workspaceLeaveReject(scope.workspaceId, leaveId);
  return scopedWrite(scope, path, LeaveAckSchema, {
    method: 'POST',
    body: comment != null && comment.trim() !== '' ? {comment: comment.trim()} : {},
  });
}

// ------------------------------------------------------------------ pure helpers

/** Client-side form check; the server re-validates everything. */
export function validateApplication(input: {leaveType: string | null; startDate: string; endDate: string}, isValidDay: (s: string) => boolean): Record<string, string> {
  const errors: Record<string, string> = {};
  if (input.leaveType == null || !(LEAVE_TYPES as ReadonlyArray<string>).includes(input.leaveType)) {
    errors.leaveType = 'Choose a leave type.';
  }
  if (!isValidDay(input.startDate)) {
    errors.startDate = 'Enter a start date (YYYY-MM-DD).';
  }
  if (!isValidDay(input.endDate)) {
    errors.endDate = 'Enter an end date (YYYY-MM-DD).';
  }
  if (errors.startDate == null && errors.endDate == null && input.endDate < input.startDate) {
    errors.endDate = 'The end date cannot be before the start date.';
  }
  return errors;
}

/** "Leave request is already 'APPROVED'." — someone else decided first. */
export function isAlreadyDecided(detail: string | undefined): boolean {
  return detail != null && /already '?[A-Z_]+'?/i.test(detail) && /leave request/i.test(detail);
}

export function leaveStatusSemantic(status: string): 'success' | 'warning' | 'danger' | 'neutral' {
  switch (status) {
    case 'APPROVED':
      return 'success';
    case 'PENDING':
      return 'warning';
    case 'REJECTED':
      return 'danger';
    default:
      return 'neutral';
  }
}

const STATUS_LABELS: Record<string, string> = {PENDING: 'Pending', APPROVED: 'Approved', REJECTED: 'Rejected', CANCELLED: 'Cancelled'};

export function leaveStatusLabel(status: string): string {
  return STATUS_LABELS[status] ?? status;
}
