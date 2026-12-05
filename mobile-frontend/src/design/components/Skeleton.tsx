/**
 * Loading placeholders shaped like the content they stand in for. A slow
 * opacity pulse runs on the native driver; with Reduce Motion on the blocks
 * stay still.
 */

import React, {useEffect, useRef} from 'react';
import {Animated, StyleSheet, View, type DimensionValue} from 'react-native';

import {motion, radius, spacing, useTheme} from '../theme';
import {useReducedMotion} from '../useReducedMotion';

function usePulse(): Animated.Value {
  const reduced = useReducedMotion();
  const value = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    if (reduced) {
      value.setValue(1);
      return;
    }
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(value, {toValue: 0.55, duration: motion.pulse, useNativeDriver: true}),
        Animated.timing(value, {toValue: 1, duration: motion.pulse, useNativeDriver: true}),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [reduced, value]);
  return value;
}

export function SkeletonBlock({width = '100%', height = 12, round}: {width?: DimensionValue; height?: number; round?: boolean}): React.JSX.Element {
  const tokens = useTheme();
  const opacity = usePulse();
  return <Animated.View style={{width, height, opacity, borderRadius: round === true ? height / 2 : radius.sm, backgroundColor: tokens.skeleton}} />;
}

/** Generic list placeholder: optional leading circle, a title bar and a detail bar per row. */
export function SkeletonList({rows = 6, leading = 'none', label = 'Loading'}: {rows?: number; leading?: 'none' | 'circle' | 'square'; label?: string}): React.JSX.Element {
  const tokens = useTheme();
  const opacity = usePulse();
  const block = {backgroundColor: tokens.skeleton};
  return (
    <Animated.View style={{opacity}} accessibilityRole="progressbar" accessibilityLabel={label}>
      {Array.from({length: rows}).map((_, i) => (
        <View key={i} style={[styles.row, {borderBottomColor: tokens.hairline}]}>
          {leading !== 'none' && <View style={[styles.lead, block, leading === 'circle' ? styles.round : null]} />}
          <View style={styles.body}>
            <View style={[styles.bar, block, {width: `${78 - (i % 3) * 14}%`}]} />
            <View style={[styles.barSm, block, {width: `${44 - (i % 2) * 12}%`}]} />
          </View>
        </View>
      ))}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  row: {flexDirection: 'row', alignItems: 'center', gap: spacing.md, minHeight: 60, paddingHorizontal: spacing.base, borderBottomWidth: StyleSheet.hairlineWidth},
  lead: {width: 32, height: 32, borderRadius: radius.md},
  round: {borderRadius: 16},
  body: {flex: 1, gap: spacing.sm},
  bar: {height: 12, borderRadius: radius.sm},
  barSm: {height: 8, borderRadius: radius.sm},
});
