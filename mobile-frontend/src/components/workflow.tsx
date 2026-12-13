/**
 * @deprecated Prefer `src/design/components/{Sheet,TextField,Chip,Button}` directly.
 * Shared compatibility wrapper for existing Approvals & Ideas flows; routes
 * modals through `design/components/Modal` (`useReducedMotion`) and safe-area insets.
 */

import React from 'react';
import {KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, View, type TextInputProps} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';

import {Chip} from '../design/components/Chip';
import {Icon, type IconName} from '../design/components/Icon';
import {IconButton} from '../design/components/IconButton';
import {Modal} from '../design/components/Modal';
import {SheetGrabber} from '../design/components/Sheet';
import {Text} from '../design/components/Text';
import {TextField} from '../design/components/TextField';
import {hairlineWidth, radius, sizes, spacing, useTheme} from '../design/theme';

export const MAX_COLUMN = 720;

/** @deprecated Use `Sheet` from `src/design/components/Sheet`. */
export function FormSheet({title, onClose, children, footer, busy}: {title: string; onClose: () => void; children: React.ReactNode; footer?: React.ReactNode; busy?: boolean}): React.JSX.Element {
  const tokens = useTheme();
  const insets = useSafeAreaInsets();
  const close = busy === true ? (): void => undefined : onClose;
  return (
    <Modal visible transparent animationType="slide" onRequestClose={close} statusBarTranslucent>
      <KeyboardAvoidingView style={[styles.backdrop, {backgroundColor: tokens.overlay}]} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <Pressable style={styles.flex} onPress={close} accessibilityLabel="Dismiss" />
        <View style={[styles.sheet, {backgroundColor: tokens.surface, paddingBottom: insets.bottom + spacing.sm}]} accessibilityViewIsModal>
          <SheetGrabber />
          <View style={styles.head}>
            <Text variant="headingSm" accessibilityRole="header" style={styles.flex} numberOfLines={2}>
              {title}
            </Text>
            <IconButton icon="close" label="Close" onPress={close} disabled={busy === true} />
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

/** @deprecated Use `TextField` from `src/design/components/TextField`. */
export function Field({label, error, ...rest}: TextInputProps & {label: string; error?: string | null}): React.JSX.Element {
  return <TextField label={label} error={error} tone="canvas" {...rest} />;
}

/** @deprecated Use `Chip` from `src/design/components/Chip`. */
export function Chips<T extends string>({options, value, onChange, label}: {options: ReadonlyArray<{value: T; label: string}>; value: T; onChange: (v: T) => void; label?: string}): React.JSX.Element {
  return (
    <View style={styles.field}>
      {label != null && (
        <Text variant="labelSm" color="secondary">
          {label}
        </Text>
      )}
      <View style={styles.chips}>
        {options.map(o => (
          <Chip key={o.value} label={o.label} selected={o.value === value} onPress={() => onChange(o.value)} />
        ))}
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
  const tokens = useTheme();
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{disabled: disabled === true, ...(selected != null ? {selected} : {})}}
      style={({pressed}) => [styles.textAction, {opacity: disabled === true ? 0.4 : 1, backgroundColor: pressed ? tokens.surfacePressed : 'transparent'}]}
    >
      <Text variant="labelMd" color={danger === true ? 'danger' : 'brand'}>
        {label}
      </Text>
    </Pressable>
  );
}

const NOTICE_ICONS: Record<'info' | 'warning' | 'danger' | 'success', IconName> = {
  info: 'info',
  warning: 'alert',
  danger: 'alert',
  success: 'check-circle',
};

/** One line of inline feedback, announced to screen readers with semantic icon + WCAG AA text contrast. */
export function Notice({tone, text, children}: {tone: 'info' | 'warning' | 'danger' | 'success'; text: string; children?: React.ReactNode}): React.JSX.Element {
  const tokens = useTheme();
  const bg = {info: tokens.semanticInfoSurface, warning: tokens.semanticWarningSurface, danger: tokens.semanticDangerSurface, success: tokens.semanticSuccessSurface}[tone];
  const fg = {info: tokens.semanticInfo, warning: tokens.semanticWarning, danger: tokens.semanticDanger, success: tokens.semanticSuccess}[tone];
  return (
    <View style={[styles.notice, {backgroundColor: bg}]} accessibilityLiveRegion="polite">
      <Icon name={NOTICE_ICONS[tone]} color={fg} size={16} />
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
  sheet: {maxHeight: '90%', borderTopLeftRadius: radius['2xl'], borderTopRightRadius: radius['2xl'], width: '100%', maxWidth: sizes.maxContent, alignSelf: 'center'},
  head: {flexDirection: 'row', alignItems: 'center', paddingLeft: spacing.base, paddingRight: spacing.xs, paddingTop: spacing.xs},
  body: {paddingHorizontal: spacing.base, paddingBottom: spacing.md, gap: spacing.md},
  footer: {borderTopWidth: hairlineWidth, paddingHorizontal: spacing.base, paddingTop: spacing.sm, gap: spacing.sm},
  field: {gap: spacing.xs},
  chips: {flexDirection: 'row', flexWrap: 'wrap', columnGap: spacing.sm},
  section: {borderTopWidth: hairlineWidth, paddingHorizontal: spacing.base, paddingVertical: spacing.md, gap: spacing.sm},
  sectionHead: {flexDirection: 'row', alignItems: 'center', gap: spacing.sm},
  textAction: {minHeight: sizes.touch, minWidth: sizes.touch, justifyContent: 'center', alignItems: 'center', paddingHorizontal: spacing.sm, borderRadius: radius.md},
  notice: {flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingHorizontal: spacing.base, paddingVertical: spacing.sm},
});
