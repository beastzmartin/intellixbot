/**
 * Standalone Password sign-in screen (retained cleanly with full Graphite 2.0
 * fixes; primary sign-in routes through unified LoginScreen).
 */

import React, {useEffect, useRef, useState} from 'react';
import {KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, TextInput, View} from 'react-native';
import {SafeAreaView} from 'react-native-safe-area-context';

import {Notice} from '../../../components/Notice';
import {Button} from '../../../design/components/Button';
import {IconButton} from '../../../design/components/IconButton';
import {Text} from '../../../design/components/Text';
import {TextField} from '../../../design/components/TextField';
import {radius, sizes, spacing, useTheme} from '../../../design/theme';
import {accountFlowCoordinator} from '../accountFlows/coordinator';
import {useAuthFlow} from '../hooks/useAuthFlow';

export function PasswordScreen(): React.JSX.Element {
  const tokens = useTheme();
  const {state, actions} = useAuthFlow();

  const [identifier, setIdentifier] = useState(state.currentEmail ?? '');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const passwordInputRef = useRef<TextInput>(null);

  useEffect(() => {
    return () => setPassword('');
  }, []);

  useEffect(() => {
    if (state.error != null && !state.submitting) {
      setPassword('');
    }
  }, [state.error, state.submitting]);

  const isSending = state.submitting;

  const handleSubmit = () => {
    const trimmed = identifier.trim();
    if (trimmed !== '' && password !== '' && !isSending) {
      const pwd = password;
      setPassword('');
      void actions.submitEmailPassword(trimmed, pwd);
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
            onPress={actions.goBackToEmailInput}
            style={styles.backButton}
          />

          <Text variant="titleScreen" color="primary" accessibilityRole="header">
            Enter your password
          </Text>

          <TextField
            label="Email or mobile number"
            value={identifier}
            onChangeText={setIdentifier}
            placeholder="name@company.com or +91 98765 43210"
            keyboardType="email-address"
            textContentType="username"
            autoComplete="username"
            autoCapitalize="none"
            autoCorrect={false}
            editable={!isSending}
            returnKeyType="next"
            onSubmitEditing={() => passwordInputRef.current?.focus()}
          />

          <View style={styles.passwordGroup}>
            <TextField
              ref={passwordInputRef}
              label="Password"
              value={password}
              onChangeText={setPassword}
              placeholder="Enter your password"
              secureTextEntry={!showPassword}
              textContentType="password"
              autoComplete="current-password"
              autoCapitalize="none"
              autoCorrect={false}
              editable={!isSending}
              autoFocus={identifier !== ''}
              returnKeyType="done"
              onSubmitEditing={handleSubmit}
              trailing={
                <IconButton
                  icon={showPassword ? 'eye-off' : 'eye'}
                  label={showPassword ? 'Hide password' : 'Show password'}
                  color={tokens.textSecondary}
                  onPress={() => setShowPassword(v => !v)}
                  disabled={isSending}
                />
              }
            />
            <Pressable
              onPress={() => void accountFlowCoordinator.beginRecovery()}
              disabled={isSending}
              hitSlop={{top: 4, bottom: 4, left: 8, right: 8}}
              accessibilityRole="button"
              accessibilityLabel="Forgot password?"
              style={({pressed}) => [
                styles.forgotButton,
                {backgroundColor: pressed ? tokens.surfacePressed : 'transparent'},
              ]}
            >
              <Text variant="labelSm" color="brand">
                Forgot password?
              </Text>
            </Pressable>
          </View>

          {state.error != null && <Notice tone="danger" text={state.error} />}

          <Button
            variant="primary"
            size="lg"
            fullWidth
            label="Sign in"
            onPress={handleSubmit}
            loading={isSending}
            disabled={isSending || identifier.trim() === '' || password === ''}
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
  passwordGroup: {gap: spacing.sm},
  forgotButton: {
    alignSelf: 'flex-end',
    minHeight: 40,
    minWidth: sizes.touch,
    justifyContent: 'center',
    paddingHorizontal: spacing.sm,
    borderRadius: radius.md,
  },
});
