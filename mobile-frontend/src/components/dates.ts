/**
 * Calendar-date helpers for date-only fields (YYYY-MM-DD) & workspace-timezone
 * localized date/time formatting honoring user 12h/24h & language preferences.
 * Date-only values are built from local calendar parts, never via toISOString(),
 * so a date picked late in the evening cannot shift to the next UTC day.
 */

import {displayPrefsStore} from '../i18n';

const DAY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export function toDayKey(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/** YYYY-MM-DD calendar day evaluated inside the active workspace IANA timezone when available. */
export function dayKeyInTimeZone(d: Date = new Date(), timeZone?: string | null): string {
  const tz = timeZone ?? displayPrefsStore.get().workspaceTimezone;
  if (tz != null && tz.trim() !== '') {
    try {
      const parts = new Intl.DateTimeFormat('en-CA', {
        timeZone: tz,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }).formatToParts(d);
      const y = parts.find(p => p.type === 'year')?.value;
      const m = parts.find(p => p.type === 'month')?.value;
      const day = parts.find(p => p.type === 'day')?.value;
      if (y && m && day) {
        return `${y}-${m}-${day}`;
      }
    } catch {
      // Fallback below
    }
  }
  return toDayKey(d);
}

function zoneOffsetMs(utcMs: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    second: 'numeric',
  }).formatToParts(new Date(utcMs));
  const at = (type: string): number => Number(parts.find(p => p.type === type)?.value ?? 0);
  return (
    Date.UTC(at('year'), at('month') - 1, at('day'), at('hour') % 24, at('minute'), at('second')) -
    Math.floor(utcMs / 1000) * 1000
  );
}

/**
 * The instant at which a wall clock in `timeZone` shows `hhmm` on `dayKey`, as a UTC ISO string.
 * Attendance times are always typed in the workspace's timezone, so neither the phone's own timezone nor a `Z`
 * suffix may be used. Returns undefined when the input or the timezone is not usable: nothing is guessed.
 *
 * `notBefore` is the check-in of the same shift: a check-out that would precede it belongs to the next day.
 */
export function wallTimeToUtcIso(
  dayKey: string,
  hhmm: string,
  timeZone: string | null | undefined,
  notBefore?: string | null,
): string | undefined {
  const time = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(hhmm.trim());
  if (time == null || !isValidDayKey(dayKey) || timeZone == null || timeZone.trim() === '') {
    return undefined;
  }
  const toUtc = (key: string): number => {
    const [y, m, d] = key.split('-').map(Number) as [number, number, number];
    const wall = Date.UTC(y, m - 1, d, Number(time[1]), Number(time[2]));
    // The offset depends on the instant itself, so it is read twice to be right on daylight-saving days
    const guess = wall - zoneOffsetMs(wall, timeZone);
    return wall - zoneOffsetMs(guess, timeZone);
  };
  try {
    let at = toUtc(dayKey);
    const floor = notBefore != null ? Date.parse(notBefore) : Number.NaN;
    if (!Number.isNaN(floor) && at <= floor) {
      const [y, m, d] = dayKey.split('-').map(Number) as [number, number, number];
      at = toUtc(new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10));
    }
    return new Date(at).toISOString();
  } catch {
    return undefined;
  }
}

/** A real calendar date (rejects 2026-02-30). */
export function isValidDayKey(value: string): boolean {
  const m = DAY_RE.exec(value);
  if (m == null) {
    return false;
  }
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const date = new Date(y, mo - 1, d);
  return date.getFullYear() === y && date.getMonth() === mo - 1 && date.getDate() === d;
}

export function addDays(d: Date, days: number): Date {
  const out = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  out.setDate(out.getDate() + days);
  return out;
}

export function startOfMonth(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), 1);
}

export function endOfMonth(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth() + 1, 0);
}

/**
 * The calendar day a server date-only value names. The backend stores
 * attendance and leave dates as midnight UTC (`Date.UTC(y, m, d)`), so the
 * UTC parts are the calendar day regardless of the device time zone.
 */
export function serverDayKey(iso: string | null | undefined): string | null {
  if (iso == null || iso === '') {
    return null;
  }
  if (DAY_RE.test(iso)) {
    return iso;
  }
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) {
    return null;
  }
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/** "Thu, 3 Dec" for a YYYY-MM-DD key, rendered without a time-zone shift. */
export function formatDayKey(key: string | null | undefined, opts?: {withYear?: boolean; locale?: string}): string {
  if (key == null || !isValidDayKey(key)) {
    return '—';
  }
  const [y, m, d] = key.split('-').map(Number) as [number, number, number];
  const locale = opts?.locale ?? displayPrefsStore.get().locale;
  try {
    return new Date(y, m - 1, d).toLocaleDateString(locale || undefined, {
      weekday: 'short',
      day: 'numeric',
      month: 'short',
      ...(opts?.withYear === true ? {year: 'numeric'} : {}),
    });
  } catch {
    return new Date(y, m - 1, d).toLocaleDateString(undefined, {
      weekday: 'short',
      day: 'numeric',
      month: 'short',
      ...(opts?.withYear === true ? {year: 'numeric'} : {}),
    });
  }
}

/** Formatted time honoring workspace IANA timezone and user 12H/24H preference; em dash when absent. */
export function formatTime(
  iso: string | null | undefined,
  opts?: {timeZone?: string | null; hour12?: boolean; locale?: string},
): string {
  if (iso == null) {
    return '—';
  }
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) {
    return '—';
  }
  const prefs = displayPrefsStore.get();
  const tz = opts?.timeZone ?? prefs.workspaceTimezone;
  const hour12 = opts?.hour12 ?? (prefs.timeFormat === '12H');
  const locale = opts?.locale ?? prefs.locale;
  try {
    return new Intl.DateTimeFormat(locale || undefined, {
      hour: '2-digit',
      minute: '2-digit',
      hour12,
      ...(tz ? {timeZone: tz} : {}),
    }).format(d);
  } catch {
    return d.toLocaleTimeString(undefined, {hour: '2-digit', minute: '2-digit', hour12});
  }
}

/** Formats workspace-local full header date and live clock time cleanly. */
export function formatWorkspaceHeaderClock(
  nowMs: number,
  timeZone?: string | null,
): {dateLabel: string; timeLabel: string; timeZoneLabel: string} {
  const prefs = displayPrefsStore.get();
  const tz = timeZone ?? prefs.workspaceTimezone;
  const locale = prefs.locale || undefined;
  const hour12 = prefs.timeFormat === '12H';
  const d = new Date(nowMs);
  try {
    const dateLabel = new Intl.DateTimeFormat(locale, {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      ...(tz ? {timeZone: tz} : {}),
    }).format(d);
    const timeLabel = new Intl.DateTimeFormat(locale, {
      hour: '2-digit',
      minute: '2-digit',
      hour12,
      ...(tz ? {timeZone: tz} : {}),
    }).format(d);
    return {dateLabel, timeLabel, timeZoneLabel: tz || 'Device TZ'};
  } catch {
    return {
      dateLabel: d.toLocaleDateString(undefined, {weekday: 'long', day: 'numeric', month: 'long'}),
      timeLabel: d.toLocaleTimeString(undefined, {hour: '2-digit', minute: '2-digit', hour12}),
      timeZoneLabel: tz || 'Device TZ',
    };
  }
}

/** "7h 32m" from server minutes; em dash when the server gave none. */
export function formatMinutes(minutes: number | null | undefined): string {
  if (minutes == null || !Number.isFinite(minutes) || minutes < 0) {
    return '—';
  }
  const h = Math.floor(minutes / 60);
  const m = Math.round(minutes % 60);
  return h > 0 ? `${h}h ${m}m` : `${m}m`;
}

/** HH:MM:SS for the local working-time estimate. */
export function formatClock(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const hh = String(Math.floor(s / 3600)).padStart(2, '0');
  const mm = String(Math.floor((s % 3600) / 60)).padStart(2, '0');
  const ss = String(s % 60).padStart(2, '0');
  return `${hh}:${mm}:${ss}`;
}
