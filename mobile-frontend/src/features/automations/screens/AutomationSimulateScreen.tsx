/**
 * Automation Simulation Screen.
 *
 * Executes server-side dry-run evaluation against a real workspace task via
 * POST /automations/simulate without executing live actions.
 */

import type {NativeStackScreenProps} from '@react-navigation/native-stack';
import React, {useCallback, useEffect, useState} from 'react';
import {Pressable, ScrollView, StyleSheet, View} from 'react-native';

import {Button} from '../../../design/components/Button';
import {ScreenState} from '../../../design/components/ScreenState';
import {StatusTag} from '../../../design/components/StatusTag';
import {Text} from '../../../design/components/Text';
import {hairlineWidth, radius, spacing, useTheme} from '../../../design/theme';
import type {WorkspaceStackParamList} from '../../../navigation/types';
import type {TaskRow} from '../../tasks/api/schemas';
import {queryTasks} from '../../tasks/api/tasks';
import {useScope} from '../../workspaces';
import {simulateAutomation} from '../api/automationsApi';
import {useAutomationDetail} from '../hooks/useAutomations';
import {describeAction, describeTrigger, type AutomationSimulationResult} from '../types';

type Props = NativeStackScreenProps<WorkspaceStackParamList, 'AutomationSimulate'>;

export function AutomationSimulateScreen({route}: Props): React.JSX.Element {
  const {automationId} = route.params;
  const scope = useScope();
  const tokens = useTheme();
  const {detail} = useAutomationDetail(scope, automationId);

  const [tasks, setTasks] = useState<ReadonlyArray<TaskRow>>([]);
  const [loadingTasks, setLoadingTasks] = useState(true);
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [simResult, setSimResult] = useState<AutomationSimulationResult | null>(null);
  const [errorText, setErrorText] = useState<string | null>(null);

  useEffect(() => {
    setLoadingTasks(true);
    void queryTasks(scope, {limit: 20}).then(res => {
      setLoadingTasks(false);
      if (res != null && res.ok) {
        setTasks(res.data.data);
        if (res.data.data[0] != null) {
          setSelectedTaskId(res.data.data[0].id);
        }
      }
    });
  }, [scope]);

  const handleSimulate = useCallback(async () => {
    if (detail?.activeVersionConfig == null || selectedTaskId == null || running) {
      return;
    }
    setRunning(true);
    setErrorText(null);
    try {
      const cfg = detail.activeVersionConfig;
      const write = await simulateAutomation(scope, {
        taskId: selectedTaskId,
        triggerType: cfg.trigger.triggerType,
        conditions: cfg.conditions,
        actions: cfg.actions,
      });
      if (!write.stillCurrent) {
        return;
      }
      if (write.result.ok) {
        setSimResult(write.result.data);
      } else {
        setErrorText(write.result.problem.detail ?? 'Simulation failed.');
      }
    } finally {
      setRunning(false);
    }
  }, [detail, selectedTaskId, running, scope]);

  if (detail == null || detail.activeVersionConfig == null) {
    return (
      <View style={[styles.container, {backgroundColor: tokens.canvas}]}>
        <ScreenState kind="loading" />
      </View>
    );
  }

  return (
    <ScrollView style={{backgroundColor: tokens.canvas}} contentContainerStyle={styles.content}>
      <View style={[styles.card, {backgroundColor: tokens.surface, borderColor: tokens.borderDefault}]}>
        <Text variant="labelMd">{detail.name}</Text>
        <Text variant="bodySm" color="secondary">
          {describeTrigger(detail.activeVersionConfig.trigger.triggerType)}
        </Text>
      </View>

      <Text variant="labelSm" color="secondary">
        Select sample workspace task
      </Text>
      {loadingTasks ? (
        <ScreenState kind="loading" />
      ) : tasks.length === 0 ? (
        <ScreenState kind="empty" message="Create a task in this workspace to simulate this workflow." />
      ) : (
        <View style={styles.taskList}>
          {tasks.slice(0, 12).map(task => {
            const active = task.id === selectedTaskId;
            return (
              <Pressable
                key={task.id}
                onPress={() => setSelectedTaskId(task.id)}
                style={[
                  styles.taskOption,
                  {
                    borderColor: active ? tokens.brandPrimary : tokens.borderDefault,
                    backgroundColor: active ? tokens.surfaceElevated : tokens.surface,
                  },
                ]}
              >
                <Text variant="labelSm" color={active ? 'brand' : 'primary'} numberOfLines={1}>
                  {task.taskKey != null ? `${task.taskKey} · ` : ''}
                  {task.title}
                </Text>
              </Pressable>
            );
          })}
        </View>
      )}

      <Button
        label="Run dry-run simulation"
        loading={running}
        disabled={selectedTaskId == null}
        onPress={() => void handleSimulate()}
      />

      {errorText != null && (
        <Text variant="bodySm" color="danger">
          {errorText}
        </Text>
      )}

      {simResult != null && (
        <View style={[styles.card, {backgroundColor: tokens.surface, borderColor: tokens.borderDefault}]}>
          <View style={styles.resultHeader}>
            <Text variant="headingSm">Simulation result</Text>
            <StatusTag
              label={simResult.conditionsPassed ? 'Conditions matched' : 'Conditions not met'}
              semantic={simResult.conditionsPassed ? 'success' : 'warning'}
            />
          </View>

          <Text variant="bodySm" color="secondary">
            Task: {simResult.taskTitle}
          </Text>
          <Text variant="bodySm" color="secondary">
            Trigger: {simResult.triggerMatched ? 'Matched' : 'Not matched'}
          </Text>

          {simResult.conditionDetails.length > 0 && (
            <View style={styles.section}>
              <Text variant="labelSm" color="secondary">
                Conditions evaluated
              </Text>
              {simResult.conditionDetails.map((c, idx) => (
                <Text key={`${c.field}:${idx}`} variant="bodySm" color={c.passed ? 'success' : 'danger'}>
                  • {c.field}: {c.passed ? 'Matched' : 'Unmatched'} (actual: {String(c.actual ?? 'empty')})
                </Text>
              ))}
            </View>
          )}

          <View style={styles.section}>
            <Text variant="labelSm" color="secondary">
              Proposed actions
            </Text>
            {simResult.actionsPlanned.length === 0 ? (
              <Text variant="bodySm" color="muted">
                No actions would run because conditions did not match.
              </Text>
            ) : (
              simResult.actionsPlanned.map((act, idx) => (
                <Text key={`${act.actionType}:${idx}`} variant="bodySm">
                  • {describeAction(act.actionType)}
                </Text>
              ))
            )}
          </View>

          <Text variant="labelSm" color="muted">
            No live actions executed (server dry-run simulation).
          </Text>
        </View>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: {flex: 1},
  content: {padding: spacing.base, gap: spacing.md, paddingBottom: spacing['2xl']},
  card: {
    borderWidth: hairlineWidth,
    borderRadius: radius.md,
    padding: spacing.base,
    gap: spacing.xs,
  },
  taskList: {gap: spacing.xs},
  taskOption: {
    borderWidth: hairlineWidth,
    borderRadius: radius.md,
    padding: spacing.md,
  },
  resultHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: spacing.sm,
  },
  section: {gap: 4, marginTop: spacing.xs},
});
