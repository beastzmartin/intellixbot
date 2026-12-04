/**
 * SessionManager unit tests.
 *
 * Covers: bootstrap paths (no credential, locked, restoring),
 * offline cold start, acceptAuthResponse, endSession,
 * phone gate and step-up dispatch.
 */

jest.mock('../../src/security/CredentialVault', () => ({
  hasStoredCredential: jest.fn(),
  loadRefreshToken: jest.fn(),
  saveRefreshToken: jest.fn().mockResolvedValue(undefined),
  deleteRefreshToken: jest.fn().mockResolvedValue(undefined),
  VaultError: class VaultError extends Error {
    code: string;
    constructor(code: string, msg: string) {
      super(msg);
      this.code = code;
      this.name = 'VaultError';
    }
  },
}));

jest.mock('../../src/security/BiometricLock', () => ({
  biometricLock: {isEnabled: false, enable: jest.fn(), disable: jest.fn(), lock: jest.fn(), subscribe: jest.fn()},
}));

jest.mock('../../src/api/client', () => ({
  rawRequest: jest.fn(),
  SAFE_RETRY_METHODS: new Set(['GET', 'HEAD', 'OPTIONS']),
  PUBLIC_PATHS: new Set(['/public/site', '/auth/refresh']),
}));

jest.mock('../../src/api/interceptors/auth', () => ({
  authenticatedRequest: jest.fn(),
  configureAuthInterceptor: jest.fn(),
}));

jest.mock('@react-native-community/netinfo', () => ({
  __esModule: true,
  default: {fetch: jest.fn().mockResolvedValue({isConnected: true})},
}));

jest.mock('../../src/session/RefreshCoordinator', () => ({
  refreshCoordinator: {
    configure: jest.fn(),
    clear: jest.fn(),
    getAccessToken: jest.fn().mockReturnValue(null),
    handleExpiredToken: jest.fn(),
  },
}));

import NetInfo from '@react-native-community/netinfo';

import {rawRequest} from '../../src/api/client';
import {hasStoredCredential, loadRefreshToken, deleteRefreshToken} from '../../src/security/CredentialVault';
import {sessionManager} from '../../src/session/SessionManager';

const mockHasCred = hasStoredCredential as jest.MockedFunction<typeof hasStoredCredential>;
const mockLoad = loadRefreshToken as jest.MockedFunction<typeof loadRefreshToken>;
const mockDelete = deleteRefreshToken as jest.MockedFunction<typeof deleteRefreshToken>;
const mockRawRequest = rawRequest as jest.MockedFunction<typeof rawRequest>;
const mockNetInfo = NetInfo.fetch as jest.MockedFunction<typeof NetInfo.fetch>;

function makeTokenResponse() {
  return {
    ok: true as const,
    status: 200,
    data: {tokens: {accessToken: 'at', refreshToken: 'rt', expiresInSeconds: 900}, session: {id: 'sess1'}},
  };
}

beforeEach(() => {
  jest.clearAllMocks();
});

describe('SessionManager.bootstrap', () => {
  it('transitions to signed-out when no stored credential', async () => {
    mockHasCred.mockResolvedValue(false);
    const states: string[] = [];
    sessionManager.subscribeToSessionChanges(s => states.push(s.status));
    await sessionManager.bootstrap();
    expect(states).toContain('signed-out');
  });

  it('transitions to restoring then ready on successful token refresh', async () => {
    mockHasCred.mockResolvedValue(true);
    mockLoad.mockResolvedValue({refreshToken: 'rt', sessionId: 'sess1'});
    mockRawRequest.mockResolvedValue(makeTokenResponse());
    const states: string[] = [];
    sessionManager.subscribeToSessionChanges(s => states.push(s.status));
    await sessionManager.bootstrap();
    expect(states).toContain('restoring');
    expect(states).toContain('ready');
  });

  it('transitions to offline on network error during restore', async () => {
    mockHasCred.mockResolvedValue(true);
    mockLoad.mockResolvedValue({refreshToken: 'rt', sessionId: 'sess1'});
    mockNetInfo.mockResolvedValueOnce({isConnected: false} as ReturnType<typeof NetInfo.fetch> extends Promise<infer T> ? T : never);
    const states: string[] = [];
    sessionManager.subscribeToSessionChanges(s => states.push(s.status));
    await sessionManager.bootstrap();
    expect(states).toContain('offline');
  });

  it('signs out locally on REFRESH_TOKEN_EXPIRED', async () => {
    mockHasCred.mockResolvedValue(true);
    mockLoad.mockResolvedValue({refreshToken: 'rt', sessionId: 'sess1'});
    mockRawRequest.mockResolvedValue({
      ok: false,
      status: 401,
      problem: {type: 'about:blank', title: 'Unauthorized', status: 401, code: 'REFRESH_TOKEN_EXPIRED'},
      isNetworkError: false,
      isCancelled: false,
    });
    const states: string[] = [];
    sessionManager.subscribeToSessionChanges(s => states.push(s.status));
    await sessionManager.bootstrap();
    expect(mockDelete).toHaveBeenCalled();
    expect(states).toContain('signed-out');
  });
});

describe('SessionManager.acceptAuthResponse', () => {
  it('transitions to ready after receiving a valid auth payload', async () => {
    const states: string[] = [];
    sessionManager.subscribeToSessionChanges(s => states.push(s.status));
    await sessionManager.acceptAuthResponse({
      accessToken: 'at',
      refreshToken: 'rt',
      expiresIn: 900,
      sessionId: 'sess1',
      userId: 'user1',
      phone: '+14155550100',
      currentWorkspaceId: 'ws1',
    });
    expect(states).toContain('ready');
  });
});

describe('SessionManager.endSession', () => {
  const {refreshCoordinator} = jest.requireMock('../../src/session/RefreshCoordinator');

  it('refreshes once when the access token expired, so the server session is really revoked', async () => {
    mockRawRequest
      .mockResolvedValueOnce({ok: false, status: 401, problem: {type: 'about:blank', title: 'Unauthorized', status: 401}, isNetworkError: false, isCancelled: false})
      .mockResolvedValueOnce({ok: true, status: 200, data: {}});
    refreshCoordinator.handleExpiredToken.mockResolvedValue('fresh');
    await sessionManager.endSession({revokeServer: true});
    expect(mockRawRequest).toHaveBeenCalledTimes(2);
    expect(mockDelete).toHaveBeenCalled();
    expect(sessionManager.getState().status).toBe('signed-out');
  });

  it('still clears local credentials when the session was already revoked elsewhere', async () => {
    mockRawRequest.mockResolvedValue({ok: false, status: 401, problem: {type: 'about:blank', title: 'Unauthorized', status: 401}, isNetworkError: false, isCancelled: false});
    refreshCoordinator.handleExpiredToken.mockResolvedValue(null);
    await sessionManager.endSession({revokeServer: true});
    expect(mockRawRequest).toHaveBeenCalledTimes(1);
    expect(refreshCoordinator.clear).toHaveBeenCalled();
    expect(mockDelete).toHaveBeenCalled();
  });
});
