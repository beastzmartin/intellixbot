import React from 'react';
import {ActivityIndicator, StyleSheet, View} from 'react-native';

import {spacing, useTheme} from '../theme';

import {Button} from './Button';
import {Text} from './Text';

export type ScreenStateKind = 'loading' | 'empty' | 'empty-search' | 'denied' | 'offline' | 'error';

const TITLES: Record<Exclude<ScreenStateKind, 'loading'>, string> = {
  empty: 'Nothing here yet',
  'empty-search': 'No matches',
  denied: 'You don’t have access',
  offline: 'You’re offline',
  error: 'Couldn’t load this',
};

/**
 * One component for the states a list must keep distinct: an empty result,
 * an empty search, denied access, offline and a failed request.
 */
export function ScreenState({
  kind,
  message,
  onRetry,
}: {
  kind: ScreenStateKind;
  message?: string | null;
  onRetry?: () => void;
}): React.JSX.Element {
  const tokens = useTheme();
  if (kind === 'loading') {
    return (
      <View style={styles.box} accessibilityLabel="Loading">
        <ActivityIndicator color={tokens.brandPrimary} />
      </View>
    );
  }
  return (
    <View style={styles.box} accessibilityLiveRegion="polite">
      <Text variant="headingSm" style={styles.center}>
        {TITLES[kind]}
      </Text>
      {message != null && message !== '' && (
        <Text variant="bodySm" color="secondary" style={styles.center}>
          {message}
        </Text>
      )}
      {onRetry != null && (kind === 'offline' || kind === 'error') && (
        <Button label="Try again" variant="secondary" size="sm" onPress={onRetry} />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  box: {padding: spacing['2xl'], alignItems: 'center', gap: spacing.sm},
  center: {textAlign: 'center'},
});
