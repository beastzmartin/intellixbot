import React from 'react';
import {Pressable, StyleSheet, TextInput, View, type TextInputProps} from 'react-native';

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
  return (
    <View style={[styles.wrap, {backgroundColor: tokens.surfaceElevated}, style]}>
      <Icon name="search" color={tokens.textMuted} size={sizes.icon.sm} />
      <TextInput
        value={value}
        onChangeText={onChangeText}
        placeholder={placeholder}
        placeholderTextColor={tokens.textMuted}
        accessibilityLabel={accessibilityLabel ?? placeholder}
        returnKeyType="search"
        autoCorrect={false}
        autoCapitalize="none"
        clearButtonMode="never"
        {...(autoFocus != null ? {autoFocus} : {})}
        {...(onSubmitEditing != null ? {onSubmitEditing} : {})}
        style={[styles.input, {color: tokens.textPrimary}]}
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
  wrap: {flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: sizes.control.md, borderRadius: radius.md, paddingLeft: spacing.md},
  input: {flex: 1, minHeight: sizes.control.md, fontFamily: typographyScale.bodyLg.fontFamily, fontSize: typographyScale.bodyLg.fontSize, paddingVertical: 0},
  clear: {width: sizes.touch, height: sizes.touch, alignItems: 'center', justifyContent: 'center'},
  clearDot: {width: 18, height: 18, borderRadius: 9, alignItems: 'center', justifyContent: 'center'},
});
