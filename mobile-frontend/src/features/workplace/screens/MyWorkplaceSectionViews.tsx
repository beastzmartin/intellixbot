import React, {useState} from 'react';
import {StyleSheet, View} from 'react-native';

import type {ScopedWriteResult} from '../../../api/scoped';
import {MetricCard, MetricGrid} from '../../../components/charts';
import {Panel} from '../../../components/Panel';
import {Button} from '../../../design/components/Button';
import {Chip} from '../../../design/components/Chip';
import {ListRow} from '../../../design/components/ListRow';
import {ScreenState} from '../../../design/components/ScreenState';
import {StatusTag, type StatusSemantic} from '../../../design/components/StatusTag';
import {Text} from '../../../design/components/Text';
import {TextField} from '../../../design/components/TextField';
import {spacing} from '../../../design/theme';
import type {ConfirmedScope} from '../../workspaces/types';
import {
  patchMyWorkplaceProfile,
  postMyWorkplaceAcknowledge,
  postMyWorkplaceAttendanceCorrection,
  postMyWorkplaceExpenseClaim,
  postMyWorkplaceGrievance,
  postMyWorkplaceHelpdeskReply,
  postMyWorkplaceHelpdeskTicket,
  postMyWorkplaceLeaveApply,
  postMyWorkplaceLeaveCancel,
  postMyWorkplaceOnboardingTaskComplete,
  postMyWorkplaceProfileCorrection,
  postMyWorkplaceTaxDeclaration,
  postMyWorkplaceTrainingProgress,
  postMyWorkplaceWorkforceRequest,
  postMyWorkplaceWorkforceWithdraw,
  type MyWorkplaceFeatureKey,
  type MyWorkplaceOverview,
} from '../api';

type FlexObj = Record<string, unknown>;

function rec(val: unknown): FlexObj | undefined {
  return val != null && typeof val === 'object' && !Array.isArray(val) ? (val as FlexObj) : undefined;
}

function metricVal(val: unknown): string | number | null {
  if (typeof val === 'number' || typeof val === 'string') {
    return val;
  }
  return null;
}

function statusSemantic(raw: unknown): StatusSemantic {
  const s = typeof raw === 'string' ? raw.toUpperCase() : '';
  if (['APPROVED', 'COMPLETED', 'ACKNOWLEDGED', 'ACTIVE', 'PUBLISHED', 'PAID', 'RESOLVED', 'CLOSED', 'PRESENT'].includes(s)) {
    return 'success';
  }
  if (['REJECTED', 'DECLINED', 'CANCELLED', 'WITHDRAWN', 'ABSENT', 'OVERDUE', 'CRITICAL', 'URGENT'].includes(s)) {
    return 'danger';
  }
  if (['PENDING', 'SUBMITTED', 'IN_PROGRESS', 'OPEN', 'PROCESSING', 'LATE', 'HALF_DAY', 'HIGH'].includes(s)) {
    return 'warning';
  }
  return 'neutral';
}

function asArray(val: unknown): FlexObj[] {
  return Array.isArray(val) ? (val as FlexObj[]) : [];
}

function fmtDate(raw: unknown): string {
  if (typeof raw !== 'string' || raw.trim() === '') {
    return '—';
  }
  return raw.slice(0, 10);
}

interface Props {
  section: MyWorkplaceFeatureKey;
  scope: ConfirmedScope;
  overview: MyWorkplaceOverview | null;
  data: Record<string, unknown> | Array<Record<string, unknown>> | null;
  extraTax: Record<string, unknown> | Array<Record<string, unknown>> | null;
  onRefresh: () => Promise<void>;
  onBanner: (kind: 'ok' | 'err', msg: string) => void;
}

export function MyWorkplaceSectionViews({
  section,
  scope,
  overview,
  data,
  extraTax,
  onRefresh,
  onBanner,
}: Props): React.JSX.Element {
  const obj: FlexObj = Array.isArray(data) ? {items: data} : ((data ?? {}) as FlexObj);
  const perms = overview?.permissions ?? {};

  const [busy, setBusy] = useState(false);

  // Profile state
  const [phoneInput, setPhoneInput] = useState('');
  const [locInput, setLocInput] = useState('');
  const [corrField, setCorrField] = useState<'PERSONAL' | 'EMPLOYMENT' | 'BANK' | 'TAX'>('PERSONAL');
  const [corrKey, setCorrKey] = useState('phoneNumber');
  const [corrVal, setCorrVal] = useState('');
  const [corrReason, setCorrReason] = useState('');

  // Attendance correction state
  const [attDate, setAttDate] = useState(new Date().toISOString().slice(0, 10));
  const [attReason, setAttReason] = useState('');

  // Leave apply state
  const [leaveTypeId, setLeaveTypeId] = useState('');
  const [leaveStart, setLeaveStart] = useState(new Date().toISOString().slice(0, 10));
  const [leaveEnd, setLeaveEnd] = useState(new Date().toISOString().slice(0, 10));
  const [leaveMode, setLeaveMode] = useState<'FULL_DAY' | 'HALF_DAY'>('FULL_DAY');
  const [leaveReason, setLeaveReason] = useState('');

  // Tax declaration state
  const [fiscalYear, setFiscalYear] = useState('2026-27');
  const [taxRegime, setTaxRegime] = useState<'NEW_REGIME' | 'OLD_REGIME'>('NEW_REGIME');
  const [taxAmount, setTaxAmount] = useState('');

  // Expense claim state
  const [expCategoryId, setExpCategoryId] = useState('');
  const [expTitle, setExpTitle] = useState('');
  const [expAmount, setExpAmount] = useState('');
  const [expDate, setExpDate] = useState(new Date().toISOString().slice(0, 10));
  const [expMerchant, setExpMerchant] = useState('');

  // Helpdesk state
  const [ticketCat, setTicketCat] = useState('HR_QUERY');
  const [ticketSubj, setTicketSubj] = useState('');
  const [ticketDesc, setTicketDesc] = useState('');
  const [replyText, setReplyText] = useState('');
  const [replyTicketId, setReplyTicketId] = useState<string | null>(null);

  // Grievance state
  const [grievCat, setGrievCat] = useState('WORKPLACE');
  const [grievSev, setGrievSev] = useState<'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL'>('MEDIUM');
  const [grievDesc, setGrievDesc] = useState('');
  const [grievAnon, setGrievAnon] = useState(true);

  // Unified workforce request state
  const [wfType, setWfType] = useState<'WORK_FROM_HOME' | 'ON_DUTY' | 'OVERTIME' | 'SHIFT_CHANGE'>('WORK_FROM_HOME');
  const [wfDate, setWfDate] = useState(new Date().toISOString().slice(0, 10));
  const [wfReason, setWfReason] = useState('');
  const [reqFilter, setReqFilter] = useState('ALL');

  const runAction = async (
    fn: () => Promise<ScopedWriteResult<Record<string, unknown>>>,
    okMsg: string,
    reset?: () => void,
  ): Promise<void> => {
    if (busy) {
      return;
    }
    setBusy(true);
    const out = await fn();
    setBusy(false);
    if (!out.stillCurrent) {
      return;
    }
    if (out.result.ok) {
      reset?.();
      onBanner('ok', okMsg);
      await onRefresh();
    } else {
      onBanner('err', out.result.problem?.detail ?? out.result.problem?.title ?? 'Action failed.');
    }
  };

  if (section === 'profile') {
    const profile = (obj.profile ?? obj.employee ?? obj) as FlexObj;
    const corrections = asArray(obj.correctionRequests ?? obj.corrections);
    const canSelfEdit = perms.canEditOwnProfile === true && obj.allowSelfEdit !== false;
    return (
      <View style={styles.stack}>
        <Panel title="My employment profile" quiet>
          <ListRow title="Full name" meta={String(profile.fullName ?? '—')} />
          <ListRow title="Employee code" meta={String(profile.employeeCode ?? '—')} />
          <ListRow title="Designation" meta={String(profile.designation ?? rec(profile.designationRef)?.name ?? '—')} />
          <ListRow title="Department" meta={String(rec(profile.department)?.name ?? '—')} />
          <ListRow title="Branch / location" meta={String(rec(profile.branch)?.name ?? profile.workLocation ?? '—')} />
          <ListRow title="Reporting manager" meta={String(rec(profile.primaryManagerEmployee)?.fullName ?? '—')} />
          <ListRow title="Work email" meta={String(profile.workEmail ?? '—')} />
        </Panel>

        {canSelfEdit && (
          <Panel title="Update contact & work location" quiet>
            <TextField label="Phone number" value={phoneInput} onChangeText={setPhoneInput} placeholder={String(profile.phoneNumber ?? 'Enter phone number')} />
            <TextField label="Work location" value={locInput} onChangeText={setLocInput} placeholder={String(profile.workLocation ?? 'e.g. Hybrid — HQ')} />
            <Button
              label="Save personal details"
              loading={busy}
              onPress={() => {
                const payload: Record<string, unknown> = {};
                if (phoneInput.trim() !== '') {
                  payload.phoneNumber = phoneInput.trim();
                }
                if (locInput.trim() !== '') {
                  payload.workLocation = locInput.trim();
                }
                if (Object.keys(payload).length === 0) {
                  return;
                }
                void runAction(
                  () => patchMyWorkplaceProfile(scope, payload),
                  'Personal contact details updated.',
                  () => {
                    setPhoneInput('');
                    setLocInput('');
                  },
                );
              }}
            />
          </Panel>
        )}

        <Panel title="Request profile correction" quiet>
          <View style={styles.chipRow}>
            {(['PERSONAL', 'EMPLOYMENT', 'BANK', 'TAX'] as const).map(s => (
              <Chip key={s} label={s} selected={corrField === s} onPress={() => setCorrField(s)} />
            ))}
          </View>
          <TextField label="Field name" value={corrKey} onChangeText={setCorrKey} placeholder="phoneNumber / bankAccount / address" />
          <TextField label="Requested value" value={corrVal} onChangeText={setCorrVal} placeholder="Updated value" />
          <TextField label="Reason" value={corrReason} onChangeText={setCorrReason} multiline placeholder="Explain change for HR verification" />
          <Button
            label="Submit correction request"
            variant="secondary"
            loading={busy}
            disabled={corrVal.trim() === '' || corrReason.trim() === ''}
            onPress={() =>
              void runAction(
                () =>
                  postMyWorkplaceProfileCorrection(scope, {
                    section: corrField,
                    requestedChanges: {[corrKey.trim() || 'value']: corrVal.trim()},
                    reason: corrReason.trim(),
                  }),
                'Profile correction routed to HR for approval.',
                () => {
                  setCorrVal('');
                  setCorrReason('');
                },
              )
            }
          />
        </Panel>

        {corrections.length > 0 && (
          <Panel title="Recent profile corrections" quiet>
            {corrections.map((c, idx) => (
              <ListRow
                key={String(c.id ?? idx)}
                title={String(c.section ?? 'Correction')}
                subtitle={String(c.reason ?? '')}
                trailing={<StatusTag label={String(c.status ?? 'PENDING')} semantic={statusSemantic(c.status)} />}
              />
            ))}
          </Panel>
        )}
      </View>
    );
  }

  if (section === 'attendance') {
    const logs = asArray(obj.recentLogs ?? obj.logs ?? obj.attendanceLogs ?? obj.items);
    const corrections = asArray(obj.corrections ?? obj.regularizations);
    const summary = (obj.summary ?? {}) as FlexObj;
    return (
      <View style={styles.stack}>
        <MetricGrid>
          <MetricCard label="Present" value={metricVal(summary.presentDays ?? logs.length)} tone="default" />
          <MetricCard label="Late / Half" value={metricVal(summary.lateDays ?? 0)} tone="warning" />
          <MetricCard label="Hours" value={metricVal(summary.totalHours ?? '—')} tone="success" />
        </MetricGrid>
        {perms.canSubmitCorrection !== false && (
          <Panel title="Submit attendance regularization" quiet>
            <TextField label="Target date (YYYY-MM-DD)" value={attDate} onChangeText={setAttDate} />
            <TextField label="Reason" value={attReason} onChangeText={setAttReason} multiline placeholder="Missed punch, remote visit, shift mismatch…" />
            <Button
              label="Submit regularization"
              loading={busy}
              disabled={attDate.trim() === '' || attReason.trim() === ''}
              onPress={() =>
                void runAction(
                  () => postMyWorkplaceAttendanceCorrection(scope, {targetDate: attDate.trim(), reason: attReason.trim()}),
                  'Attendance correction submitted.',
                  () => setAttReason(''),
                )
              }
            />
          </Panel>
        )}
        <Panel title="Recent attendance logs" quiet>
          {logs.length === 0 ? (
            <Text variant="bodySm" color="secondary">
              No personal attendance records returned for this period.
            </Text>
          ) : (
            logs.slice(0, 15).map((row, idx) => (
              <ListRow
                key={String(row.id ?? idx)}
                title={fmtDate(row.date ?? row.attendanceDate ?? row.workDate)}
                subtitle={`${String(row.workMode ?? 'OFFICE')} · In ${String(row.checkInTime ?? row.firstIn ?? '—')} · Out ${String(row.checkOutTime ?? row.lastOut ?? '—')}`}
                trailing={<StatusTag label={String(row.status ?? 'RECORDED')} semantic={statusSemantic(row.status)} />}
              />
            ))
          )}
        </Panel>
        {corrections.length > 0 && (
          <Panel title="Correction requests" quiet>
            {corrections.map((c, idx) => (
              <ListRow
                key={String(c.id ?? idx)}
                title={fmtDate(c.targetDate)}
                subtitle={String(c.reason ?? '')}
                trailing={<StatusTag label={String(c.status ?? 'PENDING')} semantic={statusSemantic(c.status)} />}
              />
            ))}
          </Panel>
        )}
      </View>
    );
  }

  if (section === 'shifts') {
    const assignments = asArray(obj.assignments ?? obj.shifts ?? obj.schedule ?? obj.items);
    const openShifts = asArray(obj.openShifts);
    return (
      <View style={styles.stack}>
        <Panel title="My assigned shifts" quiet>
          {assignments.length === 0 ? (
            <Text variant="bodySm" color="secondary">
              No personal shifts scheduled for the current window.
            </Text>
          ) : (
            assignments.map((s, idx) => (
              <ListRow
                key={String(s.id ?? idx)}
                title={String(rec(s.shift)?.name ?? s.shiftName ?? 'Scheduled shift')}
                subtitle={`${fmtDate(s.date ?? s.shiftDate)} · ${String(rec(s.shift)?.startTime ?? s.startTime ?? '')} - ${String(rec(s.shift)?.endTime ?? s.endTime ?? '')}`}
                trailing={<StatusTag label={String(s.status ?? 'ASSIGNED')} semantic={statusSemantic(s.status)} />}
              />
            ))
          )}
        </Panel>
        {openShifts.length > 0 && (
          <Panel title="Claimable open shifts" quiet>
            {openShifts.map((os, idx) => (
              <ListRow
                key={String(os.id ?? idx)}
                title={String(rec(os.shift)?.name ?? os.title ?? 'Open shift')}
                subtitle={`${fmtDate(os.date ?? os.shiftDate)} · Slots ${String(os.remainingSlots ?? os.slots ?? 1)}`}
                trailing={
                  perms.canSubmitWorkforceRequest !== false ? (
                    <Button
                      label="Claim"
                      size="sm"
                      variant="secondary"
                      loading={busy}
                      onPress={() =>
                        void runAction(
                          () =>
                            postMyWorkplaceWorkforceRequest(scope, {
                              requestType: 'OPEN_SHIFT_CLAIM',
                              openShiftId: String(os.id),
                              targetDate: fmtDate(os.date ?? os.shiftDate),
                              reason: 'Employee open-shift self-claim from My Workplace',
                            }),
                          'Open-shift claim submitted.',
                        )
                      }
                    />
                  ) : undefined
                }
              />
            ))}
          </Panel>
        )}
      </View>
    );
  }

  if (section === 'leave') {
    const balances = asArray(obj.balances);
    const leaveTypes = asArray(obj.leaveTypes);
    const requests = asArray(obj.requests ?? obj.applications ?? obj.items);
    const effectiveTypeId = leaveTypeId || (leaveTypes[0]?.id ? String(leaveTypes[0].id) : '');
    return (
      <View style={styles.stack}>
        <Panel title="Leave balances" quiet>
          {balances.length === 0 ? (
            <Text variant="bodySm" color="secondary">
              No leave balance records allocated yet.
            </Text>
          ) : (
            balances.map((b, idx) => (
              <ListRow
                key={String(b.id ?? idx)}
                title={String(rec(b.leaveType)?.name ?? b.leaveTypeName ?? b.type ?? 'Leave')}
                subtitle={`Used ${String(b.used ?? b.taken ?? 0)} · Total ${String(b.allocated ?? b.total ?? 0)}`}
                meta={`${String(b.available ?? b.remaining ?? 0)} avail`}
              />
            ))
          )}
        </Panel>

        {perms.canApplyLeave !== false && (
          <Panel title="Apply for leave" quiet>
            {leaveTypes.length > 0 && (
              <View style={styles.chipRow}>
                {leaveTypes.map(t => (
                  <Chip
                    key={String(t.id)}
                    label={String(t.name)}
                    selected={effectiveTypeId === String(t.id)}
                    onPress={() => setLeaveTypeId(String(t.id))}
                  />
                ))}
              </View>
            )}
            <View style={styles.chipRow}>
              {(['FULL_DAY', 'HALF_DAY'] as const).map(m => (
                <Chip key={m} label={m === 'FULL_DAY' ? 'Full day' : 'Half day'} selected={leaveMode === m} onPress={() => setLeaveMode(m)} />
              ))}
            </View>
            <TextField label="Start date (YYYY-MM-DD)" value={leaveStart} onChangeText={setLeaveStart} />
            <TextField label="End date (YYYY-MM-DD)" value={leaveEnd} onChangeText={setLeaveEnd} />
            <TextField label="Reason" value={leaveReason} onChangeText={setLeaveReason} multiline placeholder="Reason for time off" />
            <Button
              label="Submit leave request"
              loading={busy}
              disabled={leaveStart.trim() === '' || leaveEnd.trim() === ''}
              onPress={() =>
                void runAction(
                  () =>
                    postMyWorkplaceLeaveApply(scope, {
                      ...(effectiveTypeId ? {leaveTypeId: effectiveTypeId} : {}),
                      startDate: leaveStart.trim(),
                      endDate: leaveEnd.trim(),
                      durationMode: leaveMode,
                      ...(leaveReason.trim() ? {reason: leaveReason.trim()} : {}),
                    }),
                  'Leave request submitted.',
                  () => setLeaveReason(''),
                )
              }
            />
          </Panel>
        )}

        <Panel title="My leave applications" quiet>
          {requests.length === 0 ? (
            <Text variant="bodySm" color="secondary">
              No leave requests submitted yet.
            </Text>
          ) : (
            requests.map((r, idx) => (
              <ListRow
                key={String(r.id ?? idx)}
                title={String(rec(r.leaveType)?.name ?? (typeof r.leaveType === 'string' ? r.leaveType : undefined) ?? 'Leave request')}
                subtitle={`${fmtDate(r.startDate)} → ${fmtDate(r.endDate)} · ${String(r.reason ?? '')}`}
                trailing={
                  <View style={styles.trailingStack}>
                    <StatusTag label={String(r.status ?? 'PENDING')} semantic={statusSemantic(r.status)} />
                    {['PENDING', 'SUBMITTED'].includes(String(r.status ?? '').toUpperCase()) && (
                      <Button
                        label="Cancel"
                        size="sm"
                        variant="ghost"
                        onPress={() => void runAction(() => postMyWorkplaceLeaveCancel(scope, String(r.id)), 'Leave request cancelled.')}
                      />
                    )}
                  </View>
                }
              />
            ))
          )}
        </Panel>
      </View>
    );
  }

  if (section === 'holidays') {
    const holidays = asArray(obj.holidays ?? obj.items);
    const calendars = asArray(obj.calendars);
    return (
      <Panel title="My applicable holidays" quiet>
        {calendars.length > 0 && (
          <Text variant="bodySm" color="secondary">
            Calendars: {calendars.map(c => String(c.name ?? '')).filter(Boolean).join(', ')}
          </Text>
        )}
        {holidays.length === 0 ? (
          <Text variant="bodySm" color="secondary">
            No upcoming holidays configured for your calendar.
          </Text>
        ) : (
          holidays.map((h, idx) => (
            <ListRow
              key={String(h.id ?? idx)}
              title={String(h.name ?? h.title ?? 'Holiday')}
              subtitle={fmtDate(h.date)}
              trailing={<StatusTag label={h.isOptional ? 'OPTIONAL' : 'PUBLIC'} semantic={h.isOptional ? 'info' : 'success'} />}
            />
          ))
        )}
      </Panel>
    );
  }

  if (section === 'payslips') {
    const slips = asArray(obj.items ?? obj.payslips);
    const taxes = Array.isArray(extraTax) ? extraTax : asArray((extraTax as FlexObj | null)?.items);
    return (
      <View style={styles.stack}>
        <Panel title="My published payslips" quiet>
          {slips.length === 0 ? (
            <Text variant="bodySm" color="secondary">
              No published payslips available for your employee profile.
            </Text>
          ) : (
            slips.map((p, idx) => (
              <ListRow
                key={String(p.id ?? idx)}
                title={`${String(p.periodLabel ?? p.monthLabel ?? fmtDate(p.payDate))} · ${String(p.payslipNumber ?? '')}`}
                subtitle={`Gross ${String(p.grossPay ?? p.grossAmount ?? '—')} · Net ${String(p.netPay ?? p.netAmount ?? '—')} ${String(p.currency ?? '')}`}
                trailing={<StatusTag label={String(p.status ?? 'PUBLISHED')} semantic={statusSemantic(p.status)} />}
              />
            ))
          )}
        </Panel>
        <Panel title="Tax regime & declarations" quiet>
          <View style={styles.chipRow}>
            {(['NEW_REGIME', 'OLD_REGIME'] as const).map(r => (
              <Chip key={r} label={r === 'NEW_REGIME' ? 'New regime' : 'Old regime'} selected={taxRegime === r} onPress={() => setTaxRegime(r)} />
            ))}
          </View>
          <TextField label="Fiscal year" value={fiscalYear} onChangeText={setFiscalYear} />
          <TextField label="Total declared deductions" value={taxAmount} onChangeText={setTaxAmount} keyboardType="numeric" placeholder="0" />
          <Button
            label="Save tax declaration"
            variant="secondary"
            loading={busy}
            onPress={() =>
              void runAction(
                () =>
                  postMyWorkplaceTaxDeclaration(scope, {
                    fiscalYear: fiscalYear.trim() || '2026-27',
                    taxRegime,
                    declarations: {declaredSavings: Number(taxAmount) || 0},
                    totalDeclaredAmount: Number(taxAmount) || 0,
                  }),
                'Tax declaration saved.',
                () => setTaxAmount(''),
              )
            }
          />
          {taxes.map((t, idx) => (
            <ListRow
              key={String(t.id ?? idx)}
              title={`${String(t.fiscalYear ?? '')} · ${String(t.taxRegime ?? '')}`}
              subtitle={`Declared ${String(t.totalDeclaredAmount ?? 0)}`}
              trailing={<StatusTag label={String(t.status ?? 'SUBMITTED')} semantic={statusSemantic(t.status)} />}
            />
          ))}
        </Panel>
      </View>
    );
  }

  if (section === 'expenses') {
    const categories = asArray(obj.categories);
    const claims = asArray(obj.claims);
    const benefits = asArray(obj.benefits);
    const loans = asArray(obj.loans);
    const effectiveCatId = expCategoryId || (categories[0]?.id ? String(categories[0].id) : '');
    return (
      <View style={styles.stack}>
        {perms.canSubmitExpense !== false && (
          <Panel title="Submit expense claim" quiet>
            {categories.length > 0 && (
              <View style={styles.chipRow}>
                {categories.map(c => (
                  <Chip
                    key={String(c.id)}
                    label={String(c.name)}
                    selected={effectiveCatId === String(c.id)}
                    onPress={() => setExpCategoryId(String(c.id))}
                  />
                ))}
              </View>
            )}
            <TextField label="Title" value={expTitle} onChangeText={setExpTitle} placeholder="Travel, team meal, hardware…" />
            <TextField label="Amount" value={expAmount} onChangeText={setExpAmount} keyboardType="numeric" placeholder="0.00" />
            <TextField label="Expense date (YYYY-MM-DD)" value={expDate} onChangeText={setExpDate} />
            <TextField label="Merchant (optional)" value={expMerchant} onChangeText={setExpMerchant} />
            <Button
              label="Submit claim"
              loading={busy}
              disabled={effectiveCatId === '' || expTitle.trim() === '' || !(Number(expAmount) > 0)}
              onPress={() =>
                void runAction(
                  () =>
                    postMyWorkplaceExpenseClaim(scope, {
                      categoryId: effectiveCatId,
                      title: expTitle.trim(),
                      amount: Number(expAmount),
                      expenseDate: expDate.trim(),
                      ...(expMerchant.trim() ? {merchant: expMerchant.trim()} : {}),
                    }),
                  'Expense claim submitted.',
                  () => {
                    setExpTitle('');
                    setExpAmount('');
                    setExpMerchant('');
                  },
                )
              }
            />
          </Panel>
        )}
        <Panel title="My claims, benefits & loans" quiet>
          {claims.map((c, idx) => (
            <ListRow
              key={String(c.id ?? idx)}
              title={String(c.title ?? 'Expense')}
              subtitle={`${fmtDate(c.expenseDate)} · ${String(c.amount ?? '')} ${String(c.currency ?? '')}`}
              trailing={<StatusTag label={String(c.status ?? 'PENDING')} semantic={statusSemantic(c.status)} />}
            />
          ))}
          {benefits.map((b, idx) => (
            <ListRow
              key={`ben-${String(b.id ?? idx)}`}
              title={String(rec(b.plan)?.name ?? 'Benefit enrollment')}
              subtitle={String(b.coverageTier ?? 'Active plan')}
              trailing={<StatusTag label={String(b.status ?? 'ENROLLED')} semantic={statusSemantic(b.status)} />}
            />
          ))}
          {loans.map((l, idx) => (
            <ListRow
              key={`loan-${String(l.id ?? idx)}`}
              title={String(l.loanType ?? 'Employee loan')}
              subtitle={`Principal ${String(l.principalAmount ?? '—')}`}
              trailing={<StatusTag label={String(l.status ?? 'ACTIVE')} semantic={statusSemantic(l.status)} />}
            />
          ))}
          {claims.length === 0 && benefits.length === 0 && loans.length === 0 && (
            <Text variant="bodySm" color="secondary">
              No personal claims, benefits, or loan records found.
            </Text>
          )}
        </Panel>
      </View>
    );
  }

  if (section === 'assets') {
    const items = asArray(obj.items ?? obj.assignments);
    return (
      <Panel title="My assigned company assets" quiet>
        {items.length === 0 ? (
          <Text variant="bodySm" color="secondary">
            No company assets are currently assigned to you.
          </Text>
        ) : (
          items.map((a, idx) => (
            <ListRow
              key={String(a.id ?? idx)}
              title={String(rec(a.asset)?.name ?? a.assetName ?? 'Asset')}
              subtitle={`${String(rec(a.asset)?.assetTag ?? a.serialNumber ?? '')} · Issued ${fmtDate(a.assignedAt)}`}
              trailing={
                a.acknowledgedAt == null ? (
                  <Button
                    label="Acknowledge"
                    size="sm"
                    variant="secondary"
                    loading={busy}
                    onPress={() => void runAction(() => postMyWorkplaceAcknowledge(scope, 'asset', String(a.id)), 'Asset receipt acknowledged.')}
                  />
                ) : (
                  <StatusTag label="ACKNOWLEDGED" semantic="success" />
                )
              }
            />
          ))
        )}
      </Panel>
    );
  }

  if (section === 'documents') {
    const items = asArray(obj.items ?? obj.documents);
    return (
      <Panel title="My shared documents" quiet>
        {items.length === 0 ? (
          <Text variant="bodySm" color="secondary">
            No non-confidential employee documents shared yet.
          </Text>
        ) : (
          items.map((d, idx) => (
            <ListRow
              key={String(d.id ?? idx)}
              title={String(d.title ?? 'Document')}
              subtitle={`${String(d.category ?? '')} · ${d.requiresAcknowledgment ? 'Requires acknowledgment' : 'Shared copy'}`}
              trailing={
                d.requiresAcknowledgment && d.acknowledgedAt == null ? (
                  <Button
                    label="Acknowledge"
                    size="sm"
                    variant="secondary"
                    loading={busy}
                    onPress={() => void runAction(() => postMyWorkplaceAcknowledge(scope, 'document', String(d.id)), 'Document acknowledged.')}
                  />
                ) : (
                  <StatusTag label={d.acknowledgedAt != null ? 'ACKNOWLEDGED' : 'SHARED'} semantic={d.acknowledgedAt != null ? 'success' : 'info'} />
                )
              }
            />
          ))
        )}
      </Panel>
    );
  }

  if (section === 'policies') {
    const items = asArray(obj.items ?? obj.policies);
    return (
      <Panel title="Published company policies" quiet>
        {items.length === 0 ? (
          <Text variant="bodySm" color="secondary">
            No published company policies available.
          </Text>
        ) : (
          items.map((p, idx) => (
            <ListRow
              key={String(p.id ?? idx)}
              title={String(p.title ?? 'Policy')}
              subtitle={`${String(p.category ?? 'General')} · v${String(p.version ?? '1')}`}
              trailing={
                p.acknowledgedByMe ? (
                  <StatusTag label="ACKNOWLEDGED" semantic="success" />
                ) : (
                  <Button
                    label="Acknowledge"
                    size="sm"
                    variant="secondary"
                    loading={busy}
                    onPress={() => void runAction(() => postMyWorkplaceAcknowledge(scope, 'policy', String(p.id)), 'Policy acknowledged.')}
                  />
                )
              }
            />
          ))
        )}
      </Panel>
    );
  }

  if (section === 'helpdesk') {
    const items = asArray(obj.items ?? obj.tickets);
    return (
      <View style={styles.stack}>
        {perms.canSubmitHelpdesk !== false && (
          <Panel title="New HR helpdesk ticket" quiet>
            <View style={styles.chipRow}>
              {(['HR_QUERY', 'PAYROLL_QUERY', 'LETTER_REQUEST', 'IT_ASSET'] as const).map(c => (
                <Chip key={c} label={c.replace(/_/g, ' ')} selected={ticketCat === c} onPress={() => setTicketCat(c)} />
              ))}
            </View>
            <TextField label="Subject" value={ticketSubj} onChangeText={setTicketSubj} placeholder="Need employment verification letter…" />
            <TextField label="Description" value={ticketDesc} onChangeText={setTicketDesc} multiline placeholder="Describe your request" />
            <Button
              label="Submit ticket"
              loading={busy}
              disabled={ticketSubj.trim() === '' || ticketDesc.trim() === ''}
              onPress={() =>
                void runAction(
                  () =>
                    postMyWorkplaceHelpdeskTicket(scope, {
                      category: ticketCat,
                      subject: ticketSubj.trim(),
                      description: ticketDesc.trim(),
                    }),
                  'Helpdesk ticket submitted.',
                  () => {
                    setTicketSubj('');
                    setTicketDesc('');
                  },
                )
              }
            />
          </Panel>
        )}
        <Panel title="My helpdesk tickets" quiet>
          {items.length === 0 ? (
            <Text variant="bodySm" color="secondary">
              No personal helpdesk tickets yet.
            </Text>
          ) : (
            items.map((t, idx) => (
              <View key={String(t.id ?? idx)} style={styles.subBlock}>
                <ListRow
                  title={String(t.subject ?? 'Ticket')}
                  subtitle={`${String(t.ticketNumber ?? '')} · ${String(t.category ?? '')}`}
                  trailing={<StatusTag label={String(t.status ?? 'OPEN')} semantic={statusSemantic(t.status)} />}
                  onPress={() => setReplyTicketId(cur => (cur === String(t.id) ? null : String(t.id)))}
                />
                {replyTicketId === String(t.id) && (
                  <View style={styles.replyBox}>
                    <TextField label="Add reply" value={replyText} onChangeText={setReplyText} placeholder="Write a follow-up message…" />
                    <Button
                      label="Send reply"
                      size="sm"
                      variant="secondary"
                      loading={busy}
                      disabled={replyText.trim() === ''}
                      onPress={() =>
                        void runAction(
                          () => postMyWorkplaceHelpdeskReply(scope, String(t.id), replyText.trim()),
                          'Reply posted.',
                          () => {
                            setReplyText('');
                            setReplyTicketId(null);
                          },
                        )
                      }
                    />
                  </View>
                )}
              </View>
            ))
          )}
        </Panel>
      </View>
    );
  }

  if (section === 'grievances') {
    const items = asArray(obj.items ?? obj.grievances);
    return (
      <View style={styles.stack}>
        <Panel title="Submit confidential grievance" quiet>
          <Text variant="bodySm" color="secondary">
            Submissions are encrypted at rest and isolated from coworkers. Internal HR investigation notes never appear here.
          </Text>
          <View style={styles.chipRow}>
            {(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'] as const).map(s => (
              <Chip key={s} label={s} selected={grievSev === s} onPress={() => setGrievSev(s)} />
            ))}
          </View>
          <TextField label="Category" value={grievCat} onChangeText={setGrievCat} placeholder="WORKPLACE / POLICY / SAFETY" />
          <TextField label="Confidential details" value={grievDesc} onChangeText={setGrievDesc} multiline placeholder="Share facts and dates confidentially" />
          <Chip label={grievAnon ? 'Submit anonymously' : 'Attach my identity'} selected={grievAnon} onPress={() => setGrievAnon(v => !v)} role="checkbox" />
          <Button
            label="Submit grievance securely"
            loading={busy}
            disabled={grievDesc.trim() === ''}
            onPress={() =>
              void runAction(
                () =>
                  postMyWorkplaceGrievance(scope, {
                    category: grievCat.trim() || 'WORKPLACE',
                    severity: grievSev,
                    description: grievDesc.trim(),
                    isAnonymous: grievAnon,
                  }),
                'Confidential grievance recorded.',
                () => setGrievDesc(''),
              )
            }
          />
        </Panel>
        <Panel title="My reported cases (non-anonymous)" quiet>
          {items.length === 0 ? (
            <Text variant="bodySm" color="secondary">
              No non-anonymous grievances filed under your profile.
            </Text>
          ) : (
            items.map((g, idx) => (
              <ListRow
                key={String(g.id ?? idx)}
                title={String(g.category ?? 'Grievance')}
                subtitle={fmtDate(g.createdAt)}
                trailing={<StatusTag label={String(g.status ?? 'SUBMITTED')} semantic={statusSemantic(g.status)} />}
              />
            ))
          )}
        </Panel>
      </View>
    );
  }

  if (section === 'onboarding') {
    const plans = asArray(obj.items ?? obj.plans);
    return (
      <Panel title="My onboarding plan" quiet>
        {plans.length === 0 ? (
          <Text variant="bodySm" color="secondary">
            No onboarding checklist assigned to your employee record.
          </Text>
        ) : (
          plans.map((p, pIdx) => (
            <View key={String(p.id ?? pIdx)} style={styles.subBlock}>
              <Text variant="labelMd">{String(p.title ?? 'Joining plan')}</Text>
              {asArray(p.tasks).map((t, tIdx) => {
                const done = String(t.status ?? '').toUpperCase() === 'COMPLETED';
                return (
                  <ListRow
                    key={String(t.id ?? tIdx)}
                    title={String(t.title ?? 'Task')}
                    subtitle={`Owner: ${String(t.ownerRole ?? 'EMPLOYEE')}`}
                    trailing={
                      String(t.ownerRole ?? 'EMPLOYEE').toUpperCase() === 'EMPLOYEE' ? (
                        <Button
                          label={done ? 'Done' : 'Complete'}
                          size="sm"
                          variant={done ? 'tertiary' : 'secondary'}
                          loading={busy}
                          onPress={() =>
                            void runAction(
                              () => postMyWorkplaceOnboardingTaskComplete(scope, String(t.id), done ? 'IN_PROGRESS' : 'COMPLETED'),
                              'Onboarding task updated.',
                            )
                          }
                        />
                      ) : (
                        <StatusTag label={String(t.status ?? 'PENDING')} semantic={statusSemantic(t.status)} />
                      )
                    }
                  />
                );
              })}
            </View>
          ))
        )}
      </Panel>
    );
  }

  if (section === 'training') {
    const enrollments = asArray(obj.enrollments);
    const certs = asArray(obj.certifications);
    const skills = asArray(obj.skills);
    return (
      <View style={styles.stack}>
        <Panel title="My training enrollments" quiet>
          {enrollments.length === 0 ? (
            <Text variant="bodySm" color="secondary">
              No active training enrollments yet.
            </Text>
          ) : (
            enrollments.map((e, idx) => {
              const completed = String(e.status ?? '').toUpperCase() === 'COMPLETED';
              return (
                <ListRow
                  key={String(e.id ?? idx)}
                  title={String(rec(e.program)?.title ?? 'Course')}
                  subtitle={`${String(e.progressPercent ?? 0)}% · ${String(e.status ?? 'ENROLLED')}`}
                  trailing={
                    !completed ? (
                      <Button
                        label="Mark complete"
                        size="sm"
                        variant="secondary"
                        loading={busy}
                        onPress={() =>
                          void runAction(
                            () => postMyWorkplaceTrainingProgress(scope, String(e.id), {status: 'COMPLETED', progressPercent: 100}),
                            'Training marked completed.',
                          )
                        }
                      />
                    ) : (
                      <StatusTag label="COMPLETED" semantic="success" />
                    )
                  }
                />
              );
            })
          )}
        </Panel>
        {(certs.length > 0 || skills.length > 0) && (
          <Panel title="Certifications & skills" quiet>
            {certs.map((c, idx) => (
              <ListRow key={`cert-${idx}`} title={String(c.name ?? 'Certification')} subtitle={`Issued ${fmtDate(c.issuedAt)}`} />
            ))}
            {skills.map((s, idx) => (
              <ListRow
                key={`skill-${idx}`}
                title={String(rec(s.skill)?.name ?? s.skillName ?? 'Skill')}
                meta={`Level ${String(s.proficiencyLevel ?? '—')}/5`}
              />
            ))}
          </Panel>
        )}
      </View>
    );
  }

  if (section === 'requests') {
    const items = asArray(obj.items);
    const filtered = reqFilter === 'ALL' ? items : items.filter(i => String(i.source ?? '').toUpperCase() === reqFilter);
    return (
      <View style={styles.stack}>
        {perms.canSubmitWorkforceRequest !== false && (
          <Panel title="Submit workforce request" quiet>
            <View style={styles.chipRow}>
              {(['WORK_FROM_HOME', 'ON_DUTY', 'OVERTIME', 'SHIFT_CHANGE'] as const).map(t => (
                <Chip key={t} label={t.replace(/_/g, ' ')} selected={wfType === t} onPress={() => setWfType(t)} />
              ))}
            </View>
            <TextField label="Target date (YYYY-MM-DD)" value={wfDate} onChangeText={setWfDate} />
            <TextField label="Reason / details" value={wfReason} onChangeText={setWfReason} multiline placeholder="Schedule notes or details" />
            <Button
              label="Submit request"
              loading={busy}
              disabled={wfDate.trim() === ''}
              onPress={() =>
                void runAction(
                  () =>
                    postMyWorkplaceWorkforceRequest(scope, {
                      requestType: wfType,
                      targetDate: wfDate.trim(),
                      ...(wfReason.trim() ? {reason: wfReason.trim()} : {}),
                    }),
                  'Workforce request submitted.',
                  () => setWfReason(''),
                )
              }
            />
          </Panel>
        )}

        <Panel title="Unified request history" quiet>
          <View style={styles.chipRow}>
            {['ALL', 'LEAVE', 'ATTENDANCE_CORRECTION', 'WORKFORCE', 'EXPENSE', 'HELPDESK', 'PROFILE_CORRECTION'].map(src => (
              <Chip key={src} label={src === 'ALL' ? 'All' : src.replace(/_/g, ' ')} selected={reqFilter === src} onPress={() => setReqFilter(src)} />
            ))}
          </View>
          {filtered.length === 0 ? (
            <Text variant="bodySm" color="secondary">
              No personal requests matching this filter.
            </Text>
          ) : (
            filtered.map((item, idx) => (
              <ListRow
                key={String(item.id ?? idx)}
                title={String(item.title ?? item.source ?? 'Request')}
                subtitle={`${String(item.source ?? '')} · ${fmtDate(item.createdAt)}${item.nextAction ? ` · ${String(item.nextAction)}` : ''}`}
                trailing={
                  <View style={styles.trailingStack}>
                    <StatusTag label={String(item.status ?? 'PENDING')} semantic={statusSemantic(item.status)} />
                    {item.source === 'WORKFORCE' && ['PENDING', 'SUBMITTED'].includes(String(item.status ?? '').toUpperCase()) && (
                      <Button
                        label="Withdraw"
                        size="sm"
                        variant="ghost"
                        onPress={() => void runAction(() => postMyWorkplaceWorkforceWithdraw(scope, String(item.id)), 'Request withdrawn.')}
                      />
                    )}
                  </View>
                }
              />
            ))
          )}
        </Panel>
      </View>
    );
  }

  // Personal reports section
  const taskStats = (obj.taskStats ?? obj.summary ?? {}) as FlexObj;
  const savedReports = asArray(obj.savedReports ?? obj.reports);
  return (
    <View style={styles.stack}>
      <MetricGrid>
        <MetricCard label="Assigned" value={metricVal(taskStats.assignedTasks ?? taskStats.totalTasks ?? 0)} tone="default" />
        <MetricCard label="Completed" value={metricVal(taskStats.completedTasks ?? 0)} tone="success" />
        <MetricCard label="Hours" value={metricVal(taskStats.loggedHours ?? 0)} tone="default" />
      </MetricGrid>
      <Panel title="My saved personal reports" quiet>
        {savedReports.length === 0 ? (
          <Text variant="bodySm" color="secondary">
            Only personal work summaries and saved reports owned by you appear here.
          </Text>
        ) : (
          savedReports.map((r, idx) => (
            <ListRow
              key={String(r.id ?? idx)}
              title={String(r.name ?? r.title ?? 'Report')}
              subtitle={`${String(r.type ?? 'PERSONAL')} · Updated ${fmtDate(r.updatedAt)}`}
            />
          ))
        )}
      </Panel>
    </View>
  );
}

export function renderEmptySectionFallback(): React.JSX.Element {
  return <ScreenState kind="empty" message="Select a self-service section above." />;
}

const styles = StyleSheet.create({
  stack: {gap: spacing.md},
  chipRow: {flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs},
  trailingStack: {alignItems: 'flex-end', gap: spacing.xs},
  subBlock: {gap: spacing.xs},
  replyBox: {gap: spacing.sm, paddingVertical: spacing.xs},
});
