/**
 * Task location API for the web client. Pure rules and types live in
 * task-location-rules.ts (importable from unit tests).
 */
import { apiClient } from '@/lib/api/client';
import type { LocationPhase, LocationRecord, LocationState, SavedLocation, readingBody } from './task-location-rules';

export * from './task-location-rules';

export const taskLocationApi = {
  state: (taskId: string) => apiClient<LocationState>(`/tasks/${taskId}/location`),
  history: (taskId: string) => apiClient<LocationRecord[]>(`/tasks/${taskId}/location/verifications`),
  submit: (taskId: string, phase: LocationPhase, body: ReturnType<typeof readingBody>, checkpointId?: string) =>
    apiClient<LocationRecord>(
      phase === 'CHECKPOINT' ? `/tasks/${taskId}/location/checkpoints/${encodeURIComponent(checkpointId || '')}/verify` : `/tasks/${taskId}/location/${phase === 'CHECK_IN' ? 'check-in' : 'check-out'}`,
      { method: 'POST', body: JSON.stringify(body) },
    ),
  requestException: (taskId: string, body: { reason: string; phase?: LocationPhase; checkpointId?: string }) =>
    apiClient<LocationRecord>(`/tasks/${taskId}/location/exceptions`, { method: 'POST', body: JSON.stringify(body) }),
  reviewException: (taskId: string, body: { decision: 'APPROVE' | 'REJECT'; note?: string; verificationId?: string }) =>
    apiClient<LocationRecord>(`/tasks/${taskId}/location/exception/review`, { method: 'POST', body: JSON.stringify(body) }),
  listSaved: (workspaceId: string, includeArchived = false) =>
    apiClient<SavedLocation[]>(`/workspaces/${workspaceId}/locations${includeArchived ? '?includeArchived=true' : ''}`),
  createSaved: (workspaceId: string, body: Partial<SavedLocation>) =>
    apiClient<SavedLocation>(`/workspaces/${workspaceId}/locations`, { method: 'POST', body: JSON.stringify(body) }),
  updateSaved: (workspaceId: string, id: string, body: Partial<SavedLocation> & { archived?: boolean; expectedVersion?: number }) =>
    apiClient<SavedLocation>(`/workspaces/${workspaceId}/locations/${id}`, { method: 'PATCH', body: JSON.stringify(body) }),
  settings: (workspaceId: string) => apiClient<{ retentionDays: number; bounds: { min: number; max: number } }>(`/workspaces/${workspaceId}/location-settings`),
  updateSettings: (workspaceId: string, retentionDays: number) =>
    apiClient<{ retentionDays: number }>(`/workspaces/${workspaceId}/location-settings`, { method: 'PUT', body: JSON.stringify({ retentionDays }) }),
  purge: (workspaceId: string) => apiClient<{ purged: number }>(`/workspaces/${workspaceId}/location-settings/purge`, { method: 'POST' }),
};

