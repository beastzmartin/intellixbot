/**
 * Received (account) and Sent (current workspace) invitations, kept apart.
 * Works inside the tenant shell and outside it (no-workspace / choose).
 *
 * Accepting never enters a workspace directly: the context is revalidated and
 * the new workspace appears among the choices, entered through confirmation.
 */

import React, {useCallback, useEffect, useRef, useState} from 'react';
import {Alert, FlatList, RefreshControl, StyleSheet, View} from 'react-native';

import {useCapability} from '../../../access/usePermission';
import type {PendingInvitation, SentInvitation} from '../../../api/responses';
import {invalidateScoped, useScopedQuery} from '../../../api/scoped';
import {Button} from '../../../design/components/Button';
import {ListRow} from '../../../design/components/ListRow';
import {ScreenState, type ScreenStateKind} from '../../../design/components/ScreenState';
import {Segmented} from '../../../design/components/Segmented';
import {Text} from '../../../design/components/Text';
import {spacing, useTheme} from '../../../design/theme';
import {InvitationManageSheet} from '../../people/screens/InvitationManageSheet';
import {useOptionalScope, workspaceContext} from '../../workspaces';
import type {ConfirmedScope} from '../../workspaces/types';
import {
  acceptInvitation,
  declineInvitation,
  invitationErrorMessage,
  loadReceivedInvitations,
  loadSentInvitations,
  resendInvitation,
  revokeInvitation,
} from '../api';

type Tab = 'received' | 'sent';

function formatDate(iso: string | null | undefined): string {
  if (iso == null) {return '';}
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString();
}

const STATUS_LABEL: Record<string, string> = {
  PENDING: 'Pending',
  SENT: 'Sent',
  DELIVERED: 'Delivered',
  ACCEPTED: 'Accepted',
  DECLINED: 'Declined',
  REVOKED: 'Revoked',
  EXPIRED: 'Expired',
  FAILED: 'Not delivered',
};

export function InvitationsScreen({initialTab}: {initialTab?: Tab}): React.JSX.Element {
  const tokens = useTheme();
  const scope = useOptionalScope();
  const sent = useCapability('invitations.sent');
  const showSent = scope != null && sent === 'allowed';
  const [tab, setTab] = useState<Tab>(initialTab === 'sent' && showSent ? 'sent' : 'received');

  return (
    <View style={[styles.flex, {backgroundColor: tokens.canvas}]}>
      {showSent && (
        <Segmented
          options={[
            {value: 'received', label: 'Received'},
            {value: 'sent', label: 'Sent'},
          ]}
          value={tab}
          onChange={setTab}
        />
      )}
      {tab === 'sent' && scope != null && showSent ? <SentList scope={scope} /> : <ReceivedList />}
    </View>
  );
}

function ReceivedList(): React.JSX.Element {
  const [items, setItems] = useState<PendingInvitation[] | null>(null);
  const [status, setStatus] = useState<ScreenStateKind | 'ready'>('loading');
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const busyRef = useRef(false);
  const mounted = useRef(true);
  useEffect(() => () => void (mounted.current = false), []);

  const load = useCallback(async (mode: 'initial' | 'refresh') => {
    if (mode === 'refresh') {setRefreshing(true);}
    const r = await loadReceivedInvitations();
    if (!mounted.current) {return;}
    setRefreshing(false);
    if (r.ok) {
      setItems(r.data);
      setStatus('ready');
      setError(null);
    } else {
      setStatus(r.isNetworkError ? 'offline' : 'error');
      setError(r.isNetworkError ? null : r.problem.detail ?? null);
    }
  }, []);

  useEffect(() => {
    void load('initial');
  }, [load]);

  const act = async (inv: PendingInvitation, action: 'accept' | 'decline'): Promise<void> => {
    if (busyRef.current) {return;} // one action at a time; prevents double submits
    busyRef.current = true;
    setBusyId(inv.id);
    const r = action === 'accept' ? await acceptInvitation(inv.id) : await declineInvitation(inv.id);
    busyRef.current = false;
    if (!mounted.current) {return;}
    setBusyId(null);
    if (!r.ok) {
      Alert.alert(
        action === 'accept' ? 'Couldn’t accept' : 'Couldn’t decline',
        r.isNetworkError ? 'You are offline. Nothing was changed.' : invitationErrorMessage(r.problem.code, r.problem.detail),
      );
    }
    // Canonical state either way: the invitation list and the eligible contexts.
    await load('refresh');
    void workspaceContext.revalidate();
  };

  if (status !== 'ready') {
    return <ScreenState kind={status} message={error} onRetry={() => void load('initial')} />;
  }
  return (
    <FlatList
      data={items ?? []}
      keyExtractor={i => i.id}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void load('refresh')} />}
      ListEmptyComponent={<ScreenState kind="empty" message="No invitations are waiting for you." />}
      renderItem={({item}) => {
        const destination = item.workspace?.name ?? item.organization?.name ?? 'A workspace';
        return (
          <View>
            <ListRow
              title={destination}
              subtitle={[item.role?.name, item.inviter?.displayName ? `From ${item.inviter.displayName}` : null]
                .filter(Boolean)
                .join(' · ') || null}
              meta={`Until ${formatDate(item.expiresAt)}`}
            />
            <View style={styles.actions}>
              <Button
                label="Accept"
                size="sm"
                loading={busyId === item.id}
                disabled={busyId != null}
                accessibilityLabel={`Accept invitation to ${destination}`}
                onPress={() => void act(item, 'accept')}
              />
              <Button
                label="Decline"
                size="sm"
                variant="ghost"
                disabled={busyId != null}
                accessibilityLabel={`Decline invitation to ${destination}`}
                onPress={() => void act(item, 'decline')}
              />
            </View>
          </View>
        );
      }}
    />
  );
}

function SentList({scope}: {scope: ConfirmedScope}): React.JSX.Element {
  const canResend = useCapability('invitations.resend') === 'allowed';
  const canRevoke = useCapability('invitations.revoke') === 'allowed';
  const q = useScopedQuery<SentInvitation[]>({
    scope,
    key: ['invitations', 'sent'],
    enabled: true,
    load: signal => loadSentInvitations(scope, signal),
  });
  const busyRef = useRef(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [managing, setManaging] = useState<SentInvitation | null>(null);
  const canEditInvite = useCapability('invitations.edit') === 'allowed';
  const canExtendInvite = useCapability('invitations.extend') === 'allowed';
  const canManage = canEditInvite || canExtendInvite;

  const run = async (inv: SentInvitation, action: 'resend' | 'revoke'): Promise<void> => {
    if (busyRef.current) {return;}
    busyRef.current = true;
    setBusyId(inv.id);
    const {result, stillCurrent} =
      action === 'resend' ? await resendInvitation(scope, inv.id) : await revokeInvitation(scope, inv.id);
    busyRef.current = false;
    if (!stillCurrent) {return;} // the write belongs to its original scope; that UI is gone
    setBusyId(null);
    if (!result.ok) {
      Alert.alert(
        action === 'resend' ? 'Couldn’t resend' : 'Couldn’t revoke',
        result.isNetworkError
          ? 'You are offline. Check the list before trying again.'
          : invitationErrorMessage(result.problem.code, result.problem.detail),
      );
    }
    invalidateScoped(['invitations'], scope);
    q.refresh();
  };

  const confirmRevoke = (inv: SentInvitation): void => {
    const who = inv.fullName ?? inv.recipientEmail ?? inv.recipientPhoneNumber ?? 'this person';
    Alert.alert('Revoke invitation?', `${who} won’t be able to join ${scope.workspaceName} with it.`, [
      {text: 'Cancel', style: 'cancel'},
      {text: 'Revoke', style: 'destructive', onPress: () => void run(inv, 'revoke')},
    ]);
  };

  if (q.data == null) {
    return (
      <ScreenState
        kind={q.status === 'ready' || q.status === 'disabled' ? 'error' : q.status}
        message={q.error}
        onRetry={q.refresh}
      />
    );
  }
  return (
    <>
    <FlatList
      data={q.data}
      keyExtractor={i => i.id}
      refreshControl={<RefreshControl refreshing={q.refreshing} onRefresh={q.refresh} />}
      ListEmptyComponent={<ScreenState kind="empty" message="No invitations sent from this workspace." />}
      renderItem={({item}) => {
        const open = ['PENDING', 'SENT', 'DELIVERED', 'FAILED', 'EXPIRED'].includes(item.status);
        const who = item.fullName ?? item.recipientEmail ?? item.recipientPhoneNumber ?? (item.isReusableLink ? 'Shared link' : 'Invitation');
        return (
          <View>
            <ListRow
              title={who}
              subtitle={[item.role?.name ?? item.invitationType, STATUS_LABEL[item.status] ?? item.status].filter(Boolean).join(' · ')}
              meta={formatDate(item.expiresAt)}
            />
            {open && (canResend || canRevoke || canManage) && (
              <View style={styles.actions}>
                {canResend && item.status !== 'EXPIRED' && (
                  <Button label="Resend" size="sm" variant="secondary" loading={busyId === item.id} disabled={busyId != null} onPress={() => void run(item, 'resend')} />
                )}
                {canManage && (
                  <Button label="Manage" size="sm" variant="secondary" disabled={busyId != null} accessibilityLabel={`Manage invitation for ${who}`} onPress={() => setManaging(item)} />
                )}
                {canRevoke && (
                  <Button label="Revoke" size="sm" variant="ghost" disabled={busyId != null} onPress={() => confirmRevoke(item)} />
                )}
              </View>
            )}
          </View>
        );
      }}
      ListFooterComponent={
        q.error != null ? (
          <Text variant="bodySm" color="secondary" style={styles.note}>
            {q.error}
          </Text>
        ) : null
      }
    />
    {managing != null && (
      <InvitationManageSheet scope={scope} invitation={managing} onClose={() => setManaging(null)} onChanged={() => {setManaging(null); q.refresh();}} />
    )}
    </>
  );
}

const styles = StyleSheet.create({
  flex: {flex: 1},
  actions: {flexDirection: 'row', gap: spacing.sm, paddingHorizontal: spacing.base, paddingBottom: spacing.md},
  note: {padding: spacing.base, textAlign: 'center'},
});
