import React from 'react';
import {StyleSheet, View} from 'react-native';
import Svg, {Path} from 'react-native-svg';

import {Text} from '../../design/components/Text';
import {spacing, useTheme} from '../../design/theme';

import {formatNumber, ratio} from './chartMath';

export interface SemiGaugeProps {
  title?: string | undefined;
  value: number | null | undefined;
  max?: number | undefined;
  valueLabel?: string | undefined;
  caption?: string | undefined;
  tone?: 'brand' | 'success' | 'warning' | 'danger' | undefined;
  size?: number | undefined;
}

function semiArcPath(cx: number, cy: number, r: number, startAngleDeg: number, endAngleDeg: number): string {
  const rad = (deg: number) => (deg * Math.PI) / 180;
  const x1 = cx + r * Math.cos(rad(startAngleDeg));
  const y1 = cy + r * Math.sin(rad(startAngleDeg));
  const x2 = cx + r * Math.cos(rad(endAngleDeg));
  const y2 = cy + r * Math.sin(rad(endAngleDeg));
  const largeArc = Math.abs(endAngleDeg - startAngleDeg) > 180 ? 1 : 0;
  return `M ${x1.toFixed(2)} ${y1.toFixed(2)} A ${r.toFixed(2)} ${r.toFixed(2)} 0 ${largeArc} 1 ${x2.toFixed(2)} ${y2.toFixed(2)}`;
}

/**
 * 180-degree semi-circular gauge for completion rate, attendance rate, or SLA compliance.
 */
export function SemiGauge({
  title,
  value,
  max = 100,
  valueLabel,
  caption,
  tone = 'brand',
  size = 160,
}: SemiGaugeProps): React.JSX.Element {
  const tokens = useTheme();
  const rRatio = ratio(value, max);
  const strokeWidth = Math.max(10, Math.round(size * 0.09));
  const width = size;
  const height = Math.round(size * 0.62);
  const cx = width / 2;
  const cy = height - strokeWidth / 2 - 4;
  const radius = Math.max(16, Math.min(cx - strokeWidth, cy - strokeWidth / 2));

  const bgPath = semiArcPath(cx, cy, radius, -180, 0);
  const activeEndDeg = -180 + Math.max(0.01, rRatio) * 180;
  const activePath = rRatio > 0 ? semiArcPath(cx, cy, radius, -180, activeEndDeg) : null;

  const activeColor =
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
      style={styles.wrap}
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={`${title ?? 'Gauge'}: ${displayValue}${caption ? `, ${caption}` : ''}`}
      accessibilityValue={{min: 0, max: 100, now: Math.round(rRatio * 100)}}
    >
      {title != null && title !== '' && (
        <Text variant="labelSm" color="secondary" style={styles.title}>
          {title}
        </Text>
      )}
      <View style={[styles.gaugeBox, {width, height}]}>
        <Svg width={width} height={height} viewBox={`0 0 ${String(width)} ${String(height)}`}>
          <Path d={bgPath} fill="none" stroke={tokens.chartTrack} strokeWidth={strokeWidth} strokeLinecap="round" />
          {activePath != null && (
            <Path d={activePath} fill="none" stroke={activeColor} strokeWidth={strokeWidth} strokeLinecap="round" />
          )}
        </Svg>
        <View style={[styles.readout, {bottom: 2}]}>
          <Text variant="headingLg" style={[styles.tabular, {color: tokens.textPrimary}]} numberOfLines={1}>
            {displayValue}
          </Text>
          {caption != null && caption !== '' && (
            <Text variant="caption" color="muted" numberOfLines={1}>
              {caption}
            </Text>
          )}
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {alignItems: 'center', gap: spacing.xs},
  title: {alignSelf: 'flex-start'},
  gaugeBox: {alignItems: 'center', justifyContent: 'flex-end', position: 'relative'},
  readout: {position: 'absolute', left: 0, right: 0, alignItems: 'center'},
  tabular: {fontVariant: ['tabular-nums']},
});
