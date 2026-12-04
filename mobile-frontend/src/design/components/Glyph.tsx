import React from 'react';
import {StyleSheet, View} from 'react-native';

/**
 * Geometric tab glyphs drawn with plain Views (no icon font, no emoji, no new
 * dependency). Stroke weight is tuned for a 22pt tab icon so every glyph reads
 * clearly on both light and dark surfaces. Decorative: hidden from screen
 * readers; the tab label speaks.
 */
export type GlyphName = 'workspace' | 'directory' | 'tasks' | 'approvals' | 'ideas' | 'account';

const STROKE = 2;

export function Glyph({name, color, size = 22}: {name: GlyphName; color: string; size?: number}): React.JSX.Element {
  const s = size;
  const hidden = {importantForAccessibility: 'no-hide-descendants' as const, accessibilityElementsHidden: true};

  if (name === 'workspace') {
    // 2×2 grid of rounded tiles
    const gap = s * 0.14;
    const cell = (s - gap) / 2;
    return (
      <View style={[styles.box, {width: s, height: s}]} {...hidden}>
        <View style={[styles.grid, {width: s, height: s, gap}]}>
          {[0, 1, 2, 3].map(i => (
            <View key={i} style={{width: cell, height: cell, borderWidth: STROKE, borderColor: color, borderRadius: s * 0.22}} />
          ))}
        </View>
      </View>
    );
  }

  if (name === 'tasks') {
    // Three checklist rows: a tick box and a text line each; the first row is emphasised
    const box = s * 0.26;
    const bar = s * 0.12;
    const gap = (s - box * 3) / 2;
    return (
      <View style={[styles.box, {width: s, height: s}]} {...hidden}>
        <View style={{width: s, gap}}>
          {[0, 1, 2].map(i => (
            <View key={i} style={styles.row}>
              <View style={{width: box, height: box, borderWidth: STROKE - 0.5, borderColor: color, borderRadius: box * 0.3}} />
              <View style={{flex: 1, height: bar, borderRadius: bar, backgroundColor: color, opacity: i === 0 ? 1 : 0.55}} />
            </View>
          ))}
        </View>
      </View>
    );
  }

  if (name === 'approvals') {
    // Rounded frame with a check mark
    const frame = s * 0.9;
    return (
      <View style={[styles.box, {width: s, height: s}]} {...hidden}>
        <View style={{width: frame, height: frame, borderWidth: STROKE, borderColor: color, borderRadius: s * 0.26, alignItems: 'center', justifyContent: 'center'}}>
          <View
            style={{
              width: s * 0.36,
              height: s * 0.18,
              borderLeftWidth: STROKE,
              borderBottomWidth: STROKE,
              borderColor: color,
              transform: [{rotate: '-45deg'}],
              marginTop: -s * 0.06,
            }}
          />
        </View>
      </View>
    );
  }

  if (name === 'ideas') {
    // Light bulb: round head over a neck with two base lines
    const head = s * 0.6;
    return (
      <View style={[styles.box, {width: s, height: s}]} {...hidden}>
        <View style={{alignItems: 'center', gap: s * 0.07}}>
          <View style={{width: head, height: head, borderRadius: head, borderWidth: STROKE, borderColor: color}} />
          <View style={{width: s * 0.36, height: STROKE, borderRadius: 1, backgroundColor: color}} />
          <View style={{width: s * 0.24, height: STROKE, borderRadius: 1, backgroundColor: color}} />
        </View>
      </View>
    );
  }

  if (name === 'directory') {
    // Contact card: a card outline with an avatar dot and two detail lines
    const card = s * 0.92;
    const head = s * 0.24;
    return (
      <View style={[styles.box, {width: s, height: s}]} {...hidden}>
        <View style={{width: card, height: s * 0.7, borderWidth: STROKE, borderColor: color, borderRadius: s * 0.16, flexDirection: 'row', alignItems: 'center', paddingHorizontal: s * 0.1, gap: s * 0.08}}>
          <View style={{width: head, height: head, borderRadius: head, borderWidth: STROKE - 0.5, borderColor: color}} />
          <View style={{flex: 1, gap: s * 0.07}}>
            <View style={{height: STROKE, borderRadius: 1, backgroundColor: color}} />
            <View style={{height: STROKE, borderRadius: 1, backgroundColor: color, width: '60%', opacity: 0.6}} />
          </View>
        </View>
      </View>
    );
  }

  // account: head and shoulders
  const head = s * 0.42;
  return (
    <View style={[styles.box, {width: s, height: s}]} {...hidden}>
      <View style={{alignItems: 'center', justifyContent: 'flex-end', height: s, gap: s * 0.06}}>
        <View style={{width: head, height: head, borderRadius: head, borderWidth: STROKE, borderColor: color}} />
        <View
          style={{
            width: s * 0.78,
            height: s * 0.34,
            borderTopLeftRadius: s,
            borderTopRightRadius: s,
            borderWidth: STROKE,
            borderBottomWidth: 0,
            borderColor: color,
          }}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  box: {alignItems: 'center', justifyContent: 'center'},
  grid: {flexDirection: 'row', flexWrap: 'wrap', alignContent: 'center', justifyContent: 'center'},
  row: {flexDirection: 'row', alignItems: 'center', gap: 4},
});
