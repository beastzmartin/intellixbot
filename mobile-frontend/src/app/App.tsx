/**
 * Root component.
 * Initialises the storage adapter for the branding cache, then renders the
 * navigator. All session and branding state is managed by their respective
 * singletons; App itself holds no state.
 */

import AsyncStorage from '@react-native-async-storage/async-storage';
import React, {useEffect} from 'react';
import {StyleSheet} from 'react-native';
import {GestureHandlerRootView} from 'react-native-gesture-handler';
import {SafeAreaProvider} from 'react-native-safe-area-context';

import {configureStorage} from '../branding/BrandingCache';
import {configureThemeStorage} from '../design/theme';
import {StepUpHost} from '../features/auth/components/StepUpHost';
import {RootNavigator} from '../navigation';

export default function App(): React.JSX.Element {
  useEffect(() => {
    configureStorage(AsyncStorage);
    void configureThemeStorage(AsyncStorage, 'light');
  }, []);

  return (
    <GestureHandlerRootView style={styles.flex}>
      <SafeAreaProvider>
        <RootNavigator />
        <StepUpHost />
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

const styles = StyleSheet.create({
  flex: {flex: 1},
});
