/**
 * Account Security bindings — always the signed-in account (no member ids).
 *
 *   GET    /account/security           AccountSecurityController_overview   JWT
 *   GET    /auth/sessions              AuthController_listSessions          JWT  (isCurrent per row)
 *   DELETE /auth/sessions/{id}         AuthController_revokeSession         JWT
 *   POST   /auth/sessions/revoke-others AuthController_revokeOthers         JWT
 *   PUT    /account/password           AccountSecurityController_setPassword JWT + recent auth (403 REAUTH_REQUIRED)
 */

import type {ApiResult} from '../../api/client';
import type {Schemas} from '../../api/generated';
import {parseResult} from '../../api/parse';
import {AccountSecuritySchema, MessageSchema, SessionsSchema, type AccountSecurity, type SessionRow} from '../../api/responses';
import {API_PATHS, apiPaths} from '../../config/api';
import {sessionManager} from '../../session';

export async function loadAccountSecurity(signal?: AbortSignal): Promise<ApiResult<AccountSecurity>> {
  const r = await sessionManager.performProtectedRequest<unknown>(API_PATHS.ACCOUNT_SECURITY, {method: 'GET', signal});
  return parseResult(r, AccountSecuritySchema);
}

export async function loadSessions(signal?: AbortSignal): Promise<ApiResult<SessionRow[]>> {
  const r = await sessionManager.performProtectedRequest<unknown>(API_PATHS.AUTH_SESSIONS, {method: 'GET', signal});
  return parseResult(r, SessionsSchema);
}

export async function revokeSession(sessionId: string): Promise<ApiResult<unknown>> {
  const r = await sessionManager.performProtectedRequest<unknown>(apiPaths.authSession(sessionId), {method: 'DELETE', idempotencyKey: `revoke-${sessionId}`});
  return parseResult(r, MessageSchema);
}

export async function revokeOtherSessions(): Promise<ApiResult<unknown>> {
  const r = await sessionManager.performProtectedRequest<unknown>(API_PATHS.AUTH_SESSIONS_REVOKE_OTHERS, {
    method: 'POST',
    idempotencyKey: `revoke-others-${Date.now()}`,
  });
  return parseResult(r, MessageSchema);
}

export async function changePassword(input: {currentPassword?: string | undefined; newPassword: string}): Promise<ApiResult<unknown>> {
  const body: Schemas['SetPasswordDto'] = {
    newPassword: input.newPassword,
    ...(input.currentPassword != null && input.currentPassword !== '' ? {currentPassword: input.currentPassword} : {}),
  };
  const r = await sessionManager.performProtectedRequest<unknown>(API_PATHS.ACCOUNT_PASSWORD, {method: 'PUT', body});
  return parseResult(r, MessageSchema);
}
