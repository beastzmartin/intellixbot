'use client';

import React, { useEffect, useRef, useState } from 'react';
import { Camera, Loader2, MapPin, PenLine, Trash2, Upload } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { tasksApi } from '@/lib/api/tasks.api';
import { formatFileUploadError, validateClientFileForUpload } from '@/lib/files/uploadValidation';
import {
  distanceMeters,
  type EvidenceDraft,
  type EvidencePhotoSlot,
  type EvidenceRules,
  type SlotAttachment,
} from '@/lib/tasks/evidence-rules';

interface Props {
  taskId: string;
  rules: EvidenceRules;
  value: EvidenceDraft;
  onChange: (next: EvidenceDraft) => void;
  onBusyChange?: (busy: boolean) => void;
}

const fieldLabel = 'block text-xs font-medium text-foreground';
const inputCls =
  'w-full rounded-lg border border-border bg-background px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary/40';

/**
 * Collects the structured evidence a task's rules ask for: GPS, photo slots (live camera where required),
 * signature and form fields. Files go through the normal task attachment upload, so access stays
 * permission-checked and signed like every other task file.
 */
export function EvidenceCapture({ taskId, rules, value, onChange, onBusyChange }: Props) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [cameraSlot, setCameraSlot] = useState<EvidencePhotoSlot | null>(null);

  useEffect(() => onBusyChange?.(Boolean(busy)), [busy, onBusyChange]);

  const upload = async (file: File, label: string) => {
    const check = validateClientFileForUpload(file);
    if (!check.valid) {
      setError(check.message || 'Invalid evidence file.');
      return null;
    }
    setBusy(label);
    setError(null);
    try {
      return await tasksApi.uploadTaskAttachment(taskId, file, { fileName: file.name });
    } catch (e: any) {
      setError(formatFileUploadError(e, 'Upload failed.'));
      return null;
    } finally {
      setBusy(null);
    }
  };

  const addSlotFile = async (slot: EvidencePhotoSlot, file: File, source: SlotAttachment['captureSource'], capturedAt: string) => {
    const up = await upload(file, slot.label);
    if (!up) return;
    onChange({
      ...value,
      slotAttachments: [
        ...value.slotAttachments,
        {
          slot: slot.key,
          attachmentId: up.id,
          originalFileName: up.originalFileName || file.name,
          mimeType: up.mimeType || file.type,
          sizeBytes: up.sizeBytes ?? file.size,
          storageKey: up.storageKey,
          captureSource: source,
          capturedAt,
        },
      ],
    });
  };

  const captureLocation = () => {
    if (!('geolocation' in navigator)) {
      setError('This browser cannot read your location.');
      return;
    }
    setBusy('location');
    setError(null);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setBusy(null);
        onChange({
          ...value,
          location: {
            latitude: pos.coords.latitude,
            longitude: pos.coords.longitude,
            accuracyMeters: Number.isFinite(pos.coords.accuracy) ? Math.round(pos.coords.accuracy) : null,
            capturedAt: new Date(pos.timestamp || Date.now()).toISOString(),
          },
        });
      },
      (err) => {
        setBusy(null);
        setError(
          err.code === err.PERMISSION_DENIED
            ? 'Location permission was denied. Allow location for this site in your browser settings, then try again.'
            : 'Could not read your location. Move to an open area and try again.',
        );
      },
      { enableHighAccuracy: true, timeout: 20_000, maximumAge: 0 },
    );
  };

  const geofence = rules.location?.geofence;
  const distance =
    geofence && value.location
      ? Math.round(distanceMeters(value.location.latitude, value.location.longitude, geofence.latitude, geofence.longitude))
      : null;

  return (
    <section className="space-y-4 rounded-xl border border-border p-3" aria-label="Required evidence">
      <h3 className="text-sm font-semibold text-foreground">Required evidence</h3>

      {rules.location?.required ? (
        <div className="space-y-1.5">
          <span className={fieldLabel}>Location</span>
          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" size="sm" variant="outline" onClick={captureLocation} disabled={busy === 'location'}>
              {busy === 'location' ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : <MapPin className="h-3.5 w-3.5" aria-hidden="true" />}
              {value.location ? 'Capture again' : 'Capture my location'}
            </Button>
            {value.location ? (
              <span className="text-xs text-muted-foreground">
                ±{value.location.accuracyMeters ?? '?'} m
                {distance !== null && geofence ? ` · ${distance} m from site (limit ${geofence.radiusMeters} m)` : ''}
              </span>
            ) : null}
          </div>
        </div>
      ) : null}

      {rules.photoSlots.map((slot) => {
        const items = value.slotAttachments.filter((a) => a.slot === slot.key);
        return (
          <div key={slot.key} className="space-y-1.5">
            <span className={fieldLabel}>
              {slot.label}
              {slot.required ? ` (${slot.minCount} required)` : ' (optional)'}
            </span>
            <div className="flex flex-wrap gap-2">
              <Button type="button" size="sm" variant="outline" onClick={() => setCameraSlot(slot)} disabled={Boolean(busy)}>
                <Camera className="h-3.5 w-3.5" aria-hidden="true" />
                {slot.selfie ? 'Take selfie' : 'Take photo'}
              </Button>
              {!slot.liveCaptureOnly ? (
                <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-border px-3 py-1.5 text-xs font-medium hover:bg-muted">
                  <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                  Choose photo
                  <input
                    type="file"
                    accept="image/*"
                    className="sr-only"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      e.target.value = '';
                      if (f) void addSlotFile(slot, f, 'GALLERY', new Date(f.lastModified || Date.now()).toISOString());
                    }}
                  />
                </label>
              ) : (
                <span className="self-center text-[11px] text-muted-foreground">Camera only</span>
              )}
            </div>
            {items.length ? (
              <ul className="space-y-1">
                {items.map((a) => (
                  <li key={a.attachmentId} className="flex items-center justify-between gap-2 text-xs">
                    <span className="truncate">
                      {a.originalFileName} · {new Date(a.capturedAt).toLocaleTimeString()}
                    </span>
                    <button
                      type="button"
                      aria-label={`Remove ${a.originalFileName}`}
                      className="rounded p-1 text-muted-foreground hover:bg-muted"
                      onClick={() =>
                        onChange({ ...value, slotAttachments: value.slotAttachments.filter((x) => x.attachmentId !== a.attachmentId) })
                      }
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        );
      })}

      {rules.formFields.map((f) => {
        const id = `evidence-field-${f.key}`;
        const v = value.formValues[f.key];
        const set = (nv: string | number | boolean | null) =>
          onChange({ ...value, formValues: { ...value.formValues, [f.key]: nv } });
        if (f.type === 'boolean') {
          return (
            <label key={f.key} htmlFor={id} className="flex items-center gap-2 text-sm">
              <input id={id} type="checkbox" checked={v === true} onChange={(e) => set(e.target.checked)} />
              {f.label}
              {f.required ? <span className="text-destructive">*</span> : null}
            </label>
          );
        }
        return (
          <div key={f.key} className="space-y-1">
            <label htmlFor={id} className={fieldLabel}>
              {f.label}
              {f.required ? <span className="text-destructive"> *</span> : null}
            </label>
            {f.type === 'select' ? (
              <select id={id} className={inputCls} value={typeof v === 'string' ? v : ''} onChange={(e) => set(e.target.value || null)}>
                <option value="">Choose…</option>
                {(f.options || []).map((o) => (
                  <option key={o} value={o}>
                    {o}
                  </option>
                ))}
              </select>
            ) : (
              <input
                id={id}
                className={inputCls}
                type={f.type === 'number' ? 'number' : f.type === 'date' ? 'date' : 'text'}
                min={f.min}
                max={f.max}
                value={v === null || v === undefined ? '' : String(v)}
                onChange={(e) =>
                  set(f.type === 'number' ? (e.target.value === '' ? null : Number(e.target.value)) : e.target.value)
                }
              />
            )}
          </div>
        );
      })}

      {rules.signature?.required ? (
        <SignaturePad
          label={rules.signature.label}
          saved={value.signature}
          busy={busy === 'signature'}
          onClear={() => onChange({ ...value, signature: null })}
          onSave={async (blob, signedName) => {
            const file = new File([blob], `signature-${Date.now()}.png`, { type: 'image/png' });
            const up = await upload(file, 'signature');
            if (up) {
              onChange({
                ...value,
                signature: { attachmentId: up.id, storageKey: up.storageKey, signedName, capturedAt: new Date().toISOString() },
              });
            }
          }}
        />
      ) : null}

      {busy && busy !== 'location' ? (
        <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" /> Uploading…
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      ) : null}

      {cameraSlot ? (
        <LiveCamera
          facing={cameraSlot.selfie ? 'user' : 'environment'}
          title={cameraSlot.label}
          onCancel={() => setCameraSlot(null)}
          onCapture={async (blob) => {
            const slot = cameraSlot;
            setCameraSlot(null);
            const file = new File([blob], `${slot.key}-${Date.now()}.jpg`, { type: 'image/jpeg' });
            await addSlotFile(slot, file, 'CAMERA', new Date().toISOString());
          }}
        />
      ) : null}
    </section>
  );
}

/** Live camera frame grab via getUserMedia, so "camera only" photos are taken now, not picked from a gallery. */
function LiveCamera({
  facing,
  title,
  onCapture,
  onCancel,
}: {
  facing: 'user' | 'environment';
  title: string;
  onCapture: (blob: Blob) => void;
  onCancel: () => void;
}) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let stream: MediaStream | null = null;
    let cancelled = false;
    if (!navigator.mediaDevices?.getUserMedia) {
      setError('This browser cannot open the camera. Use the mobile app for camera-only evidence.');
      return;
    }
    navigator.mediaDevices
      .getUserMedia({ video: { facingMode: facing }, audio: false })
      .then((s) => {
        if (cancelled) {
          s.getTracks().forEach((t) => t.stop());
          return;
        }
        stream = s;
        if (videoRef.current) {
          videoRef.current.srcObject = s;
          void videoRef.current.play();
        }
      })
      .catch(() => setError('Camera permission was denied or no camera is available.'));
    return () => {
      cancelled = true;
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, [facing]);

  const grab = () => {
    const v = videoRef.current;
    if (!v || !v.videoWidth) return;
    const canvas = document.createElement('canvas');
    canvas.width = v.videoWidth;
    canvas.height = v.videoHeight;
    canvas.getContext('2d')?.drawImage(v, 0, 0);
    canvas.toBlob((b) => b && onCapture(b), 'image/jpeg', 0.85);
  };

  return (
    <div className="space-y-2 rounded-lg border border-border p-2" role="group" aria-label={`Camera: ${title}`}>
      {error ? (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      ) : (
        <video ref={videoRef} playsInline muted className="w-full rounded bg-black" aria-label="Camera preview" />
      )}
      <div className="flex gap-2">
        {!error ? (
          <Button type="button" size="sm" onClick={grab}>
            <Camera className="h-3.5 w-3.5" aria-hidden="true" /> Capture
          </Button>
        ) : null}
        <Button type="button" size="sm" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </div>
  );
}

function SignaturePad({
  label,
  saved,
  busy,
  onSave,
  onClear,
}: {
  label: string;
  saved: EvidenceDraft['signature'];
  busy: boolean;
  onSave: (blob: Blob, signedName: string) => void;
  onClear: () => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const drawing = useRef(false);
  const [hasInk, setHasInk] = useState(false);
  const [name, setName] = useState('');

  const point = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const c = canvasRef.current!;
    const r = c.getBoundingClientRect();
    return { x: ((e.clientX - r.left) * c.width) / r.width, y: ((e.clientY - r.top) * c.height) / r.height };
  };

  const clear = () => {
    const c = canvasRef.current;
    c?.getContext('2d')?.clearRect(0, 0, c.width, c.height);
    setHasInk(false);
    onClear();
  };

  if (saved) {
    return (
      <div className="flex items-center justify-between gap-2 text-xs">
        <span>
          <PenLine className="mr-1 inline h-3.5 w-3.5" aria-hidden="true" />
          {label} saved{saved.signedName ? ` — ${saved.signedName}` : ''}
        </span>
        <Button type="button" size="sm" variant="ghost" onClick={clear}>
          Sign again
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-1.5">
      <span className={fieldLabel}>{label}</span>
      <canvas
        ref={canvasRef}
        width={600}
        height={180}
        aria-label={`${label} pad. Draw with mouse, pen or finger.`}
        className="h-32 w-full touch-none rounded-lg border border-border bg-white"
        onPointerDown={(e) => {
          drawing.current = true;
          const ctx = canvasRef.current?.getContext('2d');
          const p = point(e);
          ctx?.beginPath();
          ctx?.moveTo(p.x, p.y);
          (e.target as HTMLCanvasElement).setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e) => {
          if (!drawing.current) return;
          const ctx = canvasRef.current?.getContext('2d');
          if (!ctx) return;
          const p = point(e);
          ctx.lineWidth = 2.5;
          ctx.lineCap = 'round';
          ctx.strokeStyle = '#111827';
          ctx.lineTo(p.x, p.y);
          ctx.stroke();
          setHasInk(true);
        }}
        onPointerUp={() => {
          drawing.current = false;
        }}
      />
      <input
        className={inputCls}
        placeholder="Name of the person signing (optional)"
        aria-label="Name of the person signing"
        value={name}
        onChange={(e) => setName(e.target.value)}
      />
      <div className="flex gap-2">
        <Button
          type="button"
          size="sm"
          disabled={!hasInk || busy}
          onClick={() => canvasRef.current?.toBlob((b) => b && onSave(b, name.trim()), 'image/png')}
        >
          {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : null}
          Save signature
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={clear} disabled={!hasInk}>
          Clear
        </Button>
      </div>
    </div>
  );
}
