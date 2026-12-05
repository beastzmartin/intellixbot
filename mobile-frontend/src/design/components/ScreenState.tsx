import React from 'react';
import {ActivityIndicator, StyleSheet, View} from 'react-native';

import {sizes, spacing, useTheme} from '../theme';

import {Button} from './Button';
import {Icon, type IconName} from './Icon';
import {Text} from './Text';

export type ScreenStateKind = 'loading' | 'empty' | 'empty-search' | 'denied' | 'offline' | 'error';

const TITLES: Record<Exclude<ScreenStateKind, 'loading'>, string> = {
  empty: 'Nothing here yet',
  'empty-search': 'No matches',
  denied: 'You don’t have access',
  offline: 'You’re offline',
  error: 'Couldn’t load this',
};

/** A small drawn mark per state, so each reads differently at a glance (not by colour alone). */
const MARKS: Record<Exclude<ScreenStateKind, 'loading'>, IconName> = {
  empty: 'inbox',
  'empty-search': 'search',
  denied: 'lock',
  offline: 'info',
  error: 'alert',
};

/**
 * One component for the states a list must keep distinct: an empty result,
 * an empty search, denied access, offline and a failed request. `action` adds
 * a real next step (create the first item, clear filters); retry appears only
 * for states a retry can fix.
 */
export function ScreenState({
  kind,
  title,
  message,
  onRetry,
  action,
}: {
  kind: ScreenStateKind;
  title?: string | null;
  message?: string | null;
  onRetry?: () => void;
  action?: {label: string; onPress: () => void} | null;
}): React.JSX.Element {
  const tokens = useTheme();
  if (kind === 'loading') {
    return (
      <View style={styles.box} accessibilityLabel="Loading" accessibilityRole="progressbar">
        <ActivityIndicator color={tokens.brandPrimary} />
      </View>
    );
  }
  const tint = kind === 'error' ? tokens.semanticDanger : tokens.textSecondary;
  return (
    <View style={styles.box} accessibilityLiveRegion="polite">
      <View style={[styles.mark, {backgroundColor: kind === 'error' ? tokens.semanticDangerSurface : tokens.surfaceElevated}]} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
        <Icon name={MARKS[kind]} color={tint} size={sizes.icon.lg} />
      </View>
      <Text variant="headingSm" accessibilityRole="header" style={styles.center}>
        {title ?? TITLES[kind]}
      </Text>
      {message != null && message !== '' && (
        <Text variant="bodySm" color="secondary" style={[styles.center, styles.message]}>
          {message}
        </Text>
      )}
      {(action != null || (onRetry != null && (kind === 'offline' || kind === 'error'))) && (
        <View style={styles.actions}>
          {action != null && <Button label={action.label} variant="secondary" size="sm" onPress={action.onPress} />}
          {onRetry != null && (kind === 'offline' || kind === 'error') && <Button label="Try again" variant="secondary" size="sm" onPress={onRetry} />}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  box: {paddingHorizontal: spacing['2xl'], paddingVertical: spacing['2xl'], alignItems: 'center', gap: spacing.sm},
  mark: {width: 56, height: 56, borderRadius: 28, alignItems: 'center', justifyContent: 'center', marginBottom: spacing.xs},
  center: {textAlign: 'center'},
  message: {maxWidth: 320},
  actions: {flexDirection: 'row', gap: spacing.sm, marginTop: spacing.sm},
});
