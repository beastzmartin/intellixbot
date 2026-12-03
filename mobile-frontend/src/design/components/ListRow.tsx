import React from 'react';
import {Pressable, StyleSheet, View, type PressableProps} from 'react-native';

import {hairlineWidth, spacing, useTheme} from '../theme';
import {fontFamilies} from '../typography';

import {Text} from './Text';

interface ListRowProps extends Omit<PressableProps, 'children' | 'style'> {
  title: string;
  subtitle?: string | null | undefined;
  /** Right-aligned detail; rendered in JetBrains Mono with tabular numerals. */
  meta?: string | null | undefined;
  trailing?: React.ReactNode;
  showChevron?: boolean;
}

/** Graphite list row: hairline separator, 48pt minimum target, large-text safe. */
export function ListRow({title, subtitle, meta, trailing, showChevron, onPress, ...rest}: ListRowProps): React.JSX.Element {
  const tokens = useTheme();
  const content = (
    <View style={[styles.row, {borderBottomColor: tokens.hairline, backgroundColor: tokens.surface}]}>
      <View style={styles.text}>
        <Text variant="labelMd" numberOfLines={2}>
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
      {showChevron === true && (
        <Text variant="bodyMd" color="muted" accessibilityElementsHidden importantForAccessibility="no">
          ›
        </Text>
      )}
    </View>
  );
  if (onPress == null) {
    return content;
  }
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={({pressed}) => ({opacity: pressed ? 0.7 : 1})}
      {...rest}
    >
      {content}
    </Pressable>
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
    paddingHorizontal: spacing.base,
    paddingVertical: spacing.md,
    borderBottomWidth: hairlineWidth,
    gap: spacing.md,
  },
  text: {flex: 1, gap: 2},
  meta: {fontFamily: fontFamilies.monoRegular, fontVariant: ['tabular-nums']},
  section: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.base,
    paddingTop: spacing.lg,
    paddingBottom: spacing.sm,
  },
});
