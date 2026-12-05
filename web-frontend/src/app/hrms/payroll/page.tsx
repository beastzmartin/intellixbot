'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  ArrowRight,
  Eye,
  EyeOff,
  PlayCircle,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import { hrmsApi, type HrmsSubscriptionState } from '@/lib/api/hrms.api';
import { hrmsPayrollApi, type PayrollDashboardResponse } from '@/lib/api/hrms-payroll.api';
import { HrmsAccessBanner, HrmsPageHeader } from '@/components/hrms/HrmsShell';
import {
  PayrollStatusBadge,
  PayrollSubNav,
  formatMoneyDisplay,
} from '@/components/hrms/PayrollSubNav';

export default function PayrollDashboardPage() {
  const { activeWorkspaceId, activeWorkspace, hasPermission } = useWorkspace();
  const [status, setStatus] = useState<HrmsSubscriptionState | null>(null);
  const [data, setData] = useState<PayrollDashboardResponse | null>(null);
  const [reveal, setReveal] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (showAmounts = reveal) => {
    if (!activeWorkspaceId) return;
    setLoading(true);
    setError(null);
    try {
      const sub = await hrmsApi.getStatus(activeWorkspaceId);
      setStatus(sub);
      if (sub.isPersonal || !sub.available || sub.access === 'BLOCKED') {
        setData(null);
        return;
      }
      const dash = await hrmsPayrollApi.getDashboard(activeWorkspaceId, showAmounts);
      setData(dash);
    } catch (e: any) {
      setError(e?.message || 'Unable to load payroll dashboard');
    } finally {
      setLoading(false);
    }
  }, [activeWorkspaceId, reveal]);

  useEffect(() => {
    void load(reveal);
  }, [load, reveal]);

  const curr = data?.currency || 'INR';
  const latest = data?.latestRun || null;
  const grossNum = latest && !data?.masked ? Number(latest.totalGross) || 0 : 0;
  const dedNum = latest && !data?.masked ? Number(latest.totalDeductions) || 0 : 0;
  const netNum = latest && !data?.masked ? Number(latest.totalNetPay) || 0 : 0;
  const ctcNum = latest && !data?.masked ? Number(latest.totalCtcCost) || 0 : 0;
  const maxBar = Math.max(grossNum, ctcNum, 1);

  return (
    <div className="mx-auto max-w-[1440px] space-y-6 px-6 py-6">
      <HrmsPageHeader
        title="Payroll overview"
        subtitle={
          activeWorkspace?.name
            ? `Compensation, statutory readiness, and payroll runs for ${activeWorkspace.name}`
            : 'Compensation, statutory readiness, and payroll runs'
        }
        actions={
          <>
            <button
              type="button"
              onClick={() => setReveal((v) => !v)}
              aria-pressed={reveal}
              className="inline-flex h-9 items-center gap-2 rounded-lg border border-border bg-surface px-3 text-sm font-medium text-foreground transition-colors hover:bg-surface-hover"
            >
              {reveal ? <EyeOff className="h-4 w-4 text-muted-foreground" strokeWidth={1.5} /> : <Eye className="h-4 w-4 text-muted-foreground" strokeWidth={1.5} />}
              <span>{reveal ? 'Mask figures' : 'Reveal figures'}</span>
            </button>
            <button
              type="button"
              onClick={() => void load(reveal)}
              className="inline-flex h-9 items-center gap-2 rounded-lg border border-border bg-surface px-3 text-sm font-medium text-foreground transition-colors hover:bg-surface-hover"
            >
              <RefreshCw className="h-4 w-4 text-muted-foreground" strokeWidth={1.5} />
              <span>Refresh</span>
            </button>
            {hasPermission('hrms.payroll.prepare') && (
              <Link
                href="/hrms/payroll/runs"
                className="inline-flex h-9 items-center gap-2 rounded-lg bg-primary px-3.5 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary-hover"
              >
                <PlayCircle className="h-4 w-4" strokeWidth={1.5} />
                <span>Manage payroll runs</span>
              </Link>
            )}
          </>
        }
      />

      <PayrollSubNav />
      <HrmsAccessBanner state={status} />

      {loading && (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-28 rounded-xl border border-border bg-surface p-5">
              <div className="h-3 w-28 rounded bg-muted" />
              <div className="mt-4 h-7 w-24 rounded bg-muted" />
            </div>
          ))}
        </div>
      )}

      {!loading && error && (
        <div className="rounded-xl border border-destructive/30 bg-surface p-5 text-sm text-destructive">{error}</div>
      )}

      {!loading && data && (
        <>
          {/* Statutory Readiness Banner */}
          <div
            className={
              data.statutoryReadiness.ready
                ? 'flex flex-col gap-2 rounded-xl border border-border bg-surface px-5 py-3.5 sm:flex-row sm:items-center sm:justify-between'
                : 'flex flex-col gap-2 rounded-xl border border-amber-500/40 bg-amber-500/5 px-5 py-3.5 sm:flex-row sm:items-center sm:justify-between'
            }
          >
            <div className="flex items-start gap-2.5 text-sm">
              {data.statutoryReadiness.ready ? (
                <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" strokeWidth={1.5} />
              ) : (
                <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" strokeWidth={1.5} />
              )}
              <div>
                <p className="font-medium text-foreground">
                  {data.statutoryReadiness.ready
                    ? `Statutory configuration verified (${data.settings.jurisdiction})`
                    : `Statutory verification required before production payroll (${data.settings.jurisdiction})`}
                </p>
                <p className="text-xs text-muted-foreground">{data.statutoryReadiness.message}</p>
              </div>
            </div>
            <Link
              href="/hrms/payroll/settings"
              className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-border bg-surface px-3 text-xs font-medium text-foreground transition-colors hover:bg-surface-hover"
            >
              <span>Review statutory rules</span>
              <ArrowRight className="h-3.5 w-3.5" strokeWidth={1.5} />
            </Link>
          </div>

          {/* Stat cards — pure numbers, tabular-nums, no filler sparklines */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-xl border border-border bg-surface p-5">
              <p className="text-xs text-muted-foreground">Latest run net payable</p>
              <p className="mt-2 font-mono text-2xl font-medium tracking-tight text-foreground tabular-nums">
                {latest ? formatMoneyDisplay(latest.totalNetPay, curr) : '—'}
              </p>
              <p className="mt-1.5 text-xs text-muted-foreground">
                {latest ? `${latest.runNumber} · ${latest.periodKey}` : 'No payroll run created yet'}
              </p>
            </div>
            <div className="rounded-xl border border-border bg-surface p-5">
              <p className="text-xs text-muted-foreground">Compensation coverage</p>
              <p className="mt-2 font-mono text-2xl font-medium tracking-tight text-foreground tabular-nums">
                {data.kpis.configuredCompensations} / {data.kpis.activeEmployees}
              </p>
              <p className="mt-1.5 text-xs text-muted-foreground">
                {data.kpis.missingCompensationCount > 0
                  ? `${data.kpis.missingCompensationCount} active employees missing structure`
                  : 'All active employees configured'}
              </p>
            </div>
            <div className="rounded-xl border border-border bg-surface p-5">
              <p className="text-xs text-muted-foreground">Pending arrears &amp; claims</p>
              <p className="mt-2 font-mono text-2xl font-medium tracking-tight text-foreground tabular-nums">
                {data.kpis.pendingArrearsCount + data.kpis.pendingExpenseClaims}
              </p>
              <p className="mt-1.5 text-xs text-muted-foreground">
                {data.kpis.pendingExpenseClaims} expense claims · {formatMoneyDisplay(data.kpis.pendingArrearsTotal, curr)} arrears
              </p>
            </div>
            <div className="rounded-xl border border-border bg-surface p-5">
              <p className="text-xs text-muted-foreground">Active loan balance</p>
              <p className="mt-2 font-mono text-2xl font-medium tracking-tight text-foreground tabular-nums">
                {formatMoneyDisplay(data.kpis.totalLoanOutstanding, curr)}
              </p>
              <p className="mt-1.5 text-xs text-muted-foreground">
                Across {data.kpis.activeLoansCount} active employee loan / advance accounts
              </p>
            </div>
          </div>

          {/* Asymmetric ledger split: Reconciliation waterfall moment (wide) + Department cost list (narrow) */}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            <section className="rounded-xl border border-border bg-surface p-6 lg:col-span-7">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-medium text-foreground">Payroll reconciliation ledger</h2>
                  <p className="text-xs text-muted-foreground">
                    {latest
                      ? `${latest.runNumber} (${latest.periodKey}) · ${latest.employeeCount} employees`
                      : 'Create a draft payroll run to inspect the gross-to-net ledger'}
                  </p>
                </div>
                {latest && <PayrollStatusBadge status={latest.status} />}
              </div>

              {!latest ? (
                <div className="mt-6 rounded-lg border border-dashed border-border p-8 text-center">
                  <p className="text-sm text-muted-foreground">No payroll runs recorded yet.</p>
                  <Link
                    href="/hrms/payroll/runs"
                    className="mt-3 inline-flex h-8 items-center rounded-lg border border-border bg-surface px-3 text-xs font-medium text-foreground hover:bg-surface-hover"
                  >
                    Create first payroll run
                  </Link>
                </div>
              ) : (
                <div className="mt-5 space-y-4">
                  {[
                    { label: 'Total CTC cost (incl. employer statutory)', val: latest.totalCtcCost, num: ctcNum, bar: 'bg-zinc-600 dark:bg-zinc-400' },
                    { label: 'Gross earnings', val: latest.totalGross, num: grossNum, bar: 'bg-foreground' },
                    { label: 'Statutory & other deductions', val: latest.totalDeductions, num: dedNum, bar: 'bg-amber-600 dark:bg-amber-400' },
                    { label: 'Net salary disbursement', val: latest.totalNetPay, num: netNum, bar: 'bg-emerald-600 dark:bg-emerald-400' },
                  ].map((row) => (
                    <div key={row.label} className="space-y-1.5">
                      <div className="flex items-center justify-between text-xs">
                        <span className="text-muted-foreground">{row.label}</span>
                        <span className="font-mono font-medium text-foreground tabular-nums">
                          {formatMoneyDisplay(row.val, curr)}
                        </span>
                      </div>
                      <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
                        <div
                          className={`h-full rounded-full ${row.bar}`}
                          style={{ width: data.masked ? '36%' : `${Math.min(100, Math.max(4, Math.round((row.num / maxBar) * 100)))}%` }}
                        />
                      </div>
                    </div>
                  ))}

                  <div className="grid grid-cols-2 gap-3 border-t border-border pt-4 text-xs sm:grid-cols-4">
                    <div>
                      <p className="text-muted-foreground">Statutory (emp)</p>
                      <p className="mt-0.5 font-mono text-foreground tabular-nums">{formatMoneyDisplay(latest.totalStatutoryEmployee, curr)}</p>
                    </div>
                    <div>
                      <p className="text-muted-foreground">Statutory (er)</p>
                      <p className="mt-0.5 font-mono text-foreground tabular-nums">{formatMoneyDisplay(latest.totalStatutoryEmployer, curr)}</p>
                    </div>
                    <div>
                      <p className="text-muted-foreground">Reimbursements</p>
                      <p className="mt-0.5 font-mono text-foreground tabular-nums">{formatMoneyDisplay(latest.totalReimbursements, curr)}</p>
                    </div>
                    <div>
                      <p className="text-muted-foreground">Loan recovery</p>
                      <p className="mt-0.5 font-mono text-foreground tabular-nums">{formatMoneyDisplay(latest.totalLoanRecovery, curr)}</p>
                    </div>
                  </div>
                </div>
              )}
            </section>

            <section className="rounded-xl border border-border bg-surface p-6 lg:col-span-5">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-medium text-foreground">Department salary cost</h2>
                <Link href="/hrms/payroll/runs" className="text-xs text-primary-ink hover:underline">
                  Full register
                </Link>
              </div>
              {data.departmentBreakdown.length === 0 ? (
                <p className="mt-4 text-xs text-muted-foreground">Department cost breakdown appears after the first payroll calculation.</p>
              ) : (
                <ul className="mt-4 divide-y divide-border">
                  {data.departmentBreakdown.map((dept) => (
                    <li key={dept.departmentId || dept.departmentName} className="flex items-center justify-between gap-3 py-2.5 text-xs">
                      <div className="min-w-0">
                        <p className="truncate font-medium text-foreground">{dept.departmentName}</p>
                        <p className="text-muted-foreground">{dept.employeeCount} employees</p>
                      </div>
                      <div className="text-right font-mono tabular-nums">
                        <p className="font-medium text-foreground">{formatMoneyDisplay(dept.totalCtc, curr)}</p>
                        <p className="text-[11px] text-muted-foreground">Net {formatMoneyDisplay(dept.totalNet, curr)}</p>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>

          {/* Attendance subscription context + Recent Runs table */}
          {!data.attendanceModuleSubscribed && (
            <div className="flex items-center justify-between gap-3 rounded-xl border border-border bg-surface px-5 py-3 text-xs text-muted-foreground">
              <div className="flex items-center gap-2">
                <AlertTriangle className="h-4 w-4 text-amber-600 dark:text-amber-400" strokeWidth={1.5} />
                <span>
                  Attendance module is not subscribed — payroll uses Authorized Payroll Inputs for payable days, LOP, and overtime.
                </span>
              </div>
              <Link href="/hrms/payroll/runs" className="font-medium text-foreground hover:underline">
                Open payroll inputs
              </Link>
            </div>
          )}

          <section className="rounded-xl border border-border bg-surface">
            <div className="flex items-center justify-between border-b border-border px-5 py-4">
              <h2 className="text-sm font-medium text-foreground">Recent payroll runs</h2>
              <Link href="/hrms/payroll/runs" className="text-xs text-primary-ink hover:underline">
                View all
              </Link>
            </div>
            <div tabIndex={0} role="region" aria-label="Recent payroll runs" className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-xs">
                <thead className="sticky top-0 bg-muted/40 text-muted-foreground">
                  <tr className="border-b border-border">
                    <th scope="col" className="px-5 py-3 font-medium">Run</th>
                    <th scope="col" className="px-4 py-3 font-medium">Period</th>
                    <th scope="col" className="px-4 py-3 font-medium">Type</th>
                    <th scope="col" className="px-4 py-3 font-medium">Status</th>
                    <th scope="col" className="px-4 py-3 text-right font-medium">Employees</th>
                    <th scope="col" className="px-4 py-3 text-right font-medium">Gross</th>
                    <th scope="col" className="px-5 py-3 text-right font-medium">Net pay</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {data.recentRuns.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="px-5 py-8 text-center text-muted-foreground">
                        No payroll runs yet. Start by configuring statutory rules and employee compensation.
                      </td>
                    </tr>
                  ) : (
                    data.recentRuns.map((run) => (
                      <tr key={run.id} className="hover:bg-surface-hover/60">
                        <th scope="row" className="px-5 py-3 font-mono font-medium text-foreground">
                          <Link href={`/hrms/payroll/runs?runId=${run.id}`} className="hover:underline">
                            {run.runNumber}
                          </Link>
                        </th>
                        <td className="px-4 py-3 font-mono text-muted-foreground tabular-nums">{run.periodKey}</td>
                        <td className="px-4 py-3 text-muted-foreground">{run.runType.replace(/_/g, ' ')}</td>
                        <td className="px-4 py-3"><PayrollStatusBadge status={run.status} /></td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums">{run.employeeCount}</td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums">{formatMoneyDisplay(run.totalGross, curr)}</td>
                        <td className="px-5 py-3 text-right font-mono font-medium text-foreground tabular-nums">
                          {formatMoneyDisplay(run.totalNetPay, curr)}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}
    </div>
  );
}
