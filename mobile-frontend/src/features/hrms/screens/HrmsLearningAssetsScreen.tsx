import React, {useCallback, useEffect, useState} from 'react';
import {RefreshControl, ScrollView, StyleSheet} from 'react-native';

import {useCapability} from '../../../access/usePermission';
import {Panel} from '../../../components/Panel';
import {ListRow, SectionHeader} from '../../../design/components/ListRow';
import {ScreenState} from '../../../design/components/ScreenState';
import {Text} from '../../../design/components/Text';
import {spacing, useTheme} from '../../../design/theme';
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
  const [error, setError] = useState<string | null>(null);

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
    <ScrollView
      style={{backgroundColor: tokens.canvas}}
      contentContainerStyle={styles.content}
      refreshControl={<RefreshControl refreshing={loading} onRefresh={(): void => { void load(); }} tintColor={tokens.textMuted} />}
    >
      {error != null && (
        <Panel title="Notice">
          <Text variant="bodySm" color="secondary">{error}</Text>
        </Panel>
      )}
      {canLearning && (
        <>
          <SectionHeader title={`Assigned training (${enrollments.length})`} />
          {enrollments.length === 0 ? (
            <ScreenState kind="empty" message="No training enrollments assigned." />
          ) : (
            enrollments.map(en => (
              <ListRow
                key={en.id}
                title={en.program?.title ?? 'Training program'}
                subtitle={`${en.status} · ${en.progressPct}%${en.dueDate ? ` · Due ${en.dueDate.slice(0, 10)}` : ''}`}
                meta={en.status === 'COMPLETED' ? 'Completed' : 'Tap to complete'}
                onPress={
                  en.status !== 'COMPLETED'
                    ? (): void => {
                        void completeHrmsTrainingEnrollment(scope, en.id).then(load);
                      }
                    : undefined
                }
              />
            ))
          )}
        </>
      )}
      {canAssets && (
        <>
          <SectionHeader title={`Assigned company assets (${assets.length})`} />
          {assets.length === 0 ? (
            <ScreenState kind="empty" message="No company assets assigned." />
          ) : (
            assets.map(a => {
              const latest = a.assignments[0];
              const needsAck = latest != null && latest.acknowledgedAt == null && a.status === 'ASSIGNED';
              return (
                <ListRow
                  key={a.id}
                  title={`${a.name} (${a.assetTag})`}
                  subtitle={`${a.category} · Condition ${a.condition} · ${a.status}`}
                  meta={needsAck ? 'Tap to ack' : a.status}
                  onPress={
                    needsAck
                      ? (): void => {
                          void acknowledgeHrmsAsset(scope, latest.id).then(load);
                        }
                      : undefined
                  }
                />
              );
            })
          )}
        </>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: {paddingBottom: spacing['2xl']},
});
