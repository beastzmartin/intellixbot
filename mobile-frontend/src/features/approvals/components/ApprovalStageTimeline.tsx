/**
 * Native multi-stage workflow timeline for approvals.
 *
 * Renders actual server-returned levels and stages (supporting sequential,
 * parallel, conditional, blocked, carried-over, and external client stages)
 * without assuming a fixed sequential shape.
 */

import React from 'react';
import {StyleSheet, View} from 'react-native';

import {StatusTag, type StatusSemantic} from '../../../design/components/StatusTag';
import {Text} from '../../../design/components/Text';
import {hairlineWidth, radius, spacing, useTheme} from '../../../design/theme';
import {fontFamilies} from '../../../design/typography';
import type {ApprovalLevelDetail} from '../types';

function stageSemantic(status: string): StatusSemantic {
  switch (status) {
    case 'APPROVED':
    case 'DONE':
      return 'success';
    case 'ACTIVE':
    case 'IN_REVIEW':
      return 'info';
    case 'BLOCKED':
    case 'REJECTED':
      return 'danger';
    case 'CHANGES_REQUESTED':
    case 'OVERDUE':
      return 'warning';
    default:
      return 'neutral';
  }
}

function stageLabel(status: string): string {
  switch (status) {
    case 'ACTIVE':
      return 'Awaiting decision';
    case 'APPROVED':
      return 'Approved';
    case 'REJECTED':
      return 'Rejected';
    case 'CHANGES_REQUESTED':
      return 'Changes requested';
    case 'BLOCKED':
      return 'Blocked';
    case 'UPCOMING':
      return 'Pending';
    case 'CANCELLED':
      return 'Closed';
    default:
      return status.replace(/_/g, ' ').toLowerCase();
  }
}

function policyLabel(mode: string, minApprovals?: number | null): string {
  switch (mode) {
    case 'ALL_MUST_APPROVE':
      return 'All approvers';
    case 'MINIMUM_COUNT':
      return `Min ${minApprovals ?? 1} approval(s)`;
    default:
      return 'Any one approver';
  }
}

export function ApprovalStageTimeline({
  levels,
  requesterName,
  requestedAt,
}: {
  levels: ReadonlyArray<ApprovalLevelDetail>;
  requesterName: string | null | undefined;
  requestedAt: string;
}): React.JSX.Element {
  const tokens = useTheme();

  return (
    <View style={[styles.container, {backgroundColor: tokens.surface, borderColor: tokens.borderDefault}]}>
      <View style={styles.nodeRow}>
        <View style={styles.rail}>
          <View style={[styles.dot, {backgroundColor: tokens.semanticSuccess}]} />
          {levels.length > 0 && <View style={[styles.line, {backgroundColor: tokens.hairline}]} />}
        </View>
        <View style={styles.nodeBody}>
          <Text variant="labelMd">Request submitted</Text>
          <Text variant="bodySm" color="secondary">
            {requesterName ?? 'Team member'} · {new Date(requestedAt).toLocaleString()}
          </Text>
        </View>
      </View>

      {levels.map((level, idx) => {
        const isLast = idx === levels.length - 1;
        const semantic = stageSemantic(level.status);
        const dotColor =
          semantic === 'success'
            ? tokens.semanticSuccess
            : semantic === 'info'
              ? tokens.brandPrimary
              : semantic === 'danger'
                ? tokens.semanticDanger
                : semantic === 'warning'
                  ? tokens.semanticWarning
                  : tokens.textDisabled;

        return (
          <View key={level.stageId ?? level.nodeId} style={styles.nodeRow}>
            <View style={styles.rail}>
              <View style={[styles.dot, {backgroundColor: dotColor}]} />
              {!isLast && <View style={[styles.line, {backgroundColor: tokens.hairline}]} />}
            </View>
            <View style={styles.nodeBody}>
              <View style={styles.headerRow}>
                <Text variant="labelMd" style={styles.stageTitle}>
                  {level.levelNumber}. {level.name}
                </Text>
                <StatusTag label={stageLabel(level.status)} semantic={semantic} />
              </View>

              <Text variant="bodySm" color="secondary" style={styles.metaLine}>
                {policyLabel(level.mode, level.minApprovals)}
                {level.carriedOver ? ' · Carried from earlier submission' : ''}
                {level.dueAt != null ? ` · Due ${new Date(level.dueAt).toLocaleDateString()}` : ''}
              </Text>

              {level.blockedReason != null && level.blockedReason !== '' && (
                <Text variant="bodySm" color="danger">
                  {level.blockedReason}
                </Text>
              )}

              {level.approvers.length > 0 ? (
                <View style={styles.approverList}>
                  {level.approvers.map(seat => (
                    <Text key={seat.id} variant="bodySm" color="secondary">
                      • {seat.user.displayName ?? 'Reviewer'} ({seat.status.toLowerCase()}
                      {seat.isExternal ? ' · external client' : ''}
                      {seat.originalName != null ? ` · from ${seat.originalName}` : ''})
                    </Text>
                  ))}
                </View>
              ) : level.expected.length > 0 ? (
                <Text variant="bodySm" color="muted">
                  Assigned role: {level.expected.join(', ')}
                </Text>
              ) : null}
            </View>
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    borderWidth: hairlineWidth,
    borderRadius: radius.md,
    padding: spacing.base,
  },
  nodeRow: {
    flexDirection: 'row',
    alignItems: 'stretch',
    gap: spacing.md,
  },
  rail: {
    width: 16,
    alignItems: 'center',
  },
  dot: {
    width: 10,
    height: 10,
    borderRadius: 5,
    marginTop: 4,
  },
  line: {
    width: 1.5,
    flex: 1,
    marginVertical: 2,
  },
  nodeBody: {
    flex: 1,
    paddingBottom: spacing.md,
    gap: 4,
  },
  headerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: spacing.sm,
  },
  stageTitle: {
    flex: 1,
  },
  metaLine: {
    fontFamily: fontFamilies.sansRegular,
  },
  approverList: {
    gap: 2,
    marginTop: 2,
  },
});
