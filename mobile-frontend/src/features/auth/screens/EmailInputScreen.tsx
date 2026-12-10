/**
 * Email address entry screen.
 *
 * Used as the entry point for both email+password and email OTP flows.
 * The coordinator remembers the method picked on the method picker
 * (state.emailMethod): submitEmail() advances to the password screen or
 * requests an e-mail code (POST /auth/email-otp/send).
 */

import React, {useState} from 'react';
import {
  ScrollView,
  KeyboardAvoidingView,
  Platform,
  StyleSheet,
} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';

import {Button} from '../../../design/components/Button';
import {Text} from '../../../design/components/Text';
import {TextField} from '../../../design/components/TextField';
import {useTheme} from '../../../design/theme';
import {useAuthFlow} from '../hooks/useAuthFlow';

export function EmailInputScreen(): React.JSX.Element {
  const tokens = useTheme();
  const insets = useSafeAreaInsets();
  const {state, actions} = useAuthFlow();
  const [email, setEmail] = useState(state.currentEmail ?? '');

  const isOtpFlow = state.emailMethod === 'otp';
  const isSending = state.submitting;

  const handleSubmit = () => {
    if (email.trim() !== '' && !isSending) {
      void actions.submitEmail(email);
    }
  };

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
        />

        <Text variant="headingLg" color="primary" style={styles.title}>
          Enter your email
        </Text>

        <Text variant="caption" color="muted" style={styles.subtitle}>
          {isOtpFlow
            ? 'We will e-mail you a sign-in code.'
            : 'Next, you will enter your password.'}
        </Text>

        <TextField
          value={email}
          onChangeText={setEmail}
          placeholder="you@example.com"
          keyboardType="email-address"
          textContentType="emailAddress"
          autoComplete="email"
          autoCapitalize="none"
          autoCorrect={false}
          editable={!isSending}
          autoFocus
          returnKeyType="next"
          onSubmitEditing={handleSubmit}
          accessibilityLabel="Email address"
          style={styles.fieldGap}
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
          label="Continue"
          onPress={handleSubmit}
          loading={isSending}
          disabled={email.trim() === '' || isSending}
          style={styles.button}
        />
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  flex: {flex: 1},
  container: {flexGrow: 1, paddingHorizontal: 24},
  backButton: {alignSelf: 'flex-start', marginBottom: 8},
  title: {marginBottom: 8},
  subtitle: {marginBottom: 16},
  fieldGap: {marginBottom: 8},
  error: {textAlign: 'center', marginBottom: 8},
  button: {marginTop: 8},
});
