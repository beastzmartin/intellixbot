import React, {useEffect, useRef, useState} from 'react';
import {Animated, StyleSheet, View} from 'react-native';

import {Text} from '../../design/components/Text';
import {motion, spacing, useTheme} from '../../design/theme';
import {useReducedMotion} from '../../design/useReducedMotion';

import {formatNumber, ratio, safeValue} from './chartMath';

export interface ProgressSegment {
  readonly label: string;
  readonly value: number;
  readonly tone?: 'brand' | 'success' | 'warning' | 'danger' | 'neutral' | undefined;
}

/**
 * Labelled progress bar with reduced-motion-aware fill transition.
 * Supports single `value`/`max` mode AND multi-segment `segments` mode.
 */
export function ProgressBar({
  label,
  value,
  max,
  valueLabel,
  tone = 'brand',
  compact = false,
  segments,
  showLegend = true,
}: {
  label?: string | undefined;
  value?: number | null | undefined;
  max?: number | null | undefined;
  /** Right-aligned text, e.g. "72%" or "12 tasks"; defaults to nothing. */
  valueLabel?: string | undefined;
  tone?: 'brand' | 'danger' | 'warning' | 'success' | 'neutral';
  /** Thinner 6pt track for dense record cards (projects, board cards). */
  compact?: boolean | undefined;
  segments?: ReadonlyArray<ProgressSegment> | undefined;
  showLegend?: boolean | undefined;
}): React.JSX.Element {
  const tokens = useTheme();
  const reduced = useReducedMotion();
  const r = ratio(value, max);
  const [trackWidth, setTrackWidth] = useState(0);
  const animRatio = useRef(new Animated.Value(r)).current;

  useEffect(() => {
    if (segments != null) {
      return;
    }
    if (reduced) {
      animRatio.setValue(r);
      return;
    }
    const animation = Animated.timing(animRatio, {
      toValue: r,
      duration: motion.base,
      useNativeDriver: false,
    });
    animation.start();
    return () => {
      animation.stop();
    };
  }, [animRatio, r, reduced, segments]);

  const toneFill = (t: 'brand' | 'danger' | 'warning' | 'success' | 'neutral' = 'brand'): string =>
    t === 'danger'
      ? tokens.statusDanger
      : t === 'warning'
        ? tokens.statusWarning
        : t === 'success'
          ? tokens.statusSuccess
          : t === 'neutral'
            ? tokens.textTertiary
            : tokens.brandPrimary;

  if (segments != null) {
    const clean = segments.filter(s => safeValue(s.value) > 0);
    const totalSeg = segments.reduce((sum, s) => sum + safeValue(s.value), 0);
    const denominator = max != null && max > 0 ? max : Math.max(1, totalSeg);
    const summaryText = segments.map(s => `${s.label} ${formatNumber(safeValue(s.value))}`).join(', ');
    return (
      <View style={styles.wrap} accessible accessibilityLabel={`${label ?? 'Breakdown'}: ${summaryText}`}>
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
              <Text variant="bodySm" color="muted" style={styles.tabular}>
                {valueLabel}
              </Text>
            )}
          </View>
        )}
        <View style={[styles.track, styles.segmentedTrack, {backgroundColor: tokens.chartTrack}]}>
          {clean.map(seg => {
            const pct = Math.min(100, Math.max(2, (safeValue(seg.value) / denominator) * 100));
            return (
              <View
                key={seg.label}
                style={[styles.segmentSlice, {width: `${pct}%`, backgroundColor: toneFill(seg.tone)}]}
              />
            );
          })}
        </View>
        {showLegend && segments.length > 0 && (
          <View style={styles.legend}>
            {segments.map(seg => (
              <View key={seg.label} style={styles.legendItem}>
                <View style={[styles.dot, {backgroundColor: toneFill(seg.tone)}]} />
                <Text variant="caption" color="secondary">
                  {seg.label}
                </Text>
                <Text variant="caption" color="primary" style={styles.tabular}>
                  {formatNumber(safeValue(seg.value))}
                </Text>
              </View>
            ))}
          </View>
        )}
      </View>
    );
  }

  const fill = toneFill(tone);
  const spoken = `${label ?? 'Progress'}${valueLabel ? `, ${valueLabel}` : `, ${Math.round(r * 100)} percent`}`;
  const animatedWidth = animRatio.interpolate({
    inputRange: [0, 1],
    outputRange: [0, Math.max(0, trackWidth)],
  });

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
            <Text variant="bodySm" color="muted" style={styles.tabular}>
              {valueLabel}
            </Text>
          )}
        </View>
      )}
      <View
        style={[
          styles.track,
          compact && styles.compactTrack,
          {backgroundColor: tokens.chartTrack},
        ]}
        onLayout={e => setTrackWidth(e.nativeEvent.layout.width)}
      >
        <Animated.View
          style={[
            styles.fill,
            compact && styles.compactFill,
            {
              width: trackWidth > 0 ? animatedWidth : `${r * 100}%`,
              backgroundColor: fill,
            },
          ]}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {gap: spacing.xs},
  row: {flexDirection: 'row', alignItems: 'center', gap: spacing.sm},
  flex: {flex: 1},
  tabular: {fontVariant: ['tabular-nums']},
  track: {height: 8, borderRadius: 4, overflow: 'hidden'},
  compactTrack: {height: 6, borderRadius: 3},
  segmentedTrack: {flexDirection: 'row', gap: 2},
  segmentSlice: {height: 8},
  fill: {height: 8, borderRadius: 4},
  compactFill: {height: 6, borderRadius: 3},
  legend: {flexDirection: 'row', flexWrap: 'wrap', gap: spacing.md, paddingTop: 2},
  legendItem: {flexDirection: 'row', alignItems: 'center', gap: spacing.xs},
  dot: {width: 8, height: 8, borderRadius: 4},
});
