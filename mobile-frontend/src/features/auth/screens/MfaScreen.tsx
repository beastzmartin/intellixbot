/**
 * Standalone MFA verification screen (also shared via MfaVerifyBody inside
 * LoginScreen's verification <Sheet>).
 */

import React from 'react';
import {KeyboardAvoidingView, Platform, ScrollView, StyleSheet} from 'react-native';
import {SafeAreaView} from 'react-native-safe-area-context';

import {Text} from '../../../design/components/Text';
import {spacing, useTheme} from '../../../design/theme';
import {
  MfaVerifyBody,
  MfaVerifyFooter,
  useMfaVerifyController,
} from '../components/AuthVerificationPanels';
import {useAuthFlow} from '../hooks/useAuthFlow';

export function MfaScreen(): React.JSX.Element {
  const tokens = useTheme();
  const {state, actions} = useAuthFlow();

  const controller = useMfaVerifyController({
    factors: state.mfaFactors ?? ['totp'],
    submitting: state.submitting,
    error: state.error,
    onSubmit: (factor, code) => actions.submitMfa(factor, code),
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
            Two-factor verification
          </Text>

          <MfaVerifyBody
            submitting={state.submitting}
            error={state.error}
            controller={controller}
          />

          <MfaVerifyFooter
            submitting={state.submitting}
            canSubmit={controller.code.trim().length > 0}
            onSubmit={controller.handleSubmit}
            onCancel={actions.goBack}
          />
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
    gap: spacing.lg,
    width: '100%',
    maxWidth: 440,
    alignSelf: 'center',
  },
});
