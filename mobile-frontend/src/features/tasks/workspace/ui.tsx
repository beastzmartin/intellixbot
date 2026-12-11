/**
 * @deprecated Prefer importing shared primitives directly from `src/design/components/*`.
 * Re-exports design primitives and task-specific CompletionCircle / Avatar / Skeleton.
 */

import React from 'react';
import {Pressable, StyleSheet, View} from 'react-native';

import {Avatar as SharedAvatar, AvatarStack as SharedAvatarStack, type AvatarSize} from '../../../design/components/Avatar';
import {Icon} from '../../../design/components/Icon';
import {SkeletonList} from '../../../design/components/Skeleton';
import {sizes, spacing, useTheme} from '../../../design/theme';

export {Icon, type IconName} from '../../../design/components/Icon';
export {IconButton} from '../../../design/components/IconButton';
export {Sheet, SheetRow} from '../../../design/components/Sheet';
export {Toast} from '../../../design/components/Toast';

/** Round completion control: 20pt mark inside a 48pt target. */
export function CompletionCircle({done, onPress, disabled, title, tint}: {done: boolean; onPress: () => void; disabled?: boolean; title: string; tint?: string | undefined}): React.JSX.Element {
  const tokens = useTheme();
  const ring = tint ?? tokens.textMuted;
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="checkbox"
      accessibilityState={{checked: done, disabled: disabled === true}}
      accessibilityLabel={done ? `Reopen ${title}` : `Complete ${title}`}
      style={styles.circleHit}
    >
      {({pressed}) => (
        <View
          style={[
            styles.circle,
            {
              borderColor: done ? tokens.brandFill : ring,
              backgroundColor: done ? tokens.brandFill : pressed ? tokens.surfacePressed : 'transparent',
              opacity: disabled === true && !done ? 0.4 : 1,
            },
          ]}
        >
          {done && <Icon name="check" color={tokens.textOnBrand} size={14} />}
        </View>
      )}
    </Pressable>
  );
}

export function Avatar({name, url, size = 24}: {name: string | null | undefined; url?: string | null | undefined; size?: AvatarSize}): React.JSX.Element {
  return <SharedAvatar name={name} url={url} size={size} />;
}

export const AvatarStack = SharedAvatarStack;

/** Task-row-shaped animated placeholder respecting Reduce Motion. */
export function Skeleton({rows = 8}: {rows?: number}): React.JSX.Element {
  return <SkeletonList rows={rows} leading="circle" label="Loading tasks" />;
}

const styles = StyleSheet.create({
  circleHit: {width: sizes.touch, minHeight: sizes.touch, alignItems: 'center', justifyContent: 'center'},
  circle: {width: 20, height: 20, borderRadius: 10, borderWidth: 1.5, alignItems: 'center', justifyContent: 'center'},
  flexGap: {gap: spacing.sm},
});
