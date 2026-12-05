import React, {useCallback, useEffect, useState} from 'react';
import {Pressable, RefreshControl, ScrollView, StyleSheet, TextInput, View} from 'react-native';

import {useCapability} from '../../../access/usePermission';
import {MetricCard, MetricGrid} from '../../../components/charts';
import {Panel} from '../../../components/Panel';
import {Button} from '../../../design/components/Button';
import {ListRow, SectionHeader} from '../../../design/components/ListRow';
import {ScreenState} from '../../../design/components/ScreenState';
import {Text} from '../../../design/components/Text';
import {radius, spacing, useTheme} from '../../../design/theme';
import {useScope} from '../../workspaces';
import {
  createHrmsExpenseClaim,
  decideHrmsExpenseClaim,
  fetchHrmsExpenseCategories,
  fetchHrmsExpenses,
  fetchHrmsLoans,
  type HrmsExpenseCategory,
  type HrmsExpenseClaim,
  type HrmsLoanItem,
} from '../api';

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

  const [categoryId, setCategoryId] = useState('');
  const [title, setTitle] = useState('');
  const [amount, setAmount] = useState('');
  const [expenseDate, setExpenseDate] = useState((): string => new Date().toISOString().slice(0, 10));
  const [description, setDescription] = useState('');
  const [submitting, setSubmitting] = useState(false);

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

  const handleSubmit = async (): Promise<void> => {
    const parsedAmount = Number(amount);
    if (!categoryId || title.trim() === '' || Number.isNaN(parsedAmount) || parsedAmount <= 0 || submitting) {
      setError('Please select a category, enter a title, and enter a positive amount.');
      return;
    }
    setSubmitting(true);
    setError(null);
    const trimmedDesc = description.trim();
    const res = await createHrmsExpenseClaim(scope, {
      categoryId,
      title: title.trim(),
      expenseDate,
      amount: parsedAmount,
      ...(trimmedDesc !== '' ? {description: trimmedDesc} : {}),
    });
    setSubmitting(false);
    if (res.result.ok) {
      setTitle('');
      setAmount('');
      setDescription('');
      await load();
    } else {
      setError(res.result.problem.detail ?? res.result.problem.title);
    }
  };

  const handleDecision = async (claimId: string, decision: 'APPROVED' | 'REJECTED'): Promise<void> => {
    const res = await decideHrmsExpenseClaim(scope, claimId, {decision});
    if (res.result.ok) {
      await load();
    } else {
      setError(res.result.problem.detail ?? res.result.problem.title);
    }
  };

  if (!canView) {
    return <ScreenState kind="denied" message="Expenses & reimbursements aren’t available for your role." />;
  }

  const pendingCount = claims.filter(c => c.status === 'PENDING_APPROVAL' || c.status === 'SUBMITTED').length;
  const approvedTotal = claims
    .filter(c => c.status === 'APPROVED' || c.status === 'REIMBURSED')
    .reduce((acc, c) => acc + Number(c.approvedAmount ?? c.amount ?? 0), 0);

  return (
    <ScrollView
      style={{backgroundColor: tokens.canvas}}
      contentContainerStyle={styles.content}
      refreshControl={<RefreshControl refreshing={loading} onRefresh={(): void => { void load(); }} tintColor={tokens.textMuted} />}
    >
      {error != null && (
        <Panel title="Expenses notice">
          <Text variant="bodySm" color="secondary">
            {error}
          </Text>
        </Panel>
      )}

      <Panel title="Reimbursements & loans">
        <MetricGrid>
          <MetricCard label="Claims" value={String(claims.length)} />
          <MetricCard label="Pending" value={String(pendingCount)} />
          <MetricCard label="Approved" value={approvedTotal.toFixed(0)} />
          <MetricCard label="Active loans" value={String(loans.filter(l => l.status === 'ACTIVE').length)} />
        </MetricGrid>
      </Panel>

      {canApply && categories.length > 0 && (
        <Panel title="Submit expense claim">
          <View style={styles.form}>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
              {categories.map(cat => {
                const active = categoryId === cat.id;
                return (
                  <Pressable
                    key={cat.id}
                    onPress={(): void => setCategoryId(cat.id)}
                    style={[
                      styles.chip,
                      {
                        backgroundColor: active ? tokens.brandPrimary : tokens.surface,
                        borderColor: active ? tokens.brandPrimary : tokens.borderDefault,
                      },
                    ]}
                  >
                    <Text variant="caption" color={active ? 'inverse' : 'secondary'}>
                      {cat.name}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>
            <TextInput
              value={title}
              onChangeText={setTitle}
              placeholder="Expense title (e.g. Client flight)"
              placeholderTextColor={tokens.textMuted}
              style={[styles.input, {backgroundColor: tokens.surface, borderColor: tokens.borderDefault, color: tokens.textPrimary}]}
            />
            <TextInput
              value={amount}
              onChangeText={setAmount}
              keyboardType="decimal-pad"
              placeholder="Amount"
              placeholderTextColor={tokens.textMuted}
              style={[styles.input, {backgroundColor: tokens.surface, borderColor: tokens.borderDefault, color: tokens.textPrimary}]}
            />
            <TextInput
              value={expenseDate}
              onChangeText={setExpenseDate}
              placeholder="Expense date YYYY-MM-DD"
              placeholderTextColor={tokens.textMuted}
              style={[styles.input, {backgroundColor: tokens.surface, borderColor: tokens.borderDefault, color: tokens.textPrimary}]}
            />
            <TextInput
              value={description}
              onChangeText={setDescription}
              placeholder="Notes (optional)"
              placeholderTextColor={tokens.textMuted}
              style={[styles.input, {backgroundColor: tokens.surface, borderColor: tokens.borderDefault, color: tokens.textPrimary}]}
            />
            <Button label={submitting ? 'Submitting...' : 'Submit claim'} onPress={(): void => { void handleSubmit(); }} />
          </View>
        </Panel>
      )}

      <SectionHeader title={`Expense claims (${claims.length})`} />
      {!loading && claims.length === 0 ? (
        <ScreenState kind="empty" message="No expense claims submitted yet." />
      ) : (
        claims.map(claim => (
          <View key={claim.id}>
            <ListRow
              title={`${claim.title} (${claim.currency} ${Number(claim.amount).toFixed(2)})`}
              subtitle={`${claim.employee?.fullName ?? 'Employee'} · ${claim.category?.name ?? 'General'} · ${claim.expenseDate.slice(0, 10)}`}
              meta={claim.status}
            />
            {canApprove && (claim.status === 'PENDING_APPROVAL' || claim.status === 'SUBMITTED') && (
              <View style={styles.actionRow}>
                <Button
                  label="Approve"
                  onPress={(): void => {
                    void handleDecision(claim.id, 'APPROVED');
                  }}
                />
                <Button
                  label="Reject"
                  onPress={(): void => {
                    void handleDecision(claim.id, 'REJECTED');
                  }}
                />
              </View>
            )}
          </View>
        ))
      )}

      {loans.length > 0 && (
        <View style={styles.section}>
          <SectionHeader title={`Advances & loans (${loans.length})`} />
          {loans.map(loan => (
            <ListRow
              key={loan.id}
              title={`${loan.loanNumber} · ${loan.loanType}`}
              subtitle={`${loan.employee?.fullName ?? 'Employee'} · EMI ${Number(loan.installmentAmount).toFixed(2)} (${loan.installmentsCount} mo)`}
              meta={`Bal ${Number(loan.outstandingBalance).toFixed(2)}`}
            />
          ))}
        </View>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  actionRow: {
    flexDirection: 'row',
    gap: spacing.xs,
    paddingBottom: spacing.sm,
    paddingHorizontal: spacing.md,
  },
  chip: {
    borderRadius: radius.md,
    borderWidth: 1,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xs,
  },
  chips: {gap: spacing.xs},
  content: {paddingBottom: spacing['2xl']},
  form: {gap: spacing.sm},
  input: {
    borderRadius: radius.sm,
    borderWidth: 1,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xs,
  },
  section: {marginTop: spacing.sm},
});
