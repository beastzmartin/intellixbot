/**
 * Set or change the password — PUT /account/password (recent authentication).
 * Requirements come from the server policy. After step-up the person submits
 * again (no silent replay); a lost response is reconciled against
 * password.changedAt before another submission is offered.
 */

import type {NativeStackScreenProps} from '@react-navigation/native-stack';
import React, {useRef, useState} from 'react';

import {isStepUpRequired} from '../../../api/problem-details';
import {Button} from '../../../design/components/Button';
import {ScreenState} from '../../../design/components/ScreenState';
import type {AccountStackParamList} from '../../../navigation/types';
import {stepUpBroker} from '../../auth/stepUp';
import {changePassword, loadAccountSecurity} from '../api';
import {useResource} from '../hooks';
import {passwordRequirements} from '../logic';
import {Group, Message, Page, PasswordField, Row, Skeleton, Status} from '../ui';

type Props = NativeStackScreenProps<AccountStackParamList, 'ChangePassword'>;

export function ChangePasswordScreen({navigation}: Props): React.JSX.Element {
  const security = useResource(() => loadAccountSecurity());
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [status, setStatus] = useState<{tone: 'danger' | 'neutral' | 'success'; text: string} | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const pending = useRef(false);

  if (security.data == null) {
    return security.error != null ? <ScreenState kind={security.error.kind} message={security.error.message} onRetry={() => void security.reload()} /> : <Skeleton rows={3} />;
  }
  const hasPassword = security.data.password.set;
  const before = security.data.password.changedAt ?? null;
  const policy = security.data.providers?.passwordPolicy;
  const requirements = policy != null ? passwordRequirements(policy, next) : [];
  const mismatch = confirm.length > 0 && next !== confirm;
  const valid = next.length > 0 && next === confirm && requirements.every(r => r.met) && (!hasPassword || current.length > 0);

  const finish = (text: string): void => {
    setCurrent('');
    setNext('');
    setConfirm('');
    setDone(true);
    setStatus({tone: 'success', text});
  };

  const submit = async (): Promise<void> => {
    if (pending.current || !valid) {
      return;
    }
    pending.current = true;
    setBusy(true);
    setStatus(null);
    try {
      const r = await changePassword({currentPassword: hasPassword ? current : undefined, newPassword: next});
      if (r.ok) {
        finish(hasPassword ? 'Password changed. Your other devices were signed out.' : 'Password set.');
        return;
      }
      if (isStepUpRequired(r.problem)) {
        if ((await stepUpBroker.request({action: 'Change password', target: 'Your account password'})) === 'verified') {
          setStatus({tone: 'neutral', text: `Identity confirmed. Tap ${hasPassword ? 'Change password' : 'Set password'} to finish.`});
        }
        return;
      }
      if (r.isNetworkError) {
        const fresh = await security.reload();
        if (fresh != null && fresh.password.changedAt != null && fresh.password.changedAt !== before) {
          finish('Password saved.');
          return;
        }
        setStatus({tone: 'danger', text: fresh == null ? 'You are offline. We couldn’t confirm whether the password changed.' : 'The password was not changed. You can try again.'});
        return;
      }
      const issues = r.problem.fieldIssues?.map(i => i.message).filter(Boolean).join(' ');
      setStatus({tone: 'danger', text: issues || r.problem.detail || 'The password was not changed.'});
    } finally {
      pending.current = false;
      setBusy(false);
    }
  };

  if (done) {
    return (
      <Page>
        <Message tone="success" text={status?.text ?? null} />
        <Button label="Done" size="lg" onPress={() => navigation.goBack()} />
      </Page>
    );
  }

  return (
    <Page>
      {hasPassword && <PasswordField label="Current password" value={current} onChangeText={setCurrent} />}
      <PasswordField label="New password" value={next} onChangeText={setNext} isNew />
      <PasswordField label="Confirm new password" value={confirm} onChangeText={setConfirm} isNew error={mismatch ? 'Passwords don’t match.' : null} />
      {requirements.length > 0 && (
        <Group title="Requirements" footer="Common passwords and ones based on your name or contacts are refused.">
          {requirements.map(r => (
            <Row key={r.label} label={r.label} trailing={<Status tone={r.met ? 'success' : 'neutral'} label={r.met ? 'Met' : 'Needed'} />} />
          ))}
        </Group>
      )}
      <Message tone={status?.tone ?? 'neutral'} text={status?.text ?? null} />
      <Button label={hasPassword ? 'Change password' : 'Set password'} size="lg" loading={busy} disabled={!valid || busy} onPress={() => void submit()} />
    </Page>
  );
}
