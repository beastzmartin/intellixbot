import React from 'react';
import {Pressable, StyleSheet, View} from 'react-native';

import {Avatar} from '../design/components/Avatar';
import {Icon, type IconName} from '../design/components/Icon';
import {Text} from '../design/components/Text';
import {radius, spacing, useTheme} from '../design/theme';

export type TimelineTone = 'default' | 'brand' | 'success' | 'warning' | 'danger';

export interface TimelineItem {
  readonly id: string;
  readonly title: string;
  readonly subtitle?: string | null | undefined;
  readonly timestamp?: string | null | undefined;
  readonly tone?: TimelineTone | undefined;
  readonly actorName?: string | null | undefined;
  readonly actorAvatarUrl?: string | null | undefined;
  readonly icon?: IconName | undefined;
  readonly meta?: string | null | undefined;
  readonly onPress?: (() => void) | undefined;
}

/**
 * Connected vertical event stream for activity feeds, attendance punches,
 * task history, and multi-stage approval audits (MOBILE_COMPONENT_STANDARDS §4).
 */
export function Timeline({items}: {items: ReadonlyArray<TimelineItem>}): React.JSX.Element {
  const tokens = useTheme();

  const dotColor = (tone: TimelineTone = 'default'): string => {
    switch (tone) {
      case 'brand':
        return tokens.brandPrimary;
      case 'success':
        return tokens.statusSuccess;
      case 'warning':
        return tokens.statusWarning;
      case 'danger':
        return tokens.statusDanger;
      default:
        return tokens.textTertiary;
    }
  };

  return (
    <View style={styles.list}>
      {items.map((item, idx) => {
        const isLast = idx === items.length - 1;
        const color = dotColor(item.tone);
        const content = (
          <View style={styles.row}>
            <View style={styles.rail}>
              {item.actorName != null ? (
                <Avatar name={item.actorName} url={item.actorAvatarUrl} size={24} />
              ) : item.icon != null ? (
                <View style={[styles.iconNode, {backgroundColor: tokens.surfaceTertiary}]}>
                  <Icon name={item.icon} color={color} size={13} />
                </View>
              ) : (
                <View style={[styles.dotNode, {backgroundColor: color}]} />
              )}
              {!isLast && <View style={[styles.connector, {backgroundColor: tokens.borderDefault}]} />}
            </View>
            <View style={[styles.body, !isLast && styles.bodySpaced]}>
              <View style={styles.headerRow}>
                <Text variant="bodyMd" color="primary" style={styles.flex} numberOfLines={2}>
                  {item.title}
                </Text>
                {item.timestamp != null && item.timestamp !== '' && (
                  <Text variant="caption" color="muted" style={styles.tabular}>
                    {item.timestamp}
                  </Text>
                )}
              </View>
              {item.subtitle != null && item.subtitle !== '' && (
                <Text variant="bodySm" color="secondary" numberOfLines={3}>
                  {item.subtitle}
                </Text>
              )}
              {item.meta != null && item.meta !== '' && (
                <Text variant="caption" color="tertiary" numberOfLines={1} style={styles.tabular}>
                  {item.meta}
                </Text>
              )}
            </View>
          </View>
        );

        if (item.onPress == null) {
          return <View key={item.id}>{content}</View>;
        }
        return (
          <Pressable
            key={item.id}
            onPress={item.onPress}
            accessibilityRole="button"
            style={({pressed}) => [styles.pressable, pressed ? {backgroundColor: tokens.surfacePressed} : null]}
          >
            {content}
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  list: {paddingVertical: spacing.xs},
  row: {flexDirection: 'row', alignItems: 'stretch', gap: spacing.md},
  pressable: {borderRadius: radius.md},
  rail: {width: 24, alignItems: 'center'},
  dotNode: {width: 10, height: 10, borderRadius: 5, marginTop: 5},
  iconNode: {width: 22, height: 22, borderRadius: 11, alignItems: 'center', justifyContent: 'center', marginTop: 1},
  connector: {width: 2, flex: 1, marginTop: spacing.xs, borderRadius: 1},
  body: {flex: 1, gap: 2},
  bodySpaced: {paddingBottom: spacing.base},
  headerRow: {flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: spacing.sm},
  flex: {flex: 1},
  tabular: {fontVariant: ['tabular-nums']},
});
