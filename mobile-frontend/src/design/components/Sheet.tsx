/**
 * Bottom sheet for menus, filters and quick actions, plus its option row.
 *
 * A grabber marks it as a sheet, the backdrop and Android Back close it, and
 * it fades in (no animation when Reduce Motion is on). Width is capped so it reads as a
 * sheet on tablets and the web preview.
 */

import React from 'react';
import {Modal, Pressable, ScrollView, StyleSheet, View} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';

import {radius, sizes, spacing, useTheme} from '../theme';
import {useReducedMotion} from '../useReducedMotion';

import {Icon, type IconName} from './Icon';
import {IconButton} from './IconButton';
import {Text} from './Text';

export function Sheet({title, onClose, children, footer}: {title: string; onClose: () => void; children: React.ReactNode; footer?: React.ReactNode}): React.JSX.Element {
  const tokens = useTheme();
  const insets = useSafeAreaInsets();
  const reduced = useReducedMotion();
  return (
    <Modal visible transparent animationType={reduced ? 'none' : 'fade'} onRequestClose={onClose} statusBarTranslucent>
      <View style={[styles.backdrop, {backgroundColor: tokens.overlay}]}>
        <Pressable style={styles.flex} onPress={onClose} accessibilityRole="button" accessibilityLabel="Close" />
        <View style={[styles.sheet, {backgroundColor: tokens.surface, paddingBottom: insets.bottom + spacing.sm}]} accessibilityViewIsModal>
          <SheetGrabber />
          <View style={styles.head}>
            <Text variant="headingSm" accessibilityRole="header" numberOfLines={1} style={styles.flex}>
              {title}
            </Text>
            <IconButton icon="close" label="Close" onPress={onClose} />
          </View>
          <ScrollView keyboardShouldPersistTaps="handled">{children}</ScrollView>
          {footer}
        </View>
      </View>
    </Modal>
  );
}

/** The small handle at the top of every sheet. Decorative. */
export function SheetGrabber(): React.JSX.Element {
  const tokens = useTheme();
  return <View style={[styles.grabber, {backgroundColor: tokens.borderStrong}]} importantForAccessibility="no" accessibilityElementsHidden />;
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
      style={({pressed}) => [styles.row, {backgroundColor: pressed ? tokens.surfacePressed : 'transparent', opacity: disabled === true ? 0.4 : 1}]}
    >
      {icon != null && <Icon name={icon} color={danger === true ? tokens.semanticDanger : tokens.textSecondary} size={sizes.icon.md} />}
      <Text variant="bodyMd" color={danger === true ? 'danger' : 'primary'} style={styles.flex}>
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
  sheet: {maxHeight: '82%', borderTopLeftRadius: radius.xl, borderTopRightRadius: radius.xl, width: '100%', maxWidth: 640, alignSelf: 'center'},
  grabber: {alignSelf: 'center', width: 36, height: 4, borderRadius: 2, marginTop: spacing.sm},
  head: {flexDirection: 'row', alignItems: 'center', paddingLeft: spacing.base, paddingRight: spacing.xs},
  row: {flexDirection: 'row', alignItems: 'center', gap: spacing.md, minHeight: 48, paddingHorizontal: spacing.base},
});
