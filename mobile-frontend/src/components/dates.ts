/**
 * Calendar-date helpers for date-only fields (YYYY-MM-DD).
 * Date-only values are built from local calendar parts, never via toISOString(),
 * so a date picked late in the evening cannot shift to the next UTC day.
 */

const DAY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export function toDayKey(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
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
export function formatDayKey(key: string | null | undefined, opts?: {withYear?: boolean}): string {
  if (key == null || !isValidDayKey(key)) {
    return '—';
  }
  const [y, m, d] = key.split('-').map(Number) as [number, number, number];
  return new Date(y, m - 1, d).toLocaleDateString(undefined, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    ...(opts?.withYear === true ? {year: 'numeric'} : {}),
  });
}

/** "09:02" in the device time zone for a server timestamp; em dash when absent. */
export function formatTime(iso: string | null | undefined): string {
  if (iso == null) {
    return '—';
  }
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleTimeString(undefined, {hour: '2-digit', minute: '2-digit'});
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
