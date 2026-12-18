/**
 * Root component.
 * Initialises the storage adapter for the branding cache and opens the
 * encrypted offline store (Master Prompt 05) before rendering the navigator,
 * so no screen reads offline data from the old store. All session and
 * branding state is managed by their respective singletons.
 */

import AsyncStorage from '@react-native-async-storage/async-storage';
import React, {useEffect, useState} from 'react';
import {StyleSheet, View} from 'react-native';
import {GestureHandlerRootView} from 'react-native-gesture-handler';
import {SafeAreaProvider} from 'react-native-safe-area-context';

import {configureStorage} from '../branding/BrandingCache';
import {configureThemeStorage} from '../design/theme';
import {StepUpHost} from '../features/auth/components/StepUpHost';
import {QrScanHost} from '../infrastructure/camera/QrScanHost';
import {enableEncryptedOfflineStorage} from '../infrastructure/offline/encryptedStore';
import {RootNavigator} from '../navigation';

export default function App(): React.JSX.Element {
  const [storageReady, setStorageReady] = useState(false);
  useEffect(() => {
    configureStorage(AsyncStorage);
    void configureThemeStorage(AsyncStorage, 'light');
    // Resolves (never rejects) within a few seconds; the app opens either way.
    void enableEncryptedOfflineStorage().then(() => setStorageReady(true));
  }, []);

  if (!storageReady) {
    return <View style={styles.flex} accessibilityLabel="Opening" />;
  }

  return (
    <GestureHandlerRootView style={styles.flex}>
      <SafeAreaProvider>
        <RootNavigator />
        <StepUpHost />
        <QrScanHost />
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

const styles = StyleSheet.create({
  flex: {flex: 1},
});
