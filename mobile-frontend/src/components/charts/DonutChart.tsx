import React, {useState} from 'react';
import {Pressable, StyleSheet, View} from 'react-native';
import Svg, {Circle, G} from 'react-native-svg';

import {Text} from '../../design/components/Text';
import {radius, spacing, useTheme} from '../../design/theme';
import {fontFamilies} from '../../design/typography';

import {describeSeries, donutArcs, formatNumber, safeValue, type ChartDatum} from './chartMath';

/**
 * Vector SVG DonutChart backed by `react-native-svg` (DEC-226). Tapping a legend
 * row highlights its arc and shows its value in the center readout.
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
  const [selectedIndex, setSelectedIndex] = useState<number | null>(null);
  const palette = [
    tokens.brandPrimary,
    tokens.semanticSuccess,
    tokens.semanticWarning,
    tokens.semanticDanger,
    tokens.semanticInfo,
    tokens.textMuted,
  ];
  const total = data.reduce((a, d) => a + safeValue(d.value), 0);
  const strokeWidth = Math.max(10, Math.round(size * 0.12));
  const half = size / 2;
  const r = Math.max(8, half - strokeWidth / 2 - 2);
  const circumference = 2 * Math.PI * r;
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
                stroke={tokens.surfaceElevated}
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
  body: {flexDirection: 'row', alignItems: 'center', gap: spacing.base},
  center: {alignItems: 'center', justifyContent: 'center', paddingHorizontal: spacing.md},
  centerValue: {fontFamily: fontFamilies.monoMedium, fontVariant: ['tabular-nums']},
  centerCaption: {maxWidth: 88, textAlign: 'center'},
  legend: {flex: 1, gap: 2},
  legendRow: {flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingHorizontal: spacing.xs, paddingVertical: 4, borderRadius: radius.sm},
  swatch: {width: 8, height: 8, borderRadius: 2},
  legendLabel: {flex: 1},
  mono: {fontFamily: fontFamilies.monoRegular, fontVariant: ['tabular-nums']},
});
