import {addEventListener} from '@react-native-community/netinfo';
import {useEffect, useState} from 'react';

/**
 * Device connectivity for UI decisions (offline labels, disabling online-only
 * actions). `true` until NetInfo reports otherwise, so a slow first report
 * never blocks an action; the server request itself remains the final word.
 */
export function useIsOnline(): boolean {
  const [online, setOnline] = useState(true);
  useEffect(() => {
    const unsubscribe = addEventListener(state => {
      setOnline(state.isConnected !== false);
    });
    return unsubscribe;
  }, []);
  return online;
}
