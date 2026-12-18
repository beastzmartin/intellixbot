import type {ApiResult} from '../../../api/client';
import {scopedRead, scopedWrite, type ScopedWriteResult} from '../../../api/scoped';
import {apiPaths} from '../../../config/api';
import type {ConfirmedScope} from '../../workspaces/types';
import {
  AiTaskContextSchema,
  AiTextResultSchema,
  AskResultSchema,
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
  type AskResult,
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

/**
 * "Ask about my work". The server answers from read-only lookups it runs as the caller, so the answer only
 * covers what this person may see. Cancelling stops waiting here; the server may still finish (and bill)
 * the request, which the screen says.
 */
export function runWorkspaceAsk(
  scope: ConfirmedScope,
  question: string,
  userCancelSignal?: AbortSignal,
): Promise<ScopedWriteResult<AskResult>> {
  return scopedWrite(scope, apiPaths.workspaceAiAsk(scope.workspaceId), AskResultSchema, {
    method: 'POST',
    timeout: AI_TIMEOUT_MS,
    body: {question},
    userCancelSignal,
  });
}

/** Workspace speech-to-text (feature `audio.transcribe`), used by the assistant's voice input. */
export function transcribeWorkspaceAudio(
  scope: ConfirmedScope,
  audio: {base64?: string | null | undefined; uri?: string | null | undefined; fileName: string; mimeType: string},
  language?: string,
): Promise<ScopedWriteResult<TranscribeResult>> {
  const lang = language != null && language !== '' && language !== 'auto' ? language : undefined;
  if (audio.base64 != null && audio.base64.trim() !== '') {
    return scopedWrite(scope, apiPaths.workspaceAiTranscribe(scope.workspaceId), TranscribeResultSchema, {
      method: 'POST',
      timeout: AI_TIMEOUT_MS,
      body: {audioBase64: audio.base64, ...(lang != null ? {language: lang} : {})},
    });
  }
  const form = new FormData();
  form.append('file', {uri: audio.uri ?? '', name: audio.fileName, type: audio.mimeType} as unknown as Blob);
  if (lang != null) {
    form.append('language', lang);
  }
  return scopedWrite(scope, apiPaths.workspaceAiTranscribeUpload(scope.workspaceId), TranscribeResultSchema, {
    method: 'POST',
    timeout: AI_TIMEOUT_MS,
    body: form,
  });
}
