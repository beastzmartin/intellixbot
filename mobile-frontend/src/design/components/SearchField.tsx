import React, {useState} from 'react';
import {Platform, Pressable, StyleSheet, TextInput, View, type TextInputProps} from 'react-native';

import {radius, sizes, spacing, useTheme} from '../theme';
import {typographyScale} from '../typography';

import {Icon} from './Icon';

/**
 * Search input with a leading magnifier and a clear control once there is
 * text. Debouncing stays with the caller, which owns the query.
 */
export function SearchField({
  value,
  onChangeText,
  placeholder = 'Search',
  accessibilityLabel,
  autoFocus,
  onSubmitEditing,
  style,
}: {
  value: string;
  onChangeText: (text: string) => void;
  placeholder?: string;
  accessibilityLabel?: string;
  autoFocus?: boolean;
  onSubmitEditing?: TextInputProps['onSubmitEditing'];
  style?: TextInputProps['style'];
}): React.JSX.Element {
  const tokens = useTheme();
  const [focused, setFocused] = useState(false);
  return (
    <View
      style={[
        styles.wrap,
        {
          backgroundColor: tokens.surfaceTertiary,
          borderColor: focused ? tokens.borderFocus : 'transparent',
        },
        style,
      ]}
    >
      <Icon name="search" color={focused ? tokens.brandPrimary : tokens.textMuted} size={sizes.icon.sm} />
      <TextInput
        value={value}
        onChangeText={onChangeText}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        placeholder={placeholder}
        placeholderTextColor={tokens.textMuted}
        accessibilityLabel={accessibilityLabel ?? placeholder}
        returnKeyType="search"
        autoCorrect={false}
        autoCapitalize="none"
        clearButtonMode="never"
        {...(autoFocus != null ? {autoFocus} : {})}
        {...(onSubmitEditing != null ? {onSubmitEditing} : {})}
        style={[
          styles.input,
          Platform.OS === 'web' ? ({outlineStyle: 'none'} as never) : null,
          {color: tokens.textPrimary},
        ]}
      />
      {value !== '' && (
        <Pressable onPress={() => onChangeText('')} accessibilityRole="button" accessibilityLabel="Clear search" hitSlop={8} style={styles.clear}>
          <View style={[styles.clearDot, {backgroundColor: tokens.textMuted}]}>
            <Icon name="close" color={tokens.surface} size={10} />
          </View>
        </Pressable>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    minHeight: sizes.control.md,
    borderRadius: radius.md,
    borderWidth: 1.5,
    paddingLeft: spacing.md,
    overflow: 'hidden',
  },
  input: {
    flex: 1,
    minWidth: 0,
    minHeight: sizes.control.md - 4,
    fontFamily: typographyScale.bodyLg.fontFamily,
    fontSize: typographyScale.bodyLg.fontSize,
    paddingVertical: 0,
  },
  clear: {width: sizes.touch, height: sizes.touch, alignItems: 'center', justifyContent: 'center'},
  clearDot: {width: 18, height: 18, borderRadius: 9, alignItems: 'center', justifyContent: 'center'},
});
