import { BadRequestException, ConflictException } from '@nestjs/common';
import { isValidLatitude, isValidLongitude } from '../location/location-policy';
import { EvidenceRules, EvidenceSubmission } from './evidence-rules';

/**
 * Completion lifecycle rules shared by the completion engine and the task service.
 *
 * Six separate things are kept apart here: the task's board status, completion readiness, proof verification,
 * internal approval, client approval and the completion transition itself. The lifecycle phases below are derived
 * from those records; they are not board statuses and are not stored.
 */

export type ProofVerificationMode = 'NONE' | 'AUTO_VALIDATE' | 'MANUAL_REVIEW';

/** Proof statuses that still wait for a reviewer. */
export const REVIEWABLE_PROOF = ['SUBMITTED', 'PENDING_REVIEW'];
/** Proof statuses that carry a final review decision. */
export const DECIDED_PROOF = ['APPROVED', 'REJECTED', 'CHANGES_REQUESTED'];

/**
 * How the proof of one task is verified.
 * - NONE: no proof is asked for.
 * - AUTO_VALIDATE: proof is required; a submission that passes the structural checks satisfies the gate. This is
 *   what `requiresCompletionProof` always meant, so existing tasks keep their behavior. A reviewer may still reject.
 * - MANUAL_REVIEW: proof is required and must be approved by a reviewer. Set by the evidence rules'
 *   `requireApproval` (the existing admin setting); a SUBMITTED proof never satisfies it.
 */
export function resolveProofVerificationMode(
  task: { requiresCompletionProof?: boolean | null },
  rules: EvidenceRules | null,
): ProofVerificationMode {
  if (rules?.requireApproval) return 'MANUAL_REVIEW';
  if (task.requiresCompletionProof || rules) return 'AUTO_VALIDATE';
  return 'NONE';
}

/** The fields a task gets when an executed reopen starts its next completion cycle. */
export function nextCompletionCycleData(task: {
  requiresClientApproval?: boolean | null;
  clientApprovalStatus?: string | null;
}) {
  return {
    completionCycle: { increment: 1 },
    // Proof of the earlier cycle stays in history but no longer describes the task
    completionProofStatus: 'NONE',
    completionProofSubmittedAt: null,
    completionProofNotes: null,
    completionProofData: null,
    completionProofReviewedById: null,
    completionProofReviewedAt: null,
    completionProofReviewComment: null,
    // A client approved the earlier delivery, not the reopened one
    ...(task.requiresClientApproval && task.clientApprovalStatus === 'APPROVED'
      ? { clientApprovalStatus: 'NOT_REQUESTED' }
      : {}),
  };
}

export const lifecycleConflict = (code: string, message: string, extra: object = {}) =>
  new ConflictException({ code, message, ...extra });

/**
 * Rejects evidence that was sent but cannot be read, instead of silently storing nothing. Values outside their
 * physical range are refused even when the task's rules do not ask for that kind of evidence.
 * Client GPS is what the device reported, not proof of where the person was.
 */
export function assertEvidenceShape(raw: unknown, evidence: EvidenceSubmission | null) {
  if (raw === undefined || raw === null) return;
  if (typeof raw !== 'object' || Array.isArray(raw) || !evidence) {
    throw new BadRequestException({
      code: 'EVIDENCE_INVALID',
      message: 'Evidence must hold a location, a signature or form values.',
    });
  }
  const loc = evidence.location;
  if (loc) {
    if (!isValidLatitude(loc.latitude) || !isValidLongitude(loc.longitude)) {
      throw new BadRequestException({
        code: 'EVIDENCE_LOCATION_INVALID',
        message: 'The location needs a valid latitude (-90 to 90) and longitude (-180 to 180).',
      });
    }
    if (
      loc.accuracyMeters != null &&
      (!Number.isFinite(loc.accuracyMeters) || loc.accuracyMeters < 0)
    ) {
      throw new BadRequestException({
        code: 'EVIDENCE_LOCATION_INVALID',
        message: 'GPS accuracy must be a positive number of metres.',
      });
    }
  }
  const sig = evidence.signature;
  if (sig && !sig.attachmentId && !sig.storageKey) {
    throw new BadRequestException({
      code: 'EVIDENCE_SIGNATURE_INVALID',
      message: 'A signature must point to the uploaded signature file.',
    });
  }
}

/** The proof fields readiness reads; the row may carry more (notes, files, evidence), which are never copied. */
export interface ProofRowLike {
  id: string;
  version: number;
  status: string;
  submittedAt?: Date | string | null;
  completionCycle?: number | null;
}

/** What the readiness response may say about a proof: never its notes, files, GPS or signature. */
export function proofSummary(p: ProofRowLike | null | undefined) {
  if (!p) return null;
  return {
    id: p.id,
    version: p.version,
    status: p.status,
    submittedAt: p.submittedAt ?? null,
    completionCycle: p.completionCycle ?? 1,
  };
}

export type RequirementStatus = 'SATISFIED' | 'PENDING' | 'BLOCKED' | 'NOT_APPLICABLE';

export type LifecycleState =
  | 'COMPLETED'
  | 'REQUIREMENTS_INCOMPLETE'
  | 'READY_FOR_PROOF_SUBMISSION'
  | 'PROOF_REVIEW_PENDING'
  | 'PROOF_REJECTED'
  | 'READY_FOR_APPROVAL_SUBMISSION'
  | 'APPROVAL_PENDING'
  | 'APPROVAL_REJECTED'
  | 'CLIENT_APPROVAL_PENDING'
  | 'READY_TO_COMPLETE';

const REQUIREMENT_OF: Record<string, string> = {
  PERMISSIONS: 'PERMISSION',
  CHECKLISTS: 'CHECKLIST',
  CHECKLIST_PROOF: 'CHECKLIST',
  CHECKLIST_APPROVALS: 'CHECKLIST_APPROVAL',
  DEPENDENCIES: 'DEPENDENCIES',
  LOCATION: 'LOCATION',
  CUSTOM_FIELDS: 'CUSTOM_FIELDS',
  APPROVAL: 'INTERNAL_APPROVAL',
  CLIENT_APPROVAL: 'CLIENT_APPROVAL',
};

/** Blockers that wait on somebody else rather than on the person completing. */
const WAITING = new Set([
  'AWAIT_CHECKLIST_REVIEW',
  'AWAIT_LOCATION_EXCEPTION',
  'AWAIT_PROOF_REVIEW',
  'AWAIT_APPROVAL',
  'AWAIT_CLIENT_APPROVAL',
]);

/**
 * The server-driven readiness contract shared by web and mobile. Every applicable requirement is listed with a
 * stable key; display text stays in the blockers. A readiness answer is a snapshot: the completion re-checks all.
 */
export function buildReadinessContract(input: {
  applicable: Record<string, boolean>;
  blockers: Array<{ code: string; category: string; nextAction: string }>;
  canComplete: boolean;
  canSubmitForApproval: boolean;
  proof: { required: boolean; mode: ProofVerificationMode; latest: ProofRowLike | null; evidenceRules?: EvidenceRules | null };
  approval: { required: boolean; status: string };
  clientApprovalStatus: string;
}) {
  const byKey = new Map<string, Array<{ code: string; nextAction: string }>>();
  for (const b of input.blockers) {
    let key = REQUIREMENT_OF[b.category] || b.category;
    if (b.category === 'COMPLETION_PROOF')
      key = b.code === 'COMPLETION_PROOF_AWAITING_REVIEW' ? 'PROOF_REVIEW' : 'PROOF';
    if (!byKey.has(key)) byKey.set(key, []);
    byKey.get(key)!.push(b);
  }
  const keys = [
    'PERMISSION',
    'CHECKLIST',
    'CHECKLIST_APPROVAL',
    'DEPENDENCIES',
    'LOCATION',
    'CUSTOM_FIELDS',
    'PROOF',
    'PROOF_REVIEW',
    'INTERNAL_APPROVAL',
    'CLIENT_APPROVAL',
  ];
  const requirements = keys.map((key) => {
    const open = byKey.get(key) || [];
    const applicable = Boolean(input.applicable[key]) || open.length > 0;
    let status: RequirementStatus = 'NOT_APPLICABLE';
    if (applicable)
      status = !open.length
        ? 'SATISFIED'
        : open.every((b) => WAITING.has(b.nextAction))
          ? 'PENDING'
          : 'BLOCKED';
    return { key, status };
  });
  const counted = requirements.filter((r) => r.status !== 'NOT_APPLICABLE');
  const has = (key: string) => byKey.has(key);
  const codes = new Set(input.blockers.map((b) => b.code));
  const outsideProofAndApproval = [
    'PERMISSION',
    'CHECKLIST',
    'CHECKLIST_APPROVAL',
    'DEPENDENCIES',
    'LOCATION',
    'CUSTOM_FIELDS',
  ].some(has);

  let state: LifecycleState;
  if (input.canComplete) state = 'READY_TO_COMPLETE';
  else if (outsideProofAndApproval) state = 'REQUIREMENTS_INCOMPLETE';
  else if (codes.has('COMPLETION_PROOF_REJECTED')) state = 'PROOF_REJECTED';
  else if (has('PROOF')) state = 'READY_FOR_PROOF_SUBMISSION';
  else if (has('PROOF_REVIEW')) state = 'PROOF_REVIEW_PENDING';
  else if (has('INTERNAL_APPROVAL'))
    state =
      input.approval.status === 'REJECTED'
        ? 'APPROVAL_REJECTED'
        : input.canSubmitForApproval
          ? 'READY_FOR_APPROVAL_SUBMISSION'
          : 'APPROVAL_PENDING';
  else if (has('CLIENT_APPROVAL')) state = 'CLIENT_APPROVAL_PENDING';
  else state = 'REQUIREMENTS_INCOMPLETE';

  const first = input.blockers.find((b) => b.category !== 'PERMISSIONS') || input.blockers[0];
  const permitted = !has('PERMISSION');
  const nextAction = input.canComplete
    ? { type: 'COMPLETE', allowed: permitted }
    : input.canSubmitForApproval
      ? { type: 'SUBMIT_FOR_APPROVAL', allowed: permitted }
      : {
          type: first?.nextAction || 'NONE',
          allowed: Boolean(first) && permitted && !WAITING.has(first.nextAction),
        };

  return {
    readiness: {
      state: state as LifecycleState,
      totalRequirements: counted.length,
      satisfiedRequirements: counted.filter((r) => r.status === 'SATISFIED').length,
    },
    requirements,
    proof: {
      required: input.proof.required,
      verificationMode: input.proof.mode,
      status: input.proof.latest?.status || 'NONE',
      version: input.proof.latest?.version ?? null,
      latest: proofSummary(input.proof.latest),
      // The task's evidence configuration (what to capture), never captured evidence
      evidenceRules: input.proof.evidenceRules ?? null,
    },
    approval: { required: input.approval.required, status: input.approval.status },
    clientApproval: { status: input.clientApprovalStatus },
    nextAction,
  };
}
