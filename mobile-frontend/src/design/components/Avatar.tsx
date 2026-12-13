/**
 * Unified Graphite Avatar + AvatarStack (`UIX-015`).
 * Handles authenticated `/api/v1/files/assets/.../download` sources, HTTPS URLs,
 * broken-image fallback, deterministic initials, and stacked group summaries.
 */

import React, {useState} from 'react';
import {Image, StyleSheet, View} from 'react-native';

import {secureImageSource} from '../../infrastructure/downloads/secureAttachment';
import {sizes, useTheme} from '../theme';

import {Icon} from './Icon';
import {Text, type TextVariant} from './Text';

export type AvatarSize = keyof typeof sizes.avatar | number;

const ASSET_PATH = /^\/api\/v1(\/files\/assets\/[A-Za-z0-9_-]+\/download(\?inline=1)?)$/;

export function avatarInitials(name: string | null | undefined): string {
  const clean = (name ?? '').trim();
  if (!clean) {
    return '';
  }
  const parts = clean.split(/\s+/).filter(Boolean);
  if (parts.length === 1) {
    return (parts[0] ?? '').slice(0, 2).toUpperCase();
  }
  const first = parts[0]?.[0] ?? '';
  const last = parts[parts.length - 1]?.[0] ?? '';
  return `${first}${last}`.toUpperCase();
}

export function avatarSource(url: string | null | undefined): {uri: string; headers?: Record<string, string>} | null {
  if (url == null || url === '') {
    return null;
  }
  const asset = ASSET_PATH.exec(url);
  if (asset != null) {
    const r = secureImageSource(asset[1] as string);
    return r.ok ? r.source : null;
  }
  return /^https:\/\//.test(url) ? {uri: url} : null;
}

function resolveSize(size: AvatarSize): number {
  return typeof size === 'number' ? size : sizes.avatar[size];
}

export interface AvatarProps {
  name: string | null | undefined;
  url?: string | null | undefined;
  size?: AvatarSize | undefined;
  ringColor?: string | undefined;
  tone?: 'neutral' | 'brand' | undefined;
}

export function Avatar({
  name,
  url,
  size = 'md',
  ringColor,
  tone = 'brand',
}: AvatarProps): React.JSX.Element {
  const tokens = useTheme();
  const [broken, setBroken] = useState<string | null>(null);
  const px = resolveSize(size);
  const source = avatarSource(url);
  const bg = tone === 'neutral' ? tokens.surfaceSecondary : tokens.brandSubtle;
  const fgColor: 'brand' | 'primary' = tone === 'neutral' ? 'primary' : 'brand';
  const ring = ringColor != null ? {borderWidth: 2, borderColor: ringColor} : null;
  const shape = {width: px, height: px, borderRadius: px / 2, backgroundColor: bg};

  if (source != null && broken !== source.uri) {
    return (
      <Image
        source={source}
        style={[shape, ring]}
        onError={() => setBroken(source.uri)}
        accessibilityLabel={name ?? 'Avatar'}
      />
    );
  }

  const letters = avatarInitials(name);
  const textVariant: TextVariant = px <= 24 ? 'caption' : px <= 36 ? 'labelSm' : 'headingSm';
  return (
    <View
      style={[styles.center, shape, ring]}
      accessibilityLabel={name ?? 'Avatar'}
      accessibilityElementsHidden={letters === ''}
      importantForAccessibility={letters === '' ? 'no-hide-descendants' : 'yes'}
    >
      {letters !== '' ? (
        <Text variant={textVariant} color={fgColor} allowFontScaling={false}>
          {letters}
        </Text>
      ) : (
        <Icon name="user" color={tokens.textSecondary} size={Math.max(12, Math.round(px * 0.45))} />
      )}
    </View>
  );
}

export interface AvatarStackItem {
  id?: string | undefined;
  name: string | null | undefined;
  url?: string | null | undefined;
}

export function AvatarStack({
  items,
  max = 4,
  size = 'sm',
  ringColor,
}: {
  items: ReadonlyArray<AvatarStackItem>;
  max?: number | undefined;
  size?: AvatarSize | undefined;
  ringColor?: string | undefined;
}): React.JSX.Element | null {
  const tokens = useTheme();
  if (items.length === 0) {
    return null;
  }
  const px = resolveSize(size);
  const overlap = -Math.round(px * 0.3);
  const shown = items.slice(0, Math.max(1, max));
  const extra = Math.max(0, items.length - shown.length);
  const names = shown.map(i => i.name?.trim()).filter(Boolean) as string[];
  const a11y =
    extra > 0
      ? `${names.join(', ')}, and ${extra} more`
      : names.length > 0
        ? names.join(', ')
        : `${items.length} members`;

  return (
    <View style={styles.stack} accessible accessibilityLabel={a11y}>
      {shown.map((item, index) => (
        <View key={item.id ?? `${item.name ?? 'm'}-${index}`} style={index > 0 ? {marginLeft: overlap} : undefined}>
          <Avatar
            name={item.name}
            url={item.url}
            size={px}
            ringColor={ringColor ?? tokens.canvas}
          />
        </View>
      ))}
      {extra > 0 && (
        <View
          style={[
            styles.center,
            {
              width: px,
              height: px,
              borderRadius: px / 2,
              marginLeft: overlap,
              backgroundColor: tokens.surfaceTertiary,
              borderWidth: 2,
              borderColor: ringColor ?? tokens.canvas,
            },
          ]}
        >
          <Text variant="caption" color="secondary" allowFontScaling={false} style={styles.tabular}>
            +{extra}
          </Text>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  center: {alignItems: 'center', justifyContent: 'center'},
  stack: {flexDirection: 'row', alignItems: 'center'},
  tabular: {fontVariant: ['tabular-nums']},
});
