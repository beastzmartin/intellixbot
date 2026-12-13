import {useNavigation, useRoute, type RouteProp} from '@react-navigation/native';
import type {NativeStackNavigationProp} from '@react-navigation/native-stack';
import React, {useCallback, useEffect, useState} from 'react';
import {FlatList, RefreshControl, ScrollView, StyleSheet, View} from 'react-native';

import {useCapability} from '../../../access/usePermission';
import {
  addDays,
  endOfMonth,
  formatDayKey,
  formatMinutes,
  formatTime,
  serverDayKey,
  startOfMonth,
  toDayKey,
} from '../../../components/dates';
import {Panel} from '../../../components/Panel';
import {SyncNotice} from '../../../components/SyncNotice';
import {IconButton} from '../../../design/components/IconButton';
import {ListRow} from '../../../design/components/ListRow';
import {ScreenState} from '../../../design/components/ScreenState';
import {Segmented} from '../../../design/components/Segmented';
import {StatusTag} from '../../../design/components/StatusTag';
import {Text} from '../../../design/components/Text';
import {sizes, spacing, useTheme} from '../../../design/theme';
import {useDisplayPrefs} from '../../../i18n';
import {useCachedScopedQuery} from '../../../infrastructure/offline/useCachedScopedQuery';
import {useIsOnline} from '../../../infrastructure/offline/useConnectivity';
import {useRealtimeEventSubscription} from '../../../infrastructure/realtime';
import type {WorkspaceStackParamList} from '../../../navigation/types';
import {useScope} from '../../workspaces';
import {
  AttendanceCalendarEmployeeSchema,
  AttendanceCorrectionListSchema,
  AttendanceListSchema,
  attendanceStatusLabel,
  attendanceStatusSemantic,
  fetchAttendance,
  fetchAttendanceCalendarEmployee,
  fetchAttendanceCorrections,
  type AttendanceCalendarEmployeeResponse,
  type AttendanceCorrectionItem,
  type AttendanceRecord,
} from '../api';
import {AttendanceCalendarPanel} from '../components/AttendanceCalendarPanel';

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
] as const;

export function AttendanceHistoryScreen(): React.JSX.Element {
  const scope = useScope();
  const online = useIsOnline();
  const tokens = useTheme();
  const prefs = useDisplayPrefs();
  const navigation = useNavigation<NativeStackNavigationProp<WorkspaceStackParamList>>();
  const route = useRoute<RouteProp<WorkspaceStackParamList, 'AttendanceHistory'>>();

  const allowed = useCapability('attendance.view') === 'allowed';
  const [tab, setTab] = useState<'CALENDAR' | 'PUNCHES' | 'CORRECTIONS'>(
    route.params?.initialTab ?? 'CALENDAR',
  );
  const [viewMode, setViewMode] = useState<'MONTHLY' | 'WEEKLY'>('MONTHLY');
  const [monthStart, setMonthStart] = useState(() => {
    if (route.params?.targetDate) {
      const parsed = new Date(`${route.params.targetDate}T00:00:00Z`);
      if (!Number.isNaN(parsed.getTime())) {
        return startOfMonth(parsed);
      }
    }
    return startOfMonth(new Date());
  });

  useEffect(() => {
    if (route.params?.initialTab) {
      setTab(route.params.initialTab);
    }
  }, [route.params?.initialTab]);

  const year = monthStart.getFullYear();
  const monthIdx = monthStart.getMonth();
  const monthNumber = monthIdx + 1;
  const from = toDayKey(monthStart);
  const to = toDayKey(endOfMonth(monthStart));
  const label = `${MONTHS[monthIdx] ?? ''} ${year}`;

  const q = useCachedScopedQuery<AttendanceRecord[]>({
    scope,
    key: ['attendance', 'history', from, to],
    enabled: allowed && tab === 'PUNCHES',
    namespace: `attendance.history.${from}`,
    schema: AttendanceListSchema,
    load: useCallback((signal: AbortSignal) => fetchAttendance(scope, {from, to}, signal), [scope, from, to]),
  });

  const calQ = useCachedScopedQuery<AttendanceCalendarEmployeeResponse>({
    scope,
    key: ['attendance', 'calendar', 'employee', viewMode, year, monthNumber],
    enabled: allowed && tab === 'CALENDAR',
    namespace: `attendance.calendar.employee.${viewMode}.${year}.${monthNumber}`,
    schema: AttendanceCalendarEmployeeSchema,
    load: useCallback(
      (signal: AbortSignal) =>
        fetchAttendanceCalendarEmployee(
          scope,
          {view: viewMode, year, month: monthNumber, date: from},
          signal,
        ),
      [scope, viewMode, year, monthNumber, from],
    ),
  });

  const corrQ = useCachedScopedQuery<AttendanceCorrectionItem[]>({
    scope,
    key: ['attendance', 'corrections', 'mine'],
    enabled: allowed && (tab === 'CORRECTIONS' || tab === 'CALENDAR'),
    namespace: 'attendance.corrections.mine',
    schema: AttendanceCorrectionListSchema,
    load: useCallback((signal: AbortSignal) => fetchAttendanceCorrections(scope, undefined, signal), [scope]),
  });

  const refreshAll = useCallback(() => {
    q.refresh();
    calQ.refresh();
    corrQ.refresh();
  }, [q, calQ, corrQ]);

  useRealtimeEventSubscription(scope, ['attendance.', 'leave.'], refreshAll);

  if (!allowed) {
    return (
      <ScreenState
        kind="denied"
        title="You can’t open Attendance"
        message="You don’t have access to Attendance in this workspace."
      />
    );
  }

  return (
    <ScrollView
      style={[styles.root, {backgroundColor: tokens.canvas}]}
      contentContainerStyle={styles.content}
      refreshControl={
        <RefreshControl
          refreshing={q.refreshing || calQ.refreshing || corrQ.refreshing}
          onRefresh={refreshAll}
        />
      }
    >
      <SyncNotice
        stale={q.stale || calQ.stale || corrQ.stale}
        syncedAt={calQ.syncedAt ?? q.syncedAt ?? corrQ.syncedAt}
        offline={!online}
      />

      <View style={styles.tabPad}>
        <Segmented
          options={[
            {value: 'CALENDAR', label: 'Calendar'},
            {value: 'PUNCHES', label: 'Punch log'},
            {value: 'CORRECTIONS', label: `Corrections (${(corrQ.data ?? []).length})`},
          ]}
          value={tab}
          onChange={v => setTab(v as 'CALENDAR' | 'PUNCHES' | 'CORRECTIONS')}
        />
      </View>

      {tab === 'PUNCHES' ? (
        <View style={styles.sectionPad}>
          <View style={styles.navRow}>
            <IconButton
              icon="chevron-left"
              label="Previous month"
              onPress={() => setMonthStart(m => startOfMonth(addDays(m, -1)))}
            />
            <Text variant="headingSm">{label}</Text>
            <IconButton
              icon="chevron-right"
              label="Next month"
              onPress={() => setMonthStart(m => startOfMonth(addDays(endOfMonth(m), 1)))}
            />
          </View>
          <FlatList
            data={q.data ?? []}
            scrollEnabled={false}
            keyExtractor={r => r.id}
            ListEmptyComponent={
              <ScreenState
                kind={q.status === 'loading' ? 'loading' : 'empty'}
                title="No punch logs for this month"
                message="Recorded check-ins, check-outs and breaks appear here."
              />
            }
            renderItem={({item: r}) => {
              const inStr =
                r.checkInAt != null
                  ? `In ${formatTime(r.checkInAt, {timeZone: prefs.workspaceTimezone, hour12: prefs.timeFormat !== '24H'})}`
                  : '';
              const outStr =
                r.checkOutAt != null
                  ? ` · Out ${formatTime(r.checkOutAt, {timeZone: prefs.workspaceTimezone, hour12: prefs.timeFormat !== '24H'})}`
                  : '';
              return (
                <ListRow
                  title={formatDayKey(serverDayKey(r.date)) || r.date}
                  subtitle={`${inStr}${outStr}${r.workMinutes != null ? ` · ${formatMinutes(r.workMinutes)}` : ''}${r.workMode ? ` · ${r.workMode}` : ''}`}
                  trailing={
                    <StatusTag
                      label={attendanceStatusLabel(r.status)}
                      semantic={attendanceStatusSemantic(r.status)}
                    />
                  }
                  showChevron
                  onPress={() => {
                    const key = serverDayKey(r.date) ?? undefined;
                    navigation.navigate('AttendanceRequests', {
                      initialType: r.status === 'ABSENT' ? 'REGULARIZATION' : 'CORRECTION',
                      targetDate: key,
                      recordId: r.id,
                    });
                  }}
                />
              );
            }}
          />
        </View>
      ) : tab === 'CORRECTIONS' ? (
        <View style={styles.sectionPad}>
          <Panel
            title="Attendance Corrections & Regularizations"
            action={{
              label: 'New request',
              onPress: () => navigation.navigate('AttendanceRequests', {initialType: 'REGULARIZATION'}),
            }}
          >
            {(corrQ.data ?? []).length === 0 ? (
              <Text variant="bodySm" color="muted">
                No correction or regularization requests yet.
              </Text>
            ) : (
              (corrQ.data ?? []).map(c => (
                <ListRow
                  key={c.id}
                  title={c.targetDate ? formatDayKey(c.targetDate.slice(0, 10)) : 'Correction request'}
                  subtitle={`${c.requestType ?? 'CORRECTION'} · ${c.reason ?? ''}`}
                  trailing={
                    <StatusTag
                      label={c.status}
                      semantic={
                        c.status === 'APPROVED' ? 'success' : c.status === 'REJECTED' ? 'danger' : 'warning'
                      }
                    />
                  }
                />
              ))
            )}
          </Panel>
        </View>
      ) : calQ.data == null ? (
        <ScreenState
          kind={calQ.status === 'loading' ? 'loading' : calQ.status === 'offline' ? 'offline' : 'error'}
          title="Could not load attendance calendar"
          message={calQ.error ?? null}
          onRetry={calQ.refresh}
        />
      ) : (
        <View style={styles.sectionPad}>
          <AttendanceCalendarPanel
            scope={scope}
            calendar={calQ.data}
            corrections={corrQ.data ?? []}
            online={online}
            monthLabel={label}
            viewMode={viewMode}
            onChangeViewMode={setViewMode}
            onPrevMonth={() => setMonthStart(m => startOfMonth(addDays(m, -1)))}
            onNextMonth={() => setMonthStart(m => startOfMonth(addDays(endOfMonth(m), 1)))}
            onToday={() => setMonthStart(startOfMonth(new Date()))}
            onSelectYearMonth={(y, m) => setMonthStart(new Date(y, m, 1))}
            onMutated={refreshAll}
            initialSelectedDateKey={route.params?.targetDate}
            onRequestForDay={(dateKey, initialType, recordId) =>
              navigation.navigate('AttendanceRequests', {
                initialType,
                targetDate: dateKey,
                recordId,
              })
            }
          />
        </View>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  root: {flex: 1},
  content: {
    paddingBottom: spacing['2xl'],
    width: '100%',
    maxWidth: sizes.maxContent,
    alignSelf: 'center',
  },
  tabPad: {padding: spacing.base, paddingBottom: 0},
  sectionPad: {paddingHorizontal: spacing.base, paddingTop: spacing.sm},
  navRow: {flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: spacing.sm},
});
