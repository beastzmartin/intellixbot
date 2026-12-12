/**
 * Premium UI phase 1: shared status tokens, stale-while-revalidate and prefetch in the scoped cache.
 */

const mockState = {current: 1};
jest.mock('../../src/features/workspaces', () => ({
  workspaceContext: {
    isCurrent: (e: number) => e === mockState.current,
    scopeSignal: () => new AbortController().signal,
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

import {act, renderHook, waitFor} from '@testing-library/react-native';

import type {ApiResult} from '../../src/api/client';
import {__seedCacheForTests, prefetchScoped, scopedKey, useScopedQuery} from '../../src/api/scoped';
import {
  completionSemantic,
  ideaReviewToken,
  priorityToken,
  projectHealthToken,
  projectTagSemantic,
  taskCategoryToken,
} from '../../src/design/statusTokens';
import type {ConfirmedScope} from '../../src/features/workspaces/types';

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

const ok = <T,>(data: T): ApiResult<T> => ({ok: true, data}) as ApiResult<T>;

beforeEach(() => {
  mockState.current = 1;
});

describe('status tokens', () => {
  it('match the web language', () => {
    expect(taskCategoryToken('ACTIVE')).toEqual({label: 'In progress', semantic: 'info'});
    expect(priorityToken('urgent').semantic).toBe('danger');
    expect(priorityToken(null).label).toBe('No priority');
    expect(projectHealthToken('DELAYED')).toEqual({label: 'Delayed', semantic: 'danger'});
    expect(projectHealthToken(null)).toBeNull();
    expect(ideaReviewToken('PENDING').label).toBe('Awaiting review');
    expect(taskCategoryToken('SOMETHING_NEW').label).toBe('Something new');
    expect(completionSemantic(90)).toBe('success');
  });

  it('keeps the project tag rule the screens used inline', () => {
    expect(projectTagSemantic('COMPLETED', true)).toBe('success');
    expect(projectTagSemantic('ON_HOLD', true)).toBe('warning');
    expect(projectTagSemantic('IN_PROGRESS', true)).toBe('danger');
    expect(projectTagSemantic('IN_PROGRESS', false)).toBe('neutral');
  });
});

describe('scoped cache', () => {
  it('shows a stale copy at once and refreshes it in the background', async () => {
    const s = scope(1);
    __seedCacheForTests(scopedKey(s, ['swr-test']), ['old'], Date.now() - 10 * 60_000);
    let finish!: (v: ApiResult<string[]>) => void;
    const load = jest.fn(() => new Promise<ApiResult<string[]>>(res => (finish = res)));

    const {result} = renderHook(() => useScopedQuery<string[]>({scope: s, key: ['swr-test'], enabled: true, load}));

    expect(result.current.status).toBe('ready');
    expect(result.current.data).toEqual(['old']);
    expect(result.current.refreshing).toBe(true);
    expect(load).toHaveBeenCalledTimes(1);

    await act(async () => finish(ok(['new'])));
    await waitFor(() => expect(result.current.refreshing).toBe(false));
    expect(result.current.data).toEqual(['new']);
  });

  it('a denied refresh replaces the stale copy (revoked access never keeps showing rows)', async () => {
    const s = scope(1);
    __seedCacheForTests(scopedKey(s, ['swr-denied']), ['secret'], Date.now() - 10 * 60_000);
    const denied = {ok: false, status: 403, isNetworkError: false, problem: {detail: 'No access'}} as unknown as ApiResult<string[]>;
    const {result} = renderHook(() => useScopedQuery<string[]>({scope: s, key: ['swr-denied'], enabled: true, load: async () => denied}));
    await waitFor(() => expect(result.current.status).toBe('denied'));
    expect(result.current.data).toBeNull();
  });

  it('prefetch fills the cache once and the screen then opens without loading', async () => {
    const s = scope(1);
    const load = jest.fn(async () => ok({id: 't1'}));
    await Promise.all([prefetchScoped(s, ['task', 't1'], load), prefetchScoped(s, ['task', 't1'], load)]);
    expect(load).toHaveBeenCalledTimes(1);

    const screenLoad = jest.fn(async () => ok({id: 't1'}));
    const {result} = renderHook(() => useScopedQuery({scope: s, key: ['task', 't1'], enabled: true, load: screenLoad}));
    expect(result.current.status).toBe('ready');
    expect(screenLoad).not.toHaveBeenCalled();
  });

  it('prefetch drops an answer from a scope that is no longer current', async () => {
    const s = scope(1);
    const load = jest.fn(async () => {
      mockState.current = 2; // person switched workspace while it was loading
      return ok({id: 'late'});
    });
    await prefetchScoped(s, ['task', 'late'], load);
    mockState.current = 1;
    const screenLoad = jest.fn(() => new Promise<ApiResult<{id: string}>>(() => undefined));
    const {result} = renderHook(() => useScopedQuery({scope: s, key: ['task', 'late'], enabled: true, load: screenLoad}));
    expect(result.current.status).toBe('loading');
  });
});
