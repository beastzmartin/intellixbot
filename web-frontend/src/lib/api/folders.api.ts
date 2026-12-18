import { apiClient } from './client';
import type { FolderLike } from '../projects/folder-tree';

export interface ProjectFolder extends FolderLike {
  workspaceId: string;
  projectId: string;
  createdBy?: string | null;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
}

export interface ProjectTaskListRecord {
  id: string;
  workspaceId: string;
  projectId: string;
  folderId?: string | null;
  name: string;
  description?: string | null;
  icon?: string | null;
  color?: string | null;
  status: 'ACTIVE' | 'ARCHIVED' | string;
  sortOrder: number;
  folder?: { id: string; name: string } | null;
  _count?: { tasks?: number };
}

export interface ProjectFolderDetail extends ProjectFolder {
  project?: { id: string; name: string; workspaceId: string };
  subFolders: ProjectFolder[];
  taskLists: ProjectTaskListRecord[];
}

export const foldersApi = {
  listByProject: (projectId: string) =>
    apiClient<ProjectFolder[]>(`/projects/${encodeURIComponent(projectId)}/folders`),

  getFolder: (folderId: string) =>
    apiClient<ProjectFolderDetail>(`/folders/${encodeURIComponent(folderId)}`),

  createFolder: (
    projectId: string,
    payload: {
      name: string;
      description?: string;
      parentFolderId?: string;
      icon?: string;
      color?: string;
    },
  ) =>
    apiClient<ProjectFolder>(`/projects/${encodeURIComponent(projectId)}/folders`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateFolder: (
    folderId: string,
    payload: {
      name?: string;
      description?: string;
      icon?: string;
      color?: string;
      status?: 'ACTIVE' | 'ARCHIVED';
    },
  ) =>
    apiClient<ProjectFolder>(`/folders/${encodeURIComponent(folderId)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  moveFolder: (
    folderId: string,
    payload: { targetProjectId?: string; targetParentFolderId?: string | null },
  ) =>
    apiClient<ProjectFolder>(`/folders/${encodeURIComponent(folderId)}/move`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  listProjectTaskLists: (projectId: string) =>
    apiClient<ProjectTaskListRecord[]>(`/projects/${encodeURIComponent(projectId)}/task-lists`),

  getTaskList: (taskListId: string) =>
    apiClient<ProjectTaskListRecord>(`/task-lists/${encodeURIComponent(taskListId)}`),

  createTaskList: (
    projectId: string,
    payload: {
      name: string;
      description?: string;
      folderId?: string;
      icon?: string;
      color?: string;
    },
  ) =>
    apiClient<ProjectTaskListRecord>(`/projects/${encodeURIComponent(projectId)}/task-lists`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateTaskList: (
    taskListId: string,
    payload: {
      name?: string;
      description?: string;
      icon?: string;
      color?: string;
      status?: 'ACTIVE' | 'ARCHIVED';
    },
  ) =>
    apiClient<ProjectTaskListRecord>(`/task-lists/${encodeURIComponent(taskListId)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  moveTaskList: (
    taskListId: string,
    payload: { targetProjectId?: string; targetFolderId?: string | null },
  ) =>
    apiClient<ProjectTaskListRecord>(`/task-lists/${encodeURIComponent(taskListId)}/move`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
};
