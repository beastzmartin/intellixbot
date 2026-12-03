/**
 * Onboarding gate.
 *
 * The server decides whether onboarding is required (GET /me/onboarding).
 * Native step screens are not built yet (KNOWN_ISSUES MOB2-001), so while
 * `required` is true this screen names the current step, sends the person to
 * finish it on the web, and re-reads the server state on request. It never
 * submits a step on the person's behalf.
 */

import React from 'react';
import {ActivityIndicator, ScrollView, StyleSheet, View} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';

import type {OnboardingState} from '../../../api/responses';
import {Button} from '../../../design/components/Button';
import {Text} from '../../../design/components/Text';
import {useTheme} from '../../../design/theme';
import {sessionEntryPoints} from '../../../session';
import {ONBOARDING_STEP_LABELS} from '../operations';

interface Props {
  state: OnboardingState | null;
  checking: boolean;
  error: string | null;
  onRecheck: () => void;
}

export function OnboardingContainerScreen({state, checking, error, onRecheck}: Props): React.JSX.Element {
  const tokens = useTheme();
  const insets = useSafeAreaInsets();
  const step = state?.currentStep ?? null;
  const stepLabel = step != null ? ONBOARDING_STEP_LABELS[step] ?? step : null;

  return (
    <ScrollView
      contentContainerStyle={[
        styles.container,
        {backgroundColor: tokens.canvas, paddingTop: insets.top + 32, paddingBottom: insets.bottom + 24},
      ]}
    >
      <Text variant="headingLg" accessibilityRole="header" style={styles.title}>
        Finish setting up your account
      </Text>
      {error != null ? (
        <Text variant="bodyMd" color="danger" accessibilityRole="alert" style={styles.body}>
          {error}
        </Text>
      ) : (
        <Text variant="bodyMd" color="secondary" style={styles.body}>
          {stepLabel != null
            ? `Your next step is “${stepLabel}”. Complete it on the web, then check again here.`
            : 'Complete setup on the web, then check again here.'}
        </Text>
      )}
      {checking ? (
        <View style={styles.row}>
          <ActivityIndicator color={tokens.brandPrimary} />
        </View>
      ) : (
        <Button label="Check again" size="lg" onPress={onRecheck} style={styles.button} />
      )}
      <Button
        label="Sign out"
        variant="ghost"
        onPress={() => void sessionEntryPoints.endSession({revokeServer: true})}
        style={styles.signOut}
      />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: {flexGrow: 1, paddingHorizontal: 24},
  title: {marginBottom: 12},
  body: {marginBottom: 24},
  row: {paddingVertical: 12},
  button: {marginBottom: 12},
  signOut: {alignSelf: 'center'},
});
