/**
 * Shared Graphite 2.0 record card shell for Projects, Approvals, and Ideas.
 *
 * Enforces unified outer insets, surface/hairline contrast, press/focus states,
 * and an isolated sibling trailing/footer action region so tapping overflow or
 * secondary controls never triggers the card's primary open action.
 */

import React from 'react';
import {Pressable, StyleSheet, View} from 'react-native';

import {IconButton} from '../design/components/IconButton';
import {Text} from '../design/components/Text';
import {hairlineWidth, radius, spacing, useTheme} from '../design/theme';

export interface RecordCardProps {
  /** Primary body content composed specifically for Project, Approval, or Idea. */
  children: React.ReactNode;
  onPress: () => void;
  accessibilityLabel: string;
  accessibilityHint?: string | undefined;
  /** Optional subtle left stripe color (e.g. unsent offline or overdue attention). */
  accentColor?: string | undefined;
  /** Optional overflow button placed at the shared trailing anchor (outside main Pressable). */
  onOverflow?: (() => void) | undefined;
  overflowLabel?: string | undefined;
  overflowDisabled?: boolean | undefined;
  /** Custom trailing control (placed outside main Pressable). Takes precedence if provided alongside overflow. */
  trailing?: React.ReactNode;
  /** Optional interactive footer rendered inside the card below main Pressable (never bubbles to onPress). */
  footer?: React.ReactNode;
}

export function RecordCard({
  children,
  onPress,
  accessibilityLabel,
  accessibilityHint,
  accentColor,
  onOverflow,
  overflowLabel = 'More actions',
  overflowDisabled = false,
  trailing,
  footer,
}: RecordCardProps): React.JSX.Element {
  const tokens = useTheme();
  const hasTrailing = trailing != null || onOverflow != null;

  return (
    <View
      style={[
        styles.card,
        {
          backgroundColor: tokens.surfaceSecondary,
          borderColor: tokens.hairline,
        },
      ]}
    >
      {accentColor != null && <View style={[styles.accentRail, {backgroundColor: accentColor}]} />}
      <View style={styles.mainColumn}>
        <View style={styles.topRow}>
          <Pressable
            onPress={onPress}
            accessibilityRole="button"
            accessibilityLabel={accessibilityLabel}
            accessibilityHint={accessibilityHint}
            style={({pressed}) => [
              styles.pressBody,
              hasTrailing && styles.pressBodyWithTrailing,
              {
                backgroundColor: pressed ? tokens.surfacePressed : 'transparent',
              },
            ]}
          >
            {children}
          </Pressable>
          {hasTrailing && (
            <View style={styles.trailing}>
              {trailing}
              {onOverflow != null && (
                <IconButton
                  icon="more"
                  label={overflowLabel}
                  color={tokens.textMuted}
                  disabled={overflowDisabled}
                  onPress={onOverflow}
                />
              )}
            </View>
          )}
        </View>
        {footer != null && (
          <View style={[styles.footer, {borderTopColor: tokens.hairline}]}>{footer}</View>
        )}
      </View>
    </View>
  );
}

/** Shared record card title text guaranteeing consistent scale, weight, and 2-line wrapping. */
export function RecordCardTitle({
  children,
  numberOfLines = 2,
}: {
  children: React.ReactNode;
  numberOfLines?: number | undefined;
}): React.JSX.Element {
  return (
    <Text variant="labelMd" numberOfLines={numberOfLines} style={styles.title}>
      {children}
    </Text>
  );
}

const styles = StyleSheet.create({
  card: {
    flexDirection: 'row',
    borderRadius: radius.lg,
    borderWidth: hairlineWidth,
    overflow: 'hidden',
  },
  accentRail: {
    width: 3,
  },
  mainColumn: {
    flex: 1,
    minWidth: 0,
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
  },
  pressBody: {
    flex: 1,
    minWidth: 0,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.md,
    gap: spacing.xs,
  },
  pressBodyWithTrailing: {
    paddingRight: spacing.xs,
  },
  trailing: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingTop: spacing.xs,
    paddingRight: spacing.xs,
  },
  footer: {
    borderTopWidth: hairlineWidth,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs,
  },
  title: {
    flex: 1,
    minWidth: 0,
  },
});
