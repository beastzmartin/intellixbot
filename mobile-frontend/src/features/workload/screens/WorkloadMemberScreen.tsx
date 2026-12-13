import type {NativeStackScreenProps} from '@react-navigation/native-stack';
import React, {useCallback, useState} from 'react';
import {FlatList, StyleSheet, View} from 'react-native';

import {useCapability} from '../../../access/usePermission';
import {useScopedQuery} from '../../../api/scoped';
import {MetricCard, MetricGrid} from '../../../components/charts';
import {formatDayKey, serverDayKey} from '../../../components/dates';
import {Button} from '../../../design/components/Button';
import {ListRow, SectionHeader} from '../../../design/components/ListRow';
import {ScreenState} from '../../../design/components/ScreenState';
import {Text} from '../../../design/components/Text';
import {sizes, spacing, useTheme} from '../../../design/theme';
import type {WorkspaceStackParamList} from '../../../navigation/types';
import {AssigneeSheet} from '../../tasks/editor/AssigneeSheet';
import {useScope} from '../../workspaces';
import {fetchWorkload, overdueCount, tierLabel} from '../api';

type Props = NativeStackScreenProps<WorkspaceStackParamList, 'WorkloadMember'>;

/**
 * One person's workload: the open tasks the server attributes to them. Opening
 * a task goes to the task screen. Reassign (repo unit 10, closes MOB9-004)
 * uses the same assignee flow as the task edit sheet, then re-reads both the
 * workload and the task.
 */
export function WorkloadMemberScreen({route, navigation}: Props): React.JSX.Element {
  const scope = useScope();
  const tokens = useTheme();
  const {userId, workspaceId} = route.params;
  const sameScope = workspaceId === scope.workspaceId;
  const canAssign = useCapability('tasks.assign', scope) === 'allowed';
  const [reassigning, setReassigning] = useState<string | null>(null);

  const q = useScopedQuery({
    scope,
    key: ['workload', null], // shares the all-departments answer with the list screen
    enabled: sameScope,
    load: useCallback((signal: AbortSignal) => fetchWorkload(scope, null, signal), [scope]),
  });

  if (!sameScope) {
    return <ScreenState kind="denied" message="This link belongs to another workspace." />;
  }
  if (q.data == null) {
    return q.status === 'loading' ? (
      <ScreenState kind="loading" />
    ) : (
      <ScreenState kind={q.status === 'offline' ? 'offline' : q.status === 'denied' ? 'denied' : 'error'} message={q.error} onRetry={q.refresh} />
    );
  }
  const member = q.data.members.find(m => m.userId === userId);
  if (member == null) {
    return <ScreenState kind="empty" message="This person is not in the workload you can see." />;
  }
  const overdue = overdueCount(member);
  const tasks = [...member.tasks].sort((a, b) => (a.dueDate ?? '9999').localeCompare(b.dueDate ?? '9999'));

  return (
    <>
    <FlatList
      style={{backgroundColor: tokens.canvas}}
      contentContainerStyle={styles.listContent}
      data={tasks}
      keyExtractor={t => t.id}
      ListHeaderComponent={
        <View>
          <View style={styles.head}>
            <Text variant="headingSm">{member.displayName}</Text>
            <Text variant="bodySm" color="secondary">
              {member.departmentName ?? 'No department'} · {tierLabel(member.workloadTier)}
            </Text>
          </View>
          <MetricGrid>
            <MetricCard label="Open tasks" value={member.taskCount} />
            <MetricCard label="Overdue" value={overdue} tone={overdue > 0 ? 'danger' : 'default'} />
            <MetricCard label="Estimated" value={`${member.allocatedHours}h`} hint={`of ${member.weeklyCapacityHours}h weekly`} />
            <MetricCard label="Utilisation" value={`${member.utilizationRate}%`} />
          </MetricGrid>
          <SectionHeader title="Open tasks" meta={String(tasks.length)} />
        </View>
      }
      ListEmptyComponent={<ScreenState kind="empty" message="No open tasks." />}
      renderItem={({item}) => {
        const late = item.dueDate != null && new Date(item.dueDate).getTime() < Date.now();
        return (
          <ListRow
            title={item.title}
            subtitle={[item.taskKey, item.priority != null && item.priority !== 'NONE' ? item.priority.toLowerCase() : null].filter(Boolean).join(' · ') || null}
            meta={item.dueDate != null ? `${late ? 'Overdue · ' : ''}${formatDayKey(serverDayKey(item.dueDate))}` : 'No due date'}
            trailing={
              canAssign ? (
                <Button label="Reassign" variant="secondary" size="sm" onPress={() => setReassigning(item.id)} accessibilityLabel={`Reassign ${item.title}`} />
              ) : undefined
            }
            showChevron={!canAssign}
            onPress={() => navigation.navigate('TaskDetail', {taskId: item.id, workspaceId: scope.workspaceId})}
          />
        );
      }}
    />
    {reassigning != null && (
      <AssigneeSheet
        scope={scope}
        taskId={reassigning}
        title={`Reassign from ${member.displayName}`}
        onClose={() => setReassigning(null)}
        onSaved={() => {
          setReassigning(null);
          q.refresh();
        }}
      />
    )}
    </>
  );
}

const styles = StyleSheet.create({
  listContent: {
    paddingBottom: spacing['2xl'],
    width: '100%',
    maxWidth: sizes.maxContent,
    alignSelf: 'center',
  },
  head: {paddingHorizontal: spacing.base, paddingTop: spacing.base, paddingBottom: spacing.sm, gap: 2},
});
