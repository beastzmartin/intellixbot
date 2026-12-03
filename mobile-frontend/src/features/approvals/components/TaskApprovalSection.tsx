/**
 * Compact Approval Status section embedded inside TaskDetailScreen.
 *
 * Fetches GET /tasks/:taskId/approval (if user has `approvals.read`) and provides
 * a direct navigation link to ApprovalDetail on ApprovalsTab.
 */

import React from 'react';
import {Pressable, StyleSheet, View} from 'react-native';

import {useCapability} from '../../../access/usePermission';
import {useScopedQuery} from '../../../api/scoped';
import {StatusTag} from '../../../design/components/StatusTag';
import {Text} from '../../../design/components/Text';
import {hairlineWidth, radius, spacing, useTheme} from '../../../design/theme';
import type {ConfirmedScope} from '../../workspaces/types';
import {fetchTaskApprovalSummary} from '../api/approvalsApi';

interface Props {
  scope: ConfirmedScope;
  taskId: string;
  onOpenApproval: (approvalId: string) => void;
}

export function TaskApprovalSection({
  scope,
  taskId,
  onOpenApproval,
}: Props): React.JSX.Element | null {
  const tokens = useTheme();
  const canRead = useCapability('approvals.read', scope);

  const query = useScopedQuery({
    scope,
    key: ['task-approval-summary', taskId],
    enabled: canRead === 'allowed',
    load: signal => fetchTaskApprovalSummary(scope, taskId, signal),
  });

  if (canRead !== 'allowed' || query.data == null || !query.data.enabled || query.data.request == null) {
    return null;
  }

  const req = query.data.request;
  const tone: 'success' | 'danger' | 'warning' | 'info' =
    req.status === 'APPROVED'
      ? 'success'
      : req.status === 'REJECTED' || req.status === 'OVERDUE'
        ? 'danger'
        : req.status === 'CHANGES_REQUESTED'
          ? 'warning'
          : 'info';

  return (
    <Pressable
      onPress={() => onOpenApproval(req.id)}
      style={[
        styles.card,
        {
          backgroundColor: tokens.surface,
          borderColor: tokens.hairline,
        },
      ]}
      accessibilityRole="button"
    >
      <View style={styles.row}>
        <Text variant="labelSm" color="secondary">
          Approval workflow
        </Text>
        <StatusTag label={req.displayStatus} semantic={tone} />
      </View>
      {req.ruleName != null && (
        <Text variant="bodySm" color="muted">
          {req.ruleName}
        </Text>
      )}
      <Text variant="labelSm" color="brand">
        Open approval decision ›
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: {
    padding: spacing.base,
    borderRadius: radius.md,
    borderWidth: hairlineWidth,
    gap: spacing.xs,
  },
  row: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: spacing.sm,
  },
});
