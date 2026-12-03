import React from 'react';
import {StyleSheet, View} from 'react-native';

import {Text} from '../../design/components/Text';
import {spacing, useTheme} from '../../design/theme';
import {fontFamilies} from '../../design/typography';

import {ratio} from './chartMath';

/**
 * Labelled progress bar. `value`/`max` are server figures; the bar never
 * invents a percentage: with no max it renders empty and says so.
 */
export function ProgressBar({
  label,
  value,
  max,
  valueLabel,
  tone = 'brand',
}: {
  label?: string | undefined;
  value: number | null | undefined;
  max: number | null | undefined;
  /** Right-aligned text, e.g. "72%" or "12 tasks"; defaults to nothing. */
  valueLabel?: string | undefined;
  tone?: 'brand' | 'danger' | 'warning' | 'success';
}): React.JSX.Element {
  const tokens = useTheme();
  const r = ratio(value, max);
  const fill =
    tone === 'danger'
      ? tokens.semanticDanger
      : tone === 'warning'
        ? tokens.semanticWarning
        : tone === 'success'
          ? tokens.semanticSuccess
          : tokens.brandPrimary;
  const spoken = `${label ?? 'Progress'}${valueLabel ? `, ${valueLabel}` : `, ${Math.round(r * 100)} percent`}`;
  return (
    <View
      style={styles.wrap}
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={spoken}
      accessibilityValue={{min: 0, max: 100, now: Math.round(r * 100)}}
    >
      {(label != null || valueLabel != null) && (
        <View style={styles.row}>
          {label != null ? (
            <Text variant="bodySm" color="secondary" numberOfLines={1} style={styles.flex}>
              {label}
            </Text>
          ) : (
            <View style={styles.flex} />
          )}
          {valueLabel != null && (
            <Text variant="bodySm" color="muted" style={styles.mono}>
              {valueLabel}
            </Text>
          )}
        </View>
      )}
      <View style={[styles.track, {backgroundColor: tokens.surfaceElevated}]}>
        <View style={[styles.fill, {width: `${r * 100}%`, backgroundColor: fill}]} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {gap: spacing.xs},
  row: {flexDirection: 'row', alignItems: 'center', gap: spacing.sm},
  flex: {flex: 1},
  mono: {fontFamily: fontFamilies.monoRegular, fontVariant: ['tabular-nums']},
  track: {height: 6, borderRadius: 3, overflow: 'hidden'},
  fill: {height: 6, borderRadius: 3},
});
