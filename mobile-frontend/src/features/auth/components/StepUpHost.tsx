/**
 * Step-up sheet host. Mounted once at the app root.
 *
 * Shows a native page sheet whenever stepUpBroker has a pending request. The
 * sheet names the exact action and target, offers only the proofs the server
 * lists in recentAuth.options, and resolves the broker with 'verified' only
 * when POST /account/reauthenticate reports recentAuth.satisfied.
 */

import React, {useCallback, useEffect, useState} from 'react';
import {AccessibilityInfo, ActivityIndicator, KeyboardAvoidingView, Platform, ScrollView, StyleSheet, TextInput, View, } from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';

import type {ApiError} from '../../../api/client';
import type {ReauthOption} from '../../../api/responses';
import {Modal} from '../../../design/components/Modal';
import {Button} from '../../../design/components/Button';
import {Text} from '../../../design/components/Text';
import {hairlineWidth, radius, spacing, useTheme} from '../../../design/theme';
import {
  fetchRecentAuth,
  reauthenticate,
  sendStepUpOtp,
  stepUpBroker,
  type StepUpProof,
  type StepUpRequest,
} from '../stepUp';

type Mode = 'TOTP' | 'RECOVERY' | 'PASSWORD' | 'OTP_WHATSAPP' | 'OTP_EMAIL';

function modesFrom(options: ReauthOption[]): Mode[] {
  const modes: Mode[] = [];
  for (const o of options) {
    if (o.type === 'TOTP') {
      modes.push('TOTP', 'RECOVERY');
    } else if (o.type === 'PASSWORD') {
      modes.push('PASSWORD');
    } else if (o.type === 'OTP' && o.channel === 'WHATSAPP') {
      modes.push('OTP_WHATSAPP');
    } else if (o.type === 'OTP' && o.channel === 'EMAIL') {
      modes.push('OTP_EMAIL');
    }
  }
  return modes;
}

const MODE_LABEL: Record<Mode, string> = {
  TOTP: 'Authenticator code',
  RECOVERY: 'Recovery code',
  PASSWORD: 'Password',
  OTP_WHATSAPP: 'WhatsApp code',
  OTP_EMAIL: 'Email code',
};

function message(error: ApiError): string {
  if (error.isNetworkError) {
    return 'No connection. Check your network and try again.';
  }
  return error.problem.detail ?? error.problem.title;
}

export function StepUpHost(): React.JSX.Element | null {
  const [request, setRequest] = useState<StepUpRequest | null>(stepUpBroker.current());
  useEffect(() => stepUpBroker.subscribe(setRequest), []);
  if (request == null) {
    return null;
  }
  return <StepUpSheet key={`${request.action}:${request.target}`} request={request} />;
}

function StepUpSheet({request}: {request: StepUpRequest}): React.JSX.Element {
  const tokens = useTheme();
  const insets = useSafeAreaInsets();
  const [modes, setModes] = useState<Mode[] | null>(null);
  const [masked, setMasked] = useState<Record<string, string>>({});
  const [mode, setMode] = useState<Mode | null>(null);
  const [value, setValue] = useState('');
  const [challengeId, setChallengeId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const cancel = useCallback(() => stepUpBroker.complete('cancelled'), []);

  useEffect(() => {
    const controller = new AbortController();
    void fetchRecentAuth(controller.signal).then(result => {
      if (controller.signal.aborted) {
        return;
      }
      if (!result.ok) {
        setError(message(result));
        setModes([]);
        return;
      }
      const m = modesFrom(result.data.options);
      const maskedBy: Record<string, string> = {};
      for (const o of result.data.options) {
        if (o.type === 'OTP' && o.channel != null && o.masked != null) {
          maskedBy[o.channel] = o.masked;
        }
      }
      setMasked(maskedBy);
      setModes(m);
      setMode(m[0] ?? null);
    });
    return () => controller.abort();
  }, []);

  const pick = (next: Mode): void => {
    setMode(next);
    setValue('');
    setChallengeId(null);
    setError(null);
  };

  const sendCode = async (): Promise<void> => {
    if (mode !== 'OTP_WHATSAPP' && mode !== 'OTP_EMAIL') {
      return;
    }
    setBusy(true);
    setError(null);
    const result = await sendStepUpOtp(mode === 'OTP_EMAIL' ? 'EMAIL' : 'WHATSAPP');
    setBusy(false);
    if (!result.ok) {
      setError(message(result));
      return;
    }
    setChallengeId(result.data.challengeId);
    AccessibilityInfo.announceForAccessibility('Code sent');
  };

  const submit = async (): Promise<void> => {
    if (mode == null || value.trim() === '' || busy) {
      return;
    }
    let proof: StepUpProof;
    switch (mode) {
      case 'TOTP':
        proof = {kind: 'totp', code: value.trim()};
        break;
      case 'RECOVERY':
        proof = {kind: 'recovery', recoveryCode: value.trim()};
        break;
      case 'PASSWORD':
        proof = {kind: 'password', password: value};
        break;
      default:
        if (challengeId == null) {
          return;
        }
        proof = {kind: 'otp', challengeId, otp: value.trim()};
    }
    setBusy(true);
    setError(null);
    const result = await reauthenticate(proof);
    setBusy(false);
    setValue('');
    if (!result.ok) {
      setError(message(result));
      return;
    }
    if (result.data.satisfied) {
      stepUpBroker.complete('verified');
      return;
    }
    // MFA accounts: a first factor alone is not enough (account-security.service.ts).
    const m = modesFrom(result.data.options);
    setModes(m);
    setMode(m[0] ?? null);
    setChallengeId(null);
    setError('One more step: enter the code from your authenticator app.');
  };

  const isOtp = mode === 'OTP_WHATSAPP' || mode === 'OTP_EMAIL';
  const needsSend = isOtp && challengeId == null;

  return (
    <Modal visible presentationStyle="pageSheet" animationType="slide" onRequestClose={cancel}>
      <KeyboardAvoidingView
        style={[styles.flex, {backgroundColor: tokens.surface}]}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <ScrollView
          contentContainerStyle={[styles.content, {paddingBottom: insets.bottom + spacing.xl}]}
          keyboardShouldPersistTaps="handled"
        >
          <Text variant="headingMd" accessibilityRole="header">
            Confirm it’s you
          </Text>
          <Text variant="bodyMd" color="secondary" style={styles.gap}>
            {request.action}: {request.target}
          </Text>

          {modes == null ? (
            <ActivityIndicator color={tokens.brandPrimary} style={styles.gap} />
          ) : modes.length === 0 ? (
            <Text variant="bodyMd" color="secondary" style={styles.gap}>
              No way to confirm is available on this account. Use the web to continue.
            </Text>
          ) : (
            <>
              {modes.length > 1 && (
                <View style={styles.modes} accessibilityRole="tablist">
                  {modes.map(m => (
                    <Button
                      key={m}
                      label={MODE_LABEL[m]}
                      size="sm"
                      variant={m === mode ? 'secondary' : 'ghost'}
                      accessibilityState={{selected: m === mode}}
                      onPress={() => pick(m)}
                    />
                  ))}
                </View>
              )}
              {needsSend ? (
                <Button
                  label={`Send code${
                    masked[mode === 'OTP_EMAIL' ? 'EMAIL' : 'WHATSAPP'] != null
                      ? ` to ${masked[mode === 'OTP_EMAIL' ? 'EMAIL' : 'WHATSAPP']}`
                      : ''
                  }`}
                  loading={busy}
                  onPress={() => void sendCode()}
                  style={styles.gap}
                />
              ) : (
                <>
                  <TextInput
                    value={value}
                    onChangeText={setValue}
                    secureTextEntry={mode === 'PASSWORD'}
                    keyboardType={mode === 'TOTP' || isOtp ? 'number-pad' : 'default'}
                    textContentType={mode === 'PASSWORD' ? 'password' : 'oneTimeCode'}
                    autoComplete={mode === 'PASSWORD' ? 'current-password' : 'one-time-code'}
                    autoCapitalize="none"
                    autoCorrect={false}
                    autoFocus
                    accessibilityLabel={mode != null ? MODE_LABEL[mode] : 'Code'}
                    placeholder={mode != null ? MODE_LABEL[mode] : ''}
                    placeholderTextColor={tokens.textMuted}
                    editable={!busy}
                    onSubmitEditing={() => void submit()}
                    style={[
                      styles.input,
                      {color: tokens.textPrimary, borderColor: tokens.borderDefault, backgroundColor: tokens.canvas},
                    ]}
                  />
                  <Button
                    label="Confirm"
                    size="lg"
                    loading={busy}
                    disabled={value.trim() === ''}
                    onPress={() => void submit()}
                    style={styles.gap}
                  />
                </>
              )}
            </>
          )}

          {error != null && (
            <Text variant="bodySm" color="danger" accessibilityRole="alert" accessibilityLiveRegion="polite" style={styles.gap}>
              {error}
            </Text>
          )}

          <Button label="Cancel" variant="ghost" onPress={cancel} style={styles.cancel} />
        </ScrollView>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  flex: {flex: 1},
  content: {padding: spacing.xl},
  gap: {marginTop: spacing.base},
  modes: {flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, marginTop: spacing.base},
  input: {
    marginTop: spacing.base,
    minHeight: 48,
    borderWidth: hairlineWidth * 2,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    fontSize: 16,
  },
  cancel: {alignSelf: 'center', marginTop: spacing.xl},
});
