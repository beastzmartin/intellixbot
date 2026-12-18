/**
 * One material request (Master Prompt 05). "I received these" and "Record use" work offline: they
 * are saved on the device and sent through the sync gateway, where stock and custody are checked
 * again. Until the server answers, the screen says "waiting to send", never "done".
 */

import type {RouteProp} from '@react-navigation/native';
import {useRoute} from '@react-navigation/native';
import React, {useCallback, useEffect, useRef, useState} from 'react';
import {ScrollView, StyleSheet, View} from 'react-native';

import {Button} from '../../../design/components/Button';
import {Chip} from '../../../design/components/Chip';
import {ScreenState} from '../../../design/components/ScreenState';
import {StatusTag} from '../../../design/components/StatusTag';
import {Text} from '../../../design/components/Text';
import {TextField} from '../../../design/components/TextField';
import {hairlineWidth, radius, spacing, useTheme} from '../../../design/theme';
import {useCachedScopedQuery} from '../../../infrastructure/offline/useCachedScopedQuery';
import type {MoreStackParamList} from '../../../navigation/types';
import {useScope} from '../../workspaces';
import {fetchMaterialRequest} from '../api';
import {queueInventoryCommand, useInventoryQueue} from '../hooks';
import {formatQty, isPositive, isValidQuantity, queueStatusLabel} from '../logic';
import {MaterialRequestDetailSchema, type MaterialRequestLine} from '../schemas';

import {REQUEST_STATUS, syncedText} from './MyMaterialsScreen';

export function MaterialRequestScreen(): React.JSX.Element {
  const scope = useScope();
  const tokens = useTheme();
  const {params} = useRoute<RouteProp<MoreStackParamList, 'InventoryMaterialRequest'>>();
  const requestId = params.requestId;
  const queue = useInventoryQueue(scope).filter(m => m.payload.requestId === requestId);
  const q = useCachedScopedQuery({
    scope,
    key: ['inventory-request', requestId],
    enabled: true,
    namespace: `inventory-request:${requestId}`,
    schema: MaterialRequestDetailSchema,
    load: useCallback((signal: AbortSignal) => fetchMaterialRequest(scope, requestId, signal), [scope, requestId]),
  });
  // When an entry for this request leaves the queue (the server answered), show the server's figures.
  const queuedCount = queue.length;
  const previousCount = useRef(queuedCount);
  const refresh = q.refresh;
  useEffect(() => {
    if (queuedCount < previousCount.current) {
      refresh();
    }
    previousCount.current = queuedCount;
  }, [queuedCount, refresh]);
  const [useLine, setUseLine] = useState<MaterialRequestLine | null>(null);
  const [qty, setQty] = useState('');
  const [kind, setKind] = useState<'USED' | 'WASTED'>('USED');
  const [notice, setNotice] = useState<string | null>(null);

  if (q.data == null) {
    return q.status === 'loading' ? <ScreenState kind="loading" /> : <ScreenState kind={q.status === 'offline' ? 'offline' : 'error'} message="This request could not be loaded and there is no offline copy yet." onRetry={q.refresh} />;
  }
  const mr = q.data;
  const isMine = mr.requesterId === scope.accountId;
  const custody = mr.accountingModel === 'CUSTODY';
  const awaitingHandover = mr.lines.some(l => isPositive(l.pendingHandover));
  const ackQueued = queue.some(m => m.payload.commandType === 'MATERIAL_HANDOVER_ACKNOWLEDGE' && m.status !== 'failed');

  const acknowledge = async (): Promise<void> => {
    await queueInventoryCommand(scope, {commandType: 'MATERIAL_HANDOVER_ACKNOWLEDGE', body: {requestId}, requestId, summary: `Received materials for ${mr.reference}`});
    setNotice('Saved on this phone. It will be confirmed when the server accepts it.');
  };
  const recordUse = async (): Promise<void> => {
    if (useLine == null || !isValidQuantity(qty)) {
      return;
    }
    await queueInventoryCommand(scope, {
      commandType: 'MATERIAL_CONSUME',
      body: {requestId, lineId: useLine.id, quantity: qty.trim(), kind},
      requestId,
      summary: `${kind === 'USED' ? 'Used' : 'Wasted'} ${qty.trim()} ${useLine.item.baseUom ?? ''} × ${useLine.item.name ?? 'item'} (${mr.reference})`,
    });
    setUseLine(null);
    setQty('');
    setNotice('Saved on this phone. The server checks it against what you hold when it arrives.');
  };

  return (
    <ScrollView style={{backgroundColor: tokens.canvas}} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      <View style={styles.row}>
        <Text variant="headingMd" style={styles.flex}>{mr.reference}</Text>
        <StatusTag label={REQUEST_STATUS[mr.status] ?? mr.status} semantic={mr.status === 'REJECTED' ? 'danger' : mr.status === 'PENDING_APPROVAL' ? 'warning' : 'info'} />
      </View>
      {syncedText(q.syncedAt, q.stale) != null && <Text variant="bodySm" color="warning">{syncedText(q.syncedAt, q.stale)}</Text>}
      {mr.reason != null && <Text variant="bodyMd" color="secondary">{mr.reason}</Text>}

      {mr.lines.map(l => (
        <View key={l.id} style={[styles.line, {borderColor: tokens.hairline, backgroundColor: tokens.surface}]}>
          <Text variant="labelLg">{l.item.name ?? l.item.itemCode ?? 'Item'}</Text>
          <Text variant="bodySm" color="secondary">
            Asked {formatQty(l.requested)} · approved {formatQty(l.approved)} · issued {formatQty(l.issued)} {l.item.baseUom ?? ''}
          </Text>
          {custody && (
            <Text variant="bodySm" color="secondary">
              With you {formatQty(l.inCustody)} · used {formatQty(l.consumed)} · wasted {formatQty(l.wasted)} · returned {formatQty(l.returned)}
              {isPositive(l.pendingHandover) ? ` · ${formatQty(l.pendingHandover)} to confirm` : ''}
            </Text>
          )}
          {isMine && custody && isPositive(l.inCustody) && (
            <Button label="Record use" size="sm" variant="secondary" onPress={() => setUseLine(l)} />
          )}
        </View>
      ))}

      {isMine && custody && awaitingHandover && !ackQueued && <Button label="I received these" onPress={() => void acknowledge()} fullWidth />}

      {useLine != null && (
        <View style={[styles.line, {borderColor: tokens.brandPrimary, backgroundColor: tokens.surface}]}>
          <Text variant="labelLg">Record use of {useLine.item.name}</Text>
          <View style={styles.row}>
            <Chip label="Used" selected={kind === 'USED'} role="radio" onPress={() => setKind('USED')} />
            <Chip label="Wasted" selected={kind === 'WASTED'} role="radio" onPress={() => setKind('WASTED')} />
          </View>
          <TextField
            label={`Quantity (${useLine.item.baseUom ?? 'base unit'})`}
            value={qty}
            onChangeText={setQty}
            keyboardType="decimal-pad"
            error={qty !== '' && !isValidQuantity(qty) ? 'Enter a number greater than zero, like 2 or 2.5.' : null}
            hint={`The last figure from the server was ${formatQty(useLine.inCustody)} with you.`}
          />
          <View style={styles.row}>
            <Button label="Save" disabled={!isValidQuantity(qty)} onPress={() => void recordUse()} />
            <Button label="Cancel" variant="ghost" onPress={() => setUseLine(null)} />
          </View>
        </View>
      )}

      {notice != null && <Text variant="bodySm" color="secondary">{notice}</Text>}
      {queue.length > 0 && (
        <View style={[styles.queue, {borderTopColor: tokens.hairline}]}>
          <Text variant="labelSm" color="secondary">On this phone</Text>
          {queue.map(m => {
            const s = queueStatusLabel(m.status);
            return (
              <View key={m.localMutationId} style={styles.row}>
                <Text variant="bodySm" style={styles.flex}>{m.payload.summary}</Text>
                <StatusTag label={s.label} semantic={s.semantic} />
              </View>
            );
          })}
        </View>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: {padding: spacing.base, gap: spacing.md, width: '100%', maxWidth: 640, alignSelf: 'center', paddingBottom: spacing['3xl']},
  row: {flexDirection: 'row', alignItems: 'center', gap: spacing.sm, flexWrap: 'wrap'},
  flex: {flex: 1},
  line: {borderWidth: 1, borderRadius: radius.md, padding: spacing.md, gap: spacing.xs},
  queue: {borderTopWidth: hairlineWidth, paddingTop: spacing.md, gap: spacing.sm},
});
