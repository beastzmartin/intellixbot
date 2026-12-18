import {Platform, StyleSheet, type TextStyle} from 'react-native';

/**
 * Typography definitions for IntellixBot Mobile.
 *
 * Uses the platform system faces: San Francisco on iOS, Roboto on Android, and the system monospace
 * (Menlo / monospace) for identifiers and changing numbers. No font files are bundled (the IBM Plex /
 * JetBrains Mono files this file used to name were never shipped, so every style pointed at a missing
 * family). System faces also give Hindi (Devanagari) and Bengali glyphs through the OS fallback fonts.
 *
 * Weight travels in `fontWeight`; on Android `sans-serif-medium` selects Roboto Medium, which
 * `fontWeight: '500'` alone does not do on older Android versions.
 */

const sans = Platform.select({ios: 'System', android: 'sans-serif', default: 'Inter, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif'});
const sansMediumFamily = Platform.select({ios: 'System', android: 'sans-serif-medium', default: sans});
const mono = Platform.select({ios: 'Menlo', android: 'monospace', default: '"JetBrains Mono", ui-monospace, Menlo, monospace'});

export const fontFamilies = {
  sansRegular: sans,
  sansMedium: sansMediumFamily,
  sansSemiBold: sansMediumFamily,
  sansBold: sans,
  monoRegular: mono,
  monoMedium: mono,
} as const;

export type FontFamily = (typeof fontFamilies)[keyof typeof fontFamilies];

/** Family + weight pairs for styles set outside the scale (navigation headers, tab labels). */
export const fontFaces: Record<keyof typeof fontFamilies, Pick<TextStyle, 'fontFamily' | 'fontWeight'>> = {
  sansRegular: {fontFamily: fontFamilies.sansRegular, fontWeight: '400'},
  sansMedium: {fontFamily: fontFamilies.sansMedium, fontWeight: '500'},
  sansSemiBold: {fontFamily: fontFamilies.sansSemiBold, fontWeight: '600'},
  sansBold: {fontFamily: fontFamilies.sansBold, fontWeight: '700'},
  monoRegular: {fontFamily: fontFamilies.monoRegular, fontWeight: '400'},
  monoMedium: {fontFamily: fontFamilies.monoMedium, fontWeight: '500'},
};

export const typographyScale = StyleSheet.create({
  displayLg: {
    ...fontFaces.sansBold,
    fontSize: 36,
    lineHeight: 44,
    letterSpacing: -0.5,
    fontVariant: ['tabular-nums'],
  },
  heroMetric: {
    ...fontFaces.sansBold,
    fontSize: 32,
    lineHeight: 38,
    letterSpacing: -0.4,
    fontVariant: ['tabular-nums'],
  },
  displaySm: {
    ...fontFaces.sansBold,
    fontSize: 28,
    lineHeight: 36,
    letterSpacing: -0.3,
    fontVariant: ['tabular-nums'],
  },
  titleScreen: {
    ...fontFaces.sansBold,
    fontSize: 24,
    lineHeight: 32,
    letterSpacing: -0.3,
  },
  headingLg: {
    ...fontFaces.sansSemiBold,
    fontSize: 22,
    lineHeight: 30,
    letterSpacing: -0.2,
  },
  headingMd: {
    ...fontFaces.sansSemiBold,
    fontSize: 18,
    lineHeight: 26,
  },
  headingSm: {
    ...fontFaces.sansSemiBold,
    fontSize: 15,
    lineHeight: 22,
  },
  bodyLg: {
    ...fontFaces.sansRegular,
    fontSize: 16,
    lineHeight: 24,
  },
  bodyMd: {
    ...fontFaces.sansRegular,
    fontSize: 14,
    lineHeight: 20,
  },
  bodySm: {
    ...fontFaces.sansRegular,
    fontSize: 13,
    lineHeight: 18,
  },
  labelLg: {
    ...fontFaces.sansMedium,
    fontSize: 16,
    lineHeight: 22,
  },
  labelMd: {
    ...fontFaces.sansMedium,
    fontSize: 14,
    lineHeight: 20,
  },
  labelSm: {
    ...fontFaces.sansMedium,
    fontSize: 12,
    lineHeight: 16,
  },
  caption: {
    ...fontFaces.sansRegular,
    fontSize: 11,
    lineHeight: 16,
  },
  codeRegular: {
    ...fontFaces.monoRegular,
    fontSize: 13,
    lineHeight: 20,
    fontVariant: ['tabular-nums'],
  },
  codeMedium: {
    ...fontFaces.monoMedium,
    fontSize: 13,
    lineHeight: 20,
    fontVariant: ['tabular-nums'],
  },
  monoMetric: {
    ...fontFaces.monoMedium,
    fontSize: 28,
    lineHeight: 34,
    letterSpacing: -0.4,
    fontVariant: ['tabular-nums'],
  },
  monoSm: {
    ...fontFaces.monoRegular,
    fontSize: 12,
    lineHeight: 16,
    fontVariant: ['tabular-nums'],
  },
  numericTabular: {
    ...fontFaces.sansMedium,
    fontSize: 14,
    lineHeight: 20,
    fontVariant: ['tabular-nums'],
  },
});
