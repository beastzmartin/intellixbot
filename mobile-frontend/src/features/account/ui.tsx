/**
 * Account & Security Center kit: flat grouped rows on the Graphite surfaces
 * (hairline separators, no cards inside cards), status text with semantic
 * icons (never relying on colour alone), an action sheet, a searchable picker
 * and skeletons.
 */

import React, {useMemo, useState} from 'react';
import {KeyboardAvoidingView, Platform, Pressable, RefreshControl, ScrollView, StyleSheet, View} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';

import {ActionMenuSheet} from '../../design/components/ActionMenuSheet';
import {SearchableSelectSheet, type SelectOption} from '../../design/components/DateTimePickerSheet';
import {Icon, type IconName} from '../../design/components/Icon';
import {IconButton} from '../../design/components/IconButton';
import {SkeletonList} from '../../design/components/Skeleton';
import {Text, type TextColor} from '../../design/components/Text';
import {TextField} from '../../design/components/TextField';
import {hairlineWidth, radius, sizes, spacing, useTheme} from '../../design/theme';

import {AccountIcon, type AccountIconName} from './icons';

/** Tablets and wide windows keep a readable column. */
const MAX_WIDTH = 640;

export function Page({children, onRefresh, refreshing}: {children: React.ReactNode; onRefresh?: () => void; refreshing?: boolean}): React.JSX.Element {
  const tokens = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <KeyboardAvoidingView style={[styles.flex, {backgroundColor: tokens.canvas}]} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView
        contentContainerStyle={[styles.page, {paddingLeft: spacing.base + insets.left, paddingRight: spacing.base + insets.right}]}
        contentInsetAdjustmentBehavior="automatic"
        keyboardShouldPersistTaps="handled"
        refreshControl={onRefresh != null ? <RefreshControl refreshing={refreshing === true} onRefresh={onRefresh} tintColor={tokens.brandPrimary} /> : undefined}
      >
        <View style={styles.column}>{children}</View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

export function Group({title, footer, children}: {title?: string; footer?: string | null; children: React.ReactNode}): React.JSX.Element {
  const tokens = useTheme();
  const rows = React.Children.toArray(children).filter(Boolean);
  return (
    <View style={styles.group}>
      {title != null && (
        <Text variant="labelSm" color="secondary" accessibilityRole="header" style={styles.groupTitle}>
          {title}
        </Text>
      )}
      <View style={[styles.list, {backgroundColor: tokens.surface, borderColor: tokens.borderSubtle}]}>
        {rows.map((row, i) => (
          <View key={i} style={i > 0 ? {borderTopWidth: hairlineWidth, borderTopColor: tokens.hairline} : null}>
            {row}
          </View>
        ))}
      </View>
      {footer != null && footer !== '' && (
        <Text variant="caption" color="secondary" style={styles.groupTitle}>
          {footer}
        </Text>
      )}
    </View>
  );
}

export type Tone = 'neutral' | 'success' | 'warning' | 'danger';
const TONE_COLOR: Record<Tone, TextColor> = {neutral: 'secondary', success: 'success', warning: 'warning', danger: 'danger'};
const TONE_ICON: Record<Tone, IconName | null> = {neutral: null, success: 'check-circle', warning: 'alert', danger: 'alert'};

/** A word plus a semantic vector mark whose shape differs per tone, so colour is never the only signal. */
export function Status({tone, label}: {tone: Tone; label: string}): React.JSX.Element {
  const tokens = useTheme();
  const icon = TONE_ICON[tone];
  const color =
    tone === 'success'
      ? tokens.semanticSuccess
      : tone === 'warning'
        ? tokens.semanticWarning
        : tone === 'danger'
          ? tokens.semanticDanger
          : tokens.textSecondary;
  return (
    <View style={styles.statusRow}>
      {icon != null && <Icon name={icon} color={color} size={13} />}
      <Text variant="labelSm" color={TONE_COLOR[tone]}>
        {label}
      </Text>
    </View>
  );
}

export function Row({
  icon,
  label,
  detail,
  status,
  trailing,
  onPress,
  chevron,
  destructive,
  disabled,
  accessibilityLabel,
}: {
  icon?: AccountIconName;
  label: string;
  detail?: string | null | undefined;
  status?: {tone: Tone; label: string} | null;
  trailing?: React.ReactNode;
  onPress?: () => void;
  chevron?: boolean;
  destructive?: boolean;
  disabled?: boolean;
  accessibilityLabel?: string;
}): React.JSX.Element {
  const tokens = useTheme();
  const body = (
    <View style={styles.row}>
      {icon != null && (
        <View style={styles.iconBox}>
          <AccountIcon name={icon} color={destructive === true ? tokens.semanticDanger : tokens.textSecondary} />
        </View>
      )}
      <View style={styles.rowText}>
        <Text variant="bodyMd" color={destructive === true ? 'danger' : 'primary'}>
          {label}
        </Text>
        {detail != null && detail !== '' && (
          <Text variant="bodySm" color="secondary">
            {detail}
          </Text>
        )}
        {status != null && <Status tone={status.tone} label={status.label} />}
      </View>
      {trailing}
      {chevron === true && <Icon name="chevron-right" color={tokens.textMuted} size={14} />}
    </View>
  );
  if (onPress == null) {
    return body;
  }
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? [label, detail, status?.label].filter(Boolean).join(', ')}
      accessibilityState={{disabled: disabled === true}}
      disabled={disabled}
      onPress={onPress}
      style={({pressed}) => ({backgroundColor: pressed ? tokens.surfacePressed : 'transparent', opacity: disabled === true ? 0.5 : 1})}
    >
      {body}
    </Pressable>
  );
}

/** Compact 44pt text action used at the end of a row. */
export function RowAction({label, onPress, disabled, destructive, accessibilityLabel}: {label: string; onPress: () => void; disabled?: boolean; destructive?: boolean; accessibilityLabel?: string}): React.JSX.Element {
  const tokens = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{disabled: disabled === true}}
      disabled={disabled}
      onPress={onPress}
      style={({pressed}) => [
        styles.action,
        {opacity: disabled === true ? 0.4 : 1, backgroundColor: pressed ? tokens.surfacePressed : 'transparent'},
      ]}
    >
      <Text variant="labelMd" color={destructive === true ? 'danger' : 'brand'}>
        {label}
      </Text>
    </Pressable>
  );
}

export function Message({tone, text}: {tone: Tone; text: string | null}): React.JSX.Element | null {
  if (text == null) {
    return null;
  }
  return (
    <Text variant="bodySm" color={TONE_COLOR[tone]} accessibilityRole="alert" accessibilityLiveRegion="polite" style={styles.groupTitle}>
      {text}
    </Text>
  );
}

/** Animated Graphite skeleton rows respecting Reduce Motion. */
export function Skeleton({rows = 5}: {rows?: number}): React.JSX.Element {
  const tokens = useTheme();
  return (
    <View style={[styles.page, styles.column]}>
      <View style={[styles.list, {backgroundColor: tokens.surface, borderColor: tokens.borderSubtle}]}>
        <SkeletonList rows={rows} leading="square" label="Loading account section" />
      </View>
    </View>
  );
}

export interface SheetItem {
  label: string;
  detail?: string;
  destructive?: boolean;
  onPress: () => void;
}

/** Bottom sheet of actions routed through the shared ActionMenuSheet. */
export function ActionSheet({visible, title, items, onClose}: {visible: boolean; title: string; items: ReadonlyArray<SheetItem>; onClose: () => void}): React.JSX.Element | null {
  return (
    <ActionMenuSheet
      visible={visible}
      title={title}
      items={items.map(i => ({
        label: i.label,
        ...(i.detail != null ? {detail: i.detail} : {}),
        ...(i.destructive != null ? {destructive: i.destructive} : {}),
        onPress: i.onPress,
      }))}
      onClose={onClose}
    />
  );
}

export function SearchPicker({visible, title, options, value, onSelect, onClose}: {
  visible: boolean;
  title: string;
  options: ReadonlyArray<{value: string; label: string}>;
  value: string;
  onSelect: (value: string) => void;
  onClose: () => void;
}): React.JSX.Element | null {
  const mapped = useMemo<SelectOption[]>(() => options.map(o => ({value: o.value, label: o.label})), [options]);
  return (
    <SearchableSelectSheet
      visible={visible}
      title={title}
      searchPlaceholder={`Search ${title.toLowerCase()}`}
      options={mapped}
      selectedValue={value}
      onSelect={next => {
        if (next != null) {
          onSelect(next);
        }
      }}
      onClose={onClose}
    />
  );
}

export function PasswordField({label, value, onChangeText, isNew, error}: {label: string; value: string; onChangeText: (v: string) => void; isNew?: boolean; error?: string | null}): React.JSX.Element {
  const [shown, setShown] = useState(false);
  return (
    <TextField
      label={label}
      value={value}
      onChangeText={onChangeText}
      secureTextEntry={!shown}
      autoCapitalize="none"
      autoCorrect={false}
      textContentType={isNew === true ? 'newPassword' : 'password'}
      autoComplete={isNew === true ? 'new-password' : 'current-password'}
      error={error}
      trailing={
        <IconButton
          icon={shown ? 'eye-off' : 'eye'}
          label={`${shown ? 'Hide' : 'Show'} ${label.toLowerCase()}`}
          onPress={() => setShown(s => !s)}
        />
      }
    />
  );
}

const styles = StyleSheet.create({
  flex: {flex: 1},
  page: {padding: spacing.base, paddingBottom: spacing['3xl']},
  column: {width: '100%', maxWidth: MAX_WIDTH, alignSelf: 'center', gap: spacing.lg},
  group: {gap: spacing.sm},
  groupTitle: {paddingHorizontal: spacing.xs},
  list: {borderWidth: hairlineWidth, borderRadius: radius.lg, overflow: 'hidden'},
  row: {flexDirection: 'row', alignItems: 'center', minHeight: 52, paddingHorizontal: spacing.base, paddingVertical: spacing.sm, gap: spacing.md},
  iconBox: {width: 20, alignItems: 'center'},
  rowText: {flex: 1, gap: 2},
  statusRow: {flexDirection: 'row', alignItems: 'center', gap: spacing.xs},
  action: {minHeight: sizes.touch, minWidth: sizes.touch, alignItems: 'center', justifyContent: 'center', paddingHorizontal: spacing.xs, borderRadius: radius.md},
});
