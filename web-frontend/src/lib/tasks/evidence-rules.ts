/**
 * Evidence rules v2 — web mirror of backend `tasks/domain/evidence-rules.ts`.
 * The server is authoritative; these helpers only tell the person what is still missing before they submit.
 */

export type EvidenceFieldType = 'text' | 'number' | 'boolean' | 'select' | 'date';

export interface EvidencePhotoSlot {
  key: string;
  label: string;
  required: boolean;
  minCount: number;
  liveCaptureOnly: boolean;
  selfie: boolean;
}

export interface EvidenceFormField {
  key: string;
  label: string;
  type: EvidenceFieldType;
  required: boolean;
  options?: string[];
  min?: number;
  max?: number;
}

export interface EvidenceRules {
  version?: 1;
  location: {
    required: boolean;
    geofence: { latitude: number; longitude: number; radiusMeters: number } | null;
    maxAccuracyMeters: number | null;
  } | null;
  photoSlots: EvidencePhotoSlot[];
  signature: { required: boolean; label: string } | null;
  formFields: EvidenceFormField[];
  maxCaptureAgeMinutes: number | null;
  requireApproval: boolean;
  retentionDays: number | null;
}

export interface CapturedLocation {
  latitude: number;
  longitude: number;
  accuracyMeters: number | null;
  capturedAt: string;
}

export interface SlotAttachment {
  slot: string;
  attachmentId: string;
  originalFileName: string;
  mimeType: string;
  sizeBytes: number;
  storageKey?: string;
  captureSource: 'CAMERA' | 'GALLERY' | 'FILE';
  capturedAt: string;
}

export interface EvidenceDraft {
  location: CapturedLocation | null;
  slotAttachments: SlotAttachment[];
  signature: { attachmentId: string; storageKey?: string; signedName: string; capturedAt: string } | null;
  formValues: Record<string, string | number | boolean | null>;
}

export const emptyEvidenceDraft = (): EvidenceDraft => ({
  location: null,
  slotAttachments: [],
  signature: null,
  formValues: {},
});

export function emptyRules(): EvidenceRules {
  return {
    location: null,
    photoSlots: [],
    signature: null,
    formFields: [],
    maxCaptureAgeMinutes: null,
    requireApproval: false,
    retentionDays: null,
  };
}

/** Reads rules from a task (object from the API, JSON text, or nothing). */
export function readRules(value: unknown): EvidenceRules | null {
  let v = value;
  if (typeof v === 'string') {
    try {
      v = JSON.parse(v);
    } catch {
      return null;
    }
  }
  if (!v || typeof v !== 'object') return null;
  const r = v as Partial<EvidenceRules>;
  const rules: EvidenceRules = {
    ...emptyRules(),
    ...r,
    photoSlots: Array.isArray(r.photoSlots) ? r.photoSlots : [],
    formFields: Array.isArray(r.formFields) ? r.formFields : [],
  };
  return hasAnyRule(rules) ? rules : null;
}

export function hasAnyRule(r: EvidenceRules | null): boolean {
  return Boolean(
    r &&
      (r.location?.required ||
        r.photoSlots.length ||
        r.signature?.required ||
        r.formFields.length ||
        r.maxCaptureAgeMinutes ||
        r.requireApproval),
  );
}

export function distanceMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6_371_000;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

/** Plain-language list of what is still missing. Empty means "ready to submit" (the server re-checks). */
export function missingEvidence(rules: EvidenceRules, draft: EvidenceDraft): string[] {
  const out: string[] = [];
  if (rules.location?.required) {
    if (!draft.location) out.push('Capture your location');
    else {
      const g = rules.location.geofence;
      if (g) {
        const d = distanceMeters(draft.location.latitude, draft.location.longitude, g.latitude, g.longitude);
        if (d > g.radiusMeters) out.push(`You are ${Math.round(d)} m from the site (limit ${g.radiusMeters} m)`);
      }
      const acc = rules.location.maxAccuracyMeters;
      if (acc && (draft.location.accuracyMeters == null || draft.location.accuracyMeters > acc)) {
        out.push(`GPS accuracy must be within ${acc} m`);
      }
    }
  }
  for (const slot of rules.photoSlots) {
    const n = draft.slotAttachments.filter((a) => a.slot === slot.key).length;
    if (slot.required && n < slot.minCount) out.push(`${slot.label}: ${slot.minCount - n} more photo(s)`);
  }
  if (rules.signature?.required && !draft.signature) out.push(rules.signature.label);
  for (const f of rules.formFields) {
    const v = draft.formValues[f.key];
    const empty = v === undefined || v === null || (typeof v === 'string' && !v.trim());
    if (f.required && (empty || (f.type === 'boolean' && v !== true))) out.push(f.label);
  }
  return out;
}

/** The structured evidence object the API expects. */
export function toEvidencePayload(draft: EvidenceDraft): Record<string, unknown> | undefined {
  const out: Record<string, unknown> = {};
  if (draft.location) out.location = draft.location;
  if (draft.signature) out.signature = draft.signature;
  if (Object.keys(draft.formValues).length) out.formValues = draft.formValues;
  return Object.keys(out).length ? out : undefined;
}

/** Presets offered in the rules editor. */
export const SLOT_PRESETS: Record<'before_after' | 'selfie' | 'site_photo', EvidencePhotoSlot[]> = {
  before_after: [
    { key: 'before', label: 'Before photo', required: true, minCount: 1, liveCaptureOnly: true, selfie: false },
    { key: 'after', label: 'After photo', required: true, minCount: 1, liveCaptureOnly: true, selfie: false },
  ],
  selfie: [{ key: 'selfie', label: 'Selfie at site', required: true, minCount: 1, liveCaptureOnly: true, selfie: true }],
  site_photo: [{ key: 'site', label: 'Site photo', required: true, minCount: 1, liveCaptureOnly: false, selfie: false }],
};
