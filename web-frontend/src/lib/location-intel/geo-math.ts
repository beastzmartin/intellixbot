/**
 * Pure map math for the Location Intelligence screens (no React, no app imports, unit-tested).
 * Web Mercator "world pixels" at zoom z: the world is 256 * 2^z pixels wide.
 */

export const TILE = 256;
export const MAX_LAT = 85.05112878;

export interface LatLng {
  latitude: number;
  longitude: number;
}

export function project(lat: number, lng: number, zoom: number): { x: number; y: number } {
  const scale = TILE * 2 ** zoom;
  const clamped = Math.max(-MAX_LAT, Math.min(MAX_LAT, lat));
  const s = Math.sin((clamped * Math.PI) / 180);
  return {
    x: ((lng + 180) / 360) * scale,
    y: (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * scale,
  };
}

export function unproject(x: number, y: number, zoom: number): LatLng {
  const scale = TILE * 2 ** zoom;
  const lng = (x / scale) * 360 - 180;
  const n = Math.PI - (2 * Math.PI * y) / scale;
  const lat = (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));
  return { latitude: lat, longitude: lng };
}

/** Metres per screen pixel at a latitude and zoom. */
export function metersPerPixel(lat: number, zoom: number): number {
  return (156_543.03392 * Math.cos((lat * Math.PI) / 180)) / 2 ** zoom;
}

/** The view (centre + zoom) that fits all points in a box of width × height pixels. */
export function fitView(points: LatLng[], width: number, height: number, padding = 48, maxZoom = 17): { center: LatLng; zoom: number } {
  if (!points.length) return { center: { latitude: 20, longitude: 0 }, zoom: 2 };
  const lats = points.map((p) => p.latitude);
  const lngs = points.map((p) => p.longitude);
  const minLat = Math.min(...lats);
  const maxLat = Math.max(...lats);
  const minLng = Math.min(...lngs);
  const maxLng = Math.max(...lngs);
  const center = { latitude: (minLat + maxLat) / 2, longitude: (minLng + maxLng) / 2 };
  if (points.length === 1 || (maxLat - minLat < 1e-6 && maxLng - minLng < 1e-6)) return { center, zoom: Math.min(15, maxZoom) };
  for (let z = maxZoom; z >= 1; z--) {
    const a = project(maxLat, minLng, z);
    const b = project(minLat, maxLng, z);
    if (b.x - a.x <= width - padding * 2 && b.y - a.y <= height - padding * 2) return { center, zoom: z };
  }
  return { center, zoom: 1 };
}

export interface Cluster<T> {
  key: string;
  latitude: number;
  longitude: number;
  items: T[];
}

/** Grid clustering in screen space: markers closer than `cellPx` at this zoom are grouped. */
export function clusterPoints<T extends { latitude: number; longitude: number }>(items: T[], zoom: number, cellPx = 56): Cluster<T>[] {
  const cells = new Map<string, Cluster<T>>();
  for (const item of items) {
    const p = project(item.latitude, item.longitude, zoom);
    const key = `${Math.floor(p.x / cellPx)}:${Math.floor(p.y / cellPx)}`;
    const c = cells.get(key);
    if (c) {
      c.items.push(item);
      const n = c.items.length;
      c.latitude += (item.latitude - c.latitude) / n;
      c.longitude += (item.longitude - c.longitude) / n;
    } else {
      cells.set(key, { key, latitude: item.latitude, longitude: item.longitude, items: [item] });
    }
  }
  return Array.from(cells.values());
}

/** Tile URLs covering the viewport. Only {z}/{x}/{y} and an optional {s} subdomain are substituted. */
export function visibleTiles(template: string, center: LatLng, zoom: number, width: number, height: number) {
  const z = Math.max(0, Math.min(19, Math.round(zoom)));
  const c = project(center.latitude, center.longitude, z);
  const left = c.x - width / 2;
  const top = c.y - height / 2;
  const n = 2 ** z;
  const out: Array<{ key: string; url: string; left: number; top: number }> = [];
  for (let tx = Math.floor(left / TILE); tx <= Math.floor((left + width) / TILE); tx++) {
    for (let ty = Math.floor(top / TILE); ty <= Math.floor((top + height) / TILE); ty++) {
      if (ty < 0 || ty >= n) continue;
      const wx = ((tx % n) + n) % n;
      const url = template
        .replace('{z}', String(z))
        .replace('{x}', String(wx))
        .replace('{y}', String(ty))
        .replace('{s}', 'abc'[(wx + ty) % 3]);
      out.push({ key: `${z}/${tx}/${ty}`, url, left: tx * TILE - left, top: ty * TILE - top });
    }
  }
  return out;
}

// ---------------------------------------------------------------- formatting

export function formatDistance(meters: number | null | undefined): string {
  if (meters == null) return '—';
  if (meters < 1000) return `${Math.round(meters)} m`;
  return `${(meters / 1000).toFixed(meters < 10_000 ? 1 : 0)} km`;
}

export function formatDuration(seconds: number | null | undefined): string {
  if (seconds == null) return '—';
  const s = Math.max(0, Math.round(seconds));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  const rm = m % 60;
  return rm ? `${h} h ${rm} min` : `${h} h`;
}

export function formatAge(iso: string | null | undefined, now = Date.now()): string {
  if (!iso) return 'never';
  const sec = Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000));
  if (sec < 45) return 'just now';
  if (sec < 3600) return `${Math.round(sec / 60)} min ago`;
  if (sec < 86_400) return `${Math.round(sec / 3600)} h ago`;
  return `${Math.round(sec / 86_400)} d ago`;
}

/** Position along a recorded track at time t (ms). Between two readings the position is NOT interpolated: the
 * marker stays on the last reading, so playback never shows a place nobody was recorded at. */
export function positionAt<T extends { t: string }>(points: T[], t: number): { index: number; point: T | null } {
  let lo = 0;
  let hi = points.length - 1;
  let best = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (new Date(points[mid].t).getTime() <= t) {
      best = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return { index: best, point: best >= 0 ? points[best] : null };
}

export const STATUS_LABEL: Record<string, string> = {
  MOVING: 'Moving',
  STATIONARY: 'Stationary',
  OFFLINE: 'Offline',
  PAUSED: 'Paused',
  UNAVAILABLE: 'Unavailable',
  OUTSIDE_SCHEDULE: 'Off schedule',
};

export const REASON_LABEL: Record<string, string> = {
  MODULE_OFF: 'Location Intelligence is off in this workspace',
  NOT_ELIGIBLE: 'Your role is not included in location tracking',
  NO_POLICY: 'No tracking policy applies to you',
  NO_CONSENT: 'Waiting for your agreement to the tracking disclosure',
  PAUSED: 'You paused tracking',
  OUTSIDE_SCHEDULE: 'Outside your tracking schedule',
  NOT_CHECKED_IN: 'Tracking starts when you check in for attendance',
  NO_ACTIVE_TASK: 'Tracking starts when you check in to a location task',
};

export const SCHEDULE_LABEL: Record<string, string> = {
  WORKING_HOURS: 'Working hours',
  ATTENDANCE: 'While checked in',
  TASK: 'During location tasks',
  CUSTOM: 'Custom schedule',
};

export const DAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export const ESTIMATED_ROUTE_LABEL = 'Estimated route, not recorded';

/** Which renderer draws the map: Google only with a browser key and when it has not failed in this page. */
export function chooseRenderer(map: { provider: string; browserApiKey?: string | null } | null, googleFailed: boolean): 'GOOGLE' | 'SVG' {
  return map?.provider === 'GOOGLE_MAPS' && !!map.browserApiKey && !googleFailed ? 'GOOGLE' : 'SVG';
}
