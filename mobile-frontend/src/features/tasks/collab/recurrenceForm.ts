/**
 * Recurrence form model (repo unit 11).
 *
 * Offers only what UpsertTaskRecurrenceDto accepts: types DAILY, WEEKDAYS,
 * WEEKLY, MONTHLY, YEARLY, CUSTOM (every N days); frequency 1–365; days of
 * week as `MON,WED`; day of month 1–31 with a month-end policy; schedule- or
 * completion-based; end never / on a date / after 1–500 occurrences; pause.
 * `ruleConfiguration` is not offered (free-form, undocumented).
 *
 * Next dates: the backend exposes a single `nextOccurrenceAt` and no preview
 * endpoint (KNOWN_ISSUES MOB11-001). The app shows that one server date and
 * never computes further dates itself.
 */

import type {RecurrenceBody} from '../api/unit11';
import type {RecurrenceRule} from '../api/unit11Schemas';

export const RECURRENCE_TYPES = ['DAILY', 'WEEKDAYS', 'WEEKLY', 'MONTHLY', 'YEARLY', 'CUSTOM'] as const;
export type RecurrenceType = (typeof RECURRENCE_TYPES)[number];
export const WEEK_DAYS = ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'] as const;
export type WeekDay = (typeof WEEK_DAYS)[number];

export interface RecurrenceForm {
  recurrenceType: RecurrenceType;
  frequency: string;
  intervalDays: string;
  daysOfWeek: WeekDay[];
  dayOfMonth: string;
  monthDayPolicy: 'CLAMP' | 'LAST_DAY' | 'SKIP';
  behavior: 'SCHEDULE_BASED' | 'COMPLETION_BASED';
  endMode: 'NEVER' | 'UNTIL_DATE' | 'COUNT';
  endsOn: string; // YYYY-MM-DD
  maxOccurrences: string;
  skipMissedOccurrences: boolean;
}

export function emptyForm(): RecurrenceForm {
  return {
    recurrenceType: 'WEEKLY',
    frequency: '1',
    intervalDays: '',
    daysOfWeek: [],
    dayOfMonth: '',
    monthDayPolicy: 'CLAMP',
    behavior: 'SCHEDULE_BASED',
    endMode: 'NEVER',
    endsOn: '',
    maxOccurrences: '',
    skipMissedOccurrences: false,
  };
}

function isType(v: string): v is RecurrenceType {
  return (RECURRENCE_TYPES as ReadonlyArray<string>).includes(v);
}

export function formFromRule(rule: RecurrenceRule): RecurrenceForm {
  const days = (rule.daysOfWeek ?? '')
    .split(',')
    .map(d => d.trim().toUpperCase())
    .filter((d): d is WeekDay => (WEEK_DAYS as ReadonlyArray<string>).includes(d));
  return {
    recurrenceType: isType(rule.recurrenceType) ? rule.recurrenceType : 'DAILY',
    frequency: String(rule.frequency ?? 1),
    intervalDays: rule.intervalDays != null ? String(rule.intervalDays) : '',
    daysOfWeek: days,
    dayOfMonth: rule.dayOfMonth != null ? String(rule.dayOfMonth) : '',
    monthDayPolicy: rule.monthDayPolicy === 'LAST_DAY' || rule.monthDayPolicy === 'SKIP' ? rule.monthDayPolicy : 'CLAMP',
    behavior: rule.behavior === 'COMPLETION_BASED' ? 'COMPLETION_BASED' : 'SCHEDULE_BASED',
    endMode: rule.endMode === 'UNTIL_DATE' || rule.endMode === 'COUNT' ? rule.endMode : 'NEVER',
    endsOn: rule.endsAt != null ? rule.endsAt.slice(0, 10) : '',
    maxOccurrences: rule.maxOccurrences != null ? String(rule.maxOccurrences) : '',
    skipMissedOccurrences: rule.skipMissedOccurrences === true,
  };
}

export interface FormIssue {
  field: keyof RecurrenceForm;
  message: string;
}

function intIn(v: string, min: number, max: number): number | null {
  if (!/^\d+$/.test(v.trim())) {
    return null;
  }
  const n = Number(v);
  return n >= min && n <= max ? n : null;
}

export function validateForm(f: RecurrenceForm, todayKey: string): FormIssue[] {
  const issues: FormIssue[] = [];
  if (f.recurrenceType !== 'CUSTOM' && f.recurrenceType !== 'WEEKDAYS' && intIn(f.frequency, 1, 365) == null) {
    issues.push({field: 'frequency', message: 'Repeat every 1 to 365.'});
  }
  if (f.recurrenceType === 'CUSTOM' && intIn(f.intervalDays, 1, 3650) == null) {
    issues.push({field: 'intervalDays', message: 'Enter a number of days from 1 to 3650.'});
  }
  if (f.recurrenceType === 'WEEKLY' && f.daysOfWeek.length === 0) {
    issues.push({field: 'daysOfWeek', message: 'Choose at least one day.'});
  }
  if (f.recurrenceType === 'MONTHLY' && f.dayOfMonth.trim() !== '' && intIn(f.dayOfMonth, 1, 31) == null) {
    issues.push({field: 'dayOfMonth', message: 'Day of month is 1 to 31.'});
  }
  if (f.endMode === 'UNTIL_DATE') {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(f.endsOn)) {
      issues.push({field: 'endsOn', message: 'Use the format YYYY-MM-DD.'});
    } else if (f.endsOn < todayKey) {
      issues.push({field: 'endsOn', message: 'The end date is in the past.'});
    }
  }
  if (f.endMode === 'COUNT' && intIn(f.maxOccurrences, 1, 500) == null) {
    issues.push({field: 'maxOccurrences', message: 'Stop after 1 to 500 times.'});
  }
  return issues;
}

/** The DTO body. Fields that do not apply to the chosen type are sent as null so the server clears them. */
export function bodyFromForm(f: RecurrenceForm, timezone: string, editScope?: RecurrenceBody['editScope']): RecurrenceBody {
  const order = (d: WeekDay): number => WEEK_DAYS.indexOf(d);
  const body: RecurrenceBody = {
    recurrenceType: f.recurrenceType,
    frequency: f.recurrenceType === 'CUSTOM' || f.recurrenceType === 'WEEKDAYS' ? 1 : Number(f.frequency),
    intervalDays: f.recurrenceType === 'CUSTOM' ? Number(f.intervalDays) : null,
    daysOfWeek: f.recurrenceType === 'WEEKLY' ? [...f.daysOfWeek].sort((a, b) => order(a) - order(b)).join(',') : null,
    dayOfMonth: f.recurrenceType === 'MONTHLY' && f.dayOfMonth.trim() !== '' ? Number(f.dayOfMonth) : null,
    monthDayPolicy: f.monthDayPolicy,
    behavior: f.behavior,
    endMode: f.endMode,
    endsAt: f.endMode === 'UNTIL_DATE' ? `${f.endsOn}T23:59:59.000Z` : null,
    maxOccurrences: f.endMode === 'COUNT' ? Number(f.maxOccurrences) : null,
    skipMissedOccurrences: f.skipMissedOccurrences,
    timezone,
  };
  if (editScope != null) {
    body.editScope = editScope;
  }
  return body;
}

const DAY_NAMES: Record<WeekDay, string> = {MON: 'Mon', TUE: 'Tue', WED: 'Wed', THU: 'Thu', FRI: 'Fri', SAT: 'Sat', SUN: 'Sun'};

/** A plain-language summary of a stored rule. */
export function describeRule(rule: Pick<RecurrenceRule, 'recurrenceType' | 'frequency' | 'intervalDays' | 'daysOfWeek' | 'dayOfMonth' | 'endMode' | 'endsAt' | 'maxOccurrences' | 'behavior' | 'status'>): string {
  const n = rule.frequency ?? 1;
  const every = (unit: string): string => (n === 1 ? `Every ${unit}` : `Every ${n} ${unit}s`);
  let base: string;
  switch (rule.recurrenceType) {
    case 'DAILY':
      base = every('day');
      break;
    case 'WEEKDAYS':
      base = 'Every weekday';
      break;
    case 'WEEKLY': {
      const days = (rule.daysOfWeek ?? '')
        .split(',')
        .map(d => d.trim().toUpperCase())
        .filter((d): d is WeekDay => (WEEK_DAYS as ReadonlyArray<string>).includes(d))
        .sort((a, b) => WEEK_DAYS.indexOf(a) - WEEK_DAYS.indexOf(b))
        .map(d => DAY_NAMES[d])
        .join(', ');
      base = `${every('week')}${days !== '' ? ` on ${days}` : ''}`;
      break;
    }
    case 'MONTHLY':
      base = `${every('month')}${rule.dayOfMonth != null ? ` on day ${rule.dayOfMonth}` : ''}`;
      break;
    case 'YEARLY':
      base = every('year');
      break;
    case 'CUSTOM':
      base = `Every ${rule.intervalDays ?? '?'} days`;
      break;
    default:
      base = 'Repeats';
  }
  if (rule.behavior === 'COMPLETION_BASED') {
    base += ' after completion';
  }
  if (rule.endMode === 'UNTIL_DATE' && rule.endsAt != null) {
    base += `, until ${rule.endsAt.slice(0, 10)}`;
  } else if (rule.endMode === 'COUNT' && rule.maxOccurrences != null) {
    base += `, ${rule.maxOccurrences} times`;
  }
  if (rule.status === 'PAUSED') {
    base += ' (paused)';
  } else if (rule.status === 'COMPLETED') {
    base += ' (ended)';
  }
  return base;
}

/**
 * Upcoming dates to show: only what the server returned (at most five). Today
 * that is the single `nextOccurrenceAt`; the list form keeps the screen ready
 * for a server preview without computing dates on the phone.
 */
export function serverNextDates(rule: Pick<RecurrenceRule, 'nextOccurrenceAt' | 'status'> & {upcomingOccurrences?: ReadonlyArray<string> | null}): string[] {
  if (rule.status !== 'ACTIVE') {
    return [];
  }
  const list = rule.upcomingOccurrences != null && rule.upcomingOccurrences.length > 0 ? [...rule.upcomingOccurrences] : rule.nextOccurrenceAt != null ? [rule.nextOccurrenceAt] : [];
  return list.slice(0, 5);
}
