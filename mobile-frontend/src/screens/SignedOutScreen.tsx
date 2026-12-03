/**
 * Signed-out screen — entry point for Part 2.
 *
 * Renders only the brand identity and a placeholder until Part 2
 * provides the OTP / Google / social auth flow.
 * No authentication action is performed here — this screen is a hand-off surface.
 */

import React, {useEffect, useState} from 'react';
import {StyleSheet, View} from 'react-native';
import {SafeAreaView} from 'react-native-safe-area-context';

import {brandingLoader} from '../branding/BrandingLoader';
import type {BrandingLoadState} from '../branding/types';
import {Text} from '../design/components/Text';
import {useTheme, spacing} from '../design/theme';

export function SignedOutScreen(): React.JSX.Element {
  const theme = useTheme();
  const [, setBrandingState] = useState<BrandingLoadState>(brandingLoader.state);

  useEffect(() => {
    const unsub = brandingLoader.subscribe(setBrandingState);
    return unsub;
  }, []);

  const branding = brandingLoader.resolvedBranding();

  return (
    <SafeAreaView
      style={[styles.container, {backgroundColor: theme.canvas}]}
      edges={['top', 'bottom']}
    >
      <View style={styles.brandArea}>
        <Text variant="displaySm" color="primary" accessibilityRole="header">
          {branding.appName}
        </Text>
        {branding.tagline != null ? (
          <Text variant="bodyLg" color="muted">
            {branding.tagline}
          </Text>
        ) : null}
      </View>

      <View style={styles.authArea}>
        <Text variant="bodySm" color="muted" style={styles.partNote}>
          Auth screens — Part 2
        </Text>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    paddingHorizontal: spacing.base,
    paddingVertical: spacing['2xl'],
  },
  brandArea: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
  },
  authArea: {
    alignItems: 'center',
  },
  partNote: {
    textAlign: 'center',
  },
});
