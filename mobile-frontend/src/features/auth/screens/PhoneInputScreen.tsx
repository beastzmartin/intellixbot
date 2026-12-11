/**
 * Standalone phone number entry screen for WhatsApp OTP sign-in (retained with
 * unified 'IN' default and Graphite 2.0 Notice styling; primary sign-in routes
 * through unified LoginScreen).
 */

import React, {useState} from 'react';
import {KeyboardAvoidingView, Platform, ScrollView, StyleSheet} from 'react-native';
import {SafeAreaView} from 'react-native-safe-area-context';

import {Notice} from '../../../components/Notice';
import {Button} from '../../../design/components/Button';
import {Text} from '../../../design/components/Text';
import {spacing, useTheme} from '../../../design/theme';
import {
  createEmptyPhoneValue,
  PhoneInput,
  type PhoneInputValue,
} from '../components/PhoneInput';
import {useAuthFlow} from '../hooks/useAuthFlow';

export function PhoneInputScreen(): React.JSX.Element {
  const tokens = useTheme();
  const {state, actions} = useAuthFlow();

  const [phoneValue, setPhoneValue] = useState<PhoneInputValue>(() => createEmptyPhoneValue());

  const handleSubmit = () => {
    if (phoneValue.e164 != null) {
      void actions.submitPhone(phoneValue.e164);
    }
  };

  const isSending = state.phase === 'otp-sending' || state.submitting;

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
            accessibilityHint="Go back to sign-in method selection"
          />

          <Text variant="titleScreen" color="primary" accessibilityRole="header">
            Enter your phone number
          </Text>

          <PhoneInput
            label="WhatsApp number"
            value={phoneValue}
            onChangeValue={setPhoneValue}
            hint="We’ll send a 6-digit verification code via WhatsApp."
            disabled={isSending}
            autoFocus
            onSubmitEditing={handleSubmit}
          />

          {state.error != null && <Notice tone="danger" text={state.error} />}

          <Button
            variant="primary"
            size="lg"
            fullWidth
            label="Send WhatsApp code"
            onPress={handleSubmit}
            loading={isSending}
            disabled={!phoneValue.isValid || isSending}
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
    paddingVertical: spacing.base,
    gap: spacing.base,
    width: '100%',
    maxWidth: 440,
    alignSelf: 'center',
  },
  backButton: {alignSelf: 'flex-start'},
});
