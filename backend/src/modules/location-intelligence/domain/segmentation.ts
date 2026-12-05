import { haversineMeters } from './geo';

/** The fields segmentation needs from a stored reading. */
export interface TrackPoint {
  id: string;
  recordedAt: Date;
  latitude: number;
  longitude: number;
  accuracyMeters: number;
  speedMps?: number | null;
  flags?: string | null;
}

export interface SegmentationConfig {
  /** Readings worse than this are shown but never used for stops, distance or journeys */
  maxAccuracyMeters: number;
  stopRadiusMeters: number;
  stopMinMinutes: number;
  /** A silence longer than this between two readings is a missing segment */
  gapAfterSeconds: number;
}

export interface Stop {
  kind: 'STOP';
  startedAt: string;
  endedAt: string;
  durationSeconds: number;
  latitude: number;
  longitude: number;
  pointCount: number;
}

export interface Journey {
  kind: 'JOURNEY';
  startedAt: string;
  endedAt: string;
  durationSeconds: number;
  /** Sum of straight lines between consecutive recorded readings; missing segments add nothing */
  distanceMeters: number;
  pointCount: number;
  /** Recorded readings of this journey, in order */
  path: Array<[number, number]>;
  from: { latitude: number; longitude: number };
  to: { latitude: number; longitude: number };
}

export interface MissingSegment {
  kind: 'MISSING';
  /** Time of the last reading before the silence */
  fromAt: string;
  /** Time of the first reading after it */
  toAt: string;
  durationSeconds: number;
  /** The two readings either side, so the UI can draw a dashed "no data" connector, never a route */
  before: { latitude: number; longitude: number };
  after: { latitude: number; longitude: number };
}

export type TimelineItem = Stop | Journey | MissingSegment;

export interface Timeline {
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
}

const iso = (d: Date): string => d.toISOString();
const secs = (a: Date, b: Date): number => Math.max(0, Math.round((b.getTime() - a.getTime()) / 1000));

/**
 * Splits a person's recorded readings into stops, journeys and missing segments.
 *
 * - Only readings with acceptable accuracy and without IMPOSSIBLE_SPEED are used.
 * - A stop is a run of readings that stay within `stopRadiusMeters` of their running centre for at least
 *   `stopMinMinutes`. Everything between stops is a journey.
 * - When two consecutive usable readings are further apart in time than `gapAfterSeconds`, the stretch
 *   between them is a MISSING segment. Nothing is drawn or counted for it: no distance, no stop.
 */
export function buildTimeline(points: TrackPoint[], cfg: SegmentationConfig): Timeline {
  const sorted = [...points].sort((a, b) => a.recordedAt.getTime() - b.recordedAt.getTime());
  const isLow = (p: TrackPoint) => p.accuracyMeters > cfg.maxAccuracyMeters;
  const isFlagged = (p: TrackPoint) => /IMPOSSIBLE_SPEED/.test(p.flags || '');
  const usable = sorted.filter((p) => !isLow(p) && !isFlagged(p));

  const totals: Timeline['totals'] = {
    distanceMeters: 0,
    journeys: 0,
    stops: 0,
    stopSeconds: 0,
    movingSeconds: 0,
    missingSeconds: 0,
    recordedPoints: sorted.length,
    usablePoints: usable.length,
    lowAccuracyPoints: sorted.filter(isLow).length,
    // Suspicious only: late delivery (BUFFERED) and low accuracy are reported separately
    flaggedPoints: sorted.filter((p) => /IMPOSSIBLE_SPEED|MOCKED/.test(p.flags || '')).length,
  };
  const items: TimelineItem[] = [];
  if (!usable.length) return { items, totals };

  // 1. Split into continuous runs separated by missing segments
  const runs: TrackPoint[][] = [[usable[0]]];
  for (let i = 1; i < usable.length; i++) {
    const prev = usable[i - 1];
    const cur = usable[i];
    if (secs(prev.recordedAt, cur.recordedAt) > cfg.gapAfterSeconds) runs.push([cur]);
    else runs[runs.length - 1].push(cur);
  }

  runs.forEach((run, runIndex) => {
    if (runIndex > 0) {
      const before = runs[runIndex - 1][runs[runIndex - 1].length - 1];
      const after = run[0];
      const gap: MissingSegment = {
        kind: 'MISSING',
        fromAt: iso(before.recordedAt),
        toAt: iso(after.recordedAt),
        durationSeconds: secs(before.recordedAt, after.recordedAt),
        before: { latitude: before.latitude, longitude: before.longitude },
        after: { latitude: after.latitude, longitude: after.longitude },
      };
      items.push(gap);
      totals.missingSeconds += gap.durationSeconds;
    }
    for (const item of segmentRun(run, cfg)) {
      items.push(item);
      if (item.kind === 'STOP') {
        totals.stops++;
        totals.stopSeconds += item.durationSeconds;
      } else if (item.kind === 'JOURNEY') {
        totals.journeys++;
        totals.distanceMeters += item.distanceMeters;
        totals.movingSeconds += item.durationSeconds;
      }
    }
  });
  totals.distanceMeters = Math.round(totals.distanceMeters);
  return { items, totals };
}

/** Stops and journeys inside one continuous run (no missing data inside). */
function segmentRun(run: TrackPoint[], cfg: SegmentationConfig): Array<Stop | Journey> {
  // Find stop clusters greedily
  const clusters: Array<{ start: number; end: number; lat: number; lng: number }> = [];
  let i = 0;
  while (i < run.length) {
    let lat = run[i].latitude;
    let lng = run[i].longitude;
    let j = i + 1;
    while (j < run.length && haversineMeters(lat, lng, run[j].latitude, run[j].longitude) <= cfg.stopRadiusMeters) {
      const n = j - i + 1;
      lat += (run[j].latitude - lat) / n;
      lng += (run[j].longitude - lng) / n;
      j++;
    }
    const dwell = secs(run[i].recordedAt, run[j - 1].recordedAt);
    if (j - 1 > i && dwell >= cfg.stopMinMinutes * 60) {
      clusters.push({ start: i, end: j - 1, lat, lng });
      i = j;
    } else {
      i++;
    }
  }

  const out: Array<Stop | Journey> = [];
  const pushJourney = (from: number, to: number) => {
    if (to <= from) return;
    const slice = run.slice(from, to + 1);
    let distance = 0;
    for (let k = 1; k < slice.length; k++) {
      distance += haversineMeters(slice[k - 1].latitude, slice[k - 1].longitude, slice[k].latitude, slice[k].longitude);
    }
    // Movement within GPS noise is not a journey
    if (distance < cfg.stopRadiusMeters) return;
    out.push({
      kind: 'JOURNEY',
      startedAt: iso(slice[0].recordedAt),
      endedAt: iso(slice[slice.length - 1].recordedAt),
      durationSeconds: secs(slice[0].recordedAt, slice[slice.length - 1].recordedAt),
      distanceMeters: Math.round(distance),
      pointCount: slice.length,
      path: slice.map((p) => [p.latitude, p.longitude]),
      from: { latitude: slice[0].latitude, longitude: slice[0].longitude },
      to: { latitude: slice[slice.length - 1].latitude, longitude: slice[slice.length - 1].longitude },
    });
  };

  let cursor = 0;
  for (const c of clusters) {
    // The journey runs from the last reading of the previous stop to the first reading of this one
    pushJourney(cursor, c.start);
    out.push({
      kind: 'STOP',
      startedAt: iso(run[c.start].recordedAt),
      endedAt: iso(run[c.end].recordedAt),
      durationSeconds: secs(run[c.start].recordedAt, run[c.end].recordedAt),
      latitude: c.lat,
      longitude: c.lng,
      pointCount: c.end - c.start + 1,
    });
    cursor = c.end;
  }
  pushJourney(cursor, run.length - 1);
  return out;
}

/** Live status of one person from their latest state. */
export type LiveStatus = 'MOVING' | 'STATIONARY' | 'OFFLINE' | 'PAUSED' | 'UNAVAILABLE' | 'OUTSIDE_SCHEDULE';

export function liveStatusOf(input: {
  paused: boolean;
  authorisedNow: boolean;
  hasConsent: boolean;
  recordedAt: Date | null;
  motion: string | null;
  deviceStatus: string | null;
  staleAfterSeconds: number;
  now: Date;
}): { status: LiveStatus; stale: boolean } {
  if (!input.hasConsent) return { status: 'UNAVAILABLE', stale: false };
  if (input.paused) return { status: 'PAUSED', stale: false };
  if (!input.authorisedNow) return { status: 'OUTSIDE_SCHEDULE', stale: false };
  if (input.deviceStatus && !['OK', 'NO_FIX'].includes(input.deviceStatus)) return { status: 'UNAVAILABLE', stale: true };
  if (!input.recordedAt) return { status: 'UNAVAILABLE', stale: true };
  const age = (input.now.getTime() - input.recordedAt.getTime()) / 1000;
  if (age > input.staleAfterSeconds) return { status: 'OFFLINE', stale: true };
  return { status: input.motion === 'MOVING' ? 'MOVING' : 'STATIONARY', stale: false };
}
