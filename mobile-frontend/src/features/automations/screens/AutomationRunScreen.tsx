/**
 * Automation Studio Part 8: one run as a timeline — who it ran as, each step's status, timing, retries and failure,
 * message delivery states, and (only when the server includes them for billing access) ledger entries with a link
 * to Billing. Read-only; every state comes from the server.
 */
import type {NativeStackScreenProps} from '@react-navigation/native-stack';
import React, {useEffect} from 'react';
import {Pressable, RefreshControl, ScrollView, StyleSheet, View} from 'react-native';

import {ScreenState} from '../../../design/components/ScreenState';
import {StatusTag} from '../../../design/components/StatusTag';
import {Text} from '../../../design/components/Text';
import {hairlineWidth, spacing, useTheme} from '../../../design/theme';
import type {WorkspaceStackParamList} from '../../../navigation/types';
import {useScope} from '../../workspaces';
import {useAutomationRun} from '../hooks/useAutomations';
import {
  deliverySemantic,
  deliveryStateText,
  formatRunDuration,
  runStepTransactions,
  type RunStep,
} from '../types/governance';

type Props = NativeStackScreenProps<WorkspaceStackParamList, 'AutomationRun'>;

const lower = (s: string): string => s.charAt(0) + s.slice(1).toLowerCase().replace(/_/g, ' ');
const semantic = (s: string): 'success' | 'warning' | 'neutral' =>
  s === 'SUCCEEDED' ? 'success' : ['FAILED', 'DEAD_LETTER', 'HELD', 'PAUSED'].includes(s) ? 'warning' : 'neutral';

export function AutomationRunScreen({route, navigation}: Props): React.JSX.Element {
  const {runId, workspaceId} = route.params;
  const scope = useScope();
  const tokens = useTheme();
  const {query, run, deliveries} = useAutomationRun(scope, runId);
  const openBilling = (): void => {
    // Billing lives in the Account tab; the server already decided these links are visible to this person
    (navigation.getParent() as {navigate: (tab: string, p: object) => void} | undefined)?.navigate('AccountTab', {
      screen: 'Billing',
    });
  };

  useEffect(() => {
    if (workspaceId !== scope.workspaceId) {
      navigation.goBack();
    }
  }, [workspaceId, scope.workspaceId, navigation]);

  if (run == null) {
    return query.status === 'loading' ? (
      <ScreenState kind="loading" />
    ) : (
      <ScreenState
        kind={query.status === 'offline' ? 'offline' : 'error'}
        message={query.error ?? 'This run could not be loaded.'}
        onRetry={query.refresh}
      />
    );
  }
  const why = run.execution.failureCode ?? run.execution.pausedReason;
  return (
    <ScrollView
      style={{backgroundColor: tokens.canvas}}
      contentContainerStyle={styles.body}
      refreshControl={<RefreshControl refreshing={query.refreshing} onRefresh={query.refresh} tintColor={tokens.brandPrimary} />}
    >
      <View style={styles.head}>
        <Text variant="labelMd" style={styles.flex}>
          {run.ranAs?.name ? `Ran as ${run.ranAs.name}` : 'Run'}
        </Text>
        <StatusTag label={lower(run.execution.status)} semantic={semantic(run.execution.status)} />
      </View>
      {why != null && (
        <Text variant="bodySm" color="secondary">
          {lower(why)}
        </Text>
      )}
      <View accessibilityRole="list">
        {run.steps.map((s: RunStep, i) => (
          <View
            key={s.id}
            accessible
            accessibilityLabel={`Step ${i + 1}, ${s.capability.split('@')[0]}, ${lower(s.status)}`}
            style={[styles.step, {borderLeftColor: tokens.hairline}]}
          >
            <View style={styles.head}>
              <Text variant="bodySm" style={styles.flex}>
                {s.capability.split('@')[0]}
              </Text>
              <StatusTag label={lower(s.status)} semantic={semantic(s.status)} />
            </View>
            <Text variant="bodySm" color="secondary">
              {[
                formatRunDuration(s.durationMs ?? null),
                s.retries ? `${s.retries} retries` : '',
                s.takenPort && s.takenPort !== 'next' ? `took “${s.takenPort}”` : '',
                s.failureCode ?? s.heldReason ?? '',
              ]
                .filter(Boolean)
                .join(' · ')}
            </Text>
            {(deliveries[s.id]?.deliveries ?? []).map(d => (
              <View key={d.id} style={styles.head}>
                <Text variant="bodySm" color="secondary" style={styles.flex}>
                  {d.recipient?.name ?? 'Recipient'} · {d.channel.toLowerCase().replace('_', ' ')}
                </Text>
                <StatusTag label={deliveryStateText(d.state)} semantic={deliverySemantic(d.state)} />
              </View>
            ))}
            {runStepTransactions(s).map(t => (
              <Pressable
                key={t.id}
                accessibilityRole="link"
                accessibilityLabel={`Wallet ${t.direction === 'DEBIT' ? 'charge' : 'credit'} ${t.amountMinor}, open Billing`}
                hitSlop={8}
                style={styles.link}
                onPress={openBilling}
              >
                <Text variant="bodySm" style={{color: tokens.brandPrimary}}>
                  {t.direction === 'DEBIT' ? 'Charged' : 'Credited'} {t.amountMinor} (minor units) · Billing
                </Text>
              </Pressable>
            ))}
          </View>
        ))}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  body: {padding: spacing.base, gap: spacing.sm},
  head: {flexDirection: 'row', alignItems: 'center', gap: spacing.sm},
  flex: {flex: 1},
  step: {borderLeftWidth: hairlineWidth * 2, paddingLeft: spacing.md, paddingVertical: spacing.sm, gap: 2},
  link: {minHeight: 44, justifyContent: 'center'},
});
