import { API_CONFIG, apiClient, getAccessToken, refreshAccessToken } from './client';
import { ApiError } from './errors';

export interface Person { id: string; displayName: string | null; avatarUrl?: string | null }
export interface Named { id: string; name: string; color?: string | null }
export interface ApproverRef { type: string; userIds?: string[]; roleKeys?: string[]; departmentIds?: string[]; departmentSource?: string; spread?: string; clientIds?: string[] }
export interface Condition { field: string; operator: string; value?: unknown; value2?: unknown }
export interface ConditionGroup { op: 'AND' | 'OR'; items: Array<Condition | ConditionGroup> }
export interface ScopeFilter { type: string; ids?: string[]; includeChildren?: boolean; condition?: Condition }
export interface RuleAction { type: string; config?: Record<string, any> }
export interface Escalation { afterMinutes: number; action: string; approvers?: ApproverRef[] }
export interface Level {
  id: string; name: string; approvers: ApproverRef[]; mode: string; minApprovals?: number; rejectionPolicy?: string; onReject?: string; entryConditions?: ConditionGroup | null;
  reviewChecklist?: Array<{ id: string; label: string; required?: boolean }>; requireComment?: boolean; requireProof?: boolean; deadlineMinutes?: number | null; businessHours?: boolean;
  remindBefore?: number[]; remindAfter?: number[]; escalations?: Escalation[]; fallback?: ApproverRef[]; independent?: boolean; allowDelegation?: boolean; allowReassign?: boolean; allowEscalate?: boolean;
  allowSelf?: boolean; mandatory?: boolean; autoApprove?: ConditionGroup | null; reviewsFields?: string[];
}
export interface GraphNode { id: string; type: string; name?: string; x?: number; y?: number; config?: Record<string, any> }
export interface GraphEdge { id: string; from: string; to: string; port?: string }
export interface RuleDefinition {
  builder: 'BASIC' | 'ADVANCED'; trigger: { type: string; statusIds?: string[]; milestoneIds?: string[] }; scope: { include: ScopeFilter[]; exclude: ScopeFilter[] }; conditions: ConditionGroup | null;
  method: 'APPROVAL' | 'AUTOMATIC' | 'NONE'; chain: 'SEQUENTIAL' | 'PARALLEL'; levels: Level[]; graph?: { nodes: GraphNode[]; edges: GraphEdge[] } | null;
  requirements: { checklist?: boolean; customFieldIds?: string[]; attachments?: number; remarks?: boolean; proof?: boolean; subtasks?: boolean; timeLogs?: boolean };
  rejection: { mode: string; statusId?: string }; resubmission: { mode: string; maxRevisions?: number }; statuses: { submitted?: string; changes?: string; approved?: string };
  actions: Record<'approved' | 'rejected' | 'changes' | 'timeout' | 'cancelled', RuleAction[]>; mutedEvents: string[]; allowBulk: boolean; allowSelf: boolean; overridable: boolean; cumulative: boolean; completeOnApprove: boolean;
}
export interface ApprovalRule {
  id: string; name: string; description: string | null; priority: number; status: 'DRAFT' | 'PUBLISHED' | 'DISABLED' | 'ARCHIVED'; isActive: boolean; builderMode: string; definition: RuleDefinition;
  publishedVersion: number | null; publishedAt: string | null; hasDraftChanges: boolean; updatedAt: string; requestCount?: number;
  versions?: Array<{ id: string; version: number; createdAt: string; notes: string | null; isCurrent: boolean }>;
}
export interface RuleIssue { severity: 'ERROR' | 'WARNING'; path: string; message: string }
export interface FieldInfo { key: string; label: string; type: 'text' | 'number' | 'boolean' | 'date' | 'option' | 'options'; source?: string; options?: Array<{ value: string; label: string }> }
export interface RuleOptions {
  fields: FieldInfo[]; operators: Record<string, string[]>; approverTypes: Record<string, string>; roles: Array<{ key: string; name: string }>; automations: Named[]; teams: Named[]; recurring: Named[];
  members: Array<{ id: string; name: string; avatarUrl?: string | null; designation?: string | null; roleName?: string; departmentId?: string | null }>;
}
export interface RuleTemplate { key: string; name: string; description: string; needs?: string; definition: RuleDefinition }
export interface ApprovalSettings {
  enabled: boolean; allowSelfApproval: boolean; allowDelegation: boolean; allowWithdrawal: boolean; allowBulkApproval: boolean; evaluationMode: string; defaultWorkflowId: string | null; independentReview: boolean;
  samePersonPolicy: string; approveCommentRequired: boolean; criticalFields: string[]; materialFields: string[]; maxRevisions: number; businessHours: boolean; businessStart: string; businessEnd: string; showApprovers: boolean; allowExternalClient: boolean;
}
export type ApprovalPermissions = Record<
  'viewAll' | 'viewDepartment' | 'respond' | 'bulk' | 'delegate' | 'reassign' | 'escalate' | 'override' | 'cancel' | 'ruleCreate' | 'ruleEdit' | 'rulePublish' | 'ruleArchive' | 'reports' | 'reportExport' | 'audit' | 'manage' | 'hierarchy', boolean
>;
export interface ApprovalItem {
  id: string; title: string | null; status: string; displayStatus: string; checkpoint: string; priority: string; currentStage: number; totalStages: number; submissionVersion: number; requestedAt: string; dueAt: string | null; resolvedAt: string | null; escalatedAt: string | null;
  task: { id: string; taskKey: string; title: string; priority: string; dueDate: string | null; project: Named | null; department: Named | null } | null; requester: Person; workflow: Named | null; department: Named | null; project: Named | null;
  currentApprovers: Person[]; currentLevels: Array<{ id: string; name: string; levelNumber: number | null; dueAt: string | null; status: string }>; canDecide: boolean; myStageId: string | null; bulkAllowed: boolean;
}
export interface Seat { id: string; userId: string; user: Person; status: string; source: string; sourceLabel: string; reason: string | null; originalName: string | null; respondedAt: string | null; assignedAt: string; isExternal: boolean }
export interface LevelView {
  nodeId: string; stageId: string | null; levelNumber: number; name: string; mode: string; minApprovals: number | null; status: string; activatedAt: string | null; dueAt: string | null; completedAt: string | null; overdueAt: string | null; escalatedAt: string | null;
  carriedOver: boolean; blockedReason: string | null; approvers: Seat[]; expected: string[]; reviewChecklist: Array<{ id: string; label: string; required?: boolean }>; requireComment: boolean; requireProof: boolean; allowDelegation: boolean; allowReassign: boolean; allowEscalate: boolean;
}
export interface ApprovalDetails extends Omit<ApprovalItem, 'task'> {
  task: any; rule: { name: string; version: number }; levels: LevelView[]; stages: Array<{ id: string; name: string; nodeType: string; status: string; submissionVersion: number; levelNumber: number | null; activatedAt: string; completedAt: string | null; approvers: Seat[] }>;
  decisions: Array<{ id: string; stageId: string | null; decision: string; comment: string | null; decidedAt: string; submissionVersion: number; approver: Person; isOverride: boolean; attachments: any[] | null }>;
  submissions: Array<{ id: string; version: number; notes: string | null; evidenceUrls: string | null; submittedAt: string; submittedBy: Person; snapshot: Record<string, any> | null; changed: string[]; resubmission: boolean }>;
  comments: Array<{ id: string; content: string; createdAt: string; author: Person; attachments: any[] | null }>;
  timeline: Array<{ id: string; at: string; action: string; text: string; actor: { id: string | null; displayName: string | null }; notes: string | null }>;
  actions: Record<'approve' | 'requestChanges' | 'reject' | 'requestProof' | 'comment' | 'delegate' | 'reassign' | 'escalate' | 'override' | 'cancel' | 'retryBlocked' | 'retryActions' | 'withdraw' | 'resubmit', boolean> & { stageId: string | null };
  actionExecutions: Array<{ id: string; type: string; status: string; lastError: string | null }>; changeKind: string | null; revisionNotes: string | null; rejectionReason: string | null; notes: string | null; requirements: RuleDefinition['requirements'];
  workCompletedAt: string | null; startedAt: string | null; finalizedAt: string | null; blockedReason: string | null; cancelledReason: string | null;
}
export interface TaskApproval {
  enabled: boolean; required: boolean; satisfied: boolean; hold: string | null; approvalStatus: string | null; workCompletedAt: string | null; approvedAt: string | null; completedAt: string | null; request: (ApprovalDetails & { limited?: boolean }) | null;
  preview: { ruleName: string; reason: string | null; method: string; requirements: RuleDefinition['requirements']; issues: Array<{ code: string; message: string }>; levels: Array<{ nodeId: string; levelNumber: number; name: string; mode: string; conditional: boolean; deadlineMinutes: number | null; approvers: Array<Person & { reason: string }>; blockedReason: string | null }> } | null;
  history: Array<{ id: string; checkpoint: string; displayStatus: string; requestedAt: string; resolvedAt: string | null; attempts: number; ruleName: string | null; requester: Person }>;
}
export interface Delegation { id: string; primaryUserId: string; backupUserId: string; primaryUser: Person; backupUser: Person; startDate: string; endDate: string; reason: string | null; departmentIds: string[]; projectIds: string[]; approvalTypes: string[]; state: string }
export interface Summary {
  metrics: Record<'totalRequests' | 'pendingRequests' | 'awaitingMyApproval' | 'approvedRequests' | 'rejectedRequests' | 'changesRequested' | 'overdueApprovals' | 'escalated' | 'blocked' | 'approvedToday' | 'submittedByMe' | 'averageTurnaroundHours', number>;
  permissions: ApprovalPermissions; departmentWisePending: Array<Named & { pendingCount: number }>;
}
export interface Simulation {
  checkpoint: string; enabled: boolean; selected: { name: string; version: number | null; outcome: string; reason: string; requiresApproval: boolean };
  rules: Array<{ workflowId: string; name: string; matched: boolean; selected: boolean; reason: string; trace: Array<{ label: string; operator: string; expected: unknown; actual: unknown; passed: boolean }> }>;
  steps: Array<any>; requirements: RuleDefinition['requirements'] | null; actions: RuleDefinition['actions'] | null; warnings: RuleIssue[];
}
export interface ReportData { key: string; summary: Record<string, number | null>; truncated: boolean; columns: Record<string, string>; rows: Array<Record<string, any>>; bottleneck?: { name: string; averageHours: number } | null; pendingPerApprover?: Array<{ id: string; name: string; pending: number }> }
/** Kept for the task form, which lets people choose a published rule. */
export interface ApprovalWorkflow { id: string; name: string; description?: string | null; status: string; isDefault: boolean; stages: any[]; version: number }
export type ApprovalModuleType = string;

const get = async <T>(p: string) => (await apiClient.get<T>(p)).data;
const post = async <T>(p: string, b: unknown = {}) => (await apiClient.post<T>(p, b)).data;
const patch = async <T>(p: string, b: unknown = {}) => (await apiClient.patch<T>(p, b)).data;
const put = async <T>(p: string, b: unknown = {}) => (await apiClient.put<T>(p, b)).data;
const qs = (q: Record<string, unknown>) => {
  const s = new URLSearchParams(Object.entries(q).filter(([, v]) => v !== undefined && v !== null && v !== '').map(([k, v]) => [k, String(v)])).toString();
  return s ? `?${s}` : '';
};
const w = (id: string) => `/workspaces/${id}`;

async function raw(path: string, init: RequestInit = {}): Promise<Response> {
  const run = (token: string | null) => fetch(`${API_CONFIG.baseUrl}${path}`, { ...init, credentials: 'include', headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}) } });
  let res = await run(getAccessToken());
  if (res.status === 401 && (await refreshAccessToken())) res = await run(getAccessToken());
  if (!res.ok) {
    const body = await res.json().catch(() => null);
    throw new ApiError({ status: res.status, code: body?.error?.code, title: body?.error?.message || 'That did not work. Try again.' });
  }
  return res;
}

export const approvalsApi = {
  summary: (ws: string) => get<Summary>(`${w(ws)}/approval-dashboard`),
  getDashboardSummary: (ws: string) => get<Summary>(`${w(ws)}/approval-dashboard`),
  permissions: (ws: string) => get<ApprovalPermissions>(`${w(ws)}/approval-permissions`),
  list: (ws: string, q: Record<string, unknown>) => get<{ items: ApprovalItem[]; meta: { page: number; limit: number; total: number; totalPages: number } }>(`${w(ws)}/approvals${qs(q)}`),
  details: (id: string) => get<ApprovalDetails>(`/approvals/${id}`),
  decide: (id: string, b: { decision: string; comment?: string; stageId?: string; submissionVersion?: number; checklist?: string[]; attachments?: unknown[]; idempotencyKey?: string }) => post<ApprovalDetails>(`/approvals/${id}/decisions`, b),
  resubmit: (id: string, b: { notes?: string; evidenceUrls?: string[] }) => post<ApprovalDetails>(`/approvals/${id}/resubmit`, b),
  withdraw: (id: string, reason?: string) => post<ApprovalDetails>(`/approvals/${id}/withdraw`, { reason }),
  cancel: (id: string, reason: string) => post<ApprovalDetails>(`/approvals/${id}/cancel`, { reason }),
  comment: (id: string, b: { content: string; attachments?: unknown[] }) => post(`/approvals/${id}/comments`, b),
  delegate: (id: string, b: { stageId?: string; toUserId: string; reason: string }) => post<ApprovalDetails>(`/approvals/${id}/delegate`, b),
  reassign: (id: string, b: { stageId?: string; fromUserId?: string; toUserId: string; reason: string }) => post<ApprovalDetails>(`/approvals/${id}/reassign`, b),
  escalate: (id: string, b: { stageId?: string; reason: string }) => post<ApprovalDetails>(`/approvals/${id}/escalate`, b),
  override: (id: string, b: { decision: string; stageId?: string; reason: string }) => post<ApprovalDetails>(`/approvals/${id}/override`, b),
  retryBlocked: (id: string) => post<ApprovalDetails>(`/approvals/${id}/resolve-approvers`),
  retryActions: (id: string) => post<ApprovalDetails>(`/approvals/${id}/retry-actions`),
  bulk: (ws: string, b: { requestIds: string[]; action: string; comment?: string }) => post<{ successful: string[]; failed: Array<{ id: string; error: string }> }>(`${w(ws)}/approvals/bulk`, b),
  upload: async (id: string, file: File) => {
    const form = new FormData();
    form.append('file', file);
    return (await (await raw(`/approvals/${id}/attachments`, { method: 'POST', body: form })).json()).data as { id: string; originalFileName: string };
  },
  attachment: async (id: string, name: string, show = false) => {
    const url = URL.createObjectURL(await (await raw(`/attachments/${id}/download`)).blob());
    if (show) return url;
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
    return url;
  },

  task: (id: string) => get<TaskApproval>(`/tasks/${id}/approval`),
  submitTask: (id: string, b: { remarks?: string; evidenceUrls?: string[]; idempotencyKey?: string }) => post<ApprovalDetails>(`/tasks/${id}/approval/submit`, b),

  rules: (ws: string, archived = false) => get<ApprovalRule[]>(`${w(ws)}/approval-rules${archived ? '?archived=true' : ''}`),
  rule: (id: string) => get<ApprovalRule>(`/approval-rules/${id}`),
  ruleOptions: (ws: string) => get<RuleOptions>(`${w(ws)}/approval-rules/options`),
  templates: (ws: string) => get<RuleTemplate[]>(`${w(ws)}/approval-rules/templates`),
  executions: (ws: string, q: Record<string, unknown>) => get<{ items: any[]; meta: { total: number; page: number; limit: number } }>(`${w(ws)}/approval-rules/executions${qs(q)}`),
  createRule: (ws: string, b: { name: string; description?: string; definition?: RuleDefinition; templateKey?: string }) => post<ApprovalRule>(`${w(ws)}/approval-rules`, b),
  updateRule: (id: string, b: { name?: string; description?: string; definition?: RuleDefinition; expectedUpdatedAt?: string }) => patch<ApprovalRule>(`/approval-rules/${id}`, b),
  orderRules: (ws: string, ids: string[]) => patch<ApprovalRule[]>(`${w(ws)}/approval-rules/order`, { ids }),
  publishRule: (id: string, notes?: string) => post<ApprovalRule>(`/approval-rules/${id}/publish`, { notes }),
  ruleAction: (id: string, action: 'duplicate' | 'enable' | 'disable' | 'archive' | 'restore') => post<ApprovalRule>(`/approval-rules/${id}/${action}`),
  restoreVersion: (id: string, version: number) => post<ApprovalRule>(`/approval-rules/${id}/versions/${version}/restore`),
  validate: (ws: string, definition: RuleDefinition) => post<RuleIssue[]>(`${w(ws)}/approval-rules/validate`, { definition }),
  simulate: (ws: string, b: Record<string, unknown>) => post<Simulation>(`${w(ws)}/approval-rules/simulate`, b),

  getSettings: (ws: string) => get<ApprovalSettings>(`${w(ws)}/approval-settings`),
  updateSettings: (ws: string, b: Partial<ApprovalSettings>) => patch<ApprovalSettings>(`${w(ws)}/approval-settings`, b),
  delegations: (ws: string) => get<Delegation[]>(`${w(ws)}/approval-delegations`),
  createDelegation: (ws: string, b: Record<string, unknown>) => post<Delegation & { movedRequests: number }>(`${w(ws)}/approval-delegations`, b),
  endDelegation: async (id: string) => (await apiClient.delete(`/approval-delegations/${id}`)).data,
  audit: (ws: string, q: Record<string, unknown>) => get<{ items: any[]; meta: { page: number; total: number; totalPages: number } }>(`${w(ws)}/approval-audit${qs(q)}`),
  report: (ws: string, key: string, q: Record<string, unknown>) => get<ReportData>(`${w(ws)}/approval-reports/${key}${qs(q)}`),
  reportCsv: async (ws: string, key: string, q: Record<string, unknown>) => {
    const url = URL.createObjectURL(await (await raw(`${w(ws)}/approval-reports/${key}/csv${qs(q)}`)).blob());
    const a = document.createElement('a');
    a.href = url;
    a.download = `approvals-${key}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  },
  listWorkflows: (ws: string) => get<ApprovalWorkflow[]>(`${w(ws)}/approval-workflows?status=ACTIVE`),
};

export const hierarchyApi = {
  chart: (ws: string) => get<any>(`${w(ws)}/org-chart`),
  department: (id: string) => get<any>(`/departments/${id}/structure`),
  saveDepartment: (id: string, b: unknown) => put<any>(`/departments/${id}/structure`, b),
  person: (ws: string, userId: string) => get<any>(`${w(ws)}/members/${userId}/reporting`),
  savePerson: (ws: string, userId: string, b: unknown) => put<any>(`${w(ws)}/members/${userId}/reporting`, b),
  project: (id: string) => get<any>(`/projects/${id}/approval-structure`),
  saveProject: (id: string, b: unknown) => put<any>(`/projects/${id}/approval-structure`, b),
};
