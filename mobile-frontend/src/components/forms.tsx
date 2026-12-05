/**
 * Small form kit shared by Part 5 screens (labelled field, choice chips,
 * toggle row, modal sheet header). Every control meets the 44pt target and
 * carries an accessible label.
 */

import React from 'react';
import {KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, Switch, View, type TextInputProps} from 'react-native';

import {Chip} from '../design/components/Chip';
import {Text} from '../design/components/Text';
import {TextField} from '../design/components/TextField';
import {spacing, useTheme} from '../design/theme';
import {useReducedMotion} from '../design/useReducedMotion';

export function Field({label, error, hint, ...input}: TextInputProps & {label: string; error?: string | null | undefined; hint?: string | null | undefined}): React.JSX.Element {
  return <TextField label={label} error={error} hint={hint} {...input} />;
}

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

/** Full-height modal with Cancel / title / primary action. */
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
  const reduced = useReducedMotion();
  return (
    <Modal visible={visible} animationType={reduced ? 'none' : 'slide'} presentationStyle="pageSheet" onRequestClose={onClose}>
      <KeyboardAvoidingView style={[styles.flex, {backgroundColor: tokens.canvas}]} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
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
        <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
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
  toggle: {flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: 44},
  header: {flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: spacing.base, paddingVertical: spacing.sm, borderBottomWidth: 0.5},
  headerBtn: {minWidth: 64, minHeight: 44, alignItems: 'center', justifyContent: 'center'},
  title: {flex: 1, textAlign: 'center'},
  body: {padding: spacing.base, gap: spacing.md, paddingBottom: spacing.xl * 2},
});
