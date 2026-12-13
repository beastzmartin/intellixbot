import React from 'react';
import {Pressable, StyleSheet, Switch, View} from 'react-native';

import {Button} from '../design/components/Button';
import {Chip} from '../design/components/Chip';
import {Icon, type IconName} from '../design/components/Icon';
import {Sheet} from '../design/components/Sheet';
import {Text} from '../design/components/Text';
import {hairlineWidth, radius, sizes, spacing, useTheme} from '../design/theme';

const NOTICE_ICONS: Record<'info' | 'warning' | 'danger' | 'success', IconName> = {
  info: 'info',
  warning: 'alert',
  danger: 'alert',
  success: 'check-circle',
};

/** Inline semantic banner announced to screen readers without extra card border chrome. */
export function Notice({
  tone,
  text,
  children,
}: {
  tone: 'info' | 'warning' | 'danger' | 'success';
  text: string;
  children?: React.ReactNode;
}): React.JSX.Element {
  const tokens = useTheme();
  const bg = {
    info: tokens.semanticInfoSurface,
    warning: tokens.semanticWarningSurface,
    danger: tokens.semanticDangerSurface,
    success: tokens.semanticSuccessSurface,
  }[tone];
  const fg = {
    info: tokens.semanticInfo,
    warning: tokens.semanticWarning,
    danger: tokens.semanticDanger,
    success: tokens.semanticSuccess,
  }[tone];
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

/** Flat titled detail block separated by a hairline instead of nested cards. */
export function FlatSection({
  title,
  trailing,
  children,
}: {
  title: string;
  trailing?: React.ReactNode;
  children: React.ReactNode;
}): React.JSX.Element {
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

/** Wrapped group of labeled filter chips built on `design/components/Chip`. */
export function ChipGroup<T extends string>({
  options,
  value,
  onChange,
  label,
  disabled,
}: {
  options: ReadonlyArray<{value: T; label: string}>;
  value: T | null;
  onChange: (v: T) => void;
  label?: string | undefined;
  disabled?: boolean | undefined;
}): React.JSX.Element {
  return (
    <View style={styles.field}>
      {label != null && (
        <Text variant="labelSm" color="secondary">
          {label}
        </Text>
      )}
      <View style={styles.chips} accessibilityRole="radiogroup" accessibilityLabel={label}>
        {options.map(o => (
          <Chip
            key={o.value}
            label={o.label}
            role="radio"
            selected={o.value === value}
            disabled={disabled === true}
            onPress={() => onChange(o.value)}
          />
        ))}
      </View>
    </View>
  );
}

/** Accessible 48pt+ toggle row built on native Switch + Graphite tokens. */
export function ToggleRow({
  label,
  value,
  onChange,
  disabled,
  detail,
}: {
  label: string;
  value: boolean;
  onChange: (v: boolean) => void;
  disabled?: boolean | undefined;
  detail?: string | null | undefined;
}): React.JSX.Element {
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
      <Switch
        value={value}
        onValueChange={onChange}
        disabled={disabled}
        accessibilityLabel={label}
        trackColor={{true: tokens.brandFill, false: tokens.borderStrong}}
      />
    </View>
  );
}

/** Form sheet built directly on Graphite `Sheet` with optional sticky action footer. */
export function ActionSheetModal({
  visible = true,
  title,
  onClose,
  actionLabel,
  onAction,
  busy,
  children,
}: {
  visible?: boolean | undefined;
  title: string;
  onClose: () => void;
  actionLabel?: string | undefined;
  onAction?: (() => void) | undefined;
  busy?: boolean | undefined;
  children: React.ReactNode;
}): React.JSX.Element | null {
  const tokens = useTheme();
  if (!visible) {
    return null;
  }
  return (
    <Sheet
      title={title}
      onClose={onClose}
      dismissDisabled={busy === true}
      maxHeight="90%"
      footer={
        actionLabel != null && onAction != null ? (
          <View style={[styles.sheetFooter, {borderTopColor: tokens.hairline}]}>
            <Button
              label={busy === true ? 'Saving…' : actionLabel}
              size="lg"
              loading={busy === true}
              onPress={onAction}
            />
          </View>
        ) : undefined
      }
    >
      <View style={styles.sheetBody}>{children}</View>
    </Sheet>
  );
}

/** Compact 48pt inline action link with press highlight. */
export function TextAction({
  label,
  onPress,
  disabled,
  danger,
  selected,
  accessibilityLabel,
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean | undefined;
  danger?: boolean | undefined;
  selected?: boolean | undefined;
  accessibilityLabel?: string | undefined;
}): React.JSX.Element {
  const tokens = useTheme();
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{disabled: disabled === true, ...(selected != null ? {selected} : {})}}
      style={({pressed}) => [
        styles.textAction,
        {
          opacity: disabled === true ? 0.4 : 1,
          backgroundColor: pressed ? tokens.surfacePressed : 'transparent',
        },
      ]}
    >
      <Text variant="labelMd" color={danger === true ? 'danger' : 'brand'}>
        {label}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  flex: {flex: 1},
  notice: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.base,
    paddingVertical: spacing.sm,
  },
  section: {
    borderTopWidth: hairlineWidth,
    paddingHorizontal: spacing.base,
    paddingVertical: spacing.md,
    gap: spacing.sm,
  },
  sectionHead: {flexDirection: 'row', alignItems: 'center', gap: spacing.sm},
  field: {gap: spacing.xs},
  chips: {flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs},
  textAction: {
    minHeight: sizes.touch,
    minWidth: sizes.touch,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: spacing.sm,
    borderRadius: radius.md,
  },
  toggle: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: sizes.control.md,
    gap: spacing.md,
  },
  sheetBody: {
    paddingHorizontal: spacing.base,
    paddingBottom: spacing.md,
    gap: spacing.md,
  },
  sheetFooter: {
    borderTopWidth: hairlineWidth,
    paddingHorizontal: spacing.base,
    paddingTop: spacing.sm,
  },
});
