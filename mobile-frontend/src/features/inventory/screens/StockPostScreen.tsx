/**
 * Receive / Issue / Adjust stock — Mobile Part 16 (B8/B9/B19/B31).
 *
 * Posts one line through the existing ledger commands (StockReceiptDto / StockIssueDto / StockAdjustmentDto)
 * in the item's base unit. Duplicate protection: one idempotency key per entry, reused when the same entry
 * is sent again (timeouts, double taps); any change to the entry gets a new key. Available stock, negative
 * stock, location access, tracking and valuation rules are all decided by the server; nothing is posted
 * offline. Batch/serial items are refused by the server (not in Inventory yet) with a clear message.
 */

import type {NativeStackScreenProps} from '@react-navigation/native-stack';
import React, {useCallback, useEffect, useRef, useState} from 'react';
import {ScrollView, StyleSheet, Switch, View} from 'react-native';

import {useCapability} from '../../../access/usePermission';
import {useScopedQuery} from '../../../api/scoped';
import {Button} from '../../../design/components/Button';
import {Chip} from '../../../design/components/Chip';
import {ListGroup, ListRow} from '../../../design/components/ListRow';
import {ScreenState} from '../../../design/components/ScreenState';
import {Text} from '../../../design/components/Text';
import {TextField} from '../../../design/components/TextField';
import {radius, sizes, spacing, useTheme} from '../../../design/theme';
import {generateUuidV4} from '../../../infrastructure/offline';
import {useIsOnline} from '../../../infrastructure/offline/useConnectivity';
import type {MoreStackParamList} from '../../../navigation/types';
import {useScope} from '../../workspaces';
import {fetchStockLocations, resolveScan, searchItems} from '../api';
import {postStock, postingBody, type PostDraft} from '../stock/api';
import {isZeroCost, POST_TITLE, REASONS, stockErrorMessage, validCost, validQuantity, type PostKind} from '../stock/logic';

type Props = NativeStackScreenProps<MoreStackParamList, 'InventoryStockPost'>;

const CAPABILITY: Record<PostKind, 'inventory.receive' | 'inventory.issue' | 'inventory.adjust'> = {receive: 'inventory.receive', issue: 'inventory.issue', adjust: 'inventory.adjust'};

export function StockPostScreen({route, navigation}: Props): React.JSX.Element {
  const kind = route.params.kind;
  const scope = useScope();
  const tokens = useTheme();
  const online = useIsOnline();
  const allowed = useCapability(CAPABILITY[kind]) === 'allowed';

  const [item, setItem] = useState<{id: string; name: string} | null>(route.params.itemId ? {id: route.params.itemId, name: route.params.itemName ?? 'Item'} : null);
  const [itemSearch, setItemSearch] = useState('');
  const [itemResults, setItemResults] = useState<Array<{id: string; name: string; itemCode: string}>>([]);
  const [code, setCode] = useState('');
  const [codeMessage, setCodeMessage] = useState<string | null>(null);
  const [locationId, setLocationId] = useState<string | null>(null);
  const [quantity, setQuantity] = useState('');
  const [unitCost, setUnitCost] = useState('');
  const [zeroConfirmed, setZeroConfirmed] = useState(false);
  const [reasonCode, setReasonCode] = useState(REASONS[kind][0]?.code ?? 'OTHER');
  const [direction, setDirection] = useState<'INCREASE' | 'DECREASE'>('DECREASE');
  const [reference, setReference] = useState('');
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [posted, setPosted] = useState<string | null>(null);
  const attempt = useRef<{key: string; fingerprint: string} | null>(null);

  const locations = useScopedQuery({scope, key: ['inv', 'locations'], enabled: allowed, load: useCallback((s: AbortSignal) => fetchStockLocations(scope, s), [scope])});
  const stockHolding = (locations.data ?? []).filter(l => l.isStockHolding && (l.status == null || l.status === 'ACTIVE'));
  useEffect(() => {
    const only = stockHolding.length === 1 ? stockHolding[0] : undefined;
    if (locationId == null && only != null) {
      setLocationId(only.id);
    }
  }, [locationId, stockHolding]);

  // Item search: server-side, debounced.
  useEffect(() => {
    const q = itemSearch.trim();
    if (q.length < 2 || item != null) {
      setItemResults([]);
      return;
    }
    const controller = new AbortController();
    const t = setTimeout(() => {
      void searchItems(scope, q, controller.signal).then(r => {
        if (r != null && r.ok) {
          setItemResults(r.data.items.filter(i => i.status == null || i.status === 'ACTIVE'));
        }
      });
    }, 300);
    return () => {
      clearTimeout(t);
      controller.abort();
    };
  }, [itemSearch, item, scope]);

  const lookUpCode = async (): Promise<void> => {
    const c = code.trim();
    if (c === '') {
      return;
    }
    setCodeMessage(null);
    const r = await resolveScan(scope, c, kind === 'receive' ? 'RECEIVE' : kind === 'issue' ? 'ISSUE' : 'IDENTIFY', undefined);
    if (r == null) {
      return;
    }
    if (!r.ok) {
      setCodeMessage(r.problem.detail ?? 'That code could not be looked up.');
      return;
    }
    const hit = r.data.candidates.find(x => x.kind === 'ITEM' || x.kind === 'VARIANT');
    if (r.data.status === 'RESOLVED' && hit != null) {
      setItem({id: hit.itemId ?? hit.id, name: hit.name});
      setCode('');
    } else {
      setCodeMessage(r.data.status === 'AMBIGUOUS' ? 'That code matches more than one item. Search by name instead.' : 'No item has that code.');
    }
  };

  if (!allowed) {
    return <ScreenState kind="denied" message={`${POST_TITLE[kind]} needs the matching inventory permission in this workspace.`} />;
  }

  const qtyError = quantity === '' ? null : validQuantity(quantity);
  const costError = validCost(unitCost);
  const showCost = kind === 'receive' || (kind === 'adjust' && direction === 'INCREASE');
  const needsZeroConfirm = showCost && unitCost.trim() !== '' && isZeroCost(unitCost);
  const notesMissing = kind === 'adjust' && notes.trim() === '';
  const ready =
    online && !busy && item != null && locationId != null && quantity !== '' && qtyError == null && costError == null && (!needsZeroConfirm || zeroConfirmed) && !notesMissing;

  const submit = async (): Promise<void> => {
    if (!ready || item == null || locationId == null) {
      return;
    }
    const draftWithoutKey: Omit<PostDraft, 'idempotencyKey'> = {
      kind,
      locationId,
      reasonCode,
      itemId: item.id,
      quantity,
      unitCost: showCost ? unitCost : undefined,
      zeroCostConfirmed: needsZeroConfirm ? zeroConfirmed : undefined,
      direction: kind === 'adjust' ? direction : undefined,
      reference,
      notes,
    };
    const fingerprint = JSON.stringify(postingBody({...draftWithoutKey, idempotencyKey: ''}));
    if (attempt.current == null || attempt.current.fingerprint !== fingerprint) {
      attempt.current = {key: `mob-${generateUuidV4()}`, fingerprint};
    }
    setBusy(true);
    setError(null);
    const w = await postStock(scope, {...draftWithoutKey, idempotencyKey: attempt.current.key});
    setBusy(false);
    if (!w.stillCurrent) {
      return;
    }
    if (w.result.ok) {
      const ref = w.result.data.reference ?? w.result.data.id ?? '';
      setPosted(`${w.result.data.idempotentReplay ? 'Already posted' : 'Posted'}${ref ? ` · ${ref}` : ''}`);
      attempt.current = null;
    } else {
      setError(stockErrorMessage(w.result.problem.code, w.result.problem.detail));
    }
  };

  const reset = (): void => {
    setPosted(null);
    setQuantity('');
    setUnitCost('');
    setZeroConfirmed(false);
    setReference('');
    setNotes('');
    if (!route.params.itemId) {
      setItem(null);
      setItemSearch('');
    }
  };

  if (posted != null) {
    return (
      <View style={[styles.done, {backgroundColor: tokens.canvas}]}>
        <Text variant="headingSm">{posted}</Text>
        <Text variant="bodySm" color="secondary">
          The ledger shows this movement now. Balances update from the server.
        </Text>
        <Button label="Post another" onPress={reset} />
        <Button label="Done" variant="secondary" onPress={() => navigation.goBack()} />
      </View>
    );
  }

  return (
    <ScrollView style={{backgroundColor: tokens.canvas}} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      {!online && (
        <View style={[styles.banner, {backgroundColor: tokens.surfaceTertiary}]}>
          <Text variant="bodySm">You are offline. Stock can only be posted online, so the server can check the balance.</Text>
        </View>
      )}

      <Text variant="labelSm" color="secondary">
        Item
      </Text>
      {item != null ? (
        <View style={styles.row}>
          <Text variant="bodyMd" style={styles.flex}>
            {item.name}
          </Text>
          {!route.params.itemId && <Button label="Change" variant="ghost" size="sm" onPress={() => setItem(null)} />}
        </View>
      ) : (
        <>
          <TextField label="Scan or type a code" value={code} onChangeText={setCode} onSubmitEditing={() => void lookUpCode()} returnKeyType="search" autoCapitalize="none" hint="A handheld scanner types here. For the camera, use Scan." />
          {codeMessage != null && (
            <Text variant="bodySm" color="danger">
              {codeMessage}
            </Text>
          )}
          <TextField label="Or search by name" value={itemSearch} onChangeText={setItemSearch} placeholder="At least 2 letters" />
          {itemResults.length > 0 && (
            <ListGroup>
              {itemResults.map(i => (
                <ListRow key={i.id} title={i.name} subtitle={i.itemCode} onPress={() => setItem({id: i.id, name: i.name})} />
              ))}
            </ListGroup>
          )}
        </>
      )}

      <Text variant="labelSm" color="secondary">
        Location
      </Text>
      {locations.data == null ? (
        <Text variant="bodySm" color="secondary">
          {locations.status === 'loading' ? 'Loading locations…' : 'Locations could not be loaded.'}
        </Text>
      ) : stockHolding.length === 0 ? (
        <Text variant="bodySm" color="secondary">
          No stock-holding locations you can use.
        </Text>
      ) : (
        <View style={styles.chips} accessibilityRole="radiogroup" accessibilityLabel="Location">
          {stockHolding.map(l => (
            <Chip key={l.id} label={l.name} role="radio" selected={locationId === l.id} onPress={() => setLocationId(l.id)} />
          ))}
        </View>
      )}

      {kind === 'adjust' && (
        <View style={styles.chips} accessibilityRole="radiogroup" accessibilityLabel="Direction">
          <Chip label="Decrease" role="radio" selected={direction === 'DECREASE'} onPress={() => setDirection('DECREASE')} />
          <Chip label="Increase" role="radio" selected={direction === 'INCREASE'} onPress={() => setDirection('INCREASE')} />
        </View>
      )}

      <TextField label="Quantity (base unit)" value={quantity} onChangeText={setQuantity} keyboardType="decimal-pad" error={qtyError} />

      {showCost && (
        <>
          <TextField
            label="Unit cost (if known)"
            value={unitCost}
            onChangeText={setUnitCost}
            keyboardType="decimal-pad"
            error={costError}
            hint="Some workspaces require it. Unknown cost is never recorded as zero."
          />
          {needsZeroConfirm && (
            <View style={styles.row}>
              <Text variant="bodySm" style={styles.flex}>
                This stock is genuinely free (zero cost)
              </Text>
              <Switch value={zeroConfirmed} onValueChange={setZeroConfirmed} accessibilityLabel="Confirm zero cost" />
            </View>
          )}
        </>
      )}

      <Text variant="labelSm" color="secondary">
        Reason
      </Text>
      <View style={styles.chips} accessibilityRole="radiogroup" accessibilityLabel="Reason">
        {REASONS[kind].map(r => (
          <Chip key={r.code} label={r.label} role="radio" selected={reasonCode === r.code} onPress={() => setReasonCode(r.code)} />
        ))}
      </View>

      {kind !== 'adjust' && (
        <TextField
          label={kind === 'receive' ? 'Supplier or document reference' : 'Given to (person, team or job)'}
          value={reference}
          onChangeText={setReference}
          maxLength={kind === 'receive' ? 120 : 160}
        />
      )}
      <TextField
        label={kind === 'adjust' ? 'Why (required)' : 'Notes'}
        value={notes}
        onChangeText={setNotes}
        multiline
        maxLength={1000}
        error={kind === 'adjust' && notes === '' ? null : notesMissing ? 'Explain the adjustment.' : null}
      />

      {error != null && (
        <Text variant="bodySm" color="danger" accessibilityLiveRegion="polite">
          {error}
        </Text>
      )}
      <Button label={POST_TITLE[kind]} size="lg" loading={busy} disabled={!ready} onPress={() => void submit()} />
      <Text variant="caption" color="muted">
        Posted entries cannot be edited. Corrections are made by a reversal on the web, which keeps the history.
      </Text>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: {padding: spacing.base, gap: spacing.sm, paddingBottom: spacing['2xl'], width: '100%', maxWidth: sizes.maxContent, alignSelf: 'center'},
  chips: {flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs},
  row: {flexDirection: 'row', alignItems: 'center', gap: spacing.sm},
  flex: {flex: 1},
  banner: {padding: spacing.md, borderRadius: radius.md},
  done: {flex: 1, padding: spacing.base, gap: spacing.md, justifyContent: 'center'},
});
