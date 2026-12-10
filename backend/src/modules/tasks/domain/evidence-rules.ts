/**
 * Completion evidence rules v2 — one pure module shared by task completion today and, later, by
 * project milestones, process stages and field jobs (see docs/audits/BUSINESS_OPS_UPGRADE_AUDIT.md G1).
 *
 * Rules are stored as JSON on the owning record (`tasks.completion_evidence_rules`). They add to the
 * existing proof settings (types, ANY_ONE/ALL_SELECTED, minimum attachments); they do not replace them.
 *
 * Trust model: GPS readings, capture source (camera vs gallery) and capture time come from the device.
 * The server checks them for presence, range, geofence distance and age against its own clock, and
 * stores them for review; it cannot prove a reading was not spoofed. Supervisor review covers that.
 */
import { haversineMeters, isValidLatitude, isValidLongitude } from '../location/location-policy';

export const EVIDENCE_FIELD_TYPES = ['text', 'number', 'boolean', 'select', 'date'] as const;
export type EvidenceFieldType = (typeof EVIDENCE_FIELD_TYPES)[number];

export const CAPTURE_SOURCES = ['CAMERA', 'GALLERY', 'FILE'] as const;
export type CaptureSource = (typeof CAPTURE_SOURCES)[number];

export interface EvidencePhotoSlot {
  key: string; // e.g. "before", "after", "selfie"
  label: string;
  required: boolean;
  minCount: number; // >= 1 when required
  liveCaptureOnly: boolean; // attachment must declare captureSource CAMERA
  selfie: boolean; // shown to the client as front-camera capture
}

export interface EvidenceFormField {
  key: string;
  label: string;
  type: EvidenceFieldType;
  required: boolean;
  options?: string[]; // select
  min?: number; // number
  max?: number; // number
}

export interface EvidenceRules {
  version: 1;
  location: {
    required: boolean;
    geofence: { latitude: number; longitude: number; radiusMeters: number } | null;
    maxAccuracyMeters: number | null;
  } | null;
  photoSlots: EvidencePhotoSlot[];
  signature: { required: boolean; label: string } | null;
  formFields: EvidenceFormField[];
  /** Captured media and GPS must be at most this old when submitted (server clock). */
  maxCaptureAgeMinutes: number | null;
  /** Latest proof must be APPROVED (not just SUBMITTED) before the task can complete. */
  requireApproval: boolean;
  /** Days to keep evidence files after the task is completed; null keeps them with the task. */
  retentionDays: number | null;
}

/** Structured evidence sent with a proof submission (stored on `task_completion_proofs.evidence_json`). */
export interface EvidenceSubmission {
  location?: { latitude: number; longitude: number; accuracyMeters?: number | null; capturedAt?: string | null } | null;
  signature?: { attachmentId?: string | null; storageKey?: string | null; signedName?: string | null; capturedAt?: string | null } | null;
  formValues?: Record<string, unknown> | null;
}

export interface EvidenceAttachment {
  mimeType?: string | null;
  mediaType?: string | null;
  slot?: string | null;
  captureSource?: string | null;
  capturedAt?: string | null;
}

export interface EvidenceIssue {
  code: string;
  message: string;
  field?: string;
}

const KEY = /^[a-z][a-z0-9_]{0,39}$/;
const LIMITS = {
  slots: 8,
  slotMax: 20,
  fields: 20,
  options: 30,
  radiusMin: 10,
  radiusMax: 50_000,
  accuracyMax: 5_000,
  captureAgeMax: 7 * 24 * 60,
  retentionMax: 3650,
  labelMax: 80,
  textMax: 2000,
};

/** Clock skew tolerated for device timestamps that are slightly in the future. */
const FUTURE_SKEW_MS = 5 * 60 * 1000;

function str(v: unknown, max: number): string {
  return typeof v === 'string' ? v.trim().slice(0, max) : '';
}

function posInt(v: unknown): number | null {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() ? Number(v) : NaN;
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : null;
}

export function emptyRules(): EvidenceRules {
  return {
    version: 1,
    location: null,
    photoSlots: [],
    signature: null,
    formFields: [],
    maxCaptureAgeMinutes: null,
    requireApproval: false,
    retentionDays: null,
  };
}

export function hasAnyRule(rules: EvidenceRules | null): boolean {
  if (!rules) return false;
  return Boolean(
    rules.location?.required ||
      rules.photoSlots.length ||
      rules.signature?.required ||
      rules.formFields.length ||
      rules.maxCaptureAgeMinutes ||
      rules.requireApproval,
  );
}

/**
 * Validates rules written by a client. Returns normalized rules or the list of problems.
 * `null`/`undefined` input means "no rules".
 */
export function validateEvidenceRules(input: unknown): { rules: EvidenceRules | null; issues: EvidenceIssue[] } {
  if (input === null || input === undefined) return { rules: null, issues: [] };
  if (typeof input !== 'object' || Array.isArray(input)) {
    return { rules: null, issues: [{ code: 'EVIDENCE_RULES_INVALID', message: 'Evidence rules must be an object.' }] };
  }
  const raw = input as Record<string, any>;
  const issues: EvidenceIssue[] = [];
  const rules = emptyRules();

  if (raw.location) {
    const loc = raw.location;
    let geofence: NonNullable<EvidenceRules['location']>['geofence'] = null;
    if (loc.geofence) {
      const { latitude, longitude } = loc.geofence;
      const radius = posInt(loc.geofence.radiusMeters);
      if (!isValidLatitude(latitude) || !isValidLongitude(longitude)) {
        issues.push({ code: 'EVIDENCE_GEOFENCE_INVALID', field: 'location.geofence', message: 'Geofence needs a valid latitude and longitude.' });
      } else if (!radius || radius < LIMITS.radiusMin || radius > LIMITS.radiusMax) {
        issues.push({
          code: 'EVIDENCE_GEOFENCE_RADIUS',
          field: 'location.geofence.radiusMeters',
          message: `Geofence radius must be ${LIMITS.radiusMin}–${LIMITS.radiusMax} metres.`,
        });
      } else {
        geofence = { latitude, longitude, radiusMeters: radius };
      }
    }
    const acc = loc.maxAccuracyMeters == null ? null : posInt(loc.maxAccuracyMeters);
    if (loc.maxAccuracyMeters != null && (!acc || acc > LIMITS.accuracyMax)) {
      issues.push({ code: 'EVIDENCE_ACCURACY_INVALID', field: 'location.maxAccuracyMeters', message: `GPS accuracy limit must be 1–${LIMITS.accuracyMax} metres.` });
    }
    rules.location = { required: Boolean(loc.required) || Boolean(geofence), geofence, maxAccuracyMeters: acc };
  }

  if (raw.photoSlots !== undefined) {
    if (!Array.isArray(raw.photoSlots) || raw.photoSlots.length > LIMITS.slots) {
      issues.push({ code: 'EVIDENCE_SLOTS_INVALID', field: 'photoSlots', message: `Up to ${LIMITS.slots} photo slots are allowed.` });
    } else {
      const seen = new Set<string>();
      raw.photoSlots.forEach((s: any, i: number) => {
        const key = str(s?.key, 40).toLowerCase();
        if (!KEY.test(key) || seen.has(key)) {
          issues.push({ code: 'EVIDENCE_SLOT_KEY', field: `photoSlots[${i}].key`, message: 'Each photo slot needs a unique key (a–z, 0–9, _).' });
          return;
        }
        seen.add(key);
        const required = s.required !== false;
        const minCount = Math.min(LIMITS.slotMax, posInt(s.minCount) ?? (required ? 1 : 0));
        rules.photoSlots.push({
          key,
          label: str(s.label, LIMITS.labelMax) || key,
          required,
          minCount: required ? Math.max(1, minCount) : minCount,
          liveCaptureOnly: Boolean(s.liveCaptureOnly) || Boolean(s.selfie),
          selfie: Boolean(s.selfie),
        });
      });
    }
  }

  if (raw.signature) {
    rules.signature = { required: raw.signature.required !== false, label: str(raw.signature.label, LIMITS.labelMax) || 'Signature' };
  }

  if (raw.formFields !== undefined) {
    if (!Array.isArray(raw.formFields) || raw.formFields.length > LIMITS.fields) {
      issues.push({ code: 'EVIDENCE_FIELDS_INVALID', field: 'formFields', message: `Up to ${LIMITS.fields} form fields are allowed.` });
    } else {
      const seen = new Set<string>();
      raw.formFields.forEach((f: any, i: number) => {
        const key = str(f?.key, 40).toLowerCase();
        const type = str(f?.type, 10) as EvidenceFieldType;
        if (!KEY.test(key) || seen.has(key)) {
          issues.push({ code: 'EVIDENCE_FIELD_KEY', field: `formFields[${i}].key`, message: 'Each form field needs a unique key (a–z, 0–9, _).' });
          return;
        }
        if (!EVIDENCE_FIELD_TYPES.includes(type)) {
          issues.push({ code: 'EVIDENCE_FIELD_TYPE', field: `formFields[${i}].type`, message: `Field type must be one of ${EVIDENCE_FIELD_TYPES.join(', ')}.` });
          return;
        }
        seen.add(key);
        const field: EvidenceFormField = { key, label: str(f.label, LIMITS.labelMax) || key, type, required: Boolean(f.required) };
        if (type === 'select') {
          const options = Array.isArray(f.options)
            ? Array.from(new Set(f.options.map((o: unknown) => str(o, LIMITS.labelMax)).filter(Boolean))).slice(0, LIMITS.options) as string[]
            : [];
          if (options.length < 2) {
            issues.push({ code: 'EVIDENCE_FIELD_OPTIONS', field: `formFields[${i}].options`, message: 'A select field needs at least two options.' });
            return;
          }
          field.options = options;
        }
        if (type === 'number') {
          if (typeof f.min === 'number' && Number.isFinite(f.min)) field.min = f.min;
          if (typeof f.max === 'number' && Number.isFinite(f.max)) field.max = f.max;
          if (field.min !== undefined && field.max !== undefined && field.min > field.max) {
            issues.push({ code: 'EVIDENCE_FIELD_RANGE', field: `formFields[${i}]`, message: 'Minimum is greater than maximum.' });
            return;
          }
        }
        rules.formFields.push(field);
      });
    }
  }

  if (raw.maxCaptureAgeMinutes != null) {
    const v = posInt(raw.maxCaptureAgeMinutes);
    if (!v || v > LIMITS.captureAgeMax) {
      issues.push({ code: 'EVIDENCE_CAPTURE_AGE', field: 'maxCaptureAgeMinutes', message: `Capture age limit must be 1–${LIMITS.captureAgeMax} minutes.` });
    } else rules.maxCaptureAgeMinutes = v;
  }

  rules.requireApproval = Boolean(raw.requireApproval);

  if (raw.retentionDays != null) {
    const v = posInt(raw.retentionDays);
    if (!v || v > LIMITS.retentionMax) {
      issues.push({ code: 'EVIDENCE_RETENTION', field: 'retentionDays', message: `Retention must be 1–${LIMITS.retentionMax} days.` });
    } else rules.retentionDays = v;
  }

  return { rules: issues.length ? null : rules, issues };
}

/** Reads stored rules (JSON text or object). Corrupt data reads as "no rules" rather than throwing. */
export function readEvidenceRules(stored: unknown): EvidenceRules | null {
  if (stored === null || stored === undefined || stored === '') return null;
  let value = stored;
  if (typeof stored === 'string') {
    try {
      value = JSON.parse(stored);
    } catch {
      return null;
    }
  }
  const { rules } = validateEvidenceRules(value);
  return hasAnyRule(rules) ? rules : null;
}

function parseTime(v: unknown): number | null {
  if (typeof v !== 'string' || !v) return null;
  const t = Date.parse(v);
  return Number.isFinite(t) ? t : null;
}

function isImage(a: EvidenceAttachment): boolean {
  return String(a.mimeType || '').startsWith('image/') || a.mediaType === 'PHOTO';
}

/**
 * Checks one submission against the rules. `now` is the server's clock at submission time
 * (or at completion time when re-checking an older submission against changed rules).
 */
export function evaluateEvidence(
  rules: EvidenceRules,
  submission: { attachments: EvidenceAttachment[]; evidence: EvidenceSubmission | null; submittedAt?: Date | null },
  now: Date,
): EvidenceIssue[] {
  const issues: EvidenceIssue[] = [];
  const ev = submission.evidence || {};
  const refMs = (submission.submittedAt ?? now).getTime();
  const maxAgeMs = rules.maxCaptureAgeMinutes ? rules.maxCaptureAgeMinutes * 60_000 : null;

  const checkTime = (label: string, field: string, capturedAt: unknown, requiredWhenAgeRule: boolean) => {
    const t = parseTime(capturedAt);
    if (t === null) {
      if (maxAgeMs && requiredWhenAgeRule) {
        issues.push({ code: 'EVIDENCE_CAPTURE_TIME_MISSING', field, message: `${label} has no capture time.` });
      }
      return;
    }
    if (t > refMs + FUTURE_SKEW_MS) {
      issues.push({ code: 'EVIDENCE_CAPTURE_TIME_FUTURE', field, message: `${label} capture time is in the future.` });
    } else if (maxAgeMs && refMs - t > maxAgeMs) {
      issues.push({
        code: 'EVIDENCE_CAPTURE_TOO_OLD',
        field,
        message: `${label} was captured more than ${rules.maxCaptureAgeMinutes} minutes before submission.`,
      });
    }
  };

  // Location + geofence
  if (rules.location?.required) {
    const loc = ev.location;
    if (!loc || !isValidLatitude(loc.latitude) || !isValidLongitude(loc.longitude)) {
      issues.push({ code: 'EVIDENCE_LOCATION_REQUIRED', field: 'location', message: 'A GPS location is required.' });
    } else {
      if (rules.location.maxAccuracyMeters && (loc.accuracyMeters == null || loc.accuracyMeters > rules.location.maxAccuracyMeters)) {
        issues.push({
          code: 'EVIDENCE_LOCATION_ACCURACY',
          field: 'location.accuracyMeters',
          message: `GPS accuracy must be within ${rules.location.maxAccuracyMeters} m.`,
        });
      }
      const g = rules.location.geofence;
      if (g) {
        const d = haversineMeters(loc.latitude, loc.longitude, g.latitude, g.longitude);
        if (d > g.radiusMeters) {
          issues.push({
            code: 'EVIDENCE_OUTSIDE_GEOFENCE',
            field: 'location',
            message: `Location is ${Math.round(d)} m from the site; it must be within ${g.radiusMeters} m.`,
          });
        }
      }
      checkTime('Location', 'location.capturedAt', loc.capturedAt, true);
    }
  }

  // Photo slots (before/after/selfie/...)
  for (const slot of rules.photoSlots) {
    const inSlot = submission.attachments.filter((a) => (a.slot || '').toLowerCase() === slot.key);
    if (slot.required && inSlot.length < slot.minCount) {
      issues.push({
        code: 'EVIDENCE_SLOT_MISSING',
        field: `slot.${slot.key}`,
        message: `${slot.label}: ${slot.minCount} photo(s) required, ${inSlot.length} given.`,
      });
    }
    inSlot.forEach((a, i) => {
      if (!isImage(a)) {
        issues.push({ code: 'EVIDENCE_SLOT_NOT_IMAGE', field: `slot.${slot.key}`, message: `${slot.label}: item ${i + 1} is not a photo.` });
      }
      if (slot.liveCaptureOnly && (a.captureSource || '').toUpperCase() !== 'CAMERA') {
        issues.push({
          code: 'EVIDENCE_LIVE_CAPTURE_REQUIRED',
          field: `slot.${slot.key}`,
          message: `${slot.label} must be taken with the camera, not picked from the gallery.`,
        });
      }
      checkTime(`${slot.label} photo`, `slot.${slot.key}`, a.capturedAt, true);
    });
  }

  // Ordering: when both "before" and "after" exist, every after photo must be taken after the before photos.
  const before = submission.attachments.filter((a) => a.slot === 'before').map((a) => parseTime(a.capturedAt));
  const after = submission.attachments.filter((a) => a.slot === 'after').map((a) => parseTime(a.capturedAt));
  if (before.length && after.length && before.every((t) => t !== null) && after.every((t) => t !== null)) {
    if (Math.min(...(after as number[])) < Math.max(...(before as number[]))) {
      issues.push({ code: 'EVIDENCE_BEFORE_AFTER_ORDER', field: 'slot.after', message: 'The after photo was taken before the before photo.' });
    }
  }

  // Signature
  if (rules.signature?.required) {
    const sig = ev.signature;
    if (!sig || (!sig.attachmentId && !sig.storageKey)) {
      issues.push({ code: 'EVIDENCE_SIGNATURE_REQUIRED', field: 'signature', message: `${rules.signature.label} is required.` });
    }
  }

  // Form fields
  const values = (ev.formValues && typeof ev.formValues === 'object' ? ev.formValues : {}) as Record<string, unknown>;
  for (const f of rules.formFields) {
    const v = values[f.key];
    const empty = v === undefined || v === null || (typeof v === 'string' && !v.trim());
    if (empty) {
      if (f.required) issues.push({ code: 'EVIDENCE_FIELD_REQUIRED', field: `form.${f.key}`, message: `${f.label} is required.` });
      continue;
    }
    const bad = (msg: string) => issues.push({ code: 'EVIDENCE_FIELD_INVALID', field: `form.${f.key}`, message: `${f.label}: ${msg}` });
    switch (f.type) {
      case 'text':
        if (typeof v !== 'string') bad('must be text.');
        else if (v.length > LIMITS.textMax) bad(`must be at most ${LIMITS.textMax} characters.`);
        break;
      case 'number': {
        const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v) : NaN;
        if (!Number.isFinite(n)) bad('must be a number.');
        else if (f.min !== undefined && n < f.min) bad(`must be at least ${f.min}.`);
        else if (f.max !== undefined && n > f.max) bad(`must be at most ${f.max}.`);
        break;
      }
      case 'boolean':
        if (typeof v !== 'boolean') bad('must be yes or no.');
        else if (f.required && v !== true) bad('must be confirmed.');
        break;
      case 'select':
        if (typeof v !== 'string' || !f.options?.includes(v)) bad(`must be one of ${f.options?.join(', ')}.`);
        break;
      case 'date':
        if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v) || !Number.isFinite(Date.parse(v))) bad('must be a date (YYYY-MM-DD).');
        break;
    }
  }

  return issues;
}

/** Keeps only the evidence keys the server understands, with bounded sizes, for storage. */
export function sanitizeEvidence(input: unknown): EvidenceSubmission | null {
  if (!input || typeof input !== 'object') return null;
  const raw = input as Record<string, any>;
  const out: EvidenceSubmission = {};
  if (raw.location && typeof raw.location === 'object') {
    const l = raw.location;
    out.location = {
      latitude: Number(l.latitude),
      longitude: Number(l.longitude),
      accuracyMeters: l.accuracyMeters == null ? null : Number(l.accuracyMeters),
      capturedAt: typeof l.capturedAt === 'string' ? l.capturedAt.slice(0, 40) : null,
    };
  }
  if (raw.signature && typeof raw.signature === 'object') {
    const s = raw.signature;
    out.signature = {
      attachmentId: typeof s.attachmentId === 'string' ? s.attachmentId.slice(0, 64) : null,
      storageKey: typeof s.storageKey === 'string' ? s.storageKey.slice(0, 500) : null,
      signedName: typeof s.signedName === 'string' ? s.signedName.slice(0, 120) : null,
      capturedAt: typeof s.capturedAt === 'string' ? s.capturedAt.slice(0, 40) : null,
    };
  }
  if (raw.formValues && typeof raw.formValues === 'object' && !Array.isArray(raw.formValues)) {
    const fv: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(raw.formValues).slice(0, LIMITS.fields)) {
      if (!KEY.test(k)) continue;
      if (typeof v === 'string') fv[k] = v.slice(0, LIMITS.textMax);
      else if (typeof v === 'number' || typeof v === 'boolean' || v === null) fv[k] = v;
    }
    out.formValues = fv;
  }
  return Object.keys(out).length ? out : null;
}
