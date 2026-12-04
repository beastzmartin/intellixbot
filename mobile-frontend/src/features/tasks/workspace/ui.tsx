/**
 * Small building blocks of the Tasks workspace. Icons are plain Views (the app
 * ships no icon library), one stroke weight, coloured by their text role.
 */

import React from 'react';
import {Image, Modal, Pressable, ScrollView, StyleSheet, View} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';

import {Text} from '../../../design/components/Text';
import {radius, spacing, useTheme} from '../../../design/theme';

import {initials} from './logic';

export type IconName = 'search' | 'filter' | 'list' | 'board' | 'plus' | 'more' | 'check' | 'chevron-down' | 'chevron-right' | 'close' | 'calendar';

export function Icon({name, color, size = 18}: {name: IconName; color: string; size?: number}): React.JSX.Element {
  const s = size;
  const w = 1.5;
  const line = (width: number, extra?: object): React.JSX.Element => <View style={[{width, height: w, backgroundColor: color, borderRadius: w}, extra]} />;
  let body: React.JSX.Element;
  switch (name) {
    case 'search':
      body = (
        <View style={{width: s, height: s}}>
          <View style={{width: s * 0.66, height: s * 0.66, borderRadius: s, borderWidth: w, borderColor: color, position: 'absolute', top: 1, left: 1}} />
          {line(s * 0.34, {position: 'absolute', right: 0, bottom: s * 0.16, transform: [{rotate: '45deg'}]})}
        </View>
      );
      break;
    case 'filter':
      body = (
        <View style={{alignItems: 'center', gap: s * 0.16}}>
          {line(s * 0.85)}
          {line(s * 0.55)}
          {line(s * 0.25)}
        </View>
      );
      break;
    case 'list':
      body = (
        <View style={{gap: s * 0.2}}>
          {line(s * 0.85)}
          {line(s * 0.85)}
          {line(s * 0.85)}
        </View>
      );
      break;
    case 'board':
      body = (
        <View style={{flexDirection: 'row', gap: 2, height: s * 0.8}}>
          {[1, 0.65, 0.85].map((h, i) => (
            <View key={i} style={{width: s * 0.24, height: s * 0.8 * h, borderWidth: w, borderColor: color, borderRadius: 2}} />
          ))}
        </View>
      );
      break;
    case 'plus':
      body = (
        <View style={{width: s, height: s, alignItems: 'center', justifyContent: 'center'}}>
          {line(s * 0.8)}
          {line(s * 0.8, {position: 'absolute', transform: [{rotate: '90deg'}]})}
        </View>
      );
      break;
    case 'more':
      body = (
        <View style={{flexDirection: 'row', gap: 3}}>
          {[0, 1, 2].map(i => (
            <View key={i} style={{width: 3.5, height: 3.5, borderRadius: 2, backgroundColor: color}} />
          ))}
        </View>
      );
      break;
    case 'check':
      body = <View style={{width: s * 0.62, height: s * 0.34, borderLeftWidth: 2, borderBottomWidth: 2, borderColor: color, transform: [{rotate: '-45deg'}], marginTop: -s * 0.1}} />;
      break;
    case 'chevron-down':
    case 'chevron-right':
      body = <View style={{width: s * 0.38, height: s * 0.38, borderRightWidth: w, borderBottomWidth: w, borderColor: color, transform: [{rotate: name === 'chevron-down' ? '45deg' : '-45deg'}]}} />;
      break;
    case 'close':
      body = (
        <View style={{width: s, height: s, alignItems: 'center', justifyContent: 'center'}}>
          {line(s * 0.7, {position: 'absolute', transform: [{rotate: '45deg'}]})}
          {line(s * 0.7, {position: 'absolute', transform: [{rotate: '-45deg'}]})}
        </View>
      );
      break;
    case 'calendar':
      body = (
        <View style={{width: s * 0.82, height: s * 0.8, borderWidth: w, borderColor: color, borderRadius: 3}}>
          <View style={{height: w, backgroundColor: color, marginTop: s * 0.18}} />
        </View>
      );
      break;
  }
  return (
    <View style={{width: s, height: s, alignItems: 'center', justifyContent: 'center'}} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
      {body}
    </View>
  );
}

export function IconButton({icon, label, onPress, active, color}: {icon: IconName; label: string; onPress: () => void; active?: boolean; color?: string}): React.JSX.Element {
  const tokens = useTheme();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={active != null ? {selected: active} : {}}
      style={({pressed}) => [styles.iconButton, {backgroundColor: pressed || active === true ? tokens.surfaceElevated : 'transparent'}]}
    >
      <Icon name={icon} color={color ?? (active === true ? tokens.brandPrimary : tokens.textSecondary)} />
    </Pressable>
  );
}

/** Round completion control: 22pt mark inside a 44pt target. */
export function CompletionCircle({done, onPress, disabled, title, tint}: {done: boolean; onPress: () => void; disabled?: boolean; title: string; tint?: string | undefined}): React.JSX.Element {
  const tokens = useTheme();
  const ring = tint ?? tokens.textMuted;
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="checkbox"
      accessibilityState={{checked: done, disabled: disabled === true}}
      accessibilityLabel={done ? `Reopen ${title}` : `Complete ${title}`}
      style={styles.circleHit}
    >
      <View style={[styles.circle, {borderColor: done ? tokens.brandPrimary : ring, backgroundColor: done ? tokens.brandPrimary : 'transparent', opacity: disabled === true && !done ? 0.4 : 1}]}>
        {done && <Icon name="check" color={tokens.textOnBrand} size={14} />}
      </View>
    </Pressable>
  );
}

export function Avatar({name, url, size = 24}: {name: string | null | undefined; url?: string | null | undefined; size?: number}): React.JSX.Element {
  const tokens = useTheme();
  const box = {width: size, height: size, borderRadius: size / 2};
  // Only absolute https images are public; anything else needs the signed download path, so show initials.
  if (url != null && url.startsWith('https://')) {
    return <Image source={{uri: url}} style={box} accessibilityLabel={name ?? 'Assignee'} />;
  }
  return (
    <View style={[box, styles.avatar, {backgroundColor: tokens.surfaceElevated}]} accessibilityLabel={name ?? 'Assignee'}>
      <Text variant="caption" color="secondary" style={{fontSize: size * 0.4, lineHeight: size * 0.55}}>
        {initials(name)}
      </Text>
    </View>
  );
}

export function Skeleton({rows = 8}: {rows?: number}): React.JSX.Element {
  const tokens = useTheme();
  const bar = {backgroundColor: tokens.surfaceElevated, borderRadius: radius.sm};
  return (
    <View accessibilityLabel="Loading tasks" accessibilityRole="progressbar">
      {Array.from({length: rows}).map((_, i) => (
        <View key={i} style={[styles.skeletonRow, {borderBottomColor: tokens.hairline}]}>
          <View style={styles.circleHit}>
            <View style={[styles.circle, {borderColor: tokens.surfaceElevated}]} />
          </View>
          <View style={styles.skeletonBody}>
            <View style={[bar, {height: 12, width: `${78 - (i % 3) * 14}%`}]} />
            <View style={[bar, {height: 8, width: `${40 - (i % 2) * 10}%`}]} />
          </View>
        </View>
      ))}
    </View>
  );
}

/** Bottom sheet used for menus, filters and quick actions. */
export function Sheet({title, onClose, children, footer}: {title: string; onClose: () => void; children: React.ReactNode; footer?: React.ReactNode}): React.JSX.Element {
  const tokens = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <Modal visible transparent animationType="fade" onRequestClose={onClose}>
      <View style={[styles.backdrop, {backgroundColor: tokens.overlay}]}>
        <Pressable style={styles.flex} onPress={onClose} accessibilityRole="button" accessibilityLabel="Close" />
        <View style={[styles.sheet, {backgroundColor: tokens.surface, paddingBottom: insets.bottom + spacing.sm}]} accessibilityViewIsModal>
          <View style={styles.sheetHead}>
            <Text variant="headingSm" numberOfLines={1} style={styles.flex}>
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

export function SheetRow({label, detail, onPress, selected, danger, disabled}: {label: string; detail?: string | undefined; onPress: () => void; selected?: boolean | undefined; danger?: boolean | undefined; disabled?: boolean | undefined}): React.JSX.Element {
  const tokens = useTheme();
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityState={{selected: selected === true, disabled: disabled === true}}
      accessibilityLabel={detail != null ? `${label}, ${detail}` : label}
      style={({pressed}) => [styles.sheetRow, {backgroundColor: pressed ? tokens.surfaceElevated : 'transparent', opacity: disabled === true ? 0.4 : 1}]}
    >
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

export function Toast({message, actionLabel, onAction}: {message: string; actionLabel?: string | undefined; onAction?: (() => void) | undefined}): React.JSX.Element {
  const tokens = useTheme();
  return (
    <View style={[styles.toast, {backgroundColor: tokens.textPrimary}]} accessibilityLiveRegion="polite" accessibilityRole="alert">
      <Text variant="bodySm" color="inverse" style={styles.flex} numberOfLines={3}>
        {message}
      </Text>
      {actionLabel != null && onAction != null && (
        <Pressable onPress={onAction} accessibilityRole="button" accessibilityLabel={actionLabel} style={styles.toastAction}>
          <Text variant="labelMd" color="inverse">
            {actionLabel}
          </Text>
        </Pressable>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  flex: {flex: 1},
  iconButton: {width: 44, height: 44, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center'},
  circleHit: {width: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center'},
  circle: {width: 20, height: 20, borderRadius: 10, borderWidth: 1.5, alignItems: 'center', justifyContent: 'center'},
  avatar: {alignItems: 'center', justifyContent: 'center'},
  skeletonRow: {flexDirection: 'row', alignItems: 'center', minHeight: 56, borderBottomWidth: StyleSheet.hairlineWidth, paddingLeft: spacing.xs},
  skeletonBody: {flex: 1, gap: spacing.sm, paddingRight: spacing.base},
  backdrop: {flex: 1, justifyContent: 'flex-end'},
  sheet: {maxHeight: '82%', borderTopLeftRadius: radius.xl, borderTopRightRadius: radius.xl, width: '100%', maxWidth: 640, alignSelf: 'center'},
  sheetHead: {flexDirection: 'row', alignItems: 'center', paddingLeft: spacing.base, paddingRight: spacing.xs, paddingTop: spacing.xs},
  sheetRow: {flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: 48, paddingHorizontal: spacing.base},
  toast: {position: 'absolute', left: spacing.base, right: spacing.base, bottom: spacing.base, borderRadius: radius.lg, flexDirection: 'row', alignItems: 'center', paddingLeft: spacing.base, paddingRight: spacing.xs, minHeight: 48, maxWidth: 560, alignSelf: 'center'},
  toastAction: {minWidth: 56, minHeight: 44, alignItems: 'center', justifyContent: 'center'},
});
