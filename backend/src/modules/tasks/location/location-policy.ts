/**
 * Task location policy and geofence decisions (pure, no I/O).
 *
 * A task's location rules are stored as JSON in `tasks.location_verification_config`.
 * Version 2 adds a mode, a primary site and extra checkpoints. Version 1 configs
 * (flat `{latitude, longitude, radiusMeters, ...}` written before this change) are
 * read as mode COMPLETION with one site, so existing tasks keep working unchanged.
 *
 * Coordinates sent by a client are evidence, not proof. The decision is
 * conservative: a reading only passes when its whole accuracy circle lies inside
 * the geofence, and readings that straddle the boundary are UNCERTAIN, not passed.
 */

export const LOCATION_MODES = [
  'NONE',
  'INFORMATIONAL',
  'START',
  'COMPLETION',
  'START_AND_COMPLETION',
] as const;
export type LocationMode = (typeof LOCATION_MODES)[number];

export const LOCATION_PHASES = ['CHECK_IN', 'CHECK_OUT', 'CHECKPOINT'] as const;
export type LocationPhase = (typeof LOCATION_PHASES)[number];

export const DEVICE_SOURCES = ['MOBILE', 'BROWSER'] as const;
export type DeviceSource = (typeof DEVICE_SOURCES)[number];

/** Server-side bounds. Values outside are clamped, never trusted. */
export const LOCATION_BOUNDS = {
  radiusMeters: { min: 20, max: 5000, default: 100 },
  maxAccuracyMeters: { min: 5, max: 500, default: 100 },
  maxReadingAgeSeconds: { min: 15, max: 900, default: 120 },
  /** A capture time this far ahead of the server clock is rejected. */
  clockSkewSeconds: 30,
  maxCheckpoints: 20,
} as const;

/** Legacy (version 1) defaults, kept so old tasks behave exactly as before. */
const LEGACY_DEFAULTS = {
  radiusMeters: 100,
  maxAccuracyMeters: 250,
  maxReadingAgeSeconds: 300,
  minRadius: 10,
  minAccuracy: 50,
  minAge: 60,
};

export interface LocationSite {
  id: string;
  name: string | null;
  address: string | null;
  latitude: number;
  longitude: number;
  radiusMeters: number;
  /** Saved workspace location this site was copied from. The copy is what the task uses. */
  savedLocationId: string | null;
}

export interface LocationCheckpoint extends LocationSite {
  required: boolean;
}

export interface LocationPolicy {
  version: 2;
  mode: LocationMode;
  site: LocationSite | null;
  checkpoints: LocationCheckpoint[];
  maxAccuracyMeters: number;
  maxReadingAgeSeconds: number;
  /** Only readings declared as coming from the mobile app may pass (client-declared, see limitations). */
  requireMobileDevice: boolean;
  /** Readings captured offline and sent late are recorded as PENDING_REVIEW instead of STALE. */
  allowOfflinePending: boolean;
  instructions: string | null;
}

export const EMPTY_POLICY: LocationPolicy = {
  version: 2,
  mode: 'NONE',
  site: null,
  checkpoints: [],
  maxAccuracyMeters: LOCATION_BOUNDS.maxAccuracyMeters.default,
  maxReadingAgeSeconds: LOCATION_BOUNDS.maxReadingAgeSeconds.default,
  requireMobileDevice: false,
  allowOfflinePending: false,
  instructions: null,
};

export class LocationPolicyError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

function clamp(n: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, n));
}

function num(v: unknown): number {
  if (typeof v === 'number') return v;
  if (typeof v === 'string' && v.trim() !== '') return Number(v);
  return NaN;
}

function str(v: unknown, max = 300): string | null {
  return typeof v === 'string' && v.trim() !== '' ? v.trim().slice(0, max) : null;
}

export function isValidLatitude(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v) && v >= -90 && v <= 90;
}

export function isValidLongitude(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v) && v >= -180 && v <= 180;
}

/** WGS84 great-circle (Haversine) distance in meters, rounded to centimetres. */
export function haversineMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371008.8; // mean Earth radius (IUGG)
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return Math.round(2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)) * 100) / 100;
}

type Json = Record<string, unknown>;

function asJson(v: unknown): Json | null {
  return typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Json) : null;
}

function parseRaw(raw: unknown): Json | null {
  if (raw === null || raw === undefined || raw === '') return null;
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      return asJson(parsed);
    } catch {
      return null;
    }
  }
  return asJson(raw);
}

function siteFrom(raw: Json, id: string, strict: boolean, radiusMin: number): LocationSite | null {
  const latitude = num(raw.latitude ?? raw.targetLatitude);
  const longitude = num(raw.longitude ?? raw.targetLongitude);
  if (!isValidLatitude(latitude) || !isValidLongitude(longitude)) {
    if (strict) {
      throw new LocationPolicyError(
        'LOCATION_COORDINATES_INVALID',
        'Location latitude must be between -90 and 90 and longitude between -180 and 180.',
      );
    }
    return null;
  }
  const r = num(raw.radiusMeters);
  return {
    id: str(raw.id, 64) ?? id,
    name: str(raw.name ?? raw.locationName ?? raw.locationLabel, 200),
    address: str(raw.address, 500),
    latitude,
    longitude,
    radiusMeters: clamp(
      Number.isFinite(r) ? r : LOCATION_BOUNDS.radiusMeters.default,
      radiusMin,
      LOCATION_BOUNDS.radiusMeters.max,
    ),
    savedLocationId: str(raw.savedLocationId, 64),
  };
}

/**
 * Reads whatever is stored on a task into a policy. Never throws: a broken
 * config on an old task is read as "site not configured", which blocks
 * verification with a clear message instead of silently passing.
 */
export function readPolicy(
  raw: unknown,
  requiresLocationVerification: boolean | null | undefined,
): LocationPolicy {
  const cfg = parseRaw(raw);
  if (!cfg) {
    return requiresLocationVerification ? { ...EMPTY_POLICY, mode: 'COMPLETION' } : EMPTY_POLICY;
  }
  if (cfg.version === 2) {
    const mode: LocationMode = (LOCATION_MODES as readonly string[]).includes(String(cfg.mode))
      ? (cfg.mode as LocationMode)
      : 'NONE';
    const siteRaw = asJson(cfg.site);
    const site = siteRaw
      ? siteFrom(siteRaw, 'site', false, LOCATION_BOUNDS.radiusMeters.min)
      : null;
    const checkpoints = Array.isArray(cfg.checkpoints)
      ? cfg.checkpoints
          .map((raw: unknown, i: number) => {
            const c = asJson(raw);
            const s = c
              ? siteFrom(c, `cp_${i + 1}`, false, LOCATION_BOUNDS.radiusMeters.min)
              : null;
            return s && c ? { ...s, required: c.required !== false } : null;
          })
          .filter((c: LocationCheckpoint | null): c is LocationCheckpoint => c !== null)
      : [];
    return {
      version: 2,
      mode,
      site,
      checkpoints,
      maxAccuracyMeters: clamp(
        num(cfg.maxAccuracyMeters) || LOCATION_BOUNDS.maxAccuracyMeters.default,
        LOCATION_BOUNDS.maxAccuracyMeters.min,
        LOCATION_BOUNDS.maxAccuracyMeters.max,
      ),
      maxReadingAgeSeconds: clamp(
        num(cfg.maxReadingAgeSeconds) || LOCATION_BOUNDS.maxReadingAgeSeconds.default,
        LOCATION_BOUNDS.maxReadingAgeSeconds.min,
        LOCATION_BOUNDS.maxReadingAgeSeconds.max,
      ),
      requireMobileDevice: cfg.requireMobileDevice === true,
      allowOfflinePending: cfg.allowOfflinePending === true,
      instructions: str(cfg.instructions, 2000),
    };
  }
  // Version 1: flat config. Same thresholds as before this change.
  const site = siteFrom(
    { ...cfg, radiusMeters: num(cfg.radiusMeters) || LEGACY_DEFAULTS.radiusMeters },
    'site',
    false,
    LEGACY_DEFAULTS.minRadius,
  );
  return {
    version: 2,
    mode: requiresLocationVerification ? 'COMPLETION' : site ? 'INFORMATIONAL' : 'NONE',
    site,
    checkpoints: [],
    maxAccuracyMeters: Math.max(
      LEGACY_DEFAULTS.minAccuracy,
      num(cfg.maxAccuracyMeters) || LEGACY_DEFAULTS.maxAccuracyMeters,
    ),
    maxReadingAgeSeconds: Math.max(
      LEGACY_DEFAULTS.minAge,
      num(cfg.maxReadingAgeSeconds) || LEGACY_DEFAULTS.maxReadingAgeSeconds,
    ),
    requireMobileDevice: false,
    allowOfflinePending: false,
    instructions: str(cfg.instructions, 2000),
  };
}

/**
 * Validates a policy sent by a task creator. Throws LocationPolicyError on
 * anything that cannot be enforced (missing site for an enforced mode, bad
 * coordinates, too many checkpoints). Saved-location references must be resolved
 * by the caller beforehand (see TaskLocationService.normalizeForWrite).
 */
export function validatePolicyInput(
  raw: unknown,
  requiresLocationVerification: boolean | null | undefined,
): LocationPolicy {
  const cfg = parseRaw(raw);
  if (!cfg) {
    if (requiresLocationVerification) {
      throw new LocationPolicyError(
        'LOCATION_SITE_REQUIRED',
        'A location-required task needs a site with coordinates.',
      );
    }
    return EMPTY_POLICY;
  }
  // Old clients send the flat shape; upgrade it to version 2 explicitly.
  const v2: Json =
    cfg.version === 2
      ? cfg
      : {
          version: 2,
          mode: requiresLocationVerification
            ? 'COMPLETION'
            : cfg.latitude !== undefined && cfg.latitude !== null
              ? 'INFORMATIONAL'
              : 'NONE',
          site: cfg.latitude !== undefined && cfg.latitude !== null ? cfg : null,
          checkpoints: [],
          maxAccuracyMeters: cfg.maxAccuracyMeters,
          maxReadingAgeSeconds: cfg.maxReadingAgeSeconds,
          instructions: cfg.instructions,
        };
  if (!(LOCATION_MODES as readonly string[]).includes(String(v2.mode))) {
    throw new LocationPolicyError(
      'LOCATION_MODE_INVALID',
      `Location mode must be one of ${LOCATION_MODES.join(', ')}.`,
    );
  }
  const mode = v2.mode as LocationMode;
  if (mode === 'NONE') return EMPTY_POLICY;
  const siteRaw = asJson(v2.site);
  const site = siteRaw ? siteFrom(siteRaw, 'site', true, LOCATION_BOUNDS.radiusMeters.min) : null;
  if (!site) {
    throw new LocationPolicyError(
      'LOCATION_SITE_REQUIRED',
      'Choose the task location (current location, map pin, address, coordinates or a saved location).',
    );
  }
  const rawCps = Array.isArray(v2.checkpoints) ? v2.checkpoints : [];
  if (rawCps.length > LOCATION_BOUNDS.maxCheckpoints) {
    throw new LocationPolicyError(
      'LOCATION_TOO_MANY_CHECKPOINTS',
      `A task can have at most ${LOCATION_BOUNDS.maxCheckpoints} checkpoints.`,
    );
  }
  if (rawCps.length > 0 && mode === 'INFORMATIONAL') {
    throw new LocationPolicyError(
      'LOCATION_CHECKPOINTS_NEED_ENFORCED_MODE',
      'Checkpoints need a mode that requires location.',
    );
  }
  const seen = new Set<string>();
  const checkpoints: LocationCheckpoint[] = rawCps.map((raw: unknown, i: number) => {
    const c = asJson(raw) ?? {};
    const s = siteFrom(c, `cp_${i + 1}`, true, LOCATION_BOUNDS.radiusMeters.min)!;
    if (seen.has(s.id))
      throw new LocationPolicyError(
        'LOCATION_CHECKPOINT_DUPLICATE_ID',
        `Checkpoint id "${s.id}" is used twice.`,
      );
    seen.add(s.id);
    return { ...s, name: s.name ?? `Checkpoint ${i + 1}`, required: c?.required !== false };
  });
  const policy = readPolicy(
    { ...v2, version: 2, mode, site, checkpoints },
    mode !== 'INFORMATIONAL',
  );
  return policy;
}

export function requiresStart(policy: LocationPolicy): boolean {
  return policy.mode === 'START' || policy.mode === 'START_AND_COMPLETION';
}

export function requiresCompletion(policy: LocationPolicy): boolean {
  return policy.mode === 'COMPLETION' || policy.mode === 'START_AND_COMPLETION';
}

export function isEnforced(policy: LocationPolicy): boolean {
  return requiresStart(policy) || requiresCompletion(policy);
}

// ---------------------------------------------------------------- decisions

export type ReadingStatus =
  | 'VERIFIED'
  | 'OUTSIDE_RADIUS'
  | 'UNCERTAIN'
  | 'LOW_ACCURACY'
  | 'STALE'
  | 'CLOCK_INVALID'
  | 'RISK_FLAGGED'
  | 'PENDING_REVIEW'
  | 'PERMISSION_DENIED'
  | 'FAILED';

/** Statuses that count as "this phase is done". */
export const SUCCESS_STATUSES = ['VERIFIED', 'EXCEPTION_APPROVED'] as const;

export function isSuccess(status: string | null | undefined): boolean {
  return status === 'VERIFIED' || status === 'EXCEPTION_APPROVED';
}

export interface ReadingInput {
  latitude?: number | null;
  longitude?: number | null;
  accuracyMeters?: number | null;
  capturedAt?: string | Date | null;
  permissionDenied?: boolean;
  failureReason?: string | null;
  /** Client said the OS flagged this reading as mock / simulated. */
  isMocked?: boolean;
  /** Client said this reading was captured while offline and sent later. */
  queuedOffline?: boolean;
}

export interface GeofenceTarget {
  latitude: number;
  longitude: number;
  radiusMeters: number;
}

export interface ReadingDecision {
  status: ReadingStatus;
  distanceMeters: number | null;
  readingAgeSeconds: number | null;
  /** distance + accuracy − radius: ≤ 0 passes, distance − accuracy − radius > 0 fails. */
  marginMeters: number | null;
  riskFlags: string[];
  message: string;
}

/**
 * The authoritative geofence decision. `now` is the server clock.
 *
 * Order: permission → missing reading → bad capture time → staleness → accuracy
 * → mock flag → geometry. Geometry uses the accuracy circle:
 *   distance + accuracy ≤ radius        → VERIFIED (whole circle inside)
 *   distance − accuracy > radius        → OUTSIDE_RADIUS (whole circle outside)
 *   otherwise                           → UNCERTAIN (straddles the boundary)
 */
export function decideReading(
  reading: ReadingInput,
  target: GeofenceTarget | null,
  policy: Pick<
    LocationPolicy,
    'maxAccuracyMeters' | 'maxReadingAgeSeconds' | 'allowOfflinePending'
  >,
  now: Date,
): ReadingDecision {
  const riskFlags: string[] = [];
  const base = { distanceMeters: null, readingAgeSeconds: null, marginMeters: null, riskFlags };
  if (reading.permissionDenied) {
    return {
      ...base,
      status: 'PERMISSION_DENIED',
      message:
        'Location permission was denied on the device. Allow location for this app, then try again.',
    };
  }
  const { latitude, longitude } = reading;
  if (!isValidLatitude(latitude) || !isValidLongitude(longitude)) {
    return {
      ...base,
      status: 'FAILED',
      message: reading.failureReason?.slice(0, 300) || 'No valid device location was received.',
    };
  }
  if (!target) {
    return {
      ...base,
      status: 'FAILED',
      message: 'This task has no location configured yet. Ask the task owner to set one.',
    };
  }
  const accuracy =
    typeof reading.accuracyMeters === 'number' &&
    Number.isFinite(reading.accuracyMeters) &&
    reading.accuracyMeters >= 0
      ? reading.accuracyMeters
      : null;
  const captured = reading.capturedAt ? new Date(reading.capturedAt) : null;
  if (!captured || Number.isNaN(captured.getTime())) {
    return {
      ...base,
      status: 'CLOCK_INVALID',
      message: 'The reading has no valid capture time. Take a new reading.',
    };
  }
  const ageSec = Math.round((now.getTime() - captured.getTime()) / 1000);
  if (ageSec < -LOCATION_BOUNDS.clockSkewSeconds) {
    riskFlags.push('CAPTURE_TIME_IN_FUTURE');
    return {
      ...base,
      readingAgeSeconds: ageSec,
      status: 'CLOCK_INVALID',
      message:
        "The reading's time is ahead of the server clock. Check the device date and time, then try again.",
    };
  }
  const readingAgeSeconds = Math.max(0, ageSec);
  const distanceMeters = haversineMeters(latitude, longitude, target.latitude, target.longitude);
  const withGeo = { distanceMeters, readingAgeSeconds, riskFlags };
  if (readingAgeSeconds > policy.maxReadingAgeSeconds) {
    if (reading.queuedOffline && policy.allowOfflinePending) {
      riskFlags.push('CAPTURED_OFFLINE');
      return {
        ...withGeo,
        marginMeters: null,
        status: 'PENDING_REVIEW',
        message:
          'This reading was taken offline and sent late. It is recorded but not verified until a reviewer accepts it.',
      };
    }
    return {
      ...withGeo,
      marginMeters: null,
      status: 'STALE',
      message: `The reading is ${readingAgeSeconds}s old (limit ${policy.maxReadingAgeSeconds}s). Take a fresh reading.`,
    };
  }
  if (accuracy === null) {
    return {
      ...withGeo,
      marginMeters: null,
      status: 'LOW_ACCURACY',
      message: 'The device did not report how accurate the reading is. Take a new reading.',
    };
  }
  if (accuracy > policy.maxAccuracyMeters) {
    return {
      ...withGeo,
      marginMeters: null,
      status: 'LOW_ACCURACY',
      message: `Accuracy ±${Math.round(accuracy)} m is worse than the ±${policy.maxAccuracyMeters} m allowed. Move to open sky or wait for a better fix, then retry.`,
    };
  }
  if (reading.isMocked) {
    riskFlags.push('MOCK_LOCATION_REPORTED');
    return {
      ...withGeo,
      marginMeters: null,
      status: 'RISK_FLAGGED',
      message:
        'The device reported this location as simulated. Turn off mock location apps, or request an exception.',
    };
  }
  if (accuracy === 0) riskFlags.push('ZERO_ACCURACY');
  const marginMeters = Math.round((distanceMeters + accuracy - target.radiusMeters) * 100) / 100;
  if (marginMeters <= 0) {
    return {
      ...withGeo,
      marginMeters,
      status: 'VERIFIED',
      message: `Verified: about ${Math.round(distanceMeters)} m from the site (±${Math.round(accuracy)} m), inside the ${target.radiusMeters} m area.`,
    };
  }
  if (distanceMeters - accuracy > target.radiusMeters) {
    return {
      ...withGeo,
      marginMeters,
      status: 'OUTSIDE_RADIUS',
      message: `About ${Math.round(distanceMeters)} m from the site, outside the ${target.radiusMeters} m area.`,
    };
  }
  return {
    ...withGeo,
    marginMeters,
    status: 'UNCERTAIN',
    message: `Too close to the edge to be sure: about ${Math.round(distanceMeters)} m from the site with ±${Math.round(accuracy)} m accuracy, ${target.radiusMeters} m allowed. Move closer or wait for better accuracy.`,
  };
}

// ---------------------------------------------------------------- progress

export interface VerificationRecordLike {
  status: string;
  phase?: string | null;
  checkpointId?: string | null;
  userId: string;
  createdAt: Date | string;
}

export interface LocationProgress {
  mode: LocationMode;
  checkedIn: boolean;
  checkedInUserIds: string[];
  checkedOut: boolean;
  checkpointsDone: string[];
  checkpointsMissing: string[];
  startSatisfied: boolean;
  completionSatisfied: boolean;
  pendingException: boolean;
  latestStatus: string | null;
}

/**
 * Where a task stands. Records with no phase predate this change and were
 * completion checks, so they count as CHECK_OUT.
 */
export function computeProgress(
  policy: LocationPolicy,
  records: VerificationRecordLike[],
): LocationProgress {
  const sorted = [...records].sort(
    (a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime(),
  );
  const phaseOf = (r: VerificationRecordLike) => r.phase || 'CHECK_OUT';
  const checkedInUserIds = Array.from(
    new Set(
      sorted.filter((r) => phaseOf(r) === 'CHECK_IN' && isSuccess(r.status)).map((r) => r.userId),
    ),
  );
  const checkedOut = sorted.some((r) => phaseOf(r) === 'CHECK_OUT' && isSuccess(r.status));
  const done = new Set(
    sorted
      .filter((r) => phaseOf(r) === 'CHECKPOINT' && r.checkpointId && isSuccess(r.status))
      .map((r) => r.checkpointId as string),
  );
  const required = policy.checkpoints.filter((c) => c.required).map((c) => c.id);
  const checkpointsMissing = required.filter((id) => !done.has(id));
  const checkedIn = checkedInUserIds.length > 0;
  return {
    mode: policy.mode,
    checkedIn,
    checkedInUserIds,
    checkedOut,
    checkpointsDone: Array.from(done),
    checkpointsMissing,
    startSatisfied: !requiresStart(policy) || checkedIn,
    completionSatisfied:
      (!requiresCompletion(policy) || checkedOut) &&
      (!isEnforced(policy) || checkpointsMissing.length === 0),
    pendingException: sorted.some(
      (r) => r.status === 'EXCEPTION_REQUESTED' || r.status === 'PENDING_REVIEW',
    ),
    latestStatus: sorted.length ? sorted[sorted.length - 1].status : null,
  };
}

export function targetFor(
  policy: LocationPolicy,
  phase: LocationPhase,
  checkpointId?: string | null,
): LocationSite | null {
  if (phase === 'CHECKPOINT') return policy.checkpoints.find((c) => c.id === checkpointId) ?? null;
  return policy.site;
}
