import React, {useState} from 'react';
import {Pressable, StyleSheet, View, type LayoutChangeEvent} from 'react-native';
import Svg, {Rect} from 'react-native-svg';

import {Text} from '../../design/components/Text';
import {radius, spacing, useTheme} from '../../design/theme';
import {fontFamilies} from '../../design/typography';

import {describeSeries, formatNumber, safeValue, type ChartDatum} from './chartMath';

/**
 * Interactive vector horizontal bar chart (`react-native-svg`).
 * Tapping a bar highlights it and calls attention to its tabular numeral.
 */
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
  const [selectedIndex, setSelectedIndex] = useState<number | null>(null);
  const [trackWidth, setTrackWidth] = useState(0);
  const max = Math.max(1, ...data.map(d => safeValue(d.value)));
  const onTrackLayout = (e: LayoutChangeEvent): void => setTrackWidth(e.nativeEvent.layout.width);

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
        data.map((d, index) => {
          const val = safeValue(d.value);
          const selected = selectedIndex === index;
          const barW = trackWidth > 0 ? Math.max(val > 0 ? 4 : 0, (val / max) * trackWidth) : 0;
          return (
            <Pressable
              key={d.label}
              onPress={() => setSelectedIndex(prev => (prev === index ? null : index))}
              accessibilityRole="button"
              accessibilityState={{selected}}
              accessibilityLabel={`${d.label}: ${formatNumber(val)}${unit}`}
              style={({pressed}) => [
                styles.row,
                selected ? {backgroundColor: tokens.brandSubtle} : pressed ? {backgroundColor: tokens.surfacePressed} : null,
              ]}
            >
              <Text variant="bodySm" color={selected ? 'brand' : 'secondary'} numberOfLines={1} style={styles.label}>
                {d.label}
              </Text>
              <View style={styles.track} onLayout={index === 0 ? onTrackLayout : undefined}>
                {trackWidth > 0 && (
                  <Svg width={trackWidth} height={8}>
                    <Rect x={0} y={0} width={trackWidth} height={8} rx={4} fill={tokens.surfaceElevated} />
                    {barW > 0 && (
                      <Rect
                        x={0}
                        y={0}
                        width={barW}
                        height={8}
                        rx={4}
                        fill={selected ? tokens.brandFill : tokens.brandPrimary}
                        fillOpacity={selectedIndex != null && !selected ? 0.35 : 1}
                      />
                    )}
                  </Svg>
                )}
              </View>
              <Text variant="bodySm" color={selected ? 'brand' : 'primary'} style={styles.value}>
                {formatNumber(val)}
                {unit}
              </Text>
            </Pressable>
          );
        })
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {gap: spacing.xs},
  row: {flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: 28, paddingHorizontal: spacing.xs, borderRadius: radius.sm},
  label: {width: 96},
  track: {flex: 1, height: 8},
  value: {width: 48, textAlign: 'right', fontFamily: fontFamilies.monoRegular, fontVariant: ['tabular-nums']},
});
