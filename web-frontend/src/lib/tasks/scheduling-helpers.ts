export const WEEKDAY_CODES = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'] as const;
export const WEEKDAY_NAMES_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;

/**
 * Normalizes backend/frontend weekday lists (`'MON,WED'`, `['MON','WED']`, `[1,3]`)
 * into unique sorted numeric JS weekday indices (`0=Sun..6=Sat`).
 */
export function parseWeekdayIndices(raw: string | Array<string | number> | null | undefined): number[] {
  if (!raw) return [1];
  const tokens = Array.isArray(raw)
    ? raw
    : String(raw)
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
  const indices = tokens
    .map((tok) => {
      if (typeof tok === 'number' && tok >= 0 && tok <= 6) return tok;
      const str = String(tok).trim().toUpperCase();
      const codeIdx = WEEKDAY_CODES.indexOf(str as (typeof WEEKDAY_CODES)[number]);
      if (codeIdx >= 0) return codeIdx;
      const num = Number(str);
      return !Number.isNaN(num) && num >= 0 && num <= 6 ? num : -1;
    })
    .filter((n) => n >= 0 && n <= 6);
  return indices.length > 0 ? Array.from(new Set(indices)).sort((a, b) => a - b) : [1];
}

export const PROOF_TYPE_OPTIONS = [
  { key: 'PHOTO', label: 'Photo / Camera' },
  { key: 'VIDEO', label: 'Video' },
  { key: 'FILE', label: 'File / Document' },
  { key: 'VOICE_NOTE', label: 'Voice Note' },
  { key: 'LINK', label: 'External Link' },
  { key: 'COMMENT', label: 'Written Note' },
] as const;

/**
 * Formats a `Date` to `YYYY-MM-DD` inside the specified IANA workspace timezone.
 */
export function formatDateInTimezone(date: Date | string, timeZone = 'UTC'): string {
  const d = typeof date === 'string' ? new Date(date) : date;
  if (Number.isNaN(d.getTime())) return '';
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: timeZone || 'UTC',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(d);
  } catch {
    return d.toISOString().slice(0, 10);
  }
}

/**
 * Formats a `Date` to `HH:mm` (24h) inside the specified IANA workspace timezone.
 */
export function formatTimeInTimezone(date: Date | string, timeZone = 'UTC'): string {
  const d = typeof date === 'string' ? new Date(date) : date;
  if (Number.isNaN(d.getTime())) return '';
  try {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: timeZone || 'UTC',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(d);
    const hh = parts.find((p) => p.type === 'hour')?.value || '00';
    const mm = parts.find((p) => p.type === 'minute')?.value || '00';
    return `${hh === '24' ? '00' : hh}:${mm}`;
  } catch {
    return d.toISOString().slice(11, 16);
  }
}

export function extractDateAndTimeInTimezone(
  iso: string | Date | null | undefined,
  timeZone = 'UTC',
  isAllDay = false,
): { date: string; time: string } {
  if (!iso) return { date: '', time: '' };
  const d = typeof iso === 'string' ? new Date(iso) : iso;
  if (Number.isNaN(d.getTime())) return { date: '', time: '' };
  const date = formatDateInTimezone(d, timeZone);
  if (isAllDay) return { date, time: '' };
  const time = formatTimeInTimezone(d, timeZone);
  return { date, time: time === '00:00' ? '' : time };
}

export function addDaysToYmd(ymd: string, deltaDays: number): string {
  const [y, m, d] = ymd.split('-').map(Number);
  if (!y || !m || !d) return ymd;
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  return dt.toISOString().slice(0, 10);
}

/**
 * Computes workspace scheduling quick preset dates using pure UTC calendar math
 * anchored on "Today" in the workspace's IANA timezone.
 */
export function getSchedulingPresetDates(timeZone = 'UTC'): {
  today: string;
  tomorrow: string;
  thisWeekEnd: string;
  nextWeekStart: string;
} {
  const today = formatDateInTimezone(new Date(), timeZone);
  const tomorrow = addDaysToYmd(today, 1);
  const [y, m, d] = today.split('-').map(Number);
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay(); // 0=Sun..6=Sat
  // Friday as end of workweek (or Sunday if already past Friday)
  const daysUntilFri = dow <= 5 ? 5 - dow : 7 - dow;
  const thisWeekEnd = addDaysToYmd(today, daysUntilFri);
  const daysUntilNextMon = dow === 0 ? 1 : 8 - dow;
  const nextWeekStart = addDaysToYmd(today, daysUntilNextMon);
  return { today, tomorrow, thisWeekEnd, nextWeekStart };
}

export function formatRecurrenceSummary(input: {
  recurrenceType?: string;
  frequency?: number;
  customUnit?: string;
  daysOfWeek?: number[] | string[] | string | null;
  dayOfMonth?: number | null;
  monthDayPolicy?: string | null;
  behavior?: string;
  endMode?: string;
  endsAt?: string | null;
  maxOccurrences?: number | null;
  skipMissedOccurrences?: boolean;
}): string {
  const freq = Math.max(1, Number(input.frequency || 1));
  const type = (input.recurrenceType || 'WEEKLY').toUpperCase();
  let cadence = '';
  if (type === 'DAILY') {
    cadence = freq === 1 ? 'Every day' : `Every ${freq} days`;
  } else if (type === 'WEEKDAYS') {
    cadence = 'Every weekday (Mon–Fri)';
  } else if (type === 'WEEKLY') {
    const parsedIndices = input.daysOfWeek ? parseWeekdayIndices(input.daysOfWeek) : [];
    const days =
      parsedIndices.length > 0
        ? ` on ${parsedIndices.map((d) => WEEKDAY_NAMES_SHORT[d] || d).join(', ')}`
        : '';
    cadence = `${freq === 1 ? 'Weekly' : `Every ${freq} weeks`}${days}`;
  } else if (type === 'MONTHLY') {
    const dom = input.monthDayPolicy === 'LAST_DAY' ? 'last day' : `day ${input.dayOfMonth || 1}`;
    cadence = `${freq === 1 ? 'Monthly' : `Every ${freq} months`} on ${dom}`;
  } else if (type === 'YEARLY') {
    cadence = freq === 1 ? 'Every year' : `Every ${freq} years`;
  } else {
    const unitRaw = (input.customUnit || 'DAY').toUpperCase();
    const unitLabel =
      unitRaw.startsWith('WEEK') ? 'weeks' : unitRaw.startsWith('MONTH') ? 'months' : 'days';
    cadence = `Every ${freq} ${unitLabel}`;
  }

  const behaviorText =
    input.behavior === 'COMPLETION_BASED' ? 'After completion' : 'On schedule';
  let endText = 'No end date';
  if (input.endMode === 'COUNT' && input.maxOccurrences) {
    endText = `Ends after ${input.maxOccurrences} runs`;
  } else if (input.endMode === 'UNTIL_DATE' && input.endsAt) {
    endText = `Ends ${String(input.endsAt).slice(0, 10)}`;
  }

  const skipText = input.skipMissedOccurrences ? ' · Skip missed runs' : '';
  return `${cadence} · ${behaviorText} · ${endText}${skipText}`;
}
