/** Draws a QR matrix with Views (dark-on-white in both themes so scanners can read it). */

import React, {useMemo} from 'react';
import {StyleSheet, View} from 'react-native';

import {graphiteTokens} from '../../design/tokens';

import {qrMatrix} from './qr';

/** Horizontal runs of dark modules, to keep the view count small. */
export function darkRuns(row: ReadonlyArray<boolean>): Array<{start: number; length: number}> {
  const out: Array<{start: number; length: number}> = [];
  row.forEach((dark, i) => {
    const last = out[out.length - 1];
    if (dark && last != null && last.start + last.length === i) {
      last.length += 1;
    } else if (dark) {
      out.push({start: i, length: 1});
    }
  });
  return out;
}

export function QrCode({value, size = 200}: {value: string; size?: number}): React.JSX.Element | null {
  const matrix = useMemo(() => {
    try {
      return qrMatrix(value);
    } catch {
      return null; // too long: the manual key remains
    }
  }, [value]);
  if (matrix == null) {
    return null;
  }
  const cell = Math.floor(size / (matrix.length + 8));
  const quiet = cell * 4;
  const side = cell * matrix.length + quiet * 2;
  return (
    <View style={[styles.paper, {width: side, height: side, padding: quiet}]} accessibilityRole="image" accessibilityLabel="QR code for your authenticator app">
      {matrix.map((row, y) => (
        <View key={y} style={{height: cell}}>
          {darkRuns(row).map(run => (
            <View key={run.start} style={[styles.dark, {left: run.start * cell, width: run.length * cell, height: cell}]} />
          ))}
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  paper: {backgroundColor: graphiteTokens.light.canvas, alignSelf: 'center', borderRadius: 8},
  dark: {position: 'absolute', backgroundColor: graphiteTokens.light.shadow},
});
