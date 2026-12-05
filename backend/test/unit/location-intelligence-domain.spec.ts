import { containment, pointInPolygon, polygonAreaM2, bboxOf, inBBox } from '../../src/modules/location-intelligence/domain/geo';
import { isWithinWeekly, parseWeeklySchedule, ScheduleError } from '../../src/modules/location-intelligence/domain/schedule';
import { buildTimeline, liveStatusOf, TrackPoint } from '../../src/modules/location-intelligence/domain/segmentation';

const BASE = { lat: 25.2048, lng: 55.2708 };
const north = (m: number) => BASE.lat + m / 111_195;
const east = (m: number) => BASE.lng + m / (111_320 * Math.cos((BASE.lat * Math.PI) / 180));
const T0 = new Date('2026-12-01T08:00:00Z').getTime();
let n = 0;
const pt = (minutes: number, mNorth: number, mEast = 0, acc = 10, flags: string | null = null): TrackPoint => ({
  id: String(n++),
  recordedAt: new Date(T0 + minutes * 60_000),
  latitude: north(mNorth),
  longitude: east(mEast),
  accuracyMeters: acc,
  flags,
});
const CFG = { maxAccuracyMeters: 50, stopRadiusMeters: 75, stopMinMinutes: 5, gapAfterSeconds: 900 };

describe('Location Intelligence — geometry', () => {
  const circle = { shape: 'CIRCLE' as const, latitude: BASE.lat, longitude: BASE.lng, radiusMeters: 100 };

  it('counts a reading inside only when its whole accuracy circle is inside', () => {
    expect(containment(circle, north(50), BASE.lng, 20)).toBe('INSIDE');
    expect(containment(circle, north(90), BASE.lng, 20)).toBe('UNCERTAIN');
    expect(containment(circle, north(130), BASE.lng, 20)).toBe('OUTSIDE');
    expect(containment(circle, north(110), BASE.lng, 20)).toBe('UNCERTAIN');
  });

  it('handles polygons with the same uncertainty rule', () => {
    const square: [number, number][] = [
      [north(-100), east(-100)],
      [north(-100), east(100)],
      [north(100), east(100)],
      [north(100), east(-100)],
    ];
    const poly = { shape: 'POLYGON' as const, latitude: BASE.lat, longitude: BASE.lng, radiusMeters: 0, polygon: square };
    expect(pointInPolygon(BASE.lat, BASE.lng, square)).toBe(true);
    expect(containment(poly, BASE.lat, BASE.lng, 30)).toBe('INSIDE');
    expect(containment(poly, north(95), BASE.lng, 30)).toBe('UNCERTAIN');
    expect(containment(poly, north(200), BASE.lng, 30)).toBe('OUTSIDE');
    expect(polygonAreaM2(square)).toBeGreaterThan(38_000);
    expect(polygonAreaM2(square)).toBeLessThan(42_000);
    expect(inBBox(bboxOf(poly, 10), north(105), BASE.lng)).toBe(true);
    expect(inBBox(bboxOf(poly, 10), north(150), BASE.lng)).toBe(false);
  });
});

describe('Location Intelligence — schedules', () => {
  it('validates windows and refuses bad input', () => {
    expect(() => parseWeeklySchedule({ windows: [] })).toThrow(ScheduleError);
    expect(() => parseWeeklySchedule({ windows: [{ day: 7, start: '09:00', end: '17:00' }] })).toThrow(ScheduleError);
    expect(() => parseWeeklySchedule({ windows: [{ day: 1, start: '9:00', end: '17:00' }] })).toThrow(ScheduleError);
    expect(() => parseWeeklySchedule({ timezone: 'Mars/Base', windows: [{ day: 1, start: '09:00', end: '17:00' }] })).toThrow(ScheduleError);
  });

  it('evaluates windows in the schedule time zone, including overnight shifts', () => {
    // Tuesday 2026-12-01
    const s = parseWeeklySchedule({ timezone: 'Asia/Dubai', windows: [{ day: 2, start: '09:00', end: '18:00' }] });
    expect(isWithinWeekly(s, new Date('2026-12-01T05:30:00Z'), 'UTC')).toBe(true); // 09:30 Dubai
    expect(isWithinWeekly(s, new Date('2026-12-01T04:30:00Z'), 'UTC')).toBe(false); // 08:30 Dubai
    expect(isWithinWeekly(s, new Date('2026-12-01T14:00:00Z'), 'UTC')).toBe(false); // 18:00 Dubai (end is exclusive)
    const night = parseWeeklySchedule({ windows: [{ day: 2, start: '22:00', end: '06:00' }] });
    expect(isWithinWeekly(night, new Date('2026-12-01T23:00:00Z'), 'UTC')).toBe(true); // Tue 23:00
    expect(isWithinWeekly(night, new Date('2026-12-02T05:00:00Z'), 'UTC')).toBe(true); // Wed 05:00
    expect(isWithinWeekly(night, new Date('2026-12-02T07:00:00Z'), 'UTC')).toBe(false);
  });
});

describe('Location Intelligence — timeline', () => {
  it('splits stops and journeys and measures distance only between recorded readings', () => {
    const points = [
      // Stop A: 10 minutes at the origin
      ...[0, 2, 4, 6, 8, 10].map((m) => pt(m, 0)),
      // Journey north 2 km
      pt(12, 500),
      pt(14, 1000),
      pt(16, 1500),
      pt(18, 2000),
      // Stop B
      ...[20, 22, 24, 26, 28].map((m) => pt(m, 2000)),
    ];
    const t = buildTimeline(points, CFG);
    expect(t.items.map((i) => i.kind)).toEqual(['STOP', 'JOURNEY', 'STOP']);
    expect(t.totals.distanceMeters).toBeGreaterThan(1900);
    expect(t.totals.distanceMeters).toBeLessThan(2100);
    expect(t.totals.missingSeconds).toBe(0);
  });

  it('never fills a silence: a long gap is a MISSING segment with no distance', () => {
    const points = [pt(0, 0), pt(2, 0), pt(4, 100), pt(60, 5000), pt(62, 5100)];
    const t = buildTimeline(points, CFG);
    const missing = t.items.filter((i) => i.kind === 'MISSING');
    expect(missing).toHaveLength(1);
    expect((missing[0] as any).durationSeconds).toBe(56 * 60);
    // 4.9 km jump across the gap is not counted as travelled distance
    expect(t.totals.distanceMeters).toBeLessThan(300);
    expect(t.totals.missingSeconds).toBe(56 * 60);
  });

  it('ignores low-accuracy and impossible-speed readings for stops and distance, but counts them', () => {
    const points = [pt(0, 0), pt(1, 0, 0, 900), pt(2, 30_000, 0, 10, 'IMPOSSIBLE_SPEED'), pt(3, 50)];
    const t = buildTimeline(points, CFG);
    expect(t.totals.recordedPoints).toBe(4);
    expect(t.totals.usablePoints).toBe(2);
    expect(t.totals.lowAccuracyPoints).toBe(1);
    expect(t.totals.flaggedPoints).toBe(1);
    expect(t.totals.distanceMeters).toBe(0);
  });

  it('counts only suspicious readings as flagged, not late or inaccurate ones', () => {
    const t = buildTimeline([pt(0, 0, 0, 10, 'BUFFERED'), pt(1, 0, 0, 10, 'MOCKED,BUFFERED'), pt(2, 0, 0, 900, 'LOW_ACCURACY')], CFG);
    expect(t.totals.flaggedPoints).toBe(1);
    expect(t.totals.lowAccuracyPoints).toBe(1);
  });

  it('derives live status honestly', () => {
    const now = new Date(T0);
    const base = { paused: false, authorisedNow: true, hasConsent: true, motion: 'MOVING', deviceStatus: 'OK', staleAfterSeconds: 900, now };
    expect(liveStatusOf({ ...base, recordedAt: new Date(T0 - 60_000) }).status).toBe('MOVING');
    expect(liveStatusOf({ ...base, recordedAt: new Date(T0 - 3_600_000) })).toEqual({ status: 'OFFLINE', stale: true });
    expect(liveStatusOf({ ...base, recordedAt: null }).status).toBe('UNAVAILABLE');
    expect(liveStatusOf({ ...base, recordedAt: new Date(T0), paused: true }).status).toBe('PAUSED');
    expect(liveStatusOf({ ...base, recordedAt: new Date(T0), authorisedNow: false }).status).toBe('OUTSIDE_SCHEDULE');
    expect(liveStatusOf({ ...base, recordedAt: new Date(T0), hasConsent: false }).status).toBe('UNAVAILABLE');
    expect(liveStatusOf({ ...base, recordedAt: new Date(T0), deviceStatus: 'PERMISSION_DENIED' }).status).toBe('UNAVAILABLE');
  });
});
