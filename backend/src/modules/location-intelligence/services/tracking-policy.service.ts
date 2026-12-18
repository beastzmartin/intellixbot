import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../core/database/prisma.service';
import { PermissionKey } from '../../rbac/constants/permissions.constant';
import { isWithinWeekly, parseWeeklySchedule, WeeklySchedule } from '../domain/schedule';
import { LocationAccessService } from './location-access.service';

export type TrackingReason =
  | 'MODULE_OFF'
  | 'NOT_ELIGIBLE'
  | 'NO_POLICY'
  | 'NO_CONSENT'
  | 'PAUSED'
  | 'OUTSIDE_SCHEDULE'
  | 'NOT_CHECKED_IN'
  | 'NO_ACTIVE_TASK';

export interface ActivePolicy {
  id: string;
  name: string;
  description: string | null;
  scheduleType: string;
  schedule: WeeklySchedule | null;
  movingIntervalSeconds: number;
  stationaryIntervalSeconds: number;
  /** How the policy reached this person */
  matchedBy: 'MEMBER' | 'DEPARTMENT' | 'ROLE';
}

export interface TrackingDecision {
  moduleActive: boolean;
  eligible: boolean;
  policy: ActivePolicy | null;
  consent: { status: 'GRANTED' | 'WITHDRAWN' | 'NONE'; version: number | null; current: boolean; decidedAt: string | null };
  disclosure: { version: number; text: string };
  paused: boolean;
  /** Recording is allowed right now */
  authorisedNow: boolean;
  /** Why recording is not allowed right now (null when it is) */
  reason: TrackingReason | null;
  timezone: string;
}

/** A closed-open time interval during which a policy authorises recording. */
type Interval = [number, number];

/**
 * Decides whether a person may be tracked, under which policy, and at which instants.
 * Tracking needs ALL of: module active, `location_intel.tracked`, an active policy assigned to them
 * (member, department or role), consent to the current disclosure, not paused, and the policy's schedule.
 */
@Injectable()
export class TrackingPolicyService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: LocationAccessService,
  ) {}

  async decide(workspaceId: string, userId: string, at = new Date()): Promise<TrackingDecision> {
    const [state, config, timezone] = await Promise.all([
      this.access.moduleState(workspaceId),
      this.access.workspaceConfig(workspaceId),
      this.access.workspaceTimezone(workspaceId),
    ]);
    const [eligible, policy, consentRow, tracker] = await Promise.all([
      this.access.can(userId, workspaceId, PermissionKey.LOCATION_INTEL_TRACKED).catch(() => false),
      this.policyFor(workspaceId, userId, config),
      this.prisma.locationConsent.findUnique({ where: { workspaceId_userId: { workspaceId, userId } } }),
      this.prisma.locationTrackerState.findUnique({
        where: { workspaceId_userId: { workspaceId, userId } },
        select: { paused: true },
      }),
    ]);
    const consentCurrent =
      consentRow?.status === 'GRANTED' && consentRow.disclosureVersion === config.disclosureVersion;
    const paused = !!tracker?.paused;
    const decision: TrackingDecision = {
      moduleActive: state.active,
      eligible,
      policy,
      consent: {
        status: (consentRow?.status as 'GRANTED' | 'WITHDRAWN') ?? 'NONE',
        version: consentRow?.disclosureVersion ?? null,
        current: consentCurrent,
        decidedAt: consentRow?.decidedAt?.toISOString() ?? null,
      },
      disclosure: { version: config.disclosureVersion, text: config.disclosureText },
      paused,
      authorisedNow: false,
      reason: null,
      timezone,
    };
    if (!state.active) decision.reason = 'MODULE_OFF';
    else if (!eligible) decision.reason = 'NOT_ELIGIBLE';
    else if (!policy) decision.reason = 'NO_POLICY';
    else if (!consentCurrent) decision.reason = 'NO_CONSENT';
    else if (paused) decision.reason = 'PAUSED';
    else {
      const windows = await this.authorisedIntervals(workspaceId, userId, policy, timezone, at, at);
      decision.authorisedNow = windows.some(([s, e]) => at.getTime() >= s && at.getTime() < e);
      if (!decision.authorisedNow) {
        decision.reason =
          policy.scheduleType === 'ATTENDANCE'
            ? 'NOT_CHECKED_IN'
            : policy.scheduleType === 'TASK'
            ? 'NO_ACTIVE_TASK'
            : 'OUTSIDE_SCHEDULE';
      }
    }
    return decision;
  }

  /** The highest-priority active policy assigned to the person directly, via a department, or via their role. */
  async policyFor(
    workspaceId: string,
    userId: string,
    config: { movingIntervalSeconds: number; stationaryIntervalSeconds: number },
  ): Promise<ActivePolicy | null> {
    const [membership, departments] = await Promise.all([
      this.prisma.workspaceMembership.findUnique({
        where: { workspaceId_userId: { workspaceId, userId } },
        select: { roleId: true, status: true, departmentId: true },
      }),
      this.prisma.departmentMember.findMany({
        where: { userId, department: { workspaceId, deletedAt: null } },
        select: { departmentId: true },
      }),
    ]);
    if (!membership || membership.status !== 'ACTIVE') return null;
    const deptIds = new Set(departments.map((d) => d.departmentId));
    if (membership.departmentId) deptIds.add(membership.departmentId);

    const or: any[] = [{ targetType: 'MEMBER', targetId: userId }, { targetType: 'ROLE', targetId: membership.roleId }];
    if (deptIds.size) or.push({ targetType: 'DEPARTMENT', targetId: { in: [...deptIds] } });

    const matches = await this.prisma.locationPolicyAssignment.findMany({
      where: { workspaceId, OR: or, policy: { isActive: true, archivedAt: null } },
      include: { policy: true },
    });
    if (!matches.length) return null;
    // Member assignment beats department beats role at equal priority
    const rank = { MEMBER: 3, DEPARTMENT: 2, ROLE: 1 } as Record<string, number>;
    matches.sort(
      (a, b) =>
        b.policy.priority - a.policy.priority ||
        rank[b.targetType] - rank[a.targetType] ||
        b.policy.updatedAt.getTime() - a.policy.updatedAt.getTime(),
    );
    const best = matches[0];
    let schedule: WeeklySchedule | null = null;
    if (best.policy.schedule && ['WORKING_HOURS', 'CUSTOM'].includes(best.policy.scheduleType)) {
      try {
        schedule = parseWeeklySchedule(best.policy.schedule);
      } catch {
        schedule = null; // A broken schedule authorises nothing
      }
    }
    return {
      id: best.policy.id,
      name: best.policy.name,
      description: best.policy.description,
      scheduleType: best.policy.scheduleType,
      schedule,
      movingIntervalSeconds: best.policy.movingIntervalSeconds ?? config.movingIntervalSeconds,
      stationaryIntervalSeconds: best.policy.stationaryIntervalSeconds ?? config.stationaryIntervalSeconds,
      matchedBy: best.targetType as ActivePolicy['matchedBy'],
    };
  }

  /**
   * Builds a predicate telling whether an instant in [from, to] is authorised for recording.
   * Used to accept or refuse each reading of an ingest batch by its own timestamp.
   */
  async authorisedPredicate(
    workspaceId: string,
    userId: string,
    policy: ActivePolicy,
    timezone: string,
    from: Date,
    to: Date,
  ): Promise<(t: Date) => boolean> {
    if (policy.scheduleType === 'WORKING_HOURS' || policy.scheduleType === 'CUSTOM') {
      const schedule = policy.schedule;
      return (t) => !!schedule && isWithinWeekly(schedule, t, timezone);
    }
    const intervals = await this.authorisedIntervals(workspaceId, userId, policy, timezone, from, to);
    return (t) => intervals.some(([s, e]) => t.getTime() >= s && t.getTime() < e);
  }

  /** Attendance / task intervals overlapping [from, to]. Weekly schedules are evaluated per instant instead. */
  private async authorisedIntervals(
    workspaceId: string,
    userId: string,
    policy: ActivePolicy,
    timezone: string,
    from: Date,
    to: Date,
  ): Promise<Interval[]> {
    const now = Math.max(Date.now(), to.getTime());
    if (policy.scheduleType === 'WORKING_HOURS' || policy.scheduleType === 'CUSTOM') {
      // Represent the single instant check as an interval around `from`
      const ok = !!policy.schedule && isWithinWeekly(policy.schedule, from, timezone);
      return ok ? [[from.getTime(), from.getTime() + 1]] : [];
    }
    if (policy.scheduleType === 'ATTENDANCE') {
      const [records, wsSettings] = await Promise.all([
        this.prisma.attendanceRecord.findMany({
          where: {
            workspaceId,
            userId,
            checkInAt: { not: null, lte: to },
            OR: [{ checkOutAt: null }, { checkOutAt: { gte: from } }],
            date: { gte: new Date(from.getTime() - 2 * 86_400_000) },
          },
          select: {
            checkInAt: true,
            checkOutAt: true,
            workMode: true,
            sessions: {
              select: { startedAt: true, endedAt: true, sessionType: true, workMode: true },
              orderBy: { startedAt: 'asc' },
            },
          },
        }),
        this.prisma.workspaceSettings
          .findUnique({ where: { workspaceId }, select: { attendanceRules: true } })
          .catch(() => null),
      ]);
      let allowRemoteTracking = false;
      try {
        const parsed =
          typeof wsSettings?.attendanceRules === 'string'
            ? JSON.parse(wsSettings.attendanceRules)
            : wsSettings?.attendanceRules;
        allowRemoteTracking = Boolean((parsed as any)?.fieldPolicy?.remoteTrackingRequired);
      } catch {
        allowRemoteTracking = false;
      }
      // Do not continuously track REMOTE attendance sessions unless remote tracking is explicitly enabled.
      // An open record or session only authorises up to 16 hours after start (forgotten check-outs do not track forever).
      const out: Interval[] = [];
      for (const r of records) {
        const workSessions = (r.sessions || []).filter((s) => s.sessionType !== 'BREAK');
        if (workSessions.length > 0) {
          for (const sess of workSessions) {
            const effMode = String(sess.workMode || r.workMode || '').toUpperCase();
            if (effMode === 'REMOTE' && !allowRemoteTracking) continue;
            const s = sess.startedAt.getTime();
            const e = sess.endedAt ? sess.endedAt.getTime() : Math.min(now + 1, s + 16 * 3_600_000);
            out.push([s, e]);
          }
          continue;
        }
        if (String(r.workMode || '').toUpperCase() === 'REMOTE' && !allowRemoteTracking) continue;
        const s = r.checkInAt!.getTime();
        const e = r.checkOutAt ? r.checkOutAt.getTime() : Math.min(now + 1, s + 16 * 3_600_000);
        out.push([s, e]);
      }
      return out;
    }
    if (policy.scheduleType === 'TASK') {
      // Between a successful task check-in (Part 01 location tasks) and its check-out
      const rows = await this.prisma.taskLocationVerification.findMany({
        where: {
          workspaceId,
          userId,
          phase: { in: ['CHECK_IN', 'CHECK_OUT'] },
          status: { in: ['VERIFIED', 'EXCEPTION_APPROVED'] },
          createdAt: { gte: new Date(from.getTime() - 2 * 86_400_000), lte: to },
        },
        orderBy: { createdAt: 'asc' },
        select: { taskId: true, phase: true, createdAt: true, capturedAt: true },
      });
      const open = new Map<string, number>();
      const out: Interval[] = [];
      for (const r of rows) {
        const t = (r.capturedAt ?? r.createdAt).getTime();
        if (r.phase === 'CHECK_IN') open.set(r.taskId, t);
        else if (open.has(r.taskId)) {
          out.push([open.get(r.taskId)!, t]);
          open.delete(r.taskId);
        }
      }
      for (const s of open.values()) out.push([s, Math.min(now + 1, s + 16 * 3_600_000)]);
      return out;
    }
    return [];
  }
}
