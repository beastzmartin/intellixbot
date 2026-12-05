import { apiClient } from './client';
import type { Capability, JsonObject, WorkflowDefinition } from '../automations/studio';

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
  capability: string;
  title: string;
  classification: 'NONE' | 'RUN_METER' | 'PER_USE' | 'UNKNOWN';
  meterKey: string | null;
  onInsufficientFunds: string | null;
  estimate:
    | { kind: 'NONE' | 'RUN_METER' }
    | { kind: 'CHARGEABLE' | 'INCLUDED' | 'FREE'; amountMinor: number; currency: string | null; unitPriceMinor: number; unitSize: number; priceVersion: string | null }
    | { kind: 'UNKNOWN' | 'HIDDEN' | 'UNAVAILABLE'; reason: string };
}
export interface Estimate {
  estimatedAt: string;
  authorizesSpend: false;
  billingVisible: boolean;
  spend: { paused: boolean; pausedReason: string | null; monthlyBudgetMinor: number | null } | null;
  steps: EstimateStep[];
  billingLink: string;
}
export interface CapabilityContract {
  registryRevision: string;
  capabilities: Capability[];
}
export interface Option {
  id: string;
  label: string;
  hint?: string;
}

type Loose = Record<string, unknown>;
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
};

export type { JsonObject };
