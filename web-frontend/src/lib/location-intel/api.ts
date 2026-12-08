import { apiClient, apiDownloadBlob } from '@/lib/api/client';

export * from './geo-math';

export type LiveStatus = 'MOVING' | 'STATIONARY' | 'OFFLINE' | 'PAUSED' | 'UNAVAILABLE' | 'OUTSIDE_SCHEDULE';

export interface ModuleState {
  platformEnabled: boolean;
  workspaceAllowed: boolean;
  workspaceEnabled: boolean;
  active: boolean;
}

export interface MapConfig {
  provider: 'NONE' | 'XYZ' | 'GOOGLE_MAPS';
  tileUrlTemplate: string | null;
  attribution: string | null;
  /** GOOGLE_MAPS only: referrer-restricted browser key and optional cloud Map ID */
  browserApiKey?: string | null;
  mapId?: string | null;
  /** Google place search and estimated routes are offered (only on a Google map) */
  places?: boolean;
  estimatedRoutes?: boolean;
  /** Tiles to use if Google fails to load */
  fallback?: { provider: 'XYZ'; tileUrlTemplate: string; attribution: string } | null;
  /** Why Google is not used although the platform selected it */
  reason?: string | null;
}

export interface EstimatedRoute {
  fromAt: string;
  toAt: string;
  path: Array<[number, number]>;
  distanceMeters: number | null;
  durationSeconds: number | null;
  label: string;
}

export interface WorkspaceConfig {
  enabled: boolean;
  googleMapsEnabled: boolean;
  estimatedRoutesEnabled: boolean;
  movingIntervalSeconds: number;
  stationaryIntervalSeconds: number;
  staleAfterSeconds: number;
  maxAccuracyMeters: number;
  retentionDays: number;
  effectiveRetentionDays: number;
  stopRadiusMeters: number;
  stopMinMinutes: number;
  allowEmployeePause: boolean;
  heatmapEnabled: boolean;
  managerVisibility: 'SCOPE' | 'ADMINS_ONLY';
  disclosureText: string;
  disclosureVersion: number;
  updatedAt: string;
}

export interface ConfigResponse {
  module: ModuleState;
  config: WorkspaceConfig;
  platformLimits: { maxRetentionDays: number; minIntervalSeconds: number };
  map: MapConfig;
  canManage: boolean;
}

export interface PersonInfo {
  userId: string;
  name: string;
  avatarUrl: string | null;
  departments: Array<{ id: string; name: string }>;
}

export interface LivePerson extends PersonInfo {
  status: LiveStatus;
  stale: boolean;
  lowAccuracy: boolean;
  location: {
    latitude: number;
    longitude: number;
    accuracyMeters: number;
    speedMps: number | null;
    headingDeg: number | null;
    recordedAt: string;
    source: string | null;
    flags: string[];
  } | null;
  batteryPct: number | null;
  isCharging: boolean | null;
  deviceStatus: string | null;
  lastSyncAt: string | null;
  policyName: string | null;
  pauseReason: string | null;
}

export interface StatusCounts {
  moving: number;
  stationary: number;
  offline: number;
  paused: number;
  unavailable: number;
  outsideSchedule: number;
}

export interface LiveResponse {
  generatedAt: string;
  staleAfterSeconds: number;
  maxAccuracyMeters: number;
  counts: StatusCounts;
  people: LivePerson[];
}

export interface HistoryPoint {
  id: string;
  t: string;
  lat: number;
  lng: number;
  acc: number;
  speed: number | null;
  heading: number | null;
  battery: number | null;
  source: string;
  flags: string[];
}

export type TimelineItem =
  | { kind: 'STOP'; startedAt: string; endedAt: string; durationSeconds: number; latitude: number; longitude: number; pointCount: number }
  | {
      kind: 'JOURNEY';
      startedAt: string;
      endedAt: string;
      durationSeconds: number;
      distanceMeters: number;
      pointCount: number;
      path: Array<[number, number]>;
      from: { latitude: number; longitude: number };
      to: { latitude: number; longitude: number };
    }
  | {
      kind: 'MISSING';
      fromAt: string;
      toAt: string;
      durationSeconds: number;
      before: { latitude: number; longitude: number };
      after: { latitude: number; longitude: number };
    };

export interface HistoryResponse {
  person: PersonInfo | null;
  range: { from: string; to: string };
  truncated: boolean;
  settings: { maxAccuracyMeters: number; stopRadiusMeters: number; stopMinMinutes: number };
  points: HistoryPoint[];
  timeline: {
    items: TimelineItem[];
    totals: {
      distanceMeters: number;
      journeys: number;
      stops: number;
      stopSeconds: number;
      movingSeconds: number;
      missingSeconds: number;
      recordedPoints: number;
      usablePoints: number;
      lowAccuracyPoints: number;
      flaggedPoints: number;
    };
  };
  visits: Array<{
    id: string;
    placeId: string;
    placeName: string;
    placeKind: string;
    enteredAt: string;
    exitedAt: string | null;
    lastSeenAt: string;
    durationSeconds: number | null;
    status: string;
    insideWorkingHours: boolean | null;
  }>;
  geofenceEvents: Array<{ id: string; type: string; placeId: string; placeName: string | null; occurredAt: string; accuracyMeters: number | null }>;
  gapReports: Array<{ id: string; fromAt: string; toAt: string; reason: string; note: string | null; status: string; reviewNote: string | null }>;
  attendanceStamps: Array<{
    id: string;
    phase: string;
    recordedAt: string;
    latitude: number | null;
    longitude: number | null;
    accuracyMeters: number | null;
    placeName: string | null;
    insidePlace: boolean | null;
    distanceMeters: number | null;
  }>;
}

export interface TrackingDecision {
  moduleActive: boolean;
  eligible: boolean;
  policy: {
    id: string;
    name: string;
    description: string | null;
    scheduleType: string;
    schedule: { timezone?: string | null; windows: Array<{ day: number; start: string; end: string }> } | null;
    movingIntervalSeconds: number;
    stationaryIntervalSeconds: number;
    matchedBy: 'MEMBER' | 'DEPARTMENT' | 'ROLE';
  } | null;
  consent: { status: 'GRANTED' | 'WITHDRAWN' | 'NONE'; version: number | null; current: boolean; decidedAt: string | null };
  disclosure: { version: number; text: string };
  paused: boolean;
  authorisedNow: boolean;
  reason: string | null;
  timezone: string;
}

export interface MeResponse {
  tracking: TrackingDecision;
  liveStatus: LiveStatus;
  stale: boolean;
  settings: {
    movingIntervalSeconds: number;
    stationaryIntervalSeconds: number;
    maxAccuracyMeters: number;
    retentionDays: number;
    allowEmployeePause: boolean;
    managerVisibility: string;
  };
  lastReading: { recordedAt: string; latitude: number | null; longitude: number | null; accuracyMeters: number | null; source: string | null } | null;
  lastSyncAt: string | null;
  deviceStatus: string | null;
  pausedReason: string | null;
  readingsLast24h: number;
  pendingGapReports: number;
  serverTime: string;
}

export interface Place {
  id: string;
  name: string;
  kind: string;
  address: string | null;
  shape: 'CIRCLE' | 'POLYGON';
  latitude: number;
  longitude: number;
  radiusMeters: number;
  polygon: Array<[number, number]> | null;
  geofenceEnabled: boolean;
  dwellMinutes: number | null;
  notifyOnEntry: boolean;
  notifyOnExit: boolean;
  notifyOnDwell: boolean;
  workingHours: { timezone?: string | null; windows: Array<{ day: number; start: string; end: string }> } | null;
  minAccuracyMeters: number | null;
  projectId: string | null;
  clientId: string | null;
  googlePlaceId: string | null;
  referenceCode?: string | null;
  status?: string;
  effectiveFrom?: string | null;
  effectiveTo?: string | null;
  permittedMethods?: string[] | null;
  assignedDepartmentIds?: string[];
  assignedEmployeeIds?: string[];
  isTemporary?: boolean;
  isRemoteAuthorized?: boolean;
  notes: string | null;
  archivedAt: string | null;
  version: number;
}

export interface Policy {
  id: string;
  name: string;
  description: string | null;
  scheduleType: string;
  schedule: { timezone?: string | null; windows: Array<{ day: number; start: string; end: string }> } | null;
  movingIntervalSeconds: number | null;
  stationaryIntervalSeconds: number | null;
  priority: number;
  isActive: boolean;
  archivedAt: string | null;
  version: number;
  assignments: Array<{ id: string; targetType: 'MEMBER' | 'DEPARTMENT' | 'ROLE'; targetId: string }>;
}

export interface Dashboard {
  range: { from: string; to: string };
  comparisonRange: { from: string; to: string };
  counts: StatusCounts & { tracked: number };
  totals: {
    distanceMeters: number;
    journeys: number;
    stops: number;
    movingSeconds: number;
    missingSeconds: number;
    siteVisits: number;
    averageVisitSeconds: number | null;
    geofenceEvents: number;
    pendingExceptions: number;
    suspiciousReadings: number;
  };
  previousTotals: { distanceMeters: number; journeys: number; stops: number; movingSeconds: number };
  perPerson: Array<{
    userId: string;
    name: string;
    departments: Array<{ id: string; name: string }>;
    status: LiveStatus;
    distanceMeters: number;
    journeys: number;
    stops: number;
    movingSeconds: number;
    missingSeconds: number;
    siteVisits: number;
    truncated: boolean;
  }>;
  perDepartment: Array<{ departmentId: string; name: string; people: number; distanceMeters: number; journeys: number; visits: number }>;
  topPlaces: Array<{ placeId: string; name: string; kind: string; visits: number; people: number; averageSeconds: number | null }>;
  frequentStopAreas: Array<{ latitude: number; longitude: number; stops: number; totalSeconds: number; people: number }>;
  recentEvents: Array<{ id: string; type: string; userId: string; name: string; placeId: string; placeName: string | null; occurredAt: string }>;
  heatmapAvailable: boolean;
}

export interface GapReport {
  id: string;
  userId: string;
  fromAt: string;
  toAt: string;
  reason: string;
  note: string | null;
  status: 'PENDING' | 'ACCEPTED' | 'REJECTED';
  reviewNote: string | null;
  createdAt: string;
  person?: PersonInfo | null;
}

const base = (ws: string) => `/workspaces/${ws}/location-intelligence`;
const qs = (q: Record<string, string | undefined | null>) => {
  const p = new URLSearchParams();
  Object.entries(q).forEach(([k, v]) => v && p.set(k, v));
  const s = p.toString();
  return s ? `?${s}` : '';
};
const json = (body: unknown) => ({ body: JSON.stringify(body) });

export const locationApi = {
  config: (ws: string) => apiClient<ConfigResponse>(`${base(ws)}/config`),
  updateConfig: (ws: string, body: Partial<WorkspaceConfig> & { expectedUpdatedAt?: string }) =>
    apiClient<ConfigResponse>(`${base(ws)}/config`, { method: 'PUT', ...json(body) }),
  me: (ws: string) => apiClient<MeResponse>(`${base(ws)}/me`),
  myHistory: (ws: string, from: string, to: string) => apiClient<HistoryResponse>(`${base(ws)}/me/history${qs({ from, to })}`),
  consent: (ws: string, granted: boolean, disclosureVersion: number) =>
    apiClient<TrackingDecision>(`${base(ws)}/me/consent`, { method: 'POST', ...json({ granted, disclosureVersion, platform: 'web' }) }),
  pause: (ws: string, reason?: string) => apiClient<TrackingDecision>(`${base(ws)}/me/pause`, { method: 'POST', ...json({ reason }) }),
  resume: (ws: string) => apiClient<TrackingDecision>(`${base(ws)}/me/resume`, { method: 'POST', ...json({}) }),
  myGaps: (ws: string) => apiClient<GapReport[]>(`${base(ws)}/me/gaps`),
  reportGap: (ws: string, body: { fromAt: string; toAt: string; reason: string; note?: string }) =>
    apiClient<GapReport>(`${base(ws)}/me/gaps`, { method: 'POST', ...json(body) }),
  live: (ws: string, q: { departmentId?: string; search?: string; status?: string } = {}) => apiClient<LiveResponse>(`${base(ws)}/live${qs(q)}`),
  history: (ws: string, userId: string, from: string, to: string) =>
    apiClient<HistoryResponse>(`${base(ws)}/people/${userId}/history${qs({ from, to })}`),
  erase: (ws: string, userId: string, reason: string) =>
    apiClient<{ erased: Record<string, number> }>(`${base(ws)}/people/${userId}/erase`, { method: 'POST', ...json({ reason }) }),
  dashboard: (ws: string, q: { from?: string; to?: string; departmentId?: string }) => apiClient<Dashboard>(`${base(ws)}/dashboard${qs(q)}`),
  heatmap: (ws: string, q: { from?: string; to?: string; departmentId?: string }) =>
    apiClient<{ range: { from: string; to: string }; cells: Array<{ latitude: number; longitude: number; count: number }> }>(`${base(ws)}/heatmap${qs(q)}`),
  /** Downloads a CSV/PDF report without putting the session token in an address */
  download: async (ws: string, q: { type: string; format: string; from?: string; to?: string; departmentId?: string }) => {
    const { blob } = await apiDownloadBlob(`${base(ws)}/reports/export${qs(q)}`);
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `location-${q.type.toLowerCase()}-${new Date().toISOString().slice(0, 10)}.${q.format}`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2_000);
  },
  policies: (ws: string, includeArchived = false) => apiClient<Policy[]>(`${base(ws)}/policies${includeArchived ? '?includeArchived=true' : ''}`),
  createPolicy: (ws: string, body: Record<string, unknown>) => apiClient<Policy>(`${base(ws)}/policies`, { method: 'POST', ...json(body) }),
  updatePolicy: (ws: string, id: string, body: Record<string, unknown>) =>
    apiClient<Policy>(`${base(ws)}/policies/${id}`, { method: 'PATCH', ...json(body) }),
  places: (ws: string, includeArchived = false) => apiClient<Place[]>(`${base(ws)}/places${includeArchived ? '?includeArchived=true' : ''}`),
  createPlace: (ws: string, body: Record<string, unknown>) => apiClient<Place>(`${base(ws)}/places`, { method: 'POST', ...json(body) }),
  updatePlace: (ws: string, id: string, body: Record<string, unknown>) => apiClient<Place>(`${base(ws)}/places/${id}`, { method: 'PATCH', ...json(body) }),
  gaps: (ws: string, status?: string) => apiClient<GapReport[]>(`${base(ws)}/gaps${qs({ status })}`),
  reviewGap: (ws: string, id: string, decision: 'ACCEPTED' | 'REJECTED', note?: string) =>
    apiClient<GapReport>(`${base(ws)}/gaps/${id}`, { method: 'PATCH', ...json({ decision, note }) }),
  mapConfig: (ws: string) => apiClient<MapConfig>(`${base(ws)}/map-config`),
  googleAutocomplete: (ws: string, input: string, sessionToken: string, near?: { latitude: number; longitude: number } | null) =>
    apiClient<{ attribution: string; suggestions: Array<{ placeId: string; primary: string; secondary: string }> }>(
      `${base(ws)}/places/google/autocomplete${qs({ input, sessionToken, latitude: near ? String(near.latitude) : undefined, longitude: near ? String(near.longitude) : undefined })}`,
    ),
  googleDetails: (ws: string, placeId: string, sessionToken: string) =>
    apiClient<{ attribution: string; placeId: string; name: string | null; address: string | null; latitude: number; longitude: number }>(
      `${base(ws)}/places/google/details${qs({ placeId, sessionToken })}`,
    ),
  estimatedRoutes: (ws: string, userId: string, from: string, to: string) =>
    apiClient<{ attribution: string; note: string; routes: EstimatedRoute[]; gaps: number; unavailable: number }>(
      `${base(ws)}/people/${userId}/estimated-routes${qs({ from, to })}`,
    ),
  geocode: (ws: string, latitude: number, longitude: number) =>
    apiClient<{ label: string | null; provider: string; cached: boolean; unavailableReason?: string; attribution?: string }>(
      `${base(ws)}/geocode${qs({ latitude: String(latitude), longitude: String(longitude) })}`,
    ),
};

export const platformLocationApi = {
  config: () => apiClient<any>(`/platform/location-intelligence/config`),
  availability: (body: Record<string, unknown>) => apiClient<any>(`/platform/location-intelligence/availability`, { method: 'PUT', ...json(body) }),
  providers: (body: Record<string, unknown>) => apiClient<any>(`/platform/location-intelligence/providers`, { method: 'PUT', ...json(body) }),
  testGeocoding: () => apiClient<{ ok: boolean; label: string | null; detail: string }>(`/platform/location-intelligence/providers/test-geocoding`, { method: 'POST' }),
  workspaces: (search?: string) => apiClient<any>(`/platform/location-intelligence/workspaces${qs({ search })}`),
  setWorkspace: (workspaceId: string, allowed: boolean, note?: string) =>
    apiClient<any>(`/platform/location-intelligence/workspaces/${workspaceId}`, { method: 'PUT', ...json({ allowed, note }) }),
  usage: () => apiClient<any>(`/platform/location-intelligence/usage`),
  runRetention: () => apiClient<any>(`/platform/location-intelligence/retention/run`, { method: 'POST' }),
  testGoogle: (service: string) =>
    apiClient<{ service: string; ok: boolean; detail: string }>(`/platform/location-intelligence/providers/test-google`, { method: 'POST', ...json({ service }) }),
};
