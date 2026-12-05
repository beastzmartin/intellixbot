/**
 * Graphite design tokens for ATMP Mobile.
 * Canonical light/dark values derived from the Graphite design system specification.
 * Map these to your host UI via useTheme() — never reference raw hex values in components.
 *
 * Contrast (WCAG 2.1, checked 2026-12-05 against canvas and surface):
 *  - textPrimary / textSecondary / textMuted ≥ 4.5:1 in both schemes, so muted
 *    captions stay readable (textDisabled is the only text below 4.5:1).
 *  - semantic text on its own *Surface ≥ 4.5:1 (status tags, notices).
 *  - textOnBrand on brandFill and on dangerFill ≥ 4.5:1 (filled buttons). In dark
 *    mode brandPrimary is a light accent for text and focus; filled controls use
 *    the deeper brandFill so white labels stay legible.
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
    /** Pressed / highlighted row or ghost control. */
    surfacePressed: '#efeff3',

    textPrimary: '#111112',
    textSecondary: '#5e5e6c',
    textMuted: '#71717f',
    textDisabled: '#b4b4c0',
    textInverse: '#ffffff',
    textOnBrand: '#ffffff',

    borderDefault: '#e4e4ea',
    borderStrong: '#cdcdd7',
    borderFocus: '#3b3bff',
    borderSubtle: '#efeff4',

    /** Accent for links, selected states, focus and small marks. */
    brandPrimary: '#3b3bff',
    brandPrimaryHover: '#2d2de0',
    brandPrimaryPressed: '#2424b8',
    /** Fill behind white labels (primary buttons, FAB, selected filled chips). */
    brandFill: '#3b3bff',
    brandFillPressed: '#2a2ad6',
    /** Quiet tint for a selected tab, chip or row; pairs with brandPrimary text. */
    brandSubtle: '#ececff',

    semanticSuccess: '#15803d',
    semanticWarning: '#b45309',
    semanticDanger: '#b91c1c',
    semanticInfo: '#2563eb',

    semanticSuccessSurface: '#f0fdf4',
    semanticWarningSurface: '#fffbeb',
    semanticDangerSurface: '#fef2f2',
    semanticInfoSurface: '#eff6ff',

    /** Fill behind white labels on destructive buttons. */
    dangerFill: '#b91c1c',
    dangerFillPressed: '#991b1b',

    overlay: 'rgba(0, 0, 0, 0.4)',
    skeleton: '#ececf0',
    shadow: '#000000',

    hairline: '#e4e4ea',
  },
  dark: {
    canvas: '#141415',
    surface: '#19191b',
    surfaceElevated: '#222226',
    surfacePressed: '#27272c',

    textPrimary: '#f4f4f8',
    textSecondary: '#a6a6b3',
    textMuted: '#8a8a98',
    textDisabled: '#4a4a55',
    textInverse: '#111112',
    textOnBrand: '#ffffff',

    borderDefault: '#2c2c33',
    borderStrong: '#3d3d47',
    borderFocus: '#8080ff',
    borderSubtle: '#222228',

    brandPrimary: '#8080ff',
    brandPrimaryHover: '#9191ff',
    brandPrimaryPressed: '#6b6bff',
    brandFill: '#5555f0',
    brandFillPressed: '#4646d6',
    brandSubtle: '#202042',

    semanticSuccess: '#4ade80',
    semanticWarning: '#fbbf24',
    semanticDanger: '#f87171',
    semanticInfo: '#60a5fa',

    semanticSuccessSurface: '#052e16',
    semanticWarningSurface: '#1c1500',
    semanticDangerSurface: '#1f0505',
    semanticInfoSurface: '#0a1628',

    dangerFill: '#dc2626',
    dangerFillPressed: '#b91c1c',

    overlay: 'rgba(0, 0, 0, 0.6)',
    skeleton: '#26262b',
    shadow: '#000000',

    hairline: '#2c2c33',
  },
} as const;

export type ColorScheme = keyof typeof graphiteTokens;
export type GraphiteTokens = (typeof graphiteTokens)[ColorScheme];
export type GraphiteColorKey = keyof GraphiteTokens;
