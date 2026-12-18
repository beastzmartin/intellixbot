/**
 * New material request (Master Prompt 05). Works offline from the last fetched stores and items:
 * the request is saved on the phone and created and sent for approval when the server is reached,
 * under the approval rules in force at that moment. No request number is shown until the server
 * gives one.
 */

import type {RouteProp} from '@react-navigation/native';
import {useNavigation, useRoute} from '@react-navigation/native';
import type {NativeStackNavigationProp} from '@react-navigation/native-stack';
import React, {useCallback, useEffect, useState} from 'react';
import {ScrollView, StyleSheet, View} from 'react-native';

import {Button} from '../../../design/components/Button';
import {Chip} from '../../../design/components/Chip';
import {ListRow} from '../../../design/components/ListRow';
import {Text} from '../../../design/components/Text';
import {TextField} from '../../../design/components/TextField';
import {spacing, useTheme} from '../../../design/theme';
import {useCachedScopedQuery} from '../../../infrastructure/offline/useCachedScopedQuery';
import {useIsOnline} from '../../../infrastructure/offline/useConnectivity';
import type {MoreStackParamList} from '../../../navigation/types';
import {useScope} from '../../workspaces';
import {fetchStockLocations, searchItems} from '../api';
import {queueInventoryCommand} from '../hooks';
import {isValidQuantity} from '../logic';
import {LocationListSchema} from '../schemas';

interface Line {
  itemId: string;
  name: string;
  quantity: string;
}

export function NewMaterialRequestScreen(): React.JSX.Element {
  const scope = useScope();
  const tokens = useTheme();
  const navigation = useNavigation<NativeStackNavigationProp<MoreStackParamList>>();
  const online = useIsOnline();
  const {params} = useRoute<RouteProp<MoreStackParamList, 'InventoryNewRequest'>>();
  const locations = useCachedScopedQuery({
    scope,
    key: ['inventory-locations'],
    enabled: true,
    namespace: 'inventory-locations',
    schema: LocationListSchema,
    load: useCallback((signal: AbortSignal) => fetchStockLocations(scope, signal), [scope]),
  });
  const stores = (locations.data ?? []).filter(l => l.isStockHolding && l.status !== 'ARCHIVED');
  const [source, setSource] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [found, setFound] = useState<ReadonlyArray<{id: string; name: string; itemCode: string}>>([]);
  const [lines, setLines] = useState<Line[]>(params?.itemId ? [{itemId: params.itemId, name: params.itemName ?? 'Item', quantity: '1'}] : []);
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (source == null && stores[0]) {
      setSource(stores[0].id);
    }
  }, [source, stores]);

  useEffect(() => {
    if (search.trim().length < 2 || !online) {
      setFound([]);
      return;
    }
    const ac = new AbortController();
    const t = setTimeout(() => {
      void searchItems(scope, search.trim(), ac.signal).then(r => r != null && r.ok && setFound(r.data.items.filter(i => i.status !== 'ARCHIVED')));
    }, 300);
    return () => {
      clearTimeout(t);
      ac.abort();
    };
  }, [scope, search, online]);

  const valid = source != null && lines.length > 0 && lines.every(l => isValidQuantity(l.quantity));

  const save = async (): Promise<void> => {
    if (!valid || source == null) {
      return;
    }
    setSaving(true);
    await queueInventoryCommand(scope, {
      commandType: 'MATERIAL_REQUEST_CREATE',
      body: {sourceLocationId: source, reason: reason.trim() || undefined, lines: lines.map(l => ({itemId: l.itemId, quantity: l.quantity.trim()})), submit: true},
      summary: `Request ${lines.map(l => `${l.quantity.trim()} × ${l.name}`).join(', ')}`,
    });
    setSaving(false);
    navigation.navigate('InventoryOfflineWork');
  };

  return (
    <ScrollView style={{backgroundColor: tokens.canvas}} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      {locations.stale && <Text variant="bodySm" color="warning">Using the store list saved on this phone.</Text>}
      <Text variant="labelMd">From store</Text>
      <View style={styles.row}>
        {stores.map(l => (
          <Chip key={l.id} label={l.name} selected={source === l.id} role="radio" onPress={() => setSource(l.id)} />
        ))}
        {stores.length === 0 && <Text variant="bodySm" color="secondary">No stores available{online ? '' : ' offline yet'}.</Text>}
      </View>

      <TextField label="Add an item" value={search} onChangeText={setSearch} placeholder="Name or code" hint={online ? null : 'Item search needs a connection. Scan or open an item while online to add it.'} />
      {found.map(i => (
        <ListRow
          key={i.id}
          title={i.name}
          subtitle={i.itemCode}
          onPress={() => {
            if (!lines.some(l => l.itemId === i.id)) {
              setLines(ls => [...ls, {itemId: i.id, name: i.name, quantity: '1'}]);
            }
            setSearch('');
            setFound([]);
          }}
        />
      ))}

      {lines.map((l, idx) => (
        <View key={l.itemId} style={styles.row}>
          <Text variant="bodyMd" style={styles.flex} numberOfLines={2}>{l.name}</Text>
          <View style={styles.qty}>
            <TextField
              accessibilityLabel={`Quantity of ${l.name}`}
              value={l.quantity}
              keyboardType="decimal-pad"
              onChangeText={v => setLines(ls => ls.map((x, j) => (j === idx ? {...x, quantity: v} : x)))}
              error={isValidQuantity(l.quantity) ? null : 'Check'}
            />
          </View>
          <Button label="Remove" size="sm" variant="ghost" onPress={() => setLines(ls => ls.filter((_, j) => j !== idx))} />
        </View>
      ))}

      <TextField label="Reason (optional)" value={reason} onChangeText={setReason} maxLength={500} />
      <Text variant="bodySm" color="secondary">
        Quantities are in each item&apos;s base unit. The request is saved on this phone and sent for approval when you are online.
      </Text>
      <Button label="Save and send" loading={saving} disabled={!valid || saving} onPress={() => void save()} fullWidth />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: {padding: spacing.base, gap: spacing.md, width: '100%', maxWidth: 640, alignSelf: 'center', paddingBottom: spacing['3xl']},
  row: {flexDirection: 'row', alignItems: 'center', gap: spacing.sm, flexWrap: 'wrap'},
  flex: {flex: 1},
  qty: {width: 96},
});
