export const GOOGLE_MAPS_SERVICE_OPTIONS = [
  { key: 'MAPS_JS', label: 'Maps JavaScript API', description: 'Interactive browser map rendering (uses restricted Browser Key).' },
  { key: 'GEOCODING', label: 'Geocoding API', description: 'Server-side address to latitude/longitude conversion.' },
  { key: 'PLACES', label: 'Places API', description: 'Place autocomplete and venue lookup.' },
  { key: 'ANDROID_SDK', label: 'Maps SDK for Android', description: 'Restricted Android mobile client SDK key.' },
  { key: 'IOS_SDK', label: 'Maps SDK for iOS', description: 'Restricted iOS mobile client SDK key.' },
  { key: 'ROUTES', label: 'Routes API', description: 'Distance matrix & travel time calculation (future feature).' },
] as const;

export interface ManagedIntegrationProvider {
  id: string;
  key: string;
  category: 'STORAGE' | 'MAPS' | 'AUTH' | 'MESSAGING' | string;
  providerType: string;
  name: string;
  isEnabled: boolean;
  isConfigured: boolean;
  isDefault: boolean;
  status: 'DISABLED' | 'CONFIGURED' | 'CONNECTED' | 'FAILED' | string;
  config: Record<string, any>;
  credentialHints: Record<string, string>;
  hasCredentials: Record<string, boolean>;
  credentialVersion: number;
  completenessPercent: number;
  missingFields: string[];
  activeFileCount: number;
  lastTestedAt: string | null;
  lastConnectedAt: string | null;
  lastTestStatus: 'SUCCESS' | 'FAILED' | null;
  lastError: string | null;
  updatedBy: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface FutureStorageProvider {
  key: string;
  category: string;
  providerType: string;
  name: string;
  futureReady: boolean;
  implemented: boolean;
  description: string;
}

/** GET /platform/integrations/storage/status — where new uploads go and what is left on local disk. */
export interface StorageStatus {
  uploadsAvailable: boolean;
  uploadTarget: string | null;
  localUploadsAllowed: boolean;
  filesStillOnLocalDisk: number;
  cloudflareR2: {
    isEnabled: boolean;
    isConfigured: boolean;
    isDefault: boolean;
    lastTestStatus: string | null;
    lastTestedAt: string | null;
  };
}

export interface ManagedIntegrationsResponse {
  providers: ManagedIntegrationProvider[];
  futureStorageProviders: FutureStorageProvider[];
  summary: {
    totalConfigured: number;
    totalEnabled: number;
    totalConnected: number;
    defaultStorageProviderKey: string;
    defaultStorageProviderName: string;
  };
}

export interface IntegrationAuditLogEntry {
  id: string;
  integrationId: string;
  integrationKey: string;
  action: string;
  actorUserId: string | null;
  actorLabel: string;
  status: 'SUCCESS' | 'FAILED' | string;
  summary: string;
  changesJson: string | null;
  errorMessage: string | null;
  createdAt: string;
}

export function deriveR2Endpoint(accountId: string): string {
  const clean = accountId.trim();
  return clean ? `https://${clean}.r2.cloudflarestorage.com` : '';
}

/**
 * Strips empty strings from secret credential inputs so saving configuration without
 * retyping write-only keys preserves existing encrypted backend secrets.
 */
export function buildWriteOnlyCredentialsPayload(
  inputs: Record<string, string>,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(inputs)) {
    const trimmed = String(value || '').trim();
    if (trimmed.length > 0) {
      out[key] = trimmed;
    }
  }
  return out;
}

export function parseAllowedTypesText(raw: string): string[] {
  return raw
    .split(/[\n,]+/)
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}

export function formatAllowedTypesText(types: unknown): string {
  if (!Array.isArray(types)) return '';
  return types.map((t) => String(t)).join(', ');
}
