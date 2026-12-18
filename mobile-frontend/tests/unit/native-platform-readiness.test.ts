import * as fs from 'node:fs';
import * as path from 'node:path';

import NetInfo from '@react-native-community/netinfo';
import {NativeModules} from 'react-native';

import {
  FEATURE_PARITY_REGISTRY,
  getWebHandoffUrl,
  resolveFeatureParity,
} from '../../src/access/featureParityRegistry';
import {TrackingEngine} from '../../src/features/location-intel/trackingEngine';
import type {ConfirmedScope} from '../../src/features/workspaces/types';
import {
  getAudioPlayer,
  getAudioRecorder,
  getSpeechRecognizer,
  resetAudioPlayerAdapter,
  resetSpeechRecognizerAdapter,
} from '../../src/infrastructure/audio';
import {captureAttendanceSelfie, scanOfficeQrCode} from '../../src/infrastructure/camera/attendanceCaptureAdapter';
import {isDeepLinkInScope, parseDeepLink} from '../../src/infrastructure/deep-linking';
import {openAuthenticatedDocument} from '../../src/infrastructure/downloads';
import {getFilePicker} from '../../src/infrastructure/files/filePicker';
import {
  startAuthorizedBackgroundTracking,
  stopAuthorizedBackgroundTracking,
  verifyBodyFor,
} from '../../src/infrastructure/location/locationAdapter';
import {classifyNativeError} from '../../src/infrastructure/native/nativeErrors';
import {
  doesQueuedItemMatchScope,
  isNetStateOnline,
  offlineSyncEngine,
  resolveConnectivityStatus,
} from '../../src/infrastructure/offline';
import {captureSelfieWithGuidance} from '../../src/infrastructure/permissions/attendancePermissions';
import {refreshCoordinator} from '../../src/session';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const plugin = require('../../plugins/withAtmpNative') as {
  applyAtmpIosInfoPlist: (p: Record<string, unknown>) => Record<string, unknown>;
  applyAtmpIosEntitlements: (e: Record<string, unknown>) => Record<string, unknown>;
  applyAtmpIosAppDelegate: (contents: string, language?: string) => string;
  IOS_USAGE_DESCRIPTIONS: Record<string, string>;
  ANDROID_PERMISSIONS: ReadonlyArray<string>;
};

const NO_ORG_ANSWERS = new Map<string, 'allowed' | 'denied'>();

function makeScope(over: Partial<ConfirmedScope> = {}): ConfirmedScope {
  return {
    epoch: 1,
    accountId: 'acc_1',
    workspaceId: 'ws_1',
    workspaceName: 'Acme Ops',
    workspaceType: 'ORGANIZATION',
    isPersonal: false,
    isOwner: false,
    organizationId: 'org_1',
    organizationName: 'Acme',
    memberType: 'MEMBER',
    roleName: 'Member',
    grants: new Set([
      'workspace.read',
      'task.read',
      'project.read',
      'attendance.view',
      'attendance.create',
      'leave.view',
      'location_intel.self',
      'reports.view',
      'ai.use',
      'idea.read',
      'approval.read',
    ]),
    enabledModules: [
      'tasks',
      'projects',
      'attendance',
      'leave',
      'employees',
      'reports',
      'ai',
      'ideas',
      'approvals',
      'calendar',
    ],
    memberModuleAccess: null,
    navigationAttendanceAvailable: true,
    navigationHrmsAvailable: false,
    activeModule: 'tasks',
    confirmedAt: 0,
    ...over,
  };
}

describe('Mobile native platform readiness & Track B adapters', () => {
  const nativeMods = NativeModules as Record<string, unknown>;

  afterEach(() => {
    delete nativeMods.AtmpSpeechRecognizer;
    delete nativeMods.AtmpAudioPlayer;
    delete nativeMods.AtmpQrScanner;
    delete nativeMods.AtmpCamera;
    delete nativeMods.AtmpLocation;
    delete nativeMods.AtmpDocumentViewer;
    delete nativeMods.AtmpAudioRecorder;
    delete nativeMods.AtmpDocumentPicker;
    offlineSyncEngine.stopNetworkListener();
    resetAudioPlayerAdapter();
    resetSpeechRecognizerAdapter();
    refreshCoordinator.clear();
  });

  it('classifies native OS error codes cleanly without swallowing denials', () => {
    expect(classifyNativeError(Object.assign(new Error('No access'), {code: 'PERMISSION_DENIED'}))).toMatchObject({
      kind: 'permission-denied',
      canOpenSettings: true,
    });
    expect(
      classifyNativeError(Object.assign(new Error('Blocked forever'), {code: 'PERMISSION_DENIED_PERMANENT'})),
    ).toMatchObject({
      kind: 'permission-denied-permanent',
      canOpenSettings: true,
      canRetry: false,
    });
    expect(classifyNativeError(Object.assign(new Error('GPS off'), {code: 'SERVICE_DISABLED'}))).toMatchObject({
      kind: 'disabled-service',
      canOpenSettings: true,
    });
    expect(classifyNativeError(Object.assign(new Error('Disclosure'), {code: 'CONSENT_REQUIRED'}))).toMatchObject({
      kind: 'consent-required',
      canOpenSettings: false,
      canRetry: false,
    });
    expect(classifyNativeError(Object.assign(new Error('ML Kit needed'), {code: 'MISSING_PROPOSED_SDK'}))).toMatchObject({
      kind: 'missing-proposed-sdk',
      canRetry: false,
    });
  });

  it('live speech transcription fails closed when native recognizer is unlinked or permission denied', async () => {
    const sr = getSpeechRecognizer();
    expect(await sr.isSupported()).toBe(false);
    const received: string[] = [];
    await expect(
      sr.startListening('en-US', ev => {
        if (ev.type === 'error') {
          received.push(ev.failure.kind);
        }
      }),
    ).rejects.toThrow();
    expect(received).toContain('unsupported-device');

    nativeMods.AtmpSpeechRecognizer = {
      isAvailable: jest.fn().mockResolvedValue(true),
      startListening: jest.fn().mockRejectedValue(
        Object.assign(new Error('Microphone permission denied'), {code: 'PERMISSION_DENIED'}),
      ),
      stopListening: jest.fn().mockResolvedValue(undefined),
      cancelListening: jest.fn().mockResolvedValue(undefined),
      addListener: jest.fn(),
      removeListeners: jest.fn(),
    };
    expect(await sr.isSupported()).toBe(true);
    received.length = 0;
    await expect(
      sr.startListening('en-US', ev => {
        if (ev.type === 'error') {
          received.push(ev.failure.kind);
        }
      }),
    ).rejects.toThrow('Microphone permission denied');
    expect(received).toEqual(['permission-denied']);
  });

  it('audio player attaches Bearer token header safely and calls native stop on dispose', async () => {
    const playMock = jest.fn().mockResolvedValue(undefined);
    const stopMock = jest.fn().mockResolvedValue(undefined);
    nativeMods.AtmpAudioPlayer = {
      play: playMock,
      pause: jest.fn(),
      stop: stopMock,
      addListener: jest.fn(),
      removeListeners: jest.fn(),
    };
    refreshCoordinator.configure({
      initialAccessToken: 'secret-access-token',
      sessionId: 'sess-1',
      onSessionInvalidated: () => undefined,
    });

    const updates: Array<{status: string; errorMessage?: string | undefined}> = [];
    const session = getAudioPlayer().createSession('att_voice_123', 12, u => updates.push(u));
    await session.play();
    expect(playMock).toHaveBeenCalledTimes(1);
    const [streamUrl, authHeader] = playMock.mock.calls[0] as [string, string];
    expect(streamUrl).toContain('/attachments/att_voice_123/download');
    expect(streamUrl).not.toContain('secret-access-token');
    expect(authHeader).toBe('Bearer secret-access-token');

    session.dispose();
    expect(stopMock).toHaveBeenCalledTimes(1);
  });

  it('QR scanning & selfie guidance preserve denial / PROPOSED SDK feedback without bypassing checks', async () => {
    nativeMods.AtmpQrScanner = {
      scanQrCode: jest.fn().mockRejectedValue(
        Object.assign(
          new Error('PROPOSED native dependency missing: com.google.mlkit:barcode-scanning'),
          {code: 'MISSING_PROPOSED_SDK'},
        ),
      ),
    };
    const qrRes = await scanOfficeQrCode();
    expect(qrRes.kind).toBe('unavailable');
    if (qrRes.kind !== 'scanned') {
      expect(qrRes.reason).toContain('PROPOSED');
    }

    nativeMods.AtmpCamera = {
      captureFrontSelfie: jest.fn().mockRejectedValue(
        Object.assign(new Error('Camera permission is required for live selfie verification.'), {
          code: 'PERMISSION_DENIED',
        }),
      ),
    };
    const selfie = await captureSelfieWithGuidance();
    expect(selfie.result.kind).toBe('denied');
    expect(selfie.guidance?.state).toBe('denied');
    expect(selfie.guidance?.canOpenSettings).toBe(true);
  });

  it('enforces disclosure & policy gating on background location tracking and propagates GPS mock flags', async () => {
    const startBg = jest.fn().mockResolvedValue(true);
    const stopBg = jest.fn().mockResolvedValue(true);
    nativeMods.AtmpLocation = {
      startBackgroundTracking: startBg,
      stopBackgroundTracking: stopBg,
    };

    const blockedNoConsent = await startAuthorizedBackgroundTracking({
      disclosureAccepted: false,
      trackingAuthorized: true,
      intervalSeconds: 60,
    });
    expect(blockedNoConsent.ok).toBe(false);
    if (!blockedNoConsent.ok) {
      expect(blockedNoConsent.code).toBe('CONSENT_REQUIRED');
    }
    expect(startBg).not.toHaveBeenCalled();

    const blockedUnauthorized = await startAuthorizedBackgroundTracking({
      disclosureAccepted: true,
      trackingAuthorized: false,
      intervalSeconds: 60,
    });
    expect(blockedUnauthorized.ok).toBe(false);
    expect(startBg).not.toHaveBeenCalled();

    const allowed = await startAuthorizedBackgroundTracking({
      disclosureAccepted: true,
      trackingAuthorized: true,
      intervalSeconds: 60,
    });
    expect(allowed).toEqual({ok: true});
    expect(startBg).toHaveBeenCalledTimes(1);

    await stopAuthorizedBackgroundTracking();
    expect(stopBg).toHaveBeenCalledTimes(1);

    // TrackingEngine explicit stop also shuts down native background tracker
    const mem = new Map<string, string>();
    const engine = new TrackingEngine({
      adapter: {
        isAvailable: () => true,
        source: () => 'MOBILE',
        openSettings: async () => false,
        captureOnce: async () => ({kind: 'denied'}),
      },
      storage: {
        getItem: async k => mem.get(k) ?? null,
        setItem: async (k, v) => void mem.set(k, v),
        removeItem: async k => void mem.delete(k),
        getAllKeys: async () => [...mem.keys()],
        multiRemove: async ks => ks.forEach(k => mem.delete(k)),
      },
      storageKey: 't_buf',
      devicePlatform: 'android',
      fetchDecision: async () => ({
        moduleActive: true,
        eligible: false,
        policy: null,
        consent: {status: 'PENDING', version: 1, current: false, decidedAt: null},
        disclosure: {version: 1, text: 'x'},
        paused: false,
        authorisedNow: false,
        reason: null,
        timezone: 'UTC',
      }),
      upload: async () => 'offline',
      reportStatus: async () => undefined,
      isOnline: () => true,
    });
    await engine.start();
    await engine.stop(false);
    expect(stopBg).toHaveBeenCalledTimes(2);

    expect(
      verifyBodyFor({
        kind: 'reading',
        latitude: 12.97,
        longitude: 77.59,
        accuracyMeters: 15,
        capturedAt: '2026-12-14T10:00:00Z',
        isMocked: true,
        source: 'MOBILE',
      }),
    ).toMatchObject({isMocked: true, deviceSource: 'MOBILE'});
  });

  it('opens authenticated documents via native Bearer header and rejects unlinked/unauthorized attempts', async () => {
    refreshCoordinator.configure({
      initialAccessToken: 'doc-bearer-tok',
      sessionId: 'sess-doc',
      onSessionInvalidated: () => undefined,
    });
    const unlinked = await openAuthenticatedDocument({
      path: '/attachments/att_1/download',
      fileName: 'spec.pdf',
      mimeType: 'application/pdf',
    });
    expect(unlinked.ok).toBe(false);
    if (!unlinked.ok) {
      expect(unlinked.failure.kind).toBe('unsupported-device');
    }

    const openDoc = jest.fn().mockResolvedValue(true);
    nativeMods.AtmpDocumentViewer = {openAuthenticatedDocument: openDoc};
    const opened = await openAuthenticatedDocument({
      path: '/attachments/att_1/download',
      fileName: 'spec.pdf',
      mimeType: 'application/pdf',
    });
    expect(opened).toEqual({ok: true, mode: 'native'});
    expect(openDoc).toHaveBeenCalledWith(
      expect.stringContaining('/attachments/att_1/download'),
      'Bearer doc-bearer-tok',
      'spec.pdf',
      'application/pdf',
    );
  });

  it('detects offline/captive connectivity, blocks cross-workspace outbox items, and parses deep links safely', () => {
    expect(resolveConnectivityStatus({isConnected: true, isInternetReachable: false})).toBe('unreachable');
    expect(isNetStateOnline({isConnected: true, isInternetReachable: false})).toBe(false);
    expect(isNetStateOnline({isConnected: true, isInternetReachable: true})).toBe(true);

    const s1 = makeScope({accountId: 'acc_1', workspaceId: 'ws_1', organizationId: 'org_1'});
    expect(doesQueuedItemMatchScope({accountId: 'acc_1', workspaceId: 'ws_1', organizationId: 'org_1'}, s1)).toBe(true);
    expect(doesQueuedItemMatchScope({accountId: 'acc_1', workspaceId: 'ws_2', organizationId: 'org_1'}, s1)).toBe(false);
    expect(doesQueuedItemMatchScope({accountId: 'acc_2', workspaceId: 'ws_1', organizationId: 'org_1'}, s1)).toBe(false);

    const link = parseDeepLink('atmp://workspaces/ws_other/approvals/apr_1');
    expect(link).toEqual({kind: 'approval', workspaceId: 'ws_other', approvalId: 'apr_1'});
    expect(link != null && isDeepLinkInScope(link, 'ws_1')).toBe(false);
    expect(parseDeepLink('javascript:alert(1)')).toBeNull();
    expect(parseDeepLink('https://evil.example.com/tasks/t1')).toBeNull();
  });

  it('verifies Android native package wiring, AndroidManifest permissions/deep links, and Expo config plugin', () => {
    const mobileRoot = path.resolve(__dirname, '../..');
    const mainApp = fs.readFileSync(
      path.join(mobileRoot, 'android/app/src/main/java/com/intellixbot/mobile/MainApplication.kt'),
      'utf8',
    );
    expect(mainApp).toContain('AtmpNativePackage()');

    const manifest = fs.readFileSync(
      path.join(mobileRoot, 'android/app/src/main/AndroidManifest.xml'),
      'utf8',
    );
    for (const token of [
      'android.permission.CAMERA',
      'android.permission.RECORD_AUDIO',
      'android.permission.ACCESS_FINE_LOCATION',
      'android.permission.ACCESS_BACKGROUND_LOCATION',
      'android.permission.FOREGROUND_SERVICE_LOCATION',
      'android.permission.POST_NOTIFICATIONS',
      'AtmpCameraActivity',
      'AtmpLocationService',
      'androidx.core.content.FileProvider',
      'android:scheme="atmp"',
      'android:host="app.atmp.io"',
    ]) {
      expect(manifest).toContain(token);
    }

    const plist = plugin.applyAtmpIosInfoPlist({});
    for (const key of Object.keys(plugin.IOS_USAGE_DESCRIPTIONS)) {
      expect(typeof plist[key]).toBe('string');
      expect(String(plist[key]).length).toBeGreaterThan(10);
    }
    expect(plist.UIBackgroundModes).toEqual(expect.arrayContaining(['location', 'remote-notification']));
    const ent = plugin.applyAtmpIosEntitlements({});
    expect(ent['com.apple.developer.associated-domains']).toContain('applinks:app.atmp.io');
  });

  it('categorizes all features in the Web & Mobile Feature Parity Registry accurately', () => {
    const validStatuses = new Set([
      'Supported',
      'Partially supported',
      'Web-only by design',
      'Pending native implementation',
      'Planned',
      'Disabled by permission',
      'Unavailable by plan',
    ]);
    expect(FEATURE_PARITY_REGISTRY.length).toBeGreaterThanOrEqual(25);
    for (const entry of FEATURE_PARITY_REGISTRY) {
      expect(validStatuses.has(entry.baselineStatus)).toBe(true);
      if (entry.baselineStatus === 'Planned') {
        // Not built on mobile yet: no mobile route, and the Web alternative is named.
        expect(entry.mobileRoute).toBeUndefined();
        expect(entry.webHandoffNote).toBeTruthy();
      }
      if (entry.baselineStatus === 'Web-only by design') {
        expect(entry.webRoute).toBeTruthy();
        expect(entry.webHandoffNote).toBeTruthy();
        expect(getWebHandoffUrl(entry, 'https://app.atmp.io')).toBe(`https://app.atmp.io${entry.webRoute}`);
      }
    }

    const s = makeScope();
    const deniedScope = makeScope({grants: new Set(['workspace.read'])});
    const noPlanScope = makeScope({
      moduleAvailability: {
        attendance: {
          available: false,
          reasonCode: 'PLAN_UPGRADE_REQUIRED',
        },
      },
    });

    const attEntry = FEATURE_PARITY_REGISTRY.find(e => e.id === 'attendance.self_service');
    expect(attEntry).toBeDefined();
    if (attEntry != null) {
      expect(resolveFeatureParity(attEntry, s, NO_ORG_ANSWERS)).toBe('Supported');
      expect(resolveFeatureParity(attEntry, deniedScope, NO_ORG_ANSWERS)).toBe('Disabled by permission');
      expect(resolveFeatureParity(attEntry, noPlanScope, NO_ORG_ANSWERS)).toBe('Unavailable by plan');
    }

    const qrEntry = FEATURE_PARITY_REGISTRY.find(e => e.id === 'native.qr_scanner');
    expect(qrEntry).toBeDefined();
    if (qrEntry != null) {
      expect(
        resolveFeatureParity(qrEntry, s, NO_ORG_ANSWERS, {platform: 'android', hasNativeQrScanner: false}),
      ).toBe('Pending native implementation');
      // A linked scanner (native or the expo-camera sheet) makes QR attendance available.
      expect(
        resolveFeatureParity(qrEntry, s, NO_ORG_ANSWERS, {platform: 'ios', hasNativeQrScanner: true}),
      ).toBe('Supported');
    }
  });

  it('hardens camera, audio, picker cancellation, captive-portal sync gating, authorized TrackingEngine background mode, and APNs AppDelegate wiring', async () => {
    // 1. Hardware-unavailable camera does not masquerade as permission-denied; cancellation stays unavailable
    nativeMods.AtmpCamera = {
      captureFrontSelfie: jest
        .fn()
        .mockRejectedValueOnce(Object.assign(new Error('No front camera sensor found.'), {code: 'UNSUPPORTED_DEVICE'}))
        .mockRejectedValueOnce(Object.assign(new Error('Camera capture cancelled.'), {code: 'OPERATION_CANCELED'}))
        .mockRejectedValueOnce(Object.assign(new Error('Camera permission denied.'), {code: 'PERMISSION_DENIED'})),
    };
    const unsupportedCam = await captureAttendanceSelfie();
    expect(unsupportedCam).toMatchObject({kind: 'unavailable', failureKind: 'unsupported-device'});
    const cancelledCam = await captureAttendanceSelfie();
    expect(cancelledCam).toMatchObject({kind: 'unavailable', failureKind: 'cancelled'});
    const deniedCam = await captureAttendanceSelfie();
    expect(deniedCam).toMatchObject({kind: 'denied', failureKind: 'permission-denied'});

    // 2. AtmpDocumentPicker cancellation resolves cleanly to null
    nativeMods.AtmpDocumentPicker = {
      pickDocument: jest.fn().mockRejectedValue(Object.assign(new Error('User cancelled.'), {code: 'OPERATION_CANCELED'})),
    };
    await expect(getFilePicker().pickFile()).resolves.toBeNull();

    // 3. AtmpAudioRecorder propagates structured native error codes cleanly
    nativeMods.AtmpAudioRecorder = {
      startRecording: jest.fn().mockRejectedValue(Object.assign(new Error('Mic denied.'), {code: 'PERMISSION_DENIED'})),
    };
    await expect(getAudioRecorder().startRecording()).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
      failureKind: 'permission-denied',
    });

    // 4. Captive portal state (isConnected=true, isInternetReachable=false) never triggers sync flush
    const netListeners: Array<(state: {isConnected: boolean | null; isInternetReachable: boolean | null}) => void> = [];
    (NetInfo.addEventListener as jest.Mock).mockImplementationOnce(cb => {
      netListeners.push(cb as (state: {isConnected: boolean | null; isInternetReachable: boolean | null}) => void);
      return () => undefined;
    });
    const getScopeSpy = jest.fn(() => makeScope());
    offlineSyncEngine.startNetworkListener(getScopeSpy);
    netListeners[0]?.({isConnected: true, isInternetReachable: false});
    expect(getScopeSpy).not.toHaveBeenCalled();

    // 5. TrackingEngine background mode continues silently when opted-in + authorized + consented
    const startBg = jest.fn().mockResolvedValue(true);
    const stopBg = jest.fn().mockResolvedValue(true);
    const statuses: string[] = [];
    nativeMods.AtmpLocation = {
      startBackgroundTracking: startBg,
      stopBackgroundTracking: stopBg,
    };
    const mem = new Map<string, string>();
    const engine = new TrackingEngine({
      adapter: {
        isAvailable: () => true,
        source: () => 'MOBILE',
        openSettings: async () => false,
        captureOnce: async () => ({
          kind: 'reading',
          latitude: 12.97,
          longitude: 77.59,
          accuracyMeters: 10,
          capturedAt: '2026-12-14T10:00:00Z',
          source: 'MOBILE',
        }),
      },
      storage: {
        getItem: async k => mem.get(k) ?? null,
        setItem: async (k, v) => void mem.set(k, v),
        removeItem: async k => void mem.delete(k),
        getAllKeys: async () => [...mem.keys()],
        multiRemove: async ks => ks.forEach(k => mem.delete(k)),
      },
      storageKey: 'bg_optin_buf',
      devicePlatform: 'android',
      fetchDecision: async () => ({
        moduleActive: true,
        eligible: true,
        policy: {
          id: 'p1',
          name: 'Field',
          description: null,
          scheduleType: 'CUSTOM',
          schedule: null,
          movingIntervalSeconds: 60,
          stationaryIntervalSeconds: 300,
          matchedBy: 'MEMBER',
        },
        consent: {status: 'GRANTED', version: 2, current: true, decidedAt: null},
        disclosure: {version: 2, text: 'Background tracking disclosure'},
        paused: false,
        authorisedNow: true,
        reason: null,
        timezone: 'UTC',
      }),
      upload: async () => 'offline',
      reportStatus: async s => void statuses.push(s),
      isOnline: () => false,
    });
    engine.setBackgroundOptIn(true);
    await engine.start();
    await engine.tick();
    await engine.stop(true);
    expect(startBg).toHaveBeenCalledTimes(1);
    expect(statuses).not.toContain('BACKGROUND_UNAVAILABLE');
    await engine.stop(false);
    expect(stopBg).toHaveBeenCalled();

    // 6. APNs AppDelegate forwarding is idempotent across Obj-C and Swift templates
    const objcIn = '@implementation AppDelegate\n@end\n';
    const objcOut = plugin.applyAtmpIosAppDelegate(objcIn, 'objc');
    expect(objcOut).toContain('didRegisterForRemoteNotificationsWithDeviceToken');
    expect(objcOut).toContain('AtmpApnsTokenReceived');
    expect(plugin.applyAtmpIosAppDelegate(objcOut, 'objc')).toBe(objcOut);

    const swiftIn = 'class AppDelegate: ExpoAppDelegate {\n}\n';
    const swiftOut = plugin.applyAtmpIosAppDelegate(swiftIn, 'swift');
    expect(swiftOut).toContain('didRegisterForRemoteNotificationsWithDeviceToken');
    expect(swiftOut).toContain('Notification.Name("AtmpApnsTokenReceived")');
  });
});
