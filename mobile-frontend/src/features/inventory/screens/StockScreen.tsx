/**
 * Inventory stock — Mobile Part 16 (B2/B6/B7).
 *
 * Dashboard figures, the stock list and item detail come straight from the ledger read service
 * (inventory-stock.controller.ts); the app never sums or recalculates stock. Costs and values appear only
 * when the server includes them (inventory.costs.read). Quick actions open Receive / Issue / Adjust, which
 * post through the same ledger with idempotency keys.
 */

import {useNavigation} from '@react-navigation/native';
import type {NativeStackNavigationProp} from '@react-navigation/native-stack';
import React, {useCallback, useEffect, useState} from 'react';
import {RefreshControl, ScrollView, StyleSheet, View} from 'react-native';

import {useCapability} from '../../../access/usePermission';
import {useScopedQuery} from '../../../api/scoped';
import {MetricCard, MetricGrid} from '../../../components/charts';
import {Button} from '../../../design/components/Button';
import {Chip} from '../../../design/components/Chip';
import {ListGroup, ListRow} from '../../../design/components/ListRow';
import {ScreenState} from '../../../design/components/ScreenState';
import {SearchField} from '../../../design/components/SearchField';
import {Sheet} from '../../../design/components/Sheet';
import {SkeletonList} from '../../../design/components/Skeleton';
import {Text} from '../../../design/components/Text';
import {sizes, spacing, useTheme} from '../../../design/theme';
import type {MoreStackParamList} from '../../../navigation/types';
import {useScope} from '../../workspaces';
import {fetchStockLocations} from '../api';
import {loadItemStock, loadStock, loadStockOverview, type StockFilter} from '../stock/api';
import {movementLabel, STOCK_STATUS_LABEL} from '../stock/logic';
import type {StockRow} from '../stock/schemas';

const STATUS: ReadonlyArray<{value: NonNullable<StockFilter['status']>; label: string}> = [
  {value: 'ALL', label: 'All'},
  {value: 'LOW', label: 'Low'},
  {value: 'OUT', label: 'Out of stock'},
  {value: 'IN_STOCK', label: 'In stock'},
];

const qty = (v: string | null | undefined, uom?: string | null): string => (v == null ? '—' : `${v}${uom ? ` ${uom}` : ''}`);

export function StockScreen(): React.JSX.Element {
  const scope = useScope();
  const tokens = useTheme();
  const navigation = useNavigation<NativeStackNavigationProp<MoreStackParamList>>();
  const canRead = useCapability('inventory.stock') === 'allowed';
  const canLedger = useCapability('inventory.ledger') === 'allowed';
  const canReceive = useCapability('inventory.receive') === 'allowed';
  const canIssue = useCapability('inventory.issue') === 'allowed';
  const canAdjust = useCapability('inventory.adjust') === 'allowed';

  const [locationId, setLocationId] = useState<string | null>(null);
  const [status, setStatus] = useState<NonNullable<StockFilter['status']>>('ALL');
  const [searchText, setSearchText] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [rows, setRows] = useState<StockRow[]>([]);
  const [itemId, setItemId] = useState<string | null>(null);

  useEffect(() => {
    const t = setTimeout(() => setSearch(searchText.trim()), 300);
    return () => clearTimeout(t);
  }, [searchText]);
  useEffect(() => {
    setPage(1);
    setRows([]);
  }, [locationId, status, search, scope]);

  const locations = useScopedQuery({scope, key: ['inv', 'locations'], enabled: canRead, load: useCallback((s: AbortSignal) => fetchStockLocations(scope, s), [scope])});
  const overview = useScopedQuery({
    scope,
    key: ['inv', 'overview', locationId ?? ''],
    enabled: canRead,
    load: useCallback((s: AbortSignal) => loadStockOverview(scope, locationId, s), [scope, locationId]),
  });
  const list = useScopedQuery({
    scope,
    key: ['inv', 'stock', locationId ?? '', status, search, String(page)],
    enabled: canRead,
    load: useCallback((s: AbortSignal) => loadStock(scope, {locationId, status, search, page}, s), [scope, locationId, status, search, page]),
  });
  useEffect(() => {
    if (list.data != null) {
      const incoming = list.data.items;
      setRows(prev => (page === 1 ? [...incoming] : [...prev, ...incoming]));
    }
  }, [list.data, page]);

  if (!canRead) {
    return <ScreenState kind="denied" message="Stock needs the “View stock” permission and the Inventory module." />;
  }

  const o = overview.data;
  const stockHolding = (locations.data ?? []).filter(l => l.isStockHolding);
  const refresh = (): void => {
    setPage(1);
    overview.refresh();
    list.refresh();
  };

  return (
    <ScrollView
      style={{backgroundColor: tokens.canvas}}
      contentContainerStyle={styles.content}
      refreshControl={<RefreshControl refreshing={overview.refreshing || list.refreshing} onRefresh={refresh} />}
      keyboardShouldPersistTaps="handled"
    >
      {stockHolding.length > 1 && (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips} accessibilityRole="radiogroup" accessibilityLabel="Location">
          <Chip label="All locations" role="radio" selected={locationId == null} onPress={() => setLocationId(null)} />
          {stockHolding.map(l => (
            <Chip key={l.id} label={l.name} role="radio" selected={locationId === l.id} onPress={() => setLocationId(l.id)} />
          ))}
        </ScrollView>
      )}

      {o != null ? (
        <MetricGrid>
          <MetricCard label="Items in stock" value={o.itemsInStock} />
          <MetricCard label="Low stock" value={o.lowStockPositions} tone={o.lowStockPositions > 0 ? 'warning' : 'default'} onPress={() => setStatus('LOW')} />
          <MetricCard label="Out of stock" value={o.outOfStockPositions} tone={o.outOfStockPositions > 0 ? 'danger' : 'default'} onPress={() => setStatus('OUT')} />
          <MetricCard label="Reserved" value={o.reservedPositions} hint={`${o.openReservations} open reservations`} />
          <MetricCard label="Transfers in transit" value={o.transfersInTransit} />
          <MetricCard label="Restricted" value={o.restrictedPositions} hint="Quarantine, damage, inspection" />
          {o.ownedValueByCurrency != null &&
            Object.entries(o.ownedValueByCurrency).map(([cur, v]) => <MetricCard key={cur} label={`Stock value (${cur})`} value={v} />)}
        </MetricGrid>
      ) : overview.status === 'loading' ? (
        <SkeletonList rows={2} label="Loading stock summary" />
      ) : null}
      {o != null && (
        <Text variant="caption" color="muted">
          Counts are item-location positions from the ledger. Low/out are positions, not items.
        </Text>
      )}

      {(canReceive || canIssue || canAdjust) && (
        <View style={styles.actions}>
          {canReceive && <Button label="Receive" icon="download" size="sm" onPress={() => navigation.navigate('InventoryStockPost', {kind: 'receive'})} />}
          {canIssue && <Button label="Issue" icon="upload" size="sm" variant="secondary" onPress={() => navigation.navigate('InventoryStockPost', {kind: 'issue'})} />}
          {canAdjust && <Button label="Adjust" icon="sliders" size="sm" variant="secondary" onPress={() => navigation.navigate('InventoryStockPost', {kind: 'adjust'})} />}
          <Button label="Scan" icon="search" size="sm" variant="ghost" onPress={() => navigation.navigate('InventoryScan')} />
          {canLedger && <Button label="Movements" icon="activity" size="sm" variant="ghost" onPress={() => navigation.navigate('InventoryMovements', undefined)} />}
        </View>
      )}

      <SearchField value={searchText} onChangeText={setSearchText} placeholder="Search item name or code" accessibilityLabel="Search stock" />
      <View style={styles.chipsWrap} accessibilityRole="radiogroup" accessibilityLabel="Stock status">
        {STATUS.map(s => (
          <Chip key={s.value} label={s.label} role="radio" selected={status === s.value} onPress={() => setStatus(s.value)} />
        ))}
      </View>

      {rows.length === 0 ? (
        list.data == null ? (
          list.status === 'loading' ? (
            <SkeletonList rows={6} label="Loading stock" />
          ) : (
            <ScreenState kind={list.status === 'denied' || list.status === 'offline' ? list.status : 'error'} message={list.error} onRetry={list.refresh} />
          )
        ) : (
          <ScreenState kind={search !== '' || status !== 'ALL' ? 'empty-search' : 'empty'} message="No stock matches." />
        )
      ) : (
        <>
          <Text variant="caption" color="secondary">
            {list.data != null && rows.length < list.data.total ? `Showing ${rows.length} of ${list.data.total}` : `${rows.length} positions`}
          </Text>
          <ListGroup>
            {rows.map(r => (
              <ListRow
                key={`${r.item.id}-${r.variant?.id ?? ''}-${r.location.id}`}
                title={`${r.item.name}${r.variant ? ` · ${r.variant.name}` : ''}`}
                subtitle={`${r.item.itemCode} · ${r.location.name} · ${qty(r.available, r.item.baseUom)} available${r.reserved !== '0' ? ` · ${r.reserved} reserved` : ''}`}
                meta={STOCK_STATUS_LABEL[r.status] ?? r.status}
                showChevron
                onPress={() => setItemId(r.item.id)}
                testID={`stock-${r.item.id}-${r.location.id}`}
              />
            ))}
          </ListGroup>
          {list.data != null && rows.length < list.data.total && (
            <Button label="Load more" variant="secondary" loading={list.status === 'loading'} onPress={() => setPage(p => p + 1)} />
          )}
        </>
      )}
      <Text variant="caption" color="muted">
        Batches, serial numbers, stock counts, assets, suppliers and purchase orders are not in Inventory yet. Transfers are created and received on the web.
      </Text>

      {itemId != null && <ItemSheet itemId={itemId} onClose={() => setItemId(null)} />}
    </ScrollView>
  );
}

function ItemSheet({itemId, onClose}: {itemId: string; onClose: () => void}): React.JSX.Element {
  const scope = useScope();
  const navigation = useNavigation<NativeStackNavigationProp<MoreStackParamList>>();
  const canIssue = useCapability('inventory.issue') === 'allowed';
  const canReceive = useCapability('inventory.receive') === 'allowed';
  const q = useScopedQuery({scope, key: ['inv', 'item', itemId], enabled: true, load: useCallback((s: AbortSignal) => loadItemStock(scope, itemId, s), [scope, itemId])});
  const d = q.data;
  const uom = d?.item.baseUom?.code ?? null;
  return (
    <Sheet title={d?.item.name ?? 'Item'} subtitle={d?.item.itemCode ?? null} onClose={onClose}>
      <ScrollView contentContainerStyle={styles.sheetBody}>
        {d == null ? (
          q.status === 'loading' ? (
            <SkeletonList rows={4} label="Loading item stock" />
          ) : (
            <ScreenState kind={q.status === 'denied' || q.status === 'offline' ? q.status : 'error'} message={q.error} onRetry={q.refresh} />
          )
        ) : (
          <>
            <MetricGrid>
              <MetricCard label="Available" value={qty(d.totals.available, uom)} />
              <MetricCard label="Physical" value={qty(d.totals.physical, uom)} />
              <MetricCard label="Reserved" value={qty(d.totals.reserved, uom)} />
              <MetricCard label="In transit" value={qty(d.totals.inTransit, uom)} />
            </MetricGrid>
            {d.item.trackingMode != null && d.item.trackingMode !== 'NONE' && (
              <Text variant="bodySm" color="secondary">{`Tracking: ${d.item.trackingMode.toLowerCase()}`}</Text>
            )}
            <Text variant="labelSm" color="secondary">
              By location
            </Text>
            {d.locations.map(l => (
              <View key={`${l.location.id}-${l.variant?.id ?? ''}`} style={styles.field}>
                <Text variant="bodySm" style={styles.flex}>{`${l.location.name}${l.variant ? ` · ${l.variant.name}` : ''}`}</Text>
                <Text variant="bodySm">{`${l.available} avail · ${l.physical} on hand${l.estimatedValue ? ` · ${l.estimatedValue} ${l.currency ?? ''}` : ''}`}</Text>
              </View>
            ))}
            {d.reservations.length > 0 && <Text variant="bodySm" color="secondary">{`${d.reservations.length} open reservation${d.reservations.length === 1 ? '' : 's'}`}</Text>}
            {d.recentMovements.length > 0 && (
              <>
                <Text variant="labelSm" color="secondary">
                  Recent movements
                </Text>
                {d.recentMovements.slice(0, 10).map(m => (
                  <Text key={m.id} variant="bodySm" color="secondary">
                    {`${new Date(m.postedAt).toLocaleDateString([], {dateStyle: 'medium'})} · ${movementLabel(m.transactionType)} · ${m.quantity} · ${m.location.name}${m.actor?.name ? ` · ${m.actor.name}` : ''}`}
                  </Text>
                ))}
              </>
            )}
            <View style={styles.actions}>
              {canReceive && (
                <Button
                  label="Receive"
                  size="sm"
                  onPress={() => {
                    onClose();
                    navigation.navigate('InventoryStockPost', {kind: 'receive', itemId: d.item.id, itemName: d.item.name});
                  }}
                />
              )}
              {canIssue && (
                <Button
                  label="Issue"
                  size="sm"
                  variant="secondary"
                  onPress={() => {
                    onClose();
                    navigation.navigate('InventoryStockPost', {kind: 'issue', itemId: d.item.id, itemName: d.item.name});
                  }}
                />
              )}
            </View>
          </>
        )}
      </ScrollView>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  content: {padding: spacing.base, gap: spacing.md, paddingBottom: spacing['2xl'], width: '100%', maxWidth: sizes.maxContent, alignSelf: 'center'},
  chips: {flexDirection: 'row', gap: spacing.xs},
  chipsWrap: {flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs},
  actions: {flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs},
  sheetBody: {padding: spacing.base, gap: spacing.sm},
  field: {flexDirection: 'row', justifyContent: 'space-between', gap: spacing.md},
  flex: {flex: 1},
});
