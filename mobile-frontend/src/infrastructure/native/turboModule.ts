import * as ReactNative from 'react-native';

interface TurboModuleRegistryLike {
  get?: (name: string) => unknown;
}

/**
 * Safely queries React Native's `TurboModuleRegistry.get(name)` without a named
 * ES import so `react-native-web` (which omits `TurboModuleRegistry`) bundles cleanly.
 */
export function getTurboModule(name: string): unknown {
  const reg = (ReactNative as unknown as Record<string, TurboModuleRegistryLike | undefined>).TurboModuleRegistry;
  return typeof reg?.get === 'function' ? reg.get(name) : null;
}
