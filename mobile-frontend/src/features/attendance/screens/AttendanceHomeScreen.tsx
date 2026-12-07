import type {NativeStackScreenProps} from '@react-navigation/native-stack';
import React, {useCallback, useMemo, useState} from 'react';
import {RefreshControl, ScrollView, StyleSheet, View} from 'react-native';

import {useCapability} from '../../../access/usePermission';
import {LineChart, MetricCard, MetricGrid} from '../../../components/charts';
import {endOfMonth, formatDayKey, serverDayKey, startOfMonth, toDayKey} from '../../../components/dates';
import {Panel} from '../../../components/Panel';
import {SyncNotice} from '../../../components/SyncNotice';
import {Button} from '../../../design/components/Button';
import {Chip} from '../../../design/components/Chip';
import {ListRow} from '../../../design/components/ListRow';
import {ScreenState} from '../../../design/components/ScreenState';
import {Text} from '../../../design/components/Text';
import {spacing, useTheme} from '../../../design/theme';
import {useCachedScopedQuery} from '../../../infrastructure/offline/useCachedScopedQuery';
import {useIsOnline} from '../../../infrastructure/offline/useConnectivity';
import type {WorkspaceStackParamList} from '../../../navigation/types';
import {useScope} from '../../workspaces';
import {
  AttendanceListSchema,
  AttendancePrivacySchema,
  AttendanceSettingsSchema,
  MyAttendancePolicyAllowancesSchema,
  countByStatus,
  endAttendanceBreak,
  fetchAttendance,
  fetchAttendancePrivacy,
  fetchAttendanceSettings,
  fetchMyAttendancePolicyAllowances,
  startAttendanceBreak,
  updateAttendanceLocationConsent,
} from '../api';
import {TodayAttendanceCard} from '../components/TodayAttendanceCard';
import {useTodayAttendance} from '../useTodayAttendance';

type Props = NativeStackScreenProps<WorkspaceStackParamList, 'Attendance'>;

/** Employee attendance: today (online + offline queued check-in/out) and this month's own records. */
export function AttendanceHomeScreen({navigation}: Props): React.JSX.Element {
  const scope = useScope();
  const tokens = useTheme();
  const online = useIsOnline();
  const canView = useCapability('attendance.view') === 'allowed';
  const canAct = useCapability('attendance.checkIn') === 'allowed';
  const canTeam = useCapability('attendance.team') === 'allowed';
  const today = useTodayAttendance(scope, canView);
  const [breakBusy, setBreakBusy] = useState(false);
  const [breakCategory, setBreakCategory] = useState<'LUNCH' | 'TEA' | 'PERSONAL' | 'REST'>('LUNCH');
  const [consentBusy, setConsentBusy] = useState(false);

  const policyAllowancesQ = useCachedScopedQuery({
    scope,
    key: ['attendance', 'my-policy-allowances'],
    enabled: canView && online,
    namespace: 'attendance.myPolicyAllowances',
    schema: MyAttendancePolicyAllowancesSchema,
    load: useCallback((signal: AbortSignal) => fetchMyAttendancePolicyAllowances(scope, signal), [scope]),
  });

  const settingsQ = useCachedScopedQuery({
    scope,
    key: ['attendance', 'settings'],
    enabled: canView && online,
    namespace: 'attendance.settings',
    schema: AttendanceSettingsSchema,
    load: useCallback((signal: AbortSignal) => fetchAttendanceSettings(scope, signal), [scope]),
  });

  const privacyQ = useCachedScopedQuery({
    scope,
    key: ['attendance', 'privacy'],
    enabled: canView && online,
    namespace: 'attendance.privacy',
    schema: AttendancePrivacySchema,
    load: useCallback((signal: AbortSignal) => fetchAttendancePrivacy(scope, signal), [scope]),
  });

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
    settingsQ.refresh();
    privacyQ.refresh();
    policyAllowancesQ.refresh();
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
        <TodayAttendanceCard
          today={today}
          canAct={canAct}
          online={online}
          allowedMethods={policyAllowancesQ.data?.effectivePolicy?.allowedMethods ?? settingsQ.data?.effectiveAllowedMethods}
        />
        {canAct && online && today.state != null && today.state.kind === 'checked-in' && ((): React.JSX.Element => {
          const rec = today.state.record;
          const activeBreak = rec.sessions?.find(s => s.sessionType === 'BREAK' && s.endedAt == null);
          return (
            <View style={{marginTop: spacing.sm, gap: spacing.xs}}>
              {!activeBreak && (
                <View style={styles.breakChipRow}>
                  {(['LUNCH', 'TEA', 'PERSONAL', 'REST'] as const).map(cat => (
                    <Chip
                      key={cat}
                      label={cat.charAt(0) + cat.slice(1).toLowerCase()}
                      selected={breakCategory === cat}
                      onPress={() => setBreakCategory(cat)}
                    />
                  ))}
                </View>
              )}
              <Button
                label={activeBreak ? 'End break' : `Start ${breakCategory.toLowerCase()} break`}
                variant="secondary"
                loading={breakBusy}
                onPress={() => {
                  setBreakBusy(true);
                  const op = activeBreak ? endAttendanceBreak(scope) : startAttendanceBreak(scope, breakCategory);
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
                <MetricCard
                  label="Present"
                  value={(counts.PRESENT ?? 0) + (counts.LATE ?? 0) + (counts.REMOTE ?? 0)}
                  hint={[counts.LATE ? `${counts.LATE} late` : null, counts.REMOTE ? `${counts.REMOTE} remote` : null].filter(Boolean).join(' · ') || null}
                />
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

      {online && policyAllowancesQ.data?.effectivePolicy != null && policyAllowancesQ.data?.allowances != null && (
        <Panel title="My policy & allowances">
          <View style={{gap: spacing.xs}}>
            <Text variant="labelMd">
              {policyAllowancesQ.data.effectivePolicy.policyName ?? 'Workspace Default Policy'} (v
              {policyAllowancesQ.data.effectivePolicy.policyVersion ?? 1})
            </Text>
            <Text variant="caption" color="muted">
              Grace {policyAllowancesQ.data.effectivePolicy.graceMinutes ?? 15}m · Paid break{' '}
              {policyAllowancesQ.data.allowances.paidBreakMinutesAllowance}m · Comp-off{' '}
              {policyAllowancesQ.data.allowances.compOffDaysActive}d
            </Text>
            <Text variant="bodySm" color="secondary">
              Lates this month: {policyAllowancesQ.data.allowances.lateCountThisMonth}
              {policyAllowancesQ.data.allowances.allowedLateOccurrencesPerPeriod != null
                ? ` / ${policyAllowancesQ.data.allowances.allowedLateOccurrencesPerPeriod}`
                : ''}{' '}
              ({policyAllowancesQ.data.allowances.cumulativeLateMinutesThisMonth}m) · Corrections:{' '}
              {policyAllowancesQ.data.allowances.regularizationUsedThisMonth}
              {policyAllowancesQ.data.allowances.maxRegularizationRequestsPerMonth != null
                ? ` / ${policyAllowancesQ.data.allowances.maxRegularizationRequestsPerMonth}`
                : ''}
            </Text>
          </View>
        </Panel>
      )}

      {online && privacyQ.data != null && (
        <Panel title="Location privacy & consent">
          <View style={{gap: spacing.sm}}>
            <Text variant="bodySm" color="secondary">
              Consent status: {privacyQ.data.myConsent.status}
              {privacyQ.data.locationPolicy.consentRequired ? ' (Required for GPS verification)' : ''}
            </Text>
            <Text variant="caption" color="muted">
              {privacyQ.data.disclosure.text} Raw coordinates retained up to {privacyQ.data.locationPolicy.retentionDays} day(s).
            </Text>
            <Button
              label={privacyQ.data.myConsent.status === 'GRANTED' ? 'Withdraw location consent' : 'Grant location consent'}
              variant="secondary"
              loading={consentBusy}
              disabled={consentBusy}
              onPress={() => {
                const nextGrant = privacyQ.data?.myConsent.status !== 'GRANTED';
                setConsentBusy(true);
                void updateAttendanceLocationConsent(scope, nextGrant).finally(() => {
                  setConsentBusy(false);
                  privacyQ.refresh();
                });
              }}
            />
          </View>
        </Panel>
      )}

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
  breakChipRow: {flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs},
});
