import React, {useCallback, useState} from 'react';
import {FlatList, RefreshControl, StyleSheet, View} from 'react-native';

import {useCapability} from '../../../access/usePermission';
import {addDays, endOfMonth, formatDayKey, formatMinutes, formatTime, serverDayKey, startOfMonth, toDayKey} from '../../../components/dates';
import {SyncNotice} from '../../../components/SyncNotice';
import {Button} from '../../../design/components/Button';
import {ListRow} from '../../../design/components/ListRow';
import {ScreenState} from '../../../design/components/ScreenState';
import {StatusTag} from '../../../design/components/StatusTag';
import {Text} from '../../../design/components/Text';
import {spacing, useTheme} from '../../../design/theme';
import {useCachedScopedQuery} from '../../../infrastructure/offline/useCachedScopedQuery';
import {useIsOnline} from '../../../infrastructure/offline/useConnectivity';
import {useScope} from '../../workspaces';
import {AttendanceListSchema, attendanceStatusLabel, attendanceStatusSemantic, fetchAttendance} from '../api';

/** The person's own attendance records, month by month. Saved months stay readable offline. */
export function AttendanceHistoryScreen(): React.JSX.Element {
  const scope = useScope();
  const tokens = useTheme();
  const online = useIsOnline();
  const canView = useCapability('attendance.view') === 'allowed';
  const [monthStart, setMonthStart] = useState(() => startOfMonth(new Date()));
  const from = toDayKey(monthStart);
  const to = toDayKey(endOfMonth(monthStart));
  const isCurrentMonth = from === toDayKey(startOfMonth(new Date()));

  const q = useCachedScopedQuery({
    scope,
    key: ['attendance', 'history', from],
    enabled: canView,
    namespace: `attendance.month.${from}`,
    schema: AttendanceListSchema,
    load: useCallback(
      (signal: AbortSignal) => fetchAttendance(scope, {from, to, userId: scope.accountId}, signal),
      [scope, from, to],
    ),
  });

  if (!canView) {
    return <ScreenState kind="denied" />;
  }

  const label = monthStart.toLocaleDateString(undefined, {month: 'long', year: 'numeric'});
  return (
    <FlatList
      style={{backgroundColor: tokens.canvas}}
      data={q.data ?? []}
      keyExtractor={r => r.id}
      refreshControl={<RefreshControl refreshing={q.refreshing} onRefresh={q.refresh} tintColor={tokens.textMuted} />}
      ListHeaderComponent={
        <View>
          <View style={styles.monthBar}>
            <Button label="Previous" variant="ghost" size="sm" onPress={() => setMonthStart(m => startOfMonth(addDays(m, -1)))} />
            <Text variant="labelMd" accessibilityRole="header">
              {label}
            </Text>
            <Button
              label="Next"
              variant="ghost"
              size="sm"
              disabled={isCurrentMonth}
              onPress={() => setMonthStart(m => startOfMonth(addDays(endOfMonth(m), 1)))}
            />
          </View>
          <SyncNotice stale={q.stale} syncedAt={q.syncedAt} offline={!online} />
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
          <ScreenState kind="empty" message="No attendance records this month." />
        )
      }
      renderItem={({item}) => {
        const shiftText = item.shift ? ` · ${item.shift.name}` : '';
        const breakText = item.breakMinutes ? ` · ${item.breakMinutes}m break` : '';
        const flagText = item.discrepancyStatus === 'OPEN' && item.discrepancyCode ? ` · ${item.discrepancyCode}` : '';
        return (
          <ListRow
            title={formatDayKey(serverDayKey(item.date))}
            subtitle={`In ${formatTime(item.checkInAt)} · Out ${formatTime(item.checkOutAt)} · ${item.checkOutAt != null ? formatMinutes(item.workMinutes) : 'open'}${shiftText}${breakText}${flagText}`}
            trailing={<StatusTag label={attendanceStatusLabel(item.status)} semantic={attendanceStatusSemantic(item.status)} />}
          />
        );
      }}
    />
  );
}

const styles = StyleSheet.create({
  monthBar: {flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: spacing.sm, paddingVertical: spacing.sm},
});
