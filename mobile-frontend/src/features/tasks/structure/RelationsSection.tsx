/**
 * Task relationships section.
 * GET /tasks/{taskId}/relationships
 * DELETE /task-relationships/{relationshipId}
 */

import React, {useCallback} from 'react';
import {Alert, Pressable, StyleSheet, Text, View} from 'react-native';

import {useCapability} from '../../../access/usePermission';
import {useScopedQuery, invalidateScoped} from '../../../api/scoped';
import {useTheme, spacing, radius} from '../../../design/theme';
import {fontFamilies} from '../../../design/typography';
import type {ConfirmedScope} from '../../workspaces/types';
import type {Relationship} from '../api/schemas';
import {fetchRelationships, removeRelationship} from '../api/tasks';

const REL_LABEL: Record<string, string> = {
  BLOCKS: 'Blocks',
  BLOCKED_BY: 'Blocked by',
  RELATES_TO: 'Relates to',
  DUPLICATES: 'Duplicates',
  IS_DUPLICATED_BY: 'Duplicated by',
};

interface Props {
  scope: ConfirmedScope;
  taskId: string;
}

export function RelationsSection({scope, taskId}: Props): React.JSX.Element {
  const tokens = useTheme();
  const canManage = useCapability('relations.manage');

  const query = useScopedQuery<Relationship[]>({
    scope,
    key: ['task-relations', taskId],
    enabled: true,
    load: useCallback((signal: AbortSignal) => fetchRelationships(scope, taskId, signal), [scope, taskId]),
  });

  const relations: Relationship[] = query.data ?? [];

  const handleRemove = useCallback(
    async (relationshipId: string) => {
      const {result, stillCurrent} = await removeRelationship(scope, relationshipId);
      if (stillCurrent) {
        if (result.ok) {
          invalidateScoped(['task-relations', taskId], scope);
          query.refresh();
        } else {
          Alert.alert('Could not remove relation', result.problem.detail ?? 'Something went wrong.');
        }
      }
    },
    [scope, taskId, query],
  );

  if (relations.length === 0) {
    return <></>;
  }

  return (
    <View style={[styles.card, {backgroundColor: tokens.surface, borderColor: tokens.hairline}]}>
      <Text style={[styles.sectionTitle, {fontFamily: fontFamilies.sansSemiBold, color: tokens.textPrimary}]}>
        Relations ({relations.length})
      </Text>
      {relations.map(rel => {
        const peer = rel.sourceTaskId === taskId ? rel.targetTask : rel.sourceTask;
        const label = REL_LABEL[rel.relationshipType] ?? rel.relationshipType;
        return (
          <View key={rel.id} style={[styles.row, {borderTopColor: tokens.hairline}]}>
            <Text style={[styles.relType, {fontFamily: fontFamilies.sansRegular, color: tokens.textMuted}]}>{label}</Text>
            <Text style={[styles.peerTitle, {fontFamily: fontFamilies.sansRegular, color: tokens.textPrimary}]} numberOfLines={1}>
              {peer?.title ?? 'Unknown task'}
            </Text>
            {peer?.taskKey != null && (
              <Text style={[styles.taskKey, {fontFamily: fontFamilies.monoRegular, color: tokens.textMuted}]}>{peer.taskKey}</Text>
            )}
            {canManage === 'allowed' && (
              <Pressable onPress={() => void handleRemove(rel.id)} style={styles.removeBtn}>
                <Text style={[styles.removeText, {fontFamily: fontFamilies.sansRegular, color: tokens.semanticDanger}]}>Remove</Text>
              </Pressable>
            )}
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {borderRadius: radius.md, borderWidth: 0.5, overflow: 'hidden', padding: spacing.base},
  sectionTitle: {fontSize: 14, marginBottom: spacing.xs},
  row: {flexDirection: 'row', alignItems: 'center', paddingVertical: spacing.xs, borderTopWidth: 0.5, gap: spacing.sm},
  relType: {fontSize: 11, minWidth: 72},
  peerTitle: {flex: 1, fontSize: 13},
  taskKey: {fontSize: 10},
  removeBtn: {paddingHorizontal: spacing.xs},
  removeText: {fontSize: 12},
});
