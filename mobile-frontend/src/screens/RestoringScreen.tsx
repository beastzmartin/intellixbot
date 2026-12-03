/**
 * Restoring screen — displayed while the backend validates or rotates credentials.
 *
 * Session enters the 'ready' state only on explicit server acceptance.
 * Dispatch to phone-verification-required or step-up is handled by the SessionManager.
 */

import React, {useEffect, useState} from 'react';
import {ActivityIndicator, StyleSheet, View} from 'react-native';
import {SafeAreaView} from 'react-native-safe-area-context';

import {brandingLoader} from '../branding/BrandingLoader';
import type {BrandingLoadState} from '../branding/types';
import {Text} from '../design/components/Text';
import {useTheme, spacing} from '../design/theme';

export function RestoringScreen(): React.JSX.Element {
  const theme = useTheme();
  const [brandingState, setBrandingState] = useState<BrandingLoadState>(
    brandingLoader.state,
  );

  useEffect(() => {
    const unsub = brandingLoader.subscribe(setBrandingState);
    return unsub;
  }, []);

  void brandingState;

  const branding = brandingLoader.resolvedBranding();

  return (
    <SafeAreaView
      style={[styles.container, {backgroundColor: theme.canvas}]}
      edges={['top', 'bottom']}
    >
      <View style={styles.brandArea}>
        <Text variant="headingMd" color="primary" accessibilityRole="header">
          {branding.appName}
        </Text>
        <Text variant="bodySm" color="muted" accessibilityLiveRegion="polite">
          Restoring session
        </Text>
      </View>
      <ActivityIndicator
        size="small"
        color={theme.textMuted}
        accessibilityLabel="Restoring session"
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
    gap: spacing.xs,
  },
});
