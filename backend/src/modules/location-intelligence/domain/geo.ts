import { haversineMeters } from '../../tasks/location/location-policy';

export { haversineMeters };

export type LatLng = [number, number];

export interface PlaceShape {
  shape: 'CIRCLE' | 'POLYGON';
  latitude: number;
  longitude: number;
  radiusMeters: number;
  polygon?: LatLng[] | null;
}

export interface BBox {
  minLat: number;
  maxLat: number;
  minLng: number;
  maxLng: number;
}

export const isLat = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= -90 && v <= 90;
export const isLng = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= -180 && v <= 180;

/** Bounding box of a place, padded by `padMeters` (used to prefilter candidate places for a point). */
export function bboxOf(place: PlaceShape, padMeters = 0): BBox {
  if (place.shape === 'POLYGON' && place.polygon?.length) {
    const lats = place.polygon.map((p) => p[0]);
    const lngs = place.polygon.map((p) => p[1]);
    return pad(
      { minLat: Math.min(...lats), maxLat: Math.max(...lats), minLng: Math.min(...lngs), maxLng: Math.max(...lngs) },
      padMeters,
    );
  }
  return pad(
    { minLat: place.latitude, maxLat: place.latitude, minLng: place.longitude, maxLng: place.longitude },
    place.radiusMeters + padMeters,
  );
}

function pad(b: BBox, meters: number): BBox {
  const dLat = meters / 111_320;
  const midLat = (b.minLat + b.maxLat) / 2;
  const dLng = meters / (111_320 * Math.max(0.01, Math.cos((midLat * Math.PI) / 180)));
  return { minLat: b.minLat - dLat, maxLat: b.maxLat + dLat, minLng: b.minLng - dLng, maxLng: b.maxLng + dLng };
}

export function inBBox(b: BBox, lat: number, lng: number): boolean {
  return lat >= b.minLat && lat <= b.maxLat && lng >= b.minLng && lng <= b.maxLng;
}

/** Ray casting on a local equirectangular plane (fine for site-sized polygons). */
export function pointInPolygon(lat: number, lng: number, polygon: LatLng[]): boolean {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const [yi, xi] = polygon[i];
    const [yj, xj] = polygon[j];
    const intersects = yi > lat !== yj > lat && lng < ((xj - xi) * (lat - yi)) / (yj - yi || 1e-12) + xi;
    if (intersects) inside = !inside;
  }
  return inside;
}

/** Shortest distance in metres from a point to a polygon's edges (0 when inside is not considered here). */
export function distanceToPolygonEdge(lat: number, lng: number, polygon: LatLng[]): number {
  const kx = 111_320 * Math.cos((lat * Math.PI) / 180);
  const ky = 110_540;
  let best = Infinity;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const ax = (polygon[j][1] - lng) * kx;
    const ay = (polygon[j][0] - lat) * ky;
    const bx = (polygon[i][1] - lng) * kx;
    const by = (polygon[i][0] - lat) * ky;
    const dx = bx - ax;
    const dy = by - ay;
    const len2 = dx * dx + dy * dy || 1e-12;
    const t = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len2));
    best = Math.min(best, Math.hypot(ax + t * dx, ay + t * dy));
  }
  return best;
}

export type Containment = 'INSIDE' | 'OUTSIDE' | 'UNCERTAIN';

/**
 * Same rule as task check-ins (DEC-160): a reading counts as inside only when its whole accuracy circle is
 * inside, and as outside only when the whole circle is outside. Anything straddling the edge is UNCERTAIN
 * and never changes a visit's state.
 */
export function containment(place: PlaceShape, lat: number, lng: number, accuracy: number): Containment {
  if (place.shape === 'POLYGON' && place.polygon && place.polygon.length >= 3) {
    const inside = pointInPolygon(lat, lng, place.polygon);
    const edge = distanceToPolygonEdge(lat, lng, place.polygon);
    if (inside) return edge >= accuracy ? 'INSIDE' : 'UNCERTAIN';
    return edge >= accuracy ? 'OUTSIDE' : 'UNCERTAIN';
  }
  const d = haversineMeters(lat, lng, place.latitude, place.longitude);
  if (d + accuracy <= place.radiusMeters) return 'INSIDE';
  if (d - accuracy > place.radiusMeters) return 'OUTSIDE';
  return 'UNCERTAIN';
}

/** Polygon area in m² (shoelace on a local plane); used to refuse degenerate shapes. */
export function polygonAreaM2(polygon: LatLng[]): number {
  if (polygon.length < 3) return 0;
  const lat0 = polygon.reduce((s, p) => s + p[0], 0) / polygon.length;
  const kx = 111_320 * Math.cos((lat0 * Math.PI) / 180);
  const ky = 110_540;
  let area = 0;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    area += polygon[j][1] * kx * (polygon[i][0] * ky) - polygon[i][1] * kx * (polygon[j][0] * ky);
  }
  return Math.abs(area / 2);
}

/** ~11 m grid cell key, used for geocode caching and heatmap buckets. */
export function cellKey(lat: number, lng: number, decimals = 4): string {
  return `${lat.toFixed(decimals)},${lng.toFixed(decimals)}`;
}
