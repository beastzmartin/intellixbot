/**
 * Device location for location-aware tasks (repo unit 11, extended for
 * check-in / checkpoints / check-out).
 *
 * Sources, in order:
 *  1. `NativeModules.AtmpLocation` (`requestPermission()`, `getCurrentPosition()`,
 *     optional `openSettings()`), the PROPOSED in-repo native module (DEC-136,
 *     spec in ios/NATIVE_CONFIG.md and android/NATIVE_CONFIG.md). Readings are
 *     sent as `deviceSource: 'MOBILE'`.
 *  2. In the web preview only, the browser Geolocation API. Those readings are
 *     sent as `deviceSource: 'BROWSER'`, so the server never mistakes them for
 *     phone GPS and refuses them on tasks that require the mobile app.
 * Otherwise the adapter fails closed. It never substitutes an approximate
 * (IP-based or cached) location, reads only after the person taps a button,
 * takes a single reading, and runs nothing in the background.
 */

import {Linking, NativeModules, Platform} from 'react-native';

import {subscribeNativeEvent} from '../native/turboModule';

export type DeviceSource = 'MOBILE' | 'BROWSER';

export type LocationCapture =
  | {kind: 'reading'; latitude: number; longitude: number; accuracyMeters: number; capturedAt: string; source?: DeviceSource; isMocked?: boolean; isApproximate?: boolean}
  | {kind: 'denied'; source?: DeviceSource}
  | {kind: 'services_off'; source?: DeviceSource}
  | {kind: 'unavailable'; reason: string; source?: DeviceSource}
  | {kind: 'failed'; reason: string; source?: DeviceSource};

export interface LocationAdapter {
  isAvailable(): boolean;
  /** Which source readings come from (for the disclosure text). */
  source(): DeviceSource;
  /** Asks for permission (if needed) and takes one reading. Never throws. */
  captureOnce(timeoutMs: number): Promise<LocationCapture>;
  /** Opens the system settings for this app, when the platform allows it. */
  openSettings(): Promise<boolean>;
}

interface NativeShape {
  checkPermissionStatus?: () => Promise<unknown>;
  requestPermission?: () => Promise<unknown>;
  getCurrentPosition?: (options: {timeoutMs: number; highAccuracy: boolean; maximumAgeMs: number}) => Promise<unknown>;
  openSettings?: () => Promise<unknown>;
}

export type NativeLocationPermissionStatus = 'granted' | 'approximate' | 'services_off' | 'denied' | 'prompt' | 'not_granted';

export async function checkNativeLocationPermissionStatus(): Promise<NativeLocationPermissionStatus | null> {
  const mod = native();
  if (typeof mod?.checkPermissionStatus !== 'function') {
    return null;
  }
  try {
    const raw = String(await mod.checkPermissionStatus()).toLowerCase();
    if (
      raw === 'granted' ||
      raw === 'approximate' ||
      raw === 'services_off' ||
      raw === 'denied' ||
      raw === 'prompt' ||
      raw === 'not_granted'
    ) {
      return raw;
    }
    return null;
  } catch {
    return null;
  }
}

function native(): NativeShape | null {
  const mod = (NativeModules as Record<string, unknown>).AtmpLocation;
  return typeof mod === 'object' && mod !== null ? (mod as NativeShape) : null;
}

/**
 * Accepts only a well-formed reading. `mocked` / `isFromMockProvider` (Android)
 * and `isSimulatedBySoftware` (iOS 15+) are passed on as a risk signal.
 */
export function normaliseReading(raw: unknown, now: Date = new Date(), source: DeviceSource = 'MOBILE'): LocationCapture {
  if (typeof raw !== 'object' || raw === null) {
    return {kind: 'failed', reason: 'The device returned no location.'};
  }
  const r = raw as Record<string, unknown>;
  const lat = typeof r.latitude === 'number' ? r.latitude : NaN;
  const lon = typeof r.longitude === 'number' ? r.longitude : NaN;
  const acc = typeof r.accuracy === 'number' ? r.accuracy : typeof r.accuracyMeters === 'number' ? r.accuracyMeters : NaN;
  if (!(lat >= -90 && lat <= 90) || !(lon >= -180 && lon <= 180) || !(acc >= 0)) {
    return {kind: 'failed', reason: 'The device returned an invalid location.'};
  }
  const ts = typeof r.timestamp === 'number' ? new Date(r.timestamp) : now;
  const mocked = r.mocked === true || r.isFromMockProvider === true || r.isSimulatedBySoftware === true;
  const isApprox = r.isApproximate === true;
  const reading: LocationCapture = {
    kind: 'reading',
    latitude: lat,
    longitude: lon,
    accuracyMeters: acc,
    capturedAt: (Number.isNaN(ts.getTime()) ? now : ts).toISOString(),
  };
  if (source !== 'MOBILE') {reading.source = source;}
  if (mocked) {reading.isMocked = true;}
  if (isApprox) {reading.isApproximate = true;}
  return reading;
}

async function openAppSettings(): Promise<boolean> {
  const mod = native();
  try {
    if (typeof mod?.openSettings === 'function') {
      await mod.openSettings();
      return true;
    }
    if (Platform.OS !== 'web') {
      await Linking.openSettings();
      return true;
    }
  } catch {
    // fall through
  }
  return false;
}

const nativeAdapter: LocationAdapter = {
  isAvailable: () => typeof native()?.getCurrentPosition === 'function',
  source: () => 'MOBILE',
  openSettings: openAppSettings,
  async captureOnce(timeoutMs: number): Promise<LocationCapture> {
    const mod = native();
    if (typeof mod?.getCurrentPosition !== 'function') {
      return {kind: 'unavailable', reason: 'Device location is not available in this app build.'};
    }
    try {
      let grantedApproximate = false;
      if (typeof mod.requestPermission === 'function') {
        const p = await mod.requestPermission();
        if (p === 'services_off') {
          return {kind: 'services_off'};
        }
        if (p === 'approximate') {
          grantedApproximate = true;
        } else if (p !== 'granted' && p !== true) {
          return {kind: 'denied'};
        }
      }
      // maximumAgeMs 0: never accept a cached fix.
      const parsed = normaliseReading(await mod.getCurrentPosition({timeoutMs, highAccuracy: true, maximumAgeMs: 0}));
      if (parsed.kind === 'reading' && grantedApproximate && !parsed.isApproximate) {
        return {...parsed, isApproximate: true};
      }
      return parsed;
    } catch (e) {
      const code =
        typeof e === 'object' && e !== null && typeof (e as {code?: unknown}).code === 'string'
          ? String((e as {code?: unknown}).code)
          : '';
      const msg = e instanceof Error ? e.message : '';
      if (code === 'PERMISSION_DENIED' || code === 'PERMISSION_DENIED_PERMANENT' || /denied|permission/i.test(msg)) {
        return {kind: 'denied'};
      }
      if (code === 'SERVICE_DISABLED' || /disabled|services|provider/i.test(msg)) {
        return {kind: 'services_off'};
      }
      if (code === 'UNSUPPORTED_DEVICE') {
        return {kind: 'unavailable', reason: msg || 'Location hardware is unavailable on this device.'};
      }
      return {kind: 'failed', reason: msg || 'The device could not get a location fix in time.'};
    }
  },
};

interface BrowserGeo {
  getCurrentPosition: (
    ok: (p: {coords: {latitude: number; longitude: number; accuracy: number}; timestamp: number}) => void,
    err: (e: {code: number}) => void,
    opts: {enableHighAccuracy: boolean; timeout: number; maximumAge: number},
  ) => void;
}

function browserGeo(): BrowserGeo | null {
  if (Platform.OS !== 'web') {return null;}
  const nav = (globalThis as {navigator?: {geolocation?: BrowserGeo}}).navigator;
  return nav?.geolocation ?? null;
}

const browserAdapter: LocationAdapter = {
  isAvailable: () => browserGeo() != null && (globalThis as {isSecureContext?: boolean}).isSecureContext !== false,
  source: () => 'BROWSER',
  openSettings: async () => false,
  captureOnce(timeoutMs: number): Promise<LocationCapture> {
    const geo = browserGeo();
    if (geo == null || (globalThis as {isSecureContext?: boolean}).isSecureContext === false) {
      return Promise.resolve({kind: 'unavailable', reason: 'This browser cannot share its location here (a secure https page is needed).', source: 'BROWSER'});
    }
    return new Promise(resolve => {
      geo.getCurrentPosition(
        p => resolve(normaliseReading({latitude: p.coords.latitude, longitude: p.coords.longitude, accuracy: p.coords.accuracy, timestamp: p.timestamp}, new Date(), 'BROWSER')),
        e => {
          // GeolocationPositionError: 1 denied, 2 unavailable, 3 timeout
          if (e.code === 1) {resolve({kind: 'denied', source: 'BROWSER'});}
          else if (e.code === 2) {resolve({kind: 'services_off', source: 'BROWSER'});}
          else {resolve({kind: 'failed', reason: 'The browser could not get a location fix in time.', source: 'BROWSER'});}
        },
        {enableHighAccuracy: true, timeout: timeoutMs, maximumAge: 0},
      );
    });
  },
};

let override: LocationAdapter | null = null;

export function getLocationAdapter(): LocationAdapter {
  if (override != null) {return override;}
  if (nativeAdapter.isAvailable()) {return nativeAdapter;}
  if (browserAdapter.isAvailable()) {return browserAdapter;}
  return nativeAdapter;
}

/** Test seam and the hook for an approved module. */
export function setLocationAdapter(adapter: LocationAdapter | null): void {
  override = adapter;
}

export function newClientEventId(): string {
  const c = (globalThis as {crypto?: {randomUUID?: () => string}}).crypto;
  const rnd = typeof c?.randomUUID === 'function' ? c.randomUUID() : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`;
  return `mob_${rnd.replace(/[^A-Za-z0-9_-]/g, '')}`.slice(0, 80);
}

/** The request body for a capture. Exact coordinates go only to the server, never to logs. */
export function verifyBodyFor(c: LocationCapture): {
  latitude?: number;
  longitude?: number;
  accuracyMeters?: number;
  capturedAt?: string;
  deviceSource: DeviceSource;
  permissionDenied?: boolean;
  failureReason?: string;
  isMocked?: boolean;
} {
  const deviceSource = c.source ?? 'MOBILE';
  switch (c.kind) {
    case 'reading':
      return {
        latitude: c.latitude,
        longitude: c.longitude,
        accuracyMeters: c.accuracyMeters,
        capturedAt: c.capturedAt,
        deviceSource,
        ...(c.isMocked === true ? {isMocked: true} : {}),
      };
    case 'denied':
      return {deviceSource, permissionDenied: true};
    case 'services_off':
      return {deviceSource, failureReason: 'Location services are turned off on the device.'};
    case 'unavailable':
    case 'failed':
      return {deviceSource, failureReason: c.reason.slice(0, 500)};
  }
}

export interface BackgroundTrackingOptions {
  /** Must be explicitly true from server-confirmed employee consent. */
  readonly disclosureAccepted: boolean;
  /** Must be explicitly true from server policy decision (`authorisedNow`). */
  readonly trackingAuthorized: boolean;
  readonly intervalSeconds: number;
}

export type BackgroundTrackingResult =
  | {readonly ok: true}
  | {readonly ok: false; readonly reason: string; readonly code: string};

interface NativeBackgroundLocationModule {
  requestBackgroundPermission?: () => Promise<string>;
  startBackgroundTracking?: (opts: BackgroundTrackingOptions) => Promise<boolean>;
  stopBackgroundTracking?: () => Promise<boolean>;
}

function nativeBackground(): NativeBackgroundLocationModule | null {
  if (Platform.OS === 'web') {
    return null;
  }
  const mod = (NativeModules as Record<string, unknown>).AtmpLocation;
  return typeof mod === 'object' && mod !== null ? (mod as NativeBackgroundLocationModule) : null;
}

export async function requestBackgroundLocationPermission(): Promise<'granted' | 'denied' | 'unavailable'> {
  const mod = nativeBackground();
  if (typeof mod?.requestBackgroundPermission !== 'function') {
    return 'unavailable';
  }
  try {
    const res = await mod.requestBackgroundPermission();
    return res === 'granted' ? 'granted' : 'denied';
  } catch {
    return 'denied';
  }
}

/**
 * Starts native background tracking strictly when workspace policy authorizes it AND
 * the employee has accepted the disclosure. Fails closed otherwise.
 */
export async function startAuthorizedBackgroundTracking(
  options: BackgroundTrackingOptions,
): Promise<BackgroundTrackingResult> {
  if (!options.disclosureAccepted || !options.trackingAuthorized) {
    return {
      ok: false,
      code: 'CONSENT_REQUIRED',
      reason: 'Background tracking requires accepted workspace disclosure and active authorization.',
    };
  }
  const mod = nativeBackground();
  if (typeof mod?.startBackgroundTracking !== 'function') {
    return {
      ok: false,
      code: 'UNSUPPORTED_DEVICE',
      reason: 'Native background location service is unavailable in this build.',
    };
  }
  try {
    await mod.startBackgroundTracking(options);
    return {ok: true};
  } catch (err: unknown) {
    const code =
      typeof err === 'object' && err !== null && typeof (err as {code?: unknown}).code === 'string'
        ? String((err as {code?: unknown}).code)
        : 'PERMISSION_DENIED';
    return {
      ok: false,
      code,
      reason: err instanceof Error ? err.message : 'Unable to start background location tracking.',
    };
  }
}

export async function stopAuthorizedBackgroundTracking(): Promise<void> {
  const mod = nativeBackground();
  if (typeof mod?.stopBackgroundTracking === 'function') {
    await mod.stopBackgroundTracking().catch(() => undefined);
  }
}

export function subscribeBackgroundLocationUpdates(
  listener: (capture: Extract<LocationCapture, {kind: 'reading'}>) => void,
): () => void {
  const mod = nativeBackground();
  if (mod == null) {
    return () => undefined;
  }
  return subscribeNativeEvent(mod, 'AtmpLocationUpdate', raw => {
    const cap = normaliseReading(raw, new Date(), 'MOBILE');
    if (cap.kind === 'reading') {
      listener(cap);
    }
  });
}
