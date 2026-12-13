/**
 * Graphite 2.0 unified single-screen Login experience.
 *
 * Consolidates WhatsApp OTP, Password (Email or Mobile), Email Code, Google
 * Sign-In, and in-place <Sheet> verification flows (OTP, MFA, Pre-Auth Phone
 * Gate, Google Account Link) into one calm viewport-fitting screen with zero
 * intermediate route churn.
 *
 * Security & Architecture Invariants:
 *  - Only renders methods confirmed enabled: true by GET /auth/providers.
 *  - Google button only renders when googleWebClientId != null && enabled.
 *  - Passwords remain local/ephemeral and are cleared immediately on failure,
 *    method switch, reset, and unmount (never placed in coordinator state).
 *  - Typed phone / email identifiers survive network/401 errors and "Edit".
 */

import {isValidPhoneNumber} from 'libphonenumber-js';
import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {
  Animated,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  useWindowDimensions,
  View,
} from 'react-native';
import {SafeAreaView} from 'react-native-safe-area-context';

import {brandingLoader} from '../../../branding/BrandingLoader';
import {Notice, TextAction} from '../../../components/Notice';
import {getEnvironment} from '../../../config/environment';
import {BrandIcon} from '../../../design/components/BrandIcon';
import {Button} from '../../../design/components/Button';
import {IconButton} from '../../../design/components/IconButton';
import {ScreenState} from '../../../design/components/ScreenState';
import {Segmented} from '../../../design/components/Segmented';
import {SkeletonBlock} from '../../../design/components/Skeleton';
import {Text} from '../../../design/components/Text';
import {TextField} from '../../../design/components/TextField';
import {motion, radius, sizes, spacing, useTheme} from '../../../design/theme';
import {useReducedMotion} from '../../../design/useReducedMotion';
import {triggerHaptic} from '../../../infrastructure/haptics/hapticsAdapter';
import {accountFlowCoordinator} from '../accountFlows/coordinator';
import {isEmail} from '../accountFlows/logic';
import {AuthBrandHeader} from '../components/AuthBrandHeader';
import {AuthVerificationSheet} from '../components/AuthVerificationPanels';
import {
  createEmptyPhoneValue,
  DEFAULT_PHONE_COUNTRY,
  PhoneInput,
  type PhoneInputValue,
} from '../components/PhoneInput';
import {useAuthFlow} from '../hooks/useAuthFlow';
import type {AuthProvider, OtpChannel} from '../types';

type CredentialMethod = 'whatsapp_otp' | 'email_password' | 'email_otp';

const CREDENTIAL_LABELS: Record<CredentialMethod, string> = {
  whatsapp_otp: 'WhatsApp',
  email_password: 'Password',
  email_otp: 'Email Code',
};

function isOfflineMessage(message: string | null): boolean {
  if (message == null) {
    return false;
  }
  const lower = message.toLowerCase();
  return lower.includes('no connection') || lower.includes('offline') || lower.includes('network');
}

function validatePasswordIdentifier(raw: string): string | null {
  const trimmed = raw.trim();
  if (trimmed === '') {
    return 'Enter your email address or mobile number.';
  }
  if (trimmed.includes('@')) {
    return isEmail(trimmed) ? null : 'Enter a valid email address.';
  }
  const compact = trimmed.replace(/[\s\-().]/g, '');
  if (/^\+?\d{6,15}$/.test(compact)) {
    try {
      if (isValidPhoneNumber(trimmed, DEFAULT_PHONE_COUNTRY)) {
        return null;
      }
    } catch {
      // fall through
    }
  }
  return 'Enter a valid email address or mobile number.';
}

function LoginSkeleton({hasGoogle}: {hasGoogle: boolean}): React.JSX.Element {
  return (
    <View
      style={styles.skeletonStack}
      accessibilityRole="progressbar"
      accessibilityLabel="Loading sign-in options"
    >
      <SkeletonBlock width="100%" height={48} />
      <View style={styles.skeletonField}>
        <SkeletonBlock width={112} height={14} />
        <SkeletonBlock width="100%" height={48} />
        <SkeletonBlock width={200} height={14} />
      </View>
      <SkeletonBlock width="100%" height={52} />
      {hasGoogle && (
        <>
          <SkeletonBlock width="100%" height={16} />
          <SkeletonBlock width="100%" height={52} />
        </>
      )}
    </View>
  );
}

export function LoginScreen(): React.JSX.Element {
  const tokens = useTheme();
  const {width} = useWindowDimensions();
  const reducedMotion = useReducedMotion();
  const {state, actions} = useAuthFlow();
  const [, setBrandTick] = useState(0);

  // Active method + preserved user inputs (cleared only on reset/session complete)
  const [activeMethod, setActiveMethod] = useState<CredentialMethod>('whatsapp_otp');
  const [phoneValue, setPhoneValue] = useState<PhoneInputValue>(() => createEmptyPhoneValue());
  const [passwordIdentifier, setPasswordIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [otpEmail, setOtpEmail] = useState('');

  // Inline client validation messages
  const [phoneError, setPhoneError] = useState<string | null>(null);
  const [identifierError, setIdentifierError] = useState<string | null>(null);
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [otpEmailError, setOtpEmailError] = useState<string | null>(null);

  const phoneRef = useRef<TextInput>(null);
  const passwordInputRef = useRef<TextInput>(null);
  const otpEmailRef = useRef<TextInput>(null);
  const formFade = useRef(new Animated.Value(1)).current;
  const prevPhaseRef = useRef(state.phase);
  const prevErrorRef = useRef<string | null>(state.error);

  useEffect(() => brandingLoader.subscribe(() => setBrandTick(t => t + 1)), []);

  useEffect(() => {
    if (state.phase === 'idle') {
      void actions.loadProviders();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Ephemeral password clear on unmount
  useEffect(() => {
    return () => {
      setPassword('');
    };
  }, []);

  // Track coordinator phase transitions for ephemeral clearing and haptics
  useEffect(() => {
    const prevPhase = prevPhaseRef.current;
    const prevError = prevErrorRef.current;
    prevPhaseRef.current = state.phase;
    prevErrorRef.current = state.error;

    if (state.phase === 'completing' && prevPhase !== 'completing') {
      triggerHaptic('success');
    }

    if (state.phase === 'idle' && prevPhase !== 'idle') {
      // Session accepted or coordinator reset(): wipe all local inputs.
      setPassword('');
      setShowPassword(false);
      setPhoneValue(createEmptyPhoneValue());
      setPasswordIdentifier('');
      setOtpEmail('');
      setPhoneError(null);
      setIdentifierError(null);
      setPasswordError(null);
      setOtpEmailError(null);
      return;
    }

    if (prevPhase === 'password-sending' && state.phase === 'password-input' && state.error != null) {
      setPassword('');
    }

    const isChallengeSheetPhase =
      state.phase === 'otp-verify' ||
      state.phase === 'email-otp-verify' ||
      state.phase === 'mfa-verify' ||
      state.phase === 'phone-gate-sending' ||
      state.phase === 'phone-gate-verify' ||
      state.phase === 'link-consent' ||
      state.phase === 'link-verify';

    if (!isChallengeSheetPhase && state.error != null && state.error !== prevError) {
      triggerHaptic('warning');
    }

    if (state.phase === 'phone-input') {
      setActiveMethod('whatsapp_otp');
    } else if (state.phase === 'password-input') {
      setActiveMethod('email_password');
    } else if (state.phase === 'email-input') {
      setActiveMethod(state.emailMethod === 'otp' ? 'email_otp' : 'email_password');
    }
  }, [state.phase, state.error, state.emailMethod]);

  const env = getEnvironment();
  const hasProviders = state.providers != null && state.providers.length > 0;
  const isDiscovering = state.phase === 'loading-providers' || (state.phase === 'idle' && state.providers == null);

  const isEnabled = useCallback(
    (id: AuthProvider['id']): boolean => {
      if (!hasProviders || state.providers == null) {
        return false;
      }
      return state.providers.some(p => p.id === id && p.enabled);
    },
    [hasProviders, state.providers],
  );

  const credentialOptions = useMemo<ReadonlyArray<{value: CredentialMethod; label: string}>>(() => {
    const opts: Array<{value: CredentialMethod; label: string}> = [];
    if (isEnabled('whatsapp_otp')) {
      opts.push({value: 'whatsapp_otp', label: CREDENTIAL_LABELS.whatsapp_otp});
    }
    if (isEnabled('email_password')) {
      opts.push({value: 'email_password', label: CREDENTIAL_LABELS.email_password});
    }
    if (isEnabled('email_otp')) {
      opts.push({value: 'email_otp', label: CREDENTIAL_LABELS.email_otp});
    }
    return opts;
  }, [isEnabled]);

  useEffect(() => {
    const firstOption = credentialOptions[0];
    if (firstOption != null && !credentialOptions.some(o => o.value === activeMethod)) {
      setActiveMethod(firstOption.value);
    }
  }, [credentialOptions, activeMethod]);

  const googleAvailable = env.googleWebClientId != null && isEnabled('google');
  const hasCredentialMethods = credentialOptions.length > 0;
  const showSegmented = credentialOptions.length > 1;
  const allDisabled = hasProviders && !hasCredentialMethods && !googleAvailable;
  const isBusy = state.submitting;

  const isVerificationSheetOpen =
    state.phase === 'otp-verify' ||
    state.phase === 'email-otp-verify' ||
    state.phase === 'mfa-verify' ||
    state.phase === 'phone-gate-sending' ||
    state.phase === 'phone-gate-verify' ||
    state.phase === 'link-consent' ||
    state.phase === 'link-verify';

  const handleMethodChange = useCallback(
    (next: CredentialMethod) => {
      if (isBusy || next === activeMethod) {
        return;
      }
      triggerHaptic('selection');
      setActiveMethod(next);
      // Clear ephemeral password & inline validation when switching methods
      setPassword('');
      setShowPassword(false);
      setPhoneError(null);
      setIdentifierError(null);
      setPasswordError(null);
      setOtpEmailError(null);
      if (state.error != null || state.phase !== 'method-picker') {
        actions.goBack();
      }
      if (!reducedMotion) {
        formFade.setValue(0.6);
        Animated.timing(formFade, {
          toValue: 1,
          duration: motion.fast,
          useNativeDriver: Platform.OS !== 'web',
        }).start();
      } else {
        formFade.setValue(1);
      }
    },
    [activeMethod, actions, formFade, isBusy, reducedMotion, state.error, state.phase],
  );

  const handleEditDestination = useCallback(
    (channel: OtpChannel) => {
      setActiveMethod(channel === 'email' ? 'email_otp' : 'whatsapp_otp');
      actions.goBack();
      setTimeout(() => {
        if (channel === 'email') {
          otpEmailRef.current?.focus();
        } else {
          phoneRef.current?.focus();
        }
      }, 60);
    },
    [actions],
  );

  const handlePhoneChange = useCallback((next: PhoneInputValue) => {
    setPhoneValue(next);
    if (next.isValid || next.nationalNumber.trim() === '') {
      setPhoneError(null);
    }
  }, []);

  const handleSubmitWhatsApp = useCallback(() => {
    if (isBusy) {
      return;
    }
    if (!phoneValue.isValid || phoneValue.e164 == null) {
      setPhoneError(
        phoneValue.nationalNumber.trim() === ''
          ? 'Enter your WhatsApp number.'
          : 'Enter a valid mobile number.',
      );
      triggerHaptic('warning');
      return;
    }
    setPhoneError(null);
    void actions.submitPhone(phoneValue.e164);
  }, [actions, isBusy, phoneValue]);

  const handleSubmitPassword = useCallback(() => {
    if (isBusy) {
      return;
    }
    const idErr = validatePasswordIdentifier(passwordIdentifier);
    const pwdErr = password === '' ? 'Enter your password.' : null;
    setIdentifierError(idErr);
    setPasswordError(pwdErr);
    if (idErr != null || pwdErr != null) {
      triggerHaptic('warning');
      return;
    }
    const pwd = password;
    const trimmedId = passwordIdentifier.trim();
    void actions.submitEmailPassword(trimmedId, pwd);
  }, [actions, isBusy, password, passwordIdentifier]);

  const handleSubmitEmailOtp = useCallback(() => {
    if (isBusy) {
      return;
    }
    const trimmed = otpEmail.trim();
    if (trimmed === '' || !isEmail(trimmed)) {
      setOtpEmailError(
        trimmed === '' ? 'Enter your email address.' : 'Enter a valid email address.',
      );
      triggerHaptic('warning');
      return;
    }
    setOtpEmailError(null);
    void actions.submitEmailForOtp(trimmed);
  }, [actions, isBusy, otpEmail]);

  const branding = brandingLoader.resolvedBranding();
  const appName = branding.appName != null && branding.appName.trim() !== '' ? branding.appName : 'ATMP';
  const headerSubtitle =
    branding.tagline != null && branding.tagline.trim() !== ''
      ? branding.tagline
      : 'Sign in to your workspaces';

  const horizontalPad = width < 400 ? spacing.base : spacing.lg;
  const showFooter = hasProviders && !isDiscovering && !allDisabled && state.registrationEnabled !== false;

  return (
    <SafeAreaView
      edges={['top', 'bottom', 'left', 'right']}
      style={[styles.safe, {backgroundColor: tokens.canvas}]}
    >
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <ScrollView
          style={styles.flex}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={[
            styles.scrollContent,
            {
              paddingHorizontal: horizontalPad,
              paddingTop: spacing.base,
              paddingBottom: spacing.base,
            },
          ]}
        >
          <View style={styles.column}>
            <View style={styles.mainBlock}>
              <AuthBrandHeader subtitle={headerSubtitle} />

              {isDiscovering ? (
                <LoginSkeleton hasGoogle={env.googleWebClientId != null} />
              ) : !hasProviders ? (
                <ScreenState
                  kind={isOfflineMessage(state.error) ? 'offline' : 'error'}
                  title="Unable to load sign-in options"
                  message={state.error ?? 'Check your connection and try again.'}
                  onRetry={() => void actions.loadProviders()}
                />
              ) : allDisabled ? (
                <ScreenState
                  kind="denied"
                  title="Sign-in is unavailable"
                  message="No sign-in methods are turned on right now. Ask your workspace administrator."
                  action={{label: 'Check again', onPress: () => void actions.loadProviders()}}
                />
              ) : (
                <View style={styles.formStack}>
                  {showSegmented && (
                    <Segmented
                      options={credentialOptions}
                      value={activeMethod}
                      onChange={handleMethodChange}
                      accessibilityLabel="Sign-in method"
                      style={styles.segmentedFlush}
                    />
                  )}

                  {hasCredentialMethods && (
                    <Animated.View style={[styles.formBody, {opacity: formFade}]}>
                      {activeMethod === 'whatsapp_otp' && (
                        <>
                          <PhoneInput
                            ref={phoneRef}
                            label="WhatsApp number"
                            value={phoneValue}
                            onChangeValue={handlePhoneChange}
                            onBlur={() => {
                              if (phoneValue.nationalNumber.trim() !== '' && !phoneValue.isValid) {
                                setPhoneError('Enter a valid mobile number.');
                              }
                            }}
                            error={phoneError}
                            hint="We’ll send a 6-digit verification code."
                            disabled={isBusy}
                            returnKeyType="done"
                            onSubmitEditing={handleSubmitWhatsApp}
                          />

                          {state.error != null && !isVerificationSheetOpen && (
                            <Notice tone="danger" text={state.error} />
                          )}

                          <Button
                            variant="primary"
                            size="lg"
                            fullWidth
                            label="Send WhatsApp code"
                            onPress={handleSubmitWhatsApp}
                            loading={
                              state.phase === 'otp-sending' ||
                              state.phase === 'completing' ||
                              (isBusy && state.phase === 'phone-input')
                            }
                            disabled={isBusy}
                            accessibilityHint="Receive a one-time verification code on WhatsApp"
                          />
                        </>
                      )}

                      {activeMethod === 'email_password' && (
                        <>
                          <TextField
                            label="Email or mobile number"
                            value={passwordIdentifier}
                            onChangeText={text => {
                              setPasswordIdentifier(text);
                              if (identifierError != null) {
                                setIdentifierError(null);
                              }
                            }}
                            onBlur={() => {
                              if (passwordIdentifier.trim() !== '') {
                                setIdentifierError(validatePasswordIdentifier(passwordIdentifier));
                              }
                            }}
                            placeholder="name@company.com or +91 98765 43210"
                            error={identifierError}
                            keyboardType="email-address"
                            textContentType="username"
                            autoComplete="username"
                            autoCapitalize="none"
                            autoCorrect={false}
                            editable={!isBusy}
                            returnKeyType="next"
                            onSubmitEditing={() => passwordInputRef.current?.focus()}
                            testID="login-password-identifier"
                          />

                          <View style={styles.passwordGroup}>
                            <TextField
                              ref={passwordInputRef}
                              label="Password"
                              value={password}
                              onChangeText={text => {
                                setPassword(text);
                                if (passwordError != null) {
                                  setPasswordError(null);
                                }
                              }}
                              placeholder="Enter your password"
                              secureTextEntry={!showPassword}
                              textContentType="password"
                              autoComplete="current-password"
                              autoCapitalize="none"
                              autoCorrect={false}
                              editable={!isBusy}
                              error={passwordError}
                              returnKeyType="done"
                              onSubmitEditing={handleSubmitPassword}
                              testID="login-password-input"
                              trailing={
                                <IconButton
                                  icon={showPassword ? 'eye-off' : 'eye'}
                                  label={showPassword ? 'Hide password' : 'Show password'}
                                  color={tokens.textSecondary}
                                  onPress={() => setShowPassword(v => !v)}
                                  disabled={isBusy}
                                />
                              }
                            />

                            <Pressable
                              onPress={() => void accountFlowCoordinator.beginRecovery()}
                              disabled={isBusy}
                              hitSlop={{top: 4, bottom: 4, left: 8, right: 8}}
                              accessibilityRole="button"
                              accessibilityLabel="Forgot password?"
                              accessibilityState={{disabled: isBusy}}
                              style={({pressed}) => [
                                styles.forgotButton,
                                {
                                  backgroundColor: pressed ? tokens.surfacePressed : 'transparent',
                                  opacity: isBusy ? 0.45 : 1,
                                },
                              ]}
                            >
                              <Text variant="labelSm" color="brand">
                                Forgot password?
                              </Text>
                            </Pressable>
                          </View>

                          {state.error != null && !isVerificationSheetOpen && (
                            <Notice tone="danger" text={state.error} />
                          )}

                          <Button
                            variant="primary"
                            size="lg"
                            fullWidth
                            label="Sign in"
                            onPress={handleSubmitPassword}
                            loading={
                              state.phase === 'password-sending' ||
                              state.phase === 'completing' ||
                              (isBusy && state.phase === 'password-input')
                            }
                            disabled={isBusy}
                          />
                        </>
                      )}

                      {activeMethod === 'email_otp' && (
                        <>
                          <TextField
                            ref={otpEmailRef}
                            label="Email address"
                            value={otpEmail}
                            onChangeText={text => {
                              setOtpEmail(text);
                              if (otpEmailError != null) {
                                setOtpEmailError(null);
                              }
                            }}
                            onBlur={() => {
                              if (otpEmail.trim() !== '' && !isEmail(otpEmail)) {
                                setOtpEmailError('Enter a valid email address.');
                              }
                            }}
                            placeholder="name@company.com"
                            error={otpEmailError}
                            hint="We’ll email you a 6-digit verification code."
                            keyboardType="email-address"
                            textContentType="emailAddress"
                            autoComplete="email"
                            autoCapitalize="none"
                            autoCorrect={false}
                            editable={!isBusy}
                            returnKeyType="done"
                            onSubmitEditing={handleSubmitEmailOtp}
                            testID="login-email-otp-input"
                          />

                          {state.error != null && !isVerificationSheetOpen && (
                            <Notice tone="danger" text={state.error} />
                          )}

                          <Button
                            variant="primary"
                            size="lg"
                            fullWidth
                            label="Send email code"
                            onPress={handleSubmitEmailOtp}
                            loading={
                              state.phase === 'email-otp-sending' ||
                              state.phase === 'completing' ||
                              (isBusy && state.phase === 'email-input')
                            }
                            disabled={isBusy}
                            accessibilityHint="Receive a one-time verification code by email"
                          />
                        </>
                      )}
                    </Animated.View>
                  )}

                  {googleAvailable && hasCredentialMethods && (
                    <View style={styles.dividerRow} importantForAccessibility="no-hide-descendants">
                      <View style={[styles.dividerLine, {backgroundColor: tokens.hairline}]} />
                      <Text variant="labelSm" color="secondary">
                        or
                      </Text>
                      <View style={[styles.dividerLine, {backgroundColor: tokens.hairline}]} />
                    </View>
                  )}

                  {!hasCredentialMethods && state.error != null && !isVerificationSheetOpen && (
                    <Notice tone="danger" text={state.error} />
                  )}

                  {googleAvailable && (
                    <Button
                      variant={hasCredentialMethods ? 'secondary' : 'primary'}
                      size="lg"
                      fullWidth
                      label="Continue with Google"
                      leading={
                        hasCredentialMethods ? (
                          <BrandIcon name="google" size={20} />
                        ) : (
                          <View style={[styles.googleBadge, {backgroundColor: tokens.textOnBrand}]}>
                            <BrandIcon name="google" size={16} />
                          </View>
                        )
                      }
                      onPress={() => void actions.signInWithGoogle()}
                      loading={state.phase === 'google-signing'}
                      disabled={isBusy}
                      accessibilityHint="Sign in with your Google account"
                    />
                  )}
                </View>
              )}
            </View>

            {showFooter && (
              <View style={styles.footer}>
                <Text variant="bodyMd" color="secondary">
                  New to {appName}?
                </Text>
                <TextAction
                  label="Create account"
                  onPress={() => void accountFlowCoordinator.beginRegistration()}
                  disabled={isBusy}
                  accessibilityLabel="Create account"
                />
              </View>
            )}
          </View>
        </ScrollView>
      </KeyboardAvoidingView>

      <AuthVerificationSheet
        state={state}
        actions={actions}
        onEditDestination={handleEditDestination}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: {flex: 1},
  flex: {flex: 1},
  scrollContent: {
    flexGrow: 1,
  },
  column: {
    width: '100%',
    maxWidth: 440,
    alignSelf: 'center',
    flexGrow: 1,
    justifyContent: 'space-between',
    gap: spacing.base,
  },
  mainBlock: {
    gap: spacing.base,
  },
  formStack: {
    gap: spacing.base,
  },
  segmentedFlush: {
    marginHorizontal: 0,
    marginVertical: 0,
  },
  formBody: {
    gap: spacing.md,
  },
  passwordGroup: {
    gap: spacing.sm,
  },
  forgotButton: {
    alignSelf: 'flex-end',
    minHeight: 40,
    minWidth: sizes.touch,
    justifyContent: 'center',
    paddingHorizontal: spacing.sm,
    borderRadius: radius.md,
  },
  dividerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
  },
  dividerLine: {
    flex: 1,
    height: 1,
  },
  googleBadge: {
    width: 24,
    height: 24,
    borderRadius: radius.full,
    alignItems: 'center',
    justifyContent: 'center',
  },
  footer: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    flexWrap: 'wrap',
    gap: spacing.xs,
    minHeight: sizes.touch,
  },
  skeletonStack: {
    gap: spacing.base,
  },
  skeletonField: {
    gap: spacing.xs,
  },
});
