'use client';

import React, { useEffect, useState } from 'react';
import { Button } from '@/components/ui/Button';
import { useAdminAccess } from '@/components/admin/AdminShell';
import { Check, Choice, Facts, Field, LoadState, PageHeader, Panel, Stat, useAdmin } from '@/components/admin/kit';
import { platformLocationApi } from '@/lib/location-intel/api';

const bytes = (n: number) => (n > 1e9 ? `${(n / 1e9).toFixed(1)} GB` : n > 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.round(n / 1e3)} kB`);

const limitOrNull = (v: string) => (v.trim() === '' ? null : Number(v));

/** Platform controls for Location Intelligence: availability, workspace access, providers, usage and health. */
export function LocationIntelligenceAdminPage() {
  const me = useAdminAccess() as any;
  const can = (p: string) => !!me.can?.(p);
  const cfg = useAdmin<any>('/location-intelligence/config');
  const usage = useAdmin<any>(can('usage.read') ? '/location-intelligence/usage' : null);
  const [search, setSearch] = useState('');
  const ws = useAdmin<any>(`/location-intelligence/workspaces${search ? `?search=${encodeURIComponent(search)}` : ''}`);
  const [avail, setAvail] = useState<any>(null);
  const [prov, setProv] = useState<any>(null);
  const [apiKey, setApiKey] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [test, setTest] = useState<string | null>(null);
  const [gTests, setGTests] = useState<Record<string, string>>({});

  useEffect(() => {
    if (!cfg.data) return;
    const d = cfg.data;
    setAvail({ enabled: d.enabled, workspaceMode: d.workspaceMode, maxRetentionDays: String(d.maxRetentionDays), minIntervalSeconds: String(d.minIntervalSeconds) });
    setProv({
      tileProvider: d.tileProvider,
      tileUrlTemplate: d.tileUrlTemplate ?? '',
      tileAttribution: d.tileAttribution ?? '',
      geocodingProvider: d.geocodingProvider,
      geocodingBaseUrl: d.geocodingBaseUrl ?? '',
      geocodingDailyLimit: String(d.geocodingDailyLimit),
      googleMapId: d.googleMapId ?? '',
      googlePlacesDailyLimit: String(d.googlePlacesDailyLimit ?? 1000),
      googleRoutesDailyLimit: String(d.googleRoutesDailyLimit ?? 500),
      // Empty: a quarter of a week of the platform limit. Missing from the answer: the server has no workspace limits yet.
      workspaceLimits: 'geocodingWorkspaceWeeklyLimit' in d,
      googlePlacesWorkspaceWeeklyLimit: String(d.googlePlacesWorkspaceWeeklyLimit ?? ''),
      googleRoutesWorkspaceWeeklyLimit: String(d.googleRoutesWorkspaceWeeklyLimit ?? ''),
      geocodingWorkspaceWeeklyLimit: String(d.geocodingWorkspaceWeeklyLimit ?? ''),
    });
  }, [cfg.data]);

  const run = async (fn: () => Promise<unknown>, ok: string) => {
    setErr(null);
    setMsg(null);
    try {
      await fn();
      setMsg(ok);
      await cfg.reload();
      await ws.reload();
    } catch (e: any) {
      setErr(e?.detail || e?.message || 'That did not work.');
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader title="Location Intelligence" hint="Workforce location tracking. Off everywhere until you enable it; workspaces then turn it on themselves and record only people covered by a policy who agreed to the disclosure." />
      {err && <p className="text-sm text-destructive">{err}</p>}
      {msg && <p className="text-sm text-success">{msg}</p>}
      <LoadState error={cfg.error} loading={cfg.loading} has={!!cfg.data} onRetry={cfg.reload}>
        {avail && prov && (
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
            <Panel title="Availability" hint="Who may use the module, and platform-wide limits">
              <div className="space-y-4">
                <Check name="Module enabled on the platform" checked={avail.enabled} disabled={!can('flags.manage')} onChange={(v) => setAvail({ ...avail, enabled: v })} />
                <Choice name="Workspaces" value={avail.workspaceMode} disabled={!can('flags.manage')} onChange={(v) => setAvail({ ...avail, workspaceMode: v })} options={[['SELECTED', 'Only workspaces allowed below'], ['ALL', 'All workspaces, except those blocked below']]} />
                <div className="grid grid-cols-2 gap-4">
                  <Field name="Longest retention (days)" type="number" value={avail.maxRetentionDays} disabled={!can('flags.manage')} onChange={(v) => setAvail({ ...avail, maxRetentionDays: v })} />
                  <Field name="Shortest reading interval (s)" type="number" value={avail.minIntervalSeconds} disabled={!can('flags.manage')} onChange={(v) => setAvail({ ...avail, minIntervalSeconds: v })} hint="Caps battery use and cost" />
                </div>
                {can('flags.manage') && (
                  <Button onClick={() => run(() => platformLocationApi.availability({ enabled: avail.enabled, workspaceMode: avail.workspaceMode, maxRetentionDays: Number(avail.maxRetentionDays), minIntervalSeconds: Number(avail.minIntervalSeconds) }), 'Availability saved')}>
                    Save availability
                  </Button>
                )}
              </div>
            </Panel>

            <Panel title="Map and address providers" hint="Interchangeable. Credentials are stored encrypted and never sent to browsers">
              <div className="space-y-4">
                <Choice
                  name="Base map"
                  value={prov.tileProvider}
                  disabled={!can('integrations.manage')}
                  onChange={(v) => setProv({ ...prov, tileProvider: v })}
                  options={[['NONE', 'None (plain grid)'], ['XYZ', 'XYZ raster tiles (OpenStreetMap-compatible or commercial)'], ['GOOGLE_MAPS', cfg.data.google?.canSelectMap ? 'Google Maps' : 'Google Maps (integration not ready)']]}
                  hint={prov.tileProvider === 'GOOGLE_MAPS' ? 'Uses the browser key of the Google Maps integration. Restrict it to your app’s web addresses and the Maps JavaScript API in Google Cloud.' : undefined}
                />
                <GoogleStatus google={cfg.data.google} />
                {prov.tileProvider === 'GOOGLE_MAPS' && (
                  <>
                    <Field name="Map ID (optional)" value={prov.googleMapId} placeholder="From Google Cloud → Map Management" disabled={!can('integrations.manage')} onChange={(v) => setProv({ ...prov, googleMapId: v })} hint="Needed for styled maps, dark mode and advanced markers" />
                    <div className="grid grid-cols-2 gap-4">
                      <Field name="Place searches per day" type="number" value={prov.googlePlacesDailyLimit} disabled={!can('integrations.manage')} onChange={(v) => setProv({ ...prov, googlePlacesDailyLimit: v })} />
                      <Field name="Estimated routes per day" type="number" value={prov.googleRoutesDailyLimit} disabled={!can('integrations.manage')} onChange={(v) => setProv({ ...prov, googleRoutesDailyLimit: v })} />
                      {prov.workspaceLimits && (
                        <>
                          <Field name="Place searches per workspace, per week" type="number" value={prov.googlePlacesWorkspaceWeeklyLimit} placeholder="A quarter of a week’s total" disabled={!can('integrations.manage')} onChange={(v) => setProv({ ...prov, googlePlacesWorkspaceWeeklyLimit: v })} hint="Resets Monday 00:00 UTC, so that one workspace cannot use up everybody’s searches" />
                          <Field name="Estimated routes per workspace, per week" type="number" value={prov.googleRoutesWorkspaceWeeklyLimit} placeholder="A quarter of a week’s total" disabled={!can('integrations.manage')} onChange={(v) => setProv({ ...prov, googleRoutesWorkspaceWeeklyLimit: v })} />
                        </>
                      )}
                    </div>
                    <p className="text-xs text-muted-foreground">If Google cannot load, maps fall back to the XYZ tiles below when they are set.</p>
                  </>
                )}
                {(prov.tileProvider === 'XYZ' || prov.tileProvider === 'GOOGLE_MAPS') && (
                  <>
                    <Field name="Tile URL" value={prov.tileUrlTemplate} placeholder="https://tiles.example.com/{z}/{x}/{y}.png" disabled={!can('integrations.manage')} onChange={(v) => setProv({ ...prov, tileUrlTemplate: v })} hint="Use a tile service you have the right to use in production. Browsers load these tiles directly." />
                    <Field name="Attribution" value={prov.tileAttribution} placeholder="© OpenStreetMap contributors" disabled={!can('integrations.manage')} onChange={(v) => setProv({ ...prov, tileAttribution: v })} />
                  </>
                )}
                <Choice name="Reverse geocoding" value={prov.geocodingProvider} disabled={!can('integrations.manage')} onChange={(v) => setProv({ ...prov, geocodingProvider: v })} options={[['NONE', 'Off'], ['NOMINATIM', 'Nominatim-compatible server'], ['GOOGLE_MAPS', 'Google Maps (key from Integrations)']]} />
                {prov.geocodingProvider === 'NOMINATIM' && (
                  <>
                    <Field name="Server URL" value={prov.geocodingBaseUrl} placeholder="https://nominatim.example.com" disabled={!can('integrations.manage')} onChange={(v) => setProv({ ...prov, geocodingBaseUrl: v })} />
                    <Field name="API key (optional)" type="password" value={apiKey} placeholder={cfg.data.hasGeocodingApiKey ? 'Saved — leave empty to keep' : 'Not set'} disabled={!can('integrations.manage')} onChange={setApiKey} />
                  </>
                )}
                <Field name="Address lookups per day" type="number" value={prov.geocodingDailyLimit} disabled={!can('integrations.manage')} onChange={(v) => setProv({ ...prov, geocodingDailyLimit: v })} hint="Lookups stop for the day at this limit; results are cached" />
                {prov.workspaceLimits && (
                  <Field name="Address lookups per workspace, per week" type="number" value={prov.geocodingWorkspaceWeeklyLimit} placeholder="A quarter of a week’s total" disabled={!can('integrations.manage')} onChange={(v) => setProv({ ...prov, geocodingWorkspaceWeeklyLimit: v })} hint="Resets Monday 00:00 UTC. Leave empty for a quarter of a week’s total" />
                )}
                {can('integrations.manage') && (
                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      onClick={() =>
                        run(
                          () =>
                            platformLocationApi.providers({
                              tileProvider: prov.tileProvider,
                              tileUrlTemplate: prov.tileUrlTemplate || null,
                              tileAttribution: prov.tileAttribution || null,
                              geocodingProvider: prov.geocodingProvider,
                              geocodingBaseUrl: prov.geocodingBaseUrl || null,
                              geocodingDailyLimit: Number(prov.geocodingDailyLimit),
                              googleMapId: prov.googleMapId || null,
                              googlePlacesDailyLimit: Number(prov.googlePlacesDailyLimit),
                              googleRoutesDailyLimit: Number(prov.googleRoutesDailyLimit),
                              ...(prov.workspaceLimits
                                ? {
                                    googlePlacesWorkspaceWeeklyLimit: limitOrNull(prov.googlePlacesWorkspaceWeeklyLimit),
                                    googleRoutesWorkspaceWeeklyLimit: limitOrNull(prov.googleRoutesWorkspaceWeeklyLimit),
                                    geocodingWorkspaceWeeklyLimit: limitOrNull(prov.geocodingWorkspaceWeeklyLimit),
                                  }
                                : {}),
                              ...(apiKey ? { geocodingApiKey: apiKey } : {}),
                            }).then(() => setApiKey('')),
                          'Providers saved',
                        )
                      }
                    >
                      Save providers
                    </Button>
                    <Button variant="outline" onClick={async () => { const r = await platformLocationApi.testGeocoding(); setTest(`${r.ok ? 'Working' : 'Failed'}: ${r.label ?? r.detail}`); }}>
                      Test address lookup
                    </Button>
                    {test && <span className="text-xs text-muted-foreground">{test}</span>}
                  </div>
                )}
                {can('integrations.manage') && cfg.data.google?.isEnabled && (
                  <div className="space-y-2 pt-2 border-t border-border">
                    <p className="text-sm font-medium">Test Google services</p>
                    <div className="flex flex-wrap gap-2">
                      {['MAPS_JS', 'GEOCODING', 'PLACES', 'ROUTES'].filter((s) => cfg.data.google.enabledServices.includes(s)).map((s) => (
                        <Button key={s} variant="outline" size="sm" onClick={async () => { setGTests((t) => ({ ...t, [s]: 'Testing…' })); const r = await platformLocationApi.testGoogle(s).catch((e) => ({ ok: false, detail: e?.detail || e?.message || 'Failed' })); setGTests((t) => ({ ...t, [s]: `${r.ok ? 'Working' : 'Failed'}: ${r.detail}` })); }}>
                          {s.replace('_', ' ')}
                        </Button>
                      ))}
                    </div>
                    {Object.entries(gTests).map(([k, v]) => <p key={k} className="text-xs text-muted-foreground">{k.replace('_', ' ')} — {v}</p>)}
                  </div>
                )}
              </div>
            </Panel>
          </div>
        )}
      </LoadState>

      {usage.data && (
        <Panel title="Usage and health" actions={can('flags.manage') ? <Button variant="outline" size="sm" onClick={() => run(() => platformLocationApi.runRetention(), 'Retention sweep finished')}>Run retention now</Button> : undefined}>
          <dl className="grid grid-cols-2 md:grid-cols-4 gap-x-6">
            <Stat name="Workspaces using it" value={usage.data.workspacesUsingModule} />
            <Stat name="Readings, 24 h" value={usage.data.readingsLast24h.toLocaleString()} />
            <Stat name="People synced, 24 h" value={usage.data.peopleSyncedLast24h} />
            <Stat name="Stored readings" value={`≈ ${usage.data.readingsStoredEstimate.toLocaleString()}`} note={bytes(usage.data.pointsTableBytes)} />
          </dl>
          <div className="mt-4">
            <Facts
              items={[
                ['Last reading received', usage.data.lastReadingReceivedAt ? new Date(usage.data.lastReadingReceivedAt).toLocaleString() : 'Never'],
                ['Open place visits', usage.data.openVisits],
                [
                  'Last retention sweep',
                  usage.data.retention
                    ? `${new Date(usage.data.retention.at).toLocaleString()} · ${usage.data.retention.pointsDeleted} readings, ${usage.data.retention.visitsDeleted} visits, ${usage.data.retention.stampsPurged} stamps purged${usage.data.retention.legalHoldSkippedWorkspaces ? ` · ${usage.data.retention.legalHoldSkippedWorkspaces} on legal hold` : ''}${usage.data.retention.unresolvedWorkspaces ? ` · ${usage.data.retention.unresolvedWorkspaces} unresolved skipped` : ''}`
                    : 'Not run since the server started',
                ],
                ...perApi(usage.data.providerUsage),
              ]}
            />
          </div>
          <p className="mt-3 text-xs text-muted-foreground">Costs depend on your providers’ prices, which are not configured here; use the call counts above with your provider’s billing.</p>
        </Panel>
      )}

      <Panel title="Workspace access" hint={cfg.data?.workspaceMode === 'ALL' ? 'All workspaces may use the module unless blocked' : 'Only workspaces you allow may use the module'}>
        <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search workspaces" aria-label="Search workspaces" className="mb-4 h-9 w-full max-w-sm rounded-lg border border-input-border bg-input px-3 text-sm" />
        <LoadState error={ws.error} loading={ws.loading} has={!!ws.data} onRetry={ws.reload}>
          <ul className="divide-y divide-border">
            {(ws.data?.workspaces ?? []).map((w: any) => (
              <li key={w.id} className="py-3 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-sm truncate">{w.name}</p>
                  <p className="text-xs text-muted-foreground">
                    {w.allowed ? 'Allowed' : 'Not allowed'} · {w.enabledByWorkspace ? 'turned on by the workspace' : 'off in the workspace'} · {w.peopleWithData} people with data
                  </p>
                </div>
                {can('flags.manage') && (
                  <Button variant={w.allowed ? 'outline' : 'primary'} size="sm" onClick={() => run(() => platformLocationApi.setWorkspace(w.id, !w.allowed), w.allowed ? `${w.name} blocked` : `${w.name} allowed`)}>
                    {w.allowed ? 'Block' : 'Allow'}
                  </Button>
                )}
              </li>
            ))}
          </ul>
        </LoadState>
      </Panel>
    </div>
  );
}

function GoogleStatus({ google }: { google?: { isEnabled: boolean; enabledServices: string[]; hasServerKey: boolean; hasBrowserKey: boolean } }) {
  if (!google) return null;
  return (
    <div className="rounded-lg border border-border p-3 text-xs text-muted-foreground space-y-1">
      <p className="text-sm text-foreground">Google Maps integration: {google.isEnabled ? 'on' : 'off'}</p>
      <p>Services: {google.enabledServices.length ? google.enabledServices.join(', ').replace(/_/g, ' ') : 'none'} · server key {google.hasServerKey ? 'set' : 'missing'} · browser key {google.hasBrowserKey ? 'set' : 'missing'}</p>
      <p>Keys are managed in one place: <a href="/super-admin/integrations" className="text-primary-ink hover:underline">Integrations → Google Maps Platform</a>.</p>
    </div>
  );
}

const API_NAME: Record<string, string> = {
  REVERSE_GEOCODE: 'Address lookups',
  MAP_LOAD: 'Google map loads',
  PLACES_AUTOCOMPLETE: 'Google place searches',
  PLACE_DETAILS: 'Google place details',
  ROUTES: 'Google estimated routes',
};

/** Calls and failures over 30 days, one row per provider and API. */
function perApi(rows: Array<{ provider: string; kind: string; calls: number; failures: number }>): Array<[string, React.ReactNode]> {
  const sum = new Map<string, { calls: number; failures: number }>();
  rows.forEach((r) => {
    const k = `${r.provider}|${r.kind}`;
    const v = sum.get(k) ?? { calls: 0, failures: 0 };
    v.calls += r.calls;
    v.failures += r.failures;
    sum.set(k, v);
  });
  if (!sum.size) return [['Provider calls, 30 days', 'None']];
  return Array.from(sum.entries()).map(([k, v]) => {
    const [provider, kind] = k.split('|');
    return [`${API_NAME[kind] ?? kind} (${provider === 'GOOGLE_MAPS' ? 'Google' : provider.toLowerCase()}), 30 days`, `${v.calls} calls · ${v.failures} failed`];
  });
}
