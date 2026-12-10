import {formatDayKey, formatTime} from '../../components/dates';

export interface DiffEntry {
  readonly key: string;
  readonly label: string;
  readonly before: string;
  readonly after: string;
}

const FIELD_LABELS: Readonly<Record<string, string>> = {
  checkInAt: 'Check-in time',
  checkOutAt: 'Check-out time',
  requestedCheckInAt: 'Check-in time',
  requestedCheckOutAt: 'Check-out time',
  workMode: 'Work mode',
  requestedWorkMode: 'Work mode',
  status: 'Status',
  shiftName: 'Shift',
  workMinutes: 'Worked time',
  lateMinutes: 'Late minutes',
  earlyDepartureMinutes: 'Early exit',
  overtimeMinutes: 'Overtime',
  reason: 'Reason',
  date: 'Date',
  targetDate: 'Date',
};

function humanFieldLabel(key: string): string {
  const mapped = FIELD_LABELS[key];
  if (mapped != null) {
    return mapped;
  }
  return key
    .replace(/([A-Z])/g, ' $1')
    .replace(/_/g, ' ')
    .replace(/^\w/, c => c.toUpperCase())
    .trim();
}

function formatFieldValue(
  key: string,
  val: unknown,
  prefs?: {timeZone?: string | null; hour12?: boolean},
): string {
  if (val == null || val === '') {
    return 'Not set';
  }
  if (typeof val === 'boolean') {
    return val ? 'Yes' : 'No';
  }
  if (typeof val === 'number') {
    if (/minutes$/i.test(key)) {
      const h = Math.floor(val / 60);
      const m = val % 60;
      return h > 0 ? `${h}h ${m}m` : `${m}m`;
    }
    return String(val);
  }
  if (typeof val === 'string') {
    if (/^\d{4}-\d{2}-\d{2}T/.test(val) && !Number.isNaN(Date.parse(val))) {
      return formatTime(val, {
        timeZone: prefs?.timeZone ?? null,
        hour12: prefs?.hour12 ?? true,
      });
    }
    if (/^\d{4}-\d{2}-\d{2}$/.test(val)) {
      return formatDayKey(val);
    }
    if (/^[A-Z0-9_]{2,}$/.test(val)) {
      return val
        .toLowerCase()
        .replace(/_/g, ' ')
        .replace(/\b\w/g, c => c.toUpperCase());
    }
    return val;
  }
  return Array.isArray(val) ? val.map(v => String(v)).join(', ') : 'Structured detail';
}

export function buildHumanSnapshotDiff(
  savedBefore: Record<string, unknown> | null | undefined,
  savedAfter: Record<string, unknown> | null | undefined,
  prefs?: {timeZone?: string | null; hour12?: boolean},
): DiffEntry[] {
  const before = savedBefore ?? {};
  const after = savedAfter ?? {};
  const keys = Array.from(new Set([...Object.keys(before), ...Object.keys(after)]));
  const out: DiffEntry[] = [];
  for (const key of keys) {
    const b = formatFieldValue(key, before[key], prefs);
    const a = formatFieldValue(key, after[key], prefs);
    if (b === 'Not set' && a === 'Not set') {
      continue;
    }
    out.push({
      key,
      label: humanFieldLabel(key),
      before: b,
      after: a,
    });
  }
  return out;
}

export function formatReadablePayloadLines(
  record: Record<string, unknown> | null | undefined,
  prefs?: {timeZone?: string | null; hour12?: boolean},
): string[] {
  if (record == null) {
    return [];
  }
  return Object.entries(record).map(
    ([k, v]) => `${humanFieldLabel(k)}: ${formatFieldValue(k, v, prefs)}`,
  );
}
