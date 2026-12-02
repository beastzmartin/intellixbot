import { getZonedParts, normalizeTimeZone, zonedWallClockToUtc } from '../../../common/utils/timezone-date.util';

export interface Calendar {
  timezone: string;
  /** 1 = Monday … 7 = Sunday */
  workingDays: number[];
  holidays: string[];
  start: string;
  end: string;
}
const clock = (t: string, fallback: number) => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(t || '');
  return m ? Math.min(1440, Number(m[1]) * 60 + Number(m[2])) : fallback;
};

/** Adds working minutes. Outside working hours the clock stands still; a calendar without working time counts every minute. */
export function addMinutes(from: Date, minutes: number, cal?: Calendar | null): Date {
  if (!cal) return new Date(from.getTime() + minutes * 60_000);
  const tz = normalizeTimeZone(cal.timezone);
  const open = clock(cal.start, 540);
  const close = clock(cal.end, 1080);
  if (close <= open || !cal.workingDays.length) return new Date(from.getTime() + minutes * 60_000);
  const holidays = new Set(cal.holidays);
  let left = minutes;
  let p = getZonedParts(from, tz);
  let d = new Date(Date.UTC(p.year, p.month - 1, p.day));
  let at = p.hour * 60 + p.minute;
  for (let i = 0; i < 3700; i++) {
    const iso = d.toISOString().slice(0, 10);
    const weekday = d.getUTCDay() || 7;
    if (cal.workingDays.includes(weekday) && !holidays.has(iso)) {
      const begin = Math.max(at, open);
      if (begin < close) {
        const room = close - begin;
        if (left <= room) {
          const m = begin + left;
          return zonedWallClockToUtc(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate(), Math.floor(m / 60), m % 60, 0, tz);
        }
        left -= room;
      }
    }
    d = new Date(d.getTime() + 86_400_000);
    at = 0;
  }
  return new Date(from.getTime() + minutes * 60_000);
}
