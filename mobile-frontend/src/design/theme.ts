import {useColorScheme} from 'react-native';

import {graphiteTokens, type GraphiteTokens} from './tokens';

export function useTheme(): GraphiteTokens {
  const scheme = useColorScheme();
  return scheme === 'dark' ? graphiteTokens.dark : graphiteTokens.light;
}

export function getThemeForScheme(isDark: boolean): GraphiteTokens {
  return isDark ? graphiteTokens.dark : graphiteTokens.light;
}

export const spacing = {
  xs: 4,
  sm: 8,
  md: 12,
  base: 16,
  lg: 20,
  xl: 24,
  '2xl': 32,
  '3xl': 48,
} as const;

export const radius = {
  sm: 4,
  md: 8,
  lg: 12,
  xl: 16,
  full: 9999,
} as const;

export const hairlineWidth = 0.5;

export const animation = {
  durationFast: 150,
  durationBase: 250,
  durationSlow: 350,
} as const;
