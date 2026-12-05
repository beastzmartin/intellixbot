import React from 'react';
import {Pressable, StyleSheet, View} from 'react-native';

import {floatingShadow, radius, sizes, spacing, useTheme} from '../theme';

import {Text} from './Text';

/**
 * One-line result of an action ("Task completed · Undo"), floating above the
 * content. Announced politely; the caller decides when it goes away.
 */
export function Toast({message, actionLabel, onAction}: {message: string; actionLabel?: string | undefined; onAction?: (() => void) | undefined}): React.JSX.Element {
  const tokens = useTheme();
  return (
    <View style={[styles.toast, floatingShadow(tokens), {backgroundColor: tokens.textPrimary}]} accessibilityLiveRegion="polite" accessibilityRole="alert">
      <Text variant="bodySm" color="inverse" style={styles.flex} numberOfLines={3}>
        {message}
      </Text>
      {actionLabel != null && onAction != null && (
        <Pressable onPress={onAction} accessibilityRole="button" accessibilityLabel={actionLabel} style={({pressed}) => [styles.action, {opacity: pressed ? 0.7 : 1}]}>
          <Text variant="labelMd" color="inverse">
            {actionLabel}
          </Text>
        </Pressable>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  flex: {flex: 1},
  toast: {
    position: 'absolute',
    left: spacing.base,
    right: spacing.base,
    bottom: spacing.base,
    borderRadius: radius.lg,
    flexDirection: 'row',
    alignItems: 'center',
    paddingLeft: spacing.base,
    paddingRight: spacing.xs,
    minHeight: 48,
    maxWidth: 560,
    alignSelf: 'center',
  },
  action: {minWidth: 56, minHeight: sizes.touch, alignItems: 'center', justifyContent: 'center', paddingHorizontal: spacing.sm},
});
