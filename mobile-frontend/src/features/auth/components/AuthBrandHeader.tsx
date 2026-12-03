/**
 * Brand header shown above auth method screens.
 *
 * Uses the BrandingLoader's resolved branding (loaded during Bootstrap).
 * Falls back gracefully to the neutral "ATMP" identity when branding is
 * unavailable.
 */

import React, {useEffect, useState} from 'react';
import {View, Image, StyleSheet} from 'react-native';

import {brandingLoader} from '../../../branding/BrandingLoader';
import {Text} from '../../../design/components/Text';
import {useTheme} from '../../../design/theme';

export function AuthBrandHeader(): React.JSX.Element {
  const tokens = useTheme();
  const [, setBrandTick] = useState(0);

  useEffect(() => brandingLoader.subscribe(() => setBrandTick(t => t + 1)), []);

  const branding = brandingLoader.resolvedBranding();

  return (
    <View style={styles.container}>
      {branding.logoUrl != null ? (
        <Image
          source={{uri: branding.logoUrl}}
          style={styles.logo}
          accessibilityLabel={`${branding.appName ?? 'ATMP'} logo`}
          resizeMode="contain"
        />
      ) : (
        <View
          style={[
            styles.logoPlaceholder,
            {backgroundColor: tokens.brandPrimary},
          ]}
        >
          <Text variant="labelMd" color="inverse" style={styles.logoInitial}>
            {(branding.appName ?? 'A')[0]?.toUpperCase() ?? 'A'}
          </Text>
        </View>
      )}
      <Text variant="headingLg" color="primary" style={styles.appName}>
        {branding.appName ?? 'ATMP'}
      </Text>
      {branding.tagline != null && branding.tagline !== '' && (
        <Text variant="caption" color="muted" style={styles.tagline}>
          {branding.tagline}
        </Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    alignItems: 'center',
    paddingVertical: 24,
    gap: 8,
  },
  logo: {
    width: 72,
    height: 72,
    borderRadius: 16,
  },
  logoPlaceholder: {
    width: 72,
    height: 72,
    borderRadius: 16,
    justifyContent: 'center',
    alignItems: 'center',
  },
  logoInitial: {
    fontSize: 32,
  },
  appName: {
    marginTop: 4,
  },
  tagline: {
    textAlign: 'center',
    maxWidth: 260,
  },
});
