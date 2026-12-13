import {StyleSheet} from 'react-native';

/**
 * Typography definitions for ATMP Mobile.
 *
 * Interface text:    IBM Plex Sans (weights 400, 500, 600, 700)
 * Identifiers/nums:  JetBrains Mono (weights 400, 500)
 *
 * Font files must be placed in assets/fonts/ and linked via react-native.config.js.
 * See assets/fonts/FONTS.md for download instructions.
 *
 * Tabular-numerals variant:  append 'JetBrainsMono-Regular' for changing values.
 */

export const fontFamilies = {
  sansRegular: 'IBMPlexSans-Regular',
  sansMedium: 'IBMPlexSans-Medium',
  sansSemiBold: 'IBMPlexSans-SemiBold',
  sansBold: 'IBMPlexSans-Bold',
  monoRegular: 'JetBrainsMono-Regular',
  monoMedium: 'JetBrainsMono-Medium',
} as const;

export type FontFamily = (typeof fontFamilies)[keyof typeof fontFamilies];

export const typographyScale = StyleSheet.create({
  displayLg: {
    fontFamily: fontFamilies.sansBold,
    fontSize: 36,
    lineHeight: 44,
    letterSpacing: -0.5,
    fontVariant: ['tabular-nums'],
  },
  heroMetric: {
    fontFamily: fontFamilies.sansBold,
    fontSize: 32,
    lineHeight: 38,
    letterSpacing: -0.4,
    fontVariant: ['tabular-nums'],
  },
  displaySm: {
    fontFamily: fontFamilies.sansBold,
    fontSize: 28,
    lineHeight: 36,
    letterSpacing: -0.3,
    fontVariant: ['tabular-nums'],
  },
  titleScreen: {
    fontFamily: fontFamilies.sansBold,
    fontSize: 24,
    lineHeight: 32,
    letterSpacing: -0.3,
  },
  headingLg: {
    fontFamily: fontFamilies.sansSemiBold,
    fontSize: 22,
    lineHeight: 30,
    letterSpacing: -0.2,
  },
  headingMd: {
    fontFamily: fontFamilies.sansSemiBold,
    fontSize: 18,
    lineHeight: 26,
  },
  headingSm: {
    fontFamily: fontFamilies.sansSemiBold,
    fontSize: 15,
    lineHeight: 22,
  },
  bodyLg: {
    fontFamily: fontFamilies.sansRegular,
    fontSize: 16,
    lineHeight: 24,
  },
  bodyMd: {
    fontFamily: fontFamilies.sansRegular,
    fontSize: 14,
    lineHeight: 20,
  },
  bodySm: {
    fontFamily: fontFamilies.sansRegular,
    fontSize: 13,
    lineHeight: 18,
  },
  labelLg: {
    fontFamily: fontFamilies.sansMedium,
    fontSize: 16,
    lineHeight: 22,
  },
  labelMd: {
    fontFamily: fontFamilies.sansMedium,
    fontSize: 14,
    lineHeight: 20,
  },
  labelSm: {
    fontFamily: fontFamilies.sansMedium,
    fontSize: 12,
    lineHeight: 16,
  },
  caption: {
    fontFamily: fontFamilies.sansRegular,
    fontSize: 11,
    lineHeight: 16,
  },
  codeRegular: {
    fontFamily: fontFamilies.monoRegular,
    fontSize: 13,
    lineHeight: 20,
    fontVariant: ['tabular-nums'],
  },
  codeMedium: {
    fontFamily: fontFamilies.monoMedium,
    fontSize: 13,
    lineHeight: 20,
    fontVariant: ['tabular-nums'],
  },
  monoMetric: {
    fontFamily: fontFamilies.monoMedium,
    fontSize: 28,
    lineHeight: 34,
    letterSpacing: -0.4,
    fontVariant: ['tabular-nums'],
  },
  monoSm: {
    fontFamily: fontFamilies.monoRegular,
    fontSize: 12,
    lineHeight: 16,
    fontVariant: ['tabular-nums'],
  },
  numericTabular: {
    fontFamily: fontFamilies.sansMedium,
    fontSize: 14,
    lineHeight: 20,
    fontVariant: ['tabular-nums'],
  },
});
