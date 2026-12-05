/**
 * Small building blocks of the Tasks workspace. The generic pieces (icons,
 * icon buttons, sheets, toasts) now live in the design system and are
 * re-exported here so existing imports keep working.
 */

import React from 'react';
import {Image, Pressable, StyleSheet, View} from 'react-native';

import {Icon} from '../../../design/components/Icon';
import {Text} from '../../../design/components/Text';
import {radius, sizes, spacing, useTheme} from '../../../design/theme';

import {initials} from './logic';

export {Icon, type IconName} from '../../../design/components/Icon';
export {IconButton} from '../../../design/components/IconButton';
export {Sheet, SheetRow} from '../../../design/components/Sheet';
export {Toast} from '../../../design/components/Toast';

/** Round completion control: 22pt mark inside a 44pt target. */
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
  return (
    <View style={[box, styles.avatar, {backgroundColor: tokens.brandSubtle}]} accessibilityLabel={name ?? 'Assignee'}>
      <Text variant="labelSm" color="brand" style={{fontSize: size * 0.4, lineHeight: size * 0.55}} allowFontScaling={false}>
        {initials(name)}
      </Text>
    </View>
  );
}

/** Task-row-shaped placeholder: completion ring, title bar, meta bar. */
export function Skeleton({rows = 8}: {rows?: number}): React.JSX.Element {
  const tokens = useTheme();
  const bar = {backgroundColor: tokens.skeleton, borderRadius: radius.sm};
  return (
    <View accessibilityLabel="Loading tasks" accessibilityRole="progressbar">
      {Array.from({length: rows}).map((_, i) => (
        <View key={i} style={[styles.skeletonRow, {borderBottomColor: tokens.hairline}]}>
          <View style={styles.circleHit}>
            <View style={[styles.circle, {borderColor: tokens.skeleton}]} />
          </View>
          <View style={styles.skeletonBody}>
            <View style={[bar, {height: 12, width: `${78 - (i % 3) * 14}%`}]} />
            <View style={[bar, {height: 8, width: `${40 - (i % 2) * 10}%`}]} />
          </View>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  circleHit: {width: sizes.touch, minHeight: sizes.touch, alignItems: 'center', justifyContent: 'center'},
  circle: {width: 20, height: 20, borderRadius: 10, borderWidth: 1.5, alignItems: 'center', justifyContent: 'center'},
  avatar: {alignItems: 'center', justifyContent: 'center'},
  skeletonRow: {flexDirection: 'row', alignItems: 'center', minHeight: 56, borderBottomWidth: StyleSheet.hairlineWidth, paddingLeft: spacing.xs},
  skeletonBody: {flex: 1, gap: spacing.sm, paddingRight: spacing.base},
});
