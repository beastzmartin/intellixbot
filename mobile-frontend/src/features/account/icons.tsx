/**
 * Account icons drawn with plain Views, matching the tab Glyph style (no icon
 * library, no emoji). Decorative: the row label speaks.
 */

import React from 'react';
import {View, type ViewStyle} from 'react-native';

import {Glyph} from '../../design/components/Glyph';

export type AccountIconName =
  | 'person' | 'sliders' | 'phone' | 'mail' | 'key' | 'shield' | 'clock' | 'devices' | 'computer' | 'workspace' | 'signout' | 'bell' | 'invite' | 'google';

const W = 1.5;

export function AccountIcon({name, color, size = 18}: {name: AccountIconName; color: string; size?: number}): React.JSX.Element {
  const s = size;
  const line = (style: ViewStyle): React.JSX.Element => <View style={[{position: 'absolute', backgroundColor: color, borderRadius: 1}, style]} />;
  const box = (style: ViewStyle): React.JSX.Element => <View style={[{position: 'absolute', borderWidth: W, borderColor: color}, style]} />;
  let body: React.ReactNode;
  switch (name) {
    case 'person':
      return <Glyph name="account" color={color} size={s} />;
    case 'workspace':
      return <Glyph name="workspace" color={color} size={s} />;
    case 'sliders':
      body = (
        <>
          {line({left: 0, top: s * 0.28, width: s, height: W})}
          {line({left: 0, top: s * 0.68, width: s, height: W})}
          {line({left: s * 0.62, top: s * 0.14, width: W * 2, height: s * 0.34})}
          {line({left: s * 0.24, top: s * 0.54, width: W * 2, height: s * 0.34})}
        </>
      );
      break;
    case 'phone':
      body = (
        <>
          {box({left: s * 0.22, top: 0, width: s * 0.56, height: s, borderRadius: s * 0.14})}
          {line({left: s * 0.4, top: s * 0.78, width: s * 0.2, height: W})}
        </>
      );
      break;
    case 'computer':
    case 'devices':
      body = (
        <>
          {box({left: s * 0.06, top: s * 0.14, width: s * 0.88, height: s * 0.58, borderRadius: s * 0.1})}
          {line({left: 0, top: s * 0.82, width: s, height: W})}
        </>
      );
      break;
    case 'mail':
      body = (
        <>
          {box({left: 0, top: s * 0.18, width: s, height: s * 0.66, borderRadius: s * 0.12})}
          {line({left: s * 0.1, top: s * 0.38, width: s * 0.46, height: W, transform: [{rotate: '32deg'}]})}
          {line({left: s * 0.44, top: s * 0.38, width: s * 0.46, height: W, transform: [{rotate: '-32deg'}]})}
        </>
      );
      break;
    case 'key':
      body = (
        <>
          {box({left: 0, top: s * 0.28, width: s * 0.46, height: s * 0.46, borderRadius: s})}
          {line({left: s * 0.44, top: s * 0.5, width: s * 0.56, height: W})}
          {line({left: s * 0.78, top: s * 0.5, width: W, height: s * 0.2})}
          {line({left: s * 0.94, top: s * 0.5, width: W, height: s * 0.26})}
        </>
      );
      break;
    case 'shield':
      body = box({left: s * 0.12, top: s * 0.04, width: s * 0.76, height: s * 0.9, borderTopLeftRadius: s * 0.14, borderTopRightRadius: s * 0.14, borderBottomLeftRadius: s * 0.44, borderBottomRightRadius: s * 0.44});
      break;
    case 'clock':
      body = (
        <>
          {box({left: s * 0.04, top: s * 0.04, width: s * 0.92, height: s * 0.92, borderRadius: s})}
          {line({left: s * 0.48, top: s * 0.24, width: W, height: s * 0.3})}
          {line({left: s * 0.48, top: s * 0.52, width: s * 0.22, height: W})}
        </>
      );
      break;
    case 'signout':
      body = (
        <>
          <View style={{position: 'absolute', left: 0, top: s * 0.06, width: s * 0.52, height: s * 0.88, borderColor: color, borderWidth: W, borderRightWidth: 0, borderTopLeftRadius: s * 0.14, borderBottomLeftRadius: s * 0.14}} />
          {line({left: s * 0.34, top: s * 0.47, width: s * 0.62, height: W})}
          <View style={{position: 'absolute', left: s * 0.62, top: s * 0.33, width: s * 0.32, height: s * 0.32, borderTopWidth: W, borderRightWidth: W, borderColor: color, transform: [{rotate: '45deg'}]}} />
        </>
      );
      break;
    case 'bell':
      body = (
        <>
          {box({left: s * 0.18, top: s * 0.08, width: s * 0.64, height: s * 0.66, borderTopLeftRadius: s * 0.32, borderTopRightRadius: s * 0.32})}
          {line({left: s * 0.06, top: s * 0.72, width: s * 0.88, height: W})}
          {line({left: s * 0.4, top: s * 0.86, width: s * 0.2, height: W})}
        </>
      );
      break;
    case 'invite':
      body = (
        <>
          {box({left: 0, top: s * 0.06, width: s * 0.88, height: s * 0.88, borderRadius: s})}
          {line({left: s * 0.24, top: s * 0.48, width: s * 0.4, height: W})}
          {line({left: s * 0.435, top: s * 0.29, width: W, height: s * 0.4})}
        </>
      );
      break;
    case 'google':
      body = (
        <>
          {box({left: s * 0.06, top: s * 0.06, width: s * 0.88, height: s * 0.88, borderRadius: s})}
          {line({left: s * 0.5, top: s * 0.47, width: s * 0.42, height: W})}
        </>
      );
      break;
  }
  return (
    <View style={{width: s, height: s}} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      {body}
    </View>
  );
}
