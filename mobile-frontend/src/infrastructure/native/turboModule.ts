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

/**
 * Resolves either a New-Architecture TurboModule or an Old-Architecture
 * NativeModule safely across iOS, Android, and react-native-web.
 */
export function getNativeModule<T extends object>(name: string): T | null {
  const turbo = getTurboModule(name);
  if (typeof turbo === 'object' && turbo !== null) {
    return turbo as T;
  }
  const mods = (ReactNative as unknown as {NativeModules?: Record<string, unknown>}).NativeModules;
  const legacy = mods?.[name];
  return typeof legacy === 'object' && legacy !== null ? (legacy as T) : null;
}

/**
 * Subscribes to an RCTDeviceEventEmitter / NativeEventEmitter channel on native platforms
 * without crashing react-native-web previews when NativeEventEmitter is absent.
 */
export function subscribeNativeEvent<T = unknown>(
  nativeModule: unknown,
  eventName: string,
  listener: (payload: T) => void,
): () => void {
  const Emitter = (ReactNative as unknown as {NativeEventEmitter?: new (mod?: never) => {addListener: (e: string, cb: (p: T) => void) => {remove: () => void}}}).NativeEventEmitter;
  const DeviceEmitter = (ReactNative as unknown as {DeviceEventEmitter?: {addListener: (e: string, cb: (p: T) => void) => {remove: () => void}}}).DeviceEventEmitter;
  const hasEmitterHooks =
    typeof nativeModule === 'object' &&
    nativeModule !== null &&
    typeof (nativeModule as {addListener?: unknown}).addListener === 'function' &&
    typeof (nativeModule as {removeListeners?: unknown}).removeListeners === 'function';
  if (Emitter != null && hasEmitterHooks) {
    try {
      const sub = new Emitter(nativeModule as never).addListener(eventName, listener);
      return () => sub.remove();
    } catch {
      // Fallback to DeviceEventEmitter when NativeEventEmitter fails to attach.
    }
  }
  if (DeviceEmitter != null) {
    const sub = DeviceEmitter.addListener(eventName, listener);
    return () => sub.remove();
  }
  return () => undefined;
}
