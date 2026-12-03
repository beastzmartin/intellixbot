/**
 * Bootstrap screen — first frame shown before JavaScript has resolved session state.
 *
 * Runs branding fetch and local session discovery in parallel.
 * Renders the real app name and logo as they arrive.
 * Transitions to Signed-out when no stored credential is found.
 *
 * The native system launch screen (LaunchScreen.storyboard / splash XML) must
 * show independently before this JS screen mounts.  See ios/NATIVE_CONFIG.md.
 */

import React, {useEffect, useState} from 'react';
import {ActivityIndicator, Image, StyleSheet, View} from 'react-native';
import {SafeAreaView} from 'react-native-safe-area-context';

import {brandingLoader} from '../branding/BrandingLoader';
import type {BrandingLoadState} from '../branding/types';
import {Text} from '../design/components/Text';
import {useTheme, spacing} from '../design/theme';
import {sessionManager} from '../session';

export function BootstrapScreen(): React.JSX.Element {
  const theme = useTheme();
  const [brandingState, setBrandingState] = useState<BrandingLoadState>(
    brandingLoader.state,
  );

  useEffect(() => {
    const unsub = brandingLoader.subscribe(setBrandingState);
    return unsub;
  }, []);

  useEffect(() => {
    void Promise.all([brandingLoader.load(), sessionManager.bootstrap()]);
  }, []);

  const branding = brandingLoader.resolvedBranding();

  return (
    <SafeAreaView
      style={[styles.container, {backgroundColor: theme.canvas}]}
      edges={['top', 'bottom']}
    >
      <View style={styles.brandArea}>
        {branding.logoUrl != null && brandingState.status === 'loaded' ? (
          <Image
            source={{uri: branding.logoUrl}}
            style={styles.logo}
            accessibilityLabel={`${branding.appName} logo`}
            resizeMode="contain"
          />
        ) : null}
        <Text variant="headingLg" color="primary" accessibilityRole="header">
          {branding.appName}
        </Text>
        {branding.tagline != null ? (
          <Text variant="bodyMd" color="muted" style={styles.tagline}>
            {branding.tagline}
          </Text>
        ) : null}
      </View>

      <ActivityIndicator
        size="small"
        color={theme.textMuted}
        accessibilityLabel="Loading"
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.base,
  },
  brandArea: {
    alignItems: 'center',
    gap: spacing.sm,
  },
  logo: {
    width: 72,
    height: 72,
  },
  tagline: {
    marginTop: spacing.xs,
  },
});
