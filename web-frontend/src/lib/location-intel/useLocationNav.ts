'use client';

import { useEffect, useState } from 'react';
import { locationApi } from './api';

const cache = new Map<string, { at: number; visible: boolean }>();

/**
 * Whether the Location Intelligence sidebar entry should show: the module is on, or it is available and the
 * person can turn it on. Permission filtering already happened; this adds the module's own on/off state.
 */
export function useLocationNavVisible(workspaceId: string | null | undefined, canManage: boolean, hasAnyLocationPermission: boolean): boolean {
  const key = workspaceId ? `${workspaceId}:${canManage}` : '';
  const [visible, setVisible] = useState(() => (key && cache.get(key)?.visible) || false);

  useEffect(() => {
    if (!workspaceId || !hasAnyLocationPermission) {
      setVisible(false);
      return;
    }
    const hit = cache.get(key);
    if (hit && Date.now() - hit.at < 60_000) {
      setVisible(hit.visible);
      return;
    }
    let alive = true;
    locationApi
      .config(workspaceId)
      .then((c) => {
        const v = c.module.active || (c.module.platformEnabled && c.module.workspaceAllowed && canManage);
        cache.set(key, { at: Date.now(), visible: v });
        if (alive) setVisible(v);
      })
      .catch(() => alive && setVisible(false));
    return () => {
      alive = false;
    };
  }, [workspaceId, key, canManage, hasAnyLocationPermission]);

  return visible;
}

/** Call after changing the module state so the sidebar updates without waiting for the cache. */
export function invalidateLocationNav(): void {
  cache.clear();
}
