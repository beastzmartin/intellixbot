import React from 'react';

import {BrandIcon} from '../../design/components/BrandIcon';
import {Glyph} from '../../design/components/Glyph';
import {Icon, type IconName} from '../../design/components/Icon';

/**
 * Account & identity icons routed cleanly through Graphite SVG `Icon`,
 * `Glyph`, and `BrandIcon` primitives (zero View-drawn glyphs).
 */
export type AccountIconName =
  | 'person'
  | 'sliders'
  | 'phone'
  | 'mail'
  | 'key'
  | 'shield'
  | 'clock'
  | 'devices'
  | 'computer'
  | 'workspace'
  | 'signout'
  | 'bell'
  | 'invite'
  | 'google';

const ACCOUNT_ICON_MAP: Record<Exclude<AccountIconName, 'person' | 'workspace' | 'google'>, IconName> = {
  sliders: 'sliders',
  phone: 'smartphone',
  mail: 'mail',
  key: 'key',
  shield: 'shield',
  clock: 'clock',
  devices: 'smartphone',
  computer: 'monitor',
  signout: 'log-out',
  bell: 'bell',
  invite: 'plus',
};

export function AccountIcon({name, color, size = 18}: {name: AccountIconName; color: string; size?: number}): React.JSX.Element {
  if (name === 'person') {
    return <Glyph name="account" color={color} size={size} />;
  }
  if (name === 'workspace') {
    return <Glyph name="workspace" color={color} size={size} />;
  }
  if (name === 'google') {
    return <BrandIcon name="google" size={size} />;
  }
  return <Icon name={ACCOUNT_ICON_MAP[name]} color={color} size={size} />;
}
