/**
 * Account Security — always the signed-in account (no member id anywhere), so
 * opening it after viewing someone in People still shows your own account.
 */

import type {NativeStackScreenProps} from '@react-navigation/native-stack';
import React, {useCallback, useEffect, useRef, useState} from 'react';
import {Alert, RefreshControl, ScrollView, StyleSheet, Switch, View} from 'react-native';

import type {ApiError} from '../../../api/client';
import {isStepUpRequired} from '../../../api/problem-details';
import type {AccountSecurity, SessionRow} from '../../../api/responses';
import {Button} from '../../../design/components/Button';
import {ListRow, SectionHeader} from '../../../design/components/ListRow';
import {ScreenState} from '../../../design/components/ScreenState';
import {Text} from '../../../design/components/Text';
import {spacing, useTheme} from '../../../design/theme';
import type {AccountStackParamList} from '../../../navigation/types';
import {sessionEntryPoints} from '../../../session';
import {stepUpBroker} from '../../auth/stepUp';
import {loadAccountSecurity, loadSessions, revokeOtherSessions, revokeSession} from '../api';
import {LOGIN_METHODS, logoutEverywhere, removeIdentifier, securityError, setLoginMethod, unlinkGoogle, type LoginMethod} from '../security';

import {IdentifierSheet} from './IdentifierSheet';

type Props = NativeStackScreenProps<AccountStackParamList, 'AccountSecurity'>;

const METHOD_LABEL: Record<string, string> = {
  PASSWORD: 'Password',
  WHATSAPP_OTP: 'WhatsApp code',
  EMAIL_OTP: 'Email code',
  GOOGLE: 'Google',
};

function deviceLabel(s: SessionRow): string {
  return [s.deviceName, s.os, s.browser].filter(v => v != null && v !== '' && v !== 'Unknown').join(' · ') || s.clientPlatform || 'Device';
}

function failure(error: ApiError): string {
  return error.isNetworkError ? 'You are offline. Nothing was changed.' : error.problem.detail ?? error.problem.title;
}

export function AccountSecurityScreen({navigation}: Props): React.JSX.Element {
  const tokens = useTheme();
  const [overview, setOverview] = useState<AccountSecurity | null>(null);
  const [sessions, setSessions] = useState<SessionRow[] | null>(null);
  const [error, setError] = useState<{kind: 'offline' | 'error'; message: string | null} | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const busy = useRef(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const mounted = useRef(true);
  useEffect(() => () => void (mounted.current = false), []);

  const load = useCallback(async () => {
    const [o, s] = await Promise.all([loadAccountSecurity(), loadSessions()]);
    if (!mounted.current) {return;}
    if (!o.ok || !s.ok) {
      const bad = (!o.ok ? o : !s.ok ? s : null) as ApiError;
      setError({kind: bad.isNetworkError ? 'offline' : 'error', message: bad.isNetworkError ? null : bad.problem.detail ?? null});
      return;
    }
    setError(null);
    setOverview(o.data);
    setSessions(s.data);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const refresh = async (): Promise<void> => {
    setRefreshing(true);
    await load();
    if (mounted.current) {setRefreshing(false);}
  };

  /** One user action → at most one accepted change. Step-up never resubmits on its own. */
  const revoke = async (target: SessionRow): Promise<void> => {
    if (busy.current) {return;}
    busy.current = true;
    setBusyId(target.id);
    const r = await revokeSession(target.id);
    busy.current = false;
    if (!mounted.current) {return;}
    setBusyId(null);
    if (!r.ok && isStepUpRequired(r.problem)) {
      const outcome = await stepUpBroker.request({action: 'Sign out a device', target: deviceLabel(target)});
      if (outcome === 'verified') {
        // Re-check the target before asking again: it may have signed out meanwhile.
        const fresh = await loadSessions();
        if (!mounted.current) {return;}
        if (fresh.ok) {setSessions(fresh.data);}
        const still = fresh.ok ? fresh.data.find(s => s.id === target.id && !s.isCurrent) : undefined;
        if (still != null) {confirmRevoke(still);}
      }
      return;
    }
    if (!r.ok && !r.isNetworkError && r.status !== 404) {
      Alert.alert('Couldn’t sign out that device', failure(r));
    } else if (!r.ok && r.isNetworkError) {
      Alert.alert('Not confirmed', 'The connection dropped. The list below shows the current state.');
    }
    await load();
  };

  const confirmRevoke = (target: SessionRow): void => {
    Alert.alert('Sign out this device?', `${deviceLabel(target)} will need to sign in again.`, [
      {text: 'Cancel', style: 'cancel'},
      {text: 'Sign out device', style: 'destructive', onPress: () => void revoke(target)},
    ]);
  };

  const confirmRevokeOthers = (): void => {
    const others = (sessions ?? []).filter(s => !s.isCurrent).length;
    Alert.alert('Sign out other devices?', `${others} other ${others === 1 ? 'device' : 'devices'} will need to sign in again. This device stays signed in.`, [
      {text: 'Cancel', style: 'cancel'},
      {
        text: 'Sign out others',
        style: 'destructive',
        onPress: async () => {
          if (busy.current) {return;}
          busy.current = true;
          setBusyId('others');
          const r = await revokeOtherSessions();
          busy.current = false;
          if (!mounted.current) {return;}
          setBusyId(null);
          if (!r.ok) {Alert.alert('Not confirmed', failure(r));}
          await load();
        },
      },
    ]);
  };

  const [identifierSheet, setIdentifierSheet] = useState<'EMAIL' | 'PHONE' | null>(null);

  /** Recent-auth writes: on REAUTH_REQUIRED run step-up, then ask the person to press again (no silent replay). */
  const sensitive = async (action: string, target: string, work: () => ReturnType<typeof unlinkGoogle>): Promise<void> => {
    if (busy.current) {return;}
    busy.current = true;
    setBusyId(action);
    const r = await work();
    busy.current = false;
    if (!mounted.current) {return;}
    setBusyId(null);
    if (!r.ok && isStepUpRequired(r.problem)) {
      const outcome = await stepUpBroker.request({action, target});
      if (outcome === 'verified') {Alert.alert('Identity confirmed', `Press “${action}” again to continue.`);}
      return;
    }
    if (!r.ok) {
      Alert.alert('Not changed', r.isNetworkError ? 'You are offline. Nothing was changed.' : securityError(r.problem.code, r.problem.detail ?? undefined));
    }
    await load();
  };

  const confirmRemove = (type: 'email' | 'phone'): void => {
    const what = type === 'email' ? 'email address' : 'mobile number';
    Alert.alert(`Remove your ${what}?`, `You won’t be able to sign in with it. The server keeps at least one way to sign in.`, [
      {text: 'Cancel', style: 'cancel'},
      {text: 'Remove', style: 'destructive', onPress: () => void sensitive(type === 'email' ? 'Remove email' : 'Remove mobile number', `Your ${what}`, () => removeIdentifier(type))},
    ]);
  };

  const toggleMethod = (method: LoginMethod, enabled: boolean): void => {
    void sensitive(enabled ? `Turn on ${METHOD_LABEL[method] ?? method}` : `Turn off ${METHOD_LABEL[method] ?? method}`, 'Your sign-in methods', () => setLoginMethod(method, enabled));
  };

  const confirmUnlinkGoogle = (): void => {
    Alert.alert('Disconnect Google?', 'You won’t be able to sign in with Google until you connect it again.', [
      {text: 'Cancel', style: 'cancel'},
      {text: 'Disconnect', style: 'destructive', onPress: () => void sensitive('Disconnect Google', 'Your Google sign-in', unlinkGoogle)},
    ]);
  };

  const confirmSignOutEverywhere = (): void => {
    Alert.alert('Sign out of all devices?', 'Every device, including this one, will need to sign in again.', [
      {text: 'Cancel', style: 'cancel'},
      {
        text: 'Sign out everywhere',
        style: 'destructive',
        onPress: async () => {
          if (busy.current) {return;}
          busy.current = true;
          setBusyId('all');
          const r = await logoutEverywhere();
          busy.current = false;
          if (!r.ok && r.isNetworkError) {
            if (mounted.current) {setBusyId(null);}
            Alert.alert('Not confirmed', 'You are offline. No device was signed out.');
            return;
          }
          // The server already ended this session; clear local data the same way as sign-out.
          await sessionEntryPoints.endSession({revokeServer: false});
        },
      },
    ]);
  };

  if (error != null && overview == null) {
    return <ScreenState kind={error.kind} message={error.message} onRetry={() => void load()} />;
  }
  if (overview == null || sessions == null) {
    return <ScreenState kind="loading" />;
  }

  const current = sessions.find(s => s.isCurrent);
  const others = sessions.filter(s => !s.isCurrent);

  return (
    <ScrollView
      style={{backgroundColor: tokens.canvas}}
      contentContainerStyle={styles.content}
      contentInsetAdjustmentBehavior="automatic"
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void refresh()} />}
    >
      <SectionHeader title="Profile" />
      <ListRow title="Name, time zone and language" showChevron onPress={() => navigation.navigate('Profile')} />

      <SectionHeader title="Sign-in identities" />
      <ListRow
        title="Mobile"
        subtitle={overview.identities.phone.value ?? 'Not added'}
        meta={overview.identities.phone.verified ? 'Verified' : 'Not verified'}
        trailing={
          <View style={styles.inline}>
            <Button label={overview.identities.phone.value != null ? 'Change' : 'Add'} size="sm" variant="ghost" disabled={busyId != null} onPress={() => setIdentifierSheet('PHONE')} />
            {overview.identities.phone.value != null && overview.identities.phone.required !== true && (
              <Button label="Remove" size="sm" variant="ghost" disabled={busyId != null} accessibilityLabel="Remove mobile number" onPress={() => confirmRemove('phone')} />
            )}
          </View>
        }
      />
      <ListRow
        title="Email"
        subtitle={overview.identities.email.value ?? 'Not added'}
        meta={overview.identities.email.verified ? 'Verified' : 'Not verified'}
        trailing={
          <View style={styles.inline}>
            <Button label={overview.identities.email.value != null ? 'Change' : 'Add'} size="sm" variant="ghost" disabled={busyId != null} onPress={() => setIdentifierSheet('EMAIL')} />
            {overview.identities.email.value != null && (
              <Button label="Remove" size="sm" variant="ghost" disabled={busyId != null} accessibilityLabel="Remove email" onPress={() => confirmRemove('email')} />
            )}
          </View>
        }
      />

      <SectionHeader title="Sign-in methods" />
      {overview.methods
        .filter(m => m.availableOnServer)
        .map(m => (
          <ListRow
            key={m.method}
            title={METHOD_LABEL[m.method] ?? m.method}
            meta={m.configured ? null : 'Not set up'}
            trailing={
              m.configured && (LOGIN_METHODS as ReadonlyArray<string>).includes(m.method) ? (
                <Switch value={m.enabled !== false} disabled={busyId != null} accessibilityLabel={`${METHOD_LABEL[m.method] ?? m.method} sign-in`} onValueChange={v => toggleMethod(m.method as LoginMethod, v)} />
              ) : undefined
            }
          />
        ))}
      <ListRow
        title={overview.password.set ? 'Change password' : 'Set a password'}
        subtitle={overview.password.changedAt != null ? `Changed ${new Date(overview.password.changedAt).toLocaleDateString()}` : null}
        showChevron
        onPress={() => navigation.navigate('ChangePassword')}
      />
      {overview.google.connected && (
        <ListRow
          title="Google"
          subtitle={overview.google.email ?? 'Connected'}
          trailing={<Button label="Disconnect" size="sm" variant="ghost" disabled={busyId != null} onPress={confirmUnlinkGoogle} />}
        />
      )}
      <ListRow
        title="Two-factor authentication"
        meta={overview.mfa.enabled ? 'On' : 'Off'}
        subtitle={overview.mfa.enabled ? `${overview.mfa.recoveryCodesRemaining} recovery codes left` : 'Authenticator app'}
        showChevron
        onPress={() => navigation.navigate('TwoFactor')}
      />
      <ListRow title="Security history" showChevron onPress={() => navigation.navigate('SecurityEvents')} />

      <SectionHeader title="This device" />
      {current != null ? (
        <ListRow title={deviceLabel(current)} subtitle={`Active ${new Date(current.lastActivityAt).toLocaleString()}`} meta="Current" />
      ) : (
        <Text variant="bodySm" color="secondary" style={styles.pad}>
          This device’s session isn’t in the list.
        </Text>
      )}

      <SectionHeader title="Other devices" meta={String(others.length)} />
      {others.length === 0 ? (
        <Text variant="bodySm" color="secondary" style={styles.pad}>
          No other devices are signed in.
        </Text>
      ) : (
        others.map(s => (
          <ListRow
            key={s.id}
            title={deviceLabel(s)}
            subtitle={`Active ${new Date(s.lastActivityAt).toLocaleString()}${s.ipAddress ? ` · ${s.ipAddress}` : ''}`}
            trailing={<Button label="Sign out" size="sm" variant="ghost" loading={busyId === s.id} disabled={busyId != null} accessibilityLabel={`Sign out ${deviceLabel(s)}`} onPress={() => confirmRevoke(s)} />}
          />
        ))
      )}
      <View style={styles.pad}>
        {others.length > 0 && (
          <Button label="Sign out other devices" variant="secondary" loading={busyId === 'others'} disabled={busyId != null} onPress={confirmRevokeOthers} />
        )}
        <Button label="Sign out of this device" variant="destructive" onPress={() => void sessionEntryPoints.endSession({revokeServer: true})} style={styles.gap} />
        <Button label="Sign out of all devices" variant="ghost" loading={busyId === 'all'} disabled={busyId != null} onPress={confirmSignOutEverywhere} style={styles.gap} />
      </View>
      {identifierSheet != null && (
        <IdentifierSheet type={identifierSheet} visible onClose={() => setIdentifierSheet(null)} onChanged={() => void load()} />
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: {paddingBottom: spacing['3xl']},
  pad: {paddingHorizontal: spacing.base, paddingTop: spacing.sm},
  gap: {marginTop: spacing.md},
  inline: {flexDirection: 'row', alignItems: 'center'},
});
