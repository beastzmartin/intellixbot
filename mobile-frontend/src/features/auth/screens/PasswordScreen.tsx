/**
 * Password entry screen for email+password sign-in.
 *
 * BLOCKED: exact endpoint schema unknown.
 * DEPENDENCY: contracts/api/openapi.json, docs/security/MULTI_LOGIN_AUTHENTICATION.md
 *
 * Security: password is passed directly to actions.submitEmailPassword() and
 * goes out of scope immediately. It is never stored in state.
 */

import React, {useRef} from 'react';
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

export function PasswordScreen(): React.JSX.Element {
  const tokens = useTheme();
  const insets = useSafeAreaInsets();
  const {state, actions} = useAuthFlow();

  // Password is kept in a ref (not React state) to minimise renders and
  // avoid keeping the value in the component state tree.
  const passwordRef = useRef('');

  const isSending = state.submitting;
  const email = state.currentEmail ?? '';

  const handleSubmit = () => {
    const pwd = passwordRef.current;
    if (email !== '' && pwd !== '') {
      void actions.submitEmailPassword(email, pwd);
      // Do NOT clear the ref — the input will reset if the error clears.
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
          Enter your password
        </Text>

        {email !== '' && (
          <Text variant="bodyMd" color="secondary" style={styles.email}>
            {email}
          </Text>
        )}

        <TextInput
          onChangeText={text => {
            passwordRef.current = text;
          }}
          placeholder="Password"
          placeholderTextColor={tokens.textMuted}
          secureTextEntry
          textContentType="password"
          autoComplete="current-password"
          editable={!isSending}
          autoFocus
          returnKeyType="done"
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
          accessibilityLabel="Password"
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
          label="Sign in"
          onPress={handleSubmit}
          loading={isSending}
          disabled={isSending}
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
  email: {marginBottom: 16, fontStyle: 'italic'},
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
