/** The approval state of a task, as GET /tasks/{id}/approval reports it, linking to the review screen. */

import React, {useCallback} from 'react';
import {Pressable, StyleSheet, View} from 'react-native';

import {useCapability} from '../../../access/usePermission';
import {useScopedQuery} from '../../../api/scoped';
import {Text} from '../../../design/components/Text';
import {hairlineWidth, radius, spacing, useTheme} from '../../../design/theme';
import {useRealtimeEventSubscription} from '../../../infrastructure/realtime';
import type {ConfirmedScope} from '../../workspaces/types';
import {fetchTaskApprovalSummary} from '../api/approvalsApi';
import {useApprovalsChanged} from '../bus';
import {statusMeta} from '../logic';

import {TONE_TEXT} from './ApprovalRow';

const EVENTS = ['approval.'];

export function TaskApprovalSection({scope, taskId, onOpenApproval}: {scope: ConfirmedScope; taskId: string; onOpenApproval: (approvalId: string) => void}): React.JSX.Element | null {
  const tokens = useTheme();
  const canRead = useCapability('approvals.read', scope);
  const query = useScopedQuery({
    scope,
    key: ['task-approval-summary', taskId],
    enabled: canRead === 'allowed',
    load: useCallback(signal => fetchTaskApprovalSummary(scope, taskId, signal), [scope, taskId]),
  });
  useApprovalsChanged(query.refresh);
  useRealtimeEventSubscription(scope, EVENTS, query.refresh);

  const req = query.data?.request;
  if (canRead !== 'allowed' || query.data == null || !query.data.enabled || req == null) {
    return null;
  }
  const status = statusMeta(req.displayStatus ?? req.status);
  return (
    <Pressable
      onPress={() => onOpenApproval(req.id)}
      accessibilityRole="button"
      accessibilityLabel={`Approval: ${status.label}. Open request`}
      style={[styles.row, {backgroundColor: tokens.surface, borderColor: tokens.hairline}]}
    >
      <View style={styles.flex}>
        <Text variant="labelMd">Approval</Text>
        {req.ruleName != null && (
          <Text variant="bodySm" color="secondary">
            {req.ruleName}
          </Text>
        )}
      </View>
      <Text variant="labelSm" color={TONE_TEXT[status.tone]}>
        {status.label}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  flex: {flex: 1},
  row: {flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: 52, paddingHorizontal: spacing.base, paddingVertical: spacing.sm, borderRadius: radius.md, borderWidth: hairlineWidth},
});
