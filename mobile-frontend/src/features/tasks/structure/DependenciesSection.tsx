/**
 * Task dependencies section (predecessor/successor directed graph).
 * GET /tasks/{taskId}/dependencies
 * DELETE /task-dependencies/{dependencyId}
 */

import React, {useCallback} from 'react';
import {Alert, Pressable, StyleSheet, Text, View} from 'react-native';

import type {ConfirmedScope} from '../../workspaces/types';
import {useTheme, spacing, radius} from '../../../design/theme';
import {fontFamilies} from '../../../design/typography';
import {useScopedQuery, invalidateScoped} from '../../../api/scoped';
import {fetchDependencies, removeDependency} from '../api/tasks';
import {useCapability} from '../../../access/usePermission';
import type {Dependencies} from '../api/schemas';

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
                <Text style={[styles.taskKey, {fontFamily: fontFamilies.mono, color: tokens.textMuted}]}>{dep.predecessor.taskKey}</Text>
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
                <Text style={[styles.taskKey, {fontFamily: fontFamilies.mono, color: tokens.textMuted}]}>{dep.successor.taskKey}</Text>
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
});
