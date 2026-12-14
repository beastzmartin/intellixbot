import { ForbiddenException } from '@nestjs/common';
import { PermissionKey } from '../../rbac/constants/permissions.constant';
import { readEvidenceRules } from '../domain/evidence-rules';
import { readPolicy, validatePolicyInput } from '../location/location-policy';

/**
 * PHX-021: what a task must prove before it can be completed is a decision about the work, not part of doing it.
 * Everybody who may edit the task can still change its ordinary fields; the stored proof, location and client
 * sign-off rules can only be changed by somebody who answers for them.
 */
export const COMPLETION_RULE_FIELDS = [
  'requiresCompletionProof',
  'completionProofType',
  'completionProofTypes',
  'completionProofMode',
  'completionProofMinAttachments',
  'completionProofPrompt',
  'completionEvidenceRules',
  'requiresLocationVerification',
  'locationVerificationConfig',
  'requiresClientApproval',
] as const;

export const asJsonText = (value: unknown): string | null =>
  value === undefined || value === null ? null : typeof value === 'string' ? value : JSON.stringify(value);

type Rules = Partial<Record<(typeof COMPLETION_RULE_FIELDS)[number], unknown>>;

/** Leads who set up checks and approve work; the same people may change the rules of checklist items. */
const GOVERNING_PERMISSIONS: PermissionKey[] = [
  PermissionKey.TASK_APPROVE,
  PermissionKey.CHECKLIST_CONFIGURE,
  PermissionKey.CHECKLIST_MANAGE,
];

const list = (value: unknown): string[] => {
  if (Array.isArray(value)) return value.map(String);
  if (typeof value !== 'string' || !value) return [];
  try {
    const parsed: unknown = JSON.parse(value);
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return [];
  }
};

/** JSON with sorted keys, so the same rules sent in another order are the same rules. */
const canonical = (value: unknown): string =>
  JSON.stringify(value ?? null, (_key, v: unknown) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1)))
      : v,
  );

const proofOf = (r: Rules) => {
  const types = list(r.completionProofTypes);
  const type = r.completionProofType ? String(r.completionProofType) : 'COMMENT';
  return canonical({
    types: (types.length ? types : [type]).sort(),
    mode: r.completionProofMode || 'ANY_ONE',
    min: Number(r.completionProofMinAttachments ?? 1),
    prompt: String(r.completionProofPrompt || '').trim(),
  });
};
/** Read the way it is saved, so the short form a client sends equals the full policy stored for it. */
const locationOf = (r: Rules) => {
  const required = Boolean(r.requiresLocationVerification);
  try {
    return canonical(validatePolicyInput(r.locationVerificationConfig, required));
  } catch {
    return canonical(readPolicy(r.locationVerificationConfig, required));
  }
};

/**
 * The stored rules this update would change. Sending a rule exactly as it is stored changes nothing, and adding a
 * rule where there was none takes nothing away, so neither is listed.
 */
export function changedCompletionRules(task: Rules, update: Rules): string[] {
  const next: Rules = { ...task };
  for (const key of COMPLETION_RULE_FIELDS) if (update[key] !== undefined) next[key] = update[key];
  const changed: string[] = [];
  if (task.requiresCompletionProof) {
    if (!next.requiresCompletionProof) changed.push('requiresCompletionProof');
    else if (proofOf(task) !== proofOf(next)) changed.push('completionProof');
  }
  const evidence = readEvidenceRules(task.completionEvidenceRules);
  if (evidence && canonical(evidence) !== canonical(readEvidenceRules(next.completionEvidenceRules))) {
    changed.push('completionEvidenceRules');
  }
  // Turning the switch off without a config removes the whole location rule, whatever the stored config says
  const locationOff = update.requiresLocationVerification === false && update.locationVerificationConfig === undefined;
  if (task.requiresLocationVerification && (locationOff || locationOf(task) !== locationOf(next))) {
    changed.push('locationVerification');
  }
  if (task.requiresClientApproval && !next.requiresClientApproval) changed.push('requiresClientApproval');
  return changed;
}

/**
 * Who may change the stored rules: approval administrators; otherwise the creator or a lead, but never for work they
 * are doing themselves.
 */
export async function mayChangeCompletionRules(
  can: (permission: PermissionKey) => Promise<boolean>,
  userId: string,
  task: { createdBy?: string | null; primaryAssigneeId?: string | null; assignments?: Array<{ userId?: string }> | null },
): Promise<boolean> {
  if (await can(PermissionKey.APPROVAL_MANAGE)) return true;
  const doesTheWork = task.primaryAssigneeId === userId || (task.assignments || []).some((a) => a?.userId === userId);
  if (doesTheWork) return false;
  if (task.createdBy === userId) return true;
  for (const permission of GOVERNING_PERMISSIONS) if (await can(permission)) return true;
  return false;
}

export function completionRulesLocked(fields: string[]): ForbiddenException {
  return new ForbiddenException({
    code: 'COMPLETION_RULES_LOCKED',
    message: 'Only a lead or the person who set this task up can change what it must prove. Your other changes were not saved either.',
    fields,
  });
}

/**
 * What a task must prove, for a copy of it: the rules are copied, what was collected under them is not. The copy
 * starts its own first completion cycle.
 */
export function completionRulesOf(
  source: Rules & { requiresApproval?: unknown; approvalWorkflowId?: string | null },
) {
  const types = list(source.completionProofTypes);
  const evidence = readEvidenceRules(source.completionEvidenceRules);
  return {
    requiresCompletionProof: Boolean(source.requiresCompletionProof),
    completionProofType: source.completionProofType ? String(source.completionProofType) : null,
    completionProofMode: source.completionProofMode ? String(source.completionProofMode) : 'ANY_ONE',
    completionProofTypes: types.length ? JSON.stringify(types) : null,
    completionProofMinAttachments: Number(source.completionProofMinAttachments ?? 1),
    completionProofPrompt: source.completionProofPrompt ? String(source.completionProofPrompt) : null,
    completionEvidenceRules: evidence ? JSON.stringify(evidence) : null,
    completionProofStatus: 'NONE',
    requiresLocationVerification: Boolean(source.requiresLocationVerification),
    locationVerificationConfig: asJsonText(source.locationVerificationConfig),
    locationVerificationStatus: 'NONE',
    requiresApproval: Boolean(source.requiresApproval),
    approvalWorkflowId: source.approvalWorkflowId ?? null,
  };
}

/** A checklist item on a copy: what it asks for, without ticks, proof or reviews. */
export function checklistItemOf(item: any, assignedUserId: string | null) {
  const types = list(item.proofTypes);
  return {
    title: String(item.title),
    instructions: item.instructions ?? null,
    isRequired: item.isRequired ?? true,
    isCompleted: false,
    assignedUserId,
    dueDate: item.dueDate ?? null,
    approvalRequired: item.approvalRequired ?? null,
    approvalStatus: item.approvalRequired ? 'PENDING' : 'NOT_REQUIRED',
    proofRequired: item.proofRequired ?? null,
    proofType: item.proofType ?? null,
    proofTypes: types.length ? JSON.stringify(types) : null,
    proofPrompt: item.proofPrompt ?? null,
    attachments: asJsonText(item.attachments),
    sortOrder: item.sortOrder ?? 0,
  };
}
