/**
 * Locked screen — shown when biometric lock is active.
 *
 * Account, task and workspace content must NEVER appear here.
 * Cancellation leaves the user on this screen (no sign-out).
 * Biometric invalidation (enrollment changed) triggers a forced sign-out.
 */

import React, {useEffect, useState} from 'react';
import {StyleSheet, View, AccessibilityInfo} from 'react-native';
import {SafeAreaView} from 'react-native-safe-area-context';

import {brandingLoader} from '../branding/BrandingLoader';
import {Button} from '../design/components/Button';
import {StatusTag} from '../design/components/StatusTag';
import {Text} from '../design/components/Text';
import {useTheme, spacing} from '../design/theme';
import {biometricLock, type BiometricLockState} from '../security/BiometricLock';
import {sessionManager} from '../session';

export function LockedScreen(): React.JSX.Element {
  const theme = useTheme();
  const branding = brandingLoader.resolvedBranding();
  const [lockState, setLockState] = useState<BiometricLockState>('locked');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    const unsub = biometricLock.subscribe(setLockState);
    return unsub;
  }, []);

  async function handleUnlock(): Promise<void> {
    setErrorMessage(null);
    const result = await biometricLock.unlock('Unlock to continue');

    if (result.success) {
      await sessionManager.completeBiometricUnlock(result.credential);
      return;
    }

    if (result.reason === 'invalidated') {
      await sessionManager.endSession({revokeServer: false});
      return;
    }

    if (result.reason === 'cancelled') {return;}

    setErrorMessage(result.message);
    AccessibilityInfo.announceForAccessibility(result.message);
  }

  return (
    <SafeAreaView
      style={[styles.container, {backgroundColor: theme.canvas}]}
      edges={['top', 'bottom']}
    >
      <View style={styles.brandArea}>
        <Text variant="headingMd" color="primary" accessibilityRole="header">
          {branding.appName}
        </Text>
        <StatusTag label="App locked" semantic="neutral" />
      </View>

      <View style={styles.actionArea} accessibilityLiveRegion="polite">
        {errorMessage != null && (
          <Text variant="bodySm" color="danger" style={styles.error}>
            {errorMessage}
          </Text>
        )}
        <Button
          label="Unlock app"
          variant="primary"
          size="lg"
          loading={lockState === 'checking'}
          onPress={() => void handleUnlock()}
          accessibilityLabel="Unlock app with biometrics"
          style={styles.unlockButton}
        />
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: spacing['3xl'],
    paddingHorizontal: spacing.base,
  },
  brandArea: {
    alignItems: 'center',
    gap: spacing.sm,
  },
  actionArea: {
    width: '100%',
    alignItems: 'center',
    gap: spacing.sm,
  },
  unlockButton: {
    width: '100%',
  },
  error: {
    textAlign: 'center',
  },
});
