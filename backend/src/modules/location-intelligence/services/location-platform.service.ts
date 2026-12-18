import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../../core/database/prisma.service';
import { SecretBoxService } from '../../auth/services/secret-box.service';
import { PlatformActor, PlatformAuditService } from '../../saas/core/platform-audit.service';
import { LocationAccessService } from './location-access.service';
import { GEOCODING_PROVIDERS, LocationGeocodingService, SECRET_CONTEXT } from './location-geocoding.service';
import { LocationRetentionService } from './location-retention.service';
import { LocationGoogleService } from './location-google.service';
import { usageWeek } from './location-quota.service';

const intIn = (field: string, v: unknown, min: number, max: number): number => {
  const n = Number(v);
  if (!Number.isInteger(n) || n < min || n > max) {
    throw new BadRequestException({ code: 'INVALID_SETTING', field, message: `${field} must be a whole number from ${min} to ${max}.` });
  }
  return n;
};

const httpsUrl = (field: string, v: unknown, needsTileTokens = false): string => {
  const s = String(v ?? '').trim();
  let ok = false;
  try {
    const u = new URL(s.replace(/\{[xyzs]\}/g, '0'));
    ok = u.protocol === 'https:' || (u.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(u.hostname));
  } catch {
    ok = false;
  }
  if (!ok || s.length > 500) throw new BadRequestException({ code: 'INVALID_URL', field, message: `${field} must be an https URL.` });
  if (needsTileTokens && !['{z}', '{x}', '{y}'].every((t) => s.includes(t))) {
    throw new BadRequestException({ code: 'INVALID_URL', field, message: 'A tile URL must contain {z}, {x} and {y}.' });
  }
  return s;
};

/** Super Admin controls: availability, workspace access, providers and credentials, usage and health. */
@Injectable()
export class LocationPlatformService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: LocationAccessService,
    private readonly secrets: SecretBoxService,
    private readonly audit: PlatformAuditService,
    private readonly geocoding: LocationGeocodingService,
    private readonly retention: LocationRetentionService,
    private readonly google: LocationGoogleService,
  ) {}

  private view(row: any) {
    const { geocodingApiKeySealed, ...rest } = row;
    return { ...rest, hasGeocodingApiKey: !!geocodingApiKeySealed };
  }

  async getConfig() {
    const [row, googleStatus] = await Promise.all([this.access.platformConfig(), this.google.integrationStatus()]);
    return { ...this.view(row), google: { ...googleStatus, canSelectMap: (await this.google.canSelectGoogleMap()) === null } };
  }

  testGoogle(service: string) {
    return this.google.testService(String(service || '').toUpperCase());
  }

  async updateAvailability(actor: PlatformActor & { userId: string }, dto: Record<string, any>) {
    const current = await this.access.platformConfig();
    const data: Record<string, any> = {};
    if (dto.enabled !== undefined) data.enabled = !!dto.enabled;
    if (dto.workspaceMode !== undefined) {
      if (!['ALL', 'SELECTED'].includes(dto.workspaceMode)) throw new BadRequestException({ code: 'INVALID_SETTING', field: 'workspaceMode', message: 'Choose ALL or SELECTED.' });
      data.workspaceMode = dto.workspaceMode;
    }
    if (dto.maxRetentionDays !== undefined) data.maxRetentionDays = intIn('maxRetentionDays', dto.maxRetentionDays, 1, 3650);
    if (dto.minIntervalSeconds !== undefined) data.minIntervalSeconds = intIn('minIntervalSeconds', dto.minIntervalSeconds, 15, 3600);
    const updated = await this.prisma.locationPlatformConfig.update({ where: { id: 'global' }, data: { ...data, updatedById: actor.userId } });
    this.access.invalidatePlatformCache();
    await this.audit.log(actor, {
      action: 'location.platform.availability_updated',
      targetType: 'LOCATION_PLATFORM',
      targetId: 'global',
      previous: { enabled: current.enabled, workspaceMode: current.workspaceMode, maxRetentionDays: current.maxRetentionDays, minIntervalSeconds: current.minIntervalSeconds },
      updated: data,
    });
    return this.view(updated);
  }

  async updateProviders(actor: PlatformActor & { userId: string }, dto: Record<string, any>) {
    const current = await this.access.platformConfig();
    const data: Record<string, any> = {};
    if (dto.tileProvider !== undefined) {
      if (!['NONE', 'XYZ', 'GOOGLE_MAPS'].includes(dto.tileProvider)) throw new BadRequestException({ code: 'INVALID_SETTING', field: 'tileProvider', message: 'Choose NONE, XYZ or GOOGLE_MAPS.' });
      if (dto.tileProvider === 'GOOGLE_MAPS') {
        const blocked = await this.google.canSelectGoogleMap();
        if (blocked) throw new BadRequestException({ code: 'GOOGLE_MAPS_NOT_READY', field: 'tileProvider', message: blocked });
      }
      data.tileProvider = dto.tileProvider;
    }
    if (dto.tileUrlTemplate !== undefined) data.tileUrlTemplate = dto.tileUrlTemplate ? httpsUrl('tileUrlTemplate', dto.tileUrlTemplate, true) : null;
    if (dto.tileAttribution !== undefined) data.tileAttribution = dto.tileAttribution ? String(dto.tileAttribution).slice(0, 300) : null;
    if ((data.tileProvider ?? current.tileProvider) === 'XYZ' && !(data.tileUrlTemplate ?? current.tileUrlTemplate)) {
      throw new BadRequestException({ code: 'INVALID_SETTING', field: 'tileUrlTemplate', message: 'Enter the tile URL for the XYZ provider.' });
    }
    if ((data.tileProvider ?? current.tileProvider) === 'XYZ' && !(data.tileAttribution ?? current.tileAttribution)) {
      throw new BadRequestException({ code: 'INVALID_SETTING', field: 'tileAttribution', message: 'Map tiles need their attribution text (for example "© OpenStreetMap contributors").' });
    }
    if (dto.geocodingProvider !== undefined) {
      if (!(GEOCODING_PROVIDERS as readonly string[]).includes(dto.geocodingProvider)) {
        throw new BadRequestException({ code: 'INVALID_SETTING', field: 'geocodingProvider', message: `Choose ${GEOCODING_PROVIDERS.join(', ')}.` });
      }
      data.geocodingProvider = dto.geocodingProvider;
    }
    if (dto.geocodingBaseUrl !== undefined) data.geocodingBaseUrl = dto.geocodingBaseUrl ? httpsUrl('geocodingBaseUrl', dto.geocodingBaseUrl) : null;
    if ((data.geocodingProvider ?? current.geocodingProvider) === 'NOMINATIM' && !(data.geocodingBaseUrl ?? current.geocodingBaseUrl)) {
      throw new BadRequestException({ code: 'INVALID_SETTING', field: 'geocodingBaseUrl', message: 'Enter the Nominatim-compatible server URL.' });
    }
    if (dto.geocodingApiKey !== undefined) {
      const key = String(dto.geocodingApiKey ?? '').trim();
      data.geocodingApiKeySealed = key ? this.secrets.seal(key.slice(0, 500), SECRET_CONTEXT) : null;
    }
    if (dto.geocodingDailyLimit !== undefined) data.geocodingDailyLimit = intIn('geocodingDailyLimit', dto.geocodingDailyLimit, 0, 1_000_000);
    if (dto.googlePlacesDailyLimit !== undefined) data.googlePlacesDailyLimit = intIn('googlePlacesDailyLimit', dto.googlePlacesDailyLimit, 0, 1_000_000);
    if (dto.googleRoutesDailyLimit !== undefined) data.googleRoutesDailyLimit = intIn('googleRoutesDailyLimit', dto.googleRoutesDailyLimit, 0, 1_000_000);
    for (const field of ['googlePlacesWorkspaceWeeklyLimit', 'googleRoutesWorkspaceWeeklyLimit', 'geocodingWorkspaceWeeklyLimit']) {
      if (dto[field] !== undefined) data[field] = dto[field] === null ? null : intIn(field, dto[field], 0, 1_000_000);
    }
    if (dto.googleMapId !== undefined) {
      const id = String(dto.googleMapId ?? '').trim();
      if (id && !/^[A-Za-z0-9_-]{1,100}$/.test(id)) throw new BadRequestException({ code: 'INVALID_SETTING', field: 'googleMapId', message: 'A Map ID has only letters, digits, - and _.' });
      data.googleMapId = id || null;
    }
    const updated = await this.prisma.locationPlatformConfig.update({ where: { id: 'global' }, data: { ...data, updatedById: actor.userId } });
    this.access.invalidatePlatformCache();
    const { geocodingApiKeySealed: _omit, ...logged } = data;
    await this.audit.log(actor, {
      action: 'location.platform.providers_updated',
      targetType: 'LOCATION_PLATFORM',
      targetId: 'global',
      previous: { tileProvider: current.tileProvider, tileUrlTemplate: current.tileUrlTemplate, geocodingProvider: current.geocodingProvider, geocodingBaseUrl: current.geocodingBaseUrl, googleMapId: current.googleMapId },
      updated: { ...logged, geocodingApiKeyChanged: dto.geocodingApiKey !== undefined },
    });
    return this.view(updated);
  }

  testGeocoding() {
    return this.geocoding.test();
  }

  async listWorkspaces(q: { search?: string; take?: number }) {
    const platform = await this.access.platformConfig();
    const workspaces = await this.prisma.workspace.findMany({
      where: q.search ? { name: { contains: q.search, mode: 'insensitive' } } : {},
      select: { id: true, name: true, type: true, organizationId: true, locationIntelAccess: true, locationIntelConfig: { select: { enabled: true, updatedAt: true } } },
      orderBy: { name: 'asc' },
      take: Math.min(Math.max(Number(q.take) || 100, 1), 500),
    });
    const ids = workspaces.map((w) => w.id);
    const tracked = ids.length
      ? await this.prisma.locationTrackerState.groupBy({ by: ['workspaceId'], where: { workspaceId: { in: ids } }, _count: { _all: true } })
      : [];
    const trackedBy = new Map(tracked.map((t) => [t.workspaceId, t._count._all]));
    return {
      workspaceMode: platform.workspaceMode,
      workspaces: workspaces.map((w) => {
        const allowed = platform.workspaceMode === 'ALL' ? w.locationIntelAccess?.allowed !== false : w.locationIntelAccess?.allowed === true;
        return {
          id: w.id,
          name: w.name,
          type: w.type,
          allowed,
          explicitDecision: w.locationIntelAccess ? w.locationIntelAccess.allowed : null,
          note: w.locationIntelAccess?.note ?? null,
          enabledByWorkspace: !!w.locationIntelConfig?.enabled,
          peopleWithData: trackedBy.get(w.id) ?? 0,
        };
      }),
    };
  }

  async setWorkspaceAccess(actor: PlatformActor & { userId: string }, workspaceId: string, dto: { allowed?: boolean; note?: string }) {
    const ws = await this.prisma.workspace.findUnique({ where: { id: workspaceId }, select: { id: true } });
    if (!ws) throw new NotFoundException({ code: 'WORKSPACE_NOT_FOUND', message: 'Workspace not found.' });
    if (typeof dto.allowed !== 'boolean') throw new BadRequestException({ code: 'INVALID_SETTING', field: 'allowed', message: 'allowed must be true or false.' });
    const previous = await this.prisma.locationWorkspaceAccess.findUnique({ where: { workspaceId } });
    const note = dto.note ? String(dto.note).slice(0, 500) : null;
    const row = await this.prisma.locationWorkspaceAccess.upsert({
      where: { workspaceId },
      create: { workspaceId, allowed: dto.allowed, note, updatedById: actor.userId },
      update: { allowed: dto.allowed, note, updatedById: actor.userId },
    });
    await this.audit.log(actor, {
      action: dto.allowed ? 'location.platform.workspace_allowed' : 'location.platform.workspace_blocked',
      targetType: 'WORKSPACE',
      targetId: workspaceId,
      workspaceId,
      previous: previous ? { allowed: previous.allowed } : null,
      updated: { allowed: dto.allowed, note },
    });
    return row;
  }

  /** Usage, cost drivers and health for the platform dashboard. */
  async usage() {
    const now = Date.now();
    const day = new Date(now - 86_400_000);
    const weekCutoff = usageWeek(new Date(now - 30 * 86_400_000));
    const [platform, points24h, people24h, totalPoints, activeWorkspaces, openVisits, providerUsage, workspaceUsage, lastPoint, size] = await Promise.all([
      this.access.platformConfig(),
      this.prisma.locationPoint.count({ where: { receivedAt: { gte: day } } }),
      this.prisma.locationTrackerState.count({ where: { lastSyncAt: { gte: day } } }),
      this.prisma.$queryRaw<Array<{ n: bigint }>>`SELECT reltuples::bigint AS n FROM pg_class WHERE relname = 'location_points'`,
      this.prisma.locationWorkspaceConfig.count({ where: { enabled: true } }),
      this.prisma.locationPlaceVisit.count({ where: { status: 'OPEN' } }),
      this.prisma.locationProviderUsage.findMany({ where: { day: { gte: new Date(now - 30 * 86_400_000).toISOString().slice(0, 10) } }, orderBy: { day: 'desc' } }),
      this.prisma.locationWorkspaceProviderUsage.findMany({ where: { period: { gte: weekCutoff } }, orderBy: [{ period: 'desc' }, { calls: 'desc' }], take: 500 }),
      this.prisma.locationPoint.findFirst({ orderBy: { id: 'desc' }, select: { receivedAt: true } }),
      this.prisma.$queryRaw<Array<{ bytes: bigint }>>`SELECT COALESCE(pg_total_relation_size('location_points'), 0)::bigint AS bytes`,
    ]);
    return {
      enabled: platform.enabled,
      workspacesUsingModule: activeWorkspaces,
      readingsLast24h: points24h,
      peopleSyncedLast24h: people24h,
      readingsStoredEstimate: Math.max(0, Number(totalPoints[0]?.n ?? 0)),
      pointsTableBytes: Number(size[0]?.bytes ?? 0),
      openVisits,
      lastReadingReceivedAt: lastPoint?.receivedAt?.toISOString() ?? null,
      providerUsage: providerUsage.map((u) => ({ day: u.day, provider: u.provider, kind: u.kind, calls: u.calls, failures: u.failures })),
      workspaceUsage: workspaceUsage.map((u) => ({ workspaceId: u.workspaceId, period: u.period, provider: u.provider, kind: u.kind, calls: u.calls, failures: u.failures })),
      geocodingDailyLimit: platform.geocodingDailyLimit,
      limits: {
        googlePlacesDailyLimit: platform.googlePlacesDailyLimit,
        googlePlacesWorkspaceWeeklyLimit: platform.googlePlacesWorkspaceWeeklyLimit,
        googleRoutesDailyLimit: platform.googleRoutesDailyLimit,
        googleRoutesWorkspaceWeeklyLimit: platform.googleRoutesWorkspaceWeeklyLimit,
        geocodingDailyLimit: platform.geocodingDailyLimit,
        geocodingWorkspaceWeeklyLimit: platform.geocodingWorkspaceWeeklyLimit,
      },
      retention: this.retention.lastRun(),
    };
  }

  async runRetentionNow(actor: PlatformActor & { userId: string }) {
    const result = await this.retention.sweep();
    await this.audit.log(actor, { action: 'location.platform.retention_run', targetType: 'LOCATION_PLATFORM', targetId: 'global', updated: result });
    return result;
  }
}
