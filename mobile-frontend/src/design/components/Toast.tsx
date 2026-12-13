import React, {useEffect, useId, useSyncExternalStore} from 'react';
import {Pressable, StyleSheet, View} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';

import {floatingShadow, radius, sizes, spacing, useTheme} from '../theme';

import {Text} from './Text';

const activeToasts = new Map<string, number>();
const listeners = new Set<() => void>();
let snapshotOffset = 0;

function recomputeOffset(): void {
  let max = 0;
  for (const h of activeToasts.values()) {
    if (h > max) {
      max = h;
    }
  }
  if (max !== snapshotOffset) {
    snapshotOffset = max;
    for (const fn of listeners) {
      fn();
    }
  }
}

export const toastOverlayStore = {
  register(id: string, clearance: number): void {
    activeToasts.set(id, clearance);
    recomputeOffset();
  },
  unregister(id: string): void {
    if (activeToasts.delete(id)) {
      recomputeOffset();
    }
  },
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  getOffset(): number {
    return snapshotOffset;
  },
};

/** Returns extra bottom clearance (pt) whenever any Toast is currently mounted. */
export function useToastClearance(): number {
  return useSyncExternalStore(toastOverlayStore.subscribe, toastOverlayStore.getOffset, toastOverlayStore.getOffset);
}

/**
 * One-line result of an action ("Task completed · Undo"), floating above the
 * content with safe-area bottom insets and automatic FAB clearance coordination.
 */
export function Toast({
  message,
  actionLabel,
  onAction,
  bottomOffset = 0,
}: {
  message: string;
  actionLabel?: string | undefined;
  onAction?: (() => void) | undefined;
  bottomOffset?: number | undefined;
}): React.JSX.Element {
  const tokens = useTheme();
  const insets = useSafeAreaInsets();
  const id = useId();
  const clearance = 56 + spacing.sm + bottomOffset;

  useEffect(() => {
    toastOverlayStore.register(id, clearance);
    return () => toastOverlayStore.unregister(id);
  }, [id, clearance]);

  return (
    <View
      style={[
        styles.toast,
        floatingShadow(tokens),
        {
          backgroundColor: tokens.surfaceInverse,
          bottom: insets.bottom + spacing.base + bottomOffset,
        },
      ]}
      accessibilityLiveRegion="polite"
      accessibilityRole="alert"
    >
      <Text variant="bodySm" color="inverse" style={styles.flex} numberOfLines={3}>
        {message}
      </Text>
      {actionLabel != null && onAction != null && (
        <Pressable
          onPress={onAction}
          accessibilityRole="button"
          accessibilityLabel={actionLabel}
          style={({pressed}) => [styles.action, {opacity: pressed ? 0.7 : 1}]}
        >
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
