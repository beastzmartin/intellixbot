import { ForbiddenException, ServiceUnavailableException } from '@nestjs/common';
import { decodePolyline, LocationGoogleService } from '../../src/modules/location-intelligence/services/location-google.service';

const SERVER_KEY = 'server-key-never-leaves';
const BROWSER_KEY = 'browser-key-referrer-restricted';

function build(opts: {
  tileProvider?: string;
  services?: string[];
  browserKey?: boolean;
  integrationEnabled?: boolean;
  wsGoogle?: boolean;
  wsRoutes?: boolean;
  usageCalls?: number;
  history?: any;
} = {}) {
  const platform = {
    tileProvider: opts.tileProvider ?? 'GOOGLE_MAPS',
    tileUrlTemplate: 'https://tiles.example/{z}/{x}/{y}.png',
    tileAttribution: '© Example',
    googleMapId: 'abc123',
    googlePlacesDailyLimit: 5,
    googleRoutesDailyLimit: 5,
  };
  const services = opts.services ?? ['MAPS_JS', 'PLACES', 'ROUTES', 'GEOCODING'];
  const googleMaps = {
    getStatus: jest.fn(async () => ({
      isEnabled: opts.integrationEnabled ?? true,
      isConfigured: true,
      enabledServices: services,
      hasServerKey: true,
      hasBrowserKey: opts.browserKey ?? true,
      hasAndroidKey: true,
      hasIosKey: true,
    })),
    getClientConfig: jest.fn(async () => ({ enabled: true, browserApiKey: BROWSER_KEY, enabledServices: services })),
    getServerCredentials: jest.fn(async () => ({ serverApiKey: SERVER_KEY, enabledServices: services })),
  };
  const access = {
    assertMember: jest.fn(async () => undefined),
    assertActive: jest.fn(async () => undefined),
    assertCanSee: jest.fn(async () => undefined),
    platformConfig: jest.fn(async () => platform),
    workspaceConfig: jest.fn(async () => ({ googleMapsEnabled: opts.wsGoogle ?? true, estimatedRoutesEnabled: opts.wsRoutes ?? true })),
  };
  const routes = new Map<string, any>();
  const prisma = {
    locationProviderUsage: {
      upsert: jest.fn(async () => ({})),
      findUnique: jest.fn(async () => (opts.usageCalls != null ? { calls: opts.usageCalls } : null)),
    },
    locationEstimatedRoute: {
      findUnique: jest.fn(async ({ where }: any) => routes.get(where.key) ?? null),
      create: jest.fn(async ({ data }: any) => {
        routes.set(data.key, data);
        return data;
      }),
    },
  };
  const insights = { historyFor: jest.fn(async () => opts.history) };
  // Counting itself is tested on PostgreSQL; here only that a refusal stops the call
  const quota = {
    reserve: jest.fn(async (_ws: string, _p: string, _k: string, limits: { platform: number }) =>
      (opts.usageCalls ?? 0) >= limits.platform ? 'PLATFORM_LIMIT' : 'OK',
    ),
    failed: jest.fn(async () => undefined),
    record: jest.fn(async () => undefined),
  };
  const svc = new LocationGoogleService(prisma as any, access as any, insights as any, quota as any, googleMaps as any);
  return { svc, prisma, googleMaps, insights };
}

const fetchMock = jest.fn();
beforeAll(() => {
  (global as any).fetch = fetchMock;
});
afterEach(() => fetchMock.mockReset());

describe('Location Intelligence — Google Maps', () => {
  it('decodes Google encoded polylines', () => {
    const pts = decodePolyline('_p~iF~ps|U_ulLnnqC_mqNvxq`@');
    expect(pts).toEqual([
      [38.5, -120.2],
      [40.7, -120.95],
      [43.252, -126.453],
    ]);
  });

  it('gives the browser key and Map ID only, never the server or mobile keys', async () => {
    const { svc } = build();
    const cfg = await svc.mapConfig('u', 'w');
    expect(cfg).toMatchObject({ provider: 'GOOGLE_MAPS', browserApiKey: BROWSER_KEY, mapId: 'abc123', places: true, estimatedRoutes: true });
    expect(cfg.fallback).toMatchObject({ provider: 'XYZ' });
    expect(JSON.stringify(cfg)).not.toContain(SERVER_KEY);
  });

  it('falls back when the workspace switched Google off or the integration is not ready', async () => {
    const off = await build({ wsGoogle: false }).svc.mapConfig('u', 'w');
    expect(off).toMatchObject({ provider: 'XYZ', browserApiKey: null, places: false, estimatedRoutes: false });
    expect(off.reason).toMatch(/turned off/);
    const noJs = await build({ services: ['GEOCODING'] }).svc.mapConfig('u', 'w');
    expect(noJs).toMatchObject({ provider: 'XYZ', browserApiKey: null });
    const noBrowserKey = await build({ browserKey: false }).svc.canSelectGoogleMap();
    expect(noBrowserKey).toMatch(/browser API key/);
  });

  it('never returns a key when Google is not the selected map', async () => {
    const cfg = await build({ tileProvider: 'XYZ' }).svc.mapConfig('u', 'w');
    expect(cfg).toMatchObject({ provider: 'XYZ', browserApiKey: null });
  });

  it('refuses Places unless Google is the map (Google Maps Platform terms)', async () => {
    await expect(build({ tileProvider: 'XYZ' }).svc.autocomplete('u', 'w', { input: 'Marina' })).rejects.toBeInstanceOf(ForbiddenException);
    await expect(build({ wsGoogle: false }).svc.autocomplete('u', 'w', { input: 'Marina' })).rejects.toBeInstanceOf(ForbiddenException);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('proxies Places with the server key and stops at the daily limit', async () => {
    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ suggestions: [{ placePrediction: { placeId: 'ChIJabcdefghij', structuredFormat: { mainText: { text: 'Marina Mall' }, secondaryText: { text: 'Dubai' } } } }] }),
    });
    const { svc } = build();
    const r = await svc.autocomplete('u', 'w', { input: 'Marina', sessionToken: 's1' });
    expect(r.suggestions).toEqual([{ placeId: 'ChIJabcdefghij', primary: 'Marina Mall', secondary: 'Dubai' }]);
    expect(fetchMock.mock.calls[0][1].headers['X-Goog-Api-Key']).toBe(SERVER_KEY);
    await expect(build({ usageCalls: 5 }).svc.autocomplete('u', 'w', { input: 'Marina' })).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it('estimates routes only across gaps, labelled, cached and outside every total', async () => {
    const history = {
      timeline: {
        items: [
          { kind: 'JOURNEY', distanceMeters: 1000 },
          { kind: 'MISSING', fromAt: '2026-12-05T08:00:00.000Z', toAt: '2026-12-05T08:40:00.000Z', durationSeconds: 2400, before: { latitude: 25.08, longitude: 55.14 }, after: { latitude: 25.1, longitude: 55.17 } },
        ],
        totals: { distanceMeters: 1000, missingSeconds: 2400 },
      },
    };
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({ routes: [{ distanceMeters: 4200, duration: '600s', polyline: { encodedPolyline: '_p~iF~ps|U_ulLnnqC' } }] }) });
    const { svc, insights } = build({ history });
    const r = await svc.estimatedRoutes('m', 'w', 'e', {});
    expect(r.routes).toHaveLength(1);
    expect(r.routes[0]).toMatchObject({ label: 'Estimated route, not recorded', distanceMeters: 4200, durationSeconds: 600 });
    // History object is untouched: totals still count only recorded readings
    const h = await insights.historyFor.mock.results[0].value;
    expect(h.timeline.totals.distanceMeters).toBe(1000);
    // Second call is served from the cache
    await svc.estimatedRoutes('m', 'w', 'e', {});
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('refuses estimated routes when the workspace setting is off', async () => {
    await expect(build({ wsRoutes: false }).svc.estimatedRoutes('m', 'w', 'e', {})).rejects.toBeInstanceOf(ForbiddenException);
  });
});
