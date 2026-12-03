/**
 * Change password — PUT /account/password (recent authentication required).
 *
 * 403 REAUTH_REQUIRED opens Part 2's step-up for exactly this action and
 * target. After proof the form re-checks the account and asks the person to
 * submit again (replay is not documented as safe). A lost response is
 * reconciled against password.changedAt before another submission is offered.
 */

import type {NativeStackScreenProps} from '@react-navigation/native-stack';
import React, {useEffect, useRef, useState} from 'react';
import {KeyboardAvoidingView, Platform, ScrollView, StyleSheet, TextInput} from 'react-native';

import {isStepUpRequired} from '../../../api/problem-details';
import {Button} from '../../../design/components/Button';
import {ScreenState} from '../../../design/components/ScreenState';
import {Text} from '../../../design/components/Text';
import {hairlineWidth, radius, spacing, useTheme} from '../../../design/theme';
import type {AccountStackParamList} from '../../../navigation/types';
import {stepUpBroker} from '../../auth/stepUp';
import {changePassword, loadAccountSecurity} from '../api';

type Props = NativeStackScreenProps<AccountStackParamList, 'ChangePassword'>;

export function ChangePasswordScreen({navigation}: Props): React.JSX.Element {
  const tokens = useTheme();
  const [hasPassword, setHasPassword] = useState<boolean | null>(null);
  const [changedAt, setChangedAt] = useState<string | null>(null);
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [status, setStatus] = useState<{tone: 'danger' | 'secondary'; text: string} | null>(null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const mounted = useRef(true);
  useEffect(() => () => void (mounted.current = false), []);

  const readAccount = async (): Promise<{set: boolean; changedAt: string | null} | null> => {
    const r = await loadAccountSecurity();
    if (!r.ok) {return null;}
    return {set: r.data.password.set, changedAt: r.data.password.changedAt ?? null};
  };

  useEffect(() => {
    void readAccount().then(a => {
      if (!mounted.current) {return;}
      if (a == null) {
        setStatus({tone: 'danger', text: 'Your account couldn’t be read. Go back and try again.'});
        setHasPassword(false);
        return;
      }
      setHasPassword(a.set);
      setChangedAt(a.changedAt);
    });
  }, []);

  const valid = next.length > 0 && next === confirm && (hasPassword !== true || current.length > 0);

  const submit = async (): Promise<void> => {
    if (busyRef.current || !valid) {return;}
    busyRef.current = true;
    setBusy(true);
    setStatus(null);
    const before = changedAt;
    const r = await changePassword({currentPassword: hasPassword === true ? current : undefined, newPassword: next});
    busyRef.current = false;
    if (!mounted.current) {return;}
    setBusy(false);

    if (r.ok) {
      navigation.goBack();
      return;
    }
    if (isStepUpRequired(r.problem)) {
      const outcome = await stepUpBroker.request({action: 'Change password', target: 'Your account password'});
      if (!mounted.current) {return;}
      if (outcome === 'verified') {
        const a = await readAccount();
        if (!mounted.current) {return;}
        if (a != null) {
          setHasPassword(a.set);
          setChangedAt(a.changedAt);
        }
        setStatus({tone: 'secondary', text: 'Identity confirmed. Tap Change password to finish.'});
      }
      return;
    }
    if (r.isNetworkError) {
      // Outcome unknown: reconcile before offering another submission.
      const a = await readAccount();
      if (!mounted.current) {return;}
      if (a != null && a.changedAt !== before && a.changedAt != null) {
        navigation.goBack();
        return;
      }
      setStatus({
        tone: 'danger',
        text: a == null ? 'You are offline. We couldn’t confirm whether the password changed.' : 'The password was not changed. You can try again.',
      });
      return;
    }
    const issues = r.problem.fieldIssues?.map(i => i.message).filter(Boolean).join(' ');
    setStatus({tone: 'danger', text: issues || r.problem.detail || 'The password was not changed.'});
  };

  if (hasPassword == null) {
    return <ScreenState kind="loading" />;
  }
  const inputStyle = [styles.input, {color: tokens.textPrimary, borderColor: tokens.borderDefault, backgroundColor: tokens.surface}];
  return (
    <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView style={{backgroundColor: tokens.canvas}} contentContainerStyle={styles.page} keyboardShouldPersistTaps="handled">
        {hasPassword && (
          <TextInput value={current} onChangeText={setCurrent} secureTextEntry textContentType="password" autoComplete="current-password" placeholder="Current password" placeholderTextColor={tokens.textMuted} accessibilityLabel="Current password" style={inputStyle} />
        )}
        <TextInput value={next} onChangeText={setNext} secureTextEntry textContentType="newPassword" autoComplete="new-password" placeholder="New password" placeholderTextColor={tokens.textMuted} accessibilityLabel="New password" style={inputStyle} />
        <TextInput value={confirm} onChangeText={setConfirm} secureTextEntry textContentType="newPassword" placeholder="Confirm new password" placeholderTextColor={tokens.textMuted} accessibilityLabel="Confirm new password" style={inputStyle} />
        {next.length > 0 && confirm.length > 0 && next !== confirm && (
          <Text variant="bodySm" color="danger">
            Passwords don’t match.
          </Text>
        )}
        {status != null && (
          <Text variant="bodySm" color={status.tone} accessibilityRole="alert" accessibilityLiveRegion="polite">
            {status.text}
          </Text>
        )}
        <Button label={hasPassword ? 'Change password' : 'Set password'} size="lg" loading={busy} disabled={!valid} onPress={() => void submit()} />
        <Text variant="caption" color="muted">
          The server applies your account’s password policy.
        </Text>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  flex: {flex: 1},
  page: {padding: spacing.base, gap: spacing.md},
  input: {minHeight: 44, borderWidth: hairlineWidth * 2, borderRadius: radius.md, paddingHorizontal: spacing.md, fontSize: 16},
});
