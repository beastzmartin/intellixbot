import React from 'react';
import {
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
  type DimensionValue,
} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';

import {radius, spacing, useTheme} from '../theme';
import {useReducedMotion} from '../useReducedMotion';

import {Icon, type IconName} from './Icon';
import {IconButton} from './IconButton';
import {Text} from './Text';

export function Sheet({
  title,
  subtitle,
  onClose,
  children,
  footer,
  maxHeight = '85%',
  dismissDisabled = false,
}: {
  title: string;
  subtitle?: string | null | undefined;
  onClose: () => void;
  children: React.ReactNode;
  footer?: React.ReactNode;
  maxHeight?: DimensionValue;
  dismissDisabled?: boolean | undefined;
}): React.JSX.Element {
  const tokens = useTheme();
  const insets = useSafeAreaInsets();
  const reduced = useReducedMotion();
  const safeClose = dismissDisabled === true ? (): void => undefined : onClose;
  return (
    <Modal visible transparent animationType={reduced ? 'none' : 'fade'} onRequestClose={safeClose} statusBarTranslucent>
      <KeyboardAvoidingView
        style={[styles.backdrop, {backgroundColor: tokens.overlay}]}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <Pressable style={styles.flex} onPress={safeClose} accessibilityRole="button" accessibilityLabel="Close" />
        <View
          style={[
            styles.sheet,
            {backgroundColor: tokens.surface, maxHeight, paddingBottom: insets.bottom + spacing.sm},
          ]}
          accessibilityViewIsModal
        >
          <SheetGrabber />
          <View style={styles.head}>
            <View style={styles.titleCol}>
              <Text variant="headingSm" accessibilityRole="header" numberOfLines={2}>
                {title}
              </Text>
              {subtitle != null && subtitle !== '' && (
                <Text variant="bodySm" color="secondary" numberOfLines={2}>
                  {subtitle}
                </Text>
              )}
            </View>
            <IconButton icon="close" label="Close" onPress={safeClose} disabled={dismissDisabled === true} />
          </View>
          <ScrollView keyboardShouldPersistTaps="handled">{children}</ScrollView>
          {footer}
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

/** The small handle at the top of every sheet. Decorative. */
export function SheetGrabber(): React.JSX.Element {
  const tokens = useTheme();
  return (
    <View
      style={[styles.grabber, {backgroundColor: tokens.borderStrong}]}
      importantForAccessibility="no"
      accessibilityElementsHidden
    />
  );
}

export function SheetRow({
  label,
  detail,
  onPress,
  selected,
  danger,
  disabled,
  icon,
}: {
  label: string;
  detail?: string | undefined;
  onPress: () => void;
  selected?: boolean | undefined;
  danger?: boolean | undefined;
  disabled?: boolean | undefined;
  icon?: IconName | undefined;
}): React.JSX.Element {
  const tokens = useTheme();
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityState={{selected: selected === true, disabled: disabled === true}}
      accessibilityLabel={detail != null ? `${label}, ${detail}` : label}
      style={({pressed}) => [
        styles.row,
        {
          backgroundColor: pressed ? tokens.surfacePressed : 'transparent',
          opacity: disabled === true ? 0.4 : 1,
        },
      ]}
    >
      {icon != null && (
        <Icon
          name={icon}
          color={danger === true ? tokens.semanticDanger : selected === true ? tokens.brandPrimary : tokens.textSecondary}
          size={20}
        />
      )}
      <Text variant="bodyMd" color={danger === true ? 'danger' : selected === true ? 'brand' : 'primary'} style={styles.flex}>
        {label}
      </Text>
      {detail != null && (
        <Text variant="bodySm" color="muted">
          {detail}
        </Text>
      )}
      {selected === true && <Icon name="check" color={tokens.brandPrimary} />}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  flex: {flex: 1},
  backdrop: {flex: 1, justifyContent: 'flex-end'},
  sheet: {
    borderTopLeftRadius: radius.xl,
    borderTopRightRadius: radius.xl,
    width: '100%',
    maxWidth: 640,
    alignSelf: 'center',
  },
  grabber: {alignSelf: 'center', width: 36, height: 4, borderRadius: 2, marginTop: spacing.sm},
  head: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingLeft: spacing.base,
    paddingRight: spacing.xs,
    paddingVertical: spacing.xs,
    gap: spacing.sm,
  },
  titleCol: {flex: 1, gap: 2},
  row: {flexDirection: 'row', alignItems: 'center', gap: spacing.md, minHeight: 48, paddingHorizontal: spacing.base},
});
