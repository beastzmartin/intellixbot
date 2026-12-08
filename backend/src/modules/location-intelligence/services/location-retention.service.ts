import { Injectable, Logger, OnModuleDestroy, OnModuleInit, Optional } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../core/database/prisma.service';
import { PlatformSettingsService } from '../../saas/core/platform-settings.service';
import { LocationAccessService } from './location-access.service';

export interface RetentionResult {
  at: string;
  workspaces: number;
  pointsDeleted: number;
  visitsDeleted: number;
  eventsDeleted: number;
  stampsPurged: number;
  staleVisitsClosed: number;
  geocodeCacheDeleted: number;
}

/**
 * Daily retention: deletes readings, visits and geofence events older than the workspace retention
 * (capped by the platform maximum), erases coordinates of attendance stamps, and closes visits whose
 * data stopped more than 12 hours ago at their last reading inside. Runs in batches to keep locks short.
 */
@Injectable()
export class LocationRetentionService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(LocationRetentionService.name);
  private timer: NodeJS.Timeout | null = null;
  private running = false;
  private last: RetentionResult | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly access: LocationAccessService,
    @Optional() private readonly platformSettings?: PlatformSettingsService,
  ) {}

  onModuleInit() {
    if (process.env.NODE_ENV === 'test') return;
    this.timer = setInterval(() => {
      void this.sweep().catch((e) => this.logger.warn(`Location retention sweep failed: ${e?.message}`));
    }, 6 * 3_600_000);
    this.timer.unref?.();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  lastRun(): RetentionResult | null {
    return this.last;
  }

  async sweep(now = new Date()): Promise<RetentionResult> {
    const result: RetentionResult = {
      at: now.toISOString(),
      workspaces: 0,
      pointsDeleted: 0,
      visitsDeleted: 0,
      eventsDeleted: 0,
      stampsPurged: 0,
      staleVisitsClosed: 0,
      geocodeCacheDeleted: 0,
    };
    if (this.running) return this.last ?? result;
    this.running = true;
    try {
      const platform = await this.access.platformConfig();
      const configs = await this.prisma.locationWorkspaceConfig.findMany({ select: { workspaceId: true, retentionDays: true } });
      // Workspaces with data but no config row fall back to the platform maximum
      const withData = await this.prisma.locationTrackerState.findMany({ distinct: ['workspaceId'], select: { workspaceId: true } });
      const days = new Map<string, number>(withData.map((w) => [w.workspaceId, platform.maxRetentionDays]));
      configs.forEach((c) => days.set(c.workspaceId, Math.min(c.retentionDays, platform.maxRetentionDays)));
      const platformMaxAttDays = this.platformSettings
        ? await this.platformSettings.get('attendance.platform.maxLocationRetentionDays').catch(() => platform.maxRetentionDays)
        : platform.maxRetentionDays;
      for (const [workspaceId, retentionDays] of days) {
        result.workspaces++;
        const cutoff = new Date(now.getTime() - retentionDays * 86_400_000);
        const punchCutoff = new Date(now.getTime() - Math.min(retentionDays, Number(platformMaxAttDays || retentionDays)) * 86_400_000);
        // Batched deletes (by id) so a large backlog never holds one long lock
        for (;;) {
          const batch = await this.prisma.locationPoint.findMany({
            where: { workspaceId, recordedAt: { lt: cutoff } },
            select: { id: true },
            take: 5000,
          });
          if (!batch.length) break;
          const del = await this.prisma.locationPoint.deleteMany({ where: { id: { in: batch.map((b) => b.id) } } });
          result.pointsDeleted += del.count;
          if (batch.length < 5000) break;
        }
        result.visitsDeleted += (
          await this.prisma.locationPlaceVisit.deleteMany({ where: { workspaceId, status: { not: 'OPEN' }, enteredAt: { lt: cutoff } } })
        ).count;
        result.eventsDeleted += (await this.prisma.locationGeofenceEvent.deleteMany({ where: { workspaceId, occurredAt: { lt: cutoff } } })).count;
        await this.prisma.locationEstimatedRoute.deleteMany({ where: { workspaceId, fromAt: { lt: cutoff } } });
        result.stampsPurged += (
          await this.prisma.locationAttendanceStamp.updateMany({
            where: { workspaceId, recordedAt: { lt: cutoff }, coordinatesPurgedAt: null },
            data: { latitude: null, longitude: null, accuracyMeters: null, coordinatesPurgedAt: now },
          })
        ).count;
        if ((this.prisma as any).attendancePunchEvent?.updateMany) {
          result.stampsPurged += (
            await (this.prisma as any).attendancePunchEvent
              .updateMany({
                where: { workspaceId, occurredAt: { lt: punchCutoff }, locationPurgedAt: null, locationData: { not: Prisma.JsonNull } },
                data: { locationData: Prisma.JsonNull, locationPurgedAt: now },
              })
              .catch(() => ({ count: 0 }))
          ).count;
        }
        if ((this.prisma as any).fieldClientVisit?.updateMany) {
          result.stampsPurged += (
            await (this.prisma as any).fieldClientVisit
              .updateMany({
                where: { workspaceId, plannedArrivalAt: { lt: cutoff }, coordinatesPurgedAt: null },
                data: {
                  checkInLatitude: null,
                  checkInLongitude: null,
                  checkInAccuracyMeters: null,
                  checkOutLatitude: null,
                  checkOutLongitude: null,
                  checkOutAccuracyMeters: null,
                  coordinatesPurgedAt: now,
                },
              })
              .catch(() => ({ count: 0 }))
          ).count;
        }
        // The live "last known" position goes too once it is older than retention
        await this.prisma.locationTrackerState.updateMany({
          where: { workspaceId, recordedAt: { lt: cutoff } },
          data: { lastPointId: null, latitude: null, longitude: null, accuracyMeters: null, speedMps: null, headingDeg: null, recordedAt: null, motion: null },
        });
      }
      const staleBefore = new Date(now.getTime() - 12 * 3_600_000);
      const stale = await this.prisma.locationPlaceVisit.findMany({ where: { status: 'OPEN', lastSeenAt: { lt: staleBefore } }, take: 5000 });
      for (const v of stale) {
        await this.prisma.locationPlaceVisit.update({
          where: { id: v.id },
          data: {
            status: 'CLOSED_NO_DATA',
            exitedAt: v.lastSeenAt,
            durationSeconds: Math.round((v.lastSeenAt.getTime() - v.enteredAt.getTime()) / 1000),
          },
        });
        result.staleVisitsClosed++;
      }
      result.geocodeCacheDeleted = (
        await this.prisma.locationGeocodeCache.deleteMany({ where: { createdAt: { lt: new Date(now.getTime() - 90 * 86_400_000) } } })
      ).count;
      this.last = result;
      return result;
    } finally {
      this.running = false;
    }
  }
}
