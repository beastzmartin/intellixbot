import type {ApiResult} from '../../../api/client';
import {scopedRead, scopedWrite, type ScopedWriteResult} from '../../../api/scoped';
import {apiPaths} from '../../../config/api';
import type {ConfirmedScope} from '../../workspaces/types';
import {
  AiTaskContextSchema,
  AiTextResultSchema,
  AssistResponseSchema,
  CreateTasksResultSchema,
  DraftsResponseSchema,
  RegenerateResponseSchema,
  TranscribeResultSchema,
  ValidateDraftsResponseSchema,
  WorkspaceAiBillingSchema,
  WorkspaceAiOverviewSchema,
  type AiTaskContext,
  type AiTextResult,
  type AssistAction,
  type CreateTasksResult,
  type DraftSection,
  type TaskDraft,
  type TranscribeResult,
  type WorkspaceAiBilling,
  type WorkspaceAiOverview,
} from '../types';

const AI_TIMEOUT_MS = 150_000;

export function fetchAiTaskContext(
  scope: ConfirmedScope,
  signal?: AbortSignal,
): Promise<ApiResult<AiTaskContext> | null> {
  return scopedRead(scope, apiPaths.workspaceTasksAiContext(scope.workspaceId), AiTaskContextSchema, {
    signal,
  });
}

export function transcribeTaskAudioBase64(
  scope: ConfirmedScope,
  body: {audioBase64: string; language?: string | undefined},
): Promise<ScopedWriteResult<TranscribeResult>> {
  return scopedWrite(scope, apiPaths.workspaceTasksAiTranscribe(scope.workspaceId), TranscribeResultSchema, {
    method: 'POST',
    timeout: AI_TIMEOUT_MS,
    body,
  });
}

export function transcribeTaskAudioUpload(
  scope: ConfirmedScope,
  formData: FormData,
): Promise<ScopedWriteResult<TranscribeResult>> {
  return scopedWrite(
    scope,
    apiPaths.workspaceTasksAiTranscribeUpload(scope.workspaceId),
    TranscribeResultSchema,
    {
      method: 'POST',
      timeout: AI_TIMEOUT_MS,
      body: formData,
    },
  );
}

export function generateAiTaskDrafts(
  scope: ConfirmedScope,
  body: {
    instruction: string;
    projectId?: string | undefined;
    departmentId?: string | undefined;
    maxTasks?: number | undefined;
    outputLanguage?: string | undefined;
  },
) {
  return scopedWrite(scope, apiPaths.workspaceTasksAiDrafts(scope.workspaceId), DraftsResponseSchema, {
    method: 'POST',
    timeout: AI_TIMEOUT_MS,
    body,
  });
}

export function regenerateAiTaskDraft(
  scope: ConfirmedScope,
  body: {
    instruction: string;
    draft: TaskDraft;
    sections: ReadonlyArray<DraftSection>;
    outputLanguage?: string | undefined;
    feedback?: string | undefined;
  },
) {
  return scopedWrite(
    scope,
    apiPaths.workspaceTasksAiRegenerate(scope.workspaceId),
    RegenerateResponseSchema,
    {
      method: 'POST',
      timeout: AI_TIMEOUT_MS,
      body,
    },
  );
}

export function validateAiTaskDrafts(
  scope: ConfirmedScope,
  drafts: ReadonlyArray<TaskDraft>,
) {
  return scopedWrite(
    scope,
    apiPaths.workspaceTasksAiValidate(scope.workspaceId),
    ValidateDraftsResponseSchema,
    {
      method: 'POST',
      body: {drafts},
    },
  );
}

export function runAiTaskAssist(
  scope: ConfirmedScope,
  body: {
    action: AssistAction;
    text?: string | undefined;
    title?: string | undefined;
    description?: string | undefined;
    targetLanguage?: string | undefined;
    existing?: ReadonlyArray<string> | undefined;
  },
) {
  return scopedWrite(scope, apiPaths.workspaceTasksAiAssist(scope.workspaceId), AssistResponseSchema, {
    method: 'POST',
    timeout: AI_TIMEOUT_MS,
    body,
  });
}

export function createAiTasks(
  scope: ConfirmedScope,
  body: {
    drafts: ReadonlyArray<TaskDraft>;
    idempotencyKey: string;
    aiRequestId?: string | undefined;
  },
): Promise<ScopedWriteResult<CreateTasksResult>> {
  return scopedWrite(scope, apiPaths.workspaceTasksAiCreate(scope.workspaceId), CreateTasksResultSchema, {
    method: 'POST',
    timeout: AI_TIMEOUT_MS,
    idempotencyKey: body.idempotencyKey,
    body,
  });
}

export function fetchWorkspaceAiOverview(
  scope: ConfirmedScope,
  signal?: AbortSignal,
): Promise<ApiResult<WorkspaceAiOverview> | null> {
  return scopedRead(scope, apiPaths.workspaceAiOverview(scope.workspaceId), WorkspaceAiOverviewSchema, {
    signal,
  });
}

export function fetchWorkspaceAiBilling(
  scope: ConfirmedScope,
  signal?: AbortSignal,
): Promise<ApiResult<WorkspaceAiBilling> | null> {
  return scopedRead(scope, apiPaths.workspaceAiBilling(scope.workspaceId), WorkspaceAiBillingSchema, {
    signal,
  });
}

export function runAiGenerate(
  scope: ConfirmedScope,
  body: {instruction: string; context?: string; tone?: string; outputLanguage?: string},
): Promise<ScopedWriteResult<AiTextResult>> {
  return scopedWrite(scope, apiPaths.workspaceAiGenerate(scope.workspaceId), AiTextResultSchema, {
    method: 'POST',
    timeout: AI_TIMEOUT_MS,
    body,
  });
}

export function runAiSummarize(
  scope: ConfirmedScope,
  body: {text: string; length?: 'short' | 'medium' | 'long'; focus?: string},
): Promise<ScopedWriteResult<AiTextResult>> {
  return scopedWrite(scope, apiPaths.workspaceAiSummarize(scope.workspaceId), AiTextResultSchema, {
    method: 'POST',
    timeout: AI_TIMEOUT_MS,
    body,
  });
}

export function runAiRewrite(
  scope: ConfirmedScope,
  body: {
    text: string;
    mode: 'improve' | 'expand' | 'shorten' | 'fix_grammar' | 'formal' | 'friendly' | 'simplify' | 'bulletize';
    outputLanguage?: string;
  },
): Promise<ScopedWriteResult<AiTextResult>> {
  return scopedWrite(scope, apiPaths.workspaceAiRewrite(scope.workspaceId), AiTextResultSchema, {
    method: 'POST',
    timeout: AI_TIMEOUT_MS,
    body,
  });
}

export function runAiTranslate(
  scope: ConfirmedScope,
  body: {text: string; targetLanguage: string},
): Promise<ScopedWriteResult<AiTextResult>> {
  return scopedWrite(scope, apiPaths.workspaceAiTranslate(scope.workspaceId), AiTextResultSchema, {
    method: 'POST',
    timeout: AI_TIMEOUT_MS,
    body,
  });
}
