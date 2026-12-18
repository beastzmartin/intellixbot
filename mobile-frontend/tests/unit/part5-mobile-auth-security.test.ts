/**
 * SEC-19 Mobile Authentication, Outbox Isolation, Realtime Reconnect,
 * Google OAuth Nonce & Android Release Signing Regression Tests.
 */

import * as fs from 'fs';
import * as path from 'path';

const mockKvStore = new Map<string, string>();
jest.mock('../../src/infrastructure/offline/storageAdapter', () => ({
  getPersistentStorage: () => ({
    getItem: jest.fn(async (k: string) => mockKvStore.get(k) ?? null),
    setItem: jest.fn(async (k: string, v: string) => {
      mockKvStore.set(k, v);
    }),
    removeItem: jest.fn(async (k: string) => {
      mockKvStore.delete(k);
    }),
  }),
}));

jest.mock('react-native-keychain', () => ({
  ACCESSIBLE: {WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'WhenUnlockedThisDeviceOnly'},
  ACCESS_CONTROL: {
    BIOMETRY_ANY_OR_DEVICE_PASSCODE: 'BiometryAnyOrDevicePasscode',
    USER_PRESENCE: 'UserPresence',
  },
  SECURITY_LEVEL: {ANY: 0, SECURE_SOFTWARE: 1, SECURE_HARDWARE: 2},
  STORAGE_TYPE: {KC: 'Keychain'},
  setInternetCredentials: jest.fn().mockResolvedValue(true),
  getInternetCredentials: jest.fn().mockResolvedValue(false),
  resetInternetCredentials: jest.fn().mockResolvedValue(true),
  hasInternetCredentials: jest.fn().mockResolvedValue(true),
  getSecurityLevel: jest.fn().mockResolvedValue(2),
}));

jest.mock('@react-native-community/netinfo', () => ({
  __esModule: true,
  default: {fetch: jest.fn().mockResolvedValue({isConnected: true})},
}));

jest.mock('@react-native-google-signin/google-signin', () => ({
  GoogleSignin: {
    configure: jest.fn(),
    signIn: jest.fn(),
    signOut: jest.fn().mockResolvedValue(undefined),
  },
}));

jest.mock('../../src/config/environment', () => ({
  getEnvironment: () => ({
    apiOrigin: 'https://api.intellix.test',
    googleWebClientId: 'web-client-id',
    googleIosClientId: null,
  }),
}));

jest.mock('../../src/api/client', () => {
  const actual = jest.requireActual('../../src/api/client');
  return {
    ...actual,
    rawRequest: jest.fn(),
  };
});

import {rawRequest} from '../../src/api/client';
import {authCoordinator} from '../../src/features/auth/coordinator';
import type {ConfirmedScope} from '../../src/features/workspaces/types';
import {setGoogleIdentityAdapter} from '../../src/infrastructure/auth/googleIdentity';
import {outboxQueue} from '../../src/infrastructure/offline/outboxQueue';
import {RealtimeClient, type WebSocketLike} from '../../src/infrastructure/realtime/realtimeClient';
import {biometricLock} from '../../src/security/BiometricLock';
import {saveRefreshToken} from '../../src/security/CredentialVault';
import {sessionManager} from '../../src/session/SessionManager';

const mockRawRequest = rawRequest as jest.MockedFunction<typeof rawRequest>;
const mockKeychain = jest.requireMock('react-native-keychain') as {
  getInternetCredentials: jest.Mock;
  resetInternetCredentials: jest.Mock;
};
const mockGoogleIdentity = {isAvailable: () => true, signInWithNonce: jest.fn<Promise<string | null>, [{webClientId: string; iosClientId: string | null; nonce: string}]>()};
setGoogleIdentityAdapter(mockGoogleIdentity);

function makeJwtWithPayload(payload: Record<string, unknown>): string {
  const b64 = (obj: unknown) =>
    Buffer.from(JSON.stringify(obj))
      .toString('base64')
      .replace(/=/g, '')
      .replace(/\+/g, '-')
      .replace(/\//g, '_');
  return `${b64({alg: 'HS256', typ: 'JWT'})}.${b64(payload)}.sig`;
}

function makeScope(accountId: string, workspaceId = 'ws-1'): ConfirmedScope {
  return {
    epoch: 1,
    accountId,
    workspaceId,
    workspaceName: 'Acme',
    workspaceType: 'TEAM',
    isPersonal: false,
    isOwner: false,
    organizationId: 'org-1',
    organizationName: 'Org',
    memberType: 'EMPLOYEE',
    roleName: 'Member',
    grants: new Set(['tasks.comment', 'tasks.update', 'approvals.decide']),
    enabledModules: ['TASKS', 'APPROVALS', 'HR'],
    memberModuleAccess: {},
    confirmedAt: Date.now(),
  };
}

class FakeSocket implements WebSocketLike {
  readyState = 1;
  sent: string[] = [];
  closedWith: {code?: number | undefined; reason?: string | undefined} | null = null;
  onopen: ((event: unknown) => void) | null = null;
  onmessage: ((event: {data: unknown}) => void) | null = null;
  onerror: ((event: unknown) => void) | null = null;
  onclose: ((event: unknown) => void) | null = null;

  send(data: string): void {
    this.sent.push(data);
  }
  close(code?: number, reason?: string): void {
    this.readyState = 3;
    this.closedWith = {code, reason};
    this.onclose?.({});
  }
  emitMessage(data: string): void {
    this.onmessage?.({data});
  }
}

beforeEach(async () => {
  jest.clearAllMocks();
  mockKvStore.clear();
  await outboxQueue.__resetForTests();
  biometricLock.disable();
  authCoordinator.reset();
});

describe('SEC-19 — Android Release Signing Configuration', () => {
  it('never signs release builds with debug keystore and fails closed when release keystore config is absent', () => {
    const gradle = fs.readFileSync(
      path.resolve(__dirname, '../../android/app/build.gradle'),
      'utf8',
    );
    const buildTypesReleaseMatch = gradle.match(/buildTypes\s*\{[\s\S]*?release\s*\{([\s\S]*?)shrinkResources/);
    expect(buildTypesReleaseMatch).not.toBeNull();
    expect(buildTypesReleaseMatch?.[1]).not.toMatch(/signingConfigs\.debug/);
    expect(gradle).toContain('MYAPP_UPLOAD_STORE_FILE');
    expect(gradle).toContain('ANDROID_KEYSTORE_PATH');
    expect(gradle).toContain('debug keystore signing is forbidden for release builds');
  });
});

describe('SEC-19 — Offline Outbox Identity & Account Isolation', () => {
  it('refuses to queue offline mutations with empty accountId or workspaceId and quarantines invalid stored entries', async () => {
    await expect(
      outboxQueue.enqueueTaskComment(makeScope('', 'ws-1'), {taskId: 't-1', content: 'hi'}),
    ).rejects.toThrow(/authenticated accountId and workspaceId/i);

    await expect(
      outboxQueue.enqueueApprovalDecision(makeScope('  ', 'ws-1'), {
        approvalId: 'a-1',
        decision: 'APPROVE',
      }),
    ).rejects.toThrow(/authenticated accountId and workspaceId/i);

    await expect(
      outboxQueue.enqueueTaskPatch(makeScope('user-1', ''), {
        taskId: 't-1',
        expectedVersion: 1,
        patch: {title: 'x'},
      }),
    ).rejects.toThrow(/authenticated accountId and workspaceId/i);

    // Seed corrupted unattributed stored item directly into storage
    mockKvStore.set(
      '@atmp/offline_outbox/v1',
      JSON.stringify([
        {
          localMutationId: 'bad-1',
          idempotencyKey: 'bad-k',
          accountId: '',
          workspaceId: 'ws-1',
          organizationId: 'org-1',
          queuedAt: '2026-01-01T00:00:00Z',
          status: 'queued',
          kind: 'task.comment',
          payload: {taskId: 't-1', content: 'corrupt'},
        },
        {
          localMutationId: 'good-a',
          idempotencyKey: 'good-k',
          accountId: 'user-A',
          workspaceId: 'ws-1',
          organizationId: 'org-1',
          queuedAt: '2026-01-01T00:00:00Z',
          status: 'syncing',
          kind: 'task.comment',
          payload: {taskId: 't-1', content: 'for user A'},
        },
      ]),
    );
    // Force reload from persistent storage
    (outboxQueue as unknown as {loaded: boolean}).loaded = false;
    const loaded = await outboxQueue.ensureLoaded();
    expect(loaded).toHaveLength(1);
    expect(loaded[0]?.accountId).toBe('user-A');
    expect(loaded[0]?.status).toBe('queued');

    expect(outboxQueue.getForScope(makeScope('user-B', 'ws-1'))).toHaveLength(0);
    expect(outboxQueue.getForScope(makeScope('', 'ws-1'))).toHaveLength(0);
    expect(outboxQueue.getPendingForAccountCount('')).toBe(0);
  });
});

describe('SEC-19 — SessionManager & BiometricLock Account Continuity', () => {
  it('restores verified userId from RefreshResponse / JWT sub / CredentialVault and rejects mismatched userId', async () => {
    const jwtUserA = makeJwtWithPayload({sub: 'user-A', sessionId: 'sess-1'});
    mockKeychain.getInternetCredentials.mockResolvedValue({
      username: 'refresh_token',
      password: JSON.stringify({refreshToken: 'rt-1', sessionId: 'sess-1', userId: 'user-A'}),
      service: 'com.atmp.mobile.refresh',
    });
    mockRawRequest.mockResolvedValueOnce({
      ok: true,
      status: 200,
      data: {
        session: {id: 'sess-1'},
        user: {id: 'user-A', phoneNumber: '+14155550101', email: 'a@example.com', displayName: 'A'},
        tokens: {accessToken: jwtUserA, refreshToken: 'rt-2', expiresInSeconds: 900},
      },
    });

    await sessionManager.restoreSession();
    const state = sessionManager.getState();
    expect(state.status).toBe('ready');
    if (state.status === 'ready') {
      expect(state.identity.userId).toBe('user-A');
      expect(state.identity.phone).toBe('+14155550101');
    }

    // Reject if server refresh returns a DIFFERENT userId than stored in vault
    const jwtUserB = makeJwtWithPayload({sub: 'user-B', sessionId: 'sess-1'});
    mockRawRequest.mockResolvedValueOnce({
      ok: true,
      status: 200,
      data: {
        session: {id: 'sess-1'},
        user: {id: 'user-B'},
        tokens: {accessToken: jwtUserB, refreshToken: 'rt-3', expiresInSeconds: 900},
      },
    });
    await sessionManager.restoreSession();
    expect(sessionManager.getState().status).toBe('signed-out');
    expect(mockKeychain.resetInternetCredentials).toHaveBeenCalled();
  });

  it('persists BiometricLock preference and completes session restoration upon unlock', async () => {
    biometricLock.enable();
    expect(await biometricLock.hydrate()).toBe(true);

    const jwtUserA = makeJwtWithPayload({sub: 'user-A', sessionId: 'sess-bio'});
    await saveRefreshToken('rt-bio', {sessionId: 'sess-bio', userId: 'user-A', biometricLock: true});
    mockKeychain.getInternetCredentials.mockResolvedValueOnce({
      username: 'refresh_token',
      password: JSON.stringify({refreshToken: 'rt-bio', sessionId: 'sess-bio', userId: 'user-A'}),
      service: 'com.atmp.mobile.refresh',
    });
    mockRawRequest.mockResolvedValueOnce({
      ok: true,
      status: 200,
      data: {
        session: {id: 'sess-bio'},
        user: {id: 'user-A', phoneNumber: '+14155550101'},
        tokens: {accessToken: jwtUserA, refreshToken: 'rt-bio-2', expiresInSeconds: 900},
      },
    });

    const unlockRes = await biometricLock.unlock('Unlock to continue');
    expect(unlockRes.success).toBe(true);
    if (unlockRes.success) {
      await sessionManager.completeBiometricUnlock(unlockRes.credential);
    }
    expect(sessionManager.getState().status).toBe('ready');
    if (sessionManager.getState().status === 'ready') {
      expect((sessionManager.getState() as {identity: {userId: string}}).identity.userId).toBe('user-A');
    }
  });
});

describe('SEC-19 — Google OAuth Nonce & Realtime Token Refresh', () => {
  it('requests server challengeToken + nonce and rejects mismatched ID token nonce before login', async () => {
    mockRawRequest.mockResolvedValueOnce({
      ok: true,
      status: 200,
      data: {challengeToken: 'ct-expected', nonce: 'expected-nonce', expiresIn: 600},
    });
    const badNonceJwt = makeJwtWithPayload({nonce: 'attacker-replay-nonce', sub: 'g-1'});
    mockGoogleIdentity.signInWithNonce.mockResolvedValueOnce(badNonceJwt);

    await authCoordinator.signInWithGoogle();
    expect(mockGoogleIdentity.signInWithNonce).toHaveBeenCalledWith({webClientId: 'web-client-id', iosClientId: null, nonce: 'expected-nonce'});
    expect(authCoordinator.getState().error).toMatch(/nonce mismatch/i);
    // Must not submit tampered token to /auth/google/native
    expect(mockRawRequest).toHaveBeenCalledTimes(1);

    // Valid matching nonce submits challengeToken cleanly
    mockRawRequest
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        data: {challengeToken: 'ct-good', nonce: 'good-nonce', expiresIn: 600},
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        data: {
          mfaRequired: false,
          user: {id: 'u-g1', phoneNumber: '+14155550101', email: 'g@example.com', displayName: 'G'},
          session: {id: 'sess-g'},
          tokens: {accessToken: 'at-g', refreshToken: 'rt-g', expiresInSeconds: 900},
        },
      });
    const goodNonceJwt = makeJwtWithPayload({nonce: 'good-nonce', sub: 'g-1'});
    mockGoogleIdentity.signInWithNonce.mockResolvedValueOnce(goodNonceJwt);

    await authCoordinator.signInWithGoogle();
    expect(mockRawRequest).toHaveBeenLastCalledWith(
      '/auth/google/native',
      expect.objectContaining({
        method: 'POST',
        body: expect.objectContaining({
          idToken: goodNonceJwt,
          challengeToken: 'ct-good',
        }),
      }),
    );
  });

  it('never sends an ID token that lacks the challenge nonce (the bug that broke every mobile Google sign-in)', async () => {
    mockRawRequest.mockResolvedValueOnce({
      ok: true,
      status: 200,
      data: {challengeToken: 'ct-n', nonce: 'needed-nonce', expiresIn: 600},
    });
    mockGoogleIdentity.signInWithNonce.mockResolvedValueOnce(makeJwtWithPayload({sub: 'g-1'}));
    await authCoordinator.signInWithGoogle();
    expect(authCoordinator.getState().error).toMatch(/nonce mismatch/i);
    expect(mockRawRequest).toHaveBeenCalledTimes(1);
  });

  it('hides Google when this build cannot bind a nonce', async () => {
    setGoogleIdentityAdapter({isAvailable: () => false, signInWithNonce: jest.fn()});
    mockRawRequest.mockResolvedValueOnce({
      ok: true,
      status: 200,
      data: {password: true, whatsappOtp: true, emailOtp: false, google: true},
    });
    await authCoordinator.loadProviders();
    expect(authCoordinator.getState().providers?.find(p => p.id === 'google')?.enabled).toBe(false);
    setGoogleIdentityAdapter(mockGoogleIdentity);
  });

  it('refreshes stale tokens on 44/realtime auth rejection instead of looping infinitely', async () => {
    jest.useFakeTimers();
    const sockets: FakeSocket[] = [];
    const socketAt = (i: number): FakeSocket => {
      const s = sockets[i];
      if (s == null) {
        throw new Error(`socket ${i} was not opened`);
      }
      return s;
    };
    const client = new RealtimeClient(() => {
      const s = new FakeSocket();
      sockets.push(s);
      return s;
    });

    let activeToken: string | null = 'stale-jwt';
    const onRefreshToken = jest.fn<Promise<string | null>, []>(async () => {
      activeToken = 'fresh-jwt';
      return activeToken;
    });
    const onAuthFailed = jest.fn();

    client.connect(() => activeToken, {onRefreshToken, onAuthFailed});
    expect(sockets).toHaveLength(1);
    socketAt(0).emitMessage('0{"sid":"s1"}');
    expect(socketAt(0).sent[0]).toContain('stale-jwt');

    // Server rejects stale token on /realtime namespace
    socketAt(0).emitMessage('44/realtime,{"message":"Unauthorized"}');
    await Promise.resolve();
    await Promise.resolve();
    expect(onRefreshToken).toHaveBeenCalledTimes(1);

    jest.advanceTimersByTime(2_000);
    expect(sockets).toHaveLength(2);
    socketAt(1).emitMessage('0{"sid":"s2"}');
    expect(socketAt(1).sent[0]).toContain('fresh-jwt');
    socketAt(1).emitMessage('40/realtime,{"sid":"ns2"}');
    expect(client.getStatus()).toBe('connected');
    expect(onAuthFailed).not.toHaveBeenCalled();

    // If token refresh fails / stays rejected past MAX_AUTH_RETRIES, stops cleanly
    onRefreshToken.mockResolvedValue(null);
    socketAt(1).emitMessage('44/realtime,{"message":"Revoked"}');
    await Promise.resolve();
    await Promise.resolve();
    expect(client.getStatus()).toBe('disconnected');
    expect(onAuthFailed).toHaveBeenCalledTimes(1);

    client.disconnect();
    jest.useRealTimers();
  });
});
