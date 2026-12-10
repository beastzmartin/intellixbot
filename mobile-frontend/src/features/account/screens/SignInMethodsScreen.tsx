/**
 * Sign-in methods. Only methods the server can perform or the account already
 * holds are listed; on/off uses PATCH /account/login-methods (recent auth), and
 * the server refuses to turn off the last usable method.
 */

import type {NativeStackScreenProps} from '@react-navigation/native-stack';
import React, {useState} from 'react';
import {Switch} from 'react-native';

import {ConfirmActionSheet} from '../../../design/components/ActionMenuSheet';
import {ScreenState} from '../../../design/components/ScreenState';
import {useTheme} from '../../../design/theme';
import type {AccountStackParamList} from '../../../navigation/types';
import {loadAccountSecurity} from '../api';
import {useAction, useResource} from '../hooks';
import type {AccountIconName} from '../icons';
import {METHOD_LABEL} from '../logic';
import {LOGIN_METHODS, removePassword, setLoginMethod, unlinkGoogle, type LoginMethod} from '../security';
import {Group, Message, Page, Row, Skeleton} from '../ui';

type Props = NativeStackScreenProps<AccountStackParamList, 'SignInMethods'>;

const ABOUT: Record<string, {icon: AccountIconName; on: string; setup: string}> = {
  PASSWORD: {icon: 'key', on: 'Sign in with your email or mobile number and password.', setup: 'Set a password and verify an email or mobile number.'},
  WHATSAPP_OTP: {icon: 'phone', on: 'A one-time code is sent to your verified number on WhatsApp.', setup: 'Add and verify a mobile number.'},
  EMAIL_OTP: {icon: 'mail', on: 'A one-time code is sent to your verified email.', setup: 'Add and verify an email address.'},
  GOOGLE: {icon: 'google', on: 'Sign in with your connected Google account.', setup: 'Connect a Google account.'},
};

export function SignInMethodsScreen({navigation}: Props): React.JSX.Element {
  const tokens = useTheme();
  const security = useResource(() => loadAccountSecurity());
  const action = useAction();
  const [confirmState, setConfirmState] = useState<{
    title: string;
    message: string;
    button: string;
    run: () => void;
  } | null>(null);

  if (security.data == null) {
    return security.error != null ? <ScreenState kind={security.error.kind} message={security.error.message} onRetry={() => void security.reload()} /> : <Skeleton rows={4} />;
  }
  const {methods, password, google} = security.data;
  const after = async (): Promise<void> => void (await security.reload());

  const confirm = (title: string, message: string, button: string, run: () => void): void =>
    setConfirmState({title, message, button, run});

  const toggle = (method: LoginMethod, enabled: boolean): void => {
    const name = METHOD_LABEL[method] ?? method;
    void action.run(`Turn ${enabled ? 'on' : 'off'} ${name}`, 'Your sign-in methods', () => setLoginMethod(method, enabled), after);
  };

  return (
    <Page refreshing={security.refreshing} onRefresh={security.refresh}>
      <Group title="Password" footer={password.changedAt != null ? `Last changed ${new Date(password.changedAt).toLocaleDateString()}.` : null}>
        <Row icon="key" label="Password" status={password.set ? {tone: 'success', label: 'Configured'} : {tone: 'neutral', label: 'Not set up'}} />
        <Row label={password.set ? 'Change password' : 'Set a password'} chevron onPress={() => navigation.navigate('ChangePassword')} />
        {password.set ? (
          <Row
            label="Remove password"
            destructive
            disabled={action.busy != null}
            onPress={() => confirm('Remove your password?', 'You’ll sign in with your other methods only.', 'Remove', () => void action.run('Remove password', 'Your account password', removePassword, after))}
          />
        ) : null}
      </Group>

      <Group title="Ways to sign in" footer="Every method opens this same account. At least one must stay available.">
        {methods
          // An unset password is already covered by the Password group above.
          .filter(m => (m.availableOnServer || m.configured) && (m.method !== 'PASSWORD' || m.configured))
          .map(m => {
            const about = ABOUT[m.method];
            const name = METHOD_LABEL[m.method] ?? m.method;
            const switchable = m.configured && (LOGIN_METHODS as ReadonlyArray<string>).includes(m.method);
            return (
              <Row
                key={m.method}
                icon={about?.icon ?? 'key'}
                label={name}
                detail={!m.availableOnServer ? 'Not available on this server right now.' : m.configured ? about?.on : about?.setup}
                status={!m.configured ? {tone: 'neutral', label: 'Not set up'} : m.enabled === false ? {tone: 'neutral', label: 'Off'} : null}
                trailing={switchable ? <Switch trackColor={{true: tokens.brandPrimary, false: tokens.borderDefault}} value={m.enabled !== false} disabled={action.busy != null} accessibilityLabel={`${name} sign-in`} onValueChange={v => toggle(m.method as LoginMethod, v)} /> : null}
              />
            );
          })}
      </Group>

      {google.connected ? (
        <Group title="Connected accounts">
          <Row icon="google" label="Google" detail={google.email ?? 'Connected'} />
          <Row
            label="Disconnect Google"
            destructive
            disabled={action.busy != null}
            onPress={() => confirm('Disconnect Google?', 'You won’t be able to sign in with Google until you connect it again.', 'Disconnect', () => void action.run('Disconnect Google', 'Your Google sign-in', unlinkGoogle, after))}
          />
        </Group>
      ) : null}

      <Message tone={action.notice?.tone ?? 'neutral'} text={action.notice?.text ?? null} />
      <ConfirmActionSheet
        visible={confirmState !== null}
        title={confirmState?.title ?? ''}
        summary={confirmState?.message ?? null}
        confirmLabel={confirmState?.button ?? 'Confirm'}
        destructive
        busy={action.busy != null}
        onClose={() => setConfirmState(null)}
        onConfirm={() => {
          const run = confirmState?.run;
          setConfirmState(null);
          run?.();
        }}
      />
    </Page>
  );
}
