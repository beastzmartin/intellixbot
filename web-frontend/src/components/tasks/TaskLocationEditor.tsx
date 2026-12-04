'use client';

import React, { useEffect, useId, useState } from 'react';
import { Building2, Crosshair, Loader2, MapPin, Plus, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { LocationPinPickerMap, LocationVerificationConfigValue } from './LocationPinPickerMap';
import {
  LOCATION_LIMITS,
  LocationPolicyInput,
  LocationSiteInput,
  MODE_OPTIONS,
  SavedLocation,
  captureBrowserLocation,
  isEnforcedMode,
  taskLocationApi,
} from '@/lib/tasks/task-location';

interface Props {
  workspaceId: string;
  value: LocationPolicyInput;
  onChange: (next: LocationPolicyInput) => void;
  disabled?: boolean;
}

const fieldCls = 'w-full h-8 px-2.5 rounded-lg border border-border bg-input text-xs';

function toPicker(p: LocationPolicyInput): LocationVerificationConfigValue {
  return {
    enabled: true,
    latitude: p.site?.latitude ?? null,
    longitude: p.site?.longitude ?? null,
    radiusMeters: p.site?.radiusMeters ?? LOCATION_LIMITS.radius.default,
    maxAccuracyMeters: p.maxAccuracyMeters,
    locationLabel: p.site?.name || '',
    address: p.site?.address || '',
    instructions: p.instructions || '',
  };
}

/**
 * Location rules for a task: mode, the site (current location, map pin,
 * address search, manual coordinates or a saved location), optional
 * checkpoints and verification thresholds. The server validates and clamps
 * everything again.
 */
export function TaskLocationEditor({ workspaceId, value, onChange, disabled = false }: Props) {
  const id = useId();
  const [saved, setSaved] = useState<SavedLocation[]>([]);
  const [savedError, setSavedError] = useState<string | null>(null);
  const [capturingCp, setCapturingCp] = useState<number | null>(null);
  const [cpMessage, setCpMessage] = useState<string | null>(null);

  useEffect(() => {
    if (!workspaceId || value.mode === 'NONE') return;
    let live = true;
    taskLocationApi
      .listSaved(workspaceId)
      .then((rows) => live && setSaved(rows))
      .catch(() => live && setSavedError('Saved locations could not be loaded.'));
    return () => {
      live = false;
    };
  }, [workspaceId, value.mode]);

  const set = (patch: Partial<LocationPolicyInput>) => onChange({ ...value, ...patch });
  const setSite = (patch: Partial<LocationSiteInput>) =>
    set({ site: { latitude: null, longitude: null, radiusMeters: LOCATION_LIMITS.radius.default, ...(value.site || {}), ...patch } });

  const fromSaved = (s: SavedLocation): LocationSiteInput => ({
    savedLocationId: s.id,
    name: s.name,
    address: s.address,
    latitude: s.latitude,
    longitude: s.longitude,
    radiusMeters: s.defaultRadiusMeters,
  });

  const setCheckpoint = (i: number, patch: Partial<LocationSiteInput>) =>
    set({ checkpoints: value.checkpoints.map((c, j) => (j === i ? { ...c, ...patch } : c)) });

  const captureForCheckpoint = async (i: number) => {
    setCapturingCp(i);
    setCpMessage(null);
    const c = await captureBrowserLocation();
    setCapturingCp(null);
    if (c.kind === 'reading') setCheckpoint(i, { latitude: c.latitude, longitude: c.longitude, savedLocationId: null });
    else setCpMessage(c.kind === 'denied' ? 'Location permission was denied in this browser.' : c.reason);
  };

  return (
    <div className="space-y-3">
      <div>
        <label htmlFor={`${id}-mode`} className="mb-1 block text-xs font-medium text-foreground">
          Location requirement
        </label>
        <select
          id={`${id}-mode`}
          value={value.mode}
          disabled={disabled}
          onChange={(e) => set({ mode: e.target.value as LocationPolicyInput['mode'] })}
          className={fieldCls}
        >
          {MODE_OPTIONS.map((m) => (
            <option key={m.value} value={m.value}>
              {m.label}
            </option>
          ))}
        </select>
        <p className="mt-1 text-[11px] text-muted-foreground">{MODE_OPTIONS.find((m) => m.value === value.mode)?.hint}</p>
      </div>

      {value.mode !== 'NONE' && (
        <>
          <div>
            <label htmlFor={`${id}-saved`} className="mb-1 flex items-center gap-1.5 text-xs font-medium text-foreground">
              <Building2 className="h-3.5 w-3.5" aria-hidden /> Saved location
            </label>
            <select
              id={`${id}-saved`}
              value={value.site?.savedLocationId || ''}
              disabled={disabled}
              onChange={(e) => {
                const s = saved.find((x) => x.id === e.target.value);
                if (s) set({ site: fromSaved(s) });
                else setSite({ savedLocationId: null });
              }}
              className={fieldCls}
            >
              <option value="">Pick on the map instead</option>
              {saved.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                  {s.address ? ` · ${s.address}` : ''}
                </option>
              ))}
            </select>
            {savedError && <p className="mt-1 text-[11px] text-destructive">{savedError}</p>}
            {value.site?.savedLocationId && (
              <p className="mt-1 text-[11px] text-muted-foreground">
                The task keeps its own copy of this location. Editing or archiving the saved location later does not change this task.
              </p>
            )}
          </div>

          <LocationPinPickerMap
            value={toPicker(value)}
            disabled={disabled}
            onChange={(cfg) => {
              const moved = cfg.latitude !== value.site?.latitude || cfg.longitude !== value.site?.longitude;
              onChange({
                ...value,
                site: {
                  ...(value.site || {}),
                  latitude: cfg.latitude ?? null,
                  longitude: cfg.longitude ?? null,
                  radiusMeters: Number(cfg.radiusMeters) || LOCATION_LIMITS.radius.default,
                  name: cfg.locationLabel || null,
                  address: cfg.address || null,
                  savedLocationId: moved ? null : value.site?.savedLocationId ?? null,
                },
                maxAccuracyMeters: Number(cfg.maxAccuracyMeters) || LOCATION_LIMITS.accuracy.default,
                instructions: cfg.instructions || null,
              });
            }}
          />

          {isEnforcedMode(value.mode) && (
            <div className="space-y-2 rounded-lg border border-border p-3">
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <div>
                  <label htmlFor={`${id}-age`} className="mb-1 block text-xs font-medium text-foreground">
                    Oldest reading accepted (seconds)
                  </label>
                  <input
                    id={`${id}-age`}
                    type="number"
                    min={LOCATION_LIMITS.age.min}
                    max={LOCATION_LIMITS.age.max}
                    value={value.maxReadingAgeSeconds}
                    disabled={disabled}
                    onChange={(e) => set({ maxReadingAgeSeconds: Number(e.target.value) })}
                    className={fieldCls}
                  />
                </div>
              </div>
              <label className="flex items-start gap-2 text-xs">
                <input type="checkbox" checked={value.requireMobileDevice} disabled={disabled} onChange={(e) => set({ requireMobileDevice: e.target.checked })} className="mt-0.5" />
                <span>
                  Only accept readings from the mobile app
                  <span className="block text-[11px] text-muted-foreground">Browser readings are refused and the assignee is asked to use their phone.</span>
                </span>
              </label>
              <label className="flex items-start gap-2 text-xs">
                <input type="checkbox" checked={value.allowOfflinePending} disabled={disabled} onChange={(e) => set({ allowOfflinePending: e.target.checked })} className="mt-0.5" />
                <span>
                  Accept late readings taken offline for review
                  <span className="block text-[11px] text-muted-foreground">They are recorded as pending, never as verified, until a reviewer accepts them.</span>
                </span>
              </label>
            </div>
          )}

          {isEnforcedMode(value.mode) && (
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-foreground">Checkpoints ({value.checkpoints.length})</span>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={disabled || value.checkpoints.length >= LOCATION_LIMITS.checkpoints}
                  onClick={() =>
                    set({
                      checkpoints: [
                        ...value.checkpoints,
                        { id: `cp_${Date.now().toString(36)}`, name: `Checkpoint ${value.checkpoints.length + 1}`, latitude: null, longitude: null, radiusMeters: 50, required: true },
                      ],
                    })
                  }
                >
                  <Plus className="mr-1 h-3.5 w-3.5" aria-hidden /> Add checkpoint
                </Button>
              </div>
              {value.checkpoints.length > 0 && (
                <p className="text-[11px] text-muted-foreground">Required checkpoints must be verified on site before the task can be completed.</p>
              )}
              {cpMessage && <p className="text-[11px] text-destructive">{cpMessage}</p>}
              {value.checkpoints.map((c, i) => (
                <div key={c.id || i} className="space-y-2 rounded-lg border border-border p-2.5">
                  <div className="flex items-center gap-2">
                    <MapPin className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden />
                    <input
                      aria-label={`Checkpoint ${i + 1} name`}
                      value={c.name || ''}
                      disabled={disabled}
                      onChange={(e) => setCheckpoint(i, { name: e.target.value })}
                      className={fieldCls}
                    />
                    <button
                      type="button"
                      aria-label={`Remove checkpoint ${i + 1}`}
                      disabled={disabled}
                      onClick={() => set({ checkpoints: value.checkpoints.filter((_, j) => j !== i) })}
                      className="rounded p-1 text-muted-foreground hover:text-destructive"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                    <input aria-label={`Checkpoint ${i + 1} latitude`} type="number" step="any" placeholder="Latitude" value={c.latitude ?? ''} disabled={disabled} onChange={(e) => setCheckpoint(i, { latitude: e.target.value === '' ? null : Number(e.target.value), savedLocationId: null })} className={fieldCls} />
                    <input aria-label={`Checkpoint ${i + 1} longitude`} type="number" step="any" placeholder="Longitude" value={c.longitude ?? ''} disabled={disabled} onChange={(e) => setCheckpoint(i, { longitude: e.target.value === '' ? null : Number(e.target.value), savedLocationId: null })} className={fieldCls} />
                    <input aria-label={`Checkpoint ${i + 1} radius in meters`} type="number" min={LOCATION_LIMITS.radius.min} max={LOCATION_LIMITS.radius.max} placeholder="Radius m" value={c.radiusMeters} disabled={disabled} onChange={(e) => setCheckpoint(i, { radiusMeters: Number(e.target.value) })} className={fieldCls} />
                    <select
                      aria-label={`Checkpoint ${i + 1} saved location`}
                      value={c.savedLocationId || ''}
                      disabled={disabled}
                      onChange={(e) => {
                        const s = saved.find((x) => x.id === e.target.value);
                        if (s) setCheckpoint(i, { ...fromSaved(s), name: c.name || s.name });
                      }}
                      className={fieldCls}
                    >
                      <option value="">Saved…</option>
                      {saved.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="flex flex-wrap items-center gap-3">
                    <Button type="button" size="sm" variant="ghost" disabled={disabled || capturingCp !== null} onClick={() => void captureForCheckpoint(i)}>
                      {capturingCp === i ? <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" aria-hidden /> : <Crosshair className="mr-1 h-3.5 w-3.5" aria-hidden />}
                      Use my current location
                    </Button>
                    <label className="flex items-center gap-1.5 text-xs">
                      <input type="checkbox" checked={c.required !== false} disabled={disabled} onChange={(e) => setCheckpoint(i, { required: e.target.checked })} />
                      Required
                    </label>
                  </div>
                </div>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}
