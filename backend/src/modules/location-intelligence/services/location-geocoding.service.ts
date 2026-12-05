import { Injectable, Logger, Optional } from '@nestjs/common';
import { PrismaService } from '../../../core/database/prisma.service';
import { SecretBoxService } from '../../auth/services/secret-box.service';
import { GoogleMapsService } from '../../integrations/google-maps.service';
import { cellKey, isLat, isLng } from '../domain/geo';
import { LocationAccessService } from './location-access.service';

export const GEOCODING_PROVIDERS = ['NONE', 'NOMINATIM', 'GOOGLE_MAPS'] as const;
export const SECRET_CONTEXT = 'location-intel:geocoding-key';

export interface GeocodeResult {
  label: string | null;
  provider: string;
  cached: boolean;
  /** Why there is no label (provider off, limit reached, provider error) */
  unavailableReason?: 'NOT_CONFIGURED' | 'DAILY_LIMIT' | 'PROVIDER_ERROR' | 'DISABLED_BY_WORKSPACE';
  /** Shown next to the address when it comes from a provider that requires attribution */
  attribution?: string;
}

interface ReverseProvider {
  reverse(lat: number, lng: number): Promise<string | null>;
}

/**
 * Reverse geocoding behind an interchangeable provider: any Nominatim-compatible server
 * (OpenStreetMap data) or Google Maps (credentials from the existing platform integration).
 * Results are cached per ~11 m cell; calls are counted per day and capped by the platform limit.
 */
@Injectable()
export class LocationGeocodingService {
  private readonly logger = new Logger(LocationGeocodingService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly access: LocationAccessService,
    private readonly secrets: SecretBoxService,
    @Optional() private readonly googleMaps?: GoogleMapsService,
  ) {}

  async reverse(lat: number, lng: number, workspaceId?: string): Promise<GeocodeResult> {
    if (!isLat(lat) || !isLng(lng)) return { label: null, provider: 'NONE', cached: false, unavailableReason: 'PROVIDER_ERROR' };
    const platform = await this.access.platformConfig();
    const providerKey = platform.geocodingProvider as string;
    if (!providerKey || providerKey === 'NONE') {
      return { label: null, provider: 'NONE', cached: false, unavailableReason: 'NOT_CONFIGURED' };
    }
    if (providerKey === 'GOOGLE_MAPS' && workspaceId) {
      const ws = await this.access.workspaceConfig(workspaceId);
      if (!ws.googleMapsEnabled) return { label: null, provider: providerKey, cached: false, unavailableReason: 'DISABLED_BY_WORKSPACE' };
    }
    const attribution = providerKey === 'GOOGLE_MAPS' ? 'Google' : providerKey === 'NOMINATIM' ? 'OpenStreetMap contributors' : undefined;
    const key = `${providerKey}:${cellKey(lat, lng)}`;
    const hit = await this.prisma.locationGeocodeCache.findUnique({ where: { key } });
    if (hit) return { label: hit.label, provider: providerKey, cached: true, attribution };

    const day = new Date().toISOString().slice(0, 10);
    const usage = await this.prisma.locationProviderUsage.findUnique({
      where: { day_provider_kind: { day, provider: providerKey, kind: 'REVERSE_GEOCODE' } },
    });
    if ((usage?.calls ?? 0) >= platform.geocodingDailyLimit) {
      return { label: null, provider: providerKey, cached: false, unavailableReason: 'DAILY_LIMIT' };
    }
    let label: string | null = null;
    let failed = false;
    try {
      const provider = await this.providerFor(platform);
      label = provider ? await provider.reverse(lat, lng) : null;
      if (!provider) failed = true;
    } catch (e: any) {
      failed = true;
      this.logger.warn(`Reverse geocoding failed (${providerKey}): ${e?.message}`);
    }
    await this.prisma.locationProviderUsage.upsert({
      where: { day_provider_kind: { day, provider: providerKey, kind: 'REVERSE_GEOCODE' } },
      create: { day, provider: providerKey, kind: 'REVERSE_GEOCODE', calls: 1, failures: failed ? 1 : 0 },
      update: { calls: { increment: 1 }, ...(failed ? { failures: { increment: 1 } } : {}) },
    });
    if (failed) return { label: null, provider: providerKey, cached: false, unavailableReason: 'PROVIDER_ERROR' };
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
