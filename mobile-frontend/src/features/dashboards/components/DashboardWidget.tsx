import React from 'react';
import {StyleSheet, View} from 'react-native';

import {BarChart, DonutChart, MetricCard, MetricGrid} from '../../../components/charts';
import {ListRow} from '../../../design/components/ListRow';
import {Text} from '../../../design/components/Text';
import {spacing} from '../../../design/theme';
import {categoryData, priorityData} from '../../analytics/api';
import {
  ApprovalQueueWidgetDataSchema,
  DistributionWidgetDataSchema,
  KpiWidgetDataSchema,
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

const styles = StyleSheet.create({block: {gap: spacing.sm}});
