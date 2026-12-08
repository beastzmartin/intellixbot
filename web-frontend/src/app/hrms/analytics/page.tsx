'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  BarChart3,
  Download,
  FileSpreadsheet,
  FileText,
  Filter,
  Lock,
  Play,
  RefreshCw,
} from 'lucide-react';
import { HrmsShell } from '@/components/hrms/HrmsShell';
import { SectionTabBar } from '@/components/hrms/LifecycleSubNav';
import { hrmsApi, type HrmsOrgStructure } from '@/lib/api/hrms.api';
import { hrmsPart05Api, type HrmsReportDataset } from '@/lib/api/hrms-part05.api';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';

const DATASETS: Array<{ value: HrmsReportDataset; label: string; desc: string }> = [
  { value: 'WORKFORCE_ROSTER', label: 'Workforce roster', desc: 'Active/inactive headcount, department, branch, tenure' },
  { value: 'TURNOVER_RETENTION', label: 'Turnover & retention', desc: 'Joiners, exits, attrition and tenure analysis' },
  { value: 'ATTENDANCE_OVERTIME', label: 'Attendance & overtime', desc: 'Daily presence, late arrivals, overtime minutes' },
  { value: 'LEAVE_UTILIZATION', label: 'Leave utilization', desc: 'Approved/pending leave requests by type and days' },
  { value: 'PAYROLL_COST_SUMMARY', label: 'Aggregated payroll cost', desc: 'Finalized payroll run totals (requires payroll RBAC)' },
  { value: 'EXPENSE_ANALYSIS', label: 'Expense reimbursements', desc: 'Claims by category, amount, and approval status' },
  { value: 'RECRUITMENT_FUNNEL', label: 'Recruitment pipeline', desc: 'Candidates by stage, opening, and hiring velocity' },
  { value: 'ONBOARDING_PROBATION', label: 'Onboarding & probation', desc: 'Checklist completion progress and probation outcomes' },
  { value: 'PERFORMANCE_LEARNING', label: 'Performance & learning', desc: 'Review cycle completion and mandatory training compliance' },
];

export default function HrmsAnalyticsPage() {
  const { activeWorkspaceId: wsId, hasPermission } = useWorkspace();
  const [tab, setTab] = useState<'dashboard' | 'builder'>('dashboard');
  const [org, setOrg] = useState<HrmsOrgStructure | null>(null);
  const [data, setData] = useState<any>(null);
  const [utilizationData, setUtilizationData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Filters
  const [fromDate, setFromDate] = useState(() => new Date(Date.now() - 180 * 86_400_000).toISOString().slice(0, 10));
  const [toDate, setToDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [departmentId, setDepartmentId] = useState('ALL');
  const [branchId, setBranchId] = useState('ALL');
  const [employmentType, setEmploymentType] = useState('ALL');

  // Custom report builder
  const [dataset, setDataset] = useState<HrmsReportDataset>('WORKFORCE_ROSTER');
  const [reportResult, setReportResult] = useState<any>(null);
  const [runningReport, setRunningReport] = useState(false);
  const [exporting, setExporting] = useState<'csv' | 'xlsx' | 'pdf' | null>(null);

  const canExport = hasPermission('hrms.analytics.export');

  const loadDashboard = useCallback(async () => {
    if (!wsId) return;
    setLoading(true);
    setError(null);
    try {
      const [dash, structure, util] = await Promise.all([
        hrmsPart05Api.getAnalyticsDashboard(wsId, {
          fromDate,
          toDate,
          departmentId,
          branchId,
          employmentType,
        }),
        hrmsApi.getStructure(wsId).catch(() => null),
        hrmsApi
          .getAttendanceTaskUtilization(wsId, {
            from: fromDate,
            to: toDate,
            departmentId: departmentId === 'ALL' ? undefined : departmentId,
            branchId: branchId === 'ALL' ? undefined : branchId,
          })
          .catch(() => null),
      ]);
      setData(dash);
      setOrg(structure);
      setUtilizationData(util);
    } catch (e: any) {
      setError(e?.message || 'Unable to load HR analytics');
    } finally {
      setLoading(false);
    }
  }, [wsId, fromDate, toDate, departmentId, branchId, employmentType]);

  useEffect(() => {
    void loadDashboard();
  }, [loadDashboard]);

  const handleRunReport = async () => {
    if (!wsId) return;
    setRunningReport(true);
    setError(null);
    try {
      const res = await hrmsPart05Api.runCustomReport(wsId, {
        dataset,
        from: fromDate,
        to: toDate,
        departmentId: departmentId === 'ALL' ? undefined : departmentId,
        branchId: branchId === 'ALL' ? undefined : branchId,
        employmentType: employmentType === 'ALL' ? undefined : employmentType,
        limit: 200,
      });
      setReportResult(res);
    } catch (e: any) {
      setError(e?.message || 'Could not run custom report');
    } finally {
      setRunningReport(false);
    }
  };

  const handleExport = async (format: 'csv' | 'xlsx' | 'pdf') => {
    if (!wsId) return;
    setExporting(format);
    setError(null);
    setNotice(null);
    try {
      const filename = await hrmsPart05Api.exportCustomReport(
        wsId,
        {
          dataset,
          from: fromDate,
          to: toDate,
          departmentId: departmentId === 'ALL' ? undefined : departmentId,
          branchId: branchId === 'ALL' ? undefined : branchId,
          employmentType: employmentType === 'ALL' ? undefined : employmentType,
        },
        format,
      );
      setNotice(`Exported ${filename}`);
    } catch (e: any) {
      setError(e?.message || `Failed to export ${format.toUpperCase()}`);
    } finally {
      setExporting(null);
    }
  };

  const wf = data?.workforce || {};
  const deptDist = wf.departmentDistribution || [];
  const la = data?.leaveAndAttendance || {};
  const rec = data?.recruitmentAndOnboarding || {};
  const pl = data?.performanceAndLearning || {};
  const maxDeptCount = Math.max(1, ...deptDist.map((d: any) => d.count || 0));

  return (
    <HrmsShell
      title="HR Analytics & Reporting"
      subtitle="Workforce headcount, turnover, attendance, payroll cost governance, talent funnel velocity, and exportable custom reports."
      actions={
        <button
          type="button"
          onClick={() => void loadDashboard()}
          className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border bg-card px-3 text-xs font-medium hover:bg-surface-hover"
        >
          <RefreshCw className="h-3.5 w-3.5" /> Refresh
        </button>
      }
    >
      {error && (
        <div className="rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-700 dark:border-rose-900/50 dark:bg-rose-950/30 dark:text-rose-300">
          {error}
        </div>
      )}
      {notice && (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs text-emerald-700 dark:border-emerald-900/50 dark:bg-emerald-950/30 dark:text-emerald-300">
          {notice}
        </div>
      )}

      {/* Filter bar */}
      <div className="rounded-xl border border-border bg-card p-4">
        <div className="flex flex-wrap items-end gap-3">
          <div className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground pb-2">
            <Filter className="h-3.5 w-3.5" /> Filters
          </div>
          <div>
            <label htmlFor="an-from" className="block text-[11px] text-muted-foreground">From</label>
            <input id="an-from" type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} className="mt-1 h-8 rounded-lg border border-border bg-background px-2.5 text-xs tabular-nums" />
          </div>
          <div>
            <label htmlFor="an-to" className="block text-[11px] text-muted-foreground">To</label>
            <input id="an-to" type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} className="mt-1 h-8 rounded-lg border border-border bg-background px-2.5 text-xs tabular-nums" />
          </div>
          <div>
            <label htmlFor="an-dept" className="block text-[11px] text-muted-foreground">Department</label>
            <select id="an-dept" value={departmentId} onChange={(e) => setDepartmentId(e.target.value)} className="mt-1 h-8 rounded-lg border border-border bg-background px-2.5 text-xs">
              <option value="ALL">All departments</option>
              {(org?.departments || []).map((d) => (
                <option key={d.id} value={d.id}>{d.name}</option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="an-branch" className="block text-[11px] text-muted-foreground">Branch</label>
            <select id="an-branch" value={branchId} onChange={(e) => setBranchId(e.target.value)} className="mt-1 h-8 rounded-lg border border-border bg-background px-2.5 text-xs">
              <option value="ALL">All branches</option>
              {(org?.branches || []).map((b) => (
                <option key={b.id} value={b.id}>{b.name}</option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="an-emp" className="block text-[11px] text-muted-foreground">Employment type</label>
            <select id="an-emp" value={employmentType} onChange={(e) => setEmploymentType(e.target.value)} className="mt-1 h-8 rounded-lg border border-border bg-background px-2.5 text-xs">
              <option value="ALL">All types</option>
              <option value="FULL_TIME">Full-time</option>
              <option value="PART_TIME">Part-time</option>
              <option value="CONTRACTUAL">Contractual</option>
              <option value="INTERNSHIP">Internship</option>
            </select>
          </div>
          {data?.scope && (
            <span className="ml-auto rounded border border-border bg-surface px-2 py-1 text-[11px] text-muted-foreground">
              Scope: {data.scope}
            </span>
          )}
        </div>
      </div>

      <SectionTabBar
        label="Analytics sections"
        active={tab}
        onSelect={(v: string) => setTab(v as 'dashboard' | 'builder')}
        tabs={[
          { id: 'dashboard', label: 'Executive analytics' },
          { id: 'builder', label: 'Custom report builder & export' },
        ]}
      />

      {tab === 'dashboard' && (
        loading ? (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="h-24 animate-pulse rounded-xl border border-border bg-card" />
            ))}
          </div>
        ) : (
          <div className="space-y-6">
            {/* Workforce KPI strip */}
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
              <div className="rounded-xl border border-border bg-card p-4">
                <p className="text-[11px] text-muted-foreground">Active headcount</p>
                <p className="mt-1 text-2xl font-semibold tabular-nums">{wf.activeHeadcount ?? 0}</p>
                <p className="text-[11px] text-muted-foreground tabular-nums">+{wf.periodHires ?? 0} joined</p>
              </div>
              <div className="rounded-xl border border-border bg-card p-4">
                <p className="text-[11px] text-muted-foreground">Net growth</p>
                <p className="mt-1 text-2xl font-semibold tabular-nums">{wf.netGrowth >= 0 ? `+${wf.netGrowth ?? 0}` : wf.netGrowth}</p>
                <p className="text-[11px] text-muted-foreground tabular-nums">{wf.periodExits ?? 0} exits</p>
              </div>
              <div className="rounded-xl border border-border bg-card p-4">
                <p className="text-[11px] text-muted-foreground">Retention rate</p>
                <p className="mt-1 text-2xl font-semibold tabular-nums">{wf.retentionRatePct ?? 100}%</p>
                <p className="text-[11px] text-muted-foreground tabular-nums">Turnover {wf.turnoverRatePct ?? 0}%</p>
              </div>
              <div className="rounded-xl border border-border bg-card p-4">
                <p className="text-[11px] text-muted-foreground">Avg tenure</p>
                <p className="mt-1 text-2xl font-semibold tabular-nums">{wf.avgTenureMonths ?? 0}m</p>
                <p className="text-[11px] text-muted-foreground">Active employees</p>
              </div>
              <div className="rounded-xl border border-border bg-card p-4">
                <p className="text-[11px] text-muted-foreground">Avg time to hire</p>
                <p className="mt-1 text-2xl font-semibold tabular-nums">{rec.avgTimeToHireDays ?? 0}d</p>
                <p className="text-[11px] text-muted-foreground tabular-nums">{rec.totalApplications ?? 0} applicants</p>
              </div>
              <div className="rounded-xl border border-border bg-card p-4">
                <p className="text-[11px] text-muted-foreground">Training completion</p>
                <p className="mt-1 text-2xl font-semibold tabular-nums">{pl.trainingCompletionPct ?? 100}%</p>
                <p className="text-[11px] text-muted-foreground">Compliance</p>
              </div>
            </div>

            {/* Primary visual: Department distribution + Attendance/Leave */}
            <div className="grid gap-5 lg:grid-cols-3">
              <section className="rounded-xl border border-border bg-card p-5 space-y-4 lg:col-span-2">
                <div className="flex items-center justify-between">
                  <h3 className="flex items-center gap-1.5 text-sm font-semibold text-foreground">
                    <BarChart3 className="h-4 w-4 text-muted-foreground" /> Headcount by department
                  </h3>
                  <span className="text-xs text-muted-foreground tabular-nums">
                    Active: {wf.activeHeadcount ?? 0}
                  </span>
                </div>
                {deptDist.length === 0 ? (
                  <p className="text-xs text-muted-foreground">No employee records match the current filter.</p>
                ) : (
                  <div className="space-y-3">
                    {deptDist.map((d: any) => (
                      <div key={d.name} className="space-y-1">
                        <div className="flex justify-between text-xs">
                          <span className="font-medium text-foreground">{d.name}</span>
                          <span className="tabular-nums text-muted-foreground">{d.count}</span>
                        </div>
                        <div className="h-2 overflow-hidden rounded-full bg-muted">
                          <div
                            className="h-full rounded-full bg-foreground"
                            style={{ width: `${Math.max(4, Math.round((d.count / maxDeptCount) * 100))}%` }}
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </section>

              <section className="rounded-xl border border-border bg-card p-5 space-y-4">
                <h3 className="text-sm font-semibold text-foreground">Attendance, leave & overtime</h3>
                <dl className="space-y-2.5 text-xs">
                  <div className="flex justify-between">
                    <dt className="text-muted-foreground">Attendance records</dt>
                    <dd className="font-medium tabular-nums">{la.attendanceRecordsCount ?? 0}</dd>
                  </div>
                  <div className="flex justify-between">
                    <dt className="text-muted-foreground">Absenteeism rate</dt>
                    <dd className="font-medium tabular-nums">{la.absenteeismRatePct ?? 0}%</dd>
                  </div>
                  <div className="flex justify-between">
                    <dt className="text-muted-foreground">Late arrivals</dt>
                    <dd className="font-medium tabular-nums">{la.lateArrivalsCount ?? 0}</dd>
                  </div>
                  <div className="flex justify-between">
                    <dt className="text-muted-foreground">Overtime logged</dt>
                    <dd className="font-medium tabular-nums">{la.totalOvertimeHours ?? 0} hrs</dd>
                  </div>
                  <div className="flex justify-between">
                    <dt className="text-muted-foreground">Approved leave days</dt>
                    <dd className="font-medium tabular-nums">{la.approvedLeaveDays ?? 0}</dd>
                  </div>
                </dl>
              </section>
            </div>

            {/* Payroll cost & Lifecycle readiness */}
            <div className="grid gap-5 lg:grid-cols-2">
              <section className="rounded-xl border border-border bg-card p-5 space-y-3">
                <h3 className="text-sm font-semibold text-foreground">Payroll cost & expense analysis</h3>
                {data?.payroll?.restricted ? (
                  <div className="flex items-start gap-2.5 rounded-lg border border-border bg-surface p-3.5 text-xs text-muted-foreground">
                    <Lock className="mt-0.5 h-4 w-4 shrink-0" />
                    <p>{data.payroll.reason}</p>
                  </div>
                ) : (
                  <div className="grid grid-cols-3 gap-3">
                    <div className="rounded-lg border border-border bg-surface p-3">
                      <p className="text-[11px] text-muted-foreground">Total CTC cost</p>
                      <p className="mt-1 text-base font-semibold tabular-nums">
                        {Number(data?.payroll?.totalCtcCost || 0).toLocaleString()}
                      </p>
                    </div>
                    <div className="rounded-lg border border-border bg-surface p-3">
                      <p className="text-[11px] text-muted-foreground">Total net pay</p>
                      <p className="mt-1 text-base font-semibold tabular-nums">
                        {Number(data?.payroll?.totalNetPay || 0).toLocaleString()}
                      </p>
                    </div>
                    <div className="rounded-lg border border-border bg-surface p-3">
                      <p className="text-[11px] text-muted-foreground">Salary revisions</p>
                      <p className="mt-1 text-base font-semibold tabular-nums">{data?.payroll?.revisionsCount ?? 0}</p>
                    </div>
                  </div>
                )}
              </section>

              <section className="rounded-xl border border-border bg-card p-5 space-y-3">
                <h3 className="text-sm font-semibold text-foreground">Lifecycle completion health</h3>
                <div className="space-y-3">
                  {[
                    { label: 'Onboarding checklist progress', pct: rec.avgOnboardingCompletionPct ?? 0 },
                    { label: 'Performance review completion', pct: pl.reviewCompletionPct ?? 0 },
                    { label: 'Training completion', pct: pl.trainingCompletionPct ?? 100 },
                  ].map((item) => (
                    <div key={item.label} className="space-y-1">
                      <div className="flex justify-between text-xs">
                        <span className="text-muted-foreground">{item.label}</span>
                        <span className="font-medium tabular-nums">{item.pct}%</span>
                      </div>
                      <div className="h-1.5 overflow-hidden rounded-full bg-muted">
                        <div className="h-full bg-foreground" style={{ width: `${Math.min(100, item.pct)}%` }} />
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            </div>

            {utilizationData && (
              <section className="rounded-xl border border-border bg-card p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-semibold text-foreground">
                      Attendance vs Task Time Utilization
                    </h3>
                    <p className="text-xs text-muted-foreground">
                      {utilizationData.advisoryNotice ||
                        utilizationData.message ||
                        'Project task utilization insights alongside attendance capacity.'}
                    </p>
                  </div>
                  <span className="rounded border border-border px-2 py-0.5 font-mono text-[10px] font-medium text-muted-foreground">
                    Advisory Only · Payroll Impact: {utilizationData.payrollImpact || 'NONE'}
                  </span>
                </div>

                {utilizationData.tasksModuleSubscribed && utilizationData.summary ? (
                  <>
                    <div className="grid grid-cols-2 gap-3 sm:grid-cols-5 text-xs">
                      <div className="rounded-lg border border-border bg-surface p-3">
                        <p className="text-muted-foreground">Attended hours</p>
                        <p className="mt-1 font-mono text-base font-semibold tabular-nums">{utilizationData.summary.attendedHours}h</p>
                      </div>
                      <div className="rounded-lg border border-border bg-surface p-3">
                        <p className="text-muted-foreground">Task logged hrs</p>
                        <p className="mt-1 font-mono text-base font-semibold tabular-nums">{utilizationData.summary.loggedTaskHours}h</p>
                      </div>
                      <div className="rounded-lg border border-border bg-surface p-3">
                        <p className="text-muted-foreground">Utilization rate</p>
                        <p className="mt-1 font-mono text-base font-semibold tabular-nums">{utilizationData.summary.overallUtilizationPct}%</p>
                      </div>
                      <div className="rounded-lg border border-border bg-surface p-3">
                        <p className="text-muted-foreground">Billable task hrs</p>
                        <p className="mt-1 font-mono text-base font-semibold tabular-nums">{utilizationData.summary.billableHours}h</p>
                      </div>
                      <div className="rounded-lg border border-border bg-surface p-3">
                        <p className="text-muted-foreground">Anomalies</p>
                        <p className="mt-1 font-mono text-base font-semibold tabular-nums">
                          {(utilizationData.summary.overLoggedAnomalies || 0) + (utilizationData.summary.unloggedCapacityAnomalies || 0)}
                        </p>
                      </div>
                    </div>

                    {(utilizationData.rows || []).length > 0 && (
                      <div tabIndex={0} role="region" aria-label="Attendance vs task utilization table" className="overflow-x-auto rounded-lg border border-border">
                        <table className="w-full border-collapse text-left text-xs">
                          <thead className="border-b border-border bg-muted/40 text-muted-foreground">
                            <tr>
                              <th className="px-3 py-2 font-medium">Employee</th>
                              <th className="px-3 py-2 text-right font-medium">Attended</th>
                              <th className="px-3 py-2 text-right font-medium">Logged Task</th>
                              <th className="px-3 py-2 text-right font-medium">Billable</th>
                              <th className="px-3 py-2 text-right font-medium">Utilization</th>
                              <th className="px-3 py-2 font-medium">Flag</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-border">
                            {utilizationData.rows.slice(0, 15).map((r: any) => (
                              <tr key={r.employeeId}>
                                <td className="px-3 py-2 font-medium text-foreground">{r.employeeCode} · {r.fullName}</td>
                                <td className="px-3 py-2 text-right font-mono tabular-nums">{r.attendedHours}h</td>
                                <td className="px-3 py-2 text-right font-mono tabular-nums">{r.loggedTaskHours}h</td>
                                <td className="px-3 py-2 text-right font-mono tabular-nums">{r.billableHours}h</td>
                                <td className="px-3 py-2 text-right font-mono tabular-nums">{r.utilizationPct}%</td>
                                <td className="px-3 py-2 font-mono text-[11px] text-muted-foreground">
                                  {r.anomalyFlag ? r.anomalyFlag.replace(/_/g, ' ') : 'NORMAL'}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </>
                ) : (
                  <p className="text-xs text-muted-foreground">
                    Task &amp; Time Tracking module is not enabled for this workspace; payroll calculations proceed from Attendance and Leave independently.
                  </p>
                )}
              </section>
            )}
          </div>
        )
      )}

      {/* CUSTOM REPORT BUILDER */}
      {tab === 'builder' && (
        <div className="space-y-5">
          <div className="rounded-xl border border-border bg-card p-5 space-y-4">
            <div className="grid gap-4 md:grid-cols-3">
              <div className="md:col-span-2">
                <label htmlFor="rb-ds" className="block text-xs font-medium text-muted-foreground">Dataset</label>
                <select
                  id="rb-ds"
                  value={dataset}
                  onChange={(e) => setDataset(e.target.value as HrmsReportDataset)}
                  className="mt-1 h-9 w-full rounded-lg border border-border bg-background px-3 text-sm"
                >
                  {DATASETS.map((d) => (
                    <option key={d.value} value={d.value}>{d.label} — {d.desc}</option>
                  ))}
                </select>
              </div>
              <div className="flex flex-wrap items-end gap-2">
                <button
                  type="button"
                  disabled={runningReport}
                  onClick={() => void handleRunReport()}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-foreground px-4 text-xs font-medium text-background hover:opacity-90 disabled:opacity-50"
                >
                  <Play className="h-3.5 w-3.5" /> {runningReport ? 'Running…' : 'Preview report'}
                </button>
              </div>
            </div>

            {canExport && (
              <div className="flex flex-wrap items-center gap-2 border-t border-border pt-3">
                <span className="text-xs text-muted-foreground">Branded export:</span>
                <button
                  type="button"
                  disabled={exporting !== null}
                  onClick={() => void handleExport('csv')}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border bg-surface px-3 text-xs font-medium hover:bg-surface-hover"
                >
                  <Download className="h-3.5 w-3.5" /> {exporting === 'csv' ? 'Exporting…' : 'CSV'}
                </button>
                <button
                  type="button"
                  disabled={exporting !== null}
                  onClick={() => void handleExport('xlsx')}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border bg-surface px-3 text-xs font-medium hover:bg-surface-hover"
                >
                  <FileSpreadsheet className="h-3.5 w-3.5" /> {exporting === 'xlsx' ? 'Exporting…' : 'Excel (.xlsx)'}
                </button>
                <button
                  type="button"
                  disabled={exporting !== null}
                  onClick={() => void handleExport('pdf')}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border bg-surface px-3 text-xs font-medium hover:bg-surface-hover"
                >
                  <FileText className="h-3.5 w-3.5" /> {exporting === 'pdf' ? 'Exporting…' : 'Branded PDF'}
                </button>
              </div>
            )}
          </div>

          {reportResult && (
            <div className="rounded-xl border border-border bg-card p-5 space-y-3">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-sm font-semibold text-foreground">{reportResult.title}</h3>
                  <p className="text-xs text-muted-foreground tabular-nums">
                    {reportResult.totalRows} rows · {reportResult.period?.from} to {reportResult.period?.to}
                  </p>
                </div>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-border text-muted-foreground">
                    <tr>
                      {(reportResult.headers || []).map((h: any) => (
                        <th key={h.key} className="pb-2 pr-4 font-medium whitespace-nowrap">{h.label}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {(reportResult.rows || []).map((row: any, idx: number) => (
                      <tr key={idx}>
                        {(reportResult.headers || []).map((h: any) => (
                          <td key={h.key} className="py-2 pr-4 tabular-nums whitespace-nowrap">
                            {row[h.key] === null || row[h.key] === undefined ? '—' : String(row[h.key])}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}
    </HrmsShell>
  );
}
