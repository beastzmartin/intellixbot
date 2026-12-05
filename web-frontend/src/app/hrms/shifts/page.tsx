'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { CalendarClock, Check, Plus, RefreshCw, X } from 'lucide-react';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import { hrmsApi, type HrmsSubscriptionState } from '@/lib/api/hrms.api';
import { HrmsAccessBanner, HrmsPageHeader } from '@/components/hrms/HrmsShell';
import { Dialog } from '@/components/ui/Dialog';
import { cn } from '@/lib/utils';

type ShiftTab = 'roster' | 'shifts' | 'requests' | 'attendance';

export default function HrmsShiftsPage() {
  const { activeWorkspaceId, hasPermission } = useWorkspace();
  const [tab, setTab] = useState<ShiftTab>('roster');
  const [subState, setSubState] = useState<HrmsSubscriptionState | null>(null);
  const [roster, setRoster] = useState<{ from: string; to: string; dateKeys: string[]; shifts: any[]; rows: any[] } | null>(null);
  const [shifts, setShifts] = useState<any[]>([]);
  const [assignments, setAssignments] = useState<any[]>([]);
  const [requests, setRequests] = useState<any[]>([]);
  const [attendance, setAttendance] = useState<{ attendanceModuleSubscribed: boolean; manualEntryAllowed: boolean; records: any[] } | null>(null);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const [shiftModalOpen, setShiftModalOpen] = useState(false);
  const [assignModalOpen, setAssignModalOpen] = useState(false);
  const [reqModalOpen, setReqModalOpen] = useState(false);
  const [manualModalOpen, setManualModalOpen] = useState(false);

  const [shiftForm, setShiftForm] = useState({
    name: '',
    code: '',
    shiftType: 'FIXED',
    startTime: '09:00',
    endTime: '18:00',
    graceMinutes: 15,
    minWorkMinutes: 480,
    overtimeThresholdMinutes: 480,
    isOvernight: false,
  });

  const [assignForm, setAssignForm] = useState({
    shiftId: '',
    scopeType: 'DEPARTMENT',
    departmentId: '',
    employeeId: '',
    effectiveFrom: new Date().toISOString().slice(0, 10),
  });

  const [reqForm, setReqForm] = useState({
    requestType: 'WORK_FROM_HOME',
    targetDate: new Date().toISOString().slice(0, 10),
    endDate: new Date().toISOString().slice(0, 10),
    targetEmployeeId: '',
    requestedMinutes: 120,
    grantCompOff: false,
    workMode: 'REMOTE',
    reason: '',
  });

  const [manualForm, setManualForm] = useState({
    employeeId: '',
    date: new Date().toISOString().slice(0, 10),
    status: 'PRESENT',
    workMinutes: 480,
    workMode: 'ON_SITE',
    notes: '',
  });

  const canManage = hasPermission('hrms.shifts.manage') || hasPermission('attendance.manage');
  const canApprove = hasPermission('hrms.workforce.approve') || hasPermission('attendance.approve');
  const canApply = hasPermission('hrms.workforce.request') || hasPermission('attendance.create');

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
      if (st.isPersonal || !st.available || st.access === 'BLOCKED') return;
      const [ros, sh, asg, reqs, att] = await Promise.all([
        hrmsApi.getWeeklyRoster(activeWorkspaceId),
        hrmsApi.listShifts(activeWorkspaceId),
        hrmsApi.listShiftAssignments(activeWorkspaceId),
        hrmsApi.listWorkforceRequests(activeWorkspaceId),
        hrmsApi.getAttendanceOverview(activeWorkspaceId),
      ]);
      setRoster(ros);
      setShifts(sh);
      setAssignments(asg);
      setRequests(reqs);
      setAttendance(att);
      if (sh.length > 0 && !assignForm.shiftId) {
        setAssignForm((f) => ({ ...f, shiftId: sh[0].id }));
      }
      if (ros.rows.length > 0 && !manualForm.employeeId) {
        setManualForm((f) => ({ ...f, employeeId: ros.rows[0].employee.id }));
      }
    } catch (e: any) {
      flash('error', e?.message || 'Unable to load shifts and roster.');
    } finally {
      setLoading(false);
    }
  }, [activeWorkspaceId]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleSaveShift = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeWorkspaceId) return;
    try {
      await hrmsApi.saveShift(activeWorkspaceId, shiftForm);
      setShiftModalOpen(false);
      flash('success', 'Shift definition saved.');
      await load();
    } catch (err: any) {
      flash('error', err?.message || 'Failed to save shift.');
    }
  };

  const handleAssignShift = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeWorkspaceId) return;
    try {
      await hrmsApi.assignShift(activeWorkspaceId, assignForm);
      setAssignModalOpen(false);
      flash('success', 'Shift assignment saved.');
      await load();
    } catch (err: any) {
      flash('error', err?.message || 'Assignment failed.');
    }
  };

  const handleCreateRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeWorkspaceId) return;
    try {
      await hrmsApi.createWorkforceRequest(activeWorkspaceId, reqForm);
      setReqModalOpen(false);
      flash('success', 'Workforce request submitted through approval workflow.');
      await load();
    } catch (err: any) {
      flash('error', err?.message || 'Request failed.');
    }
  };

  const handleReconcile = async () => {
    if (!activeWorkspaceId) return;
    try {
      const res = await hrmsApi.reconcileAttendance(activeWorkspaceId);
      flash('success', `Reconciled ${res.syncedCount} attendance entries (${res.from} to ${res.to}).`);
      await load();
    } catch (err: any) {
      flash('error', err?.message || 'Reconciliation failed.');
    }
  };

  const handleManualImport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeWorkspaceId) return;
    try {
      await hrmsApi.importManualAttendance(activeWorkspaceId, [manualForm]);
      setManualModalOpen(false);
      flash('success', 'Manual attendance entry recorded.');
      await load();
    } catch (err: any) {
      flash('error', err?.message || 'Import failed.');
    }
  };

  const tabs: Array<[ShiftTab, string]> = [
    ['roster', 'Weekly roster'],
    ['shifts', 'Shifts & assignments'],
    ['requests', 'Swap / OT / WFH / Regularization'],
    ['attendance', 'Attendance integration'],
  ];

  return (
    <div className="mx-auto max-w-[1440px] space-y-6 px-6 py-6">
      <HrmsPageHeader
        title="Shift planner & workforce schedules"
        subtitle="Fixed, flexible, rotational, overnight, and split shifts alongside roster swaps, overtime comp-offs, remote requests, and attendance sync"
        actions={
          <>
            <button
              type="button"
              onClick={() => void load()}
              className="inline-flex h-9 items-center gap-2 rounded-lg border border-border bg-surface px-3 text-sm font-medium text-foreground hover:bg-surface-hover"
            >
              <RefreshCw className="h-4 w-4 text-muted-foreground" strokeWidth={1.5} />
              <span>Refresh</span>
            </button>
            {canApply && (
              <button
                type="button"
                onClick={() => setReqModalOpen(true)}
                className="inline-flex h-9 items-center gap-2 rounded-lg bg-primary px-3.5 text-sm font-medium text-primary-foreground hover:bg-primary-hover"
              >
                <Plus className="h-4 w-4" strokeWidth={1.5} />
                <span>New request</span>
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

      <div role="tablist" aria-label="Shift workspace sections" className="flex flex-wrap gap-5 border-b border-border">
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

      {!loading && roster && (
        <>
          {tab === 'roster' && (
            <div role="region" aria-label="Weekly employee shift roster" tabIndex={0} className="overflow-x-auto rounded-xl border border-border bg-surface">
              <table className="w-full border-collapse text-left text-xs">
                <thead className="border-b border-border bg-muted/40 font-medium text-muted-foreground">
                  <tr>
                    <th className="px-4 py-3">Employee</th>
                    {roster.dateKeys.map((dk) => (
                      <th key={dk} className="px-3 py-3 font-mono tabular-nums">{dk.slice(5)}</th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {roster.rows.length === 0 ? (
                    <tr>
                      <td colSpan={roster.dateKeys.length + 1} className="px-4 py-8 text-center text-muted-foreground">
                        No active employee records found.
                      </td>
                    </tr>
                  ) : (
                    roster.rows.map((row) => (
                      <tr key={row.employee.id}>
                        <td className="px-4 py-3">
                          <p className="font-medium text-foreground">{row.employee.fullName}</p>
                          <p className="text-muted-foreground">{row.employee.department?.name || row.employee.employeeCode}</p>
                        </td>
                        {row.days.map((d: any) => (
                          <td key={d.date} className="px-3 py-2.5">
                            <div className="rounded border border-border px-2 py-1.5">
                              <span className="font-medium text-foreground">{d.status}</span>
                              {d.shift && <p className="text-muted-foreground">{d.shift.code}</p>}
                              {d.leaveType && <p className="text-amber-600 dark:text-amber-400">{d.leaveType}</p>}
                              {d.holidayName && <p className="text-emerald-600 dark:text-emerald-400">{d.holidayName}</p>}
                            </div>
                          </td>
                        ))}
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          )}

          {tab === 'shifts' && (
            <div className="space-y-6">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-sm font-medium text-foreground">Shift definitions ({shifts.length})</h2>
                {canManage && (
                  <div className="flex gap-2">
                    <button type="button" onClick={() => setAssignModalOpen(true)} className="h-8 rounded-lg border border-border px-3 text-xs font-medium text-foreground">
                      Assign shift
                    </button>
                    <button type="button" onClick={() => setShiftModalOpen(true)} className="h-8 rounded-lg bg-primary px-3 text-xs font-medium text-primary-foreground">
                      New shift
                    </button>
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
                {shifts.map((s) => (
                  <div key={s.id} className="rounded-xl border border-border bg-surface p-4">
                    <div className="flex items-center justify-between">
                      <span className="font-medium text-foreground">{s.name}</span>
                      <span className="font-mono text-xs text-muted-foreground">{s.code} · {s.shiftType}</span>
                    </div>
                    <p className="mt-2 font-mono text-xs text-foreground tabular-nums">
                      {s.startTime} – {s.endTime} ({s.timezone})
                    </p>
                    <p className="mt-1 text-xs text-muted-foreground tabular-nums">
                      Grace {s.graceMinutes}m · Min {s.minWorkMinutes}m · OT {s.overtimeThresholdMinutes}m
                    </p>
                  </div>
                ))}
              </div>

              <section className="rounded-xl border border-border bg-surface p-5">
                <h3 className="text-sm font-medium text-foreground">Active assignments ({assignments.length})</h3>
                <ul className="mt-3 divide-y divide-border text-xs">
                  {assignments.length === 0 ? (
                    <li className="py-3 text-muted-foreground">No shift assignments configured yet.</li>
                  ) : (
                    assignments.map((a) => (
                      <li key={a.id} className="flex items-center justify-between py-2.5">
                        <span className="font-medium text-foreground">
                          {a.shift?.name} → {a.scopeType}{' '}
                          {a.employee?.fullName || a.department?.name || a.team?.name || a.branch?.name || a.workLocation || ''}
                        </span>
                        <span className="font-mono text-muted-foreground tabular-nums">
                          From {new Date(a.effectiveFrom).toISOString().slice(0, 10)}
                        </span>
                      </li>
                    ))
                  )}
                </ul>
              </section>
            </div>
          )}

          {tab === 'requests' && (
            <div role="region" aria-label="Workforce requests" tabIndex={0} className="overflow-x-auto rounded-xl border border-border bg-surface">
              <table className="w-full border-collapse text-left text-xs">
                <thead className="border-b border-border bg-muted/40 font-medium text-muted-foreground">
                  <tr>
                    <th className="px-4 py-3">Employee</th>
                    <th className="px-4 py-3">Request type</th>
                    <th className="px-4 py-3">Date / details</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {requests.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="px-4 py-8 text-center text-muted-foreground">No shift exchange, overtime, WFH, or regularization requests yet.</td>
                    </tr>
                  ) : (
                    requests.map((r) => (
                      <tr key={r.id}>
                        <td className="px-4 py-3 font-medium text-foreground">{r.employee?.fullName}</td>
                        <td className="px-4 py-3">{r.requestType}</td>
                        <td className="px-4 py-3 text-muted-foreground">
                          {r.targetDate ? new Date(r.targetDate).toISOString().slice(0, 10) : '—'}
                          {r.requestedMinutes ? ` · ${r.requestedMinutes}m` : ''}
                          {r.grantCompOff ? ` · Comp-Off ${r.compOffDays}d` : ''}
                          {r.reason ? ` — ${r.reason}` : ''}
                        </td>
                        <td className="px-4 py-3 font-medium">{r.status}</td>
                        <td className="px-4 py-3 text-right">
                          {r.status === 'PENDING' && canApprove && (
                            <div className="inline-flex gap-1.5">
                              <button
                                type="button"
                                onClick={() => void hrmsApi.approveWorkforceRequest(activeWorkspaceId!, r.id).then(load)}
                                className="inline-flex h-7 items-center gap-1 rounded border border-border px-2 text-foreground hover:bg-surface-hover"
                              >
                                <Check className="h-3.5 w-3.5" /> Approve
                              </button>
                              <button
                                type="button"
                                onClick={() => void hrmsApi.rejectWorkforceRequest(activeWorkspaceId!, r.id, 'Declined').then(load)}
                                className="inline-flex h-7 items-center gap-1 rounded border border-border px-2 text-destructive hover:bg-surface-hover"
                              >
                                <X className="h-3.5 w-3.5" /> Reject
                              </button>
                            </div>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          )}

          {tab === 'attendance' && attendance && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-surface px-5 py-4">
                <div className="flex items-center gap-3">
                  <CalendarClock className="h-4 w-4 text-muted-foreground" />
                  <p className="text-xs text-foreground">
                    {attendance.attendanceModuleSubscribed
                      ? 'Attendance module is active: HRMS consumes check-in/out logs and reconciles leaves, holidays, shifts, late arrivals, and overtime automatically.'
                      : 'Attendance module is not subscribed: authorized HR managers can import or enter manual attendance alongside automated leave/holiday reconciliation.'}
                  </p>
                </div>
                <div className="flex gap-2">
                  {canManage && (
                    <button type="button" onClick={() => void handleReconcile()} className="h-8 rounded-lg border border-border px-3 text-xs font-medium text-foreground hover:bg-surface-hover">
                      Reconcile leaves & shifts
                    </button>
                  )}
                  {attendance.manualEntryAllowed && canManage && (
                    <button type="button" onClick={() => setManualModalOpen(true)} className="h-8 rounded-lg bg-primary px-3 text-xs font-medium text-primary-foreground">
                      Manual entry
                    </button>
                  )}
                </div>
              </div>

              <div role="region" aria-label="Attendance records table" tabIndex={0} className="overflow-x-auto rounded-xl border border-border bg-surface">
                <table className="w-full border-collapse text-left text-xs">
                  <thead className="border-b border-border bg-muted/40 font-medium text-muted-foreground">
                    <tr>
                      <th className="px-4 py-3">Employee</th>
                      <th className="px-4 py-3">Date</th>
                      <th className="px-4 py-3">Status</th>
                      <th className="px-4 py-3">Mode</th>
                      <th className="px-4 py-3 text-right">Work / Late / OT (mins)</th>
                      <th className="px-4 py-3">Source</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {attendance.records.map((rec) => (
                      <tr key={rec.id}>
                        <td className="px-4 py-2.5 font-medium text-foreground">{rec.employee?.fullName}</td>
                        <td className="px-4 py-2.5 font-mono tabular-nums">{new Date(rec.date).toISOString().slice(0, 10)}</td>
                        <td className="px-4 py-2.5 font-medium">{rec.status}</td>
                        <td className="px-4 py-2.5">{rec.workMode}</td>
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                          {rec.workMinutes} / {rec.lateMinutes} / {rec.overtimeMinutes}
                        </td>
                        <td className="px-4 py-2.5 text-muted-foreground">{rec.source}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </>
      )}

      {/* New Shift Modal */}
      <Dialog open={shiftModalOpen} onClose={() => setShiftModalOpen(false)} title="Create shift definition">
        <form onSubmit={handleSaveShift} className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <div className="flex flex-col gap-1">
              <label htmlFor="sh-code" className="text-xs font-medium">Code</label>
              <input id="sh-code" required value={shiftForm.code} onChange={(e) => setShiftForm((f) => ({ ...f, code: e.target.value }))} className="h-10 rounded-lg border border-border bg-surface px-3 text-sm" />
            </div>
            <div className="flex flex-col gap-1">
              <label htmlFor="sh-name" className="text-xs font-medium">Name</label>
              <input id="sh-name" required value={shiftForm.name} onChange={(e) => setShiftForm((f) => ({ ...f, name: e.target.value }))} className="h-10 rounded-lg border border-border bg-surface px-3 text-sm" />
            </div>
          </div>
          <div className="flex flex-col gap-1">
            <label htmlFor="sh-type" className="text-xs font-medium">Shift type</label>
            <select id="sh-type" value={shiftForm.shiftType} onChange={(e) => setShiftForm((f) => ({ ...f, shiftType: e.target.value, isOvernight: e.target.value === 'OVERNIGHT' }))} className="h-10 rounded-lg border border-border bg-surface px-3 text-sm">
              <option value="FIXED">Fixed</option>
              <option value="FLEXIBLE">Flexible</option>
              <option value="ROTATIONAL">Rotational</option>
              <option value="OVERNIGHT">Overnight</option>
              <option value="SPLIT">Split shift</option>
            </select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="flex flex-col gap-1">
              <label htmlFor="sh-st" className="text-xs font-medium">Start</label>
              <input id="sh-st" type="time" value={shiftForm.startTime} onChange={(e) => setShiftForm((f) => ({ ...f, startTime: e.target.value }))} className="h-10 rounded-lg border border-border bg-surface px-3 text-sm" />
            </div>
            <div className="flex flex-col gap-1">
              <label htmlFor="sh-et" className="text-xs font-medium">End</label>
              <input id="sh-et" type="time" value={shiftForm.endTime} onChange={(e) => setShiftForm((f) => ({ ...f, endTime: e.target.value }))} className="h-10 rounded-lg border border-border bg-surface px-3 text-sm" />
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setShiftModalOpen(false)} className="h-9 rounded-lg border border-border px-3 text-xs">Cancel</button>
            <button type="submit" className="h-9 rounded-lg bg-primary px-4 text-xs font-medium text-primary-foreground">Save shift</button>
          </div>
        </form>
      </Dialog>

      {/* Assign Shift Modal */}
      <Dialog open={assignModalOpen} onClose={() => setAssignModalOpen(false)} title="Assign shift">
        <form onSubmit={handleAssignShift} className="space-y-4">
          <div className="flex flex-col gap-1">
            <label htmlFor="asg-sh" className="text-xs font-medium">Shift</label>
            <select id="asg-sh" value={assignForm.shiftId} onChange={(e) => setAssignForm((f) => ({ ...f, shiftId: e.target.value }))} className="h-10 rounded-lg border border-border bg-surface px-3 text-sm">
              {shifts.map((s) => (
                <option key={s.id} value={s.id}>{s.name} ({s.code})</option>
              ))}
            </select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="flex flex-col gap-1">
              <label htmlFor="asg-sc" className="text-xs font-medium">Scope</label>
              <select id="asg-sc" value={assignForm.scopeType} onChange={(e) => setAssignForm((f) => ({ ...f, scopeType: e.target.value }))} className="h-10 rounded-lg border border-border bg-surface px-3 text-sm">
                <option value="EMPLOYEE">Employee</option>
                <option value="TEAM">Team</option>
                <option value="DEPARTMENT">Department</option>
                <option value="BRANCH">Branch</option>
              </select>
            </div>
            <div className="flex flex-col gap-1">
              <label htmlFor="asg-ef" className="text-xs font-medium">Effective from</label>
              <input id="asg-ef" type="date" value={assignForm.effectiveFrom} onChange={(e) => setAssignForm((f) => ({ ...f, effectiveFrom: e.target.value }))} className="h-10 rounded-lg border border-border bg-surface px-3 text-sm" />
            </div>
          </div>
          {assignForm.scopeType === 'EMPLOYEE' && (
            <div className="flex flex-col gap-1">
              <label htmlFor="asg-emp" className="text-xs font-medium">Employee</label>
              <select id="asg-emp" value={assignForm.employeeId} onChange={(e) => setAssignForm((f) => ({ ...f, employeeId: e.target.value }))} className="h-10 rounded-lg border border-border bg-surface px-3 text-sm">
                <option value="">Select employee</option>
                {roster?.rows.map((r) => (
                  <option key={r.employee.id} value={r.employee.id}>{r.employee.fullName}</option>
                ))}
              </select>
            </div>
          )}
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setAssignModalOpen(false)} className="h-9 rounded-lg border border-border px-3 text-xs">Cancel</button>
            <button type="submit" className="h-9 rounded-lg bg-primary px-4 text-xs font-medium text-primary-foreground">Assign shift</button>
          </div>
        </form>
      </Dialog>

      {/* Workforce Request Modal */}
      <Dialog open={reqModalOpen} onClose={() => setReqModalOpen(false)} title="Submit workforce request">
        <form onSubmit={handleCreateRequest} className="space-y-4">
          <div className="flex flex-col gap-1">
            <label htmlFor="wr-type" className="text-xs font-medium">Request type</label>
            <select id="wr-type" value={reqForm.requestType} onChange={(e) => setReqForm((f) => ({ ...f, requestType: e.target.value }))} className="h-10 rounded-lg border border-border bg-surface px-3 text-sm">
              <option value="WORK_FROM_HOME">Remote / WFH / Hybrid work</option>
              <option value="SHIFT_EXCHANGE">Shift exchange</option>
              <option value="OVERTIME">Overtime & Comp-Off</option>
              <option value="ATTENDANCE_REGULARIZATION">Attendance regularization</option>
            </select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="flex flex-col gap-1">
              <label htmlFor="wr-td" className="text-xs font-medium">Date</label>
              <input id="wr-td" type="date" required value={reqForm.targetDate} onChange={(e) => setReqForm((f) => ({ ...f, targetDate: e.target.value, endDate: e.target.value }))} className="h-10 rounded-lg border border-border bg-surface px-3 text-sm" />
            </div>
            {reqForm.requestType === 'OVERTIME' && (
              <div className="flex flex-col gap-1">
                <label htmlFor="wr-mins" className="text-xs font-medium">Overtime minutes</label>
                <input id="wr-mins" type="number" value={reqForm.requestedMinutes} onChange={(e) => setReqForm((f) => ({ ...f, requestedMinutes: Number(e.target.value) }))} className="h-10 rounded-lg border border-border bg-surface px-3 text-sm" />
              </div>
            )}
          </div>
          {reqForm.requestType === 'OVERTIME' && (
            <label className="inline-flex items-center gap-2 text-xs">
              <input type="checkbox" checked={reqForm.grantCompOff} onChange={(e) => setReqForm((f) => ({ ...f, grantCompOff: e.target.checked }))} />
              <span>Credit Compensatory Off leave balance upon approval</span>
            </label>
          )}
          <div className="flex flex-col gap-1">
            <label htmlFor="wr-reason" className="text-xs font-medium">Reason</label>
            <textarea id="wr-reason" rows={2} value={reqForm.reason} onChange={(e) => setReqForm((f) => ({ ...f, reason: e.target.value }))} className="rounded-lg border border-border bg-surface p-3 text-sm" />
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setReqModalOpen(false)} className="h-9 rounded-lg border border-border px-3 text-xs">Cancel</button>
            <button type="submit" className="h-9 rounded-lg bg-primary px-4 text-xs font-medium text-primary-foreground">Submit request</button>
          </div>
        </form>
      </Dialog>

      {/* Manual Attendance Modal (unsubscribed Attendance fallback) */}
      <Dialog open={manualModalOpen} onClose={() => setManualModalOpen(false)} title="Record manual attendance">
        <form onSubmit={handleManualImport} className="space-y-4">
          <div className="flex flex-col gap-1">
            <label htmlFor="man-emp" className="text-xs font-medium">Employee</label>
            <select id="man-emp" value={manualForm.employeeId} onChange={(e) => setManualForm((f) => ({ ...f, employeeId: e.target.value }))} className="h-10 rounded-lg border border-border bg-surface px-3 text-sm">
              {roster?.rows.map((r) => (
                <option key={r.employee.id} value={r.employee.id}>{r.employee.fullName}</option>
              ))}
            </select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="flex flex-col gap-1">
              <label htmlFor="man-dt" className="text-xs font-medium">Date</label>
              <input id="man-dt" type="date" value={manualForm.date} onChange={(e) => setManualForm((f) => ({ ...f, date: e.target.value }))} className="h-10 rounded-lg border border-border bg-surface px-3 text-sm" />
            </div>
            <div className="flex flex-col gap-1">
              <label htmlFor="man-st" className="text-xs font-medium">Status</label>
              <select id="man-st" value={manualForm.status} onChange={(e) => setManualForm((f) => ({ ...f, status: e.target.value }))} className="h-10 rounded-lg border border-border bg-surface px-3 text-sm">
                <option value="PRESENT">Present</option>
                <option value="LATE">Late</option>
                <option value="HALF_DAY">Half day</option>
                <option value="ABSENT">Absent</option>
                <option value="REMOTE">Remote</option>
              </select>
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setManualModalOpen(false)} className="h-9 rounded-lg border border-border px-3 text-xs">Cancel</button>
            <button type="submit" className="h-9 rounded-lg bg-primary px-4 text-xs font-medium text-primary-foreground">Save record</button>
          </div>
        </form>
      </Dialog>
    </div>
  );
}
