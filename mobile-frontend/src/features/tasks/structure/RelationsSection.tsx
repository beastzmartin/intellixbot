/**
 * Task relationships section.
 * GET /tasks/{taskId}/relationships
 * DELETE /task-relationships/{relationshipId}
 */

import React, {useCallback, useState} from 'react';
import {Pressable, StyleSheet, View} from 'react-native';

import {useCapability} from '../../../access/usePermission';
import {invalidateScoped, useScopedQuery} from '../../../api/scoped';
import {Text} from '../../../design/components/Text';
import {radius, spacing, useTheme} from '../../../design/theme';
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
  const [error, setError] = useState<string | null>(null);

  const query = useScopedQuery<Relationship[]>({
    scope,
    key: ['task-relations', taskId],
    enabled: true,
    load: useCallback((signal: AbortSignal) => fetchRelationships(scope, taskId, signal), [scope, taskId]),
  });

  const relations: Relationship[] = query.data ?? [];

  const handleRemove = useCallback(
    async (relationshipId: string) => {
      setError(null);
      const {result, stillCurrent} = await removeRelationship(scope, relationshipId);
      if (stillCurrent) {
        if (result.ok) {
          invalidateScoped(['task-relations', taskId], scope);
          query.refresh();
        } else {
          setError(result.problem.detail ?? 'Could not remove relation.');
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
      <Text variant="labelMd" style={styles.sectionTitle}>
        Relations ({relations.length})
      </Text>
      {error != null && (
        <Text variant="bodySm" color="danger" style={styles.errorText} accessibilityLiveRegion="polite">
          {error}
        </Text>
      )}
      {relations.map(rel => {
        const peer = rel.sourceTaskId === taskId ? rel.targetTask : rel.sourceTask;
        const label = REL_LABEL[rel.relationshipType] ?? rel.relationshipType;
        return (
          <View key={rel.id} style={[styles.row, {borderTopColor: tokens.hairline}]}>
            <Text variant="caption" color="muted" style={styles.relType}>
              {label}
            </Text>
            <Text variant="bodySm" style={styles.peerTitle} numberOfLines={1}>
              {peer?.title ?? 'Unknown task'}
            </Text>
            {peer?.taskKey != null && (
              <Text variant="codeRegular" color="muted">
                {peer.taskKey}
              </Text>
            )}
            {canManage === 'allowed' && (
              <Pressable onPress={() => void handleRemove(rel.id)} accessibilityRole="button" accessibilityLabel="Remove relation" style={styles.removeBtn}>
                <Text variant="caption" color="danger">
                  Remove
                </Text>
              </Pressable>
            )}
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {borderRadius: radius.md, borderWidth: StyleSheet.hairlineWidth, overflow: 'hidden', padding: spacing.base},
  sectionTitle: {marginBottom: spacing.xs},
  errorText: {marginBottom: spacing.xs},
  row: {flexDirection: 'row', alignItems: 'center', paddingVertical: spacing.xs, borderTopWidth: StyleSheet.hairlineWidth, gap: spacing.sm},
  relType: {minWidth: 72},
  peerTitle: {flex: 1},
  removeBtn: {paddingHorizontal: spacing.xs, minHeight: 36, justifyContent: 'center'},
});
