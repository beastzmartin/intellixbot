import React, {useCallback, useMemo, useState} from 'react';
import {RefreshControl, ScrollView, StyleSheet, View} from 'react-native';

import {useCapability} from '../../../access/usePermission';
import {useScopedQuery} from '../../../api/scoped';
import {BarChart, DonutChart, MetricCard, MetricGrid, ProgressBar} from '../../../components/charts';
import {DateField} from '../../../components/DateField';
import {formatDayKey, isValidDayKey, serverDayKey} from '../../../components/dates';
import {Panel} from '../../../components/Panel';
import {SyncNotice} from '../../../components/SyncNotice';
import {Chip} from '../../../design/components/Chip';
import {MoreOptionsToggle} from '../../../design/components/Disclosure';
import {ListRow} from '../../../design/components/ListRow';
import {ScreenState} from '../../../design/components/ScreenState';
import {Segmented} from '../../../design/components/Segmented';
import {SkeletonList} from '../../../design/components/Skeleton';
import {Text} from '../../../design/components/Text';
import {sizes, spacing, useTheme} from '../../../design/theme';
import {useCachedScopedQuery} from '../../../infrastructure/offline/useCachedScopedQuery';
import {useIsOnline} from '../../../infrastructure/offline/useConnectivity';
import {useScope} from '../../workspaces';
import {
  DepartmentAnalyticsSchema,
  OrganizationAnalyticsSchema,
  PersonalAnalyticsSchema,
  ProjectAnalyticsSchema,
  categoryData,
  fetchDepartmentAnalytics,
  fetchFilterOptions,
  fetchOrganizationAnalytics,
  fetchPersonalAnalytics,
  fetchProjectAnalytics,
  priorityData,
  type AnalyticsRange,
} from '../api';

type View_ = 'personal' | 'project' | 'department' | 'organization';

const RANGE_OPTIONS: ReadonlyArray<{value: AnalyticsRange; label: string}> = [
  {value: 'TODAY', label: 'Today'},
  {value: 'THIS_WEEK', label: 'This week'},
  {value: 'THIS_MONTH', label: 'This month'},
  {value: 'CUSTOM', label: 'Custom'},
];

/** Simple analytics centre: every figure is the server's; nothing is computed from local task lists. */
export function AnalyticsScreen(): React.JSX.Element {
  const scope = useScope();
  const tokens = useTheme();
  const online = useIsOnline();
  const canAnalytics = useCapability('analytics.read') === 'allowed';
  const canDepartments = useCapability('analytics.departments') === 'allowed';
  const canDashboard = useCapability('dashboard.read') === 'allowed';
  const hasOrg = !scope.isPersonal && scope.organizationId != null;

  const views = useMemo(() => {
    const v: Array<{value: View_; label: string}> = [{value: 'personal', label: 'Personal'}];
    if (canAnalytics && canDashboard) {
      v.push({value: 'project', label: 'Project'});
    }
    if (canDepartments && canDashboard && !scope.isPersonal) {
      v.push({value: 'department', label: 'Team'});
    }
    if (canAnalytics && hasOrg) {
      v.push({value: 'organization', label: 'Organization'});
    }
    return v;
  }, [canAnalytics, canDepartments, canDashboard, hasOrg, scope.isPersonal]);
  const [view, setView] = useState<View_>('personal');

  // Personal range
  const [range, setRange] = useState<AnalyticsRange>('THIS_MONTH');
  const [customStart, setCustomStart] = useState('');
  const [customEnd, setCustomEnd] = useState('');
  const customReady = isValidDayKey(customStart) && isValidDayKey(customEnd) && customStart <= customEnd;
  const effectiveRange: AnalyticsRange = range === 'CUSTOM' && !customReady ? 'THIS_MONTH' : range;
  const rangeKey = effectiveRange === 'CUSTOM' ? `${customStart}_${customEnd}` : effectiveRange;

  const personal = useCachedScopedQuery({
    scope,
    key: ['analytics', 'personal', rangeKey],
    enabled: view === 'personal',
    namespace: `analytics.personal.${rangeKey}`,
    schema: PersonalAnalyticsSchema,
    load: useCallback(
      (signal: AbortSignal) =>
        fetchPersonalAnalytics(scope, {range: effectiveRange, startDate: customStart, endDate: customEnd}, signal),
      [scope, effectiveRange, customStart, customEnd],
    ),
  });

  const options = useScopedQuery({
    scope,
    key: ['analytics', 'filter-options'],
    enabled: canDashboard && (view === 'project' || view === 'department'),
    load: useCallback((signal: AbortSignal) => fetchFilterOptions(scope, signal), [scope]),
  });
  const [projectId, setProjectId] = useState<string | null>(null);
  const [departmentId, setDepartmentId] = useState<string | null>(null);
  const [breakdownOpen, setBreakdownOpen] = useState(false);

  const project = useCachedScopedQuery({
    scope,
    key: ['analytics', 'project', projectId],
    enabled: view === 'project' && projectId != null,
    namespace: `analytics.project.${projectId ?? ''}`,
    schema: ProjectAnalyticsSchema,
    load: useCallback(
      (signal: AbortSignal) => (projectId == null ? Promise.resolve(null) : fetchProjectAnalytics(scope, projectId, signal)),
      [scope, projectId],
    ),
  });

  const department = useCachedScopedQuery({
    scope,
    key: ['analytics', 'department', departmentId],
    enabled: view === 'department' && departmentId != null,
    namespace: `analytics.department.${departmentId ?? ''}`,
    schema: DepartmentAnalyticsSchema,
    load: useCallback(
      (signal: AbortSignal) =>
        departmentId == null ? Promise.resolve(null) : fetchDepartmentAnalytics(scope, departmentId, signal),
      [scope, departmentId],
    ),
  });

  const organization = useCachedScopedQuery({
    scope,
    key: ['analytics', 'organization'],
    enabled: view === 'organization',
    namespace: 'analytics.organization',
    schema: OrganizationAnalyticsSchema,
    load: useCallback((signal: AbortSignal) => fetchOrganizationAnalytics(scope, signal), [scope]),
  });

  const active = view === 'personal' ? personal : view === 'project' ? project : view === 'department' ? department : organization;

  return (
    <ScrollView
      style={{backgroundColor: tokens.canvas}}
      contentContainerStyle={styles.content}
      refreshControl={<RefreshControl refreshing={active.refreshing} onRefresh={active.refresh} tintColor={tokens.textMuted} />}
    >
      {views.length > 1 && <Segmented options={views} value={view} onChange={setView} />}
      <SyncNotice stale={active.stale} syncedAt={active.syncedAt} offline={!online} />

      {view === 'personal' && (
        <>
          <Segmented options={RANGE_OPTIONS} value={range} onChange={setRange} />
          {range === 'CUSTOM' && (
            <View style={styles.custom}>
              <View style={styles.flex}>
                <DateField label="From" value={customStart} onChange={setCustomStart} />
              </View>
              <View style={styles.flex}>
                <DateField
                  label="To"
                  value={customEnd}
                  onChange={setCustomEnd}
                  error={isValidDayKey(customStart) && isValidDayKey(customEnd) && customEnd < customStart ? 'Must be on or after the start.' : null}
                />
              </View>
            </View>
          )}
          {range === 'CUSTOM' && !customReady && (
            <Text variant="caption" color="muted" style={styles.note}>
              Showing this month until both dates are valid.
            </Text>
          )}
          <QueryBody q={personal}>
            {d => (
              <>
                <Panel title="My tasks">
                  <Text variant="caption" color="muted">
                    Counts cover all your current tasks in this workspace. The date range applies to time tracked.
                  </Text>
                  <View style={styles.bleed}>
                    <MetricGrid>
                      <MetricCard label="Total" value={d.totalTasks} />
                      <MetricCard label="Completed" value={d.completedCount} tone="success" />
                      <MetricCard label="Pending" value={d.activeCount} />
                      <MetricCard label="Overdue" value={d.overdueCount} tone={d.overdueCount > 0 ? 'danger' : 'default'} />
                      <MetricCard label="Time tracked" value={`${d.totalTrackedHours}h`} hint="In the selected range" />
                      <MetricCard label="On time" value={d.onTimeRate == null ? null : `${d.onTimeRate}%`} hint="Completed tasks with a due date" />
                    </MetricGrid>
                  </View>
                  <ProgressBar label="Completion rate" value={d.completedCount} max={d.totalTasks} valueLabel={`${d.completionRate}%`} />
                </Panel>
                <Panel>
                  <DonutChart title="Tasks by status" data={categoryData(d.statusCategoryBreakdown)} centerLabel="tasks" />
                </Panel>
                <View style={styles.breakdownWrap}>
                  <MoreOptionsToggle
                    label="More breakdown"
                    summary="Tasks by priority chart"
                    expanded={breakdownOpen}
                    onToggle={() => setBreakdownOpen(v => !v)}
                  >
                    <Panel>
                      <BarChart title="Tasks by priority" data={priorityData(d.priorityBreakdown)} />
                    </Panel>
                  </MoreOptionsToggle>
                </View>
              </>
            )}
          </QueryBody>
        </>
      )}

      {view === 'project' && (
        <>
          <Picker
            label="Project"
            status={options.status}
            items={options.data?.options.projects ?? []}
            selected={projectId}
            onSelect={setProjectId}
          />
          {projectId != null && (
            <QueryBody q={project}>
              {d => (
                <>
                  <Panel title={d.projectName}>
                    <Text variant="caption" color="muted">
                      Current figures for this project; no date range applies.
                    </Text>
                    <View style={styles.bleed}>
                      <MetricGrid>
                        <MetricCard label="Total" value={d.totalTasks} />
                        <MetricCard label="Completed" value={d.completedTasks} tone="success" />
                        <MetricCard label="In progress" value={d.activeTasks} />
                        <MetricCard label="Overdue" value={d.overdueTasks} tone={d.overdueTasks > 0 ? 'danger' : 'default'} />
                      </MetricGrid>
                    </View>
                    <ProgressBar label="Project progress" value={d.completedTasks} max={d.totalTasks} valueLabel={`${d.completionRate}%`} />
                  </Panel>
                  {d.milestones.length > 0 && (
                    <Panel title="Milestones">
                      <View style={styles.bleed}>
                        {d.milestones.map(m => (
                          <ListRow
                            key={m.id}
                            title={m.title}
                            subtitle={m.status ?? null}
                            meta={m.targetDate != null ? formatDayKey(serverDayKey(m.targetDate)) : null}
                          />
                        ))}
                      </View>
                    </Panel>
                  )}
                </>
              )}
            </QueryBody>
          )}
        </>
      )}

      {view === 'department' && (
        <>
          <Picker
            label="Department"
            status={options.status}
            items={options.data?.options.departments ?? []}
            selected={departmentId}
            onSelect={setDepartmentId}
          />
          {departmentId != null && (
            <QueryBody q={department}>
              {d => (
                <>
                  <Panel title={d.departmentName}>
                    <Text variant="caption" color="muted">
                      Current figures for this department; no date range applies.
                    </Text>
                    <View style={styles.bleed}>
                      <MetricGrid>
                        <MetricCard label="Total" value={d.totalTasks} />
                        <MetricCard label="Completed" value={d.completedTasks} tone="success" />
                        <MetricCard label="Overdue" value={d.overdueTasks} tone={d.overdueTasks > 0 ? 'danger' : 'default'} />
                        <MetricCard label="Unassigned" value={d.unassignedTasks} />
                        <MetricCard label="People" value={d.totalMembers} />
                        <MetricCard label="Pending approvals" value={d.pendingApprovals} />
                      </MetricGrid>
                    </View>
                    <ProgressBar label="Completion rate" value={d.completedTasks} max={d.totalTasks} valueLabel={`${d.completionRate}%`} />
                  </Panel>
                  <Panel>
                    <BarChart
                      title="Assigned tasks per person"
                      data={d.members.map(m => ({label: m.name ?? 'Member', value: m.assignedTaskCount}))}
                    />
                  </Panel>
                </>
              )}
            </QueryBody>
          )}
        </>
      )}

      {view === 'organization' && (
        <QueryBody q={organization}>
          {d => (
            <>
              <Panel title={d.organizationName}>
                <View style={styles.bleed}>
                  <MetricGrid>
                    <MetricCard label="Workspaces" value={d.totalWorkspaces} />
                    <MetricCard label="Active projects" value={d.activeProjects} />
                    <MetricCard label="Total tasks" value={d.totalTasks} />
                    <MetricCard label="Overdue" value={d.overdueTasks} tone={d.overdueTasks > 0 ? 'danger' : 'default'} />
                    <MetricCard label="Open approvals" value={d.openApprovals} />
                    <MetricCard label="Departments" value={d.totalDepartments} />
                  </MetricGrid>
                </View>
                <ProgressBar label="Completion rate" value={d.completedTasks} max={d.totalTasks} valueLabel={`${d.completionRate}%`} />
              </Panel>
              {d.departments.length > 0 && (
                <Panel>
                  <BarChart title="Tasks per department" data={d.departments.map(x => ({label: x.name, value: x.taskCount}))} />
                </Panel>
              )}
            </>
          )}
        </QueryBody>
      )}
    </ScrollView>
  );
}

function QueryBody<T>({
  q,
  children,
}: {
  q: {status: string; data: T | null; error: string | null; refresh: () => void};
  children: (data: T) => React.ReactNode;
}): React.JSX.Element {
  if (q.data != null) {
    return <>{children(q.data)}</>;
  }
  if (q.status === 'loading' || q.status === 'disabled') {
    return <SkeletonList rows={4} leading="none" label="Loading analytics" />;
  }
  const kind = q.status === 'offline' ? 'offline' : q.status === 'denied' ? 'denied' : 'error';
  return <ScreenState kind={kind} message={q.error} onRetry={q.refresh} />;
}

function Picker({
  label,
  status,
  items,
  selected,
  onSelect,
}: {
  label: string;
  status: string;
  items: ReadonlyArray<{id: string; name: string}>;
  selected: string | null;
  onSelect: (id: string) => void;
}): React.JSX.Element {
  if (status === 'loading') {
    return <SkeletonList rows={2} leading="none" label={`Loading ${label.toLowerCase()}`} />;
  }
  if (items.length === 0) {
    return (
      <ScreenState
        kind={status === 'offline' ? 'offline' : status === 'denied' ? 'denied' : 'empty'}
        message={status === 'ready' ? `No ${label.toLowerCase()} is available to you.` : null}
      />
    );
  }
  return (
    <View style={styles.pickerWrap}>
      <Text variant="labelSm" color="secondary">
        {label}
      </Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
        {items.map(i => (
          <Chip
            key={i.id}
            label={i.name}
            selected={i.id === selected}
            role="radio"
            onPress={() => onSelect(i.id)}
          />
        ))}
      </ScrollView>
      {selected == null && (
        <Text variant="caption" color="muted">
          Choose one to see its figures.
        </Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  content: {
    paddingBottom: spacing['2xl'],
    width: '100%',
    maxWidth: sizes.maxContent,
    alignSelf: 'center',
  },
  custom: {flexDirection: 'row', gap: spacing.md, paddingHorizontal: spacing.base, paddingTop: spacing.sm},
  flex: {flex: 1},
  note: {paddingHorizontal: spacing.base, paddingTop: spacing.xs},
  bleed: {marginHorizontal: -spacing.base},
  breakdownWrap: {paddingHorizontal: spacing.base, paddingTop: spacing.sm},
  pickerWrap: {paddingHorizontal: spacing.base, paddingTop: spacing.sm, gap: spacing.sm},
  chips: {gap: spacing.sm},
});
