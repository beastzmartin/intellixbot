import React, {useCallback, useEffect, useState} from 'react';
import {RefreshControl, ScrollView, StyleSheet, View} from 'react-native';

import {useCapability} from '../../../access/usePermission';
import {Panel} from '../../../components/Panel';
import {ListRow, SectionHeader} from '../../../design/components/ListRow';
import {ScreenState} from '../../../design/components/ScreenState';
import {Text} from '../../../design/components/Text';
import {spacing, useTheme} from '../../../design/theme';
import {useScope} from '../../workspaces';
import {fetchHrmsOnboardingPlans, updateHrmsOnboardingTask, type HrmsOnboardingPlan} from '../api';

export function HrmsOnboardingScreen(): React.JSX.Element {
  const scope = useScope();
  const tokens = useTheme();
  const canView = useCapability('hrms.onboarding') === 'allowed';
  const [plans, setPlans] = useState<HrmsOnboardingPlan[]>([]);
  const [tasksSynced, setTasksSynced] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (): Promise<void> => {
    setLoading(true);
    setError(null);
    const res = await fetchHrmsOnboardingPlans(scope);
    if (res?.ok) {
      setPlans(res.data.items);
      setTasksSynced(res.data.tasksModuleSubscribed);
    } else if (res && !res.ok) {
      setError(res.problem.detail ?? res.problem.title);
    }
    setLoading(false);
  }, [scope]);

  useEffect(() => {
    if (canView) {
      void load();
    } else {
      setLoading(false);
    }
  }, [canView, load]);

  if (!canView) {
    return <ScreenState kind="denied" message="Onboarding isn’t available for your role." />;
  }

  return (
    <ScrollView
      style={{backgroundColor: tokens.canvas}}
      contentContainerStyle={styles.content}
      refreshControl={<RefreshControl refreshing={loading} onRefresh={(): void => { void load(); }} tintColor={tokens.textMuted} />}
    >
      {error != null && (
        <Panel title="Onboarding notice">
          <Text variant="bodySm" color="secondary">{error}</Text>
        </Panel>
      )}
      <Panel title="Checklist sync mode">
        <Text variant="bodySm" color="secondary">
          {tasksSynced ? 'Connected to Tasks module for departmental handoffs.' : 'Running in standalone HRMS checklist mode.'}
        </Text>
      </Panel>
      {!loading && plans.length === 0 ? (
        <ScreenState kind="empty" message="No active onboarding plans." />
      ) : (
        plans.map(plan => (
          <View key={plan.id}>
            <SectionHeader title={`${plan.employee?.fullName ?? 'Employee'} (${plan.progressPct}% · ${plan.probationStatus})`} />
            {plan.tasks.map(t => (
              <ListRow
                key={t.id}
                title={t.title}
                subtitle={`${t.phase} · ${t.assigneeRole}${t.linkedTaskId ? ' · Task linked' : ''}`}
                meta={t.status === 'COMPLETED' ? 'Done' : 'Tap to complete'}
                onPress={(): void => {
                  const next = t.status === 'COMPLETED' ? 'PENDING' : 'COMPLETED';
                  void updateHrmsOnboardingTask(scope, t.id, next).then(load);
                }}
              />
            ))}
          </View>
        ))
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: {paddingBottom: spacing['2xl']},
});
