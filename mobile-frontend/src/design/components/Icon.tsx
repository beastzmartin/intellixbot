/**
 * The app's one interface icon set.
 *
 * Drawn with plain Views on a square canvas: one stroke weight (1.5pt), round
 * ends, colour from the caller's text role. No icon font, no emoji and no new
 * dependency: an SVG renderer (react-native-svg) and an outline set
 * (lucide-react-native) are PROPOSED in DEC-206 and need the owner's approval.
 * When they are approved, only this file changes: every screen asks for an
 * icon by name.
 *
 * Icons are decorative: they are hidden from screen readers and the control
 * that holds them carries the label.
 */

import React from 'react';
import {View, type ViewStyle} from 'react-native';

export type IconName =
  | 'search'
  | 'filter'
  | 'list'
  | 'board'
  | 'plus'
  | 'more'
  | 'check'
  | 'chevron-down'
  | 'chevron-right'
  | 'chevron-left'
  | 'chevron-up'
  | 'arrow-left'
  | 'close'
  | 'calendar'
  | 'clock'
  | 'pin'
  | 'bell'
  | 'user'
  | 'info'
  | 'alert'
  | 'lock'
  | 'mic'
  | 'folder'
  | 'chart'
  | 'inbox'
  | 'trash';

export const ICON_NAMES: ReadonlyArray<IconName> = [
  'search', 'filter', 'list', 'board', 'plus', 'more', 'check', 'chevron-down', 'chevron-right', 'chevron-left', 'chevron-up',
  'arrow-left', 'close', 'calendar', 'clock', 'pin', 'bell', 'user', 'info', 'alert', 'lock', 'mic', 'folder', 'chart', 'inbox', 'trash',
];

const W = 1.5;

export function Icon({name, color, size = 18}: {name: IconName; color: string; size?: number}): React.JSX.Element {
  const s = size;
  /** Absolutely placed bar on the s×s canvas. */
  const bar = (style: ViewStyle): React.JSX.Element => <View style={[{position: 'absolute', backgroundColor: color, borderRadius: W}, style]} />;
  /** Absolutely placed outline. */
  const box = (style: ViewStyle): React.JSX.Element => <View style={[{position: 'absolute', borderWidth: W, borderColor: color}, style]} />;
  const line = (width: number, extra?: ViewStyle): React.JSX.Element => <View style={[{width, height: W, backgroundColor: color, borderRadius: W}, extra]} />;
  const chevron = (rotate: string, extra?: ViewStyle): React.JSX.Element => (
    <View style={[{width: s * 0.38, height: s * 0.38, borderRightWidth: W, borderBottomWidth: W, borderColor: color, transform: [{rotate}]}, extra]} />
  );

  let body: React.ReactNode;
  switch (name) {
    case 'search':
      body = (
        <>
          {box({width: s * 0.62, height: s * 0.62, borderRadius: s, top: s * 0.06, left: s * 0.06})}
          {bar({width: s * 0.34, height: W, right: s * 0.02, bottom: s * 0.16, transform: [{rotate: '45deg'}]})}
        </>
      );
      break;
    case 'filter':
      body = (
        <View style={{alignItems: 'center', gap: s * 0.16}}>
          {line(s * 0.85)}
          {line(s * 0.55)}
          {line(s * 0.25)}
        </View>
      );
      break;
    case 'list':
      body = (
        <View style={{gap: s * 0.2}}>
          {line(s * 0.85)}
          {line(s * 0.85)}
          {line(s * 0.85)}
        </View>
      );
      break;
    case 'board':
      body = (
        <View style={{flexDirection: 'row', gap: 2, height: s * 0.8}}>
          {[1, 0.65, 0.85].map((h, i) => (
            <View key={i} style={{width: s * 0.24, height: s * 0.8 * h, borderWidth: W, borderColor: color, borderRadius: 2}} />
          ))}
        </View>
      );
      break;
    case 'plus':
      body = (
        <>
          {line(s * 0.8)}
          {line(s * 0.8, {position: 'absolute', transform: [{rotate: '90deg'}]})}
        </>
      );
      break;
    case 'more':
      body = (
        <View style={{flexDirection: 'row', gap: s * 0.17}}>
          {[0, 1, 2].map(i => (
            <View key={i} style={{width: s * 0.19, height: s * 0.19, borderRadius: s, backgroundColor: color}} />
          ))}
        </View>
      );
      break;
    case 'check':
      body = <View style={{width: s * 0.62, height: s * 0.34, borderLeftWidth: 2, borderBottomWidth: 2, borderColor: color, transform: [{rotate: '-45deg'}], marginTop: -s * 0.1}} />;
      break;
    case 'chevron-down':
      body = chevron('45deg', {marginTop: -s * 0.18});
      break;
    case 'chevron-up':
      body = chevron('-135deg', {marginTop: s * 0.18});
      break;
    case 'chevron-right':
      body = chevron('-45deg', {marginLeft: -s * 0.18});
      break;
    case 'chevron-left':
      body = chevron('135deg', {marginLeft: s * 0.18});
      break;
    case 'arrow-left':
      body = (
        <>
          {bar({width: s * 0.78, height: W, left: s * 0.12, top: s * 0.5 - W / 2})}
          <View style={{position: 'absolute', left: s * 0.14, top: s * 0.5 - s * 0.19, width: s * 0.38, height: s * 0.38, borderLeftWidth: W, borderBottomWidth: W, borderColor: color, transform: [{rotate: '45deg'}]}} />
        </>
      );
      break;
    case 'close':
      body = (
        <>
          {line(s * 0.7, {position: 'absolute', transform: [{rotate: '45deg'}]})}
          {line(s * 0.7, {position: 'absolute', transform: [{rotate: '-45deg'}]})}
        </>
      );
      break;
    case 'calendar':
      body = (
        <>
          {box({left: s * 0.1, top: s * 0.16, width: s * 0.8, height: s * 0.74, borderRadius: s * 0.14})}
          {bar({left: s * 0.1, top: s * 0.38, width: s * 0.8, height: W})}
          {bar({left: s * 0.3, top: s * 0.06, width: W, height: s * 0.2})}
          {bar({left: s * 0.68, top: s * 0.06, width: W, height: s * 0.2})}
        </>
      );
      break;
    case 'clock':
      body = (
        <>
          {box({left: s * 0.06, top: s * 0.06, width: s * 0.88, height: s * 0.88, borderRadius: s})}
          {bar({left: s * 0.5 - W / 2, top: s * 0.24, width: W, height: s * 0.28})}
          {bar({left: s * 0.5 - W / 2, top: s * 0.5 - W / 2, width: s * 0.2, height: W})}
        </>
      );
      break;
    case 'pin':
      body = (
        <>
          {box({left: s * 0.22, top: s * 0.04, width: s * 0.56, height: s * 0.56, borderRadius: s})}
          <View style={{position: 'absolute', left: s * 0.5 - s * 0.08, top: s * 0.24, width: s * 0.16, height: s * 0.16, borderRadius: s, backgroundColor: color}} />
          {bar({left: s * 0.5 - W / 2, top: s * 0.6, width: W, height: s * 0.32})}
        </>
      );
      break;
    case 'bell':
      body = (
        <>
          <View
            style={{
              position: 'absolute',
              left: s * 0.2,
              top: s * 0.1,
              width: s * 0.6,
              height: s * 0.62,
              borderWidth: W,
              borderBottomWidth: 0,
              borderColor: color,
              borderTopLeftRadius: s * 0.3,
              borderTopRightRadius: s * 0.3,
            }}
          />
          {bar({left: s * 0.1, top: s * 0.72, width: s * 0.8, height: W})}
          {bar({left: s * 0.42, top: s * 0.84, width: s * 0.16, height: W * 1.4})}
        </>
      );
      break;
    case 'user':
      body = (
        <>
          {box({left: s * 0.31, top: s * 0.06, width: s * 0.38, height: s * 0.38, borderRadius: s})}
          <View
            style={{
              position: 'absolute',
              left: s * 0.12,
              top: s * 0.56,
              width: s * 0.76,
              height: s * 0.38,
              borderWidth: W,
              borderBottomWidth: 0,
              borderColor: color,
              borderTopLeftRadius: s * 0.38,
              borderTopRightRadius: s * 0.38,
            }}
          />
        </>
      );
      break;
    case 'info':
    case 'alert': {
      const up = name === 'alert';
      body = (
        <>
          {box({left: s * 0.06, top: s * 0.06, width: s * 0.88, height: s * 0.88, borderRadius: s})}
          {bar({left: s * 0.5 - W / 2, top: up ? s * 0.26 : s * 0.44, width: W, height: s * 0.3})}
          <View style={{position: 'absolute', left: s * 0.5 - W, top: up ? s * 0.64 : s * 0.27, width: W * 2, height: W * 2, borderRadius: W, backgroundColor: color}} />
        </>
      );
      break;
    }
    case 'lock':
      body = (
        <>
          <View
            style={{
              position: 'absolute',
              left: s * 0.3,
              top: s * 0.08,
              width: s * 0.4,
              height: s * 0.4,
              borderWidth: W,
              borderBottomWidth: 0,
              borderColor: color,
              borderTopLeftRadius: s * 0.2,
              borderTopRightRadius: s * 0.2,
            }}
          />
          {box({left: s * 0.16, top: s * 0.42, width: s * 0.68, height: s * 0.5, borderRadius: s * 0.1})}
        </>
      );
      break;
    case 'mic':
      body = (
        <>
          {box({left: s * 0.34, top: s * 0.04, width: s * 0.32, height: s * 0.56, borderRadius: s})}
          <View
            style={{
              position: 'absolute',
              left: s * 0.18,
              top: s * 0.34,
              width: s * 0.64,
              height: s * 0.38,
              borderWidth: W,
              borderTopWidth: 0,
              borderColor: color,
              borderBottomLeftRadius: s * 0.32,
              borderBottomRightRadius: s * 0.32,
            }}
          />
          {bar({left: s * 0.5 - W / 2, top: s * 0.72, width: W, height: s * 0.18})}
          {bar({left: s * 0.3, top: s * 0.9, width: s * 0.4, height: W})}
        </>
      );
      break;
    case 'folder':
      body = (
        <>
          {box({left: s * 0.06, top: s * 0.14, width: s * 0.4, height: s * 0.2, borderTopLeftRadius: s * 0.08, borderTopRightRadius: s * 0.08, borderBottomWidth: 0})}
          {box({left: s * 0.06, top: s * 0.28, width: s * 0.88, height: s * 0.6, borderRadius: s * 0.1})}
        </>
      );
      break;
    case 'chart':
      body = (
        <>
          {bar({left: s * 0.12, top: s * 0.5, width: s * 0.16, height: s * 0.38, borderRadius: 1})}
          {bar({left: s * 0.42, top: s * 0.14, width: s * 0.16, height: s * 0.74, borderRadius: 1})}
          {bar({left: s * 0.72, top: s * 0.34, width: s * 0.16, height: s * 0.54, borderRadius: 1})}
        </>
      );
      break;
    case 'inbox':
      body = (
        <>
          {box({left: s * 0.08, top: s * 0.16, width: s * 0.84, height: s * 0.7, borderRadius: s * 0.12})}
          {bar({left: s * 0.08, top: s * 0.56, width: s * 0.28, height: W})}
          {bar({left: s * 0.64, top: s * 0.56, width: s * 0.28, height: W})}
          {bar({left: s * 0.36, top: s * 0.66, width: s * 0.28, height: W})}
        </>
      );
      break;
    case 'trash':
      body = (
        <>
          {bar({left: s * 0.1, top: s * 0.2, width: s * 0.8, height: W})}
          {bar({left: s * 0.38, top: s * 0.08, width: s * 0.24, height: W})}
          {box({left: s * 0.2, top: s * 0.28, width: s * 0.6, height: s * 0.64, borderTopWidth: 0, borderBottomLeftRadius: s * 0.1, borderBottomRightRadius: s * 0.1})}
        </>
      );
      break;
  }
  return (
    <View style={{width: s, height: s, alignItems: 'center', justifyContent: 'center'}} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden pointerEvents="none">
      {body}
    </View>
  );
}
