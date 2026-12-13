import React, {useCallback, useEffect, useState} from 'react';
import {KeyboardAvoidingView, Platform, RefreshControl, ScrollView, StyleSheet, View} from 'react-native';

import {useCapability} from '../../../access/usePermission';
import {MetricCard, MetricGrid} from '../../../components/charts';
import {Panel} from '../../../components/Panel';
import {Button} from '../../../design/components/Button';
import {Chip} from '../../../design/components/Chip';
import {MoreOptionsToggle} from '../../../design/components/Disclosure';
import {ListRow, SectionHeader} from '../../../design/components/ListRow';
import {ScreenState} from '../../../design/components/ScreenState';
import {Segmented} from '../../../design/components/Segmented';
import {SkeletonList} from '../../../design/components/Skeleton';
import {Text} from '../../../design/components/Text';
import {TextField} from '../../../design/components/TextField';
import {sizes, spacing, useTheme} from '../../../design/theme';
import {useScope} from '../../workspaces';
import {
  fetchHrmsEmployeePortal,
  submitHrmsProfileCorrection,
  upsertHrmsTaxDeclaration,
  type HrmsEmployeePortal,
} from '../api';

const CORRECTION_FIELDS = [
  {key: 'bankAccountNumber', label: 'Bank account'},
  {key: 'emergencyContact', label: 'Emergency contact'},
  {key: 'taxId', label: 'Tax / ID'},
  {key: 'designation', label: 'Designation'},
  {key: 'OTHER', label: 'Other'},
] as const;

export function HrmsSelfServiceScreen(): React.JSX.Element {
  const scope = useScope();
  const tokens = useTheme();
  const canView = useCapability('hrms.selfService') === 'allowed';

  const [portal, setPortal] = useState<HrmsEmployeePortal | null>(null);
  const [revealSalary, setRevealSalary] = useState(false);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [payDetailsOpen, setPayDetailsOpen] = useState(false);

  // Restricted profile correction
  const [selectedField, setSelectedField] = useState<(typeof CORRECTION_FIELDS)[number]['key']>('bankAccountNumber');
  const [customFieldKey, setCustomFieldKey] = useState('');
  const [fieldValue, setFieldValue] = useState('');
  const [corrReason, setCorrReason] = useState('');

  // Tax declaration
  const [section80C, setSection80C] = useState('0');
  const [taxRegime, setTaxRegime] = useState<'NEW_REGIME' | 'OLD_REGIME'>('NEW_REGIME');

  const load = useCallback(async (): Promise<void> => {
    setLoading(true);
    setError(null);
    const res = await fetchHrmsEmployeePortal(scope, revealSalary);
    if (res?.ok) {
      setPortal(res.data);
    } else if (res && !res.ok) {
      setError(res.problem.detail ?? res.problem.title);
    }
    setLoading(false);
  }, [revealSalary, scope]);

  useEffect(() => {
    if (canView) {
      void load();
    } else {
      setLoading(false);
    }
  }, [canView, load]);

  const handleSubmitCorrection = async (): Promise<void> => {
    const resolvedField = selectedField === 'OTHER' ? customFieldKey.trim() : selectedField;
    if (resolvedField === '' || fieldValue.trim() === '' || corrReason.trim() === '' || submitting) {
      return;
    }
    setSubmitting(true);
    setError(null);
    setNotice(null);
    const res = await submitHrmsProfileCorrection(scope, {
      section: resolvedField.toLowerCase().includes('bank') ? 'BANK' : 'EMPLOYMENT',
      requestedChanges: {[resolvedField]: fieldValue.trim()},
      reason: corrReason.trim(),
    });
    setSubmitting(false);
    if (res.result.ok) {
      setFieldValue('');
      setCorrReason('');
      setNotice('Correction request routed to HR for approval.');
      await load();
    } else {
      setError(res.result.problem.detail ?? res.result.problem.title);
    }
  };

  const handleSubmitTax = async (): Promise<void> => {
    if (submitting) {
      return;
    }
    setSubmitting(true);
    setError(null);
    setNotice(null);
    const res = await upsertHrmsTaxDeclaration(scope, {
      fiscalYear: portal?.fiscalYear ?? '2026-27',
      taxRegime,
      declarationsJson: {section80C: Number(section80C) || 0},
      submitNow: true,
    });
    setSubmitting(false);
    if (res.result.ok) {
      setNotice('Tax declaration submitted for verification.');
      await load();
    } else {
      setError(res.result.problem.detail ?? res.result.problem.title);
    }
  };

  if (!canView) {
    return <ScreenState kind="denied" message="My HR Portal isn’t available for your role in this workspace." />;
  }

  const emp = portal?.linkedEmployee;
  const counts = portal?.actionCounts;

  return (
    <KeyboardAvoidingView
      style={styles.flex}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <ScrollView
        style={{backgroundColor: tokens.canvas}}
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        refreshControl={
          <RefreshControl
            refreshing={loading}
            onRefresh={(): void => {
              void load();
            }}
            tintColor={tokens.textMuted}
          />
        }
      >
        {error != null && (
          <Panel title="Self-service notice">
            <Text variant="bodySm" color="danger" accessibilityLiveRegion="polite">
              {error}
            </Text>
          </Panel>
        )}
        {notice != null && (
          <Panel title="Updated">
            <Text variant="bodySm" color="success" accessibilityLiveRegion="polite">
              {notice}
            </Text>
          </Panel>
        )}

        {loading && portal == null ? (
          <View style={styles.sectionGap}>
            <SkeletonList rows={4} />
          </View>
        ) : emp == null && !loading ? (
          <Panel title="Account not linked">
            <Text variant="bodySm" color="secondary">
              {portal?.message ?? 'Ask HR to link your workspace account to an employee record.'}
            </Text>
          </Panel>
        ) : emp != null ? (
          <>
            <Panel title={`${emp.fullName} (${emp.employeeCode})`}>
              <Text variant="bodySm" color="secondary">
                {[emp.designation ?? 'Employee', emp.department?.name, emp.branch?.name].filter(Boolean).join(' · ')}
              </Text>
              {counts != null && (
                <View style={styles.sectionGap}>
                  <MetricGrid>
                    <MetricCard label="Policies" value={String(counts.pendingPolicies)} />
                    <MetricCard label="Docs to ack" value={String(counts.pendingDocuments)} />
                    <MetricCard label="Reviews" value={String(counts.pendingSelfReviews)} />
                    <MetricCard label="Trainings" value={String(counts.pendingTrainings)} />
                  </MetricGrid>
                </View>
              )}
            </Panel>

            {(() : React.JSX.Element | null => {
              const pExt = portal as {
                attendanceSummary?: {
                  present?: number;
                  onDuty?: number;
                  totalWorkMinutes?: number;
                  approvedOvertimeMinutes?: number;
                  currentPeriodKey?: string;
                  lopDayBasis?: string;
                  payableDays?: number;
                  lopDays?: number;
                  lateDeductionDays?: number;
                  periodClosingStatus?: string;
                  allowances?: {totalAmount?: number};
                  overtimeBreakdown?: {
                    weekdayMinutes?: number;
                    weekendMinutes?: number;
                    holidayMinutes?: number;
                    nightMinutes?: number;
                  };
                };
                compOffSummary?: {activeDays?: number; nextExpiryDate?: string | null; nextExpiringDays?: number};
                leaveAttendanceConflicts?: Array<{dateKey?: string; code?: string}>;
                retroAdjustments?: Array<{id: string; status: string}>;
              } | null;
              const att = pExt?.attendanceSummary;
              if (!att) {
                return null;
              }
              const compOff = pExt?.compOffSummary;
              const conflictsCount = pExt?.leaveAttendanceConflicts?.length ?? 0;
              const retroCount = pExt?.retroAdjustments?.length ?? 0;
              return (
                <Panel title={`Attendance & cycle (${att.currentPeriodKey ?? 'Current'})`}>
                  <MetricGrid>
                    <MetricCard label="Payable / LOP" value={`${att.payableDays ?? 0} / ${att.lopDays ?? 0}d`} />
                    <MetricCard label="Worked hrs" value={`${((att.totalWorkMinutes ?? 0) / 60).toFixed(1)}h`} />
                    <MetricCard label="Approved OT" value={`${((att.approvedOvertimeMinutes ?? 0) / 60).toFixed(1)}h`} />
                    <MetricCard label="Comp-Off" value={`${compOff?.activeDays ?? 0}d`} />
                  </MetricGrid>
                  <View style={styles.sectionGap}>
                    <MoreOptionsToggle
                      label="Detailed pay hours & overtime"
                      summary={`${String(att.lopDayBasis ?? 'Calendar days').replace(/_/g, ' ')} · Late ded. ${att.lateDeductionDays ?? 0}d`}
                      expanded={payDetailsOpen}
                      onToggle={() => setPayDetailsOpen(v => !v)}
                    >
                      <View style={styles.rowGap}>
                        <Text variant="numericTabular" color="secondary">
                          Basis {String(att.lopDayBasis ?? 'CALENDAR_DAYS').replace(/_/g, ' ')} · Late deduction {att.lateDeductionDays ?? 0}d · Allowances {Number(att.allowances?.totalAmount ?? 0).toLocaleString()}
                        </Text>
                        <Text variant="numericTabular" color="muted">
                          Weekday {((att.overtimeBreakdown?.weekdayMinutes ?? 0) / 60).toFixed(1)}h · Weekend {((att.overtimeBreakdown?.weekendMinutes ?? 0) / 60).toFixed(1)}h · Holiday {((att.overtimeBreakdown?.holidayMinutes ?? 0) / 60).toFixed(1)}h · Night {((att.overtimeBreakdown?.nightMinutes ?? 0) / 60).toFixed(1)}h
                        </Text>
                        {(compOff?.nextExpiryDate != null || conflictsCount > 0 || retroCount > 0) && (
                          <Text variant="caption" color="muted">
                            {[
                              compOff?.nextExpiryDate ? `Comp-Off expires ${compOff.nextExpiryDate}` : null,
                              conflictsCount > 0 ? `${conflictsCount} conflict notice(s)` : null,
                              retroCount > 0 ? `${retroCount} retro adjustment(s)` : null,
                            ]
                              .filter(Boolean)
                              .join(' · ')}
                          </Text>
                        )}
                      </View>
                    </MoreOptionsToggle>
                  </View>
                </Panel>
              );
            })()}

            {portal?.compensationSummary != null && (
              <Panel title="Compensation & payslips">
                <MetricGrid>
                  <MetricCard label="Annual CTC" value={portal.compensationSummary.annualCtc} />
                  <MetricCard label="Monthly net" value={portal.compensationSummary.monthlyNetEstimate} />
                </MetricGrid>
                <View style={styles.sectionGap}>
                  <Button
                    label={revealSalary ? 'Mask salary amounts' : 'Reveal salary amounts'}
                    icon={revealSalary ? 'eye-off' : 'eye'}
                    variant="secondary"
                    accessibilityLabel={revealSalary ? 'Hide salary figures' : 'Reveal salary figures'}
                    onPress={(): void => setRevealSalary(v => !v)}
                  />
                </View>
              </Panel>
            )}

            {portal != null && portal.payslips.length > 0 && (
              <>
                <SectionHeader title="Published payslips" />
                {portal.payslips.slice(0, 6).map(ps => (
                  <ListRow
                    key={ps.id}
                    title={ps.periodKey}
                    subtitle={ps.payslipNumber}
                    meta={revealSalary ? `${ps.currency} ${String(ps.netPay)}` : `${ps.currency} ••••••`}
                  />
                ))}
              </>
            )}

            <SectionHeader title="Fiscal tax declaration" />
            <Panel title={`FY ${portal?.fiscalYear ?? '2026-27'}`}>
              <View style={styles.rowGap}>
                <Segmented
                  style={styles.segZero}
                  options={[
                    {value: 'NEW_REGIME', label: 'New regime'},
                    {value: 'OLD_REGIME', label: 'Old regime'},
                  ]}
                  value={taxRegime}
                  onChange={v => setTaxRegime(v as 'NEW_REGIME' | 'OLD_REGIME')}
                />
                <TextField
                  label="Section 80C declared amount"
                  value={section80C}
                  onChangeText={setSection80C}
                  keyboardType="numeric"
                  placeholder="Section 80C declared amount"
                  accessibilityLabel="Section 80C declared amount"
                />
                <Button
                  label={submitting ? 'Submitting…' : 'Submit tax declaration'}
                  loading={submitting}
                  disabled={submitting}
                  accessibilityLabel="Submit tax declaration"
                  onPress={(): void => {
                    void handleSubmitTax();
                  }}
                />
              </View>
            </Panel>

            <SectionHeader title="Request profile correction" />
            <Panel title="Encrypted HR review">
              <View style={styles.rowGap}>
                <Text variant="labelSm" color="secondary">
                  What needs correcting?
                </Text>
                <View style={styles.chipWrap} accessibilityRole="radiogroup" accessibilityLabel="Profile correction field">
                  {CORRECTION_FIELDS.map(f => (
                    <Chip
                      key={f.key}
                      label={f.label}
                      role="radio"
                      selected={selectedField === f.key}
                      onPress={() => setSelectedField(f.key)}
                    />
                  ))}
                </View>
                {selectedField === 'OTHER' && (
                  <TextField
                    label="Specify field"
                    value={customFieldKey}
                    onChangeText={setCustomFieldKey}
                    placeholder="Enter field name"
                  />
                )}
                <TextField
                  label="Requested new value"
                  value={fieldValue}
                  onChangeText={setFieldValue}
                  placeholder="Enter updated details"
                />
                <TextField
                  label="Reason for correction"
                  value={corrReason}
                  onChangeText={setCorrReason}
                  placeholder="Why should HR update this?"
                />
                <Button
                  label={submitting ? 'Submitting…' : 'Submit correction request'}
                  loading={submitting}
                  disabled={submitting}
                  accessibilityLabel="Submit profile correction request"
                  onPress={(): void => {
                    void handleSubmitCorrection();
                  }}
                />
              </View>
            </Panel>

            {portal != null && portal.correctionRequests.length > 0 && (
              <>
                <SectionHeader title="Correction history" />
                {portal.correctionRequests.slice(0, 6).map(c => (
                  <ListRow key={c.id} title={`${c.requestNumber} · ${c.section}`} subtitle={c.reason} meta={c.status} />
                ))}
              </>
            )}
          </>
        ) : null}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  flex: {flex: 1},
  content: {
    paddingBottom: spacing['2xl'],
    width: '100%',
    maxWidth: sizes.maxContent,
    alignSelf: 'center',
  },
  sectionGap: {marginTop: spacing.md},
  rowGap: {gap: spacing.sm},
  segZero: {marginHorizontal: 0, marginVertical: 0},
  chipWrap: {flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs},
});
