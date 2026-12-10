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
  return (
    <View
      accessibilityRole="tablist"
      accessibilityLabel={accessibilityLabel}
      style={[styles.wrap, {borderColor: tokens.borderDefault, backgroundColor: tokens.surfaceElevated}, style]}
    >
      {options.map(o => {
        const selected = o.value === value;
        return (
          <Pressable
            key={o.value}
            accessibilityRole="tab"
            accessibilityState={{selected}}
            onPress={() => onChange(o.value)}
            style={({pressed}) => [styles.item, selected ? {backgroundColor: tokens.surface, borderColor: tokens.borderDefault} : pressed ? {backgroundColor: tokens.surfacePressed} : null]}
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
    borderWidth: hairlineWidth,
    borderRadius: radius.md,
    padding: 2,
    marginHorizontal: spacing.base,
    marginVertical: spacing.sm,
  },
  item: {
    flex: 1,
    minHeight: 36,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.sm,
    borderWidth: hairlineWidth,
    borderColor: 'transparent',
  },
});
