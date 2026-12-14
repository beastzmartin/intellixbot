import type {NativeStackScreenProps} from '@react-navigation/native-stack';
import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {Platform, Pressable, RefreshControl, ScrollView, StyleSheet, View} from 'react-native';

import {useCapability} from '../../../access/usePermission';
import {getInstallId} from '../../../api/installId';
import {useScopedQuery} from '../../../api/scoped';
import {LineChart, MetricCard, MetricGrid, ProgressBar, type ChartDatum} from '../../../components/charts';
import {
  endOfMonth,
  formatDayKey,
  formatTime,
  formatWorkspaceHeaderClock,
  serverDayKey,
  startOfMonth,
  toDayKey,
} from '../../../components/dates';
import {Panel} from '../../../components/Panel';
import {SyncNotice} from '../../../components/SyncNotice';
import {Button} from '../../../design/components/Button';
import {MoreOptionsToggle} from '../../../design/components/Disclosure';
import {Icon, type IconName} from '../../../design/components/Icon';
import {ListRow} from '../../../design/components/ListRow';
import {ScreenState} from '../../../design/components/ScreenState';
import {Sheet} from '../../../design/components/Sheet';
import {StatusTag} from '../../../design/components/StatusTag';
import {Text} from '../../../design/components/Text';
import {TextField} from '../../../design/components/TextField';
import {radius, sizes, spacing, useTheme} from '../../../design/theme';
import {useDisplayPrefs, useT} from '../../../i18n';
import {useCachedScopedQuery} from '../../../infrastructure/offline/useCachedScopedQuery';
import {useIsOnline} from '../../../infrastructure/offline/useConnectivity';
import {useRealtimeEventSubscription} from '../../../infrastructure/realtime';
import type {WorkspaceStackParamList} from '../../../navigation/types';
import {useScope} from '../../workspaces';
import {
  AttendanceCommandCenterOverviewSchema,
  AttendanceListSchema,
  AttendancePrivacySchema,
  UnresolvedPunchesSchema,
  AttendanceSettingsSchema,
  MyAttendancePolicyAllowancesSchema,
  appealVerificationReview,
  countByStatus,
  fetchAttendance,
  fetchAttendanceCommandCenterOverview,
  fetchAttendancePrivacy,
  fetchUnresolvedPunches,
  fetchAttendanceSettings,
  fetchMyAttendancePolicyAllowances,
  fetchMyTrustedDevices,
  fetchVerificationReviews,
  registerMyTrustedDevice,
  resolveGovernanceFeatureState,
  resolveMobilePunchGate,
  revokeMyTrustedDevice,
  updateAttendanceLocationConsent,
  type AttendanceCommandCenterOverview,
  type AttendancePrivacySummary,
  type UnresolvedPunches,
  type AttendanceRecord,
  type AttendanceSettingsSummary,
  type MyAttendancePolicyAllowances,
} from '../api';
import {MissingPunchNotice} from '../components/MissingPunchNotice';
import {MobileFieldDutyPanel} from '../components/MobileFieldDutyPanel';
import {TodayAttendanceCard} from '../components/TodayAttendanceCard';
import {formatHoursMinutes} from '../timer';
import {useTodayAttendance} from '../useTodayAttendance';

type Props = NativeStackScreenProps<WorkspaceStackParamList, 'Attendance'>;

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;

export function AttendanceHomeScreen({navigation}: Props): React.JSX.Element {
  const scope = useScope();
  const online = useIsOnline();
  const tokens = useTheme();
  const t = useT();
  const prefs = useDisplayPrefs();

  const canView = useCapability('attendance.view') === 'allowed';
  const canAct = useCapability('attendance.checkIn') === 'allowed';
  const canTeam = useCapability('attendance.team') === 'allowed';
  const canLeave = useCapability('leave.view') === 'allowed';
  const canHrmsLeave = useCapability('hrms.leave') === 'allowed';
  const canHrmsShifts = useCapability('hrms.shifts') === 'allowed';

  const [consentBusy, setConsentBusy] = useState(false);
  const [installId, setInstallId] = useState<string>('');
  const [deviceBusy, setDeviceBusy] = useState(false);
  const [deviceNotice, setDeviceNotice] = useState<string | null>(null);
  const [appealDraft, setAppealDraft] = useState<Record<string, string>>({});
  const [appealBusyId, setAppealBusyId] = useState<string | null>(null);
  const [appealNotice, setAppealNotice] = useState<{text: string; tone: 'success' | 'danger'} | null>(null);
  const [clockTick, setClockTick] = useState(() => Date.now());
  const [statsExpanded, setStatsExpanded] = useState(false);
  const [privacySheetOpen, setPrivacySheetOpen] = useState(false);
  const [showInstallId, setShowInstallId] = useState(false);

  useEffect(() => {
    void getInstallId().then(setInstallId).catch(() => undefined);
    const id = setInterval(() => setClockTick(Date.now()), 30_000);
    return () => clearInterval(id);
  }, []);

  const commandCenterQ = useCachedScopedQuery<AttendanceCommandCenterOverview>({
    scope,
    key: ['attendance', 'command-center', 'overview'],
    enabled: canView,
    namespace: 'attendance.commandCenter.overview',
    schema: AttendanceCommandCenterOverviewSchema,
    load: useCallback(
      (signal: AbortSignal) => fetchAttendanceCommandCenterOverview(scope, {period: 'TODAY'}, signal),
      [scope],
    ),
  });

  const policyAllowancesQ = useCachedScopedQuery<MyAttendancePolicyAllowances>({
    scope,
    key: ['attendance', 'my-allowances'],
    enabled: canView,
    namespace: 'attendance.myAllowances',
    schema: MyAttendancePolicyAllowancesSchema,
    load: useCallback((signal: AbortSignal) => fetchMyAttendancePolicyAllowances(scope, signal), [scope]),
  });

  const settingsQ = useCachedScopedQuery<AttendanceSettingsSummary>({
    scope,
    key: ['attendance', 'settings'],
    enabled: canView,
    namespace: 'attendance.settings',
    schema: AttendanceSettingsSchema,
    load: useCallback((signal: AbortSignal) => fetchAttendanceSettings(scope, signal), [scope]),
  });

  const unresolvedQ = useCachedScopedQuery<UnresolvedPunches>({
    scope,
    key: ['attendance', 'unresolved-punches'],
    enabled: canView,
    namespace: 'attendance.unresolved',
    schema: UnresolvedPunchesSchema,
    load: useCallback((signal: AbortSignal) => fetchUnresolvedPunches(scope, signal), [scope]),
  });

  const privacyQ = useCachedScopedQuery<AttendancePrivacySummary>({
    scope,
    key: ['attendance', 'privacy'],
    enabled: canView,
    namespace: 'attendance.privacy',
    schema: AttendancePrivacySchema,
    load: useCallback((signal: AbortSignal) => fetchAttendancePrivacy(scope, signal), [scope]),
  });

  const gov = settingsQ.data?.governance ?? commandCenterQ.data?.governance ?? null;
  const punchGate = useMemo(() => resolveMobilePunchGate(gov, Platform.OS), [gov]);
  const fieldFeature = useMemo(() => resolveGovernanceFeatureState(gov, 'attendance_field'), [gov]);
  const calendarFeature = useMemo(() => resolveGovernanceFeatureState(gov, 'attendance_calendar'), [gov]);
  const offlineFeature = useMemo(() => resolveGovernanceFeatureState(gov, 'attendance_offline'), [gov]);

  const workspaceTz =
    policyAllowancesQ.data?.workspaceTimezone ??
    commandCenterQ.data?.selfService?.timezone ??
    prefs.workspaceTimezone;

  const today = useTodayAttendance(scope, canView, {
    timezone: workspaceTz,
    serverTimestamp:
      commandCenterQ.data?.serverTimestamp ?? commandCenterQ.data?.selfService?.serverTimestamp ?? null,
    offlineMaxAgeHours:
      gov?.platformFloors?.defaultOfflineMaxHours ??
      policyAllowancesQ.data?.effectivePolicy?.offlineMaxAgeHours ??
      settingsQ.data?.offlineMaxAgeHours ??
      24,
    maxOfflineBatchSize: gov?.platformFloors?.maxOfflineBatchSize ?? null,
    actionDisabledReason: punchGate.allowed ? null : punchGate.reason,
  });

  const myDevicesQ = useScopedQuery({
    scope,
    key: ['attendance', 'my-devices'],
    enabled: canView,
    load: useCallback((signal: AbortSignal) => fetchMyTrustedDevices(scope, signal), [scope]),
  });

  const myReviewsQ = useScopedQuery({
    scope,
    key: ['attendance', 'my-reviews'],
    enabled: canView,
    load: useCallback((signal: AbortSignal) => fetchVerificationReviews(scope, undefined, signal), [scope]),
  });

  const now = new Date();
  const from = toDayKey(startOfMonth(now));
  const to = toDayKey(endOfMonth(now));
  const month = useCachedScopedQuery<AttendanceRecord[]>({
    scope,
    key: ['attendance', 'month', from, to],
    enabled: canView,
    namespace: `attendance.month.${from}`,
    schema: AttendanceListSchema,
    load: useCallback((signal: AbortSignal) => fetchAttendance(scope, {from, to}, signal), [scope, from, to]),
  });

  const counts = useMemo(() => countByStatus(month.data ?? []), [month.data]);
  const hours = useMemo<ChartDatum[]>(
    () =>
      (month.data ?? [])
        .map(r => ({
          label: formatDayKey(serverDayKey(r.date)) || r.date.slice(0, 10),
          value: r.workMinutes != null ? Number((r.workMinutes / 60).toFixed(1)) : 0,
        }))
        .reverse(),
    [month.data],
  );

  const refresh = useCallback((): void => {
    today.refresh();
    month.refresh();
    commandCenterQ.refresh();
    policyAllowancesQ.refresh();
    myDevicesQ.refresh();
    myReviewsQ.refresh();
    settingsQ.refresh();
    privacyQ.refresh();
  }, [today, month, commandCenterQ, policyAllowancesQ, myDevicesQ, myReviewsQ, settingsQ, privacyQ]);

  const rtTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onRealtime = useCallback(() => {
    if (rtTimer.current != null) {
      return;
    }
    rtTimer.current = setTimeout(() => {
      rtTimer.current = null;
      refresh();
    }, 900);
  }, [refresh]);
  useEffect(
    () => (): void => {
      if (rtTimer.current != null) {
        clearTimeout(rtTimer.current);
      }
    },
    [],
  );
  useRealtimeEventSubscription(scope, ['attendance.', 'leave.'], onRealtime);

  const toggleConsent = async (): Promise<void> => {
    if (consentBusy) {
      return;
    }
    setConsentBusy(true);
    try {
      const nextGrant = privacyQ.data?.myConsent.status !== 'GRANTED';
      const r = await updateAttendanceLocationConsent(scope, nextGrant);
      if (r.result.ok) {
        privacyQ.refresh();
      }
    } finally {
      setConsentBusy(false);
    }
  };

  if (!canView) {
    return (
      <ScreenState
        kind="denied"
        title="You can’t open Attendance"
        message="You don’t have access to Attendance in this workspace."
      />
    );
  }

  const eff = policyAllowancesQ.data?.effectivePolicy;
  const self = commandCenterQ.data?.selfService;
  const allowances = policyAllowancesQ.data?.allowances;
  const nextHoliday = self?.upcomingHolidays[0];
  const tomorrow = self?.tomorrowSchedule;
  const deviceTrusted =
    (myDevicesQ.data ?? []).some(d => d.status === 'TRUSTED') ||
    (eff?.deviceTrustMode ?? 'OFF') === 'OFF';

  const headerClock = formatWorkspaceHeaderClock(clockTick, workspaceTz);

  const anyStale =
    today.stale ||
    commandCenterQ.stale ||
    policyAllowancesQ.stale ||
    settingsQ.stale ||
    month.stale;

  const quickActions: Array<{
    key: string;
    label: string;
    hint: string;
    icon: IconName;
    onPress: () => void;
    visible: boolean;
  }> = [
    {
      key: 'calendar',
      label: t('attendance.calendar'),
      hint: 'Monthly & daily punches',
      icon: 'calendar',
      onPress: () => navigation.navigate('AttendanceHistory', {initialTab: 'CALENDAR'}),
      visible: calendarFeature.enabled,
    },
    {
      key: 'requests',
      label: t('attendance.requests'),
      hint:
        self?.pendingMyRequestsCount != null && self.pendingMyRequestsCount > 0
          ? `${self.pendingMyRequestsCount} open`
          : 'Corrections, OT & Comp-Off',
      icon: 'inbox',
      onPress: () => navigation.navigate('AttendanceRequests'),
      visible: true,
    },
    {
      key: 'policy',
      label: t('attendance.myPolicy'),
      hint: eff?.policyName ?? 'Rules & allowances',
      icon: 'list',
      onPress: () => navigation.navigate('AttendancePolicy'),
      visible: true,
    },
    {
      key: 'shifts',
      label: t('attendance.shifts'),
      hint: 'Roster & holidays',
      icon: 'clock',
      onPress: () => navigation.navigate('HrmsShifts'),
      visible: canHrmsShifts,
    },
    {
      key: 'leave',
      label: t('attendance.leave'),
      hint: 'Balances & leave requests',
      icon: 'calendar',
      onPress: () => navigation.navigate(canHrmsLeave ? 'HrmsLeave' : 'Leave'),
      visible: canLeave || canHrmsLeave,
    },
    {
      key: 'team',
      label: t('attendance.teamHub'),
      hint: 'Command Center & Crew',
      icon: 'user',
      onPress: () => navigation.navigate('TeamAttendance'),
      visible: canTeam,
    },
  ];

  const visibleActions = quickActions.filter(a => a.visible);

  return (
    <ScrollView
      style={{backgroundColor: tokens.canvas}}
      contentContainerStyle={styles.content}
      refreshControl={
        <RefreshControl
          refreshing={today.status === 'loading' || month.refreshing}
          onRefresh={refresh}
        />
      }
    >
      <SyncNotice
        stale={anyStale}
        syncedAt={today.syncedAt ?? month.syncedAt}
        offline={!online}
      />

      {/* Workspace identity, local time header, and employee workplace meta */}
      <View style={styles.topHeader}>
        <View style={styles.spaceBetween}>
          <View style={styles.flex1}>
            <Text variant="titleScreen" accessibilityRole="header">
              {t('attendance.title')}
            </Text>
            <Text variant="bodySm" color="secondary" numberOfLines={1}>
              {policyAllowancesQ.data?.employee?.fullName ?? scope.workspaceName}
              {policyAllowancesQ.data?.employee?.workMode
                ? ` · ${policyAllowancesQ.data.employee.workMode.replace('_', ' ')}`
                : ''}
            </Text>
          </View>
          <View style={styles.clockBadge}>
            <StatusTag label={headerClock.timeLabel} semantic="neutral" />
            <Text variant="caption" color="muted">
              {headerClock.timeZoneLabel}
            </Text>
          </View>
        </View>

        {(!punchGate.allowed || !offlineFeature.enabled) && (
          <View
            style={[
              styles.warnBanner,
              {
                backgroundColor: tokens.semanticWarningSurface,
              },
            ]}
          >
            <View style={styles.rowGap}>
              <Icon name="alert" size={sizes.icon.sm} color={tokens.semanticWarning} />
              <Text variant="labelSm" color="primary">
                {gov?.readOnly ? 'Read-Only Attendance Mode' : !punchGate.allowed ? 'Mobile Attendance Restricted' : 'Offline Sync Disabled'}
              </Text>
            </View>
            <Text variant="caption" color="secondary">
              {(!punchGate.allowed ? punchGate.reason : offlineFeature.reason) ??
                'Restricted by platform or workspace governance policy.'}
            </Text>
          </View>
        )}

        {today.clockAnchor?.hasLargeSkew && (
          <View
            style={[
              styles.warnBanner,
              {
                backgroundColor: tokens.semanticWarningSurface,
              },
            ]}
          >
            <View style={styles.rowGap}>
              <Icon name="clock" size={sizes.icon.sm} color={tokens.semanticWarning} />
              <Text variant="caption" color="primary" style={styles.flex1}>
                Device clock differs from workspace server time. Punches remain anchored to authoritative server time.
              </Text>
            </View>
          </View>
        )}
      </View>

      {/* Primary Hero Card: Timer, Break Toggle, Work Mode, Verification Checklist & Offline Queue */}
      <MissingPunchNotice
        data={unresolvedQ.data}
        onFix={targetDate => navigation.navigate('AttendanceRequests', {initialType: 'REGULARIZATION', targetDate})}
      />
      <View style={styles.heroWrap}>
        <TodayAttendanceCard
          scope={scope}
          today={today}
          canAct={canAct}
          online={online}
          hero
          deviceTrusted={deviceTrusted}
          allowedMethods={eff?.allowedMethods ?? settingsQ.data?.effectiveAllowedMethods}
          policyHints={{
            gpsMode: eff?.gpsMode ?? settingsQ.data?.gpsMode,
            qrVerificationMode: eff?.qrVerificationMode ?? settingsQ.data?.qrVerificationMode,
            selfieVerificationMode:
              eff?.selfieVerificationMode ?? settingsQ.data?.selfieVerificationMode,
            livenessMode: eff?.livenessMode ?? settingsQ.data?.livenessMode,
            deviceTrustMode: eff?.deviceTrustMode ?? settingsQ.data?.deviceTrustMode,
            networkVerificationMode:
              eff?.networkVerificationMode ?? settingsQ.data?.networkVerificationMode,
            checkOutVerificationPolicy:
              eff?.checkOutVerificationPolicy ?? settingsQ.data?.checkOutVerificationPolicy,
            verificationCombinations:
              eff?.verificationCombinations ?? settingsQ.data?.verificationCombinations,
            checkOutVerificationCombinations:
              eff?.checkOutVerificationCombinations ??
              settingsQ.data?.checkOutVerificationCombinations,
            allowedWorkModes: eff?.allowedWorkModes ?? settingsQ.data?.allowedWorkModes,
            allowOfflineCheckIn:
              offlineFeature.enabled && (eff?.allowOfflineCheckIn ?? settingsQ.data?.allowOfflineCheckIn ?? false),
            offlineMaxAgeHours:
              eff?.offlineMaxAgeHours ?? settingsQ.data?.offlineMaxAgeHours ?? 24,
          }}
          policyAllowances={policyAllowancesQ.data}
          selfServiceOverview={self}
          locationConsentRequired={privacyQ.data?.locationPolicy.consentRequired}
          locationConsentStatus={privacyQ.data?.myConsent.status}
          governanceRestrictionReason={punchGate.allowed ? null : punchGate.reason}
          readOnlyMode={Boolean(gov?.readOnly)}
          maxOfflineBatchSize={gov?.platformFloors?.maxOfflineBatchSize ?? null}
          onRequestConsent={() => void toggleConsent()}
          onRegularizeExpired={occurredAtIso => {
            const targetDate = serverDayKey(occurredAtIso) ?? toDayKey(new Date());
            navigation.navigate('AttendanceRequests', {
              initialType: 'REGULARIZATION',
              targetDate,
            });
          }}
        />
      </View>

      {/* Field Duty Quick Switcher & Visits (when checked in or in Field mode) */}
      {(today.state?.kind === 'checked-in' ||
        (today.state != null &&
          today.state.kind !== 'not-checked-in' &&
          today.state.record.workMode === 'FIELD')) && (
        <Panel title="Field Duty & Site Visits">
          {fieldFeature.enabled ? (
            <MobileFieldDutyPanel
              scope={scope}
              employeeId={policyAllowancesQ.data?.employee?.id ?? null}
              currentWorkMode={
                today.state.kind === 'checked-in' ||
                today.state.kind === 'checked-out' ||
                today.state.kind === 'recorded'
                  ? today.state.record.workMode ?? null
                  : null
              }
              onChanged={refresh}
            />
          ) : (
            <Text variant="caption" color="secondary">
              {fieldFeature.reason ?? 'Field workforce tracking is disabled by workspace governance.'}
            </Text>
          )}
        </Panel>
      )}

      {/* Quick Actions */}
      <Panel title={t('attendance.quickActions')}>
        <View style={styles.actionGrid}>
          {visibleActions.map(item => (
            <Pressable
              key={item.key}
              onPress={item.onPress}
              accessibilityRole="button"
              accessibilityLabel={`${item.label}, ${item.hint}`}
              style={({pressed}) => [
                styles.actionTile,
                {
                  backgroundColor: pressed
                    ? tokens.surfacePressed
                    : tokens.surface === tokens.surfaceSecondary
                      ? tokens.surfaceElevated
                      : tokens.surface,
                },
              ]}
            >
              <View style={styles.rowGap}>
                <Icon name={item.icon} size={sizes.icon.sm} color={tokens.brandPrimary} />
                <Text variant="labelSm" numberOfLines={1}>
                  {item.label}
                </Text>
              </View>
              <Text variant="caption" color="muted" numberOfLines={1}>
                {item.hint}
              </Text>
            </Pressable>
          ))}
        </View>
      </Panel>

      {/* Upcoming Schedule, Open Exceptions & Weekly Snapshot */}
      {(self != null || allowances != null) && (
        <Panel title={t('attendance.upcomingShift')}>
          {self?.schedule != null && (
            <ListRow
              title={`Today · ${self.schedule.shift.name}`}
              subtitle={
                self.schedule.isHoliday
                  ? 'Workspace holiday'
                  : self.schedule.isWeeklyOff
                    ? 'Weekly off'
                    : `${formatTime(self.schedule.shift.startTime, {
                        timeZone: workspaceTz,
                        hour12: prefs.timeFormat !== '24H',
                      })} – ${formatTime(self.schedule.shift.endTime, {
                        timeZone: workspaceTz,
                        hour12: prefs.timeFormat !== '24H',
                      })} (Grace ${self.schedule.shift.graceMinutes}m)`
              }
              meta={self.schedule.scheduledToWork ? 'Scheduled' : 'Off'}
            />
          )}

          {tomorrow != null && (
            <ListRow
              title={`Tomorrow (${formatDayKey(tomorrow.dateKey)})`}
              subtitle={
                tomorrow.isHoliday
                  ? tomorrow.holidayName ?? 'Holiday'
                  : tomorrow.isWeeklyOff
                    ? 'Weekly off'
                    : tomorrow.shift != null
                      ? `${tomorrow.shift.name} · ${formatTime(tomorrow.shift.startTime, {
                          timeZone: workspaceTz,
                          hour12: prefs.timeFormat !== '24H',
                        })} – ${formatTime(tomorrow.shift.endTime, {
                          timeZone: workspaceTz,
                          hour12: prefs.timeFormat !== '24H',
                        })}`
                      : 'Scheduled shift'
              }
              showChevron={canHrmsShifts}
              onPress={canHrmsShifts ? () => navigation.navigate('HrmsShifts') : undefined}
            />
          )}

          {nextHoliday != null && (
            <ListRow
              title={`Next holiday: ${nextHoliday.name}`}
              subtitle={nextHoliday.isOptional ? 'Optional / restricted holiday' : 'Public holiday'}
              meta={formatDayKey(nextHoliday.dateKey)}
              showChevron={canHrmsShifts}
              onPress={canHrmsShifts ? () => navigation.navigate('HrmsShifts', {initialTab: 'HOLIDAYS'}) : undefined}
            />
          )}

          {self?.openExceptionsCount != null && self.openExceptionsCount > 0 && (
            <ListRow
              title="Open exceptions & verification reviews"
              subtitle="Tap to review discrepancies or submit a request"
              meta={String(self.openExceptionsCount)}
              showChevron
              onPress={() => navigation.navigate('AttendanceRequests')}
            />
          )}
        </Panel>
      )}

      {/* Monthly Overview & Policy Allowances */}
      <Panel
        title={`${MONTHS[now.getMonth()] ?? ''} summary`}
        action={{
          label: 'Calendar',
          onPress: () => navigation.navigate('AttendanceHistory', {initialTab: 'CALENDAR'}),
        }}
      >
        <View style={styles.bleed}>
          <MetricGrid>
            <MetricCard label="Present" value={counts.PRESENT ?? 0} tone="success" />
            <MetricCard label="Late" value={counts.LATE ?? 0} />
            <MetricCard label="Leave" value={counts.ON_LEAVE ?? 0} />
            <MetricCard label="Missing" value={counts.MISSING_PUNCH ?? 0} />
          </MetricGrid>
        </View>

        {(hours.length > 0 || self?.weekSummary != null || allowances != null) && (
          <View style={styles.moreStatsWrap}>
            <MoreOptionsToggle
              label="More statistics & policy allowances"
              summary={
                self?.weekSummary != null
                  ? `This week: ${self.weekSummary.presentDays}d · ${self.weekSummary.workHours}h`
                  : allowances != null
                    ? `Comp-Off: ${allowances.compOffDaysActive}d`
                    : 'Trend chart & limits'
              }
              expanded={statsExpanded}
              onToggle={() => setStatsExpanded(v => !v)}
            >
              <View style={styles.allowancesWrap}>
                {hours.length > 0 && (
                  <View style={styles.chart}>
                    <LineChart data={hours} title="Hours per recorded workday" unit="h" />
                  </View>
                )}

                {self?.weekSummary != null && (
                  <Text variant="numericTabular" color="secondary">
                    This week: {self.weekSummary.presentDays}d · {self.weekSummary.workHours}h · Approved OT{' '}
                    {formatHoursMinutes(self.weekSummary.approvedOvertimeMinutes)} · Late{' '}
                    {self.weekSummary.lateDays}d
                  </Text>
                )}

                {allowances != null && (
                  <View style={styles.allowancesWrap}>
                    {allowances.allowedLateOccurrencesPerPeriod != null && (
                      <ProgressBar
                        label="Monthly late occurrences"
                        value={allowances.lateCountThisMonth}
                        max={allowances.allowedLateOccurrencesPerPeriod}
                        valueLabel={`${allowances.lateCountThisMonth} / ${allowances.allowedLateOccurrencesPerPeriod}`}
                        tone={
                          allowances.lateCountThisMonth >= allowances.allowedLateOccurrencesPerPeriod
                            ? 'danger'
                            : 'brand'
                        }
                      />
                    )}
                    {allowances.maxRegularizationRequestsPerMonth != null && (
                      <ProgressBar
                        label="Monthly regularizations used"
                        value={allowances.regularizationUsedThisMonth}
                        max={allowances.maxRegularizationRequestsPerMonth}
                        valueLabel={`${allowances.regularizationUsedThisMonth} / ${allowances.maxRegularizationRequestsPerMonth}`}
                      />
                    )}
                    <View style={styles.rowWrap}>
                      <StatusTag
                        label={`Comp-Off: ${allowances.compOffDaysActive}d`}
                        semantic={allowances.compOffDaysActive > 0 ? 'success' : 'neutral'}
                      />
                      {allowances.nextCompOffExpiry != null && (
                        <StatusTag
                          label={`Expiring ${formatDayKey(allowances.nextCompOffExpiry.slice(0, 10))}`}
                          semantic="warning"
                        />
                      )}
                      {allowances.progressiveWarningLevel != null && (
                        <StatusTag
                          label={`Warning: ${allowances.progressiveWarningLevel}`}
                          semantic="danger"
                        />
                      )}
                    </View>
                  </View>
                )}
              </View>
            </MoreOptionsToggle>
          </View>
        )}
      </Panel>

      {/* Flagged Punch Appeals */}
      {(myReviewsQ.data ?? []).length > 0 && (
        <Panel title="Verification Appeals">
          {(myReviewsQ.data ?? []).map(rev => (
            <View key={rev.id} style={styles.itemCard}>
              <View style={styles.spaceBetween}>
                <Text variant="labelSm">
                  {rev.queueCategory.replace(/_/g, ' ')} ·{' '}
                  {rev.attendanceRecord != null ? formatDayKey(serverDayKey(rev.attendanceRecord.date)) : ''}
                </Text>
                <StatusTag
                  label={rev.status}
                  semantic={rev.status === 'APPROVED' ? 'success' : rev.status === 'REJECTED' ? 'danger' : 'warning'}
                />
              </View>
              {rev.decisionReason != null && (
                <Text variant="caption" color="secondary">
                  {rev.decisionReason}
                </Text>
              )}
              {(rev.status === 'PENDING' || rev.status === 'REJECTED') && (
                <View style={styles.appealBox}>
                  <TextField
                    label="Appeal note"
                    value={appealDraft[rev.id] ?? ''}
                    onChangeText={v => setAppealDraft(prev => ({...prev, [rev.id]: v}))}
                    placeholder="Explain circumstance for HR verification"
                  />
                  <Button
                    label="Submit appeal"
                    size="sm"
                    variant="secondary"
                    loading={appealBusyId === rev.id}
                    disabled={appealBusyId != null || (appealDraft[rev.id] ?? '').trim().length < 5}
                    onPress={async () => {
                      const reason = (appealDraft[rev.id] ?? '').trim();
                      setAppealBusyId(rev.id);
                      setAppealNotice(null);
                      try {
                        const res = await appealVerificationReview(scope, rev.id, reason);
                        if (res.result.ok) {
                          setAppealDraft(prev => ({...prev, [rev.id]: ''}));
                          setAppealNotice({
                            text: 'Appeal submitted for HR verification.',
                            tone: 'success',
                          });
                          myReviewsQ.refresh();
                        } else {
                          setAppealNotice({
                            text: res.result.problem.detail ?? 'Could not submit verification appeal.',
                            tone: 'danger',
                          });
                        }
                      } finally {
                        setAppealBusyId(null);
                      }
                    }}
                  />
                  {appealNotice != null && (
                    <Text
                      variant="caption"
                      color={appealNotice.tone === 'success' ? 'success' : 'danger'}
                    >
                      {appealNotice.text}
                    </Text>
                  )}
                </View>
              )}
            </View>
          ))}
        </Panel>
      )}

      {/* Privacy & Trusted Devices Launcher */}
      <Panel title="More options">
        <ListRow
          icon="shield"
          title="Privacy, location consent & trusted devices"
          subtitle={
            privacyQ.data != null
              ? `Consent: ${privacyQ.data.myConsent.status === 'GRANTED' ? 'Granted' : 'Withdrawn'} · ${(myDevicesQ.data ?? []).length} device(s)`
              : `${(myDevicesQ.data ?? []).length} trusted device(s)`
          }
          showChevron
          onPress={() => setPrivacySheetOpen(true)}
        />
      </Panel>

      {privacySheetOpen && (
        <Sheet
          title="Privacy & trusted devices"
          onClose={() => {
            setPrivacySheetOpen(false);
            setShowInstallId(false);
          }}
        >
          <View style={styles.sheetBody}>
            {privacyQ.data != null && (
              <View style={styles.itemCard}>
                <Text variant="headingSm">Location & verification privacy</Text>
                <Text variant="caption" color="secondary">
                  {privacyQ.data.disclosure.text}
                </Text>
                <View style={[styles.rowWrap, styles.sectionTop]}>
                  <StatusTag
                    label={`Consent: ${privacyQ.data.myConsent.status}`}
                    semantic={privacyQ.data.myConsent.status === 'GRANTED' ? 'success' : 'warning'}
                  />
                  <Button
                    label={privacyQ.data.myConsent.status === 'GRANTED' ? 'Withdraw consent' : 'Grant consent'}
                    size="sm"
                    variant="secondary"
                    loading={consentBusy}
                    disabled={consentBusy}
                    onPress={() => void toggleConsent()}
                  />
                </View>
              </View>
            )}

            <View style={styles.itemCard}>
              <Text variant="headingSm">Trusted devices</Text>
              {(myDevicesQ.data ?? []).map(dev => (
                <View key={dev.id} style={styles.itemCard}>
                  <View style={styles.spaceBetween}>
                    <Text variant="labelSm">
                      {dev.deviceLabel ?? dev.platform} · {dev.platform}
                    </Text>
                    <StatusTag
                      label={dev.status}
                      semantic={
                        dev.status === 'TRUSTED' ? 'success' : dev.status === 'PENDING' ? 'warning' : 'danger'
                      }
                    />
                  </View>
                  {dev.status !== 'REVOKED' && (
                    <Button
                      label="Revoke"
                      size="sm"
                      variant="ghost"
                      disabled={deviceBusy}
                      onPress={async () => {
                        setDeviceBusy(true);
                        setDeviceNotice(null);
                        try {
                          const r = await revokeMyTrustedDevice(scope, dev.id);
                          if (r.result.ok) {
                            setDeviceNotice('Device revoked.');
                            myDevicesQ.refresh();
                          }
                        } finally {
                          setDeviceBusy(false);
                        }
                      }}
                    />
                  )}
                </View>
              ))}

              <View style={styles.rowWrap}>
                <Button
                  label="Register this device"
                  size="sm"
                  variant="secondary"
                  loading={deviceBusy}
                  disabled={deviceBusy}
                  onPress={async () => {
                    setDeviceBusy(true);
                    setDeviceNotice(null);
                    try {
                      const platform = Platform.OS === 'ios' ? 'IOS' : Platform.OS === 'android' ? 'ANDROID' : 'WEB';
                      const replace = (myDevicesQ.data ?? []).find(d => d.status === 'TRUSTED');
                      const r = await registerMyTrustedDevice(scope, {
                        installationId: installId || `${platform}-mobile`,
                        deviceLabel: `Intellix ${platform}`,
                        platform,
                        ...(replace != null ? {replaceDeviceId: replace.id} : {}),
                      });
                      if (r.result.ok) {
                        setDeviceNotice('Device registration submitted.');
                        myDevicesQ.refresh();
                      } else {
                        setDeviceNotice(r.result.problem.detail ?? 'Could not register device.');
                      }
                    } finally {
                      setDeviceBusy(false);
                    }
                  }}
                />
                {installId !== '' && (
                  <Button
                    label={showInstallId ? 'Hide support ID' : 'Device support ID'}
                    size="sm"
                    variant="ghost"
                    onPress={() => setShowInstallId(v => !v)}
                  />
                )}
              </View>
              {showInstallId && installId !== '' && (
                <Text variant="codeRegular" color="muted" selectable>
                  Install ID: {installId}
                </Text>
              )}
              {deviceNotice != null && (
                <Text variant="caption" color="secondary">
                  {deviceNotice}
                </Text>
              )}
            </View>
          </View>
        </Sheet>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: {
    paddingBottom: spacing['2xl'],
    width: '100%',
    maxWidth: sizes.maxContent,
    alignSelf: 'center',
  },
  topHeader: {paddingHorizontal: spacing.base, paddingTop: spacing.base, paddingBottom: spacing.xs, gap: spacing.xs},
  heroWrap: {paddingHorizontal: spacing.base, paddingTop: spacing.sm},
  spaceBetween: {flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: spacing.sm},
  flex1: {flex: 1, gap: 2},
  clockBadge: {alignItems: 'flex-end', gap: 2},
  warnBanner: {
    borderRadius: radius.md,
    padding: spacing.sm,
    gap: 4,
  },
  actionGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
  },
  actionTile: {
    width: '48%',
    minHeight: 68,
    borderRadius: radius.md,
    padding: spacing.md,
    justifyContent: 'space-between',
    gap: 4,
  },
  rowGap: {flexDirection: 'row', alignItems: 'center', gap: spacing.xs},
  rowWrap: {flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, alignItems: 'center'},
  sectionTop: {marginTop: spacing.xs},
  bleed: {marginHorizontal: -spacing.base},
  chart: {marginTop: spacing.md},
  moreStatsWrap: {marginTop: spacing.sm},
  allowancesWrap: {gap: spacing.sm, marginTop: spacing.sm},
  itemCard: {gap: spacing.xs, paddingVertical: spacing.xs},
  appealBox: {gap: spacing.xs, paddingTop: spacing.xs},
  sheetBody: {padding: spacing.base, gap: spacing.base},
});
