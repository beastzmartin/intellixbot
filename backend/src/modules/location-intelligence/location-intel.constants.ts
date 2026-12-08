/** Bounds enforced on the server for every setting a client can send. */
export const LI_BOUNDS = {
  intervalSeconds: { min: 15, max: 3600 },
  staleAfterSeconds: { min: 120, max: 86_400 },
  maxAccuracyMeters: { min: 10, max: 2000 },
  retentionDays: { min: 1, max: 3650 },
  stopRadiusMeters: { min: 20, max: 1000 },
  stopMinMinutes: { min: 1, max: 240 },
  placeRadiusMeters: { min: 20, max: 50_000 },
  polygonVertices: { min: 3, max: 200 },
  dwellMinutes: { min: 1, max: 1440 },
  /** One ingest call */
  batchMaxPoints: 500,
  /** A reading may not claim to be from the future by more than this (device clock skew) */
  futureToleranceSeconds: 30,
  /** Readings older than this are refused even inside retention (very old offline buffers) */
  maxBufferedAgeDays: 7,
  /** Implied speed between two consecutive readings above this is flagged as impossible (≈ 300 km/h) */
  impossibleSpeedMps: 83,
  /** Speed at or above this, or displacement beyond the stop radius, counts as moving */
  movingSpeedMps: 1.0,
  historyMaxRangeDays: 31,
  reportMaxRangeDays: 92,
  exportMaxRows: 50_000,
  pointsPerHistoryRequest: 20_000,
} as const;

export const DEFAULT_DISCLOSURE =
  'While tracking is on, this workspace records your device location at the intervals shown in the app, ' +
  'only during the schedule of your tracking policy (for example your working hours, while you are checked in, ' +
  'or while you work on a location task). Recording stops automatically outside that schedule. ' +
  'Your manager and authorised administrators can see your current location, travel history and place visits ' +
  'within their reporting scope. You can always see your own status, active policy and recorded history in the app. ' +
  'Location data is deleted after the retention period set by the workspace.';

export const POINT_SOURCES = ['GPS', 'NETWORK', 'FUSED', 'BROWSER'] as const;
export const DEVICE_STATUSES = ['OK', 'PERMISSION_DENIED', 'SERVICES_OFF', 'BACKGROUND_UNAVAILABLE', 'NO_FIX'] as const;
export const PLACE_KINDS = [
  'HEAD_OFFICE',
  'OFFICE',
  'BRANCH',
  'WAREHOUSE',
  'CLIENT_SITE',
  'PROJECT_SITE',
  'CONSTRUCTION_SITE',
  'SERVICE_LOCATION',
  'RETAIL_OUTLET',
  'REMOTE_AUTHORIZED',
  'OTHER',
] as const;
export const GAP_REASONS = ['GPS_UNAVAILABLE', 'NO_SIGNAL', 'DEVICE_OFF', 'PERMISSION_REVOKED', 'OTHER'] as const;

/** Notification event keys (registered in the notification registry). */
export const LI_EVENTS = {
  GEOFENCE_ENTRY: 'location.geofence_entry',
  GEOFENCE_EXIT: 'location.geofence_exit',
  GEOFENCE_DWELL: 'location.geofence_dwell',
  GAP_REPORTED: 'location.gap_reported',
  GAP_REVIEWED: 'location.gap_reviewed',
} as const;

/** Socket event: carries no coordinates, only "refetch the live view". */
export const LI_LIVE_CHANGED = 'location.live.changed';
