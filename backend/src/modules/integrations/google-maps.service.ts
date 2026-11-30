import { BadRequestException, Injectable } from '@nestjs/common';
import {
  ALLOWED_GOOGLE_MAPS_SERVICES,
  PlatformIntegrationsService,
} from './platform-integrations.service';

export type GoogleMapsServiceKey = (typeof ALLOWED_GOOGLE_MAPS_SERVICES)[number];

/**
 * Reusable Google Maps Platform credential & configuration facade.
 *
 * Keeps server-side API keys strictly on the backend and exposes only
 * explicitly enabled browser configuration when authorized.
 * Location-based task workflows, GPS verification, geofencing, and employee
 * tracking remain Future / Not Implemented in this admin configuration phase.
 */
@Injectable()
export class GoogleMapsService {
  constructor(private readonly integrations: PlatformIntegrationsService) {}

  async getStatus() {
    const provider = await this.integrations.getInternalProvider('GOOGLE_MAPS');
    return {
      isEnabled: Boolean(provider?.isEnabled),
      isConfigured: Boolean(provider?.isConfigured),
      enabledServices: Array.isArray(provider?.config?.enabledServices)
        ? (provider.config.enabledServices as string[])
        : [],
      hasServerKey: Boolean(provider?.credentials?.serverApiKey),
      hasBrowserKey: Boolean(provider?.credentials?.browserApiKey),
      hasAndroidKey: Boolean(provider?.credentials?.androidApiKey),
      hasIosKey: Boolean(provider?.credentials?.iosApiKey),
    };
  }

  /** Never returns serverApiKey, androidApiKey, or iosApiKey. */
  async getClientConfig() {
    const provider = await this.integrations.getInternalProvider('GOOGLE_MAPS');
    if (!provider || !provider.isEnabled) {
      return { enabled: false, browserApiKey: null, enabledServices: [] as string[] };
    }
    const enabledServices = Array.isArray(provider.config.enabledServices)
      ? (provider.config.enabledServices as string[])
      : [];
    return {
      enabled: true,
      browserApiKey: provider.credentials.browserApiKey || null,
      enabledServices,
      projectId: provider.config.projectId || null,
    };
  }

  /** Internal server-side accessor for future backend Geocoding / Routes / Places calls. */
  async getServerCredentials(requiredService?: GoogleMapsServiceKey): Promise<{
    serverApiKey: string;
    enabledServices: string[];
  }> {
    const provider = await this.integrations.getInternalProvider('GOOGLE_MAPS');
    if (!provider || !provider.isEnabled) {
      throw new BadRequestException({
        code: 'GOOGLE_MAPS_DISABLED',
        message: 'Google Maps integration is currently disabled by the platform administrator.',
      });
    }
    const serverApiKey = String(provider.credentials.serverApiKey || '').trim();
    if (!serverApiKey) {
      throw new BadRequestException({
        code: 'GOOGLE_MAPS_NOT_CONFIGURED',
        message: 'Google Maps server API key is not configured.',
      });
    }
    const enabledServices = Array.isArray(provider.config.enabledServices)
      ? (provider.config.enabledServices as string[])
      : [];
    if (requiredService && !enabledServices.includes(requiredService)) {
      throw new BadRequestException({
        code: 'GOOGLE_MAPS_SERVICE_DISABLED',
        message: `Google Maps service "${requiredService}" is not enabled in platform settings.`,
      });
    }
    return { serverApiKey, enabledServices };
  }
}
