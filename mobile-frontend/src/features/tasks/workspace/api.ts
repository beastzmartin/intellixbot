/**
 * POST /tasks/query for the Tasks workspace. `workspaceId` is always sent and
 * rows from any other workspace are dropped as a second guard.
 */

import type {ApiResult} from '../../../api/client';
import {scopedWrite} from '../../../api/scoped';
import {apiPaths} from '../../../config/api';
import type {ConfirmedScope} from '../../workspaces/types';
import {TaskQueryResponseSchema, type TaskQueryResponse} from '../api/schemas';

import type {TaskQueryBody} from './logic';

export async function queryTaskPage(scope: ConfirmedScope, body: TaskQueryBody): Promise<ApiResult<TaskQueryResponse> | null> {
  const {stillCurrent, result} = await scopedWrite(scope, apiPaths.taskQuery(), TaskQueryResponseSchema, {
    method: 'POST',
    body: {...body, workspaceId: scope.workspaceId},
  });
  if (!stillCurrent) {
    return null;
  }
  if (!result.ok) {
    return result;
  }
  return {...result, data: {...result.data, data: result.data.data.filter(t => t.workspaceId === scope.workspaceId)}};
}
