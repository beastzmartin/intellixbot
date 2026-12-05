import {useColorScheme} from 'react-native';

import {graphiteTokens, type GraphiteTokens} from './tokens';

export function useTheme(): GraphiteTokens {
  const scheme = useColorScheme();
  return scheme === 'dark' ? graphiteTokens.dark : graphiteTokens.light;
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
  '3xl': 48,
} as const;

/**
 * Corner radii by role: sm for tags and inline marks, md for controls
 * (buttons, inputs, chips), lg for grouped lists and panels, xl for sheets.
 */
export const radius = {
  sm: 4,
  md: 8,
  lg: 12,
  xl: 16,
  full: 9999,
} as const;

export const hairlineWidth = 0.5;

/** Control and target sizes (pt). Every tappable area is at least `touch`. */
export const sizes = {
  touch: 44,
  control: {sm: 36, md: 44, lg: 52},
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
