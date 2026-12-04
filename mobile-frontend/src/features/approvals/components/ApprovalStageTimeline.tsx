/** Levels exactly as the server lists them, with who reviews each and what they did. No routing logic here. */

import React from 'react';
import {StyleSheet, View} from 'react-native';

import {Text} from '../../../design/components/Text';
import {spacing, useTheme} from '../../../design/theme';
import {Avatar} from '../../account/Avatar';
import {levelState, stamp, statusMeta} from '../logic';
import type {ApprovalLevelDetail} from '../types';

import {TONE_TEXT} from './ApprovalRow';

const MODE: Record<string, string> = {
  SINGLE: 'One designated approver',
  EVERYONE: 'Everyone must approve',
  FIRST_RESPONSE: 'First response decides',
  ANY_ONE: 'Any one approval is enough',
  MIN_COUNT: 'Minimum number of approvals',
  MAJORITY: 'Majority must approve',
};

const SEAT: Record<string, string> = {PENDING: 'Waiting', APPROVED: 'Approved', REJECTED: 'Rejected', CHANGES_REQUESTED: 'Asked for changes', DELEGATED: 'Delegated', REASSIGNED: 'Reassigned', SKIPPED: 'Not needed'};

export function ApprovalStageTimeline({levels, requestStatus}: {levels: ReadonlyArray<ApprovalLevelDetail>; requestStatus: string}): React.JSX.Element {
  const tokens = useTheme();
  return (
    <View>
      {levels.map((level, i) => {
        const state = levelState(level, requestStatus);
        const color = {done: state.tone === 'danger' ? tokens.semanticDanger : state.tone === 'success' ? tokens.semanticSuccess : tokens.textMuted, current: tokens.brandPrimary, upcoming: tokens.borderDefault}[state.phase];
        return (
          <View key={level.nodeId} style={styles.row} accessibilityLabel={`Level ${level.levelNumber}, ${level.name}, ${state.label}`}>
            <View style={styles.rail}>
              <View style={[styles.dot, {borderColor: color, backgroundColor: state.phase === 'done' ? color : 'transparent'}]} />
              {i < levels.length - 1 && <View style={[styles.line, {backgroundColor: tokens.hairline}]} />}
            </View>
            <View style={styles.body}>
              <View style={styles.head}>
                <Text variant="labelMd" color={state.phase === 'upcoming' ? 'secondary' : 'primary'} style={styles.flex}>
                  {level.name}
                </Text>
                <Text variant="labelSm" color={TONE_TEXT[state.tone]}>
                  {state.label}
                </Text>
              </View>
              <Text variant="bodySm" color="secondary">
                {[
                  MODE[level.mode],
                  level.carriedOver ? 'Carried over from an earlier attempt' : null,
                  level.completedAt != null ? stamp(level.completedAt) : level.dueAt != null && state.phase === 'current' ? `Due ${stamp(level.dueAt)}` : null,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </Text>
              {level.blockedReason != null && (
                <Text variant="bodySm" color="danger">
                  {level.blockedReason}
                </Text>
              )}
              {level.approvers.map(a => (
                <View key={a.id} style={styles.seat}>
                  <Avatar name={a.user.displayName} url={a.user.avatarUrl} size={24} />
                  <Text variant="bodySm" style={styles.flex} numberOfLines={2}>
                    {a.user.displayName ?? 'Member'}
                    {a.originalName != null ? ` (for ${a.originalName})` : ''}
                  </Text>
                  <Text variant="bodySm" color="secondary">
                    {SEAT[a.status] ?? statusMeta(a.status).label}
                  </Text>
                </View>
              ))}
              {level.approvers.length === 0 && level.expected.length > 0 && (
                <Text variant="bodySm" color="secondary">
                  Reviewers: {level.expected.join(', ')}
                </Text>
              )}
            </View>
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  flex: {flex: 1},
  row: {flexDirection: 'row', gap: spacing.md},
  rail: {width: 12, alignItems: 'center'},
  dot: {width: 11, height: 11, borderRadius: 6, borderWidth: 1.5, marginTop: 4},
  line: {flex: 1, width: 1, marginVertical: 2},
  body: {flex: 1, gap: 3, paddingBottom: spacing.md},
  head: {flexDirection: 'row', gap: spacing.sm},
  seat: {flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: 28},
});
