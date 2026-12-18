import { BadRequestException, ForbiddenException, Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../core/database/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { OutboxService } from '../../events/services/outbox.service';
import { haversineMeters, isLat, isLng } from '../domain/geo';
import { DEVICE_STATUSES, LI_BOUNDS, LI_LIVE_CHANGED, POINT_SOURCES } from '../location-intel.constants';
import { LocationAccessService } from './location-access.service';
import { TrackingDecision, TrackingPolicyService } from './tracking-policy.service';
import { GeofenceService } from './geofence.service';

export interface IncomingPoint {
  clientPointId: string;
  recordedAt: string;
  latitude: number;
  longitude: number;
  accuracyMeters: number;
  altitude?: number | null;
  speedMps?: number | null;
  headingDeg?: number | null;
  batteryPct?: number | null;
  isCharging?: boolean | null;
  source: string;
  isMocked?: boolean;
}

export interface IngestBatch {
  points: IncomingPoint[];
  deviceId?: string | null;
  devicePlatform?: string | null;
  appVersion?: string | null;
}

export type RejectReason =
  | 'MODULE_OFF'
  | 'NOT_ELIGIBLE'
  | 'NO_POLICY'
  | 'NO_CONSENT'
  | 'PAUSED'
  | 'OUTSIDE_SCHEDULE'
  | 'INVALID'
  | 'FUTURE_TIMESTAMP'
  | 'TOO_OLD';

export interface IngestResult {
  received: number;
  accepted: number;
  duplicates: number;
  rejected: Partial<Record<RejectReason, number>>;
  /** Client point ids the device can drop from its buffer (accepted, duplicate or permanently rejected) */
  settledClientPointIds: string[];
  tracking: TrackingDecision;
  intervals: { movingSeconds: number; stationarySeconds: number } | null;
  serverTime: string;
}

/**
 * Batch ingestion from the employee's own device. Each reading is accepted or refused by its own
 * timestamp: readings outside the authorised schedule are dropped, never stored ("no off-duty data").
 */
@Injectable()
export class LocationIngestService {
  private readonly logger = new Logger(LocationIngestService.name);
  private readonly lastLiveSignal = new Map<string, number>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly access: LocationAccessService,
    private readonly policies: TrackingPolicyService,
    private readonly geofence: GeofenceService,
    private readonly outbox: OutboxService,
    private readonly audit: AuditService,
  ) {}

  async ingest(userId: string, workspaceId: string, batch: IngestBatch): Promise<IngestResult> {
    await this.access.assertMember(userId, workspaceId);
    const points = Array.isArray(batch?.points) ? batch.points : [];
    if (points.length > LI_BOUNDS.batchMaxPoints) {
      throw new BadRequestException({
        code: 'BATCH_TOO_LARGE',
        message: `Send at most ${LI_BOUNDS.batchMaxPoints} readings per request.`,
      });
    }
    const now = new Date();
    const decision = await this.policies.decide(workspaceId, userId, now);
    const result: IngestResult = {
      received: points.length,
      accepted: 0,
      duplicates: 0,
      rejected: {},
      settledClientPointIds: [],
      tracking: decision,
      intervals: decision.policy
        ? {
            movingSeconds: decision.policy.movingIntervalSeconds,
            stationarySeconds: decision.policy.stationaryIntervalSeconds,
          }
        : null,
      serverTime: now.toISOString(),
    };
    const reject = (reason: RejectReason, id?: string) => {
      result.rejected[reason] = (result.rejected[reason] ?? 0) + 1;
      if (id) result.settledClientPointIds.push(id);
    };

    // Whole-batch refusals: the device should stop recording
    const blocking: RejectReason | null = !decision.moduleActive
      ? 'MODULE_OFF'
      : !decision.eligible
      ? 'NOT_ELIGIBLE'
      : !decision.policy
      ? 'NO_POLICY'
      : !decision.consent.current
      ? 'NO_CONSENT'
      : decision.paused
      ? 'PAUSED'
      : null;
    if (blocking || !decision.policy) {
      // These readings were taken while recording was not allowed: the device must discard them
      points.forEach((p) => reject(blocking ?? 'NO_POLICY', typeof p?.clientPointId === 'string' ? p.clientPointId : undefined));
      return result;
    }

    const [config, platform] = await Promise.all([
      this.access.workspaceConfig(workspaceId),
      this.access.platformConfig(),
    ]);
    const retentionDays = Math.min(config.retentionDays, platform.maxRetentionDays);
    const oldest = now.getTime() - Math.min(retentionDays, LI_BOUNDS.maxBufferedAgeDays) * 86_400_000;

    // 1. Validate shape and time
    const valid: Array<IncomingPoint & { at: Date }> = [];
    const seen = new Set<string>();
    for (const p of points) {
      const id = typeof p?.clientPointId === 'string' ? p.clientPointId.trim() : '';
      const at = new Date(p?.recordedAt);
      if (
        !id ||
        id.length > 100 ||
        seen.has(id) ||
        Number.isNaN(at.getTime()) ||
        !isLat(p.latitude) ||
        !isLng(p.longitude) ||
        typeof p.accuracyMeters !== 'number' ||
        !Number.isFinite(p.accuracyMeters) ||
        p.accuracyMeters < 0 ||
        p.accuracyMeters > 100_000 ||
        !(POINT_SOURCES as readonly string[]).includes(p.source)
      ) {
        reject('INVALID', id || undefined);
        continue;
      }
      seen.add(id);
      if (at.getTime() - now.getTime() > LI_BOUNDS.futureToleranceSeconds * 1000) {
        reject('FUTURE_TIMESTAMP', id);
        continue;
      }
      if (at.getTime() < oldest) {
        reject('TOO_OLD', id);
        continue;
      }
      valid.push({ ...p, clientPointId: id, at });
    }
    if (!valid.length) return result;
    valid.sort((a, b) => a.at.getTime() - b.at.getTime());

    // 2. Schedule check per reading
    const authorised = await this.policies.authorisedPredicate(
      workspaceId,
      userId,
      decision.policy,
      decision.timezone,
      valid[0].at,
      valid[valid.length - 1].at,
    );
    const inSchedule = valid.filter((p) => {
      if (authorised(p.at)) return true;
      reject('OUTSIDE_SCHEDULE', p.clientPointId);
      return false;
    });
    if (!inSchedule.length) return result;

    // 3–5. Persist batch, tracker state, and geofence state under a per-(workspace, user) advisory lock
    const persistBatch = async (db: Prisma.TransactionClient | PrismaService) => {
      const state = await db.locationTrackerState.findUnique({
        where: { workspaceId_userId: { workspaceId, userId } },
      });
      type Ref = { lat: number; lng: number; at: number; acc: number };
      let prev: Ref | null =
        state?.latitude != null && state.longitude != null && state.recordedAt
          ? { lat: state.latitude, lng: state.longitude, at: state.recordedAt.getTime(), acc: state.accuracyMeters ?? 0 }
          : null;
      // The last reading flagged as an impossible jump: if the next one agrees with it, the jump was real
      let jumped: Ref | null = null;
      const impossible = (from: Ref, p: { latitude: number; longitude: number; at: Date; accuracyMeters: number }) => {
        const dt = (p.at.getTime() - from.at) / 1000;
        if (dt <= 0) return false;
        const d = haversineMeters(from.lat, from.lng, p.latitude, p.longitude);
        // Allow for the accuracy of both readings before calling a jump impossible
        return (d - p.accuracyMeters - from.acc) / dt > LI_BOUNDS.impossibleSpeedMps;
      };
      const rows = inSchedule.map((p) => {
        const flags: string[] = [];
        if (p.accuracyMeters > config.maxAccuracyMeters) flags.push('LOW_ACCURACY');
        if (p.isMocked) flags.push('MOCKED');
        if (now.getTime() - p.at.getTime() > 120_000) flags.push('BUFFERED');
        const here: Ref = { lat: p.latitude, lng: p.longitude, at: p.at.getTime(), acc: p.accuracyMeters };
        if (prev && p.at.getTime() > prev.at && impossible(prev, p)) {
          if (jumped && !impossible(jumped, p)) {
            // Two consistent readings after a jump: re-anchor on the new position
            prev = here;
            jumped = null;
          } else {
            flags.push('IMPOSSIBLE_SPEED');
            jumped = here;
          }
        } else if (!flags.includes('LOW_ACCURACY')) {
          prev = here;
          jumped = null;
        }
        return {
          workspaceId,
          userId,
          clientPointId: p.clientPointId,
          recordedAt: p.at,
          receivedAt: now,
          latitude: p.latitude,
          longitude: p.longitude,
          accuracyMeters: p.accuracyMeters,
          altitude: num(p.altitude),
          speedMps: num(p.speedMps, 0, 150),
          headingDeg: num(p.headingDeg, 0, 360),
          batteryPct: p.batteryPct == null ? null : Math.round(Math.max(0, Math.min(100, Number(p.batteryPct)))) || null,
          isCharging: typeof p.isCharging === 'boolean' ? p.isCharging : null,
          source: p.source,
          isMocked: !!p.isMocked,
          flags: flags.length ? flags.join(',') : null,
          deviceId: batch.deviceId ? String(batch.deviceId).slice(0, 100) : null,
          policyId: decision.policy!.id,
        };
      });

      const created = await db.locationPoint.createMany({ data: rows, skipDuplicates: true });
      result.accepted = created.count;
      result.duplicates = rows.length - created.count;
      result.settledClientPointIds.push(...rows.map((r) => r.clientPointId));

      let sideEffects: Array<() => Promise<void>> = [];
      if (created.count > 0) {
        const stored = await db.locationPoint.findMany({
          where: { workspaceId, userId, clientPointId: { in: rows.map((r) => r.clientPointId) } },
          orderBy: { recordedAt: 'asc' },
        });
        const fresh = stored.filter((p) => !state?.recordedAt || p.recordedAt > state.recordedAt);
        await this.updateState(workspaceId, userId, state, fresh, config, batch, now, db);
        if (fresh.length) {
          sideEffects = await this.geofence
            .processInTx(db, workspaceId, userId, fresh, config)
            .catch((e) => {
              this.logger.warn(`Geofence evaluation failed: ${e?.message}`);
              return [];
            });
        }
      } else {
        await this.touchSync(workspaceId, userId, batch, now, db);
      }
      return { createdCount: created.count, sideEffects };
    };

    const persisted =
      typeof (this.prisma as any).$transaction === 'function'
        ? await this.prisma.$transaction(async (tx) => {
            if (typeof (tx as any).$executeRaw === 'function') {
              await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('li:ingest'), hashtext(${`${workspaceId}:${userId}`}))`;
            }
            return persistBatch(tx);
          })
        : await persistBatch(this.prisma);

    if (persisted.sideEffects.length) {
      await this.geofence.flushSideEffects(persisted.sideEffects);
    }
    if (persisted.createdCount > 0) {
      this.signalLive(workspaceId, userId);
    }
    return result;
  }

  private async updateState(
    workspaceId: string,
    userId: string,
    state: any,
    fresh: any[],
    config: { stopRadiusMeters: number },
    batch: IngestBatch,
    now: Date,
    db: Prisma.TransactionClient | PrismaService = this.prisma,
  ): Promise<void> {
    // The live position never moves to a reading flagged as an impossible jump
    const usable = fresh.filter((p) => !/IMPOSSIBLE_SPEED/.test(p.flags || ''));
    const latest = usable[usable.length - 1];
    if (!latest) return this.touchSync(workspaceId, userId, batch, now, db);
    // Moving when the device reports speed, or the person moved beyond the stop radius in the last 10 minutes
    const windowStart = latest.recordedAt.getTime() - 600_000;
    const recent = usable.filter((p) => p.recordedAt.getTime() >= windowStart);
    const ref =
      recent[0] ??
      (state?.recordedAt && state.recordedAt.getTime() >= windowStart
        ? { latitude: state.latitude, longitude: state.longitude }
        : null);
    const moved = ref ? haversineMeters(ref.latitude, ref.longitude, latest.latitude, latest.longitude) : 0;
    const motion =
      (latest.speedMps ?? 0) >= LI_BOUNDS.movingSpeedMps || moved > config.stopRadiusMeters ? 'MOVING' : 'STATIONARY';
    const data = {
      lastPointId: latest.id,
      latitude: latest.latitude,
      longitude: latest.longitude,
      accuracyMeters: latest.accuracyMeters,
      speedMps: latest.speedMps,
      headingDeg: latest.headingDeg,
      batteryPct: latest.batteryPct,
      isCharging: latest.isCharging,
      recordedAt: latest.recordedAt,
      receivedAt: now,
      motion,
      source: latest.source,
      flags: latest.flags,
      devicePlatform: batch.devicePlatform ? String(batch.devicePlatform).slice(0, 40) : state?.devicePlatform ?? null,
      appVersion: batch.appVersion ? String(batch.appVersion).slice(0, 40) : state?.appVersion ?? null,
      lastSyncAt: now,
      deviceStatus: 'OK',
      deviceStatusAt: now,
    };
    await db.locationTrackerState.upsert({
      where: { workspaceId_userId: { workspaceId, userId } },
      create: { workspaceId, userId, ...data },
      update: data,
    });
  }

  private async touchSync(
    workspaceId: string,
    userId: string,
    batch: IngestBatch,
    now: Date,
    db: Prisma.TransactionClient | PrismaService = this.prisma,
  ) {
    await db.locationTrackerState.upsert({
      where: { workspaceId_userId: { workspaceId, userId } },
      create: { workspaceId, userId, lastSyncAt: now, devicePlatform: batch.devicePlatform ?? null },
      update: { lastSyncAt: now },
    });
  }

  /** Tells live-map viewers in the workspace to refetch. Carries no coordinates or user ids. Throttled. */
  private signalLive(workspaceId: string, _userId: string) {
    const last = this.lastLiveSignal.get(workspaceId) ?? 0;
    if (Date.now() - last < 10_000) return;
    this.lastLiveSignal.set(workspaceId, Date.now());
    void this.outbox
      .recordEvent({
        eventType: LI_LIVE_CHANGED,
        workspaceId,
        resourceType: 'location',
        resourceId: workspaceId,
        data: {},
      })
      .catch(() => null);
  }

  /** The device tells the server why it cannot record (permission revoked, location services off, ...). */
  async reportDeviceStatus(userId: string, workspaceId: string, status: string, devicePlatform?: string | null) {
    await this.access.assertMember(userId, workspaceId);
    await this.access.assertActive(workspaceId);
    if (!(DEVICE_STATUSES as readonly string[]).includes(status)) {
      throw new BadRequestException({ code: 'INVALID_DEVICE_STATUS', message: 'Unknown device status.' });
    }
    const now = new Date();
    await this.prisma.locationTrackerState.upsert({
      where: { workspaceId_userId: { workspaceId, userId } },
      create: { workspaceId, userId, deviceStatus: status, deviceStatusAt: now, devicePlatform: devicePlatform ?? null },
      update: { deviceStatus: status, deviceStatusAt: now, ...(devicePlatform ? { devicePlatform } : {}) },
    });
    this.signalLive(workspaceId, userId);
    return { deviceStatus: status, at: now.toISOString() };
  }

  async setPaused(userId: string, workspaceId: string, paused: boolean, reason?: string | null) {
    await this.access.assertMember(userId, workspaceId);
    await this.access.assertActive(workspaceId);
    const config = await this.access.workspaceConfig(workspaceId);
    if (paused && !config.allowEmployeePause) {
      throw new ForbiddenException({
        code: 'PAUSE_NOT_ALLOWED',
        message: 'Your workspace does not allow pausing tracking during the authorised schedule.',
      });
    }
    const now = new Date();
    const cleanReason = reason ? String(reason).trim().slice(0, 300) : null;
    await this.prisma.locationTrackerState.upsert({
      where: { workspaceId_userId: { workspaceId, userId } },
      create: { workspaceId, userId, paused, pausedAt: paused ? now : null, pauseReason: paused ? cleanReason : null },
      update: { paused, pausedAt: paused ? now : null, pauseReason: paused ? cleanReason : null },
    });
    await this.audit.logEvent({
      userId,
      workspaceId,
      action: paused ? 'location.tracking.paused' : 'location.tracking.resumed',
      resourceType: 'LOCATION_TRACKING',
      resourceId: userId,
      metadata: { reason: cleanReason },
    });
    this.signalLive(workspaceId, userId);
    return this.policies.decide(workspaceId, userId, now);
  }

  async setConsent(userId: string, workspaceId: string, granted: boolean, disclosureVersion: number, platform?: string | null) {
    await this.access.assertMember(userId, workspaceId);
    await this.access.assertActive(workspaceId);
    const config = await this.access.workspaceConfig(workspaceId);
    if (granted && disclosureVersion !== config.disclosureVersion) {
      throw new BadRequestException({
        code: 'DISCLOSURE_CHANGED',
        message: 'The tracking disclosure has changed. Read the current version before agreeing.',
      });
    }
    const now = new Date();
    const status = granted ? 'GRANTED' : 'WITHDRAWN';
    await this.prisma.locationConsent.upsert({
      where: { workspaceId_userId: { workspaceId, userId } },
      create: { workspaceId, userId, status, disclosureVersion: config.disclosureVersion, decidedAt: now, platform: platform ?? null },
      update: { status, disclosureVersion: config.disclosureVersion, decidedAt: now, platform: platform ?? null },
    });
    await this.audit.logEvent({
      userId,
      workspaceId,
      action: granted ? 'location.consent.granted' : 'location.consent.withdrawn',
      resourceType: 'LOCATION_CONSENT',
      resourceId: userId,
      metadata: { disclosureVersion: config.disclosureVersion, platform: platform ?? null },
    });
    this.signalLive(workspaceId, userId);
    return this.policies.decide(workspaceId, userId, now);
  }
}

function num(v: unknown, min = -Infinity, max = Infinity): number | null {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  if (!Number.isFinite(n) || n < min || n > max) return null;
  return n;
}
