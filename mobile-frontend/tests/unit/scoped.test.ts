/**
 * scopedRead: refuses stale scopes, discards late responses, never sends tenant headers.
 */

const mockState = {current: 1, c: new AbortController()};
jest.mock('../../src/features/workspaces', () => ({
  workspaceContext: {
    isCurrent: (e: number) => e === mockState.current,
    scopeSignal: () => mockState.c.signal,
    revalidate: jest.fn().mockResolvedValue(undefined),
    onScopeChange: jest.fn(() => () => undefined),
  },
}));
jest.mock('../../src/session', () => ({
  sessionManager: {
    performProtectedRequest: jest.fn(),
    subscribeToSessionChanges: jest.fn(() => () => undefined),
  },
}));

import {z} from 'zod';

import {scopedKey, scopedRead, scopedWrite} from '../../src/api/scoped';
import type {ConfirmedScope} from '../../src/features/workspaces/types';
import {sessionManager} from '../../src/session';

const req = sessionManager.performProtectedRequest as jest.Mock;
const scope = (epoch: number, workspaceId = 'A'): ConfirmedScope => ({
  epoch,
  accountId: 'acct',
  workspaceId,
  workspaceName: workspaceId,
  workspaceType: 'ORGANIZATION',
  isPersonal: false,
  isOwner: false,
  organizationId: 'org',
  organizationName: 'Org',
  memberType: null,
  roleName: null,
  grants: new Set(),
  confirmedAt: 0,
});

beforeEach(() => {
  mockState.current = 1;
  mockState.c = new AbortController();
  req.mockReset();
});

it('does not start a read for a scope that is no longer current', async () => {
  mockState.current = 2;
  expect(await scopedRead(scope(1), '/workspaces/A/people', z.unknown())).toBeNull();
  expect(req).not.toHaveBeenCalled();
});

it('discards workspace A rows that arrive after switching to B', async () => {
  let release: (v: unknown) => void = () => undefined;
  req.mockImplementationOnce(() => new Promise(r => (release = r)));
  const pending = scopedRead(scope(1, 'A'), '/workspaces/A/people', z.object({items: z.array(z.string())}));
  mockState.current = 2; // switched
  release({ok: true, status: 200, data: {items: ['row from A']}});
  expect(await pending).toBeNull();
});

it('links the scope abort signal and sends no tenant headers', async () => {
  req.mockResolvedValueOnce({ok: true, status: 200, data: []});
  await scopedRead(scope(1), '/workspaces/A/departments', z.array(z.unknown()), {query: {search: 'x', offset: 0}});
  const [path, options] = req.mock.calls[0];
  expect(path).toBe('/workspaces/A/departments?search=x&offset=0');
  expect(options.headers).toBeUndefined();
  mockState.c.abort();
  expect(options.signal.aborted).toBe(true);
});

it('a write already sent reports its result even after the person moved', async () => {
  req.mockResolvedValueOnce({ok: true, status: 200, data: {}});
  const p = scopedWrite(scope(1), '/invitations/i/revoke', z.object({}).passthrough(), {method: 'POST'});
  mockState.current = 2;
  const r = await p;
  expect(r.result.ok).toBe(true);
  expect(r.stillCurrent).toBe(false);
  expect(req.mock.calls[0][1].signal).toBeUndefined();
});

it('query keys include account, workspace and organization', () => {
  expect(scopedKey(scope(1, 'A'), ['people', 'q'])).not.toBe(scopedKey(scope(1, 'B'), ['people', 'q']));
  expect(scopedKey(scope(1, 'A'), ['people'])).toContain('acct');
});
