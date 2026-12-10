/**
 * Workspace context bindings (verified in ../contracts/api/openapi.json).
 *
 *   GET  /me/context                         UserContextController_getContext       JWT
 *   POST /me/context/switch-workspace        UserContextController_switchWorkspace  JWT  body { workspaceId, lastModule? }
 *   GET  /workspaces/{workspaceId}/permissions WorkspacesController_getWorkspacePermissions JWT  -> string[]
 *
 * Selection is server-stored: the switch persists the person's last active
 * workspace and returns that workspace's effective permissions.
 */

import {z} from 'zod';

import type {ApiResult} from '../../api/client';
import type {SwitchWorkspaceBody} from '../../api/generated';
import {parseResult} from '../../api/parse';
import {
  MeContextSchema,
  SwitchWorkspaceSchema,
  type MeContext,
  type SwitchWorkspaceResponse,
} from '../../api/responses';
import {API_PATHS, apiPaths} from '../../config/api';
import {sessionManager} from '../../session';

import type {AppModule} from './types';

export async function fetchMeContext(signal?: AbortSignal): Promise<ApiResult<MeContext>> {
  const result = await sessionManager.performProtectedRequest<unknown>(API_PATHS.ME_CONTEXT, {
    method: 'GET',
    signal,
  });
  return parseResult(result, MeContextSchema);
}

export async function postSwitchWorkspace(
  workspaceId: string,
  signal?: AbortSignal,
): Promise<ApiResult<SwitchWorkspaceResponse>> {
  const body: SwitchWorkspaceBody = {workspaceId};
  const result = await sessionManager.performProtectedRequest<unknown>(API_PATHS.ME_CONTEXT_SWITCH, {
    method: 'POST',
    body,
    signal,
    // A lost response is reconciled by a canonical read, never by a blind retry.
    timeout: 15_000,
  });
  return parseResult(result, SwitchWorkspaceSchema);
}

export async function fetchWorkspacePermissions(
  workspaceId: string,
  signal?: AbortSignal,
): Promise<ApiResult<string[]>> {
  const result = await sessionManager.performProtectedRequest<unknown>(
    apiPaths.workspacePermissions(workspaceId),
    {method: 'GET', signal},
  );
  return parseResult(result, z.array(z.string()));
}

export async function postWorkspacePreference(
  workspaceId: string,
  lastModule: AppModule,
): Promise<void> {
  await sessionManager.performProtectedRequest<unknown>(
    apiPaths.meWorkspacePreference(workspaceId),
    {
      method: 'PUT',
      body: {lastModule},
    },
  );
}
