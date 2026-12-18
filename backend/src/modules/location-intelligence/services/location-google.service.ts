import { BadRequestException, ForbiddenException, Injectable, Logger, Optional, ServiceUnavailableException } from '@nestjs/common';
import { createHash } from 'crypto';
import { PrismaService } from '../../../core/database/prisma.service';
import { GoogleMapsService } from '../../integrations/google-maps.service';
import { PermissionKey } from '../../rbac/constants/permissions.constant';
import { LI_BOUNDS } from '../location-intel.constants';
import { LocationAccessService } from './location-access.service';
import { LocationInsightsService, parseRange } from './location-insights.service';
import { LocationQuotaService } from './location-quota.service';

export type MapProvider = 'GOOGLE_MAPS' | 'XYZ' | 'NONE';

export interface EffectiveGoogle {
  /** What the map in this workspace is drawn with right now */
  mapProvider: MapProvider;
  /** Google is the base map: Places and Routes results may be shown (Google Maps Platform terms) */
  googleMap: boolean;
  places: boolean;
  routes: boolean;
  /** Why Google is not used, when the platform selected it */
  reason: string | null;
}

export type GoogleUsageKind = 'MAP_LOAD' | 'PLACES_AUTOCOMPLETE' | 'PLACE_DETAILS' | 'ROUTES' | 'REVERSE_GEOCODE';
const PLACES_POOL_KINDS: GoogleUsageKind[] = ['PLACES_AUTOCOMPLETE', 'PLACE_DETAILS'];

/** Decodes a Google encoded polyline into [lat, lng] pairs. */
export function decodePolyline(encoded: string): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  let i = 0;
  let lat = 0;
  let lng = 0;
  const next = (): number => {
    let shift = 0;
    let result = 0;
    let b: number;
    do {
      b = encoded.charCodeAt(i++) - 63;
      result |= (b & 0x1f) << shift;
      shift += 5;
    } while (b >= 0x20);
    return result & 1 ? ~(result >> 1) : result >> 1;
  };
  while (i < encoded.length) {
    lat += next();
    lng += next();
    out.push([lat / 1e5, lng / 1e5]);
  }
  return out;
}

const PLACES_BASE = () => (process.env.GOOGLE_PLACES_API_BASE_URL || 'https://places.googleapis.com').replace(/\/+$/, '');
const ROUTES_BASE = () => (process.env.GOOGLE_ROUTES_API_BASE_URL || 'https://routes.googleapis.com').replace(/\/+$/, '');
const GEOCODE_BASE = () => (process.env.GOOGLE_MAPS_API_BASE_URL || 'https://maps.googleapis.com').replace(/\/+$/, '');

/**
 * Google Maps for Location Intelligence. Keys come only from the platform Google Maps integration:
 * the browser key goes to members of workspaces whose map is Google; the server key never leaves the
 * server (Places and Routes are proxied, counted and capped per day). Places and Routes results are
 * offered only when the base map is Google, as the Google Maps Platform terms require.
 */
@Injectable()
export class LocationGoogleService {
  private readonly logger = new Logger(LocationGoogleService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly access: LocationAccessService,
    private readonly insights: LocationInsightsService,
    private readonly quota: LocationQuotaService,
    @Optional() private readonly googleMaps?: GoogleMapsService,
  ) {}

  async integrationStatus() {
    if (!this.googleMaps) return { isEnabled: false, isConfigured: false, enabledServices: [] as string[], hasServerKey: false, hasBrowserKey: false };
    return this.googleMaps.getStatus();
  }

  /** Whether the platform may select Google as the base map. */
  async canSelectGoogleMap(): Promise<string | null> {
    const s = await this.integrationStatus();
    if (!s.isEnabled) return 'Turn on the Google Maps integration under Integrations first.';
    if (!s.enabledServices.includes('MAPS_JS')) return 'Enable the Maps JavaScript service in the Google Maps integration.';
    if (!s.hasBrowserKey) return 'Add a browser API key to the Google Maps integration.';
    return null;
  }

  async effective(workspaceId: string): Promise<EffectiveGoogle> {
    const [platform, config] = await Promise.all([this.access.platformConfig(), this.access.workspaceConfig(workspaceId)]);
    const xyz: MapProvider = platform.tileUrlTemplate ? 'XYZ' : 'NONE';
    if (platform.tileProvider !== 'GOOGLE_MAPS') {
      return { mapProvider: platform.tileProvider === 'XYZ' && platform.tileUrlTemplate ? 'XYZ' : 'NONE', googleMap: false, places: false, routes: false, reason: null };
    }
    if (!config.googleMapsEnabled) return { mapProvider: xyz, googleMap: false, places: false, routes: false, reason: 'Google Maps is turned off in this workspace.' };
    const blocked = await this.canSelectGoogleMap();
    if (blocked) return { mapProvider: xyz, googleMap: false, places: false, routes: false, reason: blocked };
    const s = await this.integrationStatus();
    return {
      mapProvider: 'GOOGLE_MAPS',
      googleMap: true,
      places: s.enabledServices.includes('PLACES') && s.hasServerKey,
      routes: s.enabledServices.includes('ROUTES') && s.hasServerKey && config.estimatedRoutesEnabled,
      reason: null,
    };
  }

  /**
   * Map settings for the person's browser. The browser key appears only when Google is the map;
   * server, Android and iOS keys are never returned.
   */
  async mapConfig(actorId: string, workspaceId: string) {
    await this.access.assertMember(actorId, workspaceId);
    await this.access.assertActive(workspaceId);
    const [platform, eff] = await Promise.all([this.access.platformConfig(), this.effective(workspaceId)]);
    const fallback =
      platform.tileUrlTemplate && platform.tileProvider !== 'NONE'
        ? { provider: 'XYZ' as const, tileUrlTemplate: platform.tileUrlTemplate as string, attribution: (platform.tileAttribution as string) || '' }
        : null;
    if (eff.mapProvider === 'GOOGLE_MAPS' && this.googleMaps) {
      const client = await this.googleMaps.getClientConfig();
      await this.quota.record('GOOGLE_MAPS', 'MAP_LOAD', false, workspaceId);
      return {
        provider: 'GOOGLE_MAPS' as const,
        browserApiKey: client.browserApiKey as string,
        mapId: (platform.googleMapId as string) || null,
        tileUrlTemplate: null,
        attribution: null,
        places: eff.places,
        estimatedRoutes: eff.routes,
        fallback,
        reason: null,
      };
    }
    return {
      provider: eff.mapProvider,
      browserApiKey: null,
      mapId: null,
      tileUrlTemplate: eff.mapProvider === 'XYZ' ? (platform.tileUrlTemplate as string) : null,
      attribution: eff.mapProvider === 'XYZ' ? ((platform.tileAttribution as string) || '') : null,
      places: false,
      estimatedRoutes: false,
      fallback: null,
      reason: eff.reason,
    };
  }

  // ------------------------------------------------------------------ usage

  /** PHX-011: takes one call from the workspace's and the platform's allowance, or refuses before any call is made. */
  private async reserve(
    workspaceId: string,
    kind: GoogleUsageKind,
    platformLimit: number,
    workspaceLimit?: number | null,
    sharedKinds?: string[],
  ): Promise<void> {
    const result = await this.quota.reserve(
      workspaceId,
      'GOOGLE_MAPS',
      kind,
      { platform: platformLimit, workspace: workspaceLimit },
      sharedKinds ? { sharedKinds } : undefined,
    ).catch((e: unknown) => {
      this.logger.error(`Google usage could not be counted: ${e instanceof Error ? e.message : String(e)}`);
      throw new ServiceUnavailableException({ code: 'GOOGLE_USAGE_UNAVAILABLE', message: 'Google services are paused because their use cannot be counted right now. Try again shortly.' });
    });
    if (result === 'WORKSPACE_LIMIT') {
      throw new ServiceUnavailableException({ code: 'GOOGLE_WORKSPACE_WEEKLY_LIMIT', message: 'This workspace has used its weekly allowance for this Google service. It resets on Monday at 00:00 UTC.' });
    }
    if (result === 'PLATFORM_LIMIT') {
      throw new ServiceUnavailableException({ code: 'GOOGLE_DAILY_LIMIT', message: 'The daily limit for this Google service is reached. It resets at 00:00 UTC.' });
    }
  }

  private async serverKey(service: 'PLACES' | 'ROUTES' | 'GEOCODING'): Promise<string> {
    if (!this.googleMaps) throw new ServiceUnavailableException({ code: 'GOOGLE_MAPS_UNAVAILABLE', message: 'Google Maps is not available.' });
    return (await this.googleMaps.getServerCredentials(service)).serverApiKey;
  }

  // ----------------------------------------------------------------- places

  private async assertPlaces(actorId: string, workspaceId: string) {
    await this.access.assertMember(actorId, workspaceId);
    await this.access.assertActive(workspaceId);
    const eff = await this.effective(workspaceId);
    if (!eff.places) {
      throw new ForbiddenException({
        code: 'GOOGLE_PLACES_UNAVAILABLE',
        message: 'Google place search is available only when Google Maps is the workspace map and Places is enabled.',
      });
    }
  }

  async autocomplete(actorId: string, workspaceId: string, q: { input?: string; sessionToken?: string; latitude?: number; longitude?: number }) {
    await this.assertPlaces(actorId, workspaceId);
    const input = String(q.input ?? '').trim();
    if (input.length < 2 || input.length > 200) throw new BadRequestException({ code: 'INVALID_QUERY', message: 'Type 2 to 200 characters.' });
    const platform = await this.access.platformConfig();
    const key = await this.serverKey('PLACES');
    const body: Record<string, unknown> = { input };
    if (q.sessionToken) body.sessionToken = String(q.sessionToken).slice(0, 100);
    if (Number.isFinite(q.latitude) && Number.isFinite(q.longitude)) {
      body.locationBias = { circle: { center: { latitude: q.latitude, longitude: q.longitude }, radius: 50_000 } };
    }
    await this.reserve(workspaceId, 'PLACES_AUTOCOMPLETE', platform.googlePlacesDailyLimit, platform.googlePlacesWorkspaceWeeklyLimit, PLACES_POOL_KINDS);
    try {
      const res = await fetch(`${PLACES_BASE()}/v1/places:autocomplete`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Goog-Api-Key': key },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(8_000),
      });
      const json: any = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json?.error?.message || `HTTP ${res.status}`);
      return {
        attribution: 'Google',
        suggestions: (json.suggestions ?? [])
          .map((s: any) => s.placePrediction)
          .filter(Boolean)
          .slice(0, 8)
          .map((p: any) => ({
            placeId: String(p.placeId),
            primary: p.structuredFormat?.mainText?.text ?? p.text?.text ?? '',
            secondary: p.structuredFormat?.secondaryText?.text ?? '',
          })),
      };
    } catch (e: any) {
      await this.quota.failed(workspaceId, 'GOOGLE_MAPS', 'PLACES_AUTOCOMPLETE');
      this.logger.warn(`Places autocomplete failed: ${e?.message}`);
      throw new ServiceUnavailableException({ code: 'GOOGLE_PLACES_FAILED', message: 'Google place search did not answer. Try again or set the point on the map.' });
    }
  }

  async placeDetails(actorId: string, workspaceId: string, placeId: string, sessionToken?: string) {
    await this.assertPlaces(actorId, workspaceId);
    if (!/^[A-Za-z0-9_-]{10,300}$/.test(placeId)) throw new BadRequestException({ code: 'INVALID_PLACE_ID', message: 'Unknown place.' });
    const platform = await this.access.platformConfig();
    const key = await this.serverKey('PLACES');
    const qs = sessionToken ? `?sessionToken=${encodeURIComponent(String(sessionToken).slice(0, 100))}` : '';
    await this.reserve(workspaceId, 'PLACE_DETAILS', platform.googlePlacesDailyLimit, platform.googlePlacesWorkspaceWeeklyLimit, PLACES_POOL_KINDS);
    try {
      const res = await fetch(`${PLACES_BASE()}/v1/places/${encodeURIComponent(placeId)}${qs}`, {
        headers: { 'X-Goog-Api-Key': key, 'X-Goog-FieldMask': 'id,displayName,formattedAddress,location' },
        signal: AbortSignal.timeout(8_000),
      });
      const json: any = await res.json().catch(() => ({}));
      if (!res.ok || !json?.location) throw new Error(json?.error?.message || `HTTP ${res.status}`);
      return {
        attribution: 'Google',
        placeId: String(json.id ?? placeId),
        name: json.displayName?.text ?? null,
        address: json.formattedAddress ?? null,
        latitude: Number(json.location.latitude),
        longitude: Number(json.location.longitude),
      };
    } catch (e: any) {
      await this.quota.failed(workspaceId, 'GOOGLE_MAPS', 'PLACE_DETAILS');
      this.logger.warn(`Place details failed: ${e?.message}`);
      throw new ServiceUnavailableException({ code: 'GOOGLE_PLACES_FAILED', message: 'Google did not return this place. Try again or set the point on the map.' });
    }
  }

  // ------------------------------------------------------- estimated routes

  /**
   * Estimated road routes across the missing segments of one person's history. Display only: the
   * recorded readings, timeline and every total stay exactly as they are. At most 20 gaps per call;
   * each gap is cached so it is asked once.
   */
  async estimatedRoutes(actorId: string, workspaceId: string, userId: string, q: { from?: string; to?: string }) {
    await this.access.assertActive(workspaceId);
    await this.access.assertCanSee(actorId, workspaceId, PermissionKey.LOCATION_INTEL_HISTORY_VIEW, userId);
    const eff = await this.effective(workspaceId);
    if (!eff.routes) {
      throw new ForbiddenException({
        code: 'ESTIMATED_ROUTES_UNAVAILABLE',
        message: 'Estimated routes need Google Maps as the workspace map, the Routes service, and the workspace setting turned on.',
      });
    }
    const range = parseRange(q.from, q.to, LI_BOUNDS.historyMaxRangeDays);
    const history = await this.insights.historyFor(workspaceId, userId, range);
    const gaps = history.timeline.items.filter((i): i is Extract<typeof i, { kind: 'MISSING' }> => i.kind === 'MISSING').slice(0, 20);
    const platform = await this.access.platformConfig();
    const routes: Array<{ fromAt: string; toAt: string; path: Array<[number, number]>; distanceMeters: number | null; durationSeconds: number | null; label: string }> = [];
    let unavailable = 0;
    for (const g of gaps) {
      const key = createHash('sha256')
        .update([workspaceId, userId, g.fromAt, g.toAt, g.before.latitude.toFixed(5), g.before.longitude.toFixed(5), g.after.latitude.toFixed(5), g.after.longitude.toFixed(5)].join('|'))
        .digest('hex');
      let row = await this.prisma.locationEstimatedRoute.findUnique({ where: { key } });
      if (!row) {
        try {
          const serverKey = await this.serverKey('ROUTES');
          await this.reserve(workspaceId, 'ROUTES', platform.googleRoutesDailyLimit, platform.googleRoutesWorkspaceWeeklyLimit);
          const r = await this.computeRoute(serverKey, g.before, g.after).catch(async (err) => {
            await this.quota.failed(workspaceId, 'GOOGLE_MAPS', 'ROUTES');
            throw err;
          });
          row = await this.prisma.locationEstimatedRoute
            .create({
              data: { key, workspaceId, userId, fromAt: new Date(g.fromAt), toAt: new Date(g.toAt), provider: 'GOOGLE_ROUTES', path: r.path as any, distanceMeters: r.distanceMeters, durationSeconds: r.durationSeconds },
            })
            .catch(async (createErr: any) => {
              if (createErr?.code === 'P2002') {
                const existing = await this.prisma.locationEstimatedRoute.findUnique({ where: { key } });
                if (existing) return existing;
              }
              throw createErr;
            });
        } catch (e: any) {
          unavailable++;
          if (['GOOGLE_DAILY_LIMIT', 'GOOGLE_WORKSPACE_WEEKLY_LIMIT', 'GOOGLE_USAGE_UNAVAILABLE'].includes(e?.response?.code)) break;
          continue;
        }
      }
      routes.push({
        fromAt: g.fromAt,
        toAt: g.toAt,
        path: row.path as Array<[number, number]>,
        distanceMeters: row.distanceMeters,
        durationSeconds: row.durationSeconds,
        label: 'Estimated route, not recorded',
      });
    }
    return {
      attribution: 'Google',
      note: 'Estimated by Google Routes between the last reading before each gap and the first reading after it. Not recorded, not counted in distance, stops or reports.',
      routes,
      gaps: gaps.length,
      unavailable,
    };
  }

  private async computeRoute(key: string, a: { latitude: number; longitude: number }, b: { latitude: number; longitude: number }) {
    const res = await fetch(`${ROUTES_BASE()}/directions/v2:computeRoutes`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Goog-Api-Key': key,
        'X-Goog-FieldMask': 'routes.distanceMeters,routes.duration,routes.polyline.encodedPolyline',
      },
      body: JSON.stringify({
        origin: { location: { latLng: a } },
        destination: { location: { latLng: b } },
        travelMode: 'DRIVE',
      }),
      signal: AbortSignal.timeout(10_000),
    });
    const json: any = await res.json().catch(() => ({}));
    const route = json?.routes?.[0];
    if (!res.ok || !route?.polyline?.encodedPolyline) throw new Error(json?.error?.message || `Routes HTTP ${res.status}`);
    return {
      path: decodePolyline(route.polyline.encodedPolyline),
      distanceMeters: Number.isFinite(route.distanceMeters) ? Number(route.distanceMeters) : null,
      durationSeconds: route.duration ? parseInt(String(route.duration), 10) || null : null,
    };
  }

  // --------------------------------------------------------- platform tests

  /** One real call per server-side Google service, for the Super Admin page. MAPS_JS is tested in the browser. */
  async testService(service: string): Promise<{ service: string; ok: boolean; detail: string }> {
    try {
      if (service === 'GEOCODING') {
        const key = await this.serverKey('GEOCODING');
        const res = await fetch(`${GEOCODE_BASE()}/maps/api/geocode/json?latlng=51.4769,-0.0005&key=${encodeURIComponent(key)}`, { signal: AbortSignal.timeout(8_000) });
        const json: any = await res.json().catch(() => ({}));
        await this.quota.record('GOOGLE_MAPS', 'REVERSE_GEOCODE', json?.status !== 'OK');
        return { service, ok: json?.status === 'OK', detail: json?.status === 'OK' ? 'Geocoding answered.' : `Status ${json?.status ?? res.status}${json?.error_message ? `: ${json.error_message}` : ''}` };
      }
      if (service === 'PLACES') {
        const key = await this.serverKey('PLACES');
        const res = await fetch(`${PLACES_BASE()}/v1/places:autocomplete`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Goog-Api-Key': key },
          body: JSON.stringify({ input: 'Greenwich Observatory' }),
          signal: AbortSignal.timeout(8_000),
        });
        const json: any = await res.json().catch(() => ({}));
        await this.quota.record('GOOGLE_MAPS', 'PLACES_AUTOCOMPLETE', !res.ok);
        return { service, ok: res.ok, detail: res.ok ? `Places answered (${(json.suggestions ?? []).length} suggestions).` : json?.error?.message || `HTTP ${res.status}` };
      }
      if (service === 'ROUTES') {
        const route = this.computeRoute(await this.serverKey('ROUTES'), { latitude: 51.4769, longitude: -0.0005 }, { latitude: 51.4826, longitude: -0.0077 });
        await this.quota.record('GOOGLE_MAPS', 'ROUTES', await route.then(() => false, () => true));
        const r = await route;
        return { service, ok: true, detail: `Routes answered (${r.distanceMeters ?? '?'} m).` };
      }
      if (service === 'MAPS_JS') {
        const blocked = await this.canSelectGoogleMap();
        return { service, ok: !blocked, detail: blocked ?? 'Browser key present. Its referrer restriction is checked when a map loads in the browser.' };
      }
      return { service, ok: false, detail: 'Unknown service.' };
    } catch (e: any) {
      return { service, ok: false, detail: String(e?.response?.message ?? e?.message ?? 'Failed').slice(0, 300) };
    }
  }
}
