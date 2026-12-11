/**
 * Standalone Google account link screen, sharing AccountLinkBody /
 * AccountLinkFooter with LoginScreen's verification <Sheet>.
 */

import React from 'react';
import {KeyboardAvoidingView, Platform, ScrollView, StyleSheet, View} from 'react-native';
import {SafeAreaView} from 'react-native-safe-area-context';

import {Text} from '../../../design/components/Text';
import {spacing, useTheme} from '../../../design/theme';
import {
  AccountLinkBody,
  AccountLinkFooter,
  useAccountLinkController,
} from '../components/AuthVerificationPanels';
import {useAuthFlow} from '../hooks/useAuthFlow';

const OTP_LENGTH = 6;

export function AccountLinkScreen(): React.JSX.Element {
  const tokens = useTheme();
  const {state, actions} = useAuthFlow();
  const link = state.linkChallengeDisplay;
  const isLinkVerify = state.phase === 'link-verify';

  const controller = useAccountLinkController({
    isLinkVerify,
    linkChallengeDisplay: link,
    otpChannel: state.otpChannel,
    otpExpiresAt: state.otpExpiresAt,
    resendAvailableAt: state.resendAvailableAt,
    submitting: state.submitting,
    error: state.error,
    onSubmitProof: actions.submitLinkProof,
  });

  if (link == null) {
    return <View style={[styles.flex, {backgroundColor: tokens.canvas}]} />;
  }

  const canSubmitProof =
    (controller.needsPassword && controller.password !== '') ||
    (controller.needsOtp && controller.otpCode.length === OTP_LENGTH);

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
            {isLinkVerify ? 'Confirm your identity' : 'Link your accounts'}
          </Text>

          <AccountLinkBody
            isLinkVerify={isLinkVerify}
            linkChallengeDisplay={link}
            otpExpiresAt={state.otpExpiresAt}
            submitting={state.submitting}
            error={state.error}
            onResend={actions.resendOtp}
            controller={controller}
          />

          <View style={styles.footer}>
            <AccountLinkFooter
              isLinkVerify={isLinkVerify}
              submitting={state.submitting}
              canSubmitProof={canSubmitProof}
              onConfirmConsent={() => void actions.confirmLink()}
              onSubmitProof={controller.handleSubmitProof}
              onCancel={() => void actions.cancelLink()}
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
  footer: {marginTop: spacing.sm},
});
