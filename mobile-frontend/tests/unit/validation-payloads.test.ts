import {parseProblemDetails} from '../../src/api/problem-details';
import {scopedRead, scopedWrite} from '../../src/api/scoped';
import * as attendanceApi from '../../src/features/attendance/api';
import * as tasksApi from '../../src/features/tasks/api/tasks';
import type {ConfirmedScope} from '../../src/features/workspaces/types';

jest.mock('../../src/api/scoped', () => ({
  scopedRead: jest.fn(async () => ({result: {ok: true, status: 200, data: null}, stillCurrent: true})),
  scopedWrite: jest.fn(async () => ({result: {ok: true, status: 200, data: true}, stillCurrent: true})),
  unscopedWrite: jest.fn(),
  workspaceQuery: jest.fn(),
}));

const SCOPE: ConfirmedScope = {
  epoch: 1,
  accountId: 'acc_1',
  workspaceId: 'ws_1',
  workspaceName: 'Main',
  workspaceType: 'ORGANIZATION',
  isPersonal: false,
  isOwner: true,
  organizationId: 'org_1',
  organizationName: 'Acme',
  memberType: 'MEMBER',
  roleName: 'Owner',
  grants: new Set(),
  confirmedAt: 0,
};

describe('Validation error extraction & mobile task draft payload parity', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('surfaces backend VALIDATION_FAILED details[] in ProblemDetails.detail & fieldIssues', () => {
    const parsed = parseProblemDetails(
      {
        success: false,
        error: {
          code: 'VALIDATION_FAILED',
          message: 'Request payload validation failed.',
          details: [
            {field: 'title', message: 'title must not be empty'},
            {message: 'property workspaceId should not exist'},
          ],
        },
        meta: {requestId: 'req_1'},
      },
      400,
    );

    expect(parsed.code).toBe('VALIDATION_FAILED');
    expect(parsed.detail).toContain('title must not be empty');
    expect(parsed.detail).toContain('property workspaceId should not exist');
    expect(parsed.fieldIssues).toEqual([{field: 'title', code: 'VALIDATION_FAILED', message: 'title must not be empty'}]);
  });

  it('sends SaveTaskDraftDto-compatible {contextKey, title, draftData} and ?contextKey= query params', async () => {
    const controller = new AbortController();
    await tasksApi.saveTaskDraft(SCOPE, {
      contextKey: 'global',
      title: 'Draft task',
      draftData: {title: 'Draft task', priority: 'MEDIUM'},
    });
    expect(scopedWrite).toHaveBeenCalledWith(
      SCOPE,
      expect.stringContaining('/workspaces/ws_1/task-drafts'),
      expect.anything(),
      expect.objectContaining({
        method: 'PUT',
        body: {
          contextKey: 'global',
          title: 'Draft task',
          draftData: {title: 'Draft task', priority: 'MEDIUM'},
        },
      }),
    );

    await tasksApi.fetchTaskDraft(SCOPE, controller.signal, 'project:proj_1');
    expect(scopedRead).toHaveBeenCalledWith(
      SCOPE,
      expect.stringContaining('/workspaces/ws_1/task-drafts'),
      expect.anything(),
      expect.objectContaining({query: {contextKey: 'project:proj_1'}}),
    );

    await tasksApi.deleteTaskDraft(SCOPE, 'global');
    expect(scopedWrite).toHaveBeenCalledWith(
      SCOPE,
      expect.stringContaining('/workspaces/ws_1/task-drafts?contextKey=global'),
      expect.anything(),
      {method: 'DELETE'},
    );
  });

  it('strips client-only allowOffline flag from checkIn and checkOut request payloads', async () => {
    const excessPayload = {
      workMode: 'ON_SITE',
      method: 'GPS',
      latitude: 12.9716,
      longitude: 77.5946,
      idempotencyKey: 'att-key-1',
      allowOffline: true,
    } as attendanceApi.PunchRequestOptions & {allowOffline: boolean};

    await attendanceApi.checkIn(SCOPE, excessPayload);
    await attendanceApi.checkOut(SCOPE, excessPayload);

    expect(scopedWrite).toHaveBeenCalledTimes(2);
    const firstBody = (scopedWrite as jest.Mock).mock.calls[0]?.[3]?.body as Record<string, unknown>;
    const secondBody = (scopedWrite as jest.Mock).mock.calls[1]?.[3]?.body as Record<string, unknown>;
    expect(firstBody).not.toHaveProperty('allowOffline');
    expect(secondBody).not.toHaveProperty('allowOffline');
    expect(firstBody).toMatchObject({workMode: 'ON_SITE', method: 'GPS', latitude: 12.9716, longitude: 77.5946});
  });
});
