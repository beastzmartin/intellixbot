/**
 * In-session phone gate (403 PHONE_VERIFICATION_REQUIRED).
 *
 * The server keeps /account and /auth reachable for an unverified session
 * (docs/security/MULTI_LOGIN_AUTHENTICATION.md), and the web sends the person
 * to Account → sign-in methods. The native equivalent uses the same verified
 * operations:
 *   POST /account/identifiers         { type: 'PHONE', value }  -> challenge  (recent auth required)
 *   POST /account/identifiers/verify  { challengeId, otp }      -> { verified }
 * A 403 REAUTH_REQUIRED on either call opens Part 2's step-up for this exact
 * action; afterwards the person sends the code again themselves.
 */

import React, {useState} from 'react';
import {KeyboardAvoidingView, Platform, ScrollView, StyleSheet} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';

import type {ApiError} from '../api/client';
import type {Schemas} from '../api/generated';
import {parseResult} from '../api/parse';
import {isStepUpRequired} from '../api/problem-details';
import {ChallengeSchema} from '../api/responses';
import {API_PATHS} from '../config/api';
import {Button} from '../design/components/Button';
import {Text} from '../design/components/Text';
import {useTheme} from '../design/theme';
import {OtpInput} from '../features/auth/components/OtpInput';
import {PhoneInput, type PhoneInputValue} from '../features/auth/components/PhoneInput';
import {stepUpBroker} from '../features/auth/stepUp';
import {sessionEntryPoints, sessionManager} from '../session';

const OTP_LENGTH = 6;

function describe(error: ApiError): string {
  if (error.isNetworkError) {
    return 'No connection. Check your network and try again.';
  }
  return error.problem.detail ?? error.problem.title;
}

export function SessionPhoneGateScreen(): React.JSX.Element {
  const tokens = useTheme();
  const insets = useSafeAreaInsets();
  const [phone, setPhone] = useState<PhoneInputValue>({
    nationalNumber: '',
    e164: null,
    isValid: false,
    countryCode: 'IN',
  });
  const [challengeId, setChallengeId] = useState<string | null>(null);
  const [masked, setMasked] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const send = async (): Promise<void> => {
    if (phone.e164 == null || busy) {
      return;
    }
    setBusy(true);
    setError(null);
    const body: Schemas['StartIdentifierChangeDto'] = {type: 'PHONE', value: phone.e164};
    const result = parseResult(
      await sessionManager.performProtectedRequest<unknown>(API_PATHS.ACCOUNT_IDENTIFIERS, {
        method: 'POST',
        body,
      }),
      ChallengeSchema,
    );
    setBusy(false);
    if (!result.ok) {
      if (isStepUpRequired(result.problem)) {
        const outcome = await stepUpBroker.request({
          action: 'Verify mobile number',
          target: phone.e164,
        });
        setError(outcome === 'verified' ? 'Confirmed. Send the code again.' : null);
        return;
      }
      setError(describe(result));
      return;
    }
    setChallengeId(result.data.challengeId);
    setMasked(result.data.maskedPhoneNumber ?? result.data.maskedIdentifier ?? null);
  };

  const verify = async (otp: string): Promise<void> => {
    if (challengeId == null || busy) {
      return;
    }
    setBusy(true);
    setError(null);
    const body: Schemas['ChallengeProofDto'] = {challengeId, otp};
    const result = await sessionManager.performProtectedRequest<unknown>(
      API_PATHS.ACCOUNT_IDENTIFIERS_VERIFY,
      {method: 'POST', body},
    );
    setBusy(false);
    setCode('');
    if (!result.ok) {
      setError(describe(result));
      return;
    }
    sessionManager.resolvePhoneVerification();
  };

  return (
    <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView
        contentContainerStyle={[
          styles.container,
          {backgroundColor: tokens.canvas, paddingTop: insets.top + 24, paddingBottom: insets.bottom + 24},
        ]}
        keyboardShouldPersistTaps="handled"
      >
        <Text variant="headingLg" accessibilityRole="header" style={styles.title}>
          Verify your mobile number
        </Text>
        <Text variant="bodyMd" color="secondary" style={styles.subtitle}>
          {challengeId == null
            ? 'Your account needs a verified WhatsApp number before you can continue.'
            : `Enter the code sent by WhatsApp${masked != null ? ` to ${masked}` : ''}.`}
        </Text>

        {challengeId == null ? (
          <>
            <PhoneInput value={phone} onChangeValue={setPhone} disabled={busy} autoFocus />
            <Button
              label="Send code"
              size="lg"
              loading={busy}
              disabled={!phone.isValid}
              onPress={() => void send()}
              style={styles.button}
            />
          </>
        ) : (
          <>
            <OtpInput
              value={code}
              onChangeValue={v => {
                setCode(v);
                if (v.length === OTP_LENGTH) {
                  void verify(v);
                }
              }}
              length={OTP_LENGTH}
              disabled={busy}
              autoFocus
              style={styles.otp}
            />
            <Button
              label="Verify"
              size="lg"
              loading={busy}
              disabled={code.length < OTP_LENGTH}
              onPress={() => void verify(code)}
              style={styles.button}
            />
            <Button
              label="Use a different number"
              variant="ghost"
              onPress={() => {
                setChallengeId(null);
                setCode('');
              }}
            />
          </>
        )}

        {error != null && (
          <Text variant="bodySm" color="danger" accessibilityRole="alert" style={styles.error}>
            {error}
          </Text>
        )}

        <Button
          label="Sign out"
          variant="ghost"
          onPress={() => void sessionEntryPoints.endSession({revokeServer: true})}
          style={styles.signOut}
        />
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  flex: {flex: 1},
  container: {flexGrow: 1, paddingHorizontal: 24},
  title: {marginBottom: 12},
  subtitle: {marginBottom: 24},
  otp: {alignSelf: 'center', marginBottom: 16},
  button: {marginTop: 12},
  error: {marginTop: 12},
  signOut: {marginTop: 24, alignSelf: 'center'},
});
