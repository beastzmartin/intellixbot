import type {NativeStackScreenProps} from '@react-navigation/native-stack';
import React, {useCallback} from 'react';
import {RefreshControl, ScrollView, StyleSheet, View} from 'react-native';

import {useCapability} from '../../../access/usePermission';
import {ProgressBar} from '../../../components/charts';
import {formatDayKey} from '../../../components/dates';
import {Panel} from '../../../components/Panel';
import {SyncNotice} from '../../../components/SyncNotice';
import {Button} from '../../../design/components/Button';
import {ListRow} from '../../../design/components/ListRow';
import {ScreenState} from '../../../design/components/ScreenState';
import {StatusTag} from '../../../design/components/StatusTag';
import {Text} from '../../../design/components/Text';
import {sizes, spacing, useTheme} from '../../../design/theme';
import {fontFamilies} from '../../../design/typography';
import {useCachedScopedQuery} from '../../../infrastructure/offline/useCachedScopedQuery';
import {useIsOnline} from '../../../infrastructure/offline/useConnectivity';
import type {WorkspaceStackParamList} from '../../../navigation/types';
import {useScope} from '../../workspaces';
import {
  AttendancePrivacySchema,
  AttendanceSettingsSchema,
  MyAttendancePolicyAllowancesSchema,
  fetchAttendancePrivacy,
  fetchAttendanceSettings,
  fetchMyAttendancePolicyAllowances,
  type AttendancePrivacySummary,
  type AttendanceSettingsSummary,
  type MyAttendancePolicyAllowances,
} from '../api';
import {formatHoursMinutes} from '../timer';

type Props = NativeStackScreenProps<WorkspaceStackParamList, 'AttendancePolicy'>;

function formatMethodLabel(method: string): string {
  switch (method.toUpperCase()) {
    case 'GPS':
      return 'GPS geofence';
    case 'QR':
      return 'Office QR';
    case 'SELFIE':
      return 'Live selfie';
    case 'TRUSTED_DEVICE':
    case 'DEVICE':
      return 'Trusted device';
    case 'NETWORK':
      return 'Office network';
    default:
      return method.replace(/_/g, ' ');
  }
}

function formatCombinations(combos?: Record<string, string[][]> | null): string | null {
  if (combos == null) {
    return null;
  }
  const entries = Object.entries(combos).filter(([, branches]) => Array.isArray(branches) && branches.length > 0);
  if (entries.length === 0) {
    return null;
  }
  return entries
    .map(([mode, branches]) => {
      const formatted = branches.map(b => b.map(formatMethodLabel).join(' + ')).join(' OR ');
      return `${mode.replace(/_/g, ' ')}: ${formatted}`;
    })
    .join('\n');
}

export function AttendancePolicyScreen({navigation}: Props): React.JSX.Element {
  const scope = useScope();
  const online = useIsOnline();
  const tokens = useTheme();
  const canView = useCapability('attendance.view') === 'allowed';

  const policyQ = useCachedScopedQuery<MyAttendancePolicyAllowances>({
    scope,
    key: ['attendance', 'my-policy'],
    enabled: canView,
    namespace: 'attendance.myPolicy',
    schema: MyAttendancePolicyAllowancesSchema,
    load: useCallback((signal: AbortSignal) => fetchMyAttendancePolicyAllowances(scope, signal), [scope]),
  });

  const privacyQ = useCachedScopedQuery<AttendancePrivacySummary>({
    scope,
    key: ['attendance', 'privacy'],
    enabled: canView,
    namespace: 'attendance.privacy',
    schema: AttendancePrivacySchema,
    load: useCallback((signal: AbortSignal) => fetchAttendancePrivacy(scope, signal), [scope]),
  });

  const settingsQ = useCachedScopedQuery<AttendanceSettingsSummary>({
    scope,
    key: ['attendance', 'settings'],
    enabled: canView,
    namespace: 'attendance.settings',
    schema: AttendanceSettingsSchema,
    load: useCallback((signal: AbortSignal) => fetchAttendanceSettings(scope, signal), [scope]),
  });

  if (!canView) {
    return <ScreenState kind="denied" title="Policy unavailable" message="Attendance permission is required." />;
  }

  if (policyQ.status === 'loading' && policyQ.data == null) {
    return <ScreenState kind="loading" />;
  }

  if (policyQ.data == null) {
    return (
      <ScreenState
        kind={policyQ.status === 'offline' ? 'offline' : 'error'}
        title="Could not load your attendance policy"
        message={policyQ.error ?? 'Reconnect to download your assigned attendance rules.'}
        onRetry={policyQ.refresh}
      />
    );
  }

  const data = policyQ.data;
  const eff = data.effectivePolicy;
  const allowances = data.allowances;
  const meta = data.policyMeta;
  const checkInRulesText = formatCombinations(eff?.verificationCombinations);
  const checkOutRulesText = formatCombinations(eff?.checkOutVerificationCombinations);

  return (
    <ScrollView
      style={{backgroundColor: tokens.canvas}}
      contentContainerStyle={styles.content}
      refreshControl={
        <RefreshControl
          refreshing={policyQ.refreshing || privacyQ.refreshing}
          onRefresh={() => {
            policyQ.refresh();
            privacyQ.refresh();
          }}
        />
      }
    >
      <SyncNotice
        stale={policyQ.stale || privacyQ.stale}
        syncedAt={policyQ.syncedAt ?? privacyQ.syncedAt}
        offline={!online}
      />

      <Panel
        title={meta?.name ?? eff?.policyName ?? 'Assigned Attendance Policy'}
        action={{label: 'Requests', onPress: () => navigation.navigate('AttendanceRequests')}}
      >
        <View style={styles.rowWrap}>
          {eff?.scopeType != null && <StatusTag label={`Scope: ${eff.scopeType}`} semantic="info" />}
          {eff?.policyVersion != null && <StatusTag label={`Version v${eff.policyVersion}`} semantic="neutral" />}
          {data.workspaceTimezone != null && <StatusTag label={data.workspaceTimezone} semantic="neutral" />}
        </View>
        {meta?.description != null && meta.description !== '' && (
          <Text variant="bodySm" color="secondary" style={styles.topGap}>
            {meta.description}
          </Text>
        )}
        {meta?.effectiveFrom != null && (
          <Text variant="caption" color="muted">
            Effective from {formatDayKey(meta.effectiveFrom.slice(0, 10))}
            {meta.effectiveTo != null ? ` through ${formatDayKey(meta.effectiveTo.slice(0, 10))}` : ''}
          </Text>
        )}
      </Panel>

      <Panel title="Schedule & Timing Rules">
        {data.shift != null && (
          <ListRow
            title={`Assigned shift: ${data.shift.name ?? 'Standard'}`}
            subtitle={
              data.shift.startTime != null
                ? `${data.shift.startTime} – ${data.shift.endTime ?? ''}`
                : 'Configured shift window'
            }
            meta={
              data.shift.expectedMinutes != null
                ? formatHoursMinutes(data.shift.expectedMinutes)
                : undefined
            }
          />
        )}
        <ListRow
          title="Late arrival grace period"
          subtitle="Arrival within grace minutes is not marked late."
          meta={eff?.graceMinutes != null ? `${eff.graceMinutes}m` : '0m'}
        />
        <ListRow
          title="Punch rounding"
          subtitle={eff?.punchRoundingDirection ? `Direction: ${eff.punchRoundingDirection}` : 'Exact server timestamps'}
          meta={
            eff?.punchRoundingIntervalMinutes != null && eff.punchRoundingIntervalMinutes > 0
              ? `${eff.punchRoundingIntervalMinutes}m`
              : 'Off'
          }
        />
        <ListRow
          title="Allowed work modes"
          subtitle={
            (eff?.allowedWorkModes ?? []).length > 0
              ? (eff?.allowedWorkModes ?? []).map(m => m.replace(/_/g, ' ')).join(', ')
              : 'On-site, Hybrid, Remote, Field'
          }
        />
      </Panel>

      <Panel title="Punch Verification & Offline Rules">
        <ListRow title="GPS geofencing" meta={(eff?.gpsMode ?? 'OPTIONAL').replace(/_/g, ' ')} />
        <ListRow title="Office QR verification" meta={(eff?.qrVerificationMode ?? 'OFF').replace(/_/g, ' ')} />
        <ListRow title="Live selfie capture" meta={(eff?.selfieVerificationMode ?? 'OFF').replace(/_/g, ' ')} />
        <ListRow title="Trusted device check" meta={(eff?.deviceTrustMode ?? 'OFF').replace(/_/g, ' ')} />
        <ListRow
          title="Check-out verification"
          meta={(eff?.checkOutVerificationPolicy ?? 'INHERIT').replace(/_/g, ' ')}
        />
        <ListRow
          title="Offline check-in"
          subtitle={
            eff?.allowOfflineCheckIn === false
              ? 'Must be online to punch.'
              : `Queued punches must sync within ${eff?.offlineMaxAgeHours ?? 24} hours.`
          }
          meta={eff?.allowOfflineCheckIn === false ? 'Blocked' : `${eff?.offlineMaxAgeHours ?? 24}h window`}
        />
        {checkInRulesText != null && (
          <View style={styles.ruleBlock}>
            <Text variant="labelSm" color="secondary">
              Check-in combinations
            </Text>
            <Text variant="caption" color="primary">
              {checkInRulesText}
            </Text>
          </View>
        )}
        {checkOutRulesText != null && (
          <View style={styles.ruleBlock}>
            <Text variant="labelSm" color="secondary">
              Check-out combinations
            </Text>
            <Text variant="caption" color="primary">
              {checkOutRulesText}
            </Text>
          </View>
        )}
        {privacyQ.data != null && (
          <ListRow
            title="Location privacy & disclosure"
            subtitle={privacyQ.data.locationPolicy.storeRawCoordinates ? 'Site verification coordinates stored per retention policy' : 'Proximity verification only'}
            meta={privacyQ.data.myConsent.status}
          />
        )}
      </Panel>

      {(data.authorizedLocations ?? []).length > 0 && (
        <Panel title="Authorized Workplaces">
          {(data.authorizedLocations ?? []).map(loc => (
            <ListRow
              key={loc.id}
              title={loc.name}
              subtitle={`${loc.kind.replace(/_/g, ' ')}${loc.address ? ` · ${loc.address}` : ''}`}
              meta={loc.geofenceEnabled ? `${loc.radiusMeters}m radius` : 'No geofence'}
            />
          ))}
        </Panel>
      )}

      {allowances != null && (
        <Panel title="Monthly Allowances, Overtime & Comp-Off">
          <View style={styles.metricsCol}>
            {allowances.allowedLateOccurrencesPerPeriod != null && (
              <ProgressBar
                label="Late arrivals used this month"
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
            {allowances.monthlyLateMinuteAllowance != null && (
              <ProgressBar
                label="Monthly late minutes used"
                value={allowances.cumulativeLateMinutesThisMonth}
                max={allowances.monthlyLateMinuteAllowance}
                valueLabel={`${allowances.cumulativeLateMinutesThisMonth}m / ${allowances.monthlyLateMinuteAllowance}m`}
              />
            )}
            {allowances.maxRegularizationRequestsPerMonth != null && (
              <ProgressBar
                label="Regularization requests this month"
                value={allowances.regularizationUsedThisMonth}
                max={allowances.maxRegularizationRequestsPerMonth}
                valueLabel={`${allowances.regularizationUsedThisMonth} / ${allowances.maxRegularizationRequestsPerMonth}`}
              />
            )}
          </View>

          <ListRow
            title="Daily breaks"
            subtitle={`Paid break allowance: ${allowances.paidBreakMinutesAllowance}m/day`}
            meta={
              allowances.maxBreakCountPerDay != null
                ? `${allowances.todayBreaksUsedCount} / ${allowances.maxBreakCountPerDay} today`
                : `${allowances.todayBreaksUsedCount} today`
            }
          />
          <ListRow
            title="Regularization submission rules"
            subtitle={
              eff?.regularizationRequireEvidence
                ? 'Supporting proof/evidence attachment required'
                : 'Reason required; proof optional'
            }
            meta={
              eff?.regularizationSubmissionWindowDays != null
                ? `${eff.regularizationSubmissionWindowDays}d window`
                : 'Open'
            }
          />
          <ListRow
            title="Weekly / monthly overtime accrued"
            subtitle={`Weekly cap ${
              allowances.maxWeeklyOvertimeMinutes != null
                ? formatHoursMinutes(allowances.maxWeeklyOvertimeMinutes)
                : 'Policy default'
            } · Monthly cap ${
              allowances.maxMonthlyOvertimeMinutes != null
                ? formatHoursMinutes(allowances.maxMonthlyOvertimeMinutes)
                : 'Policy default'
            }`}
            meta={`${formatHoursMinutes(allowances.weeklyOvertimeMinutes ?? 0)} / ${formatHoursMinutes(allowances.monthlyOvertimeMinutes ?? 0)}`}
          />
          <ListRow
            title="Active Comp-Off balance"
            subtitle={
              allowances.nextCompOffExpiry != null
                ? `Next expiry: ${formatDayKey(allowances.nextCompOffExpiry.slice(0, 10))} (${allowances.compOffNextExpiringDays ?? 0}d)`
                : 'No expiring lots'
            }
            meta={`${allowances.compOffDaysActive} days`}
          />
          {allowances.progressiveWarningLevel != null && (
            <Text variant="caption" color="danger" style={styles.mono}>
              Active warning status: {allowances.progressiveWarningLevel}
            </Text>
          )}
        </Panel>
      )}

      {settingsQ.data?.governance != null && (
        <Panel title="Platform Channels, Limits & Governance">
          <View style={styles.rowWrap}>
            <StatusTag
              label={settingsQ.data.governance.available ? 'Module Active' : 'Restricted'}
              semantic={settingsQ.data.governance.available ? 'success' : 'warning'}
            />
            <StatusTag
              label={settingsQ.data.governance.channels?.mobileEnabled === false ? 'Mobile Off' : 'Mobile Allowed'}
              semantic={settingsQ.data.governance.channels?.mobileEnabled === false ? 'danger' : 'info'}
            />
            {settingsQ.data.governance.subscription?.planName != null && (
              <StatusTag label={settingsQ.data.governance.subscription.planName} semantic="neutral" />
            )}
          </View>
          {settingsQ.data.governance.unavailableReason != null && (
            <Text variant="caption" color="danger" style={styles.topGap}>
              {settingsQ.data.governance.unavailableReason}
            </Text>
          )}
          {settingsQ.data.governance.platformFloors != null && (
            <ListRow
              title="Security & privacy floors"
              subtitle={`Mock GPS ${settingsQ.data.governance.platformFloors.enforceMockLocationBlock ? 'Locked BLOCK' : 'Workspace configurable'} · Min device trust ${settingsQ.data.governance.platformFloors.minDeviceTrustMode ?? 'OFF'}`}
              meta={
                settingsQ.data.governance.platformFloors.defaultOfflineMaxHours != null
                  ? `${settingsQ.data.governance.platformFloors.defaultOfflineMaxHours}h offline cap`
                  : undefined
              }
            />
          )}
          {(settingsQ.data.governance.features ?? [])
            .filter(f => !f.enabled)
            .slice(0, 6)
            .map(f => (
              <ListRow
                key={f.key}
                title={`${f.name}: Disabled`}
                subtitle={f.reason ?? f.source}
                meta="Locked"
              />
            ))}
        </Panel>
      )}

      <View style={styles.footerPad}>
        <Button
          label="Open Attendance Request Center"
          fullWidth
          onPress={() => navigation.navigate('AttendanceRequests')}
        />
      </View>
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
  rowWrap: {flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs},
  topGap: {marginTop: spacing.xs},
  ruleBlock: {gap: 2, paddingVertical: spacing.xs},
  metricsCol: {gap: spacing.sm, marginBottom: spacing.sm},
  mono: {fontFamily: fontFamilies.monoRegular, fontVariant: ['tabular-nums'], marginTop: spacing.xs},
  footerPad: {paddingHorizontal: spacing.base, paddingTop: spacing.md},
});
