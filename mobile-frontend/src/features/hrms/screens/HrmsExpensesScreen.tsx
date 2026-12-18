import React, {useCallback, useEffect, useState} from 'react';
import {KeyboardAvoidingView, Platform, RefreshControl, ScrollView, StyleSheet, View} from 'react-native';

import {useCapability} from '../../../access/usePermission';
import {MetricCard, MetricGrid} from '../../../components/charts';
import {DateField} from '../../../components/DateField';
import {Panel} from '../../../components/Panel';
import {ConfirmActionSheet} from '../../../design/components/ActionMenuSheet';
import {Button} from '../../../design/components/Button';
import {Chip} from '../../../design/components/Chip';
import {MoreOptionsToggle} from '../../../design/components/Disclosure';
import {ListRow, SectionHeader} from '../../../design/components/ListRow';
import {ScreenState} from '../../../design/components/ScreenState';
import {Sheet} from '../../../design/components/Sheet';
import {SkeletonList} from '../../../design/components/Skeleton';
import {StatusTag} from '../../../design/components/StatusTag';
import {Text} from '../../../design/components/Text';
import {TextField} from '../../../design/components/TextField';
import {Toast} from '../../../design/components/Toast';
import {hairlineWidth, sizes, spacing, useTheme} from '../../../design/theme';
import {getFilePicker} from '../../../infrastructure/files/filePicker';
import {newClientEventId} from '../../../infrastructure/location/locationAdapter';
import {classifyNativeError} from '../../../infrastructure/native/nativeErrors';
import {useScope} from '../../workspaces';
import {
  RECEIPT_MAX_BYTES,
  createHrmsExpenseClaim,
  decideHrmsExpenseClaim,
  extractExpenseReceipt,
  nextPayrollPeriod,
  receiptRequiredFor,
  requestHrmsLoan,
  validateLoanRequest,
  withdrawHrmsLoan,
  type ExpenseReceiptExtraction,
  type ReceiptFile,
  fetchHrmsExpenseCategories,
  fetchHrmsExpenses,
  fetchHrmsLoans,
  type HrmsExpenseCategory,
  type HrmsExpenseClaim,
  type HrmsLoanItem,
} from '../api';

function formatStatusLabel(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/_/g, ' ')
    .replace(/\b\w/g, ch => ch.toUpperCase());
}

export function HrmsExpensesScreen(): React.JSX.Element {
  const scope = useScope();
  const tokens = useTheme();
  const canApply = useCapability('hrms.expensesApply') === 'allowed';
  const canApprove = useCapability('hrms.expensesApprove') === 'allowed';
  const canPayroll = useCapability('hrms.payroll') === 'allowed';
  const canView = canApply || canApprove || canPayroll;

  const [categories, setCategories] = useState<HrmsExpenseCategory[]>([]);
  const [claims, setClaims] = useState<HrmsExpenseClaim[]>([]);
  const [loans, setLoans] = useState<HrmsLoanItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  const [createOpen, setCreateOpen] = useState(false);
  const [createMoreOpen, setCreateMoreOpen] = useState(false);
  const [categoryId, setCategoryId] = useState('');
  const [title, setTitle] = useState('');
  const [amount, setAmount] = useState('');
  const [expenseDate, setExpenseDate] = useState((): string => new Date().toISOString().slice(0, 10));
  const [description, setDescription] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [receipt, setReceipt] = useState<ReceiptFile | null>(null);
  const [reading, setReading] = useState(false);
  const [aiResult, setAiResult] = useState<ExpenseReceiptExtraction | null>(null);

  const [busyClaimId, setBusyClaimId] = useState<string | null>(null);
  const [rejectTarget, setRejectTarget] = useState<HrmsExpenseClaim | null>(null);
  const [rejectError, setRejectError] = useState<string | null>(null);
  const [loansExpanded, setLoansExpanded] = useState(false);
  const [loanOpen, setLoanOpen] = useState(false);
  const [loanType, setLoanType] = useState<'SALARY_ADVANCE' | 'EMPLOYEE_LOAN'>('SALARY_ADVANCE');
  const [loanTitle, setLoanTitle] = useState('');
  const [loanAmount, setLoanAmount] = useState('');
  const [loanInstallments, setLoanInstallments] = useState('1');
  const [loanPeriod, setLoanPeriod] = useState(nextPayrollPeriod());
  const [loanReason, setLoanReason] = useState('');
  const [loanError, setLoanError] = useState<string | null>(null);
  const [loanBusy, setLoanBusy] = useState(false);
  const [loanKey, setLoanKey] = useState(newClientEventId());
  const [withdrawTarget, setWithdrawTarget] = useState<HrmsLoanItem | null>(null);

  useEffect(() => {
    if (toastMessage == null) {
      return;
    }
    const timer = setTimeout(() => setToastMessage(null), 3200);
    return () => clearTimeout(timer);
  }, [toastMessage]);

  const load = useCallback(async (): Promise<void> => {
    setLoading(true);
    setError(null);
    const [catRes, claimRes, loanRes] = await Promise.all([
      fetchHrmsExpenseCategories(scope),
      fetchHrmsExpenses(scope),
      fetchHrmsLoans(scope),
    ]);
    if (catRes?.ok) {
      setCategories(catRes.data);
      if (!categoryId && catRes.data.length > 0) {
        const first = catRes.data[0];
        if (first) {
          setCategoryId(first.id);
        }
      }
    }
    if (claimRes?.ok) {
      setClaims(claimRes.data);
    } else if (claimRes && !claimRes.ok) {
      setError(claimRes.problem.detail ?? claimRes.problem.title);
    }
    if (loanRes?.ok) {
      setLoans(loanRes.data);
    }
    setLoading(false);
  }, [categoryId, scope]);

  useEffect(() => {
    if (canView) {
      void load();
    } else {
      setLoading(false);
    }
  }, [canView, load]);

  const selectedCategory = categories.find(c => c.id === categoryId) ?? null;
  const parsedForRule = Number(amount);
  const receiptNeeded = receiptRequiredFor(selectedCategory, parsedForRule);

  /** Attach a receipt photo or PDF (kept with the claim as evidence; 10 MB server limit). */
  const pickReceipt = async (): Promise<void> => {
    setFormError(null);
    const picker = getFilePicker();
    if (!picker.isAvailable()) {
      setFormError('Attaching files is not available in this app build.');
      return;
    }
    try {
      const picked = await picker.pickFile({kind: 'receipt'});
      if (picked == null) {
        return;
      }
      const isImage = /^image\/(jpeg|png|webp|heic|heif)$/i.test(picked.mimeType);
      const isPdf = /pdf/i.test(picked.mimeType) || /\.pdf$/i.test(picked.name);
      if (!isImage && !isPdf) {
        setFormError('Attach a photo or a PDF of the receipt.');
        return;
      }
      if (picked.sizeBytes > RECEIPT_MAX_BYTES) {
        setFormError('This receipt is larger than 10 MB. Attach a smaller photo or PDF.');
        return;
      }
      setReceipt({uri: picked.uri, name: picked.name, mimeType: picked.mimeType, sizeBytes: picked.sizeBytes});
      setAiResult(null);
    } catch (err) {
      setFormError(classifyNativeError(err, 'Could not open the file picker.').message);
    }
  };

  /** Advisory AI reading of a receipt photo: fills empty-or-matching fields; the person checks everything. */
  const readReceipt = async (): Promise<void> => {
    if (receipt == null || reading) {
      return;
    }
    setReading(true);
    setFormError(null);
    try {
      const res = await extractExpenseReceipt(scope, receipt);
      if (!res.stillCurrent) {
        return;
      }
      if (!res.result.ok) {
        setFormError(res.result.problem.detail ?? 'The receipt could not be read. Enter the claim yourself.');
        return;
      }
      const d = res.result.data.draft;
      setAiResult(res.result.data);
      if (d.title != null && title.trim() === '') {
        setTitle(d.title);
      }
      if (d.amount != null && amount.trim() === '') {
        setAmount(d.amount);
      }
      if (d.expenseDate != null && /^\d{4}-\d{2}-\d{2}/.test(d.expenseDate)) {
        setExpenseDate(d.expenseDate.slice(0, 10));
      }
      if (d.categoryId != null && categoryId === '') {
        setCategoryId(d.categoryId);
      }
    } finally {
      setReading(false);
    }
  };

  const submitLoan = async (): Promise<void> => {
    if (loanBusy) {
      return;
    }
    const invalid = validateLoanRequest({title: loanTitle, amount: loanAmount, installments: loanInstallments, period: loanPeriod});
    if (invalid != null) {
      setLoanError(invalid);
      return;
    }
    setLoanBusy(true);
    setLoanError(null);
    try {
      const res = await requestHrmsLoan(
        scope,
        {
          loanType,
          title: loanTitle.trim(),
          principalAmount: Number(loanAmount),
          installmentCount: Number(loanInstallments),
          repaymentStartPeriod: loanPeriod.trim(),
          ...(loanReason.trim() !== '' ? {reason: loanReason.trim()} : {}),
        },
        loanKey,
      );
      if (!res.stillCurrent) {
        return;
      }
      if (res.result.ok) {
        setLoanOpen(false);
        setLoanTitle('');
        setLoanAmount('');
        setLoanReason('');
        setLoanKey(newClientEventId());
        setToastMessage('Request sent for approval. Nothing is deducted until it is approved.');
        await load();
      } else {
        setLoanError(res.result.problem.detail ?? res.result.problem.title);
      }
    } finally {
      setLoanBusy(false);
    }
  };

  const confirmWithdraw = async (reason?: string): Promise<void> => {
    if (withdrawTarget == null) {
      return;
    }
    setBusyClaimId(withdrawTarget.id);
    const res = await withdrawHrmsLoan(scope, withdrawTarget.id, reason);
    setBusyClaimId(null);
    if (res.result.ok) {
      setWithdrawTarget(null);
      setToastMessage('Request withdrawn.');
      await load();
    } else {
      setError(res.result.problem.detail ?? res.result.problem.title);
      setWithdrawTarget(null);
    }
  };

  const handleSubmit = async (): Promise<void> => {
    const parsedAmount = Number(amount);
    if (!categoryId || title.trim() === '' || Number.isNaN(parsedAmount) || parsedAmount <= 0 || submitting) {
      setFormError('Select a category, enter a title, and provide an amount greater than 0.');
      return;
    }
    if (receiptRequiredFor(selectedCategory, parsedAmount) && receipt == null) {
      setFormError('This category needs a receipt for this amount. Attach it to submit.');
      return;
    }
    setSubmitting(true);
    setFormError(null);
    const trimmedDesc = description.trim();
    const res = await createHrmsExpenseClaim(
      scope,
      {
        categoryId,
        title: title.trim(),
        expenseDate,
        amount: parsedAmount,
        ...(trimmedDesc !== '' ? {description: trimmedDesc} : {}),
      },
      receipt,
    );
    setSubmitting(false);
    if (res.result.ok) {
      setTitle('');
      setAmount('');
      setDescription('');
      setReceipt(null);
      setAiResult(null);
      setCreateMoreOpen(false);
      setCreateOpen(false);
      setToastMessage('Expense claim submitted.');
      await load();
    } else {
      setFormError(res.result.problem.detail ?? res.result.problem.title);
    }
  };

  const handleDecision = async (claimId: string, decision: 'APPROVED' | 'REJECTED', comment?: string): Promise<boolean> => {
    setBusyClaimId(claimId);
    setError(null);
    setRejectError(null);
    const trimmedComment = comment?.trim() ?? '';
    const res = await decideHrmsExpenseClaim(scope, claimId, {
      decision,
      ...(trimmedComment !== '' ? {comment: trimmedComment} : {}),
    });
    setBusyClaimId(null);
    if (res.result.ok) {
      setToastMessage(decision === 'APPROVED' ? 'Expense claim approved.' : 'Expense claim rejected.');
      await load();
      return true;
    }
    const msg = res.result.problem.detail ?? res.result.problem.title;
    if (decision === 'REJECTED') {
      setRejectError(msg);
    } else {
      setError(msg);
    }
    return false;
  };

  if (!canView) {
    return <ScreenState kind="denied" message="Expenses and reimbursements aren’t available for your role." />;
  }

  const pendingCount = claims.filter(c => c.status === 'PENDING_APPROVAL' || c.status === 'SUBMITTED').length;
  const approvedTotal = claims
    .filter(c => c.status === 'APPROVED' || c.status === 'REIMBURSED')
    .reduce((acc, c) => acc + Number(c.approvedAmount ?? c.amount ?? 0), 0);
  const activeLoansCount = loans.filter(l => l.status === 'ACTIVE').length;

  return (
    <KeyboardAvoidingView style={[styles.flex, {backgroundColor: tokens.canvas}]} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView
        style={{backgroundColor: tokens.canvas}}
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        refreshControl={<RefreshControl refreshing={loading && claims.length > 0} onRefresh={(): void => { void load(); }} tintColor={tokens.textMuted} />}
      >
        {error != null && (
          <View accessibilityLiveRegion="polite">
            <Panel title="Expenses notice">
              <Text variant="bodySm" color="danger">
                {error}
              </Text>
            </Panel>
          </View>
        )}

        <Panel title="Reimbursements overview">
          <MetricGrid>
            <MetricCard label="Claims" value={String(claims.length)} />
            <MetricCard label="Pending" value={String(pendingCount)} />
            <MetricCard label="Approved" value={approvedTotal.toFixed(0)} />
            <MetricCard label="Active loans" value={String(activeLoansCount)} />
          </MetricGrid>
          {canApply && categories.length > 0 && (
            <View style={styles.heroAction}>
              <Button
                label="Submit expense claim"
                icon="plus"
                fullWidth
                accessibilityLabel="Submit a new expense claim"
                onPress={(): void => {
                  setFormError(null);
                  setCreateOpen(true);
                }}
              />
            </View>
          )}
        </Panel>

        <SectionHeader title={`Expense claims (${claims.length})`} />
        {loading && claims.length === 0 ? (
          <SkeletonList rows={4} leading="none" label="Loading expense claims" />
        ) : claims.length === 0 ? (
          <ScreenState
            kind="empty"
            title="No expense claims yet"
            message={canApply ? 'Tap Submit expense claim above when you have a receipt to reimburse.' : 'No expense claims have been submitted.'}
          />
        ) : (
          claims.map(claim => {
            const isPending = claim.status === 'PENDING_APPROVAL' || claim.status === 'SUBMITTED';
            const isBusy = busyClaimId === claim.id;
            const amountLabel = `${claim.currency} ${Number(claim.amount).toFixed(2)}`;
            const statusTone =
              claim.status === 'APPROVED' || claim.status === 'REIMBURSED'
                ? 'success'
                : claim.status === 'REJECTED'
                  ? 'danger'
                  : 'warning';
            return (
              <View key={claim.id} style={styles.claimBlock}>
                <ListRow
                  title={`${claim.title} · ${amountLabel}`}
                  subtitle={`${claim.employee?.fullName ?? 'Employee'} · ${claim.category?.name ?? 'General'} · ${claim.expenseDate.slice(0, 10)}`}
                  trailing={<StatusTag label={formatStatusLabel(claim.status)} semantic={statusTone} />}
                  accessibilityLabel={`${claim.title}, ${amountLabel}, status ${formatStatusLabel(claim.status)}`}
                />
                {canApprove && isPending && (
                  <View style={styles.actionRow}>
                    <View style={styles.flex}>
                      <Button
                        label={isBusy ? 'Approving…' : 'Approve'}
                        size="sm"
                        fullWidth
                        loading={isBusy}
                        disabled={busyClaimId !== null}
                        accessibilityLabel={`Approve expense claim ${claim.title}`}
                        onPress={(): void => {
                          void handleDecision(claim.id, 'APPROVED');
                        }}
                      />
                    </View>
                    <View style={styles.flex}>
                      <Button
                        label="Reject"
                        size="sm"
                        variant="destructive"
                        fullWidth
                        disabled={busyClaimId !== null}
                        accessibilityLabel={`Reject expense claim ${claim.title}`}
                        onPress={(): void => {
                          setRejectError(null);
                          setRejectTarget(claim);
                        }}
                      />
                    </View>
                  </View>
                )}
              </View>
            );
          })
        )}

        {canApply && (
          <Button label="Request salary advance or loan" icon="plus" variant="secondary" onPress={(): void => { setLoanError(null); setLoanOpen(true); }} />
        )}
        {loans.length > 0 && (
          <View style={styles.loansWrap}>
            <MoreOptionsToggle
              label="Salary advances & loans"
              summary={`${loans.length} record${loans.length === 1 ? '' : 's'} · ${activeLoansCount} active`}
              badgeCount={activeLoansCount}
              expanded={loansExpanded}
              onToggle={(): void => setLoansExpanded(prev => !prev)}
            >
              <View style={styles.loansList}>
                {loans.map(loan => (
                  <ListRow
                    key={loan.id}
                    title={`${loan.loanNumber} · ${formatStatusLabel(loan.loanType)}`}
                    subtitle={`${loan.employee?.fullName ?? 'Employee'} · Monthly deduction ${Number(loan.installmentAmount).toFixed(2)} (${loan.installmentsCount} mo)`}
                    meta={loan.status === 'PENDING_APPROVAL' ? 'Pending' : `Bal ${Number(loan.outstandingBalance).toFixed(2)}`}
                    accessibilityLabel={`Loan ${loan.loanNumber}, ${formatStatusLabel(loan.status)}, balance ${Number(loan.outstandingBalance).toFixed(2)}`}
                    {...(loan.status === 'PENDING_APPROVAL' && loan.employee?.userId === scope.accountId
                      ? {trailing: <Button label="Withdraw" size="sm" variant="ghost" disabled={busyClaimId != null} onPress={(): void => setWithdrawTarget(loan)} />}
                      : {})}
                  />
                ))}
              </View>
            </MoreOptionsToggle>
          </View>
        )}
      </ScrollView>

      {createOpen && (
        <Sheet
          title="Submit expense claim"
          subtitle="Receipts and business reimbursements"
          dismissDisabled={submitting}
          onClose={(): void => {
            if (!submitting) {
              setCreateOpen(false);
            }
          }}
          footer={
            <View style={[styles.sheetFooter, {borderTopColor: tokens.hairline}]}>
              <Button
                label={submitting ? 'Submitting…' : 'Submit claim'}
                fullWidth
                loading={submitting}
                disabled={submitting}
                onPress={(): void => {
                  void handleSubmit();
                }}
              />
            </View>
          }
        >
          <View style={styles.form}>
            {formError != null && (
              <Text variant="bodySm" color="danger" accessibilityLiveRegion="polite">
                {formError}
              </Text>
            )}
            <Text variant="labelSm" color="secondary">
              Category
            </Text>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.chips}
              accessibilityLabel="Expense category options"
            >
              {categories.map(cat => (
                <Chip
                  key={cat.id}
                  label={cat.name}
                  selected={categoryId === cat.id}
                  role="radio"
                  accessibilityLabel={`Category ${cat.name}`}
                  onPress={(): void => setCategoryId(cat.id)}
                />
              ))}
            </ScrollView>
            <TextField
              label="Claim title"
              value={title}
              onChangeText={setTitle}
              placeholder="e.g. Client site cab fare"
              accessibilityLabel="Expense claim title"
            />
            <TextField
              label="Amount"
              value={amount}
              onChangeText={setAmount}
              placeholder="0.00"
              keyboardType="decimal-pad"
              accessibilityLabel="Expense amount"
            />
            <DateField
              label="Expense date"
              value={expenseDate}
              maxDate={new Date().toISOString().slice(0, 10)}
              onChange={setExpenseDate}
            />
            <View style={styles.receipt}>
              <Text variant="labelSm" color="secondary">
                Receipt{receiptNeeded ? ' (required for this amount)' : ' (optional)'}
              </Text>
              {receipt == null ? (
                <Button label="Attach receipt" icon="paperclip" variant="secondary" size="sm" onPress={(): void => void pickReceipt()} />
              ) : (
                <>
                  <ListRow
                    icon="file-text"
                    title={receipt.name}
                    subtitle={`${(receipt.sizeBytes / 1024).toFixed(0)} KB`}
                    trailing={<Button label="Remove" size="sm" variant="ghost" onPress={(): void => { setReceipt(null); setAiResult(null); }} />}
                  />
                  {/^image\//i.test(receipt.mimeType) && (
                    <Button
                      label="Fill from receipt (AI)"
                      icon="sparkles"
                      size="sm"
                      variant="secondary"
                      loading={reading}
                      disabled={reading}
                      onPress={(): void => void readReceipt()}
                    />
                  )}
                </>
              )}
              {aiResult != null && (
                <View style={styles.receipt} accessibilityLiveRegion="polite">
                  <Text variant="bodySm" color={aiResult.draft.needsAttention ? 'warning' : 'secondary'}>
                    {aiResult.checks.consistent === false
                      ? 'Check these values: the receipt totals did not add up.'
                      : aiResult.draft.needsAttention
                        ? 'Some values could not be confirmed from the receipt. Check them before you submit.'
                        : 'Values filled from the receipt. Check them before you submit.'}
                  </Text>
                  {aiResult.checks.issues.map((issue, i) => (
                    <Text key={`issue-${i}`} variant="bodySm" color="secondary">
                      • {issue}
                    </Text>
                  ))}
                  <Text variant="caption" color="muted">
                    {aiResult.notice}
                  </Text>
                </View>
              )}
            </View>
            <MoreOptionsToggle
              label="More options"
              summary={description.trim() !== '' ? 'Note added' : 'Notes & receipt context'}
              expanded={createMoreOpen}
              onToggle={(): void => setCreateMoreOpen(prev => !prev)}
            >
              <TextField
                label="Notes (optional)"
                value={description}
                onChangeText={setDescription}
                placeholder="Merchant name, trip purpose, or receipt reference"
                multiline
                accessibilityLabel="Expense description notes"
              />
            </MoreOptionsToggle>
          </View>
        </Sheet>
      )}

      {loanOpen && (
        <Sheet
          title="Salary advance or loan"
          subtitle="Sent for approval; deductions start only after approval"
          dismissDisabled={loanBusy}
          onClose={(): void => {
            if (!loanBusy) {
              setLoanOpen(false);
            }
          }}
          footer={<Button label="Send request" size="lg" loading={loanBusy} disabled={loanBusy} onPress={(): void => void submitLoan()} fullWidth />}
        >
          <View style={styles.form}>
            {loanError != null && (
              <Text variant="bodySm" color="danger" accessibilityLiveRegion="polite">
                {loanError}
              </Text>
            )}
            <View style={styles.chips} accessibilityRole="radiogroup" accessibilityLabel="Request type">
              <Chip label="Salary advance" role="radio" selected={loanType === 'SALARY_ADVANCE'} onPress={(): void => setLoanType('SALARY_ADVANCE')} />
              <Chip label="Employee loan" role="radio" selected={loanType === 'EMPLOYEE_LOAN'} onPress={(): void => setLoanType('EMPLOYEE_LOAN')} />
            </View>
            <TextField label="Title" value={loanTitle} onChangeText={setLoanTitle} placeholder="e.g. Medical advance" accessibilityLabel="Request title" />
            <TextField label="Amount" value={loanAmount} onChangeText={setLoanAmount} placeholder="0.00" keyboardType="decimal-pad" accessibilityLabel="Requested amount" />
            <TextField label="Monthly installments" value={loanInstallments} onChangeText={setLoanInstallments} keyboardType="number-pad" accessibilityLabel="Number of monthly installments" />
            <TextField label="First deduction month (YYYY-MM)" value={loanPeriod} onChangeText={setLoanPeriod} autoCapitalize="none" accessibilityLabel="First deduction month" />
            <TextField label="Reason (optional)" value={loanReason} onChangeText={setLoanReason} multiline accessibilityLabel="Reason for the request" />
            <Text variant="caption" color="muted">
              Interest, limits and the final schedule are set by your organization; the approved schedule appears here after a decision.
            </Text>
          </View>
        </Sheet>
      )}

      <ConfirmActionSheet
        visible={withdrawTarget !== null}
        title="Withdraw request"
        summary={withdrawTarget != null ? `Withdraw ${withdrawTarget.loanNumber}? It will not be reviewed.` : null}
        reasonLabel="Reason (optional)"
        reasonPlaceholder="Why you are withdrawing"
        confirmLabel="Withdraw"
        destructive
        busy={withdrawTarget != null && busyClaimId === withdrawTarget.id}
        error={null}
        onClose={(): void => setWithdrawTarget(null)}
        onConfirm={(reason?: string): void => void confirmWithdraw(reason)}
      />

      <ConfirmActionSheet
        visible={rejectTarget !== null}
        title="Reject expense claim"
        summary={rejectTarget != null ? `Confirm rejecting “${rejectTarget.title}”.` : null}
        details={
          rejectTarget != null
            ? [
                {label: 'Employee', value: rejectTarget.employee?.fullName ?? 'Employee'},
                {label: 'Amount', value: `${rejectTarget.currency} ${Number(rejectTarget.amount).toFixed(2)}`},
                {label: 'Date', value: rejectTarget.expenseDate.slice(0, 10)},
              ]
            : undefined
        }
        reasonLabel="Reason for employee (optional)"
        reasonPlaceholder="Explain what needs correction"
        confirmLabel="Reject claim"
        destructive
        busy={rejectTarget != null && busyClaimId === rejectTarget.id}
        error={rejectError}
        onClose={(): void => {
          setRejectTarget(null);
          setRejectError(null);
        }}
        onConfirm={async (reason): Promise<void> => {
          if (rejectTarget == null) {
            return;
          }
          const ok = await handleDecision(rejectTarget.id, 'REJECTED', reason);
          if (ok) {
            setRejectTarget(null);
          }
        }}
      />

      {toastMessage != null && <Toast message={toastMessage} />}
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  actionRow: {
    flexDirection: 'row',
    gap: spacing.sm,
    paddingBottom: spacing.sm,
    paddingHorizontal: spacing.md,
  },
  chips: {gap: spacing.xs},
  claimBlock: {gap: spacing.xs},
  content: {
    paddingBottom: spacing['2xl'],
    width: '100%',
    maxWidth: sizes.maxContent,
    alignSelf: 'center',
  },
  flex: {flex: 1},
  form: {gap: spacing.md, paddingBottom: spacing.md},
  receipt: {gap: spacing.xs},
  heroAction: {marginTop: spacing.md},
  loansList: {gap: spacing.xs},
  loansWrap: {marginTop: spacing.md, paddingHorizontal: spacing.md},
  sheetFooter: {borderTopWidth: hairlineWidth, paddingTop: spacing.sm},
});
