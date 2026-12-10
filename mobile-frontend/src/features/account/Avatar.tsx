/** Profile picture: uploaded assets need the bearer token; otherwise initials. */

import React, {useState} from 'react';
import {Image, StyleSheet, View} from 'react-native';

import {Text, type TextVariant} from '../../design/components/Text';
import {useTheme} from '../../design/theme';
import {secureImageSource} from '../../infrastructure/downloads/secureAttachment';

import {AccountIcon} from './icons';
import {initials} from './logic';

const ASSET_PATH = /^\/api\/v1(\/files\/assets\/[A-Za-z0-9_-]+\/download(\?inline=1)?)$/;

export function avatarSource(url: string | null | undefined): {uri: string; headers?: Record<string, string>} | null {
  if (url == null) {
    return null;
  }
  const asset = ASSET_PATH.exec(url);
  if (asset != null) {
    const r = secureImageSource(asset[1] as string);
    return r.ok ? r.source : null;
  }
  return /^https:\/\//.test(url) ? {uri: url} : null;
}

export function Avatar({name, url, size}: {name: string | null | undefined; url: string | null | undefined; size: number}): React.JSX.Element {
  const tokens = useTheme();
  const [broken, setBroken] = useState<string | null>(null);
  const source = avatarSource(url);
  const shape = {width: size, height: size, borderRadius: size / 2, backgroundColor: tokens.surfaceElevated};
  if (source != null && broken !== source.uri) {
    return <Image source={source} style={shape} onError={() => setBroken(source.uri)} accessibilityLabel="Profile picture" />;
  }
  const letters = initials(name);
  const textVariant: TextVariant = size <= 28 ? 'caption' : size <= 38 ? 'labelSm' : 'headingSm';
  return (
    <View style={[styles.center, shape]} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      {letters !== '' ? (
        <Text variant={textVariant} color="primary" allowFontScaling={false}>
          {letters}
        </Text>
      ) : (
        <AccountIcon name="person" color={tokens.textSecondary} size={size * 0.45} />
      )}
    </View>
  );
}

const styles = StyleSheet.create({center: {alignItems: 'center', justifyContent: 'center'}});
