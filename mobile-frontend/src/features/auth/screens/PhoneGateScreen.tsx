/**
 * Standalone pre-auth phone verification gate screen, sharing PhoneGateBody
 * with LoginScreen's verification <Sheet>.
 */

import React from 'react';
import {KeyboardAvoidingView, Platform, ScrollView, StyleSheet, View} from 'react-native';
import {SafeAreaView} from 'react-native-safe-area-context';

import {Button} from '../../../design/components/Button';
import {Text} from '../../../design/components/Text';
import {spacing, useTheme} from '../../../design/theme';
import {PhoneGateBody, useOtpVerifyController} from '../components/AuthVerificationPanels';
import {useAuthFlow} from '../hooks/useAuthFlow';

const OTP_LENGTH = 6;

export function PhoneGateScreen(): React.JSX.Element {
  const tokens = useTheme();
  const {state, actions} = useAuthFlow();
  const sending = state.phase === 'phone-gate-sending';

  const controller = useOtpVerifyController({
    submitting: state.submitting,
    error: state.error,
    otpExpiresAt: state.otpExpiresAt,
    resendAvailableAt: state.resendAvailableAt,
    onSubmit: actions.submitPhoneGateOtp,
  });

  return (
    <SafeAreaView
      edges={['top', 'bottom', 'left', 'right']}
      style={[styles.flex, {backgroundColor: tokens.canvas}]}
    >
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <ScrollView
          contentContainerStyle={styles.container}
          keyboardShouldPersistTaps="handled"
        >
          <Text variant="titleScreen" color="primary" accessibilityRole="header">
            Verify your phone number
          </Text>

          <PhoneGateBody
            sending={sending}
            maskedDestination={state.maskedDestination}
            otpExpiresAt={state.otpExpiresAt}
            submitting={state.submitting}
            error={state.error}
            onResend={actions.startPhoneGate}
            controller={controller}
          />

          <View style={styles.footer}>
            <Button
              variant="primary"
              size="lg"
              fullWidth
              label="Verify & sign in"
              onPress={controller.handleManualSubmit}
              loading={state.submitting && !sending}
              disabled={sending || controller.code.length < OTP_LENGTH || state.submitting}
            />
            <Button
              variant="ghost"
              size="md"
              fullWidth
              label="Cancel sign in"
              onPress={actions.goBack}
              disabled={state.submitting}
            />
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  flex: {flex: 1},
  container: {
    flexGrow: 1,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.xl,
    gap: spacing.base,
    width: '100%',
    maxWidth: 440,
    alignSelf: 'center',
  },
  footer: {gap: spacing.sm, marginTop: spacing.sm},
});
