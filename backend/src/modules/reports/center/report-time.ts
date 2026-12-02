import { TimeTotals } from './report-columns.registry';

export interface TimedEntry {
  userId: string;
  startedAt: Date;
  endedAt: Date | null;
  durationSeconds: number | null;
  entryType: string;
  isBillable: boolean;
  approvalStatus: string;
}

/**
 * Finished, not rejected sessions. Overlapping timer sessions of the same person count once; manual entries are
 * statements of duration, so each counts in full. No finished session means unknown (null), never zero.
 */
export function sumTime(entries: TimedEntry[]): TimeTotals {
  const counted = entries.filter(
    (e) => e.endedAt && e.durationSeconds !== null && e.approvalStatus !== 'REJECTED',
  );
  const total = (list: TimedEntry[]): number | null => {
    if (!list.length) return null;
    let sum = 0;
    const timed = new Map<string, Array<[number, number]>>();
    for (const e of list) {
      if (e.entryType === 'MANUAL') {
        sum += e.durationSeconds!;
        continue;
      }
      const start = e.startedAt.getTime();
      const spans = timed.get(e.userId) || [];
      spans.push([start, start + e.durationSeconds! * 1000]);
      timed.set(e.userId, spans);
    }
    for (const spans of timed.values()) {
      spans.sort((x, y) => x[0] - y[0]);
      let end = -Infinity;
      for (const [s, e] of spans) {
        sum += Math.max(0, e - Math.max(s, end)) / 1000;
        end = Math.max(end, e);
      }
    }
    return Math.round(sum);
  };
  const billable = counted.filter((e) => e.isBillable);
  const other = counted.filter((e) => !e.isBillable);
  return {
    total: total(counted),
    billable: counted.length ? (total(billable) ?? 0) : null,
    nonBillable: counted.length ? (total(other) ?? 0) : null,
    sessions: entries.filter((e) => e.approvalStatus !== 'REJECTED').length,
    first: entries[0]?.startedAt ?? null,
    last: entries.at(-1)?.startedAt ?? null,
  };
}
