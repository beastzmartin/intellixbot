/**
 * Centralized, contextual device permission manager for native mobile attendance.
 *
 * Strictly requests only contextual permissions (foreground GPS location, live camera,
 * notification prompt, file attachments). Never requests background tracking, microphone,
 * or contacts, and never bypasses server verification policies when a permission is denied.
 */

import {NativeModules, Platform} from 'react-native';

import {
  captureAttendanceSelfie,
  getFrontCameraPermissionStatus,
  type SelfieCaptureResult,
} from '../camera/attendanceCaptureAdapter';
import {getFilePicker} from '../files/filePicker';
import {
  checkNativeLocationPermissionStatus,
  getLocationAdapter,
  type LocationCapture,
} from '../location/locationAdapter';
import {getPushAdapter} from '../push/pushAdapter';

export type PermissionKind = 'location' | 'camera' | 'notifications' | 'attachments';

export type PermissionState =
  | 'granted'
  | 'approximate'
  | 'prompt'
  | 'denied'
  | 'services_off'
  | 'unavailable';

export type PermissionStatusValue =
  | PermissionState
  | 'PERMISSION_DENIED'
  | 'PERMISSION_DENIED_PERMANENT'
  | 'SERVICE_DISABLED'
  | 'UNSUPPORTED_DEVICE';

export type PermissionFixAction =
  | 'NONE'
  | 'CONSENT_PROMPT'
  | 'REQUEST_PERMISSION'
  | 'OPEN_SETTINGS'
  | 'RETRY_CAPTURE'
  | 'WAIT_FOR_NETWORK';

export interface PermissionGuidance {
  readonly kind: PermissionKind;
  readonly state: PermissionState;
  readonly title: string;
  readonly message: string;
  readonly canOpenSettings: boolean;
  readonly fallbackHint?: string | undefined;
}

export interface GpsCaptureAssessment {
  readonly capture: LocationCapture;
  readonly permissionState: PermissionState;
  readonly accuracyWarning: string | null;
  readonly guidance: PermissionGuidance | null;
}

function hasNativeCameraModule(): boolean {
  const mod = (NativeModules as Record<string, unknown>).AtmpCamera as {captureFrontSelfie?: unknown} | undefined;
  return typeof mod?.captureFrontSelfie === 'function';
}

export function evaluatePermissionSnapshot(maxGpsAccuracyMeters = 100): Record<PermissionKind, PermissionGuidance> {
  const loc = getLocationAdapter();
  const push = getPushAdapter();
  const files = getFilePicker();
  const webCamAvailable =
    Platform.OS === 'web' &&
    typeof (globalThis as {navigator?: {mediaDevices?: {getUserMedia?: unknown}}}).navigator?.mediaDevices?.getUserMedia === 'function';
  const cameraAvailable = hasNativeCameraModule() || webCamAvailable;

  return {
    location: loc.isAvailable()
      ? {
          kind: 'location',
          state: 'prompt',
          title: 'Location (GPS)',
          message: `Foreground location will be requested only when verifying a punch or site visit (target ≤ ${maxGpsAccuracyMeters}m).`,
          canOpenSettings: Platform.OS !== 'web',
        }
      : {
          kind: 'location',
          state: 'unavailable',
          title: 'Location unavailable',
          message: 'Native location module is not linked in this build. Use Office QR or submit an exception if allowed by policy.',
          canOpenSettings: Platform.OS !== 'web',
          fallbackHint: 'Alternative verification or exception request may be available.',
        },
    camera: cameraAvailable
      ? {
          kind: 'camera',
          state: 'prompt',
          title: 'Front camera (Selfie)',
          message: 'Camera access is requested only when capturing a live attendance verification selfie.',
          canOpenSettings: Platform.OS !== 'web',
        }
      : {
          kind: 'camera',
          state: 'unavailable',
          title: 'Camera unavailable',
          message: 'Live camera module is not linked in this build. Use Accessibility / Camera-Unavailable fallback if policy allows.',
          canOpenSettings: Platform.OS !== 'web',
          fallbackHint: 'Use Camera Fallback with a documented reason for HR review.',
        },
    notifications: push.isAvailable()
      ? {
          kind: 'notifications',
          state: 'prompt',
          title: 'Push notifications',
          message: 'Alerts for shift reminders, approvals, missing punches, and offline sync outcomes.',
          canOpenSettings: Platform.OS !== 'web',
        }
      : {
          kind: 'notifications',
          state: 'unavailable',
          title: 'Push alerts in this build',
          message: 'Native FCM push module is not linked in this build; live updates still arrive via WebSocket & In-App Inbox.',
          canOpenSettings: false,
        },
    attachments: files.isAvailable()
      ? {
          kind: 'attachments',
          state: 'prompt',
          title: 'Evidence files',
          message: 'Attach supporting documents for attendance corrections, medical leaves, or field visits.',
          canOpenSettings: Platform.OS !== 'web',
        }
      : {
          kind: 'attachments',
          state: 'unavailable',
          title: 'File attachments',
          message: 'Native document picker is unavailable in this build. Enter a workspace attachment link or submit reason.',
          canOpenSettings: false,
        },
  };
}

export function assessGpsFixQuality(capture: LocationCapture, maxGpsAccuracyMeters = 100): GpsCaptureAssessment {
  if (capture.kind === 'denied') {
    return {
      capture,
      permissionState: 'denied',
      accuracyWarning: null,
      guidance: {
        kind: 'location',
        state: 'denied',
        title: 'Location permission denied',
        message: 'Enable Precise Location access in app settings so the server can verify your check-in or client visit.',
        canOpenSettings: Platform.OS !== 'web',
        fallbackHint: 'If unable to grant GPS, check alternative methods (QR) or submit a Location Exception.',
      },
    };
  }
  if (capture.kind === 'services_off') {
    return {
      capture,
      permissionState: 'services_off',
      accuracyWarning: null,
      guidance: {
        kind: 'location',
        state: 'services_off',
        title: 'Device GPS is disabled',
        message: 'Turn on device Location Services / GPS in system settings and try again.',
        canOpenSettings: Platform.OS !== 'web',
      },
    };
  }
  if (capture.kind === 'unavailable' || capture.kind === 'failed') {
    return {
      capture,
      permissionState: capture.kind === 'unavailable' ? 'unavailable' : 'prompt',
      accuracyWarning: capture.reason,
      guidance: {
        kind: 'location',
        state: capture.kind === 'unavailable' ? 'unavailable' : 'denied',
        title: capture.kind === 'unavailable' ? 'Location unavailable' : 'Could not acquire GPS fix',
        message: capture.reason,
        canOpenSettings: Platform.OS !== 'web',
        fallbackHint: 'Move near an open area or use an authorized alternative method.',
      },
    };
  }

  const isApprox = capture.isApproximate === true || capture.accuracyMeters > maxGpsAccuracyMeters;
  if (isApprox) {
    return {
      capture,
      permissionState: 'approximate',
      accuracyWarning: `Approximate GPS (±${Math.round(capture.accuracyMeters)}m${capture.isApproximate ? ', reduced OS accuracy' : ` > ${maxGpsAccuracyMeters}m limit`}). Enable Precise Location for strict geofences.`,
      guidance: {
        kind: 'location',
        state: 'approximate',
        title: 'Approximate location active',
        message: `Current accuracy ±${Math.round(capture.accuracyMeters)}m exceeds the ${maxGpsAccuracyMeters}m threshold. The server may reject or flag this punch.`,
        canOpenSettings: Platform.OS !== 'web',
      },
    };
  }

  return {
    capture,
    permissionState: 'granted',
    accuracyWarning: capture.isMocked ? 'Mock/simulated location signal detected by OS and flagged for security review.' : null,
    guidance: null,
  };
}

export async function captureVerifiedGpsWithGuidance(
  timeoutMs = 10_000,
  maxGpsAccuracyMeters = 100,
): Promise<GpsCaptureAssessment> {
  const adapter = getLocationAdapter();
  const cap = await adapter.captureOnce(timeoutMs);
  return assessGpsFixQuality(cap, maxGpsAccuracyMeters);
}

export async function captureSelfieWithGuidance(): Promise<{
  result: SelfieCaptureResult;
  guidance: PermissionGuidance | null;
}> {
  const res = await captureAttendanceSelfie();
  if (res.kind === 'captured') {
    return {result: res, guidance: null};
  }
  const isPermDenied =
    res.kind === 'denied' || /permission|denied|settings/i.test(res.reason);
  return {
    result: res,
    guidance: {
      kind: 'camera',
      state: isPermDenied ? 'denied' : 'unavailable',
      title: isPermDenied ? 'Camera access denied' : 'Camera unavailable',
      message: res.reason,
      canOpenSettings: Platform.OS !== 'web',
      fallbackHint: 'Use Camera / Accessibility Fallback if permitted by your attendance policy.',
    },
  };
}

export async function requestNotificationPermissionWithGuidance(): Promise<PermissionGuidance> {
  const push = getPushAdapter();
  if (!push.isAvailable()) {
    return {
      kind: 'notifications',
      state: 'unavailable',
      title: 'Push notifications unavailable',
      message: 'This build uses in-app & WebSocket updates; Firebase native messaging is not linked.',
      canOpenSettings: false,
    };
  }
  const outcome = await push.requestPermission();
  if (outcome === 'granted') {
    return {
      kind: 'notifications',
      state: 'granted',
      title: 'Push notifications enabled',
      message: 'Shift reminders, approvals, and attendance alerts are active.',
      canOpenSettings: Platform.OS !== 'web',
    };
  }
  return {
    kind: 'notifications',
    state: outcome === 'denied' ? 'denied' : 'unavailable',
    title: 'Notifications disabled',
    message: 'Enable notifications in App Settings to receive shift reminders and approval updates.',
    canOpenSettings: Platform.OS !== 'web',
  };
}

export async function openAppPermissionSettings(): Promise<boolean> {
  return getLocationAdapter().openSettings();
}

export async function refreshLocationPermissionState(current: PermissionState): Promise<PermissionState> {
  const live = await checkNativeLocationPermissionStatus();
  if (live == null) {
    return current;
  }
  if (live === 'services_off') return 'services_off';
  if (live === 'granted') return 'granted';
  if (live === 'approximate') return 'approximate';
  if (live === 'denied') return 'denied';
  if (live === 'not_granted') {
    return current === 'denied' || current === 'services_off' || current === 'granted' || current === 'approximate'
      ? 'denied'
      : 'prompt';
  }
  return 'prompt';
}

export async function refreshCameraPermissionState(current: PermissionState): Promise<PermissionState> {
  const live = await getFrontCameraPermissionStatus();
  if (live == null) {
    return current;
  }
  if (live === 'granted') return 'granted';
  if (live === 'denied') return 'denied';
  if (live === 'unavailable') return 'unavailable';
  return current === 'denied' ? 'denied' : 'prompt';
}
