/**
 * Client-side pre-validation + server validation wrapper for AI task drafts.
 */

import type {ConfirmedScope} from '../../workspaces/types';
import {validateAiTaskDrafts} from '../api/aiApi';
import type {AiTaskContext, DraftWarning, TaskDraft} from '../types';

export function computeLocalDraftWarnings(
  draft: TaskDraft,
  ctx: AiTaskContext | null,
): DraftWarning[] {
  const out: DraftWarning[] = [];
  if (draft.title.trim() === '') {
    out.push({
      field: 'title',
      code: 'TITLE_REQUIRED',
      message: 'Task title is required.',
      severity: 'error',
    });
  }
  if (draft.recurrence != null && (draft.dueDate == null || draft.dueDate === '')) {
    out.push({
      field: 'dueDate',
      code: 'RECURRENCE_NEEDS_DUE_DATE',
      message: 'Repeating tasks require a due date.',
      severity: 'error',
    });
  }
  if (ctx != null) {
    const requiredFields = ctx.customFields.filter(f => f.isRequired);
    for (const field of requiredFields) {
      const answer = draft.customFieldValues.find(v => v.customFieldId === field.id);
      if (answer == null || answer.value.trim() === '') {
        out.push({
          field: `customField:${field.id}`,
          code: 'REQUIRED_CUSTOM_FIELD',
          message: `Required field "${field.name}" is empty.`,
          severity: 'error',
        });
      }
    }
  }
  return out;
}

export async function validateDraftsOnServer(
  scope: ConfirmedScope,
  drafts: ReadonlyArray<TaskDraft>,
): Promise<{ok: boolean; drafts?: TaskDraft[]; ready?: boolean; error?: string}> {
  const write = await validateAiTaskDrafts(scope, drafts);
  if (!write.stillCurrent) {
    return {ok: false, error: 'Workspace changed.'};
  }
  if (write.result.ok) {
    return {ok: true, drafts: write.result.data.drafts, ready: write.result.data.ready};
  }
  return {ok: false, error: write.result.problem.detail ?? 'Draft validation failed.'};
}
