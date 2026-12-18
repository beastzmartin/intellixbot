import React from 'react';
import {StyleSheet, View} from 'react-native';

import {BarChart, DonutChart, LineChart, MetricCard, MetricGrid} from '../../../components/charts';
import {ListRow} from '../../../design/components/ListRow';
import {Text} from '../../../design/components/Text';
import {spacing} from '../../../design/theme';
import {categoryData, priorityData} from '../../analytics/api';
import {
  ApprovalQueueWidgetDataSchema,
  DistributionWidgetDataSchema,
  KpiWidgetDataSchema,
  LineChartWidgetDataSchema,
  RecentActivityWidgetDataSchema,
  TaskListWidgetDataSchema,
  WorkloadSummaryWidgetDataSchema,
  isSupportedWidget,
} from '../api';

/**
 * One widget of a server-defined custom dashboard, rendered from the data
 * POST /dashboards/{id}/query returned for it. Each type's payload is
 * validated; a payload that does not match (or null: the server's own
 * per-widget failure) shows a short notice instead of guessed figures.
 */
export function DashboardWidget({
  type,
  title,
  data,
  onOpenApproval,
}: {
  type: string;
  title: string;
  data: unknown;
  onOpenApproval?: ((approvalId: string) => void) | undefined;
}): React.JSX.Element {
  if (!isSupportedWidget(type)) {
    return (
      <Text variant="bodySm" color="muted">
        {title}: this widget type is available on the web dashboard.
      </Text>
    );
  }
  if (type === 'KPI_CARD') {
    const p = KpiWidgetDataSchema.safeParse(data);
    if (!p.success) {
      return <Unavailable title={title} />;
    }
    return (
      <View style={styles.block}>
        <Text variant="labelSm" color="secondary">
          {title}
        </Text>
        <MetricGrid>
          <MetricCard label="Total" value={p.data.total} />
          <MetricCard label="Completed" value={p.data.completed} tone="success" />
          <MetricCard label="Overdue" value={p.data.overdue} tone={p.data.overdue > 0 ? 'danger' : 'default'} />
          <MetricCard label="Completion rate" value={p.data.completionRate == null ? null : `${p.data.completionRate}%`} />
        </MetricGrid>
      </View>
    );
  }
  if (type === 'BAR_CHART' || type === 'DONUT_CHART') {
    const p = DistributionWidgetDataSchema.safeParse(data);
    if (!p.success) {
      return <Unavailable title={title} />;
    }
    return type === 'BAR_CHART' ? (
      <BarChart title={`${title} · by priority`} data={priorityData(p.data.priorities)} />
    ) : (
      <DonutChart title={`${title} · by status`} data={categoryData(p.data.categories)} centerLabel="tasks" />
    );
  }
  if (type === 'TASK_LIST') {
    const p = TaskListWidgetDataSchema.safeParse(data);
    if (!p.success) {
      return <Unavailable title={title} />;
    }
    return (
      <View style={styles.block}>
        <Text variant="labelSm" color="secondary">
          {title}
        </Text>
        {p.data.length === 0 ? (
          <Text variant="bodySm" color="muted">
            No matching open tasks.
          </Text>
        ) : (
          p.data.map(task => (
            <ListRow
              key={task.id}
              title={task.title}
              subtitle={task.project?.name ?? task.priority ?? 'Workspace'}
              meta={task.status?.name ?? task.taskKey ?? null}
            />
          ))
        )}
      </View>
    );
  }
  if (type === 'LINE_CHART') {
    const p = LineChartWidgetDataSchema.safeParse(data);
    if (!p.success) {
      return <Unavailable title={title} />;
    }
    return (
      <View style={styles.block}>
        <LineChart
          title={title}
          data={p.data.series.slice(-14).map(pt => ({label: pt.date.slice(5), value: pt.completed}))}
        />
        <Text variant="caption" color="muted">
          Created {p.data.totalCreated} · Completed {p.data.totalCompleted}
        </Text>
      </View>
    );
  }
  if (type === 'WORKLOAD_SUMMARY') {
    const p = WorkloadSummaryWidgetDataSchema.safeParse(data);
    if (!p.success) {
      return <Unavailable title={title} />;
    }
    if (!p.data.available) {
      return <Restricted title={title} />;
    }
    return (
      <View style={styles.block}>
        <Text variant="labelSm" color="secondary">
          {title}
        </Text>
        {p.data.members.length === 0 ? (
          <Text variant="bodySm" color="muted">
            No assigned member workload to display.
          </Text>
        ) : (
          p.data.members.slice(0, 6).map(m => (
            <ListRow
              key={m.userId}
              title={m.displayName}
              subtitle={m.overdueTasks > 0 ? `${m.activeTasks} open · ${m.overdueTasks} overdue` : `${m.activeTasks} open`}
              meta={m.estimatedHours != null ? `${m.estimatedHours}h` : null}
            />
          ))
        )}
      </View>
    );
  }
  if (type === 'RECENT_ACTIVITY') {
    const p = RecentActivityWidgetDataSchema.safeParse(data);
    if (!p.success) {
      return <Unavailable title={title} />;
    }
    if (!p.data.available) {
      return <Restricted title={title} />;
    }
    return (
      <View style={styles.block}>
        <Text variant="labelSm" color="secondary">
          {title}
        </Text>
        {p.data.items.length === 0 ? (
          <Text variant="bodySm" color="muted">
            No recent task activity recorded.
          </Text>
        ) : (
          p.data.items.slice(0, 6).map(item => {
            const actionLabel = item.activityType.toLowerCase().replace(/_/g, ' ');
            const actorName = item.actor?.displayName;
            return (
              <ListRow
                key={item.id}
                title={item.task?.title ?? actionLabel}
                subtitle={actorName != null ? `${actorName} · ${actionLabel}` : actionLabel}
                meta={item.task?.taskKey ?? null}
              />
            );
          })
        )}
      </View>
    );
  }
  // APPROVAL_QUEUE
  const p = ApprovalQueueWidgetDataSchema.safeParse(data);
  if (!p.success) {
    return <Unavailable title={title} />;
  }
  return (
    <View style={styles.block}>
      <Text variant="labelSm" color="secondary">
        {title}
      </Text>
      {p.data.length === 0 ? (
        <Text variant="bodySm" color="muted">
          Nothing is waiting for your decision.
        </Text>
      ) : (
        p.data.map(a => (
          <ListRow
            key={a.id}
            title={a.task?.title ?? 'Approval request'}
            subtitle={a.requester?.displayName != null ? `Requested by ${a.requester.displayName}` : null}
            meta={a.task?.taskKey ?? null}
            showChevron={onOpenApproval != null}
            onPress={onOpenApproval != null ? (): void => onOpenApproval(a.id) : undefined}
          />
        ))
      )}
    </View>
  );
}

function Unavailable({title}: {title: string}): React.JSX.Element {
  return (
    <Text variant="bodySm" color="muted">
      {title}: the server could not load this widget.
    </Text>
  );
}

function Restricted({title}: {title: string}): React.JSX.Element {
  return (
    <Text variant="bodySm" color="muted">
      {title}: permission required to view this widget.
    </Text>
  );
}

const styles = StyleSheet.create({block: {gap: spacing.sm}});
