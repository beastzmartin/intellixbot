import React from 'react';
import {StyleSheet, View} from 'react-native';

import {Text} from '../../design/components/Text';
import {spacing, useTheme} from '../../design/theme';
import {fontFamilies} from '../../design/typography';

import {describeSeries, formatNumber, safeValue, type ChartDatum} from './chartMath';

/** Horizontal bar chart: one labelled row per datum, scaled to the largest value. */
export function BarChart({
  title,
  data,
  unit = '',
}: {
  title: string;
  data: ReadonlyArray<ChartDatum>;
  unit?: string;
}): React.JSX.Element {
  const tokens = useTheme();
  const max = Math.max(1, ...data.map(d => safeValue(d.value)));
  return (
    <View style={styles.wrap} accessible accessibilityLabel={describeSeries(title, data, unit)}>
      <Text variant="labelSm" color="secondary">
        {title}
      </Text>
      {data.length === 0 ? (
        <Text variant="bodySm" color="muted">
          No data for this view.
        </Text>
      ) : (
        data.map(d => (
          <View key={d.label} style={styles.row}>
            <Text variant="bodySm" color="secondary" numberOfLines={1} style={styles.label}>
              {d.label}
            </Text>
            <View style={[styles.track, {backgroundColor: tokens.surfaceElevated}]}>
              <View
                style={[styles.bar, {width: `${(safeValue(d.value) / max) * 100}%`, backgroundColor: tokens.brandPrimary}]}
              />
            </View>
            <Text variant="bodySm" style={styles.value}>
              {formatNumber(safeValue(d.value))}
              {unit}
            </Text>
          </View>
        ))
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {gap: spacing.sm},
  row: {flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: 24},
  label: {width: 96},
  track: {flex: 1, height: 8, borderRadius: 4, overflow: 'hidden'},
  bar: {height: 8, borderRadius: 4},
  value: {width: 48, textAlign: 'right', fontFamily: fontFamilies.monoRegular, fontVariant: ['tabular-nums']},
});
