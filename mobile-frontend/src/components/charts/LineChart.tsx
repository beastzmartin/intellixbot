import React, {useState} from 'react';
import {StyleSheet, View, type LayoutChangeEvent} from 'react-native';

import {Text} from '../../design/components/Text';
import {hairlineWidth, spacing, useTheme} from '../../design/theme';
import {fontFamilies} from '../../design/typography';

import {describeSeries, formatNumber, lineSegments, safeValue, type ChartDatum} from './chartMath';

/** Line chart drawn with rotated hairline views; first and last labels on the x axis. */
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
  const onLayout = (e: LayoutChangeEvent): void => setWidth(e.nativeEvent.layout.width);
  const {points, segments} = lineSegments(
    data.map(d => d.value),
    width,
    height,
  );
  const max = Math.max(0, ...data.map(d => safeValue(d.value)));
  return (
    <View style={styles.wrap} accessible accessibilityLabel={describeSeries(title, data, unit)}>
      <View style={styles.header}>
        <Text variant="labelSm" color="secondary">
          {title}
        </Text>
        <Text variant="caption" color="muted" style={styles.mono}>
          max {formatNumber(max)}
          {unit}
        </Text>
      </View>
      {data.length < 2 ? (
        <Text variant="bodySm" color="muted">
          Not enough data points to draw a line.
        </Text>
      ) : (
        <>
          <View style={[styles.plot, {height, borderColor: tokens.hairline}]} onLayout={onLayout}>
            {width > 0 &&
              segments.map((s, i) => (
                <View
                  key={`s${i}`}
                  style={[
                    styles.segment,
                    {left: s.left, top: s.top, width: s.length, backgroundColor: tokens.brandPrimary, transform: [{rotate: `${s.angleDeg}deg`}]},
                  ]}
                />
              ))}
            {width > 0 &&
              points.map((p, i) => (
                <View key={`p${i}`} style={[styles.dot, {left: p.x - 2, top: p.y - 2, backgroundColor: tokens.brandPrimary}]} />
              ))}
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
  header: {flexDirection: 'row', justifyContent: 'space-between'},
  mono: {fontFamily: fontFamilies.monoRegular, fontVariant: ['tabular-nums']},
  plot: {borderBottomWidth: hairlineWidth, borderLeftWidth: hairlineWidth},
  segment: {position: 'absolute', height: 1.5},
  dot: {position: 'absolute', width: 4, height: 4, borderRadius: 2},
  axis: {flexDirection: 'row', justifyContent: 'space-between'},
});
