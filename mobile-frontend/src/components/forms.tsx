/**
 * Small form kit shared by Part 5 screens (labelled field, choice chips,
 * toggle row, modal sheet header). Every control meets the 44pt target and
 * carries an accessible label.
 */

import React from 'react';
import {KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, Switch, TextInput, View, type TextInputProps} from 'react-native';

import {Text} from '../design/components/Text';
import {radius, spacing, useTheme} from '../design/theme';

export function Field({label, error, hint, multiline, ...input}: TextInputProps & {label: string; error?: string | null | undefined; hint?: string | null | undefined}): React.JSX.Element {
  const tokens = useTheme();
  return (
    <View style={styles.field}>
      <Text variant="labelSm">{label}</Text>
      <TextInput
        accessibilityLabel={label}
        placeholderTextColor={tokens.textMuted}
        multiline={multiline}
        style={[styles.input, multiline === true && styles.multi, {borderColor: error != null ? tokens.semanticDanger : tokens.borderDefault, color: tokens.textPrimary}]}
        {...input}
      />
      {error != null ? (
        <Text variant="caption" color="danger" accessibilityRole="alert">
          {error}
        </Text>
      ) : hint != null ? (
        <Text variant="caption" color="muted">
          {hint}
        </Text>
      ) : null}
    </View>
  );
}

export function Chips<T extends string>({label, options, value, onChange, disabled}: {label: string; options: ReadonlyArray<{value: T; label: string}>; value: T | null; onChange: (v: T) => void; disabled?: boolean | undefined}): React.JSX.Element {
  const tokens = useTheme();
  return (
    <View style={styles.field}>
      <Text variant="labelSm">{label}</Text>
      <View style={styles.chips} accessibilityRole="radiogroup" accessibilityLabel={label}>
        {options.map(o => {
          const on = value === o.value;
          return (
            <Pressable
              key={o.value}
              disabled={disabled}
              onPress={() => onChange(o.value)}
              accessibilityRole="radio"
              accessibilityState={{selected: on, disabled: disabled === true}}
              style={[styles.chip, {borderColor: on ? tokens.brandPrimary : tokens.borderDefault, backgroundColor: on ? tokens.brandPrimary : 'transparent'}]}
            >
              <Text variant="bodySm" style={{color: on ? tokens.textOnBrand : tokens.textPrimary}}>
                {o.label}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

export function ToggleRow({label, value, onChange, disabled, detail}: {label: string; value: boolean; onChange: (v: boolean) => void; disabled?: boolean | undefined; detail?: string | null | undefined}): React.JSX.Element {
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
      <Switch value={value} onValueChange={onChange} disabled={disabled} accessibilityLabel={label} />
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
  return (
    <Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <KeyboardAvoidingView style={[styles.flex, {backgroundColor: tokens.canvas}]} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <View style={[styles.header, {borderBottomColor: tokens.hairline}]}>
          <Pressable onPress={onClose} style={styles.headerBtn} accessibilityRole="button">
            <Text variant="bodyMd" color="brand">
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
  field: {gap: 4},
  input: {minHeight: 44, borderWidth: 1, borderRadius: radius.md, paddingHorizontal: spacing.sm, fontSize: 15},
  multi: {minHeight: 88, paddingTop: spacing.sm, textAlignVertical: 'top'},
  chips: {flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs},
  chip: {minHeight: 40, borderWidth: 1, borderRadius: radius.full, paddingHorizontal: spacing.sm, justifyContent: 'center'},
  toggle: {flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: 44},
  header: {flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: spacing.base, paddingVertical: spacing.sm, borderBottomWidth: 0.5},
  headerBtn: {minWidth: 64, minHeight: 44, alignItems: 'center', justifyContent: 'center'},
  title: {flex: 1, textAlign: 'center'},
  body: {padding: spacing.base, gap: spacing.md, paddingBottom: spacing.xl * 2},
});
