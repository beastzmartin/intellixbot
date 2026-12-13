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
    canvas: '#FFFFFF',
    surface: '#FFFFFF',
    /** Graphite 2.0 elevated surface (#FAFAFC) above secondary #F5F5F7. */
    surfaceElevated: '#FAFAFC',
    surfaceSecondary: '#F5F5F7',
    /** Pressed / highlighted row or ghost control. */
    surfacePressed: '#ECEEF2',
    surfaceTertiary: '#EFF0F2',
    surfaceInverse: '#202124',
    /** Chips, badges and pressed controls inside a graphite (surfaceInverse) widget. */
    surfaceInverseRaised: '#34363B',

    textPrimary: '#202124',
    /**
     * Graphite 2.0 reconciles #6B7280 to #666B75 so secondary copy passes
     * WCAG AA >= 4.5:1 on both #FFFFFF (5.34:1) and #F5F5F7 (4.91:1).
     */
    textSecondary: '#666B75',
    textMuted: '#666B75',
    textTertiary: '#666B75',
    textDisabled: '#8B9099',
    textPlaceholder: '#666B75',
    textInverse: '#FFFFFF',
    /** Supporting text inside a graphite widget (10.0:1 on #202124, rule T2). */
    textInverseSecondary: '#C9CCD2',
    textOnBrand: '#FFFFFF',

    borderDefault: '#E8E9ED',
    borderStrong: '#8B9099',
    borderFocus: '#234AFF',
    borderSubtle: '#EFEFF3',

    /** Accent for links, selected states, focus and small marks. */
    brandPrimary: '#234AFF',
    brandPrimaryHover: '#193AD9',
    brandPrimaryPressed: '#193AD9',
    /** Fill behind white labels (primary buttons, FAB, selected filled chips). */
    brandFill: '#234AFF',
    brandFillPressed: '#193AD9',
    /** Quiet tint for a selected tab, chip or row; pairs with brandPrimary text. */
    brandSubtle: '#E9EEFF',
    brandSubtlest: '#F4F6FF',
    /** Accent inside a graphite widget: #234AFF fails there (2.68:1), #7B93FF is 5.72:1. */
    brandOnInverse: '#7B93FF',
    /** Warning text inside a surfaceInverse widget (e.g. the on-break timer): 8.5:1 on #202124. */
    warningOnInverse: '#F0B23C',

    statusSuccess: '#15803D',
    statusWarning: '#B45309',
    statusDanger: '#DC2626',

    semanticSuccess: '#15803D',
    semanticWarning: '#B45309',
    /** Kept at #C42F3A so danger copy on #FDEBED stays >= 4.5:1 AA (4.79:1 vs 4.20:1). */
    semanticDanger: '#C42F3A',
    semanticInfo: '#234AFF',

    semanticSuccessSurface: '#E8F7EE',
    semanticWarningSurface: '#FFF2D0',
    semanticDangerSurface: '#FDEBED',
    semanticInfoSurface: '#E9EEFF',

    /** Fill behind white labels on destructive buttons. */
    dangerFill: '#DC2626',
    dangerFillPressed: '#B91C1C',

    focusRing: '#234AFF',
    selectionSurface: '#E9EEFF',
    chartTrack: '#EAECEF',
    chartGrid: '#E8E9ED',
    chartNeutral: '#666B75',

    overlay: 'rgba(17, 17, 20, 0.40)',
    skeleton: '#EFF0F2',
    shadow: '#000000',

    hairline: '#E8E9ED',
  },
  dark: {
    canvas: '#111214',
    surface: '#1A1B1F',
    surfaceElevated: '#24262B',
    surfaceSecondary: '#1A1B1F',
    surfacePressed: '#2C2E35',
    surfaceTertiary: '#24262B',
    surfaceInverse: '#F2F3F5',
    surfaceInverseRaised: '#E2E4E8',

    textPrimary: '#F2F3F5',
    textSecondary: '#A1A1AA',
    textMuted: '#A1A1AA',
    textTertiary: '#8E939E',
    textDisabled: '#5A5F69',
    textPlaceholder: '#A1A1AA',
    textInverse: '#111214',
    /** Supporting text on the light inverse card used in dark mode. */
    textInverseSecondary: '#4A4F59',
    textOnBrand: '#FFFFFF',

    borderDefault: '#292B30',
    borderStrong: '#8E939E',
    borderFocus: '#7B93FF',
    borderSubtle: '#24262B',

    brandPrimary: '#7B93FF',
    brandPrimaryHover: '#95A8FF',
    brandPrimaryPressed: '#617CFA',
    brandFill: '#3355FF',
    brandFillPressed: '#2A47E0',
    brandSubtle: '#1C2550',
    brandSubtlest: '#161B33',
    brandOnInverse: '#234AFF',
    /** Warning text on the light surfaceInverse of dark mode: semanticWarning (#F0B23C) is 1.9:1 there, this is 4.5:1 (UIX-028). */
    warningOnInverse: '#B45309',

    statusSuccess: '#3FC98C',
    statusWarning: '#F0B23C',
    statusDanger: '#FF6B73',

    semanticSuccess: '#3FC98C',
    semanticWarning: '#F0B23C',
    semanticDanger: '#FF6B73',
    semanticInfo: '#7B93FF',

    semanticSuccessSurface: '#0E2A1E',
    semanticWarningSurface: '#2B2108',
    semanticDangerSurface: '#2D1316',
    semanticInfoSurface: '#1C2550',

    dangerFill: '#D83B45',
    dangerFillPressed: '#C42F3A',

    focusRing: '#7B93FF',
    selectionSurface: '#1C2550',
    chartTrack: '#24262B',
    chartGrid: '#292B30',
    chartNeutral: '#A1A1AA',

    overlay: 'rgba(0, 0, 0, 0.60)',
    skeleton: '#24262B',
    shadow: '#000000',

    hairline: '#292B30',
  },
} as const;

export type ColorScheme = keyof typeof graphiteTokens;
export type GraphiteTokens = (typeof graphiteTokens)[ColorScheme];
export type GraphiteColorKey = keyof GraphiteTokens;
