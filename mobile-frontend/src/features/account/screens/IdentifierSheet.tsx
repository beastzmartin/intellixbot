/**
 * Repo unit 15 — add or change the account's email or mobile number.
 *
 *   POST /account/identifiers           StartIdentifierChangeDto {type, value}   recent auth
 *   POST /account/identifiers/verify    ChallengeProofDto {challengeId, otp}      recent auth
 *   POST /account/identifiers/resolve   when verify answers 409 IDENTIFIER_BELONGS_TO_ANOTHER_ACCOUNT
 *                                       with a resolutionToken: the person confirms moving the
 *                                       identifier from their other account (+ that account's MFA code
 *                                       when requiresMfa). Workspaces and data never merge.
 *
 * challengeId and resolutionToken live only in this sheet's refs.
 */

import React, {useRef, useState} from 'react';
import {StyleSheet, View} from 'react-native';

import type {ApiError} from '../../../api/client';
import type {Schemas} from '../../../api/generated';
import {parseResult} from '../../../api/parse';
import {isStepUpRequired} from '../../../api/problem-details';
import {ChallengeSchema} from '../../../api/responses';
import {ActionSheetModal as SheetModal} from '../../../components/Notice';
import {API_PATHS} from '../../../config/api';
import {Button} from '../../../design/components/Button';
import {Text} from '../../../design/components/Text';
import {TextField as Field} from '../../../design/components/TextField';
import {spacing} from '../../../design/theme';
import {sessionManager} from '../../../session';
import {isEmail} from '../../auth/accountFlows/logic';
import {OtpInput} from '../../auth/components/OtpInput';
import {PhoneInput, type PhoneInputValue} from '../../auth/components/PhoneInput';
import {useResendTimer} from '../../auth/hooks/useResendTimer';
import {stepUpBroker} from '../../auth/stepUp';
import {resolveIdentifierConflict, securityError} from '../security';

type Phase = 'enter' | 'code' | 'conflict';

/** `verifyValue` verifies a contact already on the account; otherwise the person types a new one. */
export function IdentifierSheet({type, verifyValue, onClose, onChanged}: {type: 'EMAIL' | 'PHONE'; verifyValue?: string | null; onClose: () => void; onChanged: () => void}): React.JSX.Element {
  const [resendAt, setResendAt] = useState<number | null>(null);
  const {secondsRemaining, canResend} = useResendTimer(resendAt);
  const [phase, setPhase] = useState<Phase>('enter');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState<PhoneInputValue>({nationalNumber: '', e164: null, isValid: false, countryCode: 'IN'});
  const [code, setCode] = useState('');
  const [mfa, setMfa] = useState('');
  const [masked, setMasked] = useState<string | null>(null);
  const [conflict, setConflict] = useState<{movable: boolean; requiresMfa: boolean; message: string} | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const challengeId = useRef<string | null>(null);
  const resolutionToken = useRef<string | null>(null);

  const close = (): void => {
    challengeId.current = null;
    resolutionToken.current = null;
    setPhase('enter');
    setCode('');
    setMfa('');
    setError(null);
    setConflict(null);
    onClose();
  };

  const fail = async (r: ApiError, action: string): Promise<void> => {
    if (isStepUpRequired(r.problem)) {
      const outcome = await stepUpBroker.request({action, target: type === 'EMAIL' ? 'Your email address' : 'Your mobile number'});
      setError(outcome === 'verified' ? 'Identity confirmed. Press the button again.' : null);
      return;
    }
    const wait = r.problem.extensions?.retryAfterSeconds;
    if (typeof wait === 'number') {
      setResendAt(Date.now() + wait * 1000);
    }
    setError(r.isNetworkError ? 'You are offline. Nothing was changed.' : securityError(r.problem.code, r.problem.detail ?? undefined));
  };

  const value = verifyValue ?? (type === 'EMAIL' ? (isEmail(email) ? email.trim() : null) : phone.e164);

  const send = async (): Promise<void> => {
    if (value == null || busy) {
      return;
    }
    setBusy(true);
    setError(null);
    const body: Schemas['StartIdentifierChangeDto'] = {type, value};
    const r = parseResult(await sessionManager.performProtectedRequest<unknown>(API_PATHS.ACCOUNT_IDENTIFIERS, {method: 'POST', body}), ChallengeSchema);
    setBusy(false);
    if (!r.ok) {
      return fail(r, type === 'EMAIL' ? 'Change email' : 'Change mobile number');
    }
    challengeId.current = r.data.challengeId;
    setCode('');
    setResendAt(Date.now() + r.data.resendAvailableIn * 1000);
    setMasked(r.data.maskedIdentifier ?? r.data.maskedEmail ?? r.data.maskedPhoneNumber ?? null);
    setPhase('code');
  };

  const verify = async (): Promise<void> => {
    if (challengeId.current == null || code.length !== 6 || busy) {
      return;
    }
    setBusy(true);
    setError(null);
    const body: Schemas['ChallengeProofDto'] = {challengeId: challengeId.current, otp: code};
    const r = await sessionManager.performProtectedRequest<unknown>(API_PATHS.ACCOUNT_IDENTIFIERS_VERIFY, {method: 'POST', body});
    setBusy(false);
    if (r.ok) {
      challengeId.current = null;
      onChanged();
      close();
      return;
    }
    if (r.problem.code === 'IDENTIFIER_BELONGS_TO_ANOTHER_ACCOUNT') {
      const token = r.problem.extensions?.resolutionToken;
      resolutionToken.current = typeof token === 'string' ? token : null;
      setConflict({
        movable: resolutionToken.current != null,
        requiresMfa: r.problem.extensions?.requiresMfa === true,
        message: r.problem.detail ?? 'Another account uses this contact.',
      });
      setPhase('conflict');
      return;
    }
    return fail(r, 'Verify the code');
  };

  const resolve = async (): Promise<void> => {
    if (resolutionToken.current == null || busy) {
      return;
    }
    setBusy(true);
    setError(null);
    const r = await resolveIdentifierConflict(resolutionToken.current, conflict?.requiresMfa === true ? {mfaCode: mfa.trim()} : {});
    setBusy(false);
    if (r.ok) {
      resolutionToken.current = null;
      onChanged();
      close();
      return;
    }
    return fail(r, 'Move the contact to this account');
  };

  return (
    <SheetModal visible title={type === 'EMAIL' ? 'Email address' : 'Mobile number'} onClose={close}>
      {phase === 'enter' && (
        <View style={styles.stack}>
          {verifyValue != null ? (
            <Text variant="bodyMd">We’ll send a code to {verifyValue} to verify it.</Text>
          ) : type === 'EMAIL' ? (
            <Field label="New email" value={email} onChangeText={setEmail} keyboardType="email-address" autoCapitalize="none" autoComplete="email" />
          ) : (
            <PhoneInput value={phone} onChangeValue={setPhone} disabled={busy} />
          )}
          <Text variant="bodySm" color="secondary">
            Your current {type === 'EMAIL' ? 'email' : 'number'} stays until the code is verified.
          </Text>
          <Button label="Send code" loading={busy} disabled={value == null} onPress={() => void send()} />
        </View>
      )}
      {phase === 'code' && (
        <View style={styles.stack}>
          <Text variant="bodyMd" color="secondary">
            Enter the code sent to {masked ?? 'the new contact'}.
          </Text>
          <OtpInput value={code} onChangeValue={setCode} autoFocus />
          <Button label="Verify" loading={busy} disabled={code.length !== 6} onPress={() => void verify()} />
          <Button label={canResend ? 'Send a new code' : `Send a new code in ${secondsRemaining}s`} variant="ghost" disabled={!canResend || busy} onPress={() => void send()} />
        </View>
      )}
      {phase === 'conflict' && conflict != null && (
        <View style={styles.stack}>
          <Text variant="bodyMd">{conflict.message}</Text>
          {conflict.movable ? (
            <>
              <Text variant="bodySm" color="secondary">
                Only the sign-in contact moves. Workspaces and data on the other account stay where they are.
              </Text>
              {conflict.requiresMfa && <Field label="Authenticator code of the other account" value={mfa} onChangeText={setMfa} keyboardType="number-pad" />}
              <Button label="Move it to this account" loading={busy} disabled={conflict.requiresMfa && mfa.trim() === ''} onPress={() => void resolve()} />
            </>
          ) : (
            <Button label="Close" variant="secondary" onPress={close} />
          )}
        </View>
      )}
      {error != null && (
        <Text variant="bodySm" color={error.startsWith('Identity confirmed') ? 'success' : 'danger'} accessibilityRole="alert">
          {error}
        </Text>
      )}
    </SheetModal>
  );
}

const styles = StyleSheet.create({
  stack: {gap: spacing.md},
});
