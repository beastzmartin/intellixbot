import type {NativeStackScreenProps} from '@react-navigation/native-stack';
import React, {useCallback, useEffect, useState} from 'react';
import {RefreshControl, ScrollView, StyleSheet, View} from 'react-native';

import {useCapability} from '../../../access/usePermission';
import {MetricCard, MetricGrid} from '../../../components/charts';
import {Panel} from '../../../components/Panel';
import {ListRow, SectionHeader} from '../../../design/components/ListRow';
import {ScreenState} from '../../../design/components/ScreenState';
import {Text} from '../../../design/components/Text';
import {spacing, useTheme} from '../../../design/theme';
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

  const [status, setStatus] = useState<HrmsSubscriptionState | null>(null);
  const [data, setData] = useState<HrmsDashboard | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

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
        kind="denied"
        message={status.reason ?? 'Subscribe to the HRMS module in Billing to access employee records.'}
      />
    );
  }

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

      {data != null && (
        <Panel title="Workforce summary">
          <MetricGrid>
            <MetricCard label="Headcount" value={String(data.summary.totalHeadcount)} />
            <MetricCard label="Active" value={String(data.summary.activeCount)} />
            <MetricCard label="Probation" value={String(data.summary.probationCount)} />
            <MetricCard
              label="HRMS seats"
              value={
                data.subscription.seatLimit != null
                  ? `${data.subscription.seatsUsed}/${data.subscription.seatLimit}`
                  : String(data.subscription.seatsUsed)
              }
            />
          </MetricGrid>
        </Panel>
      )}

      <SectionHeader title="HRMS sections" />
      {canDirectory && (
        <ListRow
          title="People directory"
          subtitle="Search employees, statuses, departments and profiles"
          meta={data != null ? String(data.summary.totalHeadcount) : null}
          showChevron
          onPress={() => navigation.navigate('HrmsDirectory')}
        />
      )}
      {canOrg && (
        <ListRow
          title="Organization chart"
          subtitle="Reporting hierarchy, primary and secondary managers"
          meta={data != null ? `${data.summary.departmentsCount} depts` : null}
          showChevron
          onPress={() => navigation.navigate('HrmsOrgChart')}
        />
      )}
      {canDocuments && (
        <ListRow
          title="Employee documents"
          subtitle="Contracts, certificates, expiry alerts and acknowledgments"
          meta={data != null && data.summary.expiringDocumentsCount > 0 ? `${data.summary.expiringDocumentsCount} expiring` : null}
          showChevron
          onPress={(): void => navigation.navigate('HrmsDocuments')}
        />
      )}
      {canLeave && (
        <ListRow
          title="Leave & balances"
          subtitle="Balances, apply half/hourly/multi-day leave and history"
          showChevron
          onPress={(): void => navigation.navigate('HrmsLeave')}
        />
      )}
      {canShifts && (
        <ListRow
          title="Shift planner & requests"
          subtitle="Weekly roster, WFH, overtime claims and regularizations"
          showChevron
          onPress={(): void => navigation.navigate('HrmsShifts')}
        />
      )}
      {canPolicies && (
        <ListRow
          title="Workforce policies"
          subtitle="Versioned attendance, leave and conduct policies"
          showChevron
          onPress={(): void => navigation.navigate('HrmsPolicies')}
        />
      )}
      {canApprovals && (
        <ListRow
          title="Approval inbox"
          subtitle="Review pending leave, shift swap, overtime and WFH requests"
          showChevron
          onPress={(): void => navigation.navigate('HrmsApprovals')}
        />
      )}
      {canPayslips && (
        <ListRow
          title="My payslips"
          subtitle="Masked salary statements, published breakdowns and history"
          showChevron
          onPress={(): void => navigation.navigate('HrmsPayslips')}
        />
      )}
      {canExpenses && (
        <ListRow
          title="Expenses & loans"
          subtitle="Reimbursement claims, approval actions and active loan balances"
          showChevron
          onPress={(): void => navigation.navigate('HrmsExpenses')}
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
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: {paddingBottom: spacing['2xl']},
  section: {marginTop: spacing.sm},
});
