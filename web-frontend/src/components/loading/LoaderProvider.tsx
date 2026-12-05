'use client';

import React, { createContext, useContext, useEffect, useState } from 'react';
import { saasApi } from '@/lib/api/saas.api';
import {
  DEFAULT_LOADER,
  LoaderConfig,
  cacheLoaderConfig,
  normalizeLoaderConfig,
  readCachedLoaderConfig,
} from '@/lib/site/loaderConfig';

const LoaderContext = createContext<LoaderConfig>(DEFAULT_LOADER);

export function useLoaderConfig(): LoaderConfig {
  return useContext(LoaderContext);
}

/** Loads the Super Admin's loading-screen settings once and shares them with every page. */
export function LoaderProvider({ children }: { children: React.ReactNode }) {
  const [cfg, setCfg] = useState<LoaderConfig>(DEFAULT_LOADER);

  useEffect(() => {
    setCfg(readCachedLoaderConfig());
    let alive = true;
    const load = (fresh = false) =>
      saasApi
        .site(fresh)
        .then((site) => {
          if (!alive) return;
          const next = normalizeLoaderConfig((site as unknown as { loader?: unknown }).loader, site);
          setCfg(next);
          cacheLoaderConfig(next);
        })
        .catch(() => undefined);
    void load();
    // Super Admin saved new settings in another tab or on this page.
    const onChange = () => void load(true);
    window.addEventListener('atmp:site-settings-changed', onChange);
    return () => {
      alive = false;
      window.removeEventListener('atmp:site-settings-changed', onChange);
    };
  }, []);

  return <LoaderContext.Provider value={cfg}>{children}</LoaderContext.Provider>;
}
