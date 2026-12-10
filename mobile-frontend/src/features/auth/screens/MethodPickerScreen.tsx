/**
 * Auth method picker.
 *
 * Loads available sign-in methods from GET /api/v1/auth/providers on mount
 * (PROVISIONAL — schema unknown until contracts/api/openapi.json exists).
 * Falls back to showing all methods when provider discovery fails so the
 * user is never permanently blocked by a network error.
 *
 * Google sign-in is initiated inline here (native OS picker, not a separate
 * screen). All other methods navigate the user to a dedicated screen.
 */

import React, {useEffect} from 'react';
import {ScrollView, StyleSheet, View} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';

import {getEnvironment} from '../../../config/environment';
import {BrandIcon} from '../../../design/components/BrandIcon';
import {Button} from '../../../design/components/Button';
import {ScreenState} from '../../../design/components/ScreenState';
import {SkeletonList} from '../../../design/components/Skeleton';
import {Text} from '../../../design/components/Text';
import {useTheme} from '../../../design/theme';
import {accountFlowCoordinator} from '../accountFlows/coordinator';
import {AuthBrandHeader} from '../components/AuthBrandHeader';
import {useAuthFlow} from '../hooks/useAuthFlow';

export function MethodPickerScreen(): React.JSX.Element {
  const tokens = useTheme();
  const insets = useSafeAreaInsets();
  const {state, actions} = useAuthFlow();

  const env = getEnvironment();
  const googleEnabled = env.googleWebClientId != null;

  useEffect(() => {
    if (state.phase === 'idle' || state.phase === 'loading-providers') {
      return;
    }
    // Already at method-picker or deeper; no re-fetch needed
  }, [state.phase]);

  useEffect(() => {
    // Load providers on first mount
    void actions.loadProviders();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const isDiscovering = state.phase === 'loading-providers';

  // Determine which methods to show:
  // If providers are loaded, respect them. Otherwise show all as fallback.
  const hasProviders = state.providers != null && state.providers.length > 0;
  // Only methods the server confirmed are shown (GET /auth/providers says
  // "clients must hide everything else"). A failed lookup shows none plus the error.
  const isEnabled = (id: string): boolean => {
    if (!hasProviders || state.providers == null) {
      return false;
    }
    const p = state.providers.find(p => p.id === id);
    return p?.enabled ?? false;
  };

  return (
    <ScrollView
      contentContainerStyle={[
        styles.container,
        {
          backgroundColor: tokens.canvas,
          paddingTop: insets.top + 16,
          paddingBottom: insets.bottom + 24,
        },
      ]}
      keyboardShouldPersistTaps="handled"
    >
      <AuthBrandHeader />

      <View style={styles.methodsSection}>
        <Text variant="headingMd" color="primary" style={styles.sectionTitle}>
          Sign in to continue
        </Text>

        {isDiscovering ? (
          <View accessibilityLabel="Loading sign-in options" accessibilityRole="progressbar" style={styles.loadingIndicator}>
            <SkeletonList rows={3} />
          </View>
        ) : !hasProviders ? (
          <ScreenState
            kind="error"
            title="Unable to load sign-in options"
            message={state.error ?? 'Check your connection and try again.'}
            onRetry={() => void actions.loadProviders()}
          />
        ) : (
          <View style={styles.methods}>
            {/* WhatsApp OTP — primary method */}
            {isEnabled('whatsapp_otp') && (
              <Button
                variant="primary"
                size="lg"
                label="Continue with WhatsApp"
                leading={<BrandIcon name="whatsapp" size={20} />}
                onPress={actions.selectWhatsApp}
                accessibilityHint="Sign in by receiving a one-time code on WhatsApp"
                style={styles.methodButton}
              />
            )}

            {/* Google Sign-In */}
            {googleEnabled && isEnabled('google') && (
              <Button
                variant="secondary"
                size="lg"
                label="Continue with Google"
                leading={<BrandIcon name="google" size={20} />}
                onPress={actions.signInWithGoogle}
                loading={state.phase === 'google-signing'}
                accessibilityHint="Sign in with your Google account"
                style={styles.methodButton}
              />
            )}

            {/* Email + Password */}
            {isEnabled('email_password') && (
              <Button
                variant="secondary"
                size="lg"
                label="Continue with Email"
                icon="mail"
                onPress={actions.selectEmailPassword}
                accessibilityHint="Sign in with your email address and password"
                style={styles.methodButton}
              />
            )}

            {/* Email OTP */}
            {isEnabled('email_otp') && (
              <Button
                variant="ghost"
                size="lg"
                label="Sign in with Email Code"
                icon="key"
                onPress={actions.selectEmailOtp}
                accessibilityHint="Sign in by receiving a one-time code by email"
                style={styles.methodButton}
              />
            )}
          </View>
        )}

        {hasProviders && !isDiscovering && (
          <View style={styles.methods}>
            <Button variant="secondary" size="lg" label="Create account" onPress={() => void accountFlowCoordinator.beginRegistration()} accessibilityHint="Sign up with your mobile number or email" style={styles.methodButton} />
            {isEnabled('email_password') && (
              <Button variant="ghost" size="md" label="Forgot password?" onPress={() => void accountFlowCoordinator.beginRecovery()} style={styles.methodButton} />
            )}
          </View>
        )}

        {hasProviders && state.error != null && (
          <Text
            variant="caption"
            color="danger"
            style={styles.error}
            accessibilityLiveRegion="polite"
            accessibilityRole="alert"
          >
            {state.error}
          </Text>
        )}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: {
    flexGrow: 1,
    paddingHorizontal: 24,
  },
  methodsSection: {
    flex: 1,
    marginTop: 24,
  },
  sectionTitle: {
    textAlign: 'center',
    marginBottom: 24,
  },
  methods: {
    gap: 12,
  },
  methodButton: {
    width: '100%',
  },
  loadingIndicator: {
    marginTop: 32,
  },
  error: {
    marginTop: 16,
    textAlign: 'center',
  },
});
