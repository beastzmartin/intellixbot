import React, {useEffect, useRef, useState} from 'react';
import {Animated, StyleSheet, View} from 'react-native';

import {Text} from '../../design/components/Text';
import {motion, spacing, useTheme} from '../../design/theme';
import {fontFamilies} from '../../design/typography';
import {useReducedMotion} from '../../design/useReducedMotion';

import {ratio} from './chartMath';

/**
 * Labelled progress bar with reduced-motion-aware fill transition.
 * `value`/`max` are server figures; renders empty without inventing ratios.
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
  const reduced = useReducedMotion();
  const r = ratio(value, max);
  const [trackWidth, setTrackWidth] = useState(0);
  const animRatio = useRef(new Animated.Value(r)).current;

  useEffect(() => {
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
  }, [animRatio, r, reduced]);

  const fill =
    tone === 'danger'
      ? tokens.semanticDanger
      : tone === 'warning'
        ? tokens.semanticWarning
        : tone === 'success'
          ? tokens.semanticSuccess
          : tokens.brandPrimary;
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
            <Text variant="bodySm" color="muted" style={styles.mono}>
              {valueLabel}
            </Text>
          )}
        </View>
      )}
      <View
        style={[styles.track, {backgroundColor: tokens.surfaceElevated}]}
        onLayout={e => setTrackWidth(e.nativeEvent.layout.width)}
      >
        <Animated.View
          style={[
            styles.fill,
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
  mono: {fontFamily: fontFamilies.monoRegular, fontVariant: ['tabular-nums']},
  track: {height: 6, borderRadius: 3, overflow: 'hidden'},
  fill: {height: 6, borderRadius: 3},
});
