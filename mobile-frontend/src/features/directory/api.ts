/**
 * Directory bindings (verified in ../contracts/api/openapi.json; response
 * shapes from the backend source, see api/responses.ts).
 *
 *   GET /workspaces/{workspaceId}/people          PeopleController_list        tab, search, page, limit   -> { items, total, page, limit }
 *   GET /workspaces/{workspaceId}/people/{memberId} PeopleController_detail
 *   GET /workspaces/{workspaceId}/departments     DepartmentsController_listDepartments  search, status, limit, offset -> { data, meta }
 *   GET /departments/{departmentId}               DepartmentsController_getDepartment
 *   GET /departments/{departmentId}/members       DepartmentsController_listMembers
 *   GET /organizations/{organizationId}/teams     TeamsController_listTeams    (no pagination)
 *   GET /teams/{teamId}                           TeamsController_getTeam
 */

import {organizationAnswers} from '../../access/organizationAnswers';
import type {ApiResult} from '../../api/client';
import {
  DepartmentDetailSchema,
  DepartmentMembersSchema,
  DepartmentsListSchema,
  PeopleListSchema,
  PersonDetailSchema,
  TeamDetailSchema,
  TeamsListSchema,
  type DepartmentCard,
  type DepartmentDetail,
  type DepartmentMember,
  type PersonDetail,
  type PersonRow,
  type Team,
  type TeamDetail,
} from '../../api/responses';
import {scopedRead} from '../../api/scoped';
import {apiPaths} from '../../config/api';
import type {ConfirmedScope} from '../workspaces/types';

export const PEOPLE_PAGE_SIZE = 50;
export const DEPARTMENTS_PAGE_SIZE = 50;

export async function loadPeoplePage(
  scope: ConfirmedScope,
  search: string,
  pageIndex: number,
  signal: AbortSignal,
): Promise<ApiResult<{items: PersonRow[]; total: number}> | null> {
  const result = await scopedRead(scope, apiPaths.workspacePeople(scope.workspaceId), PeopleListSchema, {
    signal,
    query: {tab: 'all', search: search.trim(), page: pageIndex + 1, limit: PEOPLE_PAGE_SIZE},
  });
  if (result == null || !result.ok) {
    return result;
  }
  return {ok: true, status: result.status, data: {items: result.data.items, total: result.data.total}};
}

export function loadPerson(
  scope: ConfirmedScope,
  memberId: string,
  signal: AbortSignal,
): Promise<ApiResult<PersonDetail> | null> {
  return scopedRead(scope, apiPaths.workspacePerson(scope.workspaceId, memberId), PersonDetailSchema, {signal});
}

export async function loadDepartmentsPage(
  scope: ConfirmedScope,
  search: string,
  pageIndex: number,
  signal: AbortSignal,
): Promise<ApiResult<{items: DepartmentCard[]; total: number}> | null> {
  const result = await scopedRead(
    scope,
    apiPaths.workspaceDepartments(scope.workspaceId),
    DepartmentsListSchema,
    {
      signal,
      query: {
        search: search.trim(),
        limit: DEPARTMENTS_PAGE_SIZE,
        offset: pageIndex * DEPARTMENTS_PAGE_SIZE,
      },
    },
  );
  if (result == null || !result.ok) {
    return result;
  }
  return {ok: true, status: result.status, data: {items: result.data.data, total: result.data.meta.total}};
}

export async function loadDepartment(
  scope: ConfirmedScope,
  departmentId: string,
  signal: AbortSignal,
): Promise<ApiResult<{department: DepartmentDetail; members: DepartmentMember[]}> | null> {
  const department = await scopedRead(scope, apiPaths.department(departmentId), DepartmentDetailSchema, {signal});
  if (department == null || !department.ok) {
    return department;
  }
  // The detail read must belong to this workspace; anything else is treated as not found.
  if (department.data.workspaceId !== scope.workspaceId) {
    return {
      ok: false,
      status: 404,
      problem: {type: 'about:blank', title: 'Not found', status: 404, code: 'DEPARTMENT_NOT_FOUND'},
      isNetworkError: false,
      isCancelled: false,
    };
  }
  const members = await scopedRead(scope, apiPaths.departmentMembers(departmentId), DepartmentMembersSchema, {
    signal,
  });
  if (members == null || !members.ok) {
    return members;
  }
  return {ok: true, status: 200, data: {department: department.data, members: members.data}};
}

/** Settles the organization capability from the authorised read itself. */
function recordTeamsAnswer(scope: ConfirmedScope, status: number, ok: boolean): void {
  if (scope.organizationId == null) {
    return;
  }
  if (ok) {
    organizationAnswers.record(scope.accountId, scope.organizationId, 'directory.teams', 'allowed');
  } else if (status === 403) {
    organizationAnswers.record(scope.accountId, scope.organizationId, 'directory.teams', 'denied');
  }
}

export async function loadTeams(scope: ConfirmedScope, signal: AbortSignal): Promise<ApiResult<Team[]> | null> {
  if (scope.organizationId == null) {
    return null;
  }
  const result = await scopedRead(scope, apiPaths.organizationTeams(scope.organizationId), TeamsListSchema, {signal});
  if (result != null) {
    recordTeamsAnswer(scope, result.status, result.ok);
  }
  return result;
}

export async function loadTeam(
  scope: ConfirmedScope,
  teamId: string,
  signal: AbortSignal,
): Promise<ApiResult<TeamDetail> | null> {
  const result = await scopedRead(scope, apiPaths.team(teamId), TeamDetailSchema, {signal});
  if (result != null && result.ok && result.data.organizationId !== scope.organizationId) {
    return {
      ok: false,
      status: 404,
      problem: {type: 'about:blank', title: 'Not found', status: 404, code: 'TEAM_NOT_FOUND'},
      isNetworkError: false,
      isCancelled: false,
    };
  }
  if (result != null) {
    recordTeamsAnswer(scope, result.status, result.ok);
  }
  return result;
}
