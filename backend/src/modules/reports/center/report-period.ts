import { getZonedParts, zonedWallClockToUtc } from '../../../common/utils/timezone-date.util';
import { PeriodPreset, ReportConfig } from './report-config';

export interface ResolvedPeriod {
  /** Inclusive UTC start, or null for no lower bound */
  start: Date | null;
  /** Exclusive UTC end, or null for no upper bound */
  end: Date | null;
  label: string;
  timezone: string;
  weekStartsOn?: number;
}

export const PERIOD_LABELS: Record<PeriodPreset, string> = {
  ALL_TIME: 'All Time',
  TODAY: 'Today',
  YESTERDAY: 'Yesterday',
  LAST_7_DAYS: 'Last 7 Days',
  LAST_14_DAYS: 'Last 14 Days',
  LAST_30_DAYS: 'Last 30 Days',
  THIS_WEEK: 'This Week',
  LAST_WEEK: 'Last Week',
  THIS_MONTH: 'This Month',
  LAST_MONTH: 'Last Month',
  THIS_QUARTER: 'This Quarter',
  LAST_QUARTER: 'Last Quarter',
  THIS_YEAR: 'This Year',
  LAST_YEAR: 'Last Year',
  CUSTOM: 'Custom Period',
};

/** Calendar arithmetic on plain dates. Only the edges are converted to UTC, so DST days stay correct. */
const day = (y: number, m: number, d: number): Date => new Date(Date.UTC(y, m - 1, d));
const plus = (d: Date, days: number): Date => new Date(d.getTime() + days * 86_400_000);
const ymd = (d: Date): string => d.toISOString().slice(0, 10);

export function localMidnight(d: Date, timezone: string): Date {
  return zonedWallClockToUtc(
    d.getUTCFullYear(),
    d.getUTCMonth() + 1,
    d.getUTCDate(),
    0,
    0,
    0,
    timezone,
  );
}

/** Relative presets become fixed instants here, once, when the report is generated. */
export function resolvePeriod(
  period: ReportConfig['period'],
  timezone: string,
  weekStartsOn: number,
  now = new Date(),
): ResolvedPeriod {
  const z = getZonedParts(now, timezone);
  const today = day(z.year, z.month, z.day);
  const quarter = Math.floor((z.month - 1) / 3) * 3 + 1;
  const week = plus(today, -((today.getUTCDay() - weekStartsOn + 7) % 7));
  let range: [Date, Date] | null = null; // Local dates, end exclusive

  switch (period.preset) {
    case 'TODAY':
      range = [today, plus(today, 1)];
      break;
    case 'YESTERDAY':
      range = [plus(today, -1), today];
      break;
    case 'LAST_7_DAYS':
      range = [plus(today, -6), plus(today, 1)];
      break;
    case 'LAST_14_DAYS':
      range = [plus(today, -13), plus(today, 1)];
      break;
    case 'LAST_30_DAYS':
      range = [plus(today, -29), plus(today, 1)];
      break;
    case 'THIS_WEEK':
      range = [week, plus(week, 7)];
      break;
    case 'LAST_WEEK':
      range = [plus(week, -7), week];
      break;
    case 'THIS_MONTH':
      range = [day(z.year, z.month, 1), day(z.year, z.month + 1, 1)];
      break;
    case 'LAST_MONTH':
      range = [day(z.year, z.month - 1, 1), day(z.year, z.month, 1)];
      break;
    case 'THIS_QUARTER':
      range = [day(z.year, quarter, 1), day(z.year, quarter + 3, 1)];
      break;
    case 'LAST_QUARTER':
      range = [day(z.year, quarter - 3, 1), day(z.year, quarter, 1)];
      break;
    case 'THIS_YEAR':
      range = [day(z.year, 1, 1), day(z.year + 1, 1, 1)];
      break;
    case 'LAST_YEAR':
      range = [day(z.year - 1, 1, 1), day(z.year, 1, 1)];
      break;
    case 'CUSTOM':
      return resolveCustom(period, timezone);
    default:
      return { start: null, end: null, label: PERIOD_LABELS.ALL_TIME, timezone };
  }
  const last = plus(range[1], -1);
  const span = ymd(range[0]) === ymd(last) ? ymd(range[0]) : `${ymd(range[0])} to ${ymd(last)}`;
  return {
    start: localMidnight(range[0], timezone),
    end: localMidnight(range[1], timezone),
    label: `${PERIOD_LABELS[period.preset]} (${span})`,
    timezone,
  };
}

function resolveCustom(period: ReportConfig['period'], timezone: string): ResolvedPeriod {
  const at = (date: string, time: string, addMinutes = 0): Date => {
    const [year, month, d] = date.split('-').map(Number);
    const [hour, minute] = time.split(':').map(Number);
    return new Date(
      zonedWallClockToUtc(year, month, d, hour, minute, 0, timezone).getTime() +
        addMinutes * 60_000,
    );
  };
  const start = at(period.startDate!, period.startTime || '00:00');
  // An end time is inclusive to the minute; without one the whole end day counts
  const end = period.endTime
    ? at(period.endDate!, period.endTime, 1)
    : localMidnight(plus(new Date(`${period.endDate}T00:00:00Z`), 1), timezone);
  const s = `${period.startDate}${period.startTime ? ` ${period.startTime}` : ''}`;
  const e = `${period.endDate}${period.endTime ? ` ${period.endTime}` : ''}`;
  return { start, end, label: s === e ? s : `${s} to ${e}`, timezone };
}
