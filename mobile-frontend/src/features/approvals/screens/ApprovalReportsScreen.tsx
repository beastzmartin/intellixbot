/**
 * Approval reports (Mobile Part 11, A14): summary figures and the server's report rows as compact cards
 * (no desktop table). Values the server could not compute show as "—", not zero. CSV export stays on Web.
 */

import React, {useCallback, useState} from 'react';
import {RefreshControl, ScrollView, StyleSheet, View} from 'react-native';

import {useCapability} from '../../../access/usePermission';
import {useScopedQuery} from '../../../api/scoped';
import {MetricCard, MetricGrid} from '../../../components/charts';
import {Chip} from '../../../design/components/Chip';
import {ListGroup, ListRow} from '../../../design/components/ListRow';
import {ScreenState} from '../../../design/components/ScreenState';
import {Segmented} from '../../../design/components/Segmented';
import {SkeletonList} from '../../../design/components/Skeleton';
import {Text} from '../../../design/components/Text';
import {sizes, spacing, useTheme} from '../../../design/theme';
import {useScope} from '../../workspaces';
import {APPROVAL_REPORTS, fetchApprovalReport, metricText, rowCard, type ApprovalReportKey, type ReportPeriod} from '../reportsApi';

const ROW_LIMIT = 50;

export function ApprovalReportsScreen(): React.JSX.Element {
  const scope = useScope();
  const tokens = useTheme();
  const canView = useCapability('approvals.reports') === 'allowed';
  const [key, setKey] = useState<ApprovalReportKey>('summary');
  const [period, setPeriod] = useState<ReportPeriod>('30d');

  const report = useScopedQuery({
    scope,
    key: ['approval-report', key, period],
    enabled: canView,
    load: useCallback((s: AbortSignal) => fetchApprovalReport(scope, key, period, s), [scope, key, period]),
  });

  if (!canView) {
    return <ScreenState kind="denied" message="Approval reports aren’t available with your access." />;
  }
  const data = report.data;
  const sum = data?.summary;

  return (
    <ScrollView style={{backgroundColor: tokens.canvas}} contentContainerStyle={styles.content} refreshControl={<RefreshControl refreshing={report.refreshing} onRefresh={report.refresh} />}>
      <View style={styles.column}>
        <Segmented
          options={[
            {value: '30d', label: '30 days'},
            {value: '90d', label: '90 days'},
            {value: 'all', label: 'All time'},
          ]}
          value={period}
          onChange={setPeriod}
          accessibilityLabel="Report period"
        />
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips} accessibilityRole="radiogroup" accessibilityLabel="Report">
          {APPROVAL_REPORTS.map(r => (
            <Chip key={r.key} label={r.label} role="radio" selected={key === r.key} onPress={() => setKey(r.key)} />
          ))}
        </ScrollView>

        {data == null ? (
          report.status === 'loading' ? <SkeletonList rows={5} label="Loading report" /> : <ScreenState kind={report.status === 'denied' || report.status === 'offline' ? report.status : 'error'} message={report.error} onRetry={report.refresh} />
        ) : (
          <>
            {sum != null && (
              <MetricGrid>
                <MetricCard label="Requests" value={metricText(sum.total)} />
                <MetricCard label="Pending" value={metricText(sum.pending)} />
                <MetricCard label="Overdue" value={metricText(sum.overdue)} />
                <MetricCard label="Approved" value={metricText(sum.approved)} />
                <MetricCard label="Rejected" value={metricText(sum.rejected)} />
                <MetricCard label="In time" value={metricText(sum.slaCompliance, '%')} />
                <MetricCard label="Average time" value={metricText(sum.averageHours, 'h')} />
              </MetricGrid>
            )}
            {data.rows.length === 0 ? (
              <Text variant="bodySm" color="secondary">
                Nothing in this report for the period.
              </Text>
            ) : (
              <ListGroup>
                {data.rows.slice(0, ROW_LIMIT).map((row, i) => {
                  const card = rowCard(row, data.columns);
                  return <ListRow key={String(row.id ?? i)} title={card.title} subtitle={card.lines.join('\n')} />;
                })}
              </ListGroup>
            )}
            {(data.rows.length > ROW_LIMIT || data.truncated) && (
              <Text variant="caption" color="muted">
                {data.truncated ? 'The period has more requests than one report covers; choose a shorter period. ' : ''}
                {data.rows.length > ROW_LIMIT ? `Showing ${ROW_LIMIT} of ${data.rows.length} rows. ` : ''}
                Export the full report as CSV on the web.
              </Text>
            )}
          </>
        )}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: {padding: spacing.base, paddingBottom: spacing['2xl']},
  column: {width: '100%', maxWidth: sizes.maxContent, alignSelf: 'center', gap: spacing.md},
  chips: {gap: spacing.sm, paddingVertical: 2},
});
