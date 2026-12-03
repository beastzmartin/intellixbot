import {z} from 'zod';

import type {ApiResult} from '../../../api/client';
import {scopedRead, scopedWrite, type ScopedWriteResult} from '../../../api/scoped';
import {apiPaths} from '../../../config/api';
import type {RecordedAudioPayload} from '../../../infrastructure/audio';
import {TranscribeResultSchema, type TranscribeResult} from '../../ai/types';
import type {ConfirmedScope} from '../../workspaces/types';
import {
  IdeaAiActionResponseSchema,
  IdeaAiContextSchema,
  IdeaAiDiscussionSummarySchema,
  IdeaAiSimilarSchema,
  IdeaAiStructureResponseSchema,
  IdeaAiTaskPlanSchema,
  IdeaAttachmentSchema,
  IdeaCommentsResponseSchema,
  IdeaConvertResponseSchema,
  IdeaItemSchema,
  IdeaListResponseSchema,
  IdeaMetaSchema,
  IdeaPrefillSchema,
  WorkspaceProjectOptionSchema,
  type IdeaAiAction,
  type IdeaAiActionResponse,
  type IdeaAiContext,
  type IdeaAiStructureResponse,
  type IdeaAiTaskPlan,
  type IdeaAttachment,
  type IdeaItem,
  type IdeaMeta,
  type IdeaPrefill,
  type IdeaPriority,
  type IdeaScopeFilter,
  type IdeaSpaceFilter,
  type IdeaVisibility,
  type WorkspaceProjectOption,
} from '../types';

const AI_TIMEOUT_MS = 150_000;

export interface IdeaListQuery {
  readonly space?: IdeaSpaceFilter | undefined;
  readonly scope?: IdeaScopeFilter | undefined;
  readonly search?: string | undefined;
  readonly category?: string | undefined;
  readonly sort?: string | undefined;
  readonly page?: number | undefined;
  readonly limit?: number | undefined;
}

export function fetchIdeasList(
  scope: ConfirmedScope,
  query: IdeaListQuery,
  signal?: AbortSignal,
) {
  return scopedRead(scope, apiPaths.workspaceIdeas(scope.workspaceId), IdeaListResponseSchema, {
    signal,
    query: {
      space: query.space,
      scope: query.scope,
      search: query.search,
      category: query.category,
      sort: query.sort,
      page: query.page ?? 1,
      limit: query.limit ?? 24,
    },
  });
}

export function fetchIdeasMeta(
  scope: ConfirmedScope,
  signal?: AbortSignal,
): Promise<ApiResult<IdeaMeta> | null> {
  return scopedRead(scope, apiPaths.workspaceIdeasMeta(scope.workspaceId), IdeaMetaSchema, {
    signal,
  });
}

export function fetchIdeaDetail(
  scope: ConfirmedScope,
  ideaId: string,
  signal?: AbortSignal,
): Promise<ApiResult<IdeaItem> | null> {
  return scopedRead(scope, apiPaths.workspaceIdea(scope.workspaceId, ideaId), IdeaItemSchema, {
    signal,
  });
}

export function createIdea(
  scope: ConfirmedScope,
  body: {
    title: string;
    description?: string | undefined;
    category?: string | undefined;
    priority?: IdeaPriority | undefined;
    tags?: ReadonlyArray<string> | undefined;
    visibility?: IdeaVisibility | undefined;
  },
): Promise<ScopedWriteResult<IdeaItem>> {
  return scopedWrite(scope, apiPaths.workspaceIdeas(scope.workspaceId), IdeaItemSchema, {
    method: 'POST',
    body,
  });
}

export function updateIdea(
  scope: ConfirmedScope,
  ideaId: string,
  body: {
    title?: string | undefined;
    description?: string | null | undefined;
    category?: string | undefined;
    priority?: IdeaPriority | undefined;
    tags?: ReadonlyArray<string> | undefined;
    visibility?: IdeaVisibility | undefined;
  },
): Promise<ScopedWriteResult<IdeaItem>> {
  return scopedWrite(scope, apiPaths.workspaceIdea(scope.workspaceId, ideaId), IdeaItemSchema, {
    method: 'PATCH',
    body,
  });
}

export function archiveIdea(
  scope: ConfirmedScope,
  ideaId: string,
): Promise<ScopedWriteResult<unknown>> {
  return scopedWrite(scope, apiPaths.workspaceIdeaArchive(scope.workspaceId, ideaId), z.unknown(), {
    method: 'POST',
    body: {},
  });
}

export function restoreIdea(
  scope: ConfirmedScope,
  ideaId: string,
): Promise<ScopedWriteResult<unknown>> {
  return scopedWrite(scope, apiPaths.workspaceIdeaRestore(scope.workspaceId, ideaId), z.unknown(), {
    method: 'POST',
    body: {},
  });
}

export function toggleIdeaVote(
  scope: ConfirmedScope,
  ideaId: string,
  voteOn: boolean,
): Promise<ScopedWriteResult<{voted: boolean; voteCount: number}>> {
  return scopedWrite(
    scope,
    apiPaths.workspaceIdeaVote(scope.workspaceId, ideaId),
    z.object({voted: z.boolean(), voteCount: z.number()}),
    {method: voteOn ? 'POST' : 'DELETE', body: voteOn ? {} : undefined},
  );
}

export function toggleIdeaFollow(
  scope: ConfirmedScope,
  ideaId: string,
  followOn: boolean,
): Promise<ScopedWriteResult<unknown>> {
  return scopedWrite(scope, apiPaths.workspaceIdeaFollow(scope.workspaceId, ideaId), z.unknown(), {
    method: followOn ? 'POST' : 'DELETE',
    body: followOn ? {} : undefined,
  });
}

export function fetchIdeaComments(
  scope: ConfirmedScope,
  ideaId: string,
  signal?: AbortSignal,
) {
  return scopedRead(
    scope,
    apiPaths.workspaceIdeaComments(scope.workspaceId, ideaId),
    IdeaCommentsResponseSchema,
    {signal},
  );
}

export function addIdeaComment(
  scope: ConfirmedScope,
  ideaId: string,
  body: string,
): Promise<ScopedWriteResult<unknown>> {
  return scopedWrite(scope, apiPaths.workspaceIdeaComments(scope.workspaceId, ideaId), z.unknown(), {
    method: 'POST',
    body: {body, kind: 'COMMENT'},
  });
}

export function fetchIdeaAttachments(
  scope: ConfirmedScope,
  ideaId: string,
  signal?: AbortSignal,
): Promise<ApiResult<IdeaAttachment[]> | null> {
  return scopedRead(
    scope,
    apiPaths.workspaceIdeaAttachments(scope.workspaceId, ideaId),
    z.array(IdeaAttachmentSchema),
    {signal},
  );
}

export function submitIdeaForReview(
  scope: ConfirmedScope,
  ideaId: string,
  note?: string,
): Promise<ScopedWriteResult<unknown>> {
  return scopedWrite(scope, apiPaths.workspaceIdeaReviewSubmit(scope.workspaceId, ideaId), z.unknown(), {
    method: 'POST',
    body: note ? {note} : {},
  });
}

export function decideIdeaReview(
  scope: ConfirmedScope,
  ideaId: string,
  body: {decision: 'APPROVE' | 'REJECT' | 'REQUEST_CHANGES'; comment?: string},
): Promise<ScopedWriteResult<unknown>> {
  return scopedWrite(
    scope,
    apiPaths.workspaceIdeaReviewDecision(scope.workspaceId, ideaId),
    z.unknown(),
    {method: 'POST', body},
  );
}

export function fetchIdeaConversionPrefill(
  scope: ConfirmedScope,
  ideaId: string,
  signal?: AbortSignal,
): Promise<ApiResult<IdeaPrefill> | null> {
  return scopedRead(
    scope,
    apiPaths.workspaceIdeaConversionPrefill(scope.workspaceId, ideaId),
    IdeaPrefillSchema,
    {signal},
  );
}

export function convertIdeaToTask(
  scope: ConfirmedScope,
  ideaId: string,
  body: {
    task: {
      title: string;
      description?: string | undefined;
      priority?: string | undefined;
      projectId?: string | undefined;
      assigneeIds?: ReadonlyArray<string> | undefined;
      idempotencyKey?: string | undefined;
    };
    confirmShare?: boolean | undefined;
  },
): Promise<ScopedWriteResult<{taskId: string}>> {
  return scopedWrite(
    scope,
    apiPaths.workspaceIdeaConvert(scope.workspaceId, ideaId),
    IdeaConvertResponseSchema,
    {
      method: 'POST',
      body,
    },
  );
}

export function fetchWorkspaceProjects(
  scope: ConfirmedScope,
  signal?: AbortSignal,
): Promise<ApiResult<WorkspaceProjectOption[]> | null> {
  return scopedRead(
    scope,
    apiPaths.workspaceProjects(scope.workspaceId),
    z.array(WorkspaceProjectOptionSchema),
    {signal},
  );
}

// ------------------------------------------------------------------ Idea AI

export function fetchIdeaAiContext(
  scope: ConfirmedScope,
  signal?: AbortSignal,
): Promise<ApiResult<IdeaAiContext> | null> {
  return scopedRead(scope, apiPaths.workspaceIdeaAiContext(scope.workspaceId), IdeaAiContextSchema, {
    signal,
  });
}

export async function transcribeIdeaAudio(
  scope: ConfirmedScope,
  audio: RecordedAudioPayload,
  language?: string,
): Promise<ScopedWriteResult<TranscribeResult>> {
  if (audio.base64 != null && audio.base64.trim() !== '') {
    return scopedWrite(
      scope,
      apiPaths.workspaceIdeaAiTranscribe(scope.workspaceId),
      TranscribeResultSchema,
      {
        method: 'POST',
        timeout: AI_TIMEOUT_MS,
        body: {audioBase64: audio.base64, language: language === 'auto' ? undefined : language},
      },
    );
  }
  const form = new FormData();
  form.append('file', {uri: audio.uri, name: audio.fileName, type: audio.mimeType} as unknown as Blob);
  if (language != null && language !== 'auto') {
    form.append('language', language);
  }
  return scopedWrite(
    scope,
    apiPaths.workspaceIdeaAiTranscribeUpload(scope.workspaceId),
    TranscribeResultSchema,
    {method: 'POST', timeout: AI_TIMEOUT_MS, body: form},
  );
}

export function structureIdeaWithAi(
  scope: ConfirmedScope,
  body: {text: string; outputLanguage?: string; regenerate?: boolean},
): Promise<ScopedWriteResult<IdeaAiStructureResponse>> {
  return scopedWrite(
    scope,
    apiPaths.workspaceIdeaAiStructure(scope.workspaceId),
    IdeaAiStructureResponseSchema,
    {method: 'POST', timeout: AI_TIMEOUT_MS, body},
  );
}

export function runIdeaAiAction(
  scope: ConfirmedScope,
  body: {action: IdeaAiAction; ideaId: string; note?: string; regenerate?: boolean},
): Promise<ScopedWriteResult<IdeaAiActionResponse>> {
  return scopedWrite(
    scope,
    apiPaths.workspaceIdeaAiActions(scope.workspaceId),
    IdeaAiActionResponseSchema,
    {method: 'POST', timeout: AI_TIMEOUT_MS, body},
  );
}

export function fetchIdeaDiscussionSummary(
  scope: ConfirmedScope,
  ideaId: string,
  regenerate = false,
) {
  return scopedWrite(
    scope,
    apiPaths.workspaceIdeaAiDiscussionSummary(scope.workspaceId, ideaId),
    IdeaAiDiscussionSummarySchema,
    {method: 'POST', timeout: AI_TIMEOUT_MS, body: {regenerate}},
  );
}

export function findSimilarIdeas(
  scope: ConfirmedScope,
  ideaId: string,
  explain = false,
) {
  return scopedWrite(
    scope,
    apiPaths.workspaceIdeaAiSimilar(scope.workspaceId),
    IdeaAiSimilarSchema,
    {method: 'POST', timeout: AI_TIMEOUT_MS, body: {ideaId, explain}},
  );
}

export function fetchIdeaAiTaskPlan(
  scope: ConfirmedScope,
  ideaId: string,
  signal?: AbortSignal,
): Promise<ApiResult<IdeaAiTaskPlan> | null> {
  return scopedRead(
    scope,
    apiPaths.workspaceIdeaAiTaskPlan(scope.workspaceId, ideaId),
    IdeaAiTaskPlanSchema,
    {signal},
  );
}

export function linkIdeaAiTasks(
  scope: ConfirmedScope,
  ideaId: string,
  body: {taskIds: ReadonlyArray<string>; confirmShare?: boolean | undefined},
): Promise<ScopedWriteResult<unknown>> {
  return scopedWrite(
    scope,
    apiPaths.workspaceIdeaAiLinkTasks(scope.workspaceId, ideaId),
    z.unknown(),
    {method: 'POST', body},
  );
}
