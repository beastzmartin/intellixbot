/**
 * Subtasks section on the task detail screen.
 * Reads from TaskDetailSchema.subtasks (included in GET /tasks/{id}).
 * Create: POST /tasks/{parentTaskId}/subtasks with idempotency key.
 */

import React, {useCallback, useState} from 'react';
import {Alert, Pressable, StyleSheet, Text, TextInput, View} from 'react-native';

import type {ConfirmedScope} from '../../workspaces/types';
import {useTheme, spacing, radius} from '../../../design/theme';
import {fontFamilies} from '../../../design/typography';
import {useScopedQuery, invalidateScoped} from '../../../api/scoped';
import {fetchTaskDetail, createSubtask} from '../api/tasks';
import {useCapability} from '../../../access/usePermission';
import type {Subtask} from '../api/schemas';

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
  const [adding, setAdding] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [creating, setCreating] = useState(false);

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
          Alert.alert('Could not create subtask', result.problem.detail ?? 'Something went wrong.');
        }
      }
    } finally {
      setCreating(false);
    }
  }, [scope, taskId, newTitle, taskQuery]);

  if (subtasks.length === 0 && canCreate !== 'allowed') {
    return <></>;
  }

  return (
    <View style={[styles.card, {backgroundColor: tokens.surface, borderColor: tokens.hairline}]}>
      <View style={styles.headerRow}>
        <Text style={[styles.sectionTitle, {fontFamily: fontFamilies.sansSemiBold, color: tokens.textPrimary}]}>
          Subtasks ({subtasks.length})
        </Text>
        {canCreate === 'allowed' && (
          <Pressable onPress={() => setAdding(a => !a)}>
            <Text style={[styles.addBtn, {fontFamily: fontFamilies.sansRegular, color: tokens.brandPrimary}]}>+ Add</Text>
          </Pressable>
        )}
      </View>

      {subtasks.map(sub => (
        <View key={sub.id} style={[styles.row, {borderTopColor: tokens.hairline}]}>
          <View style={[styles.checkbox, {borderColor: sub.completedAt != null ? tokens.semanticSuccess : tokens.borderDefault, backgroundColor: sub.completedAt != null ? tokens.semanticSuccessSurface : 'transparent'}]} />
          <Text
            style={[
              styles.subTitle,
              {
                fontFamily: fontFamilies.sansRegular,
                color: sub.completedAt != null ? tokens.textMuted : tokens.textPrimary,
                textDecorationLine: sub.completedAt != null ? 'line-through' : 'none',
              },
            ]}
            numberOfLines={2}
          >
            {sub.title}
          </Text>
          {sub.status != null && (
            <Text style={[styles.subStatus, {fontFamily: fontFamilies.sansRegular, color: tokens.textMuted}]}>{sub.status.name}</Text>
          )}
        </View>
      ))}

      {adding && (
        <View style={[styles.addRow, {borderTopColor: tokens.hairline}]}>
          <TextInput
            style={[styles.addInput, {fontFamily: fontFamilies.sansRegular, color: tokens.textPrimary, borderColor: tokens.borderFocus}]}
            placeholder="Subtask title"
            placeholderTextColor={tokens.textDisabled}
            value={newTitle}
            onChangeText={setNewTitle}
            autoFocus
            returnKeyType="done"
            onSubmitEditing={() => void handleAdd()}
            editable={!creating}
          />
          <Pressable onPress={() => void handleAdd()} disabled={creating} style={[styles.saveBtn, {backgroundColor: tokens.brandPrimary}]}>
            <Text style={[styles.saveBtnText, {fontFamily: fontFamilies.sansMedium, color: tokens.textOnBrand}]}>Add</Text>
          </Pressable>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {borderRadius: radius.md, borderWidth: 0.5, overflow: 'hidden'},
  headerRow: {flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', padding: spacing.base},
  sectionTitle: {fontSize: 14},
  addBtn: {fontSize: 13},
  row: {flexDirection: 'row', alignItems: 'center', paddingHorizontal: spacing.base, paddingVertical: spacing.sm, borderTopWidth: 0.5, gap: spacing.sm},
  checkbox: {width: 16, height: 16, borderRadius: 4, borderWidth: 1.5},
  subTitle: {flex: 1, fontSize: 13},
  subStatus: {fontSize: 11},
  addRow: {flexDirection: 'row', alignItems: 'center', padding: spacing.sm, borderTopWidth: 0.5, gap: spacing.sm},
  addInput: {flex: 1, fontSize: 13, borderWidth: 1, borderRadius: radius.sm, paddingHorizontal: spacing.sm, paddingVertical: 6},
  saveBtn: {paddingHorizontal: spacing.sm, paddingVertical: 6, borderRadius: radius.sm},
  saveBtnText: {fontSize: 13},
});
