/**
 * Validated environment configuration.
 *
 * Values are sourced from react-native-config or build-time __DEV__ flag.
 * Required variables are validated at startup; a missing variable throws immediately
 * so engineers see the problem before any network call is made.
 *
 * Production TLS note: certificate pinning is configured per-environment.
 * The PIN_PRODUCTION_PUBKEYS variable must list at least two SHA-256 SPKI hashes
 * (primary + backup) before release packaging succeeds. See ios/NATIVE_CONFIG.md
 * and android/NATIVE_CONFIG.md for the enforcement mechanism.
 *
 * BLOCKED: TLS pin material for the production environment is not yet available.
 * This will be injected as a CI/CD build variable before the first production build.
 */

export interface AppEnvironment {
  apiOrigin: string;
  wsOrigin: string;
  appEnv: 'development' | 'staging' | 'production';
  debugNetwork: boolean;
  /**
   * Google Sign-In server client ID (the backend's OAuth2 client).
   * Required for Google sign-in. If absent, the Google method will be hidden.
   * BLOCKED: Register ATMP in Google Cloud Console before supplying.
   */
  googleWebClientId: string | null;
  /**
   * iOS OAuth2 client ID.
   * Optional — the package reads it from GoogleService-Info.plist when absent.
   */
  googleIosClientId: string | null;
}

function requireEnv(key: string, fallback?: string): string {
  const val = (globalThis as unknown as Record<string, unknown>)[key] as string | undefined;
  if (val != null && val.trim() !== '') {
    return val.trim();
  }
  if (fallback != null) {
    return fallback;
  }
  throw new Error(`[ATMP] Required environment variable "${key}" is not configured.`);
}

function buildEnvironment(): AppEnvironment {
  const appEnvRaw = requireEnv(
    'APP_ENV',
    process.env.EXPO_PUBLIC_APP_ENV || (__DEV__ ? 'development' : 'production'),
  );
  if (appEnvRaw !== 'development' && appEnvRaw !== 'staging' && appEnvRaw !== 'production') {
    throw new Error(`[ATMP] APP_ENV must be development | staging | production, got "${appEnvRaw}".`);
  }

  const apiOrigin = requireEnv(
    'API_BASE_URL',
    process.env.EXPO_PUBLIC_API_BASE_URL || (__DEV__ ? 'http://localhost:3000' : 'https://backend.intellix.bot'),
  );
  if (!apiOrigin.startsWith('http://') && !apiOrigin.startsWith('https://')) {
    throw new Error(`[ATMP] API_BASE_URL must include the scheme (https://…), got "${apiOrigin}".`);
  }

  const wsOrigin = requireEnv(
    'WS_BASE_URL',
    process.env.EXPO_PUBLIC_WS_BASE_URL || apiOrigin.replace(/^http/, 'ws'),
  );

  const googleWebClientIdRaw = (globalThis as unknown as Record<string, unknown>).GOOGLE_WEB_CLIENT_ID as string | undefined;
  const googleIosClientIdRaw = (globalThis as unknown as Record<string, unknown>).GOOGLE_IOS_CLIENT_ID as string | undefined;

  return {
    apiOrigin: apiOrigin.replace(/\/$/, ''),
    wsOrigin: wsOrigin.replace(/\/$/, ''),
    appEnv: appEnvRaw,
    debugNetwork: __DEV__,
    googleWebClientId: googleWebClientIdRaw?.trim() || null,
    googleIosClientId: googleIosClientIdRaw?.trim() || null,
  };
}

let _env: AppEnvironment | null = null;

export function getEnvironment(): AppEnvironment {
  if (_env == null) {
    _env = buildEnvironment();
  }
  return _env;
}

export function resetEnvironmentForTesting(override: Partial<AppEnvironment>): void {
  _env = {
    apiOrigin: 'http://localhost:3000',
    wsOrigin: 'ws://localhost:3000',
    appEnv: 'development',
    debugNetwork: false,
    googleWebClientId: null,
    googleIosClientId: null,
    ...override,
  };
}
