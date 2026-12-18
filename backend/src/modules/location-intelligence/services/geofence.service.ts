import { Injectable, Logger, Optional } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../core/database/prisma.service';
import { OutboxService } from '../../events/services/outbox.service';
import { NotificationEngineService } from '../../notifications/services/notification-engine.service';
import { PermissionKey } from '../../rbac/constants/permissions.constant';
import { bboxOf, containment, inBBox, LatLng, PlaceShape } from '../domain/geo';
import { isWithinWeekly, parseWeeklySchedule } from '../domain/schedule';
import { LI_EVENTS } from '../location-intel.constants';
import { LocationAccessService } from './location-access.service';
import { deterministicUuid } from '../../events/deterministic-id';

interface StoredPoint {
  id: bigint;
  recordedAt: Date;
  latitude: number;
  longitude: number;
  accuracyMeters: number;
  flags: string | null;
}

export function placeShapeOf(place: {
  shape: string;
  latitude: number;
  longitude: number;
  defaultRadiusMeters: number;
  polygon: unknown;
}): PlaceShape {
  return {
    shape: place.shape === 'POLYGON' ? 'POLYGON' : 'CIRCLE',
    latitude: place.latitude,
    longitude: place.longitude,
    radiusMeters: place.defaultRadiusMeters,
    polygon: Array.isArray(place.polygon) ? (place.polygon as LatLng[]) : null,
  };
}

/**
 * Entry / exit / dwell detection for geofenced places, from recorded readings only.
 * A reading changes a visit's state only when its whole accuracy circle is clearly inside or
 * outside the place (DEC-160 rule); readings worse than the place's accuracy threshold are ignored.
 * Events carry a dedupe key, so a repeated batch never creates a second event or notification.
 */
@Injectable()
export class GeofenceService {
  private readonly logger = new Logger(GeofenceService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly access: LocationAccessService,
    @Optional() private readonly notifications?: NotificationEngineService,
    @Optional() private readonly outbox?: OutboxService,
  ) {}

  async process(
    workspaceId: string,
    userId: string,
    points: StoredPoint[],
    config: { maxAccuracyMeters: number; staleAfterSeconds: number },
  ): Promise<void> {
    const effects = await this.processInTx(this.prisma, workspaceId, userId, points, config);
    await this.flushSideEffects(effects);
  }

  async flushSideEffects(effects: Array<() => Promise<void>>): Promise<void> {
    for (const run of effects) {
      await run().catch((e) => this.logger.warn(`Geofence side effect failed: ${e?.message}`));
    }
  }

  async processInTx(
    db: Prisma.TransactionClient | PrismaService,
    workspaceId: string,
    userId: string,
    points: StoredPoint[],
    config: { maxAccuracyMeters: number; staleAfterSeconds: number },
  ): Promise<Array<() => Promise<void>>> {
    const usable = points.filter((p) => !/IMPOSSIBLE_SPEED/.test(p.flags || ''));
    if (!usable.length) return [];
    // Places are filtered in memory with a box computed from their current shape: saved locations can
    // also be edited through the task-location screens, which do not maintain the stored box columns.
    const [candidates, openVisits] = await Promise.all([
      db.workspaceLocation.findMany({
        where: { workspaceId, geofenceEnabled: true, archivedAt: null },
        take: 2000,
      }),
      db.locationPlaceVisit.findMany({
        where: { workspaceId, userId, status: 'OPEN' },
        include: { place: true },
      }),
    ]);
    const places = new Map<string, any>(candidates.map((p) => [p.id, p]));
    for (const v of openVisits) places.set(v.placeId, v.place);
    if (!places.size) return [];
    const open = new Map<string, any>(openVisits.map((v) => [v.placeId, v]));
    const timezone = await this.access.workspaceTimezone(workspaceId);
    const pendingEffects: Array<() => Promise<void>> = [];

    for (const p of usable) {
      for (const place of places.values()) {
        const threshold = place.minAccuracyMeters ?? config.maxAccuracyMeters;
        if (p.accuracyMeters > threshold) continue;
        const shape = placeShapeOf(place);
        const visit = open.get(place.id);
        if (!visit && !inBBox(bboxOf(shape, p.accuracyMeters), p.latitude, p.longitude)) continue;
        const c = place.archivedAt || !place.geofenceEnabled ? 'OUTSIDE' : containment(shape, p.latitude, p.longitude, p.accuracyMeters);

        if (visit && p.recordedAt.getTime() - visit.lastSeenAt.getTime() > config.staleAfterSeconds * 1000 && c !== 'INSIDE') {
          // Data stopped while inside: close at the last reading inside, never at a guessed time
          await this.closeVisit(visit, visit.lastSeenAt, null, 'CLOSED_NO_DATA', db);
          open.delete(place.id);
          continue;
        }
        if (c === 'INSIDE' && !visit) {
          const insideWorkingHours = this.inWorkingHours(place, p.recordedAt, timezone);
          const created = await db.locationPlaceVisit.create({
            data: {
              workspaceId,
              placeId: place.id,
              userId,
              enteredAt: p.recordedAt,
              entryPointId: p.id,
              lastSeenAt: p.recordedAt,
              insideWorkingHours,
            },
          });
          open.set(place.id, created);
          const fx = await this.recordEventInDb(db, workspaceId, place, userId, created.id, 'ENTRY', p);
          if (fx) pendingEffects.push(fx);
        } else if (c === 'INSIDE' && visit) {
          visit.lastSeenAt = p.recordedAt;
          const dwellDue =
            place.dwellMinutes &&
            !visit.dwellNotifiedAt &&
            p.recordedAt.getTime() - visit.enteredAt.getTime() >= place.dwellMinutes * 60_000;
          await db.locationPlaceVisit.update({
            where: { id: visit.id },
            data: { lastSeenAt: p.recordedAt, ...(dwellDue ? { dwellNotifiedAt: p.recordedAt } : {}) },
          });
          if (dwellDue) {
            visit.dwellNotifiedAt = p.recordedAt;
            const fx = await this.recordEventInDb(db, workspaceId, place, userId, visit.id, 'DWELL', p);
            if (fx) pendingEffects.push(fx);
          }
        } else if (c === 'OUTSIDE' && visit) {
          await this.closeVisit(visit, p.recordedAt, p.id, 'CLOSED', db);
          open.delete(place.id);
          const fx = await this.recordEventInDb(db, workspaceId, place, userId, visit.id, 'EXIT', p);
          if (fx) pendingEffects.push(fx);
        }
        // UNCERTAIN: the reading straddles the boundary and changes nothing
      }
    }
    return pendingEffects;
  }

  private inWorkingHours(place: any, at: Date, timezone: string): boolean | null {
    if (!place.workingHours) return null;
    try {
      return isWithinWeekly(parseWeeklySchedule(place.workingHours), at, timezone);
    } catch {
      return null;
    }
  }

  async closeVisit(
    visit: any,
    exitedAt: Date,
    exitPointId: bigint | null,
    status: 'CLOSED' | 'CLOSED_NO_DATA',
    db: Prisma.TransactionClient | PrismaService = this.prisma,
  ) {
    await db.locationPlaceVisit.update({
      where: { id: visit.id },
      data: {
        exitedAt,
        exitPointId,
        status,
        durationSeconds: Math.max(0, Math.round((exitedAt.getTime() - visit.enteredAt.getTime()) / 1000)),
      },
    });
  }

  private async recordEventInDb(
    db: Prisma.TransactionClient | PrismaService,
    workspaceId: string,
    place: any,
    userId: string,
    visitId: string,
    type: 'ENTRY' | 'EXIT' | 'DWELL',
    p: StoredPoint,
  ): Promise<(() => Promise<void>) | null> {
    const dedupeKey = `${place.id}:${userId}:${visitId}:${type}`;
    try {
      await db.locationGeofenceEvent.create({
        data: {
          workspaceId,
          placeId: place.id,
          userId,
          visitId,
          type,
          occurredAt: p.recordedAt,
          pointId: p.id,
          accuracyMeters: p.accuracyMeters,
          dedupeKey,
        },
      });
    } catch (e: any) {
      if (e?.code === 'P2002') return null; // Already recorded: no second notification
      throw e;
    }
    const automationEvent =
      type === 'ENTRY'
        ? LI_EVENTS.GEOFENCE_ENTRY
        : type === 'EXIT'
          ? LI_EVENTS.GEOFENCE_EXIT
          : LI_EVENTS.GEOFENCE_DWELL;
    return async () => {
      // Automations (Part 5): ids and the event kind only, never coordinates or accuracy. Consent is re-checked by the
      // automation runtime when the event is processed and before every step.
      await this.outbox
        ?.recordEvent({
          eventId: deterministicUuid(`geofence:${dedupeKey}`),
          eventType: automationEvent,
          workspaceId,
          actorId: userId,
          resourceType: 'location_place',
          resourceId: place.id,
          occurredAt: p.recordedAt.toISOString(),
          data: { placeId: place.id, placeName: place.name, userId, visitId, kind: type },
        })
        .catch((err) => this.logger.warn(`Geofence automation event not recorded: ${err?.message}`));
      const wanted =
        (type === 'ENTRY' && place.notifyOnEntry) ||
        (type === 'EXIT' && place.notifyOnExit) ||
        (type === 'DWELL' && place.notifyOnDwell);
      if (!wanted || !this.notifications) return;
      const recipients = await this.recipientsFor(workspaceId, userId);
      if (!recipients.length) return;
      const user = await this.prisma.user.findUnique({ where: { id: userId }, select: { displayName: true } });
      const eventKey =
        type === 'ENTRY' ? LI_EVENTS.GEOFENCE_ENTRY : type === 'EXIT' ? LI_EVENTS.GEOFENCE_EXIT : LI_EVENTS.GEOFENCE_DWELL;
      await this.notifications
        .dispatch({
          eventKey,
          occurrenceKey: dedupeKey,
          workspaceId,
          actorId: userId,
          resourceType: 'LOCATION_PLACE',
          resourceId: place.id,
          recipientUserIds: recipients,
          suppressSelf: true,
          variables: {
            user_name: user?.displayName || 'A team member',
            place_name: place.name,
            event_time: p.recordedAt.toISOString(),
            dwell_minutes: place.dwellMinutes ?? null,
            action_url: `/location-intelligence/people/${userId}`,
          },
        })
        .catch((e) => this.logger.warn(`Geofence notification failed: ${e?.message}`));
    };
  }

  /**
   * Managers who may see this person's live location: their reporting manager and the heads/managers of
   * their departments, each re-checked against `location_intel.live_view` and its scope.
   */
  private async recipientsFor(workspaceId: string, subjectId: string): Promise<string[]> {
    const [employee, depts] = await Promise.all([
      this.prisma.employee.findFirst({
        where: { workspaceId, userId: subjectId, deletedAt: null },
        select: { reportingManagerId: true },
      }),
      this.prisma.departmentMember.findMany({
        where: { userId: subjectId, department: { workspaceId, deletedAt: null } },
        select: { department: { select: { managerId: true, members: { where: { departmentRole: { in: ['HEAD', 'MANAGER'] } }, select: { userId: true } } } } },
      }),
    ]);
    const candidates = new Set<string>();
    if (employee?.reportingManagerId) candidates.add(employee.reportingManagerId);
    for (const d of depts) {
      if (d.department.managerId) candidates.add(d.department.managerId);
      d.department.members.forEach((m) => candidates.add(m.userId));
    }
    candidates.delete(subjectId);
    const out: string[] = [];
    for (const id of candidates) {
      try {
        if (!(await this.access.can(id, workspaceId, PermissionKey.LOCATION_INTEL_LIVE_VIEW))) continue;
        const visible = await this.access.visibleUserIds(id, workspaceId, PermissionKey.LOCATION_INTEL_LIVE_VIEW);
        if (visible === null || visible.includes(subjectId)) out.push(id);
      } catch {
        // Not allowed: skip
      }
    }
    return out;
  }
}
