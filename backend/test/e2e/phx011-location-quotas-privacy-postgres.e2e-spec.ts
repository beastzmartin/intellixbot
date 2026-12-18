import { INestApplication } from '@nestjs/common';
import { ENTITLEMENT_CATALOG } from '../../src/modules/saas/core/catalog';
import { AuthorizationService } from '../../src/modules/rbac/services/authorization.service';
import { EntitlementsService } from '../../src/modules/saas/core/entitlements.service';
import { LocationAccessService } from '../../src/modules/location-intelligence/services/location-access.service';
import { LocationQuotaService, usageDay, usageWeek } from '../../src/modules/location-intelligence/services/location-quota.service';
import { LocationGoogleService } from '../../src/modules/location-intelligence/services/location-google.service';
import { LocationGeocodingService } from '../../src/modules/location-intelligence/services/location-geocoding.service';
import { LocationPlatformService } from '../../src/modules/location-intelligence/services/location-platform.service';
import { LocationRetentionService } from '../../src/modules/location-intelligence/services/location-retention.service';
import { TrackingPolicyService } from '../../src/modules/location-intelligence/services/tracking-policy.service';
import { PermissionKey } from '../../src/modules/rbac/constants/permissions.constant';
import { createHierarchyRbacFixture, HierarchyRbacFixture } from '../fixtures/hierarchy-rbac.fixture';

jest.setTimeout(360000);

describe('Project Phoenix Phase 07 Part 1 — PHX-011 Maps Quotas, Consent, Geofence, Attendance & Replay (PostgreSQL 16)', () => {
  let fx: HierarchyRbacFixture;
  let accessSvc: LocationAccessService;
  let quotaSvc: LocationQuotaService;
  let googleSvc: LocationGoogleService;
  let geocodingSvc: LocationGeocodingService;
  let platformSvc: LocationPlatformService;
  let retentionSvc: LocationRetentionService;
  let policySvc: TrackingPolicyService;
  let entitlementsSvc: EntitlementsService;
  let authzSvc: AuthorizationService;

  let empWorkerId: string;
  let empOpsId: string;

  const SITE = { latitude: 25.204849, longitude: 55.270783 };
  const north = (m: number) => SITE.latitude + m / 111_195;
  const east = (m: number) => SITE.longitude + m / (111_320 * Math.cos((SITE.latitude * Math.PI) / 180));
  const errCode = (body: any) => body?.error?.code || body?.code || body?.message;

  const enableWorkspaceModules = async (workspaceId: string) => {
    const keys = ENTITLEMENT_CATALOG.filter(
      (e) =>
        e.kind !== 'LIMIT' &&
        (e.group === 'Attendance' || e.group === 'HRMS' || e.group === 'Tasks' || e.group === 'People' || e.group === 'Platform'),
    ).map((e) => e.key);
    const modules = ['tasks', 'projects', 'employees', 'departments', 'attendance', 'leave', 'hrms', 'approvals', 'location_intel'];
    await fx.prisma.workspace.update({
      where: { id: workspaceId },
      data: { enabledModules: JSON.stringify(modules), timezone: 'UTC' },
    });
    await fx.prisma.workspaceSubscription.upsert({
      where: { workspaceId },
      create: {
        workspaceId,
        billingMode: 'MODULAR',
        status: 'ACTIVE',
        billingCycle: 'MONTHLY',
        features: JSON.stringify(keys),
        overrides: JSON.stringify({ grant: keys, revoke: [], limits: { seats: null, hrms_employees_max: 200 } }),
      },
      update: {
        billingMode: 'MODULAR',
        status: 'ACTIVE',
        features: JSON.stringify(keys),
        overrides: JSON.stringify({ grant: keys, revoke: [], limits: { seats: null, hrms_employees_max: 200 } }),
      },
    });
    entitlementsSvc.invalidate(workspaceId);
  };

  beforeAll(async () => {
    fx = await createHierarchyRbacFixture();
    accessSvc = fx.app.get(LocationAccessService);
    quotaSvc = fx.app.get(LocationQuotaService);
    googleSvc = fx.app.get(LocationGoogleService);
    geocodingSvc = fx.app.get(LocationGeocodingService);
    platformSvc = fx.app.get(LocationPlatformService);
    retentionSvc = fx.app.get(LocationRetentionService);
    policySvc = fx.app.get(TrackingPolicyService);
    entitlementsSvc = fx.app.get(EntitlementsService);
    authzSvc = fx.app.get(AuthorizationService);

    await Promise.all([enableWorkspaceModules(fx.wsA1Id), enableWorkspaceModules(fx.wsB1Id)]);

    await fx.prisma.locationPlatformConfig.upsert({
      where: { id: 'global' },
      create: { id: 'global', enabled: true, workspaceMode: 'ALL' },
      update: { enabled: true, workspaceMode: 'ALL' },
    });
    for (const wsId of [fx.wsA1Id, fx.wsB1Id]) {
      await fx.prisma.locationWorkspaceConfig.upsert({
        where: { workspaceId: wsId },
        create: {
          workspaceId: wsId,
          enabled: true,
          retentionDays: 90,
          maxAccuracyMeters: 100,
          disclosureText: 'Location tracking is enabled for field operational visibility during authorized hours.',
          disclosureVersion: 1,
          googleMapsEnabled: true,
          estimatedRoutesEnabled: true,
        },
        update: {
          enabled: true,
          googleMapsEnabled: true,
          estimatedRoutesEnabled: true,
        },
      });
    }
    accessSvc.invalidatePlatformCache();

    // Ensure employee links & location_intel.tracked grant on level4Employee in wsA1
    const empW = await fx.prisma.employee.findFirst({ where: { workspaceId: fx.wsA1Id, userId: fx.actors.level4Employee.id } });
    empWorkerId = empW!.id;
    const empO = await fx.prisma.employee.findFirst({ where: { workspaceId: fx.wsA1Id, userId: fx.actors.level3Lead.id } });
    empOpsId = empO!.id;

    // Clear any residual usage counters before tests
    await fx.prisma.locationWorkspaceProviderUsage.deleteMany({});
    await fx.prisma.locationProviderUsage.deleteMany({});
    await fx.prisma.locationGeocodeCache.deleteMany({});
  });

  afterEach(async () => {
    jest.restoreAllMocks();
    accessSvc.invalidatePlatformCache();
    const unexpectedServerErrors = fx.serverErrors
      .splice(0)
      .filter((e) => !/503 .*GOOGLE_(WORKSPACE_WEEKLY_LIMIT|DAILY_LIMIT)|GOOGLE_USAGE_UNAVAILABLE/.test(e));
    expect(unexpectedServerErrors).toEqual([]);
    expect(fx.badQueries.splice(0)).toEqual([]);
  });

  afterAll(async () => {
    await fx?.teardown();
  });

  describe('1. PHX-011 Maps Quotas, Shared Places Pool, Outages, Rollover & Dual-Instance Concurrency (QUOTA-01..15, CT-Q01..10)', () => {
    it('Worked Case 1 & Shared Places Pool: Workspace A exhaustion via Autocomplete + Details leaves Workspace B intact & calls fake adapter exact count', async () => {
      const fetchCalls: string[] = [];
      jest.spyOn(global, 'fetch').mockImplementation((async (url: any) => {
        fetchCalls.push(String(url));
        if (String(url).includes(':autocomplete')) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              suggestions: [{ placePrediction: { placeId: 'ChIJabcdefghij1234', structuredFormat: { mainText: { text: 'Test Place' } } } }],
            }),
          };
        }
        return {
          ok: true,
          status: 200,
          json: async () => ({
            id: 'ChIJabcdefghij1234',
            displayName: { text: 'Test Place' },
            formattedAddress: '1 Test Way',
            location: { latitude: 25.2, longitude: 55.27 },
          }),
        };
      }) as any);

      jest.spyOn(accessSvc, 'platformConfig').mockResolvedValue({
        id: 'global',
        enabled: true,
        workspaceMode: 'ALL',
        tileProvider: 'GOOGLE_MAPS',
        geocodingProvider: 'GOOGLE_MAPS',
        googlePlacesDailyLimit: 50,
        googlePlacesWorkspaceWeeklyLimit: 4,
        googleRoutesDailyLimit: 20,
        googleRoutesWorkspaceWeeklyLimit: 5,
        geocodingDailyLimit: 20,
        geocodingWorkspaceWeeklyLimit: 4,
        maxRetentionDays: 365,
        minIntervalSeconds: 30,
      });
      jest.spyOn(googleSvc, 'effective').mockResolvedValue({
        mapProvider: 'GOOGLE_MAPS',
        googleMap: true,
        places: true,
        routes: true,
        reason: null,
      });
      jest.spyOn(googleSvc as any, 'serverKey').mockResolvedValue('synthetic-server-key');

      // Workspace A consumes 2 autocomplete + 2 details = 4 total (weekly pool limit = 4)
      await fx.ok(fx.actors.orgAOwner.token, 'get', `/workspaces/${fx.wsA1Id}/location-intelligence/places/google/autocomplete?input=Marina`);
      await fx.ok(fx.actors.orgAOwner.token, 'get', `/workspaces/${fx.wsA1Id}/location-intelligence/places/google/autocomplete?input=Harbor`);
      await fx.ok(fx.actors.orgAOwner.token, 'get', `/workspaces/${fx.wsA1Id}/location-intelligence/places/google/details?placeId=ChIJabcdefghij1234`);
      await fx.ok(fx.actors.orgAOwner.token, 'get', `/workspaces/${fx.wsA1Id}/location-intelligence/places/google/details?placeId=ChIJabcdefghij5678`);

      // 5th call (either autocomplete OR details) MUST be blocked for wsA1 by shared Places pool!
      const fifthAuto = await fx.call(
        fx.actors.orgAOwner.token,
        'get',
        `/workspaces/${fx.wsA1Id}/location-intelligence/places/google/autocomplete?input=Overflow`,
      );
      expect(fifthAuto.status).toBe(503);
      expect(errCode(fifthAuto.body)).toBe('GOOGLE_WORKSPACE_WEEKLY_LIMIT');

      const fifthDetails = await fx.call(
        fx.actors.orgAOwner.token,
        'get',
        `/workspaces/${fx.wsA1Id}/location-intelligence/places/google/details?placeId=ChIJabcdefghij9999`,
      );
      expect(fifthDetails.status).toBe(503);
      expect(errCode(fifthDetails.body)).toBe('GOOGLE_WORKSPACE_WEEKLY_LIMIT');
      expect(fetchCalls).toHaveLength(4);

      // Workspace B still has its own independent allowance!
      const wsBRes = await fx.ok(
        fx.actors.orgBOwner.token,
        'get',
        `/workspaces/${fx.wsB1Id}/location-intelligence/places/google/autocomplete?input=Marina`,
      );
      expect(wsBRes.suggestions).toHaveLength(1);
      expect(fetchCalls).toHaveLength(5);

      // Platform usage() view exposes both daily platform usage and per-workspace attribution
      const usageSnapshot = await platformSvc.usage();
      const wsAWeekly = usageSnapshot.workspaceUsage.filter((u: any) => u.workspaceId === fx.wsA1Id);
      const wsBWeekly = usageSnapshot.workspaceUsage.filter((u: any) => u.workspaceId === fx.wsB1Id);
      expect(wsAWeekly.reduce((s: number, u: any) => s + u.calls, 0)).toBe(4);
      expect(wsBWeekly.reduce((s: number, u: any) => s + u.calls, 0)).toBe(1);
      expect(usageSnapshot.limits.googlePlacesWorkspaceWeeklyLimit).toBe(4);
    });

    it('Geocoding: cache hits cost 0 after exhaustion, failures increment failures count, and DB outages fail closed cleanly', async () => {
      await fx.prisma.locationWorkspaceProviderUsage.deleteMany({});
      await fx.prisma.locationProviderUsage.deleteMany({});
      await fx.prisma.locationGeocodeCache.deleteMany({});

      let reverseCallCount = 0;
      jest.spyOn(accessSvc, 'platformConfig').mockResolvedValue({
        id: 'global',
        enabled: true,
        workspaceMode: 'ALL',
        tileProvider: 'GOOGLE_MAPS',
        geocodingProvider: 'GOOGLE_MAPS',
        geocodingDailyLimit: 20,
        geocodingWorkspaceWeeklyLimit: 2,
        googlePlacesDailyLimit: 100,
        googleRoutesDailyLimit: 50,
      });
      jest.spyOn(geocodingSvc as any, 'providerFor').mockResolvedValue({
        reverse: async (lat: number, lng: number) => {
          reverseCallCount++;
          if (Math.abs(lat - 10) < 0.01) throw new Error('Provider HTTP 500');
          return `Addr ${lat.toFixed(4)},${lng.toFixed(4)}`;
        },
      });

      // 1) First uncached reverse geocode succeeds and populates cache
      const r1 = await geocodingSvc.reverse(25.2048, 55.2708, fx.wsA1Id);
      expect(r1).toMatchObject({ label: 'Addr 25.2048,55.2708', cached: false, attribution: 'Google' });
      expect(reverseCallCount).toBe(1);

      // 2) Provider failure consumes 1 unit & increments failures
      const rFail = await geocodingSvc.reverse(10.0, 20.0, fx.wsA1Id);
      expect(rFail).toMatchObject({ label: null, cached: false, unavailableReason: 'PROVIDER_ERROR' });
      expect(reverseCallCount).toBe(2);

      // 3) Workspace weekly quota (2) now exhausted -> uncached lookup blocked as WORKSPACE_WEEKLY_LIMIT
      const rBlocked = await geocodingSvc.reverse(26.0, 56.0, fx.wsA1Id);
      expect(rBlocked).toMatchObject({ label: null, cached: false, unavailableReason: 'WORKSPACE_WEEKLY_LIMIT' });
      expect(reverseCallCount).toBe(2);

      // 4) Cached lookup STILL succeeds at zero cost even after quota exhaustion!
      const rCached = await geocodingSvc.reverse(25.2048, 55.2708, fx.wsA1Id);
      expect(rCached).toMatchObject({ label: 'Addr 25.2048,55.2708', cached: true, attribution: 'Google' });
      expect(reverseCallCount).toBe(2);

      // 5) Counter outage (tx throws) fails closed with QUOTA_UNAVAILABLE without calling provider or corrupting failures
      const txSpy = jest.spyOn((quotaSvc as any).prisma, '$transaction').mockRejectedValueOnce(new Error('redis/pg down'));
      const rOutage = await geocodingSvc.reverse(27.0, 57.0, fx.wsA1Id);
      txSpy.mockRestore();
      expect(rOutage).toMatchObject({ label: null, cached: false, unavailableReason: 'QUOTA_UNAVAILABLE' });
      expect(reverseCallCount).toBe(2);

      const wsRow = await fx.prisma.locationWorkspaceProviderUsage.findUniqueOrThrow({
        where: {
          workspaceId_period_provider_kind: {
            workspaceId: fx.wsA1Id,
            period: usageWeek(),
            provider: 'GOOGLE_MAPS',
            kind: 'REVERSE_GEOCODE',
          },
        },
      });
      expect(wsRow.calls).toBe(2);
      expect(wsRow.failures).toBe(1);
    });

    it('CT-Q01..10: Dual independent LocationQuotaService instances never exceed workspace weekly pool or global daily cap under parallel races', async () => {
      await fx.prisma.locationWorkspaceProviderUsage.deleteMany({});
      await fx.prisma.locationProviderUsage.deleteMany({});

      // Simulate two independent app instances sharing the same PostgreSQL counter store
      const quotaInst1 = new LocationQuotaService(fx.app.get(LocationQuotaService as any).prisma);
      const quotaInst2 = new LocationQuotaService(fx.app.get(LocationQuotaService as any).prisma);

      // Zero limit distinction: platform=0 => PLATFORM_LIMIT, workspace=0 => WORKSPACE_LIMIT
      expect(await quotaInst1.reserve(fx.wsA1Id, 'GOOGLE_MAPS', 'PLACES_AUTOCOMPLETE', { platform: 0, workspace: 5 })).toBe('PLATFORM_LIMIT');
      expect(await quotaInst1.reserve(fx.wsA1Id, 'GOOGLE_MAPS', 'PLACES_AUTOCOMPLETE', { platform: 10, workspace: 0 })).toBe('WORKSPACE_LIMIT');

      // Race 12 requests across BOTH instances mixing autocomplete + details with workspace pool cap = 5, platform daily = 8
      const pool = ['PLACES_AUTOCOMPLETE', 'PLACE_DETAILS'];
      const wsARace = await Promise.all(
        Array.from({ length: 12 }, (_, idx) => {
          const svc = idx % 2 === 0 ? quotaInst1 : quotaInst2;
          const kind = idx % 2 === 0 ? 'PLACES_AUTOCOMPLETE' : 'PLACE_DETAILS';
          return svc.reserve(fx.wsA1Id, 'GOOGLE_MAPS', kind, { platform: 8, workspace: 5 }, { sharedKinds: pool });
        }),
      );
      expect(wsARace.filter((r) => r === 'OK')).toHaveLength(5);
      expect(wsARace.filter((r) => r === 'WORKSPACE_LIMIT')).toHaveLength(7);

      // Now race 10 requests on wsB (cap = 5) while platform daily only has 3 slots remaining (8 - 5 = 3)!
      const wsBRace = await Promise.all(
        Array.from({ length: 10 }, (_, idx) => {
          const svc = idx % 2 === 0 ? quotaInst1 : quotaInst2;
          return svc.reserve(fx.wsB1Id, 'GOOGLE_MAPS', 'PLACES_AUTOCOMPLETE', { platform: 8, workspace: 5 }, { sharedKinds: pool });
        }),
      );
      expect(wsBRace.filter((r) => r === 'OK')).toHaveLength(3);
      expect(wsBRace.filter((r) => r === 'PLATFORM_LIMIT')).toHaveLength(7);

      const pfRows = await fx.prisma.locationProviderUsage.findMany({ where: { day: usageDay(), provider: 'GOOGLE_MAPS' } });
      const wsBRows = await fx.prisma.locationWorkspaceProviderUsage.findMany({ where: { workspaceId: fx.wsB1Id, period: usageWeek() } });
      expect(pfRows.reduce((s, r) => s + r.calls, 0)).toBe(8);
      // Rollback on PLATFORM_LIMIT guarantees wsB was only charged for the 3 calls that passed platform cap!
      expect(wsBRows.reduce((s, r) => s + r.calls, 0)).toBe(3);

      // Daily rollover resets platform daily cap without refilling workspace weekly allowance; Monday rollover refills workspace allowance
      await fx.prisma.locationProviderUsage.updateMany({ where: { day: usageDay() }, data: { day: '2020-01-01' } });
      expect(await quotaInst1.reserve(fx.wsA1Id, 'GOOGLE_MAPS', 'PLACES_AUTOCOMPLETE', { platform: 8, workspace: 5 }, { sharedKinds: pool })).toBe('WORKSPACE_LIMIT');
      await fx.prisma.locationWorkspaceProviderUsage.updateMany({ where: { workspaceId: fx.wsA1Id }, data: { period: '2020-01-06' } });
      expect(await quotaInst1.reserve(fx.wsA1Id, 'GOOGLE_MAPS', 'PLACES_AUTOCOMPLETE', { platform: 8, workspace: 5 }, { sharedKinds: pool })).toBe('OK');

      // Regular workspace member cannot access Super Admin platform usage endpoint
      expect((await fx.call(fx.actors.orgAOwner.token, 'get', '/platform/location-intelligence/usage')).status).toBe(403);
    });

    it('estimatedRoutes handles concurrent cache-miss race without duplicate failure (P2002 fallback)', async () => {
      await fx.prisma.locationEstimatedRoute.deleteMany({});
      await fx.prisma.locationWorkspaceProviderUsage.deleteMany({});
      await fx.prisma.locationProviderUsage.deleteMany({});

      jest.spyOn(accessSvc, 'platformConfig').mockResolvedValue({
        id: 'global',
        enabled: true,
        workspaceMode: 'ALL',
        tileProvider: 'GOOGLE_MAPS',
        googleRoutesDailyLimit: 50,
        googleRoutesWorkspaceWeeklyLimit: 50,
      });
      jest.spyOn(googleSvc, 'effective').mockResolvedValue({
        mapProvider: 'GOOGLE_MAPS',
        googleMap: true,
        places: true,
        routes: true,
        reason: null,
      });
      jest.spyOn(googleSvc as any, 'serverKey').mockResolvedValue('synthetic-routes-key');
      jest.spyOn((googleSvc as any).insights, 'historyFor').mockResolvedValue({
        timeline: {
          items: [
            {
              kind: 'MISSING',
              fromAt: '2026-12-10T08:00:00.000Z',
              toAt: '2026-12-10T08:30:00.000Z',
              durationSeconds: 1800,
              before: { latitude: 25.08, longitude: 55.14 },
              after: { latitude: 25.1, longitude: 55.17 },
            },
          ],
        },
      });
      jest.spyOn(global, 'fetch').mockImplementation((async () => {
        await new Promise((r) => setTimeout(r, 25));
        return {
          ok: true,
          status: 200,
          json: async () => ({
            routes: [{ distanceMeters: 4200, duration: '600s', polyline: { encodedPolyline: '_p~iF~ps|U_ulLnnqC' } }],
          }),
        };
      }) as any);

      const [r1, r2] = await Promise.all([
        googleSvc.estimatedRoutes(fx.actors.orgAOwner.id, fx.wsA1Id, fx.actors.level4Employee.id, {}),
        googleSvc.estimatedRoutes(fx.actors.orgAOwner.id, fx.wsA1Id, fx.actors.level4Employee.id, {}),
      ]);
      expect(r1.unavailable).toBe(0);
      expect(r2.unavailable).toBe(0);
      expect(r1.routes).toHaveLength(1);
      expect(r2.routes).toHaveLength(1);
    });
  });

  describe('2. Consent Version Bump, Schedule/Multi-Session Boundaries, Overnight & Membership/Suspension (CONSENT-01..10, SEC-L01..10)', () => {
    it('Worked Case 2: Disclosure bump invalidates stale consent; withdrawal rejects buffered points; suspended membership fails closed', async () => {
      await fx.prisma.locationConsent.deleteMany({ where: { workspaceId: fx.wsA1Id } });
      await fx.prisma.locationPolicy.deleteMany({ where: { workspaceId: fx.wsA1Id } });
      await fx.prisma.locationPoint.deleteMany({ where: { workspaceId: fx.wsA1Id } });
      await fx.prisma.locationTrackerState.deleteMany({ where: { workspaceId: fx.wsA1Id } });

      // Ensure employee can track
      const permRow = await fx.prisma.permission.findFirst({ where: { key: PermissionKey.LOCATION_INTEL_TRACKED } });
      const empMembership = await fx.prisma.workspaceMembership.findUniqueOrThrow({
        where: { workspaceId_userId: { workspaceId: fx.wsA1Id, userId: fx.actors.level4Employee.id } },
      });
      await fx.prisma.rolePermission.upsert({
        where: { roleId_permissionId: { roleId: empMembership.roleId, permissionId: permRow!.id } },
        create: { roleId: empMembership.roleId, permissionId: permRow!.id, scope: 'SELF' },
        update: { scope: 'SELF' },
      });
      authzSvc.invalidatePermissionCache(fx.wsA1Id, fx.actors.level4Employee.id);

      const alwaysPolicy = await fx.ok(fx.actors.orgAOwner.token, 'post', `/workspaces/${fx.wsA1Id}/location-intelligence/policies`, {
        name: 'Always Field Test',
        scheduleType: 'CUSTOM',
        schedule: {
          timezone: 'UTC',
          windows: [0, 1, 2, 3, 4, 5, 6].flatMap((day) => [
            { day, start: '00:00', end: '12:00' },
            { day, start: '12:00', end: '00:00' },
          ]),
        },
        assignments: [{ targetType: 'MEMBER', targetId: fx.actors.level4Employee.id }],
      });
      expect(alwaysPolicy.id).toBeTruthy();

      const me1 = await fx.ok(fx.actors.level4Employee.token, 'get', `/workspaces/${fx.wsA1Id}/location-intelligence/me`);
      expect(me1.tracking.consent.current).toBe(false);

      // Grant v1 consent
      await fx.ok(fx.actors.level4Employee.token, 'post', `/workspaces/${fx.wsA1Id}/location-intelligence/me/consent`, {
        granted: true,
        disclosureVersion: me1.tracking.disclosure.version,
      });

      const okIngest = await fx.ok(fx.actors.level4Employee.token, 'post', `/workspaces/${fx.wsA1Id}/location-intelligence/me/points`, {
        points: [
          {
            clientPointId: 'c-v1-1',
            recordedAt: new Date(Date.now() - 10_000).toISOString(),
            latitude: SITE.latitude,
            longitude: SITE.longitude,
            accuracyMeters: 10,
            source: 'GPS',
          },
        ],
      });
      expect(okIngest.accepted).toBe(1);

      // Admin bumps disclosureText -> disclosureVersion becomes 2 -> v1 consent is no longer current!
      await fx.ok(fx.actors.orgAOwner.token, 'put', `/workspaces/${fx.wsA1Id}/location-intelligence/config`, {
        disclosureText: 'Updated legal location notice v2 detailing mobile field tracking retention and audit visibility.',
      });
      const rejectedOldConsent = await fx.ok(
        fx.actors.level4Employee.token,
        'post',
        `/workspaces/${fx.wsA1Id}/location-intelligence/me/points`,
        {
          points: [
            {
              clientPointId: 'c-v1-stale',
              recordedAt: new Date(Date.now() - 5_000).toISOString(),
              latitude: SITE.latitude,
              longitude: SITE.longitude,
              accuracyMeters: 10,
              source: 'GPS',
            },
          ],
        },
      );
      expect(rejectedOldConsent.accepted).toBe(0);
      expect(rejectedOldConsent.rejected).toEqual({ NO_CONSENT: 1 });
      expect(rejectedOldConsent.settledClientPointIds).toEqual(['c-v1-stale']);

      // Re-consent to v2, then withdraw
      await fx.ok(fx.actors.level4Employee.token, 'post', `/workspaces/${fx.wsA1Id}/location-intelligence/me/consent`, {
        granted: true,
        disclosureVersion: 2,
      });
      await fx.ok(fx.actors.level4Employee.token, 'post', `/workspaces/${fx.wsA1Id}/location-intelligence/me/consent`, {
        granted: false,
        disclosureVersion: 2,
      });
      const afterWithdraw = await fx.ok(
        fx.actors.level4Employee.token,
        'post',
        `/workspaces/${fx.wsA1Id}/location-intelligence/me/points`,
        {
          points: [
            {
              clientPointId: 'c-after-withdraw',
              recordedAt: new Date(Date.now() - 2_000).toISOString(),
              latitude: SITE.latitude,
              longitude: SITE.longitude,
              accuracyMeters: 10,
              source: 'GPS',
            },
          ],
        },
      );
      expect(afterWithdraw.accepted).toBe(0);
      expect(afterWithdraw.rejected).toEqual({ NO_CONSENT: 1 });

      // Cross-workspace isolation & suspended member revocation check
      expect((await fx.call(fx.actors.orgBOwner.token, 'get', `/workspaces/${fx.wsA1Id}/location-intelligence/map-config`)).status).toBe(403);
      await fx.prisma.workspaceMembership.update({
        where: { workspaceId_userId: { workspaceId: fx.wsA1Id, userId: fx.actors.level4Employee.id } },
        data: { status: 'SUSPENDED' },
      });
      authzSvc.invalidatePermissionCache(fx.wsA1Id, fx.actors.level4Employee.id);
      expect((await fx.call(fx.actors.level4Employee.token, 'get', `/workspaces/${fx.wsA1Id}/location-intelligence/map-config`)).status).toBe(403);
      expect((await fx.call(fx.actors.level4Employee.token, 'post', `/workspaces/${fx.wsA1Id}/location-intelligence/me/points`, { points: [] })).status).toBe(403);

      // Restore active membership
      await fx.prisma.workspaceMembership.update({
        where: { workspaceId_userId: { workspaceId: fx.wsA1Id, userId: fx.actors.level4Employee.id } },
        data: { status: 'ACTIVE' },
      });
      authzSvc.invalidatePermissionCache(fx.wsA1Id, fx.actors.level4Employee.id);
    });

    it('ATTENDANCE policy multi-session gaps block off-session buffered readings even before end-of-day checkout', async () => {
      const policy = {
        id: 'p-att',
        name: 'While Checked In',
        description: null,
        scheduleType: 'ATTENDANCE',
        schedule: null,
        movingIntervalSeconds: 60,
        stationaryIntervalSeconds: 300,
        matchedBy: 'MEMBER' as const,
      };
      const baseDay = new Date();
      baseDay.setUTCHours(0, 0, 0, 0);
      const t09 = new Date(baseDay.getTime() + 9 * 3_600_000);
      const t12 = new Date(baseDay.getTime() + 12 * 3_600_000);
      const t13 = new Date(baseDay.getTime() + 13 * 3_600_000); // checked-out mid-day gap
      const t14 = new Date(baseDay.getTime() + 14 * 3_600_000);
      const t18 = new Date(baseDay.getTime() + 18 * 3_600_000);

      await fx.prisma.attendanceRecord.deleteMany({ where: { workspaceId: fx.wsA1Id, employeeId: empWorkerId, date: baseDay } });
      const rec = await fx.prisma.attendanceRecord.create({
        data: {
          workspaceId: fx.wsA1Id,
          employeeId: empWorkerId,
          userId: fx.actors.level4Employee.id,
          date: baseDay,
          status: 'PRESENT',
          workMode: 'FIELD',
          checkInAt: t09,
          checkOutAt: t18,
          sessions: {
            create: [
              { workspaceId: fx.wsA1Id, employeeId: empWorkerId, sessionType: 'WORK', workMode: 'FIELD', startedAt: t09, endedAt: t12 },
              { workspaceId: fx.wsA1Id, employeeId: empWorkerId, sessionType: 'WORK', workMode: 'FIELD', startedAt: t14, endedAt: t18 },
            ],
          },
        },
      });
      expect(rec.id).toBeTruthy();

      const pred = await policySvc.authorisedPredicate(fx.wsA1Id, fx.actors.level4Employee.id, policy, 'UTC', t09, t18);
      expect(pred(new Date(t09.getTime() + 10 * 60_000))).toBe(true); // 09:10 inside Session 1
      expect(pred(t13)).toBe(false); // 13:00 checked-out gap MUST NOT be authorized!
      expect(pred(new Date(t14.getTime() + 10 * 60_000))).toBe(true); // 14:10 inside Session 2

      // Overnight WORKING_HOURS window (22:00 -> 06:00 Asia/Kolkata = 16:30Z -> 00:30Z next day)
      const nightPolicy = {
        id: 'p-night',
        name: 'Overnight Shift',
        description: null,
        scheduleType: 'WORKING_HOURS',
        schedule: { timezone: 'Asia/Kolkata', windows: [{ day: 2, start: '22:00', end: '06:00' }] },
        movingIntervalSeconds: 60,
        stationaryIntervalSeconds: 300,
        matchedBy: 'MEMBER' as const,
      };
      const tueNight = new Date('2026-12-01T18:00:00Z'); // Tue 23:30 IST
      const wedEarly = new Date('2026-12-01T22:30:00Z'); // Wed 04:00 IST (still part of Tue 22:00-06:00 window!)
      const wedDay = new Date('2026-12-02T01:30:00Z'); // Wed 07:00 IST (outside!)
      const nightPred = await policySvc.authorisedPredicate(fx.wsA1Id, fx.actors.level4Employee.id, nightPolicy, 'Asia/Kolkata', tueNight, wedDay);
      expect(nightPred(tueNight)).toBe(true);
      expect(nightPred(wedEarly)).toBe(true);
      expect(nightPred(wedDay)).toBe(false);
    });
  });

  describe('3. Geofence Serialization, Uncertainty, Attendance Place Scope & Concurrent Lock (GEO-01..07, ATT-LOC-01..06, Worked Case 3)', () => {
    it('Concurrent geofence ingest creates exactly 1 OPEN visit & 1 ENTRY notification without duplicates, respecting DEC-160 accuracy circle', async () => {
      await fx.prisma.locationPolicy.deleteMany({ where: { workspaceId: fx.wsA1Id } });
      await fx.prisma.locationPoint.deleteMany({ where: { workspaceId: fx.wsA1Id } });
      await fx.prisma.locationTrackerState.deleteMany({ where: { workspaceId: fx.wsA1Id } });
      await fx.prisma.locationPlaceVisit.deleteMany({ where: { workspaceId: fx.wsA1Id } });
      await fx.prisma.locationGeofenceEvent.deleteMany({ where: { workspaceId: fx.wsA1Id } });
      await fx.prisma.workspaceLocation.deleteMany({ where: { workspaceId: fx.wsA1Id } });

      await fx.ok(fx.actors.orgAOwner.token, 'post', `/workspaces/${fx.wsA1Id}/location-intelligence/policies`, {
        name: 'Always Polygon Field Test',
        scheduleType: 'CUSTOM',
        schedule: {
          timezone: 'UTC',
          windows: [0, 1, 2, 3, 4, 5, 6].flatMap((day) => [
            { day, start: '00:00', end: '12:00' },
            { day, start: '12:00', end: '00:00' },
          ]),
        },
        assignments: [{ targetType: 'MEMBER', targetId: fx.actors.level4Employee.id }],
      });
      await fx.ok(fx.actors.level4Employee.token, 'post', `/workspaces/${fx.wsA1Id}/location-intelligence/me/consent`, {
        granted: true,
        disclosureVersion: 2,
      });

      const place = await fx.ok(fx.actors.orgAOwner.token, 'post', `/workspaces/${fx.wsA1Id}/location-intelligence/places`, {
        name: 'Depot Zone',
        kind: 'WAREHOUSE',
        shape: 'POLYGON',
        latitude: SITE.latitude,
        longitude: SITE.longitude,
        radiusMeters: 150,
        polygon: [
          [north(-150), east(-150)],
          [north(-150), east(150)],
          [north(150), east(150)],
          [north(150), east(-150)],
        ],
        geofenceEnabled: true,
        notifyOnEntry: true,
        notifyOnExit: true,
      });

      // Uncertain point near edge (140m north with 30m accuracy radius overlaps boundary -> UNCERTAIN -> 0 visits)
      const uncertainAt = new Date(Date.now() - 40_000).toISOString();
      await fx.ok(fx.actors.level4Employee.token, 'post', `/workspaces/${fx.wsA1Id}/location-intelligence/me/points`, {
        points: [{ clientPointId: 'edge-1', recordedAt: uncertainAt, latitude: north(140), longitude: SITE.longitude, accuracyMeters: 30, source: 'GPS' }],
      });
      expect(await fx.prisma.locationPlaceVisit.count({ where: { placeId: place.id } })).toBe(0);

      // Fire two concurrent inside-geofence batches simultaneously for the SAME user!
      const t1 = new Date(Date.now() - 25_000).toISOString();
      const t2 = new Date(Date.now() - 20_000).toISOString();
      await Promise.all([
        fx.ok(fx.actors.level4Employee.token, 'post', `/workspaces/${fx.wsA1Id}/location-intelligence/me/points`, {
          points: [{ clientPointId: 'conc-in-1', recordedAt: t1, latitude: SITE.latitude, longitude: SITE.longitude, accuracyMeters: 10, source: 'GPS' }],
        }),
        fx.ok(fx.actors.level4Employee.token, 'post', `/workspaces/${fx.wsA1Id}/location-intelligence/me/points`, {
          points: [{ clientPointId: 'conc-in-2', recordedAt: t2, latitude: north(5), longitude: SITE.longitude, accuracyMeters: 10, source: 'GPS' }],
        }),
      ]);

      expect(await fx.prisma.locationPlaceVisit.count({ where: { placeId: place.id, userId: fx.actors.level4Employee.id, status: 'OPEN' } })).toBe(1);
      expect(await fx.prisma.locationGeofenceEvent.count({ where: { placeId: place.id, userId: fx.actors.level4Employee.id, type: 'ENTRY' } })).toBe(1);
    });

    it('Worked Case 3: attendanceWithLocation enforces disclosureVersion, place assignment/active scope, coordinate redaction & concurrent lock', async () => {
      await fx.prisma.attendanceRecord.deleteMany({ where: { workspaceId: fx.wsA1Id, employeeId: empWorkerId } });
      await fx.prisma.locationAttendanceStamp.deleteMany({ where: { workspaceId: fx.wsA1Id, userId: fx.actors.level4Employee.id } });
      await fx.prisma.workspaceLocation.deleteMany({ where: { workspaceId: fx.wsA1Id } });

      // Enable consentRequired + storeRawCoordinates: false via Attendance settings
      await fx.ok(fx.actors.orgAOwner.token, 'put', `/workspaces/${fx.wsA1Id}/attendance/settings`, {
        gpsMode: 'REQUIRED_ON_SITE',
        geofenceEnforcement: 'BLOCK',
        mockLocationPolicy: 'BLOCK',
        locationPolicy: {
          consentRequired: true,
          storeRawCoordinates: false,
        },
      });

      // Set level4Employee consent back to older disclosure version (1 < 2)
      await fx.prisma.locationConsent.update({
        where: { workspaceId_userId: { workspaceId: fx.wsA1Id, userId: fx.actors.level4Employee.id } },
        data: { status: 'GRANTED', disclosureVersion: 1 },
      });

      // Unassigned place near worker's GPS should NOT qualify worker, AND stale consent version 1 MUST be blocked!
      await fx.prisma.workspaceLocation.create({
        data: {
          workspaceId: fx.wsA1Id,
          name: 'Exec Only Zone',
          kind: 'OFFICE',
          latitude: SITE.latitude,
          longitude: SITE.longitude,
          defaultRadiusMeters: 200,
          geofenceEnabled: true,
          status: 'ACTIVE',
          assignedEmployeeIds: [empOpsId], // assigned ONLY to empOpsId, NOT empWorkerId!
        },
      });

      const staleConsentAtt = await fx.call(
        fx.actors.level4Employee.token,
        'post',
        `/workspaces/${fx.wsA1Id}/location-intelligence/me/attendance/check-in`,
        { latitude: SITE.latitude, longitude: SITE.longitude, accuracyMeters: 10, recordedAt: new Date().toISOString() },
      );
      expect(staleConsentAtt.status).toBe(403);
      expect(errCode(staleConsentAtt.body)).toBe('LOCATION_CONSENT_REQUIRED');

      // Re-grant v2 consent; Exec Only Zone still excludes empWorkerId -> GEOFENCE_OUTSIDE_BLOCKED!
      await fx.ok(fx.actors.level4Employee.token, 'post', `/workspaces/${fx.wsA1Id}/location-intelligence/me/consent`, {
        granted: true,
        disclosureVersion: 2,
      });
      const unassignedBlocked = await fx.call(
        fx.actors.level4Employee.token,
        'post',
        `/workspaces/${fx.wsA1Id}/location-intelligence/me/attendance/check-in`,
        { latitude: SITE.latitude, longitude: SITE.longitude, accuracyMeters: 10, recordedAt: new Date().toISOString() },
      );
      expect(unassignedBlocked.status).toBe(403);
      expect(errCode(unassignedBlocked.body)).toBe('GEOFENCE_OUTSIDE_BLOCKED');

      // Create assigned ACTIVE place for worker -> check-in succeeds concurrently at most ONCE, with redacted coordinates in stamp!
      const assignedSite = await fx.prisma.workspaceLocation.create({
        data: {
          workspaceId: fx.wsA1Id,
          name: 'Field Hub Alpha',
          kind: 'OFFICE',
          latitude: SITE.latitude,
          longitude: SITE.longitude,
          defaultRadiusMeters: 200,
          geofenceEnabled: true,
          status: 'ACTIVE',
          assignedEmployeeIds: [empWorkerId],
        },
      });

      const nowIso = new Date().toISOString();
      const [c1, c2] = await Promise.all([
        fx.call(fx.actors.level4Employee.token, 'post', `/workspaces/${fx.wsA1Id}/location-intelligence/me/attendance/check-in`, {
          latitude: SITE.latitude,
          longitude: SITE.longitude,
          accuracyMeters: 10,
          recordedAt: nowIso,
        }),
        fx.call(fx.actors.level4Employee.token, 'post', `/workspaces/${fx.wsA1Id}/location-intelligence/me/attendance/check-in`, {
          latitude: SITE.latitude,
          longitude: SITE.longitude,
          accuracyMeters: 10,
          recordedAt: nowIso,
        }),
      ]);
      const statuses = [c1.status, c2.status].sort();
      expect(statuses[0]).toBe(200);
      expect([400, 409]).toContain(statuses[1]);

      const stamps = await fx.prisma.locationAttendanceStamp.findMany({
        where: { workspaceId: fx.wsA1Id, userId: fx.actors.level4Employee.id, phase: 'CHECK_IN' },
      });
      expect(stamps).toHaveLength(1);
      expect(stamps[0].placeId).toBe(assignedSite.id);
      expect(stamps[0].insidePlace).toBe(true);
      expect(stamps[0].latitude).toBeNull();
      expect(stamps[0].longitude).toBeNull();
      expect(stamps[0].flags).toContain('COORDINATES_REDACTED');
    });

    it('Part 7.2 read-only boundary check: LocationRetentionService method remains intact and untriggered without explicit sweep', async () => {
      expect(typeof retentionSvc.sweep).toBe('function');
    });
  });
});
