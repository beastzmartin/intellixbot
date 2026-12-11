import React from 'react';
import {StyleSheet, View} from 'react-native';

import {RecordCard, RecordCardTitle} from '../../../components/RecordCard';
import {Icon} from '../../../design/components/Icon';
import {StatusTag} from '../../../design/components/StatusTag';
import {Text} from '../../../design/components/Text';
import {radius, spacing, useTheme} from '../../../design/theme';
import type {OutboxMutation} from '../../../infrastructure/offline';
import {Avatar} from '../../account/Avatar';
import {deadlineText, humanize, relativeTime, requestTitle, stageLine, statusMeta, typeLabel, type Tone} from '../logic';
import type {ApprovalInboxItem} from '../types';

export const TONE_TEXT: Record<Tone, 'brand' | 'success' | 'warning' | 'danger' | 'secondary'> = {
  info: 'brand',
  success: 'success',
  warning: 'warning',
  danger: 'danger',
  neutral: 'secondary',
};

function offlineDecisionLabel(mutation: OutboxMutation | undefined): string | null {
  if (mutation == null) {
    return null;
  }
  const decision = typeof (mutation.payload as {decision?: unknown})?.decision === 'string'
    ? humanize((mutation.payload as {decision: string}).decision)
    : 'Decision';
  return `Unsent offline: ${decision} (not confirmed)`;
}

export const ApprovalRow = React.memo(function ApprovalRow({
  item,
  activeView,
  isDelegated = false,
  pendingOffline,
  onPress,
  onOverflow,
}: {
  item: ApprovalInboxItem;
  activeView?: string | undefined;
  isDelegated?: boolean | undefined;
  pendingOffline?: OutboxMutation | undefined;
  onPress: (item: ApprovalInboxItem) => void;
  onOverflow?: ((item: ApprovalInboxItem) => void) | undefined;
}): React.JSX.Element {
  const tokens = useTheme();
  const status = statusMeta(item.displayStatus);
  const deadline = deadlineText(item.dueAt, item.status);
  const stage = stageLine(item);
  const title = requestTitle(item);
  const who = item.requester.displayName ?? 'Member';
  const overdue = item.isOverdue === true || deadline?.late === true || item.displayStatus === 'OVERDUE';
  const escalated = item.escalatedAt != null || item.displayStatus === 'ESCALATED';
  const delegated = isDelegated || item.displayStatus === 'DELEGATED';
  const offlineLabel = offlineDecisionLabel(pendingOffline);
  const resolved = activeView === 'HISTORY' && item.resolvedAt != null ? `Resolved ${relativeTime(item.resolvedAt)}` : null;

  const requesterLine = [who, relativeTime(item.requestedAt), item.task?.taskKey, typeLabel(item)]
    .filter(Boolean)
    .join(' · ');

  const decisionContext =
    activeView === 'HISTORY'
      ? resolved ?? stage ?? status.label
      : activeView === 'SUBMITTED_BY_ME'
        ? stage ?? 'Submitted by you'
        : stage ?? (item.canDecide ? 'Waiting on your decision' : null);

  return (
    <RecordCard
      onPress={() => onPress(item)}
      onOverflow={onOverflow != null ? () => onOverflow(item) : undefined}
      overflowLabel={`Actions for ${title}`}
      accentColor={
        offlineLabel != null
          ? tokens.semanticWarning
          : overdue
            ? tokens.semanticDanger
            : item.canDecide
              ? tokens.brandPrimary
              : undefined
      }
      accessibilityLabel={[
        title,
        status.label,
        requesterLine,
        overdue ? deadline?.text ?? 'Overdue' : deadline?.text,
        escalated ? 'Escalated' : null,
        delegated ? 'Delegated' : null,
        offlineLabel,
        decisionContext,
      ]
        .filter(Boolean)
        .join(', ')}
    >
      <View style={styles.titleRow}>
        <RecordCardTitle>{title}</RecordCardTitle>
        <StatusTag label={status.label} semantic={status.tone} />
      </View>

      <View style={styles.requesterRow}>
        <Avatar name={who} url={item.requester.avatarUrl} size={22} />
        <Text variant="bodySm" color="secondary" numberOfLines={1} style={styles.flex}>
          {requesterLine}
        </Text>
      </View>

      {(overdue || escalated || delegated || deadline != null || decisionContext != null) && (
        <View style={styles.decisionRow}>
          {overdue && (
            <View style={[styles.stateChip, {backgroundColor: tokens.semanticDangerSurface}]}>
              <Icon name="alert" size={11} color={tokens.semanticDanger} />
              <Text variant="caption" color="danger">
                {deadline?.late ? deadline.text : 'Overdue'}
              </Text>
            </View>
          )}
          {escalated && item.displayStatus !== 'ESCALATED' && (
            <View style={[styles.stateChip, {backgroundColor: tokens.semanticWarningSurface}]}>
              <Icon name="chevron-up" size={11} color={tokens.semanticWarning} />
              <Text variant="caption" color="warning">
                Escalated
              </Text>
            </View>
          )}
          {delegated && item.displayStatus !== 'DELEGATED' && (
            <View style={[styles.stateChip, {backgroundColor: tokens.semanticInfoSurface}]}>
              <Icon name="users" size={11} color={tokens.brandPrimary} />
              <Text variant="caption" color="brand">
                Delegated
              </Text>
            </View>
          )}
          {!overdue && deadline != null && (
            <View style={styles.inlineMeta}>
              <Icon name="clock" size={11} color={tokens.textMuted} />
              <Text variant="caption" color="secondary">
                {deadline.text}
              </Text>
            </View>
          )}
          {decisionContext != null && (
            <Text
              variant="bodySm"
              color={activeView !== 'HISTORY' && item.canDecide ? 'brand' : 'secondary'}
              numberOfLines={1}
              style={styles.contextText}
            >
              {decisionContext}
            </Text>
          )}
        </View>
      )}

      {offlineLabel != null && (
        <View style={[styles.offlinePill, {backgroundColor: tokens.semanticWarningSurface}]}>
          <Icon name="clock" size={12} color={tokens.semanticWarning} />
          <Text variant="caption" color="warning" numberOfLines={1} style={styles.flex}>
            {offlineLabel}
          </Text>
        </View>
      )}
    </RecordCard>
  );
});

const styles = StyleSheet.create({
  titleRow: {flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm},
  requesterRow: {flexDirection: 'row', alignItems: 'center', gap: spacing.xs},
  decisionRow: {flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing.xs, paddingTop: 2},
  stateChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: spacing.xs,
    paddingVertical: 2,
    borderRadius: radius.sm,
  },
  inlineMeta: {flexDirection: 'row', alignItems: 'center', gap: 4},
  contextText: {flexShrink: 1},
  offlinePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    paddingHorizontal: spacing.sm,
    paddingVertical: 4,
    borderRadius: radius.sm,
    marginTop: 2,
  },
  flex: {flex: 1, minWidth: 0},
});
