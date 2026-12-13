import React, {useState} from 'react';
import {Pressable, StyleSheet, View} from 'react-native';

import {CalendarPickerSheet, TimePickerSheet} from '../design/components/DateTimePickerSheet';
import {Icon} from '../design/components/Icon';
import {IconButton} from '../design/components/IconButton';
import {Text} from '../design/components/Text';
import {radius, sizes, spacing, useTheme} from '../design/theme';
import {fontFamilies} from '../design/typography';

import {formatDayKey, isValidDayKey} from './dates';

/**
 * Interactive date picker field (`YYYY-MM-DD`). Opens a zero-dependency
 * visual CalendarPickerSheet with quick presets (Today / Tomorrow / Next week)
 * and a keyboard entry fallback inside the sheet.
 */
export function DateField({
  label,
  value,
  onChange,
  error,
  minDate,
  maxDate,
  clearable = true,
  placeholder = 'Select date',
}: {
  label: string;
  value: string;
  onChange: (next: string) => void;
  error?: string | null | undefined;
  minDate?: string | null | undefined;
  maxDate?: string | null | undefined;
  clearable?: boolean | undefined;
  placeholder?: string | undefined;
}): React.JSX.Element {
  const tokens = useTheme();
  const [open, setOpen] = useState(false);
  const invalid = value !== '' && !isValidDayKey(value);
  const message = error ?? (invalid ? 'Select a valid date (YYYY-MM-DD).' : null);
  const display = value !== '' ? (isValidDayKey(value) ? formatDayKey(value, {withYear: true}) : value) : placeholder;
  const fieldBg = tokens.surface === tokens.surfaceSecondary ? tokens.surfaceElevated : tokens.surfaceSecondary;

  return (
    <View style={styles.wrap}>
      <Text variant="labelSm" color="secondary">
        {label}
      </Text>
      <View style={styles.rowWrap}>
        <Pressable
          onPress={() => setOpen(true)}
          accessibilityRole="button"
          accessibilityLabel={`${label}: ${display}`}
          accessibilityHint="Opens calendar date picker"
          style={({pressed}) => [
            styles.input,
            {
              backgroundColor: pressed ? tokens.surfacePressed : message != null ? tokens.semanticDangerSurface : fieldBg,
              borderColor: message != null ? tokens.semanticDanger : 'transparent',
            },
          ]}
        >
          <Icon name="calendar" color={value !== '' ? tokens.brandPrimary : tokens.textMuted} size={sizes.icon.sm} />
          <View style={styles.textCol}>
            <Text variant="bodyMd" color={value !== '' ? 'primary' : 'muted'} numberOfLines={1}>
              {display}
            </Text>
            {value !== '' && isValidDayKey(value) && (
              <Text variant="caption" color="muted" style={styles.mono}>
                {value}
              </Text>
            )}
          </View>
          <Icon name="chevron-down" color={tokens.textMuted} size={sizes.icon.sm} />
        </Pressable>
        {clearable && value !== '' && (
          <IconButton icon="close" label={`Clear ${label.toLowerCase()}`} onPress={() => onChange('')} />
        )}
      </View>
      {message != null && (
        <Text variant="caption" color="danger" accessibilityLiveRegion="polite">
          {message}
        </Text>
      )}
      <CalendarPickerSheet
        visible={open}
        title={label}
        value={value}
        minDate={minDate}
        maxDate={maxDate}
        clearable={clearable}
        onSelect={onChange}
        onClose={() => setOpen(false)}
      />
    </View>
  );
}

/**
 * Interactive 24-hour `HH:MM` time picker field opening `TimePickerSheet`.
 */
export function TimeField({
  label,
  value,
  onChange,
  error,
  presets,
  placeholder = 'Select time',
}: {
  label: string;
  value: string;
  onChange: (next: string) => void;
  error?: string | null | undefined;
  presets?: ReadonlyArray<string> | undefined;
  placeholder?: string | undefined;
}): React.JSX.Element {
  const tokens = useTheme();
  const [open, setOpen] = useState(false);
  const fieldBg = tokens.surface === tokens.surfaceSecondary ? tokens.surfaceElevated : tokens.surfaceSecondary;

  return (
    <View style={styles.wrap}>
      <Text variant="labelSm" color="secondary">
        {label}
      </Text>
      <Pressable
        onPress={() => setOpen(true)}
        accessibilityRole="button"
        accessibilityLabel={`${label}: ${value !== '' ? value : placeholder}`}
        accessibilityHint="Opens time picker"
        style={({pressed}) => [
          styles.input,
          {
            backgroundColor: pressed ? tokens.surfacePressed : error != null ? tokens.semanticDangerSurface : fieldBg,
            borderColor: error != null ? tokens.semanticDanger : 'transparent',
          },
        ]}
      >
        <Icon name="clock" color={value !== '' ? tokens.brandPrimary : tokens.textMuted} size={sizes.icon.sm} />
        <Text variant="bodyMd" color={value !== '' ? 'primary' : 'muted'} style={[styles.flex, value !== '' ? styles.mono : null]}>
          {value !== '' ? value : placeholder}
        </Text>
        <Icon name="chevron-down" color={tokens.textMuted} size={sizes.icon.sm} />
      </Pressable>
      {error != null && (
        <Text variant="caption" color="danger" accessibilityLiveRegion="polite">
          {error}
        </Text>
      )}
      <TimePickerSheet
        visible={open}
        title={label}
        value={value}
        {...(presets != null ? {presets} : {})}
        onSelect={onChange}
        onClose={() => setOpen(false)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {gap: spacing.xs},
  rowWrap: {flexDirection: 'row', alignItems: 'center', gap: spacing.xs},
  input: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    minHeight: sizes.control.md,
    borderWidth: 1,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs,
  },
  textCol: {flex: 1, gap: 1},
  flex: {flex: 1},
  mono: {fontFamily: fontFamilies.monoRegular, fontVariant: ['tabular-nums']},
});
