import React from 'react';
import {Pressable, StyleSheet, View} from 'react-native';

import {hairlineWidth, radius, spacing, useTheme} from '../theme';

import {Text} from './Text';

export function Segmented<T extends string>({
  options,
  value,
  onChange,
}: {
  options: ReadonlyArray<{value: T; label: string}>;
  value: T;
  onChange: (value: T) => void;
}): React.JSX.Element {
  const tokens = useTheme();
  return (
    <View
      accessibilityRole="tablist"
      style={[styles.wrap, {borderColor: tokens.borderDefault, backgroundColor: tokens.surfaceElevated}]}
    >
      {options.map(o => {
        const selected = o.value === value;
        return (
          <Pressable
            key={o.value}
            accessibilityRole="tab"
            accessibilityState={{selected}}
            onPress={() => onChange(o.value)}
            style={[styles.item, selected && {backgroundColor: tokens.surface, borderColor: tokens.borderDefault}]}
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
