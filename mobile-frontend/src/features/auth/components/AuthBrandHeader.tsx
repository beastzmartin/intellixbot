/**
 * Brand header shown above auth method screens.
 *
 * Uses the BrandingLoader's resolved branding (loaded during Bootstrap).
 * Falls back gracefully to the neutral "ATMP" identity when branding is
 * unavailable or fails to load.
 */

import React, {useEffect, useState} from 'react';
import {Image, StyleSheet, View} from 'react-native';

import {brandingLoader} from '../../../branding/BrandingLoader';
import {Text} from '../../../design/components/Text';
import {radius, spacing, useTheme} from '../../../design/theme';

export function AuthBrandHeader(): React.JSX.Element {
  const tokens = useTheme();
  const [, setBrandTick] = useState(0);
  const [imageFailed, setImageFailed] = useState(false);

  useEffect(() => brandingLoader.subscribe(() => setBrandTick(t => t + 1)), []);

  const branding = brandingLoader.resolvedBranding();

  useEffect(() => {
    setImageFailed(false);
  }, [branding.logoUrl]);

  return (
    <View style={styles.container}>
      {branding.logoUrl != null && !imageFailed ? (
        <Image
          source={{uri: branding.logoUrl}}
          style={styles.logo}
          accessibilityLabel={`${branding.appName ?? 'ATMP'} logo`}
          resizeMode="contain"
          onError={() => setImageFailed(true)}
        />
      ) : (
        <View
          style={[
            styles.logoPlaceholder,
            {backgroundColor: tokens.brandFill},
          ]}
        >
          <Text variant="displaySm" color="onBrand">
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
    paddingVertical: spacing.xl,
    gap: spacing.sm,
  },
  logo: {
    width: 72,
    height: 72,
    borderRadius: radius.xl,
  },
  logoPlaceholder: {
    width: 72,
    height: 72,
    borderRadius: radius.xl,
    justifyContent: 'center',
    alignItems: 'center',
  },
  appName: {
    marginTop: spacing.xs,
  },
  tagline: {
    textAlign: 'center',
    maxWidth: 260,
  },
});
