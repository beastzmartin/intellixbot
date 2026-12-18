/** Personal preferences (never workspace settings): time format and notifications. */

import type {NativeStackScreenProps} from '@react-navigation/native-stack';
import React, {useEffect, useState} from 'react';
import {Switch} from 'react-native';

import {ScreenState} from '../../../design/components/ScreenState';
import {setThemePreference, useTheme, useThemePreference, type ThemePreference} from '../../../design/theme';
import {displayPrefsStore} from '../../../i18n';
import type {AccountStackParamList} from '../../../navigation/types';
import {biometricLock} from '../../../security/BiometricLock';
import {sessionManager} from '../../../session';
import {useOptionalScope, workspaceContext} from '../../workspaces';
import {useAction, useResource} from '../hooks';
import {loadProfile, updateProfile} from '../security';
import {Group, Message, Page, Row, Skeleton, Status} from '../ui';

const APPEARANCE_OPTIONS: ReadonlyArray<{value: ThemePreference; label: string; detail: string}> = [
  {value: 'light', label: 'Light (White)', detail: 'Crisp white Graphite 2.0 surface'},
  {value: 'dark', label: 'Dark', detail: 'Low-glare dark Graphite surface'},
  {value: 'system', label: 'Match device', detail: 'Follow your OS appearance setting'},
];

type Props = NativeStackScreenProps<AccountStackParamList, 'Preferences'>;

export function PreferencesScreen({navigation}: Props): React.JSX.Element {
  const scope = useOptionalScope();
  const profile = useResource(loadProfile);
  const action = useAction();
  const appearance = useThemePreference();
  const theme = useTheme();
  const [appLockEnabled, setAppLockEnabled] = useState(biometricLock.isEnabled);
  const [appLockBusy, setAppLockBusy] = useState(false);

  useEffect(() => {
    void biometricLock.hydrate().then(setAppLockEnabled);
  }, []);

  if (profile.data == null) {
    return profile.error != null ? <ScreenState kind={profile.error.kind} message={profile.error.message} onRetry={() => void profile.reload()} /> : <Skeleton rows={3} />;
  }
  const format = profile.data.timeFormat ?? '12H';

  const toggleAppLock = async (next: boolean): Promise<void> => {
    if (appLockBusy) {
      return;
    }
    setAppLockBusy(true);
    const result = await sessionManager.setBiometricLockEnabled(next);
    setAppLockBusy(false);
    if (!result.ok) {
      action.setNotice({tone: 'danger', text: result.message});
      return;
    }
    setAppLockEnabled(next);
    action.setNotice({
      tone: 'success',
      text: next ? 'App lock enabled for this device.' : 'App lock turned off.',
    });
  };

  const chooseAppearance = (next: ThemePreference): void => {
    if (next === appearance) {
      return;
    }
    setThemePreference(next);
    action.setNotice({tone: 'success', text: 'Appearance updated.'});
  };

  const choose = (timeFormat: '12H' | '24H'): void => {
    if (timeFormat === format) {
      return;
    }
    void action.run('Save time format', 'Your preferences', () => updateProfile({timeFormat}), async next => {
      displayPrefsStore.update({timeFormat: next.timeFormat ?? timeFormat, locale: next.locale});
      await Promise.all([profile.reload(), workspaceContext.revalidate()]);
      action.setNotice({tone: 'success', text: 'Saved.'});
    });
  };

  return (
    <Page>
      <Group title="Appearance">
        {APPEARANCE_OPTIONS.map(option => (
          <Row
            key={option.value}
            label={option.label}
            detail={option.detail}
            trailing={appearance === option.value ? <Status tone="neutral" label="Selected" /> : null}
            accessibilityLabel={`${option.label}${appearance === option.value ? ', selected' : ''}`}
            onPress={() => chooseAppearance(option.value)}
          />
        ))}
      </Group>
      <Group title="Time format">
        {(['12H', '24H'] as const).map(value => (
          <Row
            key={value}
            label={value === '12H' ? '12-hour' : '24-hour'}
            trailing={format === value ? <Status tone="neutral" label="Selected" /> : null}
            disabled={action.busy != null}
            accessibilityLabel={`${value === '12H' ? '12-hour' : '24-hour'}${format === value ? ', selected' : ''}`}
            onPress={() => choose(value)}
          />
        ))}
      </Group>
      <Message tone={action.notice?.tone ?? 'neutral'} text={action.notice?.text ?? null} />
      <Group title="Security">
        <Row
          icon="shield"
          label="App lock"
          detail="Require Face ID, fingerprint, or device passcode after inactivity"
          trailing={
            <Switch
              value={appLockEnabled}
              disabled={appLockBusy}
              onValueChange={val => void toggleAppLock(val)}
              trackColor={{false: theme.borderStrong, true: theme.brandPrimary}}
              thumbColor={theme.textInverse}
              accessibilityLabel="App lock with biometrics or device passcode"
            />
          }
        />
      </Group>
      {scope != null && (
        <Group title="Notifications">
          <Row icon="bell" label="Notification settings" detail="What reaches you, quiet hours and push" chevron onPress={() => navigation.navigate('NotificationSettings')} />
        </Group>
      )}
    </Page>
  );
}
