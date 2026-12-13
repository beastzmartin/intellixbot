import React from 'react';
import {Pressable, StyleSheet, View, useWindowDimensions} from 'react-native';

import {Icon, type IconName} from '../../design/components/Icon';
import {Text} from '../../design/components/Text';
import {radius, sizes, spacing, useTheme} from '../../design/theme';

/**
 * `graphite` is the canonical hero (MOBILE_DESIGN_SYSTEM §1, rule T2): surfaceInverse with white text and
 * the brandOnInverse accent. `brand` (blue fill) is kept for callers that need it but is not the hero default.
 */
export type HeroMetricTone = 'graphite' | 'brand' | 'surface' | 'success' | 'warning' | 'danger';

export interface HeroMetricCardProps {
  label: string;
  /** Primary focal value, rendered with tabular numerals (e.g. "12 due", "09:04", "94%"). */
  value: string | number | null;
  subtitle?: string | null | undefined;
  badge?: string | null | undefined;
  icon?: IconName | undefined;
  tone?: HeroMetricTone | undefined;
  action?: {label: string; onPress: () => void} | undefined;
  onPress?: (() => void) | undefined;
  trailing?: React.ReactNode | undefined;
  footer?: React.ReactNode | undefined;
  /** Figures are still loading: value and explanation render as layout-matched placeholders. */
  loading?: boolean | undefined;
}

/**
 * Primary focal summary card pinned to the top of the Command Center (MOBILE_DASHBOARD_WIDGETS §2.1).
 * Never invents numbers — `null` displays an em dash and keeps a neutral tone.
 */
export function HeroMetricCard({
  label,
  value,
  subtitle,
  badge,
  icon,
  tone = 'graphite',
  action,
  onPress,
  trailing,
  footer,
  loading = false,
}: HeroMetricCardProps): React.JSX.Element {
  const tokens = useTheme();
  const {fontScale} = useWindowDimensions();
  const shown = value == null || value === '' ? '—' : String(value);
  // In large text mode the graphic drops below the value instead of squeezing it.
  const stacked = trailing != null && fontScale >= 1.3;
  const hasSubtitle = subtitle != null && subtitle !== '';

  const isGraphite = tone === 'graphite';
  const isBrandFill = tone === 'brand';
  const isFilled = isGraphite || isBrandFill;
  const containerBg = isGraphite
    ? tokens.surfaceInverse
    : isBrandFill
      ? tokens.brandFill
      : tone === 'success'
        ? tokens.semanticSuccessSurface
        : tone === 'warning'
          ? tokens.semanticWarningSurface
          : tone === 'danger'
            ? tokens.semanticDangerSurface
            : tokens.surfaceSecondary;

  const fgColor = isGraphite
    ? tokens.textInverse
    : isBrandFill
      ? tokens.textOnBrand
      : tone === 'success'
        ? tokens.semanticSuccess
        : tone === 'warning'
          ? tokens.semanticWarning
          : tone === 'danger'
            ? tokens.semanticDanger
            : tokens.textPrimary;
  // Supporting text: on graphite the T2 secondary shade; on the blue fill white stays AA (6.0:1).
  const subColor = isGraphite ? tokens.textInverseSecondary : isBrandFill ? tokens.textOnBrand : tokens.textSecondary;
  const badgeBg = isGraphite ? tokens.surfaceInverseRaised : isBrandFill ? tokens.brandFillPressed : tokens.surfaceTertiary;
  const accent = isGraphite ? tokens.brandOnInverse : isBrandFill ? tokens.textOnBrand : tokens.brandPrimary;
  const ctaBg = isGraphite ? tokens.surfaceInverseRaised : isBrandFill ? tokens.brandFillPressed : tokens.surface;
  const ctaFg = isGraphite ? tokens.textInverse : accent;

  const cardBody = (
    <View style={[styles.card, {backgroundColor: containerBg}]}>
      <View style={styles.topRow}>
        <View style={styles.labelRow}>
          {icon != null && <Icon name={icon} color={isGraphite ? accent : fgColor} size={sizes.icon.sm} />}
          <Text variant="labelSm" style={{color: subColor}} numberOfLines={1}>
            {label}
          </Text>
        </View>
        {badge != null && badge !== '' && (
          <View style={[styles.badge, {backgroundColor: badgeBg}]}>
            <Text variant="caption" style={[styles.tabular, {color: fgColor}]} numberOfLines={1}>
              {badge}
            </Text>
          </View>
        )}
      </View>

      <View style={[styles.mainRow, stacked && styles.mainRowStacked]}>
        <View style={styles.valueCol}>
          {loading ? (
            <>
              <View style={[styles.skelValue, {backgroundColor: tokens.surfaceInverseRaised}]} />
              <View style={[styles.skelLine, {backgroundColor: tokens.surfaceInverseRaised}]} />
            </>
          ) : (
            <>
              <Text
                variant="heroMetric"
                style={[styles.value, {color: fgColor}]}
                numberOfLines={stacked ? 2 : 1}
                adjustsFontSizeToFit
                maxFontSizeMultiplier={1.4}
              >
                {shown}
              </Text>
              {hasSubtitle && (
                <Text variant="bodySm" style={{color: subColor}} numberOfLines={3}>
                  {subtitle}
                </Text>
              )}
            </>
          )}
        </View>
        {trailing != null && <View style={stacked ? styles.trailingStacked : styles.trailing}>{trailing}</View>}
      </View>

      {action != null && (
        <View style={styles.bottomRow}>
          <Pressable
            onPress={action.onPress}
            accessibilityRole="button"
            accessibilityLabel={action.label}
            hitSlop={8}
            style={({pressed}) => [
              styles.cta,
              {
                backgroundColor: ctaBg,
                opacity: pressed ? 0.72 : 1,
              },
            ]}
          >
            <Text variant="labelSm" style={{color: ctaFg}}>
              {action.label}
            </Text>
            <Icon name="chevron-right" color={isFilled ? accent : tokens.brandPrimary} size={14} />
          </Pressable>
        </View>
      )}

      {footer}
    </View>
  );

  const a11y = loading ? `${label}, loading` : `${label}, ${shown}${hasSubtitle ? `, ${subtitle}` : ''}`;
  if (onPress == null) {
    return (
      <View style={styles.outer} accessible accessibilityLabel={a11y}>
        {cardBody}
      </View>
    );
  }
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={a11y}
      style={({pressed}) => [styles.outer, {opacity: pressed ? 0.92 : 1}]}
    >
      {cardBody}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  outer: {paddingHorizontal: spacing.base, paddingTop: spacing.md},
  card: {
    borderRadius: radius.xl,
    padding: spacing.base,
    gap: spacing.xs,
  },
  topRow: {flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm},
  labelRow: {flexDirection: 'row', alignItems: 'center', gap: spacing.xs, flex: 1},
  badge: {paddingHorizontal: spacing.sm, paddingVertical: 3, borderRadius: radius.md},
  mainRow: {flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.md},
  mainRowStacked: {flexDirection: 'column', alignItems: 'flex-start'},
  valueCol: {flex: 1, minWidth: 0, gap: 2, alignSelf: 'stretch'},
  trailing: {alignItems: 'center', justifyContent: 'center'},
  trailingStacked: {alignItems: 'flex-start'},
  value: {fontVariant: ['tabular-nums']},
  skelValue: {width: 112, height: 32, borderRadius: radius.sm},
  skelLine: {width: '72%', height: 12, borderRadius: radius.sm, marginTop: spacing.xs},
  bottomRow: {flexDirection: 'row', alignItems: 'center', marginTop: spacing.xs},
  cta: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xs,
    borderRadius: radius.full,
    minHeight: 32,
  },
  tabular: {fontVariant: ['tabular-nums']},
});
