import React from 'react';
import {AppState, NativeModules, Platform} from 'react-native';
import {act, create} from 'react-test-renderer';

import {TodayAttendanceCard} from '../../../src/features/attendance/components/TodayAttendanceCard';
import type {TodayAttendance} from '../../../src/features/attendance/useTodayAttendance';
import {evaluateVerificationRequirements} from '../../../src/features/attendance/verification';
import type {ConfirmedScope} from '../../../src/features/workspaces/types';
import {
  getQrScannerCapability,
  scanOfficeQrCode,
} from '../../../src/infrastructure/camera/attendanceCaptureAdapter';
import {setLocationAdapter, type LocationAdapter} from '../../../src/infrastructure/location/locationAdapter';
import {
  captureVerifiedGpsWithGuidance,
  refreshCameraPermissionState,
  refreshLocationPermissionState,
} from '../../../src/infrastructure/permissions/attendancePermissions';

const scope: ConfirmedScope = {
  epoch: 1,
  accountId: 'acc-1',
  workspaceId: 'ws-1',
  workspaceName: 'HQ',
  workspaceType: 'ORGANIZATION',
  isPersonal: false,
  isOwner: false,
  organizationId: 'org-1',
  organizationName: 'Org',
  memberType: 'EMPLOYEE',
  roleName: 'Member',
  grants: new Set(['ATTENDANCE_CREATE', 'ATTENDANCE_VIEW']),
  confirmedAt: 0,
};

function makeToday(actMock = jest.fn().mockResolvedValue(undefined)): TodayAttendance {
  return {
    status: 'ready',
    state: {kind: 'not-checked-in'},
    error: null,
    stale: false,
    syncedAt: Date.now(),
    clockAnchor: null,
    busy: null,
    notice: null,
    queuedOfflineCount: 0,
    authRequiredOfflineCount: 0,
    rejectedOfflineCount: 0,
    conflictCount: 0,
    expiredOfflineCount: 0,
    offlineFailureMessage: null,
    offlinePunches: [],
    syncedReceipts: [],
    onBreak: false,
    optimisticBreakStartedAt: null,
    forceBreakEnded: false,
    pendingPunchAction: null,
    act: actMock,
    toggleBreak: jest.fn().mockResolvedValue(undefined),
    retryOfflinePunch: jest.fn().mockResolvedValue(undefined),
    discardOfflinePunch: jest.fn().mockResolvedValue(undefined),
    syncNow: jest.fn().mockResolvedValue(undefined),
    refresh: jest.fn(),
    clearNotice: jest.fn(),
  };
}

describe('PHX-036 Attendance QR Capability, Native Permissions & Bridge Recovery (QR-01..QR-13, mocked native bridge)', () => {
  const origOs = Platform.OS;
  const mods = NativeModules as Record<string, unknown>;
  const origQr = mods.AtmpQrScanner;
  const origCam = mods.AtmpCamera;
  const origLoc = mods.AtmpLocation;

  afterEach(() => {
    Object.defineProperty(Platform, 'OS', {value: origOs, configurable: true});
    mods.AtmpQrScanner = origQr;
    mods.AtmpCamera = origCam;
    mods.AtmpLocation = origLoc;
    setLocationAdapter(null);
    jest.restoreAllMocks();
  });

  it('QR-01 & QR-02: accurately distinguishes available iOS AVFoundation vs Android missing PROPOSED ML Kit SDK vs unlinked build', async () => {
    Object.defineProperty(Platform, 'OS', {value: 'ios', configurable: true});
    mods.AtmpQrScanner = {
      getCapabilityStatus: async () => ({
        supported: true,
        hasCameraHardware: true,
        hasCameraPermission: true,
        permissionStatus: 'granted',
        hasProposedScannerSdk: true,
        engine: 'AVFoundation',
      }),
      scanQrCode: async () => ({rawValue: 'v1.eyJ.abc'}),
    };
    const iosCap = await getQrScannerCapability();
    expect(iosCap.state).toBe('available');
    expect(iosCap.available).toBe(true);

    Object.defineProperty(Platform, 'OS', {value: 'android', configurable: true});
    mods.AtmpQrScanner = {
      getCapabilityStatus: async () => ({
        supported: false,
        hasCameraHardware: true,
        hasCameraPermission: true,
        permissionStatus: 'granted',
        hasProposedScannerSdk: false,
        sdkDependency: 'com.google.mlkit:barcode-scanning + androidx.camera:camera-camera2',
      }),
      scanQrCode: async () => {
        const err = Object.assign(new Error('PROPOSED SDK unlinked'), {code: 'MISSING_PROPOSED_SDK'});
        throw err;
      },
    };
    const androidCap = await getQrScannerCapability();
    expect(androidCap.state).toBe('missing-proposed-sdk');
    expect(androidCap.available).toBe(false);
    const androidScan = await scanOfficeQrCode();
    expect(androidScan.kind).toBe('unavailable');
    expect(androidScan.kind === 'unavailable' && androidScan.failureKind).toBe('missing-proposed-sdk');

    delete mods.AtmpQrScanner;
    const unlinkedCap = await getQrScannerCapability();
    expect(unlinkedCap.state).toBe('unlinked-build');
    expect(unlinkedCap.available).toBe(false);
    const unlinkedScan = await scanOfficeQrCode();
    expect(unlinkedScan.kind).toBe('unavailable');
  });

  it('QR-03, QR-04, QR-05, QR-06 & QR-13: handles permission denial, cancellation without mutation, single-flight tap guard & loading reset', async () => {
    Object.defineProperty(Platform, 'OS', {value: 'ios', configurable: true});
    let resolveScan: ((v: {rawValue?: string}) => void) | undefined;
    const scanMock = jest.fn(
      () =>
        new Promise<{rawValue?: string}>(r => {
          resolveScan = r;
        }),
    );
    mods.AtmpQrScanner = {
      getCapabilityStatus: async () => ({
        supported: true,
        hasCameraHardware: true,
        hasCameraPermission: true,
        permissionStatus: 'granted',
        hasProposedScannerSdk: true,
      }),
      scanQrCode: scanMock,
    };

    const actMock = jest.fn().mockResolvedValue(undefined);
    let tree!: ReturnType<typeof create>;
    await act(async () => {
      tree = create(
        <TodayAttendanceCard
          scope={scope}
          today={makeToday(actMock)}
          canAct
          online
          policyHints={{qrVerificationMode: 'REQUIRED', gpsMode: 'OFF'}}
        />,
      );
    });

    const findQrBtn = () =>
      tree.root
        .findAll(n => typeof n.props?.label === 'string' && /Office QR|QR attached/i.test(n.props.label))[0];

    // Concurrent taps during single scan -> invoked once (QR-06)
    await act(async () => {
      findQrBtn()?.props.onPress();
      findQrBtn()?.props.onPress();
    });
    expect(scanMock).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveScan?.({rawValue: '  payload.sig  '});
    });
    expect(findQrBtn()?.props.label).toBe('QR attached');
    expect(actMock).not.toHaveBeenCalled(); // Scanning does not mark attendance

    // Cancellation leaves zero error banner and clears loading spinner (QR-05 & QR-13)
    scanMock.mockRejectedValueOnce(Object.assign(new Error('QR scan cancelled.'), {code: 'OPERATION_CANCELED'}));
    await act(async () => {
      await findQrBtn()?.props.onPress();
    });
    const textDumpAfterCancel = tree.root
      .findAll(n => typeof n.children?.[0] === 'string')
      .map(n => n.children.join(''))
      .join(' ');
    expect(textDumpAfterCancel).not.toMatch(/QR scanner error|QR scanner unavailable|Camera permission needed/i);
    expect(findQrBtn()?.props.loading).toBe(false);
    expect(actMock).not.toHaveBeenCalled();

    // Permanent camera denial surfaces Settings recovery without crash (QR-03)
    scanMock.mockRejectedValueOnce(
      Object.assign(new Error('Camera permission is disabled in iOS Settings.'), {code: 'PERMISSION_DENIED_PERMANENT'}),
    );
    await act(async () => {
      await findQrBtn()?.props.onPress();
    });
    const textAfterDeny = tree.root
      .findAll(n => typeof n.children?.[0] === 'string')
      .map(n => n.children.join(''))
      .join(' ');
    expect(textAfterDeny).toMatch(/Camera permission needed for QR scan/i);
    expect(findQrBtn()?.props.loading).toBe(false);
  });

  it('QR-10 & QR-11: location denied, services_off, and approximate accuracy never bypass mandatory GPS verification', async () => {
    const deniedEval = evaluateVerificationRequirements({
      workMode: 'ON_SITE',
      action: 'CHECK_IN',
      online: true,
      gpsMode: 'REQUIRED',
      gpsStatus: 'denied',
      gpsCaptured: false,
    });
    expect(deniedEval.canInitiatePunch).toBe(false);
    expect(deniedEval.items[0]?.fixAction).toBe('OPEN_SETTINGS');

    // Approximate Android location permission captures reading flagged isApproximate without silent pass on strict threshold
    Object.defineProperty(Platform, 'OS', {value: 'android', configurable: true});
    mods.AtmpLocation = {
      requestPermission: async () => 'approximate',
      getCurrentPosition: async () => ({
        latitude: 12.9716,
        longitude: 77.5946,
        accuracy: 1500,
        timestamp: Date.now(),
      }),
      openSettings: async () => true,
    };
    const assessment = await captureVerifiedGpsWithGuidance(5000, 100);
    expect(assessment.permissionState).toBe('approximate');
    expect(assessment.capture.kind).toBe('reading');
    expect(assessment.guidance?.state).toBe('approximate');

    // Location services disabled blocks and guides settings
    const fakeAdapter: LocationAdapter = {
      isAvailable: () => true,
      source: () => 'MOBILE',
      openSettings: async () => true,
      captureOnce: async () => ({kind: 'services_off'}),
    };
    setLocationAdapter(fakeAdapter);
    const offAssess = await captureVerifiedGpsWithGuidance();
    expect(offAssess.permissionState).toBe('services_off');
    expect(offAssess.guidance?.canOpenSettings).toBe(true);
  });

  it('QR-12: returning from system Settings via AppState active refreshes live camera & location permissions', async () => {
    Object.defineProperty(Platform, 'OS', {value: 'ios', configurable: true});
    let permState: string = 'denied';
    mods.AtmpLocation = {
      checkPermissionStatus: async () => permState,
      getCurrentPosition: async () => ({latitude: 1, longitude: 1, accuracy: 5, timestamp: Date.now()}),
      openSettings: async () => true,
    };
    mods.AtmpCamera = {
      checkPermissionStatus: async () => permState,
      captureFrontSelfie: async () => ({uri: 'file://a.jpg'}),
    };
    mods.AtmpQrScanner = {
      getCapabilityStatus: async () => ({
        supported: true,
        hasCameraHardware: true,
        hasCameraPermission: permState === 'granted',
        permissionStatus: permState,
        hasProposedScannerSdk: true,
      }),
      scanQrCode: async () => ({rawValue: 'qr-ok'}),
    };

    expect(await refreshLocationPermissionState('denied')).toBe('denied');
    expect(await refreshCameraPermissionState('denied')).toBe('denied');

    let listener: ((next: string) => void) | undefined;
    jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, fn) => {
      listener = fn as (next: string) => void;
      return {remove: jest.fn()};
    });

    let tree!: ReturnType<typeof create>;
    await act(async () => {
      tree = create(
        <TodayAttendanceCard
          scope={scope}
          today={makeToday()}
          canAct
          online
          policyHints={{gpsMode: 'REQUIRED', qrVerificationMode: 'REQUIRED'}}
        />,
      );
    });

    // User grants both permissions in Settings then returns to app foreground
    permState = 'granted';
    await act(async () => {
      listener?.('active');
    });

    expect(await refreshLocationPermissionState('denied')).toBe('granted');
    expect(await refreshCameraPermissionState('denied')).toBe('granted');
    const blockers = tree.root
      .findAll(n => typeof n.children?.[0] === 'string')
      .map(n => n.children.join(''))
      .join(' ');
    expect(blockers).not.toMatch(/Camera blocked/i);
  });
});
