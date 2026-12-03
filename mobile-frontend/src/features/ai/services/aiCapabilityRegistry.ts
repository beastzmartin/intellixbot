/**
 * Centralized AI Capability & Entitlement Registry.
 *
 * Resolves AI feature availability strictly from server-returned flags
 * (`WorkspaceAiOverview`, `AiTaskContext`, `IdeaAiContext`) paired with verified
 * RBAC capabilities. Never estimates quotas or credits locally and never
 * enables controls disabled globally or at the workspace/organization level.
 */

import {evaluateCapability} from '../../../access/capabilities';
import type {IdeaAiContext} from '../../ideas/types';
import type {ConfirmedScope} from '../../workspaces/types';
import type {AiTaskContext, WorkspaceAiOverview} from '../types';

export type AiFeatureKey =
  | 'taskCreator'
  | 'voiceToTask'
  | 'ideaStructure'
  | 'ideaAssist'
  | 'textGenerate'
  | 'textRewrite'
  | 'textSummarize'
  | 'textTranslate'
  | 'reportInsights';

export type AiAvailabilityState =
  | 'enabled'
  | 'disabled_global_or_workspace'
  | 'permission_denied'
  | 'quota_or_credit_restricted'
  | 'unresolved';

export interface AiFeatureResolution {
  readonly feature: AiFeatureKey;
  readonly allowed: boolean;
  readonly state: AiAvailabilityState;
  readonly reason?: string | undefined;
}

export interface AiRegistryInputs {
  readonly scope: ConfirmedScope | null;
  readonly overview?: WorkspaceAiOverview | null | undefined;
  readonly taskContext?: AiTaskContext | null | undefined;
  readonly ideaContext?: IdeaAiContext | null | undefined;
}

const QUOTA_REASONS = /quota|credit|budget|limit|exhausted|balance/i;

function classifyUnavailable(reason: string | null | undefined): AiAvailabilityState {
  if (reason != null && QUOTA_REASONS.test(reason)) {
    return 'quota_or_credit_restricted';
  }
  return 'disabled_global_or_workspace';
}

export function resolveAiCapabilities(
  inputs: AiRegistryInputs,
): Record<AiFeatureKey, AiFeatureResolution> {
  const {scope, overview, taskContext, ideaContext} = inputs;
  const none = new Map<string, 'allowed' | 'denied'>();

  const canAiUse = scope != null && evaluateCapability('ai.use', scope, none) === 'allowed';
  const canCreateTask = scope != null && evaluateCapability('tasks.create', scope, none) === 'allowed';
  const canCreateIdea = scope != null && evaluateCapability('ideas.create', scope, none) === 'allowed';
  const canEditIdea = scope != null && evaluateCapability('ideas.manage', scope, none) === 'allowed';
  const canReadAi = scope != null && evaluateCapability('ai.read', scope, none) === 'allowed';

  const overviewKnown = overview !== undefined && overview !== null;
  const overviewBlocked =
    overviewKnown && (overview.enabled === false || overview.available === false);
  const overviewReason = overview?.reason ?? undefined;

  const makeEntry = (
    feature: AiFeatureKey,
    hasRbac: boolean,
    specificAvailable?: boolean,
    specificReason?: string | null,
  ): AiFeatureResolution => {
    if (scope == null) {
      return {feature, allowed: false, state: 'unresolved'};
    }
    if (!hasRbac) {
      return {
        feature,
        allowed: false,
        state: 'permission_denied',
        reason: 'Your role does not permit this AI action.',
      };
    }
    if (overviewBlocked) {
      return {
        feature,
        allowed: false,
        state: classifyUnavailable(overviewReason),
        reason: overviewReason ?? 'AI features are currently unavailable for this workspace.',
      };
    }
    if (specificAvailable === false) {
      return {
        feature,
        allowed: false,
        state: classifyUnavailable(specificReason),
        reason: specificReason ?? 'This AI capability is currently disabled by policy.',
      };
    }
    if (!overviewKnown && specificAvailable === undefined) {
      return {feature, allowed: true, state: 'unresolved'};
    }
    return {feature, allowed: true, state: 'enabled'};
  };

  const taskCtxAvail = taskContext?.available;
  const taskCtxReason = taskContext?.reason ?? null;
  const ideaCtxAvail = ideaContext?.available;
  const ideaCtxReason = ideaContext?.reason ?? null;

  return {
    taskCreator: makeEntry('taskCreator', canAiUse && canCreateTask, taskCtxAvail, taskCtxReason),
    voiceToTask: makeEntry('voiceToTask', canAiUse && canCreateTask, taskCtxAvail, taskCtxReason),
    ideaStructure: makeEntry('ideaStructure', canAiUse && canCreateIdea, ideaCtxAvail, ideaCtxReason),
    ideaAssist: makeEntry('ideaAssist', canAiUse && canEditIdea, ideaCtxAvail, ideaCtxReason),
    textGenerate: makeEntry('textGenerate', canAiUse),
    textRewrite: makeEntry('textRewrite', canAiUse),
    textSummarize: makeEntry('textSummarize', canAiUse),
    textTranslate: makeEntry('textTranslate', canAiUse),
    reportInsights: makeEntry('reportInsights', canAiUse && canReadAi),
  };
}
