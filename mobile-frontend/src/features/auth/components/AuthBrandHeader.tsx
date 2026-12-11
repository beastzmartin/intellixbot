/**
 * Compact Graphite 2.0 brand header for auth & account flows.
 *
 * Uses BrandingLoader's resolved branding (loaded during Bootstrap) and falls
 * back gracefully to the neutral "ATMP" identity when unavailable.
 * Compact horizontal lockup keeps the header <= 15% of viewport height so the
 * full login flow sits above the fold on standard mobile viewports.
 */

import React, {useEffect, useState} from 'react';
import {Image, StyleSheet, View} from 'react-native';

import {brandingLoader} from '../../../branding/BrandingLoader';
import {Text} from '../../../design/components/Text';
import {radius, spacing, useTheme} from '../../../design/theme';

interface AuthBrandHeaderProps {
  subtitle?: string | null | undefined;
}

export function AuthBrandHeader({subtitle}: AuthBrandHeaderProps = {}): React.JSX.Element {
  const tokens = useTheme();
  const [, setBrandTick] = useState(0);
  const [imageFailed, setImageFailed] = useState(false);

  useEffect(() => brandingLoader.subscribe(() => setBrandTick(t => t + 1)), []);

  const branding = brandingLoader.resolvedBranding();

  useEffect(() => {
    setImageFailed(false);
  }, [branding.logoUrl]);

  const appName = branding.appName != null && branding.appName.trim() !== '' ? branding.appName : 'ATMP';
  const resolvedSubtitle =
    subtitle !== undefined
      ? subtitle
      : branding.tagline != null && branding.tagline.trim() !== ''
        ? branding.tagline
        : null;

  return (
    <View style={styles.container}>
      {branding.logoUrl != null && !imageFailed ? (
        <Image
          source={{uri: branding.logoUrl}}
          style={styles.logo}
          accessibilityLabel={`${appName} logo`}
          resizeMode="contain"
          onError={() => setImageFailed(true)}
        />
      ) : (
        <View
          style={[styles.logoPlaceholder, {backgroundColor: tokens.brandFill}]}
          importantForAccessibility="no-hide-descendants"
          accessibilityElementsHidden
        >
          <Text variant="headingMd" color="onBrand">
            {appName[0]?.toUpperCase() ?? 'A'}
          </Text>
        </View>
      )}
      <View style={styles.textCol}>
        <Text variant="titleScreen" color="primary" accessibilityRole="header" numberOfLines={2}>
          {appName}
        </Text>
        {resolvedSubtitle != null && resolvedSubtitle !== '' && (
          <Text variant="bodySm" color="secondary" numberOfLines={2}>
            {resolvedSubtitle}
          </Text>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingTop: spacing.xs,
    paddingBottom: spacing.sm,
  },
  logo: {
    width: 44,
    height: 44,
    borderRadius: radius.lg,
  },
  logoPlaceholder: {
    width: 44,
    height: 44,
    borderRadius: radius.lg,
    justifyContent: 'center',
    alignItems: 'center',
  },
  textCol: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
});
