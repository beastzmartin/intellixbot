/**
 * Evidence v2 on mobile: the person's draft (GPS reading, form answers, photos placed in slots) turned into the
 * proof request, with the server's checks mirrored so gaps are named before sending.
 * Source: backend tasks/domain/evidence-rules.ts (evaluateEvidence, sanitizeEvidence). The server decides.
 *
 * What this build cannot capture is said plainly, never faked: there is no camera module (DEC-132), so photo slots
 * that demand a live camera capture cannot be filled here, and a signature needs the drawing pad of the web app.
 */

import type {ProofAttachmentInput} from '../api/unit11';
import type {EvidenceRulesView} from '../api/unit11Schemas';

export interface EvidenceLocationReading {
  latitude: number;
  longitude: number;
  accuracyMeters: number;
  capturedAt: string;
}

export interface EvidenceDraft {
  location: EvidenceLocationReading | null;
  /** Answers as typed; converted to the field's type when sent. */
  answers: Record<string, string | boolean>;
  /** slot key → ids of the task's own image attachments placed in it. */
  slots: Record<string, string[]>;
}

export function emptyEvidenceDraft(): EvidenceDraft {
  return {location: null, answers: {}, slots: {}};
}

export interface SlotFile {
  id: string;
  originalFileName: string;
  mimeType: string;
  sizeBytes: number;
}

const isImage = (mime: string): boolean => mime.toLowerCase().startsWith('image/');

/** Images of the task that can go into photo slots. */
export function slotCandidates(files: ReadonlyArray<SlotFile>): SlotFile[] {
  return files.filter(f => isImage(f.mimeType));
}

/** Puts a file into a slot or takes it out; a file sits in one slot at most. */
export function toggleSlotFile(draft: EvidenceDraft, slot: string, fileId: string): EvidenceDraft {
  const inThis = (draft.slots[slot] ?? []).includes(fileId);
  const slots: Record<string, string[]> = {};
  for (const [k, ids] of Object.entries(draft.slots)) {
    slots[k] = ids.filter(id => id !== fileId);
  }
  if (!inThis) {
    slots[slot] = [...(slots[slot] ?? []), fileId];
  }
  return {...draft, slots};
}

function typedAnswer(type: string, raw: string | boolean | undefined): string | number | boolean | null {
  if (raw === undefined) {
    return null;
  }
  if (type === 'boolean') {
    return raw === true;
  }
  const text = typeof raw === 'string' ? raw.trim() : '';
  if (text === '') {
    return null;
  }
  if (type === 'number') {
    const n = Number(text.replace(',', '.'));
    return Number.isFinite(n) ? n : null;
  }
  return text;
}

/** First gap in the draft, in the server's words where it has some; null when the draft can be sent. */
export function checkEvidenceDraft(rules: EvidenceRulesView, draft: EvidenceDraft, files: ReadonlyArray<SlotFile>): string | null {
  const loc = rules.location;
  if (loc?.required) {
    if (draft.location == null) {
      return 'Capture your location first.';
    }
    if (loc.maxAccuracyMeters != null && draft.location.accuracyMeters > loc.maxAccuracyMeters) {
      return `GPS accuracy must be within ${loc.maxAccuracyMeters} m (this reading: ${Math.round(draft.location.accuracyMeters)} m). Try again in the open.`;
    }
  }
  for (const f of rules.formFields) {
    const raw = draft.answers[f.key];
    const v = typedAnswer(f.type, raw);
    if (f.type === 'number' && typeof raw === 'string' && raw.trim() !== '' && v === null) {
      return `${f.label} must be a number.`;
    }
    if (f.type === 'boolean') {
      if (f.required && v !== true) {
        return `${f.label} must be confirmed.`;
      }
      continue;
    }
    if (f.required && v === null) {
      return `${f.label} is required.`;
    }
    if (typeof v === 'number') {
      if (f.min != null && v < f.min) {
        return `${f.label} must be at least ${f.min}.`;
      }
      if (f.max != null && v > f.max) {
        return `${f.label} must be at most ${f.max}.`;
      }
    }
    if (f.type === 'select' && typeof v === 'string' && f.options != null && !f.options.includes(v)) {
      return `Choose one of the options for ${f.label}.`;
    }
    if (f.type === 'date' && typeof v === 'string' && !/^\d{4}-\d{2}-\d{2}$/.test(v)) {
      return `${f.label} needs a date like 2026-12-31.`;
    }
  }
  const images = new Set(slotCandidates(files).map(f => f.id));
  for (const slot of rules.photoSlots) {
    const placed = (draft.slots[slot.key] ?? []).filter(id => images.has(id));
    if (slot.liveCaptureOnly && (slot.required || placed.length > 0)) {
      return `${slot.label} must be taken with the camera, which this app version cannot do yet. Submit this proof from the web app.`;
    }
    if (slot.required && placed.length < slot.minCount) {
      return `${slot.label}: ${slot.minCount} photo(s) needed, ${placed.length} chosen.`;
    }
  }
  if (rules.signature?.required) {
    return `${rules.signature.label} must be signed on the web app; this app version has no signature pad yet.`;
  }
  return null;
}

/** The `evidence` object of the proof request, or undefined when there is nothing to send. */
export function evidencePayload(rules: EvidenceRulesView, draft: EvidenceDraft): Record<string, unknown> | undefined {
  const out: Record<string, unknown> = {};
  if (draft.location != null) {
    out.location = {...draft.location};
  }
  const formValues: Record<string, string | number | boolean> = {};
  for (const f of rules.formFields) {
    const v = typedAnswer(f.type, draft.answers[f.key]);
    if (v !== null) {
      formValues[f.key] = v;
    }
  }
  if (Object.keys(formValues).length > 0) {
    out.formValues = formValues;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

/**
 * Slot photos as proof attachments. They are files already on the task, so their source is FILE and no capture time
 * is invented: a rule that needs one is answered by the server.
 */
export function slotAttachments(draft: EvidenceDraft, files: ReadonlyArray<SlotFile>): ProofAttachmentInput[] {
  const byId = new Map(files.map(f => [f.id, f]));
  const out: ProofAttachmentInput[] = [];
  for (const [slot, ids] of Object.entries(draft.slots)) {
    for (const id of ids) {
      const f = byId.get(id);
      if (f != null && isImage(f.mimeType)) {
        out.push({attachmentId: f.id, originalFileName: f.originalFileName, mimeType: f.mimeType, sizeBytes: f.sizeBytes, mediaType: 'PHOTO', slot, captureSource: 'FILE'});
      }
    }
  }
  return out;
}
