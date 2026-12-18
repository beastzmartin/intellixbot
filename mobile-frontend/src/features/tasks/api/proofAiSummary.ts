/**
 * Advisory AI summary of completion evidence (Mobile Part 4, B3).
 * POST /workspaces/{ws}/tasks/{taskId}/proofs/ai-summary — reviewers only (task.approve), charged through the
 * central AI engine and wallet like the Web. The server never changes the proof or the task from this call.
 */

import {z} from 'zod';

import {scopedWrite} from '../../../api/scoped';
import {apiPaths} from '../../../config/api';
import type {ConfirmedScope} from '../../workspaces/types';

const list = z.array(z.string()).catch([]);

export const ProofAiSummarySchema = z.object({
  advisory: z.literal(true),
  humanReviewRequired: z.literal(true),
  notice: z.string(),
  status: z.enum(['READY', 'NO_ANALYSABLE_EVIDENCE']),
  proof: z.object({id: z.string(), version: z.number().nullable().optional()}).passthrough(),
  notAnalysed: z.array(z.object({fileName: z.string(), reason: z.string()})).catch([]),
  summary: z
    .object({
      overview: z.string().catch(''),
      visibleElements: list,
      visibleText: list,
      relevantObservations: list,
      potentialInconsistencies: list,
      missingOrUnclear: list,
      questionsForReviewer: list,
    })
    .nullable(),
});
export type ProofAiSummary = z.infer<typeof ProofAiSummarySchema>;

export function requestProofAiSummary(scope: ConfirmedScope, taskId: string, proofId: string | null) {
  return scopedWrite(scope, apiPaths.taskProofAiSummary(scope.workspaceId, taskId), ProofAiSummarySchema, {
    method: 'POST',
    body: proofId != null ? {proofId} : {},
  });
}
