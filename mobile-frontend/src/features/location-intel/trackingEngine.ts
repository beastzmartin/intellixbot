/**
 * Location tracking engine (foreground).
 *
 * - Records only while the server says recording is authorised (policy, consent, schedule, not paused).
 *   Outside that it takes no readings and only re-checks the server now and then.
 * - Each reading goes into a persistent buffer first (survives restarts and offline periods), then is
 *   uploaded in batches. Every reading carries a client id, so a retried upload is never stored twice;
 *   the buffer drops only the ids the server reports as settled.
 * - Battery: the next reading is scheduled at the policy's moving interval only while the person moves,
 *   otherwise at the (longer) stationary interval; uploads are batched rather than sent per reading.
 * - Never invents a reading: a failed fix is reported as a device status, not filled in.
 *
 * Background recording needs the PROPOSED native module (`AtmpLocation`, not approved). Until then the
 * engine stops when the app leaves the foreground and tells the server `BACKGROUND_UNAVAILABLE`, so
 * managers see why data stops instead of a silent gap.
 */

import type {LocationAdapter, LocationCapture} from '../../infrastructure/location/locationAdapter';
import {
  newClientEventId,
  startAuthorizedBackgroundTracking,
  stopAuthorizedBackgroundTracking,
  subscribeBackgroundLocationUpdates,
} from '../../infrastructure/location/locationAdapter';
import type {PersistentStorageAdapter} from '../../infrastructure/offline/storageAdapter';

import type {IngestResult, OutgoingPoint, TrackingDecision} from './api';

export const ENGINE_LIMITS = {
  /** Readings kept on the device while offline; the oldest are dropped beyond this and counted */
  bufferMax: 5000,
  uploadBatch: 200,
  /** Upload when this many readings are waiting, or when the oldest has waited this long */
  flushEvery: 10,
  flushAfterMs: 5 * 60_000,
  /** Re-check the server this often while recording is not authorised */
  idleRecheckMs: 10 * 60_000,
  /** Re-check the server this often while recording (schedule end, pause from the web, etc.) */
  decisionRefreshMs: 5 * 60_000,
  captureTimeoutMs: 20_000,
  movingDistanceMeters: 50,
  movingSpeedMps: 1,
} as const;

export type EngineStatus = 'stopped' | 'idle' | 'recording' | 'blocked' | 'background';

export interface EngineSnapshot {
  status: EngineStatus;
  /** Why it is idle or blocked (server reason or device problem) */
  reason: string | null;
  buffered: number;
  droppedOverflow: number;
  lastReadingAt: string | null;
  lastUploadAt: string | null;
  lastError: string | null;
  intervalSeconds: number | null;
}

export interface EngineDeps {
  adapter: LocationAdapter;
  storage: PersistentStorageAdapter;
  storageKey: string;
  devicePlatform: string;
  fetchDecision(): Promise<TrackingDecision | null>;
  upload(points: OutgoingPoint[]): Promise<IngestResult | 'offline' | 'error'>;
  reportStatus(status: string): Promise<void>;
  isOnline(): boolean;
  now?: () => number;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (t: unknown) => void;
}

export function distanceMeters(a: {latitude: number; longitude: number}, b: {latitude: number; longitude: number}): number {
  const R = 6_371_000;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(b.latitude - a.latitude);
  const dLng = toRad(b.longitude - a.longitude);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.latitude)) * Math.cos(toRad(b.latitude)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/** Merge new readings into a buffer: unique by client id, oldest first, capped. */
export function mergeBuffer(buffer: OutgoingPoint[], add: OutgoingPoint[], max: number): {buffer: OutgoingPoint[]; dropped: number} {
  const seen = new Set(buffer.map(p => p.clientPointId));
  const merged = [...buffer, ...add.filter(p => !seen.has(p.clientPointId))].sort((a, b) => a.recordedAt.localeCompare(b.recordedAt));
  const dropped = Math.max(0, merged.length - max);
  return {buffer: dropped ? merged.slice(dropped) : merged, dropped};
}

/** Reasons the server gives for refusing a whole batch; readings taken under them must be discarded. */
const STOP_REASONS = new Set(['MODULE_OFF', 'NOT_ELIGIBLE', 'NO_POLICY', 'NO_CONSENT', 'PAUSED']);

export class TrackingEngine {
  private deps: Required<Pick<EngineDeps, 'now' | 'setTimer' | 'clearTimer'>> & EngineDeps;
  private timer: unknown = null;
  private decision: TrackingDecision | null = null;
  private decisionAt = 0;
  private buffer: OutgoingPoint[] = [];
  private loaded = false;
  private running = false;
  private busy = false;
  private flushing = false;
  private lastPoint: OutgoingPoint | null = null;
  private lastDeviceStatus: string | null = null;
  private backgroundOptIn = false;
  private backgroundActive = false;
  private backgroundSub: (() => void) | null = null;
  private listeners = new Set<(s: EngineSnapshot) => void>();
  private snap: EngineSnapshot = {
    status: 'stopped',
    reason: null,
    buffered: 0,
    droppedOverflow: 0,
    lastReadingAt: null,
    lastUploadAt: null,
    lastError: null,
    intervalSeconds: null,
  };

  constructor(deps: EngineDeps) {
    this.deps = {
      now: () => Date.now(),
      setTimer: (fn, ms) => setTimeout(fn, ms),
      clearTimer: t => clearTimeout(t as ReturnType<typeof setTimeout>),
      ...deps,
    };
  }

  snapshot(): EngineSnapshot {
    return this.snap;
  }

  subscribe(fn: (s: EngineSnapshot) => void): () => void {
    this.listeners.add(fn);
    fn(this.snap);
    return () => this.listeners.delete(fn);
  }

  private set(patch: Partial<EngineSnapshot>): void {
    this.snap = {...this.snap, ...patch, buffered: this.buffer.length};
    this.listeners.forEach(l => l(this.snap));
  }

  private async loadBuffer(): Promise<void> {
    if (this.loaded) {return;}
    this.loaded = true;
    try {
      const raw = await this.deps.storage.getItem(this.deps.storageKey);
      const parsed = raw ? (JSON.parse(raw) as OutgoingPoint[]) : [];
      this.buffer = Array.isArray(parsed) ? parsed.filter(p => typeof p?.clientPointId === 'string') : [];
    } catch {
      this.buffer = [];
    }
  }

  private async saveBuffer(): Promise<void> {
    if (this.buffer.length) {await this.deps.storage.setItem(this.deps.storageKey, JSON.stringify(this.buffer));}
    else {await this.deps.storage.removeItem(this.deps.storageKey);}
  }

  /** Enable or disable native background continuation (only starts when policy + consent + OS Always permission hold). */
  setBackgroundOptIn(enabled: boolean): void {
    this.backgroundOptIn = enabled;
    if (!enabled && this.backgroundActive) {
      void this.stopNativeBackground();
    }
    this.listeners.forEach(l => l(this.snap));
  }

  isBackgroundOptedIn(): boolean {
    return this.backgroundOptIn;
  }

  private async stopNativeBackground(): Promise<void> {
    this.backgroundSub?.();
    this.backgroundSub = null;
    if (this.backgroundActive) {
      this.backgroundActive = false;
      await stopAuthorizedBackgroundTracking().catch(() => undefined);
    }
  }

  private async handleBackgroundCapture(capture: Extract<LocationCapture, {kind: 'reading'}>): Promise<void> {
    const now = this.deps.now();
    if (this.deps.isOnline() && (!this.decision || now - this.decisionAt > ENGINE_LIMITS.decisionRefreshMs)) {
      const fresh = await this.deps.fetchDecision().catch(() => null);
      if (fresh) {
        this.decision = fresh;
        this.decisionAt = now;
      }
    }
    const d = this.decision;
    if (!d || !d.authorisedNow || !d.consent.current || !d.policy || d.paused) {
      await this.stopNativeBackground();
      return;
    }
    await this.handleCapture(capture, d.policy);
    await this.flush(false).catch(() => undefined);
  }

  /** Foreground start (app opened or returned to the foreground). */
  async start(): Promise<void> {
    if (this.running) {return;}
    this.running = true;
    await this.stopNativeBackground();
    await this.loadBuffer();
    this.set({status: 'idle'});
    this.schedule(0);
  }

  /** Stop all work. `background` = the app left the foreground. */
  async stop(background = false): Promise<void> {
    this.running = false;
    if (this.timer != null) {this.deps.clearTimer(this.timer);}
    this.timer = null;
    const wasRecording = this.snap.status === 'recording';
    this.set({status: background ? 'background' : 'stopped'});
    if (!background) {
      await this.stopNativeBackground();
      await stopAuthorizedBackgroundTracking().catch(() => undefined);
    }
    if (background && wasRecording) {
      const d = this.decision;
      if (this.backgroundOptIn && d?.authorisedNow && d.consent.current && d.policy) {
        const started = await startAuthorizedBackgroundTracking({
          trackingAuthorized: true,
          disclosureAccepted: true,
          intervalSeconds: d.policy.movingIntervalSeconds,
        });
        if (started.ok) {
          this.backgroundActive = true;
          this.backgroundSub?.();
          this.backgroundSub = subscribeBackgroundLocationUpdates(cap => {
            void this.handleBackgroundCapture(cap);
          });
          await this.flush(true).catch(() => undefined);
          return;
        }
      }
      await this.stopNativeBackground();
      // Tell managers why data stops while the app is closed (no hidden gap)
      await this.flush(true).catch(() => undefined);
      await this.deps.reportStatus('BACKGROUND_UNAVAILABLE').catch(() => undefined);
      this.lastDeviceStatus = 'BACKGROUND_UNAVAILABLE';
    }
  }

  /** Forget the cached decision, e.g. after the person agreed, paused or resumed on this device. */
  refreshSoon(): void {
    this.decisionAt = 0;
    if (this.running) {this.schedule(0);}
  }

  private schedule(ms: number): void {
    if (!this.running) {return;}
    if (this.timer != null) {this.deps.clearTimer(this.timer);}
    this.timer = this.deps.setTimer(() => void this.tick(), ms);
  }

  /** One step: refresh the decision if due, take a reading if authorised, upload if due. Exposed for tests. */
  async tick(): Promise<void> {
    if (!this.running || this.busy) {return;}
    this.busy = true;
    try {
      const now = this.deps.now();
      if (!this.decision || now - this.decisionAt > ENGINE_LIMITS.decisionRefreshMs) {
        const d = await this.deps.fetchDecision().catch(() => null);
        if (d) {
          this.decision = d;
          this.decisionAt = now;
        }
      }
      const d = this.decision;
      if (!d || !d.authorisedNow || !d.policy) {
        // Not authorised: take nothing; still send what was recorded earlier while it was authorised
        await this.flush(true).catch(() => undefined);
        this.set({status: d && d.reason && STOP_REASONS.has(d.reason) ? 'blocked' : 'idle', reason: d?.reason ?? 'Waiting for the server', intervalSeconds: null});
        this.schedule(ENGINE_LIMITS.idleRecheckMs);
        return;
      }

      const capture = await this.deps.adapter.captureOnce(ENGINE_LIMITS.captureTimeoutMs);
      const interval = await this.handleCapture(capture, d.policy);
      await this.flush(false).catch(() => undefined);
      this.schedule(interval * 1000);
    } finally {
      this.busy = false;
    }
  }

  private async handleCapture(c: LocationCapture, policy: NonNullable<TrackingDecision['policy']>): Promise<number> {
    if (c.kind !== 'reading') {
      const status = c.kind === 'denied' ? 'PERMISSION_DENIED' : c.kind === 'services_off' ? 'SERVICES_OFF' : c.kind === 'unavailable' ? 'BACKGROUND_UNAVAILABLE' : 'NO_FIX';
      if (status !== this.lastDeviceStatus) {
        this.lastDeviceStatus = status;
        await this.deps.reportStatus(status).catch(() => undefined);
      }
      const reason = c.kind === 'denied' ? 'Location permission is off' : c.kind === 'services_off' ? 'Location services are off' : 'reason' in c ? c.reason : 'No location fix';
      this.set({status: 'blocked', reason, lastError: reason, intervalSeconds: policy.stationaryIntervalSeconds});
      return policy.stationaryIntervalSeconds;
    }
    this.lastDeviceStatus = 'OK';
    const point: OutgoingPoint = {
      clientPointId: newClientEventId(),
      recordedAt: c.capturedAt,
      latitude: c.latitude,
      longitude: c.longitude,
      accuracyMeters: c.accuracyMeters,
      source: c.source === 'BROWSER' ? 'BROWSER' : 'GPS',
      ...(c.isMocked ? {isMocked: true} : {}),
    };
    const moving = this.lastPoint != null && distanceMeters(this.lastPoint, point) > Math.max(ENGINE_LIMITS.movingDistanceMeters, point.accuracyMeters);
    this.lastPoint = point;
    const merged = mergeBuffer(this.buffer, [point], ENGINE_LIMITS.bufferMax);
    this.buffer = merged.buffer;
    await this.saveBuffer();
    const interval = moving ? policy.movingIntervalSeconds : policy.stationaryIntervalSeconds;
    this.set({
      status: 'recording',
      reason: null,
      lastError: null,
      lastReadingAt: point.recordedAt,
      droppedOverflow: this.snap.droppedOverflow + merged.dropped,
      intervalSeconds: interval,
    });
    return interval;
  }

  /** Upload buffered readings. `force` sends whatever is waiting. */
  async flush(force: boolean): Promise<void> {
    if (this.flushing || !this.buffer.length || !this.deps.isOnline()) {return;}
    const oldest = Date.parse(this.buffer[0]?.recordedAt ?? '');
    if (!force && this.buffer.length < ENGINE_LIMITS.flushEvery && this.deps.now() - oldest < ENGINE_LIMITS.flushAfterMs) {return;}
    this.flushing = true;
    try {
      while (this.buffer.length) {
        const batch = this.buffer.slice(0, ENGINE_LIMITS.uploadBatch);
        const r = await this.deps.upload(batch);
        if (r === 'offline' || r === 'error') {
          this.set({lastError: r === 'offline' ? 'Offline: readings are kept on this phone and sent later' : 'Upload failed; it will be retried'});
          return;
        }
        const settled = new Set(r.settledClientPointIds);
        this.buffer = this.buffer.filter(p => !settled.has(p.clientPointId));
        await this.saveBuffer();
        this.decision = r.tracking;
        this.decisionAt = this.deps.now();
        if (this.backgroundActive && (!r.tracking.authorisedNow || !r.tracking.consent.current || !r.tracking.policy || r.tracking.paused)) {
          await this.stopNativeBackground();
        }
        this.set({lastUploadAt: new Date(this.deps.now()).toISOString(), lastError: null});
        // Nothing settled means the server could not process this batch now: stop and retry later
        if (!settled.size) {return;}
      }
    } finally {
      this.flushing = false;
    }
  }
}
