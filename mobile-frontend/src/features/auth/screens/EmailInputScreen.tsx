/**
 * Standalone email entry screen (retained with Graphite 2.0 Notice styling;
 * primary sign-in routes through unified LoginScreen).
 */

import React, {useState} from 'react';
import {KeyboardAvoidingView, Platform, ScrollView, StyleSheet} from 'react-native';
import {SafeAreaView} from 'react-native-safe-area-context';

import {Notice} from '../../../components/Notice';
import {Button} from '../../../design/components/Button';
import {Text} from '../../../design/components/Text';
import {TextField} from '../../../design/components/TextField';
import {spacing, useTheme} from '../../../design/theme';
import {useAuthFlow} from '../hooks/useAuthFlow';

export function EmailInputScreen(): React.JSX.Element {
  const tokens = useTheme();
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
          />

          <Text variant="titleScreen" color="primary" accessibilityRole="header">
            Enter your email
          </Text>

          <TextField
            label="Email address"
            value={email}
            onChangeText={setEmail}
            placeholder="name@company.com"
            hint={isOtpFlow ? 'We’ll email you a 6-digit verification code.' : 'Next, enter your password.'}
            keyboardType="email-address"
            textContentType="emailAddress"
            autoComplete="email"
            autoCapitalize="none"
            autoCorrect={false}
            editable={!isSending}
            autoFocus
            returnKeyType="next"
            onSubmitEditing={handleSubmit}
          />

          {state.error != null && <Notice tone="danger" text={state.error} />}

          <Button
            variant="primary"
            size="lg"
            fullWidth
            label={isOtpFlow ? 'Send email code' : 'Continue'}
            onPress={handleSubmit}
            loading={isSending}
            disabled={email.trim() === '' || isSending}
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
