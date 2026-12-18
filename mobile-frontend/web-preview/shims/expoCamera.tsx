/**
 * Web preview stand-in for expo-camera. The preview cannot scan: it reports camera access as
 * unavailable so the Scan screen falls back to typing, and it never pretends a code was read.
 * Preview only; the native app uses the real module.
 */
import React from 'react';
import {Text, View} from 'react-native';

export type BarcodeType = string;

const DENIED = {granted: false, canAskAgain: false, status: 'denied', expires: 'never'} as const;

export function useCameraPermissions(): [typeof DENIED, () => Promise<typeof DENIED>, () => Promise<typeof DENIED>] {
  return [DENIED, async () => DENIED, async () => DENIED];
}

export function CameraView(): React.JSX.Element {
  return (
    <View style={{padding: 16}}>
      <Text>Camera scanning runs in the phone app. In this preview, type the code instead.</Text>
    </View>
  );
}
