import {addEventListener} from '@react-native-community/netinfo';
import {useEffect, useState} from 'react';

import {isNetStateOnline} from './connectivityState';

/**
 * Device connectivity for UI decisions (offline labels, disabling online-only
 * actions). Starts `true` until NetInfo reports otherwise so a slow initial
 * report doesn't flash offline; treats `isInternetReachable === false` (captive portals)
 * as offline as well.
 */
export function useIsOnline(): boolean {
  const [online, setOnline] = useState(true);
  useEffect(() => {
    const unsubscribe = addEventListener(state => {
      setOnline(isNetStateOnline(state));
    });
    return unsubscribe;
  }, []);
  return online;
}
