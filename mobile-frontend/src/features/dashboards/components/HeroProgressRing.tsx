import React from 'react';
import {StyleSheet, View} from 'react-native';
import Svg, {Circle} from 'react-native-svg';

import {Text} from '../../../design/components/Text';
import {useTheme} from '../../../design/theme';

const SIZE = 56;
const STROKE = 5;

/**
 * Completion ring for the graphite hero. Drawn only when the denominator is
 * meaningful (`total > 0`): with nothing assigned the hero says so in words
 * instead of showing an empty 0% ring.
 */
export function HeroProgressRing({done, total}: {done: number; total: number}): React.JSX.Element | null {
  const tokens = useTheme();
  if (!Number.isFinite(total) || total <= 0) {
    return null;
  }
  const safeDone = Math.max(0, Math.min(total, Number.isFinite(done) ? done : 0));
  const percent = Math.round((safeDone / total) * 100);
  const r = (SIZE - STROKE) / 2;
  const c = 2 * Math.PI * r;
  const dashOffset = c - (c * percent) / 100;
  return (
    <View
      style={styles.wrap}
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={`${safeDone} of ${total} tasks completed`}
      accessibilityValue={{min: 0, max: 100, now: percent}}
    >
      <Svg width={SIZE} height={SIZE}>
        <Circle cx={SIZE / 2} cy={SIZE / 2} r={r} stroke={tokens.surfaceInverseRaised} strokeWidth={STROKE} fill="none" />
        {percent > 0 && (
          <Circle
            cx={SIZE / 2}
            cy={SIZE / 2}
            r={r}
            stroke={tokens.brandOnInverse}
            strokeWidth={STROKE}
            strokeDasharray={`${c} ${c}`}
            strokeDashoffset={dashOffset}
            strokeLinecap="round"
            fill="none"
            rotation={-90}
            origin={`${SIZE / 2}, ${SIZE / 2}`}
          />
        )}
      </Svg>
      <View style={styles.label} pointerEvents="none">
        <Text variant="monoSm" style={{color: tokens.textInverse}}>
          {percent}%
        </Text>
      </View>
    </View>
  );
}

/** Same footprint as the ring so the hero does not jump when figures arrive. */
export function HeroRingPlaceholder(): React.JSX.Element {
  const tokens = useTheme();
  return <View style={[styles.wrap, styles.placeholder, {borderColor: tokens.surfaceInverseRaised}]} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" />;
}

const styles = StyleSheet.create({
  wrap: {width: SIZE, height: SIZE, alignItems: 'center', justifyContent: 'center'},
  label: {position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, alignItems: 'center', justifyContent: 'center'},
  placeholder: {borderWidth: STROKE, borderRadius: SIZE / 2},
});
