import { Prisma } from '@prisma/client';
import { dec, roundDec } from '../../../common/utils/decimal.util';

/**
 * Independent financial-precision reconciliation & bounded batch backfill helpers (PHX-028 Facet 1).
 * Validates attendance units, fractional leave balances, adjustments, monthly summaries,
 * period snapshots, and finalized payroll stability from raw source records.
 */

export interface SourceAttendanceRecordInput {
  id: string;
  dateKey: string;
  status: string;
  payableUnits: Prisma.Decimal.Value | number;
  paidLeaveMinutes?: number | null;
  unpaidLeaveMinutes?: number | null;
  isHoliday?: boolean;
  isWeeklyOff?: boolean;
  updatedAt?: Date;
}

export interface SourceLeaveRecordInput {
  id: string;
  status: string;
  isPaid: boolean;
  totalDays: Prisma.Decimal.Value | number;
  startDateKey: string;
  endDateKey: string;
  durationMode?: string | null;
}

export interface SourceAdjustmentInput {
  id: string;
  dateKey: string;
  beforePayableUnits: Prisma.Decimal.Value | number;
  afterPayableUnits: Prisma.Decimal.Value | number;
  recordedDelta?: Prisma.Decimal.Value | number | null;
}

export interface IndependentReconciliationCase {
  employeeId: string;
  employeeLabel: string;
  periodKey: string;
  sourceAttendanceUnits: number;
  leaveUnits: number;
  adjustmentImpactUnits: number;
  expectedTotalUnits: number;
  actualTotalUnits: number;
  difference: number;
  reconciled: boolean;
  levelDetails: {
    level1RecordMismatchCount: number;
    level2LeaveBalanceDiff: number;
    level3AdjustmentMismatchCount: number;
    level4MonthlySummaryDiff: number;
    level5SnapshotDiff: number;
    level6FinalizedRunPreserved: boolean;
  };
}

/** Normalizes a legacy IEEE-754 float literal using integer/fixed-scale rounding when reconciling migrated rows. */
export function normalizeLegacyFloatToDecimal(value: number, scale = 4): Prisma.Decimal {
  return roundDec(dec(value), scale);
}

/** Independently reconciles a synthetic or live employee-period dataset across Levels 1-6. */
export function reconcileEmployeePeriodIndependently(params: {
  employeeId: string;
  employeeLabel: string;
  periodKey: string;
  attendanceRecords: SourceAttendanceRecordInput[];
  expectedDailyUnitsByRecordId: Record<string, Prisma.Decimal.Value | number>;
  standalonePaidLeaves?: SourceLeaveRecordInput[];
  leaveBalanceSnapshot?: {
    startingBalance: Prisma.Decimal.Value | number;
    approvedDeductions: Array<Prisma.Decimal.Value | number>;
    actualRemainingBalance: Prisma.Decimal.Value | number;
  };
  adjustments?: SourceAdjustmentInput[];
  monthlySummaryPayableUnits?: Prisma.Decimal.Value | number;
  periodSnapshotPayableDays?: Prisma.Decimal.Value | number;
  finalizedPayrollBeforeAfter?: {
    beforePayableDays: Prisma.Decimal.Value | number;
    beforeGrossPay: Prisma.Decimal.Value | number;
    beforeNetPay: Prisma.Decimal.Value | number;
    afterPayableDays: Prisma.Decimal.Value | number;
    afterGrossPay: Prisma.Decimal.Value | number;
    afterNetPay: Prisma.Decimal.Value | number;
  };
}): IndependentReconciliationCase {
  // Level 1: Individual attendance record vs expected payable units
  let level1RecordMismatchCount = 0;
  let sourceAttendanceDec = dec(0);
  const recDateSet = new Set<string>();
  for (const r of params.attendanceRecords) {
    recDateSet.add(r.dateKey);
    const actualUnits = dec(r.payableUnits);
    sourceAttendanceDec = sourceAttendanceDec.plus(actualUnits);
    const expectedRaw = params.expectedDailyUnitsByRecordId[r.id];
    if (expectedRaw !== undefined) {
      if (!roundDec(actualUnits, 4).equals(roundDec(dec(expectedRaw), 4))) {
        level1RecordMismatchCount += 1;
      }
    }
  }

  // Level 2: Approved leave records vs expected fractional balance impact
  let level2LeaveBalanceDiff = 0;
  if (params.leaveBalanceSnapshot) {
    const deducted = params.leaveBalanceSnapshot.approvedDeductions.reduce<Prisma.Decimal>(
      (acc, d) => acc.plus(dec(d)),
      dec(0),
    );
    const expectedRemaining = roundDec(dec(params.leaveBalanceSnapshot.startingBalance).minus(deducted), 4);
    const actualRemaining = roundDec(dec(params.leaveBalanceSnapshot.actualRemainingBalance), 4);
    level2LeaveBalanceDiff = expectedRemaining.minus(actualRemaining).toNumber();
  }

  let standaloneLeaveDec = dec(0);
  for (const lr of params.standalonePaidLeaves || []) {
    if (lr.status === 'APPROVED' && lr.isPaid && !recDateSet.has(lr.startDateKey)) {
      standaloneLeaveDec = standaloneLeaveDec.plus(dec(lr.totalDays));
    }
  }

  // Level 3: Adjustments delta check
  let level3AdjustmentMismatchCount = 0;
  let adjustmentImpactDec = dec(0);
  for (const adj of params.adjustments || []) {
    const expectedDelta = roundDec(dec(adj.afterPayableUnits).minus(dec(adj.beforePayableUnits)), 4);
    adjustmentImpactDec = adjustmentImpactDec.plus(expectedDelta);
    if (adj.recordedDelta !== undefined && adj.recordedDelta !== null) {
      if (!roundDec(dec(adj.recordedDelta), 4).equals(expectedDelta)) {
        level3AdjustmentMismatchCount += 1;
      }
    }
  }

  // Level 4 & Level 5: Monthly summary (scale 4) and Payroll Period Snapshot (scale 2 boundary)
  const expectedTotalDec = roundDec(sourceAttendanceDec.plus(standaloneLeaveDec), 4);
  const summaryActualDec =
    params.monthlySummaryPayableUnits !== undefined ? roundDec(dec(params.monthlySummaryPayableUnits), 4) : expectedTotalDec;
  const level4MonthlySummaryDiff = roundDec(summaryActualDec.minus(expectedTotalDec), 4).toNumber();

  const expectedSnapshotDec = roundDec(expectedTotalDec, 2);
  const actualSnapshotDec =
    params.periodSnapshotPayableDays !== undefined ? roundDec(dec(params.periodSnapshotPayableDays), 2) : expectedSnapshotDec;
  const level5SnapshotDiff = roundDec(actualSnapshotDec.minus(expectedSnapshotDec), 2).toNumber();

  // Level 6: Finalized historical payroll immutability check
  let level6FinalizedRunPreserved = true;
  if (params.finalizedPayrollBeforeAfter) {
    const f = params.finalizedPayrollBeforeAfter;
    level6FinalizedRunPreserved =
      roundDec(dec(f.beforePayableDays), 2).equals(roundDec(dec(f.afterPayableDays), 2)) &&
      roundDec(dec(f.beforeGrossPay), 2).equals(roundDec(dec(f.afterGrossPay), 2)) &&
      roundDec(dec(f.beforeNetPay), 2).equals(roundDec(dec(f.afterNetPay), 2));
  }

  const diffDec = roundDec(actualSnapshotDec.minus(expectedSnapshotDec), 4);

  return {
    employeeId: params.employeeId,
    employeeLabel: params.employeeLabel,
    periodKey: params.periodKey,
    sourceAttendanceUnits: roundDec(sourceAttendanceDec, 4).toNumber(),
    leaveUnits: roundDec(standaloneLeaveDec, 4).toNumber(),
    adjustmentImpactUnits: roundDec(adjustmentImpactDec, 4).toNumber(),
    expectedTotalUnits: expectedTotalDec.toNumber(),
    actualTotalUnits:
      params.periodSnapshotPayableDays !== undefined ? actualSnapshotDec.toNumber() : summaryActualDec.toNumber(),
    difference: params.monthlySummaryPayableUnits !== undefined ? level4MonthlySummaryDiff : diffDec.toNumber(),
    reconciled:
      level1RecordMismatchCount === 0 &&
      level2LeaveBalanceDiff === 0 &&
      level3AdjustmentMismatchCount === 0 &&
      level4MonthlySummaryDiff === 0 &&
      level5SnapshotDiff === 0 &&
      level6FinalizedRunPreserved,
    levelDetails: {
      level1RecordMismatchCount,
      level2LeaveBalanceDiff,
      level3AdjustmentMismatchCount,
      level4MonthlySummaryDiff,
      level5SnapshotDiff,
      level6FinalizedRunPreserved,
    },
  };
}

export interface BoundedBackfillBatchResult {
  processedKeys: number;
  updatedRows: number;
  skippedConcurrentRows: number;
  skippedLockedRows: number;
  lastCursorKey: string | null;
  completed: boolean;
}

/**
 * Bounded, restartable keyset-cursor reconciler for AttendanceMonthlySummary rows.
 * Skips locked period months and compares `updatedAt` against a concurrent-write floor
 * so an older backfill read never overwrites a newer authoritative write.
 */
export async function runBoundedMonthlySummaryReconciliationBatch<
  TRow extends {
    id: string;
    employeeId: string;
    userId?: string | null;
    date: Date;
    payableUnits: Prisma.Decimal.Value | number;
    updatedAt: Date;
  },
>(params: {
  records: TRow[];
  batchSize: number;
  cursorKey?: string | null;
  maxBatches?: number;
  lockedMonths?: Set<string>;
  getExistingSummary: (employeeId: string, month: string) => Promise<{ payableUnits: Prisma.Decimal.Value; updatedAt: Date } | null>;
  writeSummaryIfUnchanged: (
    employeeId: string,
    userId: string | null,
    month: string,
    payableUnits: Prisma.Decimal,
    expectedPriorUpdatedAt: Date | null,
  ) => Promise<'UPDATED' | 'SKIPPED_CONCURRENT'>;
}): Promise<BoundedBackfillBatchResult> {
  const locked = params.lockedMonths || new Set<string>();
  const groups = new Map<string, { key: string; employeeId: string; userId: string | null; month: string; rows: TRow[] }>();

  for (const r of params.records) {
    const month = `${r.date.getUTCFullYear()}-${String(r.date.getUTCMonth() + 1).padStart(2, '0')}`;
    const key = `${r.employeeId}|${month}`;
    let g = groups.get(key);
    if (!g) {
      g = { key, employeeId: r.employeeId, userId: r.userId ?? null, month, rows: [] };
      groups.set(key, g);
    }
    g.rows.push(r);
  }

  const orderedKeys = Array.from(groups.keys()).sort();
  const eligibleKeys = params.cursorKey ? orderedKeys.filter((k) => k > params.cursorKey!) : orderedKeys;

  const batchSize = Math.max(1, params.batchSize);
  const maxBatches = params.maxBatches ?? Number.POSITIVE_INFINITY;

  let processedKeys = 0;
  let updatedRows = 0;
  let skippedConcurrentRows = 0;
  let skippedLockedRows = 0;
  let lastCursorKey: string | null = params.cursorKey ?? null;
  let batchesRun = 0;

  for (let offset = 0; offset < eligibleKeys.length && batchesRun < maxBatches; offset += batchSize) {
    const slice = eligibleKeys.slice(offset, offset + batchSize);
    for (const key of slice) {
      const grp = groups.get(key)!;
      if (locked.has(grp.month)) {
        skippedLockedRows += 1;
        lastCursorKey = key;
        processedKeys += 1;
        continue;
      }

      const existingBeforeRead = await params.getExistingSummary(grp.employeeId, grp.month);
      const total = roundDec(
        grp.rows.reduce((acc, row) => acc.plus(dec(row.payableUnits)), dec(0)),
        4,
      );

      const outcome = await params.writeSummaryIfUnchanged(
        grp.employeeId,
        grp.userId,
        grp.month,
        total,
        existingBeforeRead?.updatedAt ?? null,
      );
      if (outcome === 'UPDATED') {
        updatedRows += 1;
      } else {
        skippedConcurrentRows += 1;
      }
      lastCursorKey = key;
      processedKeys += 1;
    }
    batchesRun += 1;
  }

  const remaining = eligibleKeys.filter((k) => (lastCursorKey ? k > lastCursorKey : true));
  return {
    processedKeys,
    updatedRows,
    skippedConcurrentRows,
    skippedLockedRows,
    lastCursorKey,
    completed: remaining.length === 0,
  };
}
