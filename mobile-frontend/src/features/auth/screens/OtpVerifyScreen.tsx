/**
 * OTP code entry screen (WhatsApp and email OTP).
 *
 * Auto-submits when all 6 digits are entered.
 * Resend button is gated by the server's resendIn timer.
 * Shows masked destination (phone or email) so the user can confirm delivery.
 */

import React, {useEffect, useCallback} from 'react';
import {
  View,
  ScrollView,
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
import {useResendTimer} from '../hooks/useResendTimer';

const OTP_LENGTH = 6;

interface OtpVerifyScreenProps {
  onSubmit: (code: string) => Promise<void>;
  onResend: () => Promise<void>;
  maskedDestination: string | null;
  otpExpiresAt: number | null;
  resendAvailableAt: number | null;
  channelLabel: string;
  submitting: boolean;
  error: string | null;
}

function OtpVerifyContent({
  onSubmit,
  onResend,
  maskedDestination,
  resendAvailableAt,
  channelLabel,
  submitting,
  error,
}: OtpVerifyScreenProps): React.JSX.Element {
  const tokens = useTheme();
  const insets = useSafeAreaInsets();
  const {actions} = useAuthFlow();
  const {secondsRemaining, canResend} = useResendTimer(resendAvailableAt);

  const [code, setCode] = React.useState('');

  const handleCodeChange = useCallback(
    (value: string) => {
      setCode(value);
      if (value.length === OTP_LENGTH && !submitting) {
        void onSubmit(value);
      }
    },
    [onSubmit, submitting],
  );

  // Clear code on error so the user can retry cleanly
  useEffect(() => {
    if (error != null) {
      setCode('');
    }
  }, [error]);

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
        <Button
          variant="ghost"
          size="sm"
          label="Back"
          icon="arrow-left"
          onPress={actions.goBack}
          style={styles.backButton}
          accessibilityHint="Go back to phone number entry"
        />

        <View style={styles.content}>
          <Text variant="headingLg" color="primary" style={styles.title}>
            Enter verification code
          </Text>

          {maskedDestination != null && (
            <Text variant="bodyMd" color="secondary" style={styles.subtitle}>
              We sent a {OTP_LENGTH}-digit code via {channelLabel} to{' '}
              <Text variant="bodyMd" color="primary">
                {maskedDestination}
              </Text>
            </Text>
          )}

          <OtpInput
            value={code}
            onChangeValue={handleCodeChange}
            length={OTP_LENGTH}
            disabled={submitting}
            autoFocus
            style={styles.otpInput}
          />

          {error != null && (
            <Text
              variant="caption"
              color="danger"
              style={styles.error}
              accessibilityLiveRegion="polite"
              accessibilityRole="alert"
            >
              {error}
            </Text>
          )}

          <Button
            variant="primary"
            size="lg"
            label="Verify"
            onPress={() => void onSubmit(code)}
            loading={submitting}
            disabled={code.length < OTP_LENGTH || submitting}
            style={styles.verifyButton}
          />

          {/* Resend */}
          <View style={styles.resendRow}>
            <Text variant="caption" color="muted">
              Didn't receive it?{' '}
            </Text>
            {canResend ? (
              <Button
                variant="ghost"
                size="sm"
                label="Resend code"
                onPress={onResend}
                disabled={submitting}
              />
            ) : (
              <Text variant="caption" color="muted">
                Resend in {secondsRemaining}s
              </Text>
            )}
          </View>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

export function OtpVerifyScreen(): React.JSX.Element {
  const {state, actions} = useAuthFlow();

  const isEmailOtp = state.otpChannel === 'email';

  return (
    <OtpVerifyContent
      onSubmit={isEmailOtp ? actions.submitEmailOtp : actions.submitOtp}
      onResend={actions.resendOtp}
      maskedDestination={state.maskedDestination}
      otpExpiresAt={state.otpExpiresAt}
      resendAvailableAt={state.resendAvailableAt}
      channelLabel={isEmailOtp ? 'email' : 'WhatsApp'}
      submitting={state.submitting}
      error={state.error}
    />
  );
}

const styles = StyleSheet.create({
  flex: {flex: 1},
  container: {flexGrow: 1, paddingHorizontal: 24},
  backButton: {alignSelf: 'flex-start', marginBottom: 8},
  content: {flex: 1, gap: 16},
  title: {marginTop: 8},
  subtitle: {marginBottom: 8},
  otpInput: {marginVertical: 16, alignSelf: 'center'},
  error: {textAlign: 'center'},
  verifyButton: {marginTop: 8},
  resendRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 8,
  },
});
