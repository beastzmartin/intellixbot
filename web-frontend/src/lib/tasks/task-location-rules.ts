/**
 * Task location rules and execution for the web client.
 *
 * The server decides every outcome. This module only describes the rules,
 * captures a browser reading when the person asks for one, and calls the API.
 * Browser readings are always sent as `deviceSource: 'BROWSER'` so they are
 * never confused with mobile-device GPS, and nothing is ever made up when the
 * browser cannot give a position.
 */

export type LocationMode = 'NONE' | 'INFORMATIONAL' | 'START' | 'COMPLETION' | 'START_AND_COMPLETION';
export type LocationPhase = 'CHECK_IN' | 'CHECK_OUT' | 'CHECKPOINT';

export interface LocationSiteInput {
  id?: string;
  name?: string | null;
  address?: string | null;
  latitude: number | null;
  longitude: number | null;
  radiusMeters: number;
  savedLocationId?: string | null;
  required?: boolean;
}

export interface LocationPolicyInput {
  version: 2;
  mode: LocationMode;
  site: LocationSiteInput | null;
  checkpoints: LocationSiteInput[];
  maxAccuracyMeters: number;
  maxReadingAgeSeconds: number;
  requireMobileDevice: boolean;
  allowOfflinePending: boolean;
  instructions: string | null;
}

/** Mirrors the server's bounds; the server clamps anyway. */
export const LOCATION_LIMITS = {
  radius: { min: 20, max: 5000, default: 100 },
  accuracy: { min: 5, max: 500, default: 100 },
  age: { min: 15, max: 900, default: 120 },
  checkpoints: 20,
} as const;

export const MODE_OPTIONS: { value: LocationMode; label: string; hint: string }[] = [
  { value: 'NONE', label: 'No location', hint: 'The task has no location.' },
  { value: 'INFORMATIONAL', label: 'Show location only', hint: 'Shown with directions; nothing is checked.' },
  { value: 'START', label: 'Required to start', hint: 'Assignees check in on site before starting.' },
  { value: 'COMPLETION', label: 'Required to complete', hint: 'Assignees check out on site before completing.' },
  { value: 'START_AND_COMPLETION', label: 'Required to start and complete', hint: 'Check in to start and check out to complete.' },
];

export const SAVED_KINDS = [
  { value: 'OFFICE', label: 'Office' },
  { value: 'BRANCH', label: 'Branch' },
  { value: 'WAREHOUSE', label: 'Warehouse' },
  { value: 'CLIENT_SITE', label: 'Client site' },
  { value: 'OTHER', label: 'Other' },
] as const;

export function emptyPolicy(): LocationPolicyInput {
  return {
    version: 2,
    mode: 'NONE',
    site: null,
    checkpoints: [],
    maxAccuracyMeters: LOCATION_LIMITS.accuracy.default,
    maxReadingAgeSeconds: LOCATION_LIMITS.age.default,
    requireMobileDevice: false,
    allowOfflinePending: false,
    instructions: null,
  };
}

/** Reads what a task has stored (version 1 flat config or version 2). */
export function policyFromTask(task: { requiresLocationVerification?: boolean; locationVerificationConfig?: unknown } | null | undefined): LocationPolicyInput {
  const raw = task?.locationVerificationConfig;
  let cfg: any = raw;
  if (typeof raw === 'string') {
    try {
      cfg = JSON.parse(raw);
    } catch {
      cfg = null;
    }
  }
  if (!cfg || typeof cfg !== 'object') {
    return { ...emptyPolicy(), mode: task?.requiresLocationVerification ? 'COMPLETION' : 'NONE' };
  }
  if (cfg.version === 2) {
    return { ...emptyPolicy(), ...cfg, checkpoints: Array.isArray(cfg.checkpoints) ? cfg.checkpoints : [] };
  }
  const hasSite = typeof cfg.latitude === 'number' && typeof cfg.longitude === 'number';
  return {
    ...emptyPolicy(),
    mode: task?.requiresLocationVerification ? 'COMPLETION' : hasSite ? 'INFORMATIONAL' : 'NONE',
    site: hasSite
      ? { name: cfg.locationLabel || cfg.locationName || null, address: cfg.address || null, latitude: cfg.latitude, longitude: cfg.longitude, radiusMeters: Number(cfg.radiusMeters) || 100 }
      : null,
    maxAccuracyMeters: Number(cfg.maxAccuracyMeters) || 250,
    maxReadingAgeSeconds: Number(cfg.maxReadingAgeSeconds) || 300,
    instructions: cfg.instructions || null,
  };
}

export function isEnforcedMode(mode: LocationMode): boolean {
  return mode === 'START' || mode === 'COMPLETION' || mode === 'START_AND_COMPLETION';
}

/** Client-side check before saving; the server validates again. */
export function policyProblem(p: LocationPolicyInput): string | null {
  if (p.mode === 'NONE') return null;
  const okCoords = (s: LocationSiteInput | null) =>
    !!s && typeof s.latitude === 'number' && typeof s.longitude === 'number' && s.latitude >= -90 && s.latitude <= 90 && s.longitude >= -180 && s.longitude <= 180;
  if (!okCoords(p.site)) return 'Choose the task location: current location, map pin, address search, coordinates or a saved location.';
  if (p.checkpoints.length > LOCATION_LIMITS.checkpoints) return `At most ${LOCATION_LIMITS.checkpoints} checkpoints.`;
  if (p.checkpoints.length && !isEnforcedMode(p.mode)) return 'Checkpoints need a mode that requires location.';
  const bad = p.checkpoints.findIndex((c) => !okCoords(c));
  if (bad >= 0) return `Checkpoint ${bad + 1} needs valid coordinates.`;
  return null;
}

/** The payload sent as `locationVerificationConfig`; null clears it. */
export function policyPayload(p: LocationPolicyInput): LocationPolicyInput | null {
  if (p.mode === 'NONE') return null;
  return {
    ...p,
    instructions: p.instructions?.trim() || null,
    checkpoints: isEnforcedMode(p.mode) ? p.checkpoints.map((c, i) => ({ ...c, id: c.id || `cp_${i + 1}`, required: c.required !== false })) : [],
  };
}

export function directionsUrl(lat: number, lon: number): string {
  // A plain maps link; opens the person's own maps app or site. No API key involved.
  return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(`${lat},${lon}`)}`;
}

// ---------------------------------------------------------------- capture

export type BrowserCapture =
  | { kind: 'reading'; latitude: number; longitude: number; accuracyMeters: number; capturedAt: string }
  | { kind: 'denied' }
  | { kind: 'unsupported'; reason: string }
  | { kind: 'failed'; reason: string };

/**
 * One reading from the browser's Geolocation API. Needs a secure (HTTPS or
 * localhost) page. A cached position is never accepted (`maximumAge: 0`).
 */
export function captureBrowserLocation(timeoutMs = 20_000): Promise<BrowserCapture> {
  if (typeof window === 'undefined' || !('geolocation' in navigator)) {
    return Promise.resolve({ kind: 'unsupported', reason: 'This browser cannot share its location.' });
  }
  if (!window.isSecureContext) {
    return Promise.resolve({ kind: 'unsupported', reason: 'Location is only available on a secure (https) page.' });
  }
  return new Promise((resolve) => {
    navigator.geolocation.getCurrentPosition(
      (pos) =>
        resolve({
          kind: 'reading',
          latitude: pos.coords.latitude,
          longitude: pos.coords.longitude,
          accuracyMeters: pos.coords.accuracy,
          capturedAt: new Date(pos.timestamp || Date.now()).toISOString(),
        }),
      (err) => {
        if (err.code === err.PERMISSION_DENIED) resolve({ kind: 'denied' });
        else if (err.code === err.TIMEOUT) resolve({ kind: 'failed', reason: 'The browser could not get a location fix in time.' });
        else resolve({ kind: 'failed', reason: 'Location is unavailable. Check that location services are on for this device.' });
      },
      { enableHighAccuracy: true, timeout: timeoutMs, maximumAge: 0 },
    );
  });
}

function newEventId(): string {
  const rnd = typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `${Date.now()}_${Math.random().toString(36).slice(2)}`;
  return `web_${rnd.replace(/[^A-Za-z0-9_-]/g, '')}`.slice(0, 80);
}

export function readingBody(c: BrowserCapture) {
  const base = { deviceSource: 'BROWSER' as const, clientEventId: newEventId(), deviceHint: typeof navigator !== 'undefined' ? navigator.userAgent.slice(0, 200) : undefined };
  switch (c.kind) {
    case 'reading':
      return { ...base, latitude: c.latitude, longitude: c.longitude, accuracyMeters: c.accuracyMeters, capturedAt: c.capturedAt };
    case 'denied':
      return { ...base, permissionDenied: true };
    default:
      return { ...base, failureReason: c.reason.slice(0, 500) };
  }
}

export const STATUS_LABELS: Record<string, { label: string; tone: 'success' | 'warning' | 'destructive' | 'secondary' }> = {
  VERIFIED: { label: 'Verified', tone: 'success' },
  EXCEPTION_APPROVED: { label: 'Exception approved', tone: 'success' },
  OUTSIDE_RADIUS: { label: 'Outside the area', tone: 'destructive' },
  UNCERTAIN: { label: 'Too close to the edge', tone: 'warning' },
  LOW_ACCURACY: { label: 'Not accurate enough', tone: 'warning' },
  STALE: { label: 'Reading too old', tone: 'warning' },
  CLOCK_INVALID: { label: 'Device time wrong', tone: 'warning' },
  RISK_FLAGGED: { label: 'Simulated location', tone: 'destructive' },
  PENDING_REVIEW: { label: 'Pending review (offline)', tone: 'warning' },
  PERMISSION_DENIED: { label: 'Permission denied', tone: 'destructive' },
  FAILED: { label: 'Failed', tone: 'destructive' },
  EXCEPTION_REQUESTED: { label: 'Exception pending', tone: 'warning' },
  EXCEPTION_REJECTED: { label: 'Exception rejected', tone: 'destructive' },
  PENDING: { label: 'Not verified yet', tone: 'secondary' },
};

export const PHASE_LABELS: Record<LocationPhase, string> = { CHECK_IN: 'Check-in', CHECK_OUT: 'Check-out', CHECKPOINT: 'Checkpoint' };

export interface LocationRecord {
  id: string;
  userId: string;
  phase: LocationPhase;
  checkpointId: string | null;
  status: string;
  deviceSource: string | null;
  accuracyMeters: number | null;
  distanceMeters: number | null;
  capturedLatitude: number | null;
  capturedLongitude: number | null;
  exceptionReason: string | null;
  exceptionReviewNote: string | null;
  riskFlags: string[];
  coordinatesRestricted?: boolean;
  createdAt: string;
  message?: string;
  user?: { id: string; displayName: string } | null;
}

export interface LocationState {
  taskId: string;
  policy: LocationPolicyInput & { site: (LocationSiteInput & { id: string }) | null };
  progress: { mode: LocationMode; checkedIn: boolean; checkedInCount: number; checkedOut: boolean; checkpointsDone: string[]; checkpointsMissing: string[]; startSatisfied: boolean; completionSatisfied: boolean; pendingException: boolean };
  me: { userId: string; checkedIn: boolean; checkedOut: boolean; checkpointsDone: string[]; pendingException: boolean; isAssignee: boolean; canVerify: boolean; canReview: boolean; nextAction: 'CHECK_IN' | 'VERIFY_CHECKPOINT' | 'CHECK_OUT' | 'AWAIT_EXCEPTION' | null };
}

export interface SavedLocation {
  id: string;
  name: string;
  kind: string;
  address: string | null;
  latitude: number;
  longitude: number;
  defaultRadiusMeters: number;
  notes: string | null;
  archivedAt: string | null;
  version: number;
}

