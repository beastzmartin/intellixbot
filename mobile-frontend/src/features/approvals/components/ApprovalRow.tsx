import React from 'react';
import {Pressable, StyleSheet, View} from 'react-native';

import {Text} from '../../../design/components/Text';
import {hairlineWidth, spacing, useTheme} from '../../../design/theme';
import {Avatar} from '../../account/Avatar';
import {deadlineText, relativeTime, requestTitle, stageLine, statusMeta, typeLabel, type Tone} from '../logic';
import type {ApprovalInboxItem} from '../types';

export const TONE_TEXT: Record<Tone, 'brand' | 'success' | 'warning' | 'danger' | 'secondary'> = {info: 'brand', success: 'success', warning: 'warning', danger: 'danger', neutral: 'secondary'};

export const ApprovalRow = React.memo(function ApprovalRow({item, onPress}: {item: ApprovalInboxItem; onPress: (item: ApprovalInboxItem) => void}): React.JSX.Element {
  const tokens = useTheme();
  const status = statusMeta(item.displayStatus);
  const deadline = deadlineText(item.dueAt, item.status);
  const stage = stageLine(item);
  const title = requestTitle(item);
  const who = item.requester.displayName ?? 'Member';
  const meta = [item.task?.taskKey, typeLabel(item), who, relativeTime(item.requestedAt)].filter(Boolean).join(' · ');
  return (
    <Pressable
      onPress={() => onPress(item)}
      accessibilityRole="button"
      accessibilityLabel={[title, status.label, meta, deadline?.text, stage].filter(Boolean).join(', ')}
      style={({pressed}) => [styles.row, {borderBottomColor: tokens.hairline, backgroundColor: pressed ? tokens.surfaceElevated : tokens.surface}]}
    >
      <Avatar name={who} url={item.requester.avatarUrl} size={32} />
      <View style={styles.body}>
        <View style={styles.line}>
          <Text variant="bodyMd" numberOfLines={2} style={styles.flex}>
            {title}
          </Text>
          <Text variant="labelSm" color={TONE_TEXT[status.tone]}>
            {status.label}
          </Text>
        </View>
        <Text variant="bodySm" color="secondary" numberOfLines={1}>
          {meta}
        </Text>
        {(stage != null || deadline != null) && (
          <View style={styles.line}>
            <Text variant="bodySm" color={item.canDecide ? 'brand' : 'secondary'} numberOfLines={1} style={styles.flex}>
              {stage ?? ''}
            </Text>
            {deadline != null && (
              <Text variant="bodySm" color={deadline.late ? 'danger' : 'secondary'}>
                {deadline.text}
              </Text>
            )}
          </View>
        )}
      </View>
    </Pressable>
  );
});

const styles = StyleSheet.create({
  row: {flexDirection: 'row', gap: spacing.md, paddingHorizontal: spacing.base, paddingVertical: spacing.md, borderBottomWidth: hairlineWidth},
  body: {flex: 1, gap: 3},
  line: {flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm},
  flex: {flex: 1},
});
