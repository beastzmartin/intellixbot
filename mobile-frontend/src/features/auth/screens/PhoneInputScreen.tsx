/**
 * Phone number entry for WhatsApp OTP sign-in.
 *
 * Accepts international phone numbers, normalises to E.164 via
 * libphonenumber-js before sending to the backend.
 *
 * The submit button is disabled until libphonenumber-js validates the number,
 * preventing malformed requests.
 */

import React, {useState} from 'react';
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
import {PhoneInput} from '../components/PhoneInput';
import type {PhoneInputValue} from '../components/PhoneInput';
import {useAuthFlow} from '../hooks/useAuthFlow';

export function PhoneInputScreen(): React.JSX.Element {
  const tokens = useTheme();
  const insets = useSafeAreaInsets();
  const {state, actions} = useAuthFlow();

  const [phoneValue, setPhoneValue] = useState<PhoneInputValue>({
    nationalNumber: '',
    e164: null,
    isValid: false,
    countryCode: 'US',
  });

  const handleSubmit = () => {
    if (phoneValue.e164 != null) {
      void actions.submitPhone(phoneValue.e164);
    }
  };

  const isSending =
    state.phase === 'otp-sending' || state.submitting;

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
        {/* Back */}
        <Button
          variant="ghost"
          size="sm"
          label="Back"
          icon="arrow-left"
          onPress={actions.goBack}
          style={styles.backButton}
          accessibilityHint="Go back to sign-in method selection"
        />

        <View style={styles.content}>
          <Text variant="headingLg" color="primary" style={styles.title}>
            Enter your phone number
          </Text>
          <Text variant="bodyMd" color="secondary" style={styles.subtitle}>
            We'll send a verification code via WhatsApp.
          </Text>

          <PhoneInput
            value={phoneValue}
            onChangeValue={setPhoneValue}
            disabled={isSending}
            autoFocus
            style={styles.input}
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
            label="Send Code"
            onPress={handleSubmit}
            loading={isSending}
            disabled={!phoneValue.isValid || isSending}
            style={styles.submitButton}
          />

          <Text variant="caption" color="muted" style={styles.disclaimer}>
            By continuing you agree to receive a WhatsApp message. Standard
            messaging rates may apply.
          </Text>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  flex: {flex: 1},
  container: {flexGrow: 1, paddingHorizontal: 24},
  backButton: {alignSelf: 'flex-start', marginBottom: 8},
  content: {flex: 1, gap: 16},
  title: {marginTop: 8},
  subtitle: {marginBottom: 8},
  input: {marginVertical: 8},
  error: {textAlign: 'center'},
  submitButton: {marginTop: 8},
  disclaimer: {textAlign: 'center', marginTop: 8},
});
