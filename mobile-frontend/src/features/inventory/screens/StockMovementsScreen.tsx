/**
 * Stock movements ledger — Mobile Part 16 (B7). Read-only view of posted movements, newest first, with
 * cursor pagination from the server (whole transactions stay on one page). Needs inventory.ledger.read.
 */

import type {NativeStackScreenProps} from '@react-navigation/native-stack';
import React, {useCallback, useEffect, useState} from 'react';
import {RefreshControl, ScrollView, StyleSheet} from 'react-native';

import {useCapability} from '../../../access/usePermission';
import {useScopedQuery} from '../../../api/scoped';
import {Button} from '../../../design/components/Button';
import {Chip} from '../../../design/components/Chip';
import {ListGroup, ListRow} from '../../../design/components/ListRow';
import {ScreenState} from '../../../design/components/ScreenState';
import {SkeletonList} from '../../../design/components/Skeleton';
import {Text} from '../../../design/components/Text';
import {sizes, spacing, useTheme} from '../../../design/theme';
import type {MoreStackParamList} from '../../../navigation/types';
import {useScope} from '../../workspaces';
import {loadMovements} from '../stock/api';
import {movementLabel} from '../stock/logic';
import type {Movement} from '../stock/schemas';

type Props = NativeStackScreenProps<MoreStackParamList, 'InventoryMovements'>;

const TYPES: ReadonlyArray<{value: string | null; label: string}> = [
  {value: null, label: 'All'},
  {value: 'RECEIPT', label: 'Receipts'},
  {value: 'ISSUE', label: 'Issues'},
  {value: 'ADJUSTMENT', label: 'Adjustments'},
  {value: 'RETURN', label: 'Returns'},
  {value: 'REVERSAL', label: 'Reversals'},
];

export function StockMovementsScreen({route}: Props): React.JSX.Element {
  const scope = useScope();
  const tokens = useTheme();
  const canRead = useCapability('inventory.ledger') === 'allowed';
  const itemId = route.params?.itemId ?? null;
  const [type, setType] = useState<string | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [rows, setRows] = useState<Movement[]>([]);

  useEffect(() => {
    setCursor(null);
    setRows([]);
  }, [type, scope]);

  const q = useScopedQuery({
    scope,
    key: ['inv', 'movements', itemId ?? '', type ?? '', cursor ?? ''],
    enabled: canRead,
    load: useCallback((s: AbortSignal) => loadMovements(scope, {itemId, transactionType: type, cursor}, s), [scope, itemId, type, cursor]),
  });
  useEffect(() => {
    if (q.data != null) {
      const incoming = q.data.items;
      setRows(prev => (cursor == null ? [...incoming] : [...prev, ...incoming.filter(i => !prev.some(p => p.id === i.id))]));
    }
  }, [q.data, cursor]);

  if (!canRead) {
    return <ScreenState kind="denied" message="The stock ledger needs the “View stock ledger” permission." />;
  }

  return (
    <ScrollView
      style={{backgroundColor: tokens.canvas}}
      contentContainerStyle={styles.content}
      refreshControl={
        <RefreshControl
          refreshing={q.refreshing}
          onRefresh={() => {
            setCursor(null);
            q.refresh();
          }}
        />
      }
    >
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips} accessibilityRole="radiogroup" accessibilityLabel="Movement type">
        {TYPES.map(t => (
          <Chip key={t.label} label={t.label} role="radio" selected={type === t.value} onPress={() => setType(t.value)} />
        ))}
      </ScrollView>
      {rows.length === 0 ? (
        q.status === 'loading' || q.data == null ? (
          q.status === 'loading' ? (
            <SkeletonList rows={6} label="Loading movements" />
          ) : (
            <ScreenState kind={q.status === 'denied' || q.status === 'offline' ? q.status : 'error'} message={q.error} onRetry={q.refresh} />
          )
        ) : (
          <ScreenState kind="empty" message="No movements posted yet." />
        )
      ) : (
        <>
          <ListGroup>
            {rows.map(m => (
              <ListRow
                key={m.id}
                title={`${m.item.name} · ${m.quantity.startsWith('-') ? '' : '+'}${m.quantity}${m.item.baseUom ? ` ${m.item.baseUom}` : ''}`}
                subtitle={`${movementLabel(m.transactionType)}${m.isReversal ? ' (reversal)' : ''} · ${m.location.name} · ${new Date(m.postedAt).toLocaleString([], {dateStyle: 'medium', timeStyle: 'short'})}${m.actor?.name ? ` · ${m.actor.name}` : ''}`}
                meta={m.reference ?? undefined}
              />
            ))}
          </ListGroup>
          {q.data?.nextCursor != null && <Button label="Older movements" variant="secondary" loading={q.status === 'loading'} onPress={() => setCursor(q.data?.nextCursor ?? null)} />}
        </>
      )}
      <Text variant="caption" color="muted">
        The ledger is append-only: corrections appear as reversals, never edits.
      </Text>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: {padding: spacing.base, gap: spacing.md, paddingBottom: spacing['2xl'], width: '100%', maxWidth: sizes.maxContent, alignSelf: 'center'},
  chips: {flexDirection: 'row', gap: spacing.xs},
});
