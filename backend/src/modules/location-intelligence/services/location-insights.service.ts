import { BadRequestException, Injectable } from '@nestjs/common';
import { PrismaService } from '../../../core/database/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { PermissionKey } from '../../rbac/constants/permissions.constant';
import { cellKey } from '../domain/geo';
import { buildTimeline, liveStatusOf, LiveStatus, Timeline, TrackPoint } from '../domain/segmentation';
import { LI_BOUNDS } from '../location-intel.constants';
import { LocationAccessService } from './location-access.service';
import { TrackingPolicyService } from './tracking-policy.service';

export interface Range {
  from: Date;
  to: Date;
}

export function parseRange(from: unknown, to: unknown, maxDays: number, defaultHours = 24): Range {
  const end = to ? new Date(String(to)) : new Date();
  const start = from ? new Date(String(from)) : new Date(end.getTime() - defaultHours * 3_600_000);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || start >= end) {
    throw new BadRequestException({ code: 'INVALID_RANGE', message: 'Choose a valid date range (from before to).' });
  }
  if (end.getTime() - start.getTime() > maxDays * 86_400_000) {
    throw new BadRequestException({ code: 'RANGE_TOO_LONG', message: `Choose a range of at most ${maxDays} days.` });
  }
  return { from: start, to: end };
}

export interface PersonInfo {
  userId: string;
  name: string;
  avatarUrl: string | null;
  departments: Array<{ id: string; name: string }>;
}

export interface LivePerson extends PersonInfo {
  status: LiveStatus;
  stale: boolean;
  lowAccuracy: boolean;
  location: {
    latitude: number;
    longitude: number;
    accuracyMeters: number;
    speedMps: number | null;
    headingDeg: number | null;
    recordedAt: string;
    source: string | null;
    flags: string[];
  } | null;
  batteryPct: number | null;
  isCharging: boolean | null;
  deviceStatus: string | null;
  lastSyncAt: string | null;
  policyName: string | null;
  pauseReason: string | null;
}

const flagsOf = (s: string | null | undefined) => (s ? s.split(',').filter(Boolean) : []);

@Injectable()
export class LocationInsightsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: LocationAccessService,
    private readonly policies: TrackingPolicyService,
    private readonly audit: AuditService,
  ) {}

  // ----------------------------------------------------------- population

  /** Everyone a policy currently applies to (member, department or role assignment), active members only. */
  async assignedUserIds(workspaceId: string): Promise<string[]> {
    const assignments = await this.prisma.locationPolicyAssignment.findMany({
      where: { workspaceId, policy: { isActive: true, archivedAt: null } },
      select: { targetType: true, targetId: true },
    });
    const users = new Set<string>();
    const deptIds = assignments.filter((a) => a.targetType === 'DEPARTMENT').map((a) => a.targetId);
    const roleIds = assignments.filter((a) => a.targetType === 'ROLE').map((a) => a.targetId);
    assignments.filter((a) => a.targetType === 'MEMBER').forEach((a) => users.add(a.targetId));
    if (deptIds.length) {
      const [dm, primary] = await Promise.all([
        this.prisma.departmentMember.findMany({ where: { departmentId: { in: deptIds } }, select: { userId: true } }),
        this.prisma.workspaceMembership.findMany({ where: { workspaceId, departmentId: { in: deptIds } }, select: { userId: true } }),
      ]);
      dm.forEach((m) => users.add(m.userId));
      primary.forEach((m) => users.add(m.userId));
    }
    if (roleIds.length) {
      const byRole = await this.prisma.workspaceMembership.findMany({ where: { workspaceId, roleId: { in: roleIds } }, select: { userId: true } });
      byRole.forEach((m) => users.add(m.userId));
    }
    if (!users.size) return [];
    const active = await this.prisma.workspaceMembership.findMany({
      where: { workspaceId, userId: { in: [...users] }, status: 'ACTIVE' },
      select: { userId: true },
    });
    return active.map((m) => m.userId);
  }

  async peopleInfo(workspaceId: string, userIds: string[]): Promise<Map<string, PersonInfo>> {
    if (!userIds.length) return new Map();
    const [users, depts] = await Promise.all([
      this.prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, displayName: true, avatarUrl: true } }),
      this.prisma.departmentMember.findMany({
        where: { userId: { in: userIds }, department: { workspaceId, deletedAt: null } },
        select: { userId: true, department: { select: { id: true, name: true } } },
      }),
    ]);
    const map = new Map<string, PersonInfo>();
    for (const u of users) map.set(u.id, { userId: u.id, name: u.displayName || 'Member', avatarUrl: u.avatarUrl ?? null, departments: [] });
    for (const d of depts) map.get(d.userId)?.departments.push({ id: d.department.id, name: d.department.name });
    return map;
  }

  private async scopedPopulation(
    actorId: string,
    workspaceId: string,
    permission: Parameters<LocationAccessService['visibleUserIds']>[2],
    filters: { departmentId?: string; userId?: string },
  ): Promise<string[]> {
    const visible = await this.access.visibleUserIds(actorId, workspaceId, permission);
    let ids = await this.assignedUserIds(workspaceId);
    // People with recorded data but no longer assigned still appear (history remains within retention)
    const withState = await this.prisma.locationTrackerState.findMany({ where: { workspaceId }, select: { userId: true } });
    ids = [...new Set([...ids, ...withState.map((s) => s.userId)])];
    if (visible !== null) {
      const v = new Set(visible);
      ids = ids.filter((id) => v.has(id));
    }
    if (filters.userId) ids = ids.filter((id) => id === filters.userId);
    if (filters.departmentId) {
      const [dm, primary] = await Promise.all([
        this.prisma.departmentMember.findMany({ where: { departmentId: filters.departmentId, department: { workspaceId } }, select: { userId: true } }),
        this.prisma.workspaceMembership.findMany({ where: { workspaceId, departmentId: filters.departmentId }, select: { userId: true } }),
      ]);
      const inDept = new Set([...dm, ...primary].map((m) => m.userId));
      ids = ids.filter((id) => inDept.has(id));
    }
    return ids;
  }

  // ------------------------------------------------------------------ live

  async live(actorId: string, workspaceId: string, q: { departmentId?: string; search?: string; status?: string }) {
    await this.access.assertActive(workspaceId);
    const ids = await this.scopedPopulation(actorId, workspaceId, PermissionKey.LOCATION_INTEL_LIVE_VIEW, q);
    const people = await this.livePeople(workspaceId, ids);
    let list = people;
    if (q.search) {
      const s = q.search.trim().toLowerCase();
      list = list.filter((p) => p.name.toLowerCase().includes(s) || p.departments.some((d) => d.name.toLowerCase().includes(s)));
    }
    if (q.status) list = list.filter((p) => p.status === q.status);
    const counts = countStatuses(people);
    const config = await this.access.workspaceConfig(workspaceId);
    return {
      generatedAt: new Date().toISOString(),
      staleAfterSeconds: config.staleAfterSeconds,
      maxAccuracyMeters: config.maxAccuracyMeters,
      counts,
      people: list,
    };
  }

  async livePeople(workspaceId: string, ids: string[]): Promise<LivePerson[]> {
    if (!ids.length) return [];
    const now = new Date();
    const [config, info, states] = await Promise.all([
      this.access.workspaceConfig(workspaceId),
      this.peopleInfo(workspaceId, ids),
      this.prisma.locationTrackerState.findMany({ where: { workspaceId, userId: { in: ids } } }),
    ]);
    const stateBy = new Map(states.map((s) => [s.userId, s]));
    const out: LivePerson[] = [];
    // Decisions are per person (policy, consent, schedule); bounded concurrency keeps the database calm
    const decisions = await mapLimit(ids, 8, (id) => this.policies.decide(workspaceId, id, now));
    ids.forEach((id, i) => {
      const s = stateBy.get(id);
      const d = decisions[i];
      const { status, stale } = liveStatusOf({
        paused: d.paused,
        authorisedNow: d.authorisedNow,
        hasConsent: d.consent.current && d.eligible && !!d.policy,
        recordedAt: s?.recordedAt ?? null,
        motion: s?.motion ?? null,
        deviceStatus: s?.deviceStatus ?? null,
        staleAfterSeconds: config.staleAfterSeconds,
        now,
      });
      const person = info.get(id) ?? { userId: id, name: 'Member', avatarUrl: null, departments: [] };
      out.push({
        ...person,
        status,
        stale,
        lowAccuracy: s?.accuracyMeters != null && s.accuracyMeters > config.maxAccuracyMeters,
        location:
          s?.latitude != null && s.longitude != null && s.recordedAt
            ? {
                latitude: s.latitude,
                longitude: s.longitude,
                accuracyMeters: s.accuracyMeters ?? 0,
                speedMps: s.speedMps,
                headingDeg: s.headingDeg,
                recordedAt: s.recordedAt.toISOString(),
                source: s.source,
                flags: flagsOf(s.flags),
              }
            : null,
        batteryPct: s?.batteryPct ?? null,
        isCharging: s?.isCharging ?? null,
        deviceStatus: s?.deviceStatus ?? null,
        lastSyncAt: s?.lastSyncAt?.toISOString() ?? null,
        policyName: d.policy?.name ?? null,
        pauseReason: d.paused ? s?.pauseReason ?? null : null,
      });
    });
    return out.sort((a, b) => a.name.localeCompare(b.name));
  }

  // --------------------------------------------------------------- history

  async history(actorId: string, workspaceId: string, userId: string, q: { from?: string; to?: string }) {
    await this.access.assertActive(workspaceId);
    await this.access.assertCanSee(actorId, workspaceId, PermissionKey.LOCATION_INTEL_HISTORY_VIEW, userId);
    const range = parseRange(q.from, q.to, LI_BOUNDS.historyMaxRangeDays);
    const result = await this.historyFor(workspaceId, userId, range);
    if (actorId !== userId) {
      await this.audit.logEvent({
        userId: actorId,
        workspaceId,
        action: 'location.history.viewed',
        resourceType: 'LOCATION_HISTORY',
        resourceId: userId,
        metadata: { from: range.from.toISOString(), to: range.to.toISOString() },
      });
    }
    return result;
  }

  async historyFor(workspaceId: string, userId: string, range: Range) {
    const config = await this.access.workspaceConfig(workspaceId);
    const [points, visits, events, gaps, stamps, info] = await Promise.all([
      this.prisma.locationPoint.findMany({
        where: { workspaceId, userId, recordedAt: { gte: range.from, lte: range.to } },
        orderBy: { recordedAt: 'asc' },
        take: LI_BOUNDS.pointsPerHistoryRequest + 1,
        select: {
          id: true,
          recordedAt: true,
          latitude: true,
          longitude: true,
          accuracyMeters: true,
          speedMps: true,
          headingDeg: true,
          batteryPct: true,
          source: true,
          flags: true,
        },
      }),
      this.prisma.locationPlaceVisit.findMany({
        where: { workspaceId, userId, enteredAt: { lte: range.to }, OR: [{ exitedAt: null }, { exitedAt: { gte: range.from } }] },
        include: { place: { select: { id: true, name: true, kind: true } } },
        orderBy: { enteredAt: 'asc' },
      }),
      this.prisma.locationGeofenceEvent.findMany({
        where: { workspaceId, userId, occurredAt: { gte: range.from, lte: range.to } },
        orderBy: { occurredAt: 'asc' },
        take: 1000,
      }),
      this.prisma.locationGapReport.findMany({
        where: { workspaceId, userId, fromAt: { lte: range.to }, toAt: { gte: range.from } },
        orderBy: { fromAt: 'asc' },
      }),
      this.prisma.locationAttendanceStamp.findMany({
        where: { workspaceId, userId, recordedAt: { gte: range.from, lte: range.to } },
        orderBy: { recordedAt: 'asc' },
      }),
      this.peopleInfo(workspaceId, [userId]),
    ]);
    const truncated = points.length > LI_BOUNDS.pointsPerHistoryRequest;
    const kept = truncated ? points.slice(0, LI_BOUNDS.pointsPerHistoryRequest) : points;
    const track: TrackPoint[] = kept.map((p) => ({ ...p, id: String(p.id) }));
    const timeline: Timeline = buildTimeline(track, {
      maxAccuracyMeters: config.maxAccuracyMeters,
      stopRadiusMeters: config.stopRadiusMeters,
      stopMinMinutes: config.stopMinMinutes,
      gapAfterSeconds: Math.max(config.staleAfterSeconds, config.stationaryIntervalSeconds * 3),
    });
    const placeNames = new Map(visits.map((v) => [v.placeId, v.place.name]));
    return {
      person: info.get(userId) ?? null,
      range: { from: range.from.toISOString(), to: range.to.toISOString() },
      truncated,
      settings: {
        maxAccuracyMeters: config.maxAccuracyMeters,
        stopRadiusMeters: config.stopRadiusMeters,
        stopMinMinutes: config.stopMinMinutes,
      },
      points: kept.map((p) => ({
        id: String(p.id),
        t: p.recordedAt.toISOString(),
        lat: p.latitude,
        lng: p.longitude,
        acc: p.accuracyMeters,
        speed: p.speedMps,
        heading: p.headingDeg,
        battery: p.batteryPct,
        source: p.source,
        flags: flagsOf(p.flags),
      })),
      timeline,
      visits: visits.map((v) => ({
        id: v.id,
        placeId: v.placeId,
        placeName: v.place.name,
        placeKind: v.place.kind,
        enteredAt: v.enteredAt.toISOString(),
        exitedAt: v.exitedAt?.toISOString() ?? null,
        lastSeenAt: v.lastSeenAt.toISOString(),
        durationSeconds: v.durationSeconds,
        status: v.status,
        insideWorkingHours: v.insideWorkingHours,
      })),
      geofenceEvents: events.map((e) => ({
        id: e.id,
        type: e.type,
        placeId: e.placeId,
        placeName: placeNames.get(e.placeId) ?? null,
        occurredAt: e.occurredAt.toISOString(),
        accuracyMeters: e.accuracyMeters,
      })),
      gapReports: gaps.map((g) => ({
        id: g.id,
        fromAt: g.fromAt.toISOString(),
        toAt: g.toAt.toISOString(),
        reason: g.reason,
        note: g.note,
        status: g.status,
        reviewNote: g.reviewNote,
      })),
      attendanceStamps: stamps.map((s) => ({
        id: s.id,
        phase: s.phase,
        recordedAt: s.recordedAt.toISOString(),
        latitude: s.latitude,
        longitude: s.longitude,
        accuracyMeters: s.accuracyMeters,
        placeName: s.placeName,
        insidePlace: s.insidePlace,
        distanceMeters: s.distanceMeters,
      })),
    };
  }

  // ------------------------------------------------------------- self view

  /** What an employee sees about their own tracking: status, policy, disclosure and recent data. */
  async me(userId: string, workspaceId: string) {
    await this.access.assertMember(userId, workspaceId);
    const now = new Date();
    const [decision, state, config, platform] = await Promise.all([
      this.policies.decide(workspaceId, userId, now),
      this.prisma.locationTrackerState.findUnique({ where: { workspaceId_userId: { workspaceId, userId } } }),
      this.access.workspaceConfig(workspaceId),
      this.access.platformConfig(),
    ]);
    const startOfDay = new Date(now.getTime() - 24 * 3_600_000);
    const [todayPoints, pendingGaps] = await Promise.all([
      this.prisma.locationPoint.count({ where: { workspaceId, userId, recordedAt: { gte: startOfDay } } }),
      this.prisma.locationGapReport.count({ where: { workspaceId, userId, status: 'PENDING' } }),
    ]);
    const live = liveStatusOf({
      paused: decision.paused,
      authorisedNow: decision.authorisedNow,
      hasConsent: decision.consent.current && decision.eligible && !!decision.policy,
      recordedAt: state?.recordedAt ?? null,
      motion: state?.motion ?? null,
      deviceStatus: state?.deviceStatus ?? null,
      staleAfterSeconds: config.staleAfterSeconds,
      now,
    });
    return {
      tracking: decision,
      liveStatus: live.status,
      stale: live.stale,
      settings: {
        movingIntervalSeconds: decision.policy?.movingIntervalSeconds ?? config.movingIntervalSeconds,
        stationaryIntervalSeconds: decision.policy?.stationaryIntervalSeconds ?? config.stationaryIntervalSeconds,
        maxAccuracyMeters: config.maxAccuracyMeters,
        retentionDays: Math.min(config.retentionDays, platform.maxRetentionDays),
        allowEmployeePause: config.allowEmployeePause,
        managerVisibility: config.managerVisibility,
      },
      lastReading: state?.recordedAt
        ? {
            recordedAt: state.recordedAt.toISOString(),
            latitude: state.latitude,
            longitude: state.longitude,
            accuracyMeters: state.accuracyMeters,
            source: state.source,
          }
        : null,
      lastSyncAt: state?.lastSyncAt?.toISOString() ?? null,
      deviceStatus: state?.deviceStatus ?? null,
      pausedReason: state?.paused ? state.pauseReason : null,
      readingsLast24h: todayPoints,
      pendingGapReports: pendingGaps,
      serverTime: now.toISOString(),
    };
  }

  async myHistory(userId: string, workspaceId: string, q: { from?: string; to?: string }) {
    await this.access.assertMember(userId, workspaceId);
    await this.access.assertAvailable(workspaceId);
    const range = parseRange(q.from, q.to, LI_BOUNDS.historyMaxRangeDays);
    return this.historyFor(workspaceId, userId, range);
  }

  // -------------------------------------------------------------- dashboard

  async dashboard(actorId: string, workspaceId: string, q: { from?: string; to?: string; departmentId?: string; userId?: string }) {
    await this.access.assertActive(workspaceId);
    const range = parseRange(q.from, q.to, LI_BOUNDS.historyMaxRangeDays, 24 * 7);
    const ids = await this.scopedPopulation(actorId, workspaceId, PermissionKey.LOCATION_INTEL_REPORTS_VIEW, q);
    const config = await this.access.workspaceConfig(workspaceId);
    const previous: Range = { from: new Date(range.from.getTime() - (range.to.getTime() - range.from.getTime())), to: range.from };
    const [people, current, prior, visits, events, pendingGaps, flagged] = await Promise.all([
      this.livePeople(workspaceId, ids),
      this.perPersonTotals(workspaceId, ids, range),
      this.perPersonTotals(workspaceId, ids, previous, true),
      ids.length
        ? this.prisma.locationPlaceVisit.findMany({
            where: { workspaceId, userId: { in: ids }, enteredAt: { gte: range.from, lte: range.to } },
            include: { place: { select: { id: true, name: true, kind: true } } },
          })
        : [],
      ids.length
        ? this.prisma.locationGeofenceEvent.findMany({
            where: { workspaceId, userId: { in: ids }, occurredAt: { gte: range.from, lte: range.to } },
            orderBy: { occurredAt: 'desc' },
            take: 50,
          })
        : [],
      ids.length ? this.prisma.locationGapReport.count({ where: { workspaceId, userId: { in: ids }, status: 'PENDING' } }) : 0,
      ids.length
        ? this.prisma.locationPoint.count({
            where: { workspaceId, userId: { in: ids }, recordedAt: { gte: range.from, lte: range.to }, flags: { contains: 'IMPOSSIBLE_SPEED' } },
          })
        : 0,
    ]);
    const info = new Map(people.map((p) => [p.userId, p]));
    const sum = (rows: PersonTotals[], k: keyof PersonTotals['totals']) => rows.reduce((s, r) => s + (r.totals[k] as number), 0);
    const closed = visits.filter((v) => v.durationSeconds != null);
    const placeAgg = new Map<string, { placeId: string; name: string; kind: string; visits: number; totalSeconds: number; people: Set<string> }>();
    for (const v of visits) {
      const a = placeAgg.get(v.placeId) ?? { placeId: v.placeId, name: v.place.name, kind: v.place.kind, visits: 0, totalSeconds: 0, people: new Set() };
      a.visits++;
      a.totalSeconds += v.durationSeconds ?? 0;
      a.people.add(v.userId);
      placeAgg.set(v.placeId, a);
    }
    const deptAgg = new Map<string, { departmentId: string; name: string; people: number; distanceMeters: number; journeys: number; visits: number }>();
    for (const row of current) {
      const depts = info.get(row.userId)?.departments ?? [];
      for (const d of depts.length ? depts : [{ id: 'none', name: 'No department' }]) {
        const a = deptAgg.get(d.id) ?? { departmentId: d.id, name: d.name, people: 0, distanceMeters: 0, journeys: 0, visits: 0 };
        a.people++;
        a.distanceMeters += row.totals.distanceMeters;
        a.journeys += row.totals.journeys;
        a.visits += visits.filter((v) => v.userId === row.userId).length;
        deptAgg.set(d.id, a);
      }
    }
    // Frequent stop areas (~110 m cells) from detected stops, not raw points
    const stopCells = new Map<string, { latitude: number; longitude: number; stops: number; totalSeconds: number; people: Set<string> }>();
    for (const row of current) {
      for (const s of row.stops) {
        const key = cellKey(s.latitude, s.longitude, 3);
        const a = stopCells.get(key) ?? { latitude: s.latitude, longitude: s.longitude, stops: 0, totalSeconds: 0, people: new Set() };
        a.stops++;
        a.totalSeconds += s.durationSeconds;
        a.people.add(row.userId);
        stopCells.set(key, a);
      }
    }
    return {
      range: { from: range.from.toISOString(), to: range.to.toISOString() },
      comparisonRange: { from: previous.from.toISOString(), to: previous.to.toISOString() },
      counts: { tracked: people.length, ...countStatuses(people) },
      totals: {
        distanceMeters: sum(current, 'distanceMeters'),
        journeys: sum(current, 'journeys'),
        stops: sum(current, 'stops'),
        movingSeconds: sum(current, 'movingSeconds'),
        missingSeconds: sum(current, 'missingSeconds'),
        siteVisits: visits.length,
        averageVisitSeconds: closed.length ? Math.round(closed.reduce((s, v) => s + (v.durationSeconds ?? 0), 0) / closed.length) : null,
        geofenceEvents: events.length,
        pendingExceptions: pendingGaps,
        suspiciousReadings: flagged,
      },
      previousTotals: {
        distanceMeters: sum(prior, 'distanceMeters'),
        journeys: sum(prior, 'journeys'),
        stops: sum(prior, 'stops'),
        movingSeconds: sum(prior, 'movingSeconds'),
      },
      perPerson: current
        .map((r) => ({
          userId: r.userId,
          name: info.get(r.userId)?.name ?? 'Member',
          departments: info.get(r.userId)?.departments ?? [],
          status: info.get(r.userId)?.status ?? 'UNAVAILABLE',
          ...r.totals,
          siteVisits: visits.filter((v) => v.userId === r.userId).length,
          truncated: r.truncated,
        }))
        .sort((a, b) => b.distanceMeters - a.distanceMeters),
      perDepartment: [...deptAgg.values()].sort((a, b) => b.distanceMeters - a.distanceMeters),
      topPlaces: [...placeAgg.values()]
        .map((p) => ({ ...p, people: p.people.size, averageSeconds: p.visits ? Math.round(p.totalSeconds / p.visits) : null }))
        .sort((a, b) => b.visits - a.visits)
        .slice(0, 10),
      frequentStopAreas: [...stopCells.values()]
        .filter((c) => c.people.size >= 1)
        .map((c) => ({ ...c, people: c.people.size }))
        .sort((a, b) => b.stops - a.stops)
        .slice(0, 10),
      recentEvents: events.map((e) => ({
        id: e.id,
        type: e.type,
        userId: e.userId,
        name: info.get(e.userId)?.name ?? 'Member',
        placeId: e.placeId,
        placeName: visits.find((v) => v.placeId === e.placeId)?.place.name ?? null,
        occurredAt: e.occurredAt.toISOString(),
      })),
      heatmapAvailable: config.heatmapEnabled,
    };
  }

  /** Point density on a ~110 m grid; cells with fewer than 3 readings are dropped so no one can be pinpointed. */
  async heatmap(actorId: string, workspaceId: string, q: { from?: string; to?: string; departmentId?: string }) {
    await this.access.assertActive(workspaceId);
    const config = await this.access.workspaceConfig(workspaceId);
    if (!config.heatmapEnabled) {
      throw new BadRequestException({ code: 'HEATMAP_DISABLED', message: 'Heatmaps are turned off in this workspace.' });
    }
    const range = parseRange(q.from, q.to, LI_BOUNDS.historyMaxRangeDays, 24 * 7);
    const ids = await this.scopedPopulation(actorId, workspaceId, PermissionKey.LOCATION_INTEL_REPORTS_VIEW, q);
    if (!ids.length) return { cells: [], range };
    const rows: Array<{ lat: number; lng: number; n: bigint }> = await this.prisma.$queryRaw`
      SELECT ROUND(latitude::numeric, 3)::float8 AS lat, ROUND(longitude::numeric, 3)::float8 AS lng, COUNT(*) AS n
      FROM location_points
      WHERE workspace_id = ${workspaceId}
        AND user_id = ANY(${ids})
        AND recorded_at BETWEEN ${range.from} AND ${range.to}
        AND accuracy_meters <= ${config.maxAccuracyMeters}
        AND (flags IS NULL OR flags NOT LIKE '%IMPOSSIBLE_SPEED%')
      GROUP BY 1, 2
      HAVING COUNT(*) >= 3
      ORDER BY 3 DESC
      LIMIT 5000`;
    await this.audit.logEvent({
      userId: actorId,
      workspaceId,
      action: 'location.heatmap.viewed',
      resourceType: 'LOCATION_REPORT',
      metadata: { from: range.from.toISOString(), to: range.to.toISOString(), people: ids.length },
    });
    return {
      range: { from: range.from.toISOString(), to: range.to.toISOString() },
      cells: rows.map((r) => ({ latitude: r.lat, longitude: r.lng, count: Number(r.n) })),
    };
  }

  async perPersonTotals(workspaceId: string, ids: string[], range: Range, light = false): Promise<PersonTotals[]> {
    const config = await this.access.workspaceConfig(workspaceId);
    const cfg = {
      maxAccuracyMeters: config.maxAccuracyMeters,
      stopRadiusMeters: config.stopRadiusMeters,
      stopMinMinutes: config.stopMinMinutes,
      gapAfterSeconds: Math.max(config.staleAfterSeconds, config.stationaryIntervalSeconds * 3),
    };
    return mapLimit(ids, 4, async (userId) => {
      const pts = await this.prisma.locationPoint.findMany({
        where: { workspaceId, userId, recordedAt: { gte: range.from, lte: range.to } },
        orderBy: { recordedAt: 'asc' },
        take: LI_BOUNDS.pointsPerHistoryRequest + 1,
        select: { id: true, recordedAt: true, latitude: true, longitude: true, accuracyMeters: true, flags: true },
      });
      const truncated = pts.length > LI_BOUNDS.pointsPerHistoryRequest;
      const t = buildTimeline(
        (truncated ? pts.slice(0, LI_BOUNDS.pointsPerHistoryRequest) : pts).map((p) => ({ ...p, id: String(p.id) })),
        cfg,
      );
      return {
        userId,
        truncated,
        totals: t.totals,
        stops: light ? [] : (t.items.filter((i) => i.kind === 'STOP') as any[]),
        journeys: light ? [] : (t.items.filter((i) => i.kind === 'JOURNEY') as any[]),
      };
    });
  }
}

export interface PersonTotals {
  userId: string;
  truncated: boolean;
  totals: Timeline['totals'];
  stops: Array<{ latitude: number; longitude: number; durationSeconds: number; startedAt: string; endedAt: string }>;
  journeys: Array<{ startedAt: string; endedAt: string; distanceMeters: number; durationSeconds: number; pointCount: number }>;
}

export function countStatuses(people: Array<{ status: LiveStatus }>) {
  const c = { moving: 0, stationary: 0, offline: 0, paused: 0, unavailable: 0, outsideSchedule: 0 };
  for (const p of people) {
    if (p.status === 'MOVING') c.moving++;
    else if (p.status === 'STATIONARY') c.stationary++;
    else if (p.status === 'OFFLINE') c.offline++;
    else if (p.status === 'PAUSED') c.paused++;
    else if (p.status === 'OUTSIDE_SCHEDULE') c.outsideSchedule++;
    else c.unavailable++;
  }
  return c;
}

export async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]);
    }
  });
  await Promise.all(workers);
  return out;
}
