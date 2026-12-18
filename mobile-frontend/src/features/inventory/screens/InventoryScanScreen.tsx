/**
 * Universal scanner (Master Prompt 05). Camera (expo-camera, asked only when the person taps "Use
 * camera"), handheld keyboard-wedge scanners and typing all feed the same server lookup. A scan only
 * finds things: nothing is posted, nothing is opened from a link, nothing is created.
 */

import {useNavigation} from '@react-navigation/native';
import type {NativeStackNavigationProp} from '@react-navigation/native-stack';
import {CameraView, useCameraPermissions, type BarcodeType} from 'expo-camera';
import React, {useCallback, useMemo, useRef, useState} from 'react';
import {Linking, ScrollView, StyleSheet, View} from 'react-native';

import {Button} from '../../../design/components/Button';
import {Chip} from '../../../design/components/Chip';
import {StatusTag} from '../../../design/components/StatusTag';
import {Text} from '../../../design/components/Text';
import {TextField} from '../../../design/components/TextField';
import {radius, spacing, useTheme} from '../../../design/theme';
import {triggerHaptic} from '../../../infrastructure/haptics/hapticsAdapter';
import {useIsOnline} from '../../../infrastructure/offline/useConnectivity';
import type {MoreStackParamList} from '../../../navigation/types';
import {useScope} from '../../workspaces';
import {resolveScan} from '../api';
import {createScanDebouncer, formatQty} from '../logic';
import type {ScanCandidate, ScanContext, ScanResult} from '../schemas';

/** Formats expo-camera 16 documents; the app does not promise any other. */
const BARCODE_TYPES: BarcodeType[] = ['qr', 'ean13', 'ean8', 'upc_a', 'upc_e', 'code128', 'code39', 'code93', 'itf14', 'codabar', 'datamatrix', 'pdf417', 'aztec'];

const CONTEXTS: ReadonlyArray<{key: ScanContext; label: string}> = [
  {key: 'IDENTIFY', label: 'Identify'},
  {key: 'MATERIAL_REQUEST', label: 'Requesting'},
  {key: 'RECEIVE', label: 'Receiving'},
  {key: 'ISSUE', label: 'Issuing'},
  {key: 'COUNT', label: 'Counting'},
  {key: 'LOCATION_SELECT', label: 'Pick location'},
];

const STATUS_TEXT: Record<ScanResult['status'], string> = {
  RESOLVED: 'Found',
  AMBIGUOUS: 'Several matches',
  UNKNOWN: 'Not found',
  INVALID: 'Not a readable code',
  EXTERNAL_URL: 'Web link',
};

export function InventoryScanScreen(): React.JSX.Element {
  const scope = useScope();
  const tokens = useTheme();
  const navigation = useNavigation<NativeStackNavigationProp<MoreStackParamList>>();
  const online = useIsOnline();
  const [context, setContext] = useState<ScanContext>('IDENTIFY');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{code: string; data: ScanResult | null; error: string | null} | null>(null);
  const [chosen, setChosen] = useState<string | null>(null);
  const [camera, setCamera] = useState(false);
  const [torch, setTorch] = useState(false);
  const [permission, requestPermission] = useCameraPermissions();
  const debounce = useMemo(() => createScanDebouncer(), []);
  const abortRef = useRef<AbortController | null>(null);

  const lookup = useCallback(
    async (raw: string) => {
      const value = raw.trim();
      if (!value) {
        return;
      }
      abortRef.current?.abort();
      const ac = new AbortController();
      abortRef.current = ac;
      setBusy(true);
      setChosen(null);
      const r = await resolveScan(scope, value, context, ac.signal);
      if (ac.signal.aborted || r == null) {
        return;
      }
      setBusy(false);
      setCode('');
      if (r.ok) {
        setResult({code: value, data: r.data, error: null});
        const only = r.data.candidates.length === 1 ? r.data.candidates[0] : undefined;
        if (only) {
          setChosen(only.id);
        }
        triggerHaptic(r.data.status === 'RESOLVED' ? 'success' : 'warning');
      } else {
        setResult({
          code: value,
          data: null,
          error: r.isNetworkError ? 'No connection. Checking a code needs the server; nothing was saved.' : r.problem.detail ?? 'The code could not be checked.',
        });
        triggerHaptic('error');
      }
    },
    [scope, context],
  );

  const startCamera = async (): Promise<void> => {
    const p = permission?.granted ? permission : await requestPermission();
    if (p.granted) {
      setCamera(true);
    }
  };

  return (
    <ScrollView style={{backgroundColor: tokens.canvas}} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      <Text variant="bodySm" color="secondary">
        Scan or type a barcode, SKU, label, location or document number. Scanning only finds things; you choose what happens next.
      </Text>
      <View style={styles.chips} accessibilityRole="radiogroup" accessibilityLabel="What are you scanning for?">
        {CONTEXTS.map(c => (
          <Chip key={c.key} label={c.label} selected={context === c.key} role="radio" onPress={() => setContext(c.key)} />
        ))}
      </View>
      {context === 'COUNT' && <Text variant="bodySm" color="secondary">Counting mode never shows stock quantities, so counts stay blind.</Text>}

      <TextField
        label="Code"
        value={code}
        onChangeText={setCode}
        autoCapitalize="characters"
        autoCorrect={false}
        maxLength={256}
        returnKeyType="search"
        onSubmitEditing={() => void lookup(code)}
        hint={online ? 'A handheld scanner types here and presses Enter.' : 'You are offline. Looking up a code needs a connection.'}
      />
      <Button label="Look up" loading={busy} disabled={!code.trim() || busy} onPress={() => void lookup(code)} fullWidth />

      {!camera ? (
        <Button label="Use camera" icon="eye" variant="secondary" onPress={() => void startCamera()} fullWidth />
      ) : (
        <View style={[styles.cameraBox, {borderColor: tokens.hairline}]}>
          <CameraView
            style={styles.camera}
            facing="back"
            enableTorch={torch}
            barcodeScannerSettings={{barcodeTypes: BARCODE_TYPES}}
            onBarcodeScanned={busy ? undefined : e => (debounce(e.data) ? void lookup(e.data) : undefined)}
            accessibilityLabel="Camera viewfinder for scanning codes"
          />
          <View style={styles.cameraActions}>
            <Button label={torch ? 'Torch off' : 'Torch on'} size="sm" variant="secondary" onPress={() => setTorch(t => !t)} />
            <Button label="Stop camera" size="sm" variant="secondary" onPress={() => setCamera(false)} />
          </View>
        </View>
      )}
      {permission != null && !permission.granted && !permission.canAskAgain && (
        <View style={styles.row}>
          <Text variant="bodySm" color="secondary" style={styles.flex}>Camera access is off for this app. You can still type or use a handheld scanner.</Text>
          <Button label="Settings" size="sm" variant="ghost" onPress={() => void Linking.openSettings()} />
        </View>
      )}

      {result && (
        <View style={[styles.card, {backgroundColor: tokens.surface, borderColor: tokens.hairline}]} accessibilityLiveRegion="polite">
          <View style={styles.row}>
            <Text variant="labelSm" color="secondary" numberOfLines={1} style={styles.flex}>
              Scanned {result.code.length > 40 ? `${result.code.slice(0, 40)}…` : result.code}
            </Text>
            {result.data && <StatusTag label={STATUS_TEXT[result.data.status]} semantic={result.data.status === 'RESOLVED' ? 'success' : result.data.status === 'AMBIGUOUS' || result.data.status === 'EXTERNAL_URL' ? 'warning' : 'neutral'} />}
          </View>
          {result.error != null && <Text variant="bodyMd" color="danger">{result.error}</Text>}
          {result.data?.status === 'EXTERNAL_URL' && (
            <Text variant="bodyMd">This is a web link{result.data.host ? ` to ${result.data.host}` : ''}, not an IntellixBot code. It was not opened.</Text>
          )}
          {result.data?.status === 'INVALID' && <Text variant="bodyMd">This text is not a code the app can read.</Text>}
          {result.data?.status === 'UNKNOWN' && <Text variant="bodyMd">Nothing you can see in this workspace uses this code. Nothing was created.</Text>}
          {result.data?.status === 'AMBIGUOUS' && <Text variant="bodyMd" color="warning">This code matches more than one thing. Choose the right one.</Text>}
          {result.data?.candidates.map(c => (
            <Candidate
              key={`${c.kind}:${c.id}`}
              c={c}
              selectable={(result.data?.candidates.length ?? 0) > 1}
              selected={chosen === c.id}
              onSelect={() => setChosen(c.id)}
              onAction={action => {
                if (action === 'OPEN_MATERIAL_REQUEST') {
                  navigation.navigate('InventoryMaterialRequest', {requestId: c.id, reference: c.code});
                } else if (action === 'REQUEST_MATERIAL') {
                  navigation.navigate('InventoryNewRequest', {itemId: c.itemId ?? c.id, itemName: c.name});
                }
              }}
            />
          ))}
        </View>
      )}
    </ScrollView>
  );
}

const ACTION_LABEL: Record<string, string> = {REQUEST_MATERIAL: 'Request this', OPEN_MATERIAL_REQUEST: 'Open request'};

function Candidate({c, selectable, selected, onSelect, onAction}: {c: ScanCandidate; selectable: boolean; selected: boolean; onSelect: () => void; onAction: (a: string) => void}): React.JSX.Element {
  const tokens = useTheme();
  const actions = c.actions.filter(a => ACTION_LABEL[a] != null);
  return (
    <View style={[styles.candidate, {borderColor: selected ? tokens.brandPrimary : tokens.hairline}]}>
      <Text variant="labelLg">{c.name}</Text>
      <Text variant="bodySm" color="secondary">
        {c.kind.replace(/_/g, ' ').toLowerCase()} · {c.code}
      </Text>
      {c.restrictions.includes('ARCHIVED') && <Text variant="bodySm" color="warning">Archived: it can be viewed but not used.</Text>}
      {c.availability != null && (
        <Text variant="bodyMd">
          Available now: {formatQty(c.availability.available)} {c.availability.uom}
          {c.availability.locations.length > 0 ? ` — ${c.availability.locations.slice(0, 2).map(l => `${formatQty(l.available)} at ${l.name}`).join(', ')}` : ''}
        </Text>
      )}
      {selectable && !selected ? (
        <Button label="Choose" size="sm" variant="secondary" onPress={onSelect} />
      ) : (
        actions.length > 0 && (
          <View style={styles.row}>
            {actions.map(a => (
              <Button key={a} label={ACTION_LABEL[a] ?? a} size="sm" variant="secondary" onPress={() => onAction(a)} />
            ))}
          </View>
        )
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  content: {padding: spacing.base, gap: spacing.md, width: '100%', maxWidth: 640, alignSelf: 'center', paddingBottom: spacing['3xl']},
  chips: {flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm},
  cameraBox: {borderWidth: 1, borderRadius: radius.lg, overflow: 'hidden'},
  camera: {height: 280},
  cameraActions: {flexDirection: 'row', justifyContent: 'space-between', padding: spacing.sm},
  card: {borderWidth: 1, borderRadius: radius.lg, padding: spacing.md, gap: spacing.sm},
  candidate: {borderWidth: 1, borderRadius: radius.md, padding: spacing.md, gap: spacing.xs},
  row: {flexDirection: 'row', alignItems: 'center', gap: spacing.sm, flexWrap: 'wrap'},
  flex: {flex: 1},
});
