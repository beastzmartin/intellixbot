import React from 'react';
import {StyleSheet, View} from 'react-native';

import {Text} from '../../design/components/Text';
import {spacing, useTheme} from '../../design/theme';
import {fontFamilies} from '../../design/typography';

import {allocateTicks, describeSeries, formatNumber, safeValue, type ChartDatum} from './chartMath';

const TICKS = 60;

/**
 * Donut chart drawn as a ring of ticks (no SVG dependency). Each segment gets
 * a share of the ticks proportional to its value; the legend lists the exact figures.
 */
export function DonutChart({
  title,
  data,
  centerLabel,
  size = 132,
}: {
  title: string;
  data: ReadonlyArray<ChartDatum>;
  centerLabel?: string | undefined;
  size?: number;
}): React.JSX.Element {
  const tokens = useTheme();
  const palette = [
    tokens.brandPrimary,
    tokens.semanticSuccess,
    tokens.semanticWarning,
    tokens.semanticDanger,
    tokens.semanticInfo,
    tokens.textMuted,
  ];
  const counts = allocateTicks(
    data.map(d => d.value),
    TICKS,
  );
  const tickColors: string[] = [];
  counts.forEach((n, i) => {
    for (let k = 0; k < n; k++) {
      tickColors.push(palette[i % palette.length] ?? tokens.brandPrimary);
    }
  });
  const total = data.reduce((a, d) => a + safeValue(d.value), 0);
  const tickLength = size * 0.12;
  const tickWidth = Math.max(2, (Math.PI * size) / TICKS - 2);

  return (
    <View style={styles.wrap} accessible accessibilityLabel={describeSeries(title, data)}>
      <Text variant="labelSm" color="secondary">
        {title}
      </Text>
      <View style={styles.body}>
        <View style={{width: size, height: size}}>
          {Array.from({length: TICKS}).map((_, i) => (
            <View
              key={i}
              style={[
                styles.tickHost,
                {width: size, height: size, transform: [{rotate: `${(360 / TICKS) * i}deg`}]},
              ]}
            >
              <View
                style={[
                  styles.tick,
                  {
                    width: tickWidth,
                    height: tickLength,
                    backgroundColor: total === 0 ? tokens.surfaceElevated : tickColors[i] ?? tokens.surfaceElevated,
                  },
                ]}
              />
            </View>
          ))}
          <View style={[StyleSheet.absoluteFill, styles.center]}>
            <Text style={[styles.centerValue, {color: tokens.textPrimary}]}>{formatNumber(total)}</Text>
            {centerLabel != null && (
              <Text variant="caption" color="muted">
                {centerLabel}
              </Text>
            )}
          </View>
        </View>
        <View style={styles.legend}>
          {data.map((d, i) => (
            <View key={d.label} style={styles.legendRow}>
              <View style={[styles.swatch, {backgroundColor: palette[i % palette.length]}]} />
              <Text variant="bodySm" color="secondary" numberOfLines={1} style={styles.legendLabel}>
                {d.label}
              </Text>
              <Text variant="bodySm" style={styles.mono}>
                {formatNumber(safeValue(d.value))}
              </Text>
            </View>
          ))}
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {gap: spacing.sm},
  body: {flexDirection: 'row', alignItems: 'center', gap: spacing.base},
  tickHost: {position: 'absolute', top: 0, left: 0, alignItems: 'center'},
  tick: {borderRadius: 1},
  center: {alignItems: 'center', justifyContent: 'center'},
  centerValue: {fontFamily: fontFamilies.monoMedium, fontSize: 22, fontVariant: ['tabular-nums']},
  legend: {flex: 1, gap: spacing.xs},
  legendRow: {flexDirection: 'row', alignItems: 'center', gap: spacing.sm},
  swatch: {width: 8, height: 8, borderRadius: 2},
  legendLabel: {flex: 1},
  mono: {fontFamily: fontFamilies.monoRegular, fontVariant: ['tabular-nums']},
});
