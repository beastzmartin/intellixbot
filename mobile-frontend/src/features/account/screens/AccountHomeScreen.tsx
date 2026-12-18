/**
 * Account & Security Center overview: who is signed in, the active workspace and
 * one row per area. Everything shown comes from GET /users/me,
 * GET /account/security and the confirmed workspace scope.
 */

import {useNavigation} from '@react-navigation/native';
import type {NativeStackScreenProps} from '@react-navigation/native-stack';
import React, {useState} from 'react';
import {Pressable, StyleSheet, View} from 'react-native';

import {useCapability} from '../../../access/usePermission';
import {ConfirmActionSheet} from '../../../design/components/ActionMenuSheet';
import {ScreenState} from '../../../design/components/ScreenState';
import {Text} from '../../../design/components/Text';
import {spacing} from '../../../design/theme';
import {outboxQueue} from '../../../infrastructure/offline/outboxQueue';
import type {AccountStackParamList} from '../../../navigation/types';
import {sessionEntryPoints} from '../../../session';
import {useOptionalScope} from '../../workspaces';
import {loadAccountSecurity} from '../api';
import {Avatar} from '../Avatar';
import {useResource} from '../hooks';
import {maskPhone} from '../logic';
import {loadProfile} from '../security';
import {Group, Message, Page, Row, Skeleton} from '../ui';

type Props = NativeStackScreenProps<AccountStackParamList, 'AccountSecurity'>;

export function AccountHomeScreen({navigation}: Props): React.JSX.Element {
  const scope = useOptionalScope();
  const canBilling = useCapability('billing.read', scope) === 'allowed';
  const root = useNavigation();
  const profile = useResource(loadProfile);
  const security = useResource(() => loadAccountSecurity());
  const [signOutConfirmOpen, setSignOutConfirmOpen] = useState(false);
  const pendingOutboxCount =
    profile.data?.id != null ? outboxQueue.getPendingForAccountCount(profile.data.id) : 0;

  const confirmSheet = (
    <ConfirmActionSheet
      visible={signOutConfirmOpen}
      title="Sign out of this device?"
      summary={
        pendingOutboxCount > 0
          ? `Warning: You have ${pendingOutboxCount} unsynchronized offline action(s) saved locally. Connect and sync before signing out, or this device's pending local data will be cleared.`
          : 'This device’s session ends and its local data is cleared. Other devices stay signed in.'
      }
      confirmLabel="Sign out"
      destructive
      onClose={() => setSignOutConfirmOpen(false)}
      onConfirm={async () => {
        setSignOutConfirmOpen(false);
        await sessionEntryPoints.endSession({revokeServer: true});
      }}
    />
  );

  const failed = (profile.error ?? security.error) != null;
  if (profile.data == null || security.data == null) {
    const error = profile.error ?? security.error;
    return error != null ? (
      <Page>
        <ScreenState kind={error.kind} message={error.message} onRetry={() => void Promise.all([profile.reload(), security.reload()])} />
        <Group>
          <Row icon="signout" label="Sign out" destructive onPress={() => setSignOutConfirmOpen(true)} />
        </Group>
        {confirmSheet}
      </Page>
    ) : (
      <Skeleton rows={7} />
    );
  }

  const me = profile.data;
  const account = security.data;
  const phone = account.identities.phone;
  const email = account.identities.email;
  const contact = phone.value != null ? maskPhone(phone.value) : email.value;
  const unverified = [phone.value != null && !phone.verified ? 'mobile number' : null, email.value != null && !email.verified ? 'email' : null].filter(Boolean);

  return (
    <Page
      refreshing={profile.refreshing || security.refreshing}
      onRefresh={() => {
        profile.refresh();
        security.refresh();
      }}
    >
      <Pressable accessibilityRole="button" accessibilityLabel={`${me.displayName ?? 'Your account'}. Edit profile`} onPress={() => navigation.navigate('Profile')} style={styles.header}>
        <Avatar name={me.displayName} url={me.avatarUrl} size={56} />
        <View style={styles.headerText}>
          <Text variant="headingMd" numberOfLines={2}>
            {me.displayName ?? 'Your account'}
          </Text>
          {contact != null && (
            <Text variant="bodySm" color="secondary" numberOfLines={1}>
              {contact}
            </Text>
          )}
        </View>
      </Pressable>
      {failed && <Message tone="warning" text="Couldn’t refresh. Showing what was loaded last." />}

      {scope != null && (
        <Group title="Workspace">
          <Row icon="workspace" label={scope.workspaceName} detail="Switch workspace" chevron onPress={() => root.navigate('WorkspaceSwitcher')} />
          {canBilling && (
            <Row icon="key" label="Billing" detail={scope.isPersonal ? 'Free personal plan' : 'Plan, seats, invoices and AI credits'} chevron onPress={() => navigation.navigate('Billing')} />
          )}
        </Group>
      )}

      <Group title="Account">
        <Row icon="person" label="Profile" detail="Photo, name, time zone, language" chevron onPress={() => navigation.navigate('Profile')} />
        <Row icon="sliders" label="Preferences" detail="Appearance, time format and notifications" chevron onPress={() => navigation.navigate('Preferences')} />
        <Row icon="invite" label="Invitations" chevron onPress={() => navigation.navigate('ReceivedInvitations')} />
      </Group>

      <Group title="Sign-in and security">
        <Row
          icon="phone"
          label="Sign-in identities"
          detail={[phone.value != null ? maskPhone(phone.value) : null, email.value].filter(Boolean).join(' · ') || 'None added'}
          status={unverified.length > 0 ? {tone: 'warning', label: `Unverified ${unverified.join(' and ')}`} : null}
          chevron
          onPress={() => navigation.navigate('Identities')}
        />
        <Row icon="key" label="Sign-in methods" detail={account.password.set ? 'Password configured' : 'Password not set up'} chevron onPress={() => navigation.navigate('SignInMethods')} />
        <Row
          icon="shield"
          label="Two-factor authentication"
          status={account.mfa.enabled ? {tone: 'success', label: 'On'} : {tone: 'neutral', label: 'Off'}}
          chevron
          onPress={() => navigation.navigate('TwoFactor')}
        />
        <Row icon="devices" label="Devices and sessions" chevron onPress={() => navigation.navigate('Devices')} />
        <Row icon="clock" label="Security history" chevron onPress={() => navigation.navigate('SecurityEvents')} />
      </Group>

      <Group>
        <Row icon="signout" label="Sign out" destructive onPress={() => setSignOutConfirmOpen(true)} />
      </Group>
      {confirmSheet}
    </Page>
  );
}

const styles = StyleSheet.create({
  header: {flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingHorizontal: spacing.xs},
  headerText: {flex: 1, gap: 2},
});
