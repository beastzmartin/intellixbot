import type {NativeStackScreenProps} from '@react-navigation/native-stack';
import React, {useCallback, useMemo, useState} from 'react';
import {FlatList, Pressable, RefreshControl, ScrollView, StyleSheet, TextInput, View} from 'react-native';

import {useCapability} from '../../../access/usePermission';
import {useScopedQuery} from '../../../api/scoped';
import {ProgressBar} from '../../../components/charts';
import {SyncNotice} from '../../../components/SyncNotice';
import {ScreenState} from '../../../design/components/ScreenState';
import {StatusTag} from '../../../design/components/StatusTag';
import {Text} from '../../../design/components/Text';
import {hairlineWidth, radius, spacing, useTheme} from '../../../design/theme';
import {useCachedScopedQuery} from '../../../infrastructure/offline/useCachedScopedQuery';
import {useIsOnline} from '../../../infrastructure/offline/useConnectivity';
import {useRealtimeEventSubscription} from '../../../infrastructure/realtime';
import type {WorkspaceStackParamList} from '../../../navigation/types';
import {fetchFilterOptions} from '../../analytics/api';
import {useScope} from '../../workspaces';
import {
  WorkloadResponseSchema,
  fetchWorkload,
  matchesSearch,
  overdueCount,
  tierLabel,
  tierSemantic,
  type WorkloadMember,
} from '../api';

type Props = NativeStackScreenProps<WorkspaceStackParamList, 'Workload'>;

const REALTIME: ReadonlyArray<string> = ['task.'];

/** Team workload: the server's per-person open tasks and capacity, limited to the people this manager may see. */
export function WorkloadScreen({navigation}: Props): React.JSX.Element {
  const scope = useScope();
  const tokens = useTheme();
  const online = useIsOnline();
  const canRead = useCapability('workload.read') === 'allowed';
  const canDashboard = useCapability('dashboard.read') === 'allowed';
  const [search, setSearch] = useState('');
  const [departmentId, setDepartmentId] = useState<string | null>(null);

  const workload = useCachedScopedQuery({
    scope,
    key: ['workload', departmentId],
    enabled: canRead,
    namespace: `workload.${departmentId ?? 'all'}`,
    schema: WorkloadResponseSchema,
    load: useCallback((signal: AbortSignal) => fetchWorkload(scope, departmentId, signal), [scope, departmentId]),
  });
  const options = useScopedQuery({
    scope,
    key: ['workload', 'departments'],
    enabled: canRead && canDashboard,
    load: useCallback((signal: AbortSignal) => fetchFilterOptions(scope, signal), [scope]),
  });
  const departments = options.data?.options.departments ?? [];

  const {refresh} = workload;
  useRealtimeEventSubscription(scope, REALTIME, useCallback(() => refresh(), [refresh]));

  const members = useMemo(
    () => (workload.data?.members ?? []).filter(m => matchesSearch(m, search)).sort((a, b) => b.taskCount - a.taskCount),
    [workload.data, search],
  );
  const maxTasks = Math.max(1, ...members.map(m => m.taskCount));

  if (!canRead) {
    return <ScreenState kind="denied" message="Team workload needs the workload permission." />;
  }

  return (
    <FlatList
      style={{backgroundColor: tokens.canvas}}
      data={workload.data != null ? members : []}
      keyExtractor={m => m.userId}
      refreshControl={<RefreshControl refreshing={workload.refreshing} onRefresh={workload.refresh} tintColor={tokens.textMuted} />}
      ListHeaderComponent={
        <View>
          <SyncNotice stale={workload.stale} syncedAt={workload.syncedAt} offline={!online} />
          <View style={styles.searchWrap}>
            <TextInput
              value={search}
              onChangeText={setSearch}
              placeholder="Search people"
              placeholderTextColor={tokens.textMuted}
              accessibilityLabel="Search people"
              style={[styles.search, {color: tokens.textPrimary, borderColor: tokens.borderDefault, backgroundColor: tokens.surface}]}
            />
          </View>
          {departments.length > 0 && (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
              {[{id: null as string | null, name: 'All departments'}, ...departments].map(d => {
                const on = d.id === departmentId;
                return (
                  <Pressable
                    key={d.id ?? 'all'}
                    accessibilityRole="radio"
                    accessibilityState={{selected: on}}
                    onPress={() => setDepartmentId(d.id)}
                    style={[styles.chip, {borderColor: on ? tokens.brandPrimary : tokens.borderDefault, backgroundColor: tokens.surface}]}
                  >
                    <Text variant="labelSm" color={on ? 'brand' : 'secondary'}>
                      {d.name}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>
          )}
          {workload.data != null && (
            <Text variant="caption" color="muted" style={styles.note}>
              Open tasks counted by this workspace’s workload policy. Bars compare people on this list.
            </Text>
          )}
        </View>
      }
      ListEmptyComponent={
        workload.data == null ? (
          workload.status === 'loading' ? (
            <ScreenState kind="loading" />
          ) : (
            <ScreenState
              kind={workload.status === 'offline' ? 'offline' : workload.status === 'denied' ? 'denied' : 'error'}
              message={workload.error}
              onRetry={workload.refresh}
            />
          )
        ) : (
          <ScreenState kind={search.trim() !== '' ? 'empty-search' : 'empty'} message={search.trim() !== '' ? null : 'No one to show for this filter.'} />
        )
      }
      renderItem={({item}) => (
        <MemberRow
          member={item}
          max={maxTasks}
          onPress={() => navigation.navigate('WorkloadMember', {workspaceId: scope.workspaceId, userId: item.userId, name: item.displayName})}
        />
      )}
    />
  );
}

function MemberRow({member, max, onPress}: {member: WorkloadMember; max: number; onPress: () => void}): React.JSX.Element {
  const tokens = useTheme();
  const overdue = overdueCount(member);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${member.displayName}, ${member.taskCount} open tasks, ${overdue} overdue, ${tierLabel(member.workloadTier)}`}
      onPress={onPress}
      style={({pressed}) => [styles.row, {borderBottomColor: tokens.hairline, backgroundColor: tokens.surface, opacity: pressed ? 0.7 : 1}]}
    >
      <View style={styles.rowHead}>
        <View style={[styles.avatar, {backgroundColor: tokens.surfaceElevated}]}>
          <Text variant="labelSm" color="secondary">
            {initials(member.displayName)}
          </Text>
        </View>
        <View style={styles.flex}>
          <Text variant="labelMd" numberOfLines={1}>
            {member.displayName}
          </Text>
          <Text variant="bodySm" color="secondary" numberOfLines={1}>
            {member.departmentName ?? 'No department'}
          </Text>
        </View>
        <StatusTag label={tierLabel(member.workloadTier)} semantic={tierSemantic(member.workloadTier)} />
      </View>
      <ProgressBar
        value={member.taskCount}
        max={max}
        valueLabel={`${member.taskCount} open · ${overdue} overdue`}
        tone={overdue > 0 ? 'warning' : 'brand'}
      />
      <Text variant="caption" color="muted">
        {member.allocatedHours}h estimated of {member.weeklyCapacityHours}h weekly capacity ({member.utilizationRate}%)
      </Text>
    </Pressable>
  );
}

export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const last = parts.length > 1 ? parts[parts.length - 1]?.[0] ?? '' : '';
  return ((parts[0]?.[0] ?? '') + last).toUpperCase() || '?';
}

const styles = StyleSheet.create({
  searchWrap: {paddingHorizontal: spacing.base, paddingTop: spacing.sm},
  search: {minHeight: 44, borderWidth: hairlineWidth, borderRadius: radius.md, paddingHorizontal: spacing.md},
  chips: {gap: spacing.sm, paddingHorizontal: spacing.base, paddingVertical: spacing.sm},
  chip: {minHeight: 36, paddingHorizontal: spacing.md, justifyContent: 'center', borderRadius: radius.full, borderWidth: hairlineWidth},
  note: {paddingHorizontal: spacing.base, paddingBottom: spacing.sm},
  row: {paddingHorizontal: spacing.base, paddingVertical: spacing.md, gap: spacing.sm, borderBottomWidth: hairlineWidth},
  rowHead: {flexDirection: 'row', alignItems: 'center', gap: spacing.md},
  avatar: {width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center'},
  flex: {flex: 1},
});
