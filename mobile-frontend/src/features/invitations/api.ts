/**
 * Invitation bindings (verified in ../contracts/api/openapi.json).
 *
 * Recipient account (no scope):
 *   GET  /me/invitations                     UserContextController_getPendingInvitations  -> pending, addressed to the verified phone/email
 *   POST /invitations/{invitationId}/accept  InvitationsController_acceptInvitation   body AcceptInvitationDto {} (token only for open links; not used)
 *   POST /invitations/{invitationId}/decline InvitationsController_declineInvitation
 * Inviting scope (authority checked server-side on the invitation's workspace):
 *   GET  /workspaces/{workspaceId}/invitations?status=ALL  InvitationsController_listWorkspaceInvitations  (invitation.read)
 *   POST /workspaces/{workspaceId}/invitations             InvitationsController_createWorkspaceInvitation (invitation.create)
 *   POST /invitations/{invitationId}/resend                InvitationsController_resendInvitation (invitation.resend; rate-limited)
 *   POST /invitations/{invitationId}/revoke                InvitationsController_revokeInvitation (invitation.revoke)
 *   GET  /workspaces/{workspaceId}/roles                   RbacController_listWorkspaceRoles (workspace.roles.read)
 */

import type {ApiResult} from '../../api/client';
import type {Schemas} from '../../api/generated';
import {parseResult} from '../../api/parse';
import {
  CreatedInvitationSchema,
  InvitationActionSchema,
  PendingInvitationsSchema,
  SentInvitationsSchema,
  WorkspaceRolesSchema,
  type CreatedInvitation,
  type PendingInvitation,
  type RoleRef,
  type SentInvitation,
} from '../../api/responses';
import {scopedRead, scopedWrite, type ScopedWriteResult} from '../../api/scoped';
import {API_PATHS, apiPaths} from '../../config/api';
import {sessionManager} from '../../session';
import type {ConfirmedScope} from '../workspaces/types';

export async function loadReceivedInvitations(signal?: AbortSignal): Promise<ApiResult<PendingInvitation[]>> {
  const result = await sessionManager.performProtectedRequest<unknown>(API_PATHS.ME_INVITATIONS, {
    method: 'GET',
    signal,
  });
  return parseResult(result, PendingInvitationsSchema);
}

export async function acceptInvitation(invitationId: string): Promise<ApiResult<unknown>> {
  const body: Schemas['AcceptInvitationDto'] = {};
  const result = await sessionManager.performProtectedRequest<unknown>(apiPaths.invitationAccept(invitationId), {
    method: 'POST',
    body,
  });
  return parseResult(result, InvitationActionSchema);
}

export async function declineInvitation(invitationId: string): Promise<ApiResult<unknown>> {
  const result = await sessionManager.performProtectedRequest<unknown>(apiPaths.invitationDecline(invitationId), {
    method: 'POST',
  });
  return parseResult(result, InvitationActionSchema);
}

export function loadSentInvitations(
  scope: ConfirmedScope,
  signal: AbortSignal,
): Promise<ApiResult<SentInvitation[]> | null> {
  return scopedRead(scope, apiPaths.workspaceInvitations(scope.workspaceId), SentInvitationsSchema, {
    signal,
    query: {status: 'ALL'},
  });
}

export function loadAssignableRoles(scope: ConfirmedScope, signal: AbortSignal): Promise<ApiResult<RoleRef[]> | null> {
  return scopedRead(scope, apiPaths.workspaceRoles(scope.workspaceId), WorkspaceRolesSchema, {signal});
}

/** Invitation types the mobile form offers (contract enum minus flows owned by later parts). */
export const MOBILE_INVITATION_TYPES = ['EMPLOYEE', 'MANAGER', 'ADMIN', 'GUEST'] as const;
export type MobileInvitationType = (typeof MOBILE_INVITATION_TYPES)[number];

export interface InvitationDraft {
  fullName: string;
  recipient: {kind: 'phone'; e164: string} | {kind: 'email'; email: string};
  invitationType: MobileInvitationType;
  roleId: string | null;
}

export function createInvitation(
  scope: ConfirmedScope,
  draft: InvitationDraft,
): Promise<ScopedWriteResult<CreatedInvitation>> {
  const body: Schemas['CreateInvitationDto'] = {
    ...(draft.recipient.kind === 'phone'
      ? {recipientPhoneNumber: draft.recipient.e164, sendViaWhatsapp: true}
      : {recipientEmail: draft.recipient.email, sendViaEmail: true}),
    ...(draft.fullName.trim() !== '' ? {fullName: draft.fullName.trim()} : {}),
    invitationType: draft.invitationType,
    ...(draft.roleId != null ? {roleId: draft.roleId} : {}),
    // Always an invitation the person accepts, never a silent direct add.
    assignDirectlyIfExisting: false,
  };
  return scopedWrite(scope, apiPaths.workspaceInvitations(scope.workspaceId), CreatedInvitationSchema, {
    method: 'POST',
    body,
  });
}

export function resendInvitation(scope: ConfirmedScope, invitationId: string): Promise<ScopedWriteResult<unknown>> {
  return scopedWrite(scope, apiPaths.invitationResend(invitationId), InvitationActionSchema, {method: 'POST'});
}

export function revokeInvitation(scope: ConfirmedScope, invitationId: string): Promise<ScopedWriteResult<unknown>> {
  return scopedWrite(scope, apiPaths.invitationRevoke(invitationId), InvitationActionSchema, {method: 'POST'});
}

/** Server codes → sentence-case copy (invitations.service.ts). */
export function invitationErrorMessage(code: string | undefined, detail: string | undefined): string {
  switch (code) {
    case 'INVITATION_EXPIRED':
      return 'This invitation has expired. Ask for a new one.';
    case 'INVITATION_ALREADY_PROCESSED':
    case 'INVITATION_ACCEPTED':
    case 'INVITATION_REVOKED':
    case 'INVITATION_DECLINED':
      return 'This invitation was already used or withdrawn.';
    case 'INVITATION_NOT_FOUND':
      return 'This invitation no longer exists.';
    case 'INVITATION_NOT_DECLINABLE':
      return 'This invitation can no longer be declined.';
    case 'INVITATION_NOT_REVOCABLE':
      return detail ?? 'This invitation can no longer be revoked.';
    case 'INVITATION_RATE_LIMIT_EXCEEDED':
      return 'Too many invitations sent. Wait a moment and try again.';
    case 'SUBSCRIPTION_SEAT_LIMIT_REACHED':
      return 'This workspace has no free seats.';
    case 'CANNOT_INVITE_TO_PERSONAL_WORKSPACE':
      return 'Personal workspaces can’t have members.';
    case 'MEMBERSHIP_SUSPENDED':
      return 'Your membership in this workspace is suspended.';
    default:
      return detail ?? 'Something went wrong. Try again.';
  }
}
