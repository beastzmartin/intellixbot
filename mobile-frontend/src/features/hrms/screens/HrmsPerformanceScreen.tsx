import React, {useCallback, useEffect, useState} from 'react';
import {RefreshControl, ScrollView, StyleSheet, View} from 'react-native';

import {useCapability} from '../../../access/usePermission';
import {MetricCard, MetricGrid} from '../../../components/charts';
import {Panel} from '../../../components/Panel';
import {Button} from '../../../design/components/Button';
import {ListRow, SectionHeader} from '../../../design/components/ListRow';
import {ScreenState} from '../../../design/components/ScreenState';
import {Sheet} from '../../../design/components/Sheet';
import {SkeletonList} from '../../../design/components/Skeleton';
import {StatusTag} from '../../../design/components/StatusTag';
import {Text} from '../../../design/components/Text';
import {Toast} from '../../../design/components/Toast';
import {sizes, spacing, useTheme} from '../../../design/theme';
import {useScope} from '../../workspaces';
import {acknowledgeHrmsReview, fetchHrmsGoals, fetchHrmsReviews, type HrmsGoal, type HrmsReview} from '../api';

export function HrmsPerformanceScreen(): React.JSX.Element {
  const scope = useScope();
  const tokens = useTheme();
  const canView = useCapability('hrms.performance') === 'allowed';
  const [goals, setGoals] = useState<HrmsGoal[]>([]);
  const [reviews, setReviews] = useState<HrmsReview[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [selectedReview, setSelectedReview] = useState<HrmsReview | null>(null);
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

  const handleAcknowledgeReview = async (): Promise<void> => {
    if (selectedReview == null || busyId != null) {
      return;
    }
    setBusyId(selectedReview.id);
    try {
      const res = await acknowledgeHrmsReview(scope, selectedReview.id);
      if (res.result.ok) {
        setToastMessage('Performance review acknowledged.');
        setSelectedReview(null);
        await load();
      } else {
        setError(res.result.problem.detail ?? res.result.problem.title);
      }
    } finally {
      setBusyId(null);
    }
  };

  if (!canView) {
    return <ScreenState kind="denied" message="Performance management isn’t available for your role." />;
  }

  return (
    <View style={styles.flex}>
      <ScrollView
        style={{backgroundColor: tokens.canvas}}
        contentContainerStyle={styles.content}
        refreshControl={<RefreshControl refreshing={loading} onRefresh={(): void => { void load(); }} tintColor={tokens.textMuted} />}
      >
        {error != null && (
          <Panel title="Performance notice">
            <Text variant="bodySm" color="danger" accessibilityLiveRegion="polite">{error}</Text>
          </Panel>
        )}
        <Panel title="Performance summary">
          <MetricGrid>
            <MetricCard label="Active goals" value={String(goals.length)} />
            <MetricCard label="Reviews" value={String(reviews.length)} />
          </MetricGrid>
        </Panel>
        <SectionHeader title={`Goals & OKRs (${goals.length})`} />
        {loading && goals.length === 0 ? (
          <View style={styles.pad}>
            <SkeletonList rows={3} />
          </View>
        ) : !loading && goals.length === 0 ? (
          <ScreenState kind="empty" message="No goals assigned yet." />
        ) : (
          goals.map(g => (
            <ListRow
              key={g.id}
              icon="star"
              title={g.title}
              subtitle={`${g.goalType} · ${g.employee?.fullName ?? 'Employee'} · ${g.status}`}
              meta={`${Number(g.progressPct)}%`}
            />
          ))
        )}
        <SectionHeader title={`Performance reviews (${reviews.length})`} />
        {reviews.map(r => {
          const needsAck = r.status === 'PUBLISHED';
          return (
            <ListRow
              key={r.id}
              icon="check-circle"
              title={r.cycle?.name ?? 'Review cycle'}
              subtitle={`${r.employee?.fullName ?? 'Employee'} · ${r.status}${r.finalRating != null ? ` · Rating ${Number(r.finalRating).toFixed(1)}/5` : ''}`}
              meta={needsAck ? 'Needs ack' : r.status}
              showChevron
              accessibilityHint={needsAck ? 'Opens review summary to confirm acknowledgment' : 'Opens review details'}
              onPress={() => setSelectedReview(r)}
            />
          );
        })}
      </ScrollView>

      {selectedReview != null && (
        <Sheet
          title={selectedReview.cycle?.name ?? 'Performance review'}
          subtitle={selectedReview.employee?.fullName ?? undefined}
          onClose={() => setSelectedReview(null)}
          footer={
            selectedReview.status === 'PUBLISHED' ? (
              <Button
                label="Acknowledge review"
                icon="check-circle"
                size="lg"
                loading={busyId === selectedReview.id}
                disabled={busyId != null}
                accessibilityLabel="Confirm performance review acknowledgment"
                onPress={() => void handleAcknowledgeReview()}
              />
            ) : (
              <Button label="Close" variant="secondary" onPress={() => setSelectedReview(null)} />
            )
          }
        >
          <View style={styles.sheetBody}>
            <StatusTag
              label={selectedReview.status === 'PUBLISHED' ? 'Ready for acknowledgment' : selectedReview.status}
              semantic={selectedReview.status === 'PUBLISHED' ? 'warning' : 'success'}
            />
            {selectedReview.employee?.fullName != null && (
              <ListRow title="Employee" meta={selectedReview.employee.fullName} />
            )}
            {selectedReview.finalRating != null && (
              <ListRow title="Final rating" meta={`${Number(selectedReview.finalRating).toFixed(1)} / 5`} />
            )}
            {selectedReview.status === 'PUBLISHED' && (
              <Text variant="bodySm" color="secondary">
                Acknowledging records that you have reviewed the finalized rating and evaluation feedback.
              </Text>
            )}
          </View>
        </Sheet>
      )}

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
  sheetBody: {padding: spacing.base, gap: spacing.sm},
});
