'use client';

import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Loader2, MapPinOff } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import { ConfigResponse, locationApi, MapConfig } from '@/lib/location-intel/api';

interface LocationCtx {
  workspaceId: string;
  config: ConfigResponse;
  /** The map for this workspace (from map-config when the module is active; carries the Google browser key) */
  map: MapConfig;
  reload: () => Promise<void>;
  can: (permission: string) => boolean;
}

const Ctx = createContext<LocationCtx | null>(null);

export function useLocationModule(): LocationCtx {
  const v = useContext(Ctx);
  if (!v) throw new Error('useLocationModule must be used inside LocationShell');
  return v;
}

const TABS: Array<{ href: string; label: string; permission?: string; activeOnly?: boolean }> = [
  { href: '/location-intelligence', label: 'Live map', permission: 'location_intel.live_view', activeOnly: true },
  { href: '/location-intelligence/reports', label: 'Reports', permission: 'location_intel.reports_view', activeOnly: true },
  { href: '/location-intelligence/places', label: 'Places', activeOnly: true },
  { href: '/location-intelligence/exceptions', label: 'Exceptions', permission: 'location_intel.exceptions_review', activeOnly: true },
  { href: '/location-intelligence/me', label: 'My tracking' },
  { href: '/location-intelligence/settings', label: 'Settings', permission: 'location_intel.settings_manage' },
];

/**
 * Module frame: tabs filtered by permission and module state, and the module state banner.
 * Every request is checked again on the server; hiding tabs only keeps the interface honest.
 */
export function LocationShell({ children }: { children: React.ReactNode }) {
  const { activeWorkspaceId, hasPermission } = useWorkspace() as any;
  const pathname = usePathname() || '';
  const [config, setConfig] = useState<ConfigResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [map, setMap] = useState<MapConfig | null>(null);

  const reload = useCallback(async () => {
    if (!activeWorkspaceId) return;
    try {
      const c = await locationApi.config(activeWorkspaceId);
      setConfig(c);
      // map-config needs an active module; otherwise the config's map (never a key) is enough
      setMap(c.module.active ? await locationApi.mapConfig(activeWorkspaceId).catch(() => c.map) : c.map);
      setError(null);
    } catch (e: any) {
      setError(e?.detail || e?.message || 'Location Intelligence could not be loaded.');
    }
  }, [activeWorkspaceId]);

  useEffect(() => {
    setConfig(null);
    void reload();
  }, [reload]);

  const can = useCallback((p: string) => !!hasPermission?.(p), [hasPermission]);

  if (error) {
    return (
      <div className="p-8">
        <p className="text-sm text-destructive">{error}</p>
      </div>
    );
  }
  if (!config || !activeWorkspaceId) {
    return (
      <div className="p-8 flex items-center gap-2 text-sm text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" strokeWidth={1.5} /> Loading Location Intelligence
      </div>
    );
  }

  const m = config.module;
  const tabs = TABS.filter((t) => (!t.permission || can(t.permission)) && (!t.activeOnly || m.active));
  const hasLive = tabs.some((t) => t.href === '/location-intelligence');
  const isActive = (href: string) =>
    href === '/location-intelligence'
      ? pathname === href || pathname.startsWith('/location-intelligence/people')
      : href === '/location-intelligence/me'
      ? pathname.startsWith(href) || (!hasLive && pathname === '/location-intelligence')
      : pathname.startsWith(href);

  return (
    <Ctx.Provider value={{ workspaceId: activeWorkspaceId, config, map: map ?? config.map, reload, can }}>
      <div className="flex flex-col min-h-full">
        <div className="px-6 pt-6 border-b border-border">
          <div className="flex items-baseline justify-between gap-4">
            <h1 className="text-[20px] font-medium text-foreground">Location Intelligence</h1>
            <ModuleState state={m} />
          </div>
          <nav className="mt-4 flex gap-1 overflow-x-auto" aria-label="Location Intelligence sections">
            {tabs.map((t) => (
              <Link
                key={t.href}
                href={t.href}
                className={cn(
                  'h-9 px-3 inline-flex items-center text-[13px] border-b-2 -mb-px transition-colors whitespace-nowrap',
                  isActive(t.href) ? 'border-foreground text-foreground font-medium' : 'border-transparent text-muted-foreground hover:text-foreground',
                )}
              >
                {t.label}
              </Link>
            ))}
          </nav>
        </div>
        <div className="flex-1 min-h-0">
          {!m.platformEnabled || !m.workspaceAllowed ? (
            <Unavailable
              title="Not available for this workspace"
              body="A platform administrator decides which workspaces may use Location Intelligence. Nothing is recorded until it is available and turned on here."
            />
          ) : (
            children
          )}
        </div>
      </div>
    </Ctx.Provider>
  );
}

function ModuleState({ state }: { state: ConfigResponse['module'] }) {
  const label = state.active ? 'On' : !state.platformEnabled || !state.workspaceAllowed ? 'Not available' : 'Off in this workspace';
  return (
    <span className="inline-flex items-center gap-2 text-xs text-muted-foreground">
      <span className={cn('h-1.5 w-1.5 rounded-full', state.active ? 'bg-success' : 'bg-muted-foreground/50')} />
      {label}
    </span>
  );
}

export function Unavailable({ title, body, action }: { title: string; body: string; action?: React.ReactNode }) {
  return (
    <div className="max-w-md mx-auto py-24 px-6 text-center">
      <MapPinOff className="h-6 w-6 mx-auto text-muted-foreground" strokeWidth={1.5} />
      <h2 className="mt-4 text-[15px] font-medium text-foreground">{title}</h2>
      <p className="mt-2 text-[13px] leading-5 text-muted-foreground">{body}</p>
      {action && <div className="mt-6">{action}</div>}
    </div>
  );
}

export function StatusDot({ status, stale }: { status: string; stale?: boolean }) {
  const cls: Record<string, string> = {
    MOVING: 'bg-primary',
    STATIONARY: 'bg-foreground',
    OFFLINE: 'bg-transparent border border-muted-foreground border-dashed',
    PAUSED: 'bg-warning',
    UNAVAILABLE: 'bg-muted-foreground/40',
    OUTSIDE_SCHEDULE: 'bg-muted-foreground/40',
  };
  return <span className={cn('inline-block h-2 w-2 rounded-full shrink-0', cls[status] ?? 'bg-muted-foreground/40', stale && status !== 'OFFLINE' && 'opacity-50')} />;
}

export const inputCls = 'h-9 px-2.5 rounded-lg border border-input-border bg-input text-[13px] text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';
