import React from 'react';
import {Pressable, StyleSheet, View} from 'react-native';

import {radius, sizes, useTheme} from '../theme';

import {Icon, type IconName} from './Icon';

/**
 * Icon-only control: 44pt target, quiet pressed tint, label for screen readers.
 * `active` marks a toggled tool (search open, filters applied) and draws a small
 * accent dot so the state does not rely on colour alone.
 */
export function IconButton({
  icon,
  label,
  onPress,
  active,
  badge,
  color,
  disabled,
  size = sizes.icon.md - 2,
}: {
  icon: IconName;
  label: string;
  onPress: () => void;
  active?: boolean | undefined;
  badge?: boolean | undefined;
  color?: string | undefined;
  disabled?: boolean | undefined;
  size?: number | undefined;
}): React.JSX.Element {
  const tokens = useTheme();
  const showDot = active === true || badge === true;
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{disabled: disabled === true, ...(active != null ? {selected: active} : {})}}
      style={({pressed}) => [
        styles.button,
        {backgroundColor: active === true ? tokens.brandSubtle : pressed ? tokens.surfacePressed : 'transparent', opacity: disabled === true ? 0.4 : 1},
      ]}
    >
      <Icon name={icon} color={color ?? (active === true ? tokens.brandPrimary : tokens.textSecondary)} size={size} />
      {showDot && <View style={[styles.dot, {backgroundColor: tokens.brandPrimary}]} />}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: {width: sizes.touch, height: sizes.touch, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center'},
  dot: {position: 'absolute', top: 8, right: 8, width: 5, height: 5, borderRadius: 3},
});
