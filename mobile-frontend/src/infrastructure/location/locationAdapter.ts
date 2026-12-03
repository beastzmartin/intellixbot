/**
 * Device location for on-site task verification (repo unit 11).
 *
 * No geolocation library is approved (DEC-136, PROPOSED). The adapter looks for
 * `NativeModules.AtmpLocation` with `requestPermission()` and
 * `getCurrentPosition()` and fails closed otherwise. It is called only after
 * the person taps Verify and has read why location is needed. A single reading
 * is taken; nothing is stored on the device and nothing runs in the background.
 */

import {NativeModules} from 'react-native';

export type LocationCapture =
  | {kind: 'reading'; latitude: number; longitude: number; accuracyMeters: number; capturedAt: string}
  | {kind: 'denied'}
  | {kind: 'unavailable'; reason: string}
  | {kind: 'failed'; reason: string};

export interface LocationAdapter {
  isAvailable(): boolean;
  /** Asks for permission (if needed) and takes one reading. Never throws. */
  captureOnce(timeoutMs: number): Promise<LocationCapture>;
}

interface NativeShape {
  requestPermission?: () => Promise<unknown>;
  getCurrentPosition?: (options: {timeoutMs: number; highAccuracy: boolean}) => Promise<unknown>;
}

function native(): NativeShape | null {
  const mod = (NativeModules as Record<string, unknown>).AtmpLocation;
  return typeof mod === 'object' && mod !== null ? (mod as NativeShape) : null;
}

/** Accepts only a well-formed native reading. */
export function normaliseReading(raw: unknown, now: Date = new Date()): LocationCapture {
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
  return {kind: 'reading', latitude: lat, longitude: lon, accuracyMeters: acc, capturedAt: (Number.isNaN(ts.getTime()) ? now : ts).toISOString()};
}

const nativeAdapter: LocationAdapter = {
  isAvailable: () => typeof native()?.getCurrentPosition === 'function',
  async captureOnce(timeoutMs: number): Promise<LocationCapture> {
    const mod = native();
    if (typeof mod?.getCurrentPosition !== 'function') {
      return {kind: 'unavailable', reason: 'Device location is not available in this app build.'};
    }
    try {
      if (typeof mod.requestPermission === 'function') {
        const p = await mod.requestPermission();
        if (p !== 'granted' && p !== true) {
          return {kind: 'denied'};
        }
      }
      return normaliseReading(await mod.getCurrentPosition({timeoutMs, highAccuracy: true}));
    } catch (e) {
      const msg = e instanceof Error ? e.message : '';
      return /denied|permission/i.test(msg) ? {kind: 'denied'} : {kind: 'failed', reason: 'The device could not get a location fix in time.'};
    }
  },
};

let active: LocationAdapter = nativeAdapter;

export function getLocationAdapter(): LocationAdapter {
  return active;
}

/** Test seam and the hook for an approved module. */
export function setLocationAdapter(adapter: LocationAdapter | null): void {
  active = adapter ?? nativeAdapter;
}

/** The verify request for a capture. Exact coordinates go only to the server, never to logs or storage. */
export function verifyBodyFor(c: LocationCapture): {
  latitude?: number;
  longitude?: number;
  accuracyMeters?: number;
  capturedAt?: string;
  deviceSource: 'MOBILE';
  permissionDenied?: boolean;
  failureReason?: string;
} {
  switch (c.kind) {
    case 'reading':
      return {latitude: c.latitude, longitude: c.longitude, accuracyMeters: c.accuracyMeters, capturedAt: c.capturedAt, deviceSource: 'MOBILE'};
    case 'denied':
      return {deviceSource: 'MOBILE', permissionDenied: true};
    case 'unavailable':
    case 'failed':
      return {deviceSource: 'MOBILE', failureReason: c.reason.slice(0, 500)};
  }
}
