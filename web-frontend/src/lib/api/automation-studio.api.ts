import { apiClient } from './client';
import type { Capability, JsonObject, WorkflowDefinition } from '../automations/studio';
import type {
  HistoryPage,
  Metrics,
  SimulationRequest,
  SimulationResult,
  TemplateList,
  WorkspaceControls,
} from '../automations/governance';

/** Automation Studio endpoints (backend `AutomationStudioController`, `AutomationFoundationController`). */

export interface CatalogItem {
  id: string;
  name: string;
  description: string | null;
  status: 'DRAFT' | 'ACTIVE' | 'PAUSED' | 'DISABLED' | 'ARCHIVED';
  engine: 'LEGACY' | 'STUDIO_V1';
  scope: { type: string; id: string | null };
  owner: { id: string; displayName: string | null };
  activeVersion: number;
  publishedAt: string | null;
  draftRevision: number;
  hasUnpublishedDraft: boolean;
  trigger: { key: string; title: string } | null;
  steps: number;
  modules: string[];
  updatedAt: string;
  lastRun: { status: string; at: string } | null;
}
export interface CatalogPage {
  items: CatalogItem[];
  total: number;
  page: number;
  pageSize: number;
  owners: Array<{ id: string; displayName: string | null }>;
  modules: string[];
}
export interface Dashboard {
  window: { days: number; from: string; to: string; timezone: string };
  rules: { total: number; active: number };
  executions: { executions: number; succeeded: number; failed: number; pending: number; other: number };
  successRate: number | null;
  successRateDenominator: number;
  series: Array<{ date: string; succeeded: number; failed: number; other: number }>;
}
export interface ExecutionRow {
  id: string;
  engine: 'LEGACY' | 'STUDIO_V1';
  ruleId: string;
  ruleName: string;
  status: string;
  outcome: 'SUCCEEDED' | 'FAILED' | 'PENDING' | 'OTHER';
  billingStatus: string;
  trigger: string;
  startedAt: string;
  finishedAt: string | null;
  failureCode: string | null;
}
export interface Issue {
  severity?: 'ERROR' | 'WARNING';
  code?: string;
  path?: string;
  field?: string;
  message: string;
}
export interface RuleDefinitionView {
  ruleId: string;
  name: string;
  description: string | null;
  activeVersion: number;
  workspaceId: string;
  engine: 'LEGACY' | 'STUDIO_V1';
  status: string;
  published: { versionId: string; version: number; definitionHash: string; source: string; definition: WorkflowDefinition } | null;
  draft: { revision: number; updatedAt: string | null; definition: WorkflowDefinition | null; issues: Issue[] } | null;
  legacyCompatible: boolean;
}
export interface EstimateStep {
  nodeId: string;
  /** ALWAYS: runs on every run; CONDITIONAL: only on some branches or outcomes; UNREACHABLE: disconnected in draft. */
  reach?: 'ALWAYS' | 'CONDITIONAL' | 'UNREACHABLE';
  capability: string;
  title: string;
  classification: 'NONE' | 'RUN_METER' | 'PER_USE' | 'SERVICE_METERED' | 'UNKNOWN';
  meterKey: string | null;
  onInsufficientFunds: string | null;
  estimate:
    | { kind: 'NONE' | 'RUN_METER' }
    | { kind: 'CHARGEABLE' | 'INCLUDED' | 'FREE'; amountMinor: number; currency: string | null; unitPriceMinor: number; unitSize: number; priceVersion: string | null }
    | { kind: 'UNKNOWN' | 'HIDDEN' | 'UNAVAILABLE'; reason: string };
}
export interface EstimateSpend {
  paused: boolean;
  pausedReason: string | null;
  monthlyBudgetMinor: number | null;
  monthlyUsedMinor?: number;
  monthlyRemainingMinor?: number | null;
  walletBalanceMinor?: number;
  walletHeldMinor?: number;
  walletAvailableMinor?: number;
  walletCurrency?: string | null;
  runAllowance?: { limit: number; used: number; remaining: number } | null;
}
export interface Estimate {
  estimatedAt: string;
  authorizesSpend: false;
  billingVisible: boolean;
  spend: EstimateSpend | null;
  /** Per-run bounds (billing.view only): min = paid steps on every run now; max = every reachable paid step at full price. */
  range?: CostRange | null;
  steps: EstimateStep[];
  billingLink: string;
}
export interface CostRange {
  minMinor: number;
  maxMinor: number;
  currency: string | null;
  exact: boolean;
  unknownSteps: string[];
  conditionalPaidSteps: string[];
}
export interface VersionItem {
  versionId: string;
  version: number;
  publishedAt: string;
  publishedBy: { id: string; displayName: string | null };
  isActive: boolean;
  restoredFromVersion: number | null;
  changeNote: string | null;
  hasDefinition: boolean;
  semanticHash: string | null;
  nodes: number;
  edges: number;
  runs: { total: number; open: number };
}
export interface VersionHistory {
  ruleId: string;
  activeVersion: number;
  status: string;
  draft: { revision: number; semanticHash: string; differsFromActive: boolean } | null;
  items: VersionItem[];
}
export interface VersionDiff {
  from: string;
  to: string;
  semanticChange: boolean;
  layoutOnly: boolean;
  scopeChanged: boolean;
  policyChanged: boolean;
  nodes: {
    added: Array<{ id: string; kind: string; capability: string; name: string | null }>;
    removed: Array<{ id: string; kind: string; capability: string; name: string | null }>;
    changed: Array<{ id: string; fields: string[]; configKeys: string[] }>;
  };
  edges: { added: Array<{ from: string; to: string; port: string }>; removed: Array<{ from: string; to: string; port: string }> };
}
export interface PublishCheck {
  valid: boolean;
  issues: Issue[];
  cost: CostRange | null;
  definitionHash: string | null;
}
export interface CapabilityContract {
  registryRevision: string;
  capabilities: Capability[];
}
export type { ModuleMatrix } from '@/lib/automations/module-matrix';
export interface Option {
  id: string;
  label: string;
  hint?: string;
}


/** One run as `GET /automation-runs/{id}` returns it. Financial fields are null unless the viewer has billing.view. */
export interface RunDetail {
  id: string;
  ruleId: string;
  versionId: string | null;
  triggerKind: string;
  ranAs: { userId: string; name: string | null };
  resource: { type: string; id: string } | null;
  execution: { status: string; pausedReason: string | null; failureCode: string | null; startedAt: string | null; finishedAt: string | null };
  billing: { status: string };
  correlationId: string | null;
  steps: Array<{
    id: string;
    nodeId: string;
    capability: string;
    status: string;
    takenPort: string | null;
    heldReason: string | null;
    failureCode: string | null;
    startedAt: string | null;
    finishedAt: string | null;
    durationMs: number | null;
    retries: number;
    transactions: Array<{ id: string; direction: string; amountMinor: number; at: string; link: string }>;
    attempts: Array<{ no: number; startedAt: string | null; finishedAt: string | null; outcome: string | null; errorCode: string | null; financialReference: string | null }>;
    billing: { state: string | null; holdReference: string | null; receipt: unknown };
    output: unknown;
  }>;
}
export interface RunListItem {
  id: string;
  ruleId: string;
  versionId: string | null;
  triggerKind: string;
  status: string;
  billingStatus: string;
  pausedReason: string | null;
  failureCode: string | null;
  startedAt: string | null;
  finishedAt: string | null;
}
export interface AdapterMatrix {
  packVersion: string;
  costVisible: boolean;
  rows: Array<{ adapter: string; capabilityKey: string | null; classification: 'FREE' | 'EXTERNAL' | 'SERVICE_METERED' | 'WALLET_METERED_BLOCKED' | 'DEFERRED'; dependency: string | null; billingAuthority?: string; pricingUnit?: string }>;
}

type Loose = Record<string, unknown>;
type ModuleMatrixT = import('@/lib/automations/module-matrix').ModuleMatrix;
type RunViewT = import('@/lib/automations/deliveries').RunView;
type StepDeliveriesT = import('@/lib/automations/deliveries').StepDeliveries;
const list = (x: unknown): Loose[] => {
  if (Array.isArray(x)) return x as Loose[];
  const o = (x || {}) as Loose;
  for (const k of ['items', 'data', 'members', 'projects', 'departments', 'statuses']) if (Array.isArray(o[k])) return o[k] as Loose[];
  return [];
};
const str = (v: unknown) => (typeof v === 'string' ? v : '');

const qs = (q: Record<string, string | number | undefined | null>) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(q)) if (v !== undefined && v !== null && v !== '') p.set(k, String(v));
  const s = p.toString();
  return s ? `?${s}` : '';
};

export const automationStudioApi = {
  catalog: (ws: string, q: { search?: string; status?: string; module?: string; ownerId?: string; page?: number; pageSize?: number }, signal?: AbortSignal) =>
    apiClient<CatalogPage>(`/workspaces/${ws}/automations/catalog${qs(q)}`, { signal }),
  dashboard: (ws: string, days: number, signal?: AbortSignal) => apiClient<Dashboard>(`/workspaces/${ws}/automations/dashboard${qs({ days })}`, { signal }),
  executions: (ws: string, q: { days: number; outcome?: string; ruleId?: string; page?: number; pageSize?: number }, signal?: AbortSignal) =>
    apiClient<{ items: ExecutionRow[]; total: number; page: number; pageSize: number }>(`/workspaces/${ws}/automations/executions${qs(q)}`, { signal }),
  capabilities: (ws: string, signal?: AbortSignal) => apiClient<CapabilityContract>(`/workspaces/${ws}/automations/capabilities`, { signal }),
  definition: (ruleId: string, signal?: AbortSignal) => apiClient<RuleDefinitionView>(`/automations/${ruleId}/definition`, { signal }),
  create: (ws: string, body: { name: string; description?: string; definition?: WorkflowDefinition }) =>
    apiClient<RuleDefinitionView>(`/workspaces/${ws}/automations/studio`, { method: 'POST', body: JSON.stringify(body) }),
  saveDraft: (ruleId: string, definition: WorkflowDefinition, expectedRevision: number, meta?: { name?: string; description?: string }) =>
    apiClient<RuleDefinitionView & { issues: Issue[] }>(`/automations/${ruleId}/draft`, { method: 'PUT', body: JSON.stringify({ definition, expectedRevision, ...(meta || {}) }) }),
  publish: (ruleId: string, expectedRevision: number) =>
    apiClient<{ ruleId: string; versionId: string; version: number; warnings: Array<{ code: string; message: string }> }>(`/automations/${ruleId}/publish`, {
      method: 'POST',
      body: JSON.stringify({ expectedRevision }),
    }),
  validate: (ws: string, definition: WorkflowDefinition, mode: 'CONFIGURE' | 'PUBLISH') =>
    apiClient<{ valid: boolean; issues: Issue[] }>(`/workspaces/${ws}/automations/definitions/validate`, { method: 'POST', body: JSON.stringify({ definition, mode }) }),
  estimate: (ws: string, definition: WorkflowDefinition) =>
    apiClient<Estimate>(`/workspaces/${ws}/automations/estimate`, { method: 'POST', body: JSON.stringify({ definition }) }),
  setStatus: (ruleId: string, status: 'ACTIVE' | 'PAUSED' | 'ARCHIVED', expectedStatus?: string) =>
    apiClient<{ id: string; status: string }>(`/automations/${ruleId}/status`, { method: 'POST', body: JSON.stringify({ status, expectedStatus }) }),
  cutover: (ruleId: string, expectedActiveVersion: number) =>
    apiClient<{ version: number }>(`/automations/${ruleId}/cutover`, { method: 'POST', body: JSON.stringify({ expectedActiveVersion }) }),
  publishCheck: (ruleId: string, definition?: WorkflowDefinition) =>
    apiClient<PublishCheck>(`/automations/${ruleId}/publish-check`, { method: 'POST', body: JSON.stringify(definition ? { definition } : {}) }),
  versions: (ruleId: string, signal?: AbortSignal) => apiClient<VersionHistory>(`/automations/${ruleId}/versions`, { signal }),
  version: (ruleId: string, version: number) =>
    apiClient<{ version: number; definition: WorkflowDefinition; semanticHash: string; restoredFromVersion: number | null; changeNote: string | null }>(`/automations/${ruleId}/versions/${version}`),
  compare: (ruleId: string, from: string | number, to: string | number) => apiClient<VersionDiff>(`/automations/${ruleId}/versions/compare${qs({ from: String(from), to: String(to) })}`),
  rollback: (ruleId: string, body: { version: number; expectedActiveVersion: number; discardDraft?: boolean; note?: string }) =>
    apiClient<{ version: number; versionId: string; restoredFromVersion: number; warnings: Array<{ code: string; message: string }> }>(`/automations/${ruleId}/rollback`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  duplicate: (ruleId: string) => apiClient<{ id: string; name: string }>(`/automations/${ruleId}/duplicate`, { method: 'POST' }),
  remove: (ruleId: string) => apiClient<{ deleted: boolean }>(`/automations/${ruleId}`, { method: 'DELETE' }),
  /** Picker data, normalized to {id, label}. */
  statuses: async (ws: string): Promise<Option[]> =>
    list(await apiClient<unknown>(`/workspaces/${ws}/task-statuses`)).map((s) => ({ id: str(s.id), label: str(s.name), hint: str(s.category) })),
  members: async (ws: string): Promise<Option[]> =>
    list(await apiClient<unknown>(`/workspaces/${ws}/members`)).map((m) => {
      const user = (m.user || {}) as Loose;
      return { id: str(m.userId) || str(user.id), label: str(user.displayName) || str(m.displayName) || str(user.email) || 'Member' };
    }),
  departments: async (ws: string): Promise<Option[]> => list(await apiClient<unknown>(`/workspaces/${ws}/departments`)).map((d) => ({ id: str(d.id), label: str(d.name) })),
  projects: async (ws: string): Promise<Option[]> => list(await apiClient<unknown>(`/workspaces/${ws}/projects`)).map((p) => ({ id: str(p.id), label: str(p.name) })),
  /** Lists of the first 25 projects (no workspace-wide list endpoint exists), labelled "Project · List". */
  taskLists: async (projects: Option[]): Promise<Option[]> => {
    const per = await Promise.all(
      projects.slice(0, 25).map(async (p) =>
        list(await apiClient<unknown>(`/projects/${p.id}/task-lists`).catch(() => [])).map((l) => ({ id: str(l.id), label: `${p.label} · ${str(l.name)}` })),
      ),
    );
    return per.flat().filter((o) => o.id);
  },
  reports: async (ws: string): Promise<Option[]> =>
    list(await apiClient<unknown>(`/workspaces/${ws}/reports/definitions`)).map((r) => ({ id: str(r.id), label: str(r.name), hint: str(r.category) })),
  /** Part 6: one run with its steps (financial detail only for billing.view, decided by the server). */
  run: (runId: string, signal?: AbortSignal) => apiClient<RunViewT>(`/automation-runs/${runId}`, { signal }),
  stepDeliveries: (runId: string, stepId: string, signal?: AbortSignal) =>
    apiClient<StepDeliveriesT>(`/automation-runs/${runId}/steps/${stepId}/deliveries`, { signal }),
  /** Part 5 module capability matrix: states decided by the server. */
  moduleMatrix: (ws: string, signal?: AbortSignal) => apiClient<ModuleMatrixT>(`/workspaces/${ws}/automations/module-matrix`, { signal }),
  /** Part 7: templates, Testing Studio, history, analytics, controls. */
  templates: (ws: string, q: { category?: string; search?: string } = {}, signal?: AbortSignal) =>
    apiClient<TemplateList>(`/workspaces/${ws}/automations/templates${qs(q)}`, { signal }),
  cloneTemplate: (ws: string, templateId: string, body: { name?: string; values?: Record<string, string | string[]> }) =>
    apiClient<{ ruleId: string; unresolved: string[] }>(`/workspaces/${ws}/automations/templates/${templateId}/clone`, { method: 'POST', body: JSON.stringify(body) }),
  saveAsTemplate: (ruleId: string, body: { name: string; category: string; description?: string }) =>
    apiClient<{ id: string; placeholders: unknown[]; stripped: string[] }>(`/automations/${ruleId}/save-as-template`, { method: 'POST', body: JSON.stringify(body) }),
  simulate: (ruleId: string, body: SimulationRequest) =>
    apiClient<SimulationResult>(`/automations/${ruleId}/simulate`, { method: 'POST', body: JSON.stringify(body) }),
  history: (ws: string, q: Record<string, string | undefined>, signal?: AbortSignal) =>
    apiClient<HistoryPage>(`/workspaces/${ws}/automations/history${qs(q)}`, { signal }),
  analytics: (ws: string, q: Record<string, string | undefined>, signal?: AbortSignal) =>
    apiClient<Metrics>(`/workspaces/${ws}/automations/analytics${qs(q)}`, { signal }),
  controls: (ws: string, signal?: AbortSignal) => apiClient<WorkspaceControls>(`/workspaces/${ws}/automations/controls`, { signal }),
  updateControls: (ws: string, body: Record<string, unknown>) =>
    apiClient<WorkspaceControls>(`/workspaces/${ws}/automations/controls`, { method: 'PUT', body: JSON.stringify(body) }),
  /** Editor console: runs of one automation, one run in full, and starting an on-demand run (published version, real). */
  runs: (ws: string, ruleId: string, limit = 20, signal?: AbortSignal) =>
    apiClient<RunListItem[]>(`/workspaces/${ws}/automation-runs${qs({ ruleId, limit })}`, { signal }),
  runDetail: (runId: string, signal?: AbortSignal) => apiClient<RunDetail>(`/automation-runs/${runId}`, { signal }),
  startRun: (ruleId: string, body: { taskId?: string; idempotencyKey: string; note?: string }) =>
    apiClient<{ runId: string; created: boolean; status: string }>(`/automations/${ruleId}/runs`, { method: 'POST', body: JSON.stringify(body) }),
  adapterMatrix: (ws: string, signal?: AbortSignal) => apiClient<AdapterMatrix>(`/workspaces/${ws}/automations/adapter-matrix`, { signal }),
};

export type { JsonObject };
