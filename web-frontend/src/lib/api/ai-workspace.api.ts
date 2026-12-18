import { apiClient } from './client';
import type { AiResultMeta } from './ai-ideas.api';

export interface WorkspaceAskLookup {
  name: string;
  status: 'SUCCEEDED' | 'EMPTY' | 'DENIED' | 'FAILED' | string;
}

export interface WorkspaceAskResponse {
  answer: string;
  advisory: boolean;
  lookups: WorkspaceAskLookup[];
  meta: {
    requestId: string;
    model: string;
    fallbackUsed: boolean;
    latencyMs: number;
  };
}

export interface WorkspaceAiExtractRequest {
  text: string;
  schema: Record<string, unknown>;
  schemaName?: string;
  instructions?: string;
  referenceDate?: string;
  timezone?: string;
  outputLanguage?: string;
  model?: string;
}

export interface WorkspaceAiExtractResponse<T = Record<string, unknown>> {
  data: T;
  meta: AiResultMeta;
}

export const SUGGESTED_ASK_PROMPTS: ReadonlyArray<{ label: string; question: string }> = [
  {
    label: 'Due today & overdue',
    question: 'What tasks assigned to me are due today or already overdue?',
  },
  {
    label: 'Upcoming 7 days',
    question: 'Which of my open tasks are due in the next 7 days?',
  },
  {
    label: 'My recent attendance',
    question: 'Summarize my attendance status for today and the last 7 days.',
  },
  {
    label: 'My project progress',
    question: 'What is the progress on my active projects?',
  },
  {
    label: 'Weekly task metrics',
    question: 'How do this week’s task completion metrics compare to last week?',
  },
];

export function formatWorkspaceAiError(err: unknown, fallback = 'AI assistant request failed.'): string {
  const e = err as {
    code?: string;
    status?: number;
    message?: string;
    detail?: string;
    problem?: { code?: string; detail?: string; message?: string };
    data?: { error?: { code?: string; message?: string } };
  };
  const code = e?.code || e?.problem?.code || e?.data?.error?.code;
  switch (code) {
    case 'REQUEST_TIMEOUT':
      return 'The AI assistant took too long to respond. Try a shorter or narrower question.';
    case 'NETWORK_ERROR':
      return 'You appear to be offline. Check your connection and try again.';
    case 'AI_DISABLED':
      return 'AI assistant features are disabled for this workspace or platform.';
    case 'AI_FORBIDDEN':
      return 'You do not have permission (ai.use) to use the AI workspace assistant.';
    case 'AI_NOT_IN_PLAN':
      return 'AI workspace assistant is not included in the current subscription plan.';
    case 'AI_NOT_CONFIGURED':
      return 'No AI provider or model is currently configured for this workspace.';
    case 'AI_CREDITS_EXHAUSTED':
    case 'AI_BUDGET_EXCEEDED':
    case 'AI_PROVIDER_CREDITS':
      return 'Workspace AI credits or budget have been exhausted. Ask an admin to add credits.';
    case 'AI_QUOTA_EXCEEDED':
    case 'AI_DAILY_LIMIT_REACHED':
    case 'AI_RATE_LIMITED':
      return 'Workspace AI usage limit has been reached. Try again later or ask an admin to raise the limit.';
    case 'AI_CAPABILITY_UNSUPPORTED':
      return 'The active AI model does not support workspace tool lookups. Ask a platform admin to select a tool-capable model.';
    case 'AI_AGENT_LIMIT':
      return 'The question required too many lookups to complete within budget. Try a more specific question.';
    default:
      return e?.detail || e?.problem?.detail || e?.data?.error?.message || e?.message || fallback;
  }
}

export const aiWorkspaceApi = {
  ask: (workspaceId: string, question: string) =>
    apiClient<WorkspaceAskResponse>(`/workspaces/${encodeURIComponent(workspaceId)}/ai/ask`, {
      method: 'POST',
      body: JSON.stringify({ question }),
      timeoutMs: 150_000,
    }),

  extract: <T = Record<string, unknown>>(workspaceId: string, payload: WorkspaceAiExtractRequest) =>
    apiClient<WorkspaceAiExtractResponse<T>>(`/workspaces/${encodeURIComponent(workspaceId)}/ai/extract`, {
      method: 'POST',
      body: JSON.stringify(payload),
      timeoutMs: 120_000,
    }),

  listModels: (workspaceId: string, capability?: string) =>
    apiClient<any[]>(
      `/workspaces/${encodeURIComponent(workspaceId)}/ai/models${capability ? `?capability=${encodeURIComponent(capability)}` : ''}`,
    ),
};
