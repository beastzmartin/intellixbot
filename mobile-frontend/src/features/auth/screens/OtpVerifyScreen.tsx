/**
 * Standalone OTP code verification screen (WhatsApp and email OTP), sharing
 * OtpVerifyBody / OtpVerifyFooter with LoginScreen's verification <Sheet>.
 */

import React from 'react';
import {KeyboardAvoidingView, Platform, ScrollView, StyleSheet, View} from 'react-native';
import {SafeAreaView} from 'react-native-safe-area-context';

import {Button} from '../../../design/components/Button';
import {Text} from '../../../design/components/Text';
import {spacing, useTheme} from '../../../design/theme';
import {
  OtpVerifyBody,
  OtpVerifyFooter,
  useOtpVerifyController,
} from '../components/AuthVerificationPanels';
import {useAuthFlow} from '../hooks/useAuthFlow';
import type {OtpChannel} from '../types';

export function OtpVerifyScreen(): React.JSX.Element {
  const tokens = useTheme();
  const {state, actions} = useAuthFlow();

  const channel: OtpChannel = state.otpChannel === 'email' ? 'email' : 'whatsapp';
  const onSubmit = channel === 'email' ? actions.submitEmailOtp : actions.submitOtp;

  const controller = useOtpVerifyController({
    submitting: state.submitting,
    error: state.error,
    otpExpiresAt: state.otpExpiresAt,
    resendAvailableAt: state.resendAvailableAt,
    onSubmit,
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
          <Button
            variant="ghost"
            size="sm"
            label="Back"
            icon="arrow-left"
            onPress={actions.goBack}
            style={styles.backButton}
            accessibilityHint="Go back to sign-in"
          />

          <Text variant="titleScreen" color="primary" accessibilityRole="header">
            Enter 6-digit code
          </Text>

          <OtpVerifyBody
            channel={channel}
            maskedDestination={state.maskedDestination}
            otpExpiresAt={state.otpExpiresAt}
            submitting={state.submitting}
            error={state.error}
            onResend={actions.resendOtp}
            onEdit={actions.goBack}
            controller={controller}
          />

          <View style={styles.footer}>
            <OtpVerifyFooter
              submitting={state.submitting}
              codeLength={controller.code.length}
              onSubmit={controller.handleManualSubmit}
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
    paddingVertical: spacing.base,
    gap: spacing.base,
    width: '100%',
    maxWidth: 440,
    alignSelf: 'center',
  },
  backButton: {alignSelf: 'flex-start'},
  footer: {marginTop: spacing.sm},
});
