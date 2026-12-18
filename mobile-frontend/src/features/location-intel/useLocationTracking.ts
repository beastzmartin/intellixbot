/**
 * Runs the tracking engine for the confirmed scope while the app is in the foreground.
 * One engine per account + workspace; switching workspace or signing out stops it (the sign-out wipe
 * also clears its buffer, see cacheStore ACCOUNT_DATA_PREFIXES.locationBuffer).
 */

import {addEventListener as addNetListener} from '@react-native-community/netinfo';
import {useEffect, useSyncExternalStore} from 'react';
import {AppState, Platform} from 'react-native';

import {useCapability} from '../../access/usePermission';
import {
  getLocationAdapter,
  requestBackgroundLocationPermission,
  stopAuthorizedBackgroundTracking,
} from '../../infrastructure/location/locationAdapter';
import {ACCOUNT_DATA_PREFIXES} from '../../infrastructure/offline/cacheStore';
import {isNetStateOnline} from '../../infrastructure/offline/connectivityState';
import {getPersistentStorage} from '../../infrastructure/offline/storageAdapter';
import type {ConfirmedScope} from '../workspaces/types';

import {fetchMe, reportDeviceStatus, uploadPoints} from './api';
import {TrackingEngine, type EngineSnapshot} from './trackingEngine';

let online = true;
addNetListener(state => {
  online = isNetStateOnline(state);
});

let current: {key: string; engine: TrackingEngine} | null = null;

export function engineFor(scope: ConfirmedScope): TrackingEngine {
  const key = `${scope.accountId}/${scope.workspaceId}`;
  if (current?.key === key) {return current.engine;}
  void current?.engine.stop();
  const platform = Platform.OS === 'web' ? 'web-preview' : Platform.OS;
  const engine = new TrackingEngine({
    adapter: getLocationAdapter(),
    storage: getPersistentStorage(),
    storageKey: `${ACCOUNT_DATA_PREFIXES.locationBuffer}${key}`,
    devicePlatform: platform,
    isOnline: () => online,
    fetchDecision: async () => {
      const r = await fetchMe(scope);
      return r && r.ok ? r.data.tracking : null;
    },
    upload: async points => {
      if (!online) {return 'offline';}
      const {result, stillCurrent} = await uploadPoints(scope, points, platform);
      if (!stillCurrent) {return 'error';}
      if (result.ok) {return result.data;}
      return result.status === 0 ? 'offline' : 'error';
    },
    reportStatus: async status => {
      await reportDeviceStatus(scope, status, platform);
    },
  });
  current = {key, engine};
  return engine;
}

const STOPPED: EngineSnapshot = {
  status: 'stopped',
  reason: null,
  buffered: 0,
  droppedOverflow: 0,
  lastReadingAt: null,
  lastUploadAt: null,
  lastError: null,
  intervalSeconds: null,
};

/** Mount once inside the tenant shell. Starts in the foreground, stops in the background. */
export function useLocationTrackingHost(scope: ConfirmedScope): void {
  const allowed = useCapability('locationIntel.self', scope) === 'allowed';
  useEffect(() => {
    if (!allowed) {return;}
    const engine = engineFor(scope);
    if (AppState.currentState === 'active' || Platform.OS === 'web') {void engine.start();}
    const sub = AppState.addEventListener('change', state => {
      if (state === 'active') {void engine.start();}
      else if (state === 'background') {void engine.stop(true);}
    });
    return () => {
      sub.remove();
      void engine.stop();
    };
  }, [allowed, scope]);
}

/** The engine's state for screens (status, buffered readings, last upload). */
export function useTrackingSnapshot(scope: ConfirmedScope): EngineSnapshot {
  const engine = engineFor(scope);
  return useSyncExternalStore(
    cb => engine.subscribe(() => cb()),
    () => engine.snapshot(),
    () => STOPPED,
  );
}

/** Explicitly requests OS "Always" background location permission and enables background tracking on the engine. */
export async function requestAndEnableBackgroundTracking(
  scope: ConfirmedScope,
): Promise<'enabled' | 'denied' | 'unavailable'> {
  const outcome = await requestBackgroundLocationPermission();
  if (outcome !== 'granted') {
    engineFor(scope).setBackgroundOptIn(false);
    return outcome === 'unavailable' ? 'unavailable' : 'denied';
  }
  engineFor(scope).setBackgroundOptIn(true);
  return 'enabled';
}

export async function disableBackgroundTracking(scope: ConfirmedScope): Promise<void> {
  engineFor(scope).setBackgroundOptIn(false);
  await stopAuthorizedBackgroundTracking();
}
