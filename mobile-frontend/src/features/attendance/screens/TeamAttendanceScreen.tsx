import React, {useCallback, useMemo, useState} from 'react';
import {FlatList, Pressable, RefreshControl, ScrollView, StyleSheet, View} from 'react-native';

import {useCapability} from '../../../access/usePermission';
import {useScopedQuery} from '../../../api/scoped';
import {MetricCard, MetricGrid} from '../../../components/charts';
import {addDays, formatDayKey, formatMinutes, formatTime, toDayKey} from '../../../components/dates';
import {SyncNotice} from '../../../components/SyncNotice';
import {Button} from '../../../design/components/Button';
import {ListRow} from '../../../design/components/ListRow';
import {ScreenState} from '../../../design/components/ScreenState';
import {StatusTag} from '../../../design/components/StatusTag';
import {Text} from '../../../design/components/Text';
import {hairlineWidth, radius, spacing, useTheme} from '../../../design/theme';
import {useCachedScopedQuery} from '../../../infrastructure/offline/useCachedScopedQuery';
import {useIsOnline} from '../../../infrastructure/offline/useConnectivity';
import {fetchFilterOptions} from '../../analytics/api';
import {useScope} from '../../workspaces';
import {
  AttendanceListSchema,
  TeamPolicyOverviewSchema,
  attendanceStatusLabel,
  attendanceStatusSemantic,
  countByStatus,
  fetchAttendance,
  fetchTeamPolicyOverview,
} from '../api';

const STATUS_FILTERS = ['ALL', 'PRESENT', 'LATE', 'ON_LEAVE', 'ABSENT'] as const;

/**
 * Manager view of one day's attendance records. The server limits rows to the
 * people this person may see (attendance.view scope); nothing is widened here.
 */
export function TeamAttendanceScreen(): React.JSX.Element {
  const scope = useScope();
  const tokens = useTheme();
  const online = useIsOnline();
  const canTeam = useCapability('attendance.team') === 'allowed';
  const canDashboard = useCapability('dashboard.read') === 'allowed';
  const [day, setDay] = useState(() => new Date());
  const [departmentId, setDepartmentId] = useState<string | null>(null);
  const [status, setStatus] = useState<(typeof STATUS_FILTERS)[number]>('ALL');
  const dayKey = toDayKey(day);
  const isToday = dayKey === toDayKey(new Date());

  const q = useCachedScopedQuery({
    scope,
    key: ['attendance', 'team', dayKey, departmentId],
    enabled: canTeam,
    namespace: `attendance.team.${dayKey}.${departmentId ?? 'all'}`,
    schema: AttendanceListSchema,
    load: useCallback(
      (signal: AbortSignal) => fetchAttendance(scope, {from: dayKey, to: dayKey, departmentId: departmentId ?? undefined}, signal),
      [scope, dayKey, departmentId],
    ),
  });
  const options = useScopedQuery({
    scope,
    key: ['attendance', 'departments'],
    enabled: canTeam && canDashboard,
    load: useCallback((signal: AbortSignal) => fetchFilterOptions(scope, signal), [scope]),
  });
  const policyOverviewQ = useCachedScopedQuery({
    scope,
    key: ['attendance', 'team-policy-overview'],
    enabled: canTeam && online,
    namespace: 'attendance.teamPolicyOverview',
    schema: TeamPolicyOverviewSchema,
    load: useCallback((signal: AbortSignal) => fetchTeamPolicyOverview(scope, signal), [scope]),
  });
  const departments = options.data?.options.departments ?? [];

  const counts = useMemo(() => countByStatus(q.data ?? []), [q.data]);
  const rows = useMemo(
    () =>
      (q.data ?? [])
        .filter(r => status === 'ALL' || r.status === status)
        .sort((a, b) => (a.user?.displayName ?? a.employee?.fullName ?? '').localeCompare(b.user?.displayName ?? b.employee?.fullName ?? '')),
    [q.data, status],
  );

  if (!canTeam) {
    return <ScreenState kind="denied" message="Team attendance needs permission to approve or manage attendance." />;
  }

  return (
    <FlatList
      style={{backgroundColor: tokens.canvas}}
      data={q.data != null ? rows : []}
      keyExtractor={r => r.id}
      refreshControl={<RefreshControl refreshing={q.refreshing} onRefresh={q.refresh} tintColor={tokens.textMuted} />}
      ListHeaderComponent={
        <View>
          <View style={styles.dayBar}>
            <Button label="Previous" variant="ghost" size="sm" onPress={() => setDay(d => addDays(d, -1))} />
            <Text variant="labelMd" accessibilityRole="header">
              {isToday ? 'Today' : formatDayKey(dayKey)}
            </Text>
            <Button label="Next" variant="ghost" size="sm" disabled={isToday} onPress={() => setDay(d => addDays(d, 1))} />
          </View>
          {departments.length > 0 && (
            <Chips
              items={[{id: null as string | null, name: 'All departments'}, ...departments]}
              selected={departmentId}
              onSelect={setDepartmentId}
            />
          )}
          <SyncNotice stale={q.stale} syncedAt={q.syncedAt} offline={!online} />
          {q.data != null && (
            <>
              <MetricGrid>
                <MetricCard label="Present" value={counts.PRESENT ?? 0} onPress={() => setStatus('PRESENT')} />
                <MetricCard label="Late" value={counts.LATE ?? 0} tone={(counts.LATE ?? 0) > 0 ? 'warning' : 'default'} onPress={() => setStatus('LATE')} />
                <MetricCard label="On leave" value={counts.ON_LEAVE ?? 0} onPress={() => setStatus('ON_LEAVE')} />
                <MetricCard label="Absent" value={counts.ABSENT ?? 0} tone={(counts.ABSENT ?? 0) > 0 ? 'danger' : 'default'} onPress={() => setStatus('ABSENT')} />
              </MetricGrid>
              <Text variant="caption" color="muted" style={styles.note}>
                Records for this day. People with no record are not listed.
              </Text>
              {policyOverviewQ.data != null && (
                <Text variant="caption" color="secondary" style={styles.note}>
                  Team policy coverage: {policyOverviewQ.data.summary.totalEmployees} staff ·{' '}
                  {policyOverviewQ.data.summary.activeWaivers} active waiver(s) ·{' '}
                  {policyOverviewQ.data.summary.openExceptions} 30d open exception(s)
                </Text>
              )}
              <Chips
                items={STATUS_FILTERS.map(s => ({id: s as string | null, name: s === 'ALL' ? 'All' : attendanceStatusLabel(s)}))}
                selected={status}
                onSelect={id => setStatus((id ?? 'ALL') as (typeof STATUS_FILTERS)[number])}
              />
            </>
          )}
        </View>
      }
      ListEmptyComponent={
        q.data == null ? (
          q.status === 'loading' ? (
            <ScreenState kind="loading" />
          ) : (
            <ScreenState kind={q.status === 'offline' ? 'offline' : q.status === 'denied' ? 'denied' : 'error'} message={q.error} onRetry={q.refresh} />
          )
        ) : (
          <ScreenState kind="empty" message="No records match." />
        )
      }
      renderItem={({item}) => (
        <ListRow
          title={item.user?.displayName ?? item.employee?.fullName ?? 'Team member'}
          subtitle={[
            item.employee?.department?.name,
            `In ${formatTime(item.checkInAt)}`,
            item.checkOutAt != null ? `Out ${formatTime(item.checkOutAt)} · ${formatMinutes(item.workMinutes)}` : null,
          ]
            .filter(Boolean)
            .join(' · ')}
          trailing={<StatusTag label={attendanceStatusLabel(item.status)} semantic={attendanceStatusSemantic(item.status)} />}
        />
      )}
    />
  );
}

function Chips({
  items,
  selected,
  onSelect,
}: {
  items: ReadonlyArray<{id: string | null; name: string}>;
  selected: string | null;
  onSelect: (id: string | null) => void;
}): React.JSX.Element {
  const tokens = useTheme();
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
      {items.map(i => {
        const on = i.id === selected;
        return (
          <Pressable
            key={i.id ?? 'all'}
            accessibilityRole="radio"
            accessibilityState={{selected: on}}
            onPress={() => onSelect(i.id)}
            style={[styles.chip, {borderColor: on ? tokens.brandPrimary : tokens.borderDefault, backgroundColor: tokens.surface}]}
          >
            <Text variant="labelSm" color={on ? 'brand' : 'secondary'}>
              {i.name}
            </Text>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  dayBar: {flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: spacing.sm, paddingVertical: spacing.sm},
  chips: {gap: spacing.sm, paddingHorizontal: spacing.base, paddingVertical: spacing.sm},
  chip: {minHeight: 36, paddingHorizontal: spacing.md, justifyContent: 'center', borderRadius: radius.full, borderWidth: hairlineWidth},
  note: {paddingHorizontal: spacing.base, paddingTop: spacing.xs},
});
