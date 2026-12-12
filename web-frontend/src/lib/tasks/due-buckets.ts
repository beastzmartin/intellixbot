/**
 * Groups tasks by when they are due, for the Tasks list: Overdue, Today, Next 7 days, Later, No due date, Done.
 * Days are counted in the workspace (or task) timezone, the same way `formatDue` labels them.
 * Framework-free so it can be unit tested.
 */

// Same day counting as `daysFromToday` in task-format.ts; kept here so this module has no imports
// (the unit tests run it directly with Node).
function safeZone(timeZone?: string | null): string {
  try {
    new Intl.DateTimeFormat('en', { timeZone: timeZone || 'UTC' });
    return timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}

function dayNumber(date: Date, timeZone: string): number {
  const [y, m, d] = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(date).split('-').map(Number);
  return Date.UTC(y, m - 1, d) / 86_400_000;
}

function daysFromToday(iso: string, timeZone: string | null | undefined, now: Date): number {
  const tz = safeZone(timeZone);
  return Math.round(dayNumber(new Date(iso), tz) - dayNumber(now, tz));
}

export type DueBucket = 'overdue' | 'today' | 'week' | 'later' | 'none' | 'done';

export const DUE_BUCKETS: ReadonlyArray<{ key: DueBucket; label: string }> = [
  { key: 'overdue', label: 'Overdue' },
  { key: 'today', label: 'Today' },
  { key: 'week', label: 'Next 7 days' },
  { key: 'later', label: 'Later' },
  { key: 'none', label: 'No due date' },
  { key: 'done', label: 'Done' },
];

interface Bucketable {
  dueDate?: string | null;
  dueTimezone?: string | null;
  status?: { category?: string } | null;
}

export function dueBucketOf(task: Bucketable, timeZone?: string | null, now = new Date()): DueBucket {
  const cat = task.status?.category;
  if (cat === 'DONE' || cat === 'CANCELLED') return 'done';
  if (!task.dueDate) return 'none';
  if (new Date(task.dueDate).getTime() < now.getTime()) return 'overdue';
  const diff = daysFromToday(task.dueDate, task.dueTimezone || timeZone, now);
  if (diff <= 0) return 'today';
  if (diff <= 7) return 'week';
  return 'later';
}

/** Buckets in display order, empty ones left out. Order inside a bucket is kept as the server sorted it. */
export function groupByDue<T extends Bucketable>(tasks: T[], timeZone?: string | null, now = new Date()): Array<{ key: DueBucket; label: string; items: T[] }> {
  const map = new Map<DueBucket, T[]>();
  tasks.forEach((t) => {
    const b = dueBucketOf(t, timeZone, now);
    const list = map.get(b);
    if (list) list.push(t);
    else map.set(b, [t]);
  });
  return DUE_BUCKETS.filter((b) => map.has(b.key)).map((b) => ({ key: b.key, label: b.label, items: map.get(b.key)! }));
}

/** "YYYY-MM-DD" for today in the given timezone (quick add into the Today group). */
export function todayIn(timeZone?: string | null, now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: safeZone(timeZone), year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}
