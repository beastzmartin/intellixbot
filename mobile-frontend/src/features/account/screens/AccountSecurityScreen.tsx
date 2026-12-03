/**
 * Account Security — always the signed-in account (no member id anywhere), so
 * opening it after viewing someone in People still shows your own account.
 */

import type {NativeStackScreenProps} from '@react-navigation/native-stack';
import React, {useCallback, useEffect, useRef, useState} from 'react';
import {Alert, RefreshControl, ScrollView, StyleSheet, View} from 'react-native';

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
      <SectionHeader title="Sign-in identities" />
      <ListRow title="Mobile" subtitle={overview.identities.phone.value ?? 'Not added'} meta={overview.identities.phone.verified ? 'Verified' : 'Not verified'} />
      <ListRow title="Email" subtitle={overview.identities.email.value ?? 'Not added'} meta={overview.identities.email.verified ? 'Verified' : 'Not verified'} />

      <SectionHeader title="Sign-in methods" />
      {overview.methods
        .filter(m => m.availableOnServer)
        .map(m => (
          <ListRow key={m.method} title={METHOD_LABEL[m.method] ?? m.method} meta={m.configured ? (m.enabled === false ? 'Off' : 'On') : 'Not set up'} />
        ))}
      <ListRow
        title={overview.password.set ? 'Change password' : 'Set a password'}
        subtitle={overview.password.changedAt != null ? `Changed ${new Date(overview.password.changedAt).toLocaleDateString()}` : null}
        showChevron
        onPress={() => navigation.navigate('ChangePassword')}
      />
      <ListRow title="Two-factor authentication" meta={overview.mfa.enabled ? 'On' : 'Off'} subtitle={overview.mfa.enabled ? `${overview.mfa.recoveryCodesRemaining} recovery codes left` : 'Manage on the web'} />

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
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: {paddingBottom: spacing['3xl']},
  pad: {paddingHorizontal: spacing.base, paddingTop: spacing.sm},
  gap: {marginTop: spacing.md},
});
