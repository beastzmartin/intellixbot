import type {NativeStackScreenProps} from '@react-navigation/native-stack';
import React, {useCallback, useMemo, useState} from 'react';
import {RefreshControl, ScrollView, StyleSheet, View} from 'react-native';

import {useCapability} from '../../../access/usePermission';
import {LineChart, MetricCard, MetricGrid} from '../../../components/charts';
import {endOfMonth, formatDayKey, serverDayKey, startOfMonth, toDayKey} from '../../../components/dates';
import {Panel} from '../../../components/Panel';
import {SyncNotice} from '../../../components/SyncNotice';
import {Button} from '../../../design/components/Button';
import {ListRow} from '../../../design/components/ListRow';
import {ScreenState} from '../../../design/components/ScreenState';
import {Text} from '../../../design/components/Text';
import {spacing, useTheme} from '../../../design/theme';
import {useCachedScopedQuery} from '../../../infrastructure/offline/useCachedScopedQuery';
import {useIsOnline} from '../../../infrastructure/offline/useConnectivity';
import type {WorkspaceStackParamList} from '../../../navigation/types';
import {useScope} from '../../workspaces';
import {AttendanceListSchema, countByStatus, endAttendanceBreak, fetchAttendance, startAttendanceBreak} from '../api';
import {TodayAttendanceCard} from '../components/TodayAttendanceCard';
import {useTodayAttendance} from '../useTodayAttendance';

type Props = NativeStackScreenProps<WorkspaceStackParamList, 'Attendance'>;

/** Employee attendance: today (online-only check-in/out) and this month's own records. */
export function AttendanceHomeScreen({navigation}: Props): React.JSX.Element {
  const scope = useScope();
  const tokens = useTheme();
  const online = useIsOnline();
  const canView = useCapability('attendance.view') === 'allowed';
  const canAct = useCapability('attendance.checkIn') === 'allowed';
  const canTeam = useCapability('attendance.team') === 'allowed';
  const today = useTodayAttendance(scope, canView);
  const [breakBusy, setBreakBusy] = useState(false);

  const now = new Date();
  const from = toDayKey(startOfMonth(now));
  const to = toDayKey(endOfMonth(now));
  const month = useCachedScopedQuery({
    scope,
    key: ['attendance', 'month', from],
    enabled: canView,
    namespace: `attendance.month.${from}`,
    schema: AttendanceListSchema,
    load: useCallback(
      (signal: AbortSignal) => fetchAttendance(scope, {from, to, userId: scope.accountId}, signal),
      [scope, from, to],
    ),
  });

  const counts = useMemo(() => countByStatus(month.data ?? []), [month.data]);
  const hours = useMemo(
    () =>
      [...(month.data ?? [])]
        .filter(r => r.workMinutes != null && r.checkOutAt != null)
        .sort((a, b) => (serverDayKey(a.date) ?? '').localeCompare(serverDayKey(b.date) ?? ''))
        .map(r => ({label: formatDayKey(serverDayKey(r.date)), value: Math.round(((r.workMinutes ?? 0) / 60) * 10) / 10})),
    [month.data],
  );

  if (!canView) {
    return <ScreenState kind="denied" message="Attendance isn’t available for your role in this workspace." />;
  }

  const refresh = (): void => {
    today.refresh();
    month.refresh();
  };

  return (
    <ScrollView
      style={{backgroundColor: tokens.canvas}}
      contentContainerStyle={styles.content}
      refreshControl={<RefreshControl refreshing={month.refreshing} onRefresh={refresh} tintColor={tokens.textMuted} />}
    >
      <View style={styles.head}>
        <Text variant="bodySm" color="secondary">
          {now.toLocaleDateString(undefined, {weekday: 'long', day: 'numeric', month: 'long'})}
        </Text>
      </View>
      <Panel>
        <TodayAttendanceCard today={today} canAct={canAct} online={online} />
        {canAct && online && today.state != null && today.state.kind === 'checked-in' && ((): React.JSX.Element => {
          const rec = today.state.record;
          const activeBreak = rec.sessions?.find(s => s.sessionType === 'BREAK' && s.endedAt == null);
          return (
            <View style={{marginTop: spacing.sm}}>
              <Button
                label={activeBreak ? 'End break' : 'Start break'}
                variant="secondary"
                loading={breakBusy}
                onPress={() => {
                  setBreakBusy(true);
                  const op = activeBreak ? endAttendanceBreak(scope) : startAttendanceBreak(scope);
                  void op.finally(() => {
                    setBreakBusy(false);
                    refresh();
                  });
                }}
              />
            </View>
          );
        })()}
      </Panel>

      <SyncNotice stale={month.stale} syncedAt={month.syncedAt} offline={!online} />
      <Panel title="This month">
        {month.data == null ? (
          <Text variant="bodySm" color="muted">
            {month.status === 'loading' ? 'Loading…' : month.error ?? 'Couldn’t load this month.'}
          </Text>
        ) : (
          <>
            <View style={styles.bleed}>
              <MetricGrid>
                <MetricCard label="Present" value={(counts.PRESENT ?? 0) + (counts.LATE ?? 0)} hint={counts.LATE ? `${counts.LATE} late` : null} />
                <MetricCard label="Absent" value={counts.ABSENT ?? 0} tone={(counts.ABSENT ?? 0) > 0 ? 'danger' : 'default'} />
                <MetricCard label="Leave" value={counts.ON_LEAVE ?? 0} />
                <MetricCard label="Half day" value={counts.HALF_DAY ?? 0} />
              </MetricGrid>
            </View>
            <Text variant="caption" color="muted">
              From your attendance records this month. Days without a record are not counted.
            </Text>
            <LineChart title="Hours worked per day" data={hours} unit="h" />
          </>
        )}
      </Panel>

      <View style={styles.links}>
        <ListRow title="Attendance history" showChevron onPress={() => navigation.navigate('AttendanceHistory')} />
        {canTeam && <ListRow title="Team attendance" showChevron onPress={() => navigation.navigate('TeamAttendance')} />}
      </View>
      <Text variant="caption" color="muted" style={styles.note}>
        Shifts, breaks, leaves, and geofence checks are synced automatically with workspace HR rules.
      </Text>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: {paddingBottom: spacing['2xl']},
  head: {paddingHorizontal: spacing.base, paddingTop: spacing.base},
  bleed: {marginHorizontal: -spacing.base},
  links: {marginTop: spacing.lg},
  note: {paddingHorizontal: spacing.base, paddingTop: spacing.md},
});
