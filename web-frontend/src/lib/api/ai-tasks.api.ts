import { apiClient } from './client';

export type Priority = 'URGENT' | 'HIGH' | 'MEDIUM' | 'LOW' | 'NONE';
export type RecurrenceType = 'DAILY' | 'WEEKDAYS' | 'WEEKLY' | 'MONTHLY' | 'YEARLY';
export type DraftSection = 'title' | 'description' | 'details' | 'people' | 'schedule' | 'checklist' | 'subtasks' | 'tags' | 'customFields';
export type AssistAction = 'improve' | 'expand' | 'shorten' | 'fix_grammar' | 'translate' | 'checklist' | 'subtasks';

export interface DraftWarning {
  field: string;
  code: string;
  message: string;
  severity: 'error' | 'warning' | 'info';
}

export interface DraftRecurrence {
  type: RecurrenceType;
  interval: number;
  daysOfWeek: string[];
  dayOfMonth: number | null;
  endDate: string | null;
  count: number | null;
}

export interface TaskDraft {
  ref: string;
  title: string;
  description: string;
  objectives: string[];
  deliverables: string[];
  acceptanceCriteria: string[];
  assigneeIds: string[];
  projectId: string | null;
  departmentId: string | null;
  priority: Priority;
  taskType: string;
  startDate: string | null;
  dueDate: string | null;
  dueTime: string | null;
  estimatedMinutes: number | null;
  labelIds: string[];
  newTags: string[];
  checklist: string[];
  subtasks: Array<{ title: string; assigneeId: string | null; dueDate: string | null; priority: Priority }>;
  dependsOn: string[];
  recurrence: DraftRecurrence | null;
  customFieldValues: Array<{ customFieldId: string; value: string }>;
  /** Completion requirements the AI read from the instruction; the person can change them. */
  proof?: DraftProof | null;
  warnings: DraftWarning[];
}

export const PROOF_KEYS = ['photo', 'beforeAfter', 'location', 'signature', 'note', 'approval'] as const;
export type DraftProof = Record<(typeof PROOF_KEYS)[number], boolean>;

export interface AiFeatureState {
  available: boolean;
  reason: string | null;
}

export interface AiTaskContext {
  available: boolean;
  reason: string | null;
  /** Each part can be switched off on its own by the platform. Missing on older servers: treat as available. */
  features?: Partial<Record<'draft' | 'voice' | 'improve' | 'breakdown', AiFeatureState>>;
  timezone: string;
  today: string;
  defaultDueTime: string;
  capabilities: { canAssign: boolean; canCreateLabels: boolean };
  limits: { maxTasks: number; maxInputChars: number; maxAudioBytes: number; maxAudioSeconds: number };
  members: Array<{ id: string; name: string; detail: string | null; isSelf: boolean }>;
  projects: Array<{ id: string; name: string }>;
  departments: Array<{ id: string; name: string }>;
  labels: Array<{ id: string; name: string }>;
  customFields: Array<{ id: string; name: string; fieldType: string; isRequired: boolean; options: Array<{ key: string; label: string }> }>;
  priorities: Priority[];
  taskTypes: string[];
  recurrenceTypes: RecurrenceType[];
  weekdays: string[];
}

export interface AiMeta {
  requestId: string;
  model: string;
  cached: boolean;
  fallbackUsed: boolean;
  latencyMs: number;
  inputLanguage: string;
}

export interface CreateResult {
  created: Array<{ ref: string; taskId: string; title: string; approvalStatus: string | null; deduplicated: boolean }>;
  failed: Array<{ ref: string; code: string; message: string }>;
  createdCount: number;
}

const base = (ws: string) => `/workspaces/${ws}/tasks/ai`;
// AI calls can take a while: the server allows up to 45 s per model attempt with fallbacks
const AI_TIMEOUT = 150_000;
const post = <T>(path: string, body: unknown) => apiClient<T>(path, { method: 'POST', body: JSON.stringify(body), timeoutMs: AI_TIMEOUT });

export const aiTasksApi = {
  context: (ws: string) => apiClient<AiTaskContext>(`${base(ws)}/context`),
  transcribe: (ws: string, audio: Blob, fileName: string, language?: string) => {
    const form = new FormData();
    form.append('file', audio, fileName);
    if (language) form.append('language', language);
    return apiClient<{ text: string; language: string | null; durationSeconds: number | null }>(`${base(ws)}/transcribe/upload`, { method: 'POST', body: form, timeoutMs: 400_000 });
  },
  drafts: (ws: string, body: { instruction: string; projectId?: string; departmentId?: string; maxTasks?: number; outputLanguage?: string; format?: 'quick' | 'detailed' | 'sop' }) =>
    post<{ drafts: TaskDraft[]; warnings: DraftWarning[]; meta: AiMeta }>(`${base(ws)}/drafts`, body),
  regenerate: (ws: string, body: { instruction: string; draft: TaskDraft; sections: DraftSection[]; outputLanguage?: string; feedback?: string }) =>
    post<{ draft: TaskDraft; warnings: DraftWarning[]; meta: AiMeta }>(`${base(ws)}/drafts/regenerate`, body),
  validate: (ws: string, drafts: TaskDraft[]) => post<{ drafts: TaskDraft[]; ready: boolean }>(`${base(ws)}/drafts/validate`, { drafts }),
  assist: (ws: string, body: { action: AssistAction; text?: string; title?: string; description?: string; targetLanguage?: string; existing?: string[] }) =>
    post<{ text?: string; items?: string[]; subtasks?: Array<{ title: string; priority: Priority }>; meta: AiMeta }>(`${base(ws)}/assist`, body),
  create: (ws: string, body: { drafts: TaskDraft[]; idempotencyKey: string; aiRequestId?: string }) => post<CreateResult>(`${base(ws)}/create`, body),
};
