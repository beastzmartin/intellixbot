'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Download, Eye, FileSpreadsheet, RefreshCw, ShieldCheck } from 'lucide-react';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import { hrmsPayrollApi } from '@/lib/api/hrms-payroll.api';
import { EmployeeCodeTag, HrmsPageHeader } from '@/components/hrms/HrmsShell';
import { NativeModalDialog, PayrollSubNav, formatMoneyDisplay } from '@/components/hrms/PayrollSubNav';

export default function PayrollPayslipsPage() {
  const { activeWorkspaceId, hasPermission } = useWorkspace();
  const [items, setItems] = useState<any[]>([]);
  const [selfOnly, setSelfOnly] = useState(true);
  const [mineOnlyToggle, setMineOnlyToggle] = useState(false);
  const [periodFilter, setPeriodFilter] = useState('');
  const [selected, setSelected] = useState<any | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!activeWorkspaceId) return;
    setLoading(true);
    setError(null);
    try {
      const res = await hrmsPayrollApi.listPayslips(activeWorkspaceId, {
        periodKey: periodFilter || undefined,
        mineOnly: mineOnlyToggle || undefined,
      });
      setSelfOnly(res.selfOnly);
      setItems(res.items || []);
    } catch (e: any) {
      setError(e?.message || 'Unable to load payslips');
    } finally {
      setLoading(false);
    }
  }, [activeWorkspaceId, periodFilter, mineOnlyToggle]);

  useEffect(() => {
    void load();
  }, [load]);

  const openPreview = async (payslipId: string) => {
    if (!activeWorkspaceId) return;
    try {
      const det = await hrmsPayrollApi.getPayslipDetail(activeWorkspaceId, payslipId);
      setSelected(det);
    } catch (e: any) {
      setError(e?.message || 'Unable to open payslip snapshot');
    }
  };

  const canViewAll = hasPermission('hrms.payroll.view');

  return (
    <div className="mx-auto max-w-[1440px] space-y-6 px-6 py-6">
      <HrmsPageHeader
        title="Payslips"
        subtitle={
          selfOnly
            ? 'Your published payslips, branded PDF downloads, and immutable verification snapshots'
            : 'Published & draft finalized payslips across workspace with full access & download audit trail'
        }
        actions={
          <>
            {canViewAll && (
              <button
                type="button"
                onClick={() => setMineOnlyToggle((v) => !v)}
                aria-pressed={mineOnlyToggle}
                className="inline-flex h-9 items-center rounded-lg border border-border bg-surface px-3 text-xs font-medium text-foreground hover:bg-surface-hover"
              >
                {mineOnlyToggle ? 'Showing my payslips' : 'All workspace payslips'}
              </button>
            )}
            <button type="button" onClick={() => void load()} className="inline-flex h-9 items-center gap-2 rounded-lg border border-border bg-surface px-3 text-sm font-medium text-foreground hover:bg-surface-hover">
              <RefreshCw className="h-4 w-4 text-muted-foreground" strokeWidth={1.5} />
              <span>Refresh</span>
            </button>
          </>
        }
      />

      <PayrollSubNav />

      <div className="flex flex-wrap items-center gap-3">
        <label htmlFor="ps-period" className="text-xs font-medium text-muted-foreground">Filter period (YYYY-MM)</label>
        <input
          id="ps-period"
          type="text"
          value={periodFilter}
          onChange={(e) => setPeriodFilter(e.target.value)}
          placeholder="2026-12"
          autoCorrect="off"
          spellCheck={false}
          className="h-9 w-36 rounded-lg border border-border bg-surface px-3 font-mono text-sm text-foreground"
        />
      </div>

      {error && <div role="alert" className="rounded-xl border border-destructive/30 bg-surface p-4 text-sm text-destructive">{error}</div>}

      <section className="rounded-xl border border-border bg-surface">
        <div tabIndex={0} role="region" aria-label="Payslips list" className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead className="sticky top-0 border-b border-border bg-muted/40 text-muted-foreground">
              <tr>
                <th scope="col" className="px-5 py-3 font-medium">Payslip #</th>
                <th scope="col" className="px-4 py-3 font-medium">Run</th>
                <th scope="col" className="px-4 py-3 font-medium">Employee</th>
                <th scope="col" className="px-4 py-3 font-medium">Period</th>
                <th scope="col" className="px-4 py-3 text-right font-medium">Gross</th>
                <th scope="col" className="px-4 py-3 text-right font-medium">Deductions</th>
                <th scope="col" className="px-4 py-3 text-right font-medium">Net pay</th>
                <th scope="col" className="px-4 py-3 font-medium">Status</th>
                <th scope="col" className="px-5 py-3 text-right font-medium">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {loading ? (
                <tr><td colSpan={9} className="px-5 py-8 text-center text-muted-foreground">Loading payslips...</td></tr>
              ) : items.length === 0 ? (
                <tr>
                  <td colSpan={9} className="px-5 py-10 text-center text-muted-foreground">
                    <FileSpreadsheet className="mx-auto mb-2 h-5 w-5 text-muted-foreground" strokeWidth={1.5} />
                    No published payslips available for this filter.
                  </td>
                </tr>
              ) : (
                items.map((p) => (
                  <tr key={p.id} className="hover:bg-surface-hover/50">
                    <th scope="row" className="px-5 py-3 font-mono font-medium text-foreground">{p.payslipNumber}</th>
                    <td className="px-4 py-3">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-mono text-foreground">{p.runNumber || '—'}</span>
                        {p.runType && (
                          <span className="rounded border border-border px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
                            {String(p.runType).replace(/_/g, ' ')}
                          </span>
                        )}
                        {(p.isReversed || p.runStatus === 'REVERSED') && (
                          <span className="rounded bg-destructive/10 px-1.5 py-0.5 text-[10px] font-medium text-destructive">
                            Reversed
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-2">
                        <EmployeeCodeTag code={p.employee.employeeCode} />
                        <span className="font-medium text-foreground">{p.employee.fullName}</span>
                      </div>
                    </td>
                    <td className="px-4 py-3 font-mono text-muted-foreground tabular-nums">{p.periodKey}</td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums">{formatMoneyDisplay(p.grossPay, p.currency)}</td>
                    <td className="px-4 py-3 text-right font-mono text-muted-foreground tabular-nums">{formatMoneyDisplay(p.totalDeductions, p.currency)}</td>
                    <td className="px-4 py-3 text-right font-mono font-medium text-foreground tabular-nums">{formatMoneyDisplay(p.netPay, p.currency)}</td>
                    <td className="px-4 py-3 text-muted-foreground">{p.isPublished ? 'Published' : 'Unpublished'}</td>
                    <td className="px-5 py-3 text-right">
                      <div className="inline-flex gap-1.5">
                        <button type="button" onClick={() => void openPreview(p.id)} className="inline-flex h-7 items-center gap-1 rounded border border-border px-2 text-[11px] text-foreground hover:bg-surface-hover">
                          <Eye className="h-3.5 w-3.5" strokeWidth={1.5} /><span>View</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => activeWorkspaceId && void hrmsPayrollApi.downloadPayslipPdf(activeWorkspaceId, p.id, p.payslipNumber)}
                          className="inline-flex h-7 items-center gap-1 rounded bg-primary px-2.5 text-[11px] font-medium text-primary-foreground hover:bg-primary-hover"
                        >
                          <Download className="h-3.5 w-3.5" strokeWidth={1.5} /><span>PDF</span>
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      <NativeModalDialog
        open={Boolean(selected)}
        title={selected ? `Payslip ${selected.payslipNumber}` : 'Payslip'}
        subtitle={
          selected
            ? `Period ${selected.periodKey}${selected.runNumber ? ` · ${selected.runNumber}` : ''}${selected.runType ? ` (${String(selected.runType).replace(/_/g, ' ')})` : ''} · Immutable SHA-256 ${String(selected.snapshotHash).slice(0, 16)}`
            : undefined
        }
        onClose={() => setSelected(null)}
        maxWidthClass="max-w-2xl"
      >
        {selected?.snapshot && (
          <div className="space-y-5 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-muted/30 px-4 py-3">
              <div className="flex items-center gap-2 text-emerald-700 dark:text-emerald-400">
                <ShieldCheck className="h-4 w-4" strokeWidth={1.5} />
                <span>{selected.integrityVerified ? 'Immutable snapshot integrity verified' : 'Snapshot hash mismatch'}</span>
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => activeWorkspaceId && void hrmsPayrollApi.downloadPayslipPdf(activeWorkspaceId, selected.id, selected.payslipNumber)}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-primary px-3 text-xs font-medium text-primary-foreground hover:bg-primary-hover"
                >
                  <Download className="h-3.5 w-3.5" strokeWidth={1.5} /><span>Download branded PDF</span>
                </button>
                <button
                  type="button"
                  onClick={() => activeWorkspaceId && void hrmsPayrollApi.downloadSalaryStatementPdf(activeWorkspaceId, selected.snapshot.employee.id)}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border px-3 text-xs font-medium text-foreground hover:bg-surface-hover"
                >
                  <span>Salary statement PDF</span>
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="rounded-lg border border-border p-4">
                <h2 className="font-medium text-foreground">Earnings &amp; reimbursements</h2>
                <ul className="mt-2.5 space-y-1.5">
                  {[...(selected.snapshot.earnings || []), ...(selected.snapshot.reimbursements || [])].map((line: any, idx: number) => (
                    <li key={idx} className="flex justify-between">
                      <span className="text-muted-foreground">{line.name}</span>
                      <span className="font-mono text-foreground tabular-nums">{formatMoneyDisplay(line.amount, selected.snapshot.currency)}</span>
                    </li>
                  ))}
                </ul>
              </div>
              <div className="rounded-lg border border-border p-4">
                <h2 className="font-medium text-foreground">Deductions</h2>
                <ul className="mt-2.5 space-y-1.5">
                  {(selected.snapshot.deductions || []).map((line: any, idx: number) => (
                    <li key={idx} className="flex justify-between">
                      <span className="text-muted-foreground">{line.name}</span>
                      <span className="font-mono text-foreground tabular-nums">{formatMoneyDisplay(line.amount, selected.snapshot.currency)}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </div>

            <div className="flex items-center justify-between rounded-lg bg-foreground px-4 py-3 text-background">
              <span className="font-medium">Net payable</span>
              <span className="font-mono text-base font-semibold tabular-nums">
                {formatMoneyDisplay(selected.snapshot.totals?.netPay, selected.snapshot.currency)}
              </span>
            </div>

            <div className="space-y-1.5">
              <h2 className="font-medium text-foreground">Access &amp; download history ({(selected.accessHistory || []).length})</h2>
              <ul className="divide-y divide-border rounded-lg border border-border">
                {(selected.accessHistory || []).slice(0, 8).map((log: any) => (
                  <li key={log.id} className="flex items-center justify-between px-3 py-2 text-[11px] text-muted-foreground">
                    <span>{log.action.replace(/_/g, ' ')}</span>
                    <span className="font-mono tabular-nums">{String(log.createdAt).slice(0, 19).replace('T', ' ')}</span>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        )}
      </NativeModalDialog>
    </div>
  );
}
