import { getZonedParts, isValidTimeZone } from '../../../common/utils/timezone-date.util';

export const SCHEDULE_TYPES = ['WORKING_HOURS', 'ATTENDANCE', 'TASK', 'CUSTOM'] as const;
export type ScheduleType = (typeof SCHEDULE_TYPES)[number];

export interface ScheduleWindow {
  /** 0 = Sunday .. 6 = Saturday, in the schedule's time zone */
  day: number;
  /** "HH:MM" 24h */
  start: string;
  /** "HH:MM" 24h; an end before the start runs past midnight into the next day */
  end: string;
}

export interface WeeklySchedule {
  timezone?: string | null;
  windows: ScheduleWindow[];
}

export class ScheduleError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

const HHMM = /^([01]\d|2[0-3]):([0-5]\d)$/;
const toMinutes = (s: string): number => Number(s.slice(0, 2)) * 60 + Number(s.slice(3, 5));

/** Validates and normalises a weekly schedule from untrusted input. */
export function parseWeeklySchedule(raw: unknown): WeeklySchedule {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new ScheduleError('INVALID_SCHEDULE', 'A schedule needs a list of weekly time windows.');
  }
  const r = raw as Record<string, unknown>;
  const tz = r.timezone == null || r.timezone === '' ? null : String(r.timezone);
  if (tz && !isValidTimeZone(tz)) throw new ScheduleError('INVALID_TIMEZONE', `Unknown time zone "${tz}".`);
  if (!Array.isArray(r.windows) || r.windows.length === 0 || r.windows.length > 50) {
    throw new ScheduleError('INVALID_SCHEDULE', 'Add between 1 and 50 time windows.');
  }
  const windows = r.windows.map((w: any, i: number) => {
    const day = Number(w?.day);
    if (!Number.isInteger(day) || day < 0 || day > 6) {
      throw new ScheduleError('INVALID_SCHEDULE', `Window ${i + 1}: day must be 0 (Sunday) to 6 (Saturday).`);
    }
    const start = String(w?.start ?? '');
    const end = String(w?.end ?? '');
    if (!HHMM.test(start) || !HHMM.test(end)) {
      throw new ScheduleError('INVALID_SCHEDULE', `Window ${i + 1}: times must be HH:MM (24-hour).`);
    }
    if (start === end) throw new ScheduleError('INVALID_SCHEDULE', `Window ${i + 1}: start and end are the same.`);
    return { day, start, end };
  });
  return { timezone: tz, windows };
}

/** Whether `at` falls inside one of the weekly windows (overnight windows included). */
export function isWithinWeekly(schedule: WeeklySchedule, at: Date, fallbackTz: string): boolean {
  const tz = schedule.timezone || fallbackTz || 'UTC';
  const z = getZonedParts(at, tz);
  const minute = z.hour * 60 + z.minute;
  const prevDay = (z.weekday + 6) % 7;
  return schedule.windows.some((w) => {
    const s = toMinutes(w.start);
    const e = toMinutes(w.end);
    if (s < e) return w.day === z.weekday && minute >= s && minute < e;
    // Overnight: [s, 24:00) on `day`, and [00:00, e) on the next day
    return (w.day === z.weekday && minute >= s) || (w.day === prevDay && minute < e);
  });
}

/** Default office hours (Mon–Fri 09:00–18:00) offered when a workspace creates its first policy. */
export const DEFAULT_WORKING_HOURS: WeeklySchedule = {
  timezone: null,
  windows: [1, 2, 3, 4, 5].map((day) => ({ day, start: '09:00', end: '18:00' })),
};
