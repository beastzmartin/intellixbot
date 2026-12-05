import React, {createContext, useContext} from 'react';
import {Pressable, StyleSheet, View, type PressableProps} from 'react-native';

import {hairlineWidth, radius, sizes, spacing, useTheme} from '../theme';
import {fontFamilies} from '../typography';

import {Icon, type IconName} from './Icon';
import {Text} from './Text';

/**
 * Where a row sits decides its chrome:
 *  - 'plain'   full-width list: own surface and hairline under each row;
 *  - 'grouped' inside a ListGroup: the group draws the surface and separators;
 *  - 'inset'   inside a Panel: no side padding, hairline between rows only.
 */
export type RowPlacement = 'plain' | 'grouped' | 'inset';
export const RowPlacementContext = createContext<RowPlacement>('plain');

interface ListRowProps extends Omit<PressableProps, 'children' | 'style'> {
  title: string;
  subtitle?: string | null | undefined;
  /** Right-aligned detail; rendered in JetBrains Mono with tabular numerals. */
  meta?: string | null | undefined;
  /** Leading icon from the shared set, drawn in the secondary text colour. */
  icon?: IconName | undefined;
  /** Leading element (avatar, status mark) when an icon is not enough. */
  leading?: React.ReactNode;
  trailing?: React.ReactNode;
  showChevron?: boolean;
  destructive?: boolean;
}

/** Graphite list row: hairline separator, 48pt minimum target, large-text safe. */
export function ListRow({title, subtitle, meta, icon, leading, trailing, showChevron, destructive, onPress, disabled, ...rest}: ListRowProps): React.JSX.Element {
  const tokens = useTheme();
  const placement = useContext(RowPlacementContext);
  const chrome =
    placement === 'plain'
      ? {borderBottomWidth: hairlineWidth, borderBottomColor: tokens.hairline, backgroundColor: tokens.surface, paddingHorizontal: spacing.base}
      : placement === 'inset'
        ? {borderBottomWidth: hairlineWidth, borderBottomColor: tokens.hairline, paddingHorizontal: 0}
        : {paddingHorizontal: spacing.base};
  const content = (pressed: boolean): React.JSX.Element => (
    <View style={[styles.row, chrome, pressed && {backgroundColor: tokens.surfacePressed}]}>
      {icon != null && (
        <View style={styles.lead}>
          <Icon name={icon} color={destructive === true ? tokens.semanticDanger : tokens.textSecondary} size={sizes.icon.md} />
        </View>
      )}
      {leading}
      <View style={styles.text}>
        <Text variant="labelMd" color={destructive === true ? 'danger' : 'primary'} numberOfLines={2}>
          {title}
        </Text>
        {subtitle != null && subtitle !== '' && (
          <Text variant="bodySm" color="secondary" numberOfLines={2}>
            {subtitle}
          </Text>
        )}
      </View>
      {meta != null && meta !== '' && (
        <Text variant="bodySm" color="muted" style={styles.meta}>
          {meta}
        </Text>
      )}
      {trailing}
      {showChevron === true && <Icon name="chevron-right" color={tokens.textMuted} size={14} />}
    </View>
  );
  if (onPress == null) {
    return content(false);
  }
  return (
    <Pressable accessibilityRole="button" accessibilityState={{disabled: disabled === true}} onPress={onPress} disabled={disabled} style={disabled === true ? styles.disabled : null} {...rest}>
      {({pressed}) => content(pressed)}
    </Pressable>
  );
}

/**
 * Rounded surface holding related rows (settings, menus, detail facts), with
 * an optional small heading above and a footnote below. No card inside a card.
 */
export function ListGroup({title, footer, children}: {title?: string | null | undefined; footer?: string | null | undefined; children: React.ReactNode}): React.JSX.Element {
  const tokens = useTheme();
  const rows = React.Children.toArray(children).filter(Boolean);
  return (
    <View style={styles.group}>
      {title != null && title !== '' && (
        <Text variant="labelSm" color="secondary" accessibilityRole="header" style={styles.groupNote}>
          {title}
        </Text>
      )}
      <View style={[styles.groupList, {backgroundColor: tokens.surface, borderColor: tokens.borderSubtle}]}>
        <RowPlacementContext.Provider value="grouped">
          {rows.map((row, i) => (
            <View key={i} style={i > 0 ? {borderTopWidth: hairlineWidth, borderTopColor: tokens.hairline} : null}>
              {row}
            </View>
          ))}
        </RowPlacementContext.Provider>
      </View>
      {footer != null && footer !== '' && (
        <Text variant="bodySm" color="muted" style={styles.groupNote}>
          {footer}
        </Text>
      )}
    </View>
  );
}

export function SectionHeader({title, meta}: {title: string; meta?: string | null}): React.JSX.Element {
  const tokens = useTheme();
  return (
    <View style={[styles.section, {backgroundColor: tokens.canvas}]} accessibilityRole="header">
      <Text variant="labelSm" color="secondary">
        {title}
      </Text>
      {meta != null && (
        <Text variant="labelSm" color="muted" style={styles.meta}>
          {meta}
        </Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 48,
    paddingVertical: spacing.md,
    gap: spacing.md,
  },
  lead: {width: sizes.icon.md, alignItems: 'center'},
  text: {flex: 1, gap: 2},
  meta: {fontFamily: fontFamilies.monoRegular, fontVariant: ['tabular-nums']},
  disabled: {opacity: 0.45},
  section: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.base,
    paddingTop: spacing.lg,
    paddingBottom: spacing.sm,
  },
  group: {gap: spacing.sm},
  groupNote: {paddingHorizontal: spacing.xs},
  groupList: {borderWidth: hairlineWidth, borderRadius: radius.lg, overflow: 'hidden'},
});
