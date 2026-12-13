import React, {useState} from 'react';
import {Pressable, StyleSheet, View} from 'react-native';
import Svg, {Circle, G} from 'react-native-svg';

import {Text} from '../../design/components/Text';
import {radius, spacing, useTheme} from '../../design/theme';

import {describeSeries, donutArcs, formatNumber, ratio, safeValue, type ChartDatum} from './chartMath';

/**
 * Vector SVG DonutChart backed by `react-native-svg` (DEC-226).
 * Supports both multi-slice series (`data`) with interactive legend rows and
 * single-value ring mode (`value`/`max`, `tone`, `valueLabel`) for compact KPIs.
 */
export function DonutChart({
  title,
  data,
  value,
  max = 100,
  valueLabel,
  tone = 'brand',
  centerLabel,
  size = 132,
}: {
  title: string;
  data?: ReadonlyArray<ChartDatum> | undefined;
  value?: number | null | undefined;
  max?: number | undefined;
  valueLabel?: string | undefined;
  tone?: 'brand' | 'success' | 'warning' | 'danger' | undefined;
  centerLabel?: string | undefined;
  size?: number;
}): React.JSX.Element {
  const tokens = useTheme();
  const [selectedIndex, setSelectedIndex] = useState<number | null>(null);
  const strokeWidth = Math.max(10, Math.round(size * 0.12));
  const half = size / 2;
  const r = Math.max(8, half - strokeWidth / 2 - 2);
  const circumference = 2 * Math.PI * r;

  if (data == null) {
    const rRatio = ratio(value, max);
    const arcLen = Math.max(0, Math.min(1, rRatio)) * circumference;
    const singleColor =
      tone === 'success'
        ? tokens.statusSuccess
        : tone === 'warning'
          ? tokens.statusWarning
          : tone === 'danger'
            ? tokens.statusDanger
            : tokens.brandPrimary;
    const displayValue =
      valueLabel ?? (value == null ? '—' : max === 100 ? `${Math.round(rRatio * 100)}%` : formatNumber(value));

    return (
      <View
        style={[styles.wrap, styles.singleWrap]}
        accessible
        accessibilityRole="progressbar"
        accessibilityLabel={`${title}: ${displayValue}${centerLabel ? `, ${centerLabel}` : ''}`}
        accessibilityValue={{min: 0, max: 100, now: Math.round(rRatio * 100)}}
      >
        <View style={{width: size, height: size}}>
          <Svg width={size} height={size} viewBox={`0 0 ${String(size)} ${String(size)}`}>
            <G rotation={-90} origin={`${String(half)}, ${String(half)}`}>
              <Circle
                cx={half}
                cy={half}
                r={r}
                stroke={tokens.chartTrack}
                strokeWidth={strokeWidth}
                fill="none"
              />
              {arcLen > 0 && (
                <Circle
                  cx={half}
                  cy={half}
                  r={r}
                  stroke={singleColor}
                  strokeWidth={strokeWidth}
                  strokeDasharray={`${String(arcLen)} ${String(circumference)}`}
                  strokeLinecap="round"
                  fill="none"
                />
              )}
            </G>
          </Svg>
          <View style={[StyleSheet.absoluteFill, styles.center]}>
            <Text variant={size < 96 ? 'labelMd' : 'headingLg'} style={[styles.centerValue, {color: tokens.textPrimary}]} numberOfLines={1}>
              {displayValue}
            </Text>
            {centerLabel != null && (
              <Text variant="caption" color="muted" numberOfLines={1} style={styles.centerCaption}>
                {centerLabel}
              </Text>
            )}
          </View>
        </View>
        <Text variant="labelSm" color="secondary" numberOfLines={1}>
          {title}
        </Text>
      </View>
    );
  }

  const palette = [
    tokens.brandPrimary,
    tokens.semanticSuccess,
    tokens.semanticWarning,
    tokens.semanticDanger,
    tokens.semanticInfo,
    tokens.textMuted,
  ];
  const total = data.reduce((a, d) => a + safeValue(d.value), 0);
  const arcs = donutArcs(
    data.map(d => d.value),
    circumference,
  );
  const active = selectedIndex != null ? data[selectedIndex] : null;
  const centerValue = active != null ? formatNumber(safeValue(active.value)) : formatNumber(total);
  const centerCaption = active != null ? active.label : centerLabel;

  return (
    <View style={styles.wrap} accessible accessibilityLabel={describeSeries(title, data)}>
      <Text variant="labelSm" color="secondary">
        {title}
      </Text>
      <View style={styles.body}>
        <View style={{width: size, height: size}}>
          <Svg width={size} height={size} viewBox={`0 0 ${String(size)} ${String(size)}`}>
            <G rotation={-90} origin={`${String(half)}, ${String(half)}`}>
              <Circle
                cx={half}
                cy={half}
                r={r}
                stroke={tokens.chartTrack}
                strokeWidth={strokeWidth}
                fill="none"
              />
              {arcs.map(arc => {
                const selected = selectedIndex === arc.index;
                const dimmed = selectedIndex != null && !selected;
                const color = palette[arc.index % palette.length] ?? tokens.brandPrimary;
                return (
                  <Circle
                    key={arc.index}
                    cx={half}
                    cy={half}
                    r={r}
                    stroke={color}
                    strokeWidth={selected ? strokeWidth + 3 : strokeWidth}
                    strokeOpacity={dimmed ? 0.28 : 1}
                    strokeDasharray={`${String(arc.length)} ${String(circumference)}`}
                    strokeDashoffset={-arc.offset}
                    strokeLinecap="butt"
                    fill="none"
                  />
                );
              })}
            </G>
          </Svg>
          <View style={[StyleSheet.absoluteFill, styles.center]}>
            <Text variant="headingLg" style={[styles.centerValue, {color: tokens.textPrimary}]} numberOfLines={1}>
              {centerValue}
            </Text>
            {centerCaption != null && (
              <Text variant="caption" color="muted" numberOfLines={1} style={styles.centerCaption}>
                {centerCaption}
              </Text>
            )}
          </View>
        </View>
        <View style={styles.legend}>
          {data.map((d, i) => {
            const selected = selectedIndex === i;
            return (
              <Pressable
                key={d.label}
                onPress={() => setSelectedIndex(prev => (prev === i ? null : i))}
                accessibilityRole="button"
                accessibilityState={{selected}}
                accessibilityLabel={`${d.label}: ${formatNumber(safeValue(d.value))}`}
                style={({pressed}) => [
                  styles.legendRow,
                  selected ? {backgroundColor: tokens.brandSubtle} : pressed ? {backgroundColor: tokens.surfacePressed} : null,
                ]}
              >
                <View style={[styles.swatch, {backgroundColor: palette[i % palette.length]}]} />
                <Text variant="bodySm" color={selected ? 'brand' : 'secondary'} numberOfLines={1} style={styles.legendLabel}>
                  {d.label}
                </Text>
                <Text variant="bodySm" color={selected ? 'brand' : 'primary'} style={styles.mono}>
                  {formatNumber(safeValue(d.value))}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {gap: spacing.sm},
  singleWrap: {alignItems: 'center'},
  body: {flexDirection: 'row', alignItems: 'center', gap: spacing.base},
  center: {alignItems: 'center', justifyContent: 'center', paddingHorizontal: spacing.md},
  centerValue: {fontVariant: ['tabular-nums']},
  centerCaption: {maxWidth: 88, textAlign: 'center'},
  legend: {flex: 1, gap: 2},
  legendRow: {flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingHorizontal: spacing.xs, paddingVertical: 4, borderRadius: radius.sm},
  swatch: {width: 8, height: 8, borderRadius: 2},
  legendLabel: {flex: 1},
  mono: {fontVariant: ['tabular-nums']},
});
