/**
 * Pure & async orchestration helpers for AI Task Creator draft lifecycle.
 */

import {generateUuidV4} from '../../../infrastructure/offline';
import type {TaskDraft} from '../types';

export function createBatchIdempotencyKey(): string {
  return generateUuidV4();
}

export function updateDraftInList(
  drafts: ReadonlyArray<TaskDraft>,
  ref: string,
  updater: (draft: TaskDraft) => TaskDraft,
): TaskDraft[] {
  return drafts.map(d => (d.ref === ref ? updater(d) : d));
}

export function removeDraftFromList(
  drafts: ReadonlyArray<TaskDraft>,
  ref: string,
): TaskDraft[] {
  return drafts
    .filter(d => d.ref !== ref)
    .map(d => ({
      ...d,
      dependsOn: d.dependsOn.filter(dep => dep !== ref),
    }));
}

export function createBlankDraft(existing: ReadonlyArray<TaskDraft>): TaskDraft {
  const maxIdx = existing.reduce((acc, d) => {
    const match = /^T(\d+)$/.exec(d.ref);
    const n = match != null ? Number(match[1]) : 0;
    return Math.max(acc, n);
  }, 0);
  return {
    ref: `T${maxIdx + 1}`,
    title: '',
    description: '',
    objectives: [],
    deliverables: [],
    acceptanceCriteria: [],
    assigneeIds: [],
    projectId: null,
    departmentId: null,
    priority: 'MEDIUM',
    taskType: 'TASK',
    startDate: null,
    dueDate: null,
    dueTime: null,
    estimatedMinutes: null,
    labelIds: [],
    newTags: [],
    checklist: [],
    subtasks: [],
    dependsOn: [],
    recurrence: null,
    customFieldValues: [],
    warnings: [],
  };
}

export function summarizeDraft(draft: TaskDraft, defaultDueTime: string): string {
  const parts: string[] = [];
  parts.push(draft.priority);
  if (draft.dueDate != null) {
    parts.push(`Due ${draft.dueDate} ${draft.dueTime ?? `${defaultDueTime} (default)`}`);
  }
  if (draft.assigneeIds.length > 0) {
    parts.push(`${draft.assigneeIds.length} assignee(s)`);
  }
  if (draft.subtasks.length > 0) {
    parts.push(`${draft.subtasks.length} subtask(s)`);
  }
  if (draft.checklist.length > 0) {
    parts.push(`${draft.checklist.length} checklist`);
  }
  return parts.join(' · ');
}
