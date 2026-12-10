/**
 * Fail-closed haptics adapter wired to `react-native-haptic-feedback` (DEC-227).
 *
 * When the `RNHapticFeedback` TurboModule / NativeModule is linked on iOS or
 * Android (or running on Web Preview via `navigator.vibrate`), tactile feedback
 * fires cleanly. When native hardware modules are absent (unlinked builds or
 * Node unit tests without a mock), triggers resolve safely as a no-op.
 */

import {NativeModules, Platform} from 'react-native';
import type {HapticFeedbackTypes, HapticOptions} from 'react-native-haptic-feedback';

import {getTurboModule} from '../native/turboModule';

export type HapticKind = 'selection' | 'success' | 'warning' | 'error';

export interface HapticsAdapter {
  isAvailable(): boolean;
  trigger(kind: HapticKind): void;
}

interface NativeHapticsShape {
  trigger?: (kind: string) => void;
}

interface LibHapticsShape {
  trigger?: (
    type?: keyof typeof HapticFeedbackTypes | HapticFeedbackTypes,
    options?: HapticOptions,
  ) => void;
}

const LIB_MAP: Record<HapticKind, keyof typeof HapticFeedbackTypes> = {
  selection: 'selection',
  success: 'notificationSuccess',
  warning: 'notificationWarning',
  error: 'notificationError',
};

function customNativeModule(): NativeHapticsShape | null {
  const mod = (NativeModules as Record<string, unknown>).AtmpHaptics;
  return typeof mod === 'object' && mod !== null ? (mod as NativeHapticsShape) : null;
}

function hasLinkedHapticModule(): boolean {
  if (Platform.OS === 'web') {
    const nav = (globalThis as {navigator?: {vibrate?: unknown}}).navigator;
    return typeof nav?.vibrate === 'function';
  }
  const hasTurbo = getTurboModule('RNHapticFeedback') != null;
  const hasLegacy = (NativeModules as Record<string, unknown>).RNHapticFeedback != null;
  return hasTurbo || hasLegacy || typeof customNativeModule()?.trigger === 'function';
}

function loadLibraryHaptics(): LibHapticsShape | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require('react-native-haptic-feedback') as LibHapticsShape & {default?: LibHapticsShape};
    return mod?.trigger != null ? mod : mod?.default ?? null;
  } catch {
    return null;
  }
}

const nativeHapticsAdapter: HapticsAdapter = {
  isAvailable: () => hasLinkedHapticModule(),
  trigger(kind: HapticKind): void {
    const custom = customNativeModule();
    if (typeof custom?.trigger === 'function') {
      try {
        custom.trigger(kind);
      } catch {
        // Cosmetic haptics must never break user actions.
      }
      return;
    }
    if (!hasLinkedHapticModule()) {
      return;
    }
    try {
      loadLibraryHaptics()?.trigger?.(LIB_MAP[kind], {
        enableVibrateFallback: true,
        ignoreAndroidSystemSettings: false,
      });
    } catch {
      // Cosmetic haptics must never break user actions.
    }
  },
};

let active: HapticsAdapter = nativeHapticsAdapter;

export function triggerHaptic(kind: HapticKind): void {
  active.trigger(kind);
}

export function isHapticsAvailable(): boolean {
  return active.isAvailable();
}

export function setHapticsAdapter(adapter: HapticsAdapter | null): void {
  active = adapter ?? nativeHapticsAdapter;
}
