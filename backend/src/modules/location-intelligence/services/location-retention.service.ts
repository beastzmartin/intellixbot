import { Injectable, Logger, OnModuleDestroy, OnModuleInit, Optional } from '@nestjs/common';
import * as crypto from 'crypto';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../core/database/prisma.service';
import { PlatformSettingsService } from '../../saas/core/platform-settings.service';
import {
  LOCATION_RETENTION_DEFAULTS,
  clampRetentionBatchSize,
  computeRetentionCutoff,
  resolveWorkspaceRetentionPolicy,
} from '../domain/location-retention.domain';
import { LocationAccessService } from './location-access.service';

export interface RetentionResult {
  at: string;
  workspaces: number;
  pointsDeleted: number;
  visitsDeleted: number;
  eventsDeleted: number;
  routesDeleted: number;
  stampsPurged: number;
  trackerStatesCleared: number;
  staleVisitsClosed: number;
  geocodeCacheDeleted: number;
  legalHoldSkippedWorkspaces: number;
  unresolvedWorkspaces: number;
  invalidPolicyWorkspaces: number;
  protectedSkipped: number;
  batchesExecuted: number;
  interrupted: boolean;
  hasMore: boolean;
}

export interface RetentionSweepOptions {
  batchSize?: number;
  maxBatchesPerWorkspace?: number;
  maxTotalBatches?: number;
  workspaceIds?: string[];
  shouldStop?: () => boolean;
  onBatchCommitted?: (info: {
    workspaceId: string;
    category: string;
    affected: number;
    batchNumber: number;
  }) => Promise<void> | void;
}

const LEASE_KEY = 'location.retention.lease';
const SCHEDULED_BATCHES_PER_WORKSPACE = 20;

/**
 * Policy-driven GPS & location history retention:
 * - Discovers workspaces from persisted location tables (including workspaces with removed/absent trackers or configs).
 * - Resolves authoritative per-workspace retention capped by platform ceilings; rejects invalid policies and skips
 *   unresolved workspace ownership without deleting rows.
 * - Enforces workspace legal holds (`workspace_data_retention_settings.legal_hold`) and open disputes
 *   (`LocationGapReport PENDING`, open `AttendanceVerificationReview`, open attendance `HrmsWorkforceRequest`)
 *   at the destructive transaction write boundary.
 * - Executes in bounded, keyset-ordered, `FOR UPDATE SKIP LOCKED` batches that safely resume after crashes,
 *   interruptions, or rollbacks without losing eligible rows or double-counting committed deletions.
 */
@Injectable()
export class LocationRetentionService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(LocationRetentionService.name);
  private readonly instanceId = `loc-ret-${crypto.randomUUID()}`;
  private timer: NodeJS.Timeout | null = null;
  private scheduledRunning = false;
  private last: RetentionResult | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly access: LocationAccessService,
    @Optional() private readonly platformSettings?: PlatformSettingsService,
  ) {}

  onModuleInit() {
    if (process.env.NODE_ENV === 'test') return;
    this.timer = setInterval(() => {
      void this.scheduledSweep().catch((e) =>
        this.logger.warn(`Location retention sweep failed: ${e?.code || e?.name || 'UNKNOWN_ERROR'}`),
      );
    }, 6 * 3_600_000);
    this.timer.unref?.();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  lastRun(): RetentionResult | null {
    return this.last;
  }

  async acquireWorkerLease(
    workerId: string = this.instanceId,
    now: Date = new Date(),
    ttlMs: number = LOCATION_RETENTION_DEFAULTS.leaseTtlMs,
  ): Promise<boolean> {
    if (typeof (this.prisma as any).systemSetting?.findUnique !== 'function') return true;
    const until = new Date(now.getTime() + Math.max(1_000, ttlMs)).toISOString();
    const nextPayload = JSON.stringify({ ownerId: workerId, expiresAt: until, updatedAt: now.toISOString() });
    const existing = await this.prisma.systemSetting.findUnique({ where: { key: LEASE_KEY } });
    if (!existing) {
      try {
        await this.prisma.systemSetting.create({
          data: { key: LEASE_KEY, value: nextPayload, description: 'Location retention distributed worker lease.' },
        });
        return true;
      } catch {
        return false;
      }
    }
    let parsed: { ownerId?: string; expiresAt?: string } | null = null;
    try {
      parsed = JSON.parse(existing.value);
    } catch {
      parsed = null;
    }
    const expired = !parsed?.expiresAt || Number.isNaN(Date.parse(parsed.expiresAt)) || new Date(parsed.expiresAt).getTime() <= now.getTime();
    if (!expired && parsed?.ownerId !== workerId) {
      return false;
    }
    const claimed = await this.prisma.systemSetting.updateMany({
      where: { key: LEASE_KEY, value: existing.value },
      data: { value: nextPayload },
    });
    return claimed.count === 1;
  }

  async releaseWorkerLease(workerId: string = this.instanceId): Promise<void> {
    if (typeof (this.prisma as any).systemSetting?.findUnique !== 'function') return;
    const existing = await this.prisma.systemSetting.findUnique({ where: { key: LEASE_KEY } });
    if (!existing) return;
    try {
      const parsed = JSON.parse(existing.value);
      if (parsed?.ownerId !== workerId) return;
    } catch {
      return;
    }
    const released = JSON.stringify({ ownerId: workerId, expiresAt: new Date(0).toISOString(), updatedAt: new Date().toISOString() });
    await this.prisma.systemSetting.updateMany({ where: { key: LEASE_KEY, value: existing.value }, data: { value: released } }).catch(() => undefined);
  }

  async scheduledSweep(
    now: Date = new Date(),
    options?: RetentionSweepOptions & { workerId?: string; leaseTtlMs?: number },
  ): Promise<RetentionResult | null> {
    if (this.scheduledRunning) return this.last;
    this.scheduledRunning = true;
    const workerId = options?.workerId || this.instanceId;
    let leaseHeld = false;
    try {
      leaseHeld = await this.acquireWorkerLease(workerId, now, options?.leaseTtlMs);
      if (!leaseHeld) return null;
      return await this.sweep(now, {
        maxBatchesPerWorkspace: SCHEDULED_BATCHES_PER_WORKSPACE,
        ...options,
      });
    } finally {
      if (leaseHeld) {
        await this.releaseWorkerLease(workerId);
      }
      this.scheduledRunning = false;
    }
  }

  async sweep(now: Date = new Date(), options?: RetentionSweepOptions): Promise<RetentionResult> {
    const result: RetentionResult = {
      at: now.toISOString(),
      workspaces: 0,
      pointsDeleted: 0,
      visitsDeleted: 0,
      eventsDeleted: 0,
      routesDeleted: 0,
      stampsPurged: 0,
      trackerStatesCleared: 0,
      staleVisitsClosed: 0,
      geocodeCacheDeleted: 0,
      legalHoldSkippedWorkspaces: 0,
      unresolvedWorkspaces: 0,
      invalidPolicyWorkspaces: 0,
      protectedSkipped: 0,
      batchesExecuted: 0,
      interrupted: false,
      hasMore: false,
    };

    const batchSize = clampRetentionBatchSize(options?.batchSize);
    const maxTotalBatches = options?.maxTotalBatches != null ? Math.max(1, Math.trunc(options.maxTotalBatches)) : null;
    const maxPerWs = options?.maxBatchesPerWorkspace != null ? Math.max(1, Math.trunc(options.maxBatchesPerWorkspace)) : null;

    const platform = await this.access.platformConfig();
    const candidateWorkspaces = await this.discoverCandidateWorkspaces(options?.workspaceIds);

    const budgetExhausted = (wsBatches: number) =>
      Boolean(options?.shouldStop?.()) ||
      (maxTotalBatches !== null && result.batchesExecuted >= maxTotalBatches) ||
      (maxPerWs !== null && wsBatches >= maxPerWs);

    for (let wsIdx = 0; wsIdx < candidateWorkspaces.length; wsIdx++) {
      const workspaceId = candidateWorkspaces[wsIdx];
      if (Boolean(options?.shouldStop?.()) || (maxTotalBatches !== null && result.batchesExecuted >= maxTotalBatches)) {
        result.interrupted = true;
        result.hasMore = true;
        break;
      }

      const wsCheck = await this.preflightWorkspace(workspaceId, platform);
      if (wsCheck.status === 'UNRESOLVED') {
        result.unresolvedWorkspaces++;
        this.logger.warn(`Retention skipped unresolved workspace=${workspaceId}`);
        continue;
      }
      if (wsCheck.status === 'LEGAL_HOLD') {
        result.legalHoldSkippedWorkspaces++;
        continue;
      }
      if (wsCheck.status === 'INVALID_POLICY') {
        result.invalidPolicyWorkspaces++;
        this.logger.warn(`Retention skipped invalid policy workspace=${workspaceId} reason=${wsCheck.reason}`);
        continue;
      }

      result.workspaces++;
      let wsBatches = 0;

      const categories: Array<{
        name: string;
        run: (tx: Prisma.TransactionClient, cutoff: Date, punchCutoff: Date) => Promise<number>;
      }> = [
        {
          name: 'location_points',
          run: (tx, cutoff) => this.deletePointBatch(tx, workspaceId, cutoff, batchSize),
        },
        {
          name: 'location_place_visits',
          run: (tx, cutoff) => this.deleteVisitBatch(tx, workspaceId, cutoff, batchSize),
        },
        {
          name: 'location_geofence_events',
          run: (tx, cutoff) => this.deleteEventBatch(tx, workspaceId, cutoff, batchSize),
        },
        {
          name: 'location_estimated_routes',
          run: (tx, cutoff) => this.deleteRouteBatch(tx, workspaceId, cutoff, batchSize),
        },
        {
          name: 'location_attendance_stamps',
          run: (tx, _cutoff, punchCutoff) => this.purgeStampBatch(tx, workspaceId, punchCutoff, now, batchSize),
        },
        {
          name: 'attendance_punch_events',
          run: (tx, _cutoff, punchCutoff) => this.purgePunchBatch(tx, workspaceId, punchCutoff, now, batchSize),
        },
        {
          name: 'field_client_visits',
          run: (tx, cutoff) => this.purgeFieldVisitBatch(tx, workspaceId, cutoff, now, batchSize),
        },
      ];

      let abortedWorkspace = false;
      for (let catIdx = 0; catIdx < categories.length; catIdx++) {
        const category = categories[catIdx];
        for (;;) {
          if (budgetExhausted(wsBatches)) {
            result.interrupted = true;
            result.hasMore = true;
            abortedWorkspace = true;
            break;
          }

          const outcome = await this.prisma.$transaction(async (tx) => {
            await tx.$executeRaw`SELECT pg_advisory_xact_lock_shared(hashtext('li:legalhold'), hashtext(${workspaceId}))`;
            const livePolicy = await this.resolveLivePolicyInTx(tx, workspaceId);
            if (!livePolicy.eligible) {
              return { status: 'SKIPPED' as const, reason: livePolicy.reason, count: 0, cutoff: now };
            }
            const cutoff = computeRetentionCutoff(now, livePolicy.effectiveDays);
            const punchCutoff = computeRetentionCutoff(now, livePolicy.punchRetentionDays);
            const count = await category.run(tx, cutoff, punchCutoff);
            return { status: 'OK' as const, reason: null, count, cutoff };
          });

          if (outcome.status === 'SKIPPED') {
            if (outcome.reason === 'LEGAL_HOLD') result.legalHoldSkippedWorkspaces++;
            else if (outcome.reason === 'UNRESOLVED_WORKSPACE') result.unresolvedWorkspaces++;
            else result.invalidPolicyWorkspaces++;
            abortedWorkspace = true;
            break;
          }

          result.batchesExecuted++;
          wsBatches++;
          if (category.name === 'location_points') result.pointsDeleted += outcome.count;
          else if (category.name === 'location_place_visits') result.visitsDeleted += outcome.count;
          else if (category.name === 'location_geofence_events') result.eventsDeleted += outcome.count;
          else if (category.name === 'location_estimated_routes') result.routesDeleted += outcome.count;
          else if (
            category.name === 'location_attendance_stamps' ||
            category.name === 'attendance_punch_events' ||
            category.name === 'field_client_visits'
          ) {
            result.stampsPurged += outcome.count;
          }

          if (options?.onBatchCommitted && outcome.count > 0) {
            await options.onBatchCommitted({
              workspaceId,
              category: category.name,
              affected: outcome.count,
              batchNumber: result.batchesExecuted,
            });
          }

          if (outcome.count < batchSize) break;
          if (budgetExhausted(wsBatches)) {
            result.interrupted = true;
            result.hasMore = true;
            abortedWorkspace = true;
            break;
          }
        }
        if (abortedWorkspace) break;
      }

      if (!abortedWorkspace && !budgetExhausted(wsBatches)) {
        const cleared = await this.prisma.$transaction(async (tx) => {
          await tx.$executeRaw`SELECT pg_advisory_xact_lock_shared(hashtext('li:legalhold'), hashtext(${workspaceId}))`;
          const livePolicy = await this.resolveLivePolicyInTx(tx, workspaceId);
          if (!livePolicy.eligible) return 0;
          const cutoff = computeRetentionCutoff(now, livePolicy.effectiveDays);
          return this.clearStaleTrackerStatesInTx(tx, workspaceId, cutoff);
        });
        result.trackerStatesCleared += cleared;
        const skippedRows = await this.countProtectedExpiredInTx(workspaceId, now);
        result.protectedSkipped += skippedRows;
      }

      if (Boolean(options?.shouldStop?.()) || (maxTotalBatches !== null && result.batchesExecuted >= maxTotalBatches)) {
        if (wsIdx < candidateWorkspaces.length - 1) {
          result.interrupted = true;
          result.hasMore = true;
        }
        break;
      }
    }

    if (!options?.workspaceIds && !result.interrupted && !options?.shouldStop?.()) {
      result.staleVisitsClosed = await this.closeStaleOpenVisits(now, batchSize);
      result.geocodeCacheDeleted = await this.pruneGeocodeCache(now, batchSize);
      await this.pruneWorkspaceUsage(now, batchSize);
    }

    this.logger.log(
      `Location retention completed workspaces=${result.workspaces} pointsDeleted=${result.pointsDeleted} visitsDeleted=${result.visitsDeleted} eventsDeleted=${result.eventsDeleted} stampsPurged=${result.stampsPurged} trackerStatesCleared=${result.trackerStatesCleared} legalHoldSkipped=${result.legalHoldSkippedWorkspaces} unresolved=${result.unresolvedWorkspaces} invalidPolicy=${result.invalidPolicyWorkspaces} batches=${result.batchesExecuted} interrupted=${result.interrupted}`,
    );
    this.last = result;
    return result;
  }

  /**
   * Discovers all workspace IDs holding location configuration, trackers, or persisted historical
   * records using loose index scanning (`location_points`) + indexed `DISTINCT` scans across child tables.
   */
  async discoverCandidateWorkspaces(filterIds?: string[]): Promise<string[]> {
    const ids = new Set<string>();

    // 1. Loose index scan on `location_points(workspace_id, recorded_at)` in O(distinct workspaces) seeks
    let cursor: string | null = null;
    for (;;) {
      const page: Array<{ workspace_id: string }> = cursor
        ? await this.prisma.$queryRaw`
            WITH RECURSIVE cte AS (
              (SELECT lp0.workspace_id FROM location_points lp0 WHERE lp0.workspace_id > ${cursor} ORDER BY lp0.workspace_id LIMIT 1)
              UNION ALL
              SELECT (
                SELECT lp.workspace_id
                FROM location_points lp
                WHERE lp.workspace_id > cte.workspace_id
                ORDER BY lp.workspace_id
                LIMIT 1
              )
              FROM cte
              WHERE cte.workspace_id IS NOT NULL
            )
            SELECT workspace_id FROM cte WHERE workspace_id IS NOT NULL LIMIT ${LOCATION_RETENTION_DEFAULTS.discoveryPageSize}
          `
        : await this.prisma.$queryRaw`
            WITH RECURSIVE cte AS (
              (SELECT lp0.workspace_id FROM location_points lp0 ORDER BY lp0.workspace_id LIMIT 1)
              UNION ALL
              SELECT (
                SELECT lp.workspace_id
                FROM location_points lp
                WHERE lp.workspace_id > cte.workspace_id
                ORDER BY lp.workspace_id
                LIMIT 1
              )
              FROM cte
              WHERE cte.workspace_id IS NOT NULL
            )
            SELECT workspace_id FROM cte WHERE workspace_id IS NOT NULL LIMIT ${LOCATION_RETENTION_DEFAULTS.discoveryPageSize}
          `;
      if (!page.length) break;
      for (const row of page) ids.add(row.workspace_id);
      if (page.length < LOCATION_RETENTION_DEFAULTS.discoveryPageSize) break;
      cursor = page[page.length - 1].workspace_id;
    }

    // 2. Config, tracker state, and secondary location evidence tables
    const secondary = await Promise.all([
      this.prisma.locationWorkspaceConfig.findMany({ select: { workspaceId: true } }),
      this.prisma.locationTrackerState.findMany({ distinct: ['workspaceId'], select: { workspaceId: true } }),
      this.prisma.locationPlaceVisit.findMany({ distinct: ['workspaceId'], select: { workspaceId: true } }),
      this.prisma.locationGeofenceEvent.findMany({ distinct: ['workspaceId'], select: { workspaceId: true } }),
      this.prisma.locationEstimatedRoute.findMany({ distinct: ['workspaceId'], select: { workspaceId: true } }),
      this.prisma.locationAttendanceStamp.findMany({
        where: { coordinatesPurgedAt: null },
        distinct: ['workspaceId'],
        select: { workspaceId: true },
      }),
      (this.prisma as any).attendancePunchEvent?.findMany
        ? (this.prisma as any).attendancePunchEvent
            .findMany({
              where: { locationPurgedAt: null, locationData: { not: Prisma.JsonNull } },
              distinct: ['workspaceId'],
              select: { workspaceId: true },
            })
            .catch(() => [])
        : Promise.resolve([]),
      (this.prisma as any).fieldClientVisit?.findMany
        ? (this.prisma as any).fieldClientVisit
            .findMany({
              where: {
                coordinatesPurgedAt: null,
                OR: [
                  { checkInLatitude: { not: null } },
                  { checkInLongitude: { not: null } },
                  { checkOutLatitude: { not: null } },
                  { checkOutLongitude: { not: null } },
                ],
              },
              distinct: ['workspaceId'],
              select: { workspaceId: true },
            })
            .catch(() => [])
        : Promise.resolve([]),
    ]);

    for (const rows of secondary) {
      for (const row of rows as Array<{ workspaceId: string }>) {
        if (row?.workspaceId) ids.add(row.workspaceId);
      }
    }

    const sorted = [...ids].sort();
    if (filterIds && filterIds.length > 0) {
      const allowed = new Set(filterIds);
      return sorted.filter((id) => allowed.has(id));
    }
    return sorted;
  }

  private async readAttendanceMaxRetentionDays(platformMaxFallback: unknown): Promise<unknown> {
    if (!this.platformSettings) return platformMaxFallback;
    return this.platformSettings.get('attendance.platform.maxLocationRetentionDays').catch(() => platformMaxFallback);
  }

  private async preflightWorkspace(
    workspaceId: string,
    platform: { maxRetentionDays: unknown },
  ): Promise<{ status: 'ELIGIBLE' } | { status: 'UNRESOLVED' | 'LEGAL_HOLD' } | { status: 'INVALID_POLICY'; reason: string }> {
    const [ws, config, holdSetting, attMax] = await Promise.all([
      this.prisma.workspace.findUnique({ where: { id: workspaceId }, select: { id: true } }),
      this.prisma.locationWorkspaceConfig.findUnique({ where: { workspaceId }, select: { retentionDays: true } }),
      typeof (this.prisma as any).workspaceDataRetentionSetting?.findUnique === 'function'
        ? this.prisma.workspaceDataRetentionSetting.findUnique({ where: { workspaceId }, select: { legalHold: true } })
        : Promise.resolve(null),
      this.readAttendanceMaxRetentionDays(platform.maxRetentionDays),
    ]);

    const resolved = resolveWorkspaceRetentionPolicy({
      workspaceExists: Boolean(ws),
      legalHold: Boolean(holdSetting?.legalHold),
      platformMaxRetentionDays: platform.maxRetentionDays,
      workspaceConfig: config,
      attendanceMaxRetentionDays: attMax,
    });
    if (resolved.eligible) return { status: 'ELIGIBLE' };
    if (resolved.reason === 'UNRESOLVED_WORKSPACE') return { status: 'UNRESOLVED' };
    if (resolved.reason === 'LEGAL_HOLD') return { status: 'LEGAL_HOLD' };
    return { status: 'INVALID_POLICY', reason: resolved.reason };
  }

  private async resolveLivePolicyInTx(tx: Prisma.TransactionClient, workspaceId: string) {
    const [ws, platform, config, holdRows, attSetting] = await Promise.all([
      tx.workspace.findUnique({ where: { id: workspaceId }, select: { id: true } }),
      tx.locationPlatformConfig.findUnique({ where: { id: 'global' }, select: { maxRetentionDays: true } }),
      tx.locationWorkspaceConfig.findUnique({ where: { workspaceId }, select: { retentionDays: true } }),
      tx.$queryRaw<Array<{ legal_hold: boolean }>>`
        SELECT legal_hold
        FROM workspace_data_retention_settings
        WHERE workspace_id = ${workspaceId}
        FOR SHARE
      `.catch(() => [] as Array<{ legal_hold: boolean }>),
      typeof (tx as any).systemSetting?.findUnique === 'function'
        ? tx.systemSetting.findUnique({ where: { key: 'attendance.platform.maxLocationRetentionDays' }, select: { value: true } }).catch(() => null)
        : Promise.resolve(null),
    ]);

    let attMax: unknown = platform?.maxRetentionDays;
    if (attSetting?.value != null) {
      try {
        attMax = JSON.parse(attSetting.value);
      } catch {
        attMax = Number(attSetting.value);
      }
    } else if (this.platformSettings) {
      attMax = await this.readAttendanceMaxRetentionDays(platform?.maxRetentionDays);
    }

    return resolveWorkspaceRetentionPolicy({
      workspaceExists: Boolean(ws),
      legalHold: Boolean(holdRows[0]?.legal_hold),
      platformMaxRetentionDays: platform?.maxRetentionDays ?? LOCATION_RETENTION_DEFAULTS.maxDays,
      workspaceConfig: config,
      attendanceMaxRetentionDays: attMax,
    });
  }

  private async deletePointBatch(
    tx: Prisma.TransactionClient,
    workspaceId: string,
    cutoff: Date,
    limit: number,
  ): Promise<number> {
    const cutoffIso = cutoff.toISOString();
    const rows = await tx.$queryRaw<Array<{ cnt: number }>>`
      WITH picked AS (
        SELECT lp.id
        FROM location_points lp
        WHERE lp.workspace_id = ${workspaceId}
          AND lp.recorded_at < ${cutoffIso}::timestamp
          AND NOT EXISTS (
            SELECT 1
            FROM location_gap_reports lg
            WHERE lg.workspace_id = lp.workspace_id
              AND lg.user_id = lp.user_id
              AND lg.status = 'PENDING'
              AND lp.recorded_at >= lg.from_at
              AND lp.recorded_at <= lg.to_at
          )
          AND NOT EXISTS (
            SELECT 1
            FROM attendance_records ar
            WHERE ar.workspace_id = lp.workspace_id
              AND ar.user_id = lp.user_id
              AND lp.recorded_at >= (ar.date - INTERVAL '12 hours')
              AND lp.recorded_at < (ar.date + INTERVAL '36 hours')
              AND (
                EXISTS (
                  SELECT 1
                  FROM attendance_verification_reviews avr
                  WHERE avr.attendance_record_id = ar.id
                    AND avr.status IN ('PENDING', 'MORE_EVIDENCE_REQUESTED', 'APPEALED')
                )
                OR EXISTS (
                  SELECT 1
                  FROM hrms_workforce_requests hwr
                  WHERE hwr.workspace_id = ar.workspace_id
                    AND hwr.employee_id = ar.employee_id
                    AND hwr.target_date = ar.date
                    AND hwr.request_type LIKE 'ATTENDANCE_%'
                    AND hwr.status IN ('PENDING', 'IN_REVIEW', 'CHANGES_REQUESTED')
                )
              )
          )
        ORDER BY lp.recorded_at ASC, lp.id ASC
        LIMIT ${limit}
        FOR UPDATE OF lp SKIP LOCKED
      ),
      deleted AS (
        DELETE FROM location_points lp
        USING picked p
        WHERE lp.id = p.id
          AND lp.recorded_at < ${cutoffIso}::timestamp
        RETURNING lp.id
      )
      SELECT COUNT(*)::int AS cnt FROM deleted
    `;
    return Number(rows[0]?.cnt ?? 0);
  }

  private async deleteVisitBatch(
    tx: Prisma.TransactionClient,
    workspaceId: string,
    cutoff: Date,
    limit: number,
  ): Promise<number> {
    const cutoffIso = cutoff.toISOString();
    const rows = await tx.$queryRaw<Array<{ cnt: number }>>`
      WITH picked AS (
        SELECT lpv.id
        FROM location_place_visits lpv
        WHERE lpv.workspace_id = ${workspaceId}
          AND lpv.status <> 'OPEN'
          AND COALESCE(lpv.exited_at, lpv.last_seen_at, lpv.entered_at) < ${cutoffIso}::timestamp
        ORDER BY lpv.entered_at ASC, lpv.id ASC
        LIMIT ${limit}
        FOR UPDATE OF lpv SKIP LOCKED
      ),
      deleted AS (
        DELETE FROM location_place_visits lpv
        USING picked p
        WHERE lpv.id = p.id
        RETURNING lpv.id
      )
      SELECT COUNT(*)::int AS cnt FROM deleted
    `;
    return Number(rows[0]?.cnt ?? 0);
  }

  private async deleteEventBatch(
    tx: Prisma.TransactionClient,
    workspaceId: string,
    cutoff: Date,
    limit: number,
  ): Promise<number> {
    const cutoffIso = cutoff.toISOString();
    const rows = await tx.$queryRaw<Array<{ cnt: number }>>`
      WITH picked AS (
        SELECT lge.id
        FROM location_geofence_events lge
        WHERE lge.workspace_id = ${workspaceId}
          AND lge.occurred_at < ${cutoffIso}::timestamp
        ORDER BY lge.occurred_at ASC, lge.id ASC
        LIMIT ${limit}
        FOR UPDATE OF lge SKIP LOCKED
      ),
      deleted AS (
        DELETE FROM location_geofence_events lge
        USING picked p
        WHERE lge.id = p.id
        RETURNING lge.id
      )
      SELECT COUNT(*)::int AS cnt FROM deleted
    `;
    return Number(rows[0]?.cnt ?? 0);
  }

  private async deleteRouteBatch(
    tx: Prisma.TransactionClient,
    workspaceId: string,
    cutoff: Date,
    limit: number,
  ): Promise<number> {
    const cutoffIso = cutoff.toISOString();
    const rows = await tx.$queryRaw<Array<{ cnt: number }>>`
      WITH picked AS (
        SELECT ler.key
        FROM location_estimated_routes ler
        WHERE ler.workspace_id = ${workspaceId}
          AND ler.from_at < ${cutoffIso}::timestamp
        ORDER BY ler.from_at ASC, ler.key ASC
        LIMIT ${limit}
        FOR UPDATE OF ler SKIP LOCKED
      ),
      deleted AS (
        DELETE FROM location_estimated_routes ler
        USING picked p
        WHERE ler.key = p.key
        RETURNING ler.key
      )
      SELECT COUNT(*)::int AS cnt FROM deleted
    `;
    return Number(rows[0]?.cnt ?? 0);
  }

  private async purgeStampBatch(
    tx: Prisma.TransactionClient,
    workspaceId: string,
    cutoff: Date,
    now: Date,
    limit: number,
  ): Promise<number> {
    const cutoffIso = cutoff.toISOString();
    const nowIso = now.toISOString();
    const rows = await tx.$queryRaw<Array<{ cnt: number }>>`
      WITH picked AS (
        SELECT s.id
        FROM location_attendance_stamps s
        WHERE s.workspace_id = ${workspaceId}
          AND s.coordinates_purged_at IS NULL
          AND s.recorded_at < ${cutoffIso}::timestamp
          AND NOT EXISTS (
            SELECT 1
            FROM attendance_records ar
            WHERE ar.id = s.attendance_record_id
              AND (
                EXISTS (
                  SELECT 1
                  FROM attendance_verification_reviews avr
                  WHERE avr.attendance_record_id = ar.id
                    AND avr.status IN ('PENDING', 'MORE_EVIDENCE_REQUESTED', 'APPEALED')
                )
                OR EXISTS (
                  SELECT 1
                  FROM hrms_workforce_requests hwr
                  WHERE hwr.workspace_id = ar.workspace_id
                    AND hwr.employee_id = ar.employee_id
                    AND hwr.target_date = ar.date
                    AND hwr.request_type LIKE 'ATTENDANCE_%'
                    AND hwr.status IN ('PENDING', 'IN_REVIEW', 'CHANGES_REQUESTED')
                )
              )
          )
        ORDER BY s.recorded_at ASC, s.id ASC
        LIMIT ${limit}
        FOR UPDATE OF s SKIP LOCKED
      ),
      updated AS (
        UPDATE location_attendance_stamps s
        SET latitude = NULL,
            longitude = NULL,
            accuracy_meters = NULL,
            coordinates_purged_at = ${nowIso}::timestamp
        FROM picked p
        WHERE s.id = p.id
          AND s.coordinates_purged_at IS NULL
        RETURNING s.id
      )
      SELECT COUNT(*)::int AS cnt FROM updated
    `;
    return Number(rows[0]?.cnt ?? 0);
  }

  private async purgePunchBatch(
    tx: Prisma.TransactionClient,
    workspaceId: string,
    punchCutoff: Date,
    now: Date,
    limit: number,
  ): Promise<number> {
    const punchCutoffIso = punchCutoff.toISOString();
    const nowIso = now.toISOString();
    const rows = await tx.$queryRaw<Array<{ cnt: number }>>`
      WITH picked AS (
        SELECT ape.id
        FROM attendance_punch_events ape
        WHERE ape.workspace_id = ${workspaceId}
          AND ape.location_purged_at IS NULL
          AND ape.location_data IS NOT NULL
          AND ape.occurred_at < ${punchCutoffIso}::timestamp
          AND NOT EXISTS (
            SELECT 1
            FROM attendance_verification_reviews avr
            WHERE avr.workspace_id = ape.workspace_id
              AND avr.employee_id = ape.employee_id
              AND (
                (ape.attendance_record_id IS NOT NULL AND avr.attendance_record_id = ape.attendance_record_id)
                OR avr.date_key = ape.date_key
              )
              AND avr.status IN ('PENDING', 'MORE_EVIDENCE_REQUESTED', 'APPEALED')
          )
          AND NOT EXISTS (
            SELECT 1
            FROM hrms_workforce_requests hwr
            WHERE hwr.workspace_id = ape.workspace_id
              AND hwr.employee_id = ape.employee_id
              AND hwr.target_date IS NOT NULL
              AND TO_CHAR(hwr.target_date, 'YYYY-MM-DD') = ape.date_key
              AND hwr.request_type LIKE 'ATTENDANCE_%'
              AND hwr.status IN ('PENDING', 'IN_REVIEW', 'CHANGES_REQUESTED')
          )
        ORDER BY ape.occurred_at ASC, ape.id ASC
        LIMIT ${limit}
        FOR UPDATE OF ape SKIP LOCKED
      ),
      updated AS (
        UPDATE attendance_punch_events ape
        SET location_data = NULL,
            location_purged_at = ${nowIso}::timestamp
        FROM picked p
        WHERE ape.id = p.id
          AND ape.location_purged_at IS NULL
        RETURNING ape.id
      )
      SELECT COUNT(*)::int AS cnt FROM updated
    `;
    return Number(rows[0]?.cnt ?? 0);
  }

  private async purgeFieldVisitBatch(
    tx: Prisma.TransactionClient,
    workspaceId: string,
    cutoff: Date,
    now: Date,
    limit: number,
  ): Promise<number> {
    const cutoffIso = cutoff.toISOString();
    const nowIso = now.toISOString();
    const rows = await tx.$queryRaw<Array<{ cnt: number }>>`
      WITH picked AS (
        SELECT fcv.id
        FROM field_client_visits fcv
        WHERE fcv.workspace_id = ${workspaceId}
          AND fcv.coordinates_purged_at IS NULL
          AND fcv.planned_arrival_at < ${cutoffIso}::timestamp
          AND (
            fcv.check_in_latitude IS NOT NULL
            OR fcv.check_in_longitude IS NOT NULL
            OR fcv.check_out_latitude IS NOT NULL
            OR fcv.check_out_longitude IS NOT NULL
          )
        ORDER BY fcv.planned_arrival_at ASC, fcv.id ASC
        LIMIT ${limit}
        FOR UPDATE OF fcv SKIP LOCKED
      ),
      updated AS (
        UPDATE field_client_visits fcv
        SET check_in_latitude = NULL,
            check_in_longitude = NULL,
            check_in_accuracy_meters = NULL,
            check_out_latitude = NULL,
            check_out_longitude = NULL,
            check_out_accuracy_meters = NULL,
            coordinates_purged_at = ${nowIso}::timestamp
        FROM picked p
        WHERE fcv.id = p.id
          AND fcv.coordinates_purged_at IS NULL
        RETURNING fcv.id
      )
      SELECT COUNT(*)::int AS cnt FROM updated
    `;
    return Number(rows[0]?.cnt ?? 0);
  }

  private async clearStaleTrackerStatesInTx(
    tx: Prisma.TransactionClient,
    workspaceId: string,
    cutoff: Date,
  ): Promise<number> {
    const cutoffIso = cutoff.toISOString();
    const rows = await tx.$queryRaw<Array<{ cnt: number }>>`
      WITH updated AS (
        UPDATE location_tracker_states lts
        SET last_point_id = NULL,
            latitude = NULL,
            longitude = NULL,
            accuracy_meters = NULL,
            speed_mps = NULL,
            heading_deg = NULL,
            recorded_at = NULL,
            motion = NULL
        WHERE lts.workspace_id = ${workspaceId}
          AND lts.recorded_at IS NOT NULL
          AND lts.recorded_at < ${cutoffIso}::timestamp
          AND NOT EXISTS (
            SELECT 1
            FROM location_gap_reports lg
            WHERE lg.workspace_id = lts.workspace_id
              AND lg.user_id = lts.user_id
              AND lg.status = 'PENDING'
              AND lts.recorded_at >= lg.from_at
              AND lts.recorded_at <= lg.to_at
          )
        RETURNING lts.user_id
      )
      SELECT COUNT(*)::int AS cnt FROM updated
    `;
    return Number(rows[0]?.cnt ?? 0);
  }

  private async countProtectedExpiredInTx(workspaceId: string, now: Date): Promise<number> {
    return this.prisma.$transaction(async (tx) => {
      const livePolicy = await this.resolveLivePolicyInTx(tx, workspaceId);
      if (!livePolicy.eligible) return 0;
      const cutoff = computeRetentionCutoff(now, livePolicy.effectiveDays);
      return tx.locationPoint.count({ where: { workspaceId, recordedAt: { lt: cutoff } } });
    });
  }

  private async closeStaleOpenVisits(now: Date, batchSize: number): Promise<number> {
    const staleBeforeIso = new Date(now.getTime() - LOCATION_RETENTION_DEFAULTS.staleVisitHours * 3_600_000).toISOString();
    const nowIso = now.toISOString();
    let closed = 0;
    for (;;) {
      const rows = await this.prisma.$transaction((tx) =>
        tx.$queryRaw<Array<{ cnt: number }>>`
          WITH picked AS (
            SELECT lpv.id
            FROM location_place_visits lpv
            JOIN workspaces w ON w.id = lpv.workspace_id
            WHERE lpv.status = 'OPEN'
              AND lpv.last_seen_at < ${staleBeforeIso}::timestamp
              AND NOT EXISTS (
                SELECT 1
                FROM workspace_data_retention_settings wdrs
                WHERE wdrs.workspace_id = lpv.workspace_id
                  AND wdrs.legal_hold = true
              )
            ORDER BY lpv.last_seen_at ASC, lpv.id ASC
            LIMIT ${batchSize}
            FOR UPDATE OF lpv SKIP LOCKED
          ),
          updated AS (
            UPDATE location_place_visits lpv
            SET status = 'CLOSED_NO_DATA',
                exited_at = lpv.last_seen_at,
                duration_seconds = GREATEST(0, ROUND(EXTRACT(EPOCH FROM (lpv.last_seen_at - lpv.entered_at)))::int),
                updated_at = ${nowIso}::timestamp
            FROM picked p
            WHERE lpv.id = p.id
              AND lpv.status = 'OPEN'
            RETURNING lpv.id
          )
          SELECT COUNT(*)::int AS cnt FROM updated
        `,
      );
      const count = Number(rows[0]?.cnt ?? 0);
      closed += count;
      if (count < batchSize) break;
    }
    return closed;
  }

  private async pruneGeocodeCache(now: Date, batchSize: number): Promise<number> {
    const cacheCutoffIso = new Date(now.getTime() - LOCATION_RETENTION_DEFAULTS.geocodeCacheDays * 86_400_000).toISOString();
    let total = 0;
    for (;;) {
      const rows = await this.prisma.$transaction((tx) =>
        tx.$queryRaw<Array<{ cnt: number }>>`
          WITH picked AS (
            SELECT lgc.key
            FROM location_geocode_cache lgc
            WHERE lgc.created_at < ${cacheCutoffIso}::timestamp
            ORDER BY lgc.created_at ASC, lgc.key ASC
            LIMIT ${batchSize}
            FOR UPDATE OF lgc SKIP LOCKED
          ),
          deleted AS (
            DELETE FROM location_geocode_cache lgc
            USING picked p
            WHERE lgc.key = p.key
            RETURNING lgc.key
          )
          SELECT COUNT(*)::int AS cnt FROM deleted
        `,
      );
      const count = Number(rows[0]?.cnt ?? 0);
      total += count;
      if (count < batchSize) break;
    }
    return total;
  }

  private async pruneWorkspaceUsage(now: Date, batchSize: number): Promise<void> {
    const usageCutoff = new Date(now.getTime() - LOCATION_RETENTION_DEFAULTS.workspaceUsageDays * 86_400_000)
      .toISOString()
      .slice(0, 10);
    for (;;) {
      const rows = await this.prisma.$transaction((tx) =>
        tx.$queryRaw<Array<{ cnt: number }>>`
          WITH picked AS (
            SELECT workspace_id, period, provider, kind
            FROM location_workspace_provider_usage
            WHERE period < ${usageCutoff}
            ORDER BY period ASC, workspace_id ASC
            LIMIT ${batchSize}
            FOR UPDATE SKIP LOCKED
          ),
          deleted AS (
            DELETE FROM location_workspace_provider_usage lwpu
            USING picked p
            WHERE lwpu.workspace_id = p.workspace_id
              AND lwpu.period = p.period
              AND lwpu.provider = p.provider
              AND lwpu.kind = p.kind
            RETURNING lwpu.workspace_id
          )
          SELECT COUNT(*)::int AS cnt FROM deleted
        `,
      );
      const count = Number(rows[0]?.cnt ?? 0);
      if (count < batchSize) break;
    }
  }
}
