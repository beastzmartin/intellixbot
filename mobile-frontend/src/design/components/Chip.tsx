import React from 'react';
import {Pressable, StyleSheet, View} from 'react-native';

import {radius, sizes, spacing, useTheme} from '../theme';

import {Icon} from './Icon';
import {Text} from './Text';

/**
 * Compact choice or filter token. Selected chips take the quiet brand tint and
 * a check mark, so selection never depends on colour alone. `onRemove` turns
 * it into an applied-filter chip with a close mark. The visible chip is 32pt
 * high inside a 44pt target.
 */
export function Chip({
  label,
  selected,
  onPress,
  onRemove,
  disabled,
  count,
  role = 'button',
  accessibilityLabel,
}: {
  label: string;
  selected?: boolean;
  onPress?: () => void;
  onRemove?: () => void;
  disabled?: boolean;
  /** Optional server count shown after the label. */
  count?: number | null;
  role?: 'button' | 'radio' | 'checkbox';
  accessibilityLabel?: string;
}): React.JSX.Element {
  const tokens = useTheme();
  const on = selected === true;
  const press = onRemove ?? onPress;
  const spoken = accessibilityLabel ?? (onRemove != null ? `Remove filter ${label}` : count != null ? `${label}, ${count}` : label);
  return (
    <Pressable
      onPress={press}
      disabled={disabled === true || press == null}
      accessibilityRole={role}
      accessibilityLabel={spoken}
      accessibilityState={role === 'button' ? {selected: on, disabled: disabled === true} : {checked: on, disabled: disabled === true}}
      style={styles.hit}
    >
      {({pressed}) => (
        <View
          style={[
            styles.chip,
            {
              borderColor: on ? tokens.brandPrimary : tokens.borderDefault,
              backgroundColor: on ? tokens.brandSubtle : pressed ? tokens.surfacePressed : tokens.surface,
              opacity: disabled === true ? 0.4 : 1,
            },
          ]}
        >
          {on && onRemove == null && <Icon name="check" color={tokens.brandPrimary} size={12} />}
          <Text variant="labelSm" color={on ? 'brand' : 'primary'} numberOfLines={1}>
            {label}
          </Text>
          {count != null && (
            <Text variant="labelSm" color={on ? 'brand' : 'muted'} style={styles.count}>
              {count}
            </Text>
          )}
          {onRemove != null && <Icon name="close" color={tokens.textMuted} size={12} />}
        </View>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  hit: {minHeight: sizes.touch, justifyContent: 'center'},
  chip: {flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 32, borderWidth: 1, borderRadius: radius.full, paddingHorizontal: spacing.md},
  count: {fontVariant: ['tabular-nums']},
});
