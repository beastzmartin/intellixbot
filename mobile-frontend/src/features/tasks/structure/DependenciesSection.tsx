/**
 * Task dependencies section (predecessor/successor directed graph).
 * GET /tasks/{taskId}/dependencies
 * DELETE /task-dependencies/{dependencyId}
 */

import React, {useCallback, useState} from 'react';
import {Alert, Pressable, StyleSheet, Text, TextInput, View} from 'react-native';

import {useCapability} from '../../../access/usePermission';
import {useScopedQuery, invalidateScoped} from '../../../api/scoped';
import {useTheme, spacing, radius} from '../../../design/theme';
import {fontFamilies} from '../../../design/typography';
import type {ConfirmedScope} from '../../workspaces/types';
import {updateDependency} from '../api/collaboration';
import type {Dependencies} from '../api/schemas';
import {fetchDependencies, removeDependency} from '../api/tasks';

interface Props {
  scope: ConfirmedScope;
  taskId: string;
}

export function DependenciesSection({scope, taskId}: Props): React.JSX.Element {
  const tokens = useTheme();
  const canManage = useCapability('dependencies.manage');

  const query = useScopedQuery<Dependencies>({
    scope,
    key: ['task-deps', taskId],
    enabled: true,
    load: useCallback((signal: AbortSignal) => fetchDependencies(scope, taskId, signal), [scope, taskId]),
  });

  // PATCH /dependencies/{id} {lagMinutes} (repo unit 10): edit the wait between tasks.
  const [editing, setEditing] = useState<{id: string; text: string} | null>(null);
  const saveLag = useCallback(async () => {
    if (editing == null) {
      return;
    }
    const lag = Number(editing.text);
    if (!Number.isInteger(lag) || lag < 0) {
      Alert.alert('Lag must be a whole number of minutes.');
      return;
    }
    const {result, stillCurrent} = await updateDependency(scope, editing.id, {lagMinutes: lag});
    if (!stillCurrent) {
      return;
    }
    if (result.ok) {
      setEditing(null);
      invalidateScoped(['task-deps', taskId], scope);
      query.refresh();
    } else {
      Alert.alert('Could not update dependency', result.problem.detail ?? 'Something went wrong.');
    }
  }, [editing, scope, taskId, query]);

  const deps = query.data;
  const predecessors = deps?.predecessors ?? [];
  const successors = deps?.successors ?? [];

  const handleRemove = useCallback(
    async (depId: string) => {
      const {result, stillCurrent} = await removeDependency(scope, depId);
      if (stillCurrent) {
        if (result.ok) {
          invalidateScoped(['task-deps', taskId], scope);
          query.refresh();
        } else {
          Alert.alert('Could not remove dependency', result.problem.detail ?? 'Something went wrong.');
        }
      }
    },
    [scope, taskId, query],
  );

  if (predecessors.length === 0 && successors.length === 0) {
    return <></>;
  }

  return (
    <View style={[styles.card, {backgroundColor: tokens.surface, borderColor: tokens.hairline}]}>
      <Text style={[styles.sectionTitle, {fontFamily: fontFamilies.sansSemiBold, color: tokens.textPrimary}]}>
        Dependencies
      </Text>

      {predecessors.length > 0 && (
        <View>
          <Text style={[styles.groupLabel, {fontFamily: fontFamilies.sansRegular, color: tokens.textMuted}]}>
            Waiting on ({predecessors.length})
          </Text>
          {predecessors.map(dep => (
            <View key={dep.id} style={[styles.row, {borderTopColor: tokens.hairline}]}>
              <Text style={[styles.peerTitle, {fontFamily: fontFamilies.sansRegular, color: tokens.textPrimary}]} numberOfLines={1}>
                {dep.predecessor?.title ?? dep.predecessorTaskId}
              </Text>
              {dep.predecessor?.taskKey != null && (
                <Text style={[styles.taskKey, {fontFamily: fontFamilies.monoRegular, color: tokens.textMuted}]}>{dep.predecessor.taskKey}</Text>
              )}
              {canManage === 'allowed' && editing?.id !== dep.id && (
                <Pressable
                  onPress={() => setEditing({id: dep.id, text: String(dep.lagMinutes ?? 0)})}
                  accessibilityRole="button"
                  accessibilityLabel={`Edit lag, currently ${dep.lagMinutes ?? 0} minutes`}
                  style={styles.action}
                >
                  <Text style={[styles.removeText, {fontFamily: fontFamilies.sansRegular, color: tokens.brandPrimary}]}>
                    {`Lag ${dep.lagMinutes ?? 0}m`}
                  </Text>
                </Pressable>
              )}
              {canManage === 'allowed' && editing?.id === dep.id && (
                <>
                  <TextInput
                    value={editing.text}
                    onChangeText={t => setEditing({id: dep.id, text: t.replace(/[^0-9]/g, '').slice(0, 6)})}
                    keyboardType="number-pad"
                    accessibilityLabel="Lag in minutes"
                    style={[styles.lagInput, {borderColor: tokens.borderDefault, color: tokens.textPrimary}]}
                  />
                  <Pressable onPress={() => void saveLag()} accessibilityRole="button" accessibilityLabel="Save lag" style={styles.action}>
                    <Text style={[styles.removeText, {fontFamily: fontFamilies.sansMedium, color: tokens.brandPrimary}]}>Save</Text>
                  </Pressable>
                </>
              )}
              {canManage === 'allowed' && (
                <Pressable onPress={() => void handleRemove(dep.id)} accessibilityRole="button" accessibilityLabel="Remove dependency" style={styles.action}>
                  <Text style={[styles.removeText, {fontFamily: fontFamilies.sansRegular, color: tokens.semanticDanger}]}>Remove</Text>
                </Pressable>
              )}
            </View>
          ))}
        </View>
      )}

      {successors.length > 0 && (
        <View style={predecessors.length > 0 ? styles.groupGap : undefined}>
          <Text style={[styles.groupLabel, {fontFamily: fontFamilies.sansRegular, color: tokens.textMuted}]}>
            Blocking ({successors.length})
          </Text>
          {successors.map(dep => (
            <View key={dep.id} style={[styles.row, {borderTopColor: tokens.hairline}]}>
              <Text style={[styles.peerTitle, {fontFamily: fontFamilies.sansRegular, color: tokens.textPrimary}]} numberOfLines={1}>
                {dep.successor?.title ?? dep.successorTaskId}
              </Text>
              {dep.successor?.taskKey != null && (
                <Text style={[styles.taskKey, {fontFamily: fontFamilies.monoRegular, color: tokens.textMuted}]}>{dep.successor.taskKey}</Text>
              )}
              {canManage === 'allowed' && (
                <Pressable onPress={() => void handleRemove(dep.id)}>
                  <Text style={[styles.removeText, {fontFamily: fontFamilies.sansRegular, color: tokens.semanticDanger}]}>Remove</Text>
                </Pressable>
              )}
            </View>
          ))}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {borderRadius: radius.md, borderWidth: 0.5, overflow: 'hidden', padding: spacing.base},
  sectionTitle: {fontSize: 14, marginBottom: spacing.xs},
  groupLabel: {fontSize: 11, marginBottom: 4},
  groupGap: {marginTop: spacing.sm},
  row: {flexDirection: 'row', alignItems: 'center', paddingVertical: spacing.xs, borderTopWidth: 0.5, gap: spacing.sm},
  peerTitle: {flex: 1, fontSize: 13},
  taskKey: {fontSize: 10},
  removeText: {fontSize: 12},
  action: {minHeight: 44, minWidth: 44, alignItems: 'center', justifyContent: 'center'},
  lagInput: {width: 64, minHeight: 36, borderWidth: 1, borderRadius: 6, paddingHorizontal: 6, fontSize: 13},
});
