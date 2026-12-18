'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Download, Eye, FileSpreadsheet, Plus, Receipt } from 'lucide-react';
import { myWorkplaceApi } from '@/lib/api/my-workplace.api';
import { ExpenseReceiptAiPanel } from '@/components/hrms/ExpenseReceiptAiPanel';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import { Button } from '@/components/ui/Button';

export function MyWorkplacePayBenefitsPanel({
  workspaceId,
  section,
  canSubmitExpense,
}: {
  workspaceId: string;
  section: 'payslips' | 'expenses';
  canSubmitExpense: boolean;
}) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Payslips + Tax state
  const [payslips, setPayslips] = useState<any[]>([]);
  const [selectedSlip, setSelectedSlip] = useState<any>(null);
  const [taxDecls, setTaxDecls] = useState<any[]>([]);
  const [fiscalYear, setFiscalYear] = useState('2026-27');
  const [taxRegime, setTaxRegime] = useState<'NEW_REGIME' | 'OLD_REGIME'>('NEW_REGIME');
  const [sec80C, setSec80C] = useState('0');

  // Expenses state
  const { hasPermission } = useWorkspace();
  const [expensesData, setExpensesData] = useState<any>(null);
  const [catId, setCatId] = useState('');
  const [expTitle, setExpTitle] = useState('');
  const [expAmount, setExpAmount] = useState('');
  const [expDate, setExpDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [expMerchant, setExpMerchant] = useState('');
  const [mwReceiptFile, setMwReceiptFile] = useState<File | null>(null);
  const [mwAiExtracted, setMwAiExtracted] = useState(false);
  const [mwAiVerified, setMwAiVerified] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      if (section === 'payslips') {
        const [slips, decls] = await Promise.all([
          myWorkplaceApi.listPayslips(workspaceId),
          myWorkplaceApi.listTaxDeclarations(workspaceId),
        ]);
        setPayslips(slips.items || []);
        setTaxDecls(decls || []);
      } else {
        const res = await myWorkplaceApi.listExpenses(workspaceId);
        setExpensesData(res);
        if (res.categories?.[0]?.id && !catId) setCatId(res.categories[0].id);
      }
    } catch (e: any) {
      setError(e?.message || `Unable to load ${section}.`);
    } finally {
      setLoading(false);
    }
  }, [workspaceId, section, catId]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleInspectPayslip = async (id: string) => {
    setError(null);
    try {
      const detail = await myWorkplaceApi.getPayslipDetail(workspaceId, id);
      setSelectedSlip(detail);
    } catch (e: any) {
      setError(e?.message || 'Unable to inspect payslip.');
    }
  };

  const handleDownloadPdf = async (p: any) => {
    setError(null);
    try {
      await myWorkplaceApi.downloadPayslipPdf(workspaceId, p.id, p.payslipNumber);
    } catch (e: any) {
      setError(e?.message || 'Unable to download payslip PDF.');
    }
  };

  const handleSubmitTax = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await myWorkplaceApi.upsertTaxDeclaration(workspaceId, {
        fiscalYear,
        taxRegime,
        declarations: { section80C: Number(sec80C) || 0 },
        totalDeclaredAmount: Number(sec80C) || 0,
      });
      setNotice('Tax declaration submitted.');
      await load();
    } catch (e: any) {
      setError(e?.message || 'Unable to submit tax declaration.');
    } finally {
      setBusy(false);
    }
  };

  const handleCreateExpense = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!catId || !expTitle.trim() || !expAmount) return;
    if (mwAiExtracted && !mwAiVerified) {
      setError('Review and confirm the AI-extracted receipt fields before submitting.');
      return;
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await myWorkplaceApi.createExpense(workspaceId, {
        categoryId: catId,
        title: expTitle.trim(),
        amount: Number(expAmount),
        expenseDate: expDate,
        merchant: expMerchant.trim() || undefined,
      });
      setExpTitle('');
      setExpAmount('');
      setExpMerchant('');
      setMwReceiptFile(null);
      setMwAiExtracted(false);
      setMwAiVerified(false);
      setNotice('Expense claim submitted for approval.');
      await load();
    } catch (e: any) {
      setError(e?.message || 'Unable to submit expense claim.');
    } finally {
      setBusy(false);
    }
  };

  if (loading) {
    return <div className="rounded-2xl border border-border bg-card p-6 text-sm text-muted-foreground">Loading...</div>;
  }

  return (
    <div className="space-y-5">
      {notice && (
        <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-2.5 text-xs font-medium text-emerald-700 dark:text-emerald-300">
          {notice}
        </div>
      )}
      {error && (
        <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-2.5 text-xs font-medium text-rose-600">
          {error}
        </div>
      )}

      {section === 'payslips' && (
        <>
          <section className="rounded-2xl border border-border bg-card p-5 space-y-4">
            <h3 className="text-sm font-semibold flex items-center gap-2">
              <FileSpreadsheet className="h-4 w-4 text-primary" />
              My Published Payslips
            </h3>
            {!payslips.length ? (
              <p className="text-xs text-muted-foreground">No published payslips are available yet.</p>
            ) : (
              <div className="divide-y divide-border rounded-xl border border-border text-xs">
                {payslips.map((p) => (
                  <div key={p.id} className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
                    <div>
                      <div className="flex flex-wrap items-center gap-1.5 font-semibold text-foreground">
                        <span>{p.payslipNumber} · Period {p.periodKey}</span>
                        {p.runType && (
                          <span className="rounded border border-border px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
                            {String(p.runType).replace(/_/g, ' ')}
                          </span>
                        )}
                        {p.runNumber && (
                          <span className="font-mono text-[10px] text-muted-foreground">{p.runNumber}</span>
                        )}
                        {(p.isReversed || p.runStatus === 'REVERSED') && (
                          <span className="rounded bg-destructive/10 px-1.5 py-0.5 text-[10px] font-medium text-destructive">
                            Reversed
                          </span>
                        )}
                      </div>
                      <div className="text-muted-foreground">
                        Gross: {p.currency} {p.grossPay} · Deductions: {p.currency} {p.totalDeductions} · Net Pay:{' '}
                        <span className="font-semibold text-foreground">{p.currency} {p.netPay}</span>
                      </div>
                    </div>
                    <div className="flex gap-2">
                      <Button type="button" size="sm" variant="secondary" onClick={() => void handleInspectPayslip(p.id)}>
                        <Eye className="mr-1 h-3.5 w-3.5" /> View
                      </Button>
                      <Button type="button" size="sm" onClick={() => void handleDownloadPdf(p)}>
                        <Download className="mr-1 h-3.5 w-3.5" /> PDF
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {selectedSlip && (
              <div className="rounded-xl border border-primary/30 bg-primary/5 p-4 text-xs space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-foreground">
                    Breakdown: {selectedSlip.payslipNumber} ({selectedSlip.periodKey})
                  </span>
                  <button
                    type="button"
                    onClick={() => setSelectedSlip(null)}
                    className="text-muted-foreground hover:text-foreground"
                  >
                    Close
                  </button>
                </div>
                <div className="grid grid-cols-3 gap-2">
                  <div>Gross: {selectedSlip.currency} {selectedSlip.grossPay}</div>
                  <div>Deductions: {selectedSlip.currency} {selectedSlip.totalDeductions}</div>
                  <div className="font-bold">Net: {selectedSlip.currency} {selectedSlip.netPay}</div>
                </div>
              </div>
            )}
          </section>

          <section className="rounded-2xl border border-border bg-card p-5 space-y-4">
            <h4 className="text-xs font-semibold text-foreground">My Tax Declaration</h4>
            <form onSubmit={handleSubmitTax} className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div>
                <label htmlFor="mw-fy" className="block text-xs font-medium text-foreground">Fiscal Year</label>
                <input
                  id="mw-fy"
                  value={fiscalYear}
                  onChange={(e) => setFiscalYear(e.target.value)}
                  required
                  className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2 text-xs"
                />
              </div>
              <div>
                <label htmlFor="mw-regime" className="block text-xs font-medium text-foreground">Tax Regime</label>
                <select
                  id="mw-regime"
                  value={taxRegime}
                  onChange={(e) => setTaxRegime(e.target.value as any)}
                  className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2 text-xs"
                >
                  <option value="NEW_REGIME">New Regime</option>
                  <option value="OLD_REGIME">Old Regime</option>
                </select>
              </div>
              <div>
                <label htmlFor="mw-80c" className="block text-xs font-medium text-foreground">Declared Exemption Total</label>
                <input
                  id="mw-80c"
                  type="number"
                  min={0}
                  value={sec80C}
                  onChange={(e) => setSec80C(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2 text-xs"
                />
              </div>
              <div className="sm:col-span-3 flex justify-end">
                <Button type="submit" size="sm" loading={busy}>Submit Tax Declaration</Button>
              </div>
            </form>
            {taxDecls.length > 0 && (
              <div className="divide-y divide-border text-xs">
                {taxDecls.map((td) => (
                  <div key={td.id} className="flex items-center justify-between py-2">
                    <span>{td.fiscalYear} · {td.taxRegime} · {td.totalDeclaredAmount}</span>
                    <span className="rounded bg-muted px-2 py-0.5 text-[11px]">{td.status}</span>
                  </div>
                ))}
              </div>
            )}
          </section>
        </>
      )}

      {section === 'expenses' && (
        <>
          {canSubmitExpense && (
            <form onSubmit={handleCreateExpense} className="rounded-2xl border border-border bg-card p-5 space-y-3">
              <h3 className="text-sm font-semibold flex items-center gap-2">
                <Plus className="h-4 w-4 text-primary" />
                Submit Expense Claim
              </h3>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="mw-exp-cat" className="block text-xs font-medium text-foreground">Category</label>
                  <select
                    id="mw-exp-cat"
                    value={catId}
                    onChange={(e) => setCatId(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2 text-xs"
                  >
                    {(expensesData?.categories || []).map((c: any) => (
                      <option key={c.id} value={c.id}>{c.name}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="mw-exp-title" className="block text-xs font-medium text-foreground">Expense Title</label>
                  <input
                    id="mw-exp-title"
                    value={expTitle}
                    onChange={(e) => setExpTitle(e.target.value)}
                    required
                    className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2 text-xs"
                  />
                </div>
                <div>
                  <label htmlFor="mw-exp-amount" className="block text-xs font-medium text-foreground">Amount</label>
                  <input
                    id="mw-exp-amount"
                    type="number"
                    min="0.01"
                    step="0.01"
                    value={expAmount}
                    onChange={(e) => setExpAmount(e.target.value)}
                    required
                    className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2 text-xs"
                  />
                </div>
                <div>
                  <label htmlFor="mw-exp-date" className="block text-xs font-medium text-foreground">Expense Date</label>
                  <input
                    id="mw-exp-date"
                    type="date"
                    value={expDate}
                    onChange={(e) => setExpDate(e.target.value)}
                    required
                    className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2 text-xs"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label htmlFor="mw-exp-merchant" className="block text-xs font-medium text-foreground">Merchant / Notes</label>
                  <input
                    id="mw-exp-merchant"
                    value={expMerchant}
                    onChange={(e) => setExpMerchant(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2 text-xs"
                  />
                </div>
              </div>
              {hasPermission('ai.use') && (hasPermission('hrms.expenses.apply') || hasPermission('hrms.payroll.prepare')) && (
                <ExpenseReceiptAiPanel
                  workspaceId={workspaceId}
                  inputId="mw-exp-receipt"
                  receiptFile={mwReceiptFile}
                  allowAttachmentNotice="Extract editable claim fields from a receipt photo (JPEG, PNG, WebP). Self-service workplace submits field values only; upload receipt files to store on Payroll or My HR Portal."
                  onSelectReceiptFile={(f) => {
                    setMwReceiptFile(f);
                    if (!f) {
                      setMwAiExtracted(false);
                      setMwAiVerified(false);
                    }
                  }}
                  hasExtractedDraft={mwAiExtracted}
                  verifiedChecked={mwAiVerified}
                  onVerifiedChange={setMwAiVerified}
                  onDraftExtracted={() => setMwAiExtracted(true)}
                  onApplyDraft={(draft) => {
                    if (draft.title) setExpTitle(draft.title);
                    if (draft.expenseDate) setExpDate(draft.expenseDate);
                    if (draft.amount) setExpAmount(draft.amount);
                    if (draft.categoryId) setCatId(draft.categoryId);
                    if (draft.description) setExpMerchant(draft.description);
                  }}
                />
              )}
              <div className="flex justify-end">
                <Button type="submit" size="sm" loading={busy} disabled={mwAiExtracted && !mwAiVerified}>
                  Submit Expense
                </Button>
              </div>
            </form>
          )}

          <section className="rounded-2xl border border-border bg-card p-5 space-y-3">
            <h4 className="text-xs font-semibold text-foreground flex items-center gap-2">
              <Receipt className="h-3.5 w-3.5" /> My Expense Claims
            </h4>
            {!expensesData?.claims?.length ? (
              <p className="text-xs text-muted-foreground">No expense claims filed.</p>
            ) : (
              <div className="divide-y divide-border text-xs">
                {expensesData.claims.map((c: any) => (
                  <div key={c.id} className="flex items-center justify-between py-2.5">
                    <div>
                      <div className="font-semibold text-foreground">{c.claimNumber} · {c.title}</div>
                      <div className="text-muted-foreground">{c.category?.name} · {String(c.expenseDate).slice(0, 10)}</div>
                    </div>
                    <div className="text-right">
                      <div className="font-semibold text-foreground">{c.currency} {c.amount}</div>
                      <span className="rounded bg-muted px-2 py-0.5 text-[11px]">{c.status}</span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          {Array.isArray(expensesData?.benefits) && expensesData.benefits.length > 0 && (
            <section className="rounded-2xl border border-border bg-card p-5 space-y-2">
              <h4 className="text-xs font-semibold text-foreground">My Enrolled Benefits</h4>
              <div className="divide-y divide-border text-xs">
                {expensesData.benefits.map((b: any) => (
                  <div key={b.id} className="flex items-center justify-between py-2">
                    <div>
                      <div className="font-medium text-foreground">{b.benefitPlan?.name}</div>
                      <div className="text-muted-foreground">{b.benefitPlan?.benefitType} · {b.benefitPlan?.providerName || 'Employer'}</div>
                    </div>
                    <span className="rounded bg-muted px-2 py-0.5 text-[11px]">{b.status}</span>
                  </div>
                ))}
              </div>
            </section>
          )}
        </>
      )}
    </div>
  );
}
