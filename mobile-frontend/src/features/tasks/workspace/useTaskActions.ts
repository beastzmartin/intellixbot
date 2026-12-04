/**
 * Row-level task writes shared by the list and the board: complete / reopen,
 * reschedule and move to a status. Completion and status changes show at once
 * and roll back when the server refuses; the server's message is always shown.
 */

import {useCallback, useEffect, useRef, useState} from 'react';

import {useCapability} from '../../../access/usePermission';
import {invalidateScoped} from '../../../api/scoped';
import type {ConfirmedScope} from '../../workspaces/types';
import {patchTask} from '../api/collaboration';
import type {TaskRow, TaskStatus} from '../api/schemas';
import {completeTask, fetchTaskDetail, reopenTask} from '../api/tasks';

import {isClosed} from './logic';

export interface Notice {
  message: string;
  actionLabel?: string;
  onAction?: () => void;
}

const NOTICE_MS = 5000;

export function useTaskActions(scope: ConfirmedScope, onChanged: () => void, openTask: (taskId: string) => void) {
  const canComplete = useCapability('tasks.complete', scope) === 'allowed';
  const canReopen = useCapability('tasks.reopen', scope) === 'allowed';
  const canUpdate = useCapability('tasks.update', scope) === 'allowed';
  const [doneOverride, setDoneOverride] = useState<Record<string, boolean>>({});
  const [statusOverride, setStatusOverride] = useState<Record<string, TaskStatus>>({});
  const [notice, setNotice] = useState<Notice | null>(null);
  const busy = useRef(new Set<string>());
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (timer.current != null) {
        clearTimeout(timer.current);
      }
    },
    [],
  );

  const show = useCallback((next: Notice) => {
    if (timer.current != null) {
      clearTimeout(timer.current);
    }
    setNotice(next);
    timer.current = setTimeout(() => setNotice(null), NOTICE_MS);
  }, []);

  /** Drop the overrides once the list has been re-read from the server. */
  const settle = useCallback(() => {
    setDoneOverride({});
    setStatusOverride({});
  }, []);

  const changed = useCallback(
    (taskId: string) => {
      invalidateScoped(['task-detail', taskId], scope);
      invalidateScoped(['task-activity', taskId], scope);
      invalidateScoped(['me-tasks'], scope);
      invalidateScoped(['workload'], scope);
      onChanged();
    },
    [scope, onChanged],
  );

  const setDone = useCallback(
    async (task: TaskRow, done: boolean, offerUndo: boolean): Promise<void> => {
      if (busy.current.has(task.id)) {
        return;
      }
      busy.current.add(task.id);
      setDoneOverride(m => ({...m, [task.id]: done}));
      try {
        const {result, stillCurrent} = await (done ? completeTask(scope, task.id) : reopenTask(scope, task.id));
        if (!stillCurrent) {
          return;
        }
        if (!result.ok) {
          setDoneOverride(m => ({...m, [task.id]: !done}));
          // Completion rules (proof, checklist, approval) are explained and resolved on the task.
          show({message: result.problem.detail ?? 'The change was not saved.', actionLabel: 'Open', onAction: () => openTask(task.id)});
          return;
        }
        const undoAllowed = offerUndo && (done ? canReopen : canComplete);
        show({
          message: done ? 'Task completed' : 'Task reopened',
          ...(undoAllowed ? {actionLabel: 'Undo', onAction: () => void setDone(task, !done, false)} : {}),
        });
        changed(task.id);
      } finally {
        busy.current.delete(task.id);
      }
    },
    [scope, show, openTask, changed, canReopen, canComplete],
  );

  const canToggle = useCallback((task: TaskRow, done?: boolean) => ((done ?? isClosed(task)) ? canReopen : canComplete), [canReopen, canComplete]);

  /** PATCH with the row's version; a row without one is read first so a newer edit is never overwritten. */
  const patch = useCallback(
    async (task: TaskRow, body: Record<string, unknown>, success: string): Promise<boolean> => {
      if (busy.current.has(task.id)) {
        return false;
      }
      busy.current.add(task.id);
      try {
        let version = task.version ?? null;
        if (version == null) {
          const read = await fetchTaskDetail(scope, task.id, new AbortController().signal);
          if (read == null || !read.ok) {
            show({message: 'Could not read the task. Try again.'});
            return false;
          }
          version = read.data.version;
        }
        const {result, stillCurrent} = await patchTask(scope, task.id, body, version);
        if (!stillCurrent) {
          return false;
        }
        if (!result.ok) {
          show({
            message: result.status === 409 ? 'This task changed elsewhere. The list is refreshed; try again.' : result.problem.detail ?? 'The change was not saved.',
          });
          if (result.status === 409) {
            onChanged();
          }
          return false;
        }
        show({message: success});
        changed(task.id);
        return true;
      } finally {
        busy.current.delete(task.id);
      }
    },
    [scope, show, changed, onChanged],
  );

  const reschedule = useCallback(
    (task: TaskRow, date: string | null, isAllDay = true, timezone: string | null = null) =>
      patch(
        task,
        date == null ? {dueDate: null} : {dueDate: date, isAllDay, hasExplicitTime: !isAllDay, ...(timezone != null ? {dueTimezone: timezone} : {})},
        date == null ? 'Due date removed' : 'Due date updated',
      ),
    [patch],
  );

  const moveTo = useCallback(
    async (task: TaskRow, status: TaskStatus): Promise<void> => {
      if (status.id === task.status?.id) {
        return;
      }
      // Finishing goes through the completion operation so its rules are enforced.
      if (status.category === 'DONE') {
        await setDone(task, true, true);
        return;
      }
      setStatusOverride(m => ({...m, [task.id]: status}));
      if (isClosed(task) && task.completedAt != null) {
        const {result, stillCurrent} = await reopenTask(scope, task.id);
        if (!stillCurrent) {
          return;
        }
        if (!result.ok) {
          setStatusOverride(({[task.id]: _dropped, ...rest}) => rest);
          show({message: result.problem.detail ?? 'The task could not be reopened.'});
          return;
        }
        // The version moved with the reopen; patch() reads it again.
        task = {...task, version: null};
      }
      const ok = await patch(task, {statusId: status.id}, `Moved to ${status.name}`);
      if (!ok) {
        setStatusOverride(({[task.id]: _dropped, ...rest}) => rest);
      }
    },
    [scope, setDone, patch, show],
  );

  const toggle = useCallback((task: TaskRow, done: boolean) => void setDone(task, !done, true), [setDone]);

  return {canUpdate, canToggle, toggle, reschedule, moveTo, doneOverride, statusOverride, settle, notice};
}
