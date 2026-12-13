/**
 * Project activity, reports and workload (repo unit 12), using the chart kit.
 * GET …/activity (activity.view), …/reports?format=json and …/workload
 * (view_reports). Read only.
 */

import React, {useCallback} from 'react';
import {ScrollView, StyleSheet, View} from 'react-native';

import {useCapability} from '../../../access/usePermission';
import {useScopedQuery} from '../../../api/scoped';
import {BarChart, MetricCard, MetricGrid, ProgressBar} from '../../../components/charts';
import {SkeletonList} from '../../../design/components/Skeleton';
import {Text} from '../../../design/components/Text';
import {sizes, spacing} from '../../../design/theme';
import type {ConfirmedScope} from '../../workspaces/types';
import {fetchProjectActivity, fetchProjectReports, fetchProjectWorkload} from '../api';
import {label} from '../logic';
import type {ProjectDetail, ProjectPermissions} from '../schemas';

export function ActivityReportsTab({scope, project, perms}: {scope: ConfirmedScope; project: ProjectDetail; perms: ProjectPermissions | undefined}): React.JSX.Element {
  const canActivity = useCapability('projects.activity', scope) === 'allowed';
  const canReports = perms?.view_reports === true;
  const activity = useScopedQuery({scope, key: ['project-activity', project.id], enabled: canActivity, load: useCallback((s: AbortSignal) => fetchProjectActivity(scope, project.id, s), [scope, project.id])});
  const reports = useScopedQuery({scope, key: ['project-reports', project.id], enabled: canReports, load: useCallback((s: AbortSignal) => fetchProjectReports(scope, project.id, s), [scope, project.id])});
  const workload = useScopedQuery({scope, key: ['project-workload', project.id], enabled: canReports, load: useCallback((s: AbortSignal) => fetchProjectWorkload(scope, project.id, s), [scope, project.id])});

  const r = reports.data;
  return (
    <ScrollView contentContainerStyle={styles.body}>
      {canReports && r != null && (
        <>
          <MetricGrid>
            <MetricCard label="Completion" value={`${Math.round(r.metrics.completionRate)}%`} />
            <MetricCard label="Overdue" value={r.metrics.overdueTasks} tone={r.metrics.overdueTasks > 0 ? 'danger' : 'default'} />
            <MetricCard label="Tasks" value={`${r.metrics.completedTasks}/${r.metrics.totalTasks}`} />
            <MetricCard label="Hours tracked" value={Math.round(r.metrics.totalTrackedHours)} />
          </MetricGrid>
          {(r.employeeTaskCompletionReport ?? []).length > 0 && <BarChart title="Completed tasks per person" data={(r.employeeTaskCompletionReport ?? []).map(e => ({label: e.name ?? 'Member', value: e.completed}))} />}
        </>
      )}
      {canReports && workload.data != null && (
        <View style={styles.block}>
          <Text variant="labelSm">Workload</Text>
          {workload.data.employees.map(e => (
            <ProgressBar key={e.userId} label={`${e.displayName ?? 'Member'} · ${e.pendingTasks} open${e.overdueTasks > 0 ? `, ${e.overdueTasks} overdue` : ''}`} value={e.utilizationPercent ?? 0} max={100} valueLabel={`${Math.round(e.utilizationPercent ?? 0)}%`} tone={(e.utilizationPercent ?? 0) > 100 ? 'danger' : 'brand'} />
          ))}
          {(workload.data.unassignedTasks ?? []).length > 0 && <Text variant="bodySm" color="warning">{(workload.data.unassignedTasks ?? []).length} task(s) have nobody assigned.</Text>}
        </View>
      )}
      {!canReports && <Text variant="bodySm" color="muted">Reports need the project report permission.</Text>}
      <Text variant="labelSm">Activity</Text>
      {!canActivity && <Text variant="bodySm" color="muted">Activity needs the activity permission.</Text>}
      {canActivity && activity.data == null && (activity.status === 'loading' ? <SkeletonList rows={3} /> : <Text variant="bodySm" color="muted">{activity.error ?? 'Activity could not be loaded.'}</Text>)}
      {(activity.data ?? []).slice(0, 50).map(a => (
        <Text key={a.id} variant="bodySm" color="secondary" accessible>
          {new Date(a.createdAt).toLocaleString()} · {a.actor?.displayName ?? 'Someone'} · {label(a.activityType.replace(/^project\./, '').replace(/\./g, ' '))}
          {a.newValue != null && a.newValue.length < 80 ? ` · ${a.newValue}` : ''}
        </Text>
      ))}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  body: {
    padding: spacing.base,
    gap: spacing.sm,
    paddingBottom: spacing.xl * 2,
    width: '100%',
    maxWidth: sizes.maxContent,
    alignSelf: 'center',
  },
  block: {gap: spacing.xs},
});
