'use client';

import React, { useCallback, useEffect, useId, useState } from 'react';
import Link from 'next/link';
import { CalendarDays, Check, Download, Plus, RefreshCw, X } from 'lucide-react';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import { hrmsApi, type HrmsSubscriptionState } from '@/lib/api/hrms.api';
import { EmployeeCodeTag, HrmsAccessBanner, HrmsPageHeader } from '@/components/hrms/HrmsShell';
import { Dialog } from '@/components/ui/Dialog';
import { cn } from '@/lib/utils';

type LeaveTab = 'dashboard' | 'requests' | 'calendar' | 'balances' | 'conflicts' | 'policies';

export default function HrmsLeavePage() {
  const { activeWorkspaceId, hasPermission } = useWorkspace();
  const [tab, setTab] = useState<LeaveTab>('dashboard');
  const [subState, setSubState] = useState<HrmsSubscriptionState | null>(null);
  const [dashboard, setDashboard] = useState<any | null>(null);
  const [requests, setRequests] = useState<any[]>([]);
  const [balances, setBalances] = useState<any[]>([]);
  const [ledger, setLedger] = useState<any[]>([]);
  const [leaveTypes, setLeaveTypes] = useState<any[]>([]);
  const [leavePolicies, setLeavePolicies] = useState<any[]>([]);
  const [blackouts, setBlackouts] = useState<any[]>([]);
  const [calendar, setCalendar] = useState<{ from: string; to: string; leaves: any[]; holidays: any[]; blackouts: any[] } | null>(null);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [notice, setNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Modals
  const [applyOpen, setApplyOpen] = useState(false);
  const [extendTarget, setExtendTarget] = useState<any | null>(null);
  const [newEndDate, setNewEndDate] = useState('');
  const [extendReason, setExtendReason] = useState('');
  const [typeModalOpen, setTypeModalOpen] = useState(false);
  const [adjustModalOpen, setAdjustModalOpen] = useState(false);
  const [blackoutModalOpen, setBlackoutModalOpen] = useState(false);

  // Part 10 Conflicts & Comp-Off FIFO Lots state
  const [conflictsData, setConflictsData] = useState<any | null>(null);
  const [conflictFilter, setConflictFilter] = useState({ status: 'ALL', severity: 'ALL' });
  const [compOffData, setCompOffData] = useState<any | null>(null);
  const [compOffModalOpen, setCompOffModalOpen] = useState(false);
  const [compOffForm, setCompOffForm] = useState<{
    employeeId: string;
    action: 'CREDIT' | 'REVOKE' | 'EXPIRE';
    days: number;
    expiresAt: string;
    reason: string;
  }>({
    employeeId: '',
    action: 'CREDIT',
    days: 1,
    expiresAt: '',
    reason: '',
  });

  // Apply form state
  const [applyForm, setApplyForm] = useState({
    leaveTypeId: '',
    startDate: new Date().toISOString().slice(0, 10),
    endDate: new Date().toISOString().slice(0, 10),
    durationMode: 'FULL_DAY' as 'FULL_DAY' | 'HALF_DAY' | 'HOURLY',
    halfDaySlot: 'FIRST_HALF' as 'FIRST_HALF' | 'SECOND_HALF',
    startTime: '10:00',
    endTime: '12:00',
    reason: '',
    bypassBlackoutOverride: false,
  });

  const [typeForm, setTypeForm] = useState({
    code: '',
    name: '',
    category: 'CUSTOM',
    isPaid: true,
    allowHalfDay: true,
    allowHourly: true,
    sandwichRuleEnabled: false,
    negativeBalanceAllowed: false,
    maxNegativeBalance: 0,
  });

  const [adjustForm, setAdjustForm] = useState({
    employeeId: '',
    leaveTypeId: '',
    deltaDays: 1,
    note: '',
  });

  const [blackoutForm, setBlackoutForm] = useState({
    name: '',
    startDate: new Date().toISOString().slice(0, 10),
    endDate: new Date().toISOString().slice(0, 10),
    enforcement: 'BLOCK',
    reason: '',
  });

  const canApply = hasPermission('hrms.leave.apply') || hasPermission('leave.create');
  const canApprove = hasPermission('hrms.leave.approve') || hasPermission('leave.approve');
  const canManage = hasPermission('hrms.leave.manage') || hasPermission('leave.manage');

  const formDescId = useId();

  const flash = (type: 'success' | 'error', text: string) => {
    setNotice({ type, text });
    setTimeout(() => setNotice(null), 5000);
  };

  const load = useCallback(async () => {
    if (!activeWorkspaceId) return;
    setLoading(true);
    try {
      const st = await hrmsApi.getStatus(activeWorkspaceId);
      setSubState(st);
      if (st.isPersonal || !st.available || st.access === 'BLOCKED') {
        setDashboard(null);
        return;
      }
      const [dash, reqs, bals, ledg, lts, pols, blks, cal, confs, compOff] = await Promise.all([
        hrmsApi.getLeaveDashboard(activeWorkspaceId),
        hrmsApi.listLeaveRequests(activeWorkspaceId, { status: statusFilter }),
        hrmsApi.listLeaveBalances(activeWorkspaceId),
        hrmsApi.listLeaveLedger(activeWorkspaceId),
        hrmsApi.listLeaveTypes(activeWorkspaceId),
        hrmsApi.listLeavePolicies(activeWorkspaceId),
        hrmsApi.listBlackouts(activeWorkspaceId),
        hrmsApi.getLeaveCalendar(activeWorkspaceId),
        hrmsApi.listLeaveConflicts(activeWorkspaceId).catch(() => null),
        hrmsApi.getCompOffLedger(activeWorkspaceId).catch(() => null),
      ]);
      setDashboard(dash);
      setRequests(reqs);
      setBalances(bals);
      setLedger(ledg);
      setLeaveTypes(lts);
      setLeavePolicies(pols);
      setBlackouts(blks);
      setCalendar(cal);
      setConflictsData(confs);
      setCompOffData(compOff);
      if (!applyForm.leaveTypeId && lts.length > 0) {
        setApplyForm((f) => ({ ...f, leaveTypeId: lts[0].id }));
      }
    } catch (e: any) {
      flash('error', e?.message || 'Could not load leave workspace.');
    } finally {
      setLoading(false);
    }
  }, [activeWorkspaceId, statusFilter]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleApplySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeWorkspaceId) return;
    try {
      await hrmsApi.applyLeave(activeWorkspaceId, applyForm);
      setApplyOpen(false);
      flash('success', 'Leave request submitted and routed for approval.');
      await load();
    } catch (err: any) {
      flash('error', err?.message || 'Unable to submit leave request.');
    }
  };

  const handleDecision = async (id: string, kind: 'approve' | 'reject' | 'cancel') => {
    if (!activeWorkspaceId) return;
    try {
      if (kind === 'approve') await hrmsApi.approveLeave(activeWorkspaceId, id);
      else if (kind === 'reject') await hrmsApi.rejectLeave(activeWorkspaceId, id, 'Declined by reviewer');
      else await hrmsApi.cancelLeave(activeWorkspaceId, id, 'Cancelled');
      flash('success', `Leave request ${kind === 'approve' ? 'approved' : kind === 'reject' ? 'rejected' : 'cancelled'}.`);
      await load();
    } catch (err: any) {
      flash('error', err?.message || `Action failed.`);
    }
  };

  const handleExtendSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeWorkspaceId || !extendTarget) return;
    try {
      await hrmsApi.extendLeave(activeWorkspaceId, extendTarget.id, newEndDate, extendReason);
      setExtendTarget(null);
      flash('success', 'Leave extension submitted.');
      await load();
    } catch (err: any) {
      flash('error', err?.message || 'Extension failed.');
    }
  };

  const handleRunAccruals = async () => {
    if (!activeWorkspaceId) return;
    try {
      const res = await hrmsApi.runLeaveAccruals(activeWorkspaceId, {});
      flash('success', `Accruals applied: ${res.creditedCount} balances credited (+${res.totalDaysCredited} days).`);
      await load();
    } catch (err: any) {
      flash('error', err?.message || 'Accrual run failed.');
    }
  };

  const handleRunCarryForward = async () => {
    if (!activeWorkspaceId) return;
    try {
      const yr = new Date().getUTCFullYear();
      const res = await hrmsApi.runCarryForward(activeWorkspaceId, { fromYear: yr - 1, toYear: yr });
      flash('success', `Carry-forward ${res.fromYear} → ${res.toYear}: ${res.totalCarried}d carried, ${res.totalExpired}d expired.`);
      await load();
    } catch (err: any) {
      flash('error', err?.message || 'Carry-forward failed.');
    }
  };

  const handleSaveLeaveType = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeWorkspaceId) return;
    try {
      await hrmsApi.saveLeaveType(activeWorkspaceId, typeForm);
      setTypeModalOpen(false);
      setTypeForm({
        code: '',
        name: '',
        category: 'CUSTOM',
        isPaid: true,
        allowHalfDay: true,
        allowHourly: true,
        sandwichRuleEnabled: false,
        negativeBalanceAllowed: false,
        maxNegativeBalance: 0,
      });
      flash('success', 'Leave type saved.');
      await load();
    } catch (err: any) {
      flash('error', err?.message || 'Failed to save leave type.');
    }
  };

  const handleAdjustSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeWorkspaceId) return;
    try {
      await hrmsApi.adjustLeaveBalance(activeWorkspaceId, adjustForm);
      setAdjustModalOpen(false);
      flash('success', 'Balance adjusted and recorded in audit ledger.');
      await load();
    } catch (err: any) {
      flash('error', err?.message || 'Adjustment failed.');
    }
  };

  const handleCreateBlackout = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeWorkspaceId) return;
    try {
      await hrmsApi.createBlackout(activeWorkspaceId, blackoutForm);
      setBlackoutModalOpen(false);
      flash('success', 'Blackout date period added.');
      await load();
    } catch (err: any) {
      flash('error', err?.message || 'Failed to add blackout.');
    }
  };

  const tabs: Array<[LeaveTab, string]> = [
    ['dashboard', 'Leave dashboard'],
    ['requests', 'Leave requests'],
    ['calendar', 'Team calendar'],
    ['balances', 'Balances & ledger'],
    [
      'conflicts',
      conflictsData?.summary?.openCount
        ? `Attendance conflicts (${conflictsData.summary.openCount})`
        : 'Attendance conflicts',
    ],
    ['policies', 'Types, policies & blackouts'],
  ];

  return (
    <div className="mx-auto max-w-[1440px] space-y-6 px-6 py-6">
      <HrmsPageHeader
        title="Leave management"
        subtitle="Configurable leave policies, real-time accruals, sandwich rules, team availability, and centralized approvals"
        actions={
          <>
            <button
              type="button"
              onClick={() => void hrmsApi.downloadLeaveIcs(activeWorkspaceId || '').catch((e) => flash('error', e.message))}
              className="inline-flex h-9 items-center gap-2 rounded-lg border border-border bg-surface px-3 text-sm font-medium text-foreground transition-colors hover:bg-surface-hover"
            >
              <Download className="h-4 w-4 text-muted-foreground" strokeWidth={1.5} />
              <span>Export ICS</span>
            </button>
            <button
              type="button"
              onClick={() => void load()}
              className="inline-flex h-9 items-center gap-2 rounded-lg border border-border bg-surface px-3 text-sm font-medium text-foreground transition-colors hover:bg-surface-hover"
            >
              <RefreshCw className="h-4 w-4 text-muted-foreground" strokeWidth={1.5} />
              <span>Refresh</span>
            </button>
            {canApply && (
              <button
                type="button"
                onClick={() => setApplyOpen(true)}
                className="inline-flex h-9 items-center gap-2 rounded-lg bg-primary px-3.5 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary-hover"
              >
                <Plus className="h-4 w-4" strokeWidth={1.5} />
                <span>Apply leave</span>
              </button>
            )}
          </>
        }
      />

      <HrmsAccessBanner state={subState} />

      {notice && (
        <div
          role="status"
          aria-live="polite"
          className={cn(
            'rounded-xl border px-4 py-3 text-sm',
            notice.type === 'error'
              ? 'border-destructive/30 bg-destructive/10 text-destructive'
              : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
          )}
        >
          {notice.text}
        </div>
      )}

      <div role="tablist" aria-label="Leave workspace sections" className="flex flex-wrap gap-5 border-b border-border">
        {tabs.map(([k, label]) => (
          <button
            key={k}
            role="tab"
            type="button"
            aria-selected={tab === k}
            onClick={() => setTab(k)}
            className={cn(
              '-mb-px border-b-2 px-1 pb-2.5 text-sm transition-colors',
              tab === k ? 'border-primary font-medium text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground',
            )}
          >
            {label}
          </button>
        ))}
      </div>

      {loading ? (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-28 rounded-xl border border-border bg-surface p-5" />
          ))}
        </div>
      ) : !dashboard ? null : (
        <>
          {tab === 'dashboard' && (
            <div className="space-y-6">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <div className="rounded-xl border border-border bg-surface p-5">
                  <p className="text-xs text-muted-foreground">Available paid leave</p>
                  <p className="mt-2 text-2xl font-semibold text-foreground tabular-nums">{dashboard.summary.totalAvailableDays} d</p>
                </div>
                <div className="rounded-xl border border-border bg-surface p-5">
                  <p className="text-xs text-muted-foreground">Pending requests</p>
                  <p className="mt-2 text-2xl font-semibold text-foreground tabular-nums">{dashboard.summary.pendingCount}</p>
                </div>
                <div className="rounded-xl border border-border bg-surface p-5">
                  <p className="text-xs text-muted-foreground">Team on leave today</p>
                  <p className="mt-2 text-2xl font-semibold text-foreground tabular-nums">{dashboard.summary.onLeaveTodayCount}</p>
                </div>
                <div className="rounded-xl border border-border bg-surface p-5">
                  <p className="text-xs text-muted-foreground">Upcoming 14 days</p>
                  <p className="mt-2 text-2xl font-semibold text-foreground tabular-nums">{dashboard.summary.upcomingCount}</p>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
                <section className="rounded-xl border border-border bg-surface p-5 lg:col-span-2">
                  <h2 className="text-sm font-medium text-foreground">My {dashboard.year} balances</h2>
                  {dashboard.myBalances.length === 0 ? (
                    <p className="mt-3 text-xs text-muted-foreground">No employee leave balances provisioned yet.</p>
                  ) : (
                    <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 md:grid-cols-3">
                      {dashboard.myBalances.map((b: any) => (
                        <div key={b.id} className="rounded-lg border border-border p-3.5">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-medium text-foreground">{b.leaveType?.name}</span>
                            <span className="font-mono text-xs text-muted-foreground">{b.leaveType?.code}</span>
                          </div>
                          <p className="mt-2 text-xl font-semibold text-foreground tabular-nums">{b.available} d</p>
                          <p className="mt-1 text-xs text-muted-foreground tabular-nums">
                            Used {b.used} · Pending {b.pending} · CF {b.carriedForward}
                          </p>
                        </div>
                      ))}
                    </div>
                  )}
                </section>

                <section className="rounded-xl border border-border bg-surface p-5">
                  <div className="flex items-center justify-between">
                    <h2 className="text-sm font-medium text-foreground">Upcoming holidays & blackouts</h2>
                    <Link href="/hrms/holidays" className="text-xs text-primary-ink hover:underline">Manage</Link>
                  </div>
                  <ul className="mt-3 divide-y divide-border text-xs">
                    {dashboard.upcomingHolidays.length === 0 && dashboard.upcomingBlackouts.length === 0 && (
                      <li className="py-3 text-muted-foreground">No upcoming holidays or blackouts scheduled.</li>
                    )}
                    {dashboard.upcomingHolidays.map((h: any) => (
                      <li key={h.id} className="flex items-center justify-between py-2.5">
                        <span className="font-medium text-foreground">{h.name}</span>
                        <span className="font-mono text-muted-foreground tabular-nums">{new Date(h.date).toISOString().slice(0, 10)}</span>
                      </li>
                    ))}
                    {dashboard.upcomingBlackouts.map((b: any) => (
                      <li key={b.id} className="flex items-center justify-between py-2.5 text-amber-600 dark:text-amber-400">
                        <span>Blackout: {b.name}</span>
                        <span className="font-mono tabular-nums">{new Date(b.startDate).toISOString().slice(0, 10)}</span>
                      </li>
                    ))}
                  </ul>
                </section>
              </div>
            </div>
          )}

          {tab === 'requests' && (
            <section className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  {['ALL', 'PENDING', 'APPROVED', 'REJECTED', 'CANCELLED'].map((st) => (
                    <button
                      key={st}
                      type="button"
                      onClick={() => setStatusFilter(st)}
                      className={cn(
                        'h-8 rounded-lg border px-3 text-xs font-medium transition-colors',
                        statusFilter === st ? 'border-primary bg-primary text-primary-foreground' : 'border-border bg-surface text-muted-foreground hover:text-foreground',
                      )}
                    >
                      {st === 'ALL' ? 'All' : st.charAt(0) + st.slice(1).toLowerCase()}
                    </button>
                  ))}
                </div>
                <Link href="/hrms/approvals" className="text-xs font-medium text-primary-ink hover:underline">
                  Open full Approval Inbox
                </Link>
              </div>

              <div role="region" aria-label="Leave requests table" tabIndex={0} className="overflow-x-auto rounded-xl border border-border bg-surface">
                <table className="w-full border-collapse text-left text-sm">
                  <thead className="sticky top-0 border-b border-border bg-muted/40 text-xs font-medium text-muted-foreground">
                    <tr>
                      <th className="px-4 py-3">Employee</th>
                      <th className="px-4 py-3">Type & mode</th>
                      <th className="px-4 py-3">Dates</th>
                      <th className="px-4 py-3">Days / sandwich</th>
                      <th className="px-4 py-3">Status</th>
                      <th className="px-4 py-3 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {requests.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="px-4 py-8 text-center text-xs text-muted-foreground">
                          No leave requests match this filter.
                        </td>
                      </tr>
                    ) : (
                      requests.map((r) => (
                        <tr key={r.id} className="hover:bg-surface-hover/50">
                          <td className="px-4 py-3">
                            <p className="font-medium text-foreground">{r.employee?.fullName || 'Employee'}</p>
                            <EmployeeCodeTag code={r.employee?.employeeCode || 'EMP'} />
                          </td>
                          <td className="px-4 py-3 text-xs">
                            <span className="font-medium text-foreground">{r.leaveTypeConfig?.name || r.leaveType}</span>
                            <p className="text-muted-foreground">
                              {r.durationMode}
                              {r.halfDaySlot ? ` (${r.halfDaySlot})` : ''}
                              {r.startTime ? ` (${r.startTime}–${r.endTime})` : ''}
                            </p>
                          </td>
                          <td className="px-4 py-3 font-mono text-xs text-foreground tabular-nums">
                            {new Date(r.startDate).toISOString().slice(0, 10)} → {new Date(r.endDate).toISOString().slice(0, 10)}
                            {r.overlapWarning?.overlappingColleagues?.length > 0 && (
                              <p className="mt-0.5 font-sans text-amber-600 dark:text-amber-400">
                                Overlap warning: {r.overlapWarning.overlappingColleagues.length} teammate(s)
                              </p>
                            )}
                          </td>
                          <td className="px-4 py-3 text-xs tabular-nums">
                            <span className="font-medium text-foreground">{r.totalDays} d</span>
                            {r.sandwichDaysCount > 0 && (
                              <span className="ml-1.5 text-muted-foreground">(+{r.sandwichDaysCount} sandwich)</span>
                            )}
                          </td>
                          <td className="px-4 py-3 text-xs font-medium">{r.status}</td>
                          <td className="px-4 py-3 text-right">
                            <div className="inline-flex items-center gap-1.5">
                              {r.status === 'PENDING' && canApprove && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => void handleDecision(r.id, 'approve')}
                                    className="inline-flex h-7 items-center gap-1 rounded border border-border bg-surface px-2 text-xs font-medium text-foreground hover:bg-surface-hover"
                                  >
                                    <Check className="h-3.5 w-3.5" /> Approve
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => void handleDecision(r.id, 'reject')}
                                    className="inline-flex h-7 items-center gap-1 rounded border border-border bg-surface px-2 text-xs text-destructive hover:bg-surface-hover"
                                  >
                                    <X className="h-3.5 w-3.5" /> Reject
                                  </button>
                                </>
                              )}
                              {['PENDING', 'APPROVED'].includes(r.status) && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setExtendTarget(r);
                                      setNewEndDate(new Date(new Date(r.endDate).getTime() + 86_400_000).toISOString().slice(0, 10));
                                      setExtendReason('');
                                    }}
                                    className="h-7 rounded border border-border px-2 text-xs text-foreground hover:bg-surface-hover"
                                  >
                                    Extend
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => void handleDecision(r.id, 'cancel')}
                                    className="h-7 rounded border border-border px-2 text-xs text-muted-foreground hover:text-foreground"
                                  >
                                    Cancel
                                  </button>
                                </>
                              )}
                            </div>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {tab === 'calendar' && calendar && (
            <section className="space-y-4 rounded-xl border border-border bg-surface p-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-sm font-medium text-foreground">
                    Team availability ({calendar.from} to {calendar.to})
                  </h2>
                  <p className="text-xs text-muted-foreground">Approved & pending leaves, branch/location holidays, and blackout alerts</p>
                </div>
                <CalendarDays className="h-4 w-4 text-muted-foreground" />
              </div>

              <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                <div>
                  <h3 className="text-xs font-medium text-muted-foreground">Scheduled team absences ({calendar.leaves.length})</h3>
                  <ul className="mt-2 divide-y divide-border text-xs">
                    {calendar.leaves.length === 0 ? (
                      <li className="py-4 text-muted-foreground">Full team availability in this window.</li>
                    ) : (
                      calendar.leaves.map((l) => (
                        <li key={l.id} className="flex items-center justify-between gap-2 py-2.5">
                          <div>
                            <p className="font-medium text-foreground">{l.employee?.fullName}</p>
                            <p className="text-muted-foreground">
                              {l.leaveTypeConfig?.name || l.leaveType} · {l.status}
                            </p>
                          </div>
                          <span className="font-mono text-muted-foreground tabular-nums">
                            {new Date(l.startDate).toISOString().slice(0, 10)} → {new Date(l.endDate).toISOString().slice(0, 10)}
                          </span>
                        </li>
                      ))
                    )}
                  </ul>
                </div>
                <div>
                  <h3 className="text-xs font-medium text-muted-foreground">Holidays & blackout periods</h3>
                  <ul className="mt-2 divide-y divide-border text-xs">
                    {calendar.holidays.map((h) => (
                      <li key={h.id} className="flex items-center justify-between py-2.5">
                        <span className="font-medium text-foreground">{h.name} ({h.calendar?.name})</span>
                        <span className="font-mono text-muted-foreground tabular-nums">{new Date(h.date).toISOString().slice(0, 10)}</span>
                      </li>
                    ))}
                    {calendar.blackouts.map((b) => (
                      <li key={b.id} className="flex items-center justify-between py-2.5 text-amber-600 dark:text-amber-400">
                        <span>Blackout ({b.enforcement}): {b.name}</span>
                        <span className="font-mono tabular-nums">
                          {new Date(b.startDate).toISOString().slice(0, 10)} → {new Date(b.endDate).toISOString().slice(0, 10)}
                        </span>
                      </li>
                    ))}
                    {calendar.holidays.length === 0 && calendar.blackouts.length === 0 && (
                      <li className="py-4 text-muted-foreground">No holidays or blackouts in this date range.</li>
                    )}
                  </ul>
                </div>
              </div>
            </section>
          )}

          {tab === 'balances' && (
            <div className="space-y-6">
              {canManage && (
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void handleRunAccruals()}
                    className="h-8 rounded-lg border border-border bg-surface px-3 text-xs font-medium text-foreground hover:bg-surface-hover"
                  >
                    Run YTD accruals
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleRunCarryForward()}
                    className="h-8 rounded-lg border border-border bg-surface px-3 text-xs font-medium text-foreground hover:bg-surface-hover"
                  >
                    Run year-end carry-forward & expiry
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setAdjustForm({
                        employeeId: balances[0]?.employeeId || dashboard.myEmployeeId || '',
                        leaveTypeId: leaveTypes[0]?.id || '',
                        deltaDays: 1,
                        note: '',
                      });
                      setAdjustModalOpen(true);
                    }}
                    className="h-8 rounded-lg bg-primary px-3 text-xs font-medium text-primary-foreground hover:bg-primary-hover"
                  >
                    Adjust employee balance
                  </button>
                </div>
              )}

              <div role="region" aria-label="Employee leave balances" tabIndex={0} className="overflow-x-auto rounded-xl border border-border bg-surface">
                <table className="w-full border-collapse text-left text-sm">
                  <thead className="border-b border-border bg-muted/40 text-xs font-medium text-muted-foreground">
                    <tr>
                      <th className="px-4 py-3">Employee</th>
                      <th className="px-4 py-3">Leave type</th>
                      <th className="px-4 py-3 text-right">Allocated</th>
                      <th className="px-4 py-3 text-right">Accrued</th>
                      <th className="px-4 py-3 text-right">Carried fwd</th>
                      <th className="px-4 py-3 text-right">Used / Pending</th>
                      <th className="px-4 py-3 text-right">Available</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border text-xs">
                    {balances.map((b) => (
                      <tr key={b.id}>
                        <td className="px-4 py-2.5 font-medium text-foreground">{b.employee?.fullName}</td>
                        <td className="px-4 py-2.5">{b.leaveType?.name}</td>
                        <td className="px-4 py-2.5 text-right tabular-nums">{b.allocated}</td>
                        <td className="px-4 py-2.5 text-right tabular-nums">{b.accrued}</td>
                        <td className="px-4 py-2.5 text-right tabular-nums">{b.carriedForward}</td>
                        <td className="px-4 py-2.5 text-right tabular-nums">
                          {b.used} / {b.pending}
                        </td>
                        <td className="px-4 py-2.5 text-right font-semibold text-foreground tabular-nums">{b.available} d</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <section className="rounded-xl border border-border bg-surface p-5">
                <h2 className="text-sm font-medium text-foreground">Auditable leave ledger</h2>
                <div role="region" aria-label="Leave ledger entries" tabIndex={0} className="mt-3 overflow-x-auto">
                  <table className="w-full border-collapse text-left text-xs">
                    <thead className="border-b border-border text-muted-foreground">
                      <tr>
                        <th className="py-2 pr-4">Date</th>
                        <th className="py-2 pr-4">Employee</th>
                        <th className="py-2 pr-4">Type</th>
                        <th className="py-2 pr-4">Entry</th>
                        <th className="py-2 pr-4 text-right">Delta</th>
                        <th className="py-2 pr-4 text-right">Balance</th>
                        <th className="py-2">Note</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {ledger.slice(0, 50).map((entry) => (
                        <tr key={entry.id}>
                          <td className="py-2 pr-4 font-mono text-muted-foreground tabular-nums">{new Date(entry.createdAt).toISOString().slice(0, 10)}</td>
                          <td className="py-2 pr-4 font-medium text-foreground">{entry.employee?.fullName}</td>
                          <td className="py-2 pr-4">{entry.leaveType?.code}</td>
                          <td className="py-2 pr-4">{entry.entryType}</td>
                          <td className="py-2 pr-4 text-right font-mono tabular-nums">{entry.deltaDays > 0 ? `+${entry.deltaDays}` : entry.deltaDays}</td>
                          <td className="py-2 pr-4 text-right font-mono tabular-nums">{entry.balanceAfter}</td>
                          <td className="py-2 text-muted-foreground">{entry.note || '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>

              {/* Part 10 Comp-Off FIFO Lots & Expiry Section */}
              <section className="rounded-xl border border-border bg-surface p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="text-sm font-medium text-foreground">Comp-Off FIFO Lots &amp; Expiry Sweep</h2>
                    <p className="text-xs text-muted-foreground">
                      Tracks per-credit expiration dates on earliest-expiring FIFO order with audit-logged sweeps.
                    </p>
                  </div>
                  {canManage && (
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          void (async () => {
                            if (!activeWorkspaceId) return;
                            try {
                              const res = await hrmsApi.sweepCompOffExpiry(activeWorkspaceId, { dryRun: true });
                              flash('success', `Dry-run: ${res.lotCount || 0} expired comp-off lot(s) (${res.totalExpiredDays || 0}d) pending sweep.`);
                            } catch (e: any) {
                              flash('error', e?.message || 'Dry-run sweep failed');
                            }
                          })()
                        }
                        className="h-8 rounded-lg border border-border bg-background px-3 text-xs font-medium text-foreground hover:bg-surface-hover"
                      >
                        Dry-run expiry
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          void (async () => {
                            if (!activeWorkspaceId) return;
                            try {
                              const res = await hrmsApi.sweepCompOffExpiry(activeWorkspaceId, { dryRun: false });
                              flash('success', `Expired ${res.totalExpiredDays || 0}d across ${res.lotCount || 0} comp-off lot(s).`);
                              await load();
                            } catch (e: any) {
                              flash('error', e?.message || 'Comp-off sweep failed');
                            }
                          })()
                        }
                        className="h-8 rounded-lg border border-border bg-surface px-3 text-xs font-medium text-foreground hover:bg-surface-hover"
                      >
                        Sweep expired comp-off
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setCompOffForm({
                            employeeId: balances[0]?.employeeId || dashboard.myEmployeeId || '',
                            action: 'CREDIT',
                            days: 1,
                            expiresAt: '',
                            reason: '',
                          });
                          setCompOffModalOpen(true);
                        }}
                        className="h-8 rounded-lg bg-primary px-3 text-xs font-medium text-primary-foreground hover:bg-primary-hover"
                      >
                        Adjust comp-off
                      </button>
                    </div>
                  )}
                </div>

                {compOffData?.summary && (
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 text-xs">
                    <div className="rounded-lg border border-border p-3">
                      <p className="text-muted-foreground">Active comp-off</p>
                      <p className="mt-1 font-mono text-base font-semibold tabular-nums">{compOffData.summary.totalActiveDays} d</p>
                    </div>
                    <div className="rounded-lg border border-border p-3">
                      <p className="text-muted-foreground">Next expiring lots</p>
                      <p className="mt-1 font-mono text-base font-semibold tabular-nums">{compOffData.summary.totalExpiringSoonDays} d</p>
                    </div>
                    <div className="rounded-lg border border-border p-3">
                      <p className="text-muted-foreground">Expired pending sweep</p>
                      <p className="mt-1 font-mono text-base font-semibold text-amber-600 dark:text-amber-400 tabular-nums">
                        {compOffData.summary.totalExpiredUnprocessedDays} d
                      </p>
                    </div>
                    <div className="rounded-lg border border-border p-3">
                      <p className="text-muted-foreground">Employees with lots</p>
                      <p className="mt-1 font-mono text-base font-semibold tabular-nums">{compOffData.summary.employeeCount}</p>
                    </div>
                  </div>
                )}

                {(compOffData?.employees || []).length > 0 && (
                  <div role="region" aria-label="Comp-off FIFO lots by employee" tabIndex={0} className="overflow-x-auto">
                    <table className="w-full border-collapse text-left text-xs">
                      <thead className="border-b border-border text-muted-foreground">
                        <tr>
                          <th className="py-2 pr-4">Employee</th>
                          <th className="py-2 pr-4 text-right">Active</th>
                          <th className="py-2 pr-4 text-right">Next expiring</th>
                          <th className="py-2 pr-4">Next expiry date</th>
                          <th className="py-2">Active FIFO lots</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border">
                        {compOffData.employees.map((item: any) => (
                          <tr key={item.employee?.id || item.nextExpiryDate}>
                            <td className="py-2 pr-4 font-medium text-foreground">
                              {item.employee?.employeeCode} · {item.employee?.fullName}
                            </td>
                            <td className="py-2 pr-4 text-right font-mono tabular-nums">{item.activeDays} d</td>
                            <td className="py-2 pr-4 text-right font-mono tabular-nums">{item.nextExpiringDays} d</td>
                            <td className="py-2 pr-4 font-mono text-muted-foreground tabular-nums">{item.nextExpiryDate || '—'}</td>
                            <td className="py-2">
                              <div className="flex flex-wrap gap-1.5">
                                {(item.lots || [])
                                  .filter((l: any) => !l.expired && l.remainingDays > 0)
                                  .slice(0, 4)
                                  .map((l: any, idx: number) => (
                                    <span key={idx} className="rounded border border-border px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
                                      {l.remainingDays}d {l.expiresAt ? `→ ${l.expiresAt}` : '(no expiry)'}
                                    </span>
                                  ))}
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            </div>
          )}

          {tab === 'conflicts' && (
            <div className="space-y-5">
              {conflictsData?.summary && (
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-5 text-xs">
                  <div className="rounded-xl border border-border bg-surface p-4">
                    <p className="text-muted-foreground">Total conflicts</p>
                    <p className="mt-1 text-xl font-semibold tabular-nums">{conflictsData.summary.total}</p>
                  </div>
                  <div className="rounded-xl border border-border bg-surface p-4">
                    <p className="text-muted-foreground">Blocking (open)</p>
                    <p className="mt-1 text-xl font-semibold text-destructive tabular-nums">{conflictsData.summary.blockingCount}</p>
                  </div>
                  <div className="rounded-xl border border-border bg-surface p-4">
                    <p className="text-muted-foreground">Warning (open)</p>
                    <p className="mt-1 text-xl font-semibold text-amber-600 dark:text-amber-400 tabular-nums">{conflictsData.summary.warningCount}</p>
                  </div>
                  <div className="rounded-xl border border-border bg-surface p-4">
                    <p className="text-muted-foreground">Open total</p>
                    <p className="mt-1 text-xl font-semibold tabular-nums">{conflictsData.summary.openCount}</p>
                  </div>
                  <div className="rounded-xl border border-border bg-surface p-4">
                    <p className="text-muted-foreground">Resolved / waived</p>
                    <p className="mt-1 text-xl font-semibold text-emerald-600 dark:text-emerald-400 tabular-nums">{conflictsData.summary.resolvedCount}</p>
                  </div>
                </div>
              )}

              <div className="flex flex-wrap items-center gap-3 rounded-xl border border-border bg-surface p-4 text-xs">
                <div className="flex items-center gap-2">
                  <label htmlFor="cf-status" className="font-medium text-muted-foreground">Status</label>
                  <select
                    id="cf-status"
                    value={conflictFilter.status}
                    onChange={(e) => setConflictFilter((f) => ({ ...f, status: e.target.value }))}
                    className="h-8 rounded-lg border border-border bg-background px-2.5 text-xs"
                  >
                    <option value="ALL">All</option>
                    <option value="OPEN">Open</option>
                    <option value="RESOLVED">Resolved</option>
                    <option value="WAIVED">Waived</option>
                  </select>
                </div>
                <div className="flex items-center gap-2">
                  <label htmlFor="cf-sev" className="font-medium text-muted-foreground">Severity</label>
                  <select
                    id="cf-sev"
                    value={conflictFilter.severity}
                    onChange={(e) => setConflictFilter((f) => ({ ...f, severity: e.target.value }))}
                    className="h-8 rounded-lg border border-border bg-background px-2.5 text-xs"
                  >
                    <option value="ALL">All</option>
                    <option value="BLOCKING">Blocking</option>
                    <option value="WARNING">Warning</option>
                  </select>
                </div>
              </div>

              <div role="region" aria-label="Leave and attendance conflicts table" tabIndex={0} className="overflow-x-auto rounded-xl border border-border bg-surface">
                <table className="w-full border-collapse text-left text-xs">
                  <thead className="border-b border-border bg-muted/40 text-muted-foreground">
                    <tr>
                      <th className="px-4 py-3 font-medium">Date</th>
                      <th className="px-4 py-3 font-medium">Employee</th>
                      <th className="px-4 py-3 font-medium">Conflict</th>
                      <th className="px-4 py-3 font-medium">Severity</th>
                      <th className="px-4 py-3 font-medium">Details</th>
                      <th className="px-4 py-3 font-medium">Status</th>
                      {(canApprove || canManage) && <th className="px-4 py-3 text-right font-medium">Resolve</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {(conflictsData?.items || [])
                      .filter((cf: any) => {
                        if (conflictFilter.status !== 'ALL' && cf.resolutionStatus !== conflictFilter.status) return false;
                        if (conflictFilter.severity !== 'ALL' && cf.severity !== conflictFilter.severity) return false;
                        return true;
                      })
                      .map((cf: any) => (
                        <tr key={cf.conflictKey || `${cf.employeeId}:${cf.dateKey}:${cf.conflictType}`}>
                          <td className="px-4 py-3 font-mono tabular-nums">{cf.dateKey}</td>
                          <td className="px-4 py-3 font-medium text-foreground">
                            {cf.employee?.employeeCode} · {cf.employee?.fullName}
                          </td>
                          <td className="px-4 py-3 font-mono">{String(cf.conflictType || cf.code).replace(/_/g, ' ')}</td>
                          <td className="px-4 py-3">
                            <span
                              className={cn(
                                'rounded px-1.5 py-0.5 font-mono text-[10px] font-medium',
                                cf.severity === 'BLOCKING'
                                  ? 'bg-destructive/10 text-destructive'
                                  : 'bg-amber-500/10 text-amber-700 dark:text-amber-400',
                              )}
                            >
                              {cf.severity}
                            </span>
                          </td>
                          <td className="px-4 py-3 text-muted-foreground">{cf.message || cf.summary || 'Overlap detected between leave and attendance.'}</td>
                          <td className="px-4 py-3 font-mono">{cf.resolutionStatus}</td>
                          {(canApprove || canManage) && (
                            <td className="px-4 py-3 text-right">
                              {cf.resolutionStatus === 'OPEN' ? (
                                <div className="inline-flex flex-wrap justify-end gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      void (async () => {
                                        if (!activeWorkspaceId) return;
                                        try {
                                          await hrmsApi.resolveLeaveConflict(activeWorkspaceId, {
                                            employeeId: cf.employeeId,
                                            dateKey: cf.dateKey,
                                            conflictType: cf.conflictType || cf.code,
                                            leaveRequestId: cf.leaveRequestId,
                                            attendanceRecordId: cf.attendanceRecordId,
                                            action: 'RECONCILE_RECORD',
                                          });
                                          flash('success', `Reconciled attendance & leave on ${cf.dateKey}.`);
                                          await load();
                                        } catch (e: any) {
                                          flash('error', e?.message || 'Unable to reconcile conflict');
                                        }
                                      })()
                                    }
                                    className="h-7 rounded border border-border px-2 text-[11px] font-medium hover:bg-surface-hover"
                                  >
                                    Reconcile
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      void (async () => {
                                        if (!activeWorkspaceId) return;
                                        try {
                                          await hrmsApi.resolveLeaveConflict(activeWorkspaceId, {
                                            employeeId: cf.employeeId,
                                            dateKey: cf.dateKey,
                                            conflictType: cf.conflictType || cf.code,
                                            leaveRequestId: cf.leaveRequestId,
                                            attendanceRecordId: cf.attendanceRecordId,
                                            action: 'WAIVE_CONFLICT',
                                            note: 'Waived after HR manager verification',
                                          });
                                          flash('success', `Waived conflict on ${cf.dateKey}.`);
                                          await load();
                                        } catch (e: any) {
                                          flash('error', e?.message || 'Unable to waive conflict');
                                        }
                                      })()
                                    }
                                    className="h-7 rounded border border-border px-2 text-[11px] text-muted-foreground hover:bg-surface-hover"
                                  >
                                    Waive
                                  </button>
                                </div>
                              ) : (
                                <span className="text-[11px] text-muted-foreground">Closed</span>
                              )}
                            </td>
                          )}
                        </tr>
                      ))}
                    {(conflictsData?.items || []).length === 0 && (
                      <tr>
                        <td colSpan={canApprove || canManage ? 7 : 6} className="px-4 py-8 text-center text-muted-foreground">
                          No leave vs attendance overlap conflicts detected.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {tab === 'policies' && (
            <div className="space-y-6">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 className="text-sm font-medium text-foreground">Configured leave types ({leaveTypes.length})</h2>
                {canManage && (
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => setBlackoutModalOpen(true)}
                      className="h-8 rounded-lg border border-border bg-surface px-3 text-xs font-medium text-foreground hover:bg-surface-hover"
                    >
                      Add blackout date
                    </button>
                    <button
                      type="button"
                      onClick={() => setTypeModalOpen(true)}
                      className="h-8 rounded-lg bg-primary px-3 text-xs font-medium text-primary-foreground hover:bg-primary-hover"
                    >
                      Add leave type
                    </button>
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
                {leaveTypes.map((lt) => (
                  <div key={lt.id} className="rounded-xl border border-border bg-surface p-4">
                    <div className="flex items-center justify-between">
                      <h3 className="text-sm font-medium text-foreground">{lt.name}</h3>
                      <span className="font-mono text-xs text-muted-foreground">{lt.code}</span>
                    </div>
                    <p className="mt-1 text-xs text-muted-foreground">{lt.description || lt.category}</p>
                    <p className="mt-3 text-xs text-muted-foreground">
                      {lt.isPaid ? 'Paid' : 'Unpaid'} · {lt.allowHalfDay ? 'Half-day' : 'Full-day'}
                      {lt.allowHourly ? ' · Hourly' : ''}
                      {lt.sandwichRuleEnabled ? ' · Sandwich rule' : ''}
                    </p>
                  </div>
                ))}
              </div>

              <section className="rounded-xl border border-border bg-surface p-5">
                <h2 className="text-sm font-medium text-foreground">Scope-based leave policies ({leavePolicies.length})</h2>
                <div role="region" aria-label="Leave policies table" tabIndex={0} className="mt-3 overflow-x-auto">
                  <table className="w-full border-collapse text-left text-xs">
                    <thead className="border-b border-border text-muted-foreground">
                      <tr>
                        <th className="py-2 pr-4">Policy</th>
                        <th className="py-2 pr-4">Leave type</th>
                        <th className="py-2 pr-4">Scope target</th>
                        <th className="py-2 pr-4">Quota & accrual</th>
                        <th className="py-2">Carry-fwd / Encashment</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {leavePolicies.map((p) => (
                        <tr key={p.id}>
                          <td className="py-2.5 pr-4 font-medium text-foreground">{p.name}</td>
                          <td className="py-2.5 pr-4">{p.leaveType?.name}</td>
                          <td className="py-2.5 pr-4">
                            {p.scopeType}
                            {p.department?.name ? ` · ${p.department.name}` : p.branch?.name ? ` · ${p.branch.name}` : ''}
                          </td>
                          <td className="py-2.5 pr-4 tabular-nums">
                            {p.annualQuotaDays} d / yr · {p.accrualFrequency}
                          </td>
                          <td className="py-2.5 tabular-nums">
                            {p.carryForwardEnabled ? `CF max ${p.maxCarryForwardDays}d` : 'No CF'} ·{' '}
                            {p.encashmentEnabled ? `Encash max ${p.maxEncashmentDays}d` : 'No encash'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>

              <section className="rounded-xl border border-border bg-surface p-5">
                <h2 className="text-sm font-medium text-foreground">Blackout dates ({blackouts.length})</h2>
                {blackouts.length === 0 ? (
                  <p className="mt-2 text-xs text-muted-foreground">No blackout periods configured.</p>
                ) : (
                  <ul className="mt-2 divide-y divide-border text-xs">
                    {blackouts.map((b) => (
                      <li key={b.id} className="flex items-center justify-between py-2.5">
                        <div>
                          <span className="font-medium text-foreground">{b.name}</span>
                          <span className="ml-2 text-muted-foreground">({b.enforcement})</span>
                        </div>
                        <div className="flex items-center gap-3">
                          <span className="font-mono text-muted-foreground tabular-nums">
                            {new Date(b.startDate).toISOString().slice(0, 10)} → {new Date(b.endDate).toISOString().slice(0, 10)}
                          </span>
                          {canManage && (
                            <button
                              type="button"
                              onClick={() => void hrmsApi.deleteBlackout(activeWorkspaceId!, b.id).then(load)}
                              className="text-destructive hover:underline"
                            >
                              Remove
                            </button>
                          )}
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            </div>
          )}
        </>
      )}

      {/* Apply Leave Modal */}
      <Dialog open={applyOpen} onClose={() => setApplyOpen(false)} title="Apply for leave">
        <form onSubmit={handleApplySubmit} className="space-y-4">
          <div className="flex flex-col gap-1">
            <label htmlFor={`${formDescId}-lt`} className="text-xs font-medium text-foreground">
              Leave type
            </label>
            <select
              id={`${formDescId}-lt`}
              value={applyForm.leaveTypeId}
              onChange={(e) => setApplyForm((f) => ({ ...f, leaveTypeId: e.target.value }))}
              required
              className="h-10 rounded-lg border border-border bg-surface px-3 text-sm text-foreground"
            >
              {leaveTypes.map((lt) => (
                <option key={lt.id} value={lt.id}>
                  {lt.name} ({lt.code})
                </option>
              ))}
            </select>
          </div>

          <fieldset className="space-y-2">
            <legend className="text-xs font-medium text-foreground">Duration mode</legend>
            <div className="flex flex-wrap gap-3 text-xs">
              {(['FULL_DAY', 'HALF_DAY', 'HOURLY'] as const).map((m) => (
                <label key={m} className="inline-flex items-center gap-1.5">
                  <input
                    type="radio"
                    name="durationMode"
                    value={m}
                    checked={applyForm.durationMode === m}
                    onChange={() => setApplyForm((f) => ({ ...f, durationMode: m }))}
                  />
                  <span>{m === 'FULL_DAY' ? 'Full / multi-day' : m === 'HALF_DAY' ? 'Half day' : 'Hourly'}</span>
                </label>
              ))}
            </div>
          </fieldset>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="flex flex-col gap-1">
              <label htmlFor={`${formDescId}-sd`} className="text-xs font-medium text-foreground">
                Start date
              </label>
              <input
                id={`${formDescId}-sd`}
                type="date"
                required
                value={applyForm.startDate}
                onChange={(e) =>
                  setApplyForm((f) => ({
                    ...f,
                    startDate: e.target.value,
                    endDate: f.durationMode === 'FULL_DAY' ? (f.endDate < e.target.value ? e.target.value : f.endDate) : e.target.value,
                  }))
                }
                className="h-10 rounded-lg border border-border bg-surface px-3 text-sm text-foreground"
              />
            </div>
            <div className="flex flex-col gap-1">
              <label htmlFor={`${formDescId}-ed`} className="text-xs font-medium text-foreground">
                End date
              </label>
              <input
                id={`${formDescId}-ed`}
                type="date"
                required
                value={applyForm.durationMode === 'FULL_DAY' ? applyForm.endDate : applyForm.startDate}
                disabled={applyForm.durationMode !== 'FULL_DAY'}
                onChange={(e) => setApplyForm((f) => ({ ...f, endDate: e.target.value }))}
                className="h-10 rounded-lg border border-border bg-surface px-3 text-sm text-foreground disabled:opacity-60"
              />
            </div>
          </div>

          {applyForm.durationMode === 'HALF_DAY' && (
            <div className="flex flex-col gap-1">
              <label htmlFor={`${formDescId}-slot`} className="text-xs font-medium text-foreground">
                Half-day slot
              </label>
              <select
                id={`${formDescId}-slot`}
                value={applyForm.halfDaySlot}
                onChange={(e) => setApplyForm((f) => ({ ...f, halfDaySlot: e.target.value as any }))}
                className="h-10 rounded-lg border border-border bg-surface px-3 text-sm text-foreground"
              >
                <option value="FIRST_HALF">First half</option>
                <option value="SECOND_HALF">Second half</option>
              </select>
            </div>
          )}

          {applyForm.durationMode === 'HOURLY' && (
            <div className="grid grid-cols-2 gap-3">
              <div className="flex flex-col gap-1">
                <label htmlFor={`${formDescId}-st`} className="text-xs font-medium text-foreground">
                  From time
                </label>
                <input
                  id={`${formDescId}-st`}
                  type="time"
                  value={applyForm.startTime}
                  onChange={(e) => setApplyForm((f) => ({ ...f, startTime: e.target.value }))}
                  className="h-10 rounded-lg border border-border bg-surface px-3 text-sm text-foreground"
                />
              </div>
              <div className="flex flex-col gap-1">
                <label htmlFor={`${formDescId}-et`} className="text-xs font-medium text-foreground">
                  To time
                </label>
                <input
                  id={`${formDescId}-et`}
                  type="time"
                  value={applyForm.endTime}
                  onChange={(e) => setApplyForm((f) => ({ ...f, endTime: e.target.value }))}
                  className="h-10 rounded-lg border border-border bg-surface px-3 text-sm text-foreground"
                />
              </div>
            </div>
          )}

          <div className="flex flex-col gap-1">
            <label htmlFor={`${formDescId}-reason`} className="text-xs font-medium text-foreground">
              Reason
            </label>
            <textarea
              id={`${formDescId}-reason`}
              rows={3}
              value={applyForm.reason}
              onChange={(e) => setApplyForm((f) => ({ ...f, reason: e.target.value }))}
              className="rounded-lg border border-border bg-surface p-3 text-sm text-foreground"
            />
          </div>

          <label className="flex items-center gap-2 text-xs text-muted-foreground">
            <input
              type="checkbox"
              checked={applyForm.bypassBlackoutOverride}
              onChange={(e) => setApplyForm((f) => ({ ...f, bypassBlackoutOverride: e.target.checked }))}
            />
            <span>Request override if period matches soft blackout</span>
          </label>

          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setApplyOpen(false)} className="h-9 rounded-lg border border-border px-3 text-xs font-medium text-foreground">
              Cancel
            </button>
            <button type="submit" className="h-9 rounded-lg bg-primary px-4 text-xs font-medium text-primary-foreground hover:bg-primary-hover">
              Submit leave request
            </button>
          </div>
        </form>
      </Dialog>

      {/* Extend Leave Dialog */}
      <Dialog open={Boolean(extendTarget)} onClose={() => setExtendTarget(null)} title="Extend leave end date">
        <form onSubmit={handleExtendSubmit} className="space-y-4">
          <div className="flex flex-col gap-1">
            <label htmlFor="extend-end-date" className="text-xs font-medium text-foreground">
              New end date
            </label>
            <input
              id="extend-end-date"
              type="date"
              required
              value={newEndDate}
              onChange={(e) => setNewEndDate(e.target.value)}
              className="h-10 rounded-lg border border-border bg-surface px-3 text-sm text-foreground"
            />
          </div>
          <div className="flex flex-col gap-1">
            <label htmlFor="extend-reason" className="text-xs font-medium text-foreground">
              Reason
            </label>
            <input
              id="extend-reason"
              type="text"
              value={extendReason}
              onChange={(e) => setExtendReason(e.target.value)}
              className="h-10 rounded-lg border border-border bg-surface px-3 text-sm text-foreground"
            />
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setExtendTarget(null)} className="h-9 rounded-lg border border-border px-3 text-xs">
              Cancel
            </button>
            <button type="submit" className="h-9 rounded-lg bg-primary px-4 text-xs font-medium text-primary-foreground">
              Submit extension
            </button>
          </div>
        </form>
      </Dialog>

      {/* Custom Leave Type Modal */}
      <Dialog open={typeModalOpen} onClose={() => setTypeModalOpen(false)} title="Create leave type">
        <form onSubmit={handleSaveLeaveType} className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <div className="flex flex-col gap-1">
              <label htmlFor="lt-code" className="text-xs font-medium text-foreground">Code</label>
              <input id="lt-code" required value={typeForm.code} onChange={(e) => setTypeForm((f) => ({ ...f, code: e.target.value }))} className="h-10 rounded-lg border border-border bg-surface px-3 text-sm" />
            </div>
            <div className="flex flex-col gap-1">
              <label htmlFor="lt-name" className="text-xs font-medium text-foreground">Display name</label>
              <input id="lt-name" required value={typeForm.name} onChange={(e) => setTypeForm((f) => ({ ...f, name: e.target.value }))} className="h-10 rounded-lg border border-border bg-surface px-3 text-sm" />
            </div>
          </div>
          <div className="flex flex-wrap gap-4 text-xs">
            <label className="inline-flex items-center gap-1.5">
              <input type="checkbox" checked={typeForm.isPaid} onChange={(e) => setTypeForm((f) => ({ ...f, isPaid: e.target.checked }))} />
              <span>Paid leave</span>
            </label>
            <label className="inline-flex items-center gap-1.5">
              <input type="checkbox" checked={typeForm.sandwichRuleEnabled} onChange={(e) => setTypeForm((f) => ({ ...f, sandwichRuleEnabled: e.target.checked }))} />
              <span>Enable sandwich rule</span>
            </label>
            <label className="inline-flex items-center gap-1.5">
              <input type="checkbox" checked={typeForm.negativeBalanceAllowed} onChange={(e) => setTypeForm((f) => ({ ...f, negativeBalanceAllowed: e.target.checked }))} />
              <span>Allow negative balance</span>
            </label>
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setTypeModalOpen(false)} className="h-9 rounded-lg border border-border px-3 text-xs">Cancel</button>
            <button type="submit" className="h-9 rounded-lg bg-primary px-4 text-xs font-medium text-primary-foreground">Save type</button>
          </div>
        </form>
      </Dialog>

      {/* Balance Adjust Modal */}
      <Dialog open={adjustModalOpen} onClose={() => setAdjustModalOpen(false)} title="Adjust leave balance">
        <form onSubmit={handleAdjustSubmit} className="space-y-4">
          <div className="flex flex-col gap-1">
            <label htmlFor="adj-emp" className="text-xs font-medium text-foreground">Employee ID</label>
            <input id="adj-emp" required value={adjustForm.employeeId} onChange={(e) => setAdjustForm((f) => ({ ...f, employeeId: e.target.value }))} className="h-10 rounded-lg border border-border bg-surface px-3 text-sm" />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="flex flex-col gap-1">
              <label htmlFor="adj-lt" className="text-xs font-medium text-foreground">Leave type</label>
              <select id="adj-lt" value={adjustForm.leaveTypeId} onChange={(e) => setAdjustForm((f) => ({ ...f, leaveTypeId: e.target.value }))} className="h-10 rounded-lg border border-border bg-surface px-3 text-sm">
                {leaveTypes.map((lt) => (
                  <option key={lt.id} value={lt.id}>{lt.name}</option>
                ))}
              </select>
            </div>
            <div className="flex flex-col gap-1">
              <label htmlFor="adj-delta" className="text-xs font-medium text-foreground">Delta days (+/-)</label>
              <input id="adj-delta" type="number" step="0.5" required value={adjustForm.deltaDays} onChange={(e) => setAdjustForm((f) => ({ ...f, deltaDays: Number(e.target.value) }))} className="h-10 rounded-lg border border-border bg-surface px-3 text-sm" />
            </div>
          </div>
          <div className="flex flex-col gap-1">
            <label htmlFor="adj-note" className="text-xs font-medium text-foreground">Audit note</label>
            <input id="adj-note" required value={adjustForm.note} onChange={(e) => setAdjustForm((f) => ({ ...f, note: e.target.value }))} className="h-10 rounded-lg border border-border bg-surface px-3 text-sm" />
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setAdjustModalOpen(false)} className="h-9 rounded-lg border border-border px-3 text-xs">Cancel</button>
            <button type="submit" className="h-9 rounded-lg bg-primary px-4 text-xs font-medium text-primary-foreground">Record adjustment</button>
          </div>
        </form>
      </Dialog>

      {/* Blackout Modal */}
      <Dialog open={blackoutModalOpen} onClose={() => setBlackoutModalOpen(false)} title="Create blackout period">
        <form onSubmit={handleCreateBlackout} className="space-y-4">
          <div className="flex flex-col gap-1">
            <label htmlFor="blk-name" className="text-xs font-medium text-foreground">Period name</label>
            <input id="blk-name" required value={blackoutForm.name} onChange={(e) => setBlackoutForm((f) => ({ ...f, name: e.target.value }))} className="h-10 rounded-lg border border-border bg-surface px-3 text-sm" />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="flex flex-col gap-1">
              <label htmlFor="blk-sd" className="text-xs font-medium text-foreground">Start date</label>
              <input id="blk-sd" type="date" required value={blackoutForm.startDate} onChange={(e) => setBlackoutForm((f) => ({ ...f, startDate: e.target.value }))} className="h-10 rounded-lg border border-border bg-surface px-3 text-sm" />
            </div>
            <div className="flex flex-col gap-1">
              <label htmlFor="blk-ed" className="text-xs font-medium text-foreground">End date</label>
              <input id="blk-ed" type="date" required value={blackoutForm.endDate} onChange={(e) => setBlackoutForm((f) => ({ ...f, endDate: e.target.value }))} className="h-10 rounded-lg border border-border bg-surface px-3 text-sm" />
            </div>
          </div>
          <div className="flex flex-col gap-1">
            <label htmlFor="blk-enf" className="text-xs font-medium text-foreground">Enforcement</label>
            <select id="blk-enf" value={blackoutForm.enforcement} onChange={(e) => setBlackoutForm((f) => ({ ...f, enforcement: e.target.value }))} className="h-10 rounded-lg border border-border bg-surface px-3 text-sm">
              <option value="BLOCK">Block leave applications</option>
              <option value="REQUIRE_OVERRIDE">Require explicit override approval</option>
            </select>
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setBlackoutModalOpen(false)} className="h-9 rounded-lg border border-border px-3 text-xs">Cancel</button>
            <button type="submit" className="h-9 rounded-lg bg-primary px-4 text-xs font-medium text-primary-foreground">Save blackout</button>
          </div>
        </form>
      </Dialog>

      {/* Comp-Off Ledger Adjustment Modal */}
      <Dialog open={compOffModalOpen} onClose={() => setCompOffModalOpen(false)} title="Comp-Off FIFO Ledger Adjustment">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!activeWorkspaceId || !compOffForm.employeeId) return;
            void (async () => {
              try {
                await hrmsApi.adjustCompOffLedger(activeWorkspaceId, {
                  employeeId: compOffForm.employeeId,
                  action: compOffForm.action,
                  days: Number(compOffForm.days),
                  expiresAt: compOffForm.expiresAt || undefined,
                  reason: compOffForm.reason.trim(),
                });
                setCompOffModalOpen(false);
                flash('success', `Comp-off ${compOffForm.action.toLowerCase()} applied to FIFO ledger.`);
                await load();
              } catch (err: any) {
                flash('error', err?.message || 'Comp-off adjustment failed.');
              }
            })();
          }}
          className="space-y-4"
        >
          <div className="flex flex-col gap-1">
            <label htmlFor="co-emp" className="text-xs font-medium text-foreground">Employee</label>
            <select
              id="co-emp"
              required
              value={compOffForm.employeeId}
              onChange={(e) => setCompOffForm((f) => ({ ...f, employeeId: e.target.value }))}
              className="h-10 rounded-lg border border-border bg-surface px-3 text-sm"
            >
              {Array.from(new Map(balances.map((b) => [b.employeeId, b.employee])).values()).map((emp: any) =>
                emp ? (
                  <option key={emp.id} value={emp.id}>
                    {emp.employeeCode} · {emp.fullName}
                  </option>
                ) : null,
              )}
            </select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="flex flex-col gap-1">
              <label htmlFor="co-act" className="text-xs font-medium text-foreground">Action</label>
              <select
                id="co-act"
                value={compOffForm.action}
                onChange={(e) => setCompOffForm((f) => ({ ...f, action: e.target.value as 'CREDIT' | 'REVOKE' | 'EXPIRE' }))}
                className="h-10 rounded-lg border border-border bg-surface px-3 text-sm"
              >
                <option value="CREDIT">Credit FIFO lot</option>
                <option value="REVOKE">Revoke days (FIFO)</option>
                <option value="EXPIRE">Expire days (FIFO)</option>
              </select>
            </div>
            <div className="flex flex-col gap-1">
              <label htmlFor="co-days" className="text-xs font-medium text-foreground">Days</label>
              <input
                id="co-days"
                type="number"
                step="0.5"
                min={0.25}
                max={365}
                required
                value={compOffForm.days}
                onChange={(e) => setCompOffForm((f) => ({ ...f, days: Number(e.target.value) }))}
                className="h-10 rounded-lg border border-border bg-surface px-3 text-sm font-mono tabular-nums"
              />
            </div>
          </div>
          {compOffForm.action === 'CREDIT' && (
            <div className="flex flex-col gap-1">
              <label htmlFor="co-exp" className="text-xs font-medium text-foreground">Expires on (optional)</label>
              <input
                id="co-exp"
                type="date"
                value={compOffForm.expiresAt}
                onChange={(e) => setCompOffForm((f) => ({ ...f, expiresAt: e.target.value }))}
                className="h-10 rounded-lg border border-border bg-surface px-3 text-sm"
              />
            </div>
          )}
          <div className="flex flex-col gap-1">
            <label htmlFor="co-rsn" className="text-xs font-medium text-foreground">Reason *</label>
            <input
              id="co-rsn"
              required
              minLength={3}
              value={compOffForm.reason}
              onChange={(e) => setCompOffForm((f) => ({ ...f, reason: e.target.value }))}
              className="h-10 rounded-lg border border-border bg-surface px-3 text-sm"
            />
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setCompOffModalOpen(false)} className="h-9 rounded-lg border border-border px-3 text-xs">Cancel</button>
            <button type="submit" className="h-9 rounded-lg bg-primary px-4 text-xs font-medium text-primary-foreground">Save comp-off action</button>
          </div>
        </form>
      </Dialog>
    </div>
  );
}
