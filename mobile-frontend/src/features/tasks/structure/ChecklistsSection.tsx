/**
 * Checklists section on the task detail screen.
 * GET /tasks/{taskId}/checklists
 * PATCH /checklists/{checklistId}/items/{itemId} to toggle
 * POST /checklists/{checklistId}/items to add items
 * POST /tasks/{taskId}/checklists to create a new checklist
 */

import React, {useCallback, useState} from 'react';
import {Alert, Pressable, StyleSheet, Text, TextInput, View} from 'react-native';

import type {ConfirmedScope} from '../../workspaces/types';
import {useTheme, spacing, radius} from '../../../design/theme';
import {fontFamilies} from '../../../design/typography';
import {useScopedQuery, invalidateScoped} from '../../../api/scoped';
import {fetchChecklists, toggleChecklistItem, addChecklistItem} from '../api/tasks';
import {useCapability} from '../../../access/usePermission';
import type {Checklist} from '../api/schemas';

interface Props {
  scope: ConfirmedScope;
  taskId: string;
}

export function ChecklistsSection({scope, taskId}: Props): React.JSX.Element {
  const tokens = useTheme();
  const canToggle = useCapability('checklist.toggle');
  const canEdit = useCapability('checklist.edit');
  const [addingTo, setAddingTo] = useState<string | null>(null);
  const [newItem, setNewItem] = useState('');
  const [acting, setActing] = useState<string | null>(null);

  const query = useScopedQuery<Checklist[]>({
    scope,
    key: ['task-checklists', taskId],
    enabled: true,
    load: useCallback((signal: AbortSignal) => fetchChecklists(scope, taskId, signal), [scope, taskId]),
  });

  const checklists: Checklist[] = query.data ?? [];

  const handleToggle = useCallback(
    async (checklistId: string, itemId: string, current: boolean) => {
      if (canToggle !== 'allowed') {
        return;
      }
      setActing(itemId);
      try {
        const {result, stillCurrent} = await toggleChecklistItem(scope, checklistId, itemId, !current);
        if (stillCurrent) {
          if (result.ok) {
            invalidateScoped(['task-checklists', taskId], scope);
            query.refresh();
          } else {
            Alert.alert('Could not update item', result.problem.detail ?? 'Something went wrong.');
          }
        }
      } finally {
        setActing(null);
      }
    },
    [scope, taskId, canToggle, query],
  );

  const handleAddItem = useCallback(
    async (checklistId: string) => {
      if (newItem.trim().length === 0) {
        return;
      }
      setActing(`add-${checklistId}`);
      try {
        const {result, stillCurrent} = await addChecklistItem(scope, checklistId, newItem.trim());
        if (stillCurrent) {
          if (result.ok) {
            invalidateScoped(['task-checklists', taskId], scope);
            query.refresh();
            setNewItem('');
            setAddingTo(null);
          } else {
            Alert.alert('Could not add item', result.problem.detail ?? 'Something went wrong.');
          }
        }
      } finally {
        setActing(null);
      }
    },
    [scope, taskId, newItem, query],
  );

  if (checklists.length === 0) {
    return <></>;
  }

  return (
    <View style={{gap: spacing.sm}}>
      {checklists.map(checklist => {
        const doneCount = checklist.items.filter(i => i.isCompleted).length;
        const totalCount = checklist.items.length;
        return (
          <View key={checklist.id} style={[styles.card, {backgroundColor: tokens.surface, borderColor: tokens.hairline}]}>
            <View style={styles.headerRow}>
              <Text style={[styles.sectionTitle, {fontFamily: fontFamilies.sansSemiBold, color: tokens.textPrimary}]}>
                {checklist.title}
              </Text>
              <Text style={[styles.progress, {fontFamily: fontFamilies.mono, color: tokens.textMuted}]}>
                {doneCount}/{totalCount}
              </Text>
            </View>

            {checklist.items.map(item => (
              <Pressable
                key={item.id}
                onPress={() => void handleToggle(checklist.id, item.id, item.isCompleted)}
                disabled={acting === item.id || canToggle !== 'allowed'}
                style={[styles.itemRow, {borderTopColor: tokens.hairline}]}
              >
                <View
                  style={[
                    styles.checkbox,
                    {
                      borderColor: item.isCompleted ? tokens.semanticSuccess : tokens.borderDefault,
                      backgroundColor: item.isCompleted ? tokens.semanticSuccess : 'transparent',
                    },
                  ]}
                />
                <Text
                  style={[
                    styles.itemTitle,
                    {
                      fontFamily: fontFamilies.sansRegular,
                      color: item.isCompleted ? tokens.textMuted : tokens.textPrimary,
                      textDecorationLine: item.isCompleted ? 'line-through' : 'none',
                    },
                  ]}
                >
                  {item.title}
                </Text>
                {item.isRequired === true && (
                  <Text style={[styles.required, {fontFamily: fontFamilies.sansRegular, color: tokens.semanticDanger}]}>*</Text>
                )}
              </Pressable>
            ))}

            {canEdit === 'allowed' && (
              addingTo === checklist.id ? (
                <View style={[styles.addRow, {borderTopColor: tokens.hairline}]}>
                  <TextInput
                    style={[styles.addInput, {fontFamily: fontFamilies.sansRegular, color: tokens.textPrimary, borderColor: tokens.borderFocus}]}
                    placeholder="New item"
                    placeholderTextColor={tokens.textDisabled}
                    value={newItem}
                    onChangeText={setNewItem}
                    autoFocus
                    returnKeyType="done"
                    onSubmitEditing={() => void handleAddItem(checklist.id)}
                  />
                  <Pressable
                    onPress={() => void handleAddItem(checklist.id)}
                    disabled={acting === `add-${checklist.id}`}
                    style={[styles.saveBtn, {backgroundColor: tokens.brandPrimary}]}
                  >
                    <Text style={[styles.saveBtnText, {fontFamily: fontFamilies.sansMedium, color: tokens.textOnBrand}]}>Add</Text>
                  </Pressable>
                </View>
              ) : (
                <Pressable
                  onPress={() => { setAddingTo(checklist.id); setNewItem(''); }}
                  style={[styles.addTrigger, {borderTopColor: tokens.hairline}]}
                >
                  <Text style={[styles.addText, {fontFamily: fontFamilies.sansRegular, color: tokens.brandPrimary}]}>+ Add item</Text>
                </Pressable>
              )
            )}
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {borderRadius: radius.md, borderWidth: 0.5, overflow: 'hidden'},
  headerRow: {flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', padding: spacing.base},
  sectionTitle: {fontSize: 14, flex: 1},
  progress: {fontSize: 12},
  itemRow: {flexDirection: 'row', alignItems: 'center', paddingHorizontal: spacing.base, paddingVertical: spacing.sm, borderTopWidth: 0.5, gap: spacing.sm},
  checkbox: {width: 18, height: 18, borderRadius: 4, borderWidth: 1.5},
  itemTitle: {flex: 1, fontSize: 13},
  required: {fontSize: 14},
  addRow: {flexDirection: 'row', alignItems: 'center', padding: spacing.sm, borderTopWidth: 0.5, gap: spacing.sm},
  addInput: {flex: 1, fontSize: 13, borderWidth: 1, borderRadius: radius.sm, paddingHorizontal: spacing.sm, paddingVertical: 6},
  saveBtn: {paddingHorizontal: spacing.sm, paddingVertical: 6, borderRadius: radius.sm},
  saveBtnText: {fontSize: 13},
  addTrigger: {padding: spacing.base, borderTopWidth: 0.5},
  addText: {fontSize: 13},
});
