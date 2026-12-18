/**
 * My material requests (Master Prompt 05). Shown from the device cache when offline, always marked
 * with when it was last fetched; cached figures are never presented as current.
 */

import {useNavigation} from '@react-navigation/native';
import type {NativeStackNavigationProp} from '@react-navigation/native-stack';
import React, {useCallback} from 'react';
import {FlatList, RefreshControl, StyleSheet, View} from 'react-native';

import {Button} from '../../../design/components/Button';
import {ListRow} from '../../../design/components/ListRow';
import {ScreenState} from '../../../design/components/ScreenState';
import {Text} from '../../../design/components/Text';
import {spacing, useTheme} from '../../../design/theme';
import {useCachedScopedQuery} from '../../../infrastructure/offline/useCachedScopedQuery';
import type {MoreStackParamList} from '../../../navigation/types';
import {useScope} from '../../workspaces';
import {fetchMyMaterialRequests} from '../api';
import {useInventoryQueue} from '../hooks';
import {MaterialRequestListSchema} from '../schemas';

export const REQUEST_STATUS: Record<string, string> = {
  DRAFT: 'Draft',
  PENDING_APPROVAL: 'Waiting for approval',
  APPROVED: 'Approved',
  PARTIALLY_ISSUED: 'Partly issued',
  ISSUED: 'Issued',
  REJECTED: 'Rejected',
  CANCELLED: 'Cancelled',
  CLOSED: 'Closed',
};

export function syncedText(syncedAt: number | null, stale: boolean): string | null {
  if (!stale || syncedAt == null) {
    return null;
  }
  return `Offline copy from ${new Date(syncedAt).toLocaleString()}. Figures may have changed.`;
}

export function MyMaterialsScreen(): React.JSX.Element {
  const scope = useScope();
  const tokens = useTheme();
  const navigation = useNavigation<NativeStackNavigationProp<MoreStackParamList>>();
  const queue = useInventoryQueue(scope);
  const q = useCachedScopedQuery({
    scope,
    key: ['inventory-requests', 'mine'],
    enabled: true,
    namespace: 'inventory-requests-mine',
    schema: MaterialRequestListSchema,
    load: useCallback((signal: AbortSignal) => fetchMyMaterialRequests(scope, signal), [scope]),
  });
  const pending = queue.filter(m => m.status !== 'syncing').length;

  const header = (
    <View style={styles.header}>
      {pending > 0 && (
        <Button label={`${pending} entr${pending === 1 ? 'y' : 'ies'} waiting to send`} variant="secondary" size="sm" onPress={() => navigation.navigate('InventoryOfflineWork')} />
      )}
      {syncedText(q.syncedAt, q.stale) != null && <Text variant="bodySm" color="warning">{syncedText(q.syncedAt, q.stale)}</Text>}
      <Button label="New request" icon="plus" size="sm" onPress={() => navigation.navigate('InventoryNewRequest')} />
    </View>
  );

  if (q.data == null) {
    if (q.status === 'loading') {
      return <ScreenState kind="loading" />;
    }
    if (q.status === 'denied') {
      return <ScreenState kind="empty" message="Material requests are not available to you in this workspace." />;
    }
    return <ScreenState kind={q.status === 'offline' ? 'offline' : 'error'} message="Your requests could not be loaded and there is no offline copy yet." onRetry={q.refresh} />;
  }
  return (
    <FlatList
      style={{backgroundColor: tokens.canvas}}
      contentContainerStyle={styles.content}
      data={q.data.items}
      keyExtractor={r => r.id}
      ListHeaderComponent={header}
      ListEmptyComponent={<ScreenState kind="empty" message="You have no material requests yet." />}
      refreshControl={<RefreshControl refreshing={q.refreshing} onRefresh={q.refresh} />}
      renderItem={({item}) => (
        <ListRow
          title={item.reference}
          subtitle={`${REQUEST_STATUS[item.status] ?? item.status} · ${item.lineCount} item${item.lineCount === 1 ? '' : 's'}`}
          meta={item.linesUnreconciled > 0 ? `${item.linesUnreconciled} to account for` : null}
          showChevron
          onPress={() => navigation.navigate('InventoryMaterialRequest', {requestId: item.id, reference: item.reference})}
        />
      )}
    />
  );
}

const styles = StyleSheet.create({
  content: {width: '100%', maxWidth: 640, alignSelf: 'center', paddingBottom: spacing['3xl']},
  header: {padding: spacing.base, gap: spacing.sm, alignItems: 'flex-start'},
});
