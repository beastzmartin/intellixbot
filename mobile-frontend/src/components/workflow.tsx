/**
 * Shared pieces of the Approvals and Ideas screens: a keyboard-aware bottom
 * sheet with a sticky footer, a labelled text field, filter chips and a
 * section heading. Flat Graphite surfaces, hairline separators, 44pt targets.
 */

import React from 'react';
import {KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, TextInput, View, type TextInputProps} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';

import {Text} from '../design/components/Text';
import {hairlineWidth, radius, spacing, useTheme} from '../design/theme';
import {fontFamilies} from '../design/typography';
import {IconButton} from '../features/tasks/workspace/ui';
import {useReducedMotion} from '../navigation/useReducedMotion';

export const MAX_COLUMN = 720;

export function FormSheet({title, onClose, children, footer, busy}: {title: string; onClose: () => void; children: React.ReactNode; footer?: React.ReactNode; busy?: boolean}): React.JSX.Element {
  const tokens = useTheme();
  const insets = useSafeAreaInsets();
  const reduced = useReducedMotion();
  // A request in flight cannot be dismissed: its result has to be seen.
  const close = busy === true ? () => undefined : onClose;
  return (
    <Modal visible transparent animationType={reduced ? 'none' : 'slide'} onRequestClose={close}>
      <KeyboardAvoidingView style={[styles.backdrop, {backgroundColor: tokens.overlay}]} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <Pressable style={styles.flex} onPress={close} accessibilityLabel="Dismiss" />
        <View style={[styles.sheet, {backgroundColor: tokens.surface, paddingBottom: insets.bottom + spacing.sm}]} accessibilityViewIsModal>
          <View style={styles.head}>
            <Text variant="headingSm" accessibilityRole="header" style={styles.flex} numberOfLines={2}>
              {title}
            </Text>
            <IconButton icon="close" label="Close" onPress={close} />
          </View>
          <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.body}>
            {children}
          </ScrollView>
          {footer != null && <View style={[styles.footer, {borderTopColor: tokens.hairline}]}>{footer}</View>}
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

export function Field({label, error, style, ...rest}: TextInputProps & {label: string; error?: string | null}): React.JSX.Element {
  const tokens = useTheme();
  return (
    <View style={styles.field}>
      <Text variant="labelSm" color="secondary">
        {label}
      </Text>
      <TextInput
        accessibilityLabel={label}
        placeholderTextColor={tokens.textMuted}
        {...rest}
        style={[
          styles.input,
          rest.multiline === true && styles.multiline,
          {color: tokens.textPrimary, borderColor: error != null ? tokens.semanticDanger : tokens.borderDefault, backgroundColor: tokens.canvas},
          style,
        ]}
      />
      {error != null && (
        <Text variant="bodySm" color="danger" accessibilityRole="alert">
          {error}
        </Text>
      )}
    </View>
  );
}

export function Chips<T extends string>({options, value, onChange, label}: {options: ReadonlyArray<{value: T; label: string}>; value: T; onChange: (v: T) => void; label?: string}): React.JSX.Element {
  const tokens = useTheme();
  return (
    <View style={styles.field}>
      {label != null && (
        <Text variant="labelSm" color="secondary">
          {label}
        </Text>
      )}
      <View style={styles.chips}>
        {options.map(o => {
          const on = o.value === value;
          return (
            <Pressable
              key={o.value}
              onPress={() => onChange(o.value)}
              accessibilityRole="button"
              accessibilityState={{selected: on}}
              style={[styles.chip, {borderColor: on ? tokens.brandPrimary : tokens.borderDefault, backgroundColor: on ? `${tokens.brandPrimary}14` : 'transparent'}]}
            >
              <Text variant="labelSm" color={on ? 'brand' : 'secondary'}>
                {o.label}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

/** A flat titled block separated by a hairline; no card inside a card. */
export function Section({title, trailing, children}: {title: string; trailing?: React.ReactNode; children: React.ReactNode}): React.JSX.Element {
  const tokens = useTheme();
  return (
    <View style={[styles.section, {borderTopColor: tokens.hairline}]}>
      <View style={styles.sectionHead}>
        <Text variant="labelMd" accessibilityRole="header" style={styles.flex}>
          {title}
        </Text>
        {trailing}
      </View>
      {children}
    </View>
  );
}

export function TextAction({label, onPress, disabled, danger, selected, accessibilityLabel}: {label: string; onPress: () => void; disabled?: boolean; danger?: boolean; selected?: boolean; accessibilityLabel?: string}): React.JSX.Element {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{disabled: disabled === true, ...(selected != null ? {selected} : {})}}
      style={({pressed}) => [styles.textAction, {opacity: disabled === true ? 0.4 : pressed ? 0.6 : 1}]}
    >
      <Text variant="labelMd" color={danger === true ? 'danger' : 'brand'}>
        {label}
      </Text>
    </Pressable>
  );
}

/** One line of inline feedback, announced to screen readers. */
export function Notice({tone, text, children}: {tone: 'info' | 'warning' | 'danger' | 'success'; text: string; children?: React.ReactNode}): React.JSX.Element {
  const tokens = useTheme();
  const bg = {info: tokens.semanticInfoSurface, warning: tokens.semanticWarningSurface, danger: tokens.semanticDangerSurface, success: tokens.semanticSuccessSurface}[tone];
  return (
    <View style={[styles.notice, {backgroundColor: bg}]} accessibilityLiveRegion="polite">
      <Text variant="bodySm" style={styles.flex}>
        {text}
      </Text>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  flex: {flex: 1},
  backdrop: {flex: 1, justifyContent: 'flex-end'},
  sheet: {maxHeight: '90%', borderTopLeftRadius: radius.xl, borderTopRightRadius: radius.xl, width: '100%', maxWidth: 640, alignSelf: 'center'},
  head: {flexDirection: 'row', alignItems: 'center', paddingLeft: spacing.base, paddingRight: spacing.xs, paddingTop: spacing.xs},
  body: {paddingHorizontal: spacing.base, paddingBottom: spacing.md, gap: spacing.md},
  footer: {borderTopWidth: hairlineWidth, paddingHorizontal: spacing.base, paddingTop: spacing.sm, gap: spacing.sm},
  field: {gap: spacing.xs},
  input: {minHeight: 44, borderWidth: 1, borderRadius: radius.md, paddingHorizontal: spacing.md, fontSize: 16, fontFamily: fontFamilies.sansRegular},
  multiline: {minHeight: 96, textAlignVertical: 'top', paddingTop: spacing.sm},
  chips: {flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm},
  chip: {minHeight: 36, justifyContent: 'center', paddingHorizontal: spacing.md, borderRadius: radius.full, borderWidth: 1},
  section: {borderTopWidth: hairlineWidth, paddingHorizontal: spacing.base, paddingVertical: spacing.md, gap: spacing.sm},
  sectionHead: {flexDirection: 'row', alignItems: 'center', gap: spacing.sm},
  textAction: {minHeight: 44, minWidth: 44, justifyContent: 'center', alignItems: 'center', paddingHorizontal: spacing.xs},
  notice: {flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingHorizontal: spacing.base, paddingVertical: spacing.sm},
});
