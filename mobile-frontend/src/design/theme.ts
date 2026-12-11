import {useEffect, useState} from 'react';
import {useColorScheme} from 'react-native';

import {graphiteTokens, type GraphiteTokens} from './tokens';

export type ThemePreference = 'light' | 'dark' | 'system';

export const THEME_PREFERENCE_STORAGE_KEY = '@atmp_theme_preference_v1';

type ThemeStorage = {
  getItem: (key: string) => Promise<string | null>;
  setItem: (key: string, value: string) => Promise<void>;
};

let _preference: ThemePreference = 'system';
let _storage: ThemeStorage | null = null;
const _listeners = new Set<() => void>();

function isValidThemePreference(v: unknown): v is ThemePreference {
  return v === 'light' || v === 'dark' || v === 'system';
}

function syncDocumentTheme(scheme: 'light' | 'dark'): void {
  const doc = (globalThis as {document?: {documentElement?: {dataset?: Record<string, string>; style?: {colorScheme?: string}}}}).document;
  if (doc?.documentElement == null) {
    return;
  }
  if (doc.documentElement.dataset != null) {
    doc.documentElement.dataset.theme = scheme;
  }
  if (doc.documentElement.style != null) {
    doc.documentElement.style.colorScheme = scheme;
  }
}

export function getThemePreference(): ThemePreference {
  return _preference;
}

export function setThemePreference(next: ThemePreference): void {
  _preference = next;
  if (next !== 'system') {
    syncDocumentTheme(next);
  }
  if (_storage != null) {
    void _storage.setItem(THEME_PREFERENCE_STORAGE_KEY, next).catch(() => undefined);
  }
  _listeners.forEach(listener => listener());
}

export async function configureThemeStorage(
  storage: ThemeStorage,
  defaultIfUnset?: ThemePreference,
): Promise<void> {
  _storage = storage;
  if (defaultIfUnset != null) {
    _preference = defaultIfUnset;
    if (defaultIfUnset !== 'system') {
      syncDocumentTheme(defaultIfUnset);
    }
    _listeners.forEach(listener => listener());
  }
  try {
    const saved = await storage.getItem(THEME_PREFERENCE_STORAGE_KEY);
    if (isValidThemePreference(saved) && saved !== _preference) {
      _preference = saved;
      if (saved !== 'system') {
        syncDocumentTheme(saved);
      }
      _listeners.forEach(listener => listener());
    }
  } catch {
    // Storage unavailable; keep active preference in memory.
  }
}

export function useThemePreference(): ThemePreference {
  const [pref, setPref] = useState<ThemePreference>(_preference);
  useEffect(() => {
    setPref(_preference);
    const onChange = (): void => setPref(_preference);
    _listeners.add(onChange);
    return () => {
      _listeners.delete(onChange);
    };
  }, []);
  return pref;
}

export function useResolvedColorScheme(): 'light' | 'dark' {
  const pref = useThemePreference();
  const system = useColorScheme();
  const resolved: 'light' | 'dark' = pref === 'system' ? (system === 'dark' ? 'dark' : 'light') : pref;
  useEffect(() => {
    syncDocumentTheme(resolved);
  }, [resolved]);
  return resolved;
}

export function useTheme(): GraphiteTokens {
  return useResolvedColorScheme() === 'dark' ? graphiteTokens.dark : graphiteTokens.light;
}

export function getThemeForScheme(isDark: boolean): GraphiteTokens {
  return isDark ? graphiteTokens.dark : graphiteTokens.light;
}

/** 4pt grid; every step is a multiple of 4. */
export const spacing = {
  xs: 4,
  sm: 8,
  md: 12,
  base: 16,
  lg: 20,
  xl: 24,
  '2xl': 32,
  '2.5xl': 40,
  '3xl': 48,
} as const;

/**
 * Corner radii by role: sm for tags and inline marks, md for controls
 * (buttons, inputs, chips), lg for grouped lists and panels, xl for hero cards,
 * 2xl for bottom sheets.
 */
export const radius = {
  sm: 4,
  md: 8,
  lg: 12,
  xl: 16,
  '2xl': 20,
  full: 9999,
} as const;

export const hairlineWidth = 0.5;

/** Control and target sizes (pt). Every tappable area is at least `touch`. */
export const sizes = {
  touch: 48,
  control: {sm: 36, md: 48, lg: 52},
  icon: {sm: 16, md: 20, lg: 24},
  avatar: {xs: 20, sm: 24, md: 32, lg: 40, xl: 56},
  fab: 56,
  tabBar: 60,
  /** Readable column on tablets and the web preview. */
  maxContent: 720,
} as const;

/**
 * Motion: short and functional. Anything that moves checks useReducedMotion()
 * first and skips the animation (not just shortens it) when it is on.
 */
export const motion = {
  fast: 120,
  base: 200,
  slow: 280,
  chart: 400,
  /** Skeleton pulse, one direction. */
  pulse: 900,
} as const;

/** @deprecated use `motion`; kept for existing imports. */
export const animation = {
  durationFast: motion.fast,
  durationBase: motion.base,
  durationSlow: motion.slow,
} as const;

/**
 * The only shadow in the system: floating actions (FAB, toast). Lists, rows
 * and panels stay flat and use hairlines.
 */
export function floatingShadow(tokens: GraphiteTokens): {
  shadowColor: string;
  shadowOpacity: number;
  shadowRadius: number;
  shadowOffset: {width: number; height: number};
  elevation: number;
} {
  return {shadowColor: tokens.shadow, shadowOpacity: 0.16, shadowRadius: 8, shadowOffset: {width: 0, height: 3}, elevation: 4};
}
