/**
 * Task dependencies section (predecessor/successor directed graph).
 * GET /tasks/{taskId}/dependencies
 * DELETE /task-dependencies/{dependencyId}
 */

import React, {useCallback, useState} from 'react';
import {Pressable, StyleSheet, View} from 'react-native';

import {useCapability} from '../../../access/usePermission';
import {invalidateScoped, useScopedQuery} from '../../../api/scoped';
import {Text} from '../../../design/components/Text';
import {TextField} from '../../../design/components/TextField';
import {radius, spacing, useTheme} from '../../../design/theme';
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
  const [error, setError] = useState<string | null>(null);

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
      setError('Lag must be a whole number of minutes.');
      return;
    }
    setError(null);
    const {result, stillCurrent} = await updateDependency(scope, editing.id, {lagMinutes: lag});
    if (!stillCurrent) {
      return;
    }
    if (result.ok) {
      setEditing(null);
      invalidateScoped(['task-deps', taskId], scope);
      query.refresh();
    } else {
      setError(result.problem.detail ?? 'Could not update dependency.');
    }
  }, [editing, scope, taskId, query]);

  const deps = query.data;
  const predecessors = deps?.predecessors ?? [];
  const successors = deps?.successors ?? [];

  const handleRemove = useCallback(
    async (depId: string) => {
      setError(null);
      const {result, stillCurrent} = await removeDependency(scope, depId);
      if (stillCurrent) {
        if (result.ok) {
          invalidateScoped(['task-deps', taskId], scope);
          query.refresh();
        } else {
          setError(result.problem.detail ?? 'Could not remove dependency.');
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
      <Text variant="labelMd" style={styles.sectionTitle}>
        Dependencies
      </Text>

      {error != null && (
        <Text variant="bodySm" color="danger" style={styles.errorText} accessibilityLiveRegion="polite">
          {error}
        </Text>
      )}

      {predecessors.length > 0 && (
        <View>
          <Text variant="caption" color="muted" style={styles.groupLabel}>
            Waiting on ({predecessors.length})
          </Text>
          {predecessors.map(dep => (
            <View key={dep.id} style={[styles.row, {borderTopColor: tokens.hairline}]}>
              <Text variant="bodySm" style={styles.peerTitle} numberOfLines={1}>
                {dep.predecessor?.title ?? dep.predecessorTaskId}
              </Text>
              {dep.predecessor?.taskKey != null && (
                <Text variant="codeRegular" color="muted">
                  {dep.predecessor.taskKey}
                </Text>
              )}
              {canManage === 'allowed' && editing?.id !== dep.id && (
                <Pressable
                  onPress={() => setEditing({id: dep.id, text: String(dep.lagMinutes ?? 0)})}
                  accessibilityRole="button"
                  accessibilityLabel={`Edit lag, currently ${dep.lagMinutes ?? 0} minutes`}
                  style={styles.action}
                >
                  <Text variant="caption" color="brand">
                    {`Lag ${dep.lagMinutes ?? 0}m`}
                  </Text>
                </Pressable>
              )}
              {canManage === 'allowed' && editing?.id === dep.id && (
                <>
                  <View style={styles.lagInput}>
                    <TextField
                      value={editing.text}
                      onChangeText={t => setEditing({id: dep.id, text: t.replace(/[^0-9]/g, '').slice(0, 6)})}
                      keyboardType="number-pad"
                      accessibilityLabel="Lag in minutes"
                    />
                  </View>
                  <Pressable onPress={() => void saveLag()} accessibilityRole="button" accessibilityLabel="Save lag" style={styles.action}>
                    <Text variant="caption" color="brand">
                      Save
                    </Text>
                  </Pressable>
                </>
              )}
              {canManage === 'allowed' && (
                <Pressable onPress={() => void handleRemove(dep.id)} accessibilityRole="button" accessibilityLabel="Remove dependency" style={styles.action}>
                  <Text variant="caption" color="danger">
                    Remove
                  </Text>
                </Pressable>
              )}
            </View>
          ))}
        </View>
      )}

      {successors.length > 0 && (
        <View style={predecessors.length > 0 ? styles.groupGap : undefined}>
          <Text variant="caption" color="muted" style={styles.groupLabel}>
            Blocking ({successors.length})
          </Text>
          {successors.map(dep => (
            <View key={dep.id} style={[styles.row, {borderTopColor: tokens.hairline}]}>
              <Text variant="bodySm" style={styles.peerTitle} numberOfLines={1}>
                {dep.successor?.title ?? dep.successorTaskId}
              </Text>
              {dep.successor?.taskKey != null && (
                <Text variant="codeRegular" color="muted">
                  {dep.successor.taskKey}
                </Text>
              )}
              {canManage === 'allowed' && (
                <Pressable onPress={() => void handleRemove(dep.id)} accessibilityRole="button" accessibilityLabel="Remove dependency" style={styles.action}>
                  <Text variant="caption" color="danger">
                    Remove
                  </Text>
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
  card: {borderRadius: radius.md, borderWidth: StyleSheet.hairlineWidth, overflow: 'hidden', padding: spacing.base},
  sectionTitle: {marginBottom: spacing.xs},
  errorText: {marginBottom: spacing.xs},
  groupLabel: {marginBottom: 4},
  groupGap: {marginTop: spacing.sm},
  row: {flexDirection: 'row', alignItems: 'center', paddingVertical: spacing.xs, borderTopWidth: StyleSheet.hairlineWidth, gap: spacing.sm},
  peerTitle: {flex: 1},
  action: {minHeight: 44, minWidth: 44, alignItems: 'center', justifyContent: 'center'},
  lagInput: {width: 80},
});
