/**
 * Completion-evidence retention (EVD-002). Pure helpers so the rules are unit-tested apart from the
 * scheduler.
 *
 * A proof is due when its task's evidence rules set `retentionDays` and the proof has been settled for
 * that long. Settled means reviewed (APPROVED / REJECTED) or replaced (SUPERSEDED). A proof still
 * waiting for review, or sent back for changes, is on review hold and never due.
 *
 * Expiry is non-destructive: attachment rows are soft-deleted (files stay in storage and can be
 * restored) and precise location/signature/form values are replaced by a marker. Proof rows, notes,
 * statuses and review history are kept.
 */

export const RETENTION_HOLD_STATUSES = new Set(['SUBMITTED', 'CHANGES_REQUESTED']);
const SETTLED_STATUSES = new Set(['APPROVED', 'REJECTED', 'SUPERSEDED']);

export interface RetentionProof {
  status: string;
  submittedAt: Date;
  reviewedAt: Date | null;
  evidenceJson: string | null;
}

/** When the proof's retention clock started, or null while it is on review hold. */
export function retentionClockStart(proof: RetentionProof): Date | null {
  const status = String(proof.status || '').toUpperCase();
  if (RETENTION_HOLD_STATUSES.has(status) || !SETTLED_STATUSES.has(status)) return null;
  return proof.reviewedAt || proof.submittedAt;
}

export function isRetentionExpired(proof: RetentionProof): boolean {
  if (!proof.evidenceJson) return false;
  try {
    return Boolean(JSON.parse(proof.evidenceJson)?.retention?.expiredAt);
  } catch {
    return false;
  }
}

export function evidenceRetentionDue(
  proof: RetentionProof,
  retentionDays: number | null | undefined,
  now: Date,
): boolean {
  if (!retentionDays || retentionDays <= 0) return false;
  if (isRetentionExpired(proof)) return false;
  const start = retentionClockStart(proof);
  if (!start) return false;
  return now.getTime() - start.getTime() >= retentionDays * 86_400_000;
}

/** Evidence JSON after expiry: keeps which kinds of evidence existed, drops the values. */
export function redactEvidenceForRetention(evidenceJson: string | null, now: Date): string {
  let ev: Record<string, unknown> = {};
  try {
    ev = evidenceJson ? JSON.parse(evidenceJson) || {} : {};
  } catch {
    ev = {};
  }
  const out: Record<string, unknown> = {};
  if (ev.location) out.location = { provided: true };
  if (ev.signature) out.signature = { provided: true };
  if (ev.formValues && typeof ev.formValues === 'object') {
    out.formValues = Object.fromEntries(Object.keys(ev.formValues as object).map((k) => [k, null]));
  }
  out.retention = { expiredAt: now.toISOString() };
  return JSON.stringify(out);
}
