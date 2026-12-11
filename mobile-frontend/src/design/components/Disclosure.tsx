import React from 'react';
import {LayoutAnimation, Platform, Pressable, StyleSheet, UIManager, View, type StyleProp, type ViewStyle} from 'react-native';

import {hairlineWidth, radius, sizes, spacing, useTheme} from '../theme';
import {useReducedMotion} from '../useReducedMotion';

import {CountBadge} from './Badge';
import {Icon, type IconName} from './Icon';
import {Text} from './Text';

if (Platform.OS === 'android' && typeof UIManager.setLayoutAnimationEnabledExperimental === 'function') {
  UIManager.setLayoutAnimationEnabledExperimental(true);
}

/**
 * Progressive-disclosure accordion control for secondary, optional, technical,
 * or administrative settings. Supports either acting as a standalone header
 * button or wrapping collapsible `children`.
 */
export function MoreOptionsToggle({
  label = 'More options',
  summary,
  badgeCount = 0,
  expanded,
  onToggle,
  icon = 'sliders',
  style,
  children,
}: {
  label?: string;
  summary?: string | null | undefined;
  badgeCount?: number | undefined;
  expanded: boolean;
  onToggle: () => void;
  icon?: IconName | undefined;
  style?: StyleProp<ViewStyle>;
  children?: React.ReactNode;
}): React.JSX.Element {
  const tokens = useTheme();
  const reduced = useReducedMotion();

  const handlePress = (): void => {
    if (!reduced && Platform.OS !== 'web') {
      LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
    }
    onToggle();
  };

  return (
    <View style={[styles.wrap, style]}>
      <Pressable
        onPress={handlePress}
        accessibilityRole="button"
        accessibilityState={{expanded}}
        accessibilityLabel={summary != null && summary !== '' ? `${label}, ${summary}` : label}
        style={({pressed}) => [
          styles.trigger,
          {
            backgroundColor: pressed ? tokens.surfacePressed : expanded ? tokens.surfaceElevated : tokens.surfaceSecondary,
            borderColor: expanded ? tokens.borderDefault : 'transparent',
          },
        ]}
      >
        <Icon name={icon} color={expanded ? tokens.brandPrimary : tokens.textSecondary} size={sizes.icon.sm} />
        <View style={styles.textCol}>
          <Text variant="labelMd" color={expanded ? 'brand' : 'primary'} numberOfLines={1}>
            {label}
          </Text>
          {summary != null && summary !== '' && !expanded && (
            <Text variant="caption" color="muted" numberOfLines={1}>
              {summary}
            </Text>
          )}
        </View>
        {badgeCount > 0 && <CountBadge count={badgeCount} tone="neutral" />}
        <Icon name={expanded ? 'chevron-up' : 'chevron-down'} color={tokens.textMuted} size={sizes.icon.sm} />
      </Pressable>
      {expanded && children != null && <View style={styles.body}>{children}</View>}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {gap: spacing.sm},
  trigger: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: sizes.touch,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: radius.md,
    borderWidth: hairlineWidth,
    gap: spacing.sm,
  },
  textCol: {flex: 1, gap: 2},
  body: {gap: spacing.md},
});
