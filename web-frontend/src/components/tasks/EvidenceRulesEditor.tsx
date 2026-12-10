'use client';

import React, { useState } from 'react';
import { ChevronDown, ChevronRight, MapPin, Plus, Trash2 } from 'lucide-react';
import {
  SLOT_PRESETS,
  emptyRules,
  hasAnyRule,
  type EvidenceFieldType,
  type EvidenceRules,
} from '@/lib/tasks/evidence-rules';

interface Props {
  value: EvidenceRules | null;
  onChange: (next: EvidenceRules | null) => void;
}

const small = 'h-8 rounded-lg border border-border bg-input px-2.5 text-xs';
const label = 'flex items-center gap-2 text-xs text-foreground';

/**
 * Advanced completion evidence (GPS/geofence, photo slots, signature, form fields, capture age, approval).
 * Collapsed by default; the server validates everything again when the task is saved.
 */
export function EvidenceRulesEditor({ value, onChange }: Props) {
  const [open, setOpen] = useState(hasAnyRule(value));
  const r = value ?? emptyRules();
  const set = (patch: Partial<EvidenceRules>) => {
    const next = { ...r, ...patch };
    onChange(hasAnyRule(next) ? next : null);
  };
  const slotKeys = new Set(r.photoSlots.map((s) => s.key));

  const useMyLocation = () => {
    navigator.geolocation?.getCurrentPosition(
      (p) =>
        set({
          location: {
            required: true,
            geofence: {
              latitude: Number(p.coords.latitude.toFixed(6)),
              longitude: Number(p.coords.longitude.toFixed(6)),
              radiusMeters: r.location?.geofence?.radiusMeters ?? 150,
            },
            maxAccuracyMeters: r.location?.maxAccuracyMeters ?? null,
          },
        }),
      () => undefined,
      { enableHighAccuracy: true, timeout: 15_000 },
    );
  };

  return (
    <div className="space-y-3 rounded-lg border border-border p-3">
      <button
        type="button"
        className="flex w-full items-center gap-1.5 text-left text-xs font-semibold text-foreground"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        {open ? <ChevronDown className="h-3.5 w-3.5" aria-hidden /> : <ChevronRight className="h-3.5 w-3.5" aria-hidden />}
        More evidence rules
        {hasAnyRule(value) ? <span className="font-normal text-muted-foreground">· on</span> : null}
      </button>

      {open ? (
        <div className="space-y-4">
          {/* Location */}
          <fieldset className="space-y-2">
            <legend className="text-xs font-medium text-foreground">Location</legend>
            <label className={label}>
              <input
                type="checkbox"
                checked={Boolean(r.location?.required)}
                onChange={(e) =>
                  set({ location: e.target.checked ? { required: true, geofence: null, maxAccuracyMeters: null } : null })
                }
              />
              Require GPS location with the evidence
            </label>
            {r.location?.required ? (
              <div className="flex flex-wrap items-end gap-2 pl-5">
                <input
                  className={`${small} w-28`}
                  type="number"
                  step="any"
                  aria-label="Site latitude"
                  placeholder="Latitude"
                  value={r.location.geofence?.latitude ?? ''}
                  onChange={(e) =>
                    set({
                      location: {
                        ...r.location!,
                        geofence:
                          e.target.value === ''
                            ? null
                            : {
                                latitude: Number(e.target.value),
                                longitude: r.location!.geofence?.longitude ?? 0,
                                radiusMeters: r.location!.geofence?.radiusMeters ?? 150,
                              },
                      },
                    })
                  }
                />
                <input
                  className={`${small} w-28`}
                  type="number"
                  step="any"
                  aria-label="Site longitude"
                  placeholder="Longitude"
                  value={r.location.geofence?.longitude ?? ''}
                  disabled={!r.location.geofence}
                  onChange={(e) =>
                    set({ location: { ...r.location!, geofence: { ...r.location!.geofence!, longitude: Number(e.target.value) } } })
                  }
                />
                <input
                  className={`${small} w-24`}
                  type="number"
                  min={10}
                  max={50000}
                  aria-label="Allowed radius in metres"
                  placeholder="Radius m"
                  value={r.location.geofence?.radiusMeters ?? ''}
                  disabled={!r.location.geofence}
                  onChange={(e) =>
                    set({ location: { ...r.location!, geofence: { ...r.location!.geofence!, radiusMeters: Number(e.target.value) } } })
                  }
                />
                <button type="button" onClick={useMyLocation} className={`${small} inline-flex items-center gap-1 hover:bg-muted`}>
                  <MapPin className="h-3 w-3" aria-hidden /> Use my location
                </button>
                <input
                  className={`${small} w-32`}
                  type="number"
                  min={1}
                  aria-label="Maximum GPS accuracy in metres"
                  placeholder="Max accuracy m"
                  value={r.location.maxAccuracyMeters ?? ''}
                  onChange={(e) =>
                    set({ location: { ...r.location!, maxAccuracyMeters: e.target.value ? Number(e.target.value) : null } })
                  }
                />
              </div>
            ) : null}
          </fieldset>

          {/* Photos */}
          <fieldset className="space-y-2">
            <legend className="text-xs font-medium text-foreground">Photos</legend>
            <div className="flex flex-wrap gap-2">
              {(
                [
                  ['before_after', 'Before & after'],
                  ['selfie', 'Selfie at site'],
                  ['site_photo', 'Site photo'],
                ] as const
              ).map(([preset, text]) => {
                const slots = SLOT_PRESETS[preset];
                const on = slots.every((s) => slotKeys.has(s.key));
                return (
                  <button
                    key={preset}
                    type="button"
                    aria-pressed={on}
                    onClick={() =>
                      set({
                        photoSlots: on
                          ? r.photoSlots.filter((s) => !slots.some((p) => p.key === s.key))
                          : [...r.photoSlots.filter((s) => !slots.some((p) => p.key === s.key)), ...slots],
                      })
                    }
                    className={`rounded-md border px-2.5 py-1 text-xs ${on ? 'border-primary bg-primary/10 text-primary' : 'border-border'}`}
                  >
                    {text}
                  </button>
                );
              })}
            </div>
            {r.photoSlots.map((slot, i) => (
              <div key={slot.key} className="flex flex-wrap items-center gap-3 pl-1 text-xs">
                <span className="min-w-28 font-medium">{slot.label}</span>
                <label className={label}>
                  <input
                    type="checkbox"
                    checked={slot.liveCaptureOnly}
                    disabled={slot.selfie}
                    onChange={(e) =>
                      set({ photoSlots: r.photoSlots.map((s, j) => (j === i ? { ...s, liveCaptureOnly: e.target.checked } : s)) })
                    }
                  />
                  Camera only
                </label>
                <label className={label}>
                  Count
                  <input
                    className={`${small} w-14`}
                    type="number"
                    min={1}
                    max={20}
                    value={slot.minCount}
                    aria-label={`${slot.label} minimum count`}
                    onChange={(e) =>
                      set({
                        photoSlots: r.photoSlots.map((s, j) =>
                          j === i ? { ...s, minCount: Math.max(1, Math.min(20, Number(e.target.value) || 1)) } : s,
                        ),
                      })
                    }
                  />
                </label>
              </div>
            ))}
          </fieldset>

          {/* Signature */}
          <label className={label}>
            <input
              type="checkbox"
              checked={Boolean(r.signature?.required)}
              onChange={(e) => set({ signature: e.target.checked ? { required: true, label: 'Customer signature' } : null })}
            />
            Require a signature
          </label>

          {/* Form fields */}
          <fieldset className="space-y-2">
            <legend className="text-xs font-medium text-foreground">Questions to answer</legend>
            {r.formFields.map((f, i) => (
              <div key={i} className="flex flex-wrap items-center gap-2">
                <input
                  className={`${small} w-40`}
                  aria-label="Question label"
                  placeholder="Label, e.g. Meter reading"
                  value={f.label}
                  onChange={(e) => {
                    const lbl = e.target.value;
                    const key =
                      lbl
                        .toLowerCase()
                        .replace(/[^a-z0-9]+/g, '_')
                        .replace(/^_+|_+$/g, '')
                        .replace(/^(\d)/, 'f_$1')
                        .slice(0, 40) || `field_${i + 1}`;
                    set({ formFields: r.formFields.map((x, j) => (j === i ? { ...x, label: lbl, key } : x)) });
                  }}
                />
                <select
                  className={small}
                  aria-label="Answer type"
                  value={f.type}
                  onChange={(e) =>
                    set({
                      formFields: r.formFields.map((x, j) =>
                        j === i ? { ...x, type: e.target.value as EvidenceFieldType, options: e.target.value === 'select' ? x.options ?? [] : undefined } : x,
                      ),
                    })
                  }
                >
                  <option value="text">Text</option>
                  <option value="number">Number</option>
                  <option value="boolean">Yes / no</option>
                  <option value="select">Choice</option>
                  <option value="date">Date</option>
                </select>
                {f.type === 'select' ? (
                  <input
                    className={`${small} w-48`}
                    aria-label="Choices, separated by commas"
                    placeholder="Choices, comma separated"
                    value={(f.options || []).join(', ')}
                    onChange={(e) =>
                      set({
                        formFields: r.formFields.map((x, j) =>
                          j === i ? { ...x, options: e.target.value.split(',').map((o) => o.trim()).filter(Boolean) } : x,
                        ),
                      })
                    }
                  />
                ) : null}
                <label className={label}>
                  <input
                    type="checkbox"
                    checked={f.required}
                    onChange={(e) =>
                      set({ formFields: r.formFields.map((x, j) => (j === i ? { ...x, required: e.target.checked } : x)) })
                    }
                  />
                  Required
                </label>
                <button
                  type="button"
                  aria-label={`Remove ${f.label || 'question'}`}
                  className="rounded p-1 text-muted-foreground hover:bg-muted"
                  onClick={() => set({ formFields: r.formFields.filter((_, j) => j !== i) })}
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden />
                </button>
              </div>
            ))}
            {r.formFields.length < 20 ? (
              <button
                type="button"
                className="inline-flex items-center gap-1 text-xs font-medium text-primary"
                onClick={() =>
                  set({
                    formFields: [
                      ...r.formFields,
                      { key: `field_${r.formFields.length + 1}`, label: '', type: 'text', required: true },
                    ],
                  })
                }
              >
                <Plus className="h-3.5 w-3.5" aria-hidden /> Add question
              </button>
            ) : null}
          </fieldset>

          {/* Timing and review */}
          <div className="flex flex-wrap items-center gap-4">
            <label className={label}>
              Photos and GPS taken within
              <input
                className={`${small} w-16`}
                type="number"
                min={1}
                aria-label="Maximum capture age in minutes"
                value={r.maxCaptureAgeMinutes ?? ''}
                onChange={(e) => set({ maxCaptureAgeMinutes: e.target.value ? Number(e.target.value) : null })}
              />
              minutes
            </label>
            <label className={label}>
              <input
                type="checkbox"
                checked={r.requireApproval}
                onChange={(e) => set({ requireApproval: e.target.checked })}
              />
              Supervisor must approve before completion
            </label>
          </div>
          <p className="text-[11px] text-muted-foreground">
            Location, camera source and capture time come from the assignee&apos;s device. Reviewers see them with each submission.
          </p>
        </div>
      ) : null}
    </div>
  );
}
