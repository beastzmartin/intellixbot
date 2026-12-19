import { apiClient } from './client';
import type { DecimalString } from './inventory-ops.api';

/**
 * Master Prompt 03, Stage 03 — records on tasks, planned task materials and service kits.
 * Planning only: none of these calls reserves or moves stock. Quantities are decimal strings
 * from the server; the web does no authoritative arithmetic on them.
 */

export interface TaskRecordLink {
  id: string;
  recordId: string;
  isPrimary: boolean;
  relationshipRole: string | null;
  linkedAt: string;
  linkedBy: string;
  removedAt: string | null;
  recordAccessible: boolean;
  snapshot: {
    title: string | null;
    recordNumber: string | null;
    recordTypeName: string | null;
    capturedAt: string | null;
    primaryPhone?: string | null;
    primaryEmail?: string | null;
    addressFields?: Array<{ fieldDefinitionId: string; label: string; value: string }>;
  };
  record: { id: string; title: string; recordNumber: string; status: string; primaryPhone: string | null; primaryEmail: string | null } | null;
}

export interface RecordTaskEntry {
  linkId: string;
  taskId: string;
  taskKey: string;
  title: string;
  projectId: string | null;
  status: string | null;
  statusCategory: string | null;
  dueDate: string | null;
  completedAt: string | null;
  isPrimary: boolean;
  relationshipRole: string | null;
  linkedAt: string;
}

export type Readiness = 'NOT_REQUIRED' | 'MATERIALS_ISSUED' | 'RESERVED' | 'AWAITING_APPROVAL' | 'SHORTAGE' | 'NOT_REQUESTED' | 'AWAITING_STOCK_OR_ISSUE';

export interface RequirementLine {
  id: string;
  lineNo: number;
  lineKind: 'MATERIAL' | 'TOOL';
  item: { id: string; name: string | null; itemCode: string | null; status: string | null; baseUom: string | null };
  variantId: string | null;
  enteredQuantity: DecimalString;
  enteredUom: string | null;
  enteredUomId: string;
  preferredLocation: { id: string; name?: string; code?: string } | null;
  requiredDate: string | null;
  isOptional: boolean;
  substitute: { id: string; name: string | null } | null;
  recipe: { id: string; version: number | null } | null;
  notes: string | null;
  quantities: {
    planned: DecimalString;
    requested: DecimalString;
    pendingApproval: DecimalString;
    approved: DecimalString;
    reserved: DecimalString;
    issued: DecimalString;
    consumed: DecimalString;
    wasted: DecimalString;
    returned: DecimalString;
    outstandingToRequest: DecimalString;
    outstandingToIssue: DecimalString;
  };
  availability: { freeStock: DecimalString; scope: 'PREFERRED_LOCATION' | 'ALL_VISIBLE_LOCATIONS'; shortage: DecimalString } | null;
  estimatedUnitCost?: DecimalString | null;
}

export interface TaskRequirements {
  taskId: string;
  revision: number;
  readiness: Readiness;
  shortageLineIds: string[];
  availabilityShown: boolean;
  quantitiesAre: string;
  lines: RequirementLine[];
  revisions: Array<{ revision: number; reason: string | null; source: 'MANUAL' | 'RECIPE'; recipeId: string | null; recipeVersion: number | null; actorId: string; createdAt: string }>;
  capabilities: { canManage: boolean; canRequest: boolean };
  estimatedMaterialCost?: { amount: DecimalString; complete: boolean; basis: string; currency: string | null };
}

export interface RequirementLineInput {
  itemId: string;
  variantId?: string;
  quantity: DecimalString;
  uomId?: string;
  lineKind?: 'MATERIAL' | 'TOOL';
  isOptional?: boolean;
  notes?: string;
  preferredLocationId?: string;
  requiredDate?: string;
  estimatedUnitCost?: DecimalString;
  substituteItemId?: string;
}

export interface ServiceKitSummary {
  id: string;
  code: string;
  name: string;
  description: string | null;
  appliesTo: string | null;
  status: 'ACTIVE' | 'ARCHIVED';
  currentVersion: number;
  lineCount: number;
  expectedDurationMinutes: number | null;
  updatedAt: string;
}

export interface ServiceKitDetail extends Omit<ServiceKitSummary, 'lineCount' | 'updatedAt'> {
  version: number;
  changeNote: string | null;
  versions: Array<{ version: number; changeNote: string | null; createdAt: string; createdBy: string }>;
  lines: Array<{
    id: string;
    lineNo: number;
    lineKind: 'MATERIAL' | 'TOOL';
    item: { id: string; name: string | null; itemCode: string | null; status: string | null; baseUom: string | null };
    variantId: string | null;
    quantity: DecimalString;
    enteredQuantity: DecimalString;
    enteredUom: string | null;
    enteredUomId: string;
    isOptional: boolean;
    notes: string | null;
    currentAverageUnitCost?: DecimalString | null;
  }>;
  estimatedMaterialCost?: { amount: DecimalString; complete: boolean; basis: string; currency: string | null };
}

const ws = (w: string, p: string) => `/workspaces/${w}/${p}`;
const post = <T>(url: string, body: unknown) => apiClient<T>(url, { method: 'POST', body: JSON.stringify(body) });

export const taskResourcesApi = {
  // Records on tasks
  taskRecords: (w: string, taskId: string) => apiClient<{ taskId: string; links: TaskRecordLink[] }>(ws(w, `tasks/${taskId}/records`)),
  linkRecord: (w: string, taskId: string, body: { recordId: string; isPrimary?: boolean; relationshipRole?: string }) =>
    post<{ taskId: string; links: TaskRecordLink[] }>(ws(w, `tasks/${taskId}/records`), body),
  unlinkRecord: (w: string, taskId: string, linkId: string) =>
    apiClient<{ taskId: string; links: TaskRecordLink[] }>(ws(w, `tasks/${taskId}/records/${linkId}`), { method: 'DELETE' }),
  recordTasks: (w: string, recordId: string) =>
    apiClient<{ recordId: string; openTasks: RecordTaskEntry[]; completedTasks: RecordTaskEntry[]; truncated: boolean }>(ws(w, `records/${recordId}/tasks`)),

  // Planned materials
  requirements: (w: string, taskId: string) => apiClient<TaskRequirements>(ws(w, `inventory/tasks/${taskId}/requirements`)),
  reviseRequirements: (w: string, taskId: string, body: { idempotencyKey: string; expectedRevision: number; reason?: string; lines: RequirementLineInput[] }) =>
    post<TaskRequirements>(ws(w, `inventory/tasks/${taskId}/requirements/revise`), body),
  applyKit: (w: string, taskId: string, body: { idempotencyKey: string; recipeId: string; expectedRevision: number; version?: number; includeOptional?: boolean; multiplier?: string }) =>
    post<TaskRequirements>(ws(w, `inventory/tasks/${taskId}/requirements/apply-kit`), body),
  requestOutstanding: (w: string, taskId: string, body: { idempotencyKey: string; sourceLocationId: string; lineIds?: string[]; includeOptional?: boolean; reason?: string }) =>
    post<{ id: string; reference: string; status: string }>(ws(w, `inventory/tasks/${taskId}/requirements/request`), body),

  // Service kits
  listKits: (w: string, q: { status?: 'ACTIVE' | 'ARCHIVED' | 'ALL'; q?: string } = {}) => {
    const p = new URLSearchParams();
    if (q.status) p.set('status', q.status);
    if (q.q) p.set('q', q.q);
    const s = p.toString();
    return apiClient<{ recipes: ServiceKitSummary[] }>(ws(w, `inventory/service-kits${s ? `?${s}` : ''}`));
  },
  getKit: (w: string, id: string, version?: number) => apiClient<ServiceKitDetail>(ws(w, `inventory/service-kits/${id}${version ? `?version=${version}` : ''}`)),
  createKit: (w: string, body: { idempotencyKey: string; name: string; description?: string; appliesTo?: string; expectedDurationMinutes?: number; lines: RequirementLineInput[] }) =>
    post<ServiceKitDetail>(ws(w, 'inventory/service-kits'), body),
  publishKit: (w: string, id: string, body: { idempotencyKey: string; expectedVersion: number; changeNote?: string; name?: string; description?: string; appliesTo?: string; expectedDurationMinutes?: number; lines: RequirementLineInput[] }) =>
    post<ServiceKitDetail>(ws(w, `inventory/service-kits/${id}/versions`), body),
  setKitStatus: (w: string, id: string, body: { idempotencyKey: string; status: 'ACTIVE' | 'ARCHIVED' }) => post<ServiceKitDetail>(ws(w, `inventory/service-kits/${id}/status`), body),
};

export const READINESS_LABEL: Record<Readiness, { label: string; tone: 'neutral' | 'info' | 'warning' | 'success' | 'danger' | 'primary' }> = {
  NOT_REQUIRED: { label: 'No required materials', tone: 'neutral' },
  MATERIALS_ISSUED: { label: 'Materials issued', tone: 'success' },
  RESERVED: { label: 'Reserved, waiting to be issued', tone: 'info' },
  AWAITING_APPROVAL: { label: 'Request waiting for approval', tone: 'warning' },
  SHORTAGE: { label: 'Not enough stock', tone: 'danger' },
  NOT_REQUESTED: { label: 'Not requested yet', tone: 'neutral' },
  AWAITING_STOCK_OR_ISSUE: { label: 'Waiting for stock or issue', tone: 'warning' },
};
