/**
 * Change a task's assignees from outside the task screen (repo unit 10,
 * closes MOB9-004: Workload → Reassign).
 *
 * Uses the same assignee flow as EditTaskSheet (editSave.ts: one POST for the
 * people added, one DELETE per person removed, only failed parts rolled
 * back), against the task's latest detail and the member list the server
 * allows for the task's project.
 */

import React, {useCallback, useState} from 'react';
import {Alert} from 'react-native';

import {invalidateScoped, useScopedQuery} from '../../../api/scoped';
import type {ConfirmedScope} from '../../workspaces/types';
import {addAssignees, moveTask, patchTask, removeAssignee} from '../api/collaboration';
import type {TaskDetail} from '../api/schemas';
import {fetchTaskDetail, setTaskLabels} from '../api/tasks';
import {memberOptions} from '../collab/pickerState';
import {withWorkloadConfirmation} from '../collab/workloadGate';
import {OptionPickerSheet} from '../pickers/OptionPickerSheet';
import {loadStateOf, usePickerContext} from '../pickers/TaskPickerFields';

import {snapshotFromDetail} from './editDiff';
import {saveTaskEdit} from './editSave';

export function AssigneeSheet({
  scope,
  taskId,
  title = 'Reassign',
  onClose,
  onSaved,
}: {
  scope: ConfirmedScope;
  taskId: string;
  title?: string;
  onClose: () => void;
  onSaved: () => void;
}): React.JSX.Element {
  const [busy, setBusy] = useState(false);
  const detail = useScopedQuery<TaskDetail>({
    scope,
    key: ['task-detail', taskId],
    enabled: true,
    load: useCallback((signal: AbortSignal) => fetchTaskDetail(scope, taskId, signal), [scope, taskId]),
  });
  const task = detail.data;
  const projectId = task?.projectId ?? task?.project?.id ?? null;
  const members = usePickerContext(scope, projectId, task != null);
  const current = (task?.assignments ?? []).map(a => a.userId);

  const apply = useCallback(
    async (ids: string[]) => {
      if (task == null || busy) {
        return;
      }
      setBusy(true);
      try {
        const snap = snapshotFromDetail(task);
        const labels = (task.labels ?? []).map(l => l.labelId ?? l.label?.id).filter((x): x is string => x != null);
        const outcome = await saveTaskEdit(
          {
            patch: (p, v) => patchTask(scope, taskId, p, v),
            move: body => moveTask(scope, taskId, body),
            addAssignees: userIds => withWorkloadConfirmation(override => addAssignees(scope, taskId, userIds, override)),
            removeAssignee: userId => removeAssignee(scope, taskId, userId),
            setLabels: labelIds => setTaskLabels(scope, taskId, labelIds),
          },
          {base: snap, draft: snap, version: task.version, baseAssignees: current, draftAssignees: ids, baseLabels: labels, draftLabels: labels},
        );
        if (outcome.abandoned) {
          return;
        }
        invalidateScoped(['task-detail', taskId], scope);
        invalidateScoped(['workload'], scope);
        invalidateScoped(['me-tasks'], scope);
        if (outcome.failures.length > 0) {
          Alert.alert('Some changes were not saved', outcome.failures.map(f => f.message).join('\n'));
        }
        onSaved();
      } finally {
        setBusy(false);
      }
    },
    [task, busy, scope, taskId, current, onSaved],
  );

  const state = task == null ? loadStateOf(detail) : loadStateOf(members);
  return (
    <OptionPickerSheet
      visible
      title={busy ? 'Saving…' : title}
      options={memberOptions(members.data?.eligibleMembers ?? [])}
      state={state}
      errorMessage={task == null ? detail.error : members.error}
      onRetry={task == null ? detail.refresh : members.refresh}
      mode="multiple"
      selected={current}
      emptyMessage={members.data?.emptyAssigneesReason ?? 'No one can be assigned to this task.'}
      onDismiss={onClose}
      onConfirm={ids => void apply(ids)}
    />
  );
}
