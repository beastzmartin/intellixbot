/**
 * Shared picker logic for create, edit and workload (repo unit 10).
 *
 * One GET /workspaces/{id}/tasks/create-context[?projectId] answer serves the
 * member, label, status and project pickers; the task-list picker comes from
 * the same answer's `selectedProjectContext.taskLists` when a project is
 * chosen. Answers are keyed by scope + parent selection; a late answer for an
 * earlier parent is dropped (`LatestRequest`).
 */

import type {PickerContext, PickerMember, PickerTaskList} from '../api/collabSchemas';

export interface PickerOption {
  id: string;
  label: string;
  detail?: string | null | undefined;
}

export const PICKER_PAGE_SIZE = 30;

/** Search + local paging over an already-authorised list (the server sends the whole eligible set). */
export function pageOptions(
  options: ReadonlyArray<PickerOption>,
  search: string,
  pages: number,
): {items: PickerOption[]; hasMore: boolean; total: number} {
  const q = search.trim().toLowerCase();
  const matched = q === '' ? options : options.filter(o => o.label.toLowerCase().includes(q) || (o.detail ?? '').toLowerCase().includes(q));
  const shown = matched.slice(0, Math.max(1, pages) * PICKER_PAGE_SIZE);
  return {items: [...shown], hasMore: shown.length < matched.length, total: matched.length};
}

export function memberOptions(members: ReadonlyArray<PickerMember>): PickerOption[] {
  return members.map(m => ({
    id: m.userId,
    label: m.user?.displayName ?? 'Unnamed member',
    detail: m.workloadLevel != null ? `${m.activeTaskCount ?? 0} open · ${m.workloadLevel.toLowerCase()} load` : null,
  }));
}

export function labelOptions(ctx: Pick<PickerContext, 'labels'>): PickerOption[] {
  return ctx.labels.map(l => ({id: l.id, label: l.name}));
}

export function statusOptions(ctx: Pick<PickerContext, 'statuses'>): PickerOption[] {
  return ctx.statuses.map(s => ({id: s.id, label: s.name, detail: s.category.replace('_', ' ').toLowerCase()}));
}

export function projectOptions(ctx: Pick<PickerContext, 'projects'>): PickerOption[] {
  return ctx.projects.map(p => ({id: p.id, label: p.name, detail: p.identifierPrefix ?? null}));
}

export function taskListOptions(lists: ReadonlyArray<PickerTaskList>): PickerOption[] {
  return lists.filter(l => l.isArchived !== true).map(l => ({id: l.id, label: l.name}));
}

/** Priority values UpdateTaskDto / CreateTaskDto accept (`@IsIn`). */
export const PRIORITY_OPTIONS: ReadonlyArray<PickerOption> = [
  {id: 'NONE', label: 'No priority'},
  {id: 'LOW', label: 'Low'},
  {id: 'MEDIUM', label: 'Medium'},
  {id: 'HIGH', label: 'High'},
  {id: 'URGENT', label: 'Urgent'},
];

/**
 * After the project changes, a task list chosen for the old project is no
 * longer valid. Keep it only if the new project's lists still contain it.
 * While the new lists are still loading (`lists == null`) the choice is cleared.
 */
export function reconcileTaskList(taskListId: string | null, lists: ReadonlyArray<PickerTaskList> | null): string | null {
  if (taskListId == null || lists == null) {
    return null;
  }
  return lists.some(l => l.id === taskListId && l.isArchived !== true) ? taskListId : null;
}

/** Ids the person picked that the server no longer offers (e.g. a member who left). */
export function dropUnavailable(selected: ReadonlyArray<string>, options: ReadonlyArray<PickerOption>): string[] {
  const valid = new Set(options.map(o => o.id));
  return selected.filter(id => valid.has(id));
}

/**
 * Latest-request guard: `begin(key)` returns a token; `isCurrent(token)` is
 * false once a newer request started or the guard was reset (workspace or
 * account change). Late picker answers are dropped instead of overwriting
 * the current selection's options.
 */
export class LatestRequest {
  private seq = 0;
  private currentKey: string | null = null;

  begin(key: string): {seq: number; key: string} {
    this.seq += 1;
    this.currentKey = key;
    return {seq: this.seq, key};
  }

  isCurrent(token: {seq: number; key: string}): boolean {
    return token.seq === this.seq && token.key === this.currentKey;
  }

  reset(): void {
    this.seq += 1;
    this.currentKey = null;
  }
}

/** Cache key for a picker answer: scope ids + parent selection. */
export function pickerKey(scope: {accountId: string; workspaceId: string; organizationId: string | null}, projectId: string | null): string {
  return JSON.stringify([scope.accountId, scope.workspaceId, scope.organizationId, 'picker-context', projectId]);
}
