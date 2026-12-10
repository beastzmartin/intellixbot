import React, {useState} from 'react';
import {Pressable, StyleSheet, View, type LayoutChangeEvent} from 'react-native';
import Svg, {Circle, Line, Path} from 'react-native-svg';

import {Text} from '../../design/components/Text';
import {radius, spacing, useTheme} from '../../design/theme';
import {fontFamilies} from '../../design/typography';

import {describeSeries, formatNumber, linePaths, lineSegments, safeValue, type ChartDatum} from './chartMath';

const SVG_PAD_V = 6;

/**
 * Interactive vector SVG LineChart backed by `react-native-svg` (DEC-226).
 * Tapping any data point highlights it and displays a value readout pill.
 */
export function LineChart({
  title,
  data,
  unit = '',
  height = 96,
}: {
  title: string;
  data: ReadonlyArray<ChartDatum>;
  unit?: string;
  height?: number;
}): React.JSX.Element {
  const tokens = useTheme();
  const [width, setWidth] = useState(0);
  const [selectedIndex, setSelectedIndex] = useState<number | null>(null);
  const onLayout = (e: LayoutChangeEvent): void => setWidth(e.nativeEvent.layout.width);
  const innerHeight = Math.max(24, height - SVG_PAD_V * 2);
  const {points: rawPoints} = lineSegments(
    data.map(d => d.value),
    width,
    innerHeight,
  );
  const points = rawPoints.map(p => ({x: p.x, y: p.y + SVG_PAD_V}));
  const {strokePath, areaPath} = linePaths(points, height);
  const max = Math.max(0, ...data.map(d => safeValue(d.value)));
  const activeDatum = selectedIndex != null ? data[selectedIndex] : null;

  return (
    <View style={styles.wrap} accessible accessibilityLabel={describeSeries(title, data, unit)}>
      <View style={styles.header}>
        <Text variant="labelSm" color="secondary" style={styles.flex}>
          {title}
        </Text>
        {activeDatum != null ? (
          <View style={[styles.pill, {backgroundColor: tokens.brandSubtle}]}>
            <Text variant="caption" color="brand" style={styles.mono}>
              {activeDatum.label}: {formatNumber(safeValue(activeDatum.value))}
              {unit}
            </Text>
          </View>
        ) : (
          <Text variant="caption" color="muted" style={styles.mono}>
            max {formatNumber(max)}
            {unit}
          </Text>
        )}
      </View>
      {data.length < 2 ? (
        <Text variant="bodySm" color="muted">
          Not enough data points to draw a line.
        </Text>
      ) : (
        <>
          <View style={[styles.plot, {height}]} onLayout={onLayout}>
            {width > 0 && (
              <Svg width={width} height={height} style={StyleSheet.absoluteFill}>
                <Line x1={0} y1={SVG_PAD_V} x2={width} y2={SVG_PAD_V} stroke={tokens.hairline} strokeWidth={1} strokeDasharray="3 4" />
                <Line x1={0} y1={height / 2} x2={width} y2={height / 2} stroke={tokens.hairline} strokeWidth={1} strokeDasharray="3 4" />
                <Line x1={0} y1={height - 1} x2={width} y2={height - 1} stroke={tokens.hairline} strokeWidth={1} />
                {areaPath !== '' && <Path d={areaPath} fill={tokens.brandPrimary} fillOpacity={0.12} />}
                {strokePath !== '' && (
                  <Path d={strokePath} fill="none" stroke={tokens.brandPrimary} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
                )}
                {points.map((p, i) => {
                  const selected = selectedIndex === i;
                  return (
                    <Circle
                      key={`c${i}`}
                      cx={p.x}
                      cy={p.y}
                      r={selected ? 4.5 : 3}
                      fill={selected ? tokens.brandFill : tokens.brandPrimary}
                      stroke={tokens.surface}
                      strokeWidth={selected ? 2 : 1}
                    />
                  );
                })}
              </Svg>
            )}
            {width > 0 &&
              points.map((p, i) => {
                const selected = selectedIndex === i;
                const datum = data[i];
                return (
                  <Pressable
                    key={`p${i}`}
                    onPress={() => setSelectedIndex(prev => (prev === i ? null : i))}
                    hitSlop={10}
                    accessibilityRole="button"
                    accessibilityLabel={`${datum?.label ?? ''}: ${formatNumber(safeValue(datum?.value))}${unit}`}
                    accessibilityState={{selected}}
                    style={[styles.dotHit, {left: p.x - 12, top: p.y - 12}]}
                  />
                );
              })}
          </View>
          <View style={styles.axis}>
            <Text variant="caption" color="muted">
              {data[0]?.label}
            </Text>
            <Text variant="caption" color="muted">
              {data[data.length - 1]?.label}
            </Text>
          </View>
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {gap: spacing.sm},
  flex: {flex: 1},
  header: {flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm},
  pill: {paddingHorizontal: spacing.sm, paddingVertical: 2, borderRadius: radius.full},
  mono: {fontFamily: fontFamilies.monoRegular, fontVariant: ['tabular-nums']},
  plot: {overflow: 'visible'},
  dotHit: {position: 'absolute', width: 24, height: 24},
  axis: {flexDirection: 'row', justifyContent: 'space-between'},
});
