/**
 * Email address entry screen.
 *
 * Used as the entry point for both email+password and email OTP flows.
 * The coordinator's phase after the method selection determines which
 * subsequent screen is shown.
 *
 * BLOCKED: exact email login/OTP endpoint schemas are unknown.
 * DEPENDENCY: contracts/api/openapi.json, docs/security/MULTI_LOGIN_AUTHENTICATION.md
 */

import React, {useState} from 'react';
import {
  TextInput,
  ScrollView,
  KeyboardAvoidingView,
  Platform,
  StyleSheet,
} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';

import {Button} from '../../../design/components/Button';
import {Text} from '../../../design/components/Text';
import {useTheme} from '../../../design/theme';
import {useAuthFlow} from '../hooks/useAuthFlow';

export function EmailInputScreen(): React.JSX.Element {
  const tokens = useTheme();
  const insets = useSafeAreaInsets();
  const {state, actions} = useAuthFlow();
  const [email, setEmail] = useState('');

  const isOtpFlow = state.phase === 'email-otp-sending';
  const isSending = state.submitting;

  const handleSubmit = () => {
    if (email.trim() !== '') {
      if (isOtpFlow) {
        void actions.submitEmailForOtp(email.trim());
      } else {
        actions.setEmail(email.trim());
        // Transition to password screen via coordinator
        // BLOCKED: coordinator will advance phase to 'password-input'
      }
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

        <Text variant="caption" color="muted" style={styles.blockedNote}>
          Email login is blocked on contracts/api/openapi.json.
          UI scaffolding shown; requests will fail until backend schema is supplied.
        </Text>

        <TextInput
          value={email}
          onChangeText={setEmail}
          placeholder="you@example.com"
          placeholderTextColor={tokens.textMuted}
          keyboardType="email-address"
          textContentType="emailAddress"
          autoComplete="email"
          autoCapitalize="none"
          autoCorrect={false}
          editable={!isSending}
          autoFocus
          returnKeyType="next"
          onSubmitEditing={handleSubmit}
          style={[
            styles.input,
            {
              backgroundColor: tokens.surface,
              borderColor: tokens.borderDefault,
              color: tokens.textPrimary,
              fontFamily: 'IBMPlexSans-Regular',
            },
          ]}
          accessibilityLabel="Email address"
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
  blockedTag: {alignSelf: 'flex-start', marginBottom: 12},
  title: {marginBottom: 8},
  blockedNote: {marginBottom: 16},
  input: {
    height: 52,
    paddingHorizontal: 16,
    borderRadius: 10,
    borderWidth: 1,
    fontSize: 16,
    marginBottom: 8,
  },
  error: {textAlign: 'center', marginBottom: 8},
  button: {marginTop: 8},
});
