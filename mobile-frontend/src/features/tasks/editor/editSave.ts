/**
 * Save sequence for EditTaskSheet (repo unit 10).
 *
 * Steps run in order and each stands on its own, so a failure undoes only
 * that step's optimistic change:
 *   1. PATCH /tasks/{id} {dirty simple fields, expectedVersion}
 *        409 TASK_VERSION_CONFLICT stops here: nothing else is sent; the
 *        sheet keeps the draft and offers reload or explicit reapplication.
 *   2. POST  /tasks/{id}/move            (project / task list changed)
 *   3. POST  /tasks/{id}/assignees       (added people, one call)
 *      DELETE /tasks/{id}/assignees/{u}  (each removed person)
 *   4. PUT   /tasks/{id}/labels          (label set changed)
 * The server is authoritative: the sheet re-reads the task afterwards and
 * rebuilds its base from that answer.
 */

import type {ApiError, ApiResult} from '../../../api/client';
import type {FieldIssue} from '../../../api/problem-details';

import {
  buildEditPatch,
  buildMoveRequest,
  diffSets,
  rollbackFailed,
  type EditableFields,
  type EditableKey,
  type MoveRequest,
  type PatchValue,
} from './editDiff';

type Write = Promise<{result: ApiResult<unknown>; stillCurrent: boolean}>;

export interface EditSaveDeps {
  patch: (patch: Record<string, PatchValue>, expectedVersion: number) => Write;
  move: (body: MoveRequest) => Write;
  addAssignees: (userIds: string[]) => Write;
  removeAssignee: (userId: string) => Write;
  setLabels: (labelIds: string[]) => Write;
}

export interface EditSaveInput {
  base: EditableFields;
  draft: EditableFields;
  version: number;
  baseAssignees: ReadonlyArray<string>;
  draftAssignees: ReadonlyArray<string>;
  baseLabels: ReadonlyArray<string>;
  draftLabels: ReadonlyArray<string>;
}

export type StepName = 'fields' | 'move' | 'assignees' | 'labels';

export interface StepFailure {
  step: StepName;
  message: string;
  code?: string | undefined;
  status: number;
}

export interface EditSaveOutcome {
  /** True when the workspace changed mid-save; the caller must not touch its UI. */
  abandoned: boolean;
  /** 409 on the field PATCH: nothing after it was sent. */
  conflict: {currentVersion: number | null; message: string} | null;
  failures: StepFailure[];
  fieldIssues: Array<{field: EditableKey | 'other'; message: string}>;
  /** The assignee set to display after partial failure (only failed parts rolled back). */
  assigneesAfter: string[];
  /** The label set to display: the requested set, or the base set if the PUT failed. */
  labelsAfter: string[];
  /** Which steps actually ran and succeeded. */
  succeeded: StepName[];
}

const FIELD_ALIASES: Record<string, EditableKey> = {
  title: 'title',
  description: 'description',
  priority: 'priority',
  statusId: 'statusId',
  dueDate: 'dueDate',
  isAllDay: 'dueDate',
  dueTimezone: 'dueDate',
  hasExplicitTime: 'dueDate',
  startDate: 'startDate',
  estimatedMinutes: 'estimatedMinutes',
  projectId: 'projectId',
  targetProjectId: 'projectId',
  taskListId: 'taskListId',
  targetTaskListId: 'taskListId',
};

export function mapFieldIssues(issues: ReadonlyArray<FieldIssue> | undefined): Array<{field: EditableKey | 'other'; message: string}> {
  return (issues ?? []).map(i => ({field: (i.field != null ? FIELD_ALIASES[i.field] : undefined) ?? 'other', message: i.message}));
}

function failure(step: StepName, error: ApiError): StepFailure {
  return {
    step,
    status: error.status,
    code: error.problem.code,
    message: error.isNetworkError
      ? 'No connection. This part was not saved.'
      : error.status === 403
        ? error.problem.detail ?? 'You no longer have permission to change this.'
        : error.problem.detail ?? 'This part could not be saved.',
  };
}

/**
 * The server's current version, when the error filter forwards it. Today it
 * does not (problem-details.ts: `currentVersion` is not on its allow-list), so
 * the sheet always re-reads the task after a 409; this is only a hint.
 */
function conflictVersion(error: ApiError): number | null {
  const raw = error.problem.extensions?.currentVersion;
  return typeof raw === 'number' ? raw : null;
}

export async function saveTaskEdit(deps: EditSaveDeps, input: EditSaveInput): Promise<EditSaveOutcome> {
  const out: EditSaveOutcome = {
    abandoned: false,
    conflict: null,
    failures: [],
    fieldIssues: [],
    assigneesAfter: [...input.draftAssignees],
    labelsAfter: [...input.draftLabels],
    succeeded: [],
  };

  // 1. fields
  const patch = buildEditPatch(input.base, input.draft);
  if (Object.keys(patch).length > 0) {
    const {result, stillCurrent} = await deps.patch(patch, input.version);
    if (!stillCurrent) {
      return {...out, abandoned: true};
    }
    if (!result.ok) {
      if (result.status === 409) {
        return {
          ...out,
          conflict: {currentVersion: conflictVersion(result), message: result.problem.detail ?? 'Someone else changed this task.'},
          assigneesAfter: [...input.baseAssignees],
          labelsAfter: [...input.baseLabels],
        };
      }
      out.failures.push(failure('fields', result));
      out.fieldIssues = mapFieldIssues(result.problem.fieldIssues);
    } else {
      out.succeeded.push('fields');
    }
  }

  // 2. move
  const move = buildMoveRequest(input.base, input.draft);
  if (move != null) {
    const {result, stillCurrent} = await deps.move(move);
    if (!stillCurrent) {
      return {...out, abandoned: true};
    }
    if (result.ok) {
      out.succeeded.push('move');
    } else {
      out.failures.push(failure('move', result));
      out.fieldIssues.push(...mapFieldIssues(result.problem.fieldIssues));
    }
  }

  // 3. assignees
  const diff = diffSets(input.baseAssignees, input.draftAssignees);
  if (diff.add.length > 0 || diff.remove.length > 0) {
    const failedAdd: string[] = [];
    const failedRemove: string[] = [];
    if (diff.add.length > 0) {
      const {result, stillCurrent} = await deps.addAssignees(diff.add);
      if (!stillCurrent) {
        return {...out, abandoned: true};
      }
      if (!result.ok) {
        failedAdd.push(...diff.add);
        out.failures.push(failure('assignees', result));
      }
    }
    for (const userId of diff.remove) {
      const {result, stillCurrent} = await deps.removeAssignee(userId);
      if (!stillCurrent) {
        return {...out, abandoned: true};
      }
      if (!result.ok) {
        failedRemove.push(userId);
        out.failures.push(failure('assignees', result));
      }
    }
    out.assigneesAfter = rollbackFailed(input.draftAssignees, diff, {add: failedAdd, remove: failedRemove});
    if (failedAdd.length === 0 && failedRemove.length === 0) {
      out.succeeded.push('assignees');
    }
  }

  // 4. labels
  const labelDiff = diffSets(input.baseLabels, input.draftLabels);
  if (labelDiff.add.length > 0 || labelDiff.remove.length > 0) {
    const {result, stillCurrent} = await deps.setLabels([...input.draftLabels]);
    if (!stillCurrent) {
      return {...out, abandoned: true};
    }
    if (result.ok) {
      out.succeeded.push('labels');
    } else {
      out.failures.push(failure('labels', result));
      out.labelsAfter = [...input.baseLabels];
    }
  }

  return out;
}

/** True when nothing differs: Save is disabled and dismiss needs no confirmation. */
export function hasChanges(input: EditSaveInput): boolean {
  if (Object.keys(buildEditPatch(input.base, input.draft)).length > 0 || buildMoveRequest(input.base, input.draft) != null) {
    return true;
  }
  const a = diffSets(input.baseAssignees, input.draftAssignees);
  const l = diffSets(input.baseLabels, input.draftLabels);
  return a.add.length + a.remove.length + l.add.length + l.remove.length > 0;
}
