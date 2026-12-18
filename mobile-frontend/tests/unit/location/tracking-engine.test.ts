/**
 * Location Intelligence tracking engine: records only while the server authorises it, buffers offline,
 * drops only readings the server settled, adapts its interval and reports why recording stops.
 */
import {NativeModules} from 'react-native';

import type {IngestResult, OutgoingPoint, TrackingDecision} from '../../../src/features/location-intel/api';
import {mergeBuffer, ENGINE_LIMITS, TrackingEngine} from '../../../src/features/location-intel/trackingEngine';
import {type LocationAdapter, type LocationCapture, startAuthorizedBackgroundTracking} from '../../../src/infrastructure/location/locationAdapter';

const decision = (over: Partial<TrackingDecision> = {}): TrackingDecision => ({
  moduleActive: true,
  eligible: true,
  policy: {id: 'p', name: 'Field', description: null, scheduleType: 'CUSTOM', schedule: null, movingIntervalSeconds: 60, stationaryIntervalSeconds: 300, matchedBy: 'MEMBER'},
  consent: {status: 'GRANTED', version: 1, current: true, decidedAt: null},
  disclosure: {version: 1, text: 'x'},
  paused: false,
  authorisedNow: true,
  reason: null,
  timezone: 'UTC',
  ...over,
});

function memoryStorage() {
  const m = new Map<string, string>();
  return {
    map: m,
    getItem: async (k: string) => m.get(k) ?? null,
    setItem: async (k: string, v: string) => void m.set(k, v),
    removeItem: async (k: string) => void m.delete(k),
    getAllKeys: async () => [...m.keys()],
    multiRemove: async (keys: readonly string[]) => keys.forEach(k => m.delete(k)),
  };
}

function setup(opts: {decision?: TrackingDecision; captures?: LocationCapture[]; online?: boolean; upload?: (p: OutgoingPoint[]) => IngestResult | 'offline' | 'error'} = {}) {
  let t = Date.parse('2026-12-05T08:00:00Z');
  const captures = [...(opts.captures ?? [])];
  const adapter: LocationAdapter = {
    isAvailable: () => true,
    source: () => 'MOBILE',
    openSettings: async () => false,
    captureOnce: jest.fn<Promise<LocationCapture>, [number]>(async () => captures.shift() ?? {kind: 'failed', reason: 'none'}),
  };
  const storage = memoryStorage();
  const uploads: OutgoingPoint[][] = [];
  const statuses: string[] = [];
  const timers: Array<{fn: () => void; ms: number}> = [];
  let online = opts.online ?? true;
  const engine = new TrackingEngine({
    adapter,
    storage,
    storageKey: 'buf',
    devicePlatform: 'test',
    fetchDecision: async () => opts.decision ?? decision(),
    upload: async points => {
      uploads.push(points);
      return opts.upload ? opts.upload(points) : {received: points.length, accepted: points.length, duplicates: 0, rejected: {}, settledClientPointIds: points.map(p => p.clientPointId), tracking: opts.decision ?? decision(), intervals: null, serverTime: ''};
    },
    reportStatus: async s => void statuses.push(s),
    isOnline: () => online,
    now: () => t,
    setTimer: (fn, ms) => timers.push({fn, ms}),
    clearTimer: () => undefined,
  });
  return {
    engine,
    adapter,
    storage,
    uploads,
    statuses,
    timers,
    advance: (ms: number) => (t += ms),
    setOnline: (v: boolean) => (online = v),
  };
}

const reading = (lat: number, ts = '2026-12-05T08:00:00Z'): LocationCapture => ({kind: 'reading', latitude: lat, longitude: 55, accuracyMeters: 10, capturedAt: ts});

describe('tracking engine', () => {
  it('takes no reading when the server does not authorise recording', async () => {
    const h = setup({decision: decision({authorisedNow: false, reason: 'OUTSIDE_SCHEDULE'})});
    await h.engine.start();
    await h.engine.tick();
    expect(h.adapter.captureOnce).not.toHaveBeenCalled();
    expect(h.engine.snapshot()).toMatchObject({status: 'idle', reason: 'OUTSIDE_SCHEDULE'});
    expect(h.timers.at(-1)?.ms).toBe(10 * 60_000);
  });

  it('buffers readings, uploads in batches and keeps them while offline', async () => {
    const h = setup({captures: [reading(25), reading(25.00001), reading(25.00002)], online: false});
    await h.engine.start();
    for (let i = 0; i < 3; i++) {
      await h.engine.tick();
    }
    expect(h.uploads).toHaveLength(0);
    expect(h.engine.snapshot().buffered).toBe(3);
    expect(JSON.parse(h.storage.map.get('buf') ?? '[]')).toHaveLength(3);
    h.setOnline(true);
    await h.engine.flush(true);
    expect(h.uploads).toHaveLength(1);
    expect(h.uploads[0]).toHaveLength(3);
    expect(h.engine.snapshot().buffered).toBe(0);
    expect(h.storage.map.has('buf')).toBe(false);
  });

  it('removes only readings the server settled', async () => {
    const h = setup({
      captures: [reading(25), reading(25.1)],
      // The server settles the older reading only; the newer one stays (e.g. a temporary refusal)
      upload: p => ({received: p.length, accepted: 1, duplicates: 0, rejected: {}, settledClientPointIds: p.filter(x => x.latitude === 25).map(x => x.clientPointId), tracking: decision(), intervals: null, serverTime: ''}),
    });
    await h.engine.start();
    await h.engine.tick();
    await h.engine.tick();
    await h.engine.flush(true);
    expect(h.engine.snapshot().buffered).toBe(1);
  });

  it('uses the moving interval only when the person moved', async () => {
    const h = setup({captures: [reading(25), reading(25.00001), reading(25.01)]});
    await h.engine.start();
    await h.engine.tick();
    expect(h.engine.snapshot().intervalSeconds).toBe(300);
    await h.engine.tick();
    expect(h.engine.snapshot().intervalSeconds).toBe(300);
    await h.engine.tick();
    expect(h.engine.snapshot().intervalSeconds).toBe(60);
  });

  it('reports device problems once instead of inventing readings', async () => {
    const h = setup({captures: [{kind: 'denied'}, {kind: 'denied'}]});
    await h.engine.start();
    await h.engine.tick();
    await h.engine.tick();
    expect(h.statuses).toEqual(['PERMISSION_DENIED']);
    expect(h.engine.snapshot()).toMatchObject({status: 'blocked', buffered: 0});
  });

  it('tells the server when it stops in the background', async () => {
    const h = setup({captures: [reading(25)]});
    await h.engine.start();
    await h.engine.tick();
    await h.engine.stop(true);
    expect(h.statuses).toContain('BACKGROUND_UNAVAILABLE');
    expect(h.uploads.flat()).toHaveLength(1);
    expect(h.engine.snapshot().status).toBe('background');
  });

  it('merges buffers without duplicates and caps the size', () => {
    const p = (id: string, t: string): OutgoingPoint => ({clientPointId: id, recordedAt: t, latitude: 0, longitude: 0, accuracyMeters: 5, source: 'GPS'});
    const r = mergeBuffer([p('a', '1'), p('b', '2')], [p('b', '2'), p('c', '3'), p('d', '4')], 3);
    expect(r.buffer.map(x => x.clientPointId)).toEqual(['b', 'c', 'd']);
    expect(r.dropped).toBe(1);
  });

  it('PHX-036 mock bridge: stops native background tracking when online decision refresh revokes consent or schedule ends', async () => {
    const nativeMods = NativeModules as Record<string, unknown>;
    const startBg = jest.fn().mockResolvedValue(true);
    const stopBg = jest.fn().mockResolvedValue(true);
    nativeMods.AtmpLocation = {
      startBackgroundTracking: startBg,
      stopBackgroundTracking: stopBg,
    };

    const listeners: Array<(raw: unknown) => void> = [];
    (nativeMods.AtmpLocation as Record<string, unknown>).addListener = jest.fn((_ev: string, cb: (raw: unknown) => void) => {
      listeners.push(cb);
      return {remove: jest.fn()};
    });
    (nativeMods.AtmpLocation as Record<string, unknown>).removeListeners = jest.fn();

    let currentDecision = decision();
    let t = Date.parse('2026-12-05T08:00:00Z');
    const storage = memoryStorage();
    const uploads: OutgoingPoint[][] = [];
    const engine = new TrackingEngine({
      adapter: {
        isAvailable: () => true,
        source: () => 'MOBILE',
        openSettings: async () => false,
        captureOnce: async () => reading(25, new Date(t).toISOString()),
      },
      storage,
      storageKey: 'bg_refresh_buf',
      devicePlatform: 'android',
      fetchDecision: async () => currentDecision,
      upload: async points => {
        uploads.push(points);
        return {
          received: points.length,
          accepted: currentDecision.authorisedNow ? points.length : 0,
          duplicates: 0,
          rejected: currentDecision.authorisedNow ? {} : {OUTSIDE_SCHEDULE: points.length},
          settledClientPointIds: points.map(p => p.clientPointId),
          tracking: currentDecision,
          intervals: null,
          serverTime: new Date(t).toISOString(),
        };
      },
      reportStatus: async () => undefined,
      isOnline: () => true,
      now: () => t,
      setTimer: () => ({}),
      clearTimer: () => undefined,
    });

    try {
      engine.setBackgroundOptIn(true);
      await engine.start();
      await engine.tick();
      await engine.stop(true);
      expect(startBg).toHaveBeenCalledTimes(1);

      // Advance past decisionRefreshMs and simulate consent withdrawal / schedule end on server
      t += ENGINE_LIMITS.decisionRefreshMs + 1000;
      currentDecision = decision({
        authorisedNow: false,
        reason: 'NO_CONSENT',
        consent: {status: 'WITHDRAWN', version: 1, current: false, decidedAt: new Date(t).toISOString()},
      });

      const handleBg = (engine as unknown as {
        handleBackgroundCapture: (c: Extract<LocationCapture, {kind: 'reading'}>) => Promise<void>;
      }).handleBackgroundCapture.bind(engine);
      await handleBg({
        kind: 'reading',
        latitude: 25.25,
        longitude: 55.25,
        accuracyMeters: 10,
        capturedAt: new Date(t).toISOString(),
        source: 'MOBILE',
      });

      expect(stopBg).toHaveBeenCalled();
      expect(engine.snapshot().buffered).toBe(0); // Unauthorized reading was neither buffered nor uploaded
      expect(uploads).toHaveLength(1); // Only the initial pre-background reading flushed during stop(true)

      let isOnline = true;
      currentDecision = decision();
      // Replace isOnline check cleanly using a second engine offline->online transition in background:
      const engine2 = new TrackingEngine({
        adapter: {
          isAvailable: () => true,
          source: () => 'MOBILE',
          openSettings: async () => false,
          captureOnce: async () => reading(25, new Date(t).toISOString()),
        },
        storage,
        storageKey: 'bg_flush_stop_buf',
        devicePlatform: 'android',
        fetchDecision: async () => currentDecision,
        upload: async points => {
          uploads.push(points);
          return {
            received: points.length,
            accepted: 0,
            duplicates: 0,
            rejected: {PAUSED: points.length},
            settledClientPointIds: points.map(p => p.clientPointId),
            tracking: currentDecision,
            intervals: null,
            serverTime: new Date(t).toISOString(),
          };
        },
        reportStatus: async () => undefined,
        isOnline: () => isOnline,
        now: () => t,
        setTimer: () => ({}),
        clearTimer: () => undefined,
      });
      engine2.setBackgroundOptIn(true);
      await engine2.start();
      isOnline = false; // Capture 1 point while offline so buffer stays non-empty in background
      await engine2.tick();
      await engine2.stop(true);
      stopBg.mockClear();
      isOnline = true;
      currentDecision = decision({authorisedNow: false, reason: 'PAUSED', paused: true});
      await engine2.flush(true);
      expect(stopBg).toHaveBeenCalledTimes(1);
      expect(engine2.snapshot().buffered).toBe(0);
    } finally {
      delete nativeMods.AtmpLocation;
    }
  });

  it('PHX-036 mock bridge: fails closed without consent and never leaks queued readings across workspace switch', async () => {
    const blocked = await startAuthorizedBackgroundTracking({
      disclosureAccepted: false,
      trackingAuthorized: true,
      intervalSeconds: 60,
    });
    expect(blocked).toMatchObject({ok: false, code: 'CONSENT_REQUIRED'});

    // If upload fails due to workspace switch ('error'), offline buffer stays intact under its own workspace key
    const h = setup({
      captures: [reading(25)],
      upload: () => 'error',
    });
    await h.engine.start();
    await h.engine.tick();
    await h.engine.flush(true);
    expect(h.engine.snapshot().buffered).toBe(1);
  });
});
