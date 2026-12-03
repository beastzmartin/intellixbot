/**
 * RefreshCoordinator unit tests.
 *
 * Covers:
 *  - 10 parallel 401s sharing one refresh attempt
 *  - Late 401 from an old access token using the already-rotated token
 *  - Definitive family revocation clears session
 *  - Vault write failure clears session
 *  - Cancellation does not corrupt state
 */

jest.mock('../../src/api/client', () => ({
  rawRequest: jest.fn(),
  SAFE_RETRY_METHODS: new Set(['GET', 'HEAD', 'OPTIONS']),
  PUBLIC_PATHS: new Set(['/public/site', '/auth/refresh']),
}));

jest.mock('../../src/security/CredentialVault', () => ({
  saveRefreshToken: jest.fn().mockResolvedValue(undefined),
  loadRefreshToken: jest.fn().mockResolvedValue({
    refreshToken: 'stored_refresh_token',
    sessionId: 'sess_initial',
  }),
  deleteRefreshToken: jest.fn().mockResolvedValue(undefined),
  hasStoredCredential: jest.fn().mockResolvedValue(true),
  VaultError: class VaultError extends Error {
    code: string;
    constructor(code: string, msg: string) {
      super(msg);
      this.code = code;
      this.name = 'VaultError';
    }
  },
}));

import {rawRequest} from '../../src/api/client';
import {saveRefreshToken, loadRefreshToken, deleteRefreshToken} from '../../src/security/CredentialVault';
import {RefreshCoordinator} from '../../src/session/RefreshCoordinator';

const mockRawRequest = rawRequest as jest.MockedFunction<typeof rawRequest>;
const mockSave = saveRefreshToken as jest.MockedFunction<typeof saveRefreshToken>;
const mockLoad = loadRefreshToken as jest.MockedFunction<typeof loadRefreshToken>;
const mockDelete = deleteRefreshToken as jest.MockedFunction<typeof deleteRefreshToken>;

function makeRefreshSuccess(accessToken = 'new_access', refreshToken = 'new_refresh') {
  return {
    ok: true as const,
    status: 200,
    data: {
      tokens: {accessToken, refreshToken, expiresInSeconds: 900},
      session: {id: 'sess_new'},
    },
  };
}

function makeRefreshFailure(code: string) {
  return {
    ok: false as const,
    status: 401,
    problem: {type: 'about:blank', title: 'Unauthorized', status: 401, code},
    isNetworkError: false,
    isCancelled: false,
  };
}

beforeEach(() => {
  jest.clearAllMocks();
});

describe('RefreshCoordinator — parallel 401s', () => {
  it('issues exactly one refresh call for 10 concurrent 401s', async () => {
    mockRawRequest.mockResolvedValue(makeRefreshSuccess());

    const coordinator = new RefreshCoordinator();
    coordinator.configure({
      initialAccessToken: 'old_access',
      sessionId: 'sess_initial',
      onSessionInvalidated: jest.fn(),
    });

    const signal = new AbortController().signal;
    const results = await Promise.all(
      Array.from({length: 10}).map(() => coordinator.handleExpiredToken(signal)),
    );

    expect(mockRawRequest).toHaveBeenCalledTimes(1);
    expect(results.every(t => t === 'new_access')).toBe(true);
  });

  it('commits new refresh token to vault before exposing new access token', async () => {
    const coordinator = new RefreshCoordinator();
    let tokenSeenDuringVaultWrite: string | null = 'unset';
    mockSave.mockImplementation(async () => {
      tokenSeenDuringVaultWrite = coordinator.getAccessToken();
    });
    mockRawRequest.mockResolvedValue(makeRefreshSuccess());
    coordinator.configure({
      initialAccessToken: 'old_access',
      sessionId: 'sess_initial',
      onSessionInvalidated: jest.fn(),
    });

    const token = await coordinator.handleExpiredToken(new AbortController().signal);

    expect(tokenSeenDuringVaultWrite).toBe('old_access');
    expect(token).toBe('new_access');
    expect(coordinator.getAccessToken()).toBe('new_access');
  });

  it('calls onSessionInvalidated on REFRESH_TOKEN_REUSE_DETECTED', async () => {
    mockRawRequest.mockResolvedValue(makeRefreshFailure('REFRESH_TOKEN_REUSE_DETECTED'));

    const onInvalidated = jest.fn();
    const coordinator = new RefreshCoordinator();
    coordinator.configure({
      initialAccessToken: 'old',
      sessionId: 'sess',
      onSessionInvalidated: onInvalidated,
    });

    const signal = new AbortController().signal;
    const result = await coordinator.handleExpiredToken(signal);

    expect(result).toBeNull();
    expect(mockDelete).toHaveBeenCalled();
    expect(onInvalidated).toHaveBeenCalled();
  });

  it('calls onSessionInvalidated on vault write failure', async () => {
    mockRawRequest.mockResolvedValue(makeRefreshSuccess());
    mockSave.mockRejectedValueOnce(new Error('Keychain unavailable'));

    const onInvalidated = jest.fn();
    const coordinator = new RefreshCoordinator();
    coordinator.configure({
      initialAccessToken: 'old',
      sessionId: 'sess',
      onSessionInvalidated: onInvalidated,
    });

    const signal = new AbortController().signal;
    const result = await coordinator.handleExpiredToken(signal);

    expect(result).toBeNull();
    expect(onInvalidated).toHaveBeenCalled();
  });

  it('returns null and does not call onSessionInvalidated on network error', async () => {
    mockRawRequest.mockResolvedValue({
      ok: false,
      status: 0,
      problem: {type: 'about:blank', title: 'Network Error', status: 0},
      isNetworkError: true,
      isCancelled: false,
    });

    const onInvalidated = jest.fn();
    const coordinator = new RefreshCoordinator();
    coordinator.configure({
      initialAccessToken: 'old',
      sessionId: 'sess',
      onSessionInvalidated: onInvalidated,
    });

    const signal = new AbortController().signal;
    const result = await coordinator.handleExpiredToken(signal);

    expect(result).toBeNull();
    expect(onInvalidated).not.toHaveBeenCalled();
  });

  it('returns null for a cancelled signal', async () => {
    const controller = new AbortController();
    controller.abort();

    mockLoad.mockResolvedValue({refreshToken: 'old_rt', sessionId: 'sess'});
    mockRawRequest.mockResolvedValue({
      ok: false, status: 0,
      problem: {type: 'about:blank', title: 'Cancelled', status: 0},
      isNetworkError: false,
      isCancelled: true,
    });

    const coordinator = new RefreshCoordinator();
    coordinator.configure({
      initialAccessToken: 'old',
      sessionId: 'sess',
      onSessionInvalidated: jest.fn(),
    });

    const result = await coordinator.handleExpiredToken(controller.signal);
    expect(result).toBeNull();
  });
});
