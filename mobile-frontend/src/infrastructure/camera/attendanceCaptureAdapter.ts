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
  | {kind: 'unavailable'; reason: string; failureKind?: NativeFailureKind};

interface NativeCameraModule {
  captureFrontSelfie?: () => Promise<{uri?: string; mimeType?: string; fileName?: string}>;
  pickImage?: () => Promise<{uri?: string; mimeType?: string; fileName?: string}>;
}

interface NativeQrModule {
  scanQrCode?: () => Promise<{rawValue?: string}>;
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

export async function scanOfficeQrCode(): Promise<QrScanResult> {
  const nativeQr = getNativeQr();
  if (typeof nativeQr?.scanQrCode === 'function') {
    try {
      const res = await nativeQr.scanQrCode();
      if (res?.rawValue?.trim()) {
        return {kind: 'scanned', token: res.rawValue.trim()};
      }
      return {
        kind: 'unavailable',
        reason: 'No QR payload detected. Hold steady over the kiosk screen or enter the token manually.',
      };
    } catch (e: unknown) {
      const classified = classifyNativeError(e, 'Native QR scan did not complete.');
      return {
        kind: 'unavailable',
        failureKind: classified.kind,
        reason: classified.message,
      };
    }
  }

  return {
    kind: 'unavailable',
    reason: 'Native QR scanner hardware module is unavailable in this build. Paste the signed kiosk QR token manually.',
  };
}
