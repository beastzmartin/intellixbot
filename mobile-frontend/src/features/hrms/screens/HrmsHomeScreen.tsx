import type {NativeStackScreenProps} from '@react-navigation/native-stack';
import React, {useCallback, useEffect, useState} from 'react';
import {Pressable, RefreshControl, ScrollView, StyleSheet, View} from 'react-native';

import {useCapability} from '../../../access/usePermission';
import {HeroMetricCard} from '../../../components/charts';
import {Panel} from '../../../components/Panel';
import {MoreOptionsToggle} from '../../../design/components/Disclosure';
import {Icon, type IconName} from '../../../design/components/Icon';
import {ListRow, SectionHeader} from '../../../design/components/ListRow';
import {ScreenState} from '../../../design/components/ScreenState';
import {SkeletonList} from '../../../design/components/Skeleton';
import {Text} from '../../../design/components/Text';
import {radius, sizes, spacing, useTheme} from '../../../design/theme';
import type {WorkspaceStackParamList} from '../../../navigation/types';
import {useScope} from '../../workspaces';
import {fetchHrmsDashboard, fetchHrmsStatus, type HrmsDashboard, type HrmsSubscriptionState} from '../api';

type Props = NativeStackScreenProps<WorkspaceStackParamList, 'HrmsHome'>;

export function HrmsHomeScreen({navigation}: Props): React.JSX.Element {
  const scope = useScope();
  const tokens = useTheme();
  const canView = useCapability('hrms.view') === 'allowed';
  const canDirectory = useCapability('hrms.directory') === 'allowed';
  const canOrg = useCapability('hrms.org') === 'allowed';
  const canDocuments = useCapability('hrms.documents') === 'allowed';
  const canLeave = useCapability('hrms.leave') === 'allowed';
  const canShifts = useCapability('hrms.shifts') === 'allowed';
  const canPolicies = useCapability('hrms.policies') === 'allowed';
  const canLeaveApprove = useCapability('hrms.leaveApprove') === 'allowed';
  const canWfApprove = useCapability('hrms.workforceApprove') === 'allowed';
  const canApprovals = canLeaveApprove || canWfApprove;
  const canPayslips = useCapability('hrms.payslipsSelf') === 'allowed';
  const canExpensesApply = useCapability('hrms.expensesApply') === 'allowed';
  const canExpensesApprove = useCapability('hrms.expensesApprove') === 'allowed';
  const canPayroll = useCapability('hrms.payroll') === 'allowed';
  const canExpenses = canExpensesApply || canExpensesApprove || canPayroll;
  const canOnboarding = useCapability('hrms.onboarding') === 'allowed';
  const canPerformance = useCapability('hrms.performance') === 'allowed';
  const canLearning = useCapability('hrms.learning') === 'allowed';
  const canAssets = useCapability('hrms.assets') === 'allowed';
  const canHelpdesk = useCapability('hrms.helpdesk') === 'allowed';
  const canGrievance = useCapability('hrms.grievancesSubmit') === 'allowed';
  const canOffboarding = useCapability('hrms.offboarding') === 'allowed';
  const canSelfService = useCapability('hrms.selfService') === 'allowed';
  const canManagerHub = useCapability('hrms.managerHub') === 'allowed';
  const canAnalytics = useCapability('hrms.analytics') === 'allowed';

  const [status, setStatus] = useState<HrmsSubscriptionState | null>(null);
  const [data, setData] = useState<HrmsDashboard | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [moreToolsOpen, setMoreToolsOpen] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    const stRes = await fetchHrmsStatus(scope);
    if (stRes?.ok) {
      setStatus(stRes.data);
      if (stRes.data.isPersonal || !stRes.data.available || stRes.data.access === 'BLOCKED') {
        setData(null);
        setLoading(false);
        return;
      }
    }
    const dashRes = await fetchHrmsDashboard(scope);
    if (dashRes?.ok) {
      setData(dashRes.data);
      setStatus(dashRes.data.subscription);
    } else if (dashRes && !dashRes.ok) {
      setError(dashRes.problem.detail ?? dashRes.problem.title);
    }
    setLoading(false);
  }, [scope]);

  useEffect(() => {
    if (canView) {
      void load();
    } else {
      setLoading(false);
    }
  }, [canView, load]);

  if (!canView) {
    return <ScreenState kind="denied" message="HRMS isn’t available for your role in this workspace." />;
  }

  if (status && (status.isPersonal || !status.available || status.access === 'BLOCKED')) {
    return (
      <ScreenState
        kind="module-off"
        title="HRMS is turned off"
        message={status.reason ?? 'Subscribe to the HRMS module in Billing to access employee records.'}
      />
    );
  }

  const heroActions: Array<{
    key: string;
    label: string;
    hint: string;
    icon: IconName;
    onPress: () => void;
    visible: boolean;
  }> = [
    {
      key: 'apply-leave',
      label: 'Apply leave',
      hint: 'Balances & requests',
      icon: 'calendar',
      onPress: () => navigation.navigate('HrmsLeave'),
      visible: canLeave,
    },
    {
      key: 'payslips',
      label: 'My payslips',
      hint: 'Salary statements',
      icon: 'shield',
      onPress: () => navigation.navigate('HrmsPayslips'),
      visible: canPayslips,
    },
    {
      key: 'shifts',
      label: 'My shifts',
      hint: 'Roster & holidays',
      icon: 'clock',
      onPress: () => navigation.navigate('HrmsShifts'),
      visible: canShifts,
    },
    {
      key: 'expenses',
      label: 'Submit expense',
      hint: 'Claims & loans',
      icon: 'inbox',
      onPress: () => navigation.navigate('HrmsExpenses'),
      visible: canExpenses,
    },
  ];
  const visibleHero = heroActions.filter(a => a.visible);
  const hasComplianceOrAdminTools =
    canDocuments || canPolicies || canHelpdesk || canGrievance || canOffboarding || canApprovals || canManagerHub || canAnalytics;

  return (
    <ScrollView
      style={{backgroundColor: tokens.canvas}}
      contentContainerStyle={styles.content}
      refreshControl={<RefreshControl refreshing={loading} onRefresh={() => void load()} tintColor={tokens.textMuted} />}
    >
      {status && (status.access === 'READ_ONLY' || status.access === 'RESTRICTED_SELF_SERVICE') && (
        <Panel title="Subscription notice">
          <Text variant="bodySm" color="secondary">
            {status.reason ?? 'HRMS is currently in read-only mode. Employee records are preserved.'}
          </Text>
        </Panel>
      )}

      {error != null && (
        <Panel title="Could not load HRMS">
          <Text variant="bodySm" color="secondary">
            {error}
          </Text>
        </Panel>
      )}

      {loading && data == null ? (
        <View style={styles.skeletonPad}>
          <SkeletonList rows={4} />
        </View>
      ) : data != null ? (
        <>
          <HeroMetricCard
            label="Workforce summary"
            value={`${data.summary.totalHeadcount} employees`}
            subtitle={`${data.summary.activeCount} active · ${data.summary.probationCount} on probation · ${data.summary.departmentsCount} departments`}
            badge={
              data.subscription.seatLimit != null
                ? `${data.subscription.seatsUsed}/${data.subscription.seatLimit} seats`
                : `${data.subscription.seatsUsed} seats`
            }
            icon="users"
            tone="graphite"
            action={canDirectory ? {label: 'Directory', onPress: () => navigation.navigate('HrmsDirectory')} : undefined}
          />
        </>
      ) : null}

      {visibleHero.length > 0 && (
        <Panel title="Quick actions">
          <View style={styles.heroGrid}>
            {visibleHero.map(item => (
              <Pressable
                key={item.key}
                onPress={item.onPress}
                accessibilityRole="button"
                accessibilityLabel={`${item.label}, ${item.hint}`}
                style={({pressed}) => [
                  styles.heroTile,
                  {
                    backgroundColor: pressed
                      ? tokens.surfacePressed
                      : tokens.surface === tokens.surfaceSecondary
                        ? tokens.surfaceElevated
                        : tokens.surface,
                  },
                ]}
              >
                <View style={styles.heroRow}>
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
      )}

      {(canSelfService || canLeave || canShifts || canExpenses || canPayslips) && (
        <>
          <SectionHeader title="Daily & self-service" />
          {canSelfService && (
            <ListRow
              icon="user"
              title="My HR portal"
              subtitle="Profile, restricted corrections, payslips, tax & tasks"
              showChevron
              onPress={(): void => navigation.navigate('HrmsSelfService')}
            />
          )}
          {canLeave && (
            <ListRow
              icon="calendar"
              title="Leave & balances"
              subtitle="Balances, apply half/hourly/multi-day leave and history"
              showChevron
              onPress={(): void => navigation.navigate('HrmsLeave')}
            />
          )}
          {canShifts && (
            <ListRow
              icon="clock"
              title="Shift planner & requests"
              subtitle="Weekly roster, WFH, overtime claims and regularizations"
              showChevron
              onPress={(): void => navigation.navigate('HrmsShifts')}
            />
          )}
          {canPayslips && (
            <ListRow
              icon="shield"
              title="My payslips"
              subtitle="Masked salary statements, published breakdowns and history"
              showChevron
              onPress={(): void => navigation.navigate('HrmsPayslips')}
            />
          )}
          {canExpenses && (
            <ListRow
              icon="inbox"
              title="Expenses & loans"
              subtitle="Reimbursement claims, approval actions and active loan balances"
              showChevron
              onPress={(): void => navigation.navigate('HrmsExpenses')}
            />
          )}
        </>
      )}

      {(canDirectory || canOrg || canPerformance || canLearning || canAssets || canOnboarding) && (
        <>
          <SectionHeader title="People & growth" />
          {canDirectory && (
            <ListRow
              icon="users"
              title="People directory"
              subtitle="Search employees, statuses, departments and profiles"
              meta={data != null ? String(data.summary.totalHeadcount) : null}
              showChevron
              onPress={() => navigation.navigate('HrmsDirectory')}
            />
          )}
          {canOrg && (
            <ListRow
              icon="layers"
              title="Organization chart"
              subtitle="Reporting hierarchy, primary and secondary managers"
              meta={data != null ? `${data.summary.departmentsCount} depts` : null}
              showChevron
              onPress={() => navigation.navigate('HrmsOrgChart')}
            />
          )}
          {canPerformance && (
            <ListRow
              icon="star"
              title="Performance & OKRs"
              subtitle="Goals progress, review cycles and appraisal acknowledgments"
              showChevron
              onPress={(): void => navigation.navigate('HrmsPerformance')}
            />
          )}
          {(canLearning || canAssets) && (
            <ListRow
              icon="check-circle"
              title="Learning & company assets"
              subtitle="Assigned trainings, certifications and company hardware"
              showChevron
              onPress={(): void => navigation.navigate('HrmsLearningAssets')}
            />
          )}
          {canOnboarding && (
            <ListRow
              icon="list"
              title="Onboarding & probation"
              subtitle="Pre-joining checklists, induction tasks and probation status"
              showChevron
              onPress={(): void => navigation.navigate('HrmsOnboarding')}
            />
          )}
        </>
      )}

      {hasComplianceOrAdminTools && (
        <View style={styles.moreWrap}>
          <MoreOptionsToggle
            label="More HR tools & compliance"
            summary="Documents, policies, helpdesk & management"
            expanded={moreToolsOpen}
            onToggle={() => setMoreToolsOpen(v => !v)}
          >
            <View style={styles.moreStack}>
              {canApprovals && (
                <ListRow
                  icon="inbox"
                  title="Approval inbox"
                  subtitle="Review pending leave, shift swap, overtime and WFH requests"
                  showChevron
                  onPress={(): void => navigation.navigate('HrmsApprovals')}
                />
              )}
              {canManagerHub && (
                <ListRow
                  icon="users"
                  title="Manager hub"
                  subtitle="Team availability, direct reports, probations & transfers"
                  showChevron
                  onPress={(): void => navigation.navigate('HrmsManagerHub')}
                />
              )}
              {canAnalytics && (
                <ListRow
                  icon="sliders"
                  title="HR analytics"
                  subtitle="Headcount growth, retention, attendance and dataset reports"
                  showChevron
                  onPress={(): void => navigation.navigate('HrmsAnalytics')}
                />
              )}
              {canDocuments && (
                <ListRow
                  icon="list"
                  title="Employee documents"
                  subtitle="Contracts, certificates, expiry alerts and acknowledgments"
                  meta={data != null && data.summary.expiringDocumentsCount > 0 ? `${data.summary.expiringDocumentsCount} expiring` : null}
                  showChevron
                  onPress={(): void => navigation.navigate('HrmsDocuments')}
                />
              )}
              {canPolicies && (
                <ListRow
                  icon="shield"
                  title="Workforce policies"
                  subtitle="Versioned attendance, leave and conduct policies"
                  showChevron
                  onPress={(): void => navigation.navigate('HrmsPolicies')}
                />
              )}
              {(canHelpdesk || canGrievance || canOffboarding) && (
                <ListRow
                  icon="bell"
                  title="HR helpdesk & exit"
                  subtitle="Support tickets, encrypted grievances and offboarding status"
                  showChevron
                  onPress={(): void => navigation.navigate('HrmsHelpdesk')}
                />
              )}
              {data != null && data.departmentBreakdown.length > 0 && (
                <View style={styles.section}>
                  <SectionHeader title="Headcount by department" />
                  {data.departmentBreakdown.slice(0, 8).map(dept => (
                    <ListRow key={dept.id} title={dept.name} meta={String(dept.count)} />
                  ))}
                </View>
              )}
            </View>
          </MoreOptionsToggle>
        </View>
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
  skeletonPad: {padding: spacing.base},
  heroGrid: {flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm},
  heroTile: {
    width: '48%',
    minHeight: 68,
    borderRadius: radius.md,
    padding: spacing.md,
    justifyContent: 'space-between',
    gap: 4,
  },
  heroRow: {flexDirection: 'row', alignItems: 'center', gap: spacing.xs},
  moreWrap: {paddingHorizontal: spacing.base, paddingTop: spacing.md},
  moreStack: {gap: spacing.xs},
  section: {marginTop: spacing.sm},
});
