'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Check, HeartHandshake, Landmark, Plus, Receipt, RefreshCw, X } from 'lucide-react';
import { useAuth } from '@/lib/auth/AuthContext';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import { hrmsPayrollApi } from '@/lib/api/hrms-payroll.api';
import { ExpenseReceiptAiPanel } from '@/components/hrms/ExpenseReceiptAiPanel';
import { HrmsPageHeader } from '@/components/hrms/HrmsShell';
import {
  NativeModalDialog,
  PayrollStatusBadge,
  PayrollSubNav,
  formatMoneyDisplay,
} from '@/components/hrms/PayrollSubNav';

export default function PayrollExpensesBenefitsPage() {
  const { user } = useAuth();
  const { activeWorkspaceId, hasPermission } = useWorkspace();
  const [tab, setTab] = useState<'expenses' | 'loans' | 'benefits'>('expenses');
  const [categories, setCategories] = useState<any[]>([]);
  const [claims, setClaims] = useState<any[]>([]);
  const [loans, setLoans] = useState<any[]>([]);
  const [benefits, setBenefits] = useState<{ plans: any[]; enrollments: any[] }>({ plans: [], enrollments: [] });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // Expense modal
  const [expOpen, setExpOpen] = useState(false);
  const [expForm, setExpForm] = useState({
    categoryId: '',
    title: '',
    description: '',
    expenseDate: new Date().toISOString().slice(0, 10),
    amount: '',
    payoutMode: 'PAYROLL',
  });
  const [receiptFile, setReceiptFile] = useState<File | null>(null);
  const [expAiExtracted, setExpAiExtracted] = useState(false);
  const [expAiVerified, setExpAiVerified] = useState(false);

  // Loan modal
  const [loanOpen, setLoanOpen] = useState(false);
  const [loanForm, setLoanForm] = useState({
    loanType: 'SALARY_ADVANCE',
    title: '',
    reason: '',
    principalAmount: '',
    interestRateAnnualPct: '0',
    interestMethod: 'ZERO',
    installmentCount: '3',
    repaymentStartPeriod: new Date().toISOString().slice(0, 7),
  });

  // Benefit plan modal
  const [planOpen, setPlanOpen] = useState(false);
  const [planForm, setPlanForm] = useState({
    code: '',
    name: '',
    benefitType: 'HEALTH_INSURANCE',
    providerName: '',
    employerMonthlyCost: '2500',
    employeeMonthlyDeduction: '500',
    coverageAmount: '500000',
  });

  const load = useCallback(async () => {
    if (!activeWorkspaceId) return;
    setLoading(true);
    setError(null);
    try {
      const [cats, cls, lns, bens] = await Promise.all([
        hrmsPayrollApi.listExpenseCategories(activeWorkspaceId),
        hrmsPayrollApi.listExpenses(activeWorkspaceId),
        hrmsPayrollApi.listLoans(activeWorkspaceId),
        hrmsPayrollApi.listBenefits(activeWorkspaceId),
      ]);
      setCategories(cats);
      setClaims(cls);
      setLoans(lns);
      setBenefits(bens);
      if (cats.length > 0 && !expForm.categoryId) {
        setExpForm((f) => ({ ...f, categoryId: cats[0].id }));
      }
    } catch (e: any) {
      setError(e?.message || 'Unable to load expenses, loans, and benefits');
    } finally {
      setLoading(false);
    }
  }, [activeWorkspaceId, expForm.categoryId]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleSubmitExpense = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeWorkspaceId) return;
    if (expAiExtracted && !expAiVerified) {
      setError('Review and confirm the AI-extracted receipt fields before submitting.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await hrmsPayrollApi.createExpenseClaim(
        activeWorkspaceId,
        {
          categoryId: expForm.categoryId,
          title: expForm.title,
          description: expForm.description,
          expenseDate: expForm.expenseDate,
          amount: Number(expForm.amount),
          payoutMode: expForm.payoutMode,
        },
        receiptFile,
      );
      setExpOpen(false);
      setReceiptFile(null);
      setExpAiExtracted(false);
      setExpAiVerified(false);
      setExpForm((f) => ({ ...f, title: '', description: '', amount: '' }));
      await load();
    } catch (e: any) {
      setError(e?.message || 'Unable to submit expense claim');
    } finally {
      setSaving(false);
    }
  };

  const handleSubmitLoan = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeWorkspaceId) return;
    setSaving(true);
    setError(null);
    try {
      await hrmsPayrollApi.createLoan(activeWorkspaceId, {
        ...loanForm,
        principalAmount: Number(loanForm.principalAmount),
        interestRateAnnualPct: Number(loanForm.interestRateAnnualPct) || 0,
        installmentCount: Number(loanForm.installmentCount) || 1,
      });
      setLoanOpen(false);
      await load();
    } catch (e: any) {
      setError(e?.message || 'Unable to submit loan/advance request');
    } finally {
      setSaving(false);
    }
  };

  const handleCreateBenefitPlan = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeWorkspaceId) return;
    setSaving(true);
    setError(null);
    try {
      await hrmsPayrollApi.upsertBenefitPlan(activeWorkspaceId, {
        ...planForm,
        employerMonthlyCost: Number(planForm.employerMonthlyCost) || 0,
        employeeMonthlyDeduction: Number(planForm.employeeMonthlyDeduction) || 0,
        coverageAmount: Number(planForm.coverageAmount) || null,
      });
      setPlanOpen(false);
      await load();
    } catch (e: any) {
      setError(e?.message || 'Unable to save benefit plan');
    } finally {
      setSaving(false);
    }
  };

  const handleDecideClaim = async (claim: any, decision: 'APPROVED' | 'REJECTED') => {
    if (!activeWorkspaceId) return;
    setError(null);
    try {
      await hrmsPayrollApi.decideExpense(activeWorkspaceId, claim.id, {
        decision,
        expectedAmount: Number(claim.amount),
        expectedReviewHash: claim.reviewPayloadHash || undefined,
      });
      await load();
    } catch (e: any) {
      setError(e?.message || 'Unable to update expense claim');
    }
  };

  const handleDecideLoan = async (loan: any, decision: 'APPROVED' | 'REJECTED') => {
    if (!activeWorkspaceId) return;
    setError(null);
    try {
      await hrmsPayrollApi.decideLoan(activeWorkspaceId, loan.id, {
        decision,
        expectedReviewHash: loan.reviewPayloadHash || undefined,
      });
      await load();
    } catch (e: any) {
      setError(e?.message || 'Unable to decide loan request');
    }
  };

  const handleDecideBenefit = async (enrollment: any, decision: 'APPROVED' | 'REJECTED') => {
    if (!activeWorkspaceId) return;
    setError(null);
    try {
      await hrmsPayrollApi.decideBenefitEnrollment(activeWorkspaceId, enrollment.id, { decision });
      await load();
    } catch (e: any) {
      setError(e?.message || 'Unable to decide benefit enrollment');
    }
  };

  const canApproveExpense = hasPermission('hrms.expenses.approve') || hasPermission('hrms.payroll.approve');
  const canManageLoans = hasPermission('hrms.loans.manage') || hasPermission('hrms.payroll.approve');

  return (
    <div className="mx-auto max-w-[1440px] space-y-6 px-6 py-6">
      <HrmsPageHeader
        title="Expenses, loans &amp; benefits"
        subtitle="Reimbursement claims with receipts, salary advances, installment loans, and employee benefit enrollments"
        actions={
          <>
            <button type="button" onClick={() => void load()} className="inline-flex h-9 items-center gap-2 rounded-lg border border-border bg-surface px-3 text-sm font-medium text-foreground hover:bg-surface-hover">
              <RefreshCw className="h-4 w-4 text-muted-foreground" strokeWidth={1.5} />
              <span>Refresh</span>
            </button>
            {tab === 'expenses' && (
              <button type="button" onClick={() => setExpOpen(true)} className="inline-flex h-9 items-center gap-2 rounded-lg bg-primary px-3.5 text-sm font-medium text-primary-foreground hover:bg-primary-hover">
                <Plus className="h-4 w-4" strokeWidth={1.5} />
                <span>Submit claim</span>
              </button>
            )}
            {tab === 'loans' && (
              <button type="button" onClick={() => setLoanOpen(true)} className="inline-flex h-9 items-center gap-2 rounded-lg bg-primary px-3.5 text-sm font-medium text-primary-foreground hover:bg-primary-hover">
                <Plus className="h-4 w-4" strokeWidth={1.5} />
                <span>Request advance / loan</span>
              </button>
            )}
            {tab === 'benefits' && canManageLoans && (
              <button type="button" onClick={() => setPlanOpen(true)} className="inline-flex h-9 items-center gap-2 rounded-lg bg-primary px-3.5 text-sm font-medium text-primary-foreground hover:bg-primary-hover">
                <Plus className="h-4 w-4" strokeWidth={1.5} />
                <span>New benefit plan</span>
              </button>
            )}
          </>
        }
      />

      <PayrollSubNav />

      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={() => setTab('expenses')} className={`inline-flex h-8 items-center gap-2 rounded-lg border px-3 text-xs font-medium ${tab === 'expenses' ? 'border-foreground bg-foreground text-background' : 'border-border bg-surface text-muted-foreground hover:text-foreground'}`}>
          <Receipt className="h-4 w-4" strokeWidth={1.5} /><span>Expense claims ({claims.length})</span>
        </button>
        <button type="button" onClick={() => setTab('loans')} className={`inline-flex h-8 items-center gap-2 rounded-lg border px-3 text-xs font-medium ${tab === 'loans' ? 'border-foreground bg-foreground text-background' : 'border-border bg-surface text-muted-foreground hover:text-foreground'}`}>
          <Landmark className="h-4 w-4" strokeWidth={1.5} /><span>Advances &amp; loans ({loans.length})</span>
        </button>
        <button type="button" onClick={() => setTab('benefits')} className={`inline-flex h-8 items-center gap-2 rounded-lg border px-3 text-xs font-medium ${tab === 'benefits' ? 'border-foreground bg-foreground text-background' : 'border-border bg-surface text-muted-foreground hover:text-foreground'}`}>
          <HeartHandshake className="h-4 w-4" strokeWidth={1.5} /><span>Benefits ({benefits.plans.length})</span>
        </button>
      </div>

      {error && <div role="alert" className="rounded-xl border border-destructive/30 bg-surface p-4 text-sm text-destructive">{error}</div>}

      {!loading && tab === 'expenses' && (
        <section className="rounded-xl border border-border bg-surface">
          <div tabIndex={0} role="region" aria-label="Expense claims" className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-xs">
              <thead className="sticky top-0 border-b border-border bg-muted/40 text-muted-foreground">
                <tr>
                  <th scope="col" className="px-5 py-3 font-medium">Claim #</th>
                  <th scope="col" className="px-4 py-3 font-medium">Employee</th>
                  <th scope="col" className="px-4 py-3 font-medium">Category &amp; description</th>
                  <th scope="col" className="px-4 py-3 font-medium">Date</th>
                  <th scope="col" className="px-4 py-3 text-right font-medium">Amount</th>
                  <th scope="col" className="px-4 py-3 font-medium">Status</th>
                  <th scope="col" className="px-5 py-3 text-right font-medium">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {claims.length === 0 ? (
                  <tr><td colSpan={7} className="px-5 py-8 text-center text-muted-foreground">No expense claims found.</td></tr>
                ) : (
                  claims.map((c) => (
                    <tr key={c.id} className="hover:bg-surface-hover/50">
                      <th scope="row" className="px-5 py-3 font-mono font-medium text-foreground">{c.claimNumber}</th>
                      <td className="px-4 py-3 text-foreground">{c.employee?.fullName}</td>
                      <td className="px-4 py-3">
                        <p className="font-medium text-foreground">{c.title}</p>
                        <p className="text-[11px] text-muted-foreground">{c.category?.name} · {c.payoutMode}</p>
                      </td>
                      <td className="px-4 py-3 font-mono text-muted-foreground tabular-nums">{String(c.expenseDate).slice(0, 10)}</td>
                      <td className="px-4 py-3 text-right font-mono font-medium text-foreground tabular-nums">{formatMoneyDisplay(c.amount, c.currency)}</td>
                      <td className="px-4 py-3">
                        <PayrollStatusBadge status={c.reimbursementStatus || c.status} />
                      </td>
                      <td className="px-5 py-3 text-right">
                        {canApproveExpense && c.status === 'PENDING_APPROVAL' && (
                          user?.id && c.employee?.userId === user.id ? (
                            <span className="text-[11px] text-muted-foreground" title="Maker-checker policy prevents self-approval.">
                              Independent reviewer required
                            </span>
                          ) : (
                            <div className="inline-flex gap-1.5">
                              <button type="button" onClick={() => void handleDecideClaim(c, 'APPROVED')} className="inline-flex h-7 items-center gap-1 rounded bg-emerald-600 px-2 text-[11px] font-medium text-white hover:bg-emerald-700"><Check className="h-3.5 w-3.5" />Approve</button>
                              <button type="button" onClick={() => void handleDecideClaim(c, 'REJECTED')} className="inline-flex h-7 items-center gap-1 rounded border border-border px-2 text-[11px] text-destructive hover:bg-surface-hover"><X className="h-3.5 w-3.5" />Reject</button>
                            </div>
                          )
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {!loading && tab === 'loans' && (
        <section className="rounded-xl border border-border bg-surface">
          <div tabIndex={0} role="region" aria-label="Employee loans and advances" className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-xs">
              <thead className="sticky top-0 border-b border-border bg-muted/40 text-muted-foreground">
                <tr>
                  <th scope="col" className="px-5 py-3 font-medium">Loan #</th>
                  <th scope="col" className="px-4 py-3 font-medium">Employee</th>
                  <th scope="col" className="px-4 py-3 font-medium">Type &amp; term</th>
                  <th scope="col" className="px-4 py-3 text-right font-medium">Principal</th>
                  <th scope="col" className="px-4 py-3 text-right font-medium">EMI</th>
                  <th scope="col" className="px-4 py-3 text-right font-medium">Outstanding</th>
                  <th scope="col" className="px-4 py-3 font-medium">Status</th>
                  <th scope="col" className="px-5 py-3 text-right font-medium">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {loans.length === 0 ? (
                  <tr><td colSpan={8} className="px-5 py-8 text-center text-muted-foreground">No salary advances or employee loans recorded.</td></tr>
                ) : (
                  loans.map((l) => (
                    <tr key={l.id} className="hover:bg-surface-hover/50">
                      <th scope="row" className="px-5 py-3 font-mono font-medium text-foreground">{l.loanNumber}</th>
                      <td className="px-4 py-3 text-foreground">{l.employee?.fullName}</td>
                      <td className="px-4 py-3 text-muted-foreground">{l.loanType.replace(/_/g, ' ')} · {l.installmentCount} mo from {l.repaymentStartPeriod}</td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums">{formatMoneyDisplay(l.principalAmount, l.currency)}</td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums">{formatMoneyDisplay(l.installmentAmount, l.currency)}</td>
                      <td className="px-4 py-3 text-right font-mono font-medium text-foreground tabular-nums">{formatMoneyDisplay(l.outstandingBalance, l.currency)}</td>
                      <td className="px-4 py-3">
                        <div className="space-y-0.5">
                          <PayrollStatusBadge status={l.status} />
                          {l.status === 'ACTIVE' && !l.disbursedAt && (
                            <p className="text-[10px] text-muted-foreground">Approved · Not yet disbursed</p>
                          )}
                        </div>
                      </td>
                      <td className="px-5 py-3 text-right">
                        {canManageLoans && l.status === 'PENDING_APPROVAL' && (
                          user?.id && l.employee?.userId === user.id ? (
                            <span className="text-[11px] text-muted-foreground">Independent reviewer required</span>
                          ) : (
                            <div className="inline-flex gap-1.5">
                              <button type="button" onClick={() => void handleDecideLoan(l, 'APPROVED')} className="inline-flex h-7 items-center gap-1 rounded bg-emerald-600 px-2 text-[11px] font-medium text-white hover:bg-emerald-700">Approve</button>
                              <button type="button" onClick={() => void handleDecideLoan(l, 'REJECTED')} className="inline-flex h-7 items-center gap-1 rounded border border-border px-2 text-[11px] text-destructive hover:bg-surface-hover">Reject</button>
                            </div>
                          )
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {!loading && tab === 'benefits' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
            {benefits.plans.length === 0 ? (
              <div className="col-span-full rounded-xl border border-dashed border-border bg-surface p-8 text-center text-sm text-muted-foreground">
                No benefit or insurance plans configured yet.
              </div>
            ) : (
              benefits.plans.map((p) => (
                <div key={p.id} className="rounded-xl border border-border bg-surface p-5 space-y-2 text-xs">
                  <div className="flex items-start justify-between">
                    <div>
                      <p className="font-mono text-muted-foreground">{p.code}</p>
                      <h3 className="text-sm font-medium text-foreground">{p.name}</h3>
                    </div>
                    <span className="text-muted-foreground">{p.benefitType.replace(/_/g, ' ')}</span>
                  </div>
                  {p.providerName && <p className="text-muted-foreground">Provider: {p.providerName}</p>}
                  <div className="grid grid-cols-2 gap-2 border-t border-border pt-2 font-mono tabular-nums">
                    <div><p className="font-sans text-muted-foreground">Employer / mo</p><p className="text-foreground">{formatMoneyDisplay(p.employerMonthlyCost, p.currency)}</p></div>
                    <div><p className="font-sans text-muted-foreground">Employee / mo</p><p className="text-foreground">{formatMoneyDisplay(p.employeeMonthlyDeduction, p.currency)}</p></div>
                  </div>
                </div>
              ))
            )}
          </div>

          {benefits.enrollments.some((en) => en.status === 'PENDING_APPROVAL') && (
            <section className="rounded-xl border border-border bg-surface p-4 space-y-2 text-xs">
              <h3 className="font-semibold text-foreground">Pending benefit enrollment approvals</h3>
              <div className="divide-y divide-border">
                {benefits.enrollments
                  .filter((en) => en.status === 'PENDING_APPROVAL')
                  .map((en) => {
                    const isMaker = Boolean(user?.id && (en.requestedById === user.id || en.employee?.userId === user.id));
                    return (
                      <div key={en.id} className="flex items-center justify-between py-2">
                        <div>
                          <p className="font-medium text-foreground">{en.employee?.fullName} · {en.benefitPlan?.name}</p>
                          <p className="text-[11px] text-muted-foreground">Employer {formatMoneyDisplay(en.employerMonthlyAmount)} · Employee {formatMoneyDisplay(en.employeeMonthlyDeduction)}</p>
                        </div>
                        <div className="flex items-center gap-2">
                          <PayrollStatusBadge status={en.status} />
                          {canManageLoans && (
                            isMaker ? (
                              <span className="text-[11px] text-muted-foreground">Independent reviewer required</span>
                            ) : (
                              <div className="inline-flex gap-1.5">
                                <button type="button" onClick={() => void handleDecideBenefit(en, 'APPROVED')} className="inline-flex h-7 items-center gap-1 rounded bg-emerald-600 px-2 text-[11px] font-medium text-white hover:bg-emerald-700">Approve</button>
                                <button type="button" onClick={() => void handleDecideBenefit(en, 'REJECTED')} className="inline-flex h-7 items-center gap-1 rounded border border-border px-2 text-[11px] text-destructive hover:bg-surface-hover">Reject</button>
                              </div>
                            )
                          )}
                        </div>
                      </div>
                    );
                  })}
              </div>
            </section>
          )}
        </div>
      )}

      <NativeModalDialog open={expOpen} title="Submit expense claim" subtitle="Approved payroll-mode reimbursements are automatically included in the next payroll run." onClose={() => setExpOpen(false)}>
        <form onSubmit={handleSubmitExpense} className="space-y-4">
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label htmlFor="ex-cat" className="block text-xs font-medium text-foreground">Category *</label>
              <select id="ex-cat" required value={expForm.categoryId} onChange={(e) => setExpForm((f) => ({ ...f, categoryId: e.target.value }))} className="mt-1 h-10 w-full rounded-lg border border-border bg-background px-3 text-sm">
                {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </div>
            <div>
              <label htmlFor="ex-date" className="block text-xs font-medium text-foreground">Expense date *</label>
              <input id="ex-date" type="date" required value={expForm.expenseDate} onChange={(e) => setExpForm((f) => ({ ...f, expenseDate: e.target.value }))} className="mt-1 h-10 w-full rounded-lg border border-border bg-background px-3 text-sm" />
            </div>
          </div>
          <div>
            <label htmlFor="ex-title" className="block text-xs font-medium text-foreground">Title *</label>
            <input id="ex-title" required value={expForm.title} onChange={(e) => setExpForm((f) => ({ ...f, title: e.target.value }))} placeholder="Client site travel flight" className="mt-1 h-10 w-full rounded-lg border border-border bg-background px-3 text-sm" />
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label htmlFor="ex-amt" className="block text-xs font-medium text-foreground">Amount *</label>
              <input id="ex-amt" type="text" inputMode="decimal" required value={expForm.amount} onChange={(e) => setExpForm((f) => ({ ...f, amount: e.target.value }))} className="mt-1 h-10 w-full rounded-lg border border-border bg-background px-3 font-mono text-sm" />
            </div>
            <div>
              <label htmlFor="ex-desc" className="block text-xs font-medium text-foreground">Description / Merchant</label>
              <input id="ex-desc" value={expForm.description} onChange={(e) => setExpForm((f) => ({ ...f, description: e.target.value }))} placeholder="Merchant or trip detail" className="mt-1 h-10 w-full rounded-lg border border-border bg-background px-3 text-sm" />
            </div>
          </div>
          {activeWorkspaceId && hasPermission('ai.use') ? (
            <ExpenseReceiptAiPanel
              workspaceId={activeWorkspaceId}
              inputId="ex-receipt"
              receiptFile={receiptFile}
              onSelectReceiptFile={(f) => {
                setReceiptFile(f);
                if (!f) {
                  setExpAiExtracted(false);
                  setExpAiVerified(false);
                }
              }}
              hasExtractedDraft={expAiExtracted}
              verifiedChecked={expAiVerified}
              onVerifiedChange={setExpAiVerified}
              onDraftExtracted={() => setExpAiExtracted(true)}
              onApplyDraft={(draft) => {
                setExpForm((f) => ({
                  ...f,
                  ...(draft.title ? { title: draft.title } : {}),
                  ...(draft.expenseDate ? { expenseDate: draft.expenseDate } : {}),
                  ...(draft.amount ? { amount: draft.amount } : {}),
                  ...(draft.categoryId ? { categoryId: draft.categoryId } : {}),
                  ...(draft.description ? { description: draft.description } : {}),
                }));
              }}
            />
          ) : (
            <div>
              <label htmlFor="ex-receipt" className="block text-xs font-medium text-foreground">Receipt (PDF/image)</label>
              <input id="ex-receipt" type="file" accept="image/*,application/pdf" onChange={(e) => setReceiptFile(e.target.files?.[0] || null)} className="mt-1 block w-full text-xs text-muted-foreground" />
            </div>
          )}
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setExpOpen(false)} className="h-9 rounded-lg border border-border px-3.5 text-sm font-medium text-foreground hover:bg-surface-hover">Cancel</button>
            <button type="submit" disabled={saving || (expAiExtracted && !expAiVerified)} className="h-9 rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground hover:bg-primary-hover disabled:opacity-50">{saving ? 'Submitting...' : 'Submit claim'}</button>
          </div>
        </form>
      </NativeModalDialog>

      <NativeModalDialog open={loanOpen} title="Request salary advance or employee loan" subtitle="Installments are deducted automatically from finalized payroll runs once approved." onClose={() => setLoanOpen(false)}>
        <form onSubmit={handleSubmitLoan} className="space-y-4">
          <fieldset className="space-y-2">
            <legend className="text-xs font-medium text-foreground">Facility type</legend>
            <div className="flex gap-4 text-xs">
              <label className="flex items-center gap-1.5"><input type="radio" name="lType" checked={loanForm.loanType === 'SALARY_ADVANCE'} onChange={() => setLoanForm((f) => ({ ...f, loanType: 'SALARY_ADVANCE', interestMethod: 'ZERO', interestRateAnnualPct: '0' }))} /><span>Salary advance (0%)</span></label>
              <label className="flex items-center gap-1.5"><input type="radio" name="lType" checked={loanForm.loanType === 'EMPLOYEE_LOAN'} onChange={() => setLoanForm((f) => ({ ...f, loanType: 'EMPLOYEE_LOAN' }))} /><span>Employee loan</span></label>
            </div>
          </fieldset>
          <div>
            <label htmlFor="ln-title" className="block text-xs font-medium text-foreground">Purpose / title *</label>
            <input id="ln-title" required value={loanForm.title} onChange={(e) => setLoanForm((f) => ({ ...f, title: e.target.value }))} placeholder="Relocation advance" className="mt-1 h-10 w-full rounded-lg border border-border bg-background px-3 text-sm" />
          </div>
          <div className="grid grid-cols-3 gap-3">
            <div>
              <label htmlFor="ln-amt" className="block text-xs font-medium text-foreground">Principal *</label>
              <input id="ln-amt" type="text" inputMode="decimal" required value={loanForm.principalAmount} onChange={(e) => setLoanForm((f) => ({ ...f, principalAmount: e.target.value }))} className="mt-1 h-10 w-full rounded-lg border border-border bg-background px-3 font-mono text-sm" />
            </div>
            <div>
              <label htmlFor="ln-inst" className="block text-xs font-medium text-foreground">Installments *</label>
              <input id="ln-inst" type="text" inputMode="numeric" required value={loanForm.installmentCount} onChange={(e) => setLoanForm((f) => ({ ...f, installmentCount: e.target.value }))} className="mt-1 h-10 w-full rounded-lg border border-border bg-background px-3 font-mono text-sm" />
            </div>
            <div>
              <label htmlFor="ln-start" className="block text-xs font-medium text-foreground">Start YYYY-MM *</label>
              <input id="ln-start" required pattern="\d{4}-\d{2}" value={loanForm.repaymentStartPeriod} onChange={(e) => setLoanForm((f) => ({ ...f, repaymentStartPeriod: e.target.value }))} className="mt-1 h-10 w-full rounded-lg border border-border bg-background px-3 font-mono text-sm" />
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setLoanOpen(false)} className="h-9 rounded-lg border border-border px-3.5 text-sm font-medium text-foreground hover:bg-surface-hover">Cancel</button>
            <button type="submit" disabled={saving} className="h-9 rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground hover:bg-primary-hover disabled:opacity-50">{saving ? 'Submitting...' : 'Submit request'}</button>
          </div>
        </form>
      </NativeModalDialog>

      <NativeModalDialog open={planOpen} title="Create benefit or insurance plan" onClose={() => setPlanOpen(false)}>
        <form onSubmit={handleCreateBenefitPlan} className="space-y-4">
          <div className="grid grid-cols-2 gap-4">
            <div><label htmlFor="bp-code" className="block text-xs font-medium text-foreground">Code *</label><input id="bp-code" required value={planForm.code} onChange={(e) => setPlanForm((f) => ({ ...f, code: e.target.value.toUpperCase() }))} className="mt-1 h-10 w-full rounded-lg border border-border bg-background px-3 font-mono text-sm" /></div>
            <div><label htmlFor="bp-name" className="block text-xs font-medium text-foreground">Plan name *</label><input id="bp-name" required value={planForm.name} onChange={(e) => setPlanForm((f) => ({ ...f, name: e.target.value }))} className="mt-1 h-10 w-full rounded-lg border border-border bg-background px-3 text-sm" /></div>
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div><label htmlFor="bp-er" className="block text-xs font-medium text-foreground">Employer monthly cost</label><input id="bp-er" type="text" inputMode="decimal" value={planForm.employerMonthlyCost} onChange={(e) => setPlanForm((f) => ({ ...f, employerMonthlyCost: e.target.value }))} className="mt-1 h-10 w-full rounded-lg border border-border bg-background px-3 font-mono text-sm" /></div>
            <div><label htmlFor="bp-ee" className="block text-xs font-medium text-foreground">Employee monthly deduction</label><input id="bp-ee" type="text" inputMode="decimal" value={planForm.employeeMonthlyDeduction} onChange={(e) => setPlanForm((f) => ({ ...f, employeeMonthlyDeduction: e.target.value }))} className="mt-1 h-10 w-full rounded-lg border border-border bg-background px-3 font-mono text-sm" /></div>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setPlanOpen(false)} className="h-9 rounded-lg border border-border px-3.5 text-sm font-medium text-foreground hover:bg-surface-hover">Cancel</button>
            <button type="submit" disabled={saving} className="h-9 rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground hover:bg-primary-hover disabled:opacity-50">Save plan</button>
          </div>
        </form>
      </NativeModalDialog>
    </div>
  );
}
