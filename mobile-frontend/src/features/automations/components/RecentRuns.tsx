/**
 * Recent Automation Studio runs (Part 7 history) with each run's steps and, for "Send a message" steps, every
 * recipient's delivery state (Part 6). Read-only; states, money and what is withheld come from the server.
 */
import {useNavigation} from '@react-navigation/native';
import type {NativeStackNavigationProp} from '@react-navigation/native-stack';
import React, {useState} from 'react';
import {Pressable, StyleSheet, View} from 'react-native';

import {StatusTag} from '../../../design/components/StatusTag';
import {Text} from '../../../design/components/Text';
import {hairlineWidth, spacing, useTheme} from '../../../design/theme';
import type {WorkspaceStackParamList} from '../../../navigation/types';
import type {ConfirmedScope} from '../../workspaces/types';
import {useAutomationHistory, useAutomationRun} from '../hooks/useAutomations';
import {deliverySemantic, deliveryStateText, formatRunDuration, type HistoryRun} from '../types/governance';

const runSemantic = (s: string): 'success' | 'warning' | 'neutral' =>
  s === 'SUCCEEDED' ? 'success' : s === 'FAILED' || s === 'PAUSED' ? 'warning' : 'neutral';
const lower = (s: string) => s.charAt(0) + s.slice(1).toLowerCase().replace(/_/g, ' ');

export function RecentRuns({scope}: {scope: ConfirmedScope}): React.JSX.Element | null {
  const tokens = useTheme();
  const {canRead, page} = useAutomationHistory(scope);
  const [open, setOpen] = useState<string | null>(null);
  if (!canRead || page == null || page.runs.length === 0) {
    return null;
  }
  return (
    <View style={[styles.box, {backgroundColor: tokens.surface, borderTopColor: tokens.hairline}]}>
      <Text variant="labelMd">Recent runs</Text>
      {page.runs.map(r => (
        <View key={r.id} style={[styles.group, {borderBottomColor: tokens.hairline}]}>
          <Pressable
            accessibilityRole="button"
            accessibilityState={{expanded: open === r.id}}
            accessibilityLabel={`${r.ruleName}, ${lower(r.status)}`}
            onPress={() => setOpen(open === r.id ? null : r.id)}
            style={styles.head}
          >
            <View style={styles.rowText}>
              <Text variant="bodySm">{r.ruleName}</Text>
              <Text variant="bodySm" color="secondary">
                {runLine(r)}
              </Text>
            </View>
            <StatusTag label={lower(r.status)} semantic={runSemantic(r.status)} />
          </Pressable>
          {open === r.id && (
            <>
              <RunSteps scope={scope} runId={r.id} />
              <OpenTimeline runId={r.id} workspaceId={scope.workspaceId} />
            </>
          )}
        </View>
      ))}
    </View>
  );
}

function OpenTimeline({runId, workspaceId}: {runId: string; workspaceId: string}): React.JSX.Element {
  const navigation = useNavigation<NativeStackNavigationProp<WorkspaceStackParamList>>();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Open the run timeline"
      style={styles.head}
      onPress={() => navigation.navigate('AutomationRun', {runId, workspaceId})}
    >
      <Text variant="labelSm" color="primary">
        Open timeline
      </Text>
    </Pressable>
  );
}

function runLine(r: HistoryRun): string {
  const who = r.ranAs.name ? `as ${r.ranAs.name}` : '';
  const why = r.failureCode ?? r.pausedReason;
  return [who, formatRunDuration(r.durationMs), why ? lower(why) : ''].filter(Boolean).join(' · ');
}

function RunSteps({scope, runId}: {scope: ConfirmedScope; runId: string}): React.JSX.Element {
  const {run, deliveries} = useAutomationRun(scope, runId);
  if (run == null) {
    return (
      <Text variant="bodySm" color="secondary">
        Loading…
      </Text>
    );
  }
  return (
    <View style={styles.steps}>
      {run.steps.map(s => (
        <View key={s.id} style={styles.step}>
          <View style={styles.row}>
            <Text variant="bodySm" style={styles.rowText}>
              {s.capability.split('@')[0]}
            </Text>
            <Text variant="bodySm" color="secondary">
              {lower(s.status)}
            </Text>
          </View>
          {(deliveries[s.id]?.deliveries ?? []).map(d => (
            <View key={d.id} style={styles.row}>
              <Text variant="bodySm" color="secondary" style={styles.rowText}>
                {d.recipient?.name ?? 'Recipient'} · {d.channel.toLowerCase().replace('_', ' ')}
              </Text>
              <StatusTag label={deliveryStateText(d.state)} semantic={deliverySemantic(d.state)} />
            </View>
          ))}
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  box: {borderTopWidth: hairlineWidth, padding: spacing.lg, gap: spacing.sm},
  group: {borderBottomWidth: hairlineWidth, paddingVertical: spacing.sm},
  head: {flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: 44},
  row: {flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingVertical: 2},
  rowText: {flex: 1, gap: 2},
  steps: {gap: spacing.xs, paddingTop: spacing.xs},
  step: {gap: 2},
});
