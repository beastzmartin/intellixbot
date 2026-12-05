/**
 * The task picker rows shared by CreateTaskSheet and EditTaskSheet (repo unit 10).
 *
 * One create-context read per parent selection feeds every picker:
 * GET /workspaces/{id}/tasks/create-context[?projectId]. Its answer is keyed
 * by scope + project (useScopedQuery), so an answer for an earlier project or
 * workspace is dropped, and the read is aborted when the workspace changes.
 * When the project changes, a task list that does not belong to the new
 * project is cleared as soon as the new lists arrive (and while they load).
 */

import React, {useCallback, useEffect, useMemo, useState} from 'react';
import {Pressable, StyleSheet, View} from 'react-native';

import {useCapability} from '../../../access/usePermission';
import {invalidateScoped, useScopedQuery, type QueryState} from '../../../api/scoped';
import {Icon} from '../../../design/components/Icon';
import {Text} from '../../../design/components/Text';
import {spacing, useTheme} from '../../../design/theme';
import type {ConfirmedScope} from '../../workspaces/types';
import {createLabel, createProject, createTaskList, fetchPickerContext} from '../api/collaboration';
import type {PickerContext} from '../api/collabSchemas';
import {
  PRIORITY_OPTIONS,
  labelOptions,
  memberOptions,
  projectOptions,
  reconcileTaskList,
  statusOptions,
  taskListOptions,
  type PickerOption,
} from '../collab/pickerState';

import {OptionPickerSheet, type PickerLoadState} from './OptionPickerSheet';

export function usePickerContext(scope: ConfirmedScope, projectId: string | null, enabled: boolean): QueryState<PickerContext> {
  return useScopedQuery<PickerContext>({
    scope,
    key: ['picker-context', projectId],
    enabled,
    load: useCallback((signal: AbortSignal) => fetchPickerContext(scope, projectId, signal), [scope, projectId]),
  });
}

export function loadStateOf(q: Pick<QueryState<unknown>, 'status'>): PickerLoadState {
  switch (q.status) {
    case 'ready':
      return 'ready';
    case 'denied':
      return 'denied';
    case 'offline':
      return 'offline';
    case 'error':
      return 'error';
    default:
      return 'loading';
  }
}

export interface PickerValues {
  projectId: string | null;
  taskListId: string | null;
  statusId: string | null;
  priority: string | null;
  assigneeIds: string[];
  labelIds: string[];
}

type FieldKey = 'project' | 'taskList' | 'status' | 'priority' | 'assignees' | 'labels';

interface Props {
  scope: ConfirmedScope;
  enabled: boolean;
  values: PickerValues;
  onChange: (next: Partial<PickerValues>) => void;
  /** Which rows to show. Assignees/labels/project need their own grants; the caller decides. */
  fields: ReadonlyArray<FieldKey>;
  /** Names already known from the task, shown before the picker answer arrives. */
  knownNames?: Readonly<Record<string, string>>;
  fieldErrors?: Partial<Record<FieldKey, string | null | undefined>>;
}

export function TaskPickerFields({scope, enabled, values, onChange, fields, knownNames = {}, fieldErrors = {}}: Props): React.JSX.Element {
  const ctx = usePickerContext(scope, values.projectId, enabled);
  const canCreateLabel = useCapability('labels.create', scope) === 'allowed';
  const canCreateProject = useCapability('projects.create', scope) === 'allowed';
  const canCreateList = useCapability('taskLists.create', scope) === 'allowed';
  const [open, setOpen] = useState<FieldKey | null>(null);

  // Clear a task list that is not in the selected project's lists.
  const lists = useMemo(
    () => (values.projectId == null ? null : ctx.status === 'ready' ? ctx.data?.selectedProjectContext?.taskLists ?? [] : null),
    [values.projectId, ctx.status, ctx.data],
  );
  useEffect(() => {
    if (values.taskListId == null) {
      return;
    }
    if (values.projectId == null) {
      onChange({taskListId: null});
      return;
    }
    if (lists != null && reconcileTaskList(values.taskListId, lists) == null) {
      onChange({taskListId: null});
    }
  }, [lists, values.projectId, values.taskListId, onChange]);

  const data = ctx.data;
  const opts = useMemo(() => {
    const members = data != null ? memberOptions(data.eligibleMembers) : [];
    return {
      project: data != null ? projectOptions(data) : [],
      taskList: taskListOptions(lists ?? []),
      status: data != null ? statusOptions(data) : [],
      priority: [...PRIORITY_OPTIONS],
      assignees: members,
      labels: data != null ? labelOptions(data) : [],
    } satisfies Record<FieldKey, PickerOption[]>;
  }, [data, lists]);

  const nameOf = (key: FieldKey, id: string): string =>
    opts[key].find(o => o.id === id)?.label ?? knownNames[id] ?? 'Unavailable';

  const summary = (key: FieldKey): string => {
    switch (key) {
      case 'project':
        return values.projectId == null ? 'No project' : nameOf('project', values.projectId);
      case 'taskList':
        return values.taskListId == null ? 'No list' : nameOf('taskList', values.taskListId);
      case 'status':
        return values.statusId == null ? 'Default' : nameOf('status', values.statusId);
      case 'priority':
        return PRIORITY_OPTIONS.find(p => p.id === (values.priority ?? 'NONE'))?.label ?? 'No priority';
      case 'assignees':
        return values.assigneeIds.length === 0 ? 'Unassigned' : values.assigneeIds.map(id => nameOf('assignees', id)).join(', ');
      case 'labels':
        return values.labelIds.length === 0 ? 'None' : values.labelIds.map(id => nameOf('labels', id)).join(', ');
    }
  };

  const LABELS: Record<FieldKey, string> = {
    project: 'Project',
    taskList: 'List',
    status: 'Status',
    priority: 'Priority',
    assignees: 'Assignees',
    labels: 'Labels',
  };

  const confirm = (key: FieldKey, ids: string[]): void => {
    setOpen(null);
    const first = ids[0] ?? null;
    switch (key) {
      case 'project':
        if (first !== values.projectId) {
          onChange({projectId: first, taskListId: null});
        }
        break;
      case 'taskList':
        onChange({taskListId: first});
        break;
      case 'status':
        onChange({statusId: first});
        break;
      case 'priority':
        onChange({priority: first == null || first === 'NONE' ? null : first});
        break;
      case 'assignees':
        onChange({assigneeIds: ids});
        break;
      case 'labels':
        onChange({labelIds: ids});
        break;
    }
  };

  const onCreate = (key: FieldKey): ((name: string) => Promise<{ok: true; option: PickerOption} | {ok: false; message: string}>) | undefined => {
    const wrap = async (
      run: () => Promise<{result: {ok: true; data: {id: string; name: string}} | {ok: false; problem: {detail?: string | undefined}}; stillCurrent: boolean}>,
    ): Promise<{ok: true; option: PickerOption} | {ok: false; message: string}> => {
      const {result, stillCurrent} = await run();
      if (!stillCurrent) {
        return {ok: false, message: 'The workspace changed.'};
      }
      if (!result.ok) {
        return {ok: false, message: result.problem.detail ?? 'Could not create it.'};
      }
      invalidateScoped(['picker-context'], scope);
      return {ok: true, option: {id: result.data.id, label: result.data.name}};
    };
    if (key === 'labels' && canCreateLabel && data?.capabilities?.canCreateLabels !== false) {
      return name => wrap(() => createLabel(scope, name));
    }
    if (key === 'project' && canCreateProject && data?.capabilities?.canCreateProject !== false) {
      return name => wrap(() => createProject(scope, name));
    }
    if (key === 'taskList' && canCreateList && values.projectId != null) {
      const pid = values.projectId;
      return name => wrap(() => createTaskList(scope, pid, name));
    }
    return undefined;
  };

  const selectedFor = (key: FieldKey): string[] => {
    switch (key) {
      case 'project':
        return values.projectId != null ? [values.projectId] : [];
      case 'taskList':
        return values.taskListId != null ? [values.taskListId] : [];
      case 'status':
        return values.statusId != null ? [values.statusId] : [];
      case 'priority':
        return [values.priority ?? 'NONE'];
      case 'assignees':
        return values.assigneeIds;
      case 'labels':
        return values.labelIds;
    }
  };

  const emptyFor: Record<FieldKey, string> = {
    project: 'No projects you can add tasks to.',
    taskList: 'This project has no lists.',
    status: 'No statuses.',
    priority: '',
    assignees: data?.emptyAssigneesReason ?? 'No one can be assigned here.',
    labels: 'No labels yet.',
  };

  return (
    <View>
      {fields.map(key =>
        key === 'taskList' && values.projectId == null ? null : (
          <PickerField
            key={key}
            label={LABELS[key]}
            value={summary(key)}
            error={fieldErrors[key] ?? null}
            onPress={() => setOpen(key)}
          />
        ),
      )}
      {open != null && (
        <OptionPickerSheet
          visible
          title={LABELS[open]}
          options={opts[open]}
          state={open === 'priority' ? 'ready' : loadStateOf(ctx)}
          errorMessage={ctx.error}
          onRetry={ctx.refresh}
          mode={open === 'assignees' || open === 'labels' ? 'multiple' : 'single'}
          selected={selectedFor(open)}
          allowClear={open === 'project' || open === 'taskList'}
          emptyMessage={emptyFor[open]}
          onDismiss={() => setOpen(null)}
          onConfirm={ids => confirm(open, ids)}
          onCreate={onCreate(open)}
          createLabel={open === 'labels' ? 'Create label' : open === 'project' ? 'Create project' : 'Create list'}
        />
      )}
    </View>
  );
}

export function PickerField({
  label,
  value,
  error,
  onPress,
  disabled,
}: {
  label: string;
  value: string;
  error?: string | null;
  onPress: () => void;
  disabled?: boolean;
}): React.JSX.Element {
  const tokens = useTheme();
  return (
    <View>
      <Pressable
        onPress={onPress}
        disabled={disabled}
        accessibilityRole="button"
        accessibilityLabel={`${label}: ${value}`}
        accessibilityHint="Opens a list to choose from"
        accessibilityState={{disabled: disabled === true}}
        style={({pressed}) => [styles.field, {borderBottomColor: error != null ? tokens.semanticDanger : tokens.hairline, backgroundColor: pressed ? tokens.surfacePressed : 'transparent'}]}
      >
        <Text color="secondary">{label}</Text>
        <Text numberOfLines={1} style={styles.value} color={disabled === true ? 'disabled' : 'primary'}>
          {value}
        </Text>
        {disabled !== true && <Icon name="chevron-right" color={tokens.textMuted} size={12} />}
      </Pressable>
      {error != null && (
        <Text variant="bodySm" color="danger">
          {error}
        </Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  field: {flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 48, borderBottomWidth: 0.5, gap: spacing.sm},
  value: {flex: 1, textAlign: 'right'},
});
