/**
 * Public branding loader.
 *
 * Fetches GET /api/v1/public/site anonymously (no auth headers).
 * Falls back to the cached branding for the configured origin when offline.
 * Falls back to the neutral "ATMP" identity when no cache exists and the
 * server is unreachable.
 *
 * Logo fetch: images are loaded from server-provided URLs only.
 * Origin must match the approved API domain — no cross-origin credential
 * forwarding and no session cookies are attached to image requests.
 *
 * "IntellixBot" is used as the app name when the backend explicitly returns it.
 */

import {rawRequest} from '../api/client';
import {parseResult} from '../api/parse';
import {PublicSiteSchema, type PublicSite} from '../api/responses';
import {API_PATHS} from '../config/api';

import {readCachedBranding, writeCachedBranding} from './BrandingCache';
import type {PublicBranding, BrandingLoadState} from './types';

const NEUTRAL_BRANDING: PublicBranding = {
  appName: 'ATMP',
  logoUrl: null,
  tagline: null,
  primaryColor: null,
};

// GET /public/site (PublicController_site) returns logoUrl; the product brief calls it siteLogo.
function mapResponseToBranding(res: PublicSite): PublicBranding {
  return {
    appName: res.appName ?? 'ATMP',
    logoUrl: res.logoUrl ?? null,
    tagline: res.tagline ?? null,
    primaryColor: res.primaryColor ?? null,
  };
}

type BrandingStateListener = (state: BrandingLoadState) => void;

class BrandingLoaderImpl {
  private _currentState: BrandingLoadState = {status: 'loading'};
  private _listeners = new Set<BrandingStateListener>();
  private _fetchAbortController: AbortController | null = null;

  get state(): BrandingLoadState {
    return this._currentState;
  }

  subscribe(listener: BrandingStateListener): () => void {
    this._listeners.add(listener);
    listener(this._currentState);
    return () => {
      this._listeners.delete(listener);
    };
  }

  async load(): Promise<void> {
    this.emit({status: 'loading'});

    const cached = await readCachedBranding();

    this._fetchAbortController?.abort();
    this._fetchAbortController = new AbortController();
    const signal = this._fetchAbortController.signal;

    const result = parseResult(
      await rawRequest<unknown>(API_PATHS.PUBLIC_SITE, {method: 'GET', signal}),
      PublicSiteSchema,
    );

    if (signal.aborted) {return;}

    if (result.ok) {
      const branding = mapResponseToBranding(result.data);
      await writeCachedBranding(branding);
      this.emit({status: 'loaded', branding});
      return;
    }

    if (cached != null) {
      this.emit({status: 'error', lastKnown: cached});
      return;
    }

    this.emit({status: 'error', lastKnown: NEUTRAL_BRANDING});
  }

  retry(): Promise<void> {
    return this.load();
  }

  resolvedBranding(): PublicBranding {
    const s = this._currentState;
    if (s.status === 'loaded') {return s.branding;}
    if (s.status === 'error' && s.lastKnown != null) {return s.lastKnown;}
    return NEUTRAL_BRANDING;
  }

  private emit(state: BrandingLoadState): void {
    this._currentState = state;
    for (const listener of this._listeners) {
      listener(state);
    }
  }
}

export const brandingLoader = new BrandingLoaderImpl();
