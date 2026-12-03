/**
 * Graphite design tokens for ATMP Mobile.
 * Canonical light/dark values derived from the Graphite design system specification.
 * Map these to your host UI via useTheme() — never reference raw hex values in components.
 *
 * Token update procedure: when web-frontend/src/design/tokens is available,
 * validate that canvas and surface values match and extend this file with the
 * remaining semantic tokens from that source.
 */

export const graphiteTokens = {
  light: {
    canvas: '#fafafa',
    surface: '#ffffff',
    surfaceElevated: '#f5f5f5',

    textPrimary: '#111112',
    textSecondary: '#6b6b7a',
    textMuted: '#9898a6',
    textDisabled: '#c0c0cc',
    textInverse: '#ffffff',
    textOnBrand: '#ffffff',

    borderDefault: '#e4e4ea',
    borderFocus: '#3b3bff',
    borderSubtle: '#efeff4',

    brandPrimary: '#3b3bff',
    brandPrimaryHover: '#2d2de0',
    brandPrimaryPressed: '#2424b8',

    semanticSuccess: '#16a34a',
    semanticWarning: '#d97706',
    semanticDanger: '#dc2626',
    semanticInfo: '#2563eb',

    semanticSuccessSurface: '#f0fdf4',
    semanticWarningSurface: '#fffbeb',
    semanticDangerSurface: '#fef2f2',
    semanticInfoSurface: '#eff6ff',

    overlay: 'rgba(0, 0, 0, 0.4)',

    hairline: '#e4e4ea',
  },
  dark: {
    canvas: '#141415',
    surface: '#19191b',
    surfaceElevated: '#222226',

    textPrimary: '#f4f4f8',
    textSecondary: '#9898a6',
    textMuted: '#6b6b7a',
    textDisabled: '#3d3d47',
    textInverse: '#111112',
    textOnBrand: '#ffffff',

    borderDefault: '#2c2c33',
    borderFocus: '#6b6bff',
    borderSubtle: '#222228',

    brandPrimary: '#6b6bff',
    brandPrimaryHover: '#7d7dff',
    brandPrimaryPressed: '#5252e0',

    semanticSuccess: '#4ade80',
    semanticWarning: '#fbbf24',
    semanticDanger: '#f87171',
    semanticInfo: '#60a5fa',

    semanticSuccessSurface: '#052e16',
    semanticWarningSurface: '#1c1500',
    semanticDangerSurface: '#1f0505',
    semanticInfoSurface: '#0a1628',

    overlay: 'rgba(0, 0, 0, 0.6)',

    hairline: '#2c2c33',
  },
} as const;

export type ColorScheme = keyof typeof graphiteTokens;
export type GraphiteTokens = (typeof graphiteTokens)[ColorScheme];
export type GraphiteColorKey = keyof GraphiteTokens;
