/**
 * Pre-auth phone verification gate.
 *
 * Shown when the backend returns PHONE_VERIFY_GATE as the auth outcome.
 * The coordinator automatically sends the first OTP on entering this phase;
 * the user just needs to enter the code.
 *
 * Distinct from the post-auth PhoneGate (shown by the root navigator when
 * session state is 'phone-verification-required'), which uses an authenticated
 * request and a different operations path.
 */

import React, {useEffect} from 'react';
import {
  View,
  ScrollView,
  KeyboardAvoidingView,
  Platform,
  ActivityIndicator,
  StyleSheet,
} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';

import {Button} from '../../../design/components/Button';
import {Text} from '../../../design/components/Text';
import {useTheme} from '../../../design/theme';
import {OtpInput} from '../components/OtpInput';
import {useAuthFlow} from '../hooks/useAuthFlow';
import {useResendTimer} from '../hooks/useResendTimer';

const OTP_LENGTH = 6;

export function PhoneGateScreen(): React.JSX.Element {
  const tokens = useTheme();
  const insets = useSafeAreaInsets();
  const {state, actions} = useAuthFlow();
  const {secondsRemaining, canResend} = useResendTimer(state.resendAvailableAt);

  const [code, setCode] = React.useState('');

  const isSending = state.phase === 'phone-gate-sending';
  const isVerifying = state.submitting && state.phase === 'phone-gate-verify';

  const handleCodeChange = (value: string) => {
    setCode(value);
    if (value.length === OTP_LENGTH && !state.submitting) {
      void actions.submitPhoneGateOtp(value);
    }
  };

  // Clear code on error
  useEffect(() => {
    if (state.error != null) {
      setCode('');
    }
  }, [state.error]);

  if (isSending) {
    return (
      <View style={[styles.loadingContainer, {backgroundColor: tokens.canvas}]}>
        <ActivityIndicator color={tokens.brandPrimary} />
        <Text variant="bodyMd" color="secondary" style={styles.loadingText}>
          Sending verification code…
        </Text>
      </View>
    );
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
            paddingTop: insets.top + 24,
            paddingBottom: insets.bottom + 24,
          },
        ]}
        keyboardShouldPersistTaps="handled"
      >
        <Text variant="headingLg" color="primary" style={styles.title}>
          Verify your phone number
        </Text>

        <Text variant="bodyMd" color="secondary" style={styles.subtitle}>
          A verification code was sent via WhatsApp
          {state.maskedDestination != null
            ? ` to ${state.maskedDestination}`
            : ''}
          . Enter it below to continue.
        </Text>

        <OtpInput
          value={code}
          onChangeValue={handleCodeChange}
          length={OTP_LENGTH}
          disabled={isVerifying}
          autoFocus
          style={styles.otpInput}
        />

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
          label="Verify"
          onPress={() => void actions.submitPhoneGateOtp(code)}
          loading={isVerifying}
          disabled={code.length < OTP_LENGTH || isVerifying}
          style={styles.button}
        />

        <View style={styles.resendRow}>
          <Text variant="caption" color="muted">
            Didn't receive it?{' '}
          </Text>
          {canResend ? (
            <Button
              variant="ghost"
              size="sm"
              label="Resend code"
              onPress={actions.startPhoneGate}
              disabled={isVerifying}
            />
          ) : (
            <Text variant="caption" color="muted">
              Resend in {secondsRemaining}s
            </Text>
          )}
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  flex: {flex: 1},
  loadingContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 16,
  },
  loadingText: {marginTop: 8},
  container: {flexGrow: 1, paddingHorizontal: 24},
  title: {marginBottom: 12},
  subtitle: {marginBottom: 24},
  otpInput: {alignSelf: 'center', marginBottom: 16},
  error: {textAlign: 'center', marginBottom: 8},
  button: {marginBottom: 16},
  resendRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
  },
});
