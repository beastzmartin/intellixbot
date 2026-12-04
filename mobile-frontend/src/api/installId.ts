/**
 * A random marker for this install, sent as X-Device-Id so the server can tell
 * a returning phone from a new one (new-device alerts only; not a credential).
 * The app keeps no cookies, so this replaces the browser's device_id cookie.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';

const KEY = 'atmp.installId';
let cached: Promise<string> | null = null;

function randomId(): string {
  let id = '';
  while (id.length < 32) {
    id += Math.random().toString(36).slice(2);
  }
  return id.slice(0, 32);
}

async function load(): Promise<string> {
  const fresh = randomId();
  try {
    const stored = await AsyncStorage.getItem(KEY);
    if (stored != null) {
      return stored;
    }
    await AsyncStorage.setItem(KEY, fresh);
  } catch {
    // Storage unavailable: keep one id for this run rather than block the request.
  }
  return fresh;
}

export function getInstallId(): Promise<string> {
  cached ??= load();
  return cached;
}
