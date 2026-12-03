/**
 * Last-known public branding cache.
 *
 * Uses AsyncStorage as a non-sensitive on-device cache (branding data is public).
 * Credentials are never stored here — only the display name, logo URL and tagline.
 *
 * Cache key is scoped to the configured API origin so multi-environment
 * installs don't cross-pollute cached branding.
 */

import {getApiBase} from '../config/api';

import type {PublicBranding} from './types';

const CACHE_KEY_PREFIX = '@atmp_branding_v1_';

function getCacheKey(): string {
  const origin = getApiBase().replace(/[^a-z0-9]/gi, '_');
  return `${CACHE_KEY_PREFIX}${origin}`;
}

type Storage = {
  getItem: (key: string) => Promise<string | null>;
  setItem: (key: string, value: string) => Promise<void>;
  removeItem: (key: string) => Promise<void>;
};

let _storage: Storage | null = null;

export function configureStorage(storage: Storage): void {
  _storage = storage;
}

export async function readCachedBranding(): Promise<PublicBranding | null> {
  if (_storage == null) {return null;}
  try {
    const raw = await _storage.getItem(getCacheKey());
    if (raw == null) {return null;}
    return JSON.parse(raw) as PublicBranding;
  } catch {
    return null;
  }
}

export async function writeCachedBranding(branding: PublicBranding): Promise<void> {
  if (_storage == null) {return;}
  try {
    await _storage.setItem(getCacheKey(), JSON.stringify(branding));
  } catch {
    // Non-critical write failure — silent.
  }
}

export async function clearCachedBranding(): Promise<void> {
  if (_storage == null) {return;}
  try {
    await _storage.removeItem(getCacheKey());
  } catch {}
}
