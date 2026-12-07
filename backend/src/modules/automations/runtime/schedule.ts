import type { Calendar } from '../../approvals/engine/business-time';
import {
  getZonedParts,
  isValidTimeZone,
  normalizeTimeZone,
  zonedWallClockToUtc,
} from '../../../common/utils/timezone-date.util';
import { JsonObject } from '../foundation/workflow-definition';

/**
 * Schedules for `automations.trigger.schedule@1`.
 *
 *   { kind: 'ONCE', at: ISO }
 *   { kind: 'RECURRING', every: 'MINUTE'|'HOUR'|'DAY'|'WEEK'|'MONTH', interval: 1.., at?: 'HH:mm',
 *     daysOfWeek?: [1..7], dayOfMonth?: 1..31, startAt?: ISO, endAt?: ISO, workingDaysOnly?: boolean }
 *
 * MINUTE/HOUR count elapsed time from `startAt` (DST does not move them). DAY/WEEK/MONTH fire at local wall-clock
 * `at` in the schedule time zone: a local time skipped by a DST change fires at the first valid moment after the gap;
 * a local time that occurs twice fires once, at its first occurrence. `dayOfMonth` past the end of a month fires on the
 * month's last day. Missed fires (worker down) coalesce: one run, then the next future time.
 */
export type ScheduleSpec =
  | { kind: 'ONCE'; at: string }
  | {
      kind: 'RECURRING';
      every: 'MINUTE' | 'HOUR' | 'DAY' | 'WEEK' | 'MONTH';
      interval: number;
      at?: string;
      daysOfWeek?: number[];
      dayOfMonth?: number;
      startAt?: string;
      endAt?: string;
      workingDaysOnly?: boolean;
    };

const UNITS = ['MINUTE', 'HOUR', 'DAY', 'WEEK', 'MONTH'] as const;

export function validateSchedule(
  config: JsonObject,
): Array<{ path: string; message: string; code: string }> {
  const out: Array<{ path: string; message: string; code: string }> = [];
  const bad = (path: string, message: string) =>
    out.push({ path, message, code: 'SCHEDULE_INVALID' });
  if (typeof config.timezone !== 'string' || !isValidTimeZone(config.timezone))
    bad('timezone', 'Choose a valid time zone.');
  const s = config.schedule;
  if (!s || typeof s !== 'object' || Array.isArray(s)) {
    bad('schedule', 'Describe when to run.');
    return out;
  }
  if (s.kind === 'ONCE') {
    if (typeof s.at !== 'string' || Number.isNaN(Date.parse(s.at)))
      bad('schedule.at', 'Give a date and time.');
    return out;
  }
  if (s.kind !== 'RECURRING') {
    bad('schedule.kind', 'Choose ONCE or RECURRING.');
    return out;
  }
  if (!UNITS.includes(s.every as (typeof UNITS)[number]))
    bad('schedule.every', 'Choose MINUTE, HOUR, DAY, WEEK or MONTH.');
  if (
    typeof s.interval !== 'number' ||
    !Number.isInteger(s.interval) ||
    s.interval < 1 ||
    s.interval > 1000
  )
    bad('schedule.interval', 'Interval is a whole number from 1.');
  if (s.every === 'MINUTE' && typeof s.interval === 'number' && s.interval < 5)
    bad('schedule.interval', 'Run at most every 5 minutes.');
  if (s.at !== undefined && (typeof s.at !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(s.at)))
    bad('schedule.at', 'Use HH:mm.');
  if (
    s.daysOfWeek !== undefined &&
    (!Array.isArray(s.daysOfWeek) ||
      !s.daysOfWeek.every((d) => typeof d === 'number' && d >= 1 && d <= 7))
  )
    bad('schedule.daysOfWeek', 'Days are 1 (Monday) to 7 (Sunday).');
  if (
    s.dayOfMonth !== undefined &&
    (typeof s.dayOfMonth !== 'number' || s.dayOfMonth < 1 || s.dayOfMonth > 31)
  )
    bad('schedule.dayOfMonth', 'Day of month is 1 to 31.');
  for (const k of ['startAt', 'endAt'] as const) {
    if (s[k] !== undefined && (typeof s[k] !== 'string' || Number.isNaN(Date.parse(String(s[k])))))
      bad(`schedule.${k}`, 'Give a date and time.');
  }
  return out;
}

const pad = (n: number) => String(n).padStart(2, '0');

/** Next fire strictly after `after`, or null when the schedule is over. */
export function nextFireAt(
  spec: ScheduleSpec,
  timezone: string,
  after: Date,
  calendar?: Calendar | null,
): Date | null {
  if (spec.kind === 'ONCE') {
    const at = new Date(spec.at);
    return at.getTime() > after.getTime() ? at : null;
  }
  const tz = normalizeTimeZone(timezone);
  const start = spec.startAt ? new Date(spec.startAt) : new Date(Date.UTC(2026, 0, 1));
  const end = spec.endAt ? new Date(spec.endAt).getTime() : Infinity;
  const from = Math.max(after.getTime(), start.getTime() - 1);
  const interval = Math.max(1, Math.floor(spec.interval || 1));
  const finish = (d: Date | null) => (d && d.getTime() <= end ? d : null);

  if (spec.every === 'MINUTE' || spec.every === 'HOUR') {
    const step = interval * (spec.every === 'MINUTE' ? 60_000 : 3_600_000);
    const k = Math.floor((from - start.getTime()) / step) + 1;
    return finish(new Date(start.getTime() + Math.max(0, k) * step));
  }

  const [hh, mm] = (spec.at || '00:00').split(':').map(Number);
  const startLocal = getZonedParts(start, tz);
  const anchorDay = Date.UTC(startLocal.year, startLocal.month - 1, startLocal.day) / 86_400_000;
  const fromLocal = getZonedParts(new Date(from), tz);
  let day = Date.UTC(fromLocal.year, fromLocal.month - 1, fromLocal.day) / 86_400_000;
  const holidays = new Set(calendar?.holidays || []);
  for (let i = 0; i < 3700; i++, day++) {
    const d = new Date(day * 86_400_000);
    const y = d.getUTCFullYear();
    const m = d.getUTCMonth() + 1;
    const dom = d.getUTCDate();
    const weekday = d.getUTCDay() || 7;
    const sinceAnchor = day - anchorDay;
    if (sinceAnchor < 0) continue;
    let match = false;
    if (spec.every === 'DAY') match = sinceAnchor % interval === 0;
    else if (spec.every === 'WEEK') {
      const days = spec.daysOfWeek?.length
        ? spec.daysOfWeek
        : [new Date(anchorDay * 86_400_000).getUTCDay() || 7];
      match = days.includes(weekday) && Math.floor(sinceAnchor / 7) % interval === 0;
    } else {
      const months = (y - startLocal.year) * 12 + (m - startLocal.month);
      const lastDom = new Date(Date.UTC(y, m, 0)).getUTCDate();
      const wanted = Math.min(spec.dayOfMonth || startLocal.day, lastDom);
      match = months >= 0 && months % interval === 0 && dom === wanted;
    }
    if (!match) continue;
    if (spec.workingDaysOnly && calendar) {
      const iso = `${y}-${pad(m)}-${pad(dom)}`;
      if (!calendar.workingDays.includes(weekday) || holidays.has(iso)) continue;
    }
    const at = zonedWallClockToUtc(y, m, dom, hh, mm, 0, tz);
    if (at.getTime() > from && at.getTime() >= start.getTime()) return finish(at);
  }
  return null;
}
