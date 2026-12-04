/**
 * Bottom sheets of the Tasks workspace: filters and view options, and the
 * quick actions of one task (reschedule, change status).
 */

import React, {useState} from 'react';
import {ActivityIndicator, Pressable, StyleSheet, View} from 'react-native';

import {Button} from '../../../design/components/Button';
import {Text} from '../../../design/components/Text';
import {radius, spacing, useTheme} from '../../../design/theme';
import type {ConfirmedScope} from '../../workspaces/types';
import type {TaskRow, TaskStatus} from '../api/schemas';
import {memberOptions, projectOptions} from '../collab/pickerState';
import {DeadlinePicker} from '../deadlines/DeadlinePicker';
import {OptionPickerSheet} from '../pickers/OptionPickerSheet';
import {loadStateOf, usePickerContext} from '../pickers/TaskPickerFields';

import {
  COMPLETION_NAMES,
  DUE_NAMES,
  EMPTY_FILTERS,
  GROUP_NAMES,
  PRIORITY_NAMES,
  SORT_NAMES,
  rescheduleOptions,
  type CompletionFilter,
  type DueFilter,
  type GroupKey,
  type SortKey,
  type TaskFilters,
} from './logic';
import {Sheet, SheetRow} from './ui';
import type {useTaskActions} from './useTaskActions';

function Choices<T extends string>({label, options, selected, onPress}: {label: string; options: ReadonlyArray<{value: T; label: string}>; selected: ReadonlyArray<T>; onPress: (v: T) => void}): React.JSX.Element {
  const tokens = useTheme();
  return (
    <View style={styles.block}>
      <Text variant="caption" color="muted">
        {label}
      </Text>
      <View style={styles.chips}>
        {options.map(o => {
          const on = selected.includes(o.value);
          return (
            <Pressable
              key={o.value}
              onPress={() => onPress(o.value)}
              accessibilityRole="button"
              accessibilityState={{selected: on}}
              accessibilityLabel={`${label}: ${o.label}`}
              style={[styles.chip, {borderColor: on ? tokens.brandPrimary : tokens.borderDefault, backgroundColor: on ? tokens.brandPrimary : 'transparent'}]}
            >
              <Text variant="labelSm" color={on ? 'onBrand' : 'secondary'}>
                {o.label}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

const entries = <T extends string>(names: Record<T, string>): Array<{value: T; label: string}> => (Object.keys(names) as T[]).map(value => ({value, label: names[value]}));
const toggleIn = <T,>(list: T[], value: T, same: (a: T) => boolean): T[] => (list.some(same) ? list.filter(x => !same(x)) : [...list, value]);

export function FilterSheet({
  scope,
  filters,
  group,
  sort,
  showAssignee,
  showGroup,
  onApply,
  onClose,
}: {
  scope: ConfirmedScope;
  filters: TaskFilters;
  group: GroupKey;
  sort: SortKey;
  showAssignee: boolean;
  showGroup: boolean;
  onApply: (next: {filters: TaskFilters; group: GroupKey; sort: SortKey}) => void;
  onClose: () => void;
}): React.JSX.Element {
  const [draft, setDraft] = useState(filters);
  const [groupBy, setGroupBy] = useState(group);
  const [sortBy, setSortBy] = useState(sort);
  const [picking, setPicking] = useState<'assignee' | 'project' | null>(null);
  const context = usePickerContext(scope, draft.project?.id ?? null, true);
  const data = context.data;

  return (
    <Sheet
      title="Filter and sort"
      onClose={onClose}
      footer={
        <View style={styles.footer}>
          <Button label="Reset all" variant="secondary" size="lg" onPress={() => setDraft(EMPTY_FILTERS)} />
          <Button label="Apply filters" size="lg" style={styles.apply} onPress={() => onApply({filters: draft, group: groupBy, sort: sortBy})} />
        </View>
      }
    >
      {showGroup && <Choices label="Group by" options={entries(GROUP_NAMES)} selected={[groupBy]} onPress={setGroupBy} />}
      <Choices label="Sort by" options={entries(SORT_NAMES)} selected={[sortBy]} onPress={setSortBy} />
      <Choices<CompletionFilter> label="Completion" options={entries(COMPLETION_NAMES)} selected={draft.completion != null ? [draft.completion] : []} onPress={v => setDraft(d => ({...d, completion: d.completion === v ? null : v, due: d.due === 'overdue' ? null : d.due}))} />
      <Choices<DueFilter> label="Due date" options={entries(DUE_NAMES)} selected={draft.due != null ? [draft.due] : []} onPress={v => setDraft(d => ({...d, due: d.due === v ? null : v, completion: v === 'overdue' ? null : d.completion}))} />
      <Choices
        label="Priority"
        options={['URGENT', 'HIGH', 'MEDIUM', 'LOW'].map(value => ({value, label: PRIORITY_NAMES[value] ?? value}))}
        selected={draft.priorities}
        onPress={v => setDraft(d => ({...d, priorities: toggleIn(d.priorities, v, x => x === v)}))}
      />
      {data != null && data.statuses.length > 0 && (
        <Choices
          label="Status"
          options={data.statuses.map(s => ({value: s.id, label: s.name}))}
          selected={draft.statuses.map(s => s.id)}
          onPress={id => {
            const name = data.statuses.find(s => s.id === id)?.name ?? 'Status';
            setDraft(d => ({...d, statuses: toggleIn(d.statuses, {id, name}, x => x.id === id)}));
          }}
        />
      )}
      {context.status === 'loading' && <ActivityIndicator />}
      {showAssignee && <SheetRow label="Assignee" detail={draft.assignee?.name ?? 'Anyone'} onPress={() => setPicking('assignee')} />}
      <SheetRow label="Project" detail={draft.project?.name ?? 'Any'} onPress={() => setPicking('project')} />

      {picking != null && (
        <OptionPickerSheet
          visible
          title={picking === 'assignee' ? 'Assignee' : 'Project'}
          options={data == null ? [] : picking === 'assignee' ? memberOptions(data.eligibleMembers) : projectOptions(data)}
          state={loadStateOf(context)}
          errorMessage={context.error}
          onRetry={context.refresh}
          mode="single"
          allowClear
          selected={picking === 'assignee' ? (draft.assignee != null ? [draft.assignee.id] : []) : draft.project != null ? [draft.project.id] : []}
          onDismiss={() => setPicking(null)}
          onConfirm={ids => {
            const id = ids[0] ?? null;
            const options = data == null ? [] : picking === 'assignee' ? memberOptions(data.eligibleMembers) : projectOptions(data);
            const value = id == null ? null : {id, name: options.find(o => o.id === id)?.label ?? 'Selected'};
            // Statuses belong to a project, so a project change clears them.
            setDraft(d => (picking === 'assignee' ? {...d, assignee: value} : {...d, project: value, statuses: []}));
            setPicking(null);
          }}
        />
      )}
    </Sheet>
  );
}

export function QuickActionsSheet({
  scope,
  task,
  actions,
  onOpen,
  onClose,
}: {
  scope: ConfirmedScope;
  task: TaskRow;
  actions: ReturnType<typeof useTaskActions>;
  onOpen: (taskId: string) => void;
  onClose: () => void;
}): React.JSX.Element {
  const [pickingDate, setPickingDate] = useState(false);
  const context = usePickerContext(scope, task.projectId ?? null, true);
  const statuses = (context.data?.statuses ?? []) as TaskStatus[];

  if (pickingDate) {
    return (
      <DeadlinePicker
        scope={scope}
        initialDate={task.dueDate?.slice(0, 10) ?? null}
        initialIsAllDay={task.isAllDay ?? true}
        initialTimezone={task.dueTimezone ?? null}
        onConfirm={(date, allDay, tz) => {
          onClose();
          void actions.reschedule(task, date, allDay, tz);
        }}
        onClear={() => {
          onClose();
          void actions.reschedule(task, null);
        }}
        onDismiss={onClose}
      />
    );
  }

  return (
    <Sheet title={task.title} onClose={onClose}>
      <SheetRow
        label="Open task"
        onPress={() => {
          onClose();
          onOpen(task.id);
        }}
      />
      <Text variant="caption" color="muted" style={styles.heading}>
        Due date
      </Text>
      {rescheduleOptions().map(o => (
        <SheetRow
          key={o.key}
          label={o.label}
          detail={o.date}
          onPress={() => {
            onClose();
            void actions.reschedule(task, o.date);
          }}
        />
      ))}
      <SheetRow label="Pick a date or time" onPress={() => setPickingDate(true)} />
      {task.dueDate != null && (
        <SheetRow
          label="Remove due date"
          onPress={() => {
            onClose();
            void actions.reschedule(task, null);
          }}
        />
      )}
      <Text variant="caption" color="muted" style={styles.heading}>
        Status
      </Text>
      {context.status === 'loading' && <ActivityIndicator />}
      {context.status !== 'loading' && statuses.length === 0 && (
        <Text variant="bodySm" color="muted" style={styles.heading}>
          {context.error ?? 'No statuses available.'}
        </Text>
      )}
      {statuses.map(s => (
        <SheetRow
          key={s.id}
          label={s.name}
          selected={s.id === task.status?.id}
          onPress={() => {
            onClose();
            void actions.moveTo(task, s);
          }}
        />
      ))}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  block: {paddingHorizontal: spacing.base, paddingVertical: spacing.sm, gap: spacing.sm},
  chips: {flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm},
  chip: {minHeight: 44, paddingHorizontal: spacing.md, borderRadius: radius.md, borderWidth: 1, justifyContent: 'center'},
  footer: {flexDirection: 'row', gap: spacing.sm, paddingHorizontal: spacing.base, paddingTop: spacing.sm},
  apply: {flex: 1},
  heading: {paddingHorizontal: spacing.base, paddingTop: spacing.md},
});
