import type {NativeStackScreenProps} from '@react-navigation/native-stack';
import React, {useCallback, useEffect, useState} from 'react';
import {RefreshControl, ScrollView, StyleSheet, View} from 'react-native';

import {useCapability} from '../../../access/usePermission';
import {Panel} from '../../../components/Panel';
import {ConfirmActionSheet} from '../../../design/components/ActionMenuSheet';
import {Button} from '../../../design/components/Button';
import {MoreOptionsToggle} from '../../../design/components/Disclosure';
import {ListRow, SectionHeader} from '../../../design/components/ListRow';
import {ScreenState} from '../../../design/components/ScreenState';
import {SkeletonList} from '../../../design/components/Skeleton';
import {StatusTag} from '../../../design/components/StatusTag';
import {Text} from '../../../design/components/Text';
import {Toast} from '../../../design/components/Toast';
import {sizes, spacing, useTheme} from '../../../design/theme';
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

function formatLabel(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/_/g, ' ')
    .replace(/\b\w/g, ch => ch.toUpperCase());
}

export function HrmsEmployeeProfileScreen({route}: Props): React.JSX.Element {
  const scope = useScope();
  const tokens = useTheme();
  const canDirectory = useCapability('hrms.directory') === 'allowed';
  const canDocuments = useCapability('hrms.documents') === 'allowed';
  const canConfidential = useCapability('hrms.confidential') === 'allowed';
  const sameScope = route.params.workspaceId === scope.workspaceId;
  const [employee, setEmployee] = useState<HrmsEmployeeItem | null>(null);
  const [attSummary, setAttSummary] = useState<HrmsEmployeeAttendanceSummary | null>(null);
  const [docs, setDocs] = useState<HrmsDocument[]>([]);
  const [revealed, setRevealed] = useState(false);
  const [loading, setLoading] = useState(true);
  const [denied, setDenied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  const [morePayrollOpen, setMorePayrollOpen] = useState(false);
  const [pendingAckDoc, setPendingAckDoc] = useState<HrmsDocument | null>(null);
  const [ackBusy, setAckBusy] = useState(false);
  const [ackError, setAckError] = useState<string | null>(null);
  const [confirmRevealOpen, setConfirmRevealOpen] = useState(false);

  useEffect(() => {
    if (toastMessage == null) {
      return;
    }
    const timer = setTimeout(() => setToastMessage(null), 3200);
    return () => clearTimeout(timer);
  }, [toastMessage]);

  const load = useCallback(
    async (reveal = false) => {
      if (!sameScope || !canDirectory) {
        setEmployee(null);
        setAttSummary(null);
        setDocs([]);
        setLoading(false);
        return;
      }
      setLoading(true);
      setDenied(false);
      setError(null);
      const [empRes, docRes, attRes] = await Promise.all([
        fetchHrmsEmployee(scope, route.params.employeeId, canConfidential && reveal),
        canDocuments
          ? fetchHrmsDocuments(scope, {employeeId: route.params.employeeId})
          : Promise.resolve(null),
        fetchHrmsEmployeeAttendanceSummary(scope, route.params.employeeId),
      ]);
      if (empRes?.ok) {
        setEmployee(empRes.data);
        setRevealed(canConfidential && reveal);
      } else if (empRes && !empRes.ok) {
        if (empRes.status === 403 || empRes.status === 404) {
          setEmployee(null);
          setAttSummary(null);
          setDocs([]);
          setDenied(empRes.status === 403);
        }
        setError(empRes.problem.detail ?? empRes.problem.title);
      }
      if (docRes?.ok) {
        setDocs(docRes.data);
      } else if (!canDocuments) {
        setDocs([]);
      }
      if (attRes?.ok) {
        setAttSummary(attRes.data);
      }
      setLoading(false);
    },
    [canConfidential, canDirectory, canDocuments, route.params.employeeId, sameScope, scope],
  );

  useEffect(() => {
    void load(false);
  }, [load]);

  const handleConfirmAck = async (): Promise<void> => {
    if (pendingAckDoc == null || ackBusy || !canDocuments) {
      return;
    }
    setAckBusy(true);
    setAckError(null);
    const res = await acknowledgeHrmsDocument(scope, pendingAckDoc.id);
    setAckBusy(false);
    if (res.result.ok) {
      setPendingAckDoc(null);
      setToastMessage('Document acknowledged.');
      await load(revealed);
    } else {
      setAckError(res.result.problem.detail ?? res.result.problem.title);
    }
  };

  if (!sameScope) {
    return <ScreenState kind="denied" message="This employee belongs to a different workspace." />;
  }
  if (!canDirectory || denied) {
    return <ScreenState kind="denied" message="You don’t have permission to view employee profiles in this workspace." />;
  }
  if (!loading && error != null && employee == null) {
    return <ScreenState kind="error" message={error} onRetry={() => void load(false)} />;
  }

  return (
    <View style={[styles.flex, {backgroundColor: tokens.canvas}]}>
      <ScrollView
        style={{backgroundColor: tokens.canvas}}
        contentContainerStyle={styles.content}
        refreshControl={
          <RefreshControl
            refreshing={loading && employee !== null}
            onRefresh={() => void load(revealed)}
            tintColor={tokens.textMuted}
          />
        }
      >
        {loading && employee == null ? (
          <SkeletonList rows={6} leading="circle" label="Loading employee profile" />
        ) : (
          employee != null && (
            <>
              <Panel title={employee.fullName}>
                <Text variant="bodySm" color="secondary">
                  {employee.employeeCode} · {employee.designation || 'No designation'} · {formatLabel(employee.status)}
                </Text>
                <StatusTag
                  label={employee.hasLoginAccount ? 'Linked workspace account' : 'HR directory record'}
                  semantic={employee.hasLoginAccount ? 'info' : 'neutral'}
                />
              </Panel>

              <SectionHeader title="Employment" />
              <ListRow title="Employment type" meta={formatLabel(employee.employmentType)} />
              <ListRow title="Department" meta={employee.department?.name ?? '—'} />
              <ListRow title="Branch" meta={employee.branch?.name ?? '—'} />
              <ListRow title="Legal entity" meta={employee.legalEntity?.name ?? '—'} />
              <ListRow title="Job grade" meta={employee.jobGrade ? `${employee.jobGrade.code} (${employee.jobGrade.name})` : '—'} />
              <ListRow title="Primary manager" meta={employee.primaryManagerEmployee?.fullName ?? '—'} />
              <ListRow title="Secondary manager" meta={employee.secondaryManagerEmployee?.fullName ?? '—'} />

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
                    meta={`Present ${attSummary.summary?.present ?? 0} · Late ${attSummary.summary?.late ?? 0} · Leave ${attSummary.summary?.onLeave ?? 0}`}
                  />
                  <ListRow
                    title="Hours worked (30d)"
                    meta={`${Math.round((attSummary.summary?.totalWorkMinutes ?? 0) / 60)}h / Exp ${Math.round((attSummary.summary?.totalExpectedMinutes ?? 0) / 60)}h`}
                  />

                  <View style={styles.moreWrap}>
                    <MoreOptionsToggle
                      label="More payroll & utilization details"
                      summary="Cycle projection, OT, comp-off & advisory ratios"
                      expanded={morePayrollOpen}
                      onToggle={(): void => setMorePayrollOpen(prev => !prev)}
                    >
                      <View style={styles.moreBody}>
                        <ListRow
                          title="Paid & unpaid breaks (30d)"
                          meta={`${attSummary.summary?.totalPaidBreakMinutes ?? 0}m paid · ${attSummary.summary?.totalUnpaidBreakMinutes ?? 0}m unpaid`}
                        />
                        {attSummary.currentPeriod != null && (
                          <ListRow
                            title={`Monthly closing (${attSummary.currentPeriod.periodKey})`}
                            meta={`${formatLabel(attSummary.currentPeriod.status)} (v${attSummary.currentPeriod.version})`}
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
                              title="Overtime breakdown"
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
                                : 'None'
                            }
                          />
                        )}
                      </View>
                    </MoreOptionsToggle>
                  </View>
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
                docs.map(doc => {
                  const needsAck = doc.requiresAcknowledgment && !doc.acknowledgedAt;
                  return (
                    <ListRow
                      key={doc.id}
                      title={doc.title}
                      subtitle={`${formatLabel(doc.category)} · v${doc.currentVersion}${doc.expiryDate ? ` · Expires ${doc.expiryDate.slice(0, 10)}` : ''}`}
                      trailing={
                        doc.acknowledgedAt ? (
                          <StatusTag label="Acknowledged" semantic="success" />
                        ) : needsAck ? (
                          <StatusTag label="Action required" semantic="warning" />
                        ) : undefined
                      }
                      showChevron={needsAck}
                      accessibilityLabel={
                        needsAck ? `${doc.title}, requires acknowledgment. Tap to review and confirm.` : doc.title
                      }
                      onPress={
                        needsAck
                          ? (): void => {
                              setAckError(null);
                              setPendingAckDoc(doc);
                            }
                          : undefined
                      }
                    />
                  );
                })
              )}

              {canConfidential && (
                <Panel title="Confidential & bank details">
                  {!revealed ? (
                    <View style={styles.confBox}>
                      <Text variant="bodySm" color="secondary">
                        Bank and confidential HR details are encrypted and masked. Revealing records an audit log entry.
                      </Text>
                      <Button
                        label="Reveal sensitive data"
                        variant="secondary"
                        icon="eye"
                        accessibilityLabel="Reveal encrypted bank and national ID details"
                        onPress={(): void => setConfirmRevealOpen(true)}
                      />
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
          )
        )}
      </ScrollView>

      <ConfirmActionSheet
        visible={pendingAckDoc !== null}
        title="Acknowledge employee document"
        summary={
          pendingAckDoc != null
            ? `Confirm that you have reviewed “${pendingAckDoc.title}” on behalf of ${employee?.fullName ?? 'this employee'}.`
            : null
        }
        details={
          pendingAckDoc != null
            ? [
                {label: 'Document', value: pendingAckDoc.title},
                {label: 'Category', value: formatLabel(pendingAckDoc.category)},
                {label: 'Version', value: `v${pendingAckDoc.currentVersion}`},
                ...(pendingAckDoc.expiryDate ? [{label: 'Expires', value: pendingAckDoc.expiryDate.slice(0, 10)}] : []),
              ]
            : undefined
        }
        confirmLabel="Confirm acknowledgment"
        busy={ackBusy}
        error={ackError}
        onClose={(): void => {
          setPendingAckDoc(null);
          setAckError(null);
        }}
        onConfirm={handleConfirmAck}
      />

      <ConfirmActionSheet
        visible={confirmRevealOpen}
        title="Reveal sensitive HR details"
        summary="This action decrypts bank account and government identifier fields and records an audit trail entry."
        confirmLabel="Reveal details"
        onClose={(): void => setConfirmRevealOpen(false)}
        onConfirm={async (): Promise<void> => {
          setConfirmRevealOpen(false);
          await load(true);
        }}
      />

      {toastMessage != null && <Toast message={toastMessage} />}
    </View>
  );
}

const styles = StyleSheet.create({
  confBox: {gap: spacing.sm},
  content: {
    paddingBottom: spacing['2xl'],
    width: '100%',
    maxWidth: sizes.maxContent,
    alignSelf: 'center',
  },
  flex: {flex: 1},
  moreBody: {gap: spacing.xs},
  moreWrap: {paddingHorizontal: spacing.md, paddingTop: spacing.xs},
  pad: {paddingHorizontal: spacing.md, paddingVertical: spacing.sm},
});
