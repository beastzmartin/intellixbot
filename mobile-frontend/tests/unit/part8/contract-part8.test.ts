/// <reference types="node" />
/**
 * Contract verification for Part 8 endpoints and capability permission keys.
 * Every bound path + HTTP verb must exist in ../contracts/api/openapi.json.
 */
import * as fs from 'fs';
import * as path from 'path';

import {CAPABILITIES} from '../../../src/access/capabilities';
import {PERMISSION_KEYS} from '../../../src/access/permissionKeys.generated';
import {assertRelativeApiPath} from '../../../src/api/client';
import {API_PREFIX, apiPaths} from '../../../src/config/api';

const spec = JSON.parse(
  fs.readFileSync(path.resolve(__dirname, '../../../../contracts/api/openapi.json'), 'utf8'),
) as {
  paths: Record<string, Record<string, unknown>>;
};

const PART8_BINDINGS: ReadonlyArray<[string, string]> = [
  // Module A: Approvals
  ['get', apiPaths.workspaceApprovalDashboard('{workspaceId}')],
  ['get', apiPaths.workspaceApprovalPermissions('{workspaceId}')],
  ['get', apiPaths.workspaceApprovals('{workspaceId}')],
  ['post', apiPaths.workspaceApprovalsBulk('{workspaceId}')],
  ['get', apiPaths.workspaceApprovalDelegations('{workspaceId}')],
  ['post', apiPaths.workspaceApprovalDelegations('{workspaceId}')],
  ['delete', apiPaths.approvalDelegation('{delegationId}')],
  ['get', apiPaths.approvalDetail('{approvalId}')],
  ['post', apiPaths.approvalDecisions('{approvalId}')],
  ['post', apiPaths.approvalResubmit('{approvalId}')],
  ['post', apiPaths.approvalWithdraw('{approvalId}')],
  ['post', apiPaths.approvalCancel('{approvalId}')],
  ['post', apiPaths.approvalComments('{approvalId}')],
  ['post', apiPaths.approvalDelegate('{approvalId}')],
  ['post', apiPaths.approvalReassign('{approvalId}')],
  ['post', apiPaths.approvalEscalate('{approvalId}')],
  ['post', apiPaths.approvalOverride('{approvalId}')],
  ['post', apiPaths.approvalResolveApprovers('{approvalId}')],
  ['post', apiPaths.approvalRetryActions('{approvalId}')],
  ['post', apiPaths.approvalAttachments('{approvalId}')],
  ['get', apiPaths.taskApproval('{taskId}')],
  ['post', apiPaths.taskApprovalSubmit('{taskId}')],

  // Module B: Automations
  ['get', apiPaths.workspaceAutomations('{workspaceId}')],
  ['get', apiPaths.automation('{automationId}')],
  ['post', apiPaths.automationActivate('{automationId}')],
  ['post', apiPaths.automationPause('{automationId}')],
  ['post', apiPaths.automationArchive('{automationId}')],
  ['post', apiPaths.automationSimulate()],
  ['get', apiPaths.automationExecutions('{automationId}')],

  // Module C: Ideas & Idea AI
  ['get', apiPaths.workspaceIdeas('{workspaceId}')],
  ['post', apiPaths.workspaceIdeas('{workspaceId}')],
  ['get', apiPaths.workspaceIdeasMeta('{workspaceId}')],
  ['get', apiPaths.workspaceIdeasStats('{workspaceId}')],
  ['get', apiPaths.workspaceIdeasBoard('{workspaceId}')],
  ['get', apiPaths.workspaceIdea('{workspaceId}', '{ideaId}')],
  ['patch', apiPaths.workspaceIdea('{workspaceId}', '{ideaId}')],
  ['delete', apiPaths.workspaceIdea('{workspaceId}', '{ideaId}')],
  ['post', apiPaths.workspaceIdeaArchive('{workspaceId}', '{ideaId}')],
  ['post', apiPaths.workspaceIdeaRestore('{workspaceId}', '{ideaId}')],
  ['post', apiPaths.workspaceIdeaMove('{workspaceId}', '{ideaId}')],
  ['post', apiPaths.workspaceIdeaVote('{workspaceId}', '{ideaId}')],
  ['post', apiPaths.workspaceIdeaFollow('{workspaceId}', '{ideaId}')],
  ['get', apiPaths.workspaceIdeaComments('{workspaceId}', '{ideaId}')],
  ['post', apiPaths.workspaceIdeaComments('{workspaceId}', '{ideaId}')],
  ['delete', apiPaths.workspaceIdeaComment('{workspaceId}', '{ideaId}', '{commentId}')],
  ['post', apiPaths.workspaceIdeaReactions('{workspaceId}', '{ideaId}')],
  ['get', apiPaths.workspaceIdeaActivity('{workspaceId}', '{ideaId}')],
  ['get', apiPaths.workspaceIdeaAttachments('{workspaceId}', '{ideaId}')],
  ['post', apiPaths.workspaceIdeaAttachments('{workspaceId}', '{ideaId}')],
  ['delete', apiPaths.workspaceIdeaAttachment('{workspaceId}', '{ideaId}', '{assetId}')],
  ['post', apiPaths.workspaceIdeaReviewSubmit('{workspaceId}', '{ideaId}')],
  ['post', apiPaths.workspaceIdeaReviewDecision('{workspaceId}', '{ideaId}')],
  ['get', apiPaths.workspaceIdeaReviewHistory('{workspaceId}', '{ideaId}')],
  ['get', apiPaths.workspaceIdeaConversionPrefill('{workspaceId}', '{ideaId}')],
  ['post', apiPaths.workspaceIdeaConvert('{workspaceId}', '{ideaId}')],
  ['put', apiPaths.workspaceIdeaConversion('{workspaceId}', '{ideaId}')],
  ['post', apiPaths.workspaceIdeaConversionRetry('{workspaceId}', '{ideaId}')],
  ['get', apiPaths.workspaceIdeaAiContext('{workspaceId}')],
  ['post', apiPaths.workspaceIdeaAiTranscribe('{workspaceId}')],
  ['post', apiPaths.workspaceIdeaAiTranscribeUpload('{workspaceId}')],
  ['post', apiPaths.workspaceIdeaAiStructure('{workspaceId}')],
  ['post', apiPaths.workspaceIdeaAiActions('{workspaceId}')],
  ['post', apiPaths.workspaceIdeaAiSimilar('{workspaceId}')],
  ['post', apiPaths.workspaceIdeaAiDiscussionSummary('{workspaceId}', '{ideaId}')],
  ['post', apiPaths.workspaceIdeaAiProposal('{workspaceId}', '{ideaId}')],
  ['get', apiPaths.workspaceIdeaAiTaskPlan('{workspaceId}', '{ideaId}')],
  ['post', apiPaths.workspaceIdeaAiLinkTasks('{workspaceId}', '{ideaId}')],

  // Module D: AI Engine & Task AI Creator
  ['get', apiPaths.workspaceAiOverview('{workspaceId}')],
  ['post', apiPaths.workspaceAiGenerate('{workspaceId}')],
  ['post', apiPaths.workspaceAiRewrite('{workspaceId}')],
  ['post', apiPaths.workspaceAiSummarize('{workspaceId}')],
  ['post', apiPaths.workspaceAiTranslate('{workspaceId}')],
  ['get', apiPaths.workspaceAiUsage('{workspaceId}')],
  ['get', apiPaths.workspaceAiBilling('{workspaceId}')],
  ['get', apiPaths.workspaceTasksAiContext('{workspaceId}')],
  ['post', apiPaths.workspaceTasksAiTranscribe('{workspaceId}')],
  ['post', apiPaths.workspaceTasksAiTranscribeUpload('{workspaceId}')],
  ['post', apiPaths.workspaceTasksAiDrafts('{workspaceId}')],
  ['post', apiPaths.workspaceTasksAiRegenerate('{workspaceId}')],
  ['post', apiPaths.workspaceTasksAiValidate('{workspaceId}')],
  ['post', apiPaths.workspaceTasksAiAssist('{workspaceId}')],
  ['post', apiPaths.workspaceTasksAiCreate('{workspaceId}')],
  ['get', apiPaths.workspaceProjects('{workspaceId}')],
];

describe('Part 8 contract bindings', () => {
  it.each(PART8_BINDINGS)('%s %s exists in openapi.json', (verb, relative) => {
    assertRelativeApiPath(relative);
    const full = `${API_PREFIX}${decodeURIComponent(relative)}`;
    expect(spec.paths[full]).toBeDefined();
    expect(spec.paths[full]?.[verb]).toBeDefined();
  });

  it('uses only valid backend RBAC keys in Part 8 capabilities', () => {
    const part8Keys = Object.keys(CAPABILITIES).filter(
      k => k.startsWith('approvals.') || k.startsWith('automations.') || k.startsWith('ideas.') || k.startsWith('ai.'),
    ) as Array<keyof typeof CAPABILITIES>;
    expect(part8Keys.length).toBeGreaterThanOrEqual(20);
    for (const capKey of part8Keys) {
      const cap = CAPABILITIES[capKey];
      for (const perm of cap.all) {
        expect(PERMISSION_KEYS).toContain(perm);
      }
      if ('any' in cap && cap.any != null) {
        for (const perm of cap.any) {
          expect(PERMISSION_KEYS).toContain(perm);
        }
      }
    }
  });
});
