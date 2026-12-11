import React from 'react';
import {StyleSheet, View} from 'react-native';

import {radius, useTheme} from '../theme';
import {typographyScale} from '../typography';

import {Text} from './Text';

/**
 * Count badge for unread or awaiting items. Shows the server's number (99+
 * above 99) and renders nothing at zero, so it never shows an invented count.
 */
export function CountBadge({count, tone = 'brand', accessibilityLabel}: {count: number; tone?: 'brand' | 'danger' | 'neutral'; accessibilityLabel?: string}): React.JSX.Element | null {
  const tokens = useTheme();
  if (!(count > 0)) {
    return null;
  }
  const bg = tone === 'danger' ? tokens.dangerFill : tone === 'neutral' ? tokens.surfaceTertiary : tokens.brandFill;
  return (
    <View style={[styles.badge, {backgroundColor: bg}]} accessibilityLabel={accessibilityLabel ?? `${count}`}>
      <Text variant="caption" style={[styles.text, {color: tone === 'neutral' ? tokens.textSecondary : tokens.textOnBrand}]}>
        {count > 99 ? '99+' : String(count)}
      </Text>
    </View>
  );
}

/** Small status dot beside a name or label (presence, live status). Pair it with text. */
export function StatusDot({tone}: {tone: 'success' | 'warning' | 'danger' | 'info' | 'neutral'}): React.JSX.Element {
  const tokens = useTheme();
  const color = {success: tokens.semanticSuccess, warning: tokens.semanticWarning, danger: tokens.semanticDanger, info: tokens.semanticInfo, neutral: tokens.textMuted}[tone];
  return <View style={[styles.dot, {backgroundColor: color}]} importantForAccessibility="no" accessibilityElementsHidden />;
}

const styles = StyleSheet.create({
  badge: {minWidth: 20, height: 20, paddingHorizontal: 6, borderRadius: radius.full, alignItems: 'center', justifyContent: 'center'},
  text: {...typographyScale.caption, lineHeight: 14, fontVariant: ['tabular-nums']},
  dot: {width: 8, height: 8, borderRadius: 4},
});
