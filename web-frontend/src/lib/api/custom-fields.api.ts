import { apiClient } from './client';
import type { FieldConfig, FieldOption } from '@/lib/tasks/custom-fields';

export interface CustomFieldDefinition {
  id: string;
  workspaceId: string;
  name: string;
  description: string | null;
  placeholder: string | null;
  fieldType: string;
  kind: string;
  config: FieldConfig;
  options: FieldOption[];
  defaultValue: string | null;
  isRequired: boolean;
  sortOrder: number;
  scopeType: 'WORKSPACE' | 'DEPARTMENT' | 'PROJECT' | 'TASK_TYPE';
  scopeIds: string[];
  visibility: 'INTERNAL' | 'CLIENT_SHARED';
  isArchived: boolean;
  includeInExports: boolean;
  showInTaskCard: boolean;
  showInQuickCreate: boolean;
  canManage?: boolean;
  canEdit?: boolean;
  /** Starting value on the form of a new task */
  initialValue?: string;
}

export interface FieldMember {
  id: string;
  displayName: string | null;
  avatarUrl: string | null;
}

export interface ApplicableFields {
  fields: CustomFieldDefinition[];
  members: FieldMember[];
  timezone: string;
}

export interface TaskFieldForm {
  taskId: string;
  taskVersion: number;
  timezone: string;
  canEdit: boolean;
  fields: Array<CustomFieldDefinition & { value: string; display: string }>;
  history: Array<{ id: string; name: string; fieldType: string; display: string; reason: 'ARCHIVED' | 'OUT_OF_SCOPE' }>;
  members: FieldMember[];
}

export interface CustomFieldContext {
  canCreate: boolean;
  canUpdate: boolean;
  canArchive: boolean;
  canRestore: boolean;
  canReorder: boolean;
  /** Set for leads who may only define fields of their departments */
  onlyDepartmentIds: string[] | null;
  timezone: string;
  valueCounts: Record<string, number>;
}

export interface CustomFieldPayload {
  name?: string;
  description?: string;
  placeholder?: string;
  fieldType?: string;
  config?: FieldConfig;
  options?: Array<{ key?: string; label: string; color?: string; isActive?: boolean }>;
  defaultValue?: string;
  isRequired?: boolean;
  scopeType?: string;
  scopeIds?: string[];
  visibility?: string;
  includeInExports?: boolean;
  showInTaskCard?: boolean;
  showInQuickCreate?: boolean;
}

const send = <T>(url: string, method: string, body?: unknown) =>
  apiClient<T>(url, { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });

export const customFieldsApi = {
  list: (workspaceId: string, includeArchived = false) =>
    apiClient<CustomFieldDefinition[]>(
      `/workspaces/${workspaceId}/custom-fields${includeArchived ? '?includeArchived=true' : ''}`,
    ),
  context: (workspaceId: string) => apiClient<CustomFieldContext>(`/workspaces/${workspaceId}/custom-fields/context`),
  applicable: (workspaceId: string, q: { projectId?: string; departmentIds?: string[]; taskType?: string }) => {
    const p = new URLSearchParams();
    if (q.projectId) p.set('projectId', q.projectId);
    if (q.departmentIds?.length) p.set('departmentIds', q.departmentIds.join(','));
    if (q.taskType) p.set('taskType', q.taskType);
    return apiClient<ApplicableFields>(`/workspaces/${workspaceId}/custom-fields/applicable?${p}`);
  },
  create: (workspaceId: string, body: CustomFieldPayload) =>
    send<CustomFieldDefinition>(`/workspaces/${workspaceId}/custom-fields`, 'POST', body),
  update: (id: string, body: CustomFieldPayload) => send<CustomFieldDefinition>(`/custom-fields/${id}`, 'PATCH', body),
  duplicate: (id: string) => send<CustomFieldDefinition>(`/custom-fields/${id}/duplicate`, 'POST'),
  archive: (id: string) => send<CustomFieldDefinition>(`/custom-fields/${id}/archive`, 'POST'),
  restore: (id: string) => send<CustomFieldDefinition>(`/custom-fields/${id}/restore`, 'POST'),
  reorder: (workspaceId: string, fieldIds: string[]) =>
    send<CustomFieldDefinition[]>(`/workspaces/${workspaceId}/custom-fields/order`, 'PUT', { fieldIds }),
  taskForm: (taskId: string) => apiClient<TaskFieldForm>(`/tasks/${taskId}/custom-field-form`),
  saveTaskValues: (taskId: string, values: Array<{ customFieldId: string; value: string }>) =>
    send<TaskFieldForm>(`/tasks/${taskId}/custom-fields`, 'PUT', { values }),
};

export interface FieldIssue {
  customFieldId: string;
  name: string;
  code: string;
  message: string;
}

/** Problems the server found, by field. */
export function fieldIssues(err: unknown): Record<string, string> {
  const list = (err as { errors?: { fieldIssues?: FieldIssue[] } })?.errors?.fieldIssues;
  return Object.fromEntries((Array.isArray(list) ? list : []).map((i) => [i.customFieldId, i.message]));
}
