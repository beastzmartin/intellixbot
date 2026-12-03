import { apiClient } from './client';

export type IdeaAiAction = 'improve' | 'expand' | 'summarize' | 'alternatives' | 'feasibility' | 'action_plan';
export type IdeaAiFeature = 'structure' | 'voice' | 'assist' | 'discussion' | 'similar' | 'proposal';

export interface FeatureState {
  available: boolean;
  reason: string | null;
  code: string | null;
  dailyLimit: number | null;
}

export interface AiResultMeta {
  requestId: string;
  model: string;
  cached: boolean;
  fallbackUsed: boolean;
  latencyMs: number;
}

export interface IdeaAiContext {
  available: boolean;
  reason: string | null;
  features: Record<IdeaAiFeature, FeatureState>;
  actions: IdeaAiAction[];
  effortLevels: Record<string, string>;
  categories: string[];
  permissions: { create: boolean; promote: boolean };
  limits: { maxInputChars: number; maxAudioBytes: number; maxAudioSeconds: number };
}

export interface StructuredIdea {
  title: string;
  summary: string;
  objective: string;
  expectedBenefits: string[];
  category: string;
  implementationApproach: string;
  estimatedEffort: { level: 'XS' | 'S' | 'M' | 'L' | 'XL'; label: string; rationale: string };
  risks: string[];
  nextSteps: string[];
  priority: 'LOW' | 'MEDIUM' | 'HIGH' | 'URGENT';
  tags: string[];
  openQuestions: string[];
}

export interface ActionResults {
  improve: { title: string; description: string; changes: string[] };
  expand: { description: string; additions: string[] };
  summarize: { summary: string; keyPoints: string[] };
  alternatives: { alternatives: Array<{ title: string; description: string; tradeoffs: string; betterWhen: string }> };
  feasibility: {
    overall: 'HIGH' | 'MEDIUM' | 'LOW';
    summary: string;
    dimensions: Array<{ dimension: string; rating: 'HIGH' | 'MEDIUM' | 'LOW'; reasoning: string }>;
    assumptions: string[];
    blockers: string[];
    openQuestions: string[];
  };
  action_plan: {
    phases: Array<{ name: string; goal: string; steps: Array<{ title: string; detail: string; ownerRole: string; duration: string }> }>;
    milestones: string[];
    successMeasures: string[];
  };
}

export interface ActionResponse<A extends IdeaAiAction = IdeaAiAction> {
  action: A;
  result: ActionResults[A];
  source: { ideaId: string; updatedAt: string } | null;
  canApply: boolean;
  meta: AiResultMeta;
}

export interface DiscussionPoint {
  text: string;
  commentIds: string[];
}

export interface DiscussionSummary {
  counts: {
    votes: number;
    comments: number;
    suggestions: { total: number; open: number; accepted: number; declined: number };
    reactions: Array<{ emoji: string; count: number }>;
    participants: number;
    analysed: number;
  };
  summary: null | {
    summary: string;
    sentiment: 'POSITIVE' | 'MIXED' | 'NEGATIVE' | 'NEUTRAL';
    themes: DiscussionPoint[];
    agreements: DiscussionPoint[];
    concerns: DiscussionPoint[];
    openQuestions: DiscussionPoint[];
    suggestionHighlights: DiscussionPoint[];
  };
  insufficient: boolean;
  meta: AiResultMeta | null;
}

export interface SimilarIdea {
  id: string;
  title: string;
  visibility: string;
  stage: string | null;
  converted: boolean;
  archived: boolean;
  votes: number;
  score: number;
  sharedTerms: string[];
  relation: 'DUPLICATE' | 'OVERLAPPING' | 'RELATED' | 'COMPLEMENTARY' | null;
  reason: string | null;
}

export interface ProjectProposal {
  name: string;
  summary: string;
  objectives: string[];
  inScope: string[];
  outOfScope: string[];
  deliverables: string[];
  milestones: Array<{ name: string; description: string; durationWeeks: number | null }>;
  risks: Array<{ risk: string; mitigation: string }>;
  successMetrics: string[];
  departments: Array<{ id: string; name: string }>;
  estimatedDuration: string;
}

export interface IdeaDraftInput {
  title: string;
  description?: string | null;
  category?: string | null;
}

const base = (ws: string) => `/workspaces/${ws}/ai/ideas`;
// The server allows up to 45 s per model attempt, with fallbacks
const AI_TIMEOUT = 150_000;
const post = <T>(path: string, body: unknown) => apiClient<T>(path, { method: 'POST', body: JSON.stringify(body), timeoutMs: AI_TIMEOUT });

export const aiIdeasApi = {
  context: (ws: string) => apiClient<IdeaAiContext>(`${base(ws)}/context`),
  transcribe: (ws: string, audio: Blob, fileName: string, language?: string) => {
    const form = new FormData();
    form.append('file', audio, fileName);
    if (language) form.append('language', language);
    return apiClient<{ text: string; language: string | null; durationSeconds: number | null }>(`${base(ws)}/transcribe/upload`, {
      method: 'POST',
      body: form,
      timeoutMs: 400_000,
    });
  },
  structure: (ws: string, body: { text: string; outputLanguage?: string; regenerate?: boolean }) =>
    post<{ idea: StructuredIdea; description: string; meta: AiResultMeta }>(`${base(ws)}/structure`, body),
  action: <A extends IdeaAiAction>(
    ws: string,
    body: { action: A; ideaId?: string; draft?: IdeaDraftInput; note?: string; outputLanguage?: string; regenerate?: boolean },
  ) => post<ActionResponse<A>>(`${base(ws)}/actions`, body),
  similar: (ws: string, body: { ideaId?: string; draft?: IdeaDraftInput; explain?: boolean }) =>
    post<{ matches: SimilarIdea[]; explained: boolean; meta: AiResultMeta | null }>(`${base(ws)}/similar`, body),
  discussion: (ws: string, ideaId: string, body: { regenerate?: boolean } = {}) =>
    post<DiscussionSummary>(`${base(ws)}/${ideaId}/discussion-summary`, body),
  proposal: (ws: string, ideaId: string, body: { note?: string; regenerate?: boolean } = {}) =>
    post<{ proposal: ProjectProposal; description: string; canCreateProject: boolean; meta: AiResultMeta }>(`${base(ws)}/${ideaId}/proposal`, body),
  taskPlan: (ws: string, ideaId: string) =>
    apiClient<{ instruction: string; projectId: string | null; departmentId: string | null; requiresShareConfirmation: boolean }>(
      `${base(ws)}/${ideaId}/task-plan`,
    ),
  linkTasks: (ws: string, ideaId: string, body: { taskIds: string[]; confirmShare?: boolean }) =>
    post<{ ideaId: string; taskId: string; taskIds: string[]; skippedAttachments: string[] }>(`${base(ws)}/${ideaId}/link-tasks`, body),
};
