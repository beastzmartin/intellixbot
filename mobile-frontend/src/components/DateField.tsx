import React from 'react';
import {StyleSheet, TextInput, View} from 'react-native';

import {Text} from '../design/components/Text';
import {hairlineWidth, radius, spacing, useTheme} from '../design/theme';
import {fontFamilies} from '../design/typography';

import {isValidDayKey} from './dates';

/**
 * Date-only input (YYYY-MM-DD). No native date-picker dependency is approved,
 * so this is a validated text field with the expected format as placeholder.
 */
export function DateField({
  label,
  value,
  onChange,
  error,
}: {
  label: string;
  value: string;
  onChange: (next: string) => void;
  error?: string | null | undefined;
}): React.JSX.Element {
  const tokens = useTheme();
  const invalid = value !== '' && !isValidDayKey(value);
  const message = error ?? (invalid ? 'Use the format YYYY-MM-DD.' : null);
  return (
    <View style={styles.wrap}>
      <Text variant="labelSm" color="secondary">
        {label}
      </Text>
      <TextInput
        value={value}
        onChangeText={t => onChange(t.replace(/[^0-9-]/g, '').slice(0, 10))}
        placeholder="YYYY-MM-DD"
        placeholderTextColor={tokens.textMuted}
        keyboardType="numbers-and-punctuation"
        autoCorrect={false}
        accessibilityLabel={label}
        accessibilityHint="Date in the format year, month, day"
        style={[
          styles.input,
          {
            color: tokens.textPrimary,
            borderColor: message != null ? tokens.semanticDanger : tokens.borderDefault,
            backgroundColor: tokens.surface,
          },
        ]}
      />
      {message != null && (
        <Text variant="caption" color="danger" accessibilityLiveRegion="polite">
          {message}
        </Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {gap: spacing.xs},
  input: {
    minHeight: 44,
    borderWidth: hairlineWidth,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    fontFamily: fontFamilies.monoRegular,
    fontSize: 15,
  },
});
