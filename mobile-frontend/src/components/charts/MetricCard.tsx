import React, {useContext} from 'react';
import {Pressable, StyleSheet, View} from 'react-native';

import {Text} from '../../design/components/Text';
import {hairlineWidth, radius, spacing, useTheme} from '../../design/theme';
import {InPanelContext} from '../Panel';
import {fontFamilies} from '../../design/typography';

export type MetricTone = 'default' | 'danger' | 'success' | 'warning';

export interface MetricCardProps {
  readonly label: string;
  /** null renders an em dash: the server did not provide this figure. */
  readonly value: number | string | null;
  readonly hint?: string | null | undefined;
  readonly tone?: MetricTone;
  readonly onPress?: (() => void) | undefined;
}

/** One figure with a sentence-case label; tabular JetBrains Mono numerals. */
export function MetricCard({label, value, hint, tone = 'default', onPress}: MetricCardProps): React.JSX.Element {
  const tokens = useTheme();
  const inPanel = useContext(InPanelContext);
  const shown = value == null || value === '' ? '—' : String(value);
  // A zero is not a success: colour a figure only when there is something to see.
  const quiet = value === 0 || value === '0' || value == null;
  const color = quiet
    ? tokens.textPrimary
    :
    tone === 'danger'
      ? tokens.semanticDanger
      : tone === 'success'
        ? tokens.semanticSuccess
        : tone === 'warning'
          ? tokens.semanticWarning
          : tokens.textPrimary;
  const body = (
    <View style={[styles.card, inPanel ? {backgroundColor: tokens.surfaceElevated, borderColor: 'transparent'} : {borderColor: tokens.hairline, backgroundColor: tokens.surface}]}>
      <Text variant="labelSm" color="secondary" numberOfLines={1}>
        {label}
      </Text>
      <Text style={[styles.value, {color}]} numberOfLines={1} adjustsFontSizeToFit>
        {shown}
      </Text>
      {hint != null && hint !== '' && (
        <Text variant="caption" color="muted" numberOfLines={2}>
          {hint}
        </Text>
      )}
    </View>
  );
  const a11y = `${label}, ${shown}${hint ? `, ${hint}` : ''}`;
  if (onPress == null) {
    return (
      <View style={styles.cell} accessible accessibilityLabel={a11y}>
        {body}
      </View>
    );
  }
  return (
    <Pressable
      style={({pressed}) => [styles.cell, {opacity: pressed ? 0.6 : 1}]}
      accessibilityRole="button"
      accessibilityLabel={a11y}
      onPress={onPress}
    >
      {body}
    </Pressable>
  );
}

/** Two-column grid of metric cards. */
export function MetricGrid({children}: {children: React.ReactNode}): React.JSX.Element {
  return <View style={styles.grid}>{children}</View>;
}

const styles = StyleSheet.create({
  grid: {flexDirection: 'row', flexWrap: 'wrap', paddingHorizontal: spacing.md, gap: 0},
  cell: {width: '50%', padding: spacing.xs},
  card: {
    borderWidth: hairlineWidth,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.md,
    gap: 2,
    minHeight: 76,
  },
  value: {fontFamily: fontFamilies.monoMedium, fontSize: 24, lineHeight: 30, fontVariant: ['tabular-nums']},
});
