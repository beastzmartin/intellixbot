import React from 'react';
import {StyleSheet, View} from 'react-native';

/**
 * Minimal geometric tab glyphs drawn with hairline views (no icon font,
 * no emoji). Decorative: hidden from screen readers; the tab label speaks.
 */
export type GlyphName = 'workspace' | 'directory' | 'tasks' | 'approvals' | 'ideas' | 'account';

export function Glyph({name, color, size = 20}: {name: GlyphName; color: string; size?: number}): React.JSX.Element {
  const s = size;
  const stroke = 1.5;
  if (name === 'workspace') {
    const cell = (s - stroke * 3) / 2;
    return (
      <View style={{width: s, height: s, flexDirection: 'row', flexWrap: 'wrap', gap: stroke}} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
        {[0, 1, 2, 3].map(i => (
          <View key={i} style={{width: cell, height: cell, borderWidth: stroke, borderColor: color, borderRadius: 2}} />
        ))}
      </View>
    );
  }
  if (name === 'tasks') {
    // Checklist-style: three horizontal lines with a leading tick box
    const lineH = s * 0.14;
    const gap = (s - lineH * 3) / 4;
    const boxSize = lineH + gap;
    return (
      <View style={{width: s, height: s, justifyContent: 'center', gap}} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
        {[0, 1, 2].map(i => (
          <View key={i} style={{flexDirection: 'row', alignItems: 'center', gap: 4}}>
            <View style={{width: boxSize, height: boxSize, borderWidth: stroke, borderColor: color, borderRadius: 2}} />
            <View style={{flex: 1, height: lineH, borderRadius: 1, backgroundColor: color, opacity: i === 0 ? 1 : 0.5}} />
          </View>
        ))}
      </View>
    );
  }
  if (name === 'approvals') {
    // Architectural stamp / check-frame glyph
    return (
      <View style={{width: s, height: s, justifyContent: 'center', alignItems: 'center'}} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
        <View style={{width: s * 0.85, height: s * 0.85, borderWidth: stroke, borderColor: color, borderRadius: 4, justifyContent: 'center', alignItems: 'center'}}>
          <View style={{width: s * 0.42, height: s * 0.24, borderLeftWidth: stroke, borderBottomWidth: stroke, borderColor: color, transform: [{rotate: '-45deg'}], marginTop: -2}} />
        </View>
      </View>
    );
  }
  if (name === 'ideas') {
    // Minimalist lightbulb / spark diamond outline
    return (
      <View style={{width: s, height: s, justifyContent: 'center', alignItems: 'center'}} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
        <View style={{width: s * 0.56, height: s * 0.56, borderRadius: s, borderWidth: stroke, borderColor: color}} />
        <View style={{width: s * 0.34, height: stroke, backgroundColor: color, marginTop: 2, borderRadius: 1}} />
      </View>
    );
  }
  if (name === 'directory') {
    return (
      <View style={[styles.row, {width: s, height: s}]} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
        <View style={{width: s * 0.45, height: s * 0.45, borderRadius: s, borderWidth: stroke, borderColor: color}} />
        <View style={{width: s * 0.45, height: s * 0.45, borderRadius: s, borderWidth: stroke, borderColor: color, marginLeft: -s * 0.1}} />
      </View>
    );
  }
  return (
    <View style={[styles.col, {width: s, height: s}]} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
      <View style={{width: s * 0.42, height: s * 0.42, borderRadius: s, borderWidth: stroke, borderColor: color}} />
      <View style={{width: s * 0.8, height: s * 0.36, borderTopLeftRadius: s, borderTopRightRadius: s, borderWidth: stroke, borderBottomWidth: 0, borderColor: color, marginTop: 2}} />
    </View>
  );
}

const styles = StyleSheet.create({
  row: {flexDirection: 'row', alignItems: 'center', justifyContent: 'center'},
  col: {alignItems: 'center', justifyContent: 'flex-end'},
});
