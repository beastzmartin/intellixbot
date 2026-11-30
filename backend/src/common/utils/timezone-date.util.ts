/**
 * Zero-dependency IANA timezone & recurrence date computation utilities.
 * Supports Asia/Kolkata and all valid IANA timezones accurately without hardcoding.
 */

const WEEKDAY_CODES = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'] as const;
export type WeekdayCode = (typeof WEEKDAY_CODES)[number];

export function isValidTimeZone(tz?: string | null): boolean {
  if (!tz) return false;
  try {
    Intl.DateTimeFormat(undefined, { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

export function normalizeTimeZone(tz?: string | null, fallback = 'UTC'): string {
  if (tz && isValidTimeZone(tz)) return tz;
  return isValidTimeZone(fallback) ? fallback : 'UTC';
}

interface ZonedParts {
  year: number;
  month: number; // 1-12
  day: number; // 1-31
  hour: number; // 0-23
  minute: number;
  second: number;
  weekday: number; // 0=SUN .. 6=SAT
}

export function getZonedParts(date: Date, timeZone: string): ZonedParts {
  const tz = normalizeTimeZone(timeZone);
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    weekday: 'short',
    hour12: false,
  });

  const parts = formatter.formatToParts(date);
  const map: Record<string, string> = {};
  for (const p of parts) {
    map[p.type] = p.value;
  }

  const weekdayMap: Record<string, number> = {
    Sun: 0,
    Mon: 1,
    Tue: 2,
    Wed: 3,
    Thu: 4,
    Fri: 5,
    Sat: 6,
  };

  let hour = Number(map.hour || 0);
  if (hour === 24) hour = 0;

  return {
    year: Number(map.year),
    month: Number(map.month),
    day: Number(map.day),
    hour,
    minute: Number(map.minute || 0),
    second: Number(map.second || 0),
    weekday: weekdayMap[map.weekday] ?? 0,
  };
}

/**
 * Converts a local wall-clock date/time in `timeZone` into an exact UTC Date instance.
 */
export function zonedWallClockToUtc(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  second: number,
  timeZone: string,
): Date {
  const tz = normalizeTimeZone(timeZone);
  const utcGuess = Date.UTC(year, month - 1, day, hour, minute, second, 0);
  const probe = new Date(utcGuess);
  const parts = getZonedParts(probe, tz);
  const actualAsUtc = Date.UTC(
    parts.year,
    parts.month - 1,
    parts.day,
    parts.hour,
    parts.minute,
    parts.second,
    0,
  );
  const diffMs = actualAsUtc - utcGuess;
  let result = new Date(utcGuess - diffMs);

  // Second pass to handle DST transition boundaries
  const verify = getZonedParts(result, tz);
  const verifyAsUtc = Date.UTC(
    verify.year,
    verify.month - 1,
    verify.day,
    verify.hour,
    verify.minute,
    verify.second,
    0,
  );
  const remainingDiff = verifyAsUtc - utcGuess;
  if (remainingDiff !== 0) {
    result = new Date(result.getTime() - remainingDiff);
  }
  return result;
}

/**
 * Returns start and end UTC Date bounds for "today" in the given IANA timezone.
 */
export function getDayBoundsInTimeZone(referenceDate: Date, timeZone: string): { startOfDay: Date; endOfDay: Date } {
  const tz = normalizeTimeZone(timeZone);
  const parts = getZonedParts(referenceDate, tz);
  const startOfDay = zonedWallClockToUtc(parts.year, parts.month, parts.day, 0, 0, 0, tz);
  const endOfDay = zonedWallClockToUtc(parts.year, parts.month, parts.day, 23, 59, 59, tz);
  endOfDay.setUTCMilliseconds(999);
  return { startOfDay, endOfDay };
}

export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

export interface RecurrenceCalcInput {
  recurrenceType: string; // DAILY, WEEKDAYS, WEEKLY, MONTHLY, YEARLY, CUSTOM
  frequency?: number;
  intervalDays?: number | null;
  daysOfWeek?: string | null; // e.g. MON,WED,FRI
  dayOfMonth?: number | null;
  monthDayPolicy?: string | null; // CLAMP, LAST_DAY, SKIP
  ruleConfiguration?: string | null; // JSON { unit?: 'DAY'|'WEEK'|'MONTH', interval?: number }
  timezone?: string | null;
}

/**
 * Calculates the next occurrence timestamp after `fromDate`, preserving wall-clock time in `timezone`
 * and handling month-end edge cases (Jan 31 -> Feb 28/29, leap years, weekdays).
 */
export function computeNextOccurrenceDate(
  fromDate: Date,
  rule: RecurrenceCalcInput,
): Date | null {
  const tz = normalizeTimeZone(rule.timezone || 'UTC');
  const freq = Math.max(1, rule.frequency || 1);
  const base = getZonedParts(fromDate, tz);

  let customUnit: 'DAY' | 'WEEK' | 'MONTH' = 'DAY';
  let customInterval = freq;
  if (rule.ruleConfiguration) {
    try {
      const cfg = JSON.parse(rule.ruleConfiguration);
      if (cfg.unit && ['DAY', 'WEEK', 'MONTH'].includes(cfg.unit)) {
        customUnit = cfg.unit;
      }
      if (typeof cfg.interval === 'number' && cfg.interval >= 1) {
        customInterval = cfg.interval;
      }
    } catch {
      // Ignore malformed JSON config
    }
  }

  const type = (rule.recurrenceType || 'DAILY').toUpperCase();

  if (type === 'DAILY' || (type === 'CUSTOM' && customUnit === 'DAY')) {
    const stepDays = type === 'DAILY' ? (rule.intervalDays || freq) : (rule.intervalDays || customInterval);
    const nextUtcDate = new Date(Date.UTC(base.year, base.month - 1, base.day + Math.max(1, stepDays)));
    return zonedWallClockToUtc(
      nextUtcDate.getUTCFullYear(),
      nextUtcDate.getUTCMonth() + 1,
      nextUtcDate.getUTCDate(),
      base.hour,
      base.minute,
      base.second,
      tz,
    );
  }

  if (type === 'WEEKDAYS') {
    let offset = 1;
    while (offset <= 7) {
      const candidate = new Date(Date.UTC(base.year, base.month - 1, base.day + offset));
      const dow = candidate.getUTCDay();
      if (dow >= 1 && dow <= 5) {
        return zonedWallClockToUtc(
          candidate.getUTCFullYear(),
          candidate.getUTCMonth() + 1,
          candidate.getUTCDate(),
          base.hour,
          base.minute,
          base.second,
          tz,
        );
      }
      offset++;
    }
    return null;
  }

  if (type === 'WEEKLY' || (type === 'CUSTOM' && customUnit === 'WEEK')) {
    const weekInterval = type === 'WEEKLY' ? freq : customInterval;
    const selectedCodes = (rule.daysOfWeek || '')
      .split(',')
      .map((s) => s.trim().toUpperCase())
      .filter((s) => WEEKDAY_CODES.includes(s as WeekdayCode));

    if (selectedCodes.length === 0) {
      const nextUtc = new Date(Date.UTC(base.year, base.month - 1, base.day + 7 * weekInterval));
      return zonedWallClockToUtc(
        nextUtc.getUTCFullYear(),
        nextUtc.getUTCMonth() + 1,
        nextUtc.getUTCDate(),
        base.hour,
        base.minute,
        base.second,
        tz,
      );
    }

    const selectedIndices = new Set(selectedCodes.map((c) => WEEKDAY_CODES.indexOf(c as WeekdayCode)));
    // Look ahead in current week first (remaining days), then jump by weekInterval
    for (let offset = 1; offset <= 7 - base.weekday - 1; offset++) {
      const candidate = new Date(Date.UTC(base.year, base.month - 1, base.day + offset));
      if (selectedIndices.has(candidate.getUTCDay())) {
        return zonedWallClockToUtc(
          candidate.getUTCFullYear(),
          candidate.getUTCMonth() + 1,
          candidate.getUTCDate(),
          base.hour,
          base.minute,
          base.second,
          tz,
        );
      }
    }

    // Jump to start of next cycle week (Sunday of week + weekInterval)
    const daysToNextCycleSunday = (7 - base.weekday) + (weekInterval - 1) * 7;
    for (let i = 0; i < 7; i++) {
      const candidate = new Date(Date.UTC(base.year, base.month - 1, base.day + daysToNextCycleSunday + i));
      if (selectedIndices.has(candidate.getUTCDay())) {
        return zonedWallClockToUtc(
          candidate.getUTCFullYear(),
          candidate.getUTCMonth() + 1,
          candidate.getUTCDate(),
          base.hour,
          base.minute,
          base.second,
          tz,
        );
      }
    }
    return null;
  }

  if (type === 'MONTHLY' || (type === 'CUSTOM' && customUnit === 'MONTH')) {
    const monthStep = type === 'MONTHLY' ? freq : customInterval;
    const desiredDay = rule.dayOfMonth || base.day;
    const policy = (rule.monthDayPolicy || 'CLAMP').toUpperCase();

    for (let k = 1; k <= 24; k++) {
      const totalMonths = (base.year * 12 + (base.month - 1)) + monthStep * k;
      const targetYear = Math.floor(totalMonths / 12);
      const targetMonth = (totalMonths % 12) + 1;
      const maxDay = daysInMonth(targetYear, targetMonth);

      if (policy === 'SKIP' && desiredDay > maxDay) {
        continue;
      }

      const targetDay = policy === 'LAST_DAY' ? maxDay : Math.min(desiredDay, maxDay);
      return zonedWallClockToUtc(
        targetYear,
        targetMonth,
        targetDay,
        base.hour,
        base.minute,
        base.second,
        tz,
      );
    }
    return null;
  }

  if (type === 'YEARLY') {
    const targetYear = base.year + freq;
    const maxDay = daysInMonth(targetYear, base.month);
    const targetDay = Math.min(rule.dayOfMonth || base.day, maxDay);
    return zonedWallClockToUtc(
      targetYear,
      base.month,
      targetDay,
      base.hour,
      base.minute,
      base.second,
      tz,
    );
  }

  // Fallback: daily
  const fallback = new Date(Date.UTC(base.year, base.month - 1, base.day + freq));
  return zonedWallClockToUtc(
    fallback.getUTCFullYear(),
    fallback.getUTCMonth() + 1,
    fallback.getUTCDate(),
    base.hour,
    base.minute,
    base.second,
    tz,
  );
}
