import { apiClient, apiDownloadBlob, apiUploadWithProgress } from './client';
import type { CreateUnifiedTaskPayload } from './tasks.api';

export type IdeaVisibility = 'PRIVATE' | 'WORKSPACE' | 'DEPARTMENTS';
export type IdeaPriority = 'LOW' | 'MEDIUM' | 'HIGH' | 'URGENT';
export type ConversionMode = 'MANUAL' | 'AFTER_DAYS' | 'AT_DATETIME' | 'AFTER_APPROVAL';

export interface IdeaPerson {
  id: string;
  displayName: string | null;
  avatarUrl?: string | null;
}

export interface IdeaStage {
  id: string;
  kind: 'CAPTURED' | 'DISCUSSION' | 'REVIEW' | 'APPROVED' | 'PLANNED' | 'CONVERTED' | 'CUSTOM';
  name: string;
  color: string;
  description: string | null;
  position: number;
  wipLimit: number | null;
}

export interface IdeaDepartmentRef {
  id: string;
  name: string;
  color?: string | null;
}

export interface IdeaCapabilities {
  edit: boolean;
  share: boolean;
  move: boolean;
  archive: boolean;
  delete: boolean;
  vote: boolean;
  comment: boolean;
  suggest: boolean;
  submitReview: boolean;
  review: boolean;
  assignReviewer: boolean;
  promote: boolean;
  schedule: boolean;
}

export interface Idea {
  id: string;
  title: string;
  description: string | null;
  excerpt: string;
  category: string;
  priority: IdeaPriority;
  tags: string[];
  visibility: IdeaVisibility;
  stageId: string | null;
  position: number;
  author: IdeaPerson | null;
  authorId: string;
  assignee: IdeaPerson | null;
  assigneeId: string | null;
  assignDepartmentMembers: boolean;
  reviewer: IdeaPerson | null;
  reviewerId: string | null;
  department: IdeaDepartmentRef | null;
  departmentId: string | null;
  sharedDepartments: IdeaDepartmentRef[];
  project: { id: string; name: string; color?: string | null } | null;
  projectId: string | null;
  requiresApproval: boolean;
  reviewStatus: 'NONE' | 'PENDING' | 'CHANGES_REQUESTED' | 'APPROVED' | 'REJECTED';
  conversionMode: ConversionMode;
  conversionState:
    | 'NONE' | 'SCHEDULED' | 'WAITING_APPROVAL' | 'PROCESSING' | 'SUCCEEDED' | 'BLOCKED' | 'FAILED' | 'CANCELLED';
  conversionAfterDays: number | null;
  conversionScheduledAt: string | null;
  conversionError: string | null;
  convertedAt: string | null;
  convertedBy?: { id: string; displayName: string | null } | null;
  linkedTaskId: string | null;
  linkedTask: {
    id: string;
    taskKey: string;
    progress: number;
    statusName: string | null;
    statusColor: string | null;
    completed: boolean;
    removed: boolean;
    title?: string | null;
    accessible?: boolean;
  } | null;
  voteCount: number;
  commentCount: number;
  suggestionCount: number;
  attachmentCount: number;
  voted: boolean;
  following: boolean;
  archivedAt: string | null;
  createdAt: string;
  lastActivityAt: string;
  capabilities: IdeaCapabilities;
  reactions?: IdeaReaction[];
}

export interface IdeaReaction {
  emoji: string;
  count: number;
  mine: boolean;
}

export interface IdeaComment {
  id: string;
  parentId: string | null;
  kind: 'COMMENT' | 'SUGGESTION';
  suggestionStatus: 'OPEN' | 'ACCEPTED' | 'DECLINED' | null;
  body: string;
  removed: boolean;
  edited: boolean;
  createdAt: string;
  author: IdeaPerson | null;
  reactions: IdeaReaction[];
  canEdit: boolean;
  canDelete: boolean;
  canResolve: boolean;
  replies?: IdeaComment[];
}

export interface IdeaMeta {
  stages: IdeaStage[];
  permissions: Record<
    'create' | 'manage' | 'share' | 'collaborate' | 'suggest' | 'review' | 'promote' | 'schedule' | 'manageStages' | 'createTask',
    boolean
  >;
  isAdmin: boolean;
  departments: Array<IdeaDepartmentRef & { mine: boolean; canShare: boolean }>;
  members: Array<IdeaPerson & { canReview: boolean }>;
  categories: string[];
  tags: string[];
  reactions: string[];
}

export interface IdeaStats {
  total: number;
  mine: number;
  votes: number;
  suggestions: number;
  awaitingReview: number;
  scheduled: number;
  converted: number;
  conversionRate: number;
}

export interface IdeaQuery {
  space?: string;
  scope?: string;
  search?: string;
  stageId?: string;
  departmentId?: string;
  creatorId?: string;
  assigneeId?: string;
  tag?: string;
  priority?: string;
  category?: string;
  minVotes?: number;
  conversion?: string;
  review?: string;
  scheduledFrom?: string;
  scheduledTo?: string;
  sort?: string;
  page?: number;
  limit?: number;
}

export interface ConversionSettings {
  mode: ConversionMode;
  afterDays?: number;
  at?: string;
  confirmShare?: boolean;
}

export interface IdeaInput {
  title?: string;
  description?: string | null;
  category?: string;
  priority?: IdeaPriority;
  tags?: string[];
  visibility?: IdeaVisibility;
  departmentIds?: string[];
  departmentId?: string | null;
  assigneeId?: string | null;
  assignDepartmentMembers?: boolean;
  projectId?: string | null;
  requiresApproval?: boolean;
  reviewerId?: string | null;
  stageId?: string;
  conversion?: ConversionSettings;
}

export interface IdeaBoardColumn extends IdeaStage {
  total: number;
  wipCount: number;
  items: Idea[];
}

export interface IdeaPage {
  items: Idea[];
  meta: { page: number; limit: number; total: number; totalPages: number };
}

export interface IdeaAttachment {
  id: string;
  originalFileName: string;
  mimeType: string;
  sizeBytes: number;
  createdAt: string;
  uploader: IdeaPerson | null;
  canDelete: boolean;
}

export interface IdeaPrefill {
  task: CreateUnifiedTaskPayload & { inlineTags?: Array<{ name: string }>; assigneeIds?: string[] };
  attachments: Array<{ id: string; originalFileName: string; sizeBytes: number }>;
  requiresShareConfirmation: boolean;
  approvalSatisfied: boolean;
}

function query(params: object): string {
  const search = new URLSearchParams();
  Object.entries(params).forEach(([key, value]) => {
    if (value !== undefined && value !== null && value !== '') search.set(key, String(value));
  });
  const text = search.toString();
  return text ? `?${text}` : '';
}

const base = (ws: string, suffix = '') => `/workspaces/${ws}/ideas${suffix}`;
const send = <T,>(url: string, method: string, body?: unknown) =>
  apiClient<T>(url, { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });

export const ideasApi = {
  meta: (ws: string) => apiClient<IdeaMeta>(base(ws, '/meta')),
  stats: (ws: string) => apiClient<IdeaStats>(base(ws, '/stats')),
  list: (ws: string, q: IdeaQuery = {}) => apiClient<IdeaPage>(base(ws, query(q))),
  board: (ws: string, q: IdeaQuery = {}) => apiClient<{ stages: IdeaBoardColumn[] }>(base(ws, `/board${query(q)}`)),
  get: (ws: string, id: string) => apiClient<Idea>(base(ws, `/${id}`)),
  create: (ws: string, input: IdeaInput) => send<Idea>(base(ws), 'POST', input),
  update: (ws: string, id: string, input: IdeaInput) => send<Idea>(base(ws, `/${id}`), 'PATCH', input),
  remove: (ws: string, id: string) => send(base(ws, `/${id}`), 'DELETE'),
  archive: (ws: string, id: string) => send(base(ws, `/${id}/archive`), 'POST'),
  restore: (ws: string, id: string) => send(base(ws, `/${id}/restore`), 'POST'),
  move: (ws: string, id: string, body: { stageId: string; afterIdeaId?: string; beforeIdeaId?: string }) =>
    send(base(ws, `/${id}/move`), 'POST', body),
  bulk: (ws: string, body: { ideaIds: string[]; action: string; stageId?: string; priority?: string }) =>
    send<{ succeeded: number; failures: Array<{ ideaId: string; message: string }> }>(base(ws, '/bulk'), 'POST', body),

  createStage: (ws: string, body: Partial<IdeaStage>) => send<IdeaStage[]>(base(ws, '/stages'), 'POST', body),
  updateStage: (ws: string, id: string, body: Partial<IdeaStage>) => send<IdeaStage[]>(base(ws, `/stages/${id}`), 'PATCH', body),
  deleteStage: (ws: string, id: string) => send<IdeaStage[]>(base(ws, `/stages/${id}`), 'DELETE'),
  reorderStages: (ws: string, stageIds: string[]) => send<IdeaStage[]>(base(ws, '/stages/order'), 'PUT', { stageIds }),

  preferences: (ws: string) => apiClient<{ preferences: Record<string, unknown> }>(base(ws, '/preferences')),
  savePreferences: (ws: string, preferences: object) => send(base(ws, '/preferences'), 'PUT', { preferences }),

  vote: (ws: string, id: string, on: boolean) =>
    send<{ voted: boolean; voteCount: number }>(base(ws, `/${id}/vote`), on ? 'POST' : 'DELETE'),
  voters: (ws: string, id: string) => apiClient<Array<IdeaPerson & { votedAt: string }>>(base(ws, `/${id}/voters`)),
  comments: (ws: string, id: string, kind: 'COMMENT' | 'SUGGESTION', page = 1) =>
    apiClient<{ items: IdeaComment[]; meta: { page: number; totalPages: number; total: number } }>(
      base(ws, `/${id}/comments${query({ kind, page })}`),
    ),
  addComment: (ws: string, id: string, body: { body: string; kind?: string; parentId?: string; mentionUserIds?: string[] }) =>
    send(base(ws, `/${id}/comments`), 'POST', body),
  updateComment: (ws: string, id: string, commentId: string, body: { body?: string; suggestionStatus?: string }) =>
    send(base(ws, `/${id}/comments/${commentId}`), 'PATCH', body),
  deleteComment: (ws: string, id: string, commentId: string) => send(base(ws, `/${id}/comments/${commentId}`), 'DELETE'),
  react: (ws: string, id: string, targetId: string, emoji: string) =>
    send(base(ws, `/${id}/reactions`), 'POST', { targetId, emoji }),
  follow: (ws: string, id: string, on: boolean) => send(base(ws, `/${id}/follow`), on ? 'POST' : 'DELETE'),
  activity: (ws: string, id: string) =>
    apiClient<Array<{ id: string; action: string; detail: Record<string, any> | null; createdAt: string; actor: IdeaPerson | null }>>(
      base(ws, `/${id}/activity`),
    ),

  attachments: (ws: string, id: string) => apiClient<IdeaAttachment[]>(base(ws, `/${id}/attachments`)),
  upload: (ws: string, id: string, file: File) => {
    const form = new FormData();
    form.append('file', file);
    return apiUploadWithProgress(base(ws, `/${id}/attachments`), form);
  },
  download: (ws: string, id: string, assetId: string) => apiDownloadBlob(base(ws, `/${id}/attachments/${assetId}/download`)),
  removeAttachment: (ws: string, id: string, assetId: string) => send(base(ws, `/${id}/attachments/${assetId}`), 'DELETE'),

  submitReview: (ws: string, id: string, body: { reviewerId?: string | null; note?: string }) =>
    send(base(ws, `/${id}/review/submit`), 'POST', body),
  assignReviewer: (ws: string, id: string, reviewerId: string | null) =>
    send(base(ws, `/${id}/review/reviewer`), 'PUT', { reviewerId }),
  decide: (ws: string, id: string, decision: 'APPROVE' | 'REJECT' | 'REQUEST_CHANGES', comment?: string) =>
    send(base(ws, `/${id}/review/decision`), 'POST', { decision, comment }),
  reviewHistory: (ws: string, id: string) =>
    apiClient<Array<{ id: string; action: string; status: string | null; comment: string | null; createdAt: string; actor: IdeaPerson | null }>>(
      base(ws, `/${id}/review/history`),
    ),

  prefill: (ws: string, id: string) => apiClient<IdeaPrefill>(base(ws, `/${id}/conversion/prefill`)),
  convert: (ws: string, id: string, task: CreateUnifiedTaskPayload, confirmShare: boolean) =>
    send<{ ideaId: string; taskId: string; skippedAttachments: string[] }>(base(ws, `/${id}/convert`), 'POST', { task, confirmShare }),
  schedule: (ws: string, id: string, settings: ConversionSettings) => send(base(ws, `/${id}/conversion`), 'PUT', settings),
  cancelConversion: (ws: string, id: string) => send(base(ws, `/${id}/conversion`), 'DELETE'),
  retryConversion: (ws: string, id: string) =>
    send<{ state: string; error: string | null }>(base(ws, `/${id}/conversion/retry`), 'POST'),
};
