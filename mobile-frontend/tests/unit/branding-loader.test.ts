/**
 * BrandingLoader unit tests.
 *
 * Covers: anonymous fetch, offline fallback to cache, broken logo,
 * neutral identity when cache and server both unavailable.
 *
 * rawRequest is mocked to avoid real network calls.
 */

jest.mock('../../src/api/client', () => ({
  rawRequest: jest.fn(),
  SAFE_RETRY_METHODS: new Set(['GET', 'HEAD', 'OPTIONS']),
  PUBLIC_PATHS: new Set(['/public/site', '/auth/refresh']),
}));

jest.mock('../../src/branding/BrandingCache', () => ({
  readCachedBranding: jest.fn().mockResolvedValue(null),
  writeCachedBranding: jest.fn().mockResolvedValue(undefined),
}));

import {rawRequest} from '../../src/api/client';
import {readCachedBranding} from '../../src/branding/BrandingCache';
import {brandingLoader} from '../../src/branding/BrandingLoader';
import {resetEnvironmentForTesting} from '../../src/config/environment';

const mockRawRequest = rawRequest as jest.MockedFunction<typeof rawRequest>;
const mockReadCache = readCachedBranding as jest.MockedFunction<typeof readCachedBranding>;

beforeEach(() => {
  jest.clearAllMocks();
  resetEnvironmentForTesting({apiOrigin: 'http://localhost:3000'});
});

describe('BrandingLoader', () => {
  it('emits loaded state with server branding on success', async () => {
    mockRawRequest.mockResolvedValueOnce({
      ok: true,
      status: 200,
      data: {
        appName: 'IntellixBot',
        logoUrl: 'https://localhost:3000/logo.png',
        tagline: 'Work smarter',
        primaryColor: '#3b3bff',
        faviconUrl: null,
      },
    });

    await brandingLoader.load();

    const state = brandingLoader.state;
    expect(state.status).toBe('loaded');
    if (state.status === 'loaded') {
      expect(state.branding.appName).toBe('IntellixBot');
      expect(state.branding.logoUrl).toBe('https://localhost:3000/logo.png');
    }
  });

  it('falls back to cached branding on network error', async () => {
    const cached = {appName: 'IntellixBot', logoUrl: null, tagline: null, primaryColor: null};
    mockReadCache.mockResolvedValueOnce(cached);
    mockRawRequest.mockResolvedValueOnce({
      ok: false,
      status: 0,
      problem: {type: 'about:blank', title: 'Network Error', status: 0},
      isNetworkError: true,
      isCancelled: false,
    });

    await brandingLoader.load();

    const state = brandingLoader.state;
    expect(state.status).toBe('error');
    if (state.status === 'error') {
      expect(state.lastKnown?.appName).toBe('IntellixBot');
    }
  });

  it('uses neutral branding when server unreachable and no cache', async () => {
    mockReadCache.mockResolvedValueOnce(null);
    mockRawRequest.mockResolvedValueOnce({
      ok: false,
      status: 0,
      problem: {type: 'about:blank', title: 'Network Error', status: 0},
      isNetworkError: true,
      isCancelled: false,
    });

    await brandingLoader.load();

    expect(brandingLoader.resolvedBranding().appName).toBe('ATMP');
  });

  it('uses appName independently of missing logo', async () => {
    mockRawRequest.mockResolvedValueOnce({
      ok: true,
      status: 200,
      data: {appName: 'IntellixBot', logoUrl: null, tagline: null, primaryColor: null, faviconUrl: null},
    });

    await brandingLoader.load();
    const b = brandingLoader.resolvedBranding();
    expect(b.appName).toBe('IntellixBot');
    expect(b.logoUrl).toBeNull();
  });
});
