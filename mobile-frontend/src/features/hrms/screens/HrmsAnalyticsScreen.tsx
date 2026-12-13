import React, {useCallback, useEffect, useState} from 'react';
import {RefreshControl, ScrollView, StyleSheet, View} from 'react-native';

import {useCapability} from '../../../access/usePermission';
import {BarChart, MetricCard, MetricGrid} from '../../../components/charts';
import {Panel} from '../../../components/Panel';
import {MoreOptionsToggle} from '../../../design/components/Disclosure';
import {ListRow} from '../../../design/components/ListRow';
import {ScreenState} from '../../../design/components/ScreenState';
import {SkeletonList} from '../../../design/components/Skeleton';
import {Text} from '../../../design/components/Text';
import {sizes, spacing, useTheme} from '../../../design/theme';
import {useScope} from '../../workspaces';
import {
  fetchHrmsAnalyticsDashboard,
  fetchHrmsAttendanceUtilization,
  type HrmsAnalyticsDashboard,
  type HrmsAttendanceTaskUtilization,
} from '../api';

export function HrmsAnalyticsScreen(): React.JSX.Element {
  const scope = useScope();
  const tokens = useTheme();
  const canView = useCapability('hrms.analytics') === 'allowed';

  const [data, setData] = useState<HrmsAnalyticsDashboard | null>(null);
  const [util, setUtil] = useState<HrmsAttendanceTaskUtilization | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showBreakdowns, setShowBreakdowns] = useState(false);

  const load = useCallback(async (): Promise<void> => {
    setLoading(true);
    setError(null);
    const [res, utilRes] = await Promise.all([
      fetchHrmsAnalyticsDashboard(scope),
      fetchHrmsAttendanceUtilization(scope).catch(() => null),
    ]);
    if (res?.ok) {
      setData(res.data);
    } else if (res && !res.ok) {
      setError(res.problem.detail ?? res.problem.title);
    }
    if (utilRes?.ok) {
      setUtil(utilRes.data);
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
    return <ScreenState kind="denied" message="HR Analytics isn’t available for your role in this workspace." />;
  }

  const wf = data?.workforce;
  const att = data?.leaveAndAttendance;

  return (
    <ScrollView
      style={{backgroundColor: tokens.canvas}}
      contentContainerStyle={styles.content}
      refreshControl={
        <RefreshControl
          refreshing={loading}
          onRefresh={(): void => {
            void load();
          }}
          tintColor={tokens.textMuted}
        />
      }
    >
      {error != null && (
        <View accessibilityRole="alert" accessibilityLiveRegion="polite">
          <Panel title="Analytics notice">
            <Text variant="bodySm" color="secondary">
              {error}
            </Text>
          </Panel>
        </View>
      )}

      {loading && data == null && (
        <View style={styles.pad}>
          <SkeletonList rows={4} />
        </View>
      )}

      {wf != null && (
        <Panel title={`Workforce metrics (${data?.scope ?? 'ALL'})`}>
          <MetricGrid>
            <MetricCard label="Active" value={String(wf.activeHeadcount)} />
            <MetricCard label="Net growth" value={String(wf.netGrowth)} />
            <MetricCard label="Retention" value={`${String(wf.retentionRatePct)}%`} />
            <MetricCard label="Avg tenure" value={`${String(wf.avgTenureMonths)}m`} />
          </MetricGrid>
        </Panel>
      )}

      {att != null && (
        <Panel title="Attendance & leave">
          <MetricGrid>
            <MetricCard label="Absenteeism" value={`${String(att.absenteeismRatePct)}%`} />
            <MetricCard label="Overtime hrs" value={String(att.totalOvertimeHours)} />
            <MetricCard label="Leave days" value={String(att.approvedLeaveDays)} />
            <MetricCard
              label="Training %"
              value={`${String(data?.performanceAndLearning?.trainingCompletionPct ?? 100)}%`}
            />
          </MetricGrid>
        </Panel>
      )}

      {data?.payroll != null && (
        <Panel title="Payroll cost governance">
          {data.payroll.restricted ? (
            <Text variant="bodySm" color="secondary">
              {data.payroll.reason ?? 'Payroll cost aggregates are restricted by RBAC or cohort privacy thresholds.'}
            </Text>
          ) : (
            <MetricGrid>
              <MetricCard label="Total CTC" value={String(data.payroll.totalCtcCost ?? 0)} />
              <MetricCard label="Total Net" value={String(data.payroll.totalNetPay ?? 0)} />
            </MetricGrid>
          )}
        </Panel>
      )}

      {((wf != null && wf.departmentDistribution.length > 0) || util != null) && (
        <View style={styles.pad}>
          <MoreOptionsToggle
            label="More breakdowns"
            summary={wf != null && wf.departmentDistribution.length > 0 ? `${String(wf.departmentDistribution.length)} departments${util != null ? ' & advisory task utilization' : ''}` : 'Advisory task utilization'}
            expanded={showBreakdowns}
            onToggle={(): void => {
              setShowBreakdowns(v => !v);
            }}
          >
            {wf != null && wf.departmentDistribution.length > 0 && (
              <>
                <Panel title="Headcount by department">
                  <BarChart
                    title="Department distribution"
                    data={wf.departmentDistribution.map(d => ({label: d.name, value: d.count}))}
                  />
                </Panel>
                {wf.departmentDistribution.map(dept => (
                  <ListRow
                    key={dept.name}
                    title={dept.name}
                    meta={String(dept.count)}
                    accessibilityRole="text"
                    accessibilityLabel={`${dept.name}: ${String(dept.count)} employees`}
                  />
                ))}
              </>
            )}

            {util != null && (
              <Panel title="Task utilization (advisory · no payroll impact)">
                {util.tasksModuleSubscribed && util.summary != null ? (
                  <MetricGrid>
                    <MetricCard label="Attended hrs" value={`${util.summary.attendedHours}h`} />
                    <MetricCard label="Task logged" value={`${util.summary.loggedTaskHours}h`} />
                    <MetricCard label="Utilization" value={`${util.summary.overallUtilizationPct}%`} />
                    <MetricCard label="Billable hrs" value={`${util.summary.billableHours}h`} />
                  </MetricGrid>
                ) : (
                  <Text variant="bodySm" color="secondary">
                    {util.message ?? 'Tasks module not subscribed; payroll runs strictly from Attendance & Leave.'}
                  </Text>
                )}
              </Panel>
            )}
          </MoreOptionsToggle>
        </View>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: {
    paddingBottom: spacing['2xl'],
    width: '100%',
    maxWidth: sizes.maxContent,
    alignSelf: 'center',
  },
  pad: {padding: spacing.base},
});
