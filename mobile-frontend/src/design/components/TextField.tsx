/**
 * The one text input style: label above, 44pt field, focus ring in the accent
 * colour, error replaces the hint and is announced. Older form kits
 * (components/forms.tsx, components/workflow.tsx) render through this, so
 * every form in the app shares the same field.
 */

import React, {forwardRef, useState} from 'react';
import {Platform, StyleSheet, TextInput, View, type TextInputProps} from 'react-native';

import {radius, sizes, spacing, useTheme} from '../theme';
import {typographyScale} from '../typography';

import {Icon} from './Icon';
import {Text} from './Text';

export interface TextFieldProps extends TextInputProps {
  label?: string | undefined;
  error?: string | null | undefined;
  hint?: string | null | undefined;
  /** Emphasized primary field (e.g. task title in Create / Edit sheets). */
  prominent?: boolean | undefined;
  /** 'canvas' sits on a surface (sheets, panels); 'surface' sits on the canvas. */
  tone?: 'surface' | 'canvas';
  trailing?: React.ReactNode;
}

export const TextField = forwardRef<TextInput, TextFieldProps>(function TextField({label, error, hint, prominent = false, multiline, tone = 'surface', trailing, style, onFocus, onBlur, ...input}, ref) {
  const tokens = useTheme();
  const [focused, setFocused] = useState(false);
  const hasError = error != null && error !== '';
  const borderColor = hasError ? tokens.semanticDanger : focused ? tokens.borderFocus : tokens.borderDefault;
  const bg = input.editable === false ? tokens.surfaceTertiary : tone === 'canvas' ? tokens.canvas : tokens.surfaceSecondary;
  return (
    <View style={styles.field}>
      {label != null && (
        <Text variant="labelSm" color="secondary">
          {label}
        </Text>
      )}
      <View
        style={[
          styles.shell,
          prominent && styles.prominentShell,
          {
            borderColor,
            borderWidth: focused || hasError ? 1.5 : 1,
            backgroundColor: bg,
          },
        ]}
      >
        <TextInput
          ref={ref}
          accessibilityLabel={label}
          accessibilityHint={hasError ? error : input.accessibilityHint}
          placeholderTextColor={tokens.textPlaceholder}
          multiline={multiline}
          onFocus={e => {
            setFocused(true);
            onFocus?.(e);
          }}
          onBlur={e => {
            setFocused(false);
            onBlur?.(e);
          }}
          {...input}
          style={[
            styles.input,
            prominent && styles.prominentInput,
            Platform.OS === 'web' ? ({outlineStyle: 'none'} as never) : null,
            multiline === true && styles.multiline,
            {color: input.editable === false ? tokens.textMuted : tokens.textPrimary},
            style,
          ]}
        />
        {trailing}
      </View>
      {hasError ? (
        <View style={styles.errorRow} accessibilityRole="alert" accessibilityLiveRegion="polite">
          <Icon name="alert" color={tokens.semanticDanger} size={14} />
          <Text variant="bodySm" color="danger" style={styles.errorText}>
            {error}
          </Text>
        </View>
      ) : hint != null && hint !== '' ? (
        <Text variant="bodySm" color="muted">
          {hint}
        </Text>
      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({
  field: {gap: spacing.xs},
  shell: {flexDirection: 'row', alignItems: 'center', borderRadius: radius.md, minHeight: sizes.control.md, overflow: 'hidden'},
  prominentShell: {minHeight: sizes.control.lg},
  input: {
    flex: 1,
    minWidth: 0,
    minHeight: sizes.control.md - 4,
    paddingHorizontal: spacing.md,
    fontFamily: typographyScale.bodyLg.fontFamily,
    fontSize: typographyScale.bodyLg.fontSize,
  },
  prominentInput: {
    minHeight: sizes.control.lg - 4,
    fontFamily: typographyScale.headingMd.fontFamily,
    fontSize: typographyScale.headingMd.fontSize,
  },
  multiline: {minHeight: 96, textAlignVertical: 'top', paddingTop: spacing.sm + 2, paddingBottom: spacing.sm},
  errorRow: {flexDirection: 'row', alignItems: 'center', gap: spacing.xs},
  errorText: {flex: 1, minWidth: 0},
});
