/**
 * Fail-closed camera & QR capture adapter for mobile attendance.
 *
 * Uses explicit native modules (`NativeModules.AtmpCamera`, `NativeModules.AtmpQrScanner`) when
 * linked in a native build, or standard browser `navigator.mediaDevices` on Web preview.
 * Never simulates or fabricates a camera frame or QR scan on unlinked native builds.
 */

import {Platform} from 'react-native';

import {classifyNativeError, type NativeFailureKind} from '../native/nativeErrors';
import {getNativeModule} from '../native/turboModule';

import {isCameraScannerLinked, qrScanBroker} from './qrScanBroker';

export type SelfieCaptureResult =
  | {
      kind: 'captured';
      file: {uri?: string; blob?: Blob; name: string; type: string};
      captureSource: 'LIVE_CAMERA' | 'GALLERY';
    }
  | {kind: 'denied'; reason: string; failureKind?: NativeFailureKind}
  | {kind: 'unavailable'; reason: string; failureKind?: NativeFailureKind};

export type QrScanResult =
  | {kind: 'scanned'; token: string}
  | {kind: 'cancelled'; reason: string}
  | {kind: 'denied'; reason: string; failureKind: 'permission-denied' | 'permission-denied-permanent'}
  | {kind: 'unavailable'; reason: string; failureKind?: NativeFailureKind};

export type QrScannerCapabilityState =
  | 'available'
  | 'permission-denied'
  | 'permission-denied-permanent'
  | 'missing-proposed-sdk'
  | 'unsupported-device'
  | 'unlinked-build';

export interface QrScannerCapabilityReport {
  readonly state: QrScannerCapabilityState;
  readonly available: boolean;
  readonly platform: 'android' | 'ios' | 'web' | 'other';
  readonly reason: string;
  readonly canOpenSettings: boolean;
}

interface NativeCameraModule {
  captureFrontSelfie?: () => Promise<{uri?: string; mimeType?: string; fileName?: string}>;
  pickImage?: () => Promise<{uri?: string; mimeType?: string; fileName?: string}>;
  checkPermissionStatus?: () => Promise<string>;
}

interface NativeQrCapabilityRaw {
  supported?: boolean;
  hasCameraHardware?: boolean;
  hasCameraPermission?: boolean;
  permissionStatus?: string;
  hasProposedScannerSdk?: boolean;
  sdkDependency?: string;
  engine?: string;
}

interface NativeQrModule {
  scanQrCode?: () => Promise<{rawValue?: string}>;
  getCapabilityStatus?: () => Promise<NativeQrCapabilityRaw>;
}

interface WebStreamTrack {
  stop: () => void;
}
interface WebMediaStream {
  getTracks: () => WebStreamTrack[];
}
interface WebVideoEl {
  srcObject: WebMediaStream | null;
  muted: boolean;
  playsInline: boolean;
  videoWidth: number;
  videoHeight: number;
  play: () => Promise<void>;
}
interface WebCanvasEl {
  width: number;
  height: number;
  getContext: (mode: '2d') => {drawImage: (src: WebVideoEl, x: number, y: number, w: number, h: number) => void} | null;
  toBlob: (cb: (b: Blob | null) => void, mime: string, quality: number) => void;
}
interface BrowserCaptureGlobals {
  document?: {
    createElement: (tag: string) => unknown;
  };
  navigator?: {
    mediaDevices?: {
      getUserMedia?: (c: {video: {facingMode: string}; audio: boolean}) => Promise<WebMediaStream>;
    };
  };
}

function getNativeCamera(): NativeCameraModule | null {
  return getNativeModule<NativeCameraModule>('AtmpCamera');
}

function getNativeQr(): NativeQrModule | null {
  return getNativeModule<NativeQrModule>('AtmpQrScanner');
}

export async function captureAttendanceSelfie(): Promise<SelfieCaptureResult> {
  const nativeCam = getNativeCamera();
  if (typeof nativeCam?.captureFrontSelfie === 'function') {
    try {
      const res = await nativeCam.captureFrontSelfie();
      if (res?.uri) {
        return {
          kind: 'captured',
          captureSource: 'LIVE_CAMERA',
          file: {
            uri: res.uri,
            type: res.mimeType || 'image/jpeg',
            name: res.fileName || `selfie-${Date.now()}.jpg`,
          },
        };
      }
      return {kind: 'unavailable', failureKind: 'cancelled', reason: 'Camera capture cancelled.'};
    } catch (e: unknown) {
      const classified = classifyNativeError(e, 'Unable to capture live selfie.');
      if (classified.kind === 'permission-denied' || classified.kind === 'permission-denied-permanent') {
        return {kind: 'denied', failureKind: classified.kind, reason: classified.message};
      }
      return {kind: 'unavailable', failureKind: classified.kind, reason: classified.message};
    }
  }

  const webGlobals = globalThis as unknown as BrowserCaptureGlobals;
  if (Platform.OS === 'web' && webGlobals.document != null) {
    const getUserMedia = webGlobals.navigator?.mediaDevices?.getUserMedia;
    if (!getUserMedia) {
      return {kind: 'unavailable', reason: 'Browser camera access is unavailable or insecure.'};
    }
    try {
      const stream = await getUserMedia({video: {facingMode: 'user'}, audio: false});
      try {
        const video = webGlobals.document.createElement('video') as WebVideoEl;
        video.srcObject = stream;
        video.muted = true;
        video.playsInline = true;
        await video.play();
        await new Promise(resolve => setTimeout(resolve, 250));
        const width = video.videoWidth || 640;
        const height = video.videoHeight || 480;
        const canvas = webGlobals.document.createElement('canvas') as WebCanvasEl;
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        ctx?.drawImage(video, 0, 0, width, height);
        const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.86));
        if (!blob) {
          return {kind: 'unavailable', reason: 'Unable to capture video snapshot.'};
        }
        return {
          kind: 'captured',
          captureSource: 'LIVE_CAMERA',
          file: {blob, name: `selfie-${Date.now()}.jpg`, type: 'image/jpeg'},
        };
      } finally {
        stream.getTracks().forEach(t => t.stop());
      }
    } catch (e: unknown) {
      return {kind: 'denied', reason: e instanceof Error ? e.message : 'Webcam permission denied or unavailable.'};
    }
  }

  return {
    kind: 'unavailable',
    reason: 'Native camera capture module is not linked in this build. Use Accessibility / Camera-Unavailable fallback if permitted.',
  };
}

export async function getFrontCameraPermissionStatus(): Promise<'granted' | 'denied' | 'prompt' | 'unavailable' | null> {
  const nativeCam = getNativeCamera();
  if (typeof nativeCam?.checkPermissionStatus === 'function') {
    try {
      const status = String(await nativeCam.checkPermissionStatus()).toLowerCase();
      if (status === 'granted') return 'granted';
      if (status === 'denied') return 'denied';
      if (status === 'unavailable') return 'unavailable';
      return 'prompt';
    } catch {
      return null;
    }
  }
  return null;
}

/** expo-camera barcode scanning (ML Kit / AVFoundation) shown by the root QrScanHost. */
function cameraScannerAvailable(): boolean {
  return Platform.OS !== 'web' && isCameraScannerLinked() && qrScanBroker.hasHost();
}

const CAMERA_SCANNER_AVAILABLE: Omit<QrScannerCapabilityReport, 'platform'> = {
  state: 'available',
  available: true,
  reason: 'Camera QR scanner available.',
  canOpenSettings: true,
};

export async function getQrScannerCapability(): Promise<QrScannerCapabilityReport> {
  const platformName: QrScannerCapabilityReport['platform'] =
    Platform.OS === 'android' || Platform.OS === 'ios' || Platform.OS === 'web' ? Platform.OS : 'other';
  const nativeQr = getNativeQr();
  if (typeof nativeQr?.scanQrCode !== 'function') {
    if (cameraScannerAvailable()) {
      return {...CAMERA_SCANNER_AVAILABLE, platform: platformName};
    }
    return {
      state: 'unlinked-build',
      available: false,
      platform: platformName,
      reason: 'Native QR scanner module is not linked in this build.',
      canOpenSettings: false,
    };
  }
  if (typeof nativeQr.getCapabilityStatus === 'function') {
    try {
      const raw = await nativeQr.getCapabilityStatus();
      if (raw?.hasCameraHardware === false) {
        return {
          state: 'unsupported-device',
          available: false,
          platform: platformName,
          reason: 'Camera hardware is unavailable to scan kiosk QR codes.',
          canOpenSettings: false,
        };
      }
      if (raw?.hasProposedScannerSdk === false) {
        if (cameraScannerAvailable()) {
          return {...CAMERA_SCANNER_AVAILABLE, platform: platformName};
        }
        return {
          state: 'missing-proposed-sdk',
          available: false,
          platform: platformName,
          reason:
            raw.sdkDependency != null
              ? `PROPOSED scanner SDK (${raw.sdkDependency}) is unlinked in this build. Enter signed kiosk code manually if permitted.`
              : 'PROPOSED native QR scanner SDK is unlinked in this build.',
          canOpenSettings: false,
        };
      }
      if (raw?.permissionStatus === 'denied') {
        return {
          state: 'permission-denied-permanent',
          available: false,
          platform: platformName,
          reason: 'Camera permission is disabled in system Settings.',
          canOpenSettings: Platform.OS !== 'web',
        };
      }
      if (raw?.supported === false) {
        return {
          state: 'unsupported-device',
          available: false,
          platform: platformName,
          reason: 'QR scanner capability is unavailable on this device.',
          canOpenSettings: false,
        };
      }
    } catch {
      // Fall back to invoking scanQrCode on tap
    }
  }
  return {
    state: 'available',
    available: true,
    platform: platformName,
    reason: 'Native QR scanner available.',
    canOpenSettings: Platform.OS !== 'web',
  };
}

async function scanWithCamera(): Promise<QrScanResult> {
  const r = await qrScanBroker.request('Scan attendance QR');
  switch (r.kind) {
    case 'scanned':
      return {kind: 'scanned', token: r.token};
    case 'cancelled':
      return {kind: 'cancelled', reason: 'QR scan was cancelled.'};
    case 'denied':
      return {
        kind: 'denied',
        failureKind: r.permanent ? 'permission-denied-permanent' : 'permission-denied',
        reason: r.permanent ? 'Camera access is off for this app in system Settings.' : 'Camera permission is needed to scan the QR code.',
      };
    default:
      return {kind: 'unavailable', failureKind: 'unsupported-device', reason: r.reason};
  }
}

async function nativeScannerReady(nativeQr: NativeQrModule): Promise<boolean> {
  if (typeof nativeQr.getCapabilityStatus !== 'function') {
    return true;
  }
  try {
    const raw = await nativeQr.getCapabilityStatus();
    return raw?.hasProposedScannerSdk !== false && raw?.supported !== false;
  } catch {
    return true;
  }
}

export async function scanOfficeQrCode(): Promise<QrScanResult> {
  const nativeQr = getNativeQr();
  // The native scanner (iOS AVFoundation) is used when it is complete; otherwise the expo-camera scanner,
  // which carries ML Kit on Android, replaces the Android module that waits for an unlinked SDK.
  const useNative = typeof nativeQr?.scanQrCode === 'function' && (await nativeScannerReady(nativeQr));
  if (!useNative && cameraScannerAvailable()) {
    return scanWithCamera();
  }
  if (nativeQr != null && typeof nativeQr.scanQrCode === 'function') {
    try {
      const res = await nativeQr.scanQrCode();
      if (res?.rawValue?.trim()) {
        return {kind: 'scanned', token: res.rawValue.trim()};
      }
      return {
        kind: 'cancelled',
        reason: 'QR scan did not return a code.',
      };
    } catch (e: unknown) {
      const classified = classifyNativeError(e, 'Native QR scan did not complete.');
      if (classified.kind === 'cancelled') {
        return {kind: 'cancelled', reason: classified.message};
      }
      if (
        classified.kind === 'permission-denied' ||
        classified.kind === 'permission-denied-permanent'
      ) {
        return {
          kind: 'denied',
          failureKind: classified.kind,
          reason: classified.message,
        };
      }
      return {
        kind: 'unavailable',
        failureKind: classified.kind,
        reason: classified.message,
      };
    }
  }

  return {
    kind: 'unavailable',
    failureKind: 'unsupported-device',
    reason: 'Native QR scanner hardware module is unavailable in this build. Paste the signed kiosk QR token manually.',
  };
}
