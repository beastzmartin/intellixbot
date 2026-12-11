import React, {useCallback, useEffect, useState} from 'react';
import {RefreshControl, ScrollView, StyleSheet, View} from 'react-native';

import {useCapability} from '../../../access/usePermission';
import {Panel} from '../../../components/Panel';
import {ConfirmActionSheet} from '../../../design/components/ActionMenuSheet';
import {ListRow, SectionHeader} from '../../../design/components/ListRow';
import {ScreenState} from '../../../design/components/ScreenState';
import {SkeletonList} from '../../../design/components/Skeleton';
import {Text} from '../../../design/components/Text';
import {Toast} from '../../../design/components/Toast';
import {sizes, spacing, useTheme} from '../../../design/theme';
import {useScope} from '../../workspaces';
import {fetchHrmsOnboardingPlans, updateHrmsOnboardingTask, type HrmsOnboardingPlan} from '../api';

export function HrmsOnboardingScreen(): React.JSX.Element {
  const scope = useScope();
  const tokens = useTheme();
  const canView = useCapability('hrms.onboarding') === 'allowed';
  const [plans, setPlans] = useState<HrmsOnboardingPlan[]>([]);
  const [tasksSynced, setTasksSynced] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [selectedTask, setSelectedTask] = useState<{
    id: string;
    title: string;
    detail: string;
    nextStatus: 'PENDING' | 'COMPLETED';
  } | null>(null);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (toastMessage == null) {
      return;
    }
    const timer = setTimeout(() => setToastMessage(null), 3000);
    return () => clearTimeout(timer);
  }, [toastMessage]);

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
    <View style={styles.flex}>
      <ScrollView
        style={{backgroundColor: tokens.canvas}}
        contentContainerStyle={styles.content}
        refreshControl={<RefreshControl refreshing={loading} onRefresh={(): void => { void load(); }} tintColor={tokens.textMuted} />}
      >
        {error != null && (
          <Panel title="Onboarding notice">
            <Text variant="bodySm" color="danger" accessibilityLiveRegion="polite">{error}</Text>
          </Panel>
        )}
        <Panel title="Checklist sync mode">
          <Text variant="bodySm" color="secondary">
            {tasksSynced ? 'Connected to Tasks module for departmental handoffs.' : 'Running in standalone HRMS checklist mode.'}
          </Text>
        </Panel>
        {loading && plans.length === 0 ? (
          <View style={styles.pad}>
            <SkeletonList rows={4} />
          </View>
        ) : !loading && plans.length === 0 ? (
          <ScreenState kind="empty" message="No active onboarding plans." />
        ) : (
          plans.map(plan => (
            <View key={plan.id}>
              <SectionHeader title={`${plan.employee?.fullName ?? 'Employee'} (${plan.progressPct}% · ${plan.probationStatus})`} />
              {plan.tasks.map(t => {
                const completed = t.status === 'COMPLETED';
                return (
                  <ListRow
                    key={t.id}
                    icon={completed ? 'check-circle' : 'clock'}
                    title={t.title}
                    subtitle={`${t.phase} · ${t.assigneeRole}${t.linkedTaskId ? ' · Task linked' : ''}`}
                    meta={completed ? 'Done' : 'Pending'}
                    showChevron
                    accessibilityHint={completed ? 'Opens confirmation to mark step incomplete' : 'Opens confirmation to complete onboarding step'}
                    onPress={() =>
                      setSelectedTask({
                        id: t.id,
                        title: t.title,
                        detail: `${t.phase} · Assigned to ${t.assigneeRole}`,
                        nextStatus: completed ? 'PENDING' : 'COMPLETED',
                      })
                    }
                  />
                );
              })}
            </View>
          ))
        )}
      </ScrollView>

      <ConfirmActionSheet
        visible={selectedTask != null}
        title={
          selectedTask?.nextStatus === 'COMPLETED'
            ? 'Complete onboarding step?'
            : 'Reopen onboarding step?'
        }
        summary={selectedTask != null ? `${selectedTask.title}\n${selectedTask.detail}` : ''}
        confirmLabel={selectedTask?.nextStatus === 'COMPLETED' ? 'Mark complete' : 'Mark pending'}
        busy={busyId != null}
        onClose={() => setSelectedTask(null)}
        onConfirm={async () => {
          if (selectedTask == null) {
            return;
          }
          setBusyId(selectedTask.id);
          try {
            const res = await updateHrmsOnboardingTask(scope, selectedTask.id, selectedTask.nextStatus);
            if (res.result.ok) {
              setToastMessage(
                selectedTask.nextStatus === 'COMPLETED' ? 'Step marked complete.' : 'Step reopened.',
              );
              setSelectedTask(null);
              await load();
            } else {
              setError(res.result.problem.detail ?? res.result.problem.title);
            }
          } finally {
            setBusyId(null);
          }
        }}
      />

      {toastMessage != null && (
        <Toast message={toastMessage} actionLabel="Dismiss" onAction={() => setToastMessage(null)} />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  flex: {flex: 1},
  content: {
    paddingBottom: spacing['2xl'],
    width: '100%',
    maxWidth: sizes.maxContent,
    alignSelf: 'center',
  },
  pad: {padding: spacing.base},
});
