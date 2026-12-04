/**
 * Account & Security Center kit: flat grouped rows on the Graphite surfaces
 * (hairline separators, no cards inside cards), status text that never relies
 * on colour alone, an action sheet, a searchable picker and skeletons.
 */

import React, {useState} from 'react';
import {FlatList, KeyboardAvoidingView, Modal, Platform, Pressable, RefreshControl, ScrollView, StyleSheet, TextInput, View} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';

import {Text, type TextColor} from '../../design/components/Text';
import {hairlineWidth, radius, spacing, useTheme} from '../../design/theme';
import {useReducedMotion} from '../../navigation/useReducedMotion';

import {AccountIcon, type AccountIconName} from './icons';
import {searchOptions} from './logic';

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
        refreshControl={onRefresh != null ? <RefreshControl refreshing={refreshing === true} onRefresh={onRefresh} /> : undefined}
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

/** A word plus a mark whose shape differs per tone, so colour is never the only signal. */
export function Status({tone, label}: {tone: Tone; label: string}): React.JSX.Element {
  return (
    <Text variant="labelSm" color={TONE_COLOR[tone]}>
      {tone === 'success' ? '✓ ' : tone === 'warning' || tone === 'danger' ? '! ' : ''}
      {label}
    </Text>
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
      {chevron === true && <View style={[styles.chevron, {borderColor: tokens.textMuted}]} accessibilityElementsHidden importantForAccessibility="no" />}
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
      style={({pressed}) => ({backgroundColor: pressed ? tokens.surfaceElevated : 'transparent', opacity: disabled === true ? 0.5 : 1})}
    >
      {body}
    </Pressable>
  );
}

/** Compact 44pt text action used at the end of a row. */
export function RowAction({label, onPress, disabled, destructive, accessibilityLabel}: {label: string; onPress: () => void; disabled?: boolean; destructive?: boolean; accessibilityLabel?: string}): React.JSX.Element {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{disabled: disabled === true}}
      disabled={disabled}
      onPress={onPress}
      style={({pressed}) => [styles.action, {opacity: disabled === true ? 0.4 : pressed ? 0.6 : 1}]}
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

/** Static placeholder rows (no shimmer, so reduced motion needs no special case). */
export function Skeleton({rows = 5}: {rows?: number}): React.JSX.Element {
  const tokens = useTheme();
  return (
    <View style={[styles.page, styles.column]} accessibilityLabel="Loading">
      <View style={[styles.list, {backgroundColor: tokens.surface, borderColor: tokens.borderSubtle}]}>
        {Array.from({length: rows}, (_, i) => (
          <View key={i} style={styles.row}>
            <View style={[styles.bone, {width: 18, height: 18, backgroundColor: tokens.surfaceElevated}]} />
            <View style={styles.rowText}>
              <View style={[styles.bone, {width: '45%', height: 12, backgroundColor: tokens.surfaceElevated}]} />
              <View style={[styles.bone, {width: '70%', height: 10, backgroundColor: tokens.surfaceElevated}]} />
            </View>
          </View>
        ))}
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

/** Bottom sheet of actions. Choosing one closes the sheet; confirmation is the caller's dialog. */
export function ActionSheet({visible, title, items, onClose}: {visible: boolean; title: string; items: ReadonlyArray<SheetItem>; onClose: () => void}): React.JSX.Element {
  const tokens = useTheme();
  const insets = useSafeAreaInsets();
  const reduced = useReducedMotion();
  return (
    <Modal visible={visible} transparent animationType={reduced ? 'none' : 'slide'} onRequestClose={onClose}>
      <Pressable style={[styles.flex, {backgroundColor: tokens.overlay}]} accessibilityLabel="Close menu" onPress={onClose} />
      <View style={[styles.sheet, {backgroundColor: tokens.surface, paddingBottom: insets.bottom + spacing.sm}]}>
        <View style={styles.column}>
          <Text variant="labelSm" color="secondary" accessibilityRole="header" style={styles.sheetTitle}>
            {title}
          </Text>
          {items.map(item => (
            <Row
              key={item.label}
              label={item.label}
              detail={item.detail}
              destructive={item.destructive === true}
              onPress={() => {
                onClose();
                item.onPress();
              }}
            />
          ))}
          <Row label="Cancel" onPress={onClose} />
        </View>
      </View>
    </Modal>
  );
}

export function SearchPicker({visible, title, options, value, onSelect, onClose}: {
  visible: boolean;
  title: string;
  options: ReadonlyArray<{value: string; label: string}>;
  value: string;
  onSelect: (value: string) => void;
  onClose: () => void;
}): React.JSX.Element {
  const tokens = useTheme();
  const insets = useSafeAreaInsets();
  const reduced = useReducedMotion();
  const [query, setQuery] = useState('');
  const close = (): void => {
    setQuery('');
    onClose();
  };
  return (
    <Modal visible={visible} animationType={reduced ? 'none' : 'slide'} presentationStyle="pageSheet" onRequestClose={close}>
      <KeyboardAvoidingView style={[styles.flex, {backgroundColor: tokens.canvas, paddingTop: Platform.OS === 'android' ? insets.top : spacing.sm}]} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <View style={[styles.column, styles.flex]}>
          <View style={styles.pickerHead}>
            <Text variant="headingSm" accessibilityRole="header" style={styles.rowText}>
              {title}
            </Text>
            <RowAction label="Close" onPress={close} />
          </View>
          <TextInput
            value={query}
            onChangeText={setQuery}
            placeholder="Search"
            placeholderTextColor={tokens.textMuted}
            accessibilityLabel={`Search ${title.toLowerCase()}`}
            autoCorrect={false}
            style={[styles.input, styles.search, {color: tokens.textPrimary, borderColor: tokens.borderDefault, backgroundColor: tokens.surface}]}
          />
          <FlatList
            data={searchOptions(options, query)}
            keyExtractor={o => o.value}
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={{paddingBottom: insets.bottom + spacing.xl}}
            ListEmptyComponent={<Message tone="neutral" text="No matches." />}
            renderItem={({item}) => (
              <Row
                label={item.label}
                trailing={item.value === value ? <Status tone="neutral" label="Selected" /> : null}
                accessibilityLabel={`${item.label}${item.value === value ? ', selected' : ''}`}
                onPress={() => {
                  onSelect(item.value);
                  close();
                }}
              />
            )}
          />
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

export function PasswordField({label, value, onChangeText, isNew, error}: {label: string; value: string; onChangeText: (v: string) => void; isNew?: boolean; error?: string | null}): React.JSX.Element {
  const tokens = useTheme();
  const [shown, setShown] = useState(false);
  return (
    <View style={styles.field}>
      <Text variant="labelSm" color="secondary">
        {label}
      </Text>
      <View style={[styles.input, styles.inline, {borderColor: error != null ? tokens.semanticDanger : tokens.borderDefault, backgroundColor: tokens.surface}]}>
        <TextInput
          value={value}
          onChangeText={onChangeText}
          secureTextEntry={!shown}
          autoCapitalize="none"
          autoCorrect={false}
          textContentType={isNew === true ? 'newPassword' : 'password'}
          autoComplete={isNew === true ? 'new-password' : 'current-password'}
          accessibilityLabel={label}
          style={[styles.inputText, {color: tokens.textPrimary}]}
        />
        <RowAction label={shown ? 'Hide' : 'Show'} accessibilityLabel={`${shown ? 'Hide' : 'Show'} ${label.toLowerCase()}`} onPress={() => setShown(s => !s)} />
      </View>
      <Message tone="danger" text={error ?? null} />
    </View>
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
  chevron: {width: 8, height: 8, borderTopWidth: 1.5, borderRightWidth: 1.5, transform: [{rotate: '45deg'}]},
  action: {minHeight: 44, minWidth: 44, alignItems: 'center', justifyContent: 'center', paddingHorizontal: spacing.xs},
  bone: {borderRadius: radius.sm, marginVertical: 3},
  sheet: {borderTopLeftRadius: radius.xl, borderTopRightRadius: radius.xl, paddingTop: spacing.sm},
  sheetTitle: {paddingHorizontal: spacing.base, paddingTop: spacing.sm},
  pickerHead: {flexDirection: 'row', alignItems: 'center', paddingHorizontal: spacing.base},
  field: {gap: spacing.xs},
  input: {minHeight: 44, borderWidth: 1, borderRadius: radius.md, paddingHorizontal: spacing.md},
  search: {marginHorizontal: spacing.base, fontSize: 16},
  inline: {flexDirection: 'row', alignItems: 'center', paddingRight: spacing.xs},
  inputText: {flex: 1, fontSize: 16, minHeight: 42},
});
