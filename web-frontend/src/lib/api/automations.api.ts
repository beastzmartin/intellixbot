import { apiClient } from './client';

export type FieldType = 'text' | 'number' | 'date' | 'enum' | 'user' | 'users' | 'department' | 'project' | 'boolean';
export type Option = { value: string; label: string };
export interface FieldDef {
  key: string;
  label: string;
  type: FieldType;
  options?: Option[];
  changeTracked?: boolean;
}
export type Availability = { state: 'AVAILABLE' } | { state: 'UNAVAILABLE'; reason: string; requires?: string };
export interface TriggerDef {
  key: string;
  module: string;
  label: string;
  phrase?: string;
  description: string;
  source: 'EVENT' | 'SCHEDULE' | 'SWEEP' | 'WEBHOOK';
  resourceType: 'task' | 'idea' | 'approval' | 'none';
  fields: FieldDef[];
  config?: 'SCHEDULE' | 'DUE_SOON' | 'WEBHOOK';
  integration?: string;
  availability: Availability;
}
export interface ActionParam {
  key: string;
  label: string;
  type: 'text' | 'longtext' | 'number' | 'enum' | 'user' | 'users' | 'status' | 'department' | 'tasklist' | 'recipient' | 'duration' | 'date' | 'stringlist'
    | 'team' | 'channels' | 'whatsapp_sender' | 'whatsapp_template' | 'template_params' | 'url' | 'http_method' | 'headers' | 'credential' | 'json';
  required?: boolean;
  templated?: boolean;
  options?: Option[];
  help?: string;
}
export interface ActionDef {
  key: string;
  module: string;
  label: string;
  description: string;
  params: ActionParam[];
  needsTask?: boolean;
  needsIdea?: boolean;
  outputs?: FieldDef[];
  availability: Availability;
}
export interface Catalog {
  triggers: TriggerDef[];
  actions: ActionDef[];
  operatorsByType: Record<FieldType, string[]>;
  operatorLabels: Record<string, string>;
  changedOperator: string;
}

export interface Schedule {
  kind: 'ONCE' | 'DAILY' | 'WEEKLY' | 'MONTHLY';
  at?: string;
  time?: string;
  days?: number[];
  dayOfMonth?: number;
  timezone: string;
}
export interface ConditionLeaf { id: string; field: string; operator: string; value?: unknown }
export interface ConditionGroup { id: string; match: 'ALL' | 'ANY'; items: ConditionLeaf[] }
export type ConditionItem = ConditionLeaf | ConditionGroup;
export interface RuleAction { id: string; key: string; config: Record<string, unknown> }
export interface RuleSettings {
  onFailure: 'STOP' | 'CONTINUE';
  maxRetries: number;
  delayMinutes: number;
  cooldownMinutes: number;
  maxRunsPerHour: number | null;
  maxRunsPerDay: number | null;
  expiresAt: string | null;
}
export interface WebhookField { name: string; label: string; type: 'text' | 'number' | 'boolean' | 'date'; required: boolean }
export interface TemplateParam { source: 'var' | 'fixed'; value: string; fallback?: string }
export interface RuleDefinition {
  trigger: { key: string; config?: { schedule?: Schedule; dueSoonHours?: number; webhookFields?: WebhookField[] } };
  conditions: { match: 'ALL' | 'ANY'; items: ConditionItem[] };
  actions: RuleAction[];
  settings: RuleSettings;
}
export interface Issue { path: string; message: string; severity: 'ERROR' | 'WARNING' }

export type RuleStatus = 'DRAFT' | 'ACTIVE' | 'PAUSED' | 'ERROR' | 'ARCHIVED';
export interface Rule {
  id: string;
  name: string;
  description: string | null;
  status: RuleStatus;
  draft: RuleDefinition;
  draftRevision: number;
  summary: string;
  triggerKey: string | null;
  triggerLabel: string | null;
  module: string | null;
  actionLabels: string[];
  publishedVersion: number | null;
  liveTriggerKey: string | null;
  errorReason: string | null;
  nextFireAt: string | null;
  totalRuns: number;
  lastRunAt: string | null;
  lastRunStatus: string | null;
  ownerId: string;
  createdById: string;
  createdByName?: string;
  createdAt: string;
  updatedAt: string;
  issues?: Issue[];
  liveSummary?: string | null;
  draftDiffersFromLive?: boolean | null;
}
export interface RuleStats {
  total: number; active: number; paused: number; draft: number; error: number;
  runs: number; succeeded: number; failed: number; skipped: number; inProgress: number;
}
export interface Example {
  id: string;
  name: string;
  description: string;
  category: string;
  integrations: string[];
  needs: string[];
  definition: RuleDefinition;
  summary: string;
  triggerLabel: string;
  actionLabels: string[];
  conditionCount: number;
  usable: boolean;
  unavailableReason: string | null;
}
export interface WhatsAppTemplate { name: string; language: string; category: string | null; paramCount: number; body: string }
export interface WhatsAppSender { id: string; name: string; number: string | null; healthy: boolean; templates: WhatsAppTemplate[] }
export interface Credential { id: string; name: string; kind: 'BEARER' | 'HEADER' | 'BASIC'; headerName?: string | null; hint: string; lastUsedAt?: string | null }
export interface Usage { rules: { used: number; limit: number | null }; activeRules: { used: number; limit: number | null }; monthlyRuns: { used: number; limit: number | null }; actionsPerRule: { limit: number | null } }
export interface Analytics {
  from: string;
  to: string;
  runs: { total: number; succeeded: number; partial: number; failed: number; skipped: number; cancelled: number; inProgress: number };
  successRate: number | null;
  averageDurationMs: number | null;
  topRules: Array<{ ruleId: string; name: string; runs: number }>;
  topFailures: Array<{ reason: string; count: number }>;
  actions: Array<{ key: string; label: string; total: number; succeeded: number; failed: number }>;
  messages: Array<{ channel: string; initiated: number; delivered: number; failed: number; chargedMinor: number }>;
}
export interface WebhookEndpoint { id: string; url: string; secretHint: string; isEnabled?: boolean; lastReceivedAt?: string | null; rejectedCount?: number; secret?: string }
export interface EditorOptions {
  timezone: string;
  members: Array<{ id: string; name: string }>;
  statuses: Array<{ id: string; name: string; category: string; projectId: string | null }>;
  taskLists: Array<{ id: string; name: string }>;
  departments: Array<{ id: string; name: string }>;
  teams: Array<{ id: string; name: string }>;
  whatsappSenders: WhatsAppSender[];
  email: { connected: boolean; name?: string; healthy?: boolean };
  credentials: Array<{ id: string; name: string; kind: string; hint: string }>;
}
export interface ConditionResult { id: string; passed: boolean; reason: string }
export interface TestResult {
  simulated: true;
  source: 'RECORD' | 'SAMPLE';
  matched: boolean;
  summary: string;
  conditions: ConditionResult[];
  variables: Record<string, unknown>;
  actions: Array<{ id: string; key: string; label: string; wouldRun: boolean; filled: Record<string, unknown>; missingVariables: string[]; recipients: number | null; usage: { channel: string; messages: number; withPhone?: number; platformCharge: string } | null; preview: string | null; problems: string[] }>;
  issues: Issue[];
  runId: string;
}
export type RunStatus = 'QUEUED' | 'RUNNING' | 'WAITING' | 'SUCCEEDED' | 'SKIPPED' | 'PARTIAL' | 'FAILED' | 'CANCELLED';
export interface RunSummary {
  id: string;
  ruleId: string;
  ruleName: string;
  version: number | null;
  status: RunStatus;
  mode: string;
  triggerKey: string;
  triggerLabel: string;
  resourceType: string | null;
  resourceId: string | null;
  error: string | null;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  durationMs: number | null;
}
export interface RunDetail extends Omit<RunSummary, 'durationMs'> {
  versionSummary: string;
  triggerEventId: string | null;
  correlationId: string;
  chainDepth: number;
  wakeAt: string | null;
  conditions: ConditionResult[];
  variables: Record<string, unknown>;
  steps: Array<{
    index: number; actionId: string; actionKey: string; label: string; status: string; attempts: number; output: Record<string, unknown> | null; error: string | null; startedAt: string | null; finishedAt: string | null;
    retryable: boolean;
    deliveries: Array<{ channel: string; status: string; errorCode: string | null; billing: string | null; amountMinor: number | null; currency: string | null; ledgerRef: string | null }>;
  }>;
}

const base = (ws: string, path = '') => `/workspaces/${encodeURIComponent(ws)}/automations${path}`;
const send = <T,>(url: string, method: string, body?: unknown) => apiClient<T>(url, { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
const qs = (q: Record<string, unknown>) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(q)) if (v !== undefined && v !== null && v !== '') p.set(k, String(v));
  const s = p.toString();
  return s ? `?${s}` : '';
};

export const automationsApi = {
  catalog: (ws: string) => apiClient<Catalog>(base(ws, '/catalog')),
  examples: (ws: string) => apiClient<Example[]>(base(ws, '/examples')),
  options: (ws: string) => apiClient<EditorOptions>(base(ws, '/options')),
  list: (ws: string, q: { search?: string; status?: string; module?: string; sort?: string } = {}) => apiClient<{ rules: Rule[]; stats: RuleStats }>(base(ws, qs(q))),
  get: (ws: string, id: string) => apiClient<Rule>(base(ws, `/${id}`)),
  create: (ws: string, body: { name?: string; description?: string | null; definition?: RuleDefinition; exampleId?: string }) => send<Rule>(base(ws), 'POST', body),
  update: (ws: string, id: string, body: { name?: string; description?: string | null; definition?: RuleDefinition; expectedRevision?: number }) => send<Rule>(base(ws, `/${id}`), 'PATCH', body),
  publish: (ws: string, id: string, activate = false) => send<Rule>(base(ws, `/${id}/publish`), 'POST', { activate }),
  activate: (ws: string, id: string) => send<Rule>(base(ws, `/${id}/activate`), 'POST'),
  pause: (ws: string, id: string) => send<Rule>(base(ws, `/${id}/pause`), 'POST'),
  duplicate: (ws: string, id: string) => send<Rule>(base(ws, `/${id}/duplicate`), 'POST'),
  archive: (ws: string, id: string) => send<{ id: string }>(base(ws, `/${id}/archive`), 'POST'),
  restore: (ws: string, id: string) => send<Rule>(base(ws, `/${id}/restore`), 'POST'),
  remove: (ws: string, id: string) => send<{ id: string }>(base(ws, `/${id}`), 'DELETE'),
  versions: (ws: string, id: string) => apiClient<Array<{ id: string; version: number; summary: string; publishedByName: string; createdAt: string }>>(base(ws, `/${id}/versions`)),
  test: (ws: string, id: string, body: { resourceId?: string; sample?: Record<string, unknown>; changed?: string[]; definition?: RuleDefinition }) => send<TestResult>(base(ws, `/${id}/test`), 'POST', body),
  runs: (ws: string, q: { ruleId?: string; status?: string; triggerKey?: string; actionKey?: string; mode?: string; from?: string; to?: string; runId?: string; page?: number } = {}) => apiClient<{ total: number; page: number; runs: RunSummary[] }>(base(ws, `/runs${qs(q)}`)),
  run: (ws: string, runId: string) => apiClient<RunDetail>(base(ws, `/runs/${runId}`)),
  resolveStep: (ws: string, runId: string, index: number, decision: 'RETRY' | 'DONE', confirmed = false) => send<RunDetail>(base(ws, `/runs/${runId}/steps/${index}/resolve`), 'POST', { decision, confirmed }),
  analytics: (ws: string, q: { from?: string; to?: string } = {}) => apiClient<Analytics>(base(ws, `/analytics${qs(q)}`)),
  usage: (ws: string) => apiClient<Usage>(base(ws, '/usage')),
  credentials: (ws: string) => apiClient<Credential[]>(base(ws, '/credentials')),
  createCredential: (ws: string, body: { name: string; kind: string; headerName?: string; value: string }) => send<Credential>(base(ws, '/credentials'), 'POST', body),
  deleteCredential: (ws: string, id: string) => send<{ id: string }>(base(ws, `/credentials/${id}`), 'DELETE'),
  audience: (ws: string, teamId: string) => apiClient<{ team: string; count: number; limit: number; people: Array<{ id: string; name: string }> }>(base(ws, `/audience/teams/${teamId}`)),
  webhook: (ws: string, ruleId: string) => apiClient<WebhookEndpoint | null>(base(ws, `/${ruleId}/webhook`)),
  issueWebhook: (ws: string, ruleId: string) => send<WebhookEndpoint>(base(ws, `/${ruleId}/webhook`), 'POST'),
};
