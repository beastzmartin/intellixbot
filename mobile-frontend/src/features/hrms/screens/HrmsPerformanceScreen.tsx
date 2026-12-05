import React, {useCallback, useEffect, useState} from 'react';
import {RefreshControl, ScrollView, StyleSheet} from 'react-native';

import {useCapability} from '../../../access/usePermission';
import {MetricCard, MetricGrid} from '../../../components/charts';
import {Panel} from '../../../components/Panel';
import {ListRow, SectionHeader} from '../../../design/components/ListRow';
import {ScreenState} from '../../../design/components/ScreenState';
import {Text} from '../../../design/components/Text';
import {spacing, useTheme} from '../../../design/theme';
import {useScope} from '../../workspaces';
import {acknowledgeHrmsReview, fetchHrmsGoals, fetchHrmsReviews, type HrmsGoal, type HrmsReview} from '../api';

export function HrmsPerformanceScreen(): React.JSX.Element {
  const scope = useScope();
  const tokens = useTheme();
  const canView = useCapability('hrms.performance') === 'allowed';
  const [goals, setGoals] = useState<HrmsGoal[]>([]);
  const [reviews, setReviews] = useState<HrmsReview[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (): Promise<void> => {
    setLoading(true);
    setError(null);
    const [gRes, rRes] = await Promise.all([fetchHrmsGoals(scope), fetchHrmsReviews(scope)]);
    if (gRes?.ok) {
      setGoals(gRes.data);
    } else if (gRes && !gRes.ok) {
      setError(gRes.problem.detail ?? gRes.problem.title);
    }
    if (rRes?.ok) {
      setReviews(rRes.data);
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
    return <ScreenState kind="denied" message="Performance management isn’t available for your role." />;
  }

  return (
    <ScrollView
      style={{backgroundColor: tokens.canvas}}
      contentContainerStyle={styles.content}
      refreshControl={<RefreshControl refreshing={loading} onRefresh={(): void => { void load(); }} tintColor={tokens.textMuted} />}
    >
      {error != null && (
        <Panel title="Performance notice">
          <Text variant="bodySm" color="secondary">{error}</Text>
        </Panel>
      )}
      <Panel title="Performance summary">
        <MetricGrid>
          <MetricCard label="Active goals" value={String(goals.length)} />
          <MetricCard label="Reviews" value={String(reviews.length)} />
        </MetricGrid>
      </Panel>
      <SectionHeader title={`Goals & OKRs (${goals.length})`} />
      {!loading && goals.length === 0 ? (
        <ScreenState kind="empty" message="No goals assigned yet." />
      ) : (
        goals.map(g => (
          <ListRow
            key={g.id}
            title={g.title}
            subtitle={`${g.goalType} · ${g.employee?.fullName ?? 'Employee'} · ${g.status}`}
            meta={`${Number(g.progressPct)}%`}
          />
        ))
      )}
      <SectionHeader title={`Performance reviews (${reviews.length})`} />
      {reviews.map(r => (
        <ListRow
          key={r.id}
          title={r.cycle?.name ?? 'Review cycle'}
          subtitle={`${r.employee?.fullName ?? 'Employee'} · ${r.status}${r.finalRating != null ? ` · Rating ${Number(r.finalRating).toFixed(1)}/5` : ''}`}
          meta={r.status === 'PUBLISHED' ? 'Tap to ack' : r.status}
          onPress={
            r.status === 'PUBLISHED'
              ? (): void => {
                  void acknowledgeHrmsReview(scope, r.id).then(load);
                }
              : undefined
          }
        />
      ))}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: {paddingBottom: spacing['2xl']},
});
