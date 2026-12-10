import React from 'react';
import {View} from 'react-native';
import Svg, {Path} from 'react-native-svg';

import {useTheme} from '../../design/theme';

import {describeSeries, linePaths, lineSegments, type ChartDatum} from './chartMath';

/**
 * Compact SVG sparkline for dense summary rows and dashboard metrics.
 * Uses only real values via `safeValue`/`lineSegments`; renders nothing
 * fabricated when fewer than 2 points exist.
 */
export function Sparkline({
  title = 'Trend',
  data,
  unit = '',
  width = 84,
  height = 28,
  color,
}: {
  title?: string;
  data: ReadonlyArray<ChartDatum>;
  unit?: string;
  width?: number;
  height?: number;
  color?: string;
}): React.JSX.Element | null {
  const tokens = useTheme();
  if (data.length < 2) {
    return null;
  }
  const stroke = color ?? tokens.brandPrimary;
  const pad = 2;
  const {points: raw} = lineSegments(
    data.map(d => d.value),
    width,
    Math.max(8, height - pad * 2),
  );
  const points = raw.map(p => ({x: p.x, y: p.y + pad}));
  const {strokePath, areaPath} = linePaths(points, height);

  return (
    <View accessible accessibilityLabel={describeSeries(title, data, unit)} style={{width, height}}>
      <Svg width={width} height={height}>
        {areaPath !== '' && <Path d={areaPath} fill={stroke} fillOpacity={0.14} />}
        {strokePath !== '' && (
          <Path d={strokePath} fill="none" stroke={stroke} strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" />
        )}
      </Svg>
    </View>
  );
}
