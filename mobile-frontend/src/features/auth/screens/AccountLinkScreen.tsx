/**
 * OAuth account link consent screen.
 *
 * Shown when the user signs in with Google and the Google account is linked
 * to an existing ATMP account with a different primary login. The user must
 * choose to link the accounts and prove ownership of the existing account.
 *
 * Sensitive state (challengeId, Google idToken) is held by the coordinator;
 * this screen only reads display-safe info from AuthCoordinatorState.
 *
 * BLOCKED: exact proof flow schema depends on contracts/api/openapi.json.
 * When requiredProof === 'password', a password input is shown.
 * When requiredProof === 'otp', an OTP send→verify flow is used.
 * When requiredProof === 'unknown', we request OTP as the safest fallback.
 */

import React, {useState} from 'react';
import {
  View,
  ScrollView,
  TextInput,
  KeyboardAvoidingView,
  Platform,
  StyleSheet,
} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';

import {Button} from '../../../design/components/Button';
import {Text} from '../../../design/components/Text';
import {useTheme} from '../../../design/theme';
import {OtpInput} from '../components/OtpInput';
import {useAuthFlow} from '../hooks/useAuthFlow';

export function AccountLinkScreen(): React.JSX.Element {
  const tokens = useTheme();
  const insets = useSafeAreaInsets();
  const {state, actions} = useAuthFlow();

  const [password, setPassword] = useState('');
  const [otpCode, setOtpCode] = useState('');

  const link = state.linkChallengeDisplay;
  const needsPassword = link?.requiredProof === 'password';
  const needsOtp = link?.requiredProof === 'otp' || link?.requiredProof === 'unknown';

  const isLinkVerify = state.phase === 'link-verify';

  const handleConfirmConsent = () => {
    // Move to the proof step
    void actions.confirmLink();
  };

  const handleSubmitProof = () => {
    if (needsPassword && password !== '') {
      void actions.submitLinkProof({password});
      setPassword('');
    } else if (needsOtp && otpCode.length === 6) {
      void actions.submitLinkProof({otpCode});
      setOtpCode('');
    }
  };

  if (link == null) {
    return <View style={{flex: 1, backgroundColor: tokens.canvas}} />;
  }

  return (
    <KeyboardAvoidingView
      style={styles.flex}
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
    >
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
        {/* Consent phase */}
        {!isLinkVerify && (
          <>
            <Text variant="headingLg" color="primary" style={styles.title}>
              Link your accounts
            </Text>
            <Text variant="bodyMd" color="secondary" style={styles.body}>
              A {link.providerLabel} sign-in is already linked to{' '}
              <Text variant="bodyMd" color="primary">
                {link.maskedExistingIdentifier}
              </Text>
              . Link these accounts so you can sign in with either method.
            </Text>
            <Button
              variant="primary"
              size="lg"
              label="Link accounts"
              onPress={handleConfirmConsent}
              loading={state.submitting}
              style={styles.actionButton}
            />
            <Button
              variant="ghost"
              size="lg"
              label="Cancel — sign in separately"
              onPress={actions.cancelLink}
              disabled={state.submitting}
              style={styles.cancelButton}
            />
          </>
        )}

        {/* Proof phase */}
        {isLinkVerify && (
          <>
            <Text variant="headingLg" color="primary" style={styles.title}>
              Confirm your identity
            </Text>
            <Text variant="bodyMd" color="secondary" style={styles.body}>
              To link your accounts, verify that you own{' '}
              <Text variant="bodyMd" color="primary">
                {link.maskedExistingIdentifier}
              </Text>
              .
            </Text>

            {needsPassword && (
              <TextInput
                value={password}
                onChangeText={setPassword}
                placeholder="Password"
                placeholderTextColor={tokens.textMuted}
                secureTextEntry
                textContentType="password"
                autoComplete="current-password"
                editable={!state.submitting}
                style={[
                  styles.passwordInput,
                  {
                    backgroundColor: tokens.surface,
                    borderColor: tokens.borderDefault,
                    color: tokens.textPrimary,
                    fontFamily: 'IBMPlexSans-Regular',
                  },
                ]}
                accessibilityLabel="Password for existing account"
                returnKeyType="done"
                onSubmitEditing={handleSubmitProof}
              />
            )}

            {needsOtp && (
              <OtpInput
                value={otpCode}
                onChangeValue={setOtpCode}
                disabled={state.submitting}
                autoFocus
                style={styles.otpInput}
              />
            )}

            {state.error != null && (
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

            <Button
              variant="primary"
              size="lg"
              label="Confirm"
              onPress={handleSubmitProof}
              loading={state.submitting}
              disabled={
                state.submitting ||
                (needsPassword && password === '') ||
                (needsOtp && otpCode.length < 6)
              }
              style={styles.actionButton}
            />
            <Button
              variant="ghost"
              size="lg"
              label="Cancel"
              onPress={actions.cancelLink}
              disabled={state.submitting}
              style={styles.cancelButton}
            />
          </>
        )}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  flex: {flex: 1},
  container: {flexGrow: 1, paddingHorizontal: 24},
  title: {marginTop: 24, marginBottom: 16},
  body: {marginBottom: 24},
  passwordInput: {
    height: 52,
    paddingHorizontal: 16,
    borderRadius: 10,
    borderWidth: 1,
    fontSize: 16,
    marginBottom: 16,
  },
  otpInput: {alignSelf: 'center', marginBottom: 16},
  error: {textAlign: 'center', marginBottom: 8},
  actionButton: {marginTop: 8},
  cancelButton: {marginTop: 8},
});
