import {
  getZonedParts,
  isValidTimeZone,
  normalizeTimeZone,
  zonedWallClockToUtc,
} from '../../../common/utils/timezone-date.util';

/**
 * Schedule of a `schedule` trigger, always in a named time zone.
 *   ONCE     at: ISO date-time
 *   DAILY    time: 'HH:mm'
 *   WEEKLY   time, days: 1 (Monday) .. 7 (Sunday)
 *   MONTHLY  time, dayOfMonth: 1..31 (past the end of a month = its last day)
 * A local time skipped by a DST change fires at the first valid moment after it. Missed fires (worker down) are not
 * replayed: the runtime runs once and moves to the next future time.
 */
export type Schedule =
  | { kind: 'ONCE'; at: string; timezone: string }
  | { kind: 'DAILY'; time: string; timezone: string }
  | { kind: 'WEEKLY'; time: string; days: number[]; timezone: string }
  | { kind: 'MONTHLY'; time: string; dayOfMonth: number; timezone: string };

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

export function scheduleIssues(s: unknown): string[] {
  if (!s || typeof s !== 'object') return ['Choose when the rule runs.'];
  const x = s as Record<string, unknown>;
  const out: string[] = [];
  if (typeof x.timezone !== 'string' || !isValidTimeZone(x.timezone))
    out.push('Choose a valid time zone.');
  if (x.kind === 'ONCE') {
    if (typeof x.at !== 'string' || Number.isNaN(Date.parse(x.at)))
      out.push('Choose the date and time.');
    return out;
  }
  if (!['DAILY', 'WEEKLY', 'MONTHLY'].includes(String(x.kind)))
    return [...out, 'Choose once, daily, weekly or monthly.'];
  if (typeof x.time !== 'string' || !TIME.test(x.time)) out.push('Choose the time of day.');
  if (
    x.kind === 'WEEKLY' &&
    (!Array.isArray(x.days) ||
      !x.days.length ||
      !x.days.every((d) => Number.isInteger(d) && (d as number) >= 1 && (d as number) <= 7))
  )
    out.push('Choose at least one day of the week.');
  if (
    x.kind === 'MONTHLY' &&
    !(
      Number.isInteger(x.dayOfMonth) &&
      (x.dayOfMonth as number) >= 1 &&
      (x.dayOfMonth as number) <= 31
    )
  )
    out.push('Choose a day of the month from 1 to 31.');
  return out;
}

/** Next fire strictly after `after`, or null when a one-off schedule is in the past. */
export function nextFireAt(s: Schedule, after: Date): Date | null {
  if (s.kind === 'ONCE') {
    const at = new Date(s.at);
    return at.getTime() > after.getTime() ? at : null;
  }
  const tz = normalizeTimeZone(s.timezone);
  const [hh, mm] = s.time.split(':').map(Number);
  const local = getZonedParts(after, tz);
  let day = Date.UTC(local.year, local.month - 1, local.day) / 86_400_000;
  for (let i = 0; i < 400; i++, day++) {
    const d = new Date(day * 86_400_000);
    const y = d.getUTCFullYear();
    const m = d.getUTCMonth() + 1;
    const dom = d.getUTCDate();
    const weekday = d.getUTCDay() || 7;
    let match = true;
    if (s.kind === 'WEEKLY') match = s.days.includes(weekday);
    if (s.kind === 'MONTHLY')
      match = dom === Math.min(s.dayOfMonth, new Date(Date.UTC(y, m, 0)).getUTCDate());
    if (!match) continue;
    const at = zonedWallClockToUtc(y, m, dom, hh, mm, 0, tz);
    if (at.getTime() > after.getTime()) return at;
  }
  return null;
}

const DAY_NAMES = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
export function describeSchedule(s: Schedule): string {
  if (s.kind === 'ONCE') return `once on ${s.at.slice(0, 16).replace('T', ' ')} (${s.timezone})`;
  if (s.kind === 'DAILY') return `every day at ${s.time}`;
  if (s.kind === 'WEEKLY')
    return `every ${s.days.map((d) => DAY_NAMES[d - 1]).join(', ')} at ${s.time}`;
  return `on day ${s.dayOfMonth} of every month at ${s.time}`;
}
