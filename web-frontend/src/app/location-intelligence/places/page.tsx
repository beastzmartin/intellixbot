'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Archive, Plus, RotateCcw, Undo2 } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/Button';
import { GeoMap, MapPlace } from '@/components/location-intel/GeoMap';
import { inputCls, useLocationModule } from '@/components/location-intel/LocationShell';
import { GooglePlaceSearch } from '@/components/location-intel/GooglePlaceSearch';
import { useGoogleState } from '@/lib/location-intel/google-loader';
import { DAY_SHORT, locationApi, Place } from '@/lib/location-intel/api';

const KINDS: Array<[string, string]> = [
  ['HEAD_OFFICE', 'Head office'],
  ['OFFICE', 'Office'],
  ['BRANCH', 'Branch'],
  ['WAREHOUSE', 'Warehouse'],
  ['CLIENT_SITE', 'Client site'],
  ['PROJECT_SITE', 'Project site'],
  ['CONSTRUCTION_SITE', 'Construction site'],
  ['SERVICE_LOCATION', 'Service location'],
  ['RETAIL_OUTLET', 'Retail outlet'],
  ['REMOTE_AUTHORIZED', 'Authorized remote zone'],
  ['OTHER', 'Other'],
];

interface Draft {
  id?: string;
  version?: number;
  name: string;
  kind: string;
  referenceCode: string;
  status: string;
  address: string;
  googlePlaceId: string | null;
  shape: 'CIRCLE' | 'POLYGON';
  latitude: number | null;
  longitude: number | null;
  radiusMeters: number;
  polygon: Array<[number, number]>;
  geofenceEnabled: boolean;
  notifyOnEntry: boolean;
  notifyOnExit: boolean;
  notifyOnDwell: boolean;
  dwellMinutes: string;
  minAccuracyMeters: string;
  hoursOn: boolean;
  days: number[];
  start: string;
  end: string;
}

const blank = (): Draft => ({
  name: '',
  kind: 'OFFICE',
  referenceCode: '',
  status: 'ACTIVE',
  address: '',
  googlePlaceId: null,
  shape: 'CIRCLE',
  latitude: null,
  longitude: null,
  radiusMeters: 150,
  polygon: [],
  geofenceEnabled: true,
  notifyOnEntry: false,
  notifyOnExit: false,
  notifyOnDwell: false,
  dwellMinutes: '',
  minAccuracyMeters: '',
  hoursOn: false,
  days: [1, 2, 3, 4, 5],
  start: '09:00',
  end: '18:00',
});

const fromPlace = (p: Place): Draft => ({
  id: p.id,
  version: p.version,
  name: p.name,
  kind: p.kind,
  referenceCode: p.referenceCode ?? '',
  status: p.status ?? 'ACTIVE',
  address: p.address ?? '',
  googlePlaceId: p.googlePlaceId ?? null,
  shape: p.shape,
  latitude: p.latitude,
  longitude: p.longitude,
  radiusMeters: p.radiusMeters,
  polygon: p.polygon ?? [],
  geofenceEnabled: p.geofenceEnabled,
  notifyOnEntry: p.notifyOnEntry,
  notifyOnExit: p.notifyOnExit,
  notifyOnDwell: p.notifyOnDwell,
  dwellMinutes: p.dwellMinutes ? String(p.dwellMinutes) : '',
  minAccuracyMeters: p.minAccuracyMeters ? String(p.minAccuracyMeters) : '',
  hoursOn: !!p.workingHours?.windows.length,
  days: p.workingHours ? Array.from(new Set(p.workingHours.windows.map((w) => w.day))) : [1, 2, 3, 4, 5],
  start: p.workingHours?.windows[0]?.start ?? '09:00',
  end: p.workingHours?.windows[0]?.end ?? '18:00',
});

export default function PlacesPage() {
  const { workspaceId, config, can, map } = useLocationModule();
  const canManage = can('location_intel.places_manage');
  // Google place results may be shown only on a Google map: hide search if Google failed to load here
  const googleState = useGoogleState();
  const [places, setPlaces] = useState<Place[]>([]);
  const [showArchived, setShowArchived] = useState(false);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      setPlaces(await locationApi.places(workspaceId, showArchived));
    } catch (e: any) {
      setError(e?.detail || e?.message || 'Places could not be loaded.');
    }
  }, [workspaceId, showArchived]);

  useEffect(() => {
    void load();
  }, [load]);

  const save = async () => {
    if (!draft) return;
    setBusy(true);
    setError(null);
    const body: Record<string, unknown> = {
      name: draft.name.trim(),
      kind: draft.kind,
      referenceCode: draft.referenceCode.trim() || null,
      status: draft.status,
      address: draft.address.trim() || null,
      googlePlaceId: draft.googlePlaceId,
      shape: draft.shape,
      geofenceEnabled: draft.geofenceEnabled,
      notifyOnEntry: draft.notifyOnEntry,
      notifyOnExit: draft.notifyOnExit,
      notifyOnDwell: draft.notifyOnDwell,
      dwellMinutes: draft.dwellMinutes ? Number(draft.dwellMinutes) : null,
      minAccuracyMeters: draft.minAccuracyMeters ? Number(draft.minAccuracyMeters) : null,
      workingHours: draft.hoursOn && draft.days.length ? { windows: draft.days.map((day) => ({ day, start: draft.start, end: draft.end })) } : null,
    };
    if (draft.shape === 'CIRCLE') Object.assign(body, { latitude: draft.latitude, longitude: draft.longitude, radiusMeters: draft.radiusMeters });
    else body.polygon = draft.polygon;
    if (draft.version) body.version = draft.version;
    try {
      if (draft.id) await locationApi.updatePlace(workspaceId, draft.id, body);
      else await locationApi.createPlace(workspaceId, body);
      setDraft(null);
      await load();
    } catch (e: any) {
      setError(e?.detail || e?.message || 'The place could not be saved.');
    } finally {
      setBusy(false);
    }
  };

  const archive = async (p: Place, archived: boolean) => {
    try {
      await locationApi.updatePlace(workspaceId, p.id, { archived, version: p.version });
      await load();
    } catch (e: any) {
      setError(e?.detail || e?.message || 'The place could not be changed.');
    }
  };

  const mapPlaces: MapPlace[] = places
    .filter((p) => p.id !== draft?.id)
    .map((p) => ({ ...p, active: p.geofenceEnabled && !p.archivedAt }));
  if (draft && (draft.shape === 'POLYGON' ? draft.polygon.length : draft.latitude != null)) {
    mapPlaces.push({
      id: 'draft',
      name: draft.name || 'New place',
      shape: draft.shape,
      latitude: draft.latitude ?? draft.polygon[0]?.[0] ?? 0,
      longitude: draft.longitude ?? draft.polygon[0]?.[1] ?? 0,
      radiusMeters: draft.radiusMeters,
      polygon: draft.polygon,
      draft: true,
    });
  }
  const canSave = !!draft && draft.name.trim().length >= 2 && (draft.shape === 'CIRCLE' ? draft.latitude != null : draft.polygon.length >= 3);

  return (
    <div className="grid grid-cols-1 lg:grid-cols-[360px_minmax(0,1fr)] h-[calc(100vh-164px)] min-h-[560px]">
      <aside className="border-r border-border flex flex-col min-h-0">
        {draft ? (
          <div className="flex-1 overflow-y-auto p-4 space-y-4">
            <h2 className="text-[14px] font-medium text-foreground">{draft.id ? 'Edit place' : 'New place'}</h2>
            <Field label="Name"><input value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} className={cn(inputCls, 'w-full')} /></Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Kind">
                <select value={draft.kind} onChange={(e) => setDraft({ ...draft, kind: e.target.value })} className={cn(inputCls, 'w-full')}>
                  {KINDS.map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </select>
              </Field>
              <Field label="Shape">
                <select value={draft.shape} onChange={(e) => setDraft({ ...draft, shape: e.target.value as Draft['shape'] })} className={cn(inputCls, 'w-full')}>
                  <option value="CIRCLE">Circle</option>
                  <option value="POLYGON">Polygon</option>
                </select>
              </Field>
            </div>
            {map.places && googleState === 'ready' && (
              <Field label="Find with Google">
                <GooglePlaceSearch
                  workspaceId={workspaceId}
                  near={draft.latitude != null && draft.longitude != null ? { latitude: draft.latitude, longitude: draft.longitude } : null}
                  onPick={(p) =>
                    setDraft({
                      ...draft,
                      shape: draft.shape === 'POLYGON' && draft.polygon.length >= 3 ? 'POLYGON' : 'CIRCLE',
                      latitude: Number(p.latitude.toFixed(6)),
                      longitude: Number(p.longitude.toFixed(6)),
                      name: draft.name.trim() ? draft.name : p.name ?? draft.name,
                      address: p.address ?? draft.address,
                      googlePlaceId: p.placeId,
                    })
                  }
                />
              </Field>
            )}
            <div className="grid grid-cols-2 gap-3">
              <Field label="Reference code">
                <input value={draft.referenceCode} onChange={(e) => setDraft({ ...draft, referenceCode: e.target.value })} placeholder="e.g. HQ-BLR-01" className={cn(inputCls, 'w-full')} />
              </Field>
              <Field label="Site status">
                <select value={draft.status} onChange={(e) => setDraft({ ...draft, status: e.target.value })} className={cn(inputCls, 'w-full')}>
                  <option value="ACTIVE">Active</option>
                  <option value="SCHEDULED">Scheduled</option>
                  <option value="INACTIVE">Inactive</option>
                </select>
              </Field>
            </div>
            <Field label="Address"><input value={draft.address} onChange={(e) => setDraft({ ...draft, address: e.target.value })} className={cn(inputCls, 'w-full')} /></Field>
            {draft.shape === 'CIRCLE' ? (
              <>
                <p className="text-xs text-muted-foreground">{googleState === 'ready' ? 'Click the map to set the centre, then drag the circle or its edge to adjust it.' : 'Click the map to set the centre, or enter coordinates.'}</p>
                <div className="grid grid-cols-2 gap-3">
                  <Field label="Latitude"><input type="number" step="any" value={draft.latitude ?? ''} onChange={(e) => setDraft({ ...draft, latitude: e.target.value === '' ? null : Number(e.target.value) })} className={cn(inputCls, 'w-full tabular-nums')} /></Field>
                  <Field label="Longitude"><input type="number" step="any" value={draft.longitude ?? ''} onChange={(e) => setDraft({ ...draft, longitude: e.target.value === '' ? null : Number(e.target.value) })} className={cn(inputCls, 'w-full tabular-nums')} /></Field>
                </div>
                <Field label={`Radius · ${draft.radiusMeters} m`}>
                  <input type="range" min={20} max={5000} step={10} value={draft.radiusMeters} onChange={(e) => setDraft({ ...draft, radiusMeters: Number(e.target.value) })} className="w-full accent-[rgb(var(--primary-rgb))]" />
                </Field>
              </>
            ) : (
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs text-muted-foreground">Click the map to add corners · {draft.polygon.length} so far (at least 3)</p>
                <Button variant="ghost" size="sm" disabled={!draft.polygon.length} onClick={() => setDraft({ ...draft, polygon: draft.polygon.slice(0, -1) })}>
                  <Undo2 className="h-3.5 w-3.5" strokeWidth={1.5} /> Undo
                </Button>
              </div>
            )}
            <fieldset className="space-y-2 pt-2 border-t border-border">
              <legend className="text-xs text-muted-foreground pt-3">Geofence</legend>
              <Toggle label="Detect arrivals and departures" checked={draft.geofenceEnabled} onChange={(v) => setDraft({ ...draft, geofenceEnabled: v })} />
              <Toggle label="Notify managers on arrival" checked={draft.notifyOnEntry} onChange={(v) => setDraft({ ...draft, notifyOnEntry: v })} disabled={!draft.geofenceEnabled} />
              <Toggle label="Notify managers on departure" checked={draft.notifyOnExit} onChange={(v) => setDraft({ ...draft, notifyOnExit: v })} disabled={!draft.geofenceEnabled} />
              <Toggle label="Notify on a long stay" checked={draft.notifyOnDwell} onChange={(v) => setDraft({ ...draft, notifyOnDwell: v })} disabled={!draft.geofenceEnabled} />
              <div className="grid grid-cols-2 gap-3 pt-1">
                <Field label="Long stay after (min)"><input type="number" min={1} value={draft.dwellMinutes} onChange={(e) => setDraft({ ...draft, dwellMinutes: e.target.value })} className={cn(inputCls, 'w-full')} /></Field>
                <Field label="Ignore readings worse than (m)"><input type="number" min={10} placeholder={`${config.config.maxAccuracyMeters}`} value={draft.minAccuracyMeters} onChange={(e) => setDraft({ ...draft, minAccuracyMeters: e.target.value })} className={cn(inputCls, 'w-full')} /></Field>
              </div>
            </fieldset>
            <fieldset className="space-y-2 pt-2 border-t border-border">
              <legend className="text-xs text-muted-foreground pt-3">Working hours</legend>
              <Toggle label="Mark visits outside working hours" checked={draft.hoursOn} onChange={(v) => setDraft({ ...draft, hoursOn: v })} />
              {draft.hoursOn && (
                <>
                  <div className="flex flex-wrap gap-1">
                    {DAY_SHORT.map((d, i) => (
                      <button key={d} type="button" aria-pressed={draft.days.includes(i)} onClick={() => setDraft({ ...draft, days: draft.days.includes(i) ? draft.days.filter((x) => x !== i) : [...draft.days, i].sort() })} className={cn('h-7 w-11 rounded-md text-xs border transition-colors', draft.days.includes(i) ? 'border-foreground/30 bg-surface-active text-foreground' : 'border-border text-muted-foreground')}>
                        {d}
                      </button>
                    ))}
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <Field label="From"><input type="time" value={draft.start} onChange={(e) => setDraft({ ...draft, start: e.target.value })} className={cn(inputCls, 'w-full')} /></Field>
                    <Field label="To"><input type="time" value={draft.end} onChange={(e) => setDraft({ ...draft, end: e.target.value })} className={cn(inputCls, 'w-full')} /></Field>
                  </div>
                </>
              )}
            </fieldset>
            {error && <p className="text-xs text-destructive">{error}</p>}
            <div className="flex gap-2 pt-2">
              <Button disabled={!canSave || busy} loading={busy} onClick={save}>Save place</Button>
              <Button variant="ghost" onClick={() => { setDraft(null); setError(null); }}>Cancel</Button>
            </div>
          </div>
        ) : (
          <>
            <div className="p-4 flex items-center justify-between gap-2 border-b border-border">
              <label className="text-xs text-muted-foreground inline-flex items-center gap-2">
                <input type="checkbox" checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} /> Show archived
              </label>
              {canManage && (
                <Button size="sm" onClick={() => setDraft(blank())}>
                  <Plus className="h-3.5 w-3.5" strokeWidth={1.5} /> New place
                </Button>
              )}
            </div>
            {error && <p className="px-4 py-2 text-xs text-destructive">{error}</p>}
            <ul className="flex-1 overflow-y-auto divide-y divide-border">
              {places.length === 0 && (
                <li className="px-4 py-10 text-[13px] text-muted-foreground leading-5">
                  No places yet. Places are offices, branches, warehouses and client or project sites. With a geofence on, arrivals, departures and visit times are recorded from tracked readings.
                </li>
              )}
              {places.map((p) => (
                <li key={p.id} className="px-4 py-3 flex items-start gap-3">
                  <div className="min-w-0 flex-1">
                    <button type="button" disabled={!canManage || !!p.archivedAt} onClick={() => setDraft(fromPlace(p))} className="text-[13px] text-foreground text-left hover:underline disabled:no-underline">
                      {p.name}
                    </button>
                    <p className="text-xs text-muted-foreground truncate">
                      {KINDS.find(([k]) => k === p.kind)?.[1] ?? p.kind} · {p.shape === 'CIRCLE' ? `${Math.round(p.radiusMeters)} m radius` : `${p.polygon?.length ?? 0}-corner area`}
                      {p.geofenceEnabled ? ' · geofence on' : ''}
                      {p.archivedAt ? ' · archived' : ''}
                    </p>
                  </div>
                  {canManage && (
                    <Button variant="ghost" size="icon" aria-label={p.archivedAt ? 'Restore place' : 'Archive place'} onClick={() => archive(p, !p.archivedAt)}>
                      {p.archivedAt ? <RotateCcw className="h-4 w-4" strokeWidth={1.5} /> : <Archive className="h-4 w-4" strokeWidth={1.5} />}
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          </>
        )}
      </aside>
      <section className="relative min-h-[420px]">
        <GeoMap
          map={map}
          places={mapPlaces}
          fitKey={`${places.length}:${showArchived}:${draft?.id ?? ''}`}
          onMapClick={
            draft
              ? (pt) =>
                  draft.shape === 'CIRCLE'
                    ? setDraft({ ...draft, latitude: Number(pt.latitude.toFixed(6)), longitude: Number(pt.longitude.toFixed(6)) })
                    : setDraft({ ...draft, polygon: [...draft.polygon, [Number(pt.latitude.toFixed(6)), Number(pt.longitude.toFixed(6))]] })
              : undefined
          }
          onDraftEdit={draft ? (patch) => setDraft({ ...draft, ...patch }) : undefined}
          ariaLabel="Places map"
          className="absolute inset-0 rounded-none border-0"
        />
      </section>
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block space-y-1">
      <span className="text-xs text-muted-foreground">{label}</span>
      {children}
    </label>
  );
}

function Toggle({ label, checked, onChange, disabled }: { label: string; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  return (
    <label className={cn('flex items-center gap-2 text-[13px] text-foreground', disabled && 'opacity-50')}>
      <input type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      {label}
    </label>
  );
}
