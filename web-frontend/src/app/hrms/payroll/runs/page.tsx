'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  Lock,
  PlayCircle,
  Plus,
  RefreshCw,
  RotateCcw,
  Send,
  ShieldCheck,
} from 'lucide-react';
import { useAuth } from '@/lib/auth/AuthContext';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import { hrmsApi } from '@/lib/api/hrms.api';
import { hrmsPayrollApi, type PayrollRunSummary } from '@/lib/api/hrms-payroll.api';
import { EmployeeCodeTag, HrmsPageHeader } from '@/components/hrms/HrmsShell';
import {
  NativeModalDialog,
  PayrollStatusBadge,
  PayrollSubNav,
  formatMoneyDisplay,
} from '@/components/hrms/PayrollSubNav';

export default function PayrollRunsPage() {
  const { user } = useAuth();
  const { activeWorkspaceId, hasPermission } = useWorkspace();
  const [runs, setRuns] = useState<PayrollRunSummary[]>([]);
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);
  const [detail, setDetail] = useState<any | null>(null);
  const [cutoffData, setCutoffData] = useState<any | null>(null);
  const [periodClosing, setPeriodClosing] = useState<any | null>(null);
  const [retroList, setRetroList] = useState<any[]>([]);
  const [reopenOpen, setReopenOpen] = useState(false);
  const [reopenReason, setReopenReason] = useState('');
  const [subTab, setSubTab] = useState<'register' | 'cutoff' | 'exceptions' | 'reports' | 'reconcile'>('register');
  const [reportType, setReportType] = useState<'register' | 'department-costs' | 'deductions' | 'reimbursements' | 'variance'>('register');
  const [reportData, setReportData] = useState<any | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const actionInFlightRef = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Create run dialog
  const [createOpen, setCreateOpen] = useState(false);
  const [createForm, setCreateForm] = useState({
    periodKey: new Date().toISOString().slice(0, 7),
    runType: 'REGULAR',
    payDate: '',
    notes: '',
  });

  // Adjustment dialog
  const [adjOpen, setAdjOpen] = useState(false);
  const [adjForm, setAdjForm] = useState({
    employeeId: '',
    adjustmentType: 'EARNING',
    label: '',
    amount: '',
    reason: '',
  });

  // Reversal dialog
  const [reverseOpen, setReverseOpen] = useState(false);
  const [reverseReason, setReverseReason] = useState('');

  // Manual UTR reconciliation state
  const [utrMap, setUtrMap] = useState<Record<string, { status: string; ref: string }>>({});

  // Part 10 Readiness, Simulator, Breakdown, Integrity, Inputs, Retro Valuation & Consistency state
  const [readinessData, setReadinessData] = useState<any | null>(null);
  const [snapshotSearch, setSnapshotSearch] = useState('');
  const [prepDepartmentFilter, setPrepDepartmentFilter] = useState('');
  const [breakdownItem, setBreakdownItem] = useState<any | null>(null);

  const [integrityOpen, setIntegrityOpen] = useState(false);
  const [integrityResult, setIntegrityResult] = useState<any | null>(null);

  const [simOpen, setSimOpen] = useState(false);
  const [simResult, setSimResult] = useState<any | null>(null);
  const [simEmployees, setSimEmployees] = useState<any[]>([]);
  const [simForm, setSimForm] = useState({
    employeeId: '',
    periodKey: new Date().toISOString().slice(0, 7),
    lopDaysOverride: '',
    weekdayOvertimeHours: '',
    weekendOvertimeHours: '',
    holidayOvertimeHours: '',
    nightOvertimeHours: '',
    shiftAllowanceOverride: '',
    bonusAmount: '',
  });

  const [inputsOpen, setInputsOpen] = useState(false);
  const [inputsData, setInputsData] = useState<{ attendanceModuleSubscribed: boolean; items: any[] } | null>(null);
  const [inputEditRow, setInputEditRow] = useState({
    employeeId: '',
    payableDays: '',
    lopDays: '',
    overtimeHours: '',
    bonusAmount: '',
    notes: '',
  });

  const [retroPreview, setRetroPreview] = useState<{ id: string; data: any } | null>(null);
  const [retroReverseTarget, setRetroReverseTarget] = useState<any | null>(null);
  const [retroReverseReason, setRetroReverseReason] = useState('');

  const [consistencyOpen, setConsistencyOpen] = useState(false);
  const [consistencyData, setConsistencyData] = useState<any | null>(null);
  const [repairResult, setRepairResult] = useState<any | null>(null);

  const loadRuns = useCallback(async () => {
    if (!activeWorkspaceId) return;
    setLoading(true);
    setError(null);
    try {
      const list = await hrmsPayrollApi.listRuns(activeWorkspaceId);
      setRuns(list);
      if (list.length > 0 && !selectedRunId) {
        setSelectedRunId(list[0].id);
      }
    } catch (e: any) {
      setError(e?.message || 'Unable to load payroll runs');
    } finally {
      setLoading(false);
    }
  }, [activeWorkspaceId, selectedRunId]);

  const loadDetail = useCallback(async (id: string) => {
    if (!activeWorkspaceId) return;
    try {
      const d = await hrmsPayrollApi.getRunDetail(activeWorkspaceId, id, true);
      setDetail(d);
      const nextUtr: Record<string, { status: string; ref: string }> = {};
      for (const it of d.items || []) {
        nextUtr[it.id] = { status: it.disbursementStatus || 'PENDING', ref: it.paymentReference || '' };
      }
      setUtrMap(nextUtr);
    } catch (e: any) {
      setError(e?.message || 'Unable to load payroll run detail');
    }
  }, [activeWorkspaceId]);

  useEffect(() => {
    void loadRuns();
  }, [loadRuns]);

  useEffect(() => {
    if (selectedRunId) void loadDetail(selectedRunId);
  }, [selectedRunId, loadDetail]);

  useEffect(() => {
    if (!activeWorkspaceId || !detail?.periodKey) return;
    void hrmsPayrollApi
      .getReadiness(activeWorkspaceId, { periodKey: detail.periodKey })
      .then(setReadinessData)
      .catch(() => null);
  }, [activeWorkspaceId, detail?.periodKey, runs.length]);

  useEffect(() => {
    if (subTab === 'reports' && selectedRunId && activeWorkspaceId) {
      void hrmsPayrollApi.getRunReport(activeWorkspaceId, selectedRunId, reportType).then(setReportData).catch(() => null);
    }
    if (subTab === 'cutoff' && selectedRunId && activeWorkspaceId) {
      void Promise.all([
        hrmsApi.getPayrollAttendanceReconciliation(activeWorkspaceId, selectedRunId).then(setCutoffData).catch(() => null),
        hrmsApi.listPayrollRetroAdjustments(activeWorkspaceId).then(setRetroList).catch(() => []),
        detail?.periodKey
          ? hrmsApi.getAttendancePeriodDetail(activeWorkspaceId, detail.periodKey).then(setPeriodClosing).catch(() => null)
          : Promise.resolve(null),
      ]);
    }
  }, [subTab, reportType, selectedRunId, activeWorkspaceId, detail?.periodKey]);

  const runAction = async (fn: () => Promise<any>, okMsg: string) => {
    if (actionInFlightRef.current) return;
    actionInFlightRef.current = true;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await fn();
      setNotice(okMsg);
      await loadRuns();
      if (selectedRunId) await loadDetail(selectedRunId);
    } catch (e: any) {
      setError(e?.message || 'Action failed');
    } finally {
      actionInFlightRef.current = false;
      setBusy(false);
    }
  };

  const handleCreateRun = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeWorkspaceId) return;
    setBusy(true);
    setError(null);
    try {
      const created = await hrmsPayrollApi.createRun(activeWorkspaceId, {
        periodKey: createForm.periodKey,
        runType: createForm.runType,
        payDate: createForm.payDate || undefined,
        notes: createForm.notes || undefined,
        idempotencyKey: `ui_${createForm.runType}_${createForm.periodKey}_${Date.now()}`,
      });
      setCreateOpen(false);
      await loadRuns();
      if (created?.id) setSelectedRunId(created.id);
      setNotice(`Created and calculated ${created?.runNumber || 'payroll run'}.`);
    } catch (e: any) {
      setError(e?.message || 'Failed to create payroll run');
    } finally {
      setBusy(false);
    }
  };

  const handleAddAdjustment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeWorkspaceId || !selectedRunId) return;
    await runAction(
      () =>
        hrmsPayrollApi.addAdjustment(activeWorkspaceId, selectedRunId, {
          employeeId: adjForm.employeeId,
          adjustmentType: adjForm.adjustmentType,
          label: adjForm.label,
          amount: Number(adjForm.amount),
          reason: adjForm.reason,
        }),
      'Adjustment applied and payroll recalculated.',
    );
    setAdjOpen(false);
  };

  const handleReverse = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeWorkspaceId || !selectedRunId) return;
    await runAction(
      () => hrmsPayrollApi.reverseRun(activeWorkspaceId, selectedRunId, reverseReason),
      'Reversal request submitted for independent approval. Original finalized payroll remains unchanged until approved.',
    );
    setReverseOpen(false);
    setReverseReason('');
  };

  const handleSaveReconciliation = async () => {
    if (!activeWorkspaceId || !selectedRunId) return;
    const payload = Object.entries(utrMap)
      .filter(([, v]) => ['PAID_RECONCILED', 'FAILED', 'HELD'].includes(v.status))
      .map(([runItemId, v]) => ({
        runItemId,
        disbursementStatus: v.status,
        paymentReference: v.ref || undefined,
      }));
    if (payload.length === 0) return;
    await runAction(
      () => hrmsPayrollApi.reconcilePayments(activeWorkspaceId, selectedRunId, payload),
      `Reconciled ${payload.length} payment record(s).`,
    );
  };

  const canViewPayroll =
    hasPermission('hrms.payroll.view') ||
    hasPermission('hrms.payroll.prepare') ||
    hasPermission('hrms.payroll.approve') ||
    hasPermission('hrms.payroll.disburse');
  const canPrepare = hasPermission('hrms.payroll.prepare');
  const canApprove = hasPermission('hrms.payroll.approve');
  const canDisburse = hasPermission('hrms.payroll.disburse');
  const canConsistency =
    hasPermission('hrms.settings.manage') ||
    hasPermission('hrms.payroll.approve') ||
    hasPermission('hrms.attendance.sync');
  const curr = detail?.currency || 'INR';

  const openSimulator = async () => {
    if (!activeWorkspaceId) return;
    setSimOpen(true);
    setSimResult(null);
    if (detail?.periodKey) {
      setSimForm((f) => ({ ...f, periodKey: detail.periodKey }));
    }
    try {
      const empRes = await hrmsApi.listEmployees(activeWorkspaceId, { pageSize: 100 });
      const items = empRes.items || [];
      setSimEmployees(items);
      if (items.length > 0 && !simForm.employeeId) {
        setSimForm((f) => ({ ...f, employeeId: items[0].id }));
      }
    } catch {
      // non-blocking
    }
  };

  const openInputsDrawer = async () => {
    if (!activeWorkspaceId) return;
    const pKey = detail?.periodKey || createForm.periodKey;
    setInputsOpen(true);
    setBusy(true);
    try {
      const [res, empRes] = await Promise.all([
        hrmsPayrollApi.listInputs(activeWorkspaceId, pKey),
        hrmsApi.listEmployees(activeWorkspaceId, { pageSize: 100 }),
      ]);
      setInputsData(res);
      const emps = empRes.items || [];
      setSimEmployees(emps);
      if (emps.length > 0 && !inputEditRow.employeeId) {
        setInputEditRow((r) => ({ ...r, employeeId: emps[0].id }));
      }
    } catch (e: any) {
      setError(e?.message || 'Unable to load authorized payroll inputs');
    } finally {
      setBusy(false);
    }
  };

  const openConsistencyModal = async () => {
    if (!activeWorkspaceId) return;
    setConsistencyOpen(true);
    setRepairResult(null);
    setBusy(true);
    try {
      const scan = await hrmsApi.getConsistencyDiagnostics(activeWorkspaceId);
      setConsistencyData(scan);
    } catch (e: any) {
      setError(e?.message || 'Unable to scan cross-module consistency');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto max-w-[1440px] space-y-6 px-6 py-6">
      <HrmsPageHeader
        title="Payroll runs"
        subtitle="Draft, calculate, review exceptions, apply maker-checker approval, finalize immutable snapshots, and reconcile disbursements"
        actions={
          <>
            {canViewPayroll && (
              <button
                type="button"
                onClick={() => void openSimulator()}
                className="inline-flex h-9 items-center gap-2 rounded-lg border border-border bg-surface px-3 text-sm font-medium text-foreground hover:bg-surface-hover"
              >
                <span>Salary simulator</span>
              </button>
            )}
            {canPrepare && (
              <button
                type="button"
                onClick={() => void openInputsDrawer()}
                className="inline-flex h-9 items-center gap-2 rounded-lg border border-border bg-surface px-3 text-sm font-medium text-foreground hover:bg-surface-hover"
              >
                <span>Payroll inputs</span>
              </button>
            )}
            {canConsistency && (
              <button
                type="button"
                onClick={() => void openConsistencyModal()}
                className="inline-flex h-9 items-center gap-2 rounded-lg border border-border bg-surface px-3 text-sm font-medium text-foreground hover:bg-surface-hover"
              >
                <span>Consistency check</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => void loadRuns()}
              className="inline-flex h-9 items-center gap-2 rounded-lg border border-border bg-surface px-3 text-sm font-medium text-foreground hover:bg-surface-hover"
            >
              <RefreshCw className="h-4 w-4 text-muted-foreground" strokeWidth={1.5} />
              <span>Refresh</span>
            </button>
            {canPrepare && (
              <button
                type="button"
                onClick={() => setCreateOpen(true)}
                className="inline-flex h-9 items-center gap-2 rounded-lg bg-primary px-3.5 text-sm font-medium text-primary-foreground hover:bg-primary-hover"
              >
                <Plus className="h-4 w-4" strokeWidth={1.5} />
                <span>New payroll run</span>
              </button>
            )}
          </>
        }
      />

      <PayrollSubNav />

      {error && <div role="alert" className="rounded-xl border border-destructive/30 bg-surface p-4 text-sm text-destructive">{error}</div>}
      {notice && (
        <div role="status" className="flex items-center gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/5 px-4 py-3 text-sm text-emerald-700 dark:text-emerald-400">
          <CheckCircle2 className="h-4 w-4" strokeWidth={1.5} />
          <span>{notice}</span>
        </div>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Left run selector */}
        <aside className="space-y-2 lg:col-span-3">
          <h2 className="text-xs font-medium text-muted-foreground">Pay cycles ({runs.length})</h2>
          {loading ? (
            <p className="text-xs text-muted-foreground">Loading runs...</p>
          ) : runs.length === 0 ? (
            <div className="rounded-xl border border-dashed border-border bg-surface p-5 text-xs text-muted-foreground">
              No payroll runs yet. Click New payroll run to start.
            </div>
          ) : (
            runs.map((r) => (
              <button
                key={r.id}
                type="button"
                onClick={() => setSelectedRunId(r.id)}
                className={`w-full rounded-xl border p-3.5 text-left transition-colors ${
                  selectedRunId === r.id
                    ? 'border-foreground bg-surface-hover'
                    : 'border-border bg-surface hover:bg-surface-hover/60'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-xs font-medium text-foreground">{r.runNumber}</span>
                  <PayrollStatusBadge status={r.status} />
                </div>
                <div className="mt-1.5 flex items-center justify-between text-xs text-muted-foreground">
                  <span>{r.periodKey} · {r.runType.replace(/_/g, ' ')}</span>
                  <span className="font-mono text-foreground tabular-nums">{formatMoneyDisplay(r.totalNetPay, r.currency)}</span>
                </div>
              </button>
            ))
          )}
        </aside>

        {/* Right run workbench */}
        <div className="space-y-5 lg:col-span-9">
          {!detail ? (
            <div className="rounded-xl border border-border bg-surface p-10 text-center text-sm text-muted-foreground">
              Select a payroll run to review calculations, exceptions, reports, and payment reconciliation.
            </div>
          ) : (
            <>
              {/* Header & lifecycle actions */}
              <div className="rounded-xl border border-border bg-surface p-5 space-y-4">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                  <div>
                    <div className="flex flex-wrap items-center gap-2.5">
                      <h2 className="font-mono text-base font-semibold text-foreground">{detail.runNumber}</h2>
                      <PayrollStatusBadge status={detail.status} />
                      {detail.runType && (
                        <span className="rounded border border-border px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
                          {String(detail.runType).replace(/_/g, ' ')}
                        </span>
                      )}
                      {detail.status === 'FINALIZED' && Array.isArray(detail.items) && detail.items.length > 0 && (
                        <span className="rounded border border-border px-2 py-0.5 text-[11px] text-muted-foreground">
                          Payslips published: {detail.items.filter((it: any) => it.payslip?.isPublished).length}/{detail.items.length}
                          {' · '}
                          Paid reconciled: {detail.items.filter((it: any) => it.disbursementStatus === 'PAID_RECONCILED').length}/{detail.items.length}
                        </span>
                      )}
                    </div>
                    <p className="mt-1 text-xs text-muted-foreground">
                      Period {detail.periodKey} · {detail.employeeCount} employees · {detail.exceptionCount} exceptions
                      {detail.snapshotHash && <> · <span className="font-mono">SHA-256 {String(detail.snapshotHash).slice(0, 12)}</span></>}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {canPrepare && ['DRAFT', 'CALCULATED'].includes(detail.status) && (
                      <>
                        <button type="button" disabled={busy} onClick={() => activeWorkspaceId && void runAction(() => hrmsPayrollApi.calculateRun(activeWorkspaceId, detail.id), 'Recalculated payroll run.')} className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border px-2.5 text-xs font-medium text-foreground hover:bg-surface-hover">
                          <PlayCircle className="h-3.5 w-3.5" strokeWidth={1.5} />
                          <span>Recalculate</span>
                        </button>
                        <button type="button" disabled={busy} onClick={() => setAdjOpen(true)} className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border px-2.5 text-xs font-medium text-foreground hover:bg-surface-hover">
                          <Plus className="h-3.5 w-3.5" strokeWidth={1.5} />
                          <span>Adjustment</span>
                        </button>
                        <button type="button" disabled={busy} onClick={() => activeWorkspaceId && void runAction(() => hrmsPayrollApi.submitRun(activeWorkspaceId, detail.id), 'Submitted payroll run for authorized approval.')} className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-primary px-3 text-xs font-medium text-primary-foreground hover:bg-primary-hover">
                          <Send className="h-3.5 w-3.5" strokeWidth={1.5} />
                          <span>Submit for approval</span>
                        </button>
                      </>
                    )}
                    {canApprove && detail.runType === 'REVERSAL' && detail.status === 'PENDING_APPROVAL' && (
                      <>
                        {detail.preparedById && user?.id === detail.preparedById ? (
                          <span className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-2.5 py-1 text-[11px] font-medium text-amber-700 dark:text-amber-300">
                            This correction was prepared by you and requires an independent authorized reviewer.
                          </span>
                        ) : (
                          <>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() =>
                                activeWorkspaceId &&
                                void runAction(
                                  () =>
                                    hrmsPayrollApi.decideRunReversal(activeWorkspaceId, detail.id, {
                                      decision: 'APPROVE',
                                      expectedSnapshotHash: detail.snapshotHash || undefined,
                                    }),
                                  'Reversal independently approved and compensating entries posted.',
                                )
                              }
                              className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-emerald-600 px-3 text-xs font-medium text-white hover:bg-emerald-700"
                            >
                              <ShieldCheck className="h-3.5 w-3.5" strokeWidth={1.5} />
                              <span>Approve reversal</span>
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() =>
                                activeWorkspaceId &&
                                void runAction(
                                  () =>
                                    hrmsPayrollApi.decideRunReversal(activeWorkspaceId, detail.id, {
                                      decision: 'REJECT',
                                      expectedSnapshotHash: detail.snapshotHash || undefined,
                                    }),
                                  'Reversal request rejected. Original finalized payroll remains active.',
                                )
                              }
                              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-destructive/40 px-3 text-xs font-medium text-destructive hover:bg-destructive/5"
                            >
                              <span>Reject reversal</span>
                            </button>
                          </>
                        )}
                      </>
                    )}
                    {canApprove && detail.runType !== 'REVERSAL' && ['CALCULATED', 'PENDING_APPROVAL'].includes(detail.status) && (
                      detail.preparedById && user?.id === detail.preparedById ? (
                        <span className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-2.5 py-1 text-[11px] font-medium text-amber-700 dark:text-amber-300">
                          Prepared by you — requires an independent authorized reviewer.
                        </span>
                      ) : (
                        <button type="button" disabled={busy} onClick={() => activeWorkspaceId && void runAction(() => hrmsPayrollApi.approveRun(activeWorkspaceId, detail.id), 'Payroll run approved.')} className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-emerald-600 px-3 text-xs font-medium text-white hover:bg-emerald-700">
                          <ShieldCheck className="h-3.5 w-3.5" strokeWidth={1.5} />
                          <span>Approve run</span>
                        </button>
                      )
                    )}
                    {canApprove && detail.runType !== 'REVERSAL' && detail.status === 'APPROVED' && (
                      <button type="button" disabled={busy} onClick={() => activeWorkspaceId && void runAction(() => hrmsPayrollApi.lockRun(activeWorkspaceId, detail.id), 'Payroll run locked.')} className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border px-3 text-xs font-medium text-foreground hover:bg-surface-hover">
                        <Lock className="h-3.5 w-3.5" strokeWidth={1.5} />
                        <span>Lock</span>
                      </button>
                    )}
                    {canApprove && detail.runType !== 'REVERSAL' && ['APPROVED', 'LOCKED'].includes(detail.status) && (
                      <button type="button" disabled={busy} onClick={() => activeWorkspaceId && void runAction(() => hrmsPayrollApi.finalizeRun(activeWorkspaceId, detail.id), 'Finalized immutable payroll snapshots and generated payslips.')} className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-foreground px-3 text-xs font-medium text-background hover:opacity-90">
                        <CheckCircle2 className="h-3.5 w-3.5" strokeWidth={1.5} />
                        <span>Finalize &amp; freeze</span>
                      </button>
                    )}
                    {detail.status === 'FINALIZED' && detail.runType !== 'REVERSAL' && (canPrepare || canApprove) && (
                      <button type="button" disabled={busy} onClick={() => activeWorkspaceId && void runAction(() => hrmsPayrollApi.publishPayslips(activeWorkspaceId, detail.id), 'Published payslips to employees.')} className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-primary px-3 text-xs font-medium text-primary-foreground hover:bg-primary-hover">
                        <span>Publish payslips</span>
                      </button>
                    )}
                    {detail.status === 'FINALIZED' && detail.runType !== 'REVERSAL' && canDisburse && (
                      <button type="button" disabled={busy} onClick={() => activeWorkspaceId && void hrmsPayrollApi.exportBankTransferAdvice(activeWorkspaceId, detail.id)} className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border px-3 text-xs font-medium text-foreground hover:bg-surface-hover">
                        <Download className="h-3.5 w-3.5" strokeWidth={1.5} />
                        <span>Bank transfer CSV</span>
                      </button>
                    )}
                    {detail.status === 'FINALIZED' && detail.runType !== 'REVERSAL' && !detail.reversedByRunId && (canPrepare || canApprove) && (
                      <button type="button" disabled={busy} onClick={() => setReverseOpen(true)} className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-destructive/40 px-3 text-xs font-medium text-destructive hover:bg-destructive/5">
                        <RotateCcw className="h-3.5 w-3.5" strokeWidth={1.5} />
                        <span>Request reversal</span>
                      </button>
                    )}
                  </div>
                </div>

                {/* Totals strip */}
                <div className="grid grid-cols-2 gap-3 border-t border-border pt-4 text-xs sm:grid-cols-5">
                  <div><p className="text-muted-foreground">Gross</p><p className="mt-0.5 font-mono font-medium text-foreground tabular-nums">{formatMoneyDisplay(detail.totalGross, curr)}</p></div>
                  <div><p className="text-muted-foreground">Deductions</p><p className="mt-0.5 font-mono font-medium text-foreground tabular-nums">{formatMoneyDisplay(detail.totalDeductions, curr)}</p></div>
                  <div><p className="text-muted-foreground">Reimbursements</p><p className="mt-0.5 font-mono font-medium text-foreground tabular-nums">{formatMoneyDisplay(detail.totalReimbursements, curr)}</p></div>
                  <div><p className="text-muted-foreground">Net pay</p><p className="mt-0.5 font-mono font-semibold text-foreground tabular-nums">{formatMoneyDisplay(detail.totalNetPay, curr)}</p></div>
                  <div><p className="text-muted-foreground">Total CTC cost</p><p className="mt-0.5 font-mono font-medium text-foreground tabular-nums">{formatMoneyDisplay(detail.totalCtcCost, curr)}</p></div>
                </div>
              </div>

              {/* Part 10 Unified Readiness Center Banner */}
              {readinessData && (
                <section aria-label="Payroll readiness checklist" className="rounded-xl border border-border bg-surface p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-xs font-semibold uppercase tracking-wide text-foreground">
                        Readiness Center · {readinessData.periodKey}
                      </h3>
                      <span className="rounded-full border border-border px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
                        {readinessData.attendanceModuleSubscribed ? 'Attendance + HRMS Synced' : 'HRMS Payroll Inputs Mode'}
                      </span>
                      <span className="rounded-full border border-border px-2 py-0.5 font-mono text-[11px] text-muted-foreground">
                        Period {readinessData.periodStatus} v{readinessData.periodVersion}
                      </span>
                    </div>
                    <div className="flex items-center gap-3 text-xs">
                      <span className={readinessData.readiness?.blockerCount > 0 ? 'font-medium text-destructive' : 'text-emerald-600 dark:text-emerald-400'}>
                        {readinessData.readiness?.blockerCount || 0} blocker(s)
                      </span>
                      <span className="text-muted-foreground">{readinessData.readiness?.warningCount || 0} warning(s)</span>
                    </div>
                  </div>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-5">
                    {(readinessData.checklist || []).map((step: any) => (
                      <div key={step.key} className="rounded-lg border border-border bg-background/60 p-2.5 text-[11px]">
                        <div className="flex items-center justify-between gap-1">
                          <span className="font-mono text-muted-foreground">0{step.step}</span>
                          <span
                            className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-medium ${
                              step.status === 'DONE'
                                ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400'
                                : step.status === 'BLOCKED'
                                  ? 'bg-destructive/10 text-destructive'
                                  : step.status === 'WARNING'
                                    ? 'bg-amber-500/10 text-amber-700 dark:text-amber-400'
                                    : 'bg-muted text-foreground'
                            }`}
                          >
                            {step.status}
                          </span>
                        </div>
                        <p className="mt-1 font-medium text-foreground leading-snug">{step.title}</p>
                      </div>
                    ))}
                  </div>
                </section>
              )}

              {/* Sub-tabs */}
              <div className="flex flex-wrap gap-2">
                {([
                  ['register', `Line items (${(detail.items || []).length})`],
                  ['cutoff', `Attendance cut-off${detail.unresolvedDiscrepancyCount ? ` (${detail.unresolvedDiscrepancyCount})` : ''}`],
                  ['exceptions', `Exceptions (${detail.exceptionCount || 0})`],
                  ['reports', 'Reports & variance'],
                  ['reconcile', 'Manual UTR reconciliation'],
                ] as const).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setSubTab(key)}
                    className={`h-8 rounded-lg border px-3 text-xs font-medium transition-colors ${
                      subTab === key ? 'border-foreground bg-foreground text-background' : 'border-border bg-surface text-muted-foreground hover:text-foreground'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              {subTab === 'register' && (
                <div className="rounded-xl border border-border bg-surface">
                  <div tabIndex={0} role="region" aria-label="Payroll run register" className="overflow-x-auto">
                    <table className="w-full border-collapse text-left text-xs">
                      <thead className="sticky top-0 bg-muted/40 text-muted-foreground">
                        <tr className="border-b border-border">
                          <th scope="col" className="px-4 py-3 font-medium">Employee</th>
                          <th scope="col" className="px-3 py-3 text-right font-medium">Payable / LOP</th>
                          <th scope="col" className="px-3 py-3 text-right font-medium">Gross</th>
                          <th scope="col" className="px-3 py-3 text-right font-medium">PF / ESI / PT</th>
                          <th scope="col" className="px-3 py-3 text-right font-medium">TDS</th>
                          <th scope="col" className="px-3 py-3 text-right font-medium">Reimb / Arr</th>
                          <th scope="col" className="px-4 py-3 text-right font-medium">Net pay</th>
                          <th scope="col" className="px-3 py-3 text-right font-medium">Breakdown</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border">
                        {(detail.items || []).map((it: any) => (
                          <tr key={it.id} className="hover:bg-surface-hover/40">
                            <th scope="row" className="px-4 py-3 font-normal">
                              <div className="flex items-center gap-2">
                                <EmployeeCodeTag code={it.employee.employeeCode} />
                                <div>
                                  <p className="font-medium text-foreground">{it.employee.fullName}</p>
                                  <p className="text-[11px] text-muted-foreground">{it.attendanceSource.replace(/_/g, ' ')}</p>
                                </div>
                              </div>
                            </th>
                            <td className="px-3 py-3 text-right font-mono tabular-nums">{it.payableDays} / {it.lopDays}</td>
                            <td className="px-3 py-3 text-right font-mono tabular-nums">{formatMoneyDisplay(it.grossPay, curr)}</td>
                            <td className="px-3 py-3 text-right font-mono text-muted-foreground tabular-nums">
                              {formatMoneyDisplay(Number(it.pfEmployee) + Number(it.esiEmployee) + Number(it.ptDeduction), curr)}
                            </td>
                            <td className="px-3 py-3 text-right font-mono text-muted-foreground tabular-nums">{formatMoneyDisplay(it.tdsDeduction, curr)}</td>
                            <td className="px-3 py-3 text-right font-mono text-muted-foreground tabular-nums">
                              {formatMoneyDisplay(Number(it.reimbursements) + Number(it.arrearsAmount), curr)}
                            </td>
                            <td className="px-4 py-3 text-right font-mono font-medium text-foreground tabular-nums">{formatMoneyDisplay(it.netPay, curr)}</td>
                            <td className="px-3 py-3 text-right">
                              <button
                                type="button"
                                onClick={() => setBreakdownItem(it)}
                                className="h-7 rounded border border-border px-2 text-[11px] font-medium text-foreground hover:bg-surface-hover"
                              >
                                Inspect
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {subTab === 'cutoff' && (
                <div className="space-y-4 rounded-xl border border-border bg-surface p-5 text-xs">
                  {/* Monthly Attendance Closing & Snapshot Lock Lifecycle */}
                  <div className="rounded-lg border border-border bg-muted/20 p-4 space-y-3">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="text-sm font-semibold text-foreground">Monthly Attendance Closing ({detail.periodKey})</h3>
                          <PayrollStatusBadge status={periodClosing?.period?.status || 'DRAFT'} />
                          {periodClosing?.period?.version && (
                            <span className="font-mono text-[11px] text-muted-foreground">v{periodClosing.period.version}</span>
                          )}
                        </div>
                        <p className="text-muted-foreground mt-0.5">
                          {periodClosing?.period?.status === 'LOCKED'
                            ? `Locked ${periodClosing.period.lockedAt ? new Date(periodClosing.period.lockedAt).toLocaleString() : ''} · SHA-256 ${String(periodClosing.period.snapshotHash || '').slice(0, 12)}`
                            : 'Review attendance, resolve blockers, obtain approval, and lock monthly snapshots before finalizing payroll.'}
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        {periodClosing?.period?.status !== 'DRAFT' && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() =>
                              void (async () => {
                                if (!activeWorkspaceId || !detail?.periodKey) return;
                                setBusy(true);
                                try {
                                  const res = await hrmsApi.verifyAttendancePeriodSnapshots(activeWorkspaceId, detail.periodKey);
                                  setIntegrityResult(res);
                                  setIntegrityOpen(true);
                                } catch (e: any) {
                                  setError(e?.message || 'Unable to verify snapshot integrity');
                                } finally {
                                  setBusy(false);
                                }
                              })()
                            }
                            className="h-8 rounded-lg border border-border px-3 font-medium text-foreground hover:bg-surface-hover"
                          >
                            Verify Integrity &amp; Diff
                          </button>
                        )}
                        {canPrepare && periodClosing?.period?.status !== 'LOCKED' && (
                          <>
                            <input
                              type="text"
                              aria-label="Filter department ID for targeted prepare"
                              value={prepDepartmentFilter}
                              onChange={(e) => setPrepDepartmentFilter(e.target.value)}
                              placeholder="Optional dept ID..."
                              autoCorrect="off"
                              spellCheck={false}
                              className="h-8 w-36 rounded-lg border border-border bg-background px-2 text-xs"
                            />
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() =>
                                void runAction(async () => {
                                  await hrmsApi.prepareAttendancePeriod(
                                    activeWorkspaceId!,
                                    detail.periodKey,
                                    undefined,
                                    prepDepartmentFilter.trim() ? { departmentId: prepDepartmentFilter.trim() } : undefined,
                                  );
                                  const d = await hrmsApi.getAttendancePeriodDetail(activeWorkspaceId!, detail.periodKey);
                                  setPeriodClosing(d);
                                }, `Prepared attendance closing summary for ${detail.periodKey}.`)
                              }
                              className="h-8 rounded-lg border border-border px-3 font-medium text-foreground hover:bg-surface-hover"
                            >
                              Prepare &amp; Review
                            </button>
                          </>
                        )}
                        {canPrepare && ['UNDER_REVIEW', 'REOPENED'].includes(periodClosing?.period?.status) && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() =>
                              void runAction(async () => {
                                await hrmsApi.submitAttendancePeriod(activeWorkspaceId!, detail.periodKey);
                                const d = await hrmsApi.getAttendancePeriodDetail(activeWorkspaceId!, detail.periodKey);
                                setPeriodClosing(d);
                              }, `Submitted ${detail.periodKey} attendance closing for approval.`)
                            }
                            className="h-8 rounded-lg bg-primary px-3 font-medium text-primary-foreground hover:bg-primary-hover"
                          >
                            Submit Closing
                          </button>
                        )}
                        {canApprove && ['PENDING_APPROVAL', 'UNDER_REVIEW', 'REOPENED'].includes(periodClosing?.period?.status) && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() =>
                              void runAction(async () => {
                                await hrmsApi.decideAttendancePeriod(activeWorkspaceId!, detail.periodKey, 'APPROVE', 'Approved monthly attendance summary');
                                const d = await hrmsApi.getAttendancePeriodDetail(activeWorkspaceId!, detail.periodKey);
                                setPeriodClosing(d);
                              }, `Approved ${detail.periodKey} monthly attendance closing.`)
                            }
                            className="h-8 rounded-lg bg-emerald-600 px-3 font-medium text-white hover:bg-emerald-700"
                          >
                            Approve Closing
                          </button>
                        )}
                        {canApprove && periodClosing?.period?.status === 'APPROVED' && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() =>
                              void runAction(async () => {
                                await hrmsApi.lockAttendancePeriod(activeWorkspaceId!, detail.periodKey);
                                const d = await hrmsApi.getAttendancePeriodDetail(activeWorkspaceId!, detail.periodKey);
                                setPeriodClosing(d);
                              }, `Locked ${detail.periodKey} attendance snapshots for payroll.`)
                            }
                            className="h-8 rounded-lg bg-foreground px-3 font-medium text-background"
                          >
                            Lock &amp; Freeze Snapshots
                          </button>
                        )}
                        {canApprove && periodClosing?.period?.status === 'LOCKED' && detail.status !== 'FINALIZED' && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => setReopenOpen(true)}
                            className="h-8 rounded-lg border border-amber-500/40 px-3 font-medium text-amber-700 dark:text-amber-400 hover:bg-amber-500/10"
                          >
                            Controlled Reopen
                          </button>
                        )}
                      </div>
                    </div>

                    {(periodClosing?.rows || []).length > 0 && (
                      <div className="space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <label htmlFor="snap-search" className="text-[11px] font-medium text-muted-foreground">
                            Closing snapshot rows ({periodClosing.rows.length})
                          </label>
                          <input
                            id="snap-search"
                            type="search"
                            value={snapshotSearch}
                            onChange={(e) => setSnapshotSearch(e.target.value)}
                            placeholder="Filter by employee name or code..."
                            className="h-8 w-64 rounded-lg border border-border bg-background px-2.5 text-xs"
                          />
                        </div>
                        <div tabIndex={0} role="region" aria-label="Monthly attendance closing summary table" className="max-h-96 overflow-auto rounded-lg border border-border bg-surface">
                          <table className="w-full border-collapse text-left text-xs">
                            <thead className="sticky top-0 border-b border-border bg-muted/80 text-muted-foreground backdrop-blur">
                              <tr>
                                <th scope="col" className="px-3 py-2 font-medium">Employee</th>
                                <th scope="col" className="px-3 py-2 text-right font-medium">Basis</th>
                                <th scope="col" className="px-3 py-2 text-right font-medium">Payable</th>
                                <th scope="col" className="px-3 py-2 text-right font-medium">Paid Leave</th>
                                <th scope="col" className="px-3 py-2 text-right font-medium">LOP (Late)</th>
                                <th scope="col" className="px-3 py-2 text-right font-medium">OT (WD/WK/HL/NG)</th>
                                <th scope="col" className="px-3 py-2 text-right font-medium">Allowances</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-border">
                              {periodClosing.rows
                                .filter((row: any) => {
                                  const q = snapshotSearch.trim().toLowerCase();
                                  if (!q) return true;
                                  return `${row.employeeCode || ''} ${row.fullName || ''}`.toLowerCase().includes(q);
                                })
                                .map((row: any) => (
                                  <tr key={row.employeeId}>
                                    <td className="px-3 py-2 font-medium text-foreground">
                                      {row.employeeCode} · {row.fullName}
                                    </td>
                                    <td className="px-3 py-2 text-right font-mono text-[11px] text-muted-foreground">
                                      {String(row.lopDayBasisApplied || 'CALENDAR_DAYS').replace(/_/g, ' ')}
                                    </td>
                                    <td className="px-3 py-2 text-right font-mono tabular-nums">{Number(row.payableDays || 0).toFixed(2)}d</td>
                                    <td className="px-3 py-2 text-right font-mono tabular-nums">{Number(row.paidLeaveDays || 0).toFixed(2)}d</td>
                                    <td className="px-3 py-2 text-right font-mono tabular-nums">
                                      {Number(row.lopDays || 0).toFixed(2)}d
                                      {Number(row.lateDeductionDays || 0) > 0 && (
                                        <span className="ml-1 text-[10px] text-amber-600 dark:text-amber-400">
                                          (+{Number(row.lateDeductionDays).toFixed(2)}d)
                                        </span>
                                      )}
                                    </td>
                                    <td className="px-3 py-2 text-right font-mono tabular-nums">
                                      {(Number(row.approvedOvertimeMinutes || 0) / 60).toFixed(1)}h
                                      <span className="ml-1 text-[10px] text-muted-foreground">
                                        ({(Number(row.weekdayOvertimeMinutes || 0) / 60).toFixed(1)}/
                                        {(Number(row.weekendOvertimeMinutes || 0) / 60).toFixed(1)}/
                                        {(Number(row.holidayOvertimeMinutes || 0) / 60).toFixed(1)}/
                                        {(Number(row.nightOvertimeMinutes || 0) / 60).toFixed(1)})
                                      </span>
                                    </td>
                                    <td className="px-3 py-2 text-right font-mono tabular-nums">
                                      {formatMoneyDisplay(Number(row.shiftAllowanceAmount || 0), curr)}
                                    </td>
                                  </tr>
                                ))}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    )}
                  </div>

                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-border pb-4">
                    <div>
                      <h3 className="text-sm font-semibold text-foreground">Attendance Cut-off & Discrepancy Reconciliation</h3>
                      <p className="text-muted-foreground mt-0.5">
                        {cutoffData?.attendanceReconciledAt
                          ? `Reconciled on ${new Date(cutoffData.attendanceReconciledAt).toLocaleString()}`
                          : cutoffData?.readyForFinalization
                            ? 'No open discrepancies blocking finalization.'
                            : 'Open discrepancies must be resolved or waived before finalizing this payroll run.'}
                      </p>
                    </div>
                    {canApprove && detail.status !== 'FINALIZED' && detail.status !== 'REVERSED' && (
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() =>
                            void runAction(
                              () => hrmsApi.reconcilePayrollAttendance(activeWorkspaceId!, detail.id, { waiveOpenDiscrepancies: false }),
                              'Attendance cut-off synchronized cleanly.',
                            )
                          }
                          className="h-8 rounded-lg border border-border px-3 font-medium text-foreground hover:bg-surface-hover"
                        >
                          Sync & Verify Cut-off
                        </button>
                        {(cutoffData?.openDiscrepancies || []).length > 0 && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() =>
                              void runAction(
                                () =>
                                  hrmsApi.reconcilePayrollAttendance(activeWorkspaceId!, detail.id, {
                                    waiveOpenDiscrepancies: true,
                                    note: 'Waived during payroll finalization review',
                                  }),
                                'Remaining open discrepancies waived & cut-off stamped.',
                              )
                            }
                            className="h-8 rounded-lg bg-foreground px-3 font-medium text-background"
                          >
                            Waive & Stamp Cut-off
                          </button>
                        )}
                      </div>
                    )}
                  </div>

                  {(cutoffData?.openDiscrepancies || []).length > 0 && (
                    <div className="space-y-2">
                      <p className="font-medium text-foreground">Open Discrepancies ({cutoffData.openDiscrepancies.length})</p>
                      {cutoffData.openDiscrepancies.map((d: any) => (
                        <div key={d.id} className="flex items-center justify-between rounded-lg border border-amber-500/30 bg-amber-500/5 px-3 py-2">
                          <div>
                            <span className="font-mono font-medium text-foreground">{d.employee?.employeeCode}</span>{' '}
                            <span className="font-medium text-foreground">{d.employee?.fullName}</span>{' '}
                            <span className="text-muted-foreground">· {String(d.date).slice(0, 10)}</span>
                          </div>
                          <span className="font-mono text-amber-600 dark:text-amber-400">{d.discrepancyCode}</span>
                        </div>
                      ))}
                    </div>
                  )}

                  {retroList.length > 0 && (
                    <div className="space-y-2 border-t border-border pt-4">
                      <p className="font-medium text-foreground">Post-Finalization Retro Adjustments ({retroList.length})</p>
                      {retroList.map((ra: any) => {
                        const isSelfMaker = Boolean(user?.id && ra.createdById && user.id === ra.createdById);
                        const isAffectedSelf = Boolean(user?.id && ra.employee?.userId && user.id === ra.employee.userId);
                        const isReversalReq = Boolean(ra.reversalOfId || ra.deltaCategory === 'REVERSAL');
                        return (
                        <div key={ra.id} className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 rounded-lg border border-border px-3 py-2">
                          <div>
                            <span className="font-medium text-foreground">{ra.employee?.fullName}</span>{' '}
                            <span className="font-mono text-muted-foreground">({ra.targetPeriodKey})</span>
                            {isReversalReq && (
                              <span className="ml-1.5 rounded bg-destructive/10 px-1.5 py-0.5 text-[10px] font-medium text-destructive">
                                Reversal Request
                              </span>
                            )}
                            <p className="text-muted-foreground">
                              Delta: {ra.deltaPayableDays >= 0 ? `+${ra.deltaPayableDays}` : ra.deltaPayableDays}d payable ·{' '}
                              {ra.deltaOvertimeHours}h OT{Number(ra.deltaAmount || 0) !== 0 ? ` · ${formatMoneyDisplay(ra.deltaAmount, curr)}` : ''} — {ra.reason}
                            </p>
                          </div>
                          <div className="flex flex-wrap items-center gap-2 shrink-0">
                            <span className="font-mono text-[11px] text-muted-foreground">{ra.status}</span>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() =>
                                void (async () => {
                                  if (!activeWorkspaceId) return;
                                  try {
                                    const val = await hrmsPayrollApi.previewRetroAdjustment(activeWorkspaceId, ra.id);
                                    setRetroPreview({ id: ra.id, data: val });
                                  } catch (e: any) {
                                    setError(e?.message || 'Unable to preview retro valuation');
                                  }
                                })()
                              }
                              className="h-7 rounded border border-border px-2 text-[11px] font-medium hover:bg-surface-hover"
                            >
                              Preview value
                            </button>
                            {ra.status === 'PENDING_REVIEW' && canApprove && (
                              isSelfMaker || isAffectedSelf ? (
                                <span
                                  className="rounded border border-amber-500/30 bg-amber-500/10 px-2 py-1 text-[10px] font-medium text-amber-700 dark:text-amber-300"
                                  title="This correction was prepared by you or affects your own payroll and requires an independent authorized reviewer."
                                >
                                  {isAffectedSelf
                                    ? 'Affects your own payroll — independent reviewer required'
                                    : 'This correction was prepared by you and requires an independent authorized reviewer.'}
                                </span>
                              ) : (
                                <>
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() =>
                                      void runAction(
                                        () =>
                                          hrmsApi.decidePayrollRetroAdjustment(activeWorkspaceId!, ra.id, 'APPROVE', undefined, {
                                            expectedReviewHash: ra.reviewPayloadHash || undefined,
                                          }),
                                        isReversalReq
                                          ? 'Retro reversal independently approved.'
                                          : 'Retro adjustment approved for next payroll calculation.',
                                      )
                                    }
                                    className="h-7 rounded border border-border px-2 text-[11px] font-medium hover:bg-surface-hover"
                                  >
                                    Approve
                                  </button>
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() =>
                                      void runAction(
                                        () =>
                                          hrmsApi.decidePayrollRetroAdjustment(activeWorkspaceId!, ra.id, 'REJECT', undefined, {
                                            expectedReviewHash: ra.reviewPayloadHash || undefined,
                                          }),
                                        isReversalReq ? 'Retro reversal rejected.' : 'Retro adjustment rejected.',
                                      )
                                    }
                                    className="h-7 rounded border border-border px-2 text-[11px] text-destructive hover:bg-surface-hover"
                                  >
                                    Reject
                                  </button>
                                </>
                              )
                            )}
                            {!isReversalReq && ['APPROVED', 'APPLIED'].includes(ra.status) && (canPrepare || canApprove) && (
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => {
                                  setRetroReverseTarget(ra);
                                  setRetroReverseReason('');
                                }}
                                className="h-7 rounded border border-destructive/40 px-2 text-[11px] text-destructive hover:bg-destructive/5"
                              >
                                Request reversal
                              </button>
                            )}
                          </div>
                        </div>
                        );
                      })}
                      {retroPreview && (
                        <div className="rounded-lg border border-border bg-muted/30 p-3 text-xs space-y-1">
                          <div className="flex items-center justify-between">
                            <span className="font-medium text-foreground">
                              Retro Valuation · {retroPreview.data?.employee?.employeeCode} {retroPreview.data?.employee?.fullName}
                            </span>
                            <button type="button" onClick={() => setRetroPreview(null)} className="text-[11px] text-muted-foreground hover:text-foreground">
                              Dismiss
                            </button>
                          </div>
                          {retroPreview.data?.hasCompensation ? (
                            <p className="font-mono text-muted-foreground tabular-nums">
                              Basis: {retroPreview.data.lopDayBasis} ({retroPreview.data.basisDays}d) · Day Rate {formatMoneyDisplay(retroPreview.data.perDayRate, curr)} · Day Δ {formatMoneyDisplay(retroPreview.data.dayDeltaAmount, curr)} · OT Δ {formatMoneyDisplay(retroPreview.data.overtimeDeltaAmount, curr)} · Total Est.{' '}
                              <span className="font-semibold text-foreground">{formatMoneyDisplay(retroPreview.data.estimatedTotalAmount, curr)}</span>
                            </p>
                          ) : (
                            <p className="text-amber-600 dark:text-amber-400">No active compensation record found for monetary valuation.</p>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}

              {subTab === 'exceptions' && (
                <div className="space-y-2 rounded-xl border border-border bg-surface p-5 text-xs">
                  {(detail.exceptionsSummary || []).length === 0 ? (
                    <p className="text-muted-foreground">No payroll exceptions flagged for this run.</p>
                  ) : (
                    detail.exceptionsSummary.map((ex: any, idx: number) => (
                      <div key={idx} className="flex items-start justify-between gap-3 rounded-lg border border-border p-3">
                        <div className="flex items-start gap-2">
                          <AlertTriangle className={`mt-0.5 h-4 w-4 shrink-0 ${ex.severity === 'ERROR' ? 'text-destructive' : 'text-amber-600'}`} strokeWidth={1.5} />
                          <div>
                            <p className="font-medium text-foreground">{ex.employeeCode} · {ex.fullName} — {ex.code}</p>
                            <p className="text-muted-foreground">{ex.message}</p>
                          </div>
                        </div>
                        <span className="font-mono text-[11px] text-muted-foreground">{ex.severity}</span>
                      </div>
                    ))
                  )}
                </div>
              )}

              {subTab === 'reports' && (
                <div className="space-y-4 rounded-xl border border-border bg-surface p-5 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap gap-1.5">
                      {(['register', 'department-costs', 'deductions', 'reimbursements', 'variance'] as const).map((rt) => (
                        <button
                          key={rt}
                          type="button"
                          onClick={() => setReportType(rt)}
                          className={`h-7 rounded border px-2.5 text-xs ${reportType === rt ? 'border-foreground bg-foreground text-background' : 'border-border text-muted-foreground hover:text-foreground'}`}
                        >
                          {rt.replace(/-/g, ' ')}
                        </button>
                      ))}
                    </div>
                    {reportType !== 'variance' && activeWorkspaceId && (
                      <div className="flex gap-1.5">
                        <button type="button" onClick={() => void hrmsPayrollApi.downloadRunReport(activeWorkspaceId, detail.id, reportType, 'csv')} className="inline-flex h-7 items-center gap-1 rounded border border-border px-2.5 text-xs text-foreground hover:bg-surface-hover">
                          <Download className="h-3.5 w-3.5" strokeWidth={1.5} /><span>CSV</span>
                        </button>
                        <button type="button" onClick={() => void hrmsPayrollApi.downloadRunReport(activeWorkspaceId, detail.id, reportType, 'xlsx')} className="inline-flex h-7 items-center gap-1 rounded border border-border px-2.5 text-xs text-foreground hover:bg-surface-hover">
                          <Download className="h-3.5 w-3.5" strokeWidth={1.5} /><span>XLSX</span>
                        </button>
                      </div>
                    )}
                  </div>

                  {reportType === 'variance' ? (
                    reportData?.variance ? (
                      <div className="space-y-3">
                        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                          <div className="rounded-lg border border-border p-3"><p className="text-muted-foreground">Headcount</p><p className="mt-1 font-mono text-foreground">{reportData.variance.previousHeadcount} → {reportData.variance.currentHeadcount}</p></div>
                          <div className="rounded-lg border border-border p-3"><p className="text-muted-foreground">Gross delta</p><p className="mt-1 font-mono text-foreground">{formatMoneyDisplay(reportData.variance.grossDelta, curr)}</p></div>
                          <div className="rounded-lg border border-border p-3"><p className="text-muted-foreground">Net delta</p><p className="mt-1 font-mono text-foreground">{formatMoneyDisplay(reportData.variance.netDelta, curr)}</p></div>
                          <div className="rounded-lg border border-border p-3"><p className="text-muted-foreground">Net variance %</p><p className="mt-1 font-mono text-foreground">{reportData.variance.netDeltaPct}%</p></div>
                        </div>
                      </div>
                    ) : (
                      <p className="text-muted-foreground">No prior finalized regular run found for period-over-period variance comparison.</p>
                    )
                  ) : reportData?.headers ? (
                    <div tabIndex={0} role="region" aria-label="Payroll report table" className="overflow-x-auto">
                      <table className="w-full border-collapse text-left text-xs">
                        <thead className="border-b border-border bg-muted/40 text-muted-foreground">
                          <tr>
                            {reportData.headers.map((h: any) => <th key={h.key} scope="col" className="px-3 py-2 font-medium">{h.label}</th>)}
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-border">
                          {(reportData.rows || []).map((row: any, i: number) => (
                            <tr key={i}>
                              {reportData.headers.map((h: any) => <td key={h.key} className="px-3 py-2 font-mono tabular-nums">{String(row[h.key] ?? '')}</td>)}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ) : null}
                </div>
              )}

              {subTab === 'reconcile' && (
                <div className="space-y-4 rounded-xl border border-border bg-surface p-5 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-muted-foreground">
                      Manual bank payment reconciliation only — no live bank transfers are initiated automatically.
                    </p>
                    {detail.status === 'FINALIZED' && canDisburse && (
                      <button type="button" disabled={busy} onClick={() => void handleSaveReconciliation()} className="h-8 rounded-lg bg-primary px-3 text-xs font-medium text-primary-foreground hover:bg-primary-hover">
                        Save UTR reconciliation
                      </button>
                    )}
                  </div>
                  <div className="divide-y divide-border">
                    {(detail.items || []).map((it: any) => (
                      <div key={it.id} className="flex flex-wrap items-center justify-between gap-3 py-2.5">
                        <div>
                          <p className="font-medium text-foreground">{it.employee.employeeCode} · {it.employee.fullName}</p>
                          <p className="font-mono text-muted-foreground tabular-nums">Net {formatMoneyDisplay(it.netPay, curr)}</p>
                        </div>
                        <div className="flex items-center gap-2">
                          <select
                            aria-label={`Disbursement status for ${it.employee.fullName}`}
                            disabled={detail.status !== 'FINALIZED' || !canDisburse}
                            value={utrMap[it.id]?.status || 'PENDING'}
                            onChange={(e) => setUtrMap((m) => ({ ...m, [it.id]: { ...m[it.id], status: e.target.value } }))}
                            className="h-8 rounded border border-border bg-background px-2 text-xs"
                          >
                            <option value="PENDING">Pending</option>
                            <option value="EXPORTED">Exported</option>
                            <option value="PAID_RECONCILED">Paid (UTR verified)</option>
                            <option value="FAILED">Failed / returned</option>
                            <option value="HELD">Held</option>
                          </select>
                          <input
                            type="text"
                            aria-label={`UTR reference for ${it.employee.fullName}`}
                            disabled={detail.status !== 'FINALIZED' || !canDisburse}
                            autoCorrect="off"
                            spellCheck={false}
                            placeholder="Bank UTR / ref"
                            value={utrMap[it.id]?.ref || ''}
                            onChange={(e) => setUtrMap((m) => ({ ...m, [it.id]: { ...m[it.id], ref: e.target.value } }))}
                            className="h-8 w-44 rounded border border-border bg-background px-2 font-mono text-xs"
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </div>

      {/* Create Run Dialog */}
      <NativeModalDialog open={createOpen} title="Create payroll run" subtitle="Duplicate active regular runs for the same period are automatically blocked." onClose={() => setCreateOpen(false)}>
        <form onSubmit={handleCreateRun} className="space-y-4">
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label htmlFor="cr-period" className="block text-xs font-medium text-foreground">Pay period (YYYY-MM) *</label>
              <input id="cr-period" required pattern="\d{4}-\d{2}" value={createForm.periodKey} onChange={(e) => setCreateForm((f) => ({ ...f, periodKey: e.target.value }))} className="mt-1 h-10 w-full rounded-lg border border-border bg-background px-3 font-mono text-sm" />
            </div>
            <div>
              <label htmlFor="cr-type" className="block text-xs font-medium text-foreground">Run type</label>
              <select id="cr-type" value={createForm.runType} onChange={(e) => setCreateForm((f) => ({ ...f, runType: e.target.value }))} className="mt-1 h-10 w-full rounded-lg border border-border bg-background px-3 text-sm">
                <option value="REGULAR">Regular cycle</option>
                <option value="OFF_CYCLE">Off-cycle</option>
                <option value="FULL_AND_FINAL">Full &amp; final settlement</option>
                <option value="CORRECTION">Correction</option>
              </select>
            </div>
          </div>
          <div>
            <label htmlFor="cr-paydate" className="block text-xs font-medium text-foreground">Planned pay date</label>
            <input id="cr-paydate" type="date" value={createForm.payDate} onChange={(e) => setCreateForm((f) => ({ ...f, payDate: e.target.value }))} className="mt-1 h-10 w-full rounded-lg border border-border bg-background px-3 text-sm" />
          </div>
          <div>
            <label htmlFor="cr-notes" className="block text-xs font-medium text-foreground">Notes</label>
            <input id="cr-notes" value={createForm.notes} onChange={(e) => setCreateForm((f) => ({ ...f, notes: e.target.value }))} placeholder="Monthly payroll cycle" className="mt-1 h-10 w-full rounded-lg border border-border bg-background px-3 text-sm" />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setCreateOpen(false)} className="h-9 rounded-lg border border-border px-3.5 text-sm font-medium text-foreground hover:bg-surface-hover">Cancel</button>
            <button type="submit" disabled={busy} className="h-9 rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground hover:bg-primary-hover disabled:opacity-50">
              {busy ? 'Calculating...' : 'Create & calculate'}
            </button>
          </div>
        </form>
      </NativeModalDialog>

      {/* Adjustment Dialog */}
      <NativeModalDialog open={adjOpen} title="Add employee adjustment" subtitle="Every adjustment requires a documented reason and recalculates the run." onClose={() => setAdjOpen(false)}>
        <form onSubmit={handleAddAdjustment} className="space-y-4">
          <div>
            <label htmlFor="adj-emp" className="block text-xs font-medium text-foreground">Employee *</label>
            <select id="adj-emp" required value={adjForm.employeeId} onChange={(e) => setAdjForm((f) => ({ ...f, employeeId: e.target.value }))} className="mt-1 h-10 w-full rounded-lg border border-border bg-background px-3 text-sm">
              <option value="">Select employee</option>
              {(detail?.items || []).map((it: any) => (
                <option key={it.employee.id} value={it.employee.id}>{it.employee.employeeCode} · {it.employee.fullName}</option>
              ))}
            </select>
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label htmlFor="adj-type" className="block text-xs font-medium text-foreground">Adjustment type</label>
              <select id="adj-type" value={adjForm.adjustmentType} onChange={(e) => setAdjForm((f) => ({ ...f, adjustmentType: e.target.value }))} className="mt-1 h-10 w-full rounded-lg border border-border bg-background px-3 text-sm">
                <option value="EARNING">Earning / bonus</option>
                <option value="DEDUCTION">Deduction</option>
                <option value="REIMBURSEMENT">Reimbursement</option>
                <option value="LOP_DAYS_OVERRIDE">LOP days override</option>
                <option value="TAX_OVERRIDE">Tax (TDS) override</option>
                <option value="NOTICE_PAY">Notice pay</option>
                <option value="SEVERANCE">Severance</option>
              </select>
            </div>
            <div>
              <label htmlFor="adj-amt" className="block text-xs font-medium text-foreground">Amount / days *</label>
              <input id="adj-amt" type="text" inputMode="decimal" required value={adjForm.amount} onChange={(e) => setAdjForm((f) => ({ ...f, amount: e.target.value }))} className="mt-1 h-10 w-full rounded-lg border border-border bg-background px-3 font-mono text-sm" />
            </div>
          </div>
          <div>
            <label htmlFor="adj-lbl" className="block text-xs font-medium text-foreground">Line item label *</label>
            <input id="adj-lbl" required value={adjForm.label} onChange={(e) => setAdjForm((f) => ({ ...f, label: e.target.value }))} placeholder="Spot recognition bonus" className="mt-1 h-10 w-full rounded-lg border border-border bg-background px-3 text-sm" />
          </div>
          <div>
            <label htmlFor="adj-rsn" className="block text-xs font-medium text-foreground">Mandatory audit reason *</label>
            <input id="adj-rsn" required minLength={3} value={adjForm.reason} onChange={(e) => setAdjForm((f) => ({ ...f, reason: e.target.value }))} placeholder="Approved by VP Engineering in Q4 review" className="mt-1 h-10 w-full rounded-lg border border-border bg-background px-3 text-sm" />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setAdjOpen(false)} className="h-9 rounded-lg border border-border px-3.5 text-sm font-medium text-foreground hover:bg-surface-hover">Cancel</button>
            <button type="submit" disabled={busy} className="h-9 rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground hover:bg-primary-hover disabled:opacity-50">Apply adjustment</button>
          </div>
        </form>
      </NativeModalDialog>

      {/* Reversal Confirmation Dialog (safe Cancel gets autofocus per Modern Web Guidance) */}
      <NativeModalDialog open={reverseOpen} title={`Request reversal for payroll run ${detail?.runNumber || ''}?`} subtitle="Submits a pending reversal request for independent authorized approval. Original finalized payroll, payslips, and balances remain unchanged until approved." onClose={() => setReverseOpen(false)}>
        <form onSubmit={handleReverse} className="space-y-4">
          <div>
            <label htmlFor="rev-rsn" className="block text-xs font-medium text-foreground">Mandatory reversal reason *</label>
            <textarea id="rev-rsn" required minLength={5} rows={3} value={reverseReason} onChange={(e) => setReverseReason(e.target.value)} placeholder="Explain why this finalized run is being reversed" className="mt-1 w-full rounded-lg border border-border bg-background p-3 text-sm" />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" autoFocus onClick={() => setReverseOpen(false)} className="h-9 rounded-lg border border-border px-3.5 text-sm font-medium text-foreground hover:bg-surface-hover">Cancel</button>
            <button type="submit" disabled={busy} className="h-9 rounded-lg bg-destructive px-4 text-sm font-medium text-white hover:opacity-90 disabled:opacity-50">Confirm reversal</button>
          </div>
        </form>
      </NativeModalDialog>

      <NativeModalDialog
        open={reopenOpen}
        title={`Reopen monthly attendance ${detail?.periodKey || ''}?`}
        subtitle="Creates a full audit trail entry, bumps snapshot version for the next lock, and unlocks attendance days not yet frozen inside a finalized payroll run."
        onClose={() => setReopenOpen(false)}
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!activeWorkspaceId || !detail?.periodKey || reopenReason.trim().length < 5) return;
            void runAction(async () => {
              await hrmsApi.reopenAttendancePeriod(activeWorkspaceId, detail.periodKey, reopenReason.trim());
              const d = await hrmsApi.getAttendancePeriodDetail(activeWorkspaceId, detail.periodKey);
              setPeriodClosing(d);
              setReopenOpen(false);
              setReopenReason('');
            }, `Reopened attendance period ${detail.periodKey} for controlled corrections.`);
          }}
          className="space-y-4"
        >
          <div>
            <label htmlFor="reopen-rsn" className="block text-xs font-medium text-foreground">Mandatory audit reason *</label>
            <textarea
              id="reopen-rsn"
              required
              minLength={5}
              rows={3}
              value={reopenReason}
              onChange={(e) => setReopenReason(e.target.value)}
              placeholder="Reason for unlocking attendance period"
              className="mt-1 w-full rounded-lg border border-border bg-background p-3 text-sm"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" autoFocus onClick={() => setReopenOpen(false)} className="h-9 rounded-lg border border-border px-3.5 text-sm font-medium text-foreground hover:bg-surface-hover">
              Cancel
            </button>
            <button type="submit" disabled={busy} className="h-9 rounded-lg bg-foreground px-4 text-sm font-medium text-background hover:opacity-90 disabled:opacity-50">
              Confirm reopen
            </button>
          </div>
        </form>
      </NativeModalDialog>

      {/* Run Item Breakdown Dialog */}
      <NativeModalDialog
        open={Boolean(breakdownItem)}
        title={`Salary Breakdown · ${breakdownItem?.employee?.fullName || ''}`}
        subtitle={`${breakdownItem?.employee?.employeeCode || ''} · Payable ${breakdownItem?.payableDays || 0}d · LOP ${breakdownItem?.lopDays || 0}d`}
        onClose={() => setBreakdownItem(null)}
      >
        {breakdownItem && (
          <div className="space-y-4 text-xs">
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              <div className="rounded-lg border border-border p-2.5">
                <p className="text-muted-foreground">Weekday OT</p>
                <p className="font-mono font-medium tabular-nums">{breakdownItem.breakdown?.overtimeCategories?.weekdayHours ?? '0'}h</p>
              </div>
              <div className="rounded-lg border border-border p-2.5">
                <p className="text-muted-foreground">Weekend OT</p>
                <p className="font-mono font-medium tabular-nums">{breakdownItem.breakdown?.overtimeCategories?.weekendHours ?? '0'}h</p>
              </div>
              <div className="rounded-lg border border-border p-2.5">
                <p className="text-muted-foreground">Holiday OT</p>
                <p className="font-mono font-medium tabular-nums">{breakdownItem.breakdown?.overtimeCategories?.holidayHours ?? '0'}h</p>
              </div>
              <div className="rounded-lg border border-border p-2.5">
                <p className="text-muted-foreground">Night OT</p>
                <p className="font-mono font-medium tabular-nums">{breakdownItem.breakdown?.overtimeCategories?.nightHours ?? '0'}h</p>
              </div>
            </div>

            <div className="rounded-lg border border-border p-3 space-y-2">
              <div className="flex items-center justify-between">
                <span className="font-medium text-foreground">Shift &amp; Attendance Allowances</span>
                <span className="font-mono font-semibold tabular-nums">
                  {formatMoneyDisplay(breakdownItem.breakdown?.shiftAllowanceAmount || 0, curr)}
                </span>
              </div>
              {(breakdownItem.breakdown?.allowanceExplanations || []).length > 0 ? (
                <ul className="space-y-1 text-[11px] text-muted-foreground">
                  {breakdownItem.breakdown.allowanceExplanations.map((ax: any, idx: number) => (
                    <li key={idx} className="flex justify-between gap-2">
                      <span>{ax.dateKey || ax.type || 'Allowance'} · {ax.reason || ax.shiftCode || ''}</span>
                      <span className="font-mono text-foreground tabular-nums">{formatMoneyDisplay(ax.amount || 0, curr)}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-[11px] text-muted-foreground">No per-day attendance allowance items on this cycle.</p>
              )}
            </div>

            <div className="flex items-center justify-between rounded-lg border border-border p-3">
              <span className="font-medium text-foreground">Retro Attendance Adjustments Applied</span>
              <span className="font-mono font-semibold tabular-nums">
                {formatMoneyDisplay(breakdownItem.breakdown?.retroAdjustmentAmount || 0, curr)}
              </span>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="rounded-lg border border-border p-3 space-y-1">
                <p className="font-medium text-foreground">Earnings</p>
                {(breakdownItem.breakdown?.earnings || []).map((ln: any, idx: number) => (
                  <div key={idx} className="flex justify-between gap-2 text-[11px]">
                    <span className="text-muted-foreground">{ln.name || ln.code}</span>
                    <span className="font-mono tabular-nums">{formatMoneyDisplay(ln.amount || 0, curr)}</span>
                  </div>
                ))}
              </div>
              <div className="rounded-lg border border-border p-3 space-y-1">
                <p className="font-medium text-foreground">Deductions</p>
                {(breakdownItem.breakdown?.deductions || []).map((ln: any, idx: number) => (
                  <div key={idx} className="flex justify-between gap-2 text-[11px]">
                    <span className="text-muted-foreground">{ln.name || ln.code}</span>
                    <span className="font-mono tabular-nums">{formatMoneyDisplay(ln.amount || 0, curr)}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
      </NativeModalDialog>

      {/* Snapshot Integrity & Version Diff Dialog */}
      <NativeModalDialog
        open={integrityOpen}
        title={`Snapshot Integrity Verification · ${integrityResult?.periodKey || detail?.periodKey || ''}`}
        subtitle={`Period status ${integrityResult?.status || '—'} · Version v${integrityResult?.version || 1}`}
        onClose={() => setIntegrityOpen(false)}
      >
        {integrityResult && (
          <div className="space-y-4 text-xs">
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div className="rounded-lg border border-border p-2.5">
                <p className="text-muted-foreground">Overall check</p>
                <p className={`font-medium ${integrityResult.integrityPassed ? 'text-emerald-600 dark:text-emerald-400' : 'text-destructive'}`}>
                  {integrityResult.integrityPassed ? 'PASSED' : 'FAILED'}
                </p>
              </div>
              <div className="rounded-lg border border-border p-2.5">
                <p className="text-muted-foreground">Period SHA-256</p>
                <p className="font-mono">{integrityResult.periodHashValid ? 'Valid' : 'Mismatch'}</p>
              </div>
              <div className="rounded-lg border border-border p-2.5">
                <p className="text-muted-foreground">Row hashes ({integrityResult.snapshotCount})</p>
                <p className="font-mono">{integrityResult.mismatchedRows?.length || 0} mismatch</p>
              </div>
              <div className="rounded-lg border border-border p-2.5">
                <p className="text-muted-foreground">Post-lock edits</p>
                <p className="font-mono">{integrityResult.postLockModifiedCount || 0} record(s)</p>
              </div>
            </div>
            {(integrityResult.versionDiff || []).length > 0 && (
              <div className="space-y-1.5">
                <p className="font-medium text-foreground">Changes vs previous snapshot version</p>
                <div className="max-h-48 overflow-auto rounded-lg border border-border">
                  <table className="w-full text-left text-[11px]">
                    <thead className="bg-muted/40 text-muted-foreground">
                      <tr>
                        <th className="px-3 py-1.5">Employee</th>
                        <th className="px-3 py-1.5 text-right">Prev Payable</th>
                        <th className="px-3 py-1.5 text-right">Cur Payable</th>
                        <th className="px-3 py-1.5 text-right">Δ Days / OT</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {integrityResult.versionDiff.map((vd: any) => (
                        <tr key={vd.employeeId}>
                          <td className="px-3 py-1.5">{vd.employeeCode} · {vd.fullName}</td>
                          <td className="px-3 py-1.5 text-right font-mono tabular-nums">{vd.prevPayableDays}d</td>
                          <td className="px-3 py-1.5 text-right font-mono tabular-nums">{vd.currentPayableDays}d</td>
                          <td className="px-3 py-1.5 text-right font-mono tabular-nums">
                            {vd.deltaPayableDays >= 0 ? `+${vd.deltaPayableDays}` : vd.deltaPayableDays}d / {vd.deltaOvertimeMinutes}m
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        )}
      </NativeModalDialog>

      {/* Salary Impact Simulator Dialog (read-only simulation) */}
      <NativeModalDialog
        open={simOpen}
        title="Attendance-to-Payroll Salary Impact Simulator"
        subtitle="Non-mutating server calculation previewing LOP, overtime categories, shift allowances, and bonuses against live employee compensation."
        onClose={() => setSimOpen(false)}
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!activeWorkspaceId || !simForm.employeeId) return;
            void (async () => {
              setBusy(true);
              try {
                const payload: any = {
                  employeeId: simForm.employeeId,
                  periodKey: simForm.periodKey || undefined,
                };
                if (simForm.lopDaysOverride !== '') payload.lopDaysOverride = Number(simForm.lopDaysOverride);
                if (simForm.weekdayOvertimeHours !== '') payload.weekdayOvertimeHours = Number(simForm.weekdayOvertimeHours);
                if (simForm.weekendOvertimeHours !== '') payload.weekendOvertimeHours = Number(simForm.weekendOvertimeHours);
                if (simForm.holidayOvertimeHours !== '') payload.holidayOvertimeHours = Number(simForm.holidayOvertimeHours);
                if (simForm.nightOvertimeHours !== '') payload.nightOvertimeHours = Number(simForm.nightOvertimeHours);
                if (simForm.shiftAllowanceOverride !== '') payload.shiftAllowanceOverride = Number(simForm.shiftAllowanceOverride);
                if (simForm.bonusAmount !== '') payload.bonusAmount = Number(simForm.bonusAmount);
                const res = await hrmsPayrollApi.previewSalaryImpact(activeWorkspaceId, payload);
                setSimResult(res);
              } catch (err: any) {
                setError(err?.message || 'Unable to run salary simulation');
              } finally {
                setBusy(false);
              }
            })();
          }}
          className="space-y-4 text-xs"
        >
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="sim-emp" className="block font-medium text-foreground">Employee *</label>
              <select
                id="sim-emp"
                required
                value={simForm.employeeId}
                onChange={(e) => setSimForm((f) => ({ ...f, employeeId: e.target.value }))}
                className="mt-1 h-9 w-full rounded-lg border border-border bg-background px-2.5 text-xs"
              >
                <option value="">Select employee...</option>
                {simEmployees.map((emp: any) => (
                  <option key={emp.id} value={emp.id}>
                    {emp.employeeCode} · {emp.fullName}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="sim-period" className="block font-medium text-foreground">Period key</label>
              <input
                id="sim-period"
                value={simForm.periodKey}
                onChange={(e) => setSimForm((f) => ({ ...f, periodKey: e.target.value }))}
                autoCorrect="off"
                spellCheck={false}
                className="mt-1 h-9 w-full rounded-lg border border-border bg-background px-3 font-mono text-xs"
              />
            </div>
          </div>
          <div className="grid grid-cols-3 gap-2">
            <div>
              <label htmlFor="sim-lop" className="block font-medium text-foreground">LOP override (days)</label>
              <input id="sim-lop" type="number" step="0.5" min={0} max={31} value={simForm.lopDaysOverride} onChange={(e) => setSimForm((f) => ({ ...f, lopDaysOverride: e.target.value }))} className="mt-1 h-9 w-full rounded-lg border border-border bg-background px-2.5 font-mono" />
            </div>
            <div>
              <label htmlFor="sim-wd-ot" className="block font-medium text-foreground">Weekday OT (hrs)</label>
              <input id="sim-wd-ot" type="number" step="0.5" min={0} value={simForm.weekdayOvertimeHours} onChange={(e) => setSimForm((f) => ({ ...f, weekdayOvertimeHours: e.target.value }))} className="mt-1 h-9 w-full rounded-lg border border-border bg-background px-2.5 font-mono" />
            </div>
            <div>
              <label htmlFor="sim-wk-ot" className="block font-medium text-foreground">Weekend OT (hrs)</label>
              <input id="sim-wk-ot" type="number" step="0.5" min={0} value={simForm.weekendOvertimeHours} onChange={(e) => setSimForm((f) => ({ ...f, weekendOvertimeHours: e.target.value }))} className="mt-1 h-9 w-full rounded-lg border border-border bg-background px-2.5 font-mono" />
            </div>
            <div>
              <label htmlFor="sim-hl-ot" className="block font-medium text-foreground">Holiday OT (hrs)</label>
              <input id="sim-hl-ot" type="number" step="0.5" min={0} value={simForm.holidayOvertimeHours} onChange={(e) => setSimForm((f) => ({ ...f, holidayOvertimeHours: e.target.value }))} className="mt-1 h-9 w-full rounded-lg border border-border bg-background px-2.5 font-mono" />
            </div>
            <div>
              <label htmlFor="sim-ng-ot" className="block font-medium text-foreground">Night OT (hrs)</label>
              <input id="sim-ng-ot" type="number" step="0.5" min={0} value={simForm.nightOvertimeHours} onChange={(e) => setSimForm((f) => ({ ...f, nightOvertimeHours: e.target.value }))} className="mt-1 h-9 w-full rounded-lg border border-border bg-background px-2.5 font-mono" />
            </div>
            <div>
              <label htmlFor="sim-bonus" className="block font-medium text-foreground">Spot bonus</label>
              <input id="sim-bonus" type="number" step="100" min={0} value={simForm.bonusAmount} onChange={(e) => setSimForm((f) => ({ ...f, bonusAmount: e.target.value }))} className="mt-1 h-9 w-full rounded-lg border border-border bg-background px-2.5 font-mono" />
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setSimOpen(false)} className="h-8 rounded-lg border border-border px-3 font-medium">Close</button>
            <button type="submit" disabled={busy} className="h-8 rounded-lg bg-primary px-4 font-medium text-primary-foreground">Run simulation</button>
          </div>

          {simResult && (
            <div className="rounded-lg border border-border bg-muted/20 p-3 space-y-2">
              {!simResult.hasCompensation ? (
                <p className="text-amber-600 dark:text-amber-400">{simResult.message || 'Employee has no active compensation configured.'}</p>
              ) : (
                <div className="grid grid-cols-3 gap-2">
                  <div>
                    <p className="text-muted-foreground">Baseline Net ({simResult.baseline?.payableDays}d)</p>
                    <p className="font-mono font-medium tabular-nums">{formatMoneyDisplay(simResult.baseline?.netPay, simResult.currency)}</p>
                  </div>
                  <div>
                    <p className="text-muted-foreground">Simulated Net ({simResult.simulated?.payableDays}d)</p>
                    <p className="font-mono font-semibold text-foreground tabular-nums">{formatMoneyDisplay(simResult.simulated?.netPay, simResult.currency)}</p>
                  </div>
                  <div>
                    <p className="text-muted-foreground">Net Delta</p>
                    <p className="font-mono font-semibold tabular-nums">{formatMoneyDisplay(simResult.deltas?.netDelta, simResult.currency)}</p>
                  </div>
                </div>
              )}
            </div>
          )}
        </form>
      </NativeModalDialog>

      {/* Manual Payroll Inputs Editor (supports HRMS-only & Attendance overrides) */}
      <NativeModalDialog
        open={inputsOpen}
        title={`Authorized Payroll Inputs · ${detail?.periodKey || createForm.periodKey}`}
        subtitle={inputsData?.attendanceModuleSubscribed ? 'Attendance module is active; inputs act as explicit overrides.' : 'Standalone HRMS Payroll mode: supply payable/LOP days directly.'}
        onClose={() => setInputsOpen(false)}
      >
        <div className="space-y-4 text-xs">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!activeWorkspaceId || !inputEditRow.employeeId) return;
              const pKey = detail?.periodKey || createForm.periodKey;
              void runAction(async () => {
                await hrmsPayrollApi.upsertInputs(activeWorkspaceId, {
                  periodKey: pKey,
                  source: 'MANUAL',
                  items: [
                    {
                      employeeId: inputEditRow.employeeId,
                      payableDays: inputEditRow.payableDays !== '' ? Number(inputEditRow.payableDays) : undefined,
                      lopDays: inputEditRow.lopDays !== '' ? Number(inputEditRow.lopDays) : undefined,
                      overtimeHours: inputEditRow.overtimeHours !== '' ? Number(inputEditRow.overtimeHours) : undefined,
                      bonusAmount: inputEditRow.bonusAmount !== '' ? Number(inputEditRow.bonusAmount) : undefined,
                      reason: inputEditRow.notes || undefined,
                    },
                  ],
                });
                const refreshed = await hrmsPayrollApi.listInputs(activeWorkspaceId, pKey);
                setInputsData(refreshed);
              }, 'Saved manual payroll input.');
            }}
            className="grid grid-cols-2 gap-2 sm:grid-cols-6 items-end"
          >
            <div className="sm:col-span-2">
              <label htmlFor="inp-emp" className="block font-medium text-foreground">Employee *</label>
              <select
                id="inp-emp"
                required
                value={inputEditRow.employeeId}
                onChange={(e) => setInputEditRow((r) => ({ ...r, employeeId: e.target.value }))}
                className="mt-1 h-8 w-full rounded-lg border border-border bg-background px-2 text-xs"
              >
                <option value="">Select...</option>
                {simEmployees.map((emp: any) => (
                  <option key={emp.id} value={emp.id}>{emp.employeeCode} · {emp.fullName}</option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="inp-pay" className="block font-medium text-foreground">Payable days</label>
              <input id="inp-pay" type="number" step="0.5" min={0} max={31} value={inputEditRow.payableDays} onChange={(e) => setInputEditRow((r) => ({ ...r, payableDays: e.target.value }))} className="mt-1 h-8 w-full rounded-lg border border-border bg-background px-2 font-mono" />
            </div>
            <div>
              <label htmlFor="inp-lop" className="block font-medium text-foreground">LOP days</label>
              <input id="inp-lop" type="number" step="0.5" min={0} max={31} value={inputEditRow.lopDays} onChange={(e) => setInputEditRow((r) => ({ ...r, lopDays: e.target.value }))} className="mt-1 h-8 w-full rounded-lg border border-border bg-background px-2 font-mono" />
            </div>
            <div>
              <label htmlFor="inp-ot" className="block font-medium text-foreground">OT hrs</label>
              <input id="inp-ot" type="number" step="0.5" min={0} value={inputEditRow.overtimeHours} onChange={(e) => setInputEditRow((r) => ({ ...r, overtimeHours: e.target.value }))} className="mt-1 h-8 w-full rounded-lg border border-border bg-background px-2 font-mono" />
            </div>
            <button type="submit" disabled={busy} className="h-8 rounded-lg bg-primary px-3 font-medium text-primary-foreground">
              Save input
            </button>
          </form>

          {(inputsData?.items || []).length > 0 && (
            <div className="max-h-56 overflow-auto rounded-lg border border-border">
              <table className="w-full text-left text-[11px]">
                <thead className="bg-muted/40 text-muted-foreground">
                  <tr>
                    <th className="px-3 py-1.5">Employee</th>
                    <th className="px-3 py-1.5 text-right">Payable</th>
                    <th className="px-3 py-1.5 text-right">LOP</th>
                    <th className="px-3 py-1.5 text-right">OT</th>
                    <th className="px-3 py-1.5">Source</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {inputsData!.items.map((it: any) => (
                    <tr key={it.id}>
                      <td className="px-3 py-1.5">{it.employee?.employeeCode} · {it.employee?.fullName}</td>
                      <td className="px-3 py-1.5 text-right font-mono tabular-nums">{it.payableDays ?? '—'}</td>
                      <td className="px-3 py-1.5 text-right font-mono tabular-nums">{it.lopDays ?? '—'}</td>
                      <td className="px-3 py-1.5 text-right font-mono tabular-nums">{it.overtimeHours ?? '—'}</td>
                      <td className="px-3 py-1.5 font-mono text-muted-foreground">{it.source}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </NativeModalDialog>

      {/* Reverse Retro Adjustment Modal */}
      <NativeModalDialog
        open={Boolean(retroReverseTarget)}
        title={`Request reversal of retro adjustment?`}
        subtitle={`Submits a pending reversal request (${retroReverseTarget?.deltaPayableDays || 0}d, ${retroReverseTarget?.deltaOvertimeHours || 0}h OT) requiring independent authorized approval before any financial change takes effect.`}
        onClose={() => setRetroReverseTarget(null)}
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!activeWorkspaceId || !retroReverseTarget || retroReverseReason.trim().length < 3) return;
            void runAction(async () => {
              await hrmsPayrollApi.reverseRetroAdjustment(activeWorkspaceId, retroReverseTarget.id, retroReverseReason.trim());
              const updated = await hrmsApi.listPayrollRetroAdjustments(activeWorkspaceId);
              setRetroList(updated);
              setRetroReverseTarget(null);
            }, 'Retro reversal request submitted for independent approval.');
          }}
          className="space-y-4 text-xs"
        >
          <div>
            <label htmlFor="retro-rev-rsn" className="block font-medium text-foreground">Mandatory reversal reason *</label>
            <textarea
              id="retro-rev-rsn"
              required
              minLength={3}
              rows={3}
              value={retroReverseReason}
              onChange={(e) => setRetroReverseReason(e.target.value)}
              className="mt-1 w-full rounded-lg border border-border bg-background p-2.5 text-xs"
            />
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" autoFocus onClick={() => setRetroReverseTarget(null)} className="h-8 rounded-lg border border-border px-3 font-medium">Cancel</button>
            <button type="submit" disabled={busy} className="h-8 rounded-lg bg-destructive px-4 font-medium text-white">Confirm reversal</button>
          </div>
        </form>
      </NativeModalDialog>

      {/* Consistency Diagnostics & Safe Repair Dialog */}
      <NativeModalDialog
        open={consistencyOpen}
        title="Cross-Module Consistency Diagnostics"
        subtitle="Scans leave balances vs ledger, orphaned DEBIT_HOLD rows, unsynced leaves/workforce requests, and unlinked attendance records. Locked periods are never mutated."
        onClose={() => setConsistencyOpen(false)}
      >
        <div className="space-y-4 text-xs">
          {consistencyData ? (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-muted/20 p-3">
                <div>
                  <p className="font-medium text-foreground">
                    {consistencyData.totalFindings} finding(s) detected ({consistencyData.range?.from} → {consistencyData.range?.to})
                  </p>
                  <p className="text-muted-foreground">
                    Locked period findings are skipped automatically during repair.
                  </p>
                </div>
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      void (async () => {
                        if (!activeWorkspaceId) return;
                        setBusy(true);
                        try {
                          const r = await hrmsApi.repairConsistency(activeWorkspaceId, { dryRun: true });
                          setRepairResult(r);
                        } finally {
                          setBusy(false);
                        }
                      })()
                    }
                    className="h-8 rounded-lg border border-border px-3 font-medium hover:bg-surface-hover"
                  >
                    Dry-run preview
                  </button>
                  <button
                    type="button"
                    disabled={busy || consistencyData.totalFindings === 0}
                    onClick={() =>
                      void runAction(async () => {
                        const r = await hrmsApi.repairConsistency(activeWorkspaceId!, { dryRun: false });
                        setRepairResult(r);
                        const rescan = await hrmsApi.getConsistencyDiagnostics(activeWorkspaceId!);
                        setConsistencyData(rescan);
                      }, 'Consistency repair executed (locked periods preserved).')
                    }
                    className="h-8 rounded-lg bg-foreground px-3 font-medium text-background disabled:opacity-50"
                  >
                    Execute safe repair
                  </button>
                </div>
              </div>

              {(consistencyData.findings || []).length > 0 && (
                <div className="max-h-56 overflow-auto rounded-lg border border-border">
                  <ul className="divide-y divide-border">
                    {consistencyData.findings.map((f: any, idx: number) => (
                      <li key={idx} className="flex items-start justify-between gap-2 p-2.5">
                        <div>
                          <span className="font-mono text-[10px] font-medium text-muted-foreground">{f.category}</span>
                          <p className="text-foreground">{f.summary}</p>
                        </div>
                        {f.isLocked && (
                          <span className="shrink-0 rounded bg-amber-500/10 px-1.5 py-0.5 font-mono text-[10px] text-amber-700 dark:text-amber-400">
                            LOCKED (PROTECTED)
                          </span>
                        )}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {repairResult && (
                <div className="rounded-lg border border-border bg-emerald-500/5 p-3">
                  <p className="font-medium text-foreground">
                    {repairResult.dryRun ? 'Dry-run summary: ' : 'Repair executed: '}
                    {repairResult.repairedCount} repaired · {repairResult.skippedLockedCount} skipped (locked periods preserved)
                  </p>
                </div>
              )}
            </>
          ) : (
            <p className="text-muted-foreground">Scanning HRMS, Leave, Attendance &amp; Payroll tables...</p>
          )}
        </div>
      </NativeModalDialog>
    </div>
  );
}
