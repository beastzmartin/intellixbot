/**
 * @deprecated Prefer importing shared primitives directly from `src/design/components/*`.
 * Re-exports design primitives and task-specific CompletionCircle / Avatar / Skeleton.
 */

import React from 'react';
import {Image, Pressable, StyleSheet, View} from 'react-native';

import {Icon} from '../../../design/components/Icon';
import {SkeletonList} from '../../../design/components/Skeleton';
import {Text, type TextVariant} from '../../../design/components/Text';
import {sizes, spacing, useTheme} from '../../../design/theme';

import {initials} from './logic';

export {Icon, type IconName} from '../../../design/components/Icon';
export {IconButton} from '../../../design/components/IconButton';
export {Sheet, SheetRow} from '../../../design/components/Sheet';
export {Toast} from '../../../design/components/Toast';

/** Round completion control: 20pt mark inside a 44pt target. */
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

export function Avatar({name, url, size = 24}: {name: string | null | undefined; url?: string | null | undefined; size?: number}): React.JSX.Element {
  const tokens = useTheme();
  const box = {width: size, height: size, borderRadius: size / 2};
  // Only absolute https images are public; anything else needs the signed download path, so show initials.
  if (url != null && url.startsWith('https://')) {
    return <Image source={{uri: url}} style={[box, {backgroundColor: tokens.surfaceElevated}]} accessibilityLabel={name ?? 'Assignee'} />;
  }
  const variant: TextVariant = size <= 24 ? 'caption' : size <= 36 ? 'labelSm' : 'labelMd';
  return (
    <View style={[box, styles.avatar, {backgroundColor: tokens.brandSubtle}]} accessibilityLabel={name ?? 'Assignee'}>
      <Text variant={variant} color="brand" allowFontScaling={false}>
        {initials(name)}
      </Text>
    </View>
  );
}

/** Task-row-shaped animated placeholder respecting Reduce Motion. */
export function Skeleton({rows = 8}: {rows?: number}): React.JSX.Element {
  return <SkeletonList rows={rows} leading="circle" label="Loading tasks" />;
}

const styles = StyleSheet.create({
  circleHit: {width: sizes.touch, minHeight: sizes.touch, alignItems: 'center', justifyContent: 'center'},
  circle: {width: 20, height: 20, borderRadius: 10, borderWidth: 1.5, alignItems: 'center', justifyContent: 'center'},
  avatar: {alignItems: 'center', justifyContent: 'center'},
  flexGap: {gap: spacing.sm},
});
