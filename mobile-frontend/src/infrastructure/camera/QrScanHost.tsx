/**
 * Root-mounted camera sheet for QR scans requested through `qrScanBroker` (attendance kiosk codes).
 *
 * Asks for camera access only when a scan is requested, reads QR codes only, and hands the first readable
 * value back. It never opens links or acts on the code itself: the attendance flow sends the token to the
 * server, which verifies the signed kiosk code.
 */

import {CameraView, useCameraPermissions} from 'expo-camera';
import React, {useEffect, useRef, useState} from 'react';
import {Linking, StyleSheet, View} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';

import {Button} from '../../design/components/Button';
import {Modal} from '../../design/components/Modal';
import {Text} from '../../design/components/Text';
import {radius, spacing, useTheme} from '../../design/theme';

import {qrScanBroker, type QrScanRequest} from './qrScanBroker';

export function QrScanHost(): React.JSX.Element | null {
  const [request, setRequest] = useState<QrScanRequest | null>(() => qrScanBroker.current());

  useEffect(() => {
    const detach = qrScanBroker.attachHost();
    const unsub = qrScanBroker.subscribe(setRequest);
    return () => {
      unsub();
      detach();
    };
  }, []);

  if (request == null) {
    return null;
  }
  return <QrScanSheet key={request.id} title={request.title} />;
}

function QrScanSheet({title}: {title: string}): React.JSX.Element {
  const tokens = useTheme();
  const insets = useSafeAreaInsets();
  const [permission, requestPermission] = useCameraPermissions();
  const [torch, setTorch] = useState(false);
  const asked = useRef(false);
  const done = useRef(false);

  useEffect(() => {
    if (permission == null || permission.granted || asked.current) {
      return;
    }
    asked.current = true;
    if (!permission.canAskAgain) {
      return;
    }
    void requestPermission().then(p => {
      if (!p.granted) {
        qrScanBroker.finish({kind: 'denied', permanent: !p.canAskAgain});
      }
    });
  }, [permission, requestPermission]);

  const cancel = (): void => qrScanBroker.finish({kind: 'cancelled'});
  const blocked = permission != null && !permission.granted && !permission.canAskAgain;

  return (
    <Modal visible presentationStyle="fullScreen" animationType="slide" onRequestClose={cancel}>
      <View style={[styles.root, {backgroundColor: tokens.canvas, paddingTop: insets.top, paddingBottom: insets.bottom}]}>
        <View style={styles.header}>
          <Text variant="headingMd" accessibilityRole="header">
            {title}
          </Text>
          <Text variant="bodySm" color="secondary">
            Point the camera at the QR code shown at your workplace.
          </Text>
        </View>

        {permission?.granted === true ? (
          <View style={[styles.cameraBox, {borderColor: tokens.hairline}]}>
            <CameraView
              style={styles.camera}
              facing="back"
              enableTorch={torch}
              barcodeScannerSettings={{barcodeTypes: ['qr']}}
              onBarcodeScanned={e => {
                if (!done.current && typeof e.data === 'string' && e.data.trim() !== '') {
                  done.current = true;
                  qrScanBroker.scanned(e.data);
                }
              }}
              accessibilityLabel="Camera viewfinder for scanning the attendance QR code"
            />
          </View>
        ) : blocked ? (
          <View style={styles.message}>
            <Text variant="bodyMd">Camera access is off for IntellixBot. Turn it on in Settings to scan, or enter the kiosk code by hand.</Text>
            <Button label="Open Settings" variant="secondary" onPress={() => void Linking.openSettings()} fullWidth />
          </View>
        ) : (
          <View style={styles.message}>
            <Text variant="bodyMd" color="secondary">
              Waiting for camera access…
            </Text>
          </View>
        )}

        <View style={styles.actions}>
          {permission?.granted === true && (
            <Button label={torch ? 'Torch off' : 'Torch on'} variant="secondary" onPress={() => setTorch(t => !t)} />
          )}
          <Button label="Cancel" variant="ghost" onPress={cancel} />
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: {flex: 1, paddingHorizontal: spacing.lg, gap: spacing.md},
  header: {gap: spacing.xs, paddingTop: spacing.md},
  cameraBox: {flex: 1, borderWidth: 1, borderRadius: radius.lg, overflow: 'hidden', maxHeight: 480},
  camera: {flex: 1},
  message: {flex: 1, justifyContent: 'center', gap: spacing.md},
  actions: {flexDirection: 'row', justifyContent: 'space-between', paddingVertical: spacing.sm},
});
