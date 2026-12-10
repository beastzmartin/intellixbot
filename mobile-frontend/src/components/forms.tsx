/**
 * @deprecated Prefer `src/design/components/{TextField,Chip,Sheet}` directly.
 * Maintained as a thin Graphite v2 adapter for existing screens until
 * individual screens are migrated cleanly onto `src/design/components/*`.
 */

import React from 'react';
import {KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Switch, View, type TextInputProps} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';

import {Chip} from '../design/components/Chip';
import {Modal} from '../design/components/Modal';
import {Text} from '../design/components/Text';
import {TextField} from '../design/components/TextField';
import {sizes, spacing, useTheme} from '../design/theme';

/** @deprecated Use `TextField` from `src/design/components/TextField`. */
export function Field({label, error, hint, ...input}: TextInputProps & {label: string; error?: string | null | undefined; hint?: string | null | undefined}): React.JSX.Element {
  return <TextField label={label} error={error} hint={hint} {...input} />;
}

/** @deprecated Use `Chip` from `src/design/components/Chip`. */
export function Chips<T extends string>({label, options, value, onChange, disabled}: {label: string; options: ReadonlyArray<{value: T; label: string}>; value: T | null; onChange: (v: T) => void; disabled?: boolean | undefined}): React.JSX.Element {
  return (
    <View style={styles.field}>
      <Text variant="labelSm" color="secondary">
        {label}
      </Text>
      <View style={styles.chips} accessibilityRole="radiogroup" accessibilityLabel={label}>
        {options.map(o => (
          <Chip key={o.value} label={o.label} role="radio" selected={value === o.value} disabled={disabled === true} onPress={() => onChange(o.value)} />
        ))}
      </View>
    </View>
  );
}

/** Toggle row honoring Graphite tokens and 44pt+ accessible switch label. */
export function ToggleRow({label, value, onChange, disabled, detail}: {label: string; value: boolean; onChange: (v: boolean) => void; disabled?: boolean | undefined; detail?: string | null | undefined}): React.JSX.Element {
  const tokens = useTheme();
  return (
    <View style={styles.toggle}>
      <View style={styles.flex}>
        <Text variant="bodyMd">{label}</Text>
        {detail != null && (
          <Text variant="caption" color="muted">
            {detail}
          </Text>
        )}
      </View>
      <Switch value={value} onValueChange={onChange} disabled={disabled} accessibilityLabel={label} trackColor={{true: tokens.brandFill, false: tokens.borderStrong}} />
    </View>
  );
}

/** @deprecated Use `Sheet` from `src/design/components/Sheet`. */
export function SheetModal({visible, title, onClose, actionLabel, onAction, busy, children}: {
  visible: boolean;
  title: string;
  onClose: () => void;
  actionLabel?: string | undefined;
  onAction?: (() => void) | undefined;
  busy?: boolean | undefined;
  children: React.ReactNode;
}): React.JSX.Element {
  const tokens = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <KeyboardAvoidingView
        style={[styles.flex, {backgroundColor: tokens.canvas, paddingTop: Platform.OS === 'android' ? insets.top : spacing.xs}]}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <View style={[styles.header, {borderBottomColor: tokens.hairline}]}>
          <Pressable onPress={onClose} style={styles.headerBtn} accessibilityRole="button">
            <Text variant="labelMd" color="brand">
              Cancel
            </Text>
          </Pressable>
          <Text variant="headingSm" accessibilityRole="header" numberOfLines={1} style={styles.title}>
            {title}
          </Text>
          {actionLabel != null && onAction != null ? (
            <Pressable onPress={onAction} disabled={busy} style={styles.headerBtn} accessibilityRole="button" accessibilityState={{busy: busy === true, disabled: busy === true}}>
              <Text variant="labelMd" color={busy === true ? 'muted' : 'brand'}>
                {busy === true ? 'Saving…' : actionLabel}
              </Text>
            </Pressable>
          ) : (
            <View style={styles.headerBtn} />
          )}
        </View>
        <ScrollView contentContainerStyle={[styles.body, {paddingBottom: insets.bottom + spacing.xl * 2}]} keyboardShouldPersistTaps="handled">
          {children}
        </ScrollView>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  flex: {flex: 1},
  field: {gap: spacing.xs},
  chips: {flexDirection: 'row', flexWrap: 'wrap', columnGap: spacing.sm},
  toggle: {flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: sizes.touch},
  header: {flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: spacing.base, paddingVertical: spacing.sm, borderBottomWidth: 0.5},
  headerBtn: {minWidth: 64, minHeight: sizes.touch, alignItems: 'center', justifyContent: 'center'},
  title: {flex: 1, textAlign: 'center'},
  body: {padding: spacing.base, gap: spacing.md},
});
