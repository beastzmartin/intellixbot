import React from 'react';
import {Pressable, StyleSheet, View, type StyleProp, type ViewStyle} from 'react-native';

import {hairlineWidth, radius, spacing, useTheme} from '../theme';

import {Text} from './Text';

export function Segmented<T extends string>({
  options,
  value,
  onChange,
  style,
  accessibilityLabel,
}: {
  options: ReadonlyArray<{value: T; label: string}>;
  value: T;
  onChange: (value: T) => void;
  /** Override the default side margin when the control sits in already padded content. */
  style?: StyleProp<ViewStyle> | undefined;
  accessibilityLabel?: string | undefined;
}): React.JSX.Element {
  const tokens = useTheme();
  const activeBackground = tokens.surface === tokens.surfaceSecondary ? tokens.surfaceElevated : tokens.surface;
  return (
    <View
      accessibilityRole="tablist"
      accessibilityLabel={accessibilityLabel}
      style={[styles.wrap, {backgroundColor: tokens.surfaceSecondary}, style]}
    >
      {options.map(o => {
        const selected = o.value === value;
        return (
          <Pressable
            key={o.value}
            accessibilityRole="tab"
            accessibilityState={{selected}}
            onPress={() => onChange(o.value)}
            style={({pressed}) => [
              styles.item,
              selected
                ? {backgroundColor: activeBackground, borderColor: tokens.borderSubtle, borderWidth: hairlineWidth}
                : pressed
                  ? {backgroundColor: tokens.surfacePressed}
                  : null,
            ]}
          >
            <Text variant="labelSm" color={selected ? 'primary' : 'secondary'}>
              {o.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    flexDirection: 'row',
    borderRadius: radius.md,
    padding: 3,
    gap: 2,
    marginHorizontal: spacing.base,
    marginVertical: spacing.sm,
  },
  item: {
    flex: 1,
    minHeight: 42,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.md - 2,
    paddingHorizontal: spacing.sm,
  },
});
