import type {NativeStackScreenProps} from '@react-navigation/native-stack';
import React, {useCallback, useEffect, useState} from 'react';
import {RefreshControl, ScrollView, StyleSheet, View} from 'react-native';

import {useCapability} from '../../../access/usePermission';
import {Panel} from '../../../components/Panel';
import {Button} from '../../../design/components/Button';
import {ListRow, SectionHeader} from '../../../design/components/ListRow';
import {ScreenState} from '../../../design/components/ScreenState';
import {Text} from '../../../design/components/Text';
import {spacing, useTheme} from '../../../design/theme';
import type {WorkspaceStackParamList} from '../../../navigation/types';
import {useScope} from '../../workspaces';
import {
  acknowledgeHrmsDocument,
  fetchHrmsDocuments,
  fetchHrmsEmployee,
  fetchHrmsEmployeeAttendanceSummary,
  type HrmsDocument,
  type HrmsEmployeeAttendanceSummary,
  type HrmsEmployeeItem,
} from '../api';

type Props = NativeStackScreenProps<WorkspaceStackParamList, 'HrmsEmployeeProfile'>;

export function HrmsEmployeeProfileScreen({route}: Props): React.JSX.Element {
  const scope = useScope();
  const tokens = useTheme();
  const canConfidential = useCapability('hrms.confidential') === 'allowed';
  const [employee, setEmployee] = useState<HrmsEmployeeItem | null>(null);
  const [attSummary, setAttSummary] = useState<HrmsEmployeeAttendanceSummary | null>(null);
  const [docs, setDocs] = useState<HrmsDocument[]>([]);
  const [revealed, setRevealed] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(
    async (reveal = false) => {
      if (route.params.workspaceId !== scope.workspaceId) {
        return;
      }
      setLoading(true);
      setError(null);
      const [empRes, docRes, attRes] = await Promise.all([
        fetchHrmsEmployee(scope, route.params.employeeId, reveal),
        fetchHrmsDocuments(scope, {employeeId: route.params.employeeId}),
        fetchHrmsEmployeeAttendanceSummary(scope, route.params.employeeId),
      ]);
      if (empRes?.ok) {
        setEmployee(empRes.data);
        setRevealed(reveal);
      } else if (empRes && !empRes.ok) {
        setError(empRes.problem.detail ?? empRes.problem.title);
      }
      if (docRes?.ok) {
        setDocs(docRes.data);
      }
      if (attRes?.ok) {
        setAttSummary(attRes.data);
      }
      setLoading(false);
    },
    [route.params.employeeId, route.params.workspaceId, scope],
  );

  useEffect(() => {
    void load(false);
  }, [load]);

  if (route.params.workspaceId !== scope.workspaceId) {
    return <ScreenState kind="denied" message="This employee belongs to a different workspace." />;
  }
  if (!loading && error != null && employee == null) {
    return <ScreenState kind="error" message={error} onRetry={() => void load(false)} />;
  }

  return (
    <ScrollView
      style={{backgroundColor: tokens.canvas}}
      contentContainerStyle={styles.content}
      refreshControl={<RefreshControl refreshing={loading} onRefresh={() => void load(revealed)} tintColor={tokens.textMuted} />}
    >
      {employee != null && (
        <>
          <Panel title={employee.fullName}>
            <Text variant="bodySm" color="secondary">
              {employee.employeeCode} · {employee.designation || 'No designation'} · {employee.status}
            </Text>
          </Panel>

          <SectionHeader title="Employment" />
          <ListRow title="Employment type" meta={employee.employmentType} />
          <ListRow title="Department" meta={employee.department?.name ?? '—'} />
          <ListRow title="Branch" meta={employee.branch?.name ?? '—'} />
          <ListRow title="Legal entity" meta={employee.legalEntity?.name ?? '—'} />
          <ListRow title="Job grade" meta={employee.jobGrade ? `${employee.jobGrade.code} (${employee.jobGrade.name})` : '—'} />
          <ListRow title="Primary manager" meta={employee.primaryManagerEmployee?.fullName ?? '—'} />
          <ListRow title="Secondary manager" meta={employee.secondaryManagerEmployee?.fullName ?? '—'} />
          <ListRow title="Login account" meta={employee.hasLoginAccount ? 'Linked' : 'Record only'} />

          {attSummary != null && (
            <>
              <SectionHeader title="Attendance & shift (30 days)" />
              <ListRow
                title="Assigned shift"
                meta={
                  attSummary.activeShift
                    ? `${attSummary.activeShift.name} (${attSummary.activeShift.startTime}–${attSummary.activeShift.endTime})`
                    : 'Workspace standard'
                }
              />
              <ListRow
                title="Attendance summary"
                meta={`Present ${attSummary.summary?.present ?? 0} · Late ${attSummary.summary?.late ?? 0} · On-Duty ${attSummary.summary?.onDuty ?? 0} · Leave ${attSummary.summary?.onLeave ?? 0}`}
              />
              <ListRow
                title="Hours & breaks (30d)"
                meta={`Worked ${Math.round((attSummary.summary?.totalWorkMinutes ?? 0) / 60)}h / Exp ${Math.round((attSummary.summary?.totalExpectedMinutes ?? 0) / 60)}h · Breaks ${attSummary.summary?.totalPaidBreakMinutes ?? 0}m paid / ${attSummary.summary?.totalUnpaidBreakMinutes ?? 0}m unpaid`}
              />
              {attSummary.currentPeriod != null && (
                <ListRow
                  title={`Monthly closing (${attSummary.currentPeriod.periodKey})`}
                  meta={`${attSummary.currentPeriod.status} (v${attSummary.currentPeriod.version})`}
                />
              )}
              {attSummary.currentPeriodProjection != null && (
                <>
                  <ListRow
                    title={`Cycle projection (${attSummary.currentPeriodProjection.lopDayBasis.replace(/_/g, ' ')})`}
                    subtitle={`Late ded. ${attSummary.currentPeriodProjection.lateDeductionDays ?? 0}d · Allow. ${Number(attSummary.currentPeriodProjection.allowances?.totalAmount ?? 0).toLocaleString()}`}
                    meta={`${attSummary.currentPeriodProjection.payableDays}d pay / ${attSummary.currentPeriodProjection.lopDays}d LOP`}
                  />
                  <ListRow
                    title="Overtime categories"
                    meta={`WD ${((attSummary.currentPeriodProjection.overtimeBreakdown?.weekdayMinutes ?? 0) / 60).toFixed(1)} · WK ${((attSummary.currentPeriodProjection.overtimeBreakdown?.weekendMinutes ?? 0) / 60).toFixed(1)} · HL ${((attSummary.currentPeriodProjection.overtimeBreakdown?.holidayMinutes ?? 0) / 60).toFixed(1)} · NG ${((attSummary.currentPeriodProjection.overtimeBreakdown?.nightMinutes ?? 0) / 60).toFixed(1)}h`}
                  />
                </>
              )}
              {attSummary.compOffSummary != null && (
                <ListRow
                  title="Comp-Off FIFO balance"
                  subtitle={
                    attSummary.compOffSummary.nextExpiryDate != null
                      ? `Next expiry ${attSummary.compOffSummary.nextExpiryDate} (${attSummary.compOffSummary.nextExpiringDays}d)`
                      : 'No upcoming expirations'
                  }
                  meta={`${attSummary.compOffSummary.activeDays}d active`}
                />
              )}
              {attSummary.taskUtilizationSummary != null && (
                <ListRow
                  title="Advisory task utilization"
                  subtitle={
                    attSummary.taskUtilizationSummary.taskTimeEnabled
                      ? `${(attSummary.taskUtilizationSummary.loggedTaskMinutes / 60).toFixed(1)}h logged vs ${(attSummary.taskUtilizationSummary.attendanceWorkMinutes / 60).toFixed(1)}h attended · No payroll impact`
                      : 'Tasks module not subscribed · No payroll impact'
                  }
                  meta={
                    attSummary.taskUtilizationSummary.taskTimeEnabled
                      ? `${attSummary.taskUtilizationSummary.utilizationPct}%`
                      : 'NONE'
                  }
                />
              )}
            </>
          )}

          <SectionHeader title={`Documents (${docs.length})`} />
          {docs.length === 0 ? (
            <View style={styles.pad}>
              <Text variant="bodySm" color="muted">
                No documents on file.
              </Text>
            </View>
          ) : (
            docs.map(doc => (
              <ListRow
                key={doc.id}
                title={doc.title}
                subtitle={`${doc.category} · v${doc.currentVersion}${doc.expiryDate ? ` · Expires ${doc.expiryDate.slice(0, 10)}` : ''}`}
                meta={doc.acknowledgedAt ? 'Ack' : doc.requiresAcknowledgment ? 'Pending' : undefined}
                onPress={
                  doc.requiresAcknowledgment && !doc.acknowledgedAt
                    ? (): void => {
                        void acknowledgeHrmsDocument(scope, doc.id).then(() => load(revealed));
                      }
                    : undefined
                }
              />
            ))
          )}

          {canConfidential && (
            <Panel title="Confidential & bank details">
              {!revealed ? (
                <View style={styles.confBox}>
                  <Text variant="bodySm" color="secondary">
                    Bank and confidential HR details are encrypted and masked. Revealing records an audit log entry.
                  </Text>
                  <Button label="Reveal sensitive data" onPress={() => void load(true)} />
                </View>
              ) : (
                <View style={styles.confBox}>
                  <Text variant="bodySm" color="primary">
                    Bank: {String(employee.bankDetails?.bankName || '—')} ({String(employee.bankDetails?.accountNumber || '—')})
                  </Text>
                  <Text variant="bodySm" color="secondary">
                    National ID: {String(employee.confidentialInfo?.nationalId || '—')}
                  </Text>
                </View>
              )}
            </Panel>
          )}
        </>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: {paddingBottom: spacing['2xl']},
  pad: {paddingHorizontal: spacing.md, paddingVertical: spacing.sm},
  confBox: {gap: spacing.sm},
});
