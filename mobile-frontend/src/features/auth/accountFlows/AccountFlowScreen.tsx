/**
 * Repo unit 15 — one screen for the pre-session account flows, driven by
 * accountFlowCoordinator.step (registration, recovery, activation, invitation
 * link preview). Shown by AuthNavigator whenever a flow is active.
 *
 * Code steps tell the coordinator when they are visible so challenge polling
 * runs only while someone is looking at the code entry.
 */

import React, {useEffect, useState, useSyncExternalStore} from 'react';
import {KeyboardAvoidingView, Linking, Platform, ScrollView, StyleSheet, useWindowDimensions, View} from 'react-native';
import {SafeAreaView} from 'react-native-safe-area-context';

import {ChipGroup as Chips, Notice, ToggleRow} from '../../../components/Notice';
import {Button} from '../../../design/components/Button';
import {IconButton} from '../../../design/components/IconButton';
import {SkeletonList} from '../../../design/components/Skeleton';
import {Text} from '../../../design/components/Text';
import {TextField as Field} from '../../../design/components/TextField';
import {spacing, useTheme} from '../../../design/theme';
import {AuthBrandHeader} from '../components/AuthBrandHeader';
import {OtpInput} from '../components/OtpInput';
import {createEmptyPhoneValue, PhoneInput, type PhoneInputValue} from '../components/PhoneInput';

import {accountFlowCoordinator as flow, type AccountFlowState} from './coordinator';
import {challengeClock, isEmail, registrationVariants, validateRegistration, type FieldErrors} from './logic';
import type {ChallengeStatus} from './schemas';

function useFlow(): AccountFlowState {
  return useSyncExternalStore(l => flow.subscribe(l), flow.getState);
}

function useNow(active: boolean): number {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!active) {
      return;
    }
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [active]);
  return now;
}

export function AccountFlowScreen(): React.JSX.Element {
  const s = useFlow();
  const tokens = useTheme();
  const {width} = useWindowDimensions();
  const horizontalPad = width < 400 ? spacing.base : spacing.lg;

  const title: Record<NonNullable<AccountFlowState['flow']>, string> = {
    register: 'Create your account',
    recover: 'Reset your password',
    activate: 'Activate your account',
    invite: 'Invitation',
  };

  return (
    <SafeAreaView edges={['top', 'bottom', 'left', 'right']} style={[styles.flex, {backgroundColor: tokens.canvas}]}>
      <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={[styles.container, {paddingHorizontal: horizontalPad, paddingVertical: spacing.base}]}
        >
          <AuthBrandHeader subtitle={s.flow != null ? title[s.flow] : null} />
          {s.notice != null && <Notice tone="success" text={s.notice} />}
          <StepBody s={s} />
          {s.error != null && <Notice tone="danger" text={s.error} />}
          <Button
            label={s.step === 'recover-done' || s.step === 'activate-done' ? 'Go to sign in' : 'Back to sign in'}
            variant="ghost"
            onPress={() => flow.exit()}
            style={styles.back}
          />
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

function StepBody({s}: {s: AccountFlowState}): React.JSX.Element | null {
  switch (s.step) {
    case 'register-form':
      return <RegisterForm s={s} />;
    case 'register-code':
    case 'register-phone-code':
    case 'recover-code':
    case 'activate-code':
      return <CodeStep s={s} />;
    case 'register-phone':
      return <PhoneStep s={s} />;
    case 'register-name':
      return <NameStep s={s} />;
    case 'recover-identifier':
      return <RecoverIdentifier s={s} />;
    case 'recover-password':
      return <NewPassword s={s} />;
    case 'activate-preview':
      return <ActivationPreviewStep s={s} />;
    case 'invite-preview':
      return <InvitePreviewStep s={s} />;
    case 'recover-done':
    case 'activate-done':
      return null;
    case 'activate-loading':
    case 'invite-loading':
    case null:
      return <SkeletonList rows={3} leading="none" label="Preparing account details" />;
  }
}

// ------------------------------------------------------------ registration

function RegisterForm({s}: {s: AccountFlowState}): React.JSX.Element {
  const tokens = useTheme();
  const variants = registrationVariants(s.policy);
  const [method, setMethod] = useState<'phone' | 'email'>('phone');
  const [name, setName] = useState('');
  const [phone, setPhone] = useState<PhoneInputValue>(() => createEmptyPhoneValue());
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [terms, setTerms] = useState(false);
  const [errors, setErrors] = useState<FieldErrors>({});

  useEffect(() => {
    if (!variants.phone && variants.email) {
      setMethod('email');
    }
  }, [variants.phone, variants.email]);

  useEffect(() => {
    return () => setPassword('');
  }, []);

  if (s.policy == null) {
    return (
      <Text variant="bodyMd" color="secondary">
        {s.submitting ? 'Checking which sign-up options are available…' : 'Sign-up options could not be loaded.'}
      </Text>
    );
  }
  if (!variants.open || (!variants.phone && !variants.email)) {
    return (
      <Text variant="bodyMd" color="secondary">
        New sign-ups are turned off right now. Ask your workspace administrator for an invitation.
      </Text>
    );
  }
  const options = [
    ...(variants.phone ? [{value: 'phone' as const, label: 'Mobile (WhatsApp)'}] : []),
    ...(variants.email ? [{value: 'email' as const, label: 'Email and password'}] : []),
  ];
  const submit = (): void => {
    const e = validateRegistration({method, name, phoneE164: phone.e164, email, password, acceptTerms: terms}, s.policy);
    setErrors(e);
    if (Object.keys(e).length > 0 || (phone.e164 == null && method === 'phone')) {
      return;
    }
    if (method === 'phone' && phone.e164 != null) {
      void flow.submitPhoneRegistration({phoneE164: phone.e164, displayName: name, password});
    } else if (phone.e164 != null) {
      void flow.submitEmailRegistration({email: email.trim(), phoneE164: phone.e164, displayName: name, password});
    }
  };
  const policy = s.policy.passwordPolicy;
  return (
    <View style={styles.stack}>
      {options.length > 1 && <Chips label="Sign up with" options={options} value={method} onChange={setMethod} />}
      <Field label="Full name" value={name} onChangeText={setName} autoComplete="name" textContentType="name" error={errors.name} />
      {method === 'email' && (
        <Field label="Email" value={email} onChangeText={setEmail} keyboardType="email-address" autoCapitalize="none" autoComplete="email" textContentType="emailAddress" error={errors.email} />
      )}
      <PhoneInput
        label={method === 'email' ? 'Mobile number (verified on WhatsApp)' : 'Mobile number'}
        value={phone}
        onChangeValue={setPhone}
        error={errors.phone}
        disabled={s.submitting}
      />
      <Field
        label={method === 'email' ? 'Password' : 'Password (optional)'}
        value={password}
        onChangeText={setPassword}
        secureTextEntry={!showPassword}
        autoComplete="new-password"
        textContentType="newPassword"
        error={errors.password}
        hint={policy != null ? `At least ${policy.minLength} characters${policy.requireUppercase ? ', an uppercase letter' : ''}${policy.requireNumber ? ', a number' : ''}${policy.requireSpecial ? ', a symbol' : ''}.` : null}
        trailing={
          <IconButton
            icon={showPassword ? 'eye-off' : 'eye'}
            label={showPassword ? 'Hide password' : 'Show password'}
            color={tokens.textSecondary}
            onPress={() => setShowPassword(v => !v)}
            disabled={s.submitting}
          />
        }
      />
      <ToggleRow label="I accept the Terms of Service and Privacy Policy" value={terms} onChange={setTerms} />
      {errors.terms != null && <Notice tone="danger" text={errors.terms} />}
      <View style={styles.row}>
        {s.policy.termsUrl != null && /^https:\/\//.test(s.policy.termsUrl) && <Button label="Read terms" size="sm" variant="ghost" onPress={() => void Linking.openURL(s.policy?.termsUrl ?? '')} />}
        {s.policy.privacyUrl != null && /^https:\/\//.test(s.policy.privacyUrl) && <Button label="Read privacy policy" size="sm" variant="ghost" onPress={() => void Linking.openURL(s.policy?.privacyUrl ?? '')} />}
      </View>
      <Button label="Send code" size="lg" fullWidth loading={s.submitting} disabled={s.submitting} onPress={submit} />
    </View>
  );
}

function PhoneStep({s}: {s: AccountFlowState}): React.JSX.Element {
  const [phone, setPhone] = useState<PhoneInputValue>(() => createEmptyPhoneValue());
  return (
    <View style={styles.stack}>
      <Text variant="bodyMd" color="secondary">
        Confirm your mobile number. We send a code on WhatsApp.
      </Text>
      <PhoneInput label="WhatsApp number" value={phone} onChangeValue={setPhone} disabled={s.submitting} />
      <Button label="Send code" size="lg" fullWidth loading={s.submitting} disabled={s.submitting || phone.e164 == null} onPress={() => phone.e164 != null && void flow.submitRegistrationPhone(phone.e164)} />
    </View>
  );
}

function NameStep({s}: {s: AccountFlowState}): React.JSX.Element {
  const [name, setName] = useState(s.displayName ?? '');
  return (
    <View style={styles.stack}>
      <Field label="Full name" value={name} onChangeText={setName} autoComplete="name" />
      <Button label="Create account" size="lg" fullWidth loading={s.submitting} disabled={s.submitting || name.trim().length < 2} onPress={() => void flow.submitRegistrationName(name)} />
    </View>
  );
}

// ------------------------------------------------------------ codes (shared)

function CodeStep({s}: {s: AccountFlowState}): React.JSX.Element {
  const [code, setCode] = useState('');
  const [name, setName] = useState(s.displayName ?? s.activation?.fullName ?? '');
  const now = useNow(true);
  useEffect(() => {
    flow.setCodeScreenActive(true);
    return () => flow.setCodeScreenActive(false);
  }, []);
  useEffect(() => setCode(''), [s.issued?.expiresAt]);

  const clock = s.issued != null ? challengeClock(s.issued, s.challengeStatus as ChallengeStatus | null, now) : null;
  const submit = (): void => {
    if (code.length !== 6) {
      return;
    }
    switch (s.step) {
      case 'register-code':
        void flow.submitRegistrationCode(code);
        break;
      case 'register-phone-code':
        void flow.submitRegistrationPhoneCode(code);
        break;
      case 'recover-code':
        void flow.submitRecoveryCode(code);
        break;
      case 'activate-code':
        void flow.submitActivationCode(code, name);
        break;
      default:
        break;
    }
  };
  const via = s.codeChannel === 'email' ? 'by email' : 'on WhatsApp';
  return (
    <View style={styles.stack}>
      <Text variant="bodyMd" color="secondary">
        Enter the 6-digit code we sent {via}
        {s.maskedDestination != null ? ` to ${s.maskedDestination}` : ''}.
      </Text>
      <OtpInput value={code} onChangeValue={setCode} disabled={s.submitting || clock?.dead === true} error={s.error != null} autoFocus />
      {s.step === 'activate-code' && <Field label="Your name" value={name} onChangeText={setName} autoComplete="name" />}
      {clock != null && (
        <Text variant="monoSm" color={clock.dead ? 'danger' : 'secondary'} accessibilityLiveRegion="polite">
          {clock.expired
            ? 'This code expired. Request a new one.'
            : clock.dead
              ? 'This code can no longer be used. Request a new one.'
              : clock.deliveryFailed
                ? 'The code could not be delivered. Request a new one.'
                : clock.attemptsRemaining != null
                  ? `${clock.attemptsRemaining} attempt${clock.attemptsRemaining === 1 ? '' : 's'} left.`
                  : ' '}
        </Text>
      )}
      <Button label="Verify" size="lg" fullWidth loading={s.submitting} disabled={s.submitting || code.length !== 6 || clock?.dead === true} onPress={submit} />
      <Button
        label={clock != null && clock.resendIn > 0 ? `Resend code in ${clock.resendIn}s` : 'Resend code'}
        variant="ghost"
        disabled={s.submitting || (clock != null && clock.resendIn > 0)}
        onPress={() => void flow.resendCode()}
      />
    </View>
  );
}

// ------------------------------------------------------------ recovery

function RecoverIdentifier({s}: {s: AccountFlowState}): React.JSX.Element {
  const emailOk = s.policy?.emailOtp !== false;
  const phoneOk = s.policy?.whatsappOtp !== false;
  const [mode, setMode] = useState<'phone' | 'email'>(phoneOk ? 'phone' : 'email');
  const [phone, setPhone] = useState<PhoneInputValue>(() => createEmptyPhoneValue());
  const [email, setEmail] = useState('');
  const identifier = mode === 'phone' ? phone.e164 : isEmail(email) ? email.trim() : null;
  return (
    <View style={styles.stack}>
      <Text variant="bodyMd" color="secondary">
        We send a code to a contact on your account. If an account uses it, the code lets you choose a new password.
      </Text>
      {phoneOk && emailOk && (
        <Chips label="Send the code to" options={[{value: 'phone', label: 'Mobile'}, {value: 'email', label: 'Email'}]} value={mode} onChange={setMode} />
      )}
      {mode === 'phone' ? (
        <PhoneInput label="Mobile number" value={phone} onChangeValue={setPhone} disabled={s.submitting} />
      ) : (
        <Field label="Email" value={email} onChangeText={setEmail} keyboardType="email-address" autoCapitalize="none" autoComplete="email" />
      )}
      <Button label="Send code" size="lg" fullWidth loading={s.submitting} disabled={s.submitting || identifier == null} onPress={() => identifier != null && void flow.submitRecoveryIdentifier(identifier)} />
    </View>
  );
}

function NewPassword({s}: {s: AccountFlowState}): React.JSX.Element {
  const tokens = useTheme();
  const [pw, setPw] = useState('');
  const [confirm, setConfirm] = useState('');
  const [showPw, setShowPw] = useState(false);
  const [extra, setExtra] = useState('');
  const [useRecovery, setUseRecovery] = useState(false);
  const mismatch = confirm !== '' && pw !== confirm;

  useEffect(() => {
    return () => {
      setPw('');
      setConfirm('');
    };
  }, []);

  return (
    <View style={styles.stack}>
      <Field
        label="New password"
        value={pw}
        onChangeText={setPw}
        secureTextEntry={!showPw}
        autoComplete="new-password"
        textContentType="newPassword"
        trailing={
          <IconButton
            icon={showPw ? 'eye-off' : 'eye'}
            label={showPw ? 'Hide password' : 'Show password'}
            color={tokens.textSecondary}
            onPress={() => setShowPw(v => !v)}
            disabled={s.submitting}
          />
        }
      />
      <Field
        label="Confirm new password"
        value={confirm}
        onChangeText={setConfirm}
        secureTextEntry={!showPw}
        error={mismatch ? 'The passwords don’t match.' : null}
      />
      {s.resetExtra === 'MFA' && (
        <>
          <ToggleRow label="Use a recovery code instead" value={useRecovery} onChange={v => {setUseRecovery(v); setExtra('');}} />
          <Field label={useRecovery ? 'Recovery code' : 'Authenticator code'} value={extra} onChangeText={setExtra} autoCapitalize={useRecovery ? 'characters' : 'none'} keyboardType={useRecovery ? 'default' : 'number-pad'} />
        </>
      )}
      {s.resetExtra === 'SECOND_CHANNEL' && (
        <Field label={`Code sent to ${s.maskedDestination ?? 'your other contact'}`} value={extra} onChangeText={setExtra} keyboardType="number-pad" hint="Your account has extra access, so a second code is required." />
      )}
      <Button
        label="Change password"
        size="lg"
        fullWidth
        loading={s.submitting}
        disabled={s.submitting || pw === '' || pw !== confirm || (s.resetExtra != null && s.resetExtra !== 'NONE' && extra.trim() === '')}
        onPress={() =>
          void flow.submitNewPassword(pw, s.resetExtra === 'MFA' ? (useRecovery ? {recoveryCode: extra.trim()} : {mfaCode: extra.trim()}) : s.resetExtra === 'SECOND_CHANNEL' ? {secondOtp: extra.trim()} : {})
        }
      />
    </View>
  );
}

// ------------------------------------------------------------ activation and invitation preview

function ActivationPreviewStep({s}: {s: AccountFlowState}): React.JSX.Element | null {
  const a = s.activation;
  if (a == null) {
    return null;
  }
  const usable = a.channels.filter(c => c.available);
  return (
    <View style={styles.stack}>
      <Text variant="bodyMd">
        {a.inviter ?? 'Your administrator'} set up an account for {a.fullName ?? 'you'} in {a.workspace?.brandName ?? a.workspace?.name ?? 'a workspace'} as {a.role}.
      </Text>
      {a.personalMessage != null && (
        <Text variant="bodySm" color="secondary">
          “{a.personalMessage}”
        </Text>
      )}
      <Text variant="caption" color="secondary">
        Link valid until {new Date(a.expiresAt).toLocaleString()}.
      </Text>
      {usable.length === 0 ? (
        <Text variant="bodySm" color="warning">
          Codes can’t be sent to the contacts on this account right now. Try again later.
        </Text>
      ) : (
        usable.map(c => (
          <Button
            key={c.channel}
            label={`Send code ${c.channel === 'EMAIL' ? 'by email' : 'on WhatsApp'} to ${c.masked}`}
            size="lg"
            fullWidth
            variant={c.channel === 'WHATSAPP' ? 'primary' : 'secondary'}
            loading={s.submitting}
            disabled={s.submitting}
            onPress={() => void flow.startActivationCode(c.channel)}
          />
        ))
      )}
      {a.setupPassword && (
        <Text variant="caption" color="secondary">
          After you sign in, set a password from Account → Security.
        </Text>
      )}
    </View>
  );
}

function InvitePreviewStep({s}: {s: AccountFlowState}): React.JSX.Element | null {
  const i = s.invitation;
  if (i == null) {
    return null;
  }
  const open = i.status === 'PENDING' || i.status === 'SENT' || i.status === 'DELIVERED';
  return (
    <View style={styles.stack}>
      <Text variant="bodyMd">
        {i.inviter?.displayName ?? 'Someone'} invited {i.fullName ?? 'you'} to {i.workspace?.name ?? i.organization?.name ?? 'a workspace'}
        {i.role != null ? ` as ${i.role.name}` : ''}.
      </Text>
      {(i.departments ?? []).length > 0 && (
        <Text variant="bodySm" color="secondary">
          Departments: {(i.departments ?? []).map(d => d.name).join(', ')}
        </Text>
      )}
      {(i.projects ?? []).length > 0 && (
        <Text variant="bodySm" color="secondary">
          Projects: {(i.projects ?? []).map(p => p.name).join(', ')}
        </Text>
      )}
      <Text variant="caption" color={open ? 'secondary' : 'warning'}>
        {open ? `Sent to ${i.maskedPhone ?? 'your contact'} · valid until ${new Date(i.expiresAt).toLocaleDateString()}` : 'This invitation is no longer open.'}
      </Text>
      {open && (
        <Text variant="bodySm" color="secondary">
          Sign in or create an account with the invited contact. The invitation then appears under Account → Received invitations, where you can accept it.
        </Text>
      )}
      {open && <Button label="Create account" size="lg" fullWidth onPress={() => void flow.beginRegistration()} />}
    </View>
  );
}

const styles = StyleSheet.create({
  flex: {flex: 1},
  container: {
    flexGrow: 1,
    gap: spacing.base,
    width: '100%',
    maxWidth: 440,
    alignSelf: 'center',
  },
  stack: {gap: spacing.md},
  row: {flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs},
  back: {marginTop: spacing.sm, alignSelf: 'center'},
});
