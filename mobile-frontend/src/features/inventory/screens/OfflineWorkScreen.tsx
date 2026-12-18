/**
 * Offline work (Master Prompt 05): every inventory entry saved on this phone for this account and
 * workspace, the server's answer to each, the encryption state of offline storage and the server's
 * offline rules. There is no "force" option: every entry is checked by the server when sent.
 */

import React, {useCallback, useState} from 'react';
import {Alert, FlatList, StyleSheet, View} from 'react-native';

import {useScopedQuery} from '../../../api/scoped';
import {Button} from '../../../design/components/Button';
import {ScreenState} from '../../../design/components/ScreenState';
import {StatusTag} from '../../../design/components/StatusTag';
import {Text} from '../../../design/components/Text';
import {hairlineWidth, radius, spacing, useTheme} from '../../../design/theme';
import {getOfflineStorageStatus} from '../../../infrastructure/offline/encryptedStore';
import type {InventoryCommandOutboxMutation} from '../../../infrastructure/offline/outboxQueue';
import {offlineSyncEngine} from '../../../infrastructure/offline/syncEngine';
import {useIsOnline} from '../../../infrastructure/offline/useConnectivity';
import {useScope} from '../../workspaces';
import {fetchOfflineCapabilities} from '../api';
import {useInventoryQueue, useSyncState} from '../hooks';
import {queueStatusLabel} from '../logic';
import {discardInventoryCommand, retryInventoryCommand} from '../offlineService';

const CATEGORY: Record<string, string> = {
  QUEUED_COMMAND: 'Can be saved offline and sent later',
  LOCAL_DRAFT: 'Prepare offline, send online',
  CACHED_READ: 'Viewable offline from the last copy',
  ONLINE_ONLY: 'Needs a connection',
};

export function OfflineWorkScreen(): React.JSX.Element {
  const scope = useScope();
  const tokens = useTheme();
  const online = useIsOnline();
  const queue = useInventoryQueue(scope);
  const sync = useSyncState();
  const storage = getOfflineStorageStatus();
  const caps = useScopedQuery({
    scope,
    key: ['inventory-offline-capabilities'],
    enabled: online,
    load: useCallback((signal: AbortSignal) => fetchOfflineCapabilities(scope, signal), [scope]),
  });
  const [busy, setBusy] = useState<string | null>(null);

  const discard = async (m: InventoryCommandOutboxMutation): Promise<void> => {
    setBusy(m.localMutationId);
    const r = await discardInventoryCommand(scope, m);
    setBusy(null);
    if (r === 'already_sent') {
      Alert.alert('Already sent', 'The server had already accepted this entry, so it was not undone. Check the request for its current state.');
    } else if (r === 'needs_connection') {
      Alert.alert('Connection needed', 'This entry may already have reached the server. Connect so the app can check before removing it.');
    }
  };

  const header = (
    <View style={styles.header}>
      <View style={[styles.card, {backgroundColor: tokens.surface, borderColor: tokens.hairline}]}>
        <View style={styles.row}>
          <Text variant="labelLg" style={styles.flex}>Storage on this phone</Text>
          <StatusTag label={storage.encrypted ? 'Encrypted' : 'Not encrypted'} semantic={storage.encrypted ? 'success' : 'warning'} />
        </View>
        <Text variant="bodySm" color="secondary">{storage.reason}</Text>
        <Text variant="bodySm" color="secondary">
          {online ? 'Online.' : 'Offline. Entries are kept and sent when you reconnect.'}
          {sync.lastRunAt != null ? ` Last sync ${new Date(sync.lastRunAt).toLocaleTimeString()}.` : ''}
        </Text>
        <Button
          label={sync.syncing ? 'Sending…' : 'Sync now'}
          size="sm"
          disabled={!online || sync.syncing || queue.length === 0}
          onPress={() => void offlineSyncEngine.flushScope(scope, {ignoreBackoff: true})}
        />
      </View>
      {queue.length > 0 && <Text variant="labelSm" color="secondary">Saved on this phone</Text>}
    </View>
  );

  const footer =
    caps.data != null ? (
      <View style={[styles.card, styles.footer, {backgroundColor: tokens.surface, borderColor: tokens.hairline}]}>
        <Text variant="labelLg">What works offline here</Text>
        <Text variant="bodySm" color="secondary">
          Offline copies are usable for up to {caps.data.offlineAccessMaxHours} hours without reaching the server. Permission changes made meanwhile apply when entries are sent.
        </Text>
        {caps.data.operations
          .filter(o => o.implemented && o.allowed)
          .map(o => (
            <View key={o.key} style={styles.capRow}>
              <Text variant="bodyMd">{o.label}</Text>
              <Text variant="bodySm" color="secondary">{CATEGORY[o.category]}</Text>
            </View>
          ))}
      </View>
    ) : null;

  return (
    <FlatList
      style={{backgroundColor: tokens.canvas}}
      contentContainerStyle={styles.content}
      data={queue}
      keyExtractor={m => m.localMutationId}
      ListHeaderComponent={header}
      ListFooterComponent={footer}
      ListEmptyComponent={<ScreenState kind="empty" message="Nothing waiting. Everything you saved has been answered by the server." />}
      renderItem={({item}) => {
        const s = queueStatusLabel(item.status);
        const reviewable = item.status === 'conflict' || item.status === 'auth_required';
        return (
          <View style={[styles.item, {borderBottomColor: tokens.hairline, backgroundColor: tokens.surface}]}>
            <View style={styles.row}>
              <Text variant="bodyMd" style={styles.flex}>{item.payload.summary}</Text>
              <StatusTag label={s.label} semantic={s.semantic} />
            </View>
            <Text variant="bodySm" color="secondary">Saved {new Date(item.payload.capturedAt).toLocaleString()}</Text>
            {item.lastError != null && <Text variant="bodySm" color={item.status === 'failed' ? 'danger' : 'warning'}>{item.lastError}</Text>}
            <View style={styles.row}>
              {reviewable && <Button label="Send again" size="sm" variant="secondary" onPress={() => void retryInventoryCommand(item).then(() => offlineSyncEngine.flushScope(scope, {ignoreBackoff: true}))} />}
              {item.status !== 'syncing' && <Button label="Discard" size="sm" variant="ghost" loading={busy === item.localMutationId} onPress={() => void discard(item)} />}
            </View>
          </View>
        );
      }}
    />
  );
}

const styles = StyleSheet.create({
  content: {width: '100%', maxWidth: 640, alignSelf: 'center', paddingBottom: spacing['3xl']},
  header: {padding: spacing.base, gap: spacing.md},
  card: {borderWidth: 1, borderRadius: radius.lg, padding: spacing.md, gap: spacing.sm},
  footer: {margin: spacing.base},
  row: {flexDirection: 'row', alignItems: 'center', gap: spacing.sm, flexWrap: 'wrap'},
  flex: {flex: 1},
  item: {padding: spacing.base, gap: spacing.xs, borderBottomWidth: hairlineWidth},
  capRow: {gap: 2},
});
