/**
 * Subtasks section on the task detail screen.
 * Reads from TaskDetailSchema.subtasks (included in GET /tasks/{id}).
 * Create: POST /tasks/{parentTaskId}/subtasks with idempotency key.
 */

import React, {useCallback, useState} from 'react';
import {Pressable, StyleSheet, View} from 'react-native';

import {useCapability} from '../../../access/usePermission';
import {invalidateScoped, useScopedQuery} from '../../../api/scoped';
import {ConfirmActionSheet} from '../../../design/components/ActionMenuSheet';
import {Button} from '../../../design/components/Button';
import {Icon} from '../../../design/components/Icon';
import {Text} from '../../../design/components/Text';
import {TextField} from '../../../design/components/TextField';
import {radius, spacing, useTheme} from '../../../design/theme';
import type {ConfirmedScope} from '../../workspaces/types';
import {reorderTask, reparentTask} from '../api/collaboration';
import type {Subtask} from '../api/schemas';
import {createSubtask, fetchTaskDetail} from '../api/tasks';
import {sortOrderForMove} from '../collab/structureOps';

function newKey(): string {
  return Math.random().toString(36).slice(2);
}

interface Props {
  scope: ConfirmedScope;
  taskId: string;
}

export function SubtasksSection({scope, taskId}: Props): React.JSX.Element {
  const tokens = useTheme();
  const canCreate = useCapability('tasks.create');
  // Reorder / reparent (repo unit 10): buttons are the accessible alternative to drag.
  const canStructure = useCapability('tasks.structure') === 'allowed';
  const [busyId, setBusyId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmDetach, setConfirmDetach] = useState<Subtask | null>(null);

  const taskQuery = useScopedQuery({
    scope,
    key: ['task-detail', taskId],
    enabled: true,
    load: useCallback((signal: AbortSignal) => fetchTaskDetail(scope, taskId, signal), [scope, taskId]),
  });

  const subtasks: Subtask[] = taskQuery.data?.subtasks ?? [];

  const handleAdd = useCallback(async () => {
    if (newTitle.trim().length === 0) {
      return;
    }
    setCreating(true);
    setError(null);
    try {
      const {result, stillCurrent} = await createSubtask(scope, taskId, {
        title: newTitle.trim(),
        idempotencyKey: newKey(),
      });
      if (stillCurrent) {
        if (result.ok) {
          invalidateScoped(['task-detail', taskId], scope);
          taskQuery.refresh();
          setNewTitle('');
          setAdding(false);
        } else {
          setError(result.problem.detail ?? 'Could not create subtask.');
        }
      }
    } finally {
      setCreating(false);
    }
  }, [scope, taskId, newTitle, taskQuery]);

  const runStructure = useCallback(
    async (subId: string, op: () => Promise<{result: {ok: boolean; problem?: {detail?: string | undefined}}; stillCurrent: boolean}>) => {
      if (busyId != null) {
        return;
      }
      setBusyId(subId);
      setError(null);
      try {
        const {result, stillCurrent} = await op();
        if (!stillCurrent) {
          return;
        }
        if (!result.ok) {
          setError(result.problem?.detail ?? 'Could not change the order.');
        }
        invalidateScoped(['task-detail', taskId], scope);
        invalidateScoped(['task-detail', subId], scope);
        taskQuery.refresh();
      } finally {
        setBusyId(null);
      }
    },
    [busyId, scope, taskId, taskQuery],
  );

  const ordered = [...subtasks].sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0));

  if (subtasks.length === 0 && canCreate !== 'allowed') {
    return <></>;
  }

  return (
    <View style={[styles.card, {backgroundColor: tokens.surface, borderColor: tokens.hairline}]}>
      <View style={styles.headerRow}>
        <Text variant="labelMd">Subtasks ({subtasks.length})</Text>
        {canCreate === 'allowed' && (
          <Button label={adding ? 'Close' : '+ Add'} variant="ghost" size="sm" onPress={() => setAdding(a => !a)} />
        )}
      </View>

      {error != null && (
        <Text variant="bodySm" color="danger" style={styles.errorText} accessibilityLiveRegion="polite">
          {error}
        </Text>
      )}

      {ordered.map(sub => {
        const done = sub.completedAt != null;
        return (
          <View key={sub.id} style={[styles.row, {borderTopColor: tokens.hairline}]}>
            <View style={[styles.checkbox, {borderColor: done ? tokens.semanticSuccess : tokens.borderDefault, backgroundColor: done ? tokens.semanticSuccess : 'transparent'}]}>
              {done && <Icon name="check" color={tokens.textOnBrand} size={11} />}
            </View>
            <Text variant="bodySm" color={done ? 'muted' : 'primary'} style={[styles.subTitle, done ? styles.struck : null]} numberOfLines={2}>
              {sub.title}
            </Text>
            {sub.status != null && (
              <Text variant="caption" color="muted">
                {sub.status.name}
              </Text>
            )}
            {canStructure && (
              <View style={styles.orderBtns}>
                {(['up', 'down'] as const).map(dir => {
                  const target = sortOrderForMove(ordered, sub.id, dir);
                  return (
                    <Pressable
                      key={dir}
                      disabled={target == null || busyId != null}
                      onPress={() => target != null && void runStructure(sub.id, () => reorderTask(scope, sub.id, target))}
                      accessibilityRole="button"
                      accessibilityLabel={`Move ${sub.title} ${dir}`}
                      accessibilityState={{disabled: target == null || busyId != null}}
                      style={styles.orderBtn}
                    >
                      <Text variant="caption" color={target == null ? 'disabled' : 'brand'}>
                        {dir === 'up' ? 'Up' : 'Down'}
                      </Text>
                    </Pressable>
                  );
                })}
                <Pressable
                  disabled={busyId != null}
                  onPress={() => setConfirmDetach(sub)}
                  accessibilityRole="button"
                  accessibilityLabel={`Make ${sub.title} a separate task`}
                  style={styles.orderBtn}
                >
                  <Text variant="caption" color="brand">
                    Detach
                  </Text>
                </Pressable>
              </View>
            )}
          </View>
        );
      })}

      {adding && (
        <View style={[styles.addRow, {borderTopColor: tokens.hairline}]}>
          <View style={styles.flex}>
            <TextField
              placeholder="Subtask title"
              value={newTitle}
              onChangeText={setNewTitle}
              autoFocus
              returnKeyType="done"
              onSubmitEditing={() => void handleAdd()}
              editable={!creating}
              accessibilityLabel="Subtask title"
            />
          </View>
          <Button label="Add" size="sm" loading={creating} disabled={creating || newTitle.trim() === ''} onPress={() => void handleAdd()} />
        </View>
      )}

      {confirmDetach != null && (
        <ConfirmActionSheet
          visible
          title="Make a separate task?"
          summary={`“${confirmDetach.title}” will no longer be a subtask of this task.`}
          confirmLabel="Make separate"
          busy={busyId === confirmDetach.id}
          onClose={() => setConfirmDetach(null)}
          onConfirm={() => {
            const target = confirmDetach;
            setConfirmDetach(null);
            void runStructure(target.id, () => reparentTask(scope, target.id, null));
          }}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {borderRadius: radius.md, borderWidth: StyleSheet.hairlineWidth, overflow: 'hidden'},
  headerRow: {flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: spacing.base, paddingVertical: spacing.xs},
  errorText: {paddingHorizontal: spacing.base, paddingBottom: spacing.xs},
  row: {flexDirection: 'row', alignItems: 'center', paddingHorizontal: spacing.base, paddingVertical: spacing.sm, borderTopWidth: StyleSheet.hairlineWidth, gap: spacing.sm},
  checkbox: {width: 16, height: 16, borderRadius: 4, borderWidth: 1.5, alignItems: 'center', justifyContent: 'center'},
  subTitle: {flex: 1},
  struck: {textDecorationLine: 'line-through'},
  orderBtns: {flexDirection: 'row', gap: 2},
  orderBtn: {minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center'},
  addRow: {flexDirection: 'row', alignItems: 'center', padding: spacing.sm, borderTopWidth: StyleSheet.hairlineWidth, gap: spacing.sm},
  flex: {flex: 1},
});
