import { EffectiveAttendancePolicy } from '../../modules/hr/domain/attendance-calculator';
import {
  dateKeyToUtcDate,
  localDateTimeInTzToUtc,
} from '../../modules/hrms/domain/workforce-calculator';
import { SizeProfile, TIMEZONE, TZ_OFFSET_MINUTES } from './config';
import { IndustryDefinition, IsoDay, ShiftDef, WorkModeMix } from './industry-types';
import { demoId, Rng } from './random';

/** Everything the planner needs that only the database (setup phase) can provide. */
export interface WorkspaceContext {
  seed: string;
  industry: IndustryDefinition;
  size: SizeProfile;
  /** The instant the dataset is anchored to; stored on the workspace so later runs reuse it. */
  anchorAt: Date;
  workspaceId: string;
  ownerUserId: string;
  ownerEmployeeId: string | null;
  /** System role key → role id. */
  roleIds: Record<string, string>;
  statusIds: {
    backlog: string;
    todo: string;
    doing: string;
    review: string;
    done: string;
    cancelled: string;
  };
  leaveTypes: Array<{
    id: string;
    code: string;
    name: string;
    isPaid: boolean;
    annualQuota: number;
    prorate: boolean;
    accrualFrequency: string;
  }>;
  expenseCategories: Array<{ id: string; code: string; name: string }>;
  /** The workspace's default attendance policy, resolved by the app's own resolver. */
  policy: EffectiveAttendancePolicy;
}

export interface PlannedEmployee {
  index: number;
  userId: string;
  employeeId: string;
  membershipId: string;
  code: string;
  fullName: string;
  firstName: string;
  lastName: string;
  gender: 'M' | 'F';
  departmentIndex: number;
  departmentId: string;
  departmentName: string;
  designation: string;
  designationId: string;
  level: number;
  branchIndex: number;
  branchId: string;
  teamId: string | null;
  workMode: WorkModeMix;
  shiftCodes: string[];
  /** Fixed day off when the shift and industry have none (24×7 rosters). */
  personalOff: IsoDay | null;
  managerUserId: string;
  managerEmployeeId: string | null;
  joinKey: string;
  exitKey: string | null;
  status: string;
  employmentType: string;
  roleKey: string;
  /** Personal tendencies so attendance is not uniform. */
  traits: { late: number; absent: number; overtime: number; wfh: number };
}

export interface ShiftRef {
  def: ShiftDef;
  id: string;
  weeklyOff: IsoDay[];
}

/** Deterministic id for a key inside this workspace's demo data. */
export function keyId(ctx: Pick<WorkspaceContext, 'seed' | 'industry'>, key: string): string {
  return demoId(ctx.seed, `${ctx.industry.code}:${key}`);
}

export function rngFor(ctx: Pick<WorkspaceContext, 'seed' | 'industry'>, stream: string): Rng {
  return new Rng(`${ctx.seed}:${ctx.industry.code}:${stream}`);
}

/** Date key (YYYY-MM-DD) in IST. */
export function istKey(d: Date): string {
  return new Date(d.getTime() + TZ_OFFSET_MINUTES * 60_000).toISOString().slice(0, 10);
}

export function addDays(key: string, days: number): string {
  const d = dateKeyToUtcDate(key);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function daysBetween(fromKey: string, toKey: string): number {
  return Math.round(
    (dateKeyToUtcDate(toKey).getTime() - dateKeyToUtcDate(fromKey).getTime()) / 86_400_000,
  );
}

/** A wall-clock time in IST on a date, shifted by minutes. Uses the app's own conversion. */
export function istAt(key: string, hhmm: string, plusMinutes = 0): Date {
  const base = localDateTimeInTzToUtc(key, hhmm, TIMEZONE);
  return new Date(base.getTime() + plusMinutes * 60_000);
}

export function minutesOf(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
}

/** Shift length in minutes, across midnight when needed. */
export function shiftMinutes(def: ShiftDef): number {
  let m = minutesOf(def.end) - minutesOf(def.start);
  if (m <= 0) m += 24 * 60;
  return m;
}
