import { Injectable, Logger, Optional } from '@nestjs/common';
import { PrismaService } from '../../../core/database/prisma.service';
import { SecretBoxService } from '../../auth/services/secret-box.service';
import { GoogleMapsService } from '../../integrations/google-maps.service';
import { cellKey, isLat, isLng } from '../domain/geo';
import { LocationAccessService } from './location-access.service';
import { LocationQuotaService } from './location-quota.service';

export const GEOCODING_PROVIDERS = ['NONE', 'NOMINATIM', 'GOOGLE_MAPS'] as const;
export const SECRET_CONTEXT = 'location-intel:geocoding-key';

export interface GeocodeResult {
  label: string | null;
  provider: string;
  cached: boolean;
  /** Why there is no label (provider off, limit reached, counter outage, provider error) */
  unavailableReason?:
    | 'NOT_CONFIGURED'
    | 'DAILY_LIMIT'
    | 'WORKSPACE_WEEKLY_LIMIT'
    | 'QUOTA_UNAVAILABLE'
    | 'PROVIDER_ERROR'
    | 'DISABLED_BY_WORKSPACE';
  /** Shown next to the address when it comes from a provider that requires attribution */
  attribution?: string;
}

interface ReverseProvider {
  reverse(lat: number, lng: number): Promise<string | null>;
}

/**
 * Reverse geocoding behind an interchangeable provider: any Nominatim-compatible server
 * (OpenStreetMap data) or Google Maps (credentials from the existing platform integration).
 * Results are cached per ~11 m cell; calls are counted per day and capped per workspace and for the platform.
 */
@Injectable()
export class LocationGeocodingService {
  private readonly logger = new Logger(LocationGeocodingService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly access: LocationAccessService,
    private readonly secrets: SecretBoxService,
    private readonly quota: LocationQuotaService,
    @Optional() private readonly googleMaps?: GoogleMapsService,
  ) {}

  async reverse(lat: number, lng: number, workspaceId: string): Promise<GeocodeResult> {
    if (!isLat(lat) || !isLng(lng)) return { label: null, provider: 'NONE', cached: false, unavailableReason: 'PROVIDER_ERROR' };
    const platform = await this.access.platformConfig();
    const providerKey = platform.geocodingProvider as string;
    if (!providerKey || providerKey === 'NONE') {
      return { label: null, provider: 'NONE', cached: false, unavailableReason: 'NOT_CONFIGURED' };
    }
    if (providerKey === 'GOOGLE_MAPS') {
      const ws = await this.access.workspaceConfig(workspaceId);
      if (!ws.googleMapsEnabled) return { label: null, provider: providerKey, cached: false, unavailableReason: 'DISABLED_BY_WORKSPACE' };
    }
    const attribution = providerKey === 'GOOGLE_MAPS' ? 'Google' : providerKey === 'NOMINATIM' ? 'OpenStreetMap contributors' : undefined;
    const key = `${providerKey}:${cellKey(lat, lng)}`;
    const hit = await this.prisma.locationGeocodeCache.findUnique({ where: { key } });
    if (hit) return { label: hit.label, provider: providerKey, cached: true, attribution };

    const provider = await this.providerFor(platform).catch((e: any) => {
      this.logger.warn(`Reverse geocoding provider unavailable (${providerKey}): ${e?.message}`);
      return null;
    });
    if (!provider) return { label: null, provider: providerKey, cached: false, unavailableReason: 'PROVIDER_ERROR' };
    // PHX-011: an address already in the cache costs nothing; a new one is taken from the allowance first
    let reserved: Awaited<ReturnType<LocationQuotaService['reserve']>>;
    try {
      reserved = await this.quota.reserve(workspaceId, providerKey, 'REVERSE_GEOCODE', {
        platform: platform.geocodingDailyLimit,
        workspace: platform.geocodingWorkspaceWeeklyLimit,
      });
    } catch (e: any) {
      this.logger.error(`Reverse geocoding usage could not be counted (${providerKey}): ${e?.message}`);
      return { label: null, provider: providerKey, cached: false, unavailableReason: 'QUOTA_UNAVAILABLE' };
    }
    if (reserved === 'WORKSPACE_LIMIT') {
      return { label: null, provider: providerKey, cached: false, unavailableReason: 'WORKSPACE_WEEKLY_LIMIT' };
    }
    if (reserved === 'PLATFORM_LIMIT') {
      return { label: null, provider: providerKey, cached: false, unavailableReason: 'DAILY_LIMIT' };
    }

    let label: string | null = null;
    let failed = false;
    try {
      label = await provider.reverse(lat, lng);
    } catch (e: any) {
      failed = true;
      this.logger.warn(`Reverse geocoding failed (${providerKey}): ${e?.message}`);
    }
    if (failed) {
      await this.quota.failed(workspaceId, providerKey, 'REVERSE_GEOCODE');
      return { label: null, provider: providerKey, cached: false, unavailableReason: 'PROVIDER_ERROR' };
    }
    if (label) {
      await this.prisma.locationGeocodeCache
        .create({ data: { key, provider: providerKey, label: label.slice(0, 300) } })
        .catch(() => null);
    }
    return { label, provider: providerKey, cached: false, attribution };
  }

  /** One test call for the platform settings page. */
  async test(): Promise<{ ok: boolean; label: string | null; detail: string }> {
    const platform = await this.access.platformConfig();
    try {
      const provider = await this.providerFor(platform);
      if (!provider) return { ok: false, label: null, detail: 'No geocoding provider is configured.' };
      // Greenwich Observatory: a stable, well-known point
      const label = await provider.reverse(51.4769, -0.0005);
      return { ok: !!label, label, detail: label ? 'Provider answered.' : 'Provider answered without an address.' };
    } catch (e: any) {
      return { ok: false, label: null, detail: String(e?.message || 'Provider error').slice(0, 300) };
    }
  }

  private async providerFor(platform: any): Promise<ReverseProvider | null> {
    if (platform.geocodingProvider === 'NOMINATIM' && platform.geocodingBaseUrl) {
      const apiKey = platform.geocodingApiKeySealed
        ? this.secrets.open(platform.geocodingApiKeySealed, SECRET_CONTEXT)
        : null;
      return new NominatimProvider(platform.geocodingBaseUrl, apiKey);
    }
    if (platform.geocodingProvider === 'GOOGLE_MAPS' && this.googleMaps) {
      const { serverApiKey } = await this.googleMaps.getServerCredentials('GEOCODING' as any);
      return new GoogleProvider(serverApiKey);
    }
    return null;
  }
}

async function fetchJson(url: string, headers: Record<string, string> = {}): Promise<any> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8_000);
  try {
    const res = await fetch(url, { headers: { Accept: 'application/json', ...headers }, signal: controller.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

class NominatimProvider implements ReverseProvider {
  constructor(
    private readonly baseUrl: string,
    private readonly apiKey: string | null,
  ) {}

  async reverse(lat: number, lng: number): Promise<string | null> {
    const url = new URL(this.baseUrl.replace(/\/+$/, '') + '/reverse');
    url.searchParams.set('format', 'jsonv2');
    url.searchParams.set('lat', String(lat));
    url.searchParams.set('lon', String(lng));
    url.searchParams.set('zoom', '18');
    if (this.apiKey) url.searchParams.set('key', this.apiKey);
    // Nominatim usage policy asks for an identifying user agent
    const json = await fetchJson(url.toString(), { 'User-Agent': 'IntellixBot-LocationIntelligence/1.0' });
    return typeof json?.display_name === 'string' ? json.display_name : null;
  }
}

class GoogleProvider implements ReverseProvider {
  constructor(private readonly apiKey: string) {}

  async reverse(lat: number, lng: number): Promise<string | null> {
    const base = (process.env.GOOGLE_MAPS_API_BASE_URL || 'https://maps.googleapis.com').replace(/\/+$/, '');
    const json = await fetchJson(
      `${base}/maps/api/geocode/json?latlng=${lat},${lng}&key=${encodeURIComponent(this.apiKey)}`,
    );
    if (json?.status === 'ZERO_RESULTS') return null;
    if (json?.status !== 'OK') throw new Error(`Google status ${json?.status}`);
    return json.results?.[0]?.formatted_address ?? null;
  }
}
