/**
 * Attendance 3.0 Part 09 — Pure Field Workforce & Location Attendance Domain Engine
 *
 * Zero side effects, zero DB calls, zero external network dependencies.
 * Provides interval subtraction math for field/travel/office/waiting segmentation,
 * temporary/time-windowed geofence matching, live availability classification,
 * and field integrity anomaly detection.
 */

export const EXTENDED_SITE_KINDS = [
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

export type ExtendedSiteKind = (typeof EXTENDED_SITE_KINDS)[number];

export type FieldTravelPayableMode =
  | 'ALL_APPROVED'
  | 'BETWEEN_SITES_ONLY'
  | 'CAPPED_MINUTES'
  | 'NON_PAYABLE';

export interface FieldPolicyConfig {
  travelTimePayableMode: FieldTravelPayableMode;
  maxDailyTravelMinutes: number | null;
  autoExcludeCommute: boolean;
  waitingTimePayable: boolean;
  travelOvertimeEligible: boolean;
  requireClientVisitCheckIn: boolean;
  requireVisitOutcomeOnComplete: boolean;
  requireSelfieOnFieldCheckIn: boolean;
  allowEmployeeTempGeofenceRequest: boolean;
  tempGeofenceRequireApproval: boolean;
  remoteTrackingRequired: boolean;
  hybridOfficeDaysRequiredPerWeek: number;
  offlineFieldMaxAgeHours: number;
  clientSiteDwellAlertMinutes: number;
}

export const DEFAULT_FIELD_POLICY_CONFIG: FieldPolicyConfig = {
  travelTimePayableMode: 'BETWEEN_SITES_ONLY',
  maxDailyTravelMinutes: 180,
  autoExcludeCommute: true,
  waitingTimePayable: true,
  travelOvertimeEligible: false,
  requireClientVisitCheckIn: false,
  requireVisitOutcomeOnComplete: true,
  requireSelfieOnFieldCheckIn: false,
  allowEmployeeTempGeofenceRequest: true,
  tempGeofenceRequireApproval: true,
  remoteTrackingRequired: false,
  hybridOfficeDaysRequiredPerWeek: 2,
  offlineFieldMaxAgeHours: 72,
  clientSiteDwellAlertMinutes: 240,
};

export function normalizeFieldPolicyConfig(
  raw: Record<string, any> | null | undefined,
  base: FieldPolicyConfig = DEFAULT_FIELD_POLICY_CONFIG,
): FieldPolicyConfig {
  const f = raw && typeof raw === 'object' ? raw : {};
  const modeRaw = String(f.travelTimePayableMode || '').toUpperCase();
  const travelTimePayableMode: FieldTravelPayableMode =
    modeRaw === 'ALL_APPROVED' ||
    modeRaw === 'BETWEEN_SITES_ONLY' ||
    modeRaw === 'CAPPED_MINUTES' ||
    modeRaw === 'NON_PAYABLE'
      ? (modeRaw as FieldTravelPayableMode)
      : base.travelTimePayableMode;

  const maxDailyTravelRaw =
    f.maxDailyTravelMinutes === null
      ? null
      : f.maxDailyTravelMinutes !== undefined && Number.isFinite(Number(f.maxDailyTravelMinutes))
        ? Math.max(0, Math.min(720, Math.round(Number(f.maxDailyTravelMinutes))))
        : base.maxDailyTravelMinutes;

  return {
    travelTimePayableMode,
    maxDailyTravelMinutes: maxDailyTravelRaw,
    autoExcludeCommute:
      f.autoExcludeCommute !== undefined ? Boolean(f.autoExcludeCommute) : base.autoExcludeCommute,
    waitingTimePayable:
      f.waitingTimePayable !== undefined ? Boolean(f.waitingTimePayable) : base.waitingTimePayable,
    travelOvertimeEligible:
      f.travelOvertimeEligible !== undefined
        ? Boolean(f.travelOvertimeEligible)
        : base.travelOvertimeEligible,
    requireClientVisitCheckIn:
      f.requireClientVisitCheckIn !== undefined
        ? Boolean(f.requireClientVisitCheckIn)
        : base.requireClientVisitCheckIn,
    requireVisitOutcomeOnComplete:
      f.requireVisitOutcomeOnComplete !== undefined
        ? Boolean(f.requireVisitOutcomeOnComplete)
        : base.requireVisitOutcomeOnComplete,
    requireSelfieOnFieldCheckIn:
      f.requireSelfieOnFieldCheckIn !== undefined
        ? Boolean(f.requireSelfieOnFieldCheckIn)
        : base.requireSelfieOnFieldCheckIn,
    allowEmployeeTempGeofenceRequest:
      f.allowEmployeeTempGeofenceRequest !== undefined
        ? Boolean(f.allowEmployeeTempGeofenceRequest)
        : base.allowEmployeeTempGeofenceRequest,
    tempGeofenceRequireApproval:
      f.tempGeofenceRequireApproval !== undefined
        ? Boolean(f.tempGeofenceRequireApproval)
        : base.tempGeofenceRequireApproval,
    // Privacy invariant: continuous tracking defaults off for remote/WFH unless explicitly enabled
    remoteTrackingRequired:
      f.remoteTrackingRequired !== undefined ? Boolean(f.remoteTrackingRequired) : base.remoteTrackingRequired,
    hybridOfficeDaysRequiredPerWeek:
      f.hybridOfficeDaysRequiredPerWeek !== undefined &&
      Number.isFinite(Number(f.hybridOfficeDaysRequiredPerWeek))
        ? Math.max(0, Math.min(7, Math.round(Number(f.hybridOfficeDaysRequiredPerWeek))))
        : base.hybridOfficeDaysRequiredPerWeek,
    offlineFieldMaxAgeHours:
      f.offlineFieldMaxAgeHours !== undefined && Number.isFinite(Number(f.offlineFieldMaxAgeHours))
        ? Math.max(1, Math.min(336, Math.round(Number(f.offlineFieldMaxAgeHours))))
        : base.offlineFieldMaxAgeHours,
    clientSiteDwellAlertMinutes:
      f.clientSiteDwellAlertMinutes !== undefined && Number.isFinite(Number(f.clientSiteDwellAlertMinutes))
        ? Math.max(15, Math.min(720, Math.round(Number(f.clientSiteDwellAlertMinutes))))
        : base.clientSiteDwellAlertMinutes,
  };
}

export interface TimeIntervalMs {
  startMs: number;
  endMs: number;
}

export function mergeMsIntervals(intervals: TimeIntervalMs[]): TimeIntervalMs[] {
  const valid = intervals
    .filter((i) => Number.isFinite(i.startMs) && Number.isFinite(i.endMs) && i.endMs > i.startMs)
    .sort((a, b) => a.startMs - b.startMs);
  if (valid.length === 0) return [];
  const merged: TimeIntervalMs[] = [{ startMs: valid[0].startMs, endMs: valid[0].endMs }];
  for (let i = 1; i < valid.length; i += 1) {
    const prev = merged[merged.length - 1];
    if (valid[i].startMs <= prev.endMs) {
      prev.endMs = Math.max(prev.endMs, valid[i].endMs);
    } else {
      merged.push({ startMs: valid[i].startMs, endMs: valid[i].endMs });
    }
  }
  return merged;
}

/**
 * Returns non-overlapping intervals in `source` after removing every sub-range covered by `cuts`.
 * Used to guarantee zero double-counting between WORK/FIELD, TRAVEL, WAITING, and BREAK.
 */
export function subtractMsIntervals(
  source: TimeIntervalMs[],
  cuts: TimeIntervalMs[],
): TimeIntervalMs[] {
  const base = mergeMsIntervals(source);
  const sub = mergeMsIntervals(cuts);
  if (base.length === 0 || sub.length === 0) return base;

  const out: TimeIntervalMs[] = [];
  for (const seg of base) {
    let slices: TimeIntervalMs[] = [{ startMs: seg.startMs, endMs: seg.endMs }];
    for (const c of sub) {
      const nextSlices: TimeIntervalMs[] = [];
      for (const s of slices) {
        if (c.endMs <= s.startMs || c.startMs >= s.endMs) {
          nextSlices.push(s);
          continue;
        }
        if (c.startMs > s.startMs) {
          nextSlices.push({ startMs: s.startMs, endMs: c.startMs });
        }
        if (c.endMs < s.endMs) {
          nextSlices.push({ startMs: c.endMs, endMs: s.endMs });
        }
      }
      slices = nextSlices;
      if (slices.length === 0) break;
    }
    out.push(...slices);
  }
  return out;
}

export function sumMsIntervalsMinutes(intervals: TimeIntervalMs[]): number {
  const totalMs = mergeMsIntervals(intervals).reduce(
    (sum, i) => sum + Math.max(0, i.endMs - i.startMs),
    0,
  );
  return Math.max(0, Math.round(totalMs / 60_000));
}

export interface FieldSessionSlice {
  id?: string;
  sessionType: string;
  startedAt: Date;
  endedAt: Date | null;
  workMode?: string | null;
  locationId?: string | null;
  fieldVisitId?: string | null;
  isPayableTravel?: boolean;
  notes?: string | null;
}

export interface FieldTimeBreakdownResult {
  officeMinutes: number;
  fieldWorkMinutes: number;
  rawTravelMinutes: number;
  payableTravelMinutes: number;
  waitingMinutes: number;
  payableWaitingMinutes: number;
  unclassifiedFieldMinutes: number;
  totalPayableAdditionMinutes: number;
}

/**
 * Computes mutually exclusive daily durations for office work, on-site field work,
 * transit/travel, waiting time, and unapproved/non-payable field segments.
 * Guaranteed never to double-count overlapping segments across categories.
 */
export function computeFieldTimeBreakdown(params: {
  sessions: FieldSessionSlice[];
  fallbackWorkMinutes: number;
  defaultWorkMode?: string | null;
  fieldPolicy?: FieldPolicyConfig | null;
}): FieldTimeBreakdownResult {
  const policy = params.fieldPolicy ?? DEFAULT_FIELD_POLICY_CONFIG;
  const closed = (params.sessions || []).filter(
    (s) => s.endedAt && s.endedAt.getTime() > s.startedAt.getTime(),
  );

  const breakIntervals = mergeMsIntervals(
    closed
      .filter((s) => s.sessionType.toUpperCase() === 'BREAK')
      .map((s) => ({ startMs: s.startedAt.getTime(), endMs: s.endedAt!.getTime() })),
  );

  const rawFieldWork = closed
    .filter((s) => {
      const t = s.sessionType.toUpperCase();
      const wm = String(s.workMode || '').toUpperCase();
      return t === 'FIELD' || ((t === 'WORK' || t === 'REMOTE') && wm === 'FIELD');
    })
    .map((s) => ({ startMs: s.startedAt.getTime(), endMs: s.endedAt!.getTime() }));

  const fieldWorkNet = subtractMsIntervals(rawFieldWork, breakIntervals);

  const rawOffice = closed
    .filter((s) => {
      const t = s.sessionType.toUpperCase();
      const wm = String(s.workMode || '').toUpperCase();
      return (t === 'WORK' || t === 'REMOTE') && wm !== 'FIELD';
    })
    .map((s) => ({ startMs: s.startedAt.getTime(), endMs: s.endedAt!.getTime() }));

  // Field sessions take priority over office/remote if overlapping identically
  const officeNet = subtractMsIntervals(rawOffice, [...breakIntervals, ...fieldWorkNet]);

  const coreWorkUnion = mergeMsIntervals([...fieldWorkNet, ...officeNet]);

  let fieldWorkMinutes = sumMsIntervalsMinutes(fieldWorkNet);
  let officeMinutes = sumMsIntervalsMinutes(officeNet);

  // Fallback when record has aggregate workMinutes without closed WORK/FIELD session rows
  if (fieldWorkMinutes === 0 && officeMinutes === 0 && params.fallbackWorkMinutes > 0) {
    if (String(params.defaultWorkMode || '').toUpperCase() === 'FIELD') {
      fieldWorkMinutes = params.fallbackWorkMinutes;
    } else {
      officeMinutes = params.fallbackWorkMinutes;
    }
  }

  // Chronological check so initial commute before first work/field session can be excluded
  const firstWorkOrVisitMs =
    coreWorkUnion.length > 0
      ? coreWorkUnion[0].startMs
      : Number.POSITIVE_INFINITY;

  const travelSessions = closed
    .filter((s) => s.sessionType.toUpperCase() === 'TRAVEL')
    .sort((a, b) => a.startedAt.getTime() - b.startedAt.getTime());

  const rawTravelIntervals = subtractMsIntervals(
    travelSessions.map((s) => ({ startMs: s.startedAt.getTime(), endMs: s.endedAt!.getTime() })),
    [...breakIntervals, ...coreWorkUnion],
  );
  const rawTravelMinutes = sumMsIntervalsMinutes(rawTravelIntervals);

  const eligibleTravelIntervalsRaw = travelSessions
    .filter((s) => {
      if (s.isPayableTravel === false) return false;
      const isCommuteNote = /COMMUTE/i.test(String(s.notes || ''));
      if (policy.autoExcludeCommute && isCommuteNote) return false;
      if (policy.travelTimePayableMode === 'NON_PAYABLE') return false;
      if (policy.travelTimePayableMode === 'BETWEEN_SITES_ONLY') {
        // Inter-site travel occurs after at least one site/work session has started
        // OR explicitly carries a target fieldVisitId
        const isAfterFirstWork = s.startedAt.getTime() >= firstWorkOrVisitMs;
        return Boolean(s.fieldVisitId) || isAfterFirstWork;
      }
      return true;
    })
    .map((s) => ({ startMs: s.startedAt.getTime(), endMs: s.endedAt!.getTime() }));

  const eligibleTravelNet = subtractMsIntervals(eligibleTravelIntervalsRaw, [
    ...breakIntervals,
    ...coreWorkUnion,
  ]);
  const uncappedPayableTravel = sumMsIntervalsMinutes(eligibleTravelNet);
  const payableTravelMinutes =
    policy.travelTimePayableMode === 'NON_PAYABLE'
      ? 0
      : policy.maxDailyTravelMinutes !== null && policy.maxDailyTravelMinutes >= 0
        ? Math.min(uncappedPayableTravel, policy.maxDailyTravelMinutes)
        : uncappedPayableTravel;

  // Waiting time: exclude BREAK, core work, AND travel so zero double-counting
  const waitingSessions = closed.filter((s) => s.sessionType.toUpperCase() === 'WAITING');
  const waitingNet = subtractMsIntervals(
    waitingSessions.map((s) => ({ startMs: s.startedAt.getTime(), endMs: s.endedAt!.getTime() })),
    [...breakIntervals, ...coreWorkUnion, ...rawTravelIntervals],
  );
  const waitingMinutes = sumMsIntervalsMinutes(waitingNet);
  const payableWaitingMinutes = policy.waitingTimePayable ? waitingMinutes : 0;

  const nonPayableTravel = Math.max(0, rawTravelMinutes - payableTravelMinutes);
  const nonPayableWaiting = Math.max(0, waitingMinutes - payableWaitingMinutes);
  const unclassifiedFieldMinutes = nonPayableTravel + nonPayableWaiting;

  return {
    officeMinutes,
    fieldWorkMinutes,
    rawTravelMinutes,
    payableTravelMinutes,
    waitingMinutes,
    payableWaitingMinutes,
    unclassifiedFieldMinutes,
    totalPayableAdditionMinutes: payableTravelMinutes + payableWaitingMinutes,
  };
}

export function haversineDistanceMeters(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number,
): number {
  const R = 6371000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function isPointInPolygon(
  lat: number,
  lng: number,
  polygon: Array<[number, number]>,
): boolean {
  if (!Array.isArray(polygon) || polygon.length < 3) return false;
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const xi = polygon[i][0];
    const yi = polygon[i][1];
    const xj = polygon[j][0];
    const yj = polygon[j][1];
    const intersects = yi > lng !== yj > lng && lat < ((xj - xi) * (lng - yi)) / (yj - yi) + xi;
    if (intersects) inside = !inside;
  }
  return inside;
}

export function distanceToGeofenceMeters(params: {
  lat: number;
  lng: number;
  shape: 'CIRCLE' | 'POLYGON' | string;
  centerLat: number;
  centerLng: number;
  radiusMeters: number;
  polygon?: unknown;
  toleranceMeters?: number;
}): { inside: boolean; distanceFromCenterMeters: number; edgeGapMeters: number } {
  const tol = Math.max(0, params.toleranceMeters ?? 0);
  const dist = haversineDistanceMeters(params.lat, params.lng, params.centerLat, params.centerLng);
  if (String(params.shape || 'CIRCLE').toUpperCase() === 'POLYGON' && Array.isArray(params.polygon)) {
    const verts = params.polygon.filter(
      (v): v is [number, number] =>
        Array.isArray(v) && v.length >= 2 && Number.isFinite(Number(v[0])) && Number.isFinite(Number(v[1])),
    );
    if (verts.length >= 3) {
      const inside = isPointInPolygon(params.lat, params.lng, verts);
      return {
        inside,
        distanceFromCenterMeters: Math.round(dist * 10) / 10,
        edgeGapMeters: inside ? 0 : Math.round(dist * 10) / 10,
      };
    }
  }
  const effectiveRadius = Math.max(1, params.radiusMeters) + tol;
  const inside = dist <= effectiveRadius;
  return {
    inside,
    distanceFromCenterMeters: Math.round(dist * 10) / 10,
    edgeGapMeters: inside ? 0 : Math.round((dist - effectiveRadius) * 10) / 10,
  };
}

function hhmmInTimezone(at: Date, timeZone?: string | null): string {
  try {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: timeZone || 'UTC',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(at);
    const hh = parts.find((p) => p.type === 'hour')?.value ?? '00';
    const mm = parts.find((p) => p.type === 'minute')?.value ?? '00';
    return `${hh}:${mm}`;
  } catch {
    return at.toISOString().slice(11, 16);
  }
}

function isHhmmInsideWindow(current: string, start?: string | null, end?: string | null): boolean {
  if (!start || !end) return true;
  if (end >= start) {
    return current >= start && current <= end;
  }
  // Overnight daily authorization window (e.g. 22:00 -> 06:00)
  return current >= start || current <= end;
}

export interface TemporaryAuthGeofenceCandidate {
  id: string;
  label: string;
  authorizationType: string;
  shape: string;
  latitude: number;
  longitude: number;
  radiusMeters: number;
  polygon?: unknown;
  validFrom: Date | string;
  validTo: Date | string;
  dailyWindowStart?: string | null;
  dailyWindowEnd?: string | null;
  status: string;
  locationId?: string | null;
  projectId?: string | null;
  taskId?: string | null;
}

export interface GeofenceAuthorizationEvaluation {
  matched: boolean;
  authorizationId: string | null;
  label: string | null;
  locationId: string | null;
  distanceMeters: number | null;
  deniedReason:
    | null
    | 'PENDING_APPROVAL'
    | 'EXPIRED'
    | 'REVOKED'
    | 'OUTSIDE_TIME_WINDOW'
    | 'OUTSIDE_GEOFENCE';
}

export function evaluateTemporaryGeofenceAuthorizations(params: {
  latitude: number;
  longitude: number;
  at: Date;
  timeZone?: string | null;
  toleranceMeters?: number;
  candidates: TemporaryAuthGeofenceCandidate[];
}): GeofenceAuthorizationEvaluation {
  const hhmm = hhmmInTimezone(params.at, params.timeZone);
  const atMs = params.at.getTime();
  let nearestOutsideDist: number | null = null;
  let softDenyReason: GeofenceAuthorizationEvaluation['deniedReason'] = null;

  for (const auth of params.candidates) {
    const geom = distanceToGeofenceMeters({
      lat: params.latitude,
      lng: params.longitude,
      shape: auth.shape,
      centerLat: auth.latitude,
      centerLng: auth.longitude,
      radiusMeters: auth.radiusMeters,
      polygon: auth.polygon,
      toleranceMeters: params.toleranceMeters,
    });
    if (nearestOutsideDist === null || geom.distanceFromCenterMeters < nearestOutsideDist) {
      nearestOutsideDist = geom.distanceFromCenterMeters;
    }

    if (!geom.inside) continue;

    const status = String(auth.status || '').toUpperCase();
    if (status === 'REVOKED' || status === 'REJECTED') {
      softDenyReason = softDenyReason || 'REVOKED';
      continue;
    }
    if (status === 'PENDING_APPROVAL') {
      softDenyReason = softDenyReason || 'PENDING_APPROVAL';
      continue;
    }
    if (status !== 'ACTIVE') {
      softDenyReason = softDenyReason || 'EXPIRED';
      continue;
    }

    const fromMs = new Date(auth.validFrom).getTime();
    const toMs = new Date(auth.validTo).getTime();
    if (atMs < fromMs || atMs > toMs) {
      softDenyReason = 'EXPIRED';
      continue;
    }

    if (!isHhmmInsideWindow(hhmm, auth.dailyWindowStart, auth.dailyWindowEnd)) {
      softDenyReason = 'OUTSIDE_TIME_WINDOW';
      continue;
    }

    return {
      matched: true,
      authorizationId: auth.id,
      label: auth.label,
      locationId: auth.locationId ?? null,
      distanceMeters: geom.distanceFromCenterMeters,
      deniedReason: null,
    };
  }

  return {
    matched: false,
    authorizationId: null,
    label: null,
    locationId: null,
    distanceMeters: nearestOutsideDist,
    deniedReason: softDenyReason || (params.candidates.length > 0 ? 'OUTSIDE_GEOFENCE' : null),
  };
}

export type FieldAvailabilityState =
  | 'WORKING_OFFICE'
  | 'WORKING_REMOTE'
  | 'WORKING_CLIENT_SITE'
  | 'FIELD_DUTY_ACTIVE'
  | 'TRAVELLING'
  | 'ON_BREAK'
  | 'VISIT_COMPLETED'
  | 'AWAITING_NEXT_VISIT'
  | 'LOCATION_UNAVAILABLE'
  | 'OFFLINE'
  | 'CHECKED_OUT'
  | 'EXCEPTION_REVIEW'
  | 'NOT_CHECKED_IN';

/**
 * Classifies live field/office availability from authoritative attendance session, visit,
 * exception, and optional Location Intelligence freshness.
 * Never classifies LOCATION_UNAVAILABLE as absent or non-working when checked in!
 */
export function classifyFieldAvailabilityState(params: {
  hasCheckedIn: boolean;
  hasCheckedOut: boolean;
  openSessionType?: string | null;
  workMode?: string | null;
  activeVisitStatus?: string | null;
  completedVisitTodayCount?: number;
  upcomingVisitCount?: number;
  hasOpenExceptionOrReview?: boolean;
  isOfflinePending?: boolean;
  trackingEnabledForEmployee?: boolean;
  locationPermissionState?: 'GRANTED' | 'DENIED' | 'UNAVAILABLE' | 'NOT_APPLICABLE' | null;
  lastPointAgeSeconds?: number | null;
}): FieldAvailabilityState {
  if (params.hasOpenExceptionOrReview) {
    return 'EXCEPTION_REVIEW';
  }
  if (!params.hasCheckedIn) {
    if (params.isOfflinePending) return 'OFFLINE';
    return 'NOT_CHECKED_IN';
  }
  if (params.hasCheckedOut) {
    if ((params.completedVisitTodayCount ?? 0) > 0 && (params.upcomingVisitCount ?? 0) === 0) {
      return 'VISIT_COMPLETED';
    }
    return 'CHECKED_OUT';
  }

  const sessType = String(params.openSessionType || '').toUpperCase();
  const mode = String(params.workMode || 'ON_SITE').toUpperCase();
  const visitStatus = String(params.activeVisitStatus || '').toUpperCase();

  if (sessType === 'BREAK') return 'ON_BREAK';
  if (sessType === 'TRAVEL' || visitStatus === 'IN_TRANSIT') return 'TRAVELLING';
  if (params.isOfflinePending) return 'OFFLINE';

  if (visitStatus === 'CHECKED_IN') return 'WORKING_CLIENT_SITE';

  if (mode === 'FIELD' || sessType === 'FIELD') {
    // Only report LOCATION_UNAVAILABLE as an explicit telemetry qualifier when tracking IS required/enabled
    // AND GPS permission is missing or stale (> 15m), never equating it with absence!
    if (
      params.trackingEnabledForEmployee &&
      (params.locationPermissionState === 'DENIED' ||
        params.locationPermissionState === 'UNAVAILABLE' ||
        (params.lastPointAgeSeconds !== null &&
          params.lastPointAgeSeconds !== undefined &&
          params.lastPointAgeSeconds > 900))
    ) {
      return 'LOCATION_UNAVAILABLE';
    }
    if ((params.completedVisitTodayCount ?? 0) > 0 && (params.upcomingVisitCount ?? 0) > 0) {
      return 'AWAITING_NEXT_VISIT';
    }
    return 'FIELD_DUTY_ACTIVE';
  }

  if (mode === 'REMOTE' || sessType === 'REMOTE') {
    return 'WORKING_REMOTE';
  }

  return 'WORKING_OFFICE';
}

export type FieldAnomalyCode =
  | 'OUTSIDE_AUTHORIZED_LOCATION'
  | 'MISSING_VISIT_CONFIRMATION'
  | 'UNEXPECTED_LOCATION_CHANGE'
  | 'MISSING_DEPARTURE_EVIDENCE'
  | 'TRACKING_GAP'
  | 'STALE_OR_INVALID_LOCATION'
  | 'CONFLICTING_VISIT_TIMESTAMPS'
  | 'OVERLAPPING_FIELD_VISITS'
  | 'UNAPPROVED_TEMP_LOCATION'
  | 'OFFLINE_SYNC_CONFLICT';

export interface FieldAnomalyFinding {
  code: FieldAnomalyCode;
  severity: 'LOW' | 'MEDIUM' | 'HIGH';
  employeeId: string;
  visitId?: string | null;
  attendanceRecordId?: string | null;
  message: string;
}

export function detectFieldVisitAnomalies(params: {
  employeeId: string;
  visits: Array<{
    id: string;
    title: string;
    status: string;
    plannedArrivalAt: Date;
    plannedDepartureAt: Date | null;
    actualArrivalAt: Date | null;
    actualDepartureAt: Date | null;
    checkInInsideGeofence: boolean | null;
    attendanceRecordId: string | null;
  }>;
  pendingPlaceVisitsCount?: number;
  unreviewedGapCount?: number;
  unapprovedTempAuthCount?: number;
  offlineConflictCount?: number;
  now?: Date;
}): FieldAnomalyFinding[] {
  const now = params.now || new Date();
  const findings: FieldAnomalyFinding[] = [];
  const visits = [...params.visits].sort(
    (a, b) => a.plannedArrivalAt.getTime() - b.plannedArrivalAt.getTime(),
  );

  for (const v of visits) {
    if (v.actualArrivalAt && v.actualDepartureAt && v.actualDepartureAt.getTime() < v.actualArrivalAt.getTime()) {
      findings.push({
        code: 'CONFLICTING_VISIT_TIMESTAMPS',
        severity: 'HIGH',
        employeeId: params.employeeId,
        visitId: v.id,
        attendanceRecordId: v.attendanceRecordId,
        message: `Visit "${v.title}" has departure timestamp earlier than arrival timestamp.`,
      });
    }
    if (v.checkInInsideGeofence === false) {
      findings.push({
        code: 'OUTSIDE_AUTHORIZED_LOCATION',
        severity: 'MEDIUM',
        employeeId: params.employeeId,
        visitId: v.id,
        attendanceRecordId: v.attendanceRecordId,
        message: `Check-in for visit "${v.title}" was captured outside the authorized geofence.`,
      });
    }
    if (
      v.status === 'CHECKED_IN' &&
      v.plannedDepartureAt &&
      now.getTime() - v.plannedDepartureAt.getTime() > 90 * 60_000
    ) {
      findings.push({
        code: 'MISSING_DEPARTURE_EVIDENCE',
        severity: 'MEDIUM',
        employeeId: params.employeeId,
        visitId: v.id,
        attendanceRecordId: v.attendanceRecordId,
        message: `Visit "${v.title}" exceeded planned departure by over 90 minutes without checkout confirmation.`,
      });
    }
    if (
      v.status === 'SCHEDULED' &&
      now.getTime() - v.plannedArrivalAt.getTime() > 60 * 60_000
    ) {
      findings.push({
        code: 'MISSING_VISIT_CONFIRMATION',
        severity: 'LOW',
        employeeId: params.employeeId,
        visitId: v.id,
        attendanceRecordId: v.attendanceRecordId,
        message: `Scheduled visit "${v.title}" is over 60 minutes past planned arrival without check-in.`,
      });
    }
  }

  // Overlap check across completed/active actual visit windows
  const timed = visits.filter((v) => v.actualArrivalAt && v.actualDepartureAt);
  for (let i = 1; i < timed.length; i += 1) {
    const prev = timed[i - 1];
    const curr = timed[i];
    if (curr.actualArrivalAt!.getTime() < prev.actualDepartureAt!.getTime()) {
      findings.push({
        code: 'OVERLAPPING_FIELD_VISITS',
        severity: 'HIGH',
        employeeId: params.employeeId,
        visitId: curr.id,
        attendanceRecordId: curr.attendanceRecordId,
        message: `Visit "${curr.title}" overlaps chronologically with "${prev.title}".`,
      });
    }
  }

  if ((params.pendingPlaceVisitsCount ?? 0) > 0) {
    findings.push({
      code: 'MISSING_VISIT_CONFIRMATION',
      severity: 'LOW',
      employeeId: params.employeeId,
      message: `${params.pendingPlaceVisitsCount} detected site stay(s) have not been confirmed against a work visit.`,
    });
  }
  if ((params.unreviewedGapCount ?? 0) > 0) {
    findings.push({
      code: 'TRACKING_GAP',
      severity: 'LOW',
      employeeId: params.employeeId,
      message: `${params.unreviewedGapCount} pending location tracking gap report(s) awaiting review.`,
    });
  }
  if ((params.unapprovedTempAuthCount ?? 0) > 0) {
    findings.push({
      code: 'UNAPPROVED_TEMP_LOCATION',
      severity: 'MEDIUM',
      employeeId: params.employeeId,
      message: `${params.unapprovedTempAuthCount} temporary site authorization request(s) pending supervisor approval.`,
    });
  }
  if ((params.offlineConflictCount ?? 0) > 0) {
    findings.push({
      code: 'OFFLINE_SYNC_CONFLICT',
      severity: 'MEDIUM',
      employeeId: params.employeeId,
      message: `${params.offlineConflictCount} offline punch/visit sync conflict(s) flagged for review.`,
    });
  }

  return findings;
}
