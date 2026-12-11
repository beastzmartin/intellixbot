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
import {
  acknowledgeHrmsAsset,
  completeHrmsTrainingEnrollment,
  fetchHrmsAssets,
  fetchHrmsTrainingPrograms,
  type HrmsAssetItem,
  type HrmsTrainingEnrollment,
} from '../api';

export function HrmsLearningAssetsScreen(): React.JSX.Element {
  const scope = useScope();
  const tokens = useTheme();
  const canLearning = useCapability('hrms.learning') === 'allowed';
  const canAssets = useCapability('hrms.assets') === 'allowed';
  const canView = canLearning || canAssets;

  const [enrollments, setEnrollments] = useState<HrmsTrainingEnrollment[]>([]);
  const [assets, setAssets] = useState<HrmsAssetItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [pendingAction, setPendingAction] = useState<
    | {kind: 'training'; id: string; title: string; summary: string}
    | {kind: 'asset'; id: string; title: string; summary: string}
    | null
  >(null);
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
    const [pRes, aRes] = await Promise.all([
      canLearning ? fetchHrmsTrainingPrograms(scope) : Promise.resolve(null),
      canAssets ? fetchHrmsAssets(scope) : Promise.resolve(null),
    ]);
    if (pRes?.ok) {
      setEnrollments(pRes.data.enrollments);
    } else if (pRes && !pRes.ok) {
      setError(pRes.problem.detail ?? pRes.problem.title);
    }
    if (aRes?.ok) {
      setAssets(aRes.data);
    }
    setLoading(false);
  }, [canAssets, canLearning, scope]);

  useEffect(() => {
    if (canView) {
      void load();
    } else {
      setLoading(false);
    }
  }, [canView, load]);

  if (!canView) {
    return <ScreenState kind="denied" message="Learning and assets aren’t available for your role." />;
  }

  return (
    <View style={styles.flex}>
      <ScrollView
        style={{backgroundColor: tokens.canvas}}
        contentContainerStyle={styles.content}
        refreshControl={<RefreshControl refreshing={loading} onRefresh={(): void => { void load(); }} tintColor={tokens.textMuted} />}
      >
        {error != null && (
          <Panel title="Notice">
            <Text variant="bodySm" color="danger" accessibilityLiveRegion="polite">{error}</Text>
          </Panel>
        )}
        {loading && enrollments.length === 0 && assets.length === 0 && (
          <View style={styles.pad}>
            <SkeletonList rows={4} />
          </View>
        )}
        {canLearning && (
          <>
            <SectionHeader title={`Assigned training (${enrollments.length})`} />
            {!loading && enrollments.length === 0 ? (
              <ScreenState kind="empty" message="No training enrollments assigned." />
            ) : (
              enrollments.map(en => {
                const isDone = en.status === 'COMPLETED';
                const title = en.program?.title ?? 'Training program';
                return (
                  <ListRow
                    key={en.id}
                    icon={isDone ? 'check-circle' : 'star'}
                    title={title}
                    subtitle={`${en.status} · ${en.progressPct}%${en.dueDate ? ` · Due ${en.dueDate.slice(0, 10)}` : ''}`}
                    meta={isDone ? 'Completed' : 'Action needed'}
                    showChevron={!isDone}
                    accessibilityHint={!isDone ? 'Opens confirmation to mark training complete' : undefined}
                    onPress={
                      !isDone
                        ? () =>
                            setPendingAction({
                              kind: 'training',
                              id: en.id,
                              title: 'Complete training course?',
                              summary: `${title}${en.dueDate ? ` (Due ${en.dueDate.slice(0, 10)})` : ''}`,
                            })
                        : undefined
                    }
                  />
                );
              })
            )}
          </>
        )}
        {canAssets && (
          <>
            <SectionHeader title={`Assigned company assets (${assets.length})`} />
            {!loading && assets.length === 0 ? (
              <ScreenState kind="empty" message="No company assets assigned." />
            ) : (
              assets.map(a => {
                const latest = a.assignments[0];
                const needsAck = latest != null && latest.acknowledgedAt == null && a.status === 'ASSIGNED';
                return (
                  <ListRow
                    key={a.id}
                    icon="layers"
                    title={`${a.name} (${a.assetTag})`}
                    subtitle={`${a.category} · Condition ${a.condition} · ${a.status}`}
                    meta={needsAck ? 'Needs ack' : a.status}
                    showChevron={needsAck}
                    accessibilityHint={needsAck ? 'Opens confirmation to acknowledge asset custody' : undefined}
                    onPress={
                      needsAck
                        ? () =>
                            setPendingAction({
                              kind: 'asset',
                              id: latest.id,
                              title: 'Acknowledge company asset?',
                              summary: `${a.name} (${a.assetTag}) · Condition: ${a.condition}`,
                            })
                        : undefined
                    }
                  />
                );
              })
            )}
          </>
        )}
      </ScrollView>

      <ConfirmActionSheet
        visible={pendingAction != null}
        title={pendingAction?.title ?? 'Confirm action'}
        summary={pendingAction?.summary}
        confirmLabel={pendingAction?.kind === 'training' ? 'Mark complete' : 'Acknowledge asset'}
        busy={busyId != null}
        onClose={() => setPendingAction(null)}
        onConfirm={async () => {
          if (pendingAction == null) {
            return;
          }
          setBusyId(pendingAction.id);
          try {
            const res =
              pendingAction.kind === 'training'
                ? await completeHrmsTrainingEnrollment(scope, pendingAction.id)
                : await acknowledgeHrmsAsset(scope, pendingAction.id);
            if (res.result.ok) {
              setToastMessage(
                pendingAction.kind === 'training'
                  ? 'Training completed.'
                  : 'Asset receipt acknowledged.',
              );
              setPendingAction(null);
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
